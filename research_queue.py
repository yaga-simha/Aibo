#!/usr/bin/env python3
"""
Aibo — Dual-Lane Autonomous Research Queue, Outbox Mirror & Auto-Pilot Engine

SQLite (`research_jobs`, `research_job_events`, `worker_heartbeats`) is the atomic
source of truth. Queued jobs automatically mirror to `./research_bridge/outbox/` (`pending/`, `running/`,
`done/`, `failed/` + `QUEUE_INDEX.md`) so BOTH:
  - Gemini Mac App (Primary lane `gemini_app`, via a single Connected Folder on `research_bridge/` containing `outbox/` + `inbox/`)
  - Antigravity Scheduled Automation & `agy -p` CLI (Secondary lane `antigravity` / `any`, via MCP)
share the exact same queue with zero duplicate work and strict Antigravity quota caps.
"""

from __future__ import annotations

import datetime as dt
import hashlib
import json
import re
import sqlite3
import os
import sys
import uuid
from pathlib import Path
from typing import Any

APP_DIR = Path(__file__).resolve().parent
BRIDGE_DIR = Path(os.environ.get("AIBO_BRIDGE_DIR") or (APP_DIR / "research_bridge")).resolve()
OUTBOX_DIR = BRIDGE_DIR / "outbox"

for sub in (APP_DIR, APP_DIR / "research", APP_DIR / "scripts"):
    if str(sub) not in sys.path:
        sys.path.insert(0, str(sub))

import db  # noqa: E402
import domain_service  # noqa: E402
import gap_planner  # noqa: E402
import gemini_bridge  # noqa: E402
import ingest_ideas  # noqa: E402
import meta_loader  # noqa: E402

VALID_JOB_TYPES = (
    "research_gap",
    "ask_gemini",
    "log_validation_bet",
    "synthesize_thoughts",
    "analyze_patterns",
    "gap_6d_shard",
    "custom",
)
VALID_JOB_STATUSES = ("queued", "leased", "running", "completed", "failed", "cancelled", "dead_letter")
VALID_JOB_SOURCES = ("manual", "autopilot", "chained", "api", "mcp")
VALID_TARGET_RUNNERS = db.VALID_TARGET_RUNNERS

_STATUS_TO_SUBDIR = {
    "queued": "pending",
    "leased": "running",
    "running": "running",
    "completed": "done",
    "failed": "failed",
    "dead_letter": "failed",
    "cancelled": "failed",
}


def _utc_now() -> dt.datetime:
    return dt.datetime.now(dt.UTC)


def _iso(ts: dt.datetime) -> str:
    return ts.isoformat(timespec="seconds")


def _slugify(text: str, max_len: int = 40) -> str:
    clean = re.sub(r"[^a-z0-9]+", "-", str(text or "").lower()).strip("-")
    return (clean[:max_len].strip("-") or "research")


def _normalize_target_runner(raw: Any, default: str = "gemini_app") -> str:
    val = str(raw or "").strip().lower()
    if val in VALID_TARGET_RUNNERS:
        return val
    return default if default in VALID_TARGET_RUNNERS else "gemini_app"


def _compute_dedup_key(
    job_type: str,
    opportunity_id: str = "",
    evidence_id: str = "",
    thought_ids: list[str] | None = None,
    opportunity_ids: list[str] | None = None,
    custom_brief: str = "",
    params: dict[str, Any] | None = None,
) -> str:
    jt = str(job_type or "research_gap").strip().lower()
    p = params or {}
    focus_node = str(p.get("focusNodeKey") or p.get("focus_node_key") or "").strip()
    raw_sub = p.get("focusSubgraphKeys") or p.get("focus_subgraph_keys") or []
    focus_sub = sorted({str(x).strip() for x in raw_sub if str(x).strip()}) if isinstance(raw_sub, list) else []
    fg_suffix = ""
    if focus_node or focus_sub:
        fg_digest = hashlib.sha1(f"{focus_node}|{','.join(focus_sub)}".encode()).hexdigest()[:10]
        fg_suffix = f":fg-{fg_digest}"

    if jt in ("research_gap", "ask_gemini", "log_validation_bet"):
        return f"{jt}:{opportunity_id}:{evidence_id or 'auto'}{fg_suffix}"
    if jt == "synthesize_thoughts":
        tids = sorted({str(x).strip() for x in (thought_ids or []) if str(x).strip()})
        digest = hashlib.sha1(",".join(tids).encode("utf-8")).hexdigest()[:12] if tids else "all"
        return f"synthesize_thoughts:{digest}{fg_suffix}"
    if jt == "analyze_patterns":
        oids = sorted({str(x).strip() for x in (opportunity_ids or []) if str(x).strip()})
        digest = hashlib.sha1(",".join(oids).encode("utf-8")).hexdigest()[:12] if oids else "portfolio"
        return f"analyze_patterns:{digest}{fg_suffix}"
    if jt == "gap_6d_shard":
        reg = str(p.get("regimeCode") or "shard").strip().lower()
        cell = str(p.get("cell") or "auto").strip().lower()
        return f"gap_6d_shard:{reg}:{cell}"
    digest = hashlib.sha1(
        f"{opportunity_id}|{custom_brief.strip().lower()}|{focus_node}|{','.join(focus_sub)}".encode()
    ).hexdigest()[:12]
    return f"custom:{digest}"


def _ensure_outbox_dirs() -> dict[str, Path]:
    root = Path(OUTBOX_DIR)
    dirs = {name: root / name for name in ("pending", "running", "done", "failed")}
    for d in dirs.values():
        d.mkdir(parents=True, exist_ok=True)
    return dirs


def _render_outbox_markdown(job: dict[str, Any], prompt_body: str) -> str:
    jid = str(job["id"])
    frontmatter = [
        "---",
        f"job_id: {jid}",
        f"job_type: {job['jobType']}",
        f"target_runner: {job['targetRunner']}",
        f"status: {job['status']}",
        f"priority: {job['priority']:.1f}",
        f"opportunity_id: {job.get('opportunityId') or ''}",
        f"evidence_id: {job.get('evidenceId') or ''}",
        f"source: {job.get('source') or 'manual'}",
        f"chain_depth: {int(job.get('chainDepth') or 0)}",
        f"output_file: inbox/{jid}_result.md",
        f"created_at: {job.get('createdAt') or ''}",
        "---",
        "",
    ]
    return "\n".join(frontmatter) + str(prompt_body or "").rstrip() + "\n"


def _sync_job_outbox_file(job: dict[str, Any], prompt_override: str | None = None) -> str:
    """Mirror a job into outbox/{pending,running,done,failed}/<job_id>__<slug>.md cleanly."""
    cfg = db.get_autopilot_config()
    if not cfg.get("syncOutboxMarkdown", True):
        return str(job.get("outboxRelPath") or "")

    dirs = _ensure_outbox_dirs()
    jid = str(job["id"])
    status = str(job.get("status") or "queued").lower()
    target_sub = _STATUS_TO_SUBDIR.get(status, "pending")
    filename = f"{jid}__{_slugify(job.get('title') or job.get('jobType') or 'task')}.md"
    dest_path = dirs[target_sub] / filename

    # Remove stale copies in other status subdirs for this job_id
    for _sub_name, sub_dir in dirs.items():
        for existing in sub_dir.glob(f"{jid}__*.md"):
            if existing.resolve() != dest_path.resolve():
                try:
                    existing.unlink()
                except OSError:
                    pass

    body = prompt_override
    if body is None:
        raw_p = str(job.get("promptText") or "").strip()
        if raw_p:
            try:
                body = gemini_bridge.compile_autonomous_job_prompt(job)
            except Exception:
                body = raw_p
        else:
            body = ""

    if status == "queued" or not dest_path.exists():
        content = _render_outbox_markdown(job, body)
        db._atomic_write_text(dest_path, content)
    elif dest_path.exists() and prompt_override is not None:
        content = _render_outbox_markdown(job, body)
        db._atomic_write_text(dest_path, content)

    rel_path = f"outbox/{target_sub}/{filename}"
    try:
        with db._DB_LOCK:
            with db.get_connection() as conn:
                conn.execute("UPDATE research_jobs SET outbox_rel_path = ? WHERE id = ?", (rel_path, jid))
                conn.commit()
    except Exception:
        pass
    return rel_path


def _refresh_queue_index() -> Path | None:
    cfg = db.get_autopilot_config()
    if not cfg.get("syncOutboxMarkdown", True):
        return None
    _ensure_outbox_dirs()
    queued_jobs = db.list_research_jobs(status="queued", limit=100, include_prompt=False)
    gemini_jobs = [j for j in queued_jobs if j.get("targetRunner") in ("gemini_app", "any")]
    agy_jobs = [j for j in queued_jobs if j.get("targetRunner") == "antigravity"]

    lines: list[str] = [
        "# Aibo Research Outbox — Pending Queue Index",
        "",
        f"- **Updated (UTC):** `{db.utc_now_iso()}`",
        f"- **Pending for Gemini App (`gemini_app` + `any`):** `{len(gemini_jobs)}`",
        f"- **Pending for Antigravity MCP (`antigravity`):** `{len(agy_jobs)}`",
        "",
        "## Instructions for Gemini Desktop App (Connected Folders)",
        "1. Read one or more pending prompt files below from `outbox/pending/`.",
        "2. Perform grounded, adversarial desk research with real `http://` or `https://` primary source URLs.",
        "3. Save each complete response (3–5 summary bullets + **one fenced `json` block** including `\"job_id\"`) into `inbox/<job_id>_result.md`.",
        "4. Aibo watches `inbox/` automatically, commits your findings to SQLite, and moves the prompt to `outbox/done/`.",
        "",
        "## Priority Queue — Gemini App Lane (`gemini_app` / `any`)",
    ]
    if gemini_jobs:
        lines.append("| Priority | Job ID | Type | Title | Prompt File | Save Result As |")
        lines.append("|---:|---|---|---|---|---|")
        for j in gemini_jobs:
            rel = j.get("outboxRelPath") or f"outbox/pending/{j['id']}__{_slugify(j['title'])}.md"
            safe_title = str(j["title"]).replace("|", "/")[:70]
            lines.append(
                f"| {j['priority']:.1f} | `{j['id']}` | `{j['jobType']}` | {safe_title} | `{rel}` | `inbox/{j['id']}_result.md` |"
            )
    else:
        lines.append("_No pending Gemini App jobs right now._")

    if agy_jobs:
        lines.append("")
        lines.append("## Antigravity MCP Lane (`antigravity` — handled via MCP)")
        for j in agy_jobs:
            lines.append(f"- `{j['id']}` (Priority {j['priority']:.1f}, `{j['jobType']}`): {j['title']}")

    lines.append("")
    idx_path = Path(OUTBOX_DIR) / "QUEUE_INDEX.md"
    db._atomic_write_text(idx_path, "\n".join(lines))
    return idx_path


