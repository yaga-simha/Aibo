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
import re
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

_AGY_MODELS_LOCK = threading.Lock()
_AGY_MODELS_CACHE: dict[str, Any] = {"ts": 0.0, "models": []}
_ANSI_RE = re.compile(r"\x1b\[[0-9;?]*[A-Za-z]")
_AGY_MODEL_LINE_RE = re.compile(r"^\s*([a-zA-Z0-9][a-zA-Z0-9._-]{2,})(?:\t+|\s{2,})(.+?)\s*$")
_PREFERRED_AGY_MODELS = (
    "gemini-4-neon-medium",
    "gemini-4-carbon-medium",
    "gemini-4-neon-high",
    "gemini-4-hydrogen-medium",
    "gemini-4-carbon-high",
    "gemini-4-hydrogen-high",
    "gemini-4-neon-low",
    "claude-sonnet-5-5-medium",
)
_VALID_AGY_EFFORTS = ("", "none", "low", "medium", "high", "xhigh", "max")
_VALID_AGY_MODES = ("", "auto", "accept-edits", "plan")
_NON_RETRYABLE_ERROR_MARKERS = (
    "plan model not specified",
    "must specify a valid model",
    "invalid model",
    "unknown model",
    "model not found",
    "unauthorized",
    "unauthenticated",
    "authentication failed",
)


def parse_agy_models_output(raw_text: str) -> list[dict[str, str]]:
    """Parse `agy models` stdout into clean [{id, label}] records, stripping ANSI/spinner frames."""
    if not raw_text:
        return []
    cleaned = _ANSI_RE.sub("", str(raw_text))
    models: list[dict[str, str]] = []
    seen: set[str] = set()
    for raw_line in cleaned.splitlines():
        # Strip carriage-return spinner updates keeping the final segment
        seg = raw_line.split("\r")[-1].strip()
        if not seg:
            continue
        m = _AGY_MODEL_LINE_RE.match(seg)
        if not m:
            continue
        mid, lbl = m.group(1).strip(), m.group(2).strip()
        if mid.lower() in ("usage:", "flags:", "available") or mid in seen:
            continue
        seen.add(mid)
        models.append({"id": mid, "label": lbl})
    return models


def list_agy_models(
    cli_bin: str | None = None,
    use_cache: bool = True,
    timeout_sec: int = 8,
) -> list[dict[str, str]]:
    """Return available models from `agy models` (pure metadata lookup, cached 10 min)."""
    now = time.monotonic()
    with _AGY_MODELS_LOCK:
        if use_cache and _AGY_MODELS_CACHE["models"] and (now - float(_AGY_MODELS_CACHE["ts"])) < 600.0:
            return list(_AGY_MODELS_CACHE["models"])

    bin_path = cli_bin or resolve_cli_binary("agy")
    if not bin_path or bin_path == "mock":
        return []
    try:
        proc = subprocess.run(
            [bin_path, "models"],
            cwd=str(APP_DIR),
            capture_output=True,
            text=True,
            timeout=max(2, int(timeout_sec)),
            check=False,
        )
        parsed = parse_agy_models_output((proc.stdout or "") + "\n" + (proc.stderr or ""))
    except Exception:
        return []

    if parsed:
        with _AGY_MODELS_LOCK:
            _AGY_MODELS_CACHE["ts"] = time.monotonic()
            _AGY_MODELS_CACHE["models"] = list(parsed)
    return parsed


def resolve_default_agy_model(
    configured_model: str = "",
    job_params: dict[str, Any] | None = None,
    cli_bin: str | None = None,
    available_models: list[dict[str, str]] | None = None,
) -> str:
    """Resolve effective AGY model: job param -> autopilot config -> env -> auto-detected `agy models`."""
    p = job_params if isinstance(job_params, dict) else {}
    for candidate in (p.get("model"), configured_model, os.environ.get("AIBO_AGY_MODEL")):
        val = str(candidate or "").strip()
        if val:
            return val
    models = available_models if available_models is not None else list_agy_models(cli_bin=cli_bin, use_cache=True)
    if not models:
        return ""
    by_id = {m["id"]: m for m in models if isinstance(m, dict) and m.get("id")}
    for pref in _PREFERRED_AGY_MODELS:
        if pref in by_id:
            return pref
    for m in models:
        mid = str(m.get("id") or "")
        if mid and "orchestrator" not in mid.lower():
            return mid
    return str(models[0].get("id") or "")


