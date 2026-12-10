#!/usr/bin/env python3
"""
Aibo — Zero-Dependency Local HTTP API, Static Workbench & MCP Server (Python stdlib)

Serves the Aibo browser workbench at `/` (default `127.0.0.1:8790`), persists all state
in SQLite (`data/aibo.db`), exposes REST + Streamable HTTP `POST /mcp` + shared SSE
`/api/events`, and accelerates reads with a thread-safe SWR memory/gzip cache (`cache_store.py`).
"""

from __future__ import annotations

import argparse
import datetime as dt
import gzip
import hashlib
import http.server
import json
import math
import mimetypes
import os
import queue
import signal
import sqlite3
import sys
import threading
import time
import traceback
import urllib.parse
from pathlib import Path
from typing import Any
from collections.abc import Callable

APP_DIR = Path(__file__).resolve().parent
DATA_DIR = Path(os.environ.get("AIBO_DATA_DIR") or (APP_DIR / "data")).resolve()
HYGIENE_REPORT_PATH = DATA_DIR / "hygiene_report.json"
DEFAULT_HOST = os.environ.get("AIBO_HOST", "127.0.0.1")
DEFAULT_PORT = int(os.environ.get("AIBO_PORT") or os.environ.get("VOS_PORT") or 8790)
MAX_REQUEST_BODY_BYTES = max(65536, int(os.environ.get("AIBO_MAX_BODY_BYTES", str(10 * 1024 * 1024))))
APP_VERSION = "1.1.0"
WORKSPACE_ID = hashlib.sha1(str(APP_DIR).encode("utf-8")).hexdigest()[:12]
_SERVER_START_MONO = time.monotonic()

for sub in (APP_DIR, APP_DIR / "research", APP_DIR / "scripts"):
    if str(sub) not in sys.path:
        sys.path.insert(0, str(sub))

import aibo_mcp  # noqa: E402
import cache_store  # noqa: E402
import db  # noqa: E402
import domain_service  # noqa: E402
import gap_planner  # noqa: E402
import gemini_bridge  # noqa: E402
import gemma_preprocessor  # noqa: E402
import ingest_ideas  # noqa: E402
import ingest_research  # noqa: E402
import local_hygiene  # noqa: E402
import meta_loader  # noqa: E402
import prompt_templates  # noqa: E402
import research_queue  # noqa: E402
import research_worker  # noqa: E402
import setup_automation  # noqa: E402

SERVER_CACHE = cache_store.DEFAULT_CACHE

_WORKER_RUN_LOCK = threading.Lock()
_ACTIVE_WORKER_THREAD: threading.Thread | None = None
_LAST_WORKER_ERROR: str | None = None

_READY_CACHE_LOCK = threading.Lock()
_READY_CACHE: dict[str, Any] = {"ts": 0.0, "db_path": "", "ok": False, "details": []}

# Strict static file allowlist — prevents exposing SQLite DBs, backups, .git, or Python source.
_ALLOWED_ROOT_STATIC = frozenset({
    "index.html",
    "style.css",
    "favicon.svg",
    "favicon.ico",
    "app.js",
    "atlas.js",
    "cache.js",
    "circuit_graph.js",
    "decision_ui.js",
    "demo_tour.js",
    "ecosystem.js",
    "engine.js",
    "icons.js",
    "idea_detail.js",
    "knowledge_ui.js",
    "queue_ui.js",
    "resources.js",
    "seed_data.js",
    "spline.js",
    "wiki_ui.js",
})
_ALLOWED_STATIC_DATA = frozenset({
    "data/seed_data.json",
    "data/sample_decision_seed.json",
})
_TEXT_COMPRESSIBLE_EXTS = frozenset({".html", ".js", ".css", ".svg", ".json"})
_LONG_CACHE_IMAGE_EXTS = frozenset({".png", ".ico", ".webp", ".jpg", ".jpeg"})

_STATIC_CACHE_LOCK = threading.Lock()
_STATIC_FILE_CACHE: dict[str, tuple[int, int, str, bytes, bytes | None]] = {}
_STATIC_CACHE_MAX = 64

_MUTATING_MCP_TOOLS = frozenset({
    "aibo_claim_next_research_job",
    "aibo_heartbeat_research_job",
    "aibo_enqueue_research_job",
    "aibo_submit_research_result",
    "aibo_fail_research_job",
    "aibo_upsert_evidence_or_bet",
    "aibo_ingest_research",
    "aibo_upsert_resource_or_entity",
    "aibo_swap_or_reuse_resource",
    "aibo_wire_circuit_flow",
    "aibo_derive_idea_from_resources",
    "aibo_log_circuit_actuals_and_variance",
    "vos_log_belief_update",
    "vos_log_buyer_signal",
})


class _PayloadTooLargeError(Exception):
    """Raised when an HTTP request body exceeds MAX_REQUEST_BODY_BYTES."""


class _SSEBroadcaster:
    """Shared DB-change broadcaster so N open browser tabs use O(1) SQLite polling thread."""

    def __init__(self, poll_sec: float = 0.5) -> None:
        self._poll_sec = max(0.1, float(poll_sec))
        self._lock = threading.Lock()
        self._subscribers: set[queue.Queue[dict[str, Any]]] = set()
        self._wake = threading.Event()
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None

    def subscribe(self) -> queue.Queue[dict[str, Any]]:
        q: queue.Queue[dict[str, Any]] = queue.Queue(maxsize=16)
        with self._lock:
            self._subscribers.add(q)
            if self._thread is None or not self._thread.is_alive():
                self._stop.clear()
                self._thread = threading.Thread(target=self._watch_loop, name="aibo-sse-watcher", daemon=True)
                self._thread.start()
        return q

    def unsubscribe(self, q: queue.Queue[dict[str, Any]]) -> None:
        with self._lock:
            self._subscribers.discard(q)
            if not self._subscribers:
                self._stop.set()
                self._wake.set()

    def notify(self) -> None:
        """Wake the shared watcher immediately after an in-process DB write."""
        self._wake.set()

    def stop(self) -> None:
        self._stop.set()
        self._wake.set()

    def _broadcast(self, sig: dict[str, Any]) -> None:
        with self._lock:
            subs = list(self._subscribers)
        for q in subs:
            try:
                q.put_nowait(sig)
            except queue.Full:
                try:
                    q.get_nowait()
                except queue.Empty:
                    pass
                try:
                    q.put_nowait(sig)
                except queue.Full:
                    pass

    def _watch_loop(self) -> None:
        watch_conn: sqlite3.Connection | None = None
        watch_path = ""
        last_tok = ""
        try:
            while not self._stop.is_set():
                cur_path = str(db.DB_PATH)
                if watch_conn is not None and cur_path != watch_path:
                    try:
                        watch_conn.close()
                    except Exception:
                        pass
                    watch_conn = None
                if watch_conn is None and db.DB_PATH.exists():
                    try:
                        watch_conn = sqlite3.connect(
                            f"file:{db.DB_PATH}?mode=ro",
                            uri=True,
                            timeout=2.0,
                            check_same_thread=False,
                            factory=db._AutoCloseConnection,
                        )
                        watch_path = cur_path
                    except Exception:
                        watch_conn = None
                sig = db.get_db_version_token(watch_conn)
                tok = sig["token"]
                if last_tok and tok != last_tok:
                    self._broadcast(sig)
                last_tok = tok
                self._wake.wait(timeout=self._poll_sec)
                self._wake.clear()
                with self._lock:
                    if not self._subscribers:
                        return
        finally:
            if watch_conn is not None:
                try:
                    watch_conn.close()
                except Exception:
                    pass


_SSE_BROADCASTER = _SSEBroadcaster(poll_sec=0.5)


def _invalidate_and_notify(reason: str = "mutation") -> None:
    """Invalidate server RAM cache and wake connected SSE clients immediately."""
    SERVER_CACHE.invalidate_all(reason=reason)
    _SSE_BROADCASTER.notify()


def _meta_cache_sig() -> str:
    return "|".join(f"{f}:{m}:{s}" for f, m, s in meta_loader.get_meta_signature())


def _capabilities_cache_sig() -> str:
    return f"{_meta_cache_sig()}|{db.get_db_file_signature()}"


def _trigger_background_worker(
    *,
    job_id: str | None = None,
    runner: str | None = None,
    run_autopilot: bool = False,
    max_jobs: int | None = None,
) -> dict[str, Any]:
    global _ACTIVE_WORKER_THREAD, _LAST_WORKER_ERROR
    with _WORKER_RUN_LOCK:
        if _ACTIVE_WORKER_THREAD is not None and _ACTIVE_WORKER_THREAD.is_alive():
            return {"ok": True, "started": False, "alreadyRunning": True, "message": "Research worker is already running."}
        _LAST_WORKER_ERROR = None
        cfg = db.get_autopilot_config()
        job_params: dict[str, Any] = {}
        if job_id:
            try:
                j_row = db.get_research_job(job_id, include_events=False, include_prompt=False)
                if j_row and isinstance(j_row.get("params"), dict):
                    job_params = j_row["params"]
            except Exception:
                job_params = {}
        chosen_runner = str(runner or job_params.get("cliRunner") or cfg.get("cliRunner") or "agy").strip().lower()
        if chosen_runner not in ("agy", "gemini", "mock"):
            chosen_runner = "agy"
        lim = int(max_jobs or cfg.get("maxJobsPerRun") or 1)
        model_str = str(job_params.get("model") or cfg.get("model") or "")
        effort_str = str(job_params.get("effort") or cfg.get("effort") or "")
        mode_str = str(job_params.get("mode") or cfg.get("mode") or "")
        try:
            timeout_val = max(30, min(1800, int(job_params.get("timeoutSec") or cfg.get("timeoutSec") or 420)))
        except (TypeError, ValueError):
            timeout_val = 420

        def _run() -> None:
            global _LAST_WORKER_ERROR
            try:
                research_worker.drain_queue_once(
                    runner=chosen_runner,
                    worker_id=f"{chosen_runner}-cli-worker",
                    max_jobs=lim,
                    job_id=job_id,
                    allowed_targets=("antigravity", "any") if not job_id else None,
                    model=model_str,
                    effort=effort_str,
                    mode=mode_str,
                    timeout_sec=timeout_val,
                    run_autopilot=run_autopilot,
                )
                _invalidate_and_notify("background_worker")
            except Exception as exc:
                _LAST_WORKER_ERROR = f"{type(exc).__name__}: {exc}"
                sys.stderr.write(f"[aibo-worker] background worker failed: {_LAST_WORKER_ERROR}\n")
                traceback.print_exc(file=sys.stderr)

        th = threading.Thread(target=_run, name="aibo-research-worker-bg", daemon=True)
        _ACTIVE_WORKER_THREAD = th
        th.start()
        return {"ok": True, "started": True, "alreadyRunning": False, "runner": chosen_runner, "jobId": job_id or None}


def _num_clean(raw: Any) -> int | float:
    if isinstance(raw, bool):
        raise ValueError("boolean value is not numeric")
    f = float(raw)
    if not math.isfinite(f):
        raise ValueError("non-finite numeric value")
    return int(f) if f.is_integer() else f


def _parse_constraint_overrides_map(raw_map: dict[str, Any]) -> dict[str, Any]:
    overrides: dict[str, Any] = {}
    for key in ("capitalCeiling", "weeklyHoursAvailable", "runwayMonths"):
        if key in raw_map and raw_map[key] is not None and str(raw_map[key]).strip() != "":
            overrides[key] = _num_clean(raw_map[key])
    if "paybackHorizonDays" in raw_map and raw_map["paybackHorizonDays"] is not None and str(raw_map["paybackHorizonDays"]).strip() != "":
        if isinstance(raw_map["paybackHorizonDays"], bool):
            raise ValueError("boolean value is not numeric")
        f = float(raw_map["paybackHorizonDays"])
        if not math.isfinite(f):
            raise ValueError("non-finite numeric value")
        overrides["paybackHorizonDays"] = int(f)
    if "riskTolerance" in raw_map and raw_map["riskTolerance"] is not None and str(raw_map["riskTolerance"]).strip() != "":
        overrides["riskTolerance"] = str(raw_map["riskTolerance"]).strip()
    return overrides


def _parse_constraint_overrides(qs: dict[str, list[str]]) -> dict[str, Any] | None:
    raw_map = {k: vals[0] for k, vals in qs.items() if vals}
    overrides = _parse_constraint_overrides_map(raw_map)
    return overrides or None


def _parse_constraint_overrides_request(qs: dict[str, list[str]], body: dict[str, Any] | None = None) -> dict[str, Any] | None:
    merged: dict[str, Any] = _parse_constraint_overrides(qs) or {}
    if isinstance(body, dict) and "constraintOverrides" in body and body["constraintOverrides"] is not None:
        co = body["constraintOverrides"]
        if not isinstance(co, dict):
            raise ValueError("'constraintOverrides' must be a JSON object.")
        merged.update(_parse_constraint_overrides_map(co))
    return merged or None