def build_gemini_app_batch_prompt(max_jobs: int = 3) -> str:
    """Return a paste-ready prompt for Gemini Desktop App Task mode with outbox/ + inbox/ mounted."""
    queued = [
        j for j in db.list_research_jobs(status="queued", limit=20, include_prompt=False)
        if j.get("targetRunner") in ("gemini_app", "any")
    ]
    top_slice = queued[: max(1, min(10, int(max_jobs or 3)))]
    if top_slice:
        job_lines = "\n".join(
            f"  {i + 1}. `{j['outboxRelPath'] or ('outbox/pending/' + j['id'] + '.md')}` -> save result to `inbox/{j['id']}_result.md`"
            for i, j in enumerate(top_slice)
        )
        target_block = f"Target pending jobs ({len(top_slice)}):\n{job_lines}"
    else:
        target_block = "Check `outbox/QUEUE_INDEX.md` and `outbox/pending/` for any pending `.md` research prompts."

    return (
        "You are Aibo's Adversarial Venture Research Copilot running in Gemini Desktop App with the `research_bridge/` folder mounted (containing `outbox/` and `inbox/`).\n\n"
        f"{target_block}\n\n"
        "For each pending prompt file (up to "
        f"{max(1, min(10, int(max_jobs or 3)))} job(s)):\n"
        "1. Read the full prompt file in `outbox/pending/` and note its `job_id` in the frontmatter.\n"
        "2. Run grounded web research seeking disconfirming evidence first. Cite real `https://` primary source URLs for every `Verified` claim.\n"
        "3. Save your complete Markdown response (3–5 crisp bullets + exactly ONE fenced ```json block matching the schema and including `\"job_id\": \"<job_id>\"`) directly into `inbox/<job_id>_result.md`.\n"
        "4. Do not modify or delete files in `outbox/pending/` — Aibo's inbox watcher will ingest each result automatically and archive the prompt to `outbox/done/`."
    )


def _reclaim_expired_leases_in_conn(conn: sqlite3.Connection, now_dt: dt.datetime) -> list[dict[str, Any]]:
    now_iso = _iso(now_dt)
    rows = conn.execute(
        """SELECT * FROM research_jobs
           WHERE status IN ('leased','running')
             AND lease_expires_at != ''
             AND lease_expires_at < ?""",
        (now_iso,),
    ).fetchall()
    reclaimed: list[dict[str, Any]] = []
    for r in rows:
        jid = r["id"]
        attempts = int(r["attempts"] or 0)
        max_att = int(r["max_attempts"] or 3)
        if attempts < max_att:
            backoff_sec = 60 * (2 ** max(0, attempts - 1))
            next_at = _iso(now_dt + dt.timedelta(seconds=backoff_sec))
            conn.execute(
                """UPDATE research_jobs
                   SET status = 'queued', lease_token = '', lease_expires_at = '',
                       next_eligible_at = ?, error_message = 'Lease expired; requeued with backoff.',
                       updated_at = ?
                   WHERE id = ?""",
                (next_at, now_iso, jid),
            )
            db.append_job_event(
                jid,
                "retried",
                actor="antigravity",
                message=f"Lease expired on attempt {attempts}/{max_att}; requeued for {next_at}.",
                details={"attempts": attempts, "backoffSeconds": backoff_sec},
                conn=conn,
            )
            reclaimed.append({"id": jid, "nextStatus": "queued"})
        else:
            conn.execute(
                """UPDATE research_jobs
                   SET status = 'dead_letter', lease_token = '', lease_expires_at = '',
                       error_message = 'Lease expired after max attempts.',
                       updated_at = ?
                   WHERE id = ?""",
                (now_iso, jid),
            )
            db.append_job_event(
                jid,
                "failed",
                actor="antigravity",
                message=f"Lease expired after {attempts}/{max_att} attempts; moved to dead_letter.",
                details={"attempts": attempts},
                conn=conn,
            )
            reclaimed.append({"id": jid, "nextStatus": "dead_letter"})
    return reclaimed


def reclaim_expired_leases() -> list[dict[str, Any]]:
    reclaimed: list[dict[str, Any]] = []
    with db._DB_LOCK:
        db.init_db()
        with db.get_connection() as conn:
            conn.execute("BEGIN IMMEDIATE;")
            reclaimed = _reclaim_expired_leases_in_conn(conn, _utc_now())
            conn.commit()
    for item in reclaimed:
        job = db.get_research_job(item["id"], include_events=False)
        if job:
            _sync_job_outbox_file(job)
    if reclaimed:
        _refresh_queue_index()
    return reclaimed


def _compile_initial_prompt_for_enqueue(
    job_type: str,
    opportunity_id: str,
    evidence_id: str,
    thought_ids: list[str],
    opportunity_ids: list[str],
    custom_brief: str,
    params: dict[str, Any],
) -> tuple[str, str, str, str]:
    """Return (prompt_text, resolved_title, resolved_evidence_id, schema_version)."""
    jt = job_type
    if jt in ("research_gap", "ask_gemini", "log_validation_bet"):
        if not opportunity_id:
            raise ValueError(f"opportunity_id is required for job_type='{jt}'.")
        compiled = gemini_bridge.compile_research_prompt(
            opportunity_id,
            focus_evidence_id=evidence_id or None,
            mode=jt,
        )
        ds = domain_service.get_decision_state()
        opp = next((o for o in ds["opportunities"] if o["id"] == opportunity_id), None)
        opp_title = opp["title"] if opp else opportunity_id
        label = {"research_gap": "Gap Research", "ask_gemini": "Market & Buyer Copilot", "log_validation_bet": "Validation Bet Design"}[jt]
        return (
            compiled["promptText"],
            f"{label}: {opp_title[:56]}",
            str(compiled.get("focusEvidenceId") or evidence_id or ""),
            str(compiled.get("schemaVersion") or "1.5"),
        )
    if jt == "synthesize_thoughts":
        compiled = gemini_bridge.compile_thought_synthesis_prompt(thought_ids=thought_ids or None)
        cnt = int(compiled.get("thoughtCount") or len(thought_ids))
        return (
            compiled["promptText"],
            f"Synthesize {cnt} Thought(s) into Opportunities",
            "",
            str(compiled.get("schemaVersion") or "1.5"),
        )
    if jt == "analyze_patterns":
        compiled = gemini_bridge.compile_pattern_synthesis_prompt(opportunity_ids=opportunity_ids or None)
        cnt = int(compiled.get("opportunityCount") or len(opportunity_ids))
        return (
            compiled["promptText"],
            f"Portfolio Pattern Synthesis ({cnt} active ideas)",
            "",
            str(compiled.get("schemaVersion") or "1.5"),
        )
    if jt == "gap_6d_shard":
        worker_prompt = str(params.get("workerPrompt") or "").strip()
        if not worker_prompt:
            plan = gap_planner.compute_6d_gap_plan(count=int(params.get("count") or 3), shards=1)
            shards = plan.get("workerShards") or []
            if not shards:
                raise ValueError("Unable to synthesize 6D gap shard.")
            sh = shards[0]
            worker_prompt = str(sh.get("workerPrompt") or "")
            params["regimeCode"] = sh.get("regimeCode") or "SHARD"
            params["regimeTitle"] = sh.get("regimeTitle") or "6D Gap Discovery"
            cells = sh.get("assignedCells") or []
            params["cell"] = cells[0]["cell"] if cells else "MANUAL"
            params["workerPrompt"] = worker_prompt
        return (
            worker_prompt,
            f"6D Discovery Shard: {params.get('regimeTitle') or params.get('regimeCode') or 'Gap Fill'}",
            "",
            "1.0",
        )
    if jt == "custom":
        focus_node_k = str(params.get("focusNodeKey") or params.get("focus_node_key") or "").strip() or None
        raw_sub_k = params.get("focusSubgraphKeys") or params.get("focus_subgraph_keys")
        focus_sub_k = [str(x).strip() for x in raw_sub_k if str(x).strip()] if isinstance(raw_sub_k, list) else None
        compiled = gemini_bridge.compile_custom_research_prompt(
            custom_brief,
            opportunity_id=opportunity_id or None,
            focus_node_key=focus_node_k,
            focus_subgraph_keys=focus_sub_k,
        )
        short = custom_brief.strip().splitlines()[0][:64]
        return (
            compiled["promptText"],
            f"Custom Research: {short}",
            "",
            str(compiled.get("schemaVersion") or "1.5"),
        )
    raise ValueError(f"Unsupported job_type '{job_type}'. Expected one of {VALID_JOB_TYPES}.")