def extract_job_cli_params(
    job: dict[str, Any] | None,
    *,
    default_runner: str = "agy",
    default_model: str = "",
    default_timeout: int = 420,
    default_effort: str = "",
    default_mode: str = "",
) -> dict[str, Any]:
    """Merge per-job CLI driver params (`job.params`) over autopilot/worker defaults."""
    raw_params = (job or {}).get("params")
    p: dict[str, Any] = raw_params if isinstance(raw_params, dict) else {}
    raw_runner = str(p.get("cliRunner") or default_runner or "agy").strip().lower()
    runner = raw_runner if raw_runner in ("agy", "gemini", "mock") else str(default_runner or "agy")
    model = str(p.get("model") if p.get("model") is not None else default_model).strip()[:120]
    raw_effort = str(p.get("effort") if p.get("effort") is not None else default_effort).strip().lower()
    effort = raw_effort if raw_effort in _VALID_AGY_EFFORTS else ""
    raw_mode = str(p.get("mode") if p.get("mode") is not None else default_mode).strip().lower()
    mode = raw_mode if raw_mode in _VALID_AGY_MODES else ""
    try:
        raw_t = p.get("timeoutSec")
        t_val = raw_t if raw_t not in (None, "") else default_timeout
        timeout_sec = max(30, min(1800, round(float(t_val))))
    except (TypeError, ValueError):
        timeout_sec = max(30, min(1800, int(default_timeout or 420)))
    disable_slash = bool(p.get("disableSlashCommands", True))
    return {
        "runner": runner,
        "model": model,
        "effort": effort,
        "mode": mode,
        "timeoutSec": timeout_sec,
        "disableSlashCommands": disable_slash,
    }


def build_cli_command(
    cli_bin: str,
    runner: str,
    mcp_prompt: str,
    *,
    model: str = "",
    effort: str = "",
    mode: str = "",
    timeout_sec: int = 420,
    disable_slash_commands: bool = True,
) -> list[str]:
    """Construct exact CLI argv for `agy` or `gemini` runners."""
    r_name = str(runner or "agy").strip().lower()
    if r_name == "agy":
        cmd = [
            cli_bin,
            "-p", mcp_prompt,
            "--dangerously-skip-permissions",
            "--output-format", "json",
            "--print-timeout", f"{max(30, int(timeout_sec))}s",
        ]
        if disable_slash_commands:
            cmd.append("--disable-slash-commands")
        if model:
            cmd.extend(["--model", model])
        if effort and effort in _VALID_AGY_EFFORTS:
            cmd.extend(["--effort", effort])
        if mode and mode in _VALID_AGY_MODES:
            cmd.extend(["--mode", mode])
        return cmd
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
    return cmd


