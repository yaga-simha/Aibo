#!/usr/bin/env python3
"""
Aibo — Thin Stdio JSON-RPC 2.0 MCP Server (100% Python stdlib)
Bridges external agents (Gemini, Antigravity, local Gemma runners) directly to
Aibo HTTP API (http://127.0.0.1:8790) with clean SQLite fallback.

Exposed MCP Tools (6):
  1. vos_get_capabilities
  2. vos_query_ideas
  3. vos_get_idea_dossier
  4. vos_log_belief_update
  5. vos_log_buyer_signal
  6. vos_get_agent_runs

Usage:
  python3 scripts/aibo_mcp.py [--base-url http://127.0.0.1:8790] [--actor gemini]
  python3 scripts/aibo_mcp.py --self-test
"""

from __future__ import annotations

import argparse
import json
import shutil
import sys
import tempfile
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any

SCRIPT_DIR = Path(__file__).resolve().parent
APP_DIR = SCRIPT_DIR.parent
DEFAULT_BASE_URL = "http://127.0.0.1:8790"
PROTOCOL_VERSION = "2024-11-05"

sys.path.insert(0, str(APP_DIR))
import db  # noqa: E402
import meta_loader  # noqa: E402

NO_PROXY_OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}))
ACTOR_ENUM = list(db.VALID_AGENT_ACTORS)

TOOLS: list[dict[str, Any]] = [
    {
        "name": "vos_get_capabilities",
        "description": "Return Aibo machine-readable capability manifest (/api/capabilities), participant role matrix, CLI contracts, live SQLite counts, and live hygiene/correlation summary (/api/hygiene/report).",
        "inputSchema": {
            "type": "object",
            "properties": {},
            "additionalProperties": False,
        },
    },
    {
        "name": "vos_query_ideas",
        "description": "Query and filter Aibo ideas by limit_status, review_status, min_raw_score, and search substring.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "limit_status": {"type": "string", "enum": ["IN_LIMITS", "OUT_OF_LIMITS"]},
                "review_status": {"type": "string", "enum": ["inbox", "shortlisted", "dismissed"]},
                "min_raw_score": {"type": "number", "minimum": 0, "maximum": 100},
                "search": {"type": "string", "description": "Case-insensitive keyword across title, description, buyer, tags, or cluster."},
                "limit": {"type": "integer", "minimum": 1, "maximum": 200, "default": 25},
            },
            "additionalProperties": False,
        },
    },
    {
        "name": "vos_get_idea_dossier",
        "description": "Retrieve full Kill-Sheet dossier, evaluated economics, itemized expense breakdown, epistemic provenance, linked entities, and audit notes for an idea.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "idea_id": {"type": "string", "description": "Exact idea ID."},
            },
            "required": ["idea_id"],
            "additionalProperties": False,
        },
    },
    {
        "name": "vos_log_belief_update",
        "description": "Log a real-world surprise, vendor RFQ quote shock, or buyer contradiction to belief_updates with append-only agent_runs traceability.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "source_type": {"type": "string", "enum": ["buyer_call", "vendor_rfq", "field_surprise"], "default": "field_surprise"},
                "raw_observation": {"type": "string", "minLength": 2},
                "challenged_assumption": {"type": "string"},
                "rule_change_proposed": {"type": "string"},
                "linked_idea_id": {"type": "string"},
                "date": {"type": "string", "description": "Optional YYYY-MM-DD (defaults to today UTC)."},
                "actor": {"type": "string", "enum": ACTOR_ENUM},
            },
            "required": ["raw_observation"],
            "additionalProperties": False,
        },
    },
    {
        "name": "vos_log_buyer_signal",
        "description": "Update an existing buyer (by entity_id) or upsert a buyer (by name) with outreach stage, pain quote, budget signal, and Mom-Test boolean proofs, logging an auditable agent_runs trace.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "entity_id": {"type": "string", "description": "Existing buyer entity ID (optional if creating by name)."},
                "name": {"type": "string", "description": "Buyer company/person name (required when creating a new buyer)."},
                "idea_id": {"type": "string", "description": "Optional idea ID to link this buyer to."},
                "status": {"type": "string", "description": "Buyer stage (e.g. Not Sent, Outreach Sent, Replied, Call Done, Pain Confirmed, Spec & Price Confirmed, Pilot / LOI)."},
                "pain_quote": {"type": "string"},
                "budget_signal": {"type": "number", "minimum": 0},
                "past_behavior": {"type": "boolean"},
                "spend_confirmed": {"type": "boolean"},
                "concrete_commitment": {"type": "boolean"},
                "notes": {"type": "string"},
                "actor": {"type": "string", "enum": ACTOR_ENUM},
            },
            "additionalProperties": False,
        },
    },
    {
        "name": "vos_get_agent_runs",
        "description": "Return recent append-only cross-agent actions from agent_runs.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "limit": {"type": "integer", "minimum": 1, "maximum": 500, "default": 50},
                "actor": {"type": "string", "enum": ACTOR_ENUM},
                "action": {"type": "string"},
            },
            "additionalProperties": False,
        },
    },
]


