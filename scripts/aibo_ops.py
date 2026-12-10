#!/usr/bin/env python3
"""
Aibo — Live Site Operations (LSO) & State Recovery CLI (Python stdlib only)

Diagnoses and safely recovers Aibo from invalid operational states without ever
silently destroying user data (quarantine-first, atomic swap, audit-logged).

Subcommands:
  doctor       10-point read-only health, integrity, invariant, drift & HTTP probe
  recover      Safe idempotent recovery (corrupt DB -> backup/snapshot, leases,
               stale workers, orphan links/resources, outbox drift, corrupt JSON, locks)
  restore      Explicit point-in-time restore (--list | --from <backup|snapshot>)
  queue-repair Targeted Research Queue & inbox/outbox repair
  db-maintain  WAL TRUNCATE checkpoint, PRAGMA optimize, optional VACUUM, backup pruning
  bundle       Export sanitized incident diagnostic JSON bundle
"""

from __future__ import annotations

import argparse
import datetime as dt
import fcntl
import json
import os
import re
import shutil
import sqlite3
import sys
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

SCRIPT_DIR = Path(__file__).resolve().parent
APP_DIR = SCRIPT_DIR.parent
for sub in (APP_DIR, APP_DIR / "research", APP_DIR / "scripts"):
    if str(sub) not in sys.path:
        sys.path.insert(0, str(sub))

import check_meta_coherence  # noqa: E402
import db  # noqa: E402
import ingest_research  # noqa: E402
import meta_loader  # noqa: E402
import research_queue  # noqa: E402

CURSOR_PATH = APP_DIR / "research" / "research_cursor.json"
REQUIRED_TABLES = (
    "meta_kv",
    "ideas",
    "self_graph",
    "thoughts",
    "idea_links",
    "evidence_ledger",
    "evidence_opportunity_links",
    "validation_bets",
    "entities",
    "idea_entities",
    "idea_notes",
    "experiments",
    "ledger",
    "resources",
    "idea_resources",
    "belief_updates",
    "agent_runs",
    "research_jobs",
    "research_job_events",
    "worker_heartbeats",
)
_OUTBOX_JOB_RX = re.compile(r"^(job-[a-f0-9]{6,16})__", re.IGNORECASE)
_NO_PROXY_OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}))


def _utc_now() -> dt.datetime:
    return dt.datetime.now(dt.UTC)


def _utc_iso() -> str:
    return _utc_now().isoformat(timespec="seconds")


def _stamp() -> str:
    return dt.datetime.now(dt.UTC).strftime("%Y%m%d_%H%M%S")


def _quarantine_dir(stamp: str | None = None) -> Path:
    return db.DATA_DIR / "quarantine" / (stamp or _stamp())


def _quarantine_file(src: Path, qdir: Path, subdir: str = "") -> str | None:
    if not src.exists():
        return None
    dest_dir = qdir / subdir if subdir else qdir
    dest_dir.mkdir(parents=True, exist_ok=True)
    dest = dest_dir / src.name
    if dest.exists():
        dest = dest_dir / f"{src.stem}_{_stamp()}{src.suffix}"
    shutil.move(str(src), str(dest))
    return str(dest)