def _parse_cash_cycle_overrides(raw_map: dict[str, Any] | None) -> dict[str, Any] | None:
    if not isinstance(raw_map, dict):
        return None
    overrides: dict[str, Any] = {}
    for key in ("buyerDepositPct", "creditLineUsd", "creditAprPct", "monthlyUnitsOverride"):
        if key in raw_map and raw_map[key] is not None and str(raw_map[key]).strip() != "":
            overrides[key] = float(_num_clean(raw_map[key]))
    for key in ("buyerPaymentTermsDays", "supplierTermsDays"):
        if key in raw_map and raw_map[key] is not None and str(raw_map[key]).strip() != "":
            if isinstance(raw_map[key], bool):
                raise ValueError("boolean value is not numeric")
            f = float(raw_map[key])
            if not math.isfinite(f):
                raise ValueError("non-finite numeric value")
            overrides[key] = round(f)
    if "billingCadenceOverride" in raw_map and raw_map["billingCadenceOverride"] is not None:
        cad = str(raw_map["billingCadenceOverride"]).strip().lower()
        if cad:
            overrides["billingCadenceOverride"] = cad
    return overrides or None


def _parse_bool_flag(raw: Any, field_name: str) -> bool:
    if isinstance(raw, bool):
        return raw
    if isinstance(raw, (int, float)) and not isinstance(raw, bool):
        return bool(raw)
    low = str(raw or "").strip().lower()
    if low in ("1", "true", "yes", "on"):
        return True
    if low in ("0", "false", "no", "off"):
        return False
    raise ValueError(f"Invalid boolean value for '{field_name}': {raw!r}")


def _parse_sequence_plan_options(
    qs: dict[str, list[str]],
    body: dict[str, Any] | None = None,
) -> dict[str, Any] | None:
    raw_map: dict[str, Any] = {k: vals[0] for k, vals in qs.items() if vals}
    if isinstance(body, dict):
        if "options" in body and body["options"] is not None:
            if not isinstance(body["options"], dict):
                raise ValueError("'options' must be a JSON object.")
            raw_map.update(body["options"])
        for k in (
            "horizonMonths",
            "horizon_months",
            "maxConcurrentIdeas",
            "max_concurrent_ideas",
            "reinvestSurplus",
            "reinvest_surplus",
            "includeIdeaIds",
            "include_idea_ids",
        ):
            if k in body and body[k] is not None:
                raw_map[k] = body[k]

    opts: dict[str, Any] = {}
    for src_k in ("horizonMonths", "horizon_months"):
        if src_k in raw_map and raw_map[src_k] is not None and str(raw_map[src_k]).strip() != "":
            val = _num_clean(raw_map[src_k])
            if isinstance(val, float) and not val.is_integer():
                raise ValueError("'horizonMonths' must be an integer.")
            opts["horizonMonths"] = int(val)
            break
    for src_k in ("maxConcurrentIdeas", "max_concurrent_ideas"):
        if src_k in raw_map and raw_map[src_k] is not None and str(raw_map[src_k]).strip() != "":
            val = _num_clean(raw_map[src_k])
            if isinstance(val, float) and not val.is_integer():
                raise ValueError("'maxConcurrentIdeas' must be an integer.")
            opts["maxConcurrentIdeas"] = int(val)
            break
    for src_k in ("reinvestSurplus", "reinvest_surplus"):
        if src_k in raw_map and raw_map[src_k] is not None and str(raw_map[src_k]).strip() != "":
            opts["reinvestSurplus"] = _parse_bool_flag(raw_map[src_k], "reinvestSurplus")
            break
    for src_k in ("includeIdeaIds", "include_idea_ids"):
        if src_k in raw_map and raw_map[src_k] is not None:
            raw_inc = raw_map[src_k]
            if isinstance(raw_inc, list):
                opts["includeIdeaIds"] = [str(x).strip() for x in raw_inc if str(x).strip()]
            elif isinstance(raw_inc, str):
                opts["includeIdeaIds"] = [s.strip() for s in raw_inc.split(",") if s.strip()]
            else:
                raise ValueError("'includeIdeaIds' must be an array or comma-separated string.")
            break
    return opts or None


def _parse_circuit_import_request(
    qs: dict[str, list[str]],
    body: dict[str, Any],
) -> tuple[dict[str, Any], bool, str]:
    if "pack" in body and body["pack"] is not None:
        raw_pack = body["pack"]
        if not isinstance(raw_pack, dict):
            raise ValueError("'pack' must be a JSON object.")
        pack = raw_pack
    else:
        pack = body

    dry_run = True
    if qs.get("dryRun"):
        dry_run = _parse_bool_flag(qs["dryRun"][0], "dryRun")
    elif qs.get("dry_run"):
        dry_run = _parse_bool_flag(qs["dry_run"][0], "dry_run")
    elif body.get("dryRun") is not None:
        dry_run = _parse_bool_flag(body["dryRun"], "dryRun")
    elif body.get("dry_run") is not None:
        dry_run = _parse_bool_flag(body["dry_run"], "dry_run")

    conflict_policy = str(
        body.get("conflictPolicy")
        or body.get("conflict_policy")
        or (qs.get("conflictPolicy") or [""])[0]
        or (qs.get("conflict_policy") or [""])[0]
        or "remap"
    ).strip() or "remap"
    return pack, dry_run, conflict_policy


def _sha1_etag(payload_bytes: bytes) -> str:
    return '"' + hashlib.sha1(payload_bytes).hexdigest()[:16] + '"'


def _resolve_allowed_static_path(clean_path: str) -> Path | None:
    """Resolve an HTTP path against the strict static asset allowlist, blocking traversal & secrets."""
    rel = clean_path.lstrip("/")
    if not rel:
        rel = "index.html"
    # Reject null bytes, backslashes, or any dotfile/traversal segment
    if "\x00" in rel or "\\" in rel:
        return None
    parts = rel.split("/")
    if any(not seg or seg in (".", "..") or seg.startswith(".") for seg in parts):
        return None

    allowed = False
    if len(parts) == 1 and rel in _ALLOWED_ROOT_STATIC:
        allowed = True
    elif rel in _ALLOWED_STATIC_DATA:
        allowed = True
    elif len(parts) == 2 and parts[0] == "styles" and parts[1].endswith(".css"):
        allowed = True
    elif len(parts) == 2 and parts[0] == "meta" and parts[1].endswith(".json"):
        allowed = True
    elif parts[0] == "assets":
        allowed = True
    elif len(parts) >= 3 and parts[0] == "docs" and parts[1] == "screenshots":
        allowed = True

    if not allowed:
        return None

    try:
        resolved = (APP_DIR / rel).resolve()
        if not resolved.is_relative_to(APP_DIR.resolve()):
            return None
    except OSError:
        return None
    return resolved if resolved.is_file() else None


def _check_readiness() -> tuple[bool, dict[str, Any]]:
    """Run a 15-second cached readiness probe verifying meta/*.json and SQLite integrity."""
    now = time.monotonic()
    db_path_str = str(db.DB_PATH)
    with _READY_CACHE_LOCK:
        if _READY_CACHE["db_path"] == db_path_str and (now - float(_READY_CACHE["ts"])) < 15.0:
            return bool(_READY_CACHE["ok"]), {
                "ok": bool(_READY_CACHE["ok"]),
                "ready": bool(_READY_CACHE["ok"]),
                "workspaceId": WORKSPACE_ID,
                "version": APP_VERSION,
                "integrity": _READY_CACHE["details"],
            }

    errors: list[str] = []
    try:
        meta_loader.load_meta_bundle()
    except Exception as exc:
        errors.append(f"meta_load_error: {exc}")
    try:
        db.init_db()
        ok_int, int_msgs = db.integrity_check()
        if not ok_int:
            errors.append(f"sqlite_integrity_error: {'; '.join(int_msgs)}")
    except Exception as exc:
        errors.append(f"sqlite_error: {exc}")

    is_ok = len(errors) == 0
    details = ["ok"] if is_ok else errors
    with _READY_CACHE_LOCK:
        _READY_CACHE["ts"] = time.monotonic()
        _READY_CACHE["db_path"] = db_path_str
        _READY_CACHE["ok"] = is_ok
        _READY_CACHE["details"] = details
    return is_ok, {
        "ok": is_ok,
        "ready": is_ok,
        "workspaceId": WORKSPACE_ID,
        "version": APP_VERSION,
        "integrity": details,
    }


_DOC_CATALOG: list[dict[str, str]] = [
    {"slug": "wiki", "title": "Complete Reference Manual & Wiki", "path": "WIKI.md", "badge": "MASTER WIKI"},
    {"slug": "how-to-use", "title": "60-Second Founder Quickstart", "path": "HOW_TO_USE.md", "badge": "START HERE"},
    {"slug": "spec", "title": "Product Architecture & Spec", "path": "SPEC.md", "badge": "SPEC"},
    {"slug": "api", "title": "REST API, SQLite & 32-Tool MCP", "path": "docs/AGENT_AND_API_REFERENCE.md", "badge": "API & MCP"},
    {"slug": "recipes", "title": "10 End-to-End Use Cases & Recipes", "path": "docs/USE_CASES_AND_RECIPES.md", "badge": "PLAYBOOKS"},
    {"slug": "ops", "title": "Live Site Operations, Recovery & Deployment", "path": "docs/OPERATIONS_AND_DEPLOYMENT.md", "badge": "OPS & DEPLOY"},
    {"slug": "gemini-gem", "title": "Companion Gemini Gem Prompt", "path": "GEMINI_GEM_PROMPT.md", "badge": "GEMINI"},
    {"slug": "agents", "title": "AI Agent Operating Guide", "path": "AGENTS.md", "badge": "AGENTS"},
    {"slug": "data-safety", "title": "Data Safety & Sanitization Contract", "path": "DATA_SAFETY_CONTRACT.md", "badge": "SAFETY"},
]
_DOC_BY_SLUG: dict[str, dict[str, str]] = {d["slug"]: d for d in _DOC_CATALOG}


def _list_docs_catalog() -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    for item in _DOC_CATALOG:
        p = APP_DIR / item["path"]
        exists = p.is_file()
        st = p.stat() if exists else None
        out.append({
            "slug": item["slug"],
            "title": item["title"],
            "path": item["path"],
            "badge": item["badge"],
            "exists": exists,
            "sizeBytes": int(st.st_size) if st else 0,
            "updatedAt": dt.datetime.fromtimestamp(st.st_mtime, tz=dt.UTC).isoformat(timespec="seconds") if st else "",
        })
    return out