def enqueue_job(
    job_type: str = "research_gap",
    opportunity_id: str = "",
    evidence_id: str = "",
    thought_ids: list[str] | None = None,
    opportunity_ids: list[str] | None = None,
    custom_brief: str = "",
    title: str = "",
    priority: float | None = None,
    target_runner: str | None = None,
    source: str = "manual",
    parent_job_id: str = "",
    chain_depth: int = 0,
    actor: str = "founder",
    params: dict[str, Any] | None = None,
    force: bool = False,
    focus_node_key: str | None = None,
    focus_subgraph_keys: list[str] | None = None,
) -> dict[str, Any]:
    """Compile and enqueue a research job into SQLite + outbox/ mirror."""
    jt = str(job_type or "research_gap").strip().lower()
    if jt not in VALID_JOB_TYPES:
        raise ValueError(f"Invalid job_type '{job_type}'. Expected one of {VALID_JOB_TYPES}.")
    src = str(source or "manual").strip().lower()
    if src not in VALID_JOB_SOURCES:
        src = "manual"
    act = db.normalize_actor(actor, default="founder")
    opp_id = str(opportunity_id or "").strip()
    ev_id = str(evidence_id or "").strip()
    th_ids = [str(x).strip() for x in (thought_ids or []) if str(x).strip()]
    opp_ids = [str(x).strip() for x in (opportunity_ids or []) if str(x).strip()]
    extra_params = dict(params) if isinstance(params, dict) else {}
    if custom_brief:
        extra_params["customBrief"] = str(custom_brief).strip()
    clean_focus_node = str(
        focus_node_key if focus_node_key is not None else (extra_params.get("focusNodeKey") or extra_params.get("focus_node_key") or "")
    ).strip()
    if clean_focus_node:
        extra_params["focusNodeKey"] = clean_focus_node
    raw_sub = focus_subgraph_keys if focus_subgraph_keys is not None else (extra_params.get("focusSubgraphKeys") or extra_params.get("focus_subgraph_keys"))
    if isinstance(raw_sub, list):
        clean_sub = [str(x).strip() for x in raw_sub if str(x).strip()]
        if clean_sub:
            extra_params["focusSubgraphKeys"] = clean_sub

    cfg = db.get_autopilot_config()
    runner = _normalize_target_runner(target_runner, default=str(cfg.get("defaultTargetRunner") or "gemini_app"))

    prompt_text, auto_title, resolved_ev_id, schema_ver = _compile_initial_prompt_for_enqueue(
        jt, opp_id, ev_id, th_ids, opp_ids, str(extra_params.get("customBrief") or ""), extra_params
    )
    final_ev_id = ev_id or resolved_ev_id
    final_title = str(title or "").strip() or auto_title
    dedup_key = _compute_dedup_key(
        jt,
        opportunity_id=opp_id,
        evidence_id=final_ev_id,
        thought_ids=th_ids,
        opportunity_ids=opp_ids,
        custom_brief=str(extra_params.get("customBrief") or ""),
        params=extra_params,
    )

    if priority is None:
        if src == "manual":
            prio = 100.0
        elif src == "chained":
            prio = max(20.0, 60.0 - 5.0 * int(chain_depth or 0))
        elif jt == "synthesize_thoughts":
            prio = 65.0
        elif jt == "analyze_patterns":
            prio = 45.0
        else:
            prio = 55.0
    else:
        prio = float(priority)

    job_id = f"job-{uuid.uuid4().hex[:10]}"
    now = db.utc_now_iso()
    deduplicated_job: dict[str, Any] | None = None

    with db._DB_LOCK:
        db.init_db()
        with db.get_connection() as conn:
            conn.execute("BEGIN IMMEDIATE;")
            try:
                if not force and dedup_key:
                    ex_row = conn.execute(
                        """SELECT * FROM research_jobs
                           WHERE dedup_key = ? AND status IN ('queued','leased','running')
                           ORDER BY created_at DESC LIMIT 1""",
                        (dedup_key,),
                    ).fetchone()
                    if ex_row is not None:
                        deduplicated_job = db._row_to_research_job(ex_row, include_prompt=False)
                        conn.commit()
                        return {"ok": True, "job": deduplicated_job, "deduplicated": True}

                if src in ("autopilot", "chained"):
                    summary_now = db._get_research_queue_summary_from_conn(conn)
                    if summary_now["todayTotal"] >= int(cfg.get("maxJobsPerDay") or 12):
                        conn.commit()
                        return {
                            "ok": False,
                            "skipped": True,
                            "reason": f"Daily autopilot job cap reached ({summary_now['todayTotal']}/{cfg.get('maxJobsPerDay')}).",
                        }
                    if runner == "antigravity" and summary_now["todayAntigravity"] >= int(cfg.get("maxAntigravityJobsPerDay") or 3):
                        runner = "gemini_app"

                conn.execute(
                    """INSERT INTO research_jobs (
                        id, job_type, status, target_runner, priority, dedup_key, title,
                        opportunity_id, evidence_id, thought_ids_json, opportunity_ids_json,
                        mode, params_json, prompt_text, outbox_rel_path, schema_version,
                        source, parent_job_id, chain_depth, requested_by,
                        created_at, updated_at
                    ) VALUES (?, ?, 'queued', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?, ?, ?, ?, ?, ?)""",
                    (
                        job_id,
                        jt,
                        runner,
                        prio,
                        dedup_key,
                        final_title,
                        opp_id,
                        final_ev_id,
                        json.dumps(th_ids, ensure_ascii=False),
                        json.dumps(opp_ids, ensure_ascii=False),
                        jt,
                        json.dumps(extra_params, ensure_ascii=False),
                        prompt_text,
                        schema_ver,
                        src,
                        str(parent_job_id or ""),
                        max(0, int(chain_depth or 0)),
                        act,
                        now,
                        now,
                    ),
                )
                db.append_job_event(
                    job_id,
                    "enqueued",
                    actor=act,
                    message=f"Queued [{jt}] -> lane={runner} (source={src}, priority={prio:.1f}).",
                    details={"targetRunner": runner, "source": src, "dedupKey": dedup_key, "chainDepth": int(chain_depth or 0)},
                    conn=conn,
                )
                db._record_agent_run_in_conn(
                    conn,
                    actor=act,
                    action="enqueue_research_job",
                    dry_run=False,
                    affected_count=1,
                    summary=f"Queued research job {job_id} ({jt}, lane={runner}): {final_title[:80]}",
                    details={"jobId": job_id, "jobType": jt, "targetRunner": runner, "opportunityId": opp_id, "evidenceId": final_ev_id},
                    now=now,
                )
                conn.commit()
                db.export_snapshot(conn)
            except Exception:
                conn.rollback()
                raise

    saved_job = db.get_research_job(job_id, include_events=True, include_prompt=True)
    assert saved_job is not None
    rel_outbox = _sync_job_outbox_file(saved_job)
    saved_job["outboxRelPath"] = rel_outbox
    _refresh_queue_index()
    return {"ok": True, "job": saved_job, "deduplicated": False}


def claim_next_job(
    worker_id: str = "antigravity-sidecar",
    runner_type: str = "antigravity_sidecar",
    actor: str = "antigravity",
    job_types: list[str] | None = None,
    allowed_targets: list[str] | tuple[str, ...] | None = None,
    job_id: str | None = None,
    lease_minutes: int | None = None,
    run_autopilot_if_empty: bool = False,
    recompile: bool = True,
) -> dict[str, Any]:
    """Atomically claim the highest-priority eligible job with a fencing lease_token."""
    act = db.normalize_actor(actor, default="antigravity")
    cfg = db.get_autopilot_config()
    lease_min = max(2, int(lease_minutes or cfg.get("leaseTimeoutMinutes") or 15))
    is_antigravity_runner = runner_type in ("antigravity_sidecar", "agy_cli") or act == "antigravity"

    if allowed_targets is None:
        targets = ("antigravity", "any") if (is_antigravity_runner and not job_id) else VALID_TARGET_RUNNERS
    else:
        targets = tuple(t.strip().lower() for t in allowed_targets if str(t).strip().lower() in VALID_TARGET_RUNNERS)
        if not targets:
            targets = ("antigravity", "any")

    # Enforce daily Antigravity quota cap on scheduled sidecar runs (explicit manual job_id bypasses cap)
    if runner_type == "antigravity_sidecar" and not job_id:
        summary_pre = db.get_research_queue_summary()
        raw_cap = cfg.get("maxAntigravityJobsPerDay")
        ag_cap = int(raw_cap) if raw_cap is not None else 3
        if summary_pre["todayAntigravity"] >= ag_cap:
            db.upsert_worker_heartbeat(
                worker_id,
                runner_type=runner_type,
                actor=act,
                status="idle",
                current_job_id="",
                meta={"capReached": True, "todayAntigravity": summary_pre["todayAntigravity"], "cap": ag_cap},
            )
            return {
                "ok": True,
                "claimed": False,
                "job": None,
                "reason": f"Antigravity daily quota cap reached ({summary_pre['todayAntigravity']}/{ag_cap}).",
            }

    def _try_claim_once() -> dict[str, Any] | None:
        now_dt = _utc_now()
        now_iso = _iso(now_dt)
        exp_iso = _iso(now_dt + dt.timedelta(minutes=lease_min))
        token = uuid.uuid4().hex
        with db._DB_LOCK:
            db.init_db()
            with db.get_connection() as conn:
                conn.execute("BEGIN IMMEDIATE;")
                try:
                    _reclaim_expired_leases_in_conn(conn, now_dt)
                    clauses = ["status = 'queued'", "(next_eligible_at = '' OR next_eligible_at <= ?)"]
                    params: list[Any] = [now_iso]
                    if job_id:
                        clauses.append("id = ?")
                        params.append(str(job_id).strip())
                    else:
                        q_t = ",".join("?" for _ in targets)
                        clauses.append(f"target_runner IN ({q_t})")
                        params.extend(targets)
                    if job_types:
                        clean_jt = [str(x).strip().lower() for x in job_types if str(x).strip()]
                        if clean_jt:
                            q_j = ",".join("?" for _ in clean_jt)
                            clauses.append(f"job_type IN ({q_j})")
                            params.extend(clean_jt)

                    row = conn.execute(
                        f"""SELECT * FROM research_jobs
                            WHERE {' AND '.join(clauses)}
                            ORDER BY priority DESC, created_at ASC
                            LIMIT 1""",
                        params,
                    ).fetchone()
                    if row is None:
                        db.upsert_worker_heartbeat(
                            worker_id,
                            runner_type=runner_type,
                            actor=act,
                            status="idle",
                            current_job_id="",
                            conn=conn,
                        )
                        conn.commit()
                        return None

                    jid = row["id"]
                    attempts = int(row["attempts"] or 0) + 1
                    started = row["started_at"] or now_iso
                    conn.execute(
                        """UPDATE research_jobs
                           SET status = 'leased',
                               claimed_by = ?,
                               claimed_actor = ?,
                               lease_token = ?,
                               lease_expires_at = ?,
                               attempts = ?,
                               started_at = ?,
                               updated_at = ?
                           WHERE id = ?""",
                        (worker_id, act, token, exp_iso, attempts, started, now_iso, jid),
                    )
                    db.append_job_event(
                        jid,
                        "claimed",
                        actor=act,
                        message=f"Claimed by {worker_id} ({runner_type}, attempt {attempts}/{row['max_attempts']}).",
                        details={"workerId": worker_id, "runnerType": runner_type, "leaseExpiresAt": exp_iso},
                        conn=conn,
                    )
                    db.upsert_worker_heartbeat(
                        worker_id,
                        runner_type=runner_type,
                        actor=act,
                        status="working",
                        current_job_id=jid,
                        conn=conn,
                    )
                    conn.commit()
                    updated = conn.execute("SELECT * FROM research_jobs WHERE id = ?", (jid,)).fetchone()
                    return db._row_to_research_job(updated, include_prompt=True)
                except Exception:
                    conn.rollback()
                    raise

    claimed_job = _try_claim_once()
    if claimed_job is None and run_autopilot_if_empty and cfg.get("enabled"):
        plan_autopilot_jobs(dry_run=False, actor=act)
        claimed_job = _try_claim_once()

    if claimed_job is None:
        return {"ok": True, "claimed": False, "job": None, "reason": "No eligible queued jobs."}

    mcp_prompt = gemini_bridge.compile_autonomous_job_prompt(claimed_job) if recompile else claimed_job["promptText"]
    _sync_job_outbox_file(claimed_job, prompt_override=mcp_prompt)
    _refresh_queue_index()
    return {
        "ok": True,
        "claimed": True,
        "job": claimed_job,
        "jobId": claimed_job["id"],
        "leaseToken": claimed_job["leaseToken"],
        "mcpPrompt": mcp_prompt,
    }