class VentureOSBridge:
    def __init__(self, base_url: str = DEFAULT_BASE_URL, default_actor: str = "gemini", use_http: bool = True) -> None:
        self.base_url = base_url.rstrip("/")
        self.default_actor = db.normalize_actor(default_actor, default="gemini")
        self.use_http = use_http

    def _http_json(
        self,
        method: str,
        path: str,
        body: dict[str, Any] | None = None,
        actor: str | None = None,
    ) -> dict[str, Any] | None:
        if not self.use_http:
            return None
        url = self.base_url + path
        headers = {"Accept": "application/json"}
        if actor:
            headers["X-Venture-Actor"] = actor
        data = None
        if body is not None:
            headers["Content-Type"] = "application/json"
            data = json.dumps(body, ensure_ascii=False).encode("utf-8")
        req = urllib.request.Request(url, data=data, method=method, headers=headers)
        try:
            with NO_PROXY_OPENER.open(req, timeout=10.0) as resp:
                return json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as exc:
            raw = exc.read().decode("utf-8", errors="replace")
            code = exc.code
            exc.close()
            try:
                err_obj = json.loads(raw)
                msg = err_obj.get("error") or raw
            except Exception:
                msg = raw or str(exc)
            raise ValueError(f"HTTP {code}: {msg}") from None
        except (urllib.error.URLError, ConnectionError, TimeoutError, OSError):
            return None

    def _load_state(self) -> dict[str, Any]:
        res = self._http_json("GET", "/api/state")
        if isinstance(res, dict) and isinstance(res.get("state"), dict):
            return res["state"]
        return db.read_state_readonly()

    def vos_get_capabilities(self, _args: dict[str, Any]) -> dict[str, Any]:
        res = self._http_json("GET", "/api/capabilities")
        if isinstance(res, dict) and res.get("ok"):
            return res
        hyg_path = APP_DIR / "data" / "hygiene_report.json"
        hyg_summary: dict[str, Any] = {
            "available": False,
            "endpoint": "/api/hygiene/report",
            "path": "data/hygiene_report.json",
        }
        if hyg_path.is_file():
            try:
                raw = json.loads(hyg_path.read_text(encoding="utf-8"))
                wedges = raw.get("wedgeChampions") or (raw.get("wedgeDiscovery") or {}).get("wedges") or []
                suspects = raw.get("knockoutSuspects") or []
                near_dups = raw.get("nearDuplicates") or (raw.get("wedgeDiscovery") or {}).get("nearDuplicates") or []
                corrs = raw.get("correlatedPairs") or (raw.get("wedgeDiscovery") or {}).get("correlatedPairs") or []
                hyg_summary = {
                    "available": True,
                    "endpoint": "/api/hygiene/report",
                    "path": "data/hygiene_report.json",
                    "generatedAt": raw.get("generatedAt"),
                    "wedgesCount": len(wedges),
                    "correlatedPairsCount": len(corrs),
                    "suspectsCount": len(suspects),
                    "nearDuplicatesCount": len(near_dups),
                }
            except Exception:
                pass
        return {
            "ok": True,
            "capabilities": meta_loader.load_capabilities(),
            "stats": db.get_stats(),
            "hygieneReport": hyg_summary,
            "source": "sqlite_fallback",
        }

    def vos_query_ideas(self, args: dict[str, Any]) -> dict[str, Any]:
        state = self._load_state()
        meta = meta_loader.load_meta_bundle()
        profile = state.get("profile") or meta_loader.get_default_profile(meta)
        buyers = state.get("buyers") or []
        exps = state.get("experiments") or []

        lim_filter = str(args.get("limit_status") or "").strip().upper()
        rev_filter = str(args.get("review_status") or "").strip().lower()
        min_raw = args.get("min_raw_score")
        min_raw_val = float(min_raw) if min_raw is not None else None
        q = str(args.get("search") or "").strip().lower()
        limit = max(1, min(200, int(args.get("limit") or 25)))

        matched: list[dict[str, Any]] = []
        for c in state.get("candidates") or []:
            if rev_filter and str(c.get("reviewStatus") or "inbox").lower() != rev_filter:
                continue
            if q:
                hay = " ".join([
                    str(c.get("id") or ""),
                    str(c.get("name") or ""),
                    str(c.get("whatItIs") or ""),
                    str(c.get("buyer") or ""),
                    str(c.get("track") or ""),
                    str(c.get("semanticCluster") or ""),
                    " ".join(str(t) for t in (c.get("tags") or [])),
                ]).lower()
                if q not in hay:
                    continue
            ev = meta_loader.evaluate_candidate(c, profile=profile, meta=meta, buyers=buyers, experiments=exps)
            if lim_filter and ev.get("limitStatus") != lim_filter:
                continue
            raw_score = int(ev.get("rawScore") or 0)
            if min_raw_val is not None and raw_score < min_raw_val:
                continue
            ue = ev.get("unitEcon") or {}
            econ = c.get("econ") or {}
            matched.append({
                "id": c["id"],
                "name": c.get("name", ""),
                "track": c.get("track", ""),
                "limitStatus": ev.get("limitStatus"),
                "limitReasons": ev.get("limitReasons") or [],
                "reviewStatus": c.get("reviewStatus", "inbox"),
                "rawScore": raw_score,
                "effectiveScore": ev.get("effectiveScore"),
                "evidenceTier": (ev.get("evidence") or {}).get("code", "L0"),
                "dataProvenance": c.get("dataProvenance", "ai_ballpark"),
                "deskPriceVerified": bool(c.get("deskPriceVerified")),
                "sellPrice": econ.get("sellPrice", 0),
                "capex": econ.get("capex", 0),
                "grossMarginPct": ue.get("grossMarginPct", 0),
                "semanticCluster": c.get("semanticCluster", ""),
            })

        matched.sort(key=lambda x: (-x["rawScore"], x["name"]))
        return {
            "ok": True,
            "totalMatched": len(matched),
            "returned": min(limit, len(matched)),
            "ideas": matched[:limit],
        }

    def vos_get_idea_dossier(self, args: dict[str, Any]) -> dict[str, Any]:
        idea_id = str(args.get("idea_id") or "").strip()
        if not idea_id:
            raise ValueError("idea_id is required")
        state = self._load_state()
        cand = next((c for c in (state.get("candidates") or []) if c.get("id") == idea_id), None)
        if cand is None:
            raise ValueError(f"Idea not found: {idea_id}")
        meta = meta_loader.load_meta_bundle()
        profile = state.get("profile") or meta_loader.get_default_profile(meta)
        buyers = state.get("buyers") or []
        exps = state.get("experiments") or []
        ev = meta_loader.evaluate_candidate(cand, profile=profile, meta=meta, buyers=buyers, experiments=exps)
        breakdown = meta_loader.compute_expense_breakdown(cand, profile=profile, meta=meta)

        ent_by_id = {e["id"]: e for e in (state.get("entities") or []) if isinstance(e, dict) and e.get("id")}
        linked = []
        for lk in cand.get("linkedEntities") or []:
            ent = ent_by_id.get(lk.get("entityId"), {})
            linked.append({
                "entityId": lk.get("entityId"),
                "name": ent.get("name", ""),
                "role": ent.get("role", ""),
                "relation": lk.get("relation", ""),
                "status": ent.get("status", ""),
                "sequenceStep": lk.get("sequenceStep", 1),
                "roleNote": lk.get("roleNote", ""),
            })
        notes = [n for n in (state.get("ideaNotes") or []) if n.get("ideaId") == idea_id]

        return {
            "ok": True,
            "idea": {
                "id": cand["id"],
                "name": cand.get("name", ""),
                "ideaKind": cand.get("ideaKind", "product"),
                "track": cand.get("track", ""),
                "reviewStatus": cand.get("reviewStatus", "inbox"),
                "parametricCell": cand.get("parametricCell", ""),
                "timeToCash": cand.get("timeToCash", ""),
                "dataProvenance": cand.get("dataProvenance", "ai_ballpark"),
                "deskPriceVerified": bool(cand.get("deskPriceVerified")),
                "whatItIs": cand.get("whatItIs", ""),
                "buyer": cand.get("buyer", ""),
                "competitors": cand.get("competitors", ""),
                "demandSupply": cand.get("demandSupply", ""),
                "blackbox": cand.get("blackbox", ""),
                "moat": cand.get("moat", ""),
                "sra": cand.get("sra", ""),
                "riskCatch": cand.get("riskCatch", ""),
                "sources": cand.get("sources") or [],
                "knockouts": cand.get("knockouts") or {},
                "flags": cand.get("flags") or {},
                "scores": cand.get("scores") or {},
                "econ": cand.get("econ") or {},
                "dossier": cand.get("dossier") or {},
                "tags": cand.get("tags") or [],
                "semanticCluster": cand.get("semanticCluster", ""),
            },
            "evaluation": ev,
            "expenseBreakdown": breakdown,
            "linkedEntities": linked,
            "auditNotes": notes,
        }

    def vos_log_belief_update(self, args: dict[str, Any]) -> dict[str, Any]:
        actor = db.normalize_actor(args.get("actor") or self.default_actor, default=self.default_actor, strict=True)
        payload = {
            "date": args.get("date") or "",
            "source_type": args.get("source_type") or "field_surprise",
            "raw_observation": args.get("raw_observation") or "",
            "challenged_assumption": args.get("challenged_assumption") or "",
            "rule_change_proposed": args.get("rule_change_proposed") or "",
            "linked_idea_id": args.get("linked_idea_id") or "",
            "actor": actor,
        }
        res = self._http_json("POST", "/api/belief-updates", body=payload, actor=actor)
        if isinstance(res, dict) and res.get("ok"):
            return res
        saved = db.add_belief_update(payload)
        run_rec = db.record_agent_run(
            actor=actor,
            action="belief_update",
            dry_run=False,
            affected_count=1,
            summary=f"[{saved['sourceType']}] {saved['rawObservation'][:120]}",
            details={"beliefId": saved["id"], "sourceType": saved["sourceType"], "linkedIdeaId": saved["linkedIdeaId"]},
        )
        return {"ok": True, "beliefUpdate": saved, "agentRun": run_rec}

    def vos_log_buyer_signal(self, args: dict[str, Any]) -> dict[str, Any]:
        actor = db.normalize_actor(args.get("actor") or self.default_actor, default=self.default_actor, strict=True)
        eid = str(args.get("entity_id") or "").strip()
        name = str(args.get("name") or "").strip()
        idea_id = str(args.get("idea_id") or "").strip()
        if not eid and not name:
            raise ValueError("Provide entity_id (existing buyer) or name (new/upserted buyer)")

        existing: dict[str, Any] = {}
        if eid:
            state = self._load_state()
            existing = next((e for e in (state.get("entities") or []) if e.get("id") == eid), {})

        mom_existing = existing.get("momTest") if isinstance(existing.get("momTest"), dict) else {}
        mom_test = {
            "pastBehavior": bool(args["past_behavior"]) if "past_behavior" in args else bool(mom_existing.get("pastBehavior", False)),
            "spendConfirmed": bool(args["spend_confirmed"]) if "spend_confirmed" in args else bool(mom_existing.get("spendConfirmed", False)),
            "concreteCommitment": bool(args["concrete_commitment"]) if "concrete_commitment" in args else bool(mom_existing.get("concreteCommitment", False)),
        }
        mom_score = sum(1 for v in mom_test.values() if v)

        linked_ids = list(existing.get("linkedIdeaIds") or [])
        if idea_id and idea_id not in linked_ids:
            linked_ids.append(idea_id)

        b_sig = args.get("budget_signal")
        if b_sig is None:
            b_sig = existing.get("budgetSignal", 0)

        ent_payload: dict[str, Any] = {
            **existing,
            "name": name or existing.get("name") or eid,
            "role": existing.get("role") if existing.get("role") in ("Buyer", "Integrator") else "Buyer",
            "status": str(args.get("status") or existing.get("status") or "Replied"),
            "painQuote": str(args["pain_quote"]) if "pain_quote" in args else str(existing.get("painQuote") or ""),
            "budgetSignal": float(b_sig or 0),
            "momTest": mom_test,
            "notes": str(args["notes"]) if "notes" in args else str(existing.get("notes") or ""),
            "linkedIdeaIds": linked_ids,
            "actor": actor,
        }
        if eid:
            ent_payload["id"] = eid

        if eid:
            res = self._http_json("PUT", f"/api/entities/{urllib.parse.quote(eid, safe='')}", body=ent_payload, actor=actor)
        else:
            res = self._http_json("POST", "/api/entities", body=ent_payload, actor=actor)

        if isinstance(res, dict) and res.get("ok"):
            return {
                "ok": True,
                "entity": res["entity"],
                "momTestScore": mom_score,
                "momTestVerified": mom_score >= 2,
                "actor": actor,
            }

        saved = db.upsert_entity(ent_payload)
        run_rec = db.record_agent_run(
            actor=actor,
            action="buyer_signal",
            dry_run=False,
            affected_count=1,
            summary=f"Buyer signal on '{saved['name']}' (status={saved['status']}, momTest={mom_score}/3).",
            details={"entityId": saved["id"], "ideaId": idea_id, "status": saved["status"], "momTest": mom_test},
        )
        return {
            "ok": True,
            "entity": saved,
            "momTestScore": mom_score,
            "momTestVerified": mom_score >= 2,
            "agentRun": run_rec,
        }

    def vos_get_agent_runs(self, args: dict[str, Any]) -> dict[str, Any]:
        limit = max(1, min(500, int(args.get("limit") or 50)))
        actor = str(args.get("actor") or "").strip() or None
        action = str(args.get("action") or "").strip() or None
        params: dict[str, Any] = {"limit": limit}
        if actor:
            params["actor"] = actor
        if action:
            params["action"] = action
        qs = urllib.parse.urlencode(params)
        res = self._http_json("GET", f"/api/agent-runs?{qs}")
        if isinstance(res, dict) and res.get("ok"):
            return res
        runs = db.list_agent_runs(limit=limit, actor=actor, action=action)
        return {"ok": True, "agentRuns": runs, "count": len(runs)}

    def dispatch_tool(self, name: str, arguments: dict[str, Any]) -> dict[str, Any]:
        handlers = {
            "vos_get_capabilities": self.vos_get_capabilities,
            "vos_query_ideas": self.vos_query_ideas,
            "vos_get_idea_dossier": self.vos_get_idea_dossier,
            "vos_log_belief_update": self.vos_log_belief_update,
            "vos_log_buyer_signal": self.vos_log_buyer_signal,
            "vos_get_agent_runs": self.vos_get_agent_runs,
        }
        fn = handlers.get(name)
        if fn is None:
            raise KeyError(f"Unknown MCP tool: {name}")
        return fn(arguments if isinstance(arguments, dict) else {})