class AiboHTTPHandler(http.server.BaseHTTPRequestHandler):
    """HTTP request handler for Aibo static assets, REST API, SSE events, and Streamable HTTP MCP."""

    protocol_version = "HTTP/1.1"

    def log_message(self, format: str, *args: Any) -> None:
        if os.environ.get("VOS_QUIET_LOGS") == "1":
            return
        super().log_message(format, *args)

    def end_headers(self) -> None:
        self.send_header("X-Workspace-Id", WORKSPACE_ID)
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "SAMEORIGIN")
        self.send_header("Referrer-Policy", "same-origin")
        super().end_headers()

    def _accepts_gzip(self) -> bool:
        ae = str(self.headers.get("Accept-Encoding") or "").lower()
        return "gzip" in ae

    def _send_json(
        self,
        data: Any,
        status: int = 200,
        etag: str | None = None,
        cache_control: str = "no-store",
        extra_headers: dict[str, str] | None = None,
    ) -> None:
        raw = json.dumps(data, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        if etag is None and status == 200:
            etag = _sha1_etag(raw)
        if etag and status == 200:
            inm = str(self.headers.get("If-None-Match") or "").strip()
            if inm == etag:
                self.send_response(304)
                self.send_header("ETag", etag)
                self.send_header("Cache-Control", cache_control)
                self.send_header("Content-Length", "0")
                if extra_headers:
                    for hk, hv in extra_headers.items():
                        self.send_header(hk, hv)
                self.end_headers()
                return

        use_gzip = len(raw) >= 1024 and self._accepts_gzip()
        body = gzip.compress(raw, compresslevel=5) if use_gzip else raw

        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", cache_control)
        if use_gzip:
            self.send_header("Content-Encoding", "gzip")
            self.send_header("Vary", "Accept-Encoding")
        if etag:
            self.send_header("ETag", etag)
        if extra_headers:
            for hk, hv in extra_headers.items():
                self.send_header(hk, hv)
        self.end_headers()
        self.wfile.write(body)

    def _send_cached_json(
        self,
        key: str,
        builder: Callable[[], Any],
        *,
        force_refresh: bool = False,
        cache_control: str = "no-cache",
        sig_getter: Callable[[], str] | None = None,
    ) -> None:
        entry, cache_status = SERVER_CACHE.get_or_build(
            key,
            builder,
            force_refresh=force_refresh,
            db_scope=str(db.DB_PATH),
            sig_getter=sig_getter or db.get_db_file_signature,
        )
        inm = str(self.headers.get("If-None-Match") or "").strip()
        if inm and inm == entry.etag:
            self.send_response(304)
            self.send_header("ETag", entry.etag)
            self.send_header("Cache-Control", cache_control)
            self.send_header("X-Aibo-Cache", cache_status)
            self.send_header("Content-Length", "0")
            self.end_headers()
            return

        use_gzip = self._accepts_gzip()
        payload = entry.gzip_bytes if use_gzip else entry.json_bytes
        self.send_response(200)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(payload)))
        self.send_header("Cache-Control", cache_control)
        self.send_header("ETag", entry.etag)
        self.send_header("X-Aibo-Cache", cache_status)
        if use_gzip:
            self.send_header("Content-Encoding", "gzip")
            self.send_header("Vary", "Accept-Encoding")
        self.end_headers()
        self.wfile.write(payload)

    def _serve_static_file(self, clean_path: str, head_only: bool = False) -> None:
        file_path = _resolve_allowed_static_path(clean_path)
        if file_path is None:
            self._send_json({"ok": False, "error": f"Not found: {clean_path}"}, status=404)
            return

        st = file_path.stat()
        mtime_ns = int(st.st_mtime_ns)
        size = int(st.st_size)
        ext = file_path.suffix.lower()
        cache_key = str(file_path)

        raw: bytes
        gz: bytes | None
        etag: str
        with _STATIC_CACHE_LOCK:
            cached = _STATIC_FILE_CACHE.get(cache_key)
        if cached is not None and cached[0] == mtime_ns and cached[1] == size:
            _, _, etag, raw, gz = cached
        else:
            raw = file_path.read_bytes()
            etag = f'"{hashlib.sha1(f"{mtime_ns}:{size}".encode("ascii")).hexdigest()[:16]}"'
            gz = gzip.compress(raw, compresslevel=5) if (ext in _TEXT_COMPRESSIBLE_EXTS and len(raw) >= 512) else None
            with _STATIC_CACHE_LOCK:
                if len(_STATIC_FILE_CACHE) >= _STATIC_CACHE_MAX:
                    _STATIC_FILE_CACHE.pop(next(iter(_STATIC_FILE_CACHE)))
                _STATIC_FILE_CACHE[cache_key] = (mtime_ns, size, etag, raw, gz)

        cache_control = "public, max-age=3600" if ext in _LONG_CACHE_IMAGE_EXTS else "no-cache"
        inm = str(self.headers.get("If-None-Match") or "").strip()
        if inm and inm == etag:
            self.send_response(304)
            self.send_header("ETag", etag)
            self.send_header("Cache-Control", cache_control)
            self.send_header("Content-Length", "0")
            self.end_headers()
            return

        ctype, _ = mimetypes.guess_type(str(file_path))
        if ext == ".js":
            ctype = "application/javascript; charset=utf-8"
        elif ext == ".css":
            ctype = "text/css; charset=utf-8"
        elif ext == ".html":
            ctype = "text/html; charset=utf-8"
        elif ext == ".svg":
            ctype = "image/svg+xml"
        elif ext == ".json":
            ctype = "application/json; charset=utf-8"
        elif not ctype:
            ctype = "application/octet-stream"

        use_gzip = gz is not None and self._accepts_gzip()
        body = gz if use_gzip and gz is not None else raw

        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", cache_control)
        self.send_header("ETag", etag)
        if use_gzip:
            self.send_header("Content-Encoding", "gzip")
            self.send_header("Vary", "Accept-Encoding")
        self.end_headers()
        if not head_only:
            self.wfile.write(body)

    def _read_json_body(self) -> dict[str, Any]:
        raw_len = self.headers.get("Content-Length")
        if raw_len is None or str(raw_len).strip() == "":
            return {}
        try:
            length = int(str(raw_len).strip())
        except ValueError as exc:
            raise ValueError(f"Invalid Content-Length header: {raw_len!r}") from exc
        if length < 0:
            raise ValueError("Content-Length cannot be negative.")
        if length > MAX_REQUEST_BODY_BYTES:
            raise _PayloadTooLargeError(f"Request body exceeds limit ({MAX_REQUEST_BODY_BYTES} bytes).")
        if length == 0:
            return {}
        raw = self.rfile.read(length)
        if not raw:
            return {}
        obj = json.loads(raw.decode("utf-8"))
        return obj if isinstance(obj, dict) else {"payload": obj}

    def _actor_from_req(self, body: dict[str, Any] | None = None, default: str = "founder") -> str:
        hdr = str(self.headers.get("X-Aibo-Actor") or self.headers.get("X-Venture-Actor") or "").strip()
        raw = hdr or (str((body or {}).get("actor") or "").strip()) or default
        return db.normalize_actor(raw, default=default)

    def _clean_path(self) -> tuple[str, dict[str, list[str]]]:
        parsed = urllib.parse.urlparse(self.path)
        clean = parsed.path
        if clean.startswith("/Aibo/"):
            clean = clean[len("/Aibo") :]
        elif clean == "/Aibo":
            clean = "/"
        return clean, urllib.parse.parse_qs(parsed.query)

    def _handle_save_state(self, body: dict[str, Any]) -> None:
        saved_at = db.save_full_state(body)
        _invalidate_and_notify("save_full_state")
        self._send_json({"ok": True, "savedAt": saved_at, "state": saved_at, "workspaceId": WORKSPACE_ID})

    def do_HEAD(self) -> None:
        path, _ = self._clean_path()
        if path.startswith("/api/"):
            self.send_response(405)
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        self._serve_static_file(path, head_only=True)

    def _handle_get_system_and_state(
        self,
        path: str,
        qs: dict[str, list[str]],
        force_refresh: bool,
    ) -> bool:
        if path == "/api/health":
            stats = db.get_stats()
            self._send_json({
                "ok": True,
                "service": "aibo",
                "version": APP_VERSION,
                "pid": os.getpid(),
                "uptimeSec": round(time.monotonic() - _SERVER_START_MONO, 1),
                "workspaceId": WORKSPACE_ID,
                "appDir": str(APP_DIR),
                "dbPath": str(db.DB_PATH),
                "stats": stats,
                "cache": SERVER_CACHE.status(str(db.DB_PATH)),
            })
            return True

        if path == "/api/ready":
            is_ready, payload = _check_readiness()
            self._send_json(payload, status=200 if is_ready else 503)
            return True

        if path == "/api/meta":
            self._send_cached_json(
                "meta",
                lambda: {"ok": True, "meta": meta_loader.load_meta_bundle(), "workspaceId": WORKSPACE_ID},
                force_refresh=force_refresh,
                sig_getter=_meta_cache_sig,
            )
            return True

        if path == "/api/capabilities":
            self._send_cached_json(
                "capabilities",
                lambda: {
                    "ok": True,
                    "capabilities": meta_loader.load_capabilities(),
                    "stats": db.get_stats(),
                    "workspaceId": WORKSPACE_ID,
                },
                force_refresh=force_refresh,
                sig_getter=_capabilities_cache_sig,
            )
            return True

        if path == "/api/docs":
            self._send_json({"ok": True, "docs": _list_docs_catalog()}, cache_control="no-cache")
            return True

        if path.startswith("/api/docs/") and path.count("/") == 3:
            slug = urllib.parse.unquote(path[len("/api/docs/") :]).strip().lower()
            item = _DOC_BY_SLUG.get(slug)
            if not item:
                self._send_json({"ok": False, "error": f"Unknown documentation slug '{slug}'."}, status=404)
                return True
            doc_path = APP_DIR / item["path"]
            if not doc_path.is_file():
                self._send_json({"ok": False, "error": f"Documentation file '{item['path']}' not found."}, status=404)
                return True
            st = doc_path.stat()
            md_text = doc_path.read_text(encoding="utf-8")
            self._send_json(
                {
                    "ok": True,
                    "doc": {
                        "slug": item["slug"],
                        "title": item["title"],
                        "path": item["path"],
                        "badge": item["badge"],
                        "markdown": md_text,
                        "sizeBytes": int(st.st_size),
                        "updatedAt": dt.datetime.fromtimestamp(st.st_mtime, tz=dt.UTC).isoformat(timespec="seconds"),
                    },
                },
                cache_control="no-cache",
            )
            return True

        if path == "/api/state":
            self._send_cached_json(
                "state",
                lambda: {"ok": True, "exists": True, "state": db.get_full_state(), "workspaceId": WORKSPACE_ID},
                force_refresh=force_refresh,
            )
            return True

        if path == "/api/cache/status":
            st_entry, _ = SERVER_CACHE.get_or_build(
                "state",
                lambda: {"ok": True, "exists": True, "state": db.get_full_state(), "workspaceId": WORKSPACE_ID},
                db_scope=str(db.DB_PATH),
                sig_getter=db.get_db_file_signature,
            )
            rs_entry, _ = SERVER_CACHE.get_or_build(
                "resources",
                lambda: (lambda items: {"ok": True, "resources": items, "count": len(items)})(db.list_resources()),
                db_scope=str(db.DB_PATH),
                sig_getter=db.get_db_file_signature,
            )
            cands = ((st_entry.data or {}).get("state") or {}).get("candidates") or []
            self._send_json({
                "ok": True,
                "workspaceId": WORKSPACE_ID,
                "stateEtag": st_entry.etag,
                "resourcesEtag": rs_entry.etag,
                "ideasCount": len(cands),
                "cache": SERVER_CACHE.status(str(db.DB_PATH)),
            })
            return True

        if path == "/api/research-cursor":
            cur_path = APP_DIR / "research" / "research_cursor.json"
            if not cur_path.is_file():
                self._send_json({"ok": True, "exists": False, "cursor": None})
                return True
            cur_obj = json.loads(cur_path.read_text(encoding="utf-8"))
            self._send_json({"ok": True, "exists": True, "cursor": cur_obj})
            return True

        if path == "/api/clusters":
            self._send_cached_json(
                "clusters",
                lambda: {"ok": True, **db.get_cluster_summary()},
                force_refresh=force_refresh,
            )
            return True

        if path == "/api/entities":
            role_filter = str((qs.get("role") or [""])[0] or "").strip()
            items = db.list_entities(role=role_filter or None)
            self._send_json({"ok": True, "entities": items, "count": len(items)})
            return True

        if path == "/api/belief-updates":
            limit = int((qs.get("limit") or ["100"])[0] or 100)
            items = db.list_belief_updates(limit=limit)
            self._send_json({"ok": True, "beliefUpdates": items, "count": len(items)})
            return True

        if path == "/api/agent-runs":
            limit = int((qs.get("limit") or ["50"])[0] or 50)
            actor = str((qs.get("actor") or [""])[0] or "").strip() or None
            action = str((qs.get("action") or [""])[0] or "").strip() or None
            runs = db.list_agent_runs(limit=limit, actor=actor, action=action)
            self._send_json({"ok": True, "agentRuns": runs, "count": len(runs)})
            return True

        if path in ("/api/gaps", "/api/gaps/6d"):
            count = int((qs.get("count") or ["40"])[0] or 40)
            shards = int((qs.get("shards") or ["8"])[0] or 8)
            bins = int((qs.get("bins") or ["5"])[0] or 5)
            plan = gap_planner.compute_6d_gap_plan(count=count, shards=shards, bins=bins)
            self._send_json(plan)
            return True

        if path == "/api/gemma/status":
            ollama_url = str((qs.get("ollamaUrl") or [local_hygiene.DEFAULT_OLLAMA_URL])[0])
            embed_model = str((qs.get("embedModel") or [""])[0] or "").strip() or None
            llm_model = str((qs.get("llmModel") or [""])[0] or "").strip() or None
            memory_profile = str((qs.get("profile") or qs.get("memoryProfile") or ["auto"])[0] or "auto").strip()
            st = local_hygiene.check_ollama_status(
                ollama_url=ollama_url,
                embed_model=embed_model,
                llm_model=llm_model,
                memory_profile=memory_profile,
            )
            self._send_json(st)
            return True

        if path == "/api/hygiene/report":
            if not HYGIENE_REPORT_PATH.is_file():
                self._send_json(
                    {
                        "ok": True,
                        "available": False,
                        "wedges": [],
                        "wedgeChampions": [],
                        "correlatedPairs": [],
                        "nearDuplicates": [],
                        "knockoutSuspects": [],
                        "resourceCanonicalization": {"proposedFamilies": []},
                    },
                    cache_control="no-cache",
                )
                return True
            raw_txt = HYGIENE_REPORT_PATH.read_text(encoding="utf-8")
            obj = json.loads(raw_txt)
            if isinstance(obj, dict):
                obj.setdefault("ok", True)
                obj["available"] = True
            self._send_json(obj, cache_control="no-cache")
            return True

        if path == "/api/events":
            self._serve_sse_events()
            return True

        return False

    def _handle_get_resources_and_circuits(
        self,
        path: str,
        qs: dict[str, list[str]],
        force_refresh: bool,
    ) -> bool:
        if path == "/api/resources":
            self._send_cached_json(
                "resources",
                lambda: (lambda items: {"ok": True, "resources": items, "count": len(items)})(db.list_resources()),
                force_refresh=force_refresh,
            )
            return True

        if path == "/api/resources/graph":
            filters = {
                "domain": str((qs.get("domain") or [""])[0] or "").strip(),
                "roleGroup": str((qs.get("roleGroup") or [""])[0] or "").strip(),
                "ideaId": str((qs.get("ideaId") or [""])[0] or "").strip(),
                "q": str((qs.get("q") or [""])[0] or "").strip(),
            }
            include_rev = str((qs.get("includeReverseCircuits") or qs.get("include_reverse_circuits") or [""])[0] or "").strip().lower() in ("1", "true", "yes")
            if not any(filters.values()) and not include_rev:
                self._send_cached_json(
                    "resources_graph",
                    lambda: domain_service.get_resource_graph(None),
                    force_refresh=force_refresh,
                )
            else:
                graph = domain_service.get_resource_graph(filters if any(filters.values()) else None)
                if include_rev and "reverseCircuits" not in graph:
                    synth = domain_service.synthesize_reverse_circuits(domain_filter=filters["domain"])
                    graph["reverseCircuits"] = synth.get("blueprints") or []
                self._send_json(graph, cache_control="no-cache")
            return True

        if path == "/api/resources/reverse-circuits":
            try:
                limit_val = int((qs.get("limit") or ["10"])[0] or 10)
                include_bench = str((qs.get("includeBenchOnly") or qs.get("include_bench_only") or [""])[0] or "").strip().lower() in ("1", "true", "yes")
                min_score_val = float((qs.get("minScore") or qs.get("min_score") or ["25.0"])[0] or 25.0)
                domain_val = str((qs.get("domain") or qs.get("domainFilter") or [""])[0] or "").strip()
                category_val = str((qs.get("category") or qs.get("categoryFilter") or [""])[0] or "").strip()
            except (ValueError, TypeError) as exc:
                self._send_json({"ok": False, "error": f"Invalid reverse-circuits query parameter: {exc}"}, status=400)
                return True
            res = domain_service.synthesize_reverse_circuits(
                limit=limit_val,
                include_bench_only=include_bench,
                min_score=min_score_val,
                domain_filter=domain_val,
                category_filter=category_val,
            )
            self._send_json(res, cache_control="no-cache")
            return True

        if path == "/api/resources/portfolio-leverage":
            self._send_cached_json(
                "portfolio_leverage",
                domain_service.compute_portfolio_agency_leverage,
                force_refresh=force_refresh,
            )
            return True

        if path == "/api/portfolio/sequence-plan":
            try:
                seq_opts = _parse_sequence_plan_options(qs)
                self._send_json(domain_service.plan_portfolio_sequence(options=seq_opts), cache_control="no-cache")
            except KeyError as exc:
                self._send_json({"ok": False, "error": str(exc)}, status=404)
            except (ValueError, TypeError) as exc:
                self._send_json({"ok": False, "error": str(exc)}, status=400)
            return True

        if path == "/api/circuits/templates":
            self._send_json(domain_service.list_circuit_templates(), cache_control="no-cache")
            return True

        if path.startswith("/api/resources/units/") and path.count("/") == 5:
            parts_u = path[len("/api/resources/units/") :].split("/")
            utype = urllib.parse.unquote(parts_u[0]).strip()
            uid = urllib.parse.unquote(parts_u[1]).strip()
            try:
                self._send_json(domain_service.get_unit_dossier(utype, uid), cache_control="no-cache")
            except KeyError as exc:
                self._send_json({"ok": False, "error": str(exc)}, status=404)
            return True

        if path == "/api/equivalence-classes":
            dk = str((qs.get("domainKind") or [""])[0] or "").strip() or None
            items = db.list_equivalence_classes()
            if dk:
                items = [x for x in items if x.get("domainKind") == dk]
            self._send_json({"ok": True, "equivalenceClasses": items, "count": len(items)}, cache_control="no-cache")
            return True

        if path == "/api/stage-assignments":
            iid = str((qs.get("ideaId") or [""])[0] or "").strip() or None
            atype = str((qs.get("assigneeType") or [""])[0] or "").strip() or None
            aid = str((qs.get("assigneeId") or [""])[0] or "").strip() or None
            items = db.list_stage_assignments(idea_id=iid, assignee_type=atype, assignee_id=aid)
            self._send_json({"ok": True, "stageAssignments": items, "count": len(items)}, cache_control="no-cache")
            return True

        if path == "/api/circuit-flows":
            iid = str((qs.get("ideaId") or qs.get("idea_id") or [""])[0] or "").strip() or None
            try:
                items = domain_service.list_circuit_flows(idea_id=iid)
                self._send_json({"ok": True, "circuitFlows": items, "count": len(items)}, cache_control="no-cache")
            except ValueError as exc:
                self._send_json({"ok": False, "error": str(exc)}, status=400)
            return True

        if path == "/api/canvas-layout":
            vk = str((qs.get("viewKey") or qs.get("view_key") or [""])[0] or "").strip() or None
            self._send_json(domain_service.get_canvas_layouts(view_key=vk), cache_control="no-cache")
            return True

        return False

    def _handle_get_ideas_and_research(
        self,
        path: str,
        qs: dict[str, list[str]],
        force_refresh: bool,
    ) -> bool:
        if path == "/api/decision/state":
            overrides = _parse_constraint_overrides(qs)
            if overrides is None:
                self._send_cached_json(
                    "decision_state",
                    lambda: domain_service.get_decision_state(constraint_overrides=None),
                    force_refresh=force_refresh,
                )
            else:
                ds = domain_service.get_decision_state(constraint_overrides=overrides)
                self._send_json(ds, cache_control="no-cache")
            return True

        if path.startswith("/api/decision/opportunities/") and path.endswith("/salvage"):
            opp_id = urllib.parse.unquote(path[len("/api/decision/opportunities/") : -len("/salvage")]).strip("/")
            try:
                self._send_json(domain_service.get_opportunity_salvage_manifest(opp_id), cache_control="no-cache")
            except KeyError as exc:
                self._send_json({"ok": False, "error": str(exc)}, status=404)
            except ValueError as exc:
                self._send_json({"ok": False, "error": str(exc)}, status=400)
            return True

        if path == "/api/prompts/templates":
            self._send_json({"ok": True, "templates": prompt_templates.list_templates()}, cache_control="no-cache")
            return True

        if path == "/api/gemini/prompt":
            opp_id = str((qs.get("opportunityId") or [""])[0] or "").strip()
            if not opp_id:
                self._send_json({"ok": False, "error": "opportunityId query parameter is required."}, status=400)
                return True
            ev_id = str((qs.get("evidenceId") or [""])[0] or "").strip() or None
            p_mode = str((qs.get("mode") or ["research_gap"])[0] or "research_gap").strip()
            try:
                overrides = _parse_constraint_overrides(qs)
            except (ValueError, TypeError) as exc:
                self._send_json({"ok": False, "error": f"Invalid constraint override parameter: {exc}"}, status=400)
                return True
            try:
                out = gemini_bridge.compile_research_prompt(
                    opp_id,
                    focus_evidence_id=ev_id,
                    mode=p_mode,
                    constraint_overrides=overrides,
                )
            except KeyError as exc:
                self._send_json({"ok": False, "error": str(exc)}, status=404)
                return True
            self._send_json(out, cache_control="no-cache")
            return True

        if path == "/api/search":
            q = str((qs.get("q") or [""])[0] or "")
            types_raw = [x.strip() for x in str((qs.get("types") or [""])[0] or "").split(",") if x.strip()]
            tags_raw = [x.strip() for x in str((qs.get("tags") or [""])[0] or "").split(",") if x.strip()]
            limit_val = int((qs.get("limit") or ["40"])[0] or 40)
            self._send_json(domain_service.search_workspace(q, types=types_raw or None, tags=tags_raw or None, limit=limit_val), cache_control="no-cache")
            return True

        if path == "/api/patterns":
            self._send_cached_json(
                "patterns",
                domain_service.analyze_patterns,
                force_refresh=force_refresh,
            )
            return True

        if path == "/api/thoughts":
            st_f = str((qs.get("status") or [""])[0] or "").strip() or None
            kd_f = str((qs.get("kind") or [""])[0] or "").strip() or None
            items = domain_service.list_thoughts(status=st_f, kind=kd_f)
            self._send_json({"ok": True, "thoughts": items}, cache_control="no-cache")
            return True

        if path == "/api/links":
            item_id = str((qs.get("itemId") or qs.get("opportunityId") or [""])[0] or "").strip() or None
            items = domain_service.list_idea_links(item_id=item_id)
            self._send_json({"ok": True, "links": items}, cache_control="no-cache")
            return True

        if path == "/api/research/queue":
            st_f = str((qs.get("status") or [""])[0] or "").strip() or None
            jt_f = str((qs.get("jobType") or qs.get("job_type") or [""])[0] or "").strip() or None
            tr_f = str((qs.get("targetRunner") or qs.get("target_runner") or [""])[0] or "").strip() or None
            opp_f = str((qs.get("opportunityId") or qs.get("opportunity_id") or [""])[0] or "").strip() or None
            lim_f = int((qs.get("limit") or ["100"])[0] or 100)
            inc_p = str((qs.get("includePrompt") or [""])[0]).lower() in ("1", "true", "yes")
            jobs = db.list_research_jobs(
                status=st_f,
                job_type=jt_f,
                target_runner=tr_f,
                opportunity_id=opp_f,
                limit=lim_f,
                include_prompt=inc_p,
            )
            self._send_json(
                {
                    "ok": True,
                    "jobs": jobs,
                    "summary": db.get_research_queue_summary(),
                    "unreadAlerts": db.list_unread_research_alerts(limit=50),
                    "workers": db.list_worker_heartbeats(),
                    "autopilotConfig": db.get_autopilot_config(),
                    "geminiAppBatchPrompt": research_queue.build_gemini_app_batch_prompt(max_jobs=3),
                    "bridgeDirName": "research_bridge",
                    "outboxDirName": "research_bridge/outbox",
                    "inboxDirName": "research_bridge/inbox",
                },
                cache_control="no-cache",
            )
            return True

        if path.startswith("/api/research/queue/") and path.count("/") == 4:
            jid = urllib.parse.unquote(path[len("/api/research/queue/") :]).strip("/")
            job = db.get_research_job(jid, include_events=True, include_prompt=True)
            if job is None:
                self._send_json({"ok": False, "error": f"Research job '{jid}' not found."}, status=404)
                return True
            self._send_json({"ok": True, "job": job}, cache_control="no-cache")
            return True

        if path == "/api/research/autopilot":
            self._send_json(
                {
                    "ok": True,
                    "autopilotConfig": db.get_autopilot_config(),
                    "summary": db.get_research_queue_summary(),
                },
                cache_control="no-cache",
            )
            return True

        if path == "/api/research/workers":
            agy_models = research_worker.list_agy_models(use_cache=True, timeout_sec=3)
            ap_cfg = db.get_autopilot_config()
            rec_model = research_worker.resolve_default_agy_model(
                configured_model=str(ap_cfg.get("model") or ""),
                available_models=agy_models,
            )
            self._send_json(
                {
                    "ok": True,
                    "workers": db.list_worker_heartbeats(),
                    "automation": setup_automation.get_automation_status(),
                    "workerRunning": bool(_ACTIVE_WORKER_THREAD and _ACTIVE_WORKER_THREAD.is_alive()),
                    "lastError": _LAST_WORKER_ERROR,
                    "agyModels": agy_models,
                    "recommendedAgyModel": rec_model,
                },
                cache_control="no-cache",
            )
            return True

        if path.startswith("/api/ideas/") and path.endswith("/circuit/export"):
            idea_id = urllib.parse.unquote(path[len("/api/ideas/") : -len("/circuit/export")]).strip("/")
            try:
                self._send_json(domain_service.export_circuit_pack(idea_id), cache_control="no-store")
            except KeyError as exc:
                self._send_json({"ok": False, "error": str(exc)}, status=404)
            except ValueError as exc:
                self._send_json({"ok": False, "error": str(exc)}, status=400)
            return True

        if path.startswith("/api/ideas/") and path.endswith("/variance"):
            idea_id = urllib.parse.unquote(path[len("/api/ideas/") : -len("/variance")]).strip("/")
            try:
                self._send_json(domain_service.compute_circuit_variance(idea_id), cache_control="no-cache")
            except KeyError as exc:
                self._send_json({"ok": False, "error": str(exc)}, status=404)
            except ValueError as exc:
                self._send_json({"ok": False, "error": str(exc)}, status=400)
            return True

        if path.startswith("/api/ideas/") and path.endswith("/circuit"):
            idea_id = urllib.parse.unquote(path[len("/api/ideas/") : -len("/circuit")]).strip("/")
            try:
                self._send_json(domain_service.get_idea_circuit(idea_id), cache_control="no-cache")
            except KeyError as exc:
                self._send_json({"ok": False, "error": str(exc)}, status=404)
            except ValueError as exc:
                self._send_json({"ok": False, "error": str(exc)}, status=400)
            return True

        if path.startswith("/api/ideas/") and path.endswith("/cash-cycle"):
            idea_id = urllib.parse.unquote(path[len("/api/ideas/") : -len("/cash-cycle")]).strip("/")
            try:
                raw_map = {k: vals[0] for k, vals in qs.items() if vals}
                cc_overrides = _parse_cash_cycle_overrides(raw_map)
                self._send_json(domain_service.get_idea_cash_cycle(idea_id, overrides=cc_overrides), cache_control="no-cache")
            except KeyError as exc:
                self._send_json({"ok": False, "error": str(exc)}, status=404)
            except (ValueError, TypeError) as exc:
                self._send_json({"ok": False, "error": str(exc)}, status=400)
            return True

        if path.startswith("/api/ideas/") and path.endswith("/links"):
            idea_id = urllib.parse.unquote(path[len("/api/ideas/") : -len("/links")]).strip("/")
            state = db.read_state_readonly()
            cand = next((c for c in (state.get("candidates") or []) if c.get("id") == idea_id), None)
            self._send_json({"ok": True, "ideaId": idea_id, "links": (cand.get("linkedEntities") or []) if cand else []})
            return True

        if path.startswith("/api/ideas/") and path.endswith("/notes"):
            idea_id = urllib.parse.unquote(path[len("/api/ideas/") : -len("/notes")]).strip("/")
            notes = db.list_notes(idea_id)
            self._send_json({"ok": True, "ideaId": idea_id, "notes": notes})
            return True

        return False

    def do_GET(self) -> None:
        path, qs = self._clean_path()
        force_refresh = str((qs.get("refresh") or [""])[0]).lower() in ("1", "true", "yes")
        try:
            if (
                self._handle_get_system_and_state(path, qs, force_refresh)
                or self._handle_get_resources_and_circuits(path, qs, force_refresh)
                or self._handle_get_ideas_and_research(path, qs, force_refresh)
            ):
                return

            if path.startswith("/api/"):
                self._send_json({"ok": False, "error": f"Unknown GET endpoint: {path}"}, status=404)
                return

            self._serve_static_file(path, head_only=False)
        except Exception as exc:
            self._send_json({"ok": False, "error": str(exc)}, status=500)

    def _handle_post_core_and_state(
        self,
        path: str,
        qs: dict[str, list[str]],
        body: dict[str, Any],
        actor: str,
    ) -> bool:
        if path == "/api/state":
            self._handle_save_state(body)
            return True

        if path == "/api/reset":
            reset_state = db.reset_to_seed()
            db.record_agent_run(
                actor=actor,
                action="reset_blank_slate",
                dry_run=False,
                affected_count=0,
                summary="Reset workspace to clean blank-slate seed.",
                details={},
            )
            _invalidate_and_notify("reset_blank_slate")
            self._send_json({"ok": True, "state": reset_state})
            return True

        if path == "/api/cache/refresh":
            SERVER_CACHE.invalidate_all(reason="manual_refresh")
            self._send_json({
                "ok": True,
                "workspaceId": WORKSPACE_ID,
                "cache": SERVER_CACHE.status(str(db.DB_PATH)),
            })
            return True

        if path == "/api/backup":
            b_info = db.backup_db()
            self._send_json({"ok": True, "path": b_info.get("path") or str(db.BACKUPS_DIR), "backup": b_info})
            return True

        if path == "/api/export-markdown":
            md_text = str(body.get("markdown") or "")
            out_md = DATA_DIR / "aibo_snapshot.md"
            out_md.parent.mkdir(parents=True, exist_ok=True)
            out_md.write_text(md_text, encoding="utf-8")
            self._send_json({"ok": True, "path": "data/aibo_snapshot.md"})
            return True

        if path in ("/api/ideas", "/api/ingest", "/api/candidates/ingest"):
            dry_run = bool(body.get("dryRun")) or str((qs.get("dryRun") or [""])[0]).lower() == "true"
            if "candidates" in body or "entities" in body or "links" in body or "payload" in body:
                payload = body.get("payload") if "payload" in body else body
                res = ingest_ideas.onboard_payload(
                    payload,
                    advance_cursor=bool(body.get("advanceCursor", False)),
                    archive_file=False if dry_run else bool(body.get("archiveFile", True)),
                    dry_run=dry_run,
                    human_verified=bool(body.get("humanVerified", False)),
                    actor=actor,
                )
                if not dry_run and res.get("ok"):
                    _invalidate_and_notify("ingest_ideas")
                self._send_json(res, status=200 if res.get("ok") else 400)
            else:
                saved_cand = db.upsert_idea(body, prepend=True)
                db.record_agent_run(
                    actor=actor,
                    action="upsert_idea",
                    dry_run=False,
                    affected_count=1,
                    summary=f"Created/updated idea '{saved_cand['name']}'",
                    details={"ideaId": saved_cand["id"]},
                )
                _invalidate_and_notify("upsert_idea")
                self._send_json({"ok": True, "idea": saved_cand, "state": db.get_full_state()})
            return True

        if path == "/api/entities":
            ent = db.upsert_entity(body)
            db.record_agent_run(
                actor=actor,
                action="buyer_signal" if ent.get("role") == "Buyer" else "upsert_entity",
                dry_run=False,
                affected_count=1,
                summary=f"Saved entity '{ent['name']}' ({ent['role']}, status={ent.get('status')}).",
                details={"entityId": ent["id"], "role": ent["role"]},
            )
            _invalidate_and_notify("upsert_entity")
            self._send_json({"ok": True, "entity": ent})
            return True

        if path == "/api/links":
            if body.get("sourceId") or body.get("source_id"):
                res = domain_service.upsert_idea_link(body, actor=actor)
                _invalidate_and_notify("upsert_idea_link")
                self._send_json(res)
            else:
                lk = db.link_entity(
                    idea_id=str(body.get("ideaId") or ""),
                    entity_id=str(body.get("entityId") or ""),
                    relation=str(body.get("relation") or "supplier"),
                    sequence_step=int(body.get("sequenceStep") or 1),
                    role_note=str(body.get("roleNote") or ""),
                )
                _invalidate_and_notify("link_entity")
                self._send_json({"ok": True, "link": lk})
            return True

        if path.startswith("/api/ideas/") and path.endswith("/notes"):
            idea_id = urllib.parse.unquote(path[len("/api/ideas/") : -len("/notes")]).strip("/")
            try:
                note = db.add_note(
                    idea_id=idea_id,
                    body=str(body.get("body") or ""),
                    category=str(body.get("category") or "FIELD_NOTE"),
                )
            except KeyError as exc:
                self._send_json({"ok": False, "error": str(exc)}, status=404)
                return True
            db.record_agent_run(
                actor=actor,
                action="add_note",
                dry_run=False,
                affected_count=1,
                summary=f"Added {note['category']} note to {idea_id}.",
                details={"ideaId": idea_id, "noteId": note["id"]},
            )
            _invalidate_and_notify("add_note")
            self._send_json({"ok": True, "note": note})
            return True

        if path == "/api/resources":
            res = domain_service.upsert_resource_asset(body, actor=actor)
            _invalidate_and_notify("upsert_resource_asset")
            self._send_json(res)
            return True

        if path == "/api/resources/reuse":
            try:
                res = domain_service.reuse_unit_in_idea(body, actor=actor)
                _invalidate_and_notify("reuse_resource_unit")
                self._send_json(res)
            except KeyError as exc:
                self._send_json({"ok": False, "error": str(exc)}, status=404)
            return True

        if path == "/api/resources/reverse-circuits/materialize":
            res = domain_service.materialize_reverse_circuit(body, actor=actor)
            _invalidate_and_notify("materialize_reverse_circuit")
            mode_val = str(body.get("mode") or res.get("mode") or "").strip().lower()
            status_code = 200 if mode_val == "fill_idea_gap" else 201
            self._send_json(res, status=status_code)
            return True

        if path == "/api/resources/shock-simulate":
            res = domain_service.simulate_node_shock(body)
            self._send_json(res)
            return True

        if path == "/api/resources/shock-apply-failover":
            res = domain_service.apply_shock_failover(body, actor=actor)
            _invalidate_and_notify("shock_apply_failover")
            self._send_json(res)
            return True

        if path == "/api/portfolio/sequence-plan":
            seq_opts = _parse_sequence_plan_options(qs, body=body)
            res = domain_service.plan_portfolio_sequence(options=seq_opts)
            self._send_json(res)
            return True

        if path == "/api/circuits/from-template":
            tpl_id = str(body.get("templateId") or body.get("template_id") or "").strip()
            if not tpl_id:
                raise ValueError("templateId is required.")
            custom_title = str(body.get("customTitle") or body.get("custom_title") or "").strip()
            raw_ovr = body.get("overrides")
            if raw_ovr is not None and not isinstance(raw_ovr, dict):
                raise ValueError("'overrides' must be a JSON object.")
            res = domain_service.instantiate_circuit_template(
                tpl_id,
                custom_title=custom_title,
                overrides=raw_ovr,
                actor=actor,
            )
            _invalidate_and_notify("instantiate_circuit_template")
            self._send_json(res, status=201)
            return True

        if path == "/api/circuits/import":
            pack, dry_run, conflict_policy = _parse_circuit_import_request(qs, body)
            res = domain_service.import_circuit_pack(
                pack,
                dry_run=dry_run,
                conflict_policy=conflict_policy,
                actor=actor,
            )
            if not dry_run and res.get("ok"):
                _invalidate_and_notify("import_circuit_pack")
            self._send_json(res)
            return True

        if path == "/api/equivalence-classes":
            try:
                res = domain_service.upsert_equivalence_class(body, actor=actor)
                _invalidate_and_notify("upsert_equivalence_class")
                self._send_json(res)
            except KeyError as exc:
                self._send_json({"ok": False, "error": str(exc)}, status=404)
            return True

        if path.startswith("/api/equivalence-classes/") and path.endswith("/members"):
            ec_id = urllib.parse.unquote(path[len("/api/equivalence-classes/") : -len("/members")]).strip("/")
            try:
                saved = db.set_equivalence_member(
                    ec_id,
                    member_type=str(body.get("memberType") or body.get("member_type") or "entity"),
                    member_id=str(body.get("memberId") or body.get("member_id") or ""),
                    rank_order=int(body.get("rankOrder") or body.get("priorityRank") or body.get("priority_rank") or 0),
                    fit_note=str(body.get("fitNote") or body.get("switchingCostNote") or body.get("switching_cost_note") or ""),
                )
                _invalidate_and_notify("set_equivalence_member")
                self._send_json({"ok": True, "equivalenceClass": saved})
            except KeyError as exc:
                self._send_json({"ok": False, "error": str(exc)}, status=404)
            return True

        if path == "/api/stage-assignments":
            try:
                res = domain_service.upsert_stage_assignment(body, actor=actor)
                _invalidate_and_notify("upsert_stage_assignment")
                self._send_json(res)
            except KeyError as exc:
                self._send_json({"ok": False, "error": str(exc)}, status=404)
            return True

        if path.startswith("/api/stage-assignments/") and path.endswith("/actuals"):
            sa_id = urllib.parse.unquote(path[len("/api/stage-assignments/") : -len("/actuals")]).strip("/")
            if not sa_id:
                raise ValueError("Stage assignment ID is required.")
            res = domain_service.record_stage_actuals(sa_id, body, actor=actor)
            _invalidate_and_notify("record_stage_actuals")
            self._send_json(res)
            return True

        if path.startswith("/api/stage-assignments/") and path.endswith("/swap/preview"):
            sa_id = urllib.parse.unquote(path[len("/api/stage-assignments/") : -len("/swap/preview")]).strip("/")
            try:
                res = domain_service.preview_circuit_swap(sa_id, body)
                self._send_json(res)
            except KeyError as exc:
                self._send_json({"ok": False, "error": str(exc)}, status=404)
            return True

        if path.startswith("/api/stage-assignments/") and path.endswith("/swap"):
            sa_id = urllib.parse.unquote(path[len("/api/stage-assignments/") : -len("/swap")]).strip("/")
            try:
                res = domain_service.swap_stage_assignment(
                    sa_id,
                    new_assignee_id=str(body.get("newAssigneeId") or body.get("new_assignee_id") or ""),
                    new_assignee_type=str(body.get("newAssigneeType") or body.get("new_assignee_type") or "entity"),
                    cascade_scope=str(body.get("cascadeScope") or body.get("cascade_scope") or "single"),
                    note=str(body.get("note") or ""),
                    actor=actor,
                )
                _invalidate_and_notify("swap_stage_assignment")
                self._send_json(res)
            except KeyError as exc:
                self._send_json({"ok": False, "error": str(exc)}, status=404)
            return True

        if path == "/api/circuit-flows":
            try:
                res = domain_service.upsert_circuit_flow(body, actor=actor)
                _invalidate_and_notify("upsert_circuit_flow")
                self._send_json(res)
            except KeyError as exc:
                self._send_json({"ok": False, "error": str(exc)}, status=404)
            return True

        if path.startswith("/api/ideas/") and path.endswith("/sync-circuit-econ"):
            idea_id = urllib.parse.unquote(path[len("/api/ideas/") : -len("/sync-circuit-econ")]).strip("/")
            try:
                res = domain_service.sync_circuit_economics(idea_id, actor=actor)
                _invalidate_and_notify("sync_circuit_econ")
                self._send_json(res)
            except KeyError as exc:
                self._send_json({"ok": False, "error": str(exc)}, status=404)
            return True

        if path.startswith("/api/ideas/") and path.endswith("/bom-mode"):
            idea_id = urllib.parse.unquote(path[len("/api/ideas/") : -len("/bom-mode")]).strip("/")
            bom_mode = str(body.get("bomCostMode") or body.get("bom_cost_mode") or "replace").strip().lower()
            try:
                res = domain_service.set_idea_bom_cost_mode(idea_id, bom_mode, actor=actor)
                _invalidate_and_notify("set_idea_bom_cost_mode")
                self._send_json(res)
            except KeyError as exc:
                self._send_json({"ok": False, "error": str(exc)}, status=404)
            return True

        if path.startswith("/api/evidence/") and path.endswith("/link-ideas"):
            ev_id = urllib.parse.unquote(path[len("/api/evidence/") : -len("/link-ideas")]).strip("/")
            raw_oids_a = body.get("opportunityIds")
            raw_oids_b = body.get("opportunity_ids")
            raw_oids: list[Any] = raw_oids_a if isinstance(raw_oids_a, list) else (raw_oids_b if isinstance(raw_oids_b, list) else [])
            try:
                res = domain_service.link_evidence_to_opportunities(ev_id, [str(x) for x in raw_oids], actor=actor)
                _invalidate_and_notify("link_evidence_to_opportunities")
                self._send_json(res)
            except KeyError as exc:
                self._send_json({"ok": False, "error": str(exc)}, status=404)
            return True

        if path.startswith("/api/ideas/") and path.endswith("/cash-cycle/simulate"):
            idea_id = urllib.parse.unquote(path[len("/api/ideas/") : -len("/cash-cycle/simulate")]).strip("/")
            if "overrides" in body and body["overrides"] is not None and not isinstance(body["overrides"], dict):
                raise ValueError("'overrides' must be a JSON object.")
            raw_ovr = body.get("overrides") if isinstance(body.get("overrides"), dict) else body
            cc_overrides = _parse_cash_cycle_overrides(raw_ovr)
            res = domain_service.simulate_idea_cash_cycle(idea_id, overrides=cc_overrides)
            self._send_json(res)
            return True

        if path == "/api/ideas/derive-from-nodes":
            try:
                res = domain_service.derive_idea_from_nodes(body, actor=actor)
                _invalidate_and_notify("derive_idea_from_nodes")
                self._send_json(res)
            except KeyError as exc:
                self._send_json({"ok": False, "error": str(exc)}, status=404)
            return True

        if path.startswith("/api/entities/") and path.endswith("/capabilities"):
            ent_id = urllib.parse.unquote(path[len("/api/entities/") : -len("/capabilities")]).strip("/")
            res = domain_service.upsert_entity_capability(ent_id, body, actor=actor)
            _invalidate_and_notify("upsert_entity_capability")
            self._send_json(res)
            return True

        if path == "/api/belief-updates":
            saved = db.add_belief_update(body)
            run_rec = db.record_agent_run(
                actor=actor,
                action="belief_update",
                dry_run=False,
                affected_count=1,
                summary=f"[{saved['sourceType']}] {saved['rawObservation'][:120]}",
                details={"beliefId": saved["id"], "sourceType": saved["sourceType"], "linkedIdeaId": saved["linkedIdeaId"]},
            )
            _invalidate_and_notify("belief_update")
            self._send_json({"ok": True, "beliefUpdate": saved, "agentRun": run_rec})
            return True

        return False

    def _handle_post_knowledge_and_gemma(
        self,
        path: str,
        body: dict[str, Any],
        actor: str,
    ) -> bool:
        if path == "/api/gemma/correlate":
            gemma_actor = db.normalize_actor(body.get("actor") or "local_gemma", default="local_gemma")
            ollama_url = str(body.get("ollamaUrl") or local_hygiene.DEFAULT_OLLAMA_URL)
            embed_model = str(body.get("embedModel") or "").strip() or None
            llm_model = str(body.get("llmModel") or "").strip() or None
            memory_profile = str(body.get("memoryProfile") or body.get("profile") or "auto").strip()
            raw_num_ctx = body.get("numCtx")
            num_ctx = int(raw_num_ctx) if raw_num_ctx is not None and str(raw_num_ctx).strip() else None
            limit = int(body.get("limit") or 0)
            target_wedges = int(body.get("wedges") or 12)
            corr_threshold = float(body.get("corrThreshold") or 0.72)
            dup_threshold = float(body.get("dupThreshold") or 0.88)
            res_threshold = float(body.get("resourceThreshold") or 0.82)
            min_raw_score = float(body.get("minRawScore") or 65.0)
            apply_now = bool(body.get("apply", False))
            apply_dups = bool(body.get("applyDuplicates", True))
            apply_corrs = bool(body.get("applyCorrelations", False))

            try:
                report = local_hygiene.run_correlation_pipeline(
                    ollama_url=ollama_url,
                    embed_model=embed_model,
                    llm_model=llm_model,
                    memory_profile=memory_profile,
                    num_ctx=num_ctx,
                    limit=limit,
                    target_wedges=target_wedges,
                    corr_threshold=corr_threshold,
                    dup_threshold=dup_threshold,
                    resource_threshold=res_threshold,
                    min_raw_score=min_raw_score,
                    actor=gemma_actor,
                    apply=apply_now,
                    apply_duplicates=apply_dups,
                    apply_correlations=apply_corrs,
                    output_path=HYGIENE_REPORT_PATH,
                )
            except local_hygiene.OllamaSetupError as exc:
                self._send_json(
                    {"ok": False, "error": str(exc), "setupCommands": exc.commands},
                    status=503,
                )
                return True

            if not apply_now:
                db.record_agent_run(
                    actor=gemma_actor,
                    action="gemma_correlate",
                    dry_run=True,
                    affected_count=len((report.get("wedgeDiscovery") or {}).get("wedges") or []),
                    summary=(
                        f"Local Gemma correlation analyzed {report['scope']['ideasProcessed']} ideas "
                        f"({len(report.get('correlatedPairs') or [])} synergy pairs, "
                        f"{len(report.get('nearDuplicates') or [])} near-dups, "
                        f"{len((report.get('wedgeDiscovery') or {}).get('wedges') or [])} wedges)."
                    ),
                    details={
                        "models": report.get("models"),
                        "timingsMs": report.get("timingsMs"),
                    },
                )
            else:
                _invalidate_and_notify("gemma_correlate_apply")
            report["available"] = True
            self._send_json(report)
            return True

        if path == "/api/hygiene/apply":
            report = body.get("report")
            if report is None:
                if not HYGIENE_REPORT_PATH.is_file():
                    self._send_json({"ok": False, "error": "No hygiene_report.json found. Run /api/gemma/correlate first."}, status=404)
                    return True
                report = json.loads(HYGIENE_REPORT_PATH.read_text(encoding="utf-8"))
            hyg_actor = db.normalize_actor(body.get("actor") or "local_gemma", default="local_gemma", strict=True)
            dry_run = bool(body.get("dryRun", False))
            res = db.apply_hygiene_report(
                report,
                actor=hyg_actor,
                dry_run=dry_run,
                suspect_ids=body.get("suspectIds"),
                apply_duplicates=bool(body.get("applyDuplicates", True)),
                apply_correlations=bool(body.get("applyCorrelations", False)),
            )
            if not dry_run:
                _invalidate_and_notify("hygiene_apply")
            self._send_json(res)
            return True

        if path == "/api/thoughts":
            res = domain_service.upsert_thought(body, actor=actor)
            _invalidate_and_notify("upsert_thought")
            self._send_json(res)
            return True

        if path.startswith("/api/thoughts/") and path.endswith("/promote"):
            th_id = urllib.parse.unquote(path[len("/api/thoughts/") : -len("/promote")]).strip("/")
            try:
                res = domain_service.promote_thought_to_opportunity(th_id, overrides=body, actor=actor)
            except KeyError as exc:
                self._send_json({"ok": False, "error": str(exc)}, status=404)
                return True
            _invalidate_and_notify("promote_thought")
            self._send_json(res)
            return True

        if path == "/api/links/sync-gemma":
            res = domain_service.sync_gemma_synergies_to_links(actor="local_gemma")
            _invalidate_and_notify("sync_gemma_links")
            self._send_json(res)
            return True

        if path == "/api/gemma/preprocess-ingest":
            raw_txt = str(body.get("rawText") or "")
            opp_id = str(body.get("opportunityId") or "").strip() or None
            ollama_url = str(body.get("ollamaUrl") or local_hygiene.DEFAULT_OLLAMA_URL)
            mem_prof = str(body.get("profile") or body.get("memoryProfile") or "auto").strip()
            llm_m = str(body.get("llmModel") or "").strip() or None
            out = gemma_preprocessor.preprocess_raw_notes(
                raw_txt,
                opportunity_id=opp_id,
                ollama_url=ollama_url,
                memory_profile=mem_prof,
                llm_model=llm_m,
            )
            self._send_json(out)
            return True

        if path == "/api/gemma/audit-anti-goals":
            opp_id = str(body.get("opportunityId") or body.get("opportunity_id") or "").strip() or None
            ollama_url = str(body.get("ollamaUrl") or local_hygiene.DEFAULT_OLLAMA_URL)
            mem_prof = str(body.get("profile") or body.get("memoryProfile") or "auto").strip()
            llm_m = str(body.get("llmModel") or "").strip() or None
            out = local_hygiene.audit_anti_goals_standalone(
                opportunity_id=opp_id,
                ollama_url=ollama_url,
                llm_model=llm_m,
                memory_profile=mem_prof,
                report_path=HYGIENE_REPORT_PATH,
            )
            _invalidate_and_notify("audit_anti_goals")
            self._send_json(out)
            return True

        return False

    def _handle_post_decision_and_gemini(
        self,
        path: str,
        qs: dict[str, list[str]],
        body: dict[str, Any],
        actor: str,
    ) -> bool:
        if path == "/api/decision/self-graph":
            saved = domain_service.update_self_graph(body, actor=actor)
            _invalidate_and_notify("update_self_graph")
            self._send_json({"ok": True, "selfGraph": saved})
            return True

        if path == "/api/decision/opportunities":
            res = domain_service.upsert_opportunity(body, actor=actor)
            _invalidate_and_notify("upsert_opportunity")
            self._send_json(res)
            return True

        if path.startswith("/api/decision/opportunities/") and path.endswith("/kill"):
            opp_id = urllib.parse.unquote(path[len("/api/decision/opportunities/") : -len("/kill")]).strip("/")
            try:
                res = domain_service.kill_opportunity(
                    opp_id=opp_id,
                    kill_reason=str(body.get("kill_reason") or body.get("killReason") or ""),
                    triggered_criteria=body.get("triggered_criteria") or body.get("triggeredCriteria"),
                    actor=actor,
                )
            except KeyError as exc:
                self._send_json({"ok": False, "error": str(exc)}, status=404)
                return True
            _invalidate_and_notify("kill_opportunity")
            self._send_json(res)
            return True

        if path.startswith("/api/decision/opportunities/") and path.endswith("/recycle"):
            opp_id = urllib.parse.unquote(path[len("/api/decision/opportunities/") : -len("/recycle")]).strip("/")
            res = domain_service.recycle_opportunity(
                opp_id=opp_id,
                kill_reason=str(body.get("kill_reason") or body.get("killReason") or ""),
                actor=actor,
            )
            _invalidate_and_notify("recycle_opportunity")
            self._send_json(res)
            return True

        if path.startswith("/api/decision/opportunities/") and path.endswith("/restore"):
            opp_id = urllib.parse.unquote(path[len("/api/decision/opportunities/") : -len("/restore")]).strip("/")
            res = domain_service.restore_opportunity(
                opp_id=opp_id,
                target_status=str(body.get("target_status") or body.get("targetStatus") or "exploring"),
                actor=actor,
            )
            _invalidate_and_notify("restore_opportunity")
            self._send_json(res)
            return True

        if path == "/api/decision/evidence":
            res = domain_service.upsert_evidence(
                body,
                actor=actor,
                auto_detect_contradictions=bool(body.get("autoDetectContradictions", True)),
            )
            _invalidate_and_notify("upsert_evidence")
            self._send_json(res)
            return True

        if path == "/api/decision/bets":
            res = domain_service.upsert_validation_bet(body, actor=actor)
            _invalidate_and_notify("upsert_validation_bet")
            self._send_json(res)
            return True

        if path.startswith("/api/decision/bets/") and path.endswith("/resolve"):
            bet_id = urllib.parse.unquote(path[len("/api/decision/bets/") : -len("/resolve")]).strip("/")
            try:
                res = domain_service.resolve_validation_bet(
                    bet_id=bet_id,
                    status=str(body.get("status") or "passed"),
                    outcome=str(body.get("outcome") or ""),
                    update_evidence_confidence=body.get("updateEvidenceConfidence"),
                    actor=actor,
                )
            except KeyError as exc:
                self._send_json({"ok": False, "error": str(exc)}, status=404)
                return True
            _invalidate_and_notify("resolve_validation_bet")
            self._send_json(res)
            return True

        if path == "/api/decision/seed-sample":
            ds = domain_service.seed_sample_dataset(actor=actor)
            _invalidate_and_notify("seed_sample")
            self._send_json(ds)
            return True

        if path == "/api/gemini/prompt/thoughts":
            th_ids = body.get("thoughtIds") if isinstance(body.get("thoughtIds"), list) else None
            try:
                overrides = _parse_constraint_overrides_request(qs, body)
            except (ValueError, TypeError) as exc:
                self._send_json({"ok": False, "error": f"Invalid constraint override parameter: {exc}"}, status=400)
                return True
            self._send_json(
                gemini_bridge.compile_thought_synthesis_prompt(
                    thought_ids=th_ids,
                    constraint_overrides=overrides,
                )
            )
            return True

        if path == "/api/gemini/prompt/patterns":
            opp_ids = body.get("opportunityIds") if isinstance(body.get("opportunityIds"), list) else None
            try:
                overrides = _parse_constraint_overrides_request(qs, body)
            except (ValueError, TypeError) as exc:
                self._send_json({"ok": False, "error": f"Invalid constraint override parameter: {exc}"}, status=400)
                return True
            self._send_json(
                gemini_bridge.compile_pattern_synthesis_prompt(
                    opportunity_ids=opp_ids,
                    constraint_overrides=overrides,
                )
            )
            return True

        if path == "/api/gemini/preview":
            raw_text = str(body.get("rawText") if "rawText" in body else json.dumps(body))
            res = gemini_bridge.preview_gemini_ingestion(raw_text)
            self._send_json(res, status=200 if res.get("ok") else 400)
            return True

        if path == "/api/ingest/research":
            raw_payload = body.get("rawText") if "rawText" in body else (body.get("payload") if "payload" in body else body)
            payload: str | dict[str, Any] = raw_payload if isinstance(raw_payload, (str, dict)) else body
            dry_run = bool(body.get("dryRun", False))
            res = gemini_bridge.ingest_research_payload(
                payload,
                dry_run=dry_run,
                apply_contradiction_flips=bool(body.get("applyContradictionFlips", True)),
                create_bets=bool(body.get("createBets", True)),
                actor=actor,
            )
            if not dry_run:
                _invalidate_and_notify("ingest_research")
            self._send_json(res)
            return True

        if path == "/api/gemini/commit":
            raw_payload = body.get("rawText") if "rawText" in body else (body.get("payload") if "payload" in body else body)
            payload = raw_payload if isinstance(raw_payload, (str, dict)) else body
            gem_actor = db.normalize_actor(body.get("actor") or "gemini", default="gemini")
            res = gemini_bridge.commit_gemini_ingestion(
                payload,
                apply_contradiction_flips=bool(body.get("applyContradictionFlips", True)),
                create_bets=bool(body.get("createBets", True)),
                actor=gem_actor,
            )
            _invalidate_and_notify("gemini_commit")
            self._send_json(res)
            return True

        return False

    def _handle_post_research_and_mcp(
        self,
        path: str,
        body: dict[str, Any],
        actor: str,
    ) -> bool:
        if path == "/api/research/autopilot":
            saved = db.save_autopilot_config(body)
            _invalidate_and_notify("save_autopilot_config")
            self._send_json({"ok": True, "autopilotConfig": saved})
            return True

        if path == "/api/research/queue":
            enq = research_queue.enqueue_job(
                job_type=str(body.get("jobType") or body.get("job_type") or "research_gap"),
                opportunity_id=str(body.get("opportunityId") or body.get("opportunity_id") or ""),
                evidence_id=str(body.get("evidenceId") or body.get("evidence_id") or ""),
                thought_ids=body.get("thoughtIds") or body.get("thought_ids"),
                opportunity_ids=body.get("opportunityIds") or body.get("opportunity_ids"),
                custom_brief=str(body.get("customBrief") or body.get("custom_brief") or ""),
                title=str(body.get("title") or ""),
                priority=body.get("priority"),
                target_runner=body.get("targetRunner") or body.get("target_runner"),
                source=str(body.get("source") or "manual"),
                parent_job_id=str(body.get("parentJobId") or body.get("parent_job_id") or ""),
                actor=actor,
                params=body.get("params") if isinstance(body.get("params"), dict) else None,
                force=bool(body.get("force", False)),
                focus_node_key=body.get("focusNodeKey") or body.get("focus_node_key"),
                focus_subgraph_keys=body.get("focusSubgraphKeys") or body.get("focus_subgraph_keys"),
            )
            if enq.get("ok"):
                _invalidate_and_notify("enqueue_research_job")
            if body.get("runNow") and enq.get("ok") and enq.get("job"):
                enq["workerTrigger"] = _trigger_background_worker(
                    job_id=enq["job"]["id"],
                    runner=body.get("cliRunner") or "agy",
                )
            self._send_json(enq, status=200 if enq.get("ok") else 400)
            return True

        if path == "/api/research/queue/run-now":
            trig = _trigger_background_worker(
                job_id=str(body.get("jobId") or body.get("job_id") or "").strip() or None,
                runner=str(body.get("runner") or body.get("cliRunner") or "").strip() or None,
                run_autopilot=bool(body.get("runAutopilot", False)),
                max_jobs=body.get("maxJobs"),
            )
            self._send_json(trig, status=202)
            return True

        if path.startswith("/api/research/queue/") and path.endswith("/cancel"):
            jid = urllib.parse.unquote(path[len("/api/research/queue/") : -len("/cancel")]).strip("/")
            try:
                res = research_queue.cancel_job(jid, actor=actor)
                _invalidate_and_notify("cancel_job")
                self._send_json(res)
            except KeyError as exc:
                self._send_json({"ok": False, "error": str(exc)}, status=404)
            return True

        if path.startswith("/api/research/queue/") and path.endswith("/retry"):
            jid = urllib.parse.unquote(path[len("/api/research/queue/") : -len("/retry")]).strip("/")
            try:
                params_patch = body.get("params") if isinstance(body.get("params"), dict) else None
                res_retry = research_queue.retry_job(
                    jid,
                    target_runner=body.get("targetRunner") or body.get("target_runner"),
                    params_patch=params_patch,
                    custom_brief=body.get("customBrief") if "customBrief" in body else body.get("custom_brief"),
                    actor=actor,
                )
                _invalidate_and_notify("retry_job")
                if body.get("runNow") and res_retry.get("ok"):
                    res_retry["workerTrigger"] = _trigger_background_worker(
                        job_id=jid,
                        runner=(params_patch or {}).get("cliRunner") or body.get("cliRunner") or None,
                    )
                self._send_json(res_retry)
            except KeyError as exc:
                self._send_json({"ok": False, "error": str(exc)}, status=404)
            return True

        if path.startswith("/api/research/queue/") and path.endswith("/params"):
            jid = urllib.parse.unquote(path[len("/api/research/queue/") : -len("/params")]).strip("/")
            try:
                params_patch = body.get("params") if isinstance(body.get("params"), dict) else body
                res_upd = research_queue.update_job_params(
                    jid,
                    params_patch=params_patch,
                    target_runner=body.get("targetRunner") or body.get("target_runner"),
                    custom_brief=body.get("customBrief") if "customBrief" in body else body.get("custom_brief"),
                    actor=actor,
                )
                _invalidate_and_notify("update_job_params")
                if body.get("runNow") and res_upd.get("ok"):
                    res_upd["workerTrigger"] = _trigger_background_worker(
                        job_id=jid,
                        runner=(params_patch or {}).get("cliRunner") or body.get("cliRunner") or None,
                    )
                self._send_json(res_upd)
            except KeyError as exc:
                self._send_json({"ok": False, "error": str(exc)}, status=404)
            except ValueError as exc:
                self._send_json({"ok": False, "error": str(exc)}, status=400)
            return True

        if path.startswith("/api/research/queue/") and path.endswith("/lane"):
            jid = urllib.parse.unquote(path[len("/api/research/queue/") : -len("/lane")]).strip("/")
            try:
                res = research_queue.update_job_runner(
                    jid,
                    target_runner=str(body.get("targetRunner") or body.get("target_runner") or "gemini_app"),
                    actor=actor,
                )
                _invalidate_and_notify("update_job_runner")
                self._send_json(res)
            except KeyError as exc:
                self._send_json({"ok": False, "error": str(exc)}, status=404)
            return True

        if path.startswith("/api/research/queue/") and path.endswith("/ack-alerts"):
            jid = urllib.parse.unquote(path[len("/api/research/queue/") : -len("/ack-alerts")]).strip("/")
            res = research_queue.acknowledge_alerts(
                job_id=jid,
                alert_id=body.get("alertId") or body.get("alert_id"),
                actor=actor,
            )
            _invalidate_and_notify("ack_alerts")
            self._send_json(res)
            return True

        if path == "/api/research/alerts/ack-all":
            res = research_queue.acknowledge_alerts(actor=actor)
            _invalidate_and_notify("ack_all_alerts")
            self._send_json(res)
            return True

        if path == "/api/research/autopilot/plan":
            dry_run = bool(body.get("dryRun", True))
            res = research_queue.plan_autopilot_jobs(dry_run=dry_run, actor=actor)
            if not dry_run:
                _invalidate_and_notify("autopilot_plan")
            self._send_json(res)
            return True

        if path == "/mcp":
            req_token = str(os.environ.get("AIBO_MCP_TOKEN") or "").strip()
            if req_token:
                auth_hdr = str(self.headers.get("Authorization") or "").strip()
                if auth_hdr != f"Bearer {req_token}":
                    self._send_json(
                        {"jsonrpc": "2.0", "id": body.get("id"), "error": {"code": -32001, "message": "Unauthorized: invalid Bearer token"}},
                        status=401,
                    )
                    return True
            mcp_actor = self._actor_from_req(body, default="antigravity")
            bridge = aibo_mcp.VentureOSBridge(use_http=False, default_actor=mcp_actor)
            rpc_resp = aibo_mcp.handle_rpc_message(body, bridge)
            if body.get("method") == "tools/call":
                tool_name = str((body.get("params") or {}).get("name") or "")
                if tool_name in _MUTATING_MCP_TOOLS:
                    _invalidate_and_notify(f"mcp:{tool_name}")

            inbound_ver = str(self.headers.get("MCP-Protocol-Version") or "").strip()
            negotiated_ver = ""
            if isinstance(rpc_resp, dict) and isinstance(rpc_resp.get("result"), dict):
                negotiated_ver = str(rpc_resp["result"].get("protocolVersion") or "").strip()
            if negotiated_ver in aibo_mcp.SUPPORTED_PROTOCOL_VERSIONS:
                resp_proto = negotiated_ver
            elif inbound_ver in aibo_mcp.SUPPORTED_PROTOCOL_VERSIONS:
                resp_proto = inbound_ver
            else:
                resp_proto = aibo_mcp.PROTOCOL_VERSION

            if rpc_resp is None:
                self.send_response(202)
                self.send_header("Content-Length", "0")
                self.send_header("MCP-Protocol-Version", resp_proto)
                self.end_headers()
                return True
            raw_rpc = json.dumps(rpc_resp, ensure_ascii=False).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(raw_rpc)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("MCP-Protocol-Version", resp_proto)
            self.end_headers()
            self.wfile.write(raw_rpc)
            return True

        return False

    def do_POST(self) -> None:
        path, qs = self._clean_path()
        try:
            body = self._read_json_body()
        except _PayloadTooLargeError as exc:
            self._send_json({"ok": False, "error": str(exc)}, status=413)
            return
        except Exception as exc:
            self._send_json({"ok": False, "error": f"Invalid JSON body: {exc}"}, status=400)
            return

        actor = self._actor_from_req(body, default="founder")

        try:
            if (
                self._handle_post_core_and_state(path, qs, body, actor)
                or self._handle_post_knowledge_and_gemma(path, body, actor)
                or self._handle_post_decision_and_gemini(path, qs, body, actor)
                or self._handle_post_research_and_mcp(path, body, actor)
            ):
                return
            self._send_json({"ok": False, "error": f"Unknown POST endpoint: {path}"}, status=404)
        except KeyError as exc:
            self._send_json({"ok": False, "error": str(exc)}, status=404)
        except ValueError as exc:
            self._send_json({"ok": False, "error": str(exc)}, status=400)
        except Exception as exc:
            self._send_json({"ok": False, "error": str(exc)}, status=500)

    def do_PUT(self) -> None:
        path, _ = self._clean_path()
        try:
            body = self._read_json_body()
        except _PayloadTooLargeError as exc:
            self._send_json({"ok": False, "error": str(exc)}, status=413)
            return
        except Exception as exc:
            self._send_json({"ok": False, "error": f"Invalid JSON body: {exc}"}, status=400)
            return

        actor = self._actor_from_req(body, default="founder")
        try:
            if path == "/api/state":
                self._handle_save_state(body)
                return

            if path == "/api/decision/self-graph":
                saved = domain_service.update_self_graph(body, actor=actor)
                _invalidate_and_notify("update_self_graph")
                self._send_json({"ok": True, "selfGraph": saved})
                return

            if path == "/api/research/autopilot":
                saved = db.save_autopilot_config(body)
                _invalidate_and_notify("save_autopilot_config")
                self._send_json({"ok": True, "autopilotConfig": saved})
                return

            if path.startswith("/api/decision/evidence/"):
                ev_id = urllib.parse.unquote(path[len("/api/decision/evidence/") :]).strip("/")
                res = domain_service.upsert_evidence(
                    {**body, "id": ev_id},
                    actor=actor,
                    auto_detect_contradictions=bool(body.get("autoDetectContradictions", True)),
                )
                _invalidate_and_notify("upsert_evidence")
                self._send_json(res)
                return

            if path.startswith("/api/ideas/"):
                idea_id = urllib.parse.unquote(path[len("/api/ideas/") :]).strip("/")
                payload_idea = dict(body)
                if "name" not in payload_idea and "title" not in payload_idea:
                    prev_state = db.read_state_readonly()
                    prev_cand = next((c for c in (prev_state.get("candidates") or []) if c.get("id") == idea_id), None)
                    if prev_cand:
                        payload_idea = {**prev_cand, **payload_idea}
                payload_idea["id"] = idea_id
                saved = db.upsert_idea(payload_idea, prepend=False)
                db.record_agent_run(
                    actor=actor,
                    action="update_idea",
                    dry_run=False,
                    affected_count=1,
                    summary=f"Updated idea '{saved['name']}'",
                    details={"ideaId": idea_id},
                )
                _invalidate_and_notify("update_idea")
                self._send_json({"ok": True, "idea": saved})
                return

            if path == "/api/canvas-layout":
                res = domain_service.save_canvas_layout(body, actor=actor)
                _invalidate_and_notify("save_canvas_layout")
                self._send_json(res)
                return

            if path.startswith("/api/circuit-flows/"):
                cf_id = urllib.parse.unquote(path[len("/api/circuit-flows/") :]).strip("/")
                res = domain_service.upsert_circuit_flow({**body, "id": cf_id}, actor=actor)
                _invalidate_and_notify("update_circuit_flow")
                self._send_json(res)
                return

            if path.startswith("/api/resources/"):
                res_id = urllib.parse.unquote(path[len("/api/resources/") :]).strip("/")
                res = domain_service.upsert_resource_asset({**body, "id": res_id}, actor=actor)
                _invalidate_and_notify("update_resource_asset")
                self._send_json(res)
                return

            if path.startswith("/api/equivalence-classes/"):
                ec_id = urllib.parse.unquote(path[len("/api/equivalence-classes/") :]).strip("/")
                res = domain_service.upsert_equivalence_class({**body, "id": ec_id}, actor=actor)
                _invalidate_and_notify("update_equivalence_class")
                self._send_json(res)
                return

            if path.startswith("/api/stage-assignments/"):
                sa_id = urllib.parse.unquote(path[len("/api/stage-assignments/") :]).strip("/")
                res = domain_service.upsert_stage_assignment({**body, "id": sa_id}, actor=actor)
                _invalidate_and_notify("update_stage_assignment")
                self._send_json(res)
                return

            if path.startswith("/api/entities/") and "/capabilities/" in path:
                rest = path[len("/api/entities/") :]
                ent_part, cap_part = rest.split("/capabilities/", 1)
                ent_id = urllib.parse.unquote(ent_part).strip("/")
                cap_id = urllib.parse.unquote(cap_part).strip("/")
                res = domain_service.upsert_entity_capability(ent_id, {**body, "id": cap_id}, actor=actor)
                _invalidate_and_notify("update_entity_capability")
                self._send_json(res)
                return

            if path.startswith("/api/entities/"):
                ent_id = urllib.parse.unquote(path[len("/api/entities/") :]).strip("/")
                body["id"] = ent_id
                saved = db.upsert_entity(body)
                db.record_agent_run(
                    actor=actor,
                    action="buyer_signal" if saved.get("role") == "Buyer" else "update_entity",
                    dry_run=False,
                    affected_count=1,
                    summary=f"Updated entity '{saved['name']}' ({saved['role']}, status={saved.get('status')}).",
                    details={"entityId": ent_id},
                )
                _invalidate_and_notify("update_entity")
                self._send_json({"ok": True, "entity": saved})
                return

            self._send_json({"ok": False, "error": f"Unknown PUT endpoint: {path}"}, status=404)
        except KeyError as exc:
            self._send_json({"ok": False, "error": str(exc)}, status=404)
        except ValueError as exc:
            self._send_json({"ok": False, "error": str(exc)}, status=400)
        except Exception as exc:
            self._send_json({"ok": False, "error": str(exc)}, status=500)

    def do_DELETE(self) -> None:
        path, qs = self._clean_path()
        try:
            if path.startswith("/api/decision/evidence/"):
                ev_id = urllib.parse.unquote(path[len("/api/decision/evidence/") :]).strip("/")
                ok = db.delete_evidence(ev_id)
                if ok:
                    _invalidate_and_notify("delete_evidence")
                self._send_json({"ok": ok, "deletedId": ev_id}, status=200 if ok else 404)
                return

            if path.startswith("/api/decision/bets/"):
                bet_id = urllib.parse.unquote(path[len("/api/decision/bets/") :]).strip("/")
                ok = db.delete_validation_bet(bet_id)
                if ok:
                    _invalidate_and_notify("delete_bet")
                self._send_json({"ok": ok, "deletedId": bet_id}, status=200 if ok else 404)
                return

            if path.startswith("/api/ideas/"):
                idea_id = urllib.parse.unquote(path[len("/api/ideas/") :]).strip("/")
                ok = db.delete_idea(idea_id)
                if ok:
                    _invalidate_and_notify("delete_idea")
                self._send_json({"ok": ok, "deletedId": idea_id}, status=200 if ok else 404)
                return

            if path.startswith("/api/resources/"):
                res_id = urllib.parse.unquote(path[len("/api/resources/") :]).strip("/")
                ok = domain_service.delete_resource_asset(res_id, actor="founder")
                if ok:
                    _invalidate_and_notify("delete_resource_asset")
                self._send_json({"ok": ok, "deletedId": res_id}, status=200 if ok else 404)
                return

            if path.startswith("/api/equivalence-classes/") and path.endswith("/members"):
                ec_id = urllib.parse.unquote(path[len("/api/equivalence-classes/") : -len("/members")]).strip("/")
                mtype = str((qs.get("memberType") or ["entity"])[0] or "entity").strip()
                mid = str((qs.get("memberId") or [""])[0] or "").strip()
                ok = db.remove_equivalence_member(ec_id, mtype, mid)
                if ok:
                    _invalidate_and_notify("remove_equivalence_member")
                self._send_json({"ok": ok, "equivalenceClassId": ec_id, "memberType": mtype, "memberId": mid}, status=200 if ok else 404)
                return

            if path.startswith("/api/equivalence-classes/"):
                ec_id = urllib.parse.unquote(path[len("/api/equivalence-classes/") :]).strip("/")
                ok = domain_service.delete_equivalence_class(ec_id, actor="founder")
                if ok:
                    _invalidate_and_notify("delete_equivalence_class")
                self._send_json({"ok": ok, "deletedId": ec_id}, status=200 if ok else 404)
                return

            if path.startswith("/api/stage-assignments/"):
                sa_id = urllib.parse.unquote(path[len("/api/stage-assignments/") :]).strip("/")
                ok = domain_service.delete_stage_assignment(sa_id, actor="founder")
                if ok:
                    _invalidate_and_notify("delete_stage_assignment")
                self._send_json({"ok": ok, "deletedId": sa_id}, status=200 if ok else 404)
                return

            if path.startswith("/api/circuit-flows/"):
                cf_id = urllib.parse.unquote(path[len("/api/circuit-flows/") :]).strip("/")
                del_actor = self._actor_from_req(None, default="founder")
                ok = domain_service.delete_circuit_flow(cf_id, actor=del_actor)
                if ok:
                    _invalidate_and_notify("delete_circuit_flow")
                self._send_json({"ok": ok, "deletedId": cf_id}, status=200 if ok else 404)
                return

            if path.startswith("/api/entities/") and "/capabilities/" in path:
                rest = path[len("/api/entities/") :]
                _, cap_part = rest.split("/capabilities/", 1)
                cap_id = urllib.parse.unquote(cap_part).strip("/")
                ok = domain_service.delete_entity_capability(cap_id, actor="founder")
                if ok:
                    _invalidate_and_notify("delete_entity_capability")
                self._send_json({"ok": ok, "deletedId": cap_id}, status=200 if ok else 404)
                return

            if path.startswith("/api/entities/"):
                ent_id = urllib.parse.unquote(path[len("/api/entities/") :]).strip("/")
                ok = db.delete_entity(ent_id)
                if ok:
                    _invalidate_and_notify("delete_entity")
                self._send_json({"ok": ok, "deletedId": ent_id}, status=200 if ok else 404)
                return

            if path.startswith("/api/notes/"):
                note_id = urllib.parse.unquote(path[len("/api/notes/") :]).strip("/")
                ok = db.delete_note(note_id)
                if ok:
                    _invalidate_and_notify("delete_note")
                self._send_json({"ok": ok, "deletedId": note_id}, status=200 if ok else 404)
                return

            if path.startswith("/api/belief-updates/"):
                bid = urllib.parse.unquote(path[len("/api/belief-updates/") :]).strip("/")
                ok = db.delete_belief_update(bid)
                if ok:
                    _invalidate_and_notify("delete_belief_update")
                self._send_json({"ok": ok, "deletedId": bid}, status=200 if ok else 404)
                return

            if path == "/api/links":
                idea_id = str((qs.get("ideaId") or [""])[0] or "").strip()
                ent_id = str((qs.get("entityId") or [""])[0] or "").strip()
                ok = db.unlink_entity(idea_id, ent_id)
                if ok:
                    _invalidate_and_notify("unlink_entity")
                self._send_json({"ok": ok})
                return

            if path.startswith("/api/thoughts/"):
                th_id = urllib.parse.unquote(path[len("/api/thoughts/") :]).strip("/")
                ok = domain_service.delete_thought(th_id, actor="founder")
                if ok:
                    _invalidate_and_notify("delete_thought")
                self._send_json({"ok": ok, "deletedId": th_id}, status=200 if ok else 404)
                return

            if path.startswith("/api/links/"):
                lk_id = urllib.parse.unquote(path[len("/api/links/") :]).strip("/")
                ok = domain_service.delete_idea_link(lk_id, actor="founder")
                if ok:
                    _invalidate_and_notify("delete_idea_link")
                self._send_json({"ok": ok, "deletedId": lk_id}, status=200 if ok else 404)
                return

            self._send_json({"ok": False, "error": f"Unknown DELETE endpoint: {path}"}, status=404)
        except KeyError as exc:
            self._send_json({"ok": False, "error": str(exc)}, status=404)
        except ValueError as exc:
            self._send_json({"ok": False, "error": str(exc)}, status=400)
        except Exception as exc:
            self._send_json({"ok": False, "error": str(exc)}, status=500)

    def _serve_sse_events(self) -> None:
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream; charset=utf-8")
        self.send_header("Cache-Control", "no-cache")
        self.send_header("Connection", "keep-alive")
        self.end_headers()

        stop_ev: threading.Event = getattr(self.server, "stop_event", threading.Event())
        sub_q = _SSE_BROADCASTER.subscribe()
        try:
            sig = db.get_db_version_token()
            init_line = f"event: connected\ndata: {json.dumps(sig)}\n\n".encode()
            self.wfile.write(init_line)
            self.wfile.flush()

            keepalive_counter = 0
            while not stop_ev.is_set():
                try:
                    cur_sig = sub_q.get(timeout=1.0)
                    msg = f"event: db_changed\ndata: {json.dumps(cur_sig)}\n\n".encode()
                    self.wfile.write(msg)
                    self.wfile.flush()
                    keepalive_counter = 0
                except queue.Empty:
                    keepalive_counter += 1
                    if keepalive_counter >= 15:
                        self.wfile.write(b": keepalive\n\n")
                        self.wfile.flush()
                        keepalive_counter = 0
        except (BrokenPipeError, ConnectionResetError, OSError):
            pass
        finally:
            _SSE_BROADCASTER.unsubscribe(sub_q)