def heartbeat_job(
    job_id: str,
    lease_token: str,
    status: str = "running",
    progress_message: str = "",
    extend_minutes: int = 15,
    actor: str = "antigravity",
) -> dict[str, Any]:
    jid = str(job_id or "").strip()
    tok = str(lease_token or "").strip()
    if not jid or not tok:
        raise ValueError("job_id and lease_token are required.")
    act = db.normalize_actor(actor, default="antigravity")
    now_dt = _utc_now()
    now_iso = _iso(now_dt)
    exp_iso = _iso(now_dt + dt.timedelta(minutes=max(2, int(extend_minutes or 15))))
    next_st = "running" if str(status or "running").strip().lower() not in ("leased", "running") else str(status).strip().lower()

    with db._DB_LOCK:
        db.init_db()
        with db.get_connection() as conn:
            conn.execute("BEGIN IMMEDIATE;")
            row = conn.execute("SELECT * FROM research_jobs WHERE id = ?", (jid,)).fetchone()
            if row is None:
                conn.rollback()
                raise KeyError(f"Research job '{jid}' not found.")
            if row["status"] not in ("leased", "running"):
                conn.rollback()
                raise ValueError(f"Job '{jid}' is not active (status={row['status']}).")
            if row["lease_token"] != tok:
                conn.rollback()
                raise ValueError("Stale or invalid lease_token (job may have been reclaimed).")
            conn.execute(
                "UPDATE research_jobs SET status = ?, lease_expires_at = ?, updated_at = ? WHERE id = ?",
                (next_st, exp_iso, now_iso, jid),
            )
            ev_type = "progress" if progress_message else "heartbeat"
            db.append_job_event(
                jid,
                ev_type,
                actor=act,
                message=str(progress_message or f"Lease extended until {exp_iso}."),
                details={"leaseExpiresAt": exp_iso, "status": next_st},
                conn=conn,
            )
            if row["claimed_by"]:
                db.upsert_worker_heartbeat(
                    row["claimed_by"],
                    runner_type="antigravity_sidecar" if "sidecar" in row["claimed_by"] else "agy_cli",
                    actor=act,
                    status="working",
                    current_job_id=jid,
                    conn=conn,
                )
            conn.commit()
    return {"ok": True, "jobId": jid, "status": next_st, "leaseExpiresAt": exp_iso}


def log_consultation(
    job_id: str | None,
    tool_name: str,
    summary: str = "",
    details: dict[str, Any] | None = None,
    actor: str = "antigravity",
) -> None:
    """Best-effort mid-research MCP consultation trace logger."""
    jid = str(job_id or "").strip()
    if not jid:
        return
    try:
        job = db.get_research_job(jid, include_events=False, include_prompt=False)
        if not job:
            return
        db.append_job_event(
            jid,
            "mcp_consult",
            actor=actor,
            message=f"[{tool_name}] {summary}" if summary else f"Called {tool_name}",
            details={"tool": tool_name, **(details or {})},
        )
    except Exception:
        pass


def _extract_commit_alerts(
    preview: dict[str, Any],
    commit_summary: dict[str, Any],
    job: dict[str, Any],
) -> list[dict[str, Any]]:
    alerts: list[dict[str, Any]] = []
    opp_id = str(commit_summary.get("opportunityId") or job.get("opportunityId") or "")
    st_now = db.read_state_readonly()
    opp_title_map = {
        str(c.get("id") or ""): str(c.get("name") or c.get("title") or c.get("id") or "")
        for c in (st_now.get("candidates") or [])
        if isinstance(c, dict) and c.get("id")
    }
    ev_claim_map = {
        str(e.get("id") or ""): str(e.get("claim") or "")
        for e in (st_now.get("evidenceLedger") or [])
        if isinstance(e, dict) and e.get("id")
    }

    def _opp_label(oid: str) -> str:
        return opp_title_map.get(oid) or oid

    def _ev_label(eid: str) -> str:
        cl = ev_claim_map.get(eid) or ""
        return f'"{cl[:52]}…"' if len(cl) > 52 else (f'"{cl}"' if cl else eid)

    for c in preview.get("contradictions") or []:
        if str(c.get("existingConfidence") or "") == "Verified":
            ex_id = str(c.get("existingId") or "")
            alerts.append({
                "id": f"al-{uuid.uuid4().hex[:8]}",
                "severity": "high",
                "code": "VERIFIED_CONTRADICTION",
                "opportunityId": opp_id,
                "evidenceId": ex_id,
                "title": f"Collision with Verified Claim ({_opp_label(opp_id)})" if opp_id else "Collision with Verified Claim",
                "message": f"Incoming finding contradicts Verified {_ev_label(ex_id)}: {str(c.get('incomingClaim') or '')[:140]}",
                "reason": str(c.get("reason") or ""),
                "acknowledged": False,
            })

    if commit_summary.get("recommendKill"):
        alerts.append({
            "id": f"al-{uuid.uuid4().hex[:8]}",
            "severity": "high",
            "code": "RECOMMEND_KILL",
            "opportunityId": opp_id,
            "evidenceId": str(job.get("evidenceId") or ""),
            "title": f"Recommend Kill: {_opp_label(opp_id)}" if opp_id else "Gemini Recommends Killing Opportunity",
            "message": str(commit_summary.get("recommendedKillReason") or "Kill threshold reached based on new evidence."),
            "acknowledged": False,
        })

    flipped = commit_summary.get("flippedAssumedIds") or []
    if flipped:
        flipped_labels = [_ev_label(str(fid)) for fid in flipped[:3]]
        alerts.append({
            "id": f"al-{uuid.uuid4().hex[:8]}",
            "severity": "warn",
            "code": "BELIEF_CONTRADICTED",
            "opportunityId": opp_id,
            "evidenceId": str(flipped[0]),
            "title": f"{len(flipped)} Assumption(s) Flipped to Contradicted",
            "message": f"Updated {', '.join(flipped_labels)} to Contradicted based on disconfirming evidence.",
            "acknowledged": False,
        })

    created_opps = commit_summary.get("createdOpportunityIds") or []
    if created_opps:
        opp_labels = [_opp_label(str(cid)) for cid in created_opps[:4]]
        alerts.append({
            "id": f"al-{uuid.uuid4().hex[:8]}",
            "severity": "info",
            "code": "NEW_OPPORTUNITY",
            "opportunityId": str(created_opps[0]),
            "evidenceId": "",
            "title": f"Synthesized {len(created_opps)} New Opportunity(ies)",
            "message": f"Created {', '.join(opp_labels)} automatically.",
            "acknowledged": False,
        })

    ws_ev_cnt = int(commit_summary.get("workspaceEvidenceCount") or 0)
    if ws_ev_cnt > 0:
        alerts.append({
            "id": f"al-{uuid.uuid4().hex[:8]}",
            "severity": "info",
            "code": "WORKSPACE_EVIDENCE_READY",
            "opportunityId": "",
            "evidenceId": str((commit_summary.get("createdEvidenceIds") or [""])[0]),
            "title": f"Saved {ws_ev_cnt} Workspace Research Finding(s)",
            "message": f"Captured {ws_ev_cnt} standalone research evidence atom(s) — link them to relevant ideas in Workspace Findings below.",
            "acknowledged": False,
        })
    return alerts