def handle_rpc_message(msg: dict[str, Any], bridge: VentureOSBridge) -> dict[str, Any] | None:
    method = str(msg.get("method") or "")
    req_id = msg.get("id")
    params = msg.get("params") if isinstance(msg.get("params"), dict) else {}

    if req_id is None and method.startswith("notifications/"):
        return None

    if method == "initialize":
        return {
            "jsonrpc": "2.0",
            "id": req_id,
            "result": {
                "protocolVersion": PROTOCOL_VERSION,
                "capabilities": {"tools": {}},
                "serverInfo": {"name": "aibo-mcp", "version": "1.0.0"},
            },
        }

    if method == "ping":
        return {"jsonrpc": "2.0", "id": req_id, "result": {}}

    if method == "tools/list":
        return {"jsonrpc": "2.0", "id": req_id, "result": {"tools": TOOLS}}

    if method == "tools/call":
        tool_name = str(params.get("name") or "")
        tool_args = params.get("arguments") if isinstance(params.get("arguments"), dict) else {}
        try:
            result_obj = bridge.dispatch_tool(tool_name, tool_args)
            return {
                "jsonrpc": "2.0",
                "id": req_id,
                "result": {
                    "content": [{"type": "text", "text": json.dumps(result_obj, ensure_ascii=False)}],
                    "structuredContent": result_obj,
                    "isError": False,
                },
            }
        except KeyError as exc:
            return {"jsonrpc": "2.0", "id": req_id, "error": {"code": -32601, "message": str(exc)}}
        except Exception as exc:
            return {
                "jsonrpc": "2.0",
                "id": req_id,
                "result": {
                    "content": [{"type": "text", "text": json.dumps({"ok": False, "error": str(exc)})}],
                    "isError": True,
                },
            }

    return {"jsonrpc": "2.0", "id": req_id, "error": {"code": -32601, "message": f"Method not found: {method}"}}