def _check_lockfile_state(lock_path: Path) -> dict[str, Any]:
    if not lock_path.exists():
        return {"exists": False, "locked": False, "stale": False}
    try:
        with open(lock_path, "a+", encoding="utf-8") as fh:
            try:
                fcntl.flock(fh.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
                fcntl.flock(fh.fileno(), fcntl.LOCK_UN)
                return {"exists": True, "locked": False, "stale": True}
            except BlockingIOError:
                return {"exists": True, "locked": True, "stale": False}
    except OSError as exc:
        return {"exists": True, "locked": False, "stale": False, "error": str(exc)}


def _probe_http(host: str, port: int, timeout: float = 2.0) -> dict[str, Any]:
    base = f"http://{host}:{port}"
    out: dict[str, Any] = {"reachable": False, "healthOk": False, "readyOk": False, "baseUrl": base}
    for key, ep in (("health", "/api/health"), ("ready", "/api/ready")):
        try:
            with _NO_PROXY_OPENER.open(f"{base}{ep}", timeout=timeout) as resp:
                data = json.loads(resp.read().decode("utf-8"))
                out["reachable"] = True
                out[f"{key}Status"] = resp.status
                out[f"{key}Ok"] = bool(resp.status == 200 and data.get("ok"))
                if key == "health":
                    out["pid"] = data.get("pid")
                    out["uptimeSec"] = data.get("uptimeSec")
                    out["version"] = data.get("version")
        except urllib.error.HTTPError as exc:
            out["reachable"] = True
            out[f"{key}Status"] = exc.code
            out[f"{key}Ok"] = False
            exc.close()
        except Exception as exc:
            out[f"{key}Error"] = str(exc)
    return out


def _scan_outbox_drift(conn: sqlite3.Connection | None) -> dict[str, Any]:
    outbox_root = Path(research_queue.OUTBOX_DIR)
    job_ids: set[str] = set()
    queued_ids: set[str] = set()
    if conn is not None:
        try:
            for r in conn.execute("SELECT id, status FROM research_jobs").fetchall():
                jid = str(r["id"])
                job_ids.add(jid)
                if str(r["status"] or "").lower() == "queued":
                    queued_ids.add(jid)
        except sqlite3.Error:
            pass

    orphan_files: list[str] = []
    present_pending_ids: set[str] = set()
    for sub in ("pending", "running", "done", "failed"):
        sdir = outbox_root / sub
        if not sdir.is_dir():
            continue
        for md in sorted(sdir.glob("*.md")):
            m = _OUTBOX_JOB_RX.match(md.name)
            jid = m.group(1).lower() if m else ""
            if not jid or jid not in job_ids:
                orphan_files.append(f"{sub}/{md.name}")
            elif sub == "pending":
                present_pending_ids.add(jid)

    missing_pending = sorted(queued_ids - present_pending_ids)
    idx_exists = (outbox_root / "QUEUE_INDEX.md").is_file()
    failed_inbox_dir = Path(ingest_research.DEFAULT_INBOX_DIR) / "failed"
    failed_inbox_files = (
        sorted(p.name for p in failed_inbox_dir.iterdir() if p.is_file() and not p.name.endswith(".error.json"))
        if failed_inbox_dir.is_dir()
        else []
    )
    return {
        "orphanOutboxFiles": orphan_files,
        "missingPendingOutboxJobIds": missing_pending,
        "queueIndexExists": idx_exists,
        "failedInboxCount": len(failed_inbox_files),
        "failedInboxFiles": failed_inbox_files[:20],
    }


def _check_json_file(path: Path, *, required: bool = False) -> dict[str, Any]:
    if not path.is_file():
        return {"exists": False, "valid": not required, "required": required, "sizeBytes": 0}
    try:
        raw = path.read_text(encoding="utf-8")
        obj = json.loads(raw)
        return {"exists": True, "valid": isinstance(obj, (dict, list)), "sizeBytes": path.stat().st_size}
    except Exception as exc:
        return {"exists": True, "valid": False, "sizeBytes": path.stat().st_size, "error": str(exc)}


def _list_verified_backups() -> list[dict[str, Any]]:
    bdir = Path(db.BACKUPS_DIR)
    if not bdir.is_dir():
        return []
    out: list[dict[str, Any]] = []
    for p in sorted(bdir.glob("aibo_*.db"), key=lambda x: x.stat().st_mtime, reverse=True):
        ok_int, msgs = db.integrity_check(p)
        ideas_cnt = None
        if ok_int:
            try:
                with sqlite3.connect(f"file:{p}?mode=ro", uri=True, timeout=2.0, factory=db._AutoCloseConnection) as c:
                    ideas_cnt = int(c.execute("SELECT COUNT(*) FROM ideas").fetchone()[0])
            except Exception:
                ideas_cnt = None
        out.append({
            "filename": p.name,
            "path": str(p),
            "sizeBytes": int(p.stat().st_size),
            "modifiedAt": dt.datetime.fromtimestamp(p.stat().st_mtime, tz=dt.UTC).isoformat(timespec="seconds"),
            "integrityOk": ok_int,
            "integrityMessages": msgs if not ok_int else ["ok"],
            "ideasCount": ideas_cnt,
        })
    return out


def run_doctor(
    *,
    host: str = "127.0.0.1",
    port: int = 8790,
    skip_http: bool = False,
    require_http: bool = False,
) -> dict[str, Any]:
    """Run a 10-point read-only live-site diagnostic across meta, SQLite, invariants, queue, files, and HTTP."""
    checks: dict[str, Any] = {}
    warnings: list[str] = []
    criticals: list[str] = []

    # 1. Meta coherence
    meta_res = check_meta_coherence.check_meta_coherence()
    checks["metaCoherence"] = {
        "ok": bool(meta_res.get("ok")),
        "errors": meta_res.get("errors") or [],
        "warnings": meta_res.get("warnings") or [],
    }
    if not meta_res.get("ok"):
        criticals.append(f"Meta coherence failed: {'; '.join(meta_res.get('errors') or [])}")

    # 2. SQLite integrity & WAL
    db_exists = db.DB_PATH.is_file()
    wal_path = Path(str(db.DB_PATH) + "-wal")
    db_size = db.DB_PATH.stat().st_size if db_exists else 0
    wal_size = wal_path.stat().st_size if wal_path.is_file() else 0
    int_ok, int_msgs = db.integrity_check(db.DB_PATH) if db_exists else (False, ["DB file missing"])
    fk_violations = db.foreign_key_check(db.DB_PATH) if int_ok else []
    checks["sqlite"] = {
        "exists": db_exists,
        "integrityOk": int_ok,
        "integrityMessages": int_msgs,
        "foreignKeyViolations": len(fk_violations),
        "dbSizeBytes": db_size,
        "walSizeBytes": wal_size,
    }
    if not db_exists or not int_ok:
        criticals.append(f"SQLite integrity failed: {'; '.join(int_msgs)}")
    if fk_violations:
        warnings.append(f"{len(fk_violations)} SQLite foreign-key violation(s) detected.")
    if wal_size > 16 * 1024 * 1024:
        warnings.append(f"SQLite WAL size is large ({wal_size // (1024 * 1024)} MB); run db-maintain.")

    # 3 & 4 & 5. Schema, invariants, research queue (read-only connection)
    ro_conn: sqlite3.Connection | None = None
    if int_ok:
        try:
            ro_conn = sqlite3.connect(f"file:{db.DB_PATH}?mode=ro", uri=True, timeout=5.0, factory=db._AutoCloseConnection)
            ro_conn.row_factory = sqlite3.Row
            tables = {r[0] for r in ro_conn.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()}
            missing_tables = [t for t in REQUIRED_TABLES if t not in tables]
            checks["schema"] = {"ok": len(missing_tables) == 0, "missingTables": missing_tables}
            if missing_tables:
                warnings.append(f"Missing SQLite tables: {', '.join(missing_tables)}")

            inv: dict[str, int] = {}
            if "resources" in tables and "idea_resources" in tables:
                res_cols = {r[1] for r in ro_conn.execute("PRAGMA table_info(resources)").fetchall()}
                standalone_clause = "COALESCE(is_standalone, 0) = 0 AND " if "is_standalone" in res_cols else ""
                inv["orphanResources"] = int(
                    ro_conn.execute(
                        f"SELECT COUNT(*) FROM resources WHERE {standalone_clause}id NOT IN (SELECT DISTINCT resource_id FROM idea_resources)"
                    ).fetchone()[0]
                )
            if "ideas" in tables:
                inv["killedWithoutReason"] = int(
                    ro_conn.execute("SELECT COUNT(*) FROM ideas WHERE LOWER(COALESCE(opp_status,''))='killed' AND TRIM(COALESCE(kill_reason,''))=''").fetchone()[0]
                )
                inv["statusDivergence"] = int(
                    ro_conn.execute("SELECT COUNT(*) FROM ideas WHERE LOWER(COALESCE(opp_status,''))='killed' AND LOWER(COALESCE(review_status,''))!='dismissed'").fetchone()[0]
                )
            if "evidence_ledger" in tables:
                inv["verifiedWithoutSourceUrl"] = int(
                    ro_conn.execute("SELECT COUNT(*) FROM evidence_ledger WHERE confidence='Verified' AND TRIM(COALESCE(source_url,''))=''").fetchone()[0]
                )
            checks["invariants"] = inv
            if inv.get("orphanResources", 0) > 0:
                warnings.append(f"{inv['orphanResources']} orphaned resource row(s) with 0 idea links.")
            if inv.get("statusDivergence", 0) > 0:
                warnings.append(f"{inv['statusDivergence']} killed idea(s) have review_status != 'dismissed'.")
            if inv.get("killedWithoutReason", 0) > 0:
                warnings.append(f"{inv['killedWithoutReason']} killed idea(s) missing kill_reason.")
            if inv.get("verifiedWithoutSourceUrl", 0) > 0:
                warnings.append(f"{inv['verifiedWithoutSourceUrl']} Verified evidence atom(s) missing source_url.")

            # 5. Research queue health
            now_iso = _utc_iso()
            stale_cutoff = (_utc_now() - dt.timedelta(minutes=30)).isoformat(timespec="seconds")
            q_health: dict[str, Any] = {"expiredLeases": 0, "deadLetters": 0, "staleWorkers": 0}
            if "research_jobs" in tables:
                q_health["expiredLeases"] = int(
                    ro_conn.execute(
                        "SELECT COUNT(*) FROM research_jobs WHERE status IN ('leased','running') AND lease_expires_at != '' AND lease_expires_at < ?",
                        (now_iso,),
                    ).fetchone()[0]
                )
                q_health["deadLetters"] = int(
                    ro_conn.execute("SELECT COUNT(*) FROM research_jobs WHERE status='dead_letter'").fetchone()[0]
                )
            if "worker_heartbeats" in tables:
                q_health["staleWorkers"] = int(
                    ro_conn.execute(
                        "SELECT COUNT(*) FROM worker_heartbeats WHERE status='running' AND last_seen_at < ?",
                        (stale_cutoff,),
                    ).fetchone()[0]
                )
            checks["researchQueue"] = q_health
            if q_health["expiredLeases"] > 0:
                warnings.append(f"{q_health['expiredLeases']} research job(s) have expired leases.")
            if q_health["deadLetters"] > 0:
                warnings.append(f"{q_health['deadLetters']} dead-letter research job(s) require triage.")
            if q_health["staleWorkers"] > 0:
                warnings.append(f"{q_health['staleWorkers']} stale worker heartbeat(s) stuck in 'running'.")
        except Exception as exc:
            criticals.append(f"SQLite read-only inspection failed: {exc}")

    # 6. Outbox / Inbox parity
    outbox_info = _scan_outbox_drift(ro_conn)
    checks["researchBridge"] = outbox_info
    if outbox_info["orphanOutboxFiles"]:
        warnings.append(f"{len(outbox_info['orphanOutboxFiles'])} orphaned outbox markdown file(s) not in SQLite.")
    if outbox_info["missingPendingOutboxJobIds"]:
        warnings.append(f"{len(outbox_info['missingPendingOutboxJobIds'])} queued job(s) missing outbox markdown files.")
    if outbox_info["failedInboxCount"] > 0:
        warnings.append(f"{outbox_info['failedInboxCount']} failed drop(s) in research_bridge/inbox/failed/.")

    if ro_conn is not None:
        ro_conn.close()

    # 7. Auxiliary JSON files
    aux = {
        "snapshot": _check_json_file(db.SNAPSHOT_PATH, required=False),
        "hygieneReport": _check_json_file(db.DATA_DIR / "hygiene_report.json", required=False),
        "researchCursor": _check_json_file(CURSOR_PATH, required=True),
    }
    checks["auxiliaryJson"] = aux
    for k, info in aux.items():
        if not info["valid"]:
            warnings.append(f"Auxiliary JSON '{k}' is missing or invalid: {info.get('error', 'invalid')}")

    # 8. Worker lockfile
    lock_info = _check_lockfile_state(db.DATA_DIR / ".research_worker.lock")
    checks["workerLock"] = lock_info
    if lock_info.get("stale"):
        warnings.append("Unlocked stale .research_worker.lock file present (safe to clean via recover).")

    # 9. Backups inventory
    backups = _list_verified_backups()
    corrupt_backups = [b["filename"] for b in backups if not b["integrityOk"]]
    checks["backups"] = {
        "count": len(backups),
        "latest": backups[0]["filename"] if backups else None,
        "latestIntegrityOk": backups[0]["integrityOk"] if backups else None,
        "corruptBackups": corrupt_backups,
    }
    if corrupt_backups:
        warnings.append(f"{len(corrupt_backups)} corrupt backup file(s) in data/backups/.")

    # 10. Optional HTTP probe
    if not skip_http:
        http_info = _probe_http(host, port)
        checks["http"] = http_info
        if require_http and not (http_info.get("healthOk") and http_info.get("readyOk")):
            criticals.append(f"HTTP server at {http_info['baseUrl']} failed health/ready probe.")
        elif http_info.get("reachable") and not http_info.get("readyOk"):
            criticals.append(f"HTTP server at {http_info['baseUrl']} is reachable but /api/ready failed.")

    status = "critical" if criticals else ("degraded" if warnings else "healthy")
    exit_code = 2 if criticals else (1 if warnings else 0)
    return {
        "ok": exit_code == 0,
        "status": status,
        "exitCode": exit_code,
        "checkedAt": _utc_iso(),
        "criticals": criticals,
        "warnings": warnings,
        "checks": checks,
    }


def run_recover(*, dry_run: bool = False, quarantine: bool = True) -> dict[str, Any]:
    """Safely and idempotently recover Aibo from corrupt DB, expired leases, drift, orphans, and stale locks."""
    actions: list[str] = []
    quarantined: list[str] = []
    qdir = _quarantine_dir()

    # 1. SQLite DB integrity recovery (quarantine damaged DB -> newest verified backup -> snapshot -> clean seed)
    db_ok, int_msgs = db.integrity_check(db.DB_PATH) if db.DB_PATH.exists() else (False, ["DB missing"])
    if not db_ok:
        backups = _list_verified_backups()
        good_backup = next((b for b in backups if b["integrityOk"]), None)
        snap_ok = _check_json_file(db.SNAPSHOT_PATH, required=True)["valid"]

        if dry_run:
            src_desc = (
                f"backup:{good_backup['filename']}" if good_backup
                else ("snapshot:data/aibo_snapshot.json" if snap_ok else "blank_slate_seed")
            )
            actions.append(f"[dry-run] Would quarantine damaged DB ({'; '.join(int_msgs)}) and restore from {src_desc}")
        else:
            if quarantine:
                for p in (db.DB_PATH, Path(str(db.DB_PATH) + "-wal"), Path(str(db.DB_PATH) + "-shm")):
                    moved = _quarantine_file(p, qdir, "corrupt_db")
                    if moved:
                        quarantined.append(moved)
            else:
                for p in (db.DB_PATH, Path(str(db.DB_PATH) + "-wal"), Path(str(db.DB_PATH) + "-shm")):
                    p.unlink(missing_ok=True)

            if good_backup:
                db.DATA_DIR.mkdir(parents=True, exist_ok=True)
                shutil.copy2(good_backup["path"], str(db.DB_PATH))
                db.reset_init_cache()
                db.init_db()
                actions.append(f"Restored damaged SQLite DB from verified backup {good_backup['filename']}")
            elif snap_ok:
                db.restore_from_snapshot_file(db.SNAPSHOT_PATH)
                actions.append("Rebuilt damaged SQLite DB from data/aibo_snapshot.json")
            else:
                db.reset_init_cache()
                db.init_db()
                actions.append("Initialized fresh blank-slate SQLite DB (no valid backup or snapshot found)")

    # 2. Schema, additive columns, indexes, orphan cleanup & status reconciliation
    if not dry_run:
        db.reset_init_cache()
        db.init_db()
        with db._DB_LOCK:
            with db.get_connection() as conn:
                conn.execute("BEGIN IMMEDIATE")
                pruned_res = db._prune_orphan_resources(conn)
                if pruned_res > 0:
                    actions.append(f"Pruned {pruned_res} orphaned resource row(s)")

                c_ie = conn.execute(
                    "DELETE FROM idea_entities WHERE idea_id NOT IN (SELECT id FROM ideas) OR entity_id NOT IN (SELECT id FROM entities)"
                ).rowcount
                c_ir = conn.execute(
                    "DELETE FROM idea_resources WHERE idea_id NOT IN (SELECT id FROM ideas) OR resource_id NOT IN (SELECT id FROM resources)"
                ).rowcount
                c_eol = conn.execute(
                    "DELETE FROM evidence_opportunity_links WHERE evidence_id NOT IN (SELECT id FROM evidence_ledger) OR opportunity_id NOT IN (SELECT id FROM ideas)"
                ).rowcount
                c_rje = conn.execute(
                    "DELETE FROM research_job_events WHERE job_id NOT IN (SELECT id FROM research_jobs)"
                ).rowcount
                orphan_links = sum(int(x or 0) for x in (c_ie, c_ir, c_eol, c_rje))
                if orphan_links > 0:
                    actions.append(f"Removed {orphan_links} broken foreign-key join row(s)")

                c_div = conn.execute(
                    "UPDATE ideas SET review_status = 'dismissed' WHERE LOWER(COALESCE(opp_status,''))='killed' AND LOWER(COALESCE(review_status,''))!='dismissed'"
                ).rowcount
                if c_div and c_div > 0:
                    actions.append(f"Aligned review_status='dismissed' on {c_div} killed idea(s)")

                stale_cutoff = (_utc_now() - dt.timedelta(minutes=30)).isoformat(timespec="seconds")
                c_wk = conn.execute(
                    """UPDATE worker_heartbeats
                       SET status = 'idle', current_job_id = '', last_error = COALESCE(NULLIF(last_error,''), 'Reset stale running worker by aibo_ops recover')
                       WHERE status = 'running'
                         AND (last_seen_at < ? OR current_job_id NOT IN (SELECT id FROM research_jobs WHERE status IN ('leased','running')))""",
                    (stale_cutoff,),
                ).rowcount
                if c_wk and c_wk > 0:
                    actions.append(f"Reset {c_wk} stale worker heartbeat(s) to idle")
                conn.commit()

        # 3. Reclaim expired leases
        reclaimed = research_queue.reclaim_expired_leases()
        if reclaimed:
            actions.append(f"Reclaimed {len(reclaimed)} expired research job lease(s)")

    # 4. Reconcile research_bridge/outbox/ with SQLite
    with db.get_readonly_connection() as rconn:
        drift = _scan_outbox_drift(rconn)
    outbox_root = Path(research_queue.OUTBOX_DIR)
    for rel in drift["orphanOutboxFiles"]:
        src = outbox_root / rel
        if dry_run:
            actions.append(f"[dry-run] Would quarantine orphaned outbox file {rel}")
        else:
            if quarantine:
                moved = _quarantine_file(src, qdir, "outbox")
                if moved:
                    quarantined.append(moved)
            else:
                src.unlink(missing_ok=True)
            actions.append(f"Removed orphaned outbox file {rel}")

    if drift["missingPendingOutboxJobIds"]:
        if dry_run:
            actions.append(f"[dry-run] Would regenerate {len(drift['missingPendingOutboxJobIds'])} missing outbox prompt(s)")
        else:
            for jid in drift["missingPendingOutboxJobIds"]:
                job = db.get_research_job(jid, include_events=False, include_prompt=True)
                if job:
                    research_queue._sync_job_outbox_file(job)
            actions.append(f"Regenerated {len(drift['missingPendingOutboxJobIds'])} missing outbox prompt file(s)")

    if not dry_run and (drift["orphanOutboxFiles"] or drift["missingPendingOutboxJobIds"] or not drift["queueIndexExists"]):
        research_queue._refresh_queue_index()
        actions.append("Refreshed research_bridge/outbox/QUEUE_INDEX.md")

    # 5. Repair corrupt auxiliary JSON files
    hyg_path = db.DATA_DIR / "hygiene_report.json"
    if hyg_path.is_file() and not _check_json_file(hyg_path)["valid"]:
        if dry_run:
            actions.append("[dry-run] Would quarantine corrupt data/hygiene_report.json")
        else:
            moved = _quarantine_file(hyg_path, qdir, "corrupt_json") if quarantine else None
            if moved:
                quarantined.append(moved)
            else:
                hyg_path.unlink(missing_ok=True)
            actions.append("Quarantined corrupt data/hygiene_report.json")

    if not _check_json_file(CURSOR_PATH, required=True)["valid"]:
        if dry_run:
            actions.append("[dry-run] Would repair invalid/missing research/research_cursor.json")
        else:
            if CURSOR_PATH.is_file() and quarantine:
                moved = _quarantine_file(CURSOR_PATH, qdir, "corrupt_json")
                if moved:
                    quarantined.append(moved)
            tax = meta_loader.load_meta_bundle().get("taxonomy", {})
            clean_cursor = {
                "version": 1,
                "runCount": 0,
                "nextLensIndex": 0,
                "nextArchetypeIndex": 0,
                "nextGeoIndex": 0,
                "completedCells": [],
                "lenses": tax.get("lenses", []),
                "archetypes": tax.get("archetypes", []),
                "geos": tax.get("geos", []),
                "updatedAt": _utc_iso(),
            }
            db._atomic_write_text(CURSOR_PATH, json.dumps(clean_cursor, ensure_ascii=False, indent=2) + "\n")
            actions.append("Repaired research/research_cursor.json")

    # 6. Clean unlocked stale worker lockfile
    lock_path = db.DATA_DIR / ".research_worker.lock"
    lock_state = _check_lockfile_state(lock_path)
    if lock_state.get("stale"):
        if dry_run:
            actions.append("[dry-run] Would remove stale unlocked data/.research_worker.lock")
        else:
            lock_path.unlink(missing_ok=True)
            actions.append("Removed stale unlocked data/.research_worker.lock")

    # 7. Finalize: WAL checkpoint, fresh snapshot, audit log, post-recovery doctor
    if not dry_run:
        db.checkpoint_wal("PASSIVE")
        db.export_snapshot()
        if actions:
            db.record_agent_run(
                actor="founder",
                action="ops_recover",
                dry_run=False,
                affected_count=len(actions),
                summary=f"aibo_ops recover completed ({len(actions)} action(s)).",
                details={"actions": actions, "quarantined": quarantined},
            )

    post = run_doctor(skip_http=True)
    return {
        "ok": post["status"] != "critical",
        "dryRun": dry_run,
        "actionsCount": len(actions),
        "actions": actions,
        "quarantined": quarantined,
        "postDoctor": post,
    }


def run_restore(*, source: str, dry_run: bool = False) -> dict[str, Any]:
    """Restore SQLite DB from a verified backup file, 'latest-backup', or 'snapshot'."""
    src_clean = str(source or "").strip()
    if not src_clean:
        raise ValueError("Provide --from <backup.db | latest-backup | snapshot | path/to/snapshot.json>")

    resolved_kind = ""
    resolved_path: Path
    if src_clean == "latest-backup":
        backups = _list_verified_backups()
        good = next((b for b in backups if b["integrityOk"]), None)
        if not good:
            raise FileNotFoundError("No integrity-verified backup found in data/backups/.")
        resolved_path = Path(good["path"])
        resolved_kind = "db"
    elif src_clean == "snapshot":
        resolved_path = Path(db.SNAPSHOT_PATH)
        resolved_kind = "snapshot"
    else:
        resolved_path = Path(src_clean)
        if not resolved_path.is_absolute():
            cand_b = Path(db.BACKUPS_DIR) / src_clean
            resolved_path = cand_b if cand_b.is_file() else (APP_DIR / src_clean)
        resolved_kind = "snapshot" if resolved_path.suffix.lower() == ".json" else "db"

    if not resolved_path.is_file():
        raise FileNotFoundError(f"Restore source not found: {resolved_path}")

    if resolved_kind == "db":
        ok_int, msgs = db.integrity_check(resolved_path)
        if not ok_int:
            raise ValueError(f"Backup failed PRAGMA integrity_check: {'; '.join(msgs)}")
    else:
        chk = _check_json_file(resolved_path, required=True)
        if not chk["valid"]:
            raise ValueError(f"Snapshot JSON invalid: {chk.get('error')}")

    if dry_run:
        return {"ok": True, "dryRun": True, "kind": resolved_kind, "source": str(resolved_path)}

    qdir = _quarantine_dir()
    quarantined: list[str] = []
    for p in (db.DB_PATH, Path(str(db.DB_PATH) + "-wal"), Path(str(db.DB_PATH) + "-shm")):
        moved = _quarantine_file(p, qdir, "pre_restore")
        if moved:
            quarantined.append(moved)

    if resolved_kind == "db":
        db.DATA_DIR.mkdir(parents=True, exist_ok=True)
        shutil.copy2(str(resolved_path), str(db.DB_PATH))
        db.reset_init_cache()
        db.init_db()
    else:
        db.restore_from_snapshot_file(resolved_path)

    research_queue._refresh_queue_index()
    db.export_snapshot()
    db.record_agent_run(
        actor="founder",
        action="ops_restore",
        dry_run=False,
        affected_count=1,
        summary=f"Restored SQLite DB from {resolved_path.name} ({resolved_kind}).",
        details={"source": str(resolved_path), "quarantined": quarantined},
    )
    return {
        "ok": True,
        "dryRun": False,
        "kind": resolved_kind,
        "source": str(resolved_path),
        "quarantined": quarantined,
        "stats": db.get_stats(),
    }


def run_queue_repair(
    *,
    reclaim_leases: bool = False,
    force_all_running: bool = False,
    requeue_dead_letters: bool = False,
    job_id: str | None = None,
    retry_failed_inbox: bool = False,
    sync_outbox: bool = False,
    dry_run: bool = False,
) -> dict[str, Any]:
    """Surgical Research Queue and file-bridge repair operations."""
    db.init_db()
    actions: list[str] = []

    if reclaim_leases or force_all_running:
        if dry_run:
            actions.append("[dry-run] Would reclaim expired/stuck research job leases")
        else:
            if force_all_running:
                now_iso = _utc_iso()
                with db._DB_LOCK:
                    with db.get_connection() as conn:
                        cur = conn.execute(
                            """UPDATE research_jobs
                               SET status='queued', lease_token='', lease_expires_at='', next_eligible_at='',
                                   error_message='Force-requeued by aibo_ops queue-repair.', updated_at=?
                               WHERE status IN ('leased','running')""",
                            (now_iso,),
                        )
                        conn.commit()
                        if cur.rowcount:
                            actions.append(f"Force-requeued {cur.rowcount} running/leased job(s)")
            else:
                reclaimed = research_queue.reclaim_expired_leases()
                actions.append(f"Reclaimed {len(reclaimed)} expired lease(s)")

    if requeue_dead_letters:
        jobs = (
            [db.get_research_job(job_id, include_events=False, include_prompt=False)]
            if job_id
            else db.list_research_jobs(status="failed_all", limit=100, include_prompt=False)
        )
        targets = [j for j in jobs if j is not None]
        if dry_run:
            actions.append(f"[dry-run] Would requeue {len(targets)} failed/dead-letter job(s)")
        else:
            for j in targets:
                research_queue.retry_job(j["id"], actor="founder")
            actions.append(f"Requeued {len(targets)} failed/dead-letter job(s)")

    inbox_result: dict[str, Any] | None = None
    if retry_failed_inbox:
        inbox_dir = Path(ingest_research.DEFAULT_INBOX_DIR)
        failed_dir = inbox_dir / "failed"
        candidates = (
            sorted(p for p in failed_dir.iterdir() if p.is_file() and p.suffix.lower() in (".json", ".md", ".txt") and not p.name.endswith(".error.json"))
            if failed_dir.is_dir()
            else []
        )
        if dry_run:
            actions.append(f"[dry-run] Would replay {len(candidates)} failed inbox drop(s)")
        else:
            moved_cnt = 0
            for f in candidates:
                shutil.move(str(f), str(inbox_dir / f.name))
                err_side = failed_dir / f"{f.name}.error.json"
                err_side.unlink(missing_ok=True)
                moved_cnt += 1
            if moved_cnt > 0:
                inbox_result = ingest_research.process_inbox_once(inbox_dir, actor="gemini")
                actions.append(
                    f"Replayed {moved_cnt} failed inbox drop(s): processed={inbox_result['processedCount']}, failed={inbox_result['failedCount']}"
                )
            else:
                actions.append("No failed inbox drops to replay")

    if sync_outbox:
        if dry_run:
            actions.append("[dry-run] Would synchronize outbox markdown files and QUEUE_INDEX.md")
        else:
            for j in db.list_research_jobs(status="queued", limit=200, include_prompt=True):
                research_queue._sync_job_outbox_file(j)
            research_queue._refresh_queue_index()
            actions.append("Synchronized research_bridge/outbox/ and QUEUE_INDEX.md")

    return {"ok": True, "dryRun": dry_run, "actions": actions, "inboxReplay": inbox_result}


def run_db_maintain(*, vacuum: bool = False, keep_backups: int = 30, dry_run: bool = False) -> dict[str, Any]:
    """Checkpoint WAL (TRUNCATE), PRAGMA optimize, optional VACUUM, prune corrupt/excess backups, and take a fresh backup."""
    db.init_db()
    keep = max(1, int(keep_backups))
    backups = _list_verified_backups()
    corrupt = [b for b in backups if not b["integrityOk"]]
    valid = [b for b in backups if b["integrityOk"]]
    excess = valid[keep:]

    if dry_run:
        return {
            "ok": True,
            "dryRun": True,
            "wouldRemoveCorruptBackups": [b["filename"] for b in corrupt],
            "wouldPruneExcessBackups": [b["filename"] for b in excess],
            "wouldVacuum": bool(vacuum),
        }

    removed: list[str] = []
    for b in corrupt + excess:
        try:
            Path(b["path"]).unlink(missing_ok=True)
            removed.append(b["filename"])
        except OSError:
            pass

    cp = db.checkpoint_wal("TRUNCATE")
    with db._DB_LOCK:
        with db.get_connection() as conn:
            conn.execute("PRAGMA optimize;")
            if vacuum:
                conn.execute("VACUUM;")
                conn.execute("PRAGMA wal_checkpoint(TRUNCATE);")

    ok_int, int_msgs = db.integrity_check(db.DB_PATH)
    b_info = db.backup_db()
    return {
        "ok": ok_int,
        "dryRun": False,
        "checkpoint": cp,
        "vacuumed": bool(vacuum),
        "integrityOk": ok_int,
        "integrityMessages": int_msgs,
        "removedBackups": removed,
        "freshBackup": b_info,
    }


def export_incident_bundle(*, output_path: Path | None = None, host: str = "127.0.0.1", port: int = 8790, skip_http: bool = False) -> dict[str, Any]:
    """Export a sanitized JSON diagnostic bundle for incident triage (zero secrets or personal paths)."""
    diag = run_doctor(host=host, port=port, skip_http=skip_http)
    recent_runs = []
    try:
        recent_runs = db.list_agent_runs(limit=25)
    except Exception:
        recent_runs = []

    bundle = {
        "bundleVersion": "1.0",
        "generatedAt": _utc_iso(),
        "pythonVersion": sys.version.split()[0],
        "platform": sys.platform,
        "doctor": diag,
        "recentAgentRuns": recent_runs,
    }
    target = Path(output_path) if output_path else (db.DATA_DIR / "ops_bundles" / f"aibo_diag_{_stamp()}.json")
    db._atomic_write_text(target, json.dumps(bundle, ensure_ascii=False, indent=2) + "\n")
    return {"ok": True, "bundlePath": str(target), "status": diag["status"]}


def _print_result(obj: dict[str, Any], as_json: bool) -> None:
    if as_json:
        print(json.dumps(obj, ensure_ascii=False, indent=2))
        return
    if "status" in obj and "checks" in obj:
        print(f"Aibo Doctor: {obj['status'].upper()} (checked {obj['checkedAt']})")
        for c in obj.get("criticals") or []:
            print(f"  [CRITICAL] {c}")
        for w in obj.get("warnings") or []:
            print(f"  [WARN]     {w}")
        if not obj.get("criticals") and not obj.get("warnings"):
            print("  All 10 health & invariant checks passed.")
        return
    print(json.dumps(obj, ensure_ascii=False, indent=2))


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Aibo Live Site Operations & Recovery CLI")
    parser.add_argument("--json", action="store_true", help="Emit machine-readable JSON output")
    sub = parser.add_subparsers(dest="cmd", required=True)

    p_doc = sub.add_parser("doctor", help="Run 10-point read-only health & invariant audit")
    p_doc.add_argument("--host", default=os.environ.get("AIBO_HOST", "127.0.0.1"))
    p_doc.add_argument("--port", type=int, default=int(os.environ.get("AIBO_PORT") or os.environ.get("VOS_PORT") or 8790))
    p_doc.add_argument("--skip-http", action="store_true")
    p_doc.add_argument("--require-http", action="store_true")
    p_doc.add_argument("--json", action="store_true", dest="sub_json")

    p_rec = sub.add_parser("recover", help="Safely recover Aibo from invalid/corrupt state")
    p_rec.add_argument("--dry-run", action="store_true")
    p_rec.add_argument("--no-quarantine", action="store_true")
    p_rec.add_argument("--json", action="store_true", dest="sub_json")

    p_res = sub.add_parser("restore", help="List backups or restore SQLite DB from backup/snapshot")
    p_res.add_argument("--list", action="store_true", dest="list_only")
    p_res.add_argument("--from", dest="from_source", default="")
    p_res.add_argument("--dry-run", action="store_true")
    p_res.add_argument("--json", action="store_true", dest="sub_json")

    p_qr = sub.add_parser("queue-repair", help="Repair research queue leases, dead-letters, inbox/outbox")
    p_qr.add_argument("--reclaim-leases", action="store_true")
    p_qr.add_argument("--force-all-running", action="store_true")
    p_qr.add_argument("--requeue-dead-letters", action="store_true")
    p_qr.add_argument("--job-id", default=None)
    p_qr.add_argument("--retry-failed-inbox", action="store_true")
    p_qr.add_argument("--sync-outbox", action="store_true")
    p_qr.add_argument("--dry-run", action="store_true")
    p_qr.add_argument("--json", action="store_true", dest="sub_json")

    p_dbm = sub.add_parser("db-maintain", help="Checkpoint WAL, optimize/vacuum DB, prune & verify backups")
    p_dbm.add_argument("--vacuum", action="store_true")
    p_dbm.add_argument("--keep", type=int, default=30)
    p_dbm.add_argument("--dry-run", action="store_true")
    p_dbm.add_argument("--json", action="store_true", dest="sub_json")

    p_bun = sub.add_parser("bundle", help="Export sanitized incident diagnostic JSON bundle")
    p_bun.add_argument("--output", default=None)
    p_bun.add_argument("--host", default=os.environ.get("AIBO_HOST", "127.0.0.1"))
    p_bun.add_argument("--port", type=int, default=int(os.environ.get("AIBO_PORT") or os.environ.get("VOS_PORT") or 8790))
    p_bun.add_argument("--skip-http", action="store_true")
    p_bun.add_argument("--json", action="store_true", dest="sub_json")

    args = parser.parse_args(argv)
    as_json = bool(args.json or getattr(args, "sub_json", False))

    try:
        if args.cmd == "doctor":
            res = run_doctor(host=args.host, port=args.port, skip_http=args.skip_http, require_http=args.require_http)
            _print_result(res, as_json)
            return int(res["exitCode"])

        if args.cmd == "recover":
            res = run_recover(dry_run=args.dry_run, quarantine=not args.no_quarantine)
            _print_result(res, as_json)
            return 0 if res["ok"] else 2

        if args.cmd == "restore":
            if args.list_only or not args.from_source:
                res = {
                    "ok": True,
                    "backups": _list_verified_backups(),
                    "snapshot": _check_json_file(db.SNAPSHOT_PATH),
                }
                _print_result(res, as_json)
                return 0
            res = run_restore(source=args.from_source, dry_run=args.dry_run)
            _print_result(res, as_json)
            return 0 if res["ok"] else 2

        if args.cmd == "queue-repair":
            res = run_queue_repair(
                reclaim_leases=args.reclaim_leases,
                force_all_running=args.force_all_running,
                requeue_dead_letters=args.requeue_dead_letters,
                job_id=args.job_id,
                retry_failed_inbox=args.retry_failed_inbox,
                sync_outbox=args.sync_outbox,
                dry_run=args.dry_run,
            )
            _print_result(res, as_json)
            return 0

        if args.cmd == "db-maintain":
            res = run_db_maintain(vacuum=args.vacuum, keep_backups=args.keep, dry_run=args.dry_run)
            _print_result(res, as_json)
            return 0 if res["ok"] else 2

        if args.cmd == "bundle":
            out_p = Path(args.output) if args.output else None
            res = export_incident_bundle(output_path=out_p, host=args.host, port=args.port, skip_http=args.skip_http)
            _print_result(res, as_json)
            return 0
    except Exception as exc:
        err = {"ok": False, "error": str(exc)}
        print(json.dumps(err, ensure_ascii=False, indent=2), file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