def parse_cli_error(err_txt: str, out_txt: str, rc: int, runner_name: str = "agy") -> tuple[str, bool]:
    """Extract clean diagnostic message and retryable flag from CLI stderr/stdout (including AGY_ERROR JSON)."""
    combined_raw = f"{err_txt or ''}\n{out_txt or ''}"
    retryable = True
    short_err = ""

    m = re.search(r"AGY_ERROR:\s*(\{[^\n]+\})", combined_raw)
    if m:
        try:
            obj = json.loads(m.group(1))
            if isinstance(obj, dict):
                if "retryable" in obj and obj["retryable"] is False:
                    retryable = False
                short_err = str(obj.get("short_error") or obj.get("error") or "").strip()
        except json.JSONDecodeError:
            pass

    if not short_err and out_txt:
        try:
            parsed_out = json.loads(out_txt.strip())
            if isinstance(parsed_out, dict) and parsed_out.get("error"):
                short_err = str(parsed_out["error"]).strip()
        except json.JSONDecodeError:
            pass

    if not short_err:
        err_clean = "\n".join(ln.rstrip() for ln in (err_txt or "").strip().splitlines() if ln.strip())
        out_clean = "\n".join(ln.rstrip() for ln in (out_txt or "").strip().splitlines() if ln.strip())
        combined = err_clean if err_clean else out_clean
        if err_clean and out_clean and err_clean != out_clean:
            combined = f"{err_clean}\n--- stdout ---\n{out_clean[-300:]}"
        short_err = (combined or f"{runner_name} exited with code {rc}")[:700]

    low = (short_err + " " + combined_raw).lower()
    if any(marker in low for marker in _NON_RETRYABLE_ERROR_MARKERS):
        retryable = False
    if "model" in low and ("not specified" in low or "valid model" in low or "invalid model" in low or "unknown model" in low):
        if "Tweak & Retry" not in short_err:
            short_err = f"{short_err} — Hint: Click 'Tweak & Retry' on this job (or Queue → Rules) to pick a valid AGY model."

    return short_err[:800], retryable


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
    effort: str = "",
    mode: str = "",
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

    eff_params = extract_job_cli_params(
        job,
        default_runner=r_name,
        default_model=model,
        default_timeout=timeout_sec,
        default_effort=effort,
        default_mode=mode,
    )
    eff_timeout = eff_params["timeoutSec"]
    eff_effort = eff_params["effort"]
    eff_mode = eff_params["mode"]
    eff_disable_slash = eff_params["disableSlashCommands"]
    eff_model = (
        resolve_default_agy_model(configured_model=eff_params["model"], job_params=job.get("params"), cli_bin=cli_bin)
        if r_name == "agy"
        else eff_params["model"]
    )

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
        param_summary = f"model={eff_model or 'auto'}, timeout={eff_timeout}s"
        if eff_effort:
            param_summary += f", effort={eff_effort}"
        if eff_mode:
            param_summary += f", mode={eff_mode}"
        research_queue.heartbeat_job(
            jid,
            lease_token,
            status="running",
            progress_message=f"Launched {r_name} runner ({param_summary})",
            actor=actor,
        )

        if r_name == "mock":
            rc, out_txt, err_txt = _run_mock_runner(job, lease_token, actor)
        else:
            cmd = build_cli_command(
                cli_bin,
                r_name,
                mcp_prompt,
                model=eff_model,
                effort=eff_effort,
                mode=eff_mode,
                timeout_sec=eff_timeout,
                disable_slash_commands=eff_disable_slash,
            )

            proc = subprocess.run(
                cmd,
                cwd=str(APP_DIR),
                capture_output=True,
                text=True,
                timeout=max(30, int(eff_timeout)) + 30,
                check=False,
            )
            rc, out_txt, err_txt = proc.returncode, proc.stdout or "", proc.stderr or ""
    except subprocess.TimeoutExpired:
        stop_hb.set()
        res_fail = research_queue.fail_job(jid, f"{r_name} timed out after {eff_timeout}s", lease_token=lease_token, retryable=True, actor=actor)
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
    is_retryable = True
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
        err_msg, is_retryable = parse_cli_error(err_txt, out_txt, rc, r_name)

    res_fail = research_queue.fail_job(jid, err_msg, lease_token=lease_token, retryable=is_retryable, actor=actor)
    return {"ok": False, "claimed": True, "jobId": jid, "status": res_fail["status"], "error": err_msg, "retryable": is_retryable}


def drain_queue_once(
    *,
    runner: str = "agy",
    worker_id: str = "agy-cli-worker",
    max_jobs: int = 1,
    job_id: str | None = None,
    allowed_targets: tuple[str, ...] | list[str] | None = None,
    model: str = "",
    effort: str = "",
    mode: str = "",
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
                effort=effort,
                mode=mode,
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
            j1_after = db.get_research_job(j1["id"])
            j2_after = db.get_research_job(j2["id"])
            assert j1_after is not None and j1_after["status"] == "completed"
            assert j2_after is not None and j2_after["status"] == "completed"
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
