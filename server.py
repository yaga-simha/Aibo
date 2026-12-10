#!/usr/bin/env python3
"""
Aibo — Zero-Dependency Local HTTP API & Dashboard Server (Python stdlib)
Serves the dashboard UI directly at `/` on port 8790 and persists all state in SQLite +
offline Ollama Gemma local correlation endpoints.
"""

from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import http.server
import json
import math
import os
import sqlite3
import sys
import threading
import time
import traceback
import urllib.parse
from pathlib import Path
from typing import Any

APP_DIR = Path(__file__).resolve().parent
DATA_DIR = APP_DIR / "data"
HYGIENE_REPORT_PATH = DATA_DIR / "hygiene_report.json"
DEFAULT_PORT = 8790
WORKSPACE_ID = hashlib.sha1(str(APP_DIR).encode("utf-8")).hexdigest()[:12]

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

_WORKER_RUN_LOCK = threading.Lock()
_ACTIVE_WORKER_THREAD: threading.Thread | None = None
_LAST_WORKER_ERROR: str | None = None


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


def _sha1_etag(payload_bytes: bytes) -> str:
    return '"' + hashlib.sha1(payload_bytes).hexdigest()[:16] + '"'


def _compute_state_etag(state: dict[str, Any]) -> str:
    raw = json.dumps(state, sort_keys=True, ensure_ascii=False).encode("utf-8")
    return _sha1_etag(raw)


_DOC_CATALOG: list[dict[str, str]] = [
    {"slug": "wiki", "title": "Complete Reference Manual & Wiki", "path": "WIKI.md", "badge": "MASTER WIKI"},
    {"slug": "how-to-use", "title": "60-Second Founder Quickstart", "path": "HOW_TO_USE.md", "badge": "START HERE"},
    {"slug": "spec", "title": "Product Architecture & Spec", "path": "SPEC.md", "badge": "SPEC"},
    {"slug": "api", "title": "REST API, SQLite & 20-Tool MCP", "path": "docs/AGENT_AND_API_REFERENCE.md", "badge": "API & MCP"},
    {"slug": "recipes", "title": "10 End-to-End Use Cases & Recipes", "path": "docs/USE_CASES_AND_RECIPES.md", "badge": "PLAYBOOKS"},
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
            "updatedAt": dt.datetime.fromtimestamp(st.st_mtime, tz=dt.timezone.utc).isoformat(timespec="seconds") if st else "",
        })
    return out


