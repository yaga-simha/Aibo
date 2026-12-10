#!/usr/bin/env python3
"""
Exhaustive & limit-pushing test suite for Phase 4 of Aibo:
  P1. Portfolio-Wide Node Shock & Blast-Radius Simulator ("Circuit Chaos Mode"):
      - 5-level deep sub-idea diamond DAG cascading across 10+ downstream ideas
      - Exact unmitigated vs. Swap Pool mitigated monthly revenue-at-risk & blastRadiusScore
      - cost_spike (incl. unpriced/inferred circuits & 0-cost nodes) and latency_shock
      - Read-only POST /api/resources/shock-simulate & atomic POST /api/resources/shock-apply-failover (incl. rollback)
  P2. Multi-Idea Capital & Founder-Bandwidth Portfolio Sequencer ("Compounding Launch Planner"):
      - 20 competing ideas with overlapping sub-idea prerequisites, 15h/wk cap, $5,000 capital ceiling,
        shared bench CapEx avoidance, Wave 1 surplus reinvestment unlocking Wave 2/3
      - DAG ordering, includeIdeaIds subset, deterministic exclusion reasons
        (hours_cap | capital_cap | unclosed_circuit | cycle_blocked), GET/POST /api/portfolio/sequence-plan
  P3. Modeled-vs.-Actual Circuit Calibration & Drift Telemetry:
      - Zero-cost hops (no divide-by-zero), +300% overrun alerts, negative drift (faster_cheaper)
      - Partial updates without clobbering, upsert_stage_assignment preservation, snapshot roundtrip
      - Reconciliation with ledger & belief_updates (vendor_rfq / buyer_call)
  P4. Declarative Circuit Blueprint Templates, Portable Circuit Pack Export/Import,
      Local Gemma Circuit Auditor & 32 MCP Tools + Concurrent WAL Stress.
"""

from __future__ import annotations

import http.server
import json
import math
import os
import socketserver
import sys
import tempfile
import threading
import unittest
from pathlib import Path
from typing import Any
from urllib.error import HTTPError
from urllib.request import ProxyHandler, Request, build_opener

ROOT_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT_DIR))
sys.path.insert(0, str(ROOT_DIR / "scripts"))

import db  # noqa: E402
import domain_service  # noqa: E402
import local_hygiene  # noqa: E402
import meta_loader  # noqa: E402
import research_queue  # noqa: E402
import server  # noqa: E402
from scripts import aibo_mcp  # noqa: E402

NO_PROXY_OPENER = build_opener(ProxyHandler({}))


def _norm_vec(v: list[float]) -> list[float]:
    n = math.sqrt(sum(x * x for x in v))
    return [x / n for x in v] if n > 0 else v


class _MockOllamaHandler(http.server.BaseHTTPRequestHandler):
    def log_message(self, format: str, *args: Any) -> None:
        return

    def _send_json(self, obj: Any, status: int = 200) -> None:
        raw = json.dumps(obj).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def do_GET(self) -> None:
        if self.path == "/api/tags":
            self._send_json({"models": [{"name": "embeddinggemma:latest"}, {"name": "gemma4:e4b"}]})
            return
        self._send_json({"error": "not found"}, status=404)

    def do_POST(self) -> None:
        length = int(self.headers.get("Content-Length") or 0)
        body = json.loads(self.rfile.read(length).decode("utf-8")) if length > 0 else {}
        if self.path == "/api/embed":
            inputs = body.get("input") or []
            if isinstance(inputs, str):
                inputs = [inputs]
            vecs: list[list[float]] = []
            for text in inputs:
                t = str(text).lower()
                if "telemetry" in t or "compliance" in t:
                    vecs.append(_norm_vec([0.95, 0.25, 0.05, 0.0]))
                else:
                    vecs.append(_norm_vec([0.1, 0.2, 0.9, 0.2]))
            self._send_json({"embeddings": vecs})
            return
        if self.path == "/api/chat":
            self._send_json({"message": {"role": "assistant", "content": json.dumps({"suspects": []})}})
            return
        self._send_json({"error": "not found"}, status=404)


class _ReusableMockOllama(socketserver.ThreadingMixIn, http.server.HTTPServer):
    allow_reuse_address = True
    daemon_threads = True


