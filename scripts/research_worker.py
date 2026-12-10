#!/usr/bin/env python3
"""
Aibo — Headless Autonomous Research Queue Worker (stdlib only)
Polls SQLite `research_jobs` with a zero-token idle gate and executes claimed jobs
using the official unmodified Antigravity CLI (`agy -p`) by default, or opt-in
`gemini -p` (requires GEMINI_API_KEY unless --allow-personal-oauth is passed).

Features:
  - Non-blocking fcntl.flock process lock (prevents overlapping scheduled ticks)
  - Zero-token idle exit (~20ms, 0 LLM invocations when queue is empty)
  - Background lease heartbeat thread (extends lease every 120s during deep research)
  - Stdout JSON fallback commit safety net if the agent prints valid fenced JSON
    without calling aibo_submit_research_result
  - Built-in --runner mock and --self-test for isolated end-to-end verification
"""

from __future__ import annotations

import argparse
import fcntl
import json
import os
import shutil
import sys
import tempfile
import threading
import time
import subprocess
from pathlib import Path
from typing import Any

SCRIPT_DIR = Path(__file__).resolve().parent
APP_DIR = SCRIPT_DIR.parent
for sub in (APP_DIR, APP_DIR / "research", APP_DIR / "scripts"):
    if str(sub) not in sys.path:
        sys.path.insert(0, str(sub))

import db  # noqa: E402
import domain_service  # noqa: E402
import research_queue  # noqa: E402

LOCK_FILE_NAME = ".research_worker.lock"


def resolve_cli_binary(runner: str) -> str | None:
    """Locate official agy or gemini binary on PATH or standard user bin dirs."""
    name = str(runner or "agy").strip().lower()
    if name == "mock":
        return "mock"
    found = shutil.which(name)
    if found:
        return found
    home = Path.home()
    candidates = [
        home / ".local" / "bin" / name,
        home / ".bun" / "bin" / name,
        Path("/opt/homebrew/bin") / name,
        Path("/usr/local/bin") / name,
    ]
    for cand in candidates:
        if cand.is_file() and os.access(cand, os.X_OK):
            return str(cand)
    return None


def _extract_cli_text(stdout_text: str) -> str:
    """Extract assistant response text from CLI --output-format json or plain text."""
    raw = str(stdout_text or "").strip()
    if not raw:
        return ""
    try:
        parsed = json.loads(raw)
        if isinstance(parsed, dict):
            for k in ("response", "result", "output", "text", "message", "content"):
                val = parsed.get(k)
                if isinstance(val, str) and val.strip():
                    return val.strip()
        return raw
    except json.JSONDecodeError:
        return raw


def _run_mock_runner(job: dict[str, Any], lease_token: str, actor: str) -> tuple[int, str, str]:
    """Deterministic mock runner for --self-test and unit tests."""
    jid = job["id"]
    opp_id = job.get("opportunityId") or "opp-soc2-drift"
    ev_id = job.get("evidenceId") or "ev-soc2-assumed-price"
    mode = str((job.get("params") or {}).get("mockMode") or "mcp_submit")

    payload = {
        "schema_version": "1.2",
        "job_id": jid,
        "target_opportunity_id": opp_id,
        "belief_id": ev_id,
        "verdict": "supported",
        "confidence_delta": 15,
        "evidence_quotes": ["Mock primary source confirmed pricing tolerance in target buyer segment."],
        "source_urls": ["https://example.org/mock-benchmark"],
        "recommended_next_gap": "Verify procurement cycle length with 5 target buyers.",
    }
    if mode == "stdout_fallback":
        md = "Mock summary without MCP submit.\n\n```json\n" + json.dumps(payload, indent=2) + "\n```"
        return 0, json.dumps({"response": md}), ""
    if mode == "fail":
        return 1, "", "Simulated runner failure"

    research_queue.heartbeat_job(jid, lease_token, status="running", progress_message="Mock runner executing", actor=actor)
    research_queue.log_consultation(jid, "aibo_get_self_graph", summary="Mock self-graph check", actor=actor)
    research_queue.submit_job_result(jid, payload, lease_token=lease_token, summary_markdown="Mock MCP submit ok.", actor=actor)
    return 0, json.dumps({"response": "Submitted via MCP"}), ""