class AiboHTTPHandler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args: Any, **kwargs: Any) -> None:
        super().__init__(*args, directory=str(APP_DIR), **kwargs)

    def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
        if os.environ.get("VOS_QUIET_LOGS") == "1":
            return
        super().log_message(format, *args)

    def end_headers(self) -> None:
        self.send_header("X-Workspace-Id", WORKSPACE_ID)
        if getattr(self, "_static_no_cache", False):
            self.send_header("Cache-Control", "no-cache, no-store, must-revalidate")
            self._static_no_cache = False
        super().end_headers()

    def _send_json(
        self,
        data: Any,
        status: int = 200,
        etag: str | None = None,
        cache_control: str = "no-store",
    ) -> None:
        raw = json.dumps(data, ensure_ascii=False).encode("utf-8")
        if etag is None and status == 200:
            etag = _sha1_etag(raw)
        if etag and status == 200:
            inm = str(self.headers.get("If-None-Match") or "").strip()
            if inm == etag:
                self.send_response(304)
                self.send_header("ETag", etag)
                self.send_header("Cache-Control", cache_control)
                self.end_headers()
                return
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.send_header("Cache-Control", cache_control)
        if etag:
            self.send_header("ETag", etag)
        self.end_headers()
        self.wfile.write(raw)

    def _read_json_body(self) -> dict[str, Any]:
        length = int(self.headers.get("Content-Length") or 0)
        if length <= 0:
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

    def do_GET(self) -> None:  # noqa: N802
        path, qs = self._clean_path()
        try:
            if path == "/api/health":
                stats = db.get_stats()
                self._send_json({
                    "ok": True,
                    "service": "aibo",
                    "workspaceId": WORKSPACE_ID,
                    "appDir": str(APP_DIR),
                    "dbPath": str(db.DB_PATH),
                    "stats": stats,
                })
                return

            if path == "/api/meta":
                meta = meta_loader.load_meta_bundle()
                self._send_json({"ok": True, "meta": meta, "workspaceId": WORKSPACE_ID}, cache_control="no-cache")
                return

            if path == "/api/capabilities":
                caps = meta_loader.load_capabilities()
                stats = db.get_stats()
                self._send_json({"ok": True, "capabilities": caps, "stats": stats, "workspaceId": WORKSPACE_ID})
                return

            if path == "/api/docs":
                self._send_json({"ok": True, "docs": _list_docs_catalog()}, cache_control="no-cache")
                return

            if path.startswith("/api/docs/") and path.count("/") == 3:
                slug = urllib.parse.unquote(path[len("/api/docs/") :]).strip().lower()
                item = _DOC_BY_SLUG.get(slug)
                if not item:
                    self._send_json({"ok": False, "error": f"Unknown documentation slug '{slug}'."}, status=404)
                    return
                doc_path = APP_DIR / item["path"]
                if not doc_path.is_file():
                    self._send_json({"ok": False, "error": f"Documentation file '{item['path']}' not found."}, status=404)
                    return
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
                            "updatedAt": dt.datetime.fromtimestamp(st.st_mtime, tz=dt.timezone.utc).isoformat(timespec="seconds"),
                        },
                    },
                    cache_control="no-cache",
                )
                return

            if path == "/api/state":
                state = db.get_full_state()
                etag = _compute_state_etag(state)
                self._send_json({"ok": True, "exists": True, "state": state, "workspaceId": WORKSPACE_ID}, etag=etag, cache_control="no-cache")
                return

            if path == "/api/cache/status":
                state = db.read_state_readonly()
                res_items = db.list_resources()
                st_etag = _compute_state_etag(state)
                rs_etag = _sha1_etag(json.dumps(res_items, sort_keys=True, ensure_ascii=False).encode("utf-8"))
                self._send_json({
                    "ok": True,
                    "workspaceId": WORKSPACE_ID,
                    "stateEtag": st_etag,
                    "resourcesEtag": rs_etag,
                    "ideasCount": len(state.get("candidates") or []),
                })
                return

            if path == "/api/research-cursor":
                cur_path = APP_DIR / "research" / "research_cursor.json"
                if not cur_path.is_file():
                    self._send_json({"ok": True, "exists": False, "cursor": None})
                    return
                cur_obj = json.loads(cur_path.read_text(encoding="utf-8"))
                self._send_json({"ok": True, "exists": True, "cursor": cur_obj})
                return

            if path == "/api/clusters":
                summary = db.get_cluster_summary()
                self._send_json({"ok": True, **summary})
                return

            if path == "/api/resources":
                items = db.list_resources()
                self._send_json({"ok": True, "resources": items, "count": len(items)})
                return

            if path == "/api/entities":
                role_filter = str((qs.get("role") or [""])[0] or "").strip()
                items = db.list_entities(role=role_filter or None)
                self._send_json({"ok": True, "entities": items, "count": len(items)})
                return

            if path == "/api/belief-updates":
                limit = int((qs.get("limit") or ["100"])[0] or 100)
                items = db.list_belief_updates(limit=limit)
                self._send_json({"ok": True, "beliefUpdates": items, "count": len(items)})
                return

            if path == "/api/agent-runs":
                limit = int((qs.get("limit") or ["50"])[0] or 50)
                actor = str((qs.get("actor") or [""])[0] or "").strip() or None
                action = str((qs.get("action") or [""])[0] or "").strip() or None
                runs = db.list_agent_runs(limit=limit, actor=actor, action=action)
                self._send_json({"ok": True, "agentRuns": runs, "count": len(runs)})
                return

            if path in ("/api/gaps", "/api/gaps/6d"):
                count = int((qs.get("count") or ["40"])[0] or 40)
                shards = int((qs.get("shards") or ["8"])[0] or 8)
                bins = int((qs.get("bins") or ["5"])[0] or 5)
                plan = gap_planner.compute_6d_gap_plan(count=count, shards=shards, bins=bins)
                self._send_json(plan)
                return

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
                return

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
                    return
                raw_txt = HYGIENE_REPORT_PATH.read_text(encoding="utf-8")
                obj = json.loads(raw_txt)
                if isinstance(obj, dict):
                    obj.setdefault("ok", True)
                    obj["available"] = True
                self._send_json(obj, cache_control="no-cache")
                return

            if path == "/api/decision/state":
                overrides = _parse_constraint_overrides(qs)
                ds = domain_service.get_decision_state(constraint_overrides=overrides)
                self._send_json(ds, cache_control="no-cache")
                return

            if path == "/api/events":
                self._serve_sse_events()
                return

            if path == "/api/prompts/templates":
                self._send_json({"ok": True, "templates": prompt_templates.list_templates()}, cache_control="no-cache")
                return

            if path == "/api/gemini/prompt":
                opp_id = str((qs.get("opportunityId") or [""])[0] or "").strip()
                if not opp_id:
                    self._send_json({"ok": False, "error": "opportunityId query parameter is required."}, status=400)
                    return
                ev_id = str((qs.get("evidenceId") or [""])[0] or "").strip() or None
                p_mode = str((qs.get("mode") or ["research_gap"])[0] or "research_gap").strip()
                try:
                    overrides = _parse_constraint_overrides(qs)
                except (ValueError, TypeError) as exc:
                    self._send_json({"ok": False, "error": f"Invalid constraint override parameter: {exc}"}, status=400)
                    return
                try:
                    out = gemini_bridge.compile_research_prompt(
                        opp_id,
                        focus_evidence_id=ev_id,
                        mode=p_mode,
                        constraint_overrides=overrides,
                    )
                except KeyError as exc:
                    self._send_json({"ok": False, "error": str(exc)}, status=404)
                    return
                self._send_json(out, cache_control="no-cache")
                return

            if path == "/api/search":
                q = str((qs.get("q") or [""])[0] or "")
                types_raw = [x.strip() for x in str((qs.get("types") or [""])[0] or "").split(",") if x.strip()]
                tags_raw = [x.strip() for x in str((qs.get("tags") or [""])[0] or "").split(",") if x.strip()]
                limit_val = int((qs.get("limit") or ["40"])[0] or 40)
                self._send_json(domain_service.search_workspace(q, types=types_raw or None, tags=tags_raw or None, limit=limit_val), cache_control="no-cache")
                return

            if path == "/api/patterns":
                self._send_json(domain_service.analyze_patterns(), cache_control="no-cache")
                return

            if path == "/api/thoughts":
                st_f = str((qs.get("status") or [""])[0] or "").strip() or None
                kd_f = str((qs.get("kind") or [""])[0] or "").strip() or None
                items = domain_service.list_thoughts(status=st_f, kind=kd_f)
                self._send_json({"ok": True, "thoughts": items}, cache_control="no-cache")
                return

            if path == "/api/links":
                item_id = str((qs.get("itemId") or qs.get("opportunityId") or [""])[0] or "").strip() or None
                items = domain_service.list_idea_links(item_id=item_id)
                self._send_json({"ok": True, "links": items}, cache_control="no-cache")
                return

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
                return

            if path.startswith("/api/research/queue/") and path.count("/") == 4:
                jid = urllib.parse.unquote(path[len("/api/research/queue/") :]).strip("/")
                job = db.get_research_job(jid, include_events=True, include_prompt=True)
                if job is None:
                    self._send_json({"ok": False, "error": f"Research job '{jid}' not found."}, status=404)
                    return
                self._send_json({"ok": True, "job": job}, cache_control="no-cache")
                return

            if path == "/api/research/autopilot":
                self._send_json(
                    {
                        "ok": True,
                        "autopilotConfig": db.get_autopilot_config(),
                        "summary": db.get_research_queue_summary(),
                    },
                    cache_control="no-cache",
                )
                return

            if path == "/api/research/workers":
                agy_models = research_worker.list_agy_models(use_cache=True)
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
                return

            if path.startswith("/api/ideas/") and path.endswith("/links"):
                idea_id = urllib.parse.unquote(path[len("/api/ideas/") : -len("/links")]).strip("/")
                state = db.read_state_readonly()
                cand = next((c for c in (state.get("candidates") or []) if c.get("id") == idea_id), None)
                self._send_json({"ok": True, "ideaId": idea_id, "links": (cand.get("linkedEntities") or []) if cand else []})
                return

            if path.startswith("/api/ideas/") and path.endswith("/notes"):
                idea_id = urllib.parse.unquote(path[len("/api/ideas/") : -len("/notes")]).strip("/")
                notes = db.list_notes(idea_id)
                self._send_json({"ok": True, "ideaId": idea_id, "notes": notes})
                return

            if path.startswith("/api/"):
                self._send_json({"ok": False, "error": f"Unknown GET endpoint: {path}"}, status=404)
                return

            # Static files (rewrite normalized path if needed)
            if path == "/":
                self.path = "/index.html"
            else:
                self.path = path
            clean_static = self.path.split("?", 1)[0].lower()
            self._static_no_cache = clean_static.endswith((".html", ".js", ".css", ".svg", ".ico"))
            super().do_GET()
        except Exception as exc:
            self._send_json({"ok": False, "error": str(exc)}, status=500)

    def do_POST(self) -> None:  # noqa: N802
        path, qs = self._clean_path()
        try:
            body = self._read_json_body()
        except Exception as exc:
            self._send_json({"ok": False, "error": f"Invalid JSON body: {exc}"}, status=400)
            return

        actor = self._actor_from_req(body, default="founder")

        try:
            if path == "/api/state":
                saved = db.save_full_state(body)
                self._send_json({"ok": True, "state": saved, "workspaceId": WORKSPACE_ID})
                return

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
                self._send_json({"ok": True, "state": reset_state})
                return

            if path == "/api/cache/refresh":
                cache_store.invalidate_all() if hasattr(cache_store, "invalidate_all") else None
                self._send_json({"ok": True, "workspaceId": WORKSPACE_ID})
                return

            if path == "/api/backup":
                b_info = db.backup_db()
                self._send_json({"ok": True, "path": b_info.get("backupPath") or str(db.BACKUPS_DIR), "backup": b_info})
                return

            if path == "/api/export-markdown":
                md_text = str(body.get("markdown") or "")
                out_md = DATA_DIR / "aibo_snapshot.md"
                out_md.parent.mkdir(parents=True, exist_ok=True)
                out_md.write_text(md_text, encoding="utf-8")
                self._send_json({"ok": True, "path": "data/aibo_snapshot.md"})
                return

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
                    self._send_json({"ok": True, "idea": saved_cand, "state": db.get_full_state()})
                return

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
                self._send_json({"ok": True, "entity": ent})
                return

            if path == "/api/links":
                if body.get("sourceId") or body.get("source_id"):
                    res = domain_service.upsert_idea_link(body, actor=actor)
                    self._send_json(res)
                else:
                    lk = db.link_entity(
                        idea_id=str(body.get("ideaId") or ""),
                        entity_id=str(body.get("entityId") or ""),
                        relation=str(body.get("relation") or "supplier"),
                        sequence_step=int(body.get("sequenceStep") or 1),
                        role_note=str(body.get("roleNote") or ""),
                    )
                    self._send_json({"ok": True, "link": lk})
                return

            if path.startswith("/api/ideas/") and path.endswith("/notes"):
                idea_id = urllib.parse.unquote(path[len("/api/ideas/") : -len("/notes")]).strip("/")
                note = db.add_note(
                    idea_id=idea_id,
                    body=str(body.get("body") or ""),
                    category=str(body.get("category") or "FIELD_NOTE"),
                )
                db.record_agent_run(
                    actor=actor,
                    action="add_note",
                    dry_run=False,
                    affected_count=1,
                    summary=f"Added {note['category']} note to {idea_id}.",
                    details={"ideaId": idea_id, "noteId": note["id"]},
                )
                self._send_json({"ok": True, "note": note})
                return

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
                self._send_json({"ok": True, "beliefUpdate": saved, "agentRun": run_rec})
                return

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
                    return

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
                report["available"] = True
                self._send_json(report)
                return

            if path == "/api/hygiene/apply":
                report = body.get("report")
                if report is None:
                    if not HYGIENE_REPORT_PATH.is_file():
                        self._send_json({"ok": False, "error": "No hygiene_report.json found. Run /api/gemma/correlate first."}, status=404)
                        return
                    report = json.loads(HYGIENE_REPORT_PATH.read_text(encoding="utf-8"))
                hyg_actor = db.normalize_actor(body.get("actor") or "local_gemma", default="local_gemma", strict=True)
                res = db.apply_hygiene_report(
                    report,
                    actor=hyg_actor,
                    dry_run=bool(body.get("dryRun", False)),
                    suspect_ids=body.get("suspectIds"),
                    apply_duplicates=bool(body.get("applyDuplicates", True)),
                    apply_correlations=bool(body.get("applyCorrelations", False)),
                )
                self._send_json(res)
                return

            if path == "/api/decision/self-graph":
                saved = domain_service.update_self_graph(body, actor=actor)
                self._send_json({"ok": True, "selfGraph": saved})
                return

            if path == "/api/research/autopilot":
                saved = db.save_autopilot_config(body)
                self._send_json({"ok": True, "autopilotConfig": saved})
                return

            if path == "/api/decision/opportunities":
                res = domain_service.upsert_opportunity(body, actor=actor)
                self._send_json(res)
                return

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
                    return
                self._send_json(res)
                return

            if path == "/api/decision/evidence":
                res = domain_service.upsert_evidence(
                    body,
                    actor=actor,
                    auto_detect_contradictions=bool(body.get("autoDetectContradictions", True)),
                )
                self._send_json(res)
                return

            if path == "/api/decision/bets":
                res = domain_service.upsert_validation_bet(body, actor=actor)
                self._send_json(res)
                return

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
                    return
                self._send_json(res)
                return

            if path == "/api/decision/seed-sample":
                ds = domain_service.seed_sample_dataset(actor=actor)
                self._send_json(ds)
                return

            if path == "/api/thoughts":
                res = domain_service.upsert_thought(body, actor=actor)
                self._send_json(res)
                return

            if path.startswith("/api/thoughts/") and path.endswith("/promote"):
                th_id = urllib.parse.unquote(path[len("/api/thoughts/") : -len("/promote")]).strip("/")
                try:
                    res = domain_service.promote_thought_to_opportunity(th_id, overrides=body, actor=actor)
                except KeyError as exc:
                    self._send_json({"ok": False, "error": str(exc)}, status=404)
                    return
                self._send_json(res)
                return

            if path == "/api/links/sync-gemma":
                res = domain_service.sync_gemma_synergies_to_links(actor="local_gemma")
                self._send_json(res)
                return

            if path == "/api/gemini/prompt/thoughts":
                th_ids = body.get("thoughtIds") if isinstance(body.get("thoughtIds"), list) else None
                try:
                    overrides = _parse_constraint_overrides_request(qs, body)
                except (ValueError, TypeError) as exc:
                    self._send_json({"ok": False, "error": f"Invalid constraint override parameter: {exc}"}, status=400)
                    return
                self._send_json(
                    gemini_bridge.compile_thought_synthesis_prompt(
                        thought_ids=th_ids,
                        constraint_overrides=overrides,
                    )
                )
                return

            if path == "/api/gemini/prompt/patterns":
                opp_ids = body.get("opportunityIds") if isinstance(body.get("opportunityIds"), list) else None
                try:
                    overrides = _parse_constraint_overrides_request(qs, body)
                except (ValueError, TypeError) as exc:
                    self._send_json({"ok": False, "error": f"Invalid constraint override parameter: {exc}"}, status=400)
                    return
                self._send_json(
                    gemini_bridge.compile_pattern_synthesis_prompt(
                        opportunity_ids=opp_ids,
                        constraint_overrides=overrides,
                    )
                )
                return

            if path == "/api/gemini/preview":
                raw_text = str(body.get("rawText") if "rawText" in body else json.dumps(body))
                res = gemini_bridge.preview_gemini_ingestion(raw_text)
                self._send_json(res, status=200 if res.get("ok") else 400)
                return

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
                return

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
                self._send_json(out)
                return

            if path == "/api/ingest/research":
                payload = body.get("rawText") if "rawText" in body else (body.get("payload") if "payload" in body else body)
                dry_run = bool(body.get("dryRun", False))
                res = gemini_bridge.ingest_research_payload(
                    payload,
                    dry_run=dry_run,
                    apply_contradiction_flips=bool(body.get("applyContradictionFlips", True)),
                    create_bets=bool(body.get("createBets", True)),
                    actor=actor,
                )
                self._send_json(res)
                return

            if path == "/api/gemini/commit":
                payload = body.get("rawText") if "rawText" in body else (body.get("payload") if "payload" in body else body)
                gem_actor = db.normalize_actor(body.get("actor") or "gemini", default="gemini")
                res = gemini_bridge.commit_gemini_ingestion(
                    payload,
                    apply_contradiction_flips=bool(body.get("applyContradictionFlips", True)),
                    create_bets=bool(body.get("createBets", True)),
                    actor=gem_actor,
                )
                self._send_json(res)
                return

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
                )
                if body.get("runNow") and enq.get("ok") and enq.get("job"):
                    enq["workerTrigger"] = _trigger_background_worker(
                        job_id=enq["job"]["id"],
                        runner=body.get("cliRunner") or "agy",
                    )
                self._send_json(enq, status=200 if enq.get("ok") else 400)
                return

            if path == "/api/research/queue/run-now":
                trig = _trigger_background_worker(
                    job_id=str(body.get("jobId") or body.get("job_id") or "").strip() or None,
                    runner=str(body.get("runner") or body.get("cliRunner") or "").strip() or None,
                    run_autopilot=bool(body.get("runAutopilot", False)),
                    max_jobs=body.get("maxJobs"),
                )
                self._send_json(trig, status=202)
                return

            if path.startswith("/api/research/queue/") and path.endswith("/cancel"):
                jid = urllib.parse.unquote(path[len("/api/research/queue/") : -len("/cancel")]).strip("/")
                try:
                    self._send_json(research_queue.cancel_job(jid, actor=actor))
                except KeyError as exc:
                    self._send_json({"ok": False, "error": str(exc)}, status=404)
                return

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
                    if body.get("runNow") and res_retry.get("ok"):
                        res_retry["workerTrigger"] = _trigger_background_worker(
                            job_id=jid,
                            runner=(params_patch or {}).get("cliRunner") or body.get("cliRunner") or None,
                        )
                    self._send_json(res_retry)
                except KeyError as exc:
                    self._send_json({"ok": False, "error": str(exc)}, status=404)
                return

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
                return

            if path.startswith("/api/research/queue/") and path.endswith("/lane"):
                jid = urllib.parse.unquote(path[len("/api/research/queue/") : -len("/lane")]).strip("/")
                try:
                    self._send_json(
                        research_queue.update_job_runner(
                            jid,
                            target_runner=str(body.get("targetRunner") or body.get("target_runner") or "gemini_app"),
                            actor=actor,
                        )
                    )
                except KeyError as exc:
                    self._send_json({"ok": False, "error": str(exc)}, status=404)
                return

            if path.startswith("/api/research/queue/") and path.endswith("/ack-alerts"):
                jid = urllib.parse.unquote(path[len("/api/research/queue/") : -len("/ack-alerts")]).strip("/")
                self._send_json(
                    research_queue.acknowledge_alerts(
                        job_id=jid,
                        alert_id=body.get("alertId") or body.get("alert_id"),
                        actor=actor,
                    )
                )
                return

            if path == "/api/research/alerts/ack-all":
                self._send_json(research_queue.acknowledge_alerts(actor=actor))
                return

            if path == "/api/research/autopilot/plan":
                res = research_queue.plan_autopilot_jobs(dry_run=bool(body.get("dryRun", True)), actor=actor)
                self._send_json(res)
                return

            if path == "/mcp":
                req_token = str(os.environ.get("AIBO_MCP_TOKEN") or "").strip()
                if req_token:
                    auth_hdr = str(self.headers.get("Authorization") or "").strip()
                    if auth_hdr != f"Bearer {req_token}":
                        self._send_json({"jsonrpc": "2.0", "id": body.get("id"), "error": {"code": -32001, "message": "Unauthorized: invalid Bearer token"}}, status=401)
                        return
                mcp_actor = self._actor_from_req(body, default="antigravity")
                bridge = aibo_mcp.VentureOSBridge(use_http=False, default_actor=mcp_actor)
                rpc_resp = aibo_mcp.handle_rpc_message(body, bridge)
                if rpc_resp is None:
                    self.send_response(202)
                    self.send_header("Content-Length", "0")
                    self.send_header("MCP-Protocol-Version", "2025-03-26")
                    self.end_headers()
                    return
                raw_rpc = json.dumps(rpc_resp, ensure_ascii=False).encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "application/json; charset=utf-8")
                self.send_header("Content-Length", str(len(raw_rpc)))
                self.send_header("Cache-Control", "no-store")
                self.send_header("MCP-Protocol-Version", "2025-03-26")
                self.end_headers()
                self.wfile.write(raw_rpc)
                return

            self._send_json({"ok": False, "error": f"Unknown POST endpoint: {path}"}, status=404)
        except ValueError as exc:
            self._send_json({"ok": False, "error": str(exc)}, status=400)
        except Exception as exc:
            self._send_json({"ok": False, "error": str(exc)}, status=500)

    def do_PUT(self) -> None:  # noqa: N802
        path, _ = self._clean_path()
        try:
            body = self._read_json_body()
        except Exception as exc:
            self._send_json({"ok": False, "error": f"Invalid JSON body: {exc}"}, status=400)
            return

        actor = self._actor_from_req(body, default="founder")
        try:
            if path == "/api/decision/self-graph":
                saved = domain_service.update_self_graph(body, actor=actor)
                self._send_json({"ok": True, "selfGraph": saved})
                return

            if path == "/api/research/autopilot":
                saved = db.save_autopilot_config(body)
                self._send_json({"ok": True, "autopilotConfig": saved})
                return

            if path.startswith("/api/decision/evidence/"):
                ev_id = urllib.parse.unquote(path[len("/api/decision/evidence/") :]).strip("/")
                res = domain_service.upsert_evidence(
                    {**body, "id": ev_id},
                    actor=actor,
                    auto_detect_contradictions=bool(body.get("autoDetectContradictions", True)),
                )
                self._send_json(res)
                return

            if path.startswith("/api/ideas/"):
                idea_id = urllib.parse.unquote(path[len("/api/ideas/") :]).strip("/")
                body["id"] = idea_id
                saved = db.upsert_idea(body, prepend=False)
                db.record_agent_run(
                    actor=actor,
                    action="update_idea",
                    dry_run=False,
                    affected_count=1,
                    summary=f"Updated idea '{saved['name']}'",
                    details={"ideaId": idea_id},
                )
                self._send_json({"ok": True, "idea": saved})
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
                self._send_json({"ok": True, "entity": saved})
                return

            self._send_json({"ok": False, "error": f"Unknown PUT endpoint: {path}"}, status=404)
        except ValueError as exc:
            self._send_json({"ok": False, "error": str(exc)}, status=400)
        except Exception as exc:
            self._send_json({"ok": False, "error": str(exc)}, status=500)

    def do_DELETE(self) -> None:  # noqa: N802
        path, qs = self._clean_path()
        try:
            if path.startswith("/api/decision/evidence/"):
                ev_id = urllib.parse.unquote(path[len("/api/decision/evidence/") :]).strip("/")
                ok = db.delete_evidence(ev_id)
                self._send_json({"ok": ok, "deletedId": ev_id}, status=200 if ok else 404)
                return

            if path.startswith("/api/decision/bets/"):
                bet_id = urllib.parse.unquote(path[len("/api/decision/bets/") :]).strip("/")
                ok = db.delete_validation_bet(bet_id)
                self._send_json({"ok": ok, "deletedId": bet_id}, status=200 if ok else 404)
                return

            if path.startswith("/api/ideas/"):
                idea_id = urllib.parse.unquote(path[len("/api/ideas/") :]).strip("/")
                ok = db.delete_idea(idea_id)
                self._send_json({"ok": ok, "deletedId": idea_id}, status=200 if ok else 404)
                return

            if path.startswith("/api/entities/"):
                ent_id = urllib.parse.unquote(path[len("/api/entities/") :]).strip("/")
                ok = db.delete_entity(ent_id)
                self._send_json({"ok": ok, "deletedId": ent_id}, status=200 if ok else 404)
                return

            if path.startswith("/api/notes/"):
                note_id = urllib.parse.unquote(path[len("/api/notes/") :]).strip("/")
                ok = db.delete_note(note_id)
                self._send_json({"ok": ok, "deletedId": note_id}, status=200 if ok else 404)
                return

            if path.startswith("/api/belief-updates/"):
                bid = urllib.parse.unquote(path[len("/api/belief-updates/") :]).strip("/")
                ok = db.delete_belief_update(bid)
                self._send_json({"ok": ok, "deletedId": bid}, status=200 if ok else 404)
                return

            if path == "/api/links":
                idea_id = str((qs.get("ideaId") or [""])[0] or "").strip()
                ent_id = str((qs.get("entityId") or [""])[0] or "").strip()
                ok = db.unlink_entity(idea_id, ent_id)
                self._send_json({"ok": ok})
                return

            if path.startswith("/api/thoughts/"):
                th_id = urllib.parse.unquote(path[len("/api/thoughts/") :]).strip("/")
                ok = domain_service.delete_thought(th_id, actor="founder")
                self._send_json({"ok": ok, "deletedId": th_id}, status=200 if ok else 404)
                return

            if path.startswith("/api/links/"):
                lk_id = urllib.parse.unquote(path[len("/api/links/") :]).strip("/")
                ok = domain_service.delete_idea_link(lk_id, actor="founder")
                self._send_json({"ok": ok, "deletedId": lk_id}, status=200 if ok else 404)
                return

            self._send_json({"ok": False, "error": f"Unknown DELETE endpoint: {path}"}, status=404)
        except Exception as exc:
            self._send_json({"ok": False, "error": str(exc)}, status=500)