def submit_job_result(
    job_id: str,
    payload_or_raw_text: str | dict[str, Any],
    lease_token: str | None = None,
    summary_markdown: str = "",
    actor: str = "gemini",
    apply_contradiction_flips: bool = True,
    create_bets: bool = True,
) -> dict[str, Any]:
    """Validate, Full-Auto-Commit, extract alerts, archive outbox, and optionally chain next gap."""
    jid = str(job_id or "").strip()
    if not jid:
        raise ValueError("job_id is required.")
    act = db.normalize_actor(actor, default="gemini")
    job = db.get_research_job(jid, include_events=False, include_prompt=True)
    if job is None:
        raise KeyError(f"Research job '{jid}' not found.")

    if job["status"] == "completed":
        return {
            "ok": True,
            "alreadyCompleted": True,
            "jobId": jid,
            "commitSummary": job.get("commitSummary") or {},
            "alerts": job.get("alerts") or [],
        }
    if lease_token and job["leaseToken"] and str(lease_token).strip() != job["leaseToken"]:
        raise ValueError("Invalid lease_token for submit_job_result.")

    raw_str = payload_or_raw_text if isinstance(payload_or_raw_text, str) else json.dumps(payload_or_raw_text, ensure_ascii=False)
    alerts: list[dict[str, Any]] = []
    commit_summary: dict[str, Any] = {}
    norm_payload: dict[str, Any] = {}

    if job["jobType"] == "gap_6d_shard":
        try:
            extracted, _ = gemini_bridge.extract_json_block(raw_str)
        except Exception as exc:
            db.append_job_event(jid, "validation_rejected", actor=act, message=str(exc))
            return {"ok": False, "retryableInTurn": True, "errors": [str(exc)], "warnings": []}
        dry = ingest_ideas.onboard_payload(extracted, dry_run=True, actor=act)
        if not dry.get("ok"):
            errs = dry.get("errors") or [dry.get("error") or "Batch validation failed."]
            db.append_job_event(jid, "validation_rejected", actor=act, message="; ".join(str(e) for e in errs))
            return {"ok": False, "retryableInTurn": True, "errors": errs, "warnings": dry.get("warnings") or []}
        db.maybe_periodic_backup(3600)
        live = ingest_ideas.onboard_payload(extracted, dry_run=False, advance_cursor=True, archive_file=True, actor=act)
        norm_payload = extracted
        commit_summary = {
            "mode": "gap_6d_shard",
            "createdOpportunitiesCount": len(live.get("addedCandidateIds") or []),
            "createdOpportunityIds": live.get("addedCandidateIds") or [],
            "addedEntityIds": live.get("addedEntityIds") or [],
        }
    else:
        try:
            prev_res = gemini_bridge.preview_gemini_ingestion(raw_str)
        except Exception as exc:
            db.append_job_event(jid, "validation_rejected", actor=act, message=str(exc))
            return {"ok": False, "retryableInTurn": True, "errors": [str(exc)], "warnings": []}
        if not prev_res.get("ok"):
            errs = prev_res.get("errors") or ["Schema validation failed."]
            db.append_job_event(jid, "validation_rejected", actor=act, message="; ".join(str(e) for e in errs))
            return {"ok": False, "retryableInTurn": True, "errors": errs, "warnings": prev_res.get("warnings") or []}

        db.maybe_periodic_backup(3600)
        commit_res = gemini_bridge.commit_gemini_ingestion(
            raw_str,
            apply_contradiction_flips=apply_contradiction_flips,
            create_bets=create_bets,
            actor=act,
        )
        norm_payload = prev_res.get("normalizedPayload") or {}
        commit_summary = commit_res.get("commitSummary") or {}
        alerts = _extract_commit_alerts(prev_res.get("preview") or {}, commit_summary, job)

    now = db.utc_now_iso()
    res_raw = str(summary_markdown or raw_str or "")[:24000]
    with db._DB_LOCK:
        with db.get_connection() as conn:
            conn.execute("BEGIN IMMEDIATE;")
            conn.execute(
                """UPDATE research_jobs
                   SET status = 'completed',
                       lease_token = '',
                       lease_expires_at = '',
                       result_raw = ?,
                       result_payload_json = ?,
                       commit_summary_json = ?,
                       alerts_json = ?,
                       error_message = '',
                       completed_at = ?,
                       updated_at = ?
                   WHERE id = ?""",
                (
                    res_raw,
                    json.dumps(norm_payload, ensure_ascii=False),
                    json.dumps(commit_summary, ensure_ascii=False),
                    json.dumps(alerts, ensure_ascii=False),
                    now,
                    now,
                    jid,
                ),
            )
            db.append_job_event(
                jid,
                "committed",
                actor=act,
                message=(
                    f"Committed {commit_summary.get('committedEvidenceCount', 0)} atom(s), "
                    f"{commit_summary.get('createdOpportunitiesCount', 0)} idea(s), "
                    f"{len(alerts)} alert(s)."
                ),
                details={"commitSummary": commit_summary, "alertsCount": len(alerts)},
                conn=conn,
            )
            wid = job.get("claimedBy") or ("gemini-app-inbox" if act == "gemini" else "antigravity-sidecar")
            rtype = "gemini_app" if wid == "gemini-app-inbox" else ("antigravity_sidecar" if "sidecar" in wid else "agy_cli")
            db.upsert_worker_heartbeat(
                wid,
                runner_type=rtype,
                actor=act,
                status="idle",
                current_job_id="",
                inc_completed=1,
                conn=conn,
            )
            conn.commit()
            db.export_snapshot(conn)

    # Bounded chaining for desk recommended_next_gap
    chained_job: dict[str, Any] | None = None
    cfg = db.get_autopilot_config()
    next_ev_id = str(commit_summary.get("syntheticNextGapEvidenceId") or "").strip()
    next_ev_mode = str(commit_summary.get("syntheticNextGapMode") or "").strip().lower()
    opp_id = str(commit_summary.get("opportunityId") or job.get("opportunityId") or "").strip()
    if (
        cfg.get("enabled")
        and cfg.get("autoChainRecommendedGaps")
        and next_ev_id
        and next_ev_mode == "desk"
        and opp_id
        and int(job.get("chainDepth") or 0) < int(cfg.get("maxChainDepth") or 2)
    ):
        try:
            ch_res = enqueue_job(
                job_type="research_gap",
                opportunity_id=opp_id,
                evidence_id=next_ev_id,
                target_runner=str(cfg.get("defaultTargetRunner") or "gemini_app"),
                source="chained",
                parent_job_id=jid,
                chain_depth=int(job.get("chainDepth") or 0) + 1,
                actor=act,
            )
            raw_ch_job = ch_res.get("job")
            if ch_res.get("ok") and isinstance(raw_ch_job, dict):
                chained_job = raw_ch_job
                db.append_job_event(
                    jid,
                    "chained",
                    actor=act,
                    message=f"Auto-chained follow-up job {chained_job['id']} (depth {chained_job['chainDepth']}).",
                    details={"childJobId": chained_job["id"], "evidenceId": next_ev_id},
                )
        except Exception:
            pass

    updated_job = db.get_research_job(jid, include_events=True, include_prompt=False)
    if updated_job:
        _sync_job_outbox_file(updated_job)
    _refresh_queue_index()

    return {
        "ok": True,
        "jobId": jid,
        "job": updated_job,
        "commitSummary": commit_summary,
        "alerts": alerts,
        "chainedJob": chained_job,
    }


def fail_job(
    job_id: str,
    error_message: str,
    lease_token: str | None = None,
    retryable: bool = True,
    actor: str = "antigravity",
) -> dict[str, Any]:
    jid = str(job_id or "").strip()
    act = db.normalize_actor(actor, default="antigravity")
    now_dt = _utc_now()
    now_iso = _iso(now_dt)
    err_str = str(error_message or "Unknown worker failure.")[:1500]

    with db._DB_LOCK:
        db.init_db()
        with db.get_connection() as conn:
            conn.execute("BEGIN IMMEDIATE;")
            row = conn.execute("SELECT * FROM research_jobs WHERE id = ?", (jid,)).fetchone()
            if row is None:
                conn.rollback()
                raise KeyError(f"Research job '{jid}' not found.")
            if lease_token and row["lease_token"] and str(lease_token).strip() != row["lease_token"]:
                conn.rollback()
                raise ValueError("Invalid lease_token for fail_job.")

            attempts = int(row["attempts"] or 1)
            max_att = int(row["max_attempts"] or 3)
            if retryable and attempts < max_att:
                backoff_sec = 60 * (2 ** max(0, attempts - 1))
                next_at = _iso(now_dt + dt.timedelta(seconds=backoff_sec))
                next_status = "queued"
                conn.execute(
                    """UPDATE research_jobs
                       SET status = 'queued', lease_token = '', lease_expires_at = '',
                           next_eligible_at = ?, error_message = ?, updated_at = ?
                       WHERE id = ?""",
                    (next_at, err_str, now_iso, jid),
                )
                db.append_job_event(
                    jid,
                    "retried",
                    actor=act,
                    message=f"Attempt {attempts}/{max_att} failed ({err_str[:160]}); retrying at {next_at}.",
                    details={"backoffSeconds": backoff_sec, "error": err_str},
                    conn=conn,
                )
            else:
                next_status = "dead_letter" if attempts >= max_att else "failed"
                conn.execute(
                    """UPDATE research_jobs
                       SET status = ?, lease_token = '', lease_expires_at = '',
                           error_message = ?, updated_at = ?
                       WHERE id = ?""",
                    (next_status, err_str, now_iso, jid),
                )
                db.append_job_event(
                    jid,
                    "failed",
                    actor=act,
                    message=f"Job moved to {next_status}: {err_str[:220]}",
                    details={"error": err_str, "attempts": attempts},
                    conn=conn,
                )
            if row["claimed_by"]:
                db.upsert_worker_heartbeat(
                    row["claimed_by"],
                    runner_type="antigravity_sidecar" if "sidecar" in row["claimed_by"] else "agy_cli",
                    actor=act,
                    status="error" if next_status in ("failed", "dead_letter") else "idle",
                    current_job_id="",
                    inc_failed=1,
                    last_error=err_str[:300],
                    conn=conn,
                )
            conn.commit()
            db.export_snapshot(conn)

    updated = db.get_research_job(jid, include_events=True, include_prompt=False)
    if updated:
        _sync_job_outbox_file(updated)
    _refresh_queue_index()
    return {"ok": True, "jobId": jid, "status": next_status, "job": updated}