class Phase4ChaosSequencerCalibrationTests(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.tmp_path = Path(self._tmp.name)
        self._orig_db = (db.DATA_DIR, db.DB_PATH, db.SNAPSHOT_PATH, db.BACKUPS_DIR)
        self._orig_outbox = research_queue.OUTBOX_DIR
        self._orig_token = os.environ.get("AIBO_MCP_TOKEN")
        self._orig_hyg_srv = server.HYGIENE_REPORT_PATH
        self._orig_hyg_cli = local_hygiene.DEFAULT_REPORT_PATH

        db.DATA_DIR = self.tmp_path / "data"
        db.DB_PATH = db.DATA_DIR / "aibo.db"
        db.SNAPSHOT_PATH = db.DATA_DIR / "aibo_snapshot.json"
        db.BACKUPS_DIR = db.DATA_DIR / "backups"
        research_queue.OUTBOX_DIR = self.tmp_path / "outbox"
        server.HYGIENE_REPORT_PATH = self.tmp_path / "hygiene_report.json"
        local_hygiene.DEFAULT_REPORT_PATH = self.tmp_path / "hygiene_report.json"
        os.environ["AIBO_MCP_TOKEN"] = "test-phase4-mcp-token"

        db.reset_init_cache()
        db.reset_to_seed()

    def tearDown(self) -> None:
        db.DATA_DIR, db.DB_PATH, db.SNAPSHOT_PATH, db.BACKUPS_DIR = self._orig_db
        research_queue.OUTBOX_DIR = self._orig_outbox
        server.HYGIENE_REPORT_PATH = self._orig_hyg_srv
        local_hygiene.DEFAULT_REPORT_PATH = self._orig_hyg_cli
        if self._orig_token is None:
            os.environ.pop("AIBO_MCP_TOKEN", None)
        else:
            os.environ["AIBO_MCP_TOKEN"] = self._orig_token
        db.reset_init_cache()
        server.SERVER_CACHE.invalidate_all(reason="phase4_test_teardown")
        self._tmp.cleanup()

    def _start_server(self) -> tuple[http.server.ThreadingHTTPServer, int]:
        httpd = http.server.ThreadingHTTPServer(("127.0.0.1", 0), server.AiboHTTPHandler)
        port = httpd.server_address[1]
        t = threading.Thread(target=httpd.serve_forever, daemon=True)
        t.start()
        return httpd, port

    def _http_raw(
        self,
        port: int,
        method: str,
        path: str,
        raw_body: bytes | None = None,
        headers: dict[str, str] | None = None,
    ) -> tuple[int, dict[str, Any]]:
        req_headers = {"Content-Type": "application/json", "X-Aibo-Actor": "founder"}
        if headers:
            req_headers.update(headers)
        req = Request(f"http://127.0.0.1:{port}{path}", data=raw_body, headers=req_headers, method=method)
        try:
            with NO_PROXY_OPENER.open(req, timeout=15) as resp:
                return resp.status, json.loads(resp.read().decode("utf-8"))
        except HTTPError as err:
            raw = err.read().decode("utf-8", errors="replace")
            err.close()
            try:
                return err.code, json.loads(raw)
            except json.JSONDecodeError:
                return err.code, {"ok": False, "error": raw}

    def _http_json(
        self,
        port: int,
        method: str,
        path: str,
        body: dict[str, Any] | None = None,
        headers: dict[str, str] | None = None,
    ) -> tuple[int, dict[str, Any]]:
        data = json.dumps(body).encode("utf-8") if body is not None else None
        return self._http_raw(port, method, path, raw_body=data, headers=headers)

    # -----------------------------------------------------------------------
    # P1: Recursive 5-Level Diamond DAG Blast Radius + Swap Failover + Rollback
    # -----------------------------------------------------------------------
    def test_01_p1_recursive_5level_diamond_blast_radius_and_atomic_failover(self) -> None:
        state = db.read_state_readonly()
        state["selfGraph"] = {
            "id": "default",
            "capitalCeiling": 40000,
            "weeklyHoursAvailable": 30,
            "paybackHorizonDays": 60,
            "runwayMonths": 12,
        }
        state["entities"] = [
            {"id": "ent-root-cnc", "name": "Primary CNC Foundry", "role": "Vendor", "leadTimeDays": 6, "minUnitPrice": 40},
            {"id": "ent-backup-cnc", "name": "Backup Rapid CNC", "role": "Vendor", "leadTimeDays": 4, "minUnitPrice": 45},
            {"id": "ent-zero-host", "name": "Zero-Cost Sandbox Host", "role": "Service Provider", "leadTimeDays": 2, "minUnitPrice": 0},
            {"id": "ent-buyer-oem", "name": "Industrial OEM Buyer", "role": "Buyer", "leadTimeDays": 1, "minUnitPrice": 0},
        ]
        state["resources"] = [
            {"id": "res-sensor-ic", "name": "Telemetry ADC Chip", "category": "component", "resourceDomain": "physical", "unitCost": 15, "isStandalone": True},
        ]
        state["equivalenceClasses"] = [
            {
                "id": "eq-cnc-pool",
                "name": "CNC Machining Failover Pool",
                "domainKind": "provider",
                "switchingCost": "low",
                "members": [
                    {"memberType": "entity", "memberId": "ent-root-cnc", "rankOrder": 1},
                    {"memberType": "entity", "memberId": "ent-backup-cnc", "rankOrder": 2},
                ],
            }
        ]

        # 5-level diamond DAG cascading across 11 downstream ideas (12 active ideas total)
        def _mk_idea(iid: str, title: str, sell: float, units: float = 10, bom: float = 20, capex: float = 300) -> dict[str, Any]:
            return {
                "id": iid,
                "name": title,
                "track": "Connected Hardware & IoT",
                "oppStatus": "validating",
                "timeToCash": "10 days",
                "econ": {"sellPrice": sell, "landedBom": bom, "scrapPct": 0, "capex": capex, "targetMonthlyUnits": units},
            }

        cands = [
            _mk_idea("idea-l5-core", "L5 Core Module", 200, units=10, bom=20, capex=400),
            _mk_idea("idea-l4-a", "L4 Diamond Branch A", 350, units=10, bom=20, capex=300),
            _mk_idea("idea-l4-b", "L4 Diamond Branch B", 380, units=10, bom=20, capex=300),
            _mk_idea("idea-l3-hub", "L3 Diamond Merge Hub", 600, units=10, bom=25, capex=300),
            _mk_idea("idea-l3-side", "L3 Side Vertical", 500, units=10, bom=20, capex=250),
            _mk_idea("idea-l2-a", "L2 Regional Pack A", 800, units=10, bom=30, capex=250),
            _mk_idea("idea-l2-b", "L2 Regional Pack B", 820, units=10, bom=30, capex=250),
            _mk_idea("idea-l1-a", "L1 Top Enterprise A", 1200, units=10, bom=40, capex=300),
            _mk_idea("idea-l1-b", "L1 Top Enterprise B", 1300, units=10, bom=40, capex=300),
            _mk_idea("idea-l1-c", "L1 Top Enterprise C", 1100, units=10, bom=40, capex=300),
            _mk_idea("idea-l1-d", "L1 Top Enterprise D", 1050, units=10, bom=40, capex=300),
            _mk_idea("idea-l1-e", "L1 Top Enterprise E", 1150, units=10, bom=40, capex=300),
            {
                **_mk_idea("idea-killed-ref", "Killed Idea Using CNC", 9999, units=10),
                "oppStatus": "killed",
                "killReason": "Archived",
            },
        ]
        cands[0]["outputUnitCost"] = 45  # L5 outputs $45/u

        sas: list[dict[str, Any]] = [
            # L5 uses primary CNC (with failover pool) + buyer (sole supplier so offline trips entire 12-idea DAG)
            {"id": "sa-l5-cnc", "ideaId": "idea-l5-core", "stage": "sourcing", "assigneeType": "entity", "assigneeId": "ent-root-cnc", "equivalenceClassId": "eq-cnc-pool", "sequenceStep": 1},
            {"id": "sa-l5-buy", "ideaId": "idea-l5-core", "stage": "distribution", "assigneeType": "entity", "assigneeId": "ent-buyer-oem", "sequenceStep": 2},
            # L4 diamond from L5 (sa-l4a-zero tests 0-cost inferred cost_spike on a non-supply support slot)
            {"id": "sa-l4a-sub", "ideaId": "idea-l4-a", "stage": "build", "assigneeType": "idea", "assigneeId": "idea-l5-core", "sequenceStep": 1},
            {"id": "sa-l4a-res", "ideaId": "idea-l4-a", "stage": "sourcing", "assigneeType": "resource", "assigneeId": "res-sensor-ic", "sequenceStep": 2},
            {"id": "sa-l4a-zero", "ideaId": "idea-l4-a", "stage": "support", "assigneeType": "entity", "assigneeId": "ent-zero-host", "sequenceStep": 3},
            {"id": "sa-l4a-buy", "ideaId": "idea-l4-a", "stage": "distribution", "assigneeType": "entity", "assigneeId": "ent-buyer-oem", "sequenceStep": 4},
            {"id": "sa-l4b-sub", "ideaId": "idea-l4-b", "stage": "build", "assigneeType": "idea", "assigneeId": "idea-l5-core", "sequenceStep": 1},
            {"id": "sa-l4b-buy", "ideaId": "idea-l4-b", "stage": "distribution", "assigneeType": "entity", "assigneeId": "ent-buyer-oem", "sequenceStep": 2},
            # L3 merge diamond (L4a + L4b -> L3-hub) and side branch (L4b -> L3-side)
            {"id": "sa-l3h-a", "ideaId": "idea-l3-hub", "stage": "sourcing", "assigneeType": "idea", "assigneeId": "idea-l4-a", "sequenceStep": 1},
            {"id": "sa-l3h-b", "ideaId": "idea-l3-hub", "stage": "build", "assigneeType": "idea", "assigneeId": "idea-l4-b", "sequenceStep": 2},
            {"id": "sa-l3h-buy", "ideaId": "idea-l3-hub", "stage": "distribution", "assigneeType": "entity", "assigneeId": "ent-buyer-oem", "sequenceStep": 3},
            {"id": "sa-l3s-b", "ideaId": "idea-l3-side", "stage": "build", "assigneeType": "idea", "assigneeId": "idea-l4-b", "sequenceStep": 1},
            {"id": "sa-l3s-buy", "ideaId": "idea-l3-side", "stage": "distribution", "assigneeType": "entity", "assigneeId": "ent-buyer-oem", "sequenceStep": 2},
            # L2 branches
            {"id": "sa-l2a-sub", "ideaId": "idea-l2-a", "stage": "build", "assigneeType": "idea", "assigneeId": "idea-l3-hub", "sequenceStep": 1},
            {"id": "sa-l2a-buy", "ideaId": "idea-l2-a", "stage": "distribution", "assigneeType": "entity", "assigneeId": "ent-buyer-oem", "sequenceStep": 2},
            {"id": "sa-l2b-sub", "ideaId": "idea-l2-b", "stage": "build", "assigneeType": "idea", "assigneeId": "idea-l3-side", "sequenceStep": 1},
            {"id": "sa-l2b-buy", "ideaId": "idea-l2-b", "stage": "distribution", "assigneeType": "entity", "assigneeId": "ent-buyer-oem", "sequenceStep": 2},
            # Killed idea also references ent-root-cnc (must be ignored by blast radius)
            {"id": "sa-kill-1", "ideaId": "idea-killed-ref", "stage": "sourcing", "assigneeType": "entity", "assigneeId": "ent-root-cnc", "sequenceStep": 1},
            {"id": "sa-kill-2", "ideaId": "idea-killed-ref", "stage": "distribution", "assigneeType": "entity", "assigneeId": "ent-buyer-oem", "sequenceStep": 2},
        ]
        for idx, top_id in enumerate(("idea-l1-a", "idea-l1-b", "idea-l1-c", "idea-l1-d", "idea-l1-e")):
            parent_sub = "idea-l2-a" if idx < 3 else "idea-l2-b"
            sas.append({"id": f"sa-{top_id}-sub", "ideaId": top_id, "stage": "build", "assigneeType": "idea", "assigneeId": parent_sub, "sequenceStep": 1})
            sas.append({"id": f"sa-{top_id}-buy", "ideaId": top_id, "stage": "distribution", "assigneeType": "entity", "assigneeId": "ent-buyer-oem", "sequenceStep": 2})

        state["candidates"] = cands
        state["stageAssignments"] = sas
        state["circuitFlows"] = []  # Exercise inferred sequential fallback flows too
        db.save_full_state(state)

        # 1) Root vendor offline WITHOUT auto-failover -> all 12 active ideas tripped
        sim_unmit = domain_service.simulate_node_shock({
            "nodeType": "entity",
            "nodeId": "ent-root-cnc",
            "shockType": "offline",
            "autoFailover": False,
        })
        self.assertTrue(sim_unmit["ok"])
        self.assertEqual(len(sim_unmit["affectedIdeaIds"]), 12)
        self.assertNotIn("idea-killed-ref", sim_unmit["affectedIdeaIds"])
        expected_total_rev = sum(float(c["econ"]["sellPrice"]) * float(c["econ"]["targetMonthlyUnits"]) for c in cands if c["oppStatus"] != "killed")
        self.assertEqual(sim_unmit["unmitigatedMonthlyRevenueAtRiskUsd"], round(expected_total_rev, 2))
        self.assertEqual(sim_unmit["monthlyRevenueAtRiskUsd"], sim_unmit["unmitigatedMonthlyRevenueAtRiskUsd"])
        self.assertEqual(sim_unmit["blastRadiusScore"], 90)
        self.assertEqual(sim_unmit["failoverPlan"], [])
        depths = {row["ideaId"]: row["hopDepth"] for row in sim_unmit["affectedIdeas"]}
        self.assertEqual(depths["idea-l5-core"], 0)
        self.assertEqual(depths["idea-l1-a"], 4)
        self.assertTrue(all(row["mitigationStatus"] == "tripped" for row in sim_unmit["affectedIdeas"]))

        # 2) Root vendor offline WITH auto-failover -> Swap Pool mitigates all 12 ideas cleanly!
        sim_mit = domain_service.simulate_node_shock({
            "nodeType": "entity",
            "nodeId": "ent-root-cnc",
            "shockType": "offline",
            "autoFailover": True,
        })
        self.assertEqual(len(sim_mit["failoverPlan"]), 1)
        self.assertEqual(sim_mit["failoverPlan"][0]["newAssigneeId"], "ent-backup-cnc")
        self.assertEqual(sim_mit["unmitigatedMonthlyRevenueAtRiskUsd"], round(expected_total_rev, 2))
        self.assertEqual(sim_mit["mitigatedMonthlyRevenueAtRiskUsd"], 0)
        self.assertEqual(sim_mit["monthlyRevenueAtRiskUsd"], 0)
        self.assertIn("equivalence_class:eq-cnc-pool", sim_mit["affectedNodeKeys"])
        self.assertIn("idea:idea-l1-e", sim_mit["affectedNodeKeys"])

        # 3) Shock foundational sub-idea directly (offline) -> 12 affected ideas, no failover for idea itself
        sim_sub_off = domain_service.simulate_node_shock({
            "nodeType": "idea",
            "nodeId": "idea-l5-core",
            "shockType": "offline",
            "autoFailover": True,
        })
        self.assertEqual(len(sim_sub_off["affectedIdeaIds"]), 12)
        self.assertEqual(sim_sub_off["mitigatedMonthlyRevenueAtRiskUsd"], round(expected_total_rev, 2))

        # 4) Cost spike on 0-cost inferred node (ent-zero-host) & resource node (res-sensor-ic)
        sim_zero_cs = domain_service.simulate_node_shock({
            "nodeType": "entity",
            "nodeId": "ent-zero-host",
            "shockType": "cost_spike",
            "magnitude": 50,
            "autoFailover": False,
        })
        self.assertGreater(sim_zero_cs["unmitigatedMonthlyRevenueAtRiskUsd"], 0)
        self.assertLess(sim_zero_cs["monthlyMarginDeltaUsd"], 0)

        # 5) Latency shock on resource node without explicit flows -> increases downstream lead time
        sim_res_ls = domain_service.simulate_node_shock({
            "nodeType": "resource",
            "nodeId": "res-sensor-ic",
            "shockType": "latency_shock",
            "magnitude": 75,
            "autoFailover": False,
        })
        self.assertIn("idea-l4-a", sim_res_ls["affectedIdeaIds"])
        self.assertIn("idea-l1-a", sim_res_ls["affectedIdeaIds"])
        # +75d pushes lead time beyond paybackHorizonDays=60 -> CASH_STALLED
        l4a_row = next(r for r in sim_res_ls["affectedIdeas"] if r["ideaId"] == "idea-l4-a")
        self.assertEqual(l4a_row["afterUnmitigatedVerdict"], "CASH_STALLED")

        # 6) Killed idea shock returns empty blast radius
        sim_killed = domain_service.simulate_node_shock({
            "nodeType": "idea",
            "nodeId": "idea-killed-ref",
            "shockType": "offline",
        })
        self.assertEqual(sim_killed["affectedIdeaIds"], [])
        self.assertEqual(sim_killed["blastRadiusScore"], 0)

        # 7) Live HTTP endpoints + validation + atomic failover + rollback safety
        httpd, port = self._start_server()
        try:
            st_400, _ = self._http_json(port, "POST", "/api/resources/shock-simulate", {"nodeType": "invalid", "nodeId": "x"})
            self.assertEqual(st_400, 400)
            st_404, _ = self._http_json(port, "POST", "/api/resources/shock-simulate", {"nodeType": "entity", "nodeId": "ent-missing"})
            self.assertEqual(st_404, 404)

            st_sim, sim_http = self._http_json(port, "POST", "/api/resources/shock-simulate", {
                "nodeType": "entity",
                "nodeId": "ent-root-cnc",
                "shockType": "offline",
                "autoFailover": True,
            })
            self.assertEqual(st_sim, 200)
            self.assertEqual(sim_http["mitigatedMonthlyRevenueAtRiskUsd"], 0)

            # Rollback safety: simulate a DB failure during batch swap and confirm sa-l5-cnc is untouched
            orig_detect = db.detect_idea_dag_cycle
            try:
                def _boom(_conn: Any) -> None:
                    raise ValueError("Simulated mid-transaction DAG check failure")
                db.detect_idea_dag_cycle = _boom
                st_fail, _ = self._http_json(port, "POST", "/api/resources/shock-apply-failover", {
                    "nodeType": "entity",
                    "nodeId": "ent-root-cnc",
                    "shockType": "offline",
                })
                self.assertEqual(st_fail, 400)
                after_fail_sas = db.read_state_readonly()["stageAssignments"]
                sa_l5_before = next(s for s in after_fail_sas if s["id"] == "sa-l5-cnc")
                self.assertEqual(sa_l5_before["assigneeId"], "ent-root-cnc", "Failed batch failover must roll back completely")
            finally:
                db.detect_idea_dag_cycle = orig_detect

            # Filter with non-matching assignmentIds -> 0 swaps
            st_noop, noop_res = self._http_json(port, "POST", "/api/resources/shock-apply-failover", {
                "nodeType": "entity",
                "nodeId": "ent-root-cnc",
                "assignmentIds": ["sa-does-not-exist"],
            })
            self.assertEqual(st_noop, 200)
            self.assertEqual(noop_res["swappedCount"], 0)

            # Real atomic failover apply -> swaps sa-l5-cnc -> ent-backup-cnc & records agent_run
            st_apply, apply_res = self._http_json(port, "POST", "/api/resources/shock-apply-failover", {
                "nodeType": "entity",
                "nodeId": "ent-root-cnc",
                "shockType": "offline",
            })
            self.assertEqual(st_apply, 200)
            self.assertEqual(apply_res["swappedCount"], 1)
            self.assertEqual(apply_res["swappedIds"], ["sa-l5-cnc"])

            # Verify post-swap simulation on ent-root-cnc shows 0 affected active ideas
            st_post, post_sim = self._http_json(port, "POST", "/api/resources/shock-simulate", {
                "nodeType": "entity",
                "nodeId": "ent-root-cnc",
                "shockType": "offline",
            })
            self.assertEqual(st_post, 200)
            self.assertEqual(post_sim["affectedIdeaIds"], [])

            runs = db.list_agent_runs(limit=10)
            self.assertTrue(any(r["action"] == "shock_apply_failover" and r["affectedCount"] == 1 for r in runs))
        finally:
            httpd.shutdown()
            httpd.server_close()

    # -----------------------------------------------------------------------
    # P2: 20-Idea Portfolio Sequencer Stress & Wave Compounding
    # -----------------------------------------------------------------------
    def test_02_p2_portfolio_sequencer_20_idea_stress_and_http_routes(self) -> None:
        state = db.read_state_readonly()
        state["selfGraph"] = {
            "id": "default",
            "capitalCeiling": 5000,
            "weeklyHoursAvailable": 15,
            "paybackHorizonDays": 60,
            "runwayMonths": 12,
            "ownedAssets": [{"id": "oa-1", "name": "Owned Oscilloscope", "category": "equipment"}],
        }
        state["entities"] = [
            {"id": "ent-s", "name": "Component Vendor", "role": "Vendor", "leadTimeDays": 3, "minUnitPrice": 20},
            {"id": "ent-b", "name": "B2B Buyer", "role": "Buyer", "leadTimeDays": 1, "minUnitPrice": 0},
        ]
        state["resources"] = [
            {"id": "res-bench", "name": "Shared CNC Fixture", "normalizedKey": "equipment::shared_cnc_fixture", "category": "equipment", "resourceDomain": "physical", "unitCost": 2000},
            {"id": "res-owned", "name": "Owned Oscilloscope", "normalizedKey": "equipment::owned_oscilloscope", "category": "equipment", "resourceDomain": "physical", "unitCost": 1800},
        ]

        # 20 competing ideas:
        # - seq-01, seq-02: fast, low-CapEx Wave 1 cash generators (5h/wk each, $2,200 CapEx each)
        # - seq-03..seq-08: wave 2/3 compounding ideas with shared bench CapEx + sub-idea prerequisites
        # - seq-09..seq-15: capital-heavy or mid-hours ideas
        # - seq-16, seq-17: >15h/wk -> hours_cap
        # - seq-18: unclosed -> unclosed_circuit
        # - seq-19, seq-20: circular dependency -> cycle_blocked
        cands: list[dict[str, Any]] = []
        sas: list[dict[str, Any]] = []

        def _add_closed_idea(iid: str, title: str, hrs: float, capex: float, sell: float, bom: float = 20, units: float = 10, bench: bool = False, owned: bool = False, sub_id: str | None = None, extra_rig_cost: float = 0.0) -> None:
            res_items = []
            if bench:
                res_items.append({"resourceId": "res-bench", "normalizedKey": "equipment::shared_cnc_fixture", "name": "Shared CNC Fixture", "category": "equipment", "qty": 1, "unitCost": 2000, "lineTotal": 2000})
            if owned:
                res_items.append({"resourceId": "res-owned", "normalizedKey": "equipment::owned_oscilloscope", "name": "Owned Oscilloscope", "category": "equipment", "qty": 1, "unitCost": 1800, "lineTotal": 1800})
            if extra_rig_cost > 0:
                res_items.append({"resourceId": f"res-extra-{iid}", "normalizedKey": f"equipment::extra_{iid}", "name": f"Extra Rig {iid}", "category": "equipment", "qty": 1, "unitCost": extra_rig_cost, "lineTotal": extra_rig_cost})
            cands.append({
                "id": iid,
                "name": title,
                "track": "SaaS & Workflow",
                "oppStatus": "validating",
                "timeToCash": "10 days",
                "requiredWeeklyHours": hrs,
                "econ": {"sellPrice": sell, "landedBom": bom, "scrapPct": 0, "capex": capex, "targetMonthlyUnits": units},
                "resources": {"capexItems": res_items, "bomItems": [], "workingCapitalItems": []},
                "scores": {"bleedingBudget": 18, "speedToCash": 14, "channelReach": 13, "unitEcon": 9, "blackBoxPurity": 9, "gate0SpeedCost": 9, "ipPilotFit": 4, "softwareAiMoat": 8, "volumeSafety": 4},
            })
            if sub_id:
                sas.append({"id": f"sa-{iid}-sub", "ideaId": iid, "stage": "build", "assigneeType": "idea", "assigneeId": sub_id, "sequenceStep": 1})
            else:
                sas.append({"id": f"sa-{iid}-s", "ideaId": iid, "stage": "sourcing", "assigneeType": "entity", "assigneeId": "ent-s", "sequenceStep": 1})
            sas.append({"id": f"sa-{iid}-b", "ideaId": iid, "stage": "distribution", "assigneeType": "entity", "assigneeId": "ent-b", "sequenceStep": 2})

        _add_closed_idea("seq-01", "Wave 1 Enabler Sub", hrs=4, capex=2500, sell=350, units=10, bench=True, owned=True, extra_rig_cost=500)
        _add_closed_idea("seq-02", "Wave 1 Fast Cash SaaS", hrs=4, capex=2400, sell=400, units=10)
        _add_closed_idea("seq-03", "Wave 2 Parent on Sub", hrs=3, capex=3500, sell=600, units=10, bench=True, sub_id="seq-01", extra_rig_cost=1500)
        _add_closed_idea("seq-04", "Wave 3 Compounding Kit", hrs=3, capex=3800, sell=550, units=10, bench=True, sub_id="seq-03", extra_rig_cost=1800)
        for idx in range(5, 15):
            _add_closed_idea(f"seq-{idx:02d}", f"Competing Idea {idx}", hrs=5 + (idx % 4), capex=3800 + idx * 400, sell=300 + idx * 10, units=6)
        _add_closed_idea("seq-15", "Capital-Heavy Idea 15", hrs=1, capex=500000, sell=2000, units=5)
        _add_closed_idea("seq-16", "Overworked Idea A", hrs=16, capex=500, sell=900, units=10)
        _add_closed_idea("seq-17", "Overworked Idea B", hrs=18, capex=500, sell=950, units=10)

        # seq-18: unclosed (missing buyer)
        cands.append({
            "id": "seq-18",
            "name": "Unclosed Demand Idea",
            "track": "SaaS & Workflow",
            "oppStatus": "exploring",
            "requiredWeeklyHours": 4,
            "econ": {"sellPrice": 500, "landedBom": 20, "capex": 500, "targetMonthlyUnits": 10},
        })
        sas.append({"id": "sa-seq18-s", "ideaId": "seq-18", "stage": "sourcing", "assigneeType": "entity", "assigneeId": "ent-s", "sequenceStep": 1})

        # seq-19 <-> seq-20: cycle (saved in state via raw JSON context for engine + separate DB test)
        _add_closed_idea("seq-19", "Cycle Node A", hrs=3, capex=400, sell=500, units=5)
        _add_closed_idea("seq-20", "Cycle Node B", hrs=3, capex=400, sell=500, units=5)

        state["candidates"] = cands
        state["stageAssignments"] = sas
        db.save_full_state(state)

        # Verify pure engine directly with cyclic edges seq-19 <-> seq-20
        ctx_cyclic = domain_service._build_circuit_context()
        ctx_cyclic["stageAssignments"] = [
            *ctx_cyclic["stageAssignments"],
            {"id": "sa-cyc-1", "ideaId": "seq-19", "stage": "build", "assigneeType": "idea", "assigneeId": "seq-20", "sequenceStep": 3},
            {"id": "sa-cyc-2", "ideaId": "seq-20", "stage": "build", "assigneeType": "idea", "assigneeId": "seq-19", "sequenceStep": 3},
        ]
        plan_reinvest = meta_loader.compute_portfolio_sequence_plan(
            ctx_cyclic,
            options={"horizonMonths": 12, "maxConcurrentIdeas": 2, "reinvestSurplus": True},
        )
        plan_no_reinvest = meta_loader.compute_portfolio_sequence_plan(
            ctx_cyclic,
            options={"horizonMonths": 12, "maxConcurrentIdeas": 2, "reinvestSurplus": False},
        )

        # Hard constraint checks across all 12 months
        self.assertEqual(len(plan_reinvest["monthByMonthTimeline"]), 12)
        for m in plan_reinvest["monthByMonthTimeline"]:
            self.assertLessEqual(m["hoursUsed"], 15.0, f"Month {m['month']} breached 15h/wk cap: {m['hoursUsed']}")
        self.assertLessEqual(plan_reinvest["peakWeeklyHours"], 15.0)
        self.assertGreater(plan_reinvest["sharedCapexAvoidedUsd"], 0, "Shared bench CapEx & sub-idea CapEx must be avoided")

        # Reinvestment compounds Wave 1 surplus to unlock more ideas/profit than reinvestSurplus=False
        self.assertGreaterEqual(len(plan_reinvest["selectedSequence"]), 3)
        self.assertGreater(plan_reinvest["totalHorizonNetProfitUsd"], plan_no_reinvest["totalHorizonNetProfitUsd"])
        self.assertGreater(len(plan_reinvest["selectedSequence"]), len(plan_no_reinvest["selectedSequence"]))

        # DAG ordering check
        sched_by_id = {row["ideaId"]: row for row in plan_reinvest["selectedSequence"]}
        if "seq-03" in sched_by_id:
            self.assertIn("seq-01", sched_by_id)
            self.assertLessEqual(sched_by_id["seq-01"]["startMonth"], sched_by_id["seq-03"]["startMonth"])
            self.assertGreaterEqual(sched_by_id["seq-03"]["liveMonth"], sched_by_id["seq-01"]["liveMonth"])
        if "seq-04" in sched_by_id:
            self.assertLessEqual(sched_by_id["seq-03"]["startMonth"], sched_by_id["seq-04"]["startMonth"])

        # Deterministic exclusion reasons
        excl_reasons = {row["ideaId"]: row["reason"] for row in plan_reinvest["excludedIdeas"]}
        self.assertEqual(excl_reasons["seq-16"], "hours_cap")
        self.assertEqual(excl_reasons["seq-17"], "hours_cap")
        self.assertEqual(excl_reasons["seq-18"], "unclosed_circuit")
        self.assertEqual(excl_reasons["seq-19"], "cycle_blocked")
        self.assertEqual(excl_reasons["seq-20"], "cycle_blocked")
        self.assertIn("capital_cap", set(excl_reasons.values()))

        # includeIdeaIds subset with external unclosed dependency -> unclosed_circuit
        ctx_ext_unclosed = {
            **ctx_cyclic,
            "stageAssignments": [
                *ctx_cyclic["stageAssignments"],
                {"id": "sa-ext-u", "ideaId": "seq-02", "stage": "prototype", "assigneeType": "idea", "assigneeId": "seq-18", "sequenceStep": 3},
            ],
        }
        plan_subset = meta_loader.compute_portfolio_sequence_plan(
            ctx_ext_unclosed,
            options={"horizonMonths": 12, "maxConcurrentIdeas": 2, "includeIdeaIds": ["seq-02"]},
        )
        self.assertEqual(plan_subset["selectedSequence"], [])
        self.assertEqual(plan_subset["excludedIdeas"][0]["reason"], "unclosed_circuit")

        # HTTP GET & POST /api/portfolio/sequence-plan
        httpd, port = self._start_server()
        try:
            st_get, get_plan = self._http_json(
                port,
                "GET",
                "/api/portfolio/sequence-plan?horizonMonths=12&maxConcurrentIdeas=2&reinvestSurplus=true&includeIdeaIds=seq-01,seq-03",
            )
            self.assertEqual(st_get, 200)
            st_post, post_plan = self._http_json(
                port,
                "POST",
                "/api/portfolio/sequence-plan",
                {"horizonMonths": 12, "maxConcurrentIdeas": 2, "reinvestSurplus": True, "includeIdeaIds": ["seq-01", "seq-03"]},
            )
            self.assertEqual(st_post, 200)
            self.assertEqual(get_plan, post_plan)
            self.assertEqual([r["ideaId"] for r in post_plan["selectedSequence"]], ["seq-01", "seq-03"])
        finally:
            httpd.shutdown()
            httpd.server_close()

    # -----------------------------------------------------------------------
    # P3: Calibration & Drift Edge Cases + Ledger/Belief Reconciliation + Snapshot
    # -----------------------------------------------------------------------
    def test_03_p3_calibration_drift_edge_cases_snapshot_and_reconciliation(self) -> None:
        state = db.read_state_readonly()
        state["entities"] = [
            {"id": "ent-v-zero", "name": "Zero Model Vendor", "role": "Vendor", "leadTimeDays": 2, "minUnitPrice": 0},
            {"id": "ent-v-over", "name": "Overrun Vendor", "role": "Vendor", "leadTimeDays": 4, "minUnitPrice": 100},
            {"id": "ent-v-fast", "name": "Fast Discount Vendor", "role": "Vendor", "leadTimeDays": 10, "minUnitPrice": 200},
            {"id": "ent-v-part", "name": "Partial Update Vendor", "role": "Vendor", "leadTimeDays": 4, "minUnitPrice": 100},
            {"id": "ent-cal-buy", "name": "Calibrated Buyer", "role": "Buyer", "leadTimeDays": 1, "minUnitPrice": 0},
        ]
        state["candidates"] = [
            {
                "id": "opp-cal-edge",
                "name": "Calibration Edge Test Idea",
                "track": "Connected Hardware & IoT",
                "oppStatus": "validating",
                "econ": {"sellPrice": 1200, "landedBom": 400, "capex": 1000, "targetMonthlyUnits": 10},
            }
        ]
        state["stageAssignments"] = [
            {"id": "sa-cal-zero", "ideaId": "opp-cal-edge", "stage": "discovery", "assigneeType": "entity", "assigneeId": "ent-v-zero", "costEstimate": 0, "sequenceStep": 1},
            {"id": "sa-cal-over", "ideaId": "opp-cal-edge", "stage": "sourcing", "assigneeType": "entity", "assigneeId": "ent-v-over", "costEstimate": 100, "sequenceStep": 2},
            {"id": "sa-cal-fast", "ideaId": "opp-cal-edge", "stage": "build", "assigneeType": "entity", "assigneeId": "ent-v-fast", "costEstimate": 200, "sequenceStep": 3},
            {"id": "sa-cal-part", "ideaId": "opp-cal-edge", "stage": "fulfillment", "assigneeType": "entity", "assigneeId": "ent-v-part", "costEstimate": 100, "sequenceStep": 4},
            {"id": "sa-cal-buy", "ideaId": "opp-cal-edge", "stage": "distribution", "assigneeType": "entity", "assigneeId": "ent-cal-buy", "costEstimate": 0, "sequenceStep": 5},
        ]
        state["ledger"] = [
            {"id": "tx-cal-1", "date": "2026-12-01", "item": "Prototype tooling for opp-cal-edge", "outflow": 450, "inflow": 0, "ideaId": "opp-cal-edge"},
            {"id": "tx-cal-2", "date": "2026-12-05", "item": "Deposit from Calibration Edge Test Idea pilot", "outflow": 0, "inflow": 1200, "ideaId": "opp-cal-edge"},
        ]
        state["beliefUpdates"] = [
            {"id": "bu-rfq", "date": "2026-12-03", "sourceType": "vendor_rfq", "rawObservation": "Quote came in at $400/u", "linkedIdeaId": "opp-cal-edge"},
            {"id": "bu-call", "date": "2026-12-04", "sourceType": "buyer_call", "rawObservation": "Buyer accepted 5d SLA", "linkedIdeaId": "opp-cal-edge"},
            {"id": "bu-desk", "date": "2026-12-04", "sourceType": "desk", "rawObservation": "Internal note ignored in RFQ/call feed", "linkedIdeaId": "opp-cal-edge"},
        ]
        db.save_full_state(state)

        httpd, port = self._start_server()
        try:
            # 1) Zero-cost hop with actual=0 (0% variance, no ZeroDivisionError) -> then actual=45 (100% variance, no ZeroDivisionError)
            st0, r0 = self._http_json(port, "POST", "/api/stage-assignments/sa-cal-zero/actuals", {
                "actualUnitCost": 0,
                "actualSourceNote": "Confirmed free tier",
            })
            self.assertEqual(st0, 200)
            hop0 = next(h for h in r0["variance"]["hops"] if h["assignmentId"] == "sa-cal-zero")
            self.assertEqual(hop0["costVariancePct"], 0)
            self.assertEqual(hop0["calibrationStatus"], "verified_on_track")

            st0b, r0b = self._http_json(port, "POST", "/api/stage-assignments/sa-cal-zero/actuals", {"actualUnitCost": 45})
            self.assertEqual(st0b, 200)
            hop0b = next(h for h in r0b["variance"]["hops"] if h["assignmentId"] == "sa-cal-zero")
            self.assertEqual(hop0b["costVariancePct"], 100)
            self.assertEqual(hop0b["calibrationStatus"], "cost_overrun")

            # 2) Massive +300% overrun
            st_over, r_over = self._http_json(port, "POST", "/api/stage-assignments/sa-cal-over/actuals", {
                "actualUnitCost": 400,
                "actualSourceNote": "RFQ #991",
            })
            self.assertEqual(st_over, 200)
            hop_over = next(h for h in r_over["variance"]["hops"] if h["assignmentId"] == "sa-cal-over")
            self.assertEqual(hop_over["costVarianceUsd"], 300)
            self.assertEqual(hop_over["costVariancePct"], 300)
            self.assertEqual(hop_over["calibrationStatus"], "cost_overrun")

            # 3) Negative drift (faster_cheaper)
            st_fast, r_fast = self._http_json(port, "POST", "/api/stage-assignments/sa-cal-fast/actuals", {
                "actualUnitCost": 140,
                "actualLeadDays": 5,
                "actualSourceNote": "Volume break quote",
            })
            self.assertEqual(st_fast, 200)
            hop_fast = next(h for h in r_fast["variance"]["hops"] if h["assignmentId"] == "sa-cal-fast")
            self.assertEqual(hop_fast["costVariancePct"], -30)
            self.assertEqual(hop_fast["leadTimeVarianceDays"], -5)
            self.assertEqual(hop_fast["calibrationStatus"], "faster_cheaper")

            # 4) Partial updates without clobbering
            st_p1, _ = self._http_json(port, "POST", "/api/stage-assignments/sa-cal-part/actuals", {
                "actualUnitCost": 102,
                "actualSourceNote": "RFQ-PART-1",
            })
            self.assertEqual(st_p1, 200)
            st_p2, r_p2 = self._http_json(port, "POST", "/api/stage-assignments/sa-cal-part/actuals", {
                "actualLeadDays": 4,
            })
            self.assertEqual(st_p2, 200)
            self.assertEqual(r_p2["assignment"]["actualUnitCost"], 102)
            self.assertEqual(r_p2["assignment"]["actualSourceNote"], "RFQ-PART-1")
            self.assertEqual(r_p2["assignment"]["actualLeadDays"], 4)
            hop_part = next(h for h in r_p2["variance"]["hops"] if h["assignmentId"] == "sa-cal-part")
            self.assertEqual(hop_part["calibrationStatus"], "verified_on_track")

            # Non-clobbering db.upsert_stage_assignment update
            db.upsert_stage_assignment({
                "id": "sa-cal-part",
                "ideaId": "opp-cal-edge",
                "stage": "fulfillment",
                "assigneeType": "entity",
                "assigneeId": "ent-v-part",
                "notes": "Updated notes must not erase actuals",
            })
            sa_after_upsert = next(s for s in db.read_state_readonly()["stageAssignments"] if s["id"] == "sa-cal-part")
            self.assertEqual(sa_after_upsert["actualUnitCost"], 102)
            self.assertEqual(sa_after_upsert["actualLeadDays"], 4)
            self.assertEqual(sa_after_upsert["actualSourceNote"], "RFQ-PART-1")

            # 5) GET /api/ideas/<id>/variance reconciliation
            st_var, var_out = self._http_json(port, "GET", "/api/ideas/opp-cal-edge/variance")
            self.assertEqual(st_var, 200)
            self.assertEqual(var_out["calibrationPct"], 100)
            self.assertEqual(var_out["linkedLedgerOutflowUsd"], 450)
            self.assertEqual(var_out["linkedLedgerInflowUsd"], 1200)
            self.assertEqual(var_out["linkedLedgerCount"], 2)
            self.assertEqual(var_out["linkedBeliefSignalCount"], 2)
            self.assertEqual({b["id"] for b in var_out["linkedBeliefSignals"]}, {"bu-rfq", "bu-call"})

            # Validation errors: negative actuals -> 400, missing assignment/idea -> 404
            st_neg, _ = self._http_json(port, "POST", "/api/stage-assignments/sa-cal-part/actuals", {"actualUnitCost": -5})
            self.assertEqual(st_neg, 400)
            st_miss_sa, _ = self._http_json(port, "POST", "/api/stage-assignments/sa-missing/actuals", {"actualUnitCost": 10})
            self.assertEqual(st_miss_sa, 404)
            st_miss_id, _ = self._http_json(port, "GET", "/api/ideas/opp-missing/variance")
            self.assertEqual(st_miss_id, 404)
        finally:
            httpd.shutdown()
            httpd.server_close()

        # 6) Snapshot export/restore preservation
        with db.get_connection() as conn:
            snap_path = db.export_snapshot(conn)
        snap_text = Path(snap_path).read_text(encoding="utf-8")
        db.DB_PATH.unlink(missing_ok=True)
        db.SNAPSHOT_PATH.write_text(snap_text, encoding="utf-8")
        db.reset_init_cache()
        db.init_db()
        restored_var = domain_service.compute_circuit_variance("opp-cal-edge")
        restored_part = next(h for h in restored_var["hops"] if h["assignmentId"] == "sa-cal-part")
        self.assertEqual(restored_part["actualUnitCost"], 102)
        self.assertEqual(restored_part["actualLeadDays"], 4)
        self.assertEqual(restored_part["actualSourceNote"], "RFQ-PART-1")
        self.assertTrue(bool(restored_part["actualVerifiedAt"]))

        # 7) Sample seed includes realistic actuals on >= 2 stage hops
        db.reset_to_seed()
        domain_service.seed_sample_dataset(actor="founder")
        sample_sas = db.read_state_readonly()["stageAssignments"]
        actual_sas = [s for s in sample_sas if s.get("actualUnitCost") is not None or s.get("actualLeadDays") is not None]
        self.assertGreaterEqual(len(actual_sas), 2, "Sample dataset must include actuals on >= 2 stage hops")

    # -----------------------------------------------------------------------
    # P4: Portable Circuit Pack Roundtrip & Adversarial Import Rejection
    # -----------------------------------------------------------------------
    def test_04_p4_circuit_pack_roundtrip_and_adversarial_import(self) -> None:
        state = db.read_state_readonly()
        state["entities"] = [
            {"id": "ent-pk-sup", "name": "Pack Sensor Supplier", "role": "Vendor", "leadTimeDays": 4, "minUnitPrice": 30},
            {"id": "ent-pk-alt", "name": "Pack Backup Supplier", "role": "Vendor", "leadTimeDays": 5, "minUnitPrice": 35},
            {"id": "ent-pk-buy", "name": "Pack Enterprise Buyer", "role": "Buyer", "leadTimeDays": 1, "minUnitPrice": 0},
        ]
        state["resources"] = [
            {"id": "res-pk-rig", "name": "Pack Test Bench", "normalizedKey": "equipment::pack_test_bench", "category": "equipment", "resourceDomain": "physical", "unitCost": 900, "isStandalone": True},
        ]
        state["equivalenceClasses"] = [
            {
                "id": "eq-pk-pool",
                "name": "Pack Supplier Pool",
                "domainKind": "provider",
                "normalizedKey": "provider::pack-supplier-pool",
                "members": [
                    {"memberType": "entity", "memberId": "ent-pk-sup", "rankOrder": 1},
                    {"memberType": "entity", "memberId": "ent-pk-alt", "rankOrder": 2},
                ],
            }
        ]
        state["candidates"] = [
            {"id": "idea-pk-leaf", "name": "Pack Leaf Module", "track": "SaaS & Workflow", "oppStatus": "exploring", "outputCapability": "Leaf Feed", "outputDomain": "digital", "outputUnitCost": 20, "econ": {"sellPrice": 250, "landedBom": 20, "capex": 300, "targetMonthlyUnits": 10}},
            {"id": "idea-pk-mid", "name": "Pack Mid Aggregator", "track": "SaaS & Workflow", "oppStatus": "exploring", "outputCapability": "Mid Stream", "outputDomain": "digital", "outputUnitCost": 40, "econ": {"sellPrice": 500, "landedBom": 25, "capex": 400, "targetMonthlyUnits": 10}},
            {"id": "idea-pk-root", "name": "Pack Root Product", "track": "Connected Hardware & IoT", "oppStatus": "validating", "econ": {"sellPrice": 1100, "landedBom": 35, "capex": 500, "targetMonthlyUnits": 10}, "resources": {"capexItems": [{"resourceId": "res-pk-rig", "normalizedKey": "equipment::pack_test_bench", "name": "Pack Test Bench", "category": "equipment", "qty": 1, "unitCost": 900, "lineTotal": 900}], "bomItems": [], "workingCapitalItems": []}},
        ]
        state["stageAssignments"] = [
            {"id": "sa-pk-1", "ideaId": "idea-pk-leaf", "stage": "sourcing", "assigneeType": "entity", "assigneeId": "ent-pk-sup", "equivalenceClassId": "eq-pk-pool", "costEstimate": 30, "actualUnitCost": 32, "actualLeadDays": 4, "actualSourceNote": "RFQ-PK", "sequenceStep": 1},
            {"id": "sa-pk-2", "ideaId": "idea-pk-leaf", "stage": "distribution", "assigneeType": "entity", "assigneeId": "ent-pk-buy", "sequenceStep": 2},
            {"id": "sa-pk-3", "ideaId": "idea-pk-mid", "stage": "build", "assigneeType": "idea", "assigneeId": "idea-pk-leaf", "sequenceStep": 1},
            {"id": "sa-pk-4", "ideaId": "idea-pk-mid", "stage": "distribution", "assigneeType": "entity", "assigneeId": "ent-pk-buy", "sequenceStep": 2},
            {"id": "sa-pk-5", "ideaId": "idea-pk-root", "stage": "build", "assigneeType": "idea", "assigneeId": "idea-pk-mid", "sequenceStep": 1},
            {"id": "sa-pk-6", "ideaId": "idea-pk-root", "stage": "prototype", "assigneeType": "resource", "assigneeId": "res-pk-rig", "sequenceStep": 2},
            {"id": "sa-pk-7", "ideaId": "idea-pk-root", "stage": "distribution", "assigneeType": "entity", "assigneeId": "ent-pk-buy", "sequenceStep": 3},
        ]
        state["circuitFlows"] = [
            {"id": "cf-pk-1", "ideaId": "idea-pk-root", "fromNodeType": "idea", "fromNodeId": "idea-pk-mid", "toNodeType": "idea", "toNodeId": "idea-pk-root", "flowType": "data", "stage": "build", "unitValueUsd": 40, "latencyDays": 2},
            {"id": "cf-pk-2", "ideaId": "idea-pk-root", "fromNodeType": "entity", "fromNodeId": "ent-pk-buy", "toNodeType": "idea", "toNodeId": "idea-pk-root", "flowType": "revenue", "stage": "distribution", "unitValueUsd": 1100, "latencyDays": 1},
        ]
        db.save_full_state(state)

        before_eval = meta_loader.evaluate_idea_circuit(
            next(c for c in db.read_state_readonly()["candidates"] if c["id"] == "idea-pk-root"),
            domain_service._build_circuit_context(),
        )

        httpd, port = self._start_server()
        try:
            st_exp, pack = self._http_json(port, "GET", "/api/ideas/idea-pk-root/circuit/export")
            self.assertEqual(st_exp, 200)
            self.assertEqual(pack["schemaVersion"], "circuit_pack_1.0")
            self.assertEqual(pack["rootIdeaId"], "idea-pk-root")
            self.assertEqual({c["id"] for c in pack["ideas"]}, {"idea-pk-root", "idea-pk-mid", "idea-pk-leaf"})
            self.assertEqual({e["id"] for e in pack["entities"]}, {"ent-pk-sup", "ent-pk-alt", "ent-pk-buy"})
            self.assertEqual({r["id"] for r in pack["resources"]}, {"res-pk-rig"})
            self.assertEqual({ec["id"] for ec in pack["equivalenceClasses"]}, {"eq-pk-pool"})

            # Reset to fresh blank DB (0 records) and import pack
            db.reset_to_seed()
            self.assertEqual(len(db.read_state_readonly()["candidates"]), 0)

            st_dry, dry_res = self._http_json(port, "POST", "/api/circuits/import", {"pack": pack, "dryRun": True})
            self.assertEqual(st_dry, 200)
            self.assertTrue(dry_res["dryRun"])
            self.assertEqual(dry_res["counts"]["ideas"], 3)
            self.assertEqual(len(db.read_state_readonly()["candidates"]), 0, "Dry run must not mutate DB")

            st_imp1, imp1 = self._http_json(port, "POST", "/api/circuits/import", {"pack": pack, "dryRun": False})
            self.assertEqual(st_imp1, 200)
            self.assertFalse(imp1["dryRun"])
            self.assertEqual(imp1["rootIdeaId"], "idea-pk-root")

            st_after1 = db.read_state_readonly()
            self.assertEqual(len(st_after1["candidates"]), 3)
            self.assertEqual(len(st_after1["stageAssignments"]), 7)
            sa1 = next(s for s in st_after1["stageAssignments"] if s["id"] == "sa-pk-1")
            self.assertEqual(sa1["actualUnitCost"], 32)
            self.assertEqual(sa1["actualSourceNote"], "RFQ-PK")
            after_eval = meta_loader.evaluate_idea_circuit(
                next(c for c in st_after1["candidates"] if c["id"] == "idea-pk-root"),
                domain_service._build_circuit_context(),
            )
            self.assertEqual(after_eval["verdict"], before_eval["verdict"])
            self.assertEqual(after_eval["circuitVariableCost"], before_eval["circuitVariableCost"])

            # Repeated imports with collision remapping (-imp-<hash>, then -imp-<hash>-2)
            st_imp2, imp2 = self._http_json(port, "POST", "/api/circuits/import", {"pack": pack, "dryRun": False, "conflictPolicy": "remap"})
            self.assertEqual(st_imp2, 200)
            self.assertIn("-imp-", imp2["rootIdeaId"])
            st_imp3, imp3 = self._http_json(port, "POST", "/api/circuits/import", {"pack": pack, "dryRun": False, "conflictPolicy": "remap"})
            self.assertEqual(st_imp3, 200)
            self.assertTrue(imp3["rootIdeaId"].endswith("-2"), f"Expected -2 suffix on 3rd import, got {imp3['rootIdeaId']}")
            self.assertEqual(len(db.read_state_readonly()["candidates"]), 9)

            # Adversarial imports must reject with 400 and commit ZERO partial rows
            pre_counts = {
                k: len(db.read_state_readonly()[k])
                for k in ("candidates", "entities", "resources", "equivalenceClasses", "stageAssignments", "circuitFlows")
            }

            # 1) Adversarial cyclic pack
            cyclic_pack = {
                "schemaVersion": "circuit_pack_1.0",
                "rootIdeaId": "cyc-a",
                "ideas": [
                    {"id": "cyc-a", "name": "Cyc A", "econ": {"sellPrice": 500}},
                    {"id": "cyc-b", "name": "Cyc B", "econ": {"sellPrice": 500}},
                ],
                "entities": [],
                "resources": [],
                "equivalenceClasses": [],
                "stageAssignments": [
                    {"id": "sa-c1", "ideaId": "cyc-a", "stage": "build", "assigneeType": "idea", "assigneeId": "cyc-b"},
                    {"id": "sa-c2", "ideaId": "cyc-b", "stage": "build", "assigneeType": "idea", "assigneeId": "cyc-a"},
                ],
                "circuitFlows": [],
            }
            st_cyc, cyc_err = self._http_json(port, "POST", "/api/circuits/import", {"pack": cyclic_pack, "dryRun": False})
            self.assertEqual(st_cyc, 400)
            self.assertIn("Circular", cyc_err.get("error", ""))

            # 2) Dangling reference pack
            dangling_pack = {
                "schemaVersion": "circuit_pack_1.0",
                "rootIdeaId": "dang-1",
                "ideas": [{"id": "dang-1", "name": "Dangling Idea", "econ": {"sellPrice": 500}}],
                "entities": [],
                "resources": [],
                "equivalenceClasses": [],
                "stageAssignments": [
                    {"id": "sa-dang", "ideaId": "dang-1", "stage": "sourcing", "assigneeType": "entity", "assigneeId": "ent-ghost"},
                ],
                "circuitFlows": [],
            }
            st_dang, dang_err = self._http_json(port, "POST", "/api/circuits/import", {"pack": dangling_pack, "dryRun": False})
            self.assertEqual(st_dang, 400)
            self.assertIn("Dangling", dang_err.get("error", ""))

            # 3) Wrong schemaVersion & Malformed JSON
            st_ver, _ = self._http_json(port, "POST", "/api/circuits/import", {"pack": {"schemaVersion": "circuit_pack_9.9", "ideas": [{"id": "x", "name": "x"}]}})
            self.assertEqual(st_ver, 400)
            st_mal, _ = self._http_raw(port, "POST", "/api/circuits/import", raw_body=b"{malformed-json")
            self.assertEqual(st_mal, 400)

            post_counts = {
                k: len(db.read_state_readonly()[k])
                for k in ("candidates", "entities", "resources", "equivalenceClasses", "stageAssignments", "circuitFlows")
            }
            self.assertEqual(post_counts, pre_counts, "Adversarial imports must leave DB counts completely unchanged")
        finally:
            httpd.shutdown()
            httpd.server_close()

    # -----------------------------------------------------------------------
    # P4: All 5 Circuit Blueprint Templates (Instantiated Twice Each)
    # -----------------------------------------------------------------------
    def test_05_p4_all_five_circuit_blueprint_templates(self) -> None:
        expected_ids = {
            "micro_saas_zero_egress",
            "hardware_3pl_subscription",
            "concierge_to_software_swap",
            "agency_arbitrage_channel",
            "platform_enabler_vertical",
        }
        httpd, port = self._start_server()
        try:
            st_list, tpl_list = self._http_json(port, "GET", "/api/circuits/templates")
            self.assertEqual(st_list, 200)
            self.assertTrue(tpl_list["ok"])
            self.assertEqual(tpl_list["count"], 5)
            self.assertEqual({t["id"] for t in tpl_list["templates"]}, expected_ids)

            created_idea_ids: list[str] = []
            for tid in sorted(expected_ids):
                for copy_num in (1, 2):
                    st_cr, cr = self._http_json(port, "POST", "/api/circuits/from-template", {
                        "templateId": tid,
                        "customTitle": f"Template {tid} Run {copy_num}",
                    })
                    self.assertEqual(st_cr, 201, f"Failed creating {tid} copy {copy_num}: {cr}")
                    self.assertTrue(cr["ok"])
                    iid = cr["ideaId"]
                    self.assertNotIn(iid, created_idea_ids, "Template instantiation collided on ideaId")
                    created_idea_ids.append(iid)
                    self.assertGreaterEqual(len(cr["stageAssignments"]), 3)
                    self.assertGreaterEqual(len(cr["circuitFlows"]), 4)
                    self.assertIn(cr["evaluation"]["verdict"], ("CLOSED_PROFITABLE", "CLOSED_FRAGILE"))

            # Verify zero orphan references or cycles across all 10 instantiated circuits
            with db.get_connection() as conn:
                db.detect_idea_dag_cycle(conn)
            full_state = db.read_state_readonly()
            self.assertEqual(len(full_state["candidates"]), 10)
            valid_ent_ids = {e["id"] for e in full_state["entities"]}
            valid_res_ids = {r["id"] for r in full_state["resources"]}
            valid_eq_ids = {ec["id"] for ec in full_state["equivalenceClasses"]}
            valid_idea_ids = {c["id"] for c in full_state["candidates"]}
            for cf in full_state["circuitFlows"]:
                for tk, ik in (("fromNodeType", "fromNodeId"), ("toNodeType", "toNodeId")):
                    nt, ni = cf[tk], cf[ik]
                    if nt == "entity":
                        self.assertIn(ni, valid_ent_ids)
                    elif nt == "resource":
                        self.assertIn(ni, valid_res_ids)
                    elif nt == "equivalence_class":
                        self.assertIn(ni, valid_eq_ids)
                    elif nt == "idea":
                        self.assertIn(ni, valid_idea_ids)

            # Error cases: unknown template -> 404, killed status -> 400
            st_404, _ = self._http_json(port, "POST", "/api/circuits/from-template", {"templateId": "non_existent_tpl"})
            self.assertEqual(st_404, 404)
            st_400, _ = self._http_json(port, "POST", "/api/circuits/from-template", {
                "templateId": "micro_saas_zero_egress",
                "overrides": {"oppStatus": "killed"},
            })
            self.assertEqual(st_400, 400)
        finally:
            httpd.shutdown()
            httpd.server_close()

    # -----------------------------------------------------------------------
    # P4: Local Hygiene Circuit Auditor & All 3 New MCP Tools (32 Total)
    # -----------------------------------------------------------------------
    def test_06_p4_local_hygiene_auditor_and_three_new_mcp_tools(self) -> None:
        state = db.read_state_readonly()
        state["entities"] = [
            {"id": "ent-aud-conc", "name": "Concentrated Telemetry Vendor", "role": "Service Provider", "leadTimeDays": 4, "minUnitPrice": 300, "productOrReq": "Automated compliance telemetry collector"},
            {"id": "ent-aud-buy", "name": "Audit Buyer", "role": "Buyer", "leadTimeDays": 1, "minUnitPrice": 0},
        ]
        state["equivalenceClasses"] = [
            {"id": "eq-aud-spof", "name": "Single Telemetry Provider", "domainKind": "provider", "members": [{"memberType": "entity", "memberId": "ent-aud-conc"}]},
        ]
        state["candidates"] = [
            {"id": "opp-aud-1", "name": "Audit Idea One", "track": "SaaS & Workflow", "oppStatus": "validating", "econ": {"sellPrice": 900, "landedBom": 300, "capex": 500, "targetMonthlyUnits": 10}},
            {"id": "opp-aud-2", "name": "Audit Idea Two", "track": "SaaS & Workflow", "oppStatus": "exploring", "econ": {"sellPrice": 850, "landedBom": 300, "capex": 500, "targetMonthlyUnits": 10}},
            {"id": "opp-aud-open", "name": "Audit Unclosed Idea", "track": "SaaS & Workflow", "oppStatus": "exploring", "econ": {"sellPrice": 500, "landedBom": 20, "capex": 200, "targetMonthlyUnits": 10}},
            {"id": "opp-aud-sub", "name": "Internal Telemetry Collector", "track": "SaaS & Workflow", "oppStatus": "exploring", "outputCapability": "Automated compliance telemetry collector", "outputDomain": "digital", "outputUnitCost": 35, "econ": {"sellPrice": 400, "landedBom": 20, "capex": 300, "targetMonthlyUnits": 10}},
        ]
        state["stageAssignments"] = [
            {"id": "sa-aud-1", "ideaId": "opp-aud-1", "stage": "build", "assigneeType": "entity", "assigneeId": "ent-aud-conc", "equivalenceClassId": "eq-aud-spof", "roleInStage": "Automated compliance telemetry collector", "costEstimate": 300, "sequenceStep": 1},
            {"id": "sa-aud-1b", "ideaId": "opp-aud-1", "stage": "distribution", "assigneeType": "entity", "assigneeId": "ent-aud-buy", "sequenceStep": 2},
            {"id": "sa-aud-2", "ideaId": "opp-aud-2", "stage": "build", "assigneeType": "entity", "assigneeId": "ent-aud-conc", "equivalenceClassId": "eq-aud-spof", "roleInStage": "Automated compliance telemetry collector", "costEstimate": 300, "sequenceStep": 1},
            {"id": "sa-aud-2b", "ideaId": "opp-aud-2", "stage": "distribution", "assigneeType": "entity", "assigneeId": "ent-aud-buy", "sequenceStep": 2},
            {"id": "sa-aud-open", "ideaId": "opp-aud-open", "stage": "sourcing", "assigneeType": "entity", "assigneeId": "ent-aud-conc", "costEstimate": 50, "sequenceStep": 1},
            {"id": "sa-aud-sub1", "ideaId": "opp-aud-sub", "stage": "sourcing", "assigneeType": "entity", "assigneeId": "ent-aud-conc", "costEstimate": 20, "sequenceStep": 1},
            {"id": "sa-aud-sub2", "ideaId": "opp-aud-sub", "stage": "distribution", "assigneeType": "entity", "assigneeId": "ent-aud-buy", "sequenceStep": 2},
        ]
        db.save_full_state(state)

        # 1) Direct deterministic call (Jaccard fallback)
        audit_det = local_hygiene.run_circuit_hygiene_audit(db.read_state_readonly(), meta_loader.load_meta_bundle())
        self.assertTrue(audit_det["ok"])
        self.assertGreaterEqual(audit_det["summary"]["vendorConcentrationCount"], 1)
        self.assertEqual(audit_det["vendorConcentrationRisks"][0]["entityId"], "ent-aud-conc")
        self.assertEqual(audit_det["vendorConcentrationRisks"][0]["severity"], "high")
        self.assertGreaterEqual(audit_det["summary"]["uncalibratedHighCostCount"], 2)
        self.assertTrue(any(u["ideaId"] == "opp-aud-open" for u in audit_det["unclosedCircuits"]))
        self.assertTrue(any(sw["subIdeaId"] == "opp-aud-sub" and sw["method"] == "jaccard_token_overlap" for sw in audit_det["semanticBuildVsBuySwaps"]))

        # 2) Full pipeline with mock Ollama -> report["circuitAudit"] populated
        ollama_srv = _ReusableMockOllama(("127.0.0.1", 0), _MockOllamaHandler)
        ollama_url = f"http://127.0.0.1:{ollama_srv.server_address[1]}"
        ollama_thread = threading.Thread(target=ollama_srv.serve_forever, daemon=True)
        ollama_thread.start()
        try:
            report = local_hygiene.run_correlation_pipeline(
                ollama_url=ollama_url,
                embed_model="embeddinggemma:latest",
                llm_model="gemma4:e4b",
                output_path=self.tmp_path / "hygiene_report.json",
                apply=False,
            )
            self.assertTrue(report["ok"])
            self.assertIn("circuitAudit", report)
            self.assertIn("circuitAudit", report["timingsMs"])
            self.assertTrue(report["circuitAudit"]["ok"])
            self.assertGreaterEqual(report["circuitAudit"]["summary"]["vendorConcentrationCount"], 1)
        finally:
            ollama_srv.shutdown()
            ollama_srv.server_close()

        # 3) All 3 new MCP tools (32 total) offline AND via HTTP /mcp
        bridge_off = aibo_mcp.VentureOSBridge(use_http=False, default_actor="antigravity")
        list_res = aibo_mcp.handle_rpc_message({"jsonrpc": "2.0", "id": 1, "method": "tools/list", "params": {}}, bridge_off)
        assert list_res is not None
        self.assertEqual(len(list_res["result"]["tools"]), 32)

        def _rpc_call(bridge: aibo_mcp.VentureOSBridge, name: str, args: dict[str, Any], rid: int = 10) -> dict[str, Any]:
            resp = aibo_mcp.handle_rpc_message(
                {"jsonrpc": "2.0", "id": rid, "method": "tools/call", "params": {"name": name, "arguments": args}},
                bridge,
            )
            assert resp is not None
            return json.loads(resp["result"]["content"][0]["text"])

        off_shock = _rpc_call(bridge_off, "aibo_simulate_node_shock", {"node_type": "entity", "node_id": "ent-aud-conc", "shock_type": "offline", "auto_failover": True})
        self.assertTrue(off_shock["ok"])
        self.assertIn("opp-aud-1", off_shock["affectedIdeaIds"])

        off_seq = _rpc_call(bridge_off, "aibo_plan_portfolio_sequence", {"horizon_months": 12, "max_concurrent_ideas": 2, "reinvest_surplus": True})
        self.assertTrue(off_seq["ok"])
        self.assertIn("selectedSequence", off_seq)

        off_act = _rpc_call(bridge_off, "aibo_log_circuit_actuals_and_variance", {
            "assignment_id": "sa-aud-1",
            "actual_unit_cost": 360,
            "actual_lead_days": 5,
            "actual_source_note": "MCP offline quote",
        })
        self.assertTrue(off_act["ok"])
        self.assertEqual(off_act["variance"]["ideaId"], "opp-aud-1")

        # Partial-arg read-only fallbacks
        ro_sa = _rpc_call(bridge_off, "aibo_log_circuit_actuals_and_variance", {"assignment_id": "sa-aud-1"})
        self.assertTrue(ro_sa["ok"])
        self.assertEqual(ro_sa["ideaId"], "opp-aud-1")
        ro_idea = _rpc_call(bridge_off, "aibo_log_circuit_actuals_and_variance", {"idea_id": "opp-aud-1"})
        self.assertTrue(ro_idea["ok"])
        self.assertEqual(ro_idea["ideaId"], "opp-aud-1")

        empty_err = aibo_mcp.handle_rpc_message(
            {"jsonrpc": "2.0", "id": 99, "method": "tools/call", "params": {"name": "aibo_log_circuit_actuals_and_variance", "arguments": {}}},
            bridge_off,
        )
        assert empty_err is not None
        self.assertTrue(empty_err["result"].get("isError"))

        # HTTP /mcp verification with job_id consult trace
        httpd, port = self._start_server()
        try:
            job = research_queue.enqueue_job(job_type="research_gap", opportunity_id="opp-aud-1", target_runner="antigravity")["job"]
            jid = job["id"]
            auth_headers = {"Authorization": f"Bearer {os.environ['AIBO_MCP_TOKEN']}"}

            for call_id, tname, targs in (
                (20, "aibo_simulate_node_shock", {"node_type": "entity", "node_id": "ent-aud-conc", "shock_type": "cost_spike", "magnitude": 25, "job_id": jid}),
                (21, "aibo_plan_portfolio_sequence", {"horizon_months": 6, "max_concurrent_ideas": 2, "job_id": jid}),
                (22, "aibo_log_circuit_actuals_and_variance", {"assignment_id": "sa-aud-2", "actual_unit_cost": 310, "actual_source_note": "HTTP MCP RFQ", "job_id": jid}),
                (23, "aibo_log_circuit_actuals_and_variance", {"idea_id": "opp-aud-2", "job_id": jid}),
            ):
                st, rpc = self._http_json(port, "POST", "/mcp", {
                    "jsonrpc": "2.0",
                    "id": call_id,
                    "method": "tools/call",
                    "params": {"name": tname, "arguments": targs},
                }, headers=auth_headers)
                self.assertEqual(st, 200)
                parsed = json.loads(rpc["result"]["content"][0]["text"])
                self.assertTrue(parsed["ok"], f"{tname} over HTTP /mcp failed: {parsed}")

            job_after = db.get_research_job(jid)
            assert job_after is not None
            consulted = {ev.get("details", {}).get("tool") for ev in job_after.get("events", []) if ev.get("eventType") == "mcp_consult"}
            self.assertIn("aibo_simulate_node_shock", consulted)
            self.assertIn("aibo_plan_portfolio_sequence", consulted)
            self.assertIn("aibo_log_circuit_actuals_and_variance", consulted)
        finally:
            httpd.shutdown()
            httpd.server_close()

    # -----------------------------------------------------------------------
    # Concurrent SQLite WAL Stress Across Phase 4 Endpoints
    # -----------------------------------------------------------------------
    def test_07_concurrent_wal_stress(self) -> None:
        domain_service.seed_sample_dataset(actor="founder")
        sas = db.read_state_readonly()["stageAssignments"]
        target_sa_id = str(sas[0]["id"])
        target_idea_id = str(sas[0]["ideaId"])

        httpd, port = self._start_server()
        errors: list[str] = []
        err_lock = threading.Lock()
        barrier = threading.Barrier(8)

        def _worker(tid: int) -> None:
            try:
                barrier.wait(timeout=10)
                for step in range(4):
                    kind = (tid + step) % 4
                    if kind == 0:
                        st, res = self._http_json(port, "POST", "/api/resources/shock-simulate", {
                            "nodeType": "idea",
                            "nodeId": target_idea_id,
                            "shockType": "cost_spike",
                            "magnitude": 20 + step,
                        })
                        if st != 200 or not res.get("ok"):
                            raise RuntimeError(f"shock-simulate status={st} res={res}")
                    elif kind == 1:
                        st, res = self._http_json(port, "POST", f"/api/stage-assignments/{target_sa_id}/actuals", {
                            "actualUnitCost": 50 + tid + step,
                            "actualLeadDays": 3 + step,
                            "actualSourceNote": f"WAL-worker-{tid}-{step}",
                        })
                        if st != 200 or not res.get("ok"):
                            raise RuntimeError(f"actuals status={st} res={res}")
                    elif kind == 2:
                        st, res = self._http_json(port, "POST", "/api/circuits/from-template", {
                            "templateId": "micro_saas_zero_egress",
                            "customTitle": f"WAL Stress {tid}-{step}",
                        })
                        if st != 201 or not res.get("ok"):
                            raise RuntimeError(f"from-template status={st} res={res}")
                    else:
                        st, res = self._http_json(port, "POST", "/api/portfolio/sequence-plan", {
                            "horizonMonths": 12,
                            "maxConcurrentIdeas": 2,
                        })
                        if st != 200 or not res.get("ok"):
                            raise RuntimeError(f"sequence-plan status={st} res={res}")
                        st_v, res_v = self._http_json(port, "GET", f"/api/ideas/{target_idea_id}/variance")
                        if st_v != 200 or not res_v.get("ok"):
                            raise RuntimeError(f"variance status={st_v} res={res_v}")
            except Exception as exc:
                with err_lock:
                    errors.append(f"worker-{tid}: {type(exc).__name__}: {exc}")

        try:
            threads = [threading.Thread(target=_worker, args=(i,)) for i in range(8)]
            for t in threads:
                t.start()
            for t in threads:
                t.join(timeout=30)
            self.assertEqual(errors, [], f"Concurrent WAL stress failed: {errors}")

            with db.get_connection() as conn:
                chk = conn.execute("PRAGMA integrity_check").fetchone()[0]
                self.assertEqual(chk, "ok")
                db.detect_idea_dag_cycle(conn)
        finally:
            httpd.shutdown()
            httpd.server_close()


if __name__ == "__main__":
    unittest.main()