class ReusableThreadingHTTPServer(http.server.ThreadingHTTPServer):
    allow_reuse_address = True
    daemon_threads = True

    def __init__(self, server_address: tuple[str, int], RequestHandlerClass: type[http.server.BaseHTTPRequestHandler]) -> None:
        self.stop_event = threading.Event()
        super().__init__(server_address, RequestHandlerClass)

    def shutdown(self) -> None:
        self.stop_event.set()
        super().shutdown()


def _serve_sse_helper(handler: AiboHTTPHandler) -> None:
    handler.send_response(200)
    handler.send_header("Content-Type", "text/event-stream; charset=utf-8")
    handler.send_header("Cache-Control", "no-cache")
    handler.send_header("Connection", "keep-alive")
    handler.end_headers()

    stop_ev: threading.Event = getattr(handler.server, "stop_event", threading.Event())
    watch_conn = None
    try:
        if db.DB_PATH.exists():
            watch_conn = sqlite3.connect(f"file:{db.DB_PATH}?mode=ro", uri=True, timeout=2.0, check_same_thread=False)
        sig = db.get_db_version_token(watch_conn)
        last_tok = sig["token"]
        init_line = f"event: connected\ndata: {json.dumps(sig)}\n\n".encode("utf-8")
        handler.wfile.write(init_line)
        handler.wfile.flush()

        ticks = 0
        while not stop_ev.wait(timeout=0.5):
            if watch_conn is None and db.DB_PATH.exists():
                try:
                    watch_conn = sqlite3.connect(f"file:{db.DB_PATH}?mode=ro", uri=True, timeout=2.0, check_same_thread=False)
                except Exception:
                    watch_conn = None
            cur_sig = db.get_db_version_token(watch_conn)
            if cur_sig["token"] != last_tok:
                last_tok = cur_sig["token"]
                msg = f"event: db_changed\ndata: {json.dumps(cur_sig)}\n\n".encode("utf-8")
                handler.wfile.write(msg)
                handler.wfile.flush()
            ticks += 1
            if ticks % 30 == 0:
                handler.wfile.write(b": keepalive\n\n")
                handler.wfile.flush()
    except (BrokenPipeError, ConnectionResetError, OSError):
        pass
    finally:
        if watch_conn is not None:
            try:
                watch_conn.close()
            except Exception:
                pass