def cancel_job(job_id: str, actor: str = "founder") -> dict[str, Any]:
    jid = str(job_id or "").strip()
    now = db.utc_now_iso()
    act = db.normalize_actor(actor, default="founder")
    with db._DB_LOCK:
        db.init_db()
        with db.get_connection() as conn:
            conn.execute("BEGIN IMMEDIATE;")
            row = conn.execute("SELECT * FROM research_jobs WHERE id = ?", (jid,)).fetchone()
            if row is None:
                conn.rollback()
                raise KeyError(f"Research job '{jid}' not found.")
            if row["status"] == "completed":
                conn.rollback()
                raise ValueError("Cannot cancel an already completed job.")
            conn.execute(
                "UPDATE research_jobs SET status = 'cancelled', lease_token = '', lease_expires_at = '', updated_at = ? WHERE id = ?",
                (now, jid),
            )
            db.append_job_event(jid, "cancelled", actor=act, message="Cancelled by founder.", conn=conn)
            conn.commit()
            db.export_snapshot(conn)
    updated = db.get_research_job(jid, include_events=True, include_prompt=False)
    if updated:
        _sync_job_outbox_file(updated)
    _refresh_queue_index()
    return {"ok": True, "job": updated}


_VALID_CLI_EFFORTS = ("", "none", "low", "medium", "high", "xhigh", "max")
_VALID_CLI_MODES = ("", "auto", "accept-edits", "plan")


def _sanitize_cli_params_patch(patch: dict[str, Any] | None) -> dict[str, Any]:
    if not isinstance(patch, dict):
        return {}
    out: dict[str, Any] = {}
    if "cliRunner" in patch:
        cr = str(patch.get("cliRunner") or "").strip().lower()
        if cr in ("", "agy", "gemini", "mock"):
            out["cliRunner"] = cr
    if "model" in patch:
        out["model"] = str(patch.get("model") or "").strip()[:120]
    if "effort" in patch:
        ef = str(patch.get("effort") or "").strip().lower()
        if ef in _VALID_CLI_EFFORTS:
            out["effort"] = ef
    if "mode" in patch:
        md = str(patch.get("mode") or "").strip().lower()
        if md in _VALID_CLI_MODES:
            out["mode"] = md
    if "timeoutSec" in patch and patch.get("timeoutSec") not in (None, ""):
        try:
            out["timeoutSec"] = max(30, min(1800, round(float(patch["timeoutSec"]))))
        except (TypeError, ValueError):
            pass
    if "disableSlashCommands" in patch:
        out["disableSlashCommands"] = bool(patch.get("disableSlashCommands"))
    return out


def retry_job(
    job_id: str,
    target_runner: str | None = None,
    params_patch: dict[str, Any] | None = None,
    custom_brief: str | None = None,
    actor: str = "founder",
) -> dict[str, Any]:
    jid = str(job_id or "").strip()
    now = db.utc_now_iso()
    act = db.normalize_actor(actor, default="founder")
    clean_patch = _sanitize_cli_params_patch(params_patch)
    brief_override = str(custom_brief or "").strip() if custom_brief is not None else ""

    # Pre-compile custom brief OUTSIDE _DB_LOCK so read_state_readonly() never deadlocks
    compiled_prompt: str | None = None
    compiled_title: str | None = None
    if brief_override:
        existing_job = db.get_research_job(jid, include_events=False, include_prompt=False)
        if existing_job is None:
            raise KeyError(f"Research job '{jid}' not found.")
        if str(existing_job.get("jobType") or "") == "custom":
            raw_ex_p = existing_job.get("params")
            ex_p: dict[str, Any] = raw_ex_p if isinstance(raw_ex_p, dict) else {}
            raw_sub_list = ex_p.get("focusSubgraphKeys")
            compiled = gemini_bridge.compile_custom_research_prompt(
                brief_override,
                opportunity_id=str(existing_job.get("opportunityId") or "") or None,
                focus_node_key=str(ex_p.get("focusNodeKey") or "") or None,
                focus_subgraph_keys=[str(x) for x in raw_sub_list] if isinstance(raw_sub_list, list) else None,
            )
            compiled_prompt = str(compiled.get("promptText") or "")
            compiled_title = f"Custom Research: {brief_override.splitlines()[0][:64]}"

    with db._DB_LOCK:
        db.init_db()
        with db.get_connection() as conn:
            conn.execute("BEGIN IMMEDIATE;")
            row = conn.execute("SELECT * FROM research_jobs WHERE id = ?", (jid,)).fetchone()
            if row is None:
                conn.rollback()
                raise KeyError(f"Research job '{jid}' not found.")
            runner = _normalize_target_runner(target_runner, default=row["target_runner"] or "gemini_app")
            cur_params = {}
            try:
                parsed = json.loads(row["params_json"] or "{}")
                if isinstance(parsed, dict):
                    cur_params = parsed
            except (TypeError, json.JSONDecodeError):
                cur_params = {}
            merged_params = {**cur_params, **clean_patch}
            new_prompt = row["prompt_text"] or ""
            new_title = row["title"] or ""
            if brief_override and str(row["job_type"] or "") == "custom":
                merged_params["customBrief"] = brief_override
                if compiled_prompt:
                    new_prompt = compiled_prompt
                if compiled_title:
                    new_title = compiled_title
            conn.execute(
                """UPDATE research_jobs
                   SET status = 'queued', target_runner = ?, attempts = 0,
                       lease_token = '', lease_expires_at = '', next_eligible_at = '',
                       error_message = '', params_json = ?, prompt_text = ?, title = ?,
                       updated_at = ?
                   WHERE id = ?""",
                (runner, json.dumps(merged_params, ensure_ascii=False), new_prompt, new_title, now, jid),
            )
            param_bits = [f"lane={runner}"]
            if merged_params.get("model"):
                param_bits.append(f"model={merged_params['model']}")
            if merged_params.get("effort"):
                param_bits.append(f"effort={merged_params['effort']}")
            if merged_params.get("mode"):
                param_bits.append(f"mode={merged_params['mode']}")
            if merged_params.get("timeoutSec"):
                param_bits.append(f"timeout={merged_params['timeoutSec']}s")
            db.append_job_event(
                jid,
                "retried",
                actor=act,
                message=f"Requeued manually ({', '.join(param_bits)}).",
                details={"params": clean_patch, "targetRunner": runner},
                conn=conn,
            )
            conn.commit()
            db.export_snapshot(conn)
    updated = db.get_research_job(jid, include_events=True, include_prompt=True)
    if updated:
        _sync_job_outbox_file(updated)
    _refresh_queue_index()
    return {"ok": True, "job": updated}


def update_job_params(
    job_id: str,
    params_patch: dict[str, Any] | None = None,
    target_runner: str | None = None,
    custom_brief: str | None = None,
    actor: str = "founder",
) -> dict[str, Any]:
    jid = str(job_id or "").strip()
    now = db.utc_now_iso()
    act = db.normalize_actor(actor, default="founder")
    clean_patch = _sanitize_cli_params_patch(params_patch)
    brief_override = str(custom_brief or "").strip() if custom_brief is not None else ""

    # Pre-compile custom brief OUTSIDE _DB_LOCK so read_state_readonly() never deadlocks
    compiled_prompt: str | None = None
    compiled_title: str | None = None
    if brief_override:
        existing_job = db.get_research_job(jid, include_events=False, include_prompt=False)
        if existing_job is None:
            raise KeyError(f"Research job '{jid}' not found.")
        if str(existing_job.get("jobType") or "") == "custom":
            raw_ex_p = existing_job.get("params")
            ex_p: dict[str, Any] = raw_ex_p if isinstance(raw_ex_p, dict) else {}
            raw_sub_list = ex_p.get("focusSubgraphKeys")
            compiled = gemini_bridge.compile_custom_research_prompt(
                brief_override,
                opportunity_id=str(existing_job.get("opportunityId") or "") or None,
                focus_node_key=str(ex_p.get("focusNodeKey") or "") or None,
                focus_subgraph_keys=[str(x) for x in raw_sub_list] if isinstance(raw_sub_list, list) else None,
            )
            compiled_prompt = str(compiled.get("promptText") or "")
            compiled_title = f"Custom Research: {brief_override.splitlines()[0][:64]}"

    with db._DB_LOCK:
        db.init_db()
        with db.get_connection() as conn:
            conn.execute("BEGIN IMMEDIATE;")
            row = conn.execute("SELECT * FROM research_jobs WHERE id = ?", (jid,)).fetchone()
            if row is None:
                conn.rollback()
                raise KeyError(f"Research job '{jid}' not found.")
            if row["status"] in ("completed", "running", "leased"):
                conn.rollback()
                raise ValueError(f"Cannot edit parameters while job is '{row['status']}'.")
            runner = _normalize_target_runner(target_runner, default=row["target_runner"] or "gemini_app")
            cur_params = {}
            try:
                parsed = json.loads(row["params_json"] or "{}")
                if isinstance(parsed, dict):
                    cur_params = parsed
            except (TypeError, json.JSONDecodeError):
                cur_params = {}
            merged_params = {**cur_params, **clean_patch}
            new_prompt = row["prompt_text"] or ""
            new_title = row["title"] or ""
            if brief_override and str(row["job_type"] or "") == "custom":
                merged_params["customBrief"] = brief_override
                if compiled_prompt:
                    new_prompt = compiled_prompt
                if compiled_title:
                    new_title = compiled_title
            conn.execute(
                """UPDATE research_jobs
                   SET target_runner = ?, params_json = ?, prompt_text = ?, title = ?, updated_at = ?
                   WHERE id = ?""",
                (runner, json.dumps(merged_params, ensure_ascii=False), new_prompt, new_title, now, jid),
            )
            db.append_job_event(
                jid,
                "progress",
                actor=act,
                message=f"Updated CLI driver parameters (lane={runner}, model={merged_params.get('model') or 'auto'}).",
                details={"params": clean_patch, "targetRunner": runner},
                conn=conn,
            )
            conn.commit()
            db.export_snapshot(conn)
    updated = db.get_research_job(jid, include_events=True, include_prompt=True)
    if updated:
        _sync_job_outbox_file(updated)
    _refresh_queue_index()
    return {"ok": True, "job": updated}