def _read_stdio_message(stream: Any) -> tuple[dict[str, Any] | None, str]:
    while True:
        line = stream.readline()
        if not line:
            return None, "ndjson"
        text = line.decode("utf-8", errors="replace").strip() if isinstance(line, bytes) else line.strip()
        if not text:
            continue
        if text.lower().startswith("content-length:"):
            length = int(text.split(":", 1)[1].strip())
            while True:
                hdr = stream.readline()
                if not hdr or hdr.strip() == b"" or hdr.strip() == "":
                    break
            body = stream.read(length)
            if isinstance(body, bytes):
                body = body.decode("utf-8", errors="replace")
            return json.loads(body), "lsp"
        return json.loads(text), "ndjson"


def _write_stdio_message(stream: Any, payload: dict[str, Any], mode: str) -> None:
    raw = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    if mode == "lsp":
        header = f"Content-Length: {len(raw)}\r\n\r\n".encode("ascii")
        stream.write(header + raw)
    else:
        stream.write(raw + b"\n")
    stream.flush()


def run_self_test(base_url: str, actor: str) -> int:
    """Verify JSON-RPC handshake, tools/list, and all 6 tools on isolated temp DB (works on 0-idea blank DB)."""
    db.init_db()
    bridge = VentureOSBridge(base_url=base_url, default_actor=actor, use_http=True)

    init_resp = handle_rpc_message({"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {}}, bridge)
    assert init_resp and init_resp["result"]["serverInfo"]["name"] == "aibo-mcp"

    list_resp = handle_rpc_message({"jsonrpc": "2.0", "id": 2, "method": "tools/list"}, bridge)
    tool_names = [t["name"] for t in list_resp["result"]["tools"]]
    expected = [
        "vos_get_capabilities",
        "vos_query_ideas",
        "vos_get_idea_dossier",
        "vos_log_belief_update",
        "vos_log_buyer_signal",
        "vos_get_agent_runs",
    ]
    assert tool_names == expected, f"Tool mismatch: {tool_names} != {expected}"

    cap_resp = handle_rpc_message(
        {"jsonrpc": "2.0", "id": 3, "method": "tools/call", "params": {"name": "vos_get_capabilities", "arguments": {}}},
        bridge,
    )
    cap_data = cap_resp["result"]["structuredContent"]
    assert cap_data["ok"] is True and "participantRoleMatrix" in cap_data["capabilities"]

    with tempfile.TemporaryDirectory() as tmpdir:
        tmp_path = Path(tmpdir)
        tmp_db = tmp_path / "aibo.db"
        shutil.copy2(db.DB_PATH, tmp_db)
        orig = (db.DATA_DIR, db.DB_PATH, db.SNAPSHOT_PATH, db.BACKUPS_DIR)
        try:
            db.DATA_DIR = tmp_path
            db.DB_PATH = tmp_db
            db.SNAPSHOT_PATH = tmp_path / "aibo_snapshot.json"
            db.BACKUPS_DIR = tmp_path / "backups"
            iso_bridge = VentureOSBridge(base_url=base_url, default_actor="gemini", use_http=False)

            sample_id = "cand-mcp-self-test-widget"
            db.upsert_idea(
                {
                    "id": sample_id,
                    "name": "Self-Test B2B Telemetry Adapter for Modular Labs",
                    "track": "Connected Hardware & IoT",
                    "ideaKind": "product",
                    "whatItIs": "Modular USB-C telemetry adapter for testing lab equipment benches.",
                    "buyer": "Hardware QA lab managers",
                    "knockouts": {"k1": True, "k2": True, "k3": True, "k4": True, "k5": True},
                    "scores": {
                        "bleedingBudget": 16,
                        "speedToCash": 12,
                        "channelReach": 11,
                        "unitEcon": 8,
                        "blackBoxPurity": 8,
                        "gate0SpeedCost": 8,
                        "ipPilotFit": 4,
                        "softwareAiMoat": 8,
                        "volumeSafety": 4,
                    },
                    "econ": {
                        "sellPrice": 900,
                        "landedBom": 200,
                        "outsourcedMfg": 80,
                        "pkgShip": 40,
                        "capex": 1200,
                        "initialInventory": 800,
                        "targetMonthlyUnits": 12,
                    },
                },
                prepend=True,
            )

            q_resp = handle_rpc_message(
                {
                    "jsonrpc": "2.0",
                    "id": 4,
                    "method": "tools/call",
                    "params": {"name": "vos_query_ideas", "arguments": {"limit_status": "IN_LIMITS", "min_raw_score": 50, "limit": 5}},
                },
                iso_bridge,
            )
            q_data = q_resp["result"]["structuredContent"]
            assert q_data["ok"] is True and q_data["returned"] >= 1

            dos_resp = handle_rpc_message(
                {
                    "jsonrpc": "2.0",
                    "id": 5,
                    "method": "tools/call",
                    "params": {"name": "vos_get_idea_dossier", "arguments": {"idea_id": sample_id}},
                },
                iso_bridge,
            )
            dos_data = dos_resp["result"]["structuredContent"]
            assert dos_data["ok"] is True and dos_data["idea"]["id"] == sample_id

            b_resp = handle_rpc_message(
                {
                    "jsonrpc": "2.0",
                    "id": 6,
                    "method": "tools/call",
                    "params": {
                        "name": "vos_log_belief_update",
                        "arguments": {
                            "source_type": "buyer_call",
                            "raw_observation": "Self-test buyer observation",
                            "challenged_assumption": "Assumed 60-day payment terms",
                            "rule_change_proposed": "Require 50% deposit PO",
                            "linked_idea_id": sample_id,
                            "actor": "gemini",
                        },
                    },
                },
                iso_bridge,
            )
            b_data = b_resp["result"]["structuredContent"]
            assert b_data["ok"] is True and b_data["agentRun"]["actor"] == "gemini"

            sig_resp = handle_rpc_message(
                {
                    "jsonrpc": "2.0",
                    "id": 7,
                    "method": "tools/call",
                    "params": {
                        "name": "vos_log_buyer_signal",
                        "arguments": {
                            "name": "Example Lab QA Partner LLC",
                            "idea_id": sample_id,
                            "status": "Pain Confirmed",
                            "pain_quote": "Spending 6 hours/week logging bench runs manually",
                            "budget_signal": 2500,
                            "past_behavior": True,
                            "spend_confirmed": True,
                            "concrete_commitment": False,
                            "actor": "gemini",
                        },
                    },
                },
                iso_bridge,
            )
            sig_data = sig_resp["result"]["structuredContent"]
            assert sig_data["ok"] is True and sig_data["momTestVerified"] is True
            assert sig_data["agentRun"]["action"] == "buyer_signal"

            iso_runs = iso_bridge.vos_get_agent_runs({"limit": 10})
            assert iso_runs["count"] >= 2
        finally:
            db.DATA_DIR, db.DB_PATH, db.SNAPSHOT_PATH, db.BACKUPS_DIR = orig

    summary = {
        "ok": True,
        "protocolVersion": PROTOCOL_VERSION,
        "toolsVerified": tool_names,
        "isolatedToolsCheck": "passed",
    }
    print(json.dumps(summary, ensure_ascii=False, indent=2))
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Aibo Stdio JSON-RPC 2.0 MCP Server (stdlib only).")
    parser.add_argument("--base-url", default=DEFAULT_BASE_URL, help=f"HTTP server base URL (default: {DEFAULT_BASE_URL}).")
    parser.add_argument("--actor", default="gemini", help="Default actor for agent_runs traceability (default: gemini).")
    parser.add_argument("--self-test", action="store_true", help="Run JSON-RPC + 6-tool self-test (zero live DB mutation) and exit.")
    args = parser.parse_args(argv)

    if args.self_test:
        return run_self_test(args.base_url, args.actor)

    bridge = VentureOSBridge(base_url=args.base_url, default_actor=args.actor, use_http=True)
    in_stream = sys.stdin.buffer
    out_stream = sys.stdout.buffer

    while True:
        try:
            msg, mode = _read_stdio_message(in_stream)
        except Exception as exc:
            err_resp = {"jsonrpc": "2.0", "id": None, "error": {"code": -32700, "message": f"Parse error: {exc}"}}
            _write_stdio_message(out_stream, err_resp, "ndjson")
            continue
        if msg is None:
            break
        resp = handle_rpc_message(msg, bridge)
        if resp is not None:
            _write_stdio_message(out_stream, resp, mode)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