AiboHTTPHandler._serve_sse_events = _serve_sse_helper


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
                ingest_research.process_inbox_once(target_dir, actor=actor)
            except Exception:
                pass

    th = threading.Thread(target=_loop, name="aibo-inbox-watcher", daemon=True)
    th.start()
    return th


def create_server(host: str = "127.0.0.1", port: int = DEFAULT_PORT) -> ReusableThreadingHTTPServer:
    db.init_db()
    return ReusableThreadingHTTPServer((host, port), AiboHTTPHandler)


def main() -> int:
    parser = argparse.ArgumentParser(description="Aibo Entrepreneur Copilot HTTP Server")
    parser.add_argument("--host", default="127.0.0.1", help="Bind host (default: 127.0.0.1)")
    parser.add_argument("--port", type=int, default=int(os.environ.get("VOS_PORT", DEFAULT_PORT)), help=f"Bind port (default: {DEFAULT_PORT})")
    parser.add_argument("--no-inbox-watcher", action="store_true", help="Disable background ./research_bridge/inbox/ file watcher")
    args = parser.parse_args()

    srv = create_server(host=args.host, port=args.port)
    if not args.no_inbox_watcher:
        start_inbox_watcher(srv, poll_sec=2.0)
    actual_port = srv.server_address[1]
    print(f"Aibo (Partner #1) running at http://{args.host}:{actual_port}/ (workspaceId={WORKSPACE_ID})")
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        print("\nShutting down...")
        srv.shutdown()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