def execute_single_job(
    *,
    runner: str = "agy",
    worker_id: str = "agy-cli-worker",
    job_id: str | None = None,
    allowed_targets: tuple[str, ...] | list[str] | None = None,
    model: str = "",
    timeout_sec: int = 420,
    run_autopilot_if_empty: bool = False,
    allow_personal_oauth: bool = False,
) -> dict[str, Any]:
    """Claim at most one job and execute it end-to-end with live lease heartbeats."""
    r_name = str(runner or "agy").strip().lower()
    if r_name == "gemini" and not os.environ.get("GEMINI_API_KEY") and not allow_personal_oauth:
        raise ValueError(
            "Headless gemini CLI requires GEMINI_API_KEY for unattended fair-use compliance "
            "(or pass --allow-personal-oauth explicitly, or use --runner agy)."
        )

    cli_bin = resolve_cli_binary(r_name)
    if not cli_bin:
        raise FileNotFoundError(f"CLI binary '{r_name}' not found on PATH.")

    actor = "antigravity" if r_name in ("agy", "mock") else "gemini"
    runner_type = "agy_cli" if r_name == "agy" else ("mock" if r_name == "mock" else "gemini_cli")

    claim = research_queue.claim_next_job(
        worker_id=worker_id,
        runner_type=runner_type,
        actor=actor,
        allowed_targets=allowed_targets,
        job_id=job_id,
        run_autopilot_if_empty=run_autopilot_if_empty,
        recompile=True,
    )
    if not claim.get("claimed"):
        return {"ok": True, "claimed": False, "reason": claim.get("reason") or "Queue empty"}

    job = claim["job"]
    jid = job["id"]
    lease_token = claim["leaseToken"]
    mcp_prompt = claim["mcpPrompt"]

    stop_hb = threading.Event()

    def _hb_loop() -> None:
        while not stop_hb.wait(timeout=120.0):
            try:
                research_queue.heartbeat_job(
                    jid,
                    lease_token,
                    status="running",
                    progress_message=f"{r_name} still researching...",
                    extend_minutes=15,
                    actor=actor,
                )
            except Exception:
                break

    hb_thread = threading.Thread(target=_hb_loop, name=f"aibo-hb-{jid}", daemon=True)
    hb_thread.start()

    try:
        research_queue.heartbeat_job(
            jid,
            lease_token,
            status="running",
            progress_message=f"Launched {r_name} runner",
            actor=actor,
        )

        if r_name == "mock":
            rc, out_txt, err_txt = _run_mock_runner(job, lease_token, actor)
        else:
            if r_name == "agy":
                cmd = [
                    cli_bin,
                    "-p", mcp_prompt,
                    "--dangerously-skip-permissions",
                    "--disable-slash-commands",
                    "--output-format", "json",
                    "--print-timeout", f"{max(30, int(timeout_sec))}s",
                ]
                if model:
                    cmd.extend(["--model", model])
            else:
                cmd = [
                    cli_bin,
                    "-p", mcp_prompt,
                    "--approval-mode", "yolo",
                    "--skip-trust",
                    "--allowed-mcp-server-names", "aibo",
                    "--output-format", "json",
                ]
                if model:
                    cmd.extend(["-m", model])

            proc = subprocess.run(
                cmd,
                cwd=str(APP_DIR),
                capture_output=True,
                text=True,
                timeout=max(30, int(timeout_sec)) + 30,
                check=False,
            )
            rc, out_txt, err_txt = proc.returncode, proc.stdout or "", proc.stderr or ""
    except subprocess.TimeoutExpired:
        stop_hb.set()
        res_fail = research_queue.fail_job(jid, f"{r_name} timed out after {timeout_sec}s", lease_token=lease_token, retryable=True, actor=actor)
        return {"ok": False, "claimed": True, "jobId": jid, "status": res_fail["status"], "error": "timeout"}
    except Exception as exc:
        stop_hb.set()
        res_fail = research_queue.fail_job(jid, f"Worker exception: {exc}", lease_token=lease_token, retryable=True, actor=actor)
        return {"ok": False, "claimed": True, "jobId": jid, "status": res_fail["status"], "error": str(exc)}
    finally:
        stop_hb.set()

    # Check if agent already submitted via MCP
    latest = db.get_research_job(jid, include_events=False, include_prompt=False)
    if latest and latest["status"] == "completed":
        return {"ok": True, "claimed": True, "jobId": jid, "status": "completed", "commitPath": "mcp"}

    # Stdout fallback safety net when subprocess succeeded but skipped MCP submit
    if rc == 0:
        extracted = _extract_cli_text(out_txt)
        if extracted:
            try:
                sub = research_queue.submit_job_result(
                    jid,
                    extracted,
                    lease_token=lease_token,
                    summary_markdown=extracted[:4000],
                    actor=actor,
                )
                if sub.get("ok"):
                    return {"ok": True, "claimed": True, "jobId": jid, "status": "completed", "commitPath": "stdout_fallback"}
                err_msg = "; ".join(str(e) for e in (sub.get("errors") or ["Stdout fallback validation failed"]))
            except Exception as exc:
                err_msg = f"Stdout fallback error: {exc}"
        else:
            err_msg = f"{r_name} exited 0 without calling aibo_submit_research_result or returning JSON output."
    else:
        err_clean = "\n".join(ln.rstrip() for ln in err_txt.strip().splitlines() if ln.strip())
        out_clean = "\n".join(ln.rstrip() for ln in out_txt.strip().splitlines() if ln.strip())
        combined = err_clean if err_clean else out_clean
        if err_clean and out_clean and err_clean != out_clean:
            combined = f"{err_clean}\n--- stdout ---\n{out_clean[-300:]}"
        err_msg = (combined or f"{r_name} exited with code {rc}")[:800]

    res_fail = research_queue.fail_job(jid, err_msg, lease_token=lease_token, retryable=True, actor=actor)
    return {"ok": False, "claimed": True, "jobId": jid, "status": res_fail["status"], "error": err_msg}