class ReusableThreadingHTTPServer(http.server.ThreadingHTTPServer):
    allow_reuse_address = True
    daemon_threads = True

    def __init__(self, server_address: tuple[str, int], RequestHandlerClass: type[http.server.BaseHTTPRequestHandler]) -> None:
        self.stop_event = threading.Event()
        super().__init__(server_address, RequestHandlerClass)

    def shutdown(self) -> None:
        self.stop_event.set()
        _SSE_BROADCASTER.stop()
        super().shutdown()


def start_inbox_watcher(
    srv: ReusableThreadingHTTPServer,
    inbox_dir: Path | str | None = None,
    poll_sec: float = 2.0,
    actor: str = "gemini",
) -> threading.Thread:
    target_dir = Path(inbox_dir) if inbox_dir else ingest_research.DEFAULT_INBOX_DIR
    target_dir.mkdir(parents=True, exist_ok=True)

    def _loop() -> None:
        while not srv.stop_event.wait(timeout=max(0.2, float(poll_sec))):
            try:
                out = ingest_research.process_inbox_once(target_dir, actor=actor)
                if out.get("processedCount", 0) > 0:
                    _invalidate_and_notify("inbox_watcher")
            except Exception:
                pass

    th = threading.Thread(target=_loop, name="aibo-inbox-watcher", daemon=True)
    th.start()
    return th