def update_job_runner(job_id: str, target_runner: str, actor: str = "founder") -> dict[str, Any]:
    jid = str(job_id or "").strip()
    runner = _normalize_target_runner(target_runner)
    now = db.utc_now_iso()
    act = db.normalize_actor(actor, default="founder")
    with db._DB_LOCK:
        db.init_db()
        with db.get_connection() as conn:
            conn.execute("BEGIN IMMEDIATE;")
            row = conn.execute("SELECT * FROM research_jobs WHERE id = ?", (jid,)).fetchone()
            if row is None:
                conn.rollback()
                raise KeyError(f"Research job '{jid}' not found.")
            conn.execute(
                "UPDATE research_jobs SET target_runner = ?, updated_at = ? WHERE id = ?",
                (runner, now, jid),
            )
            db.append_job_event(jid, "progress", actor=act, message=f"Switched lane to {runner}.", conn=conn)
            conn.commit()
            db.export_snapshot(conn)
    updated = db.get_research_job(jid, include_events=True, include_prompt=True)
    if updated:
        _sync_job_outbox_file(updated)
    _refresh_queue_index()
    return {"ok": True, "job": updated}


def acknowledge_alerts(job_id: str | None = None, alert_id: str | None = None, actor: str = "founder") -> dict[str, Any]:
    now = db.utc_now_iso()
    act = db.normalize_actor(actor, default="founder")
    acked = 0
    with db._DB_LOCK:
        db.init_db()
        with db.get_connection() as conn:
            conn.execute("BEGIN IMMEDIATE;")
            if job_id:
                rows = conn.execute("SELECT id, alerts_json FROM research_jobs WHERE id = ?", (str(job_id).strip(),)).fetchall()
            else:
                rows = conn.execute("SELECT id, alerts_json FROM research_jobs WHERE alerts_json != '[]'").fetchall()
            for r in rows:
                alerts = db._safe_json_loads(r["alerts_json"], [])
                if not isinstance(alerts, list):
                    continue
                changed = False
                for al in alerts:
                    if not isinstance(al, dict) or al.get("acknowledged"):
                        continue
                    if alert_id and al.get("id") != alert_id:
                        continue
                    al["acknowledged"] = True
                    al["acknowledgedAt"] = now
                    changed = True
                    acked += 1
                if changed:
                    conn.execute(
                        "UPDATE research_jobs SET alerts_json = ?, updated_at = ? WHERE id = ?",
                        (json.dumps(alerts, ensure_ascii=False), now, r["id"]),
                    )
                    db.append_job_event(r["id"], "alert_ack", actor=act, message="Acknowledged research alert(s).", conn=conn)
            conn.commit()
            if acked > 0:
                db.export_snapshot(conn)
    return {"ok": True, "acknowledgedCount": acked}


def _in_cooldown(conn: sqlite3.Connection, dedup_key: str, cooldown_hours: int) -> bool:
    if not dedup_key or cooldown_hours <= 0:
        return False
    cutoff = _iso(_utc_now() - dt.timedelta(hours=cooldown_hours))
    row = conn.execute(
        """SELECT 1 FROM research_jobs
           WHERE dedup_key = ?
             AND (status IN ('queued','leased','running') OR (status = 'completed' AND completed_at >= ?))
           LIMIT 1""",
        (dedup_key, cutoff),
    ).fetchone()
    return row is not None


def _autopilot_opp_sort_key(opp: dict[str, Any]) -> tuple[int, int, float, str]:
    st = str(opp.get("status") or "").strip().lower()
    rev = str(opp.get("reviewStatus") or "").strip().lower()
    raw_mcda = opp.get("mcda")
    mcda: dict[str, Any] = raw_mcda if isinstance(raw_mcda, dict) else {}
    raw_sc = opp.get("scores")
    sc: dict[str, Any] = raw_sc if isinstance(raw_sc, dict) else {}
    raw_comp = mcda.get("composite_score")
    if isinstance(raw_comp, (int, float)) and not isinstance(raw_comp, bool):
        comp = float(raw_comp)
    else:
        comp = (
            float(sc.get("market_pull") or 0.0)
            + float(sc.get("personal_edge") or 0.0)
            + float(sc.get("confidence") or 0.0)
        ) / 3.0
    return (
        -(1 if st == "validating" else 0),
        -(1 if rev == "shortlisted" else 0),
        -comp,
        str(opp.get("id") or ""),
    )