def drain_queue_once(
    *,
    runner: str = "agy",
    worker_id: str = "agy-cli-worker",
    max_jobs: int = 1,
    job_id: str | None = None,
    allowed_targets: tuple[str, ...] | list[str] | None = None,
    model: str = "",
    timeout_sec: int = 420,
    run_autopilot: bool = False,
    allow_personal_oauth: bool = False,
) -> dict[str, Any]:
    """Acquire exclusive lock and drain up to max_jobs eligible jobs."""
    db.DATA_DIR.mkdir(parents=True, exist_ok=True)
    lock_path = db.DATA_DIR / LOCK_FILE_NAME
    lock_fh = open(lock_path, "a+", encoding="utf-8")
    try:
        try:
            fcntl.flock(lock_fh.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            return {"ok": True, "skipped": "worker_already_running", "processed": []}

        processed: list[dict[str, Any]] = []
        limit_n = 1 if job_id else max(1, min(10, int(max_jobs or 1)))
        for idx in range(limit_n):
            res = execute_single_job(
                runner=runner,
                worker_id=worker_id,
                job_id=job_id if idx == 0 else None,
                allowed_targets=allowed_targets,
                model=model,
                timeout_sec=timeout_sec,
                run_autopilot_if_empty=(run_autopilot and idx == 0 and not job_id),
                allow_personal_oauth=allow_personal_oauth,
            )
            if not res.get("claimed"):
                break
            processed.append(res)
        return {"ok": True, "processedCount": len(processed), "processed": processed}
    finally:
        try:
            fcntl.flock(lock_fh.fileno(), fcntl.LOCK_UN)
        except OSError:
            pass
        lock_fh.close()


def run_self_test() -> int:
    """Verify MCP submit path, stdout fallback path, and zero-token idle exit on isolated temp DB."""
    orig_db = (db.DATA_DIR, db.DB_PATH, db.SNAPSHOT_PATH, db.BACKUPS_DIR)
    orig_outbox = research_queue.OUTBOX_DIR
    with tempfile.TemporaryDirectory() as tmpdir:
        tmp_path = Path(tmpdir)
        try:
            db.DATA_DIR = tmp_path
            db.DB_PATH = tmp_path / "aibo.db"
            db.SNAPSHOT_PATH = tmp_path / "aibo_snapshot.json"
            db.BACKUPS_DIR = tmp_path / "backups"
            research_queue.OUTBOX_DIR = tmp_path / "outbox"
            db.reset_to_seed()
            domain_service.seed_sample_dataset(actor="founder")

            # 1. Idle exit on empty queue
            idle_out = drain_queue_once(runner="mock", worker_id="mock-worker", max_jobs=2)
            assert idle_out["ok"] and idle_out["processedCount"] == 0

            # 2. MCP submit path
            j1 = research_queue.enqueue_job(
                job_type="research_gap",
                opportunity_id="opp-soc2-drift",
                evidence_id="ev-soc2-assumed-price",
                target_runner="antigravity",
                params={"mockMode": "mcp_submit"},
            )["job"]
            out1 = drain_queue_once(runner="mock", worker_id="mock-worker", max_jobs=1)
            assert out1["processedCount"] == 1 and out1["processed"][0]["commitPath"] == "mcp"

            # 3. Stdout fallback safety net
            j2 = research_queue.enqueue_job(
                job_type="research_gap",
                opportunity_id="opp-soc2-drift",
                evidence_id="ev-soc2-assumed-price",
                target_runner="antigravity",
                params={"mockMode": "stdout_fallback"},
                force=True,
            )["job"]
            out2 = drain_queue_once(runner="mock", worker_id="mock-worker", max_jobs=1)
            assert out2["processedCount"] == 1 and out2["processed"][0]["commitPath"] == "stdout_fallback"
            assert db.get_research_job(j1["id"])["status"] == "completed"
            assert db.get_research_job(j2["id"])["status"] == "completed"
        finally:
            db.DATA_DIR, db.DB_PATH, db.SNAPSHOT_PATH, db.BACKUPS_DIR = orig_db
            research_queue.OUTBOX_DIR = orig_outbox

    print(json.dumps({"ok": True, "selfTest": "passed", "pathsVerified": ["idle_exit", "mcp_submit", "stdout_fallback"]}, indent=2))
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Aibo Headless Research Queue Worker (stdlib only).")
    parser.add_argument("--runner", choices=("agy", "gemini", "mock"), default="agy", help="CLI runner (default: agy).")
    parser.add_argument("--once", action="store_true", help="Drain up to --max-jobs and exit.")
    parser.add_argument("--daemon", action="store_true", help="Poll continuously every --poll-sec seconds.")
    parser.add_argument("--poll-sec", type=float, default=30.0, help="Daemon poll interval seconds (default: 30).")
    parser.add_argument("--autopilot", action="store_true", help="Run autopilot planner when queue is empty and autopilot is enabled.")
    parser.add_argument("--job-id", default="", help="Claim and run a specific job_id immediately.")
    parser.add_argument("--allowed-targets", default="antigravity,any", help="Comma-separated allowed target_runner lanes (default: antigravity,any).")
    parser.add_argument("--max-jobs", type=int, default=0, help="Max jobs per tick (0 = use autopilot_config.maxJobsPerRun).")
    parser.add_argument("--model", default="", help="Optional model override.")
    parser.add_argument("--timeout-sec", type=int, default=420, help="Per-job subprocess timeout seconds (default: 420).")
    parser.add_argument("--worker-id", default="", help="Sanitized worker ID (default: agy-cli-worker).")
    parser.add_argument("--allow-personal-oauth", action="store_true", help="Explicit opt-in if using gemini CLI without GEMINI_API_KEY.")
    parser.add_argument("--self-test", action="store_true", help="Run isolated mock worker self-test and exit.")
    args = parser.parse_args(argv)

    if args.self_test:
        return run_self_test()

    db.init_db()
    cfg = db.get_autopilot_config()
    max_j = args.max_jobs if args.max_jobs > 0 else int(cfg.get("maxJobsPerRun") or 1)
    model_str = args.model or str(cfg.get("model") or "")
    wid = args.worker_id or (f"{args.runner}-cli-worker")
    targets = [t.strip().lower() for t in str(args.allowed_targets or "").split(",") if t.strip()]

    if args.daemon:
        while True:
            out = drain_queue_once(
                runner=args.runner,
                worker_id=wid,
                max_jobs=max_j,
                allowed_targets=targets or None,
                model=model_str,
                timeout_sec=args.timeout_sec,
                run_autopilot=args.autopilot,
                allow_personal_oauth=args.allow_personal_oauth,
            )
            if out.get("processedCount"):
                print(json.dumps(out, ensure_ascii=False), flush=True)
            time.sleep(max(5.0, float(args.poll_sec)))
    else:
        out = drain_queue_once(
            runner=args.runner,
            worker_id=wid,
            max_jobs=max_j,
            job_id=args.job_id or None,
            allowed_targets=targets or None,
            model=model_str,
            timeout_sec=args.timeout_sec,
            run_autopilot=args.autopilot,
            allow_personal_oauth=args.allow_personal_oauth,
        )
        print(json.dumps(out, ensure_ascii=False, indent=2))
        return 0 if out.get("ok") else 1


if __name__ == "__main__":
    raise SystemExit(main())