def create_server(host: str = DEFAULT_HOST, port: int = DEFAULT_PORT) -> ReusableThreadingHTTPServer:
    db.init_db()
    return ReusableThreadingHTTPServer((host, port), AiboHTTPHandler)


def main() -> int:
    parser = argparse.ArgumentParser(description="Aibo Entrepreneur Copilot HTTP Server")
    parser.add_argument("--host", default=DEFAULT_HOST, help=f"Bind host (default: {DEFAULT_HOST})")
    parser.add_argument("--port", type=int, default=DEFAULT_PORT, help=f"Bind port (default: {DEFAULT_PORT})")
    parser.add_argument("--no-inbox-watcher", action="store_true", help="Disable background ./research_bridge/inbox/ file watcher")
    args = parser.parse_args()

    srv = create_server(host=args.host, port=args.port)
    if not args.no_inbox_watcher:
        start_inbox_watcher(srv, poll_sec=2.0)

    SERVER_CACHE.start_background_refresher(
        builders={
            "state": lambda: {"ok": True, "exists": True, "state": db.get_full_state(), "workspaceId": WORKSPACE_ID},
            "resources": lambda: (lambda items: {"ok": True, "resources": items, "count": len(items)})(db.list_resources()),
        },
        scope_getter=lambda: str(db.DB_PATH),
        sig_getter=db.get_db_file_signature,
        poll_sec=60,
    )

    shutdown_started = threading.Event()

    def _handle_signal(signum: int, _frame: Any) -> None:
        if shutdown_started.is_set():
            return
        shutdown_started.set()
        threading.Thread(target=srv.shutdown, name="aibo-signal-shutdown", daemon=True).start()

    signal.signal(signal.SIGTERM, _handle_signal)
    signal.signal(signal.SIGINT, _handle_signal)

    actual_port = srv.server_address[1]
    print(f"Aibo (Partner #1) v{APP_VERSION} running at http://{args.host}:{actual_port}/ (workspaceId={WORKSPACE_ID})", flush=True)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        srv.shutdown()
    finally:
        SERVER_CACHE.stop_background_refresher()
        _SSE_BROADCASTER.stop()
        srv.server_close()
        try:
            db.checkpoint_wal("PASSIVE")
        except Exception:
            pass
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