def plan_autopilot_jobs(
    dry_run: bool = False,
    actor: str = "antigravity",
    *,
    limit: int | None = None,
) -> dict[str, Any]:
    """Deterministically plan (and optionally enqueue) high-leverage research jobs within daily caps."""
    cfg = db.get_autopilot_config()
    summary = db.get_research_queue_summary()
    daily_cap = int(cfg["maxJobsPerDay"]) if cfg.get("maxJobsPerDay") is not None else 12
    daily_used = int(summary.get("todayTotal") or 0)
    headroom = max(0, daily_cap - daily_used)
    effective_headroom = headroom if limit is None else min(headroom, max(0, int(limit)))
    cooldown_hrs = int(cfg["cooldownHoursPerTarget"]) if cfg.get("cooldownHoursPerTarget") is not None else 24
    default_runner = str(cfg.get("defaultTargetRunner") or "gemini_app")

    ds = domain_service.get_decision_state()
    candidates_plan: list[dict[str, Any]] = []
    skipped_reasons: list[str] = []

    # Pre-evaluate Rule 4 circuit defects & Cash-Conversion Cycle outside _DB_LOCK
    auto_circuit_defects = bool(cfg.get("autoEnqueueCircuitDefects", True))
    circuit_defect_limit = int(cfg["circuitDefectLimit"]) if cfg.get("circuitDefectLimit") is not None else 3
    rule4_raw_candidates: list[dict[str, Any]] = []
    if auto_circuit_defects and circuit_defect_limit > 0:
        active_for_defects = [
            o for o in (ds.get("activeOpportunities") or [])
            if isinstance(o, dict) and o.get("id") and str(o.get("status") or "").lower() != "killed"
        ]
        active_for_defects.sort(key=_autopilot_opp_sort_key)
        circuit_ctx: dict[str, Any] | None = None
        get_ccc_fn = getattr(domain_service, "get_idea_cash_cycle", None)

        for opp in active_for_defects:
            opp_id = str(opp["id"]).strip()
            opp_title = str(opp.get("title") or opp_id).strip()
            try:
                circ_res = domain_service.get_idea_circuit(opp_id)
                evaluation = circ_res.get("evaluation") or {}
            except Exception:
                if circuit_ctx is None:
                    circuit_ctx = domain_service._build_circuit_context()
                evaluation = meta_loader.evaluate_idea_circuit(opp_id, circuit_ctx)

            cash_sim: dict[str, Any] = {}
            if callable(get_ccc_fn):
                try:
                    ccc_raw = get_ccc_fn(opp_id)
                    if isinstance(ccc_raw, dict):
                        if "passesCapitalCeiling" in ccc_raw or "cashStalled" in ccc_raw:
                            cash_sim = ccc_raw
                        else:
                            nested = ccc_raw.get("simulation") or ccc_raw.get("cashCycle")
                            if isinstance(nested, dict):
                                cash_sim = nested
                except Exception:
                    cash_sim = {}
            if not cash_sim:
                try:
                    if circuit_ctx is None:
                        circuit_ctx = domain_service._build_circuit_context()
                    cash_sim = meta_loader.simulate_cash_conversion_cycle(opp_id, circuit_ctx)
                except Exception:
                    cash_sim = {}

            raw_defects = evaluation.get("circuitDefects")
            defects: dict[str, Any] = raw_defects if isinstance(raw_defects, dict) else {}
            verdict = str(evaluation.get("verdict") or "")

            # 4a. SPOF swap pools
            for fuse in (defects.get("spofFuses") or []):
                if not isinstance(fuse, dict):
                    continue
                pool_id = str(fuse.get("poolId") or "").strip()
                if not pool_id:
                    continue
                pool_name = str(fuse.get("poolName") or pool_id).strip()
                mem_cnt = int(fuse.get("memberCount") or 1)
                fnk = f"equivalence_class:{pool_id}"
                fsk = [f"idea:{opp_id}", fnk]
                brief = (
                    f"Circuit SPOF defect on '{opp_title}' ({opp_id}): Equivalence swap pool '{pool_name}' ({pool_id}) "
                    f"has only {mem_cnt} member(s). Research and qualify 2+ equivalent backup agencies/suppliers in pool "
                    f"'{pool_name}' with unit pricing, lead times, and MOQ terms, emitting discovered_entities[] and "
                    f"equivalence_classes[] in Schema 1.5 JSON."
                )
                p_obj = {
                    "defectType": "SPOF_FUSE",
                    "poolId": pool_id,
                    "poolName": pool_name,
                    "focusNodeKey": fnk,
                    "focusSubgraphKeys": fsk,
                }
                rule4_raw_candidates.append({
                    "rule": "circuit_defect",
                    "defectType": "SPOF_FUSE",
                    "jobType": "custom",
                    "opportunityId": opp_id,
                    "customBrief": brief,
                    "focusNodeKey": fnk,
                    "focusSubgraphKeys": fsk,
                    "title": f"SPOF Backup Qualification: {pool_name[:38]} ({opp_id})",
                    "priority": 72.0,
                    "targetRunner": default_runner,
                    "params": p_obj,
                    "reason": f"SPOF fuse in swap pool '{pool_name}' ({pool_id})",
                })

            # 4b. OPEN_NO_DEMAND
            missing_hops = defects.get("missingHops") or []
            has_no_demand = verdict == "OPEN_NO_DEMAND" or any(
                isinstance(mh, dict) and str(mh.get("code") or "") == "NO_DEMAND_NODE"
                for mh in missing_hops
            )
            if has_no_demand:
                fnk = f"idea:{opp_id}"
                fsk = [fnk]
                brief = (
                    f"Circuit demand defect (OPEN_NO_DEMAND) on '{opp_title}' ({opp_id}): No demand/buyer node is wired "
                    f"into distribution/pilot. Identify and validate target buyer segments with matching needs[], "
                    f"budget signals, and Mom-Test pain evidence, emitting discovered_entities[] and stage assignments in Schema 1.5 JSON."
                )
                p_obj = {
                    "defectType": "OPEN_NO_DEMAND",
                    "focusNodeKey": fnk,
                    "focusSubgraphKeys": fsk,
                }
                rule4_raw_candidates.append({
                    "rule": "circuit_defect",
                    "defectType": "OPEN_NO_DEMAND",
                    "jobType": "custom",
                    "opportunityId": opp_id,
                    "customBrief": brief,
                    "focusNodeKey": fnk,
                    "focusSubgraphKeys": fsk,
                    "title": f"Close Demand Hop: {opp_title[:48]}",
                    "priority": 70.0,
                    "targetRunner": default_runner,
                    "params": p_obj,
                    "reason": f"Circuit verdict {verdict or 'OPEN_NO_DEMAND'} missing buyer demand node",
                })

            # 4c. CASH_STALLED
            is_cash_stalled = (
                verdict == "CASH_STALLED"
                or (not bool(cash_sim.get("passesCapitalCeiling", True)))
                or bool(cash_sim.get("cashStalled"))
            )
            if is_cash_stalled:
                fnk = f"idea:{opp_id}"
                fsk = [fnk]
                ccc_days = cash_sim.get("cashConversionCycleDays")
                peak_draw = cash_sim.get("peakWorkingCapitalDrawUsd")
                brief = (
                    f"Circuit working-capital defect (CASH_STALLED) on '{opp_title}' ({opp_id}, CCC={ccc_days}d, "
                    f"peakDraw=${peak_draw}): Source buyer upfront deposits, Net-15/30 buyer or supplier terms, "
                    f"or PO credit line facilities so 90-day working-capital draw fits within Self-Graph capital ceiling."
                )
                p_obj = {
                    "defectType": "CASH_STALLED",
                    "focusNodeKey": fnk,
                    "focusSubgraphKeys": fsk,
                }
                rule4_raw_candidates.append({
                    "rule": "circuit_defect",
                    "defectType": "CASH_STALLED",
                    "jobType": "custom",
                    "opportunityId": opp_id,
                    "customBrief": brief,
                    "focusNodeKey": fnk,
                    "focusSubgraphKeys": fsk,
                    "title": f"Resolve Cash Stall: {opp_title[:46]}",
                    "priority": 71.0,
                    "targetRunner": default_runner,
                    "params": p_obj,
                    "reason": f"Working-capital stall (verdict={verdict or 'CASH_STALLED'}, passesCeiling={cash_sim.get('passesCapitalCeiling', True)})",
                })

    with db._DB_LOCK:
        db.init_db()
        with db.get_connection() as conn:
            # 1. Top-VoI desk gaps
            if cfg.get("autoEnqueueTopVoiGaps", True):
                min_voi = float(cfg.get("topVoiMinScore") or 15.0)
                limit_voi = int(cfg.get("topVoiLimit") or 3)
                added_voi = 0
                for act_item in ds.get("nextBestActions") or []:
                    if added_voi >= limit_voi:
                        break
                    if str(act_item.get("evidenceMode") or "desk").lower() != "desk":
                        continue
                    if not act_item.get("constraintPasses", True):
                        continue
                    voi_score = float(act_item.get("voiScore") or 0.0)
                    if voi_score < min_voi:
                        continue
                    dkey = _compute_dedup_key("research_gap", act_item["opportunityId"], act_item["evidenceId"])
                    if _in_cooldown(conn, dkey, cooldown_hrs):
                        skipped_reasons.append(f"Cooldown/active: {dkey}")
                        continue
                    candidates_plan.append({
                        "jobType": "research_gap",
                        "opportunityId": act_item["opportunityId"],
                        "evidenceId": act_item["evidenceId"],
                        "title": f"Gap Research (VoI {voi_score:.1f}): {act_item['opportunityTitle'][:48]}",
                        "priority": voi_score,
                        "targetRunner": default_runner,
                        "reason": f"Top VoI desk gap ({voi_score:.1f})",
                    })
                    added_voi += 1

            # 2. Accumulated raw thoughts synthesis
            if cfg.get("autoEnqueueRawThoughts", True):
                raw_th = [t for t in (ds.get("thoughts") or []) if t.get("status") == "raw"]
                raw_th.sort(key=lambda t: (-int(t.get("energyScore") or 3), str(t.get("updatedAt") or "")), reverse=False)
                min_th = int(cfg.get("rawThoughtsMinCount") or 3)
                if len(raw_th) >= min_th:
                    batch_ids = [t["id"] for t in raw_th[:6]]
                    dkey = _compute_dedup_key("synthesize_thoughts", thought_ids=batch_ids)
                    if not _in_cooldown(conn, dkey, cooldown_hrs):
                        candidates_plan.append({
                            "jobType": "synthesize_thoughts",
                            "thoughtIds": batch_ids,
                            "title": f"Synthesize {len(batch_ids)} Raw Thoughts into Opportunities",
                            "priority": 65.0,
                            "targetRunner": default_runner,
                            "reason": f"{len(raw_th)} raw thoughts accumulated (>= {min_th})",
                        })
                    else:
                        skipped_reasons.append(f"Cooldown/active: {dkey}")

            # 3. Periodic portfolio pattern scan
            if cfg.get("autoEnqueuePatternScan", True):
                active_opps = ds.get("activeOpportunities") or []
                pat_interval = int(cfg.get("patternScanIntervalHours") or 72)
                if len(active_opps) >= 2:
                    dkey = _compute_dedup_key("analyze_patterns")
                    if not _in_cooldown(conn, dkey, pat_interval):
                        candidates_plan.append({
                            "jobType": "analyze_patterns",
                            "title": f"Portfolio Pattern & Cross-Link Scan ({len(active_opps)} active ideas)",
                            "priority": 45.0,
                            "targetRunner": default_runner,
                            "reason": f"Periodic scan (every {pat_interval}h)",
                        })
                    else:
                        skipped_reasons.append(f"Cooldown/active: {dkey}")

            # 4. Circuit-defect remediation (SPOF fuses, OPEN_NO_DEMAND, CASH_STALLED)
            if auto_circuit_defects and circuit_defect_limit > 0:
                added_defects = 0
                seen_defect_dkeys: set[str] = set()
                for item in rule4_raw_candidates:
                    if added_defects >= circuit_defect_limit:
                        break
                    dkey = _compute_dedup_key(
                        "custom",
                        opportunity_id=item["opportunityId"],
                        custom_brief=item["customBrief"],
                        params=item["params"],
                    )
                    if dkey in seen_defect_dkeys:
                        continue
                    seen_defect_dkeys.add(dkey)
                    if _in_cooldown(conn, dkey, cooldown_hrs):
                        skipped_reasons.append(f"Cooldown/active: {dkey}")
                        continue
                    candidates_plan.append(item)
                    added_defects += 1

            # 5. Optional 6D coverage gap shard
            if cfg.get("autoEnqueue6dGaps", False):
                plan_6d = gap_planner.compute_6d_gap_plan(count=3, shards=1)
                shards = plan_6d.get("workerShards") or []
                if shards:
                    sh = shards[0]
                    cells = sh.get("assignedCells") or []
                    cell_code = cells[0]["cell"] if cells else "MANUAL"
                    p_obj = {
                        "regimeCode": sh.get("regimeCode") or "SHARD",
                        "regimeTitle": sh.get("regimeTitle") or "6D Gap Discovery",
                        "cell": cell_code,
                        "workerPrompt": sh.get("workerPrompt") or "",
                    }
                    dkey = _compute_dedup_key("gap_6d_shard", params=p_obj)
                    if not _in_cooldown(conn, dkey, cooldown_hrs):
                        candidates_plan.append({
                            "jobType": "gap_6d_shard",
                            "title": f"6D Discovery: {p_obj['regimeTitle'][:48]}",
                            "priority": 35.0,
                            "targetRunner": default_runner,
                            "params": p_obj,
                            "reason": f"Sparse 6D cell {cell_code}",
                        })

    planned = candidates_plan[:effective_headroom] if effective_headroom > 0 else []
    if headroom == 0 and candidates_plan:
        skipped_reasons.append(f"Daily cap reached ({daily_used}/{daily_cap}).")

    enqueued_jobs: list[dict[str, Any]] = []
    if not dry_run:
        for item in planned:
            res = enqueue_job(
                job_type=item["jobType"],
                opportunity_id=item.get("opportunityId") or "",
                evidence_id=item.get("evidenceId") or "",
                thought_ids=item.get("thoughtIds"),
                custom_brief=item.get("customBrief") or "",
                title=item.get("title") or "",
                priority=item.get("priority"),
                target_runner=item.get("targetRunner"),
                source="autopilot",
                actor=actor,
                params=item.get("params"),
                focus_node_key=item.get("focusNodeKey"),
                focus_subgraph_keys=item.get("focusSubgraphKeys"),
            )
            if res.get("ok") and res.get("job") and not res.get("deduplicated"):
                enqueued_jobs.append(res["job"])

    circuit_defects_planned = [c for c in planned if c.get("rule") == "circuit_defect"]
    circuit_defects_enqueued = sum(
        1 for j in enqueued_jobs
        if isinstance(j.get("params"), dict) and j["params"].get("defectType")
    )

    return {
        "ok": True,
        "dryRun": bool(dry_run),
        "autopilotEnabled": bool(cfg.get("enabled")),
        "dailyUsed": daily_used,
        "dailyCap": daily_cap,
        "headroom": headroom,
        "plannedCount": len(planned),
        "planned": planned,
        "enqueuedCount": len(enqueued_jobs),
        "enqueuedJobs": enqueued_jobs,
        "circuitDefectsEnabled": auto_circuit_defects,
        "circuitDefectLimit": circuit_defect_limit,
        "circuitDefectsPlannedCount": len(circuit_defects_planned),
        "circuitDefectsPlanned": circuit_defects_planned,
        "circuitDefectsEnqueuedCount": circuit_defects_enqueued,
        "skippedReasons": skipped_reasons,
    }
