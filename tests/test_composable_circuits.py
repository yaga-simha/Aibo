#!/usr/bin/env python3
"""
Exhaustive & limit-pushing test suite for Phase 2 Composable Revenue Circuits:
  1. Deep recursive sub-idea DAGs (5+ levels + diamond composition, memoization,
     parentCountForSub CapEx division, shared CapEx amortization, circuitLeadTimeDays,
     outputUnitCost vs fallback circuitVariableCost).
  2. Deterministic cycle rejection across all mutation paths:
     - 2-node (A -> B -> A), 4-node (A -> B -> C -> D -> A), self-loop
     - stage_assignments, equivalence_members swap pool, circuit_flows
     - swap_stage_assignment, derive_idea_from_nodes, gemini_bridge v1.5, db.save_full_state
  3. Multi-way Build-vs.-Buy cascade swaps (single | idea | workspace) confirming
     zero-mutation preview (POST /api/stage-assignments/<id>/swap/preview),
     zero double-counting against explicit priced flows, and apply parity.
  4. 100+ node dense graph/circuit scale stress (105+ nodes, 120+ flows) via
     evaluate_all_circuits and GET /api/patterns.
  5. All 5 verdicts (CLOSED_PROFITABLE, CLOSED_FRAGILE, OPEN_NO_DEMAND,
     OPEN_NO_SUPPLY, CASH_STALLED), DISCONNECTED_FLOW, UNBACKED_SUB_IDEA,
     spofFuses, highResistanceHops, sequential fallback flows, and
     POST /api/ideas/<id>/sync-circuit-econ round-trip + manual override (no false DELTA_WARN).
  6. Concurrent mutations across threads/HTTP against SQLite WAL (circuit_flows,
     canvas_layouts, thoughts with linkedResourceKeys, stage_assignments) +
     db.delete_idea() dangling reference cleanup.
  7. All 3 new MCP tools (aibo_get_idea_circuit, aibo_wire_circuit_flow,
     aibo_derive_idea_from_resources) via BOTH live HTTP /mcp and use_http=False offline mode.
  8. Sample dataset deterministic verdict showcase (opp-soc2-drift, opp-dental-denials, opp-cnc-spindle).
"""

from __future__ import annotations

import http.server
import json
import os
import sys
import tempfile
import threading
import time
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
import gemini_bridge  # noqa: E402
import meta_loader  # noqa: E402
import research_queue  # noqa: E402
import server  # noqa: E402
from scripts import aibo_mcp  # noqa: E402

NO_PROXY_OPENER = build_opener(ProxyHandler({}))


class ComposableCircuitsTests(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.tmp_path = Path(self._tmp.name)
        self._orig_db = (db.DATA_DIR, db.DB_PATH, db.SNAPSHOT_PATH, db.BACKUPS_DIR)
        self._orig_outbox = research_queue.OUTBOX_DIR
        self._orig_token = os.environ.get("AIBO_MCP_TOKEN")

        db.DATA_DIR = self.tmp_path / "data"
        db.DB_PATH = db.DATA_DIR / "aibo.db"
        db.SNAPSHOT_PATH = db.DATA_DIR / "aibo_snapshot.json"
        db.BACKUPS_DIR = db.DATA_DIR / "backups"
        research_queue.OUTBOX_DIR = self.tmp_path / "outbox"
        os.environ["AIBO_MCP_TOKEN"] = "test-phase2-mcp-token"

        db.reset_to_seed()
        domain_service.seed_sample_dataset(actor="founder")

    def tearDown(self) -> None:
        db.DATA_DIR, db.DB_PATH, db.SNAPSHOT_PATH, db.BACKUPS_DIR = self._orig_db
        research_queue.OUTBOX_DIR = self._orig_outbox
        if self._orig_token is None:
            os.environ.pop("AIBO_MCP_TOKEN", None)
        else:
            os.environ["AIBO_MCP_TOKEN"] = self._orig_token
        server.SERVER_CACHE.invalidate_all(reason="test_teardown")
        self._tmp.cleanup()

    def _start_server(self) -> tuple[http.server.ThreadingHTTPServer, int]:
        httpd = http.server.ThreadingHTTPServer(("127.0.0.1", 0), server.AiboHTTPHandler)
        port = httpd.server_address[1]
        t = threading.Thread(target=httpd.serve_forever, daemon=True)
        t.start()
        return httpd, port

    def _http_json(
        self,
        port: int,
        method: str,
        path: str,
        body: dict[str, Any] | None = None,
        headers: dict[str, str] | None = None,
    ) -> tuple[int, dict[str, Any]]:
        data = json.dumps(body).encode("utf-8") if body is not None else None
        req_headers = {"Content-Type": "application/json", "X-Aibo-Actor": "founder"}
        if headers:
            req_headers.update(headers)
        req = Request(f"http://127.0.0.1:{port}{path}", data=data, headers=req_headers, method=method)
        try:
            with NO_PROXY_OPENER.open(req, timeout=10) as resp:
                return resp.status, json.loads(resp.read().decode("utf-8"))
        except HTTPError as err:
            raw = err.read().decode("utf-8")
            err.close()
            try:
                return err.code, json.loads(raw)
            except json.JSONDecodeError:
                return err.code, {"ok": False, "error": raw}

    def test_01_deep_5level_diamond_dag_capex_division_and_output_cost(self) -> None:
        """5+ level recursive sub-idea diamond DAG, CapEx division, shared CapEx amortization, and outputUnitCost."""
        meta = meta_loader.load_meta_bundle()
        profile = meta_loader.get_default_profile(meta)
        sg = {"capitalCeiling": 50000, "paybackHorizonDays": 90, "weeklyHoursAvailable": 25, "runwayMonths": 9}
        entities = [
            {"id": "e-sup", "name": "Core Vendor", "role": "Vendor", "leadTimeDays": 3, "minUnitPrice": 10},
            {"id": "e-buy", "name": "Target Buyer", "role": "Buyer", "leadTimeDays": 2, "minUnitPrice": 0},
        ]
        resources = [
            {
                "id": "r-cnc",
                "name": "Shared Metrology Bench",
                "normalizedKey": "equipment:shared_metrology_bench",
                "category": "equipment",
                "resourceDomain": "physical",
                "unitCost": 3000,
            }
        ]
        # L5 -> (L4a, L4b) -> L3 -> L2 -> L1 (diamond at L5<-L4a/L4b<-L3)
        cands = [
            {
                "id": "dag-l5",
                "name": "L5 Leaf Core",
                "oppStatus": "exploring",
                "timeToCash": "4 days",
                "outputCapability": "Leaf Feed",
                "outputDomain": "digital",
                "econ": {"sellPrice": 300, "landedBom": 20, "scrapPct": 0, "capex": 1200, "targetMonthlyUnits": 10},
            },
            {
                "id": "dag-l4a",
                "name": "L4 Branch A",
                "oppStatus": "exploring",
                "timeToCash": "5 days",
                "outputUnitCost": 35,
                "econ": {"sellPrice": 500, "landedBom": 15, "scrapPct": 0, "capex": 3000, "targetMonthlyUnits": 10},
                "resources": {
                    "capexItems": [
                        {
                            "resourceId": "r-cnc",
                            "normalizedKey": "equipment:shared_metrology_bench",
                            "name": "Shared Metrology Bench",
                            "category": "equipment",
                            "qty": 1,
                            "unitCost": 3000,
                            "lineTotal": 3000,
                        }
                    ],
                    "bomItems": [],
                    "workingCapitalItems": [],
                },
            },
            {
                "id": "dag-l4b",
                "name": "L4 Branch B",
                "oppStatus": "exploring",
                "timeToCash": "6 days",
                "econ": {"sellPrice": 520, "landedBom": 25, "scrapPct": 0, "capex": 3000, "targetMonthlyUnits": 10},
                "resources": {
                    "capexItems": [
                        {
                            "resourceId": "r-cnc",
                            "normalizedKey": "equipment:shared_metrology_bench",
                            "name": "Shared Metrology Bench",
                            "category": "equipment",
                            "qty": 1,
                            "unitCost": 3000,
                            "lineTotal": 3000,
                        }
                    ],
                    "bomItems": [],
                    "workingCapitalItems": [],
                },
            },
            {
                "id": "dag-l3",
                "name": "L3 Diamond Join",
                "oppStatus": "exploring",
                "timeToCash": "7 days",
                "econ": {"sellPrice": 900, "landedBom": 30, "scrapPct": 0, "capex": 400, "targetMonthlyUnits": 10},
            },
            {
                "id": "dag-l2",
                "name": "L2 Sub Assembly",
                "oppStatus": "exploring",
                "timeToCash": "8 days",
                "econ": {"sellPrice": 1200, "landedBom": 20, "scrapPct": 0, "capex": 200, "targetMonthlyUnits": 10},
            },
            {
                "id": "dag-l1",
                "name": "L1 Top Venture",
                "oppStatus": "validating",
                "timeToCash": "10 days",
                "econ": {"sellPrice": 2000, "landedBom": 40, "scrapPct": 5, "capex": 500, "targetMonthlyUnits": 10},
            },
        ]
        sas = [
            {"id": "sa-5a", "ideaId": "dag-l5", "stage": "sourcing", "assigneeType": "entity", "assigneeId": "e-sup", "sequenceStep": 1},
            {"id": "sa-5b", "ideaId": "dag-l5", "stage": "distribution", "assigneeType": "entity", "assigneeId": "e-buy", "sequenceStep": 2},
            {"id": "sa-4aa", "ideaId": "dag-l4a", "stage": "build", "assigneeType": "idea", "assigneeId": "dag-l5", "sequenceStep": 1},
            {"id": "sa-4ab", "ideaId": "dag-l4a", "stage": "distribution", "assigneeType": "entity", "assigneeId": "e-buy", "sequenceStep": 2},
            {"id": "sa-4ba", "ideaId": "dag-l4b", "stage": "build", "assigneeType": "idea", "assigneeId": "dag-l5", "sequenceStep": 1},
            {"id": "sa-4bb", "ideaId": "dag-l4b", "stage": "distribution", "assigneeType": "entity", "assigneeId": "e-buy", "sequenceStep": 2},
            {"id": "sa-3a", "ideaId": "dag-l3", "stage": "sourcing", "assigneeType": "idea", "assigneeId": "dag-l4a", "sequenceStep": 1},
            {"id": "sa-3b", "ideaId": "dag-l3", "stage": "build", "assigneeType": "idea", "assigneeId": "dag-l4b", "sequenceStep": 2},
            {"id": "sa-3c", "ideaId": "dag-l3", "stage": "distribution", "assigneeType": "entity", "assigneeId": "e-buy", "sequenceStep": 3},
            {"id": "sa-2a", "ideaId": "dag-l2", "stage": "build", "assigneeType": "idea", "assigneeId": "dag-l3", "sequenceStep": 1},
            {"id": "sa-2b", "ideaId": "dag-l2", "stage": "distribution", "assigneeType": "entity", "assigneeId": "e-buy", "sequenceStep": 2},
            {"id": "sa-1a", "ideaId": "dag-l1", "stage": "build", "assigneeType": "idea", "assigneeId": "dag-l2", "sequenceStep": 1},
            {"id": "sa-1b", "ideaId": "dag-l1", "stage": "distribution", "assigneeType": "entity", "assigneeId": "e-buy", "sequenceStep": 2},
        ]
        ctx = {
            "candidates": cands,
            "entities": entities,
            "resources": resources,
            "equivalenceClasses": [],
            "stageAssignments": sas,
            "circuitFlows": [],
            "selfGraph": sg,
            "profile": profile,
            "meta": meta,
        }
        evals = meta_loader.evaluate_all_circuits(ctx)
        # Shared CapEx: r-cnc ($3000) shared by dag-l4a & dag-l4b -> $1500 amortized savings each
        self.assertEqual(evals["dag-l4a"]["amortizedCapexSavings"], 1500)
        self.assertEqual(evals["dag-l4b"]["amortizedCapexSavings"], 1500)
        # dag-l5 has circuitCapex=1200, shared by 2 parents (dag-l4a, dag-l4b) -> 600 each
        self.assertEqual(evals["dag-l5"]["circuitCapex"], 1200)
        self.assertEqual(evals["dag-l4a"]["circuitCapex"], 3000 - 1500 + 600)
        self.assertEqual(evals["dag-l4b"]["circuitCapex"], 3000 - 1500 + 600)
        # dag-l4a has explicit outputUnitCost=35; dag-l4b falls back to its circuitVariableCost (25 + 20 = 45)
        self.assertEqual(evals["dag-l4b"]["circuitVariableCost"], 45)
        # dag-l3 BOM: 30 + 35 (l4a outputUnitCost) + 45 (l4b fallback circuitVariableCost) = 110
        self.assertEqual(evals["dag-l3"]["circuitDirectBom"], 110)
        # Lead time accumulates recursively: l5(3+2=5) -> l4a(5+2=7), l4b(5+2=7) -> l3(7+7+2=16) -> l2(16+2=18) -> l1(18+2=20)
        self.assertEqual(evals["dag-l5"]["circuitLeadTimeDays"], 5)
        self.assertEqual(evals["dag-l1"]["circuitLeadTimeDays"], 20)
        self.assertEqual(evals["dag-l1"]["verdict"], "CLOSED_PROFITABLE")

    def test_02_cycle_rejection_across_all_mutation_surfaces(self) -> None:
        """Reject self-loop, 2-node, and 4-node cycles across assignments, pools, flows, swaps, derive, v1.5, and save_full_state."""
        # Create 4 ideas A, B, C, D
        for iid in ("cyc-a", "cyc-b", "cyc-c", "cyc-d"):
            db.upsert_idea({"id": iid, "name": f"Idea {iid}", "oppStatus": "exploring", "econ": {"sellPrice": 500, "capex": 500}})
        db.upsert_entity({"id": "ent-v1", "name": "Vendor 1", "role": "Vendor"})

        # Build chain A -> B -> C -> D (A supplies B, B supplies C, C supplies D)
        sa_ab = db.upsert_stage_assignment({"ideaId": "cyc-b", "stage": "build", "assigneeType": "idea", "assigneeId": "cyc-a"})
        db.upsert_stage_assignment({"ideaId": "cyc-c", "stage": "build", "assigneeType": "idea", "assigneeId": "cyc-b"})
        db.upsert_stage_assignment({"ideaId": "cyc-d", "stage": "build", "assigneeType": "idea", "assigneeId": "cyc-c"})
        sa_vendor = db.upsert_stage_assignment({"ideaId": "cyc-a", "stage": "sourcing", "assigneeType": "entity", "assigneeId": "ent-v1"})

        # 1. Self-loop via stage_assignment
        with self.assertRaises(ValueError):
            db.upsert_stage_assignment({"ideaId": "cyc-a", "stage": "build", "assigneeType": "idea", "assigneeId": "cyc-a"})

        # 2. 2-node cycle (B -> A when A -> B exists)
        with self.assertRaises(ValueError):
            db.upsert_stage_assignment({"ideaId": "cyc-a", "stage": "build", "assigneeType": "idea", "assigneeId": "cyc-b"})

        # 3. 4-node cycle (D -> A when A -> B -> C -> D exists)
        with self.assertRaises(ValueError):
            db.upsert_stage_assignment({"ideaId": "cyc-a", "stage": "build", "assigneeType": "idea", "assigneeId": "cyc-d"})

        # 4. Cycle via circuit_flows (D -> A)
        with self.assertRaises(ValueError):
            db.upsert_circuit_flow({
                "ideaId": "cyc-a",
                "fromNodeType": "idea",
                "fromNodeId": "cyc-d",
                "toNodeType": "idea",
                "toNodeId": "cyc-a",
                "flowType": "data",
                "stage": "build",
            })

        # 5. Cycle via equivalence pool member addition
        db.upsert_equivalence_class({"id": "eq-pool-a", "name": "Pool For A", "domainKind": "provider", "memberEntityIds": ["ent-v1"]})
        db.upsert_stage_assignment({"ideaId": "cyc-a", "stage": "pilot", "assigneeType": "equivalence_class", "assigneeId": "eq-pool-a"})
        with self.assertRaises(ValueError):
            db.set_equivalence_member("eq-pool-a", "idea", "cyc-d")

        # 6. Cycle via swap_stage_assignment (swapping vendor on cyc-a -> cyc-d)
        with self.assertRaises(ValueError):
            db.swap_stage_assignment(sa_vendor["id"], "cyc-d", "idea", cascade_scope="single")

        # 7. Cycle via gemini_bridge v1.5 ingestion
        bad_v15 = {
            "schema_version": "1.5",
            "mode": "research_gap",
            "target_opportunity_id": "cyc-a",
            "idea_as_resource_assignments": [
                {"idea_id": "cyc-a", "sub_idea_id": "cyc-d", "stage": "build"}
            ],
        }
        prev = gemini_bridge.preview_gemini_ingestion(json.dumps(bad_v15))
        self.assertFalse(prev["ok"])
        self.assertTrue(any("Circular" in e or "cycle" in e.lower() for e in prev["errors"]))
        with self.assertRaises(ValueError):
            gemini_bridge.commit_gemini_ingestion(bad_v15, actor="gemini")

        # 8. Cycle via save_full_state rollback
        corrupt_state = db.get_full_state()
        corrupt_state["circuitFlows"].append({
            "id": "cf-corrupt",
            "ideaId": "cyc-a",
            "fromNodeType": "idea",
            "fromNodeId": "cyc-d",
            "toNodeType": "idea",
            "toNodeId": "cyc-a",
            "flowType": "material",
            "stage": "build",
        })
        with self.assertRaises(ValueError):
            db.save_full_state(corrupt_state)
        # Confirm sa_ab is still intact after rollback
        self.assertTrue(any(sa["id"] == sa_ab["id"] for sa in db.list_stage_assignments()))

    def test_03_build_vs_buy_cascade_swaps_zero_mutation_and_apply_parity(self) -> None:
        """Multi-way Build-vs.-Buy swap preview (single/idea/workspace) is read-only and matches apply."""
        httpd, port = self._start_server()
        try:
            # Create vendor + backup vendor + internal sub-idea + buyer + two parent ideas
            self._http_json(port, "POST", "/api/entities", {"id": "e-ext-hi", "name": "Expensive Vendor", "role": "Vendor", "leadTimeDays": 12, "minUnitPrice": 180})
            self._http_json(port, "POST", "/api/entities", {"id": "e-ext-lo", "name": "Cheap Vendor", "role": "Vendor", "leadTimeDays": 4, "minUnitPrice": 40})
            self._http_json(port, "POST", "/api/entities", {"id": "e-buy-main", "name": "Main Buyer", "role": "Buyer", "leadTimeDays": 1})
            self._http_json(port, "POST", "/api/ideas", {"id": "sub-internal", "name": "Internal Module", "oppStatus": "exploring", "outputCapability": "Module", "outputDomain": "digital", "outputUnitCost": 25, "timeToCash": "3 days", "econ": {"sellPrice": 200, "landedBom": 15, "capex": 400, "targetMonthlyUnits": 10}})
            self._http_json(port, "POST", "/api/stage-assignments", {"ideaId": "sub-internal", "stage": "sourcing", "assigneeType": "entity", "assigneeId": "e-ext-lo", "sequenceStep": 1})
            self._http_json(port, "POST", "/api/stage-assignments", {"ideaId": "sub-internal", "stage": "distribution", "assigneeType": "entity", "assigneeId": "e-buy-main", "sequenceStep": 2})

            self._http_json(port, "POST", "/api/ideas", {"id": "parent-one", "name": "Parent One", "oppStatus": "exploring", "econ": {"sellPrice": 900, "landedBom": 400, "scrapPct": 0, "capex": 500, "targetMonthlyUnits": 10}})
            self._http_json(port, "POST", "/api/ideas", {"id": "parent-two", "name": "Parent Two", "oppStatus": "exploring", "econ": {"sellPrice": 700, "landedBom": 20, "scrapPct": 0, "capex": 500, "targetMonthlyUnits": 10}})

            _, sa1_res = self._http_json(port, "POST", "/api/stage-assignments", {"ideaId": "parent-one", "stage": "sourcing", "assigneeType": "entity", "assigneeId": "e-ext-hi", "sequenceStep": 1})
            _, sa2_res = self._http_json(port, "POST", "/api/stage-assignments", {"ideaId": "parent-one", "stage": "build", "assigneeType": "entity", "assigneeId": "e-ext-hi", "sequenceStep": 2})
            self._http_json(port, "POST", "/api/stage-assignments", {"ideaId": "parent-one", "stage": "distribution", "assigneeType": "entity", "assigneeId": "e-buy-main", "sequenceStep": 3})
            self._http_json(port, "POST", "/api/stage-assignments", {"ideaId": "parent-two", "stage": "build", "assigneeType": "entity", "assigneeId": "e-ext-hi", "sequenceStep": 1})
            self._http_json(port, "POST", "/api/stage-assignments", {"ideaId": "parent-two", "stage": "distribution", "assigneeType": "entity", "assigneeId": "e-buy-main", "sequenceStep": 2})

            sa1_id = sa1_res["assignment"]["id"]
            sa2_id = sa2_res["assignment"]["id"]

            # Snapshot DB before previews
            snap_before = db.get_full_state()

            # Single-slot preview: entity -> internal sub-idea (Build vs Buy)
            st, prev_single = self._http_json(port, "POST", f"/api/stage-assignments/{sa1_id}/swap/preview", {"newAssigneeId": "sub-internal", "newAssigneeType": "idea", "cascadeScope": "single"})
            self.assertEqual(st, 200)
            self.assertTrue(prev_single["ok"])
            self.assertEqual(prev_single["affectedAssignmentIds"], [sa1_id])
            self.assertLess(prev_single["deltas"]["variableCostDelta"], 0)

            # Idea-wide preview: affects both sa1 and sa2 on parent-one
            st, prev_idea = self._http_json(port, "POST", f"/api/stage-assignments/{sa1_id}/swap/preview", {"newAssigneeId": "e-ext-lo", "newAssigneeType": "entity", "cascadeScope": "idea"})
            self.assertEqual(st, 200)
            self.assertEqual(set(prev_idea["affectedAssignmentIds"]), {sa1_id, sa2_id})
            self.assertEqual(prev_idea["deltas"]["directBomDelta"], (40 - 180) * 2)

            # Workspace-wide preview: affects parent-one AND parent-two
            st, prev_ws = self._http_json(port, "POST", f"/api/stage-assignments/{sa1_id}/swap/preview", {"newAssigneeId": "e-ext-lo", "newAssigneeType": "entity", "cascadeScope": "workspace"})
            self.assertEqual(st, 200)
            self.assertEqual(set(prev_ws["affectedIdeaIds"]), {"parent-one", "parent-two"})

            # Assert 100% read-only across all 3 previews
            self.assertEqual(db.get_full_state()["stageAssignments"], snap_before["stageAssignments"])

            # Apply Build-vs.-Buy single swap & verify CapEx / sub-idea composition + explicit-flow swap parity
            st, apply_res = self._http_json(port, "POST", f"/api/stage-assignments/{sa1_id}/swap", {"newAssigneeId": "sub-internal", "newAssigneeType": "idea", "cascadeScope": "single", "reason": "In-house module"})
            self.assertEqual(st, 200)
            self.assertTrue(apply_res["ok"])
            self.assertEqual(prev_single["deltas"]["directBomDelta"], 25 - 180)
            st, live_circ = self._http_json(port, "GET", "/api/ideas/parent-one/circuit")
            self.assertEqual(st, 200)
            self.assertEqual(live_circ["evaluation"]["circuitCapex"], prev_single["after"]["circuitCapex"])
            self.assertIn("sub-internal", live_circ["evaluation"]["subIdeaIds"])

            # With explicit priced circuitFlow on parent-two, entity->entity preview.after matches live_p2 identically
            self._http_json(port, "POST", "/api/circuit-flows", {"ideaId": "parent-two", "fromNodeType": "entity", "fromNodeId": "e-ext-hi", "toNodeType": "idea", "toNodeId": "parent-two", "flowType": "material", "stage": "build", "unitValueUsd": 180, "latencyDays": 12})
            self._http_json(port, "POST", "/api/circuit-flows", {"ideaId": "parent-two", "fromNodeType": "entity", "fromNodeId": "e-buy-main", "toNodeType": "idea", "toNodeId": "parent-two", "flowType": "revenue", "stage": "distribution", "unitValueUsd": 700, "latencyDays": 1})
            p2_sa = next(sa for sa in db.list_stage_assignments(idea_id="parent-two") if sa["assigneeId"] == "e-ext-hi")
            st, prev_p2 = self._http_json(port, "POST", f"/api/stage-assignments/{p2_sa['id']}/swap/preview", {"newAssigneeId": "e-ext-lo", "newAssigneeType": "entity", "cascadeScope": "single"})
            self.assertEqual(st, 200)
            st, apply_p2 = self._http_json(port, "POST", f"/api/stage-assignments/{p2_sa['id']}/swap", {"newAssigneeId": "e-ext-lo", "newAssigneeType": "entity", "cascadeScope": "single"})
            self.assertEqual(st, 200)
            self.assertTrue(apply_p2["ok"])
            st, live_p2 = self._http_json(port, "GET", "/api/ideas/parent-two/circuit")
            self.assertEqual(st, 200)
            self.assertEqual(live_p2["evaluation"]["circuitDirectBom"], prev_p2["after"]["circuitDirectBom"])
            self.assertEqual(live_p2["evaluation"]["circuitCapex"], prev_p2["after"]["circuitCapex"])
            self.assertEqual(live_p2["evaluation"]["verdict"], prev_p2["after"]["verdict"])
        finally:
            httpd.shutdown()
            httpd.server_close()

    def test_04_100plus_node_dense_scale_stress(self) -> None:
        """105+ node dense graph/circuit scale stress evaluated in Python and GET /api/patterns."""
        st = db.get_full_state()
        for i in range(40):
            st["entities"].append({"id": f"scale-ent-{i:02d}", "name": f"Scale Vendor {i}", "role": "Buyer" if i % 4 == 0 else "Vendor", "leadTimeDays": 2 + (i % 5), "minUnitPrice": 15 + i})
        for i in range(35):
            st["resources"].append({"id": f"scale-res-{i:02d}", "name": f"Scale Asset {i}", "category": "equipment" if i % 3 == 0 else "component", "resourceDomain": "physical", "unitCost": 200 + i * 25, "isStandalone": True})
        for i in range(32):
            iid = f"scale-idea-{i:02d}"
            st["candidates"].append({"id": iid, "name": f"Scale Idea {i}", "track": "SaaS & Workflow", "oppStatus": "exploring", "timeToCash": "20 days", "econ": {"sellPrice": 800 + i * 20, "landedBom": 30 + i, "scrapPct": 2, "capex": 700 + i * 40, "targetMonthlyUnits": 10}})
            sup_e = f"scale-ent-{(i * 4 + 1) % 40:02d}"
            buy_e = f"scale-ent-{(i * 4) % 40:02d}"
            res_i = f"scale-res-{i % 35:02d}"
            st["stageAssignments"].extend([
                {"id": f"ssa-{i}-1", "ideaId": iid, "stage": "sourcing", "assigneeType": "entity", "assigneeId": sup_e, "sequenceStep": 1},
                {"id": f"ssa-{i}-2", "ideaId": iid, "stage": "build", "assigneeType": "resource", "assigneeId": res_i, "sequenceStep": 2},
                {"id": f"ssa-{i}-3", "ideaId": iid, "stage": "distribution", "assigneeType": "entity", "assigneeId": buy_e, "sequenceStep": 3},
            ])
            st["circuitFlows"].extend([
                {"id": f"scf-{i}-1", "ideaId": iid, "fromNodeType": "entity", "fromNodeId": sup_e, "toNodeType": "resource", "toNodeId": res_i, "flowType": "material", "stage": "sourcing", "unitValueUsd": 15, "latencyDays": 2},
                {"id": f"scf-{i}-2", "ideaId": iid, "fromNodeType": "resource", "fromNodeId": res_i, "toNodeType": "idea", "toNodeId": iid, "flowType": "material", "stage": "build", "unitValueUsd": 25, "latencyDays": 2},
                {"id": f"scf-{i}-3", "ideaId": iid, "fromNodeType": "entity", "fromNodeId": buy_e, "toNodeType": "idea", "toNodeId": iid, "flowType": "revenue", "stage": "distribution", "unitValueUsd": 800 + i * 20, "latencyDays": 1},
            ])
            if i > 0 and i % 4 == 0:
                sub_i = f"scale-idea-{i - 1:02d}"
                st["stageAssignments"].append({"id": f"ssa-{i}-sub", "ideaId": iid, "stage": "prototype", "assigneeType": "idea", "assigneeId": sub_i, "sequenceStep": 0})
                st["circuitFlows"].append({"id": f"scf-{i}-sub", "ideaId": iid, "fromNodeType": "idea", "fromNodeId": sub_i, "toNodeType": "idea", "toNodeId": iid, "flowType": "data", "stage": "prototype", "unitValueUsd": 10, "latencyDays": 1})

        db.save_full_state(st)
        t0 = time.monotonic()
        evals = meta_loader.evaluate_all_circuits({
            "candidates": st["candidates"],
            "entities": st["entities"],
            "resources": st["resources"],
            "equivalenceClasses": st["equivalenceClasses"],
            "stageAssignments": st["stageAssignments"],
            "circuitFlows": st["circuitFlows"],
            "selfGraph": st["selfGraph"],
            "profile": st["profile"],
        })
        elapsed = time.monotonic() - t0
        self.assertGreaterEqual(len(evals), 35)
        self.assertLess(elapsed, 5.0, f"105+ node dense evaluation took too long: {elapsed:.2f}s")

        httpd, port = self._start_server()
        try:
            code, pat = self._http_json(port, "GET", "/api/patterns")
            self.assertEqual(code, 200)
            self.assertGreaterEqual(len(pat["circuitEvaluations"]), 35)
            self.assertGreaterEqual(len(pat["circuitFlows"]), 100)
            self.assertGreaterEqual(len(pat["patterns"]["graph"]["nodes"]), 105)
        finally:
            httpd.shutdown()
            httpd.server_close()

    def test_05_all_5_verdicts_defects_and_sync_circuit_econ_roundtrip(self) -> None:
        """All 5 verdicts, DISCONNECTED_FLOW, UNBACKED_SUB_IDEA, spofFuses, highResistanceHops, and sync-circuit-econ + manual override."""
        # Verify sample dataset deterministic showcase first
        soc2 = domain_service.get_idea_circuit("opp-soc2-drift")["evaluation"]
        dental = domain_service.get_idea_circuit("opp-dental-denials")["evaluation"]
        cnc = domain_service.get_idea_circuit("opp-cnc-spindle")["evaluation"]
        self.assertEqual(soc2["verdict"], "CLOSED_PROFITABLE")
        self.assertEqual(dental["verdict"], "CLOSED_FRAGILE")
        self.assertTrue(len(dental["circuitDefects"]["spofFuses"]) >= 1)
        self.assertEqual(cnc["verdict"], "OPEN_NO_DEMAND")

        # Test OPEN_NO_SUPPLY, DISCONNECTED_FLOW, UNBACKED_SUB_IDEA, HIGH_LATENCY_FLOW, HIGH_COST_FLOW, CASH_STALLED, and sync roundtrip
        httpd, port = self._start_server()
        try:
            self._http_json(port, "POST", "/api/entities", {"id": "e-sup-ok", "name": "Fast Supplier", "role": "Vendor", "leadTimeDays": 3})
            self._http_json(port, "POST", "/api/entities", {"id": "e-buy-ok", "name": "Fast Buyer", "role": "Buyer", "leadTimeDays": 1})
            self._http_json(port, "POST", "/api/resources", {"id": "r-mid", "name": "Mid Buffer", "category": "component", "resourceDomain": "physical", "unitCost": 10})

            # 1. OPEN_NO_SUPPLY + DISCONNECTED_FLOW (flow doesn't reach idea)
            self._http_json(port, "POST", "/api/ideas", {"id": "v-disc-sup", "name": "Disconnected Supply", "oppStatus": "exploring", "econ": {"sellPrice": 500, "capex": 300}})
            self._http_json(port, "POST", "/api/stage-assignments", {"ideaId": "v-disc-sup", "stage": "sourcing", "assigneeType": "entity", "assigneeId": "e-sup-ok"})
            self._http_json(port, "POST", "/api/stage-assignments", {"ideaId": "v-disc-sup", "stage": "distribution", "assigneeType": "entity", "assigneeId": "e-buy-ok"})
            self._http_json(port, "POST", "/api/circuit-flows", {"ideaId": "v-disc-sup", "fromNodeType": "entity", "fromNodeId": "e-sup-ok", "toNodeType": "resource", "toNodeId": "r-mid", "flowType": "material", "stage": "sourcing"})
            self._http_json(port, "POST", "/api/circuit-flows", {"ideaId": "v-disc-sup", "fromNodeType": "entity", "fromNodeId": "e-buy-ok", "toNodeType": "idea", "toNodeId": "v-disc-sup", "flowType": "revenue", "stage": "distribution", "unitValueUsd": 500})
            st, disc_res = self._http_json(port, "GET", "/api/ideas/v-disc-sup/circuit")
            self.assertEqual(st, 200)
            self.assertEqual(disc_res["evaluation"]["verdict"], "OPEN_NO_SUPPLY")
            self.assertTrue(any(m["code"] == "DISCONNECTED_FLOW" for m in disc_res["evaluation"]["circuitDefects"]["missingHops"]))

            # 2. UNBACKED_SUB_IDEA when parent composes OPEN_NO_SUPPLY idea
            self._http_json(port, "POST", "/api/ideas", {"id": "v-parent-unbacked", "name": "Parent Unbacked", "oppStatus": "exploring", "econ": {"sellPrice": 1200, "capex": 400}})
            self._http_json(port, "POST", "/api/stage-assignments", {"ideaId": "v-parent-unbacked", "stage": "build", "assigneeType": "idea", "assigneeId": "v-disc-sup"})
            self._http_json(port, "POST", "/api/stage-assignments", {"ideaId": "v-parent-unbacked", "stage": "distribution", "assigneeType": "entity", "assigneeId": "e-buy-ok"})
            st, unb_res = self._http_json(port, "GET", "/api/ideas/v-parent-unbacked/circuit")
            self.assertEqual(st, 200)
            self.assertTrue(any(m["code"] == "UNBACKED_SUB_IDEA" for m in unb_res["evaluation"]["circuitDefects"]["missingHops"]))
            self.assertEqual(unb_res["evaluation"]["verdict"], "OPEN_NO_SUPPLY")

            # 3. CASH_STALLED + highResistanceHops (>14d latency & >70% sellPrice) + sync-circuit-econ roundtrip
            self._http_json(port, "POST", "/api/ideas", {
                "id": "v-sync-idea",
                "name": "Sync Roundtrip Idea",
                "oppStatus": "exploring",
                "econ": {"sellPrice": 500, "landedBom": 30, "scrapPct": 0, "capex": 400, "targetMonthlyUnits": 10},
                "resources": {
                    "capexItems": [{"name": "Base Rig", "category": "equipment", "qty": 1, "unitCost": 400, "lineTotal": 400}],
                    "bomItems": [{"name": "Base Part", "category": "component", "qty": 1, "unitCost": 30, "lineTotal": 30}],
                    "workingCapitalItems": [],
                },
            })
            self._http_json(port, "POST", "/api/stage-assignments", {"ideaId": "v-sync-idea", "stage": "sourcing", "assigneeType": "entity", "assigneeId": "e-sup-ok"})
            self._http_json(port, "POST", "/api/stage-assignments", {"ideaId": "v-sync-idea", "stage": "distribution", "assigneeType": "entity", "assigneeId": "e-buy-ok"})
            self._http_json(port, "POST", "/api/circuit-flows", {"ideaId": "v-sync-idea", "fromNodeType": "entity", "fromNodeId": "e-sup-ok", "toNodeType": "idea", "toNodeId": "v-sync-idea", "flowType": "material", "stage": "sourcing", "unitValueUsd": 440, "latencyDays": 20})
            self._http_json(port, "POST", "/api/circuit-flows", {"ideaId": "v-sync-idea", "fromNodeType": "entity", "fromNodeId": "e-sup-ok", "toNodeType": "idea", "toNodeId": "v-sync-idea", "flowType": "capital", "stage": "finance", "unitValueUsd": 600, "latencyDays": 1})
            self._http_json(port, "POST", "/api/circuit-flows", {"ideaId": "v-sync-idea", "fromNodeType": "entity", "fromNodeId": "e-buy-ok", "toNodeType": "idea", "toNodeId": "v-sync-idea", "flowType": "revenue", "stage": "distribution", "unitValueUsd": 500, "latencyDays": 1})

            st, sync_res = self._http_json(port, "POST", "/api/ideas/v-sync-idea/sync-circuit-econ", {})
            self.assertEqual(st, 200)
            self.assertEqual(sync_res["econ"]["capex"], 1000)
            # Rational "replace" BOM default: explicit material flow ($440) replaces ballpark baseline ($30), preventing double-count!
            self.assertEqual(sync_res["econ"]["landedBom"], 440)
            self.assertEqual(sync_res["econ"]["lastSyncedPreSyncCapex"], 400)
            self.assertEqual(sync_res["econ"]["lastSyncedPreSyncBom"], 30)

            # Switching BOM mode to "additive" via HTTP endpoint explicitly adds flow ($440) on top of baseline ($30) -> $470 and warns
            st_add, add_res = self._http_json(port, "POST", "/api/ideas/v-sync-idea/bom-mode", {"bomCostMode": "additive"})
            self.assertEqual(st_add, 200)
            self.assertEqual(add_res["bomCostMode"], "additive")
            self.assertEqual(add_res["evaluation"]["circuitDirectBom"], 470)
            self.assertTrue(add_res["evaluation"]["bomDoubleCountWarning"]["detected"])
            # Switch back to "replace"
            st_rep, rep_res = self._http_json(port, "POST", "/api/ideas/v-sync-idea/bom-mode", {"bomCostMode": "replace"})
            self.assertEqual(st_rep, 200)
            self.assertEqual(rep_res["evaluation"]["circuitDirectBom"], 440)
            self.assertIsNone(rep_res["evaluation"]["bomDoubleCountWarning"])

            # Re-evaluating coherence warnings after sync must NOT produce false COHERENCE_RESOURCE_ECON_DELTA
            cand_after = next(c for c in db.read_state_readonly()["candidates"] if c["id"] == "v-sync-idea")
            coh = meta_loader.audit_score_coherence(cand_after)
            self.assertFalse(any(w["code"] == "COHERENCE_RESOURCE_ECON_DELTA" for w in coh))
            # Check highResistanceHops & CASH_STALLED (380 > 0.7*500, latency 20 > 14, and GM < 15%)
            ev_sync = sync_res["evaluation"]
            self.assertEqual(ev_sync["verdict"], "CASH_STALLED")
            hr_codes = {h["code"] for h in ev_sync["circuitDefects"]["highResistanceHops"]}
            self.assertIn("HIGH_LATENCY_FLOW", hr_codes)
            self.assertIn("HIGH_COST_FLOW", hr_codes)

            # Manual override immediately overrides pre-sync baseline cleanly
            cand_after["econ"]["capex"] = 2500
            db.upsert_idea(cand_after)
            ev_override = domain_service.get_idea_circuit("v-sync-idea")["evaluation"]
            self.assertEqual(ev_override["baselineCapex"], 2500)
        finally:
            httpd.shutdown()
            httpd.server_close()

    def test_06_concurrent_wal_mutations_and_delete_idea_cleanup(self) -> None:
        """Concurrent threads/HTTP mutations against SQLite WAL + db.delete_idea() dangling ref cleanup."""
        httpd, port = self._start_server()
        errors: list[str] = []
        try:
            self._http_json(port, "POST", "/api/ideas", {"id": "conc-sub", "name": "Concurrent Sub", "oppStatus": "exploring", "econ": {"sellPrice": 300, "capex": 200}})
            self._http_json(port, "POST", "/api/ideas", {"id": "conc-parent", "name": "Concurrent Parent", "oppStatus": "exploring", "econ": {"sellPrice": 800, "capex": 400}})
            self._http_json(port, "POST", "/api/entities", {"id": "conc-ent", "name": "Conc Vendor", "role": "Vendor"})
            self._http_json(port, "POST", "/api/equivalence-classes", {"id": "conc-eq", "name": "Conc Pool", "domainKind": "provider", "memberEntityIds": ["conc-ent"], "memberIdeaIds": ["conc-sub"]})
            self._http_json(port, "POST", "/api/stage-assignments", {"ideaId": "conc-parent", "stage": "build", "assigneeType": "idea", "assigneeId": "conc-sub"})

            def _worker(idx: int) -> None:
                try:
                    st1, r1 = self._http_json(port, "POST", "/api/circuit-flows", {
                        "id": f"cf-conc-{idx}",
                        "ideaId": "conc-parent",
                        "fromNodeType": "entity",
                        "fromNodeId": "conc-ent",
                        "toNodeType": "idea",
                        "toNodeId": "conc-parent",
                        "flowType": "material",
                        "stage": "sourcing",
                        "unitValueUsd": 10 + idx,
                    })
                    if st1 != 200 or not r1.get("ok"):
                        errors.append(f"flow-{idx}: {st1} {r1}")
                    st2, r2 = self._http_json(port, "PUT", "/api/canvas-layout", {
                        "viewKey": "circuit",
                        "positions": [{"nodeKey": f"entity:conc-ent-{idx}", "x": 100 + idx * 5, "y": 200}],
                    })
                    if st2 != 200 or not r2.get("ok"):
                        errors.append(f"layout-{idx}: {st2} {r2}")
                    st3, r3 = self._http_json(port, "POST", "/api/thoughts", {
                        "id": f"th-conc-{idx}",
                        "title": f"Concurrent Thought {idx}",
                        "linkedResourceKeys": ["entity:conc-ent", "idea:conc-sub"],
                    })
                    if st3 != 200 or not r3.get("ok"):
                        errors.append(f"thought-{idx}: {st3} {r3}")
                except Exception as exc:
                    errors.append(f"exc-{idx}: {exc}")

            threads = [threading.Thread(target=_worker, args=(i,)) for i in range(8)]
            for t in threads:
                t.start()
            for t in threads:
                t.join(timeout=15)

            self.assertEqual(errors, [], f"Concurrent WAL mutation errors: {errors}")
            self.assertGreaterEqual(len(db.list_circuit_flows(idea_id="conc-parent")), 8)

            # Wire explicit flow from conc-sub -> conc-parent and pin layout for conc-sub
            db.upsert_circuit_flow({
                "id": "cf-sub-ref",
                "ideaId": "conc-parent",
                "fromNodeType": "idea",
                "fromNodeId": "conc-sub",
                "toNodeType": "idea",
                "toNodeId": "conc-parent",
                "flowType": "data",
                "stage": "build",
            })
            db.save_canvas_layout("focus:conc-sub", [{"nodeKey": "idea:conc-sub", "x": 150, "y": 150}])
            db.save_canvas_layout("circuit", [{"nodeKey": "idea:conc-sub", "x": 250, "y": 250}])

            # Deleting conc-sub MUST clean up dangling stage_assignments, equivalence_members, circuit_flows, canvas_layouts
            self.assertTrue(db.delete_idea("conc-sub"))
            self.assertFalse(any(sa["assigneeType"] == "idea" and sa["assigneeId"] == "conc-sub" for sa in db.list_stage_assignments()))
            eq = next(ec for ec in db.list_equivalence_classes() if ec["id"] == "conc-eq")
            self.assertNotIn("conc-sub", eq.get("memberIdeaIds", []))
            self.assertFalse(any(cf["fromNodeType"] == "idea" and cf["fromNodeId"] == "conc-sub" for cf in db.list_circuit_flows()))
            layouts = db.get_canvas_layouts()
            self.assertNotIn("focus:conc-sub", layouts)
            self.assertNotIn("idea:conc-sub", layouts.get("circuit", {}))
        finally:
            httpd.shutdown()
            httpd.server_close()

    def test_07_mcp_three_new_tools_http_and_offline(self) -> None:
        """Phase 2, Phase 3 & Phase 4 MCP tools (32 total) via HTTP /mcp & offline SQLite."""
        # 1. Offline mode (use_http=False)
        bridge = aibo_mcp.VentureOSBridge(use_http=False)
        tools_list = aibo_mcp.handle_rpc_message({"jsonrpc": "2.0", "id": 1, "method": "tools/list", "params": {}}, bridge)
        assert tools_list is not None
        tool_names = {t["name"] for t in tools_list["result"]["tools"]}
        self.assertEqual(len(tool_names), 32)
        for tname in (
            "aibo_get_idea_circuit",
            "aibo_wire_circuit_flow",
            "aibo_derive_idea_from_resources",
            "aibo_synthesize_reverse_circuits",
            "aibo_simulate_cash_cycle",
            "aibo_get_portfolio_leverage_and_salvage",
            "aibo_simulate_node_shock",
            "aibo_plan_portfolio_sequence",
            "aibo_log_circuit_actuals_and_variance",
        ):
            self.assertIn(tname, tool_names)

        r_get = aibo_mcp.handle_rpc_message(
            {
                "jsonrpc": "2.0",
                "id": 2,
                "method": "tools/call",
                "params": {"name": "aibo_get_idea_circuit", "arguments": {"opportunity_id": "opp-soc2-drift"}},
            },
            bridge,
        )
        assert r_get is not None
        p_get = json.loads(r_get["result"]["content"][0]["text"])
        self.assertTrue(p_get["ok"])
        self.assertEqual(p_get["evaluation"]["verdict"], "CLOSED_PROFITABLE")

        r_wire = aibo_mcp.handle_rpc_message(
            {
                "jsonrpc": "2.0",
                "id": 3,
                "method": "tools/call",
                "params": {
                    "name": "aibo_wire_circuit_flow",
                    "arguments": {
                        "idea_id": "opp-cnc-spindle",
                        "from_node_type": "entity",
                        "from_node_id": "ent-cnc-precision",
                        "to_node_type": "idea",
                        "to_node_id": "opp-cnc-spindle",
                        "flow_type": "material",
                        "stage": "build",
                        "unit_value_usd": 120,
                        "latency_days": 5,
                    },
                },
            },
            bridge,
        )
        assert r_wire is not None
        p_wire = json.loads(r_wire["result"]["content"][0]["text"])
        self.assertTrue(p_wire["ok"])
        self.assertEqual(p_wire["circuitFlow"]["flowType"], "material")

        r_drv = aibo_mcp.handle_rpc_message(
            {
                "jsonrpc": "2.0",
                "id": 4,
                "method": "tools/call",
                "params": {
                    "name": "aibo_derive_idea_from_resources",
                    "arguments": {
                        "node_keys": ["entity:ent-partner-cpa", "idea:opp-soc2-drift"],
                        "title": "MCP Offline Derived Circuit",
                        "stage": "build",
                        "flow_type": "data",
                    },
                },
            },
            bridge,
        )
        assert r_drv is not None
        p_drv = json.loads(r_drv["result"]["content"][0]["text"])
        self.assertTrue(p_drv["ok"])
        self.assertIn("idea", p_drv)
        self.assertGreaterEqual(len(p_drv["circuitFlows"]), 1)

        # Offline Phase 3 tools (#27..#29)
        r_synth_off = aibo_mcp.handle_rpc_message(
            {
                "jsonrpc": "2.0",
                "id": 5,
                "method": "tools/call",
                "params": {"name": "aibo_synthesize_reverse_circuits", "arguments": {"limit": 5, "min_score": 0}},
            },
            bridge,
        )
        assert r_synth_off is not None
        p_synth_off = json.loads(r_synth_off["result"]["content"][0]["text"])
        self.assertTrue(p_synth_off["ok"])
        self.assertIsInstance(p_synth_off.get("blueprints"), list)

        r_ccc_off = aibo_mcp.handle_rpc_message(
            {
                "jsonrpc": "2.0",
                "id": 6,
                "method": "tools/call",
                "params": {
                    "name": "aibo_simulate_cash_cycle",
                    "arguments": {"opportunity_id": "opp-soc2-drift", "overrides": {"buyerDepositPct": 50}},
                },
            },
            bridge,
        )
        assert r_ccc_off is not None
        p_ccc_off = json.loads(r_ccc_off["result"]["content"][0]["text"])
        self.assertTrue(p_ccc_off["ok"])
        self.assertEqual(len(p_ccc_off["dailyCashCurve"]), 91)

        r_lev_off = aibo_mcp.handle_rpc_message(
            {
                "jsonrpc": "2.0",
                "id": 7,
                "method": "tools/call",
                "params": {"name": "aibo_get_portfolio_leverage_and_salvage", "arguments": {"opportunity_id": "opp-soc2-drift"}},
            },
            bridge,
        )
        assert r_lev_off is not None
        p_lev_off = json.loads(r_lev_off["result"]["content"][0]["text"])
        self.assertTrue(p_lev_off["ok"])
        self.assertIn("portfolioLeverage", p_lev_off)
        self.assertIn("salvageManifest", p_lev_off)

        # 2. Live Streamable HTTP POST /mcp with Bearer auth + job_id consult trace
        httpd, port = self._start_server()
        try:
            job = research_queue.enqueue_job(job_type="research_gap", opportunity_id="opp-soc2-drift", target_runner="antigravity")["job"]
            jid = job["id"]
            auth_headers = {"Authorization": f"Bearer {os.environ['AIBO_MCP_TOKEN']}"}

            st1, m_get = self._http_json(port, "POST", "/mcp", {
                "jsonrpc": "2.0",
                "id": 10,
                "method": "tools/call",
                "params": {"name": "aibo_get_idea_circuit", "arguments": {"opportunity_id": "opp-dental-denials", "job_id": jid}},
            }, headers=auth_headers)
            self.assertEqual(st1, 200)
            m_get_data = json.loads(m_get["result"]["content"][0]["text"])
            self.assertEqual(m_get_data["evaluation"]["verdict"], "CLOSED_FRAGILE")

            st2, m_wire = self._http_json(port, "POST", "/mcp", {
                "jsonrpc": "2.0",
                "id": 11,
                "method": "tools/call",
                "params": {
                    "name": "aibo_wire_circuit_flow",
                    "arguments": {
                        "idea_id": "opp-dental-denials",
                        "from_node_type": "entity",
                        "from_node_id": "ent-partner-cpa",
                        "to_node_type": "idea",
                        "to_node_id": "opp-dental-denials",
                        "flow_type": "agency",
                        "stage": "pilot",
                        "unit_value_usd": 15,
                        "latency_days": 2,
                        "job_id": jid,
                    },
                },
            }, headers=auth_headers)
            self.assertEqual(st2, 200)
            m_wire_data = json.loads(m_wire["result"]["content"][0]["text"])
            self.assertTrue(m_wire_data["ok"])

            st3, m_drv = self._http_json(port, "POST", "/mcp", {
                "jsonrpc": "2.0",
                "id": 12,
                "method": "tools/call",
                "params": {
                    "name": "aibo_derive_idea_from_resources",
                    "arguments": {
                        "node_keys": ["entity:ent-buyer-saas-cto", "idea:opp-soc2-drift"],
                        "title": "MCP HTTP Derived Circuit",
                        "job_id": jid,
                    },
                },
            }, headers=auth_headers)
            self.assertEqual(st3, 200)
            m_drv_data = json.loads(m_drv["result"]["content"][0]["text"])
            self.assertTrue(m_drv_data["ok"])

            # Live HTTP /mcp calls for Phase 3 tools (#27..#29)
            st4, m_synth = self._http_json(port, "POST", "/mcp", {
                "jsonrpc": "2.0",
                "id": 13,
                "method": "tools/call",
                "params": {"name": "aibo_synthesize_reverse_circuits", "arguments": {"limit": 5, "min_score": 0, "job_id": jid}},
            }, headers=auth_headers)
            self.assertEqual(st4, 200)
            self.assertTrue(json.loads(m_synth["result"]["content"][0]["text"])["ok"])

            st5, m_ccc = self._http_json(port, "POST", "/mcp", {
                "jsonrpc": "2.0",
                "id": 14,
                "method": "tools/call",
                "params": {
                    "name": "aibo_simulate_cash_cycle",
                    "arguments": {"opportunity_id": "opp-soc2-drift", "overrides": {"billingCadenceOverride": "annual"}, "job_id": jid},
                },
            }, headers=auth_headers)
            self.assertEqual(st5, 200)
            self.assertTrue(json.loads(m_ccc["result"]["content"][0]["text"])["ok"])

            st6, m_lev = self._http_json(port, "POST", "/mcp", {
                "jsonrpc": "2.0",
                "id": 15,
                "method": "tools/call",
                "params": {"name": "aibo_get_portfolio_leverage_and_salvage", "arguments": {"opportunity_id": "opp-soc2-drift", "job_id": jid}},
            }, headers=auth_headers)
            self.assertEqual(st6, 200)
            self.assertTrue(json.loads(m_lev["result"]["content"][0]["text"])["ok"])

            # Verify consult trace recorded on job
            job_after = db.get_research_job(jid)
            assert job_after is not None
            consulted_tools = [
                ev.get("details", {}).get("tool")
                for ev in job_after.get("events", [])
                if ev.get("eventType") == "mcp_consult"
            ]
            self.assertIn("aibo_get_idea_circuit", consulted_tools)
            self.assertIn("aibo_wire_circuit_flow", consulted_tools)
            self.assertIn("aibo_derive_idea_from_resources", consulted_tools)
            self.assertIn("aibo_synthesize_reverse_circuits", consulted_tools)
            self.assertIn("aibo_simulate_cash_cycle", consulted_tools)
            self.assertIn("aibo_get_portfolio_leverage_and_salvage", consulted_tools)
        finally:
            httpd.shutdown()
            httpd.server_close()

    def test_08_gate2_regression_snapshot_rollback_on_cycle(self) -> None:
        """db.init_db() rolls back cyclic SNAPSHOT_PATH cleanly via SAVEPOINT and falls back to seed."""
        snap = db.get_full_state()
        snap["candidates"] = [
            {"id": "snap-a", "name": "Snap A", "oppStatus": "exploring", "econ": {"sellPrice": 500, "capex": 200}},
            {"id": "snap-b", "name": "Snap B", "oppStatus": "exploring", "econ": {"sellPrice": 500, "capex": 200}},
        ]
        snap["stageAssignments"] = [
            {"id": "sa-snap-1", "ideaId": "snap-a", "stage": "build", "assigneeType": "idea", "assigneeId": "snap-b"},
            {"id": "sa-snap-2", "ideaId": "snap-b", "stage": "build", "assigneeType": "idea", "assigneeId": "snap-a"},
        ]
        db.DB_PATH.unlink(missing_ok=True)
        db.SNAPSHOT_PATH.write_text(json.dumps(snap), encoding="utf-8")

        db.init_db()
        restored = db.read_state_readonly()
        cand_ids = {c["id"] for c in restored.get("candidates", [])}
        self.assertNotIn("snap-a", cand_ids, "Failed cyclic snapshot must roll back completely via SAVEPOINT")
        self.assertEqual(cand_ids, set(), "Blank-slate seed fallback must leave 0 candidates")

    def test_09_gate2_regression_swap_mirrors_flows_and_unpooled_cascades(self) -> None:
        """db.swap_stage_assignment() mirrors circuit_flows endpoints and cascades idea & workspace scopes even without eq_id."""
        httpd, port = self._start_server()
        try:
            self._http_json(port, "POST", "/api/entities", {"id": "e-sw-old", "name": "Old Vendor", "role": "Vendor", "leadTimeDays": 8, "minUnitPrice": 180})
            self._http_json(port, "POST", "/api/entities", {"id": "e-sw-buy", "name": "Swap Buyer", "role": "Buyer", "leadTimeDays": 1})
            self._http_json(port, "POST", "/api/ideas", {"id": "sub-sw-int", "name": "Internal Sub", "oppStatus": "exploring", "outputUnitCost": 30, "timeToCash": "2 days", "econ": {"sellPrice": 300, "landedBom": 15, "capex": 400}})
            self._http_json(port, "POST", "/api/stage-assignments", {"ideaId": "sub-sw-int", "stage": "sourcing", "assigneeType": "entity", "assigneeId": "e-sw-old"})
            self._http_json(port, "POST", "/api/stage-assignments", {"ideaId": "sub-sw-int", "stage": "distribution", "assigneeType": "entity", "assigneeId": "e-sw-buy"})

            self._http_json(port, "POST", "/api/ideas", {"id": "p-sw-1", "name": "Parent Swap 1", "oppStatus": "exploring", "econ": {"sellPrice": 800, "landedBom": 50, "scrapPct": 0, "capex": 300}})
            self._http_json(port, "POST", "/api/ideas", {"id": "p-sw-2", "name": "Parent Swap 2", "oppStatus": "exploring", "econ": {"sellPrice": 900, "landedBom": 50, "scrapPct": 0, "capex": 300}})

            # Two unpooled slots (equivalenceClassId == "") on p-sw-1 + one on p-sw-2
            _, sa1 = self._http_json(port, "POST", "/api/stage-assignments", {"ideaId": "p-sw-1", "stage": "sourcing", "assigneeType": "entity", "assigneeId": "e-sw-old", "sequenceStep": 1})
            _, sa2 = self._http_json(port, "POST", "/api/stage-assignments", {"ideaId": "p-sw-1", "stage": "build", "assigneeType": "entity", "assigneeId": "e-sw-old", "sequenceStep": 2})
            self._http_json(port, "POST", "/api/stage-assignments", {"ideaId": "p-sw-1", "stage": "distribution", "assigneeType": "entity", "assigneeId": "e-sw-buy", "sequenceStep": 3})
            _, sa_p2 = self._http_json(port, "POST", "/api/stage-assignments", {"ideaId": "p-sw-2", "stage": "build", "assigneeType": "entity", "assigneeId": "e-sw-old", "sequenceStep": 1})
            self._http_json(port, "POST", "/api/stage-assignments", {"ideaId": "p-sw-2", "stage": "distribution", "assigneeType": "entity", "assigneeId": "e-sw-buy", "sequenceStep": 2})

            # Explicit circuit flows from e-sw-old on p-sw-1
            self._http_json(port, "POST", "/api/circuit-flows", {"id": "cf-sw-1", "ideaId": "p-sw-1", "fromNodeType": "entity", "fromNodeId": "e-sw-old", "toNodeType": "idea", "toNodeId": "p-sw-1", "flowType": "material", "stage": "sourcing", "unitValueUsd": 180, "latencyDays": 8})
            self._http_json(port, "POST", "/api/circuit-flows", {"id": "cf-sw-rev", "ideaId": "p-sw-1", "fromNodeType": "entity", "fromNodeId": "e-sw-buy", "toNodeType": "idea", "toNodeId": "p-sw-1", "flowType": "revenue", "stage": "distribution", "unitValueUsd": 800, "latencyDays": 1})

            # 1) Preview entity -> sub-idea with idea scope (unpooled!)
            sa1_id = sa1["assignment"]["id"]
            sa2_id = sa2["assignment"]["id"]
            st, prev = self._http_json(port, "POST", f"/api/stage-assignments/{sa1_id}/swap/preview", {"newAssigneeId": "sub-sw-int", "newAssigneeType": "idea", "cascadeScope": "idea"})
            self.assertEqual(st, 200)
            self.assertEqual(set(prev["affectedAssignmentIds"]), {sa1_id, sa2_id})

            # 2) Apply idea scope without eq_id -> must swap BOTH sa1 & sa2 AND mirror cf-sw-1 to idea:sub-sw-int -> idea:p-sw-1
            st, applied = self._http_json(port, "POST", f"/api/stage-assignments/{sa1_id}/swap", {"newAssigneeId": "sub-sw-int", "newAssigneeType": "idea", "cascadeScope": "idea"})
            self.assertEqual(st, 200)
            self.assertEqual(set(applied["swappedIds"]), {sa1_id, sa2_id})
            flows_p1 = db.list_circuit_flows(idea_id="p-sw-1")
            cf1 = next(f for f in flows_p1 if f["id"] == "cf-sw-1")
            self.assertEqual(cf1["fromNodeType"], "idea")
            self.assertEqual(cf1["fromNodeId"], "sub-sw-int")
            st, live_p1 = self._http_json(port, "GET", "/api/ideas/p-sw-1/circuit")
            self.assertEqual(st, 200)
            self.assertEqual(live_p1["evaluation"]["circuitDirectBom"], prev["after"]["circuitDirectBom"])
            self.assertEqual(live_p1["evaluation"]["circuitCapex"], prev["after"]["circuitCapex"])

            # 3) Workspace scope without eq_id on e-sw-old (now still in sub-sw-int & p-sw-2)
            self._http_json(port, "POST", "/api/entities", {"id": "e-sw-new", "name": "New Vendor", "role": "Vendor", "leadTimeDays": 3, "minUnitPrice": 50})
            sa_p2_id = sa_p2["assignment"]["id"]
            st, ws_applied = self._http_json(port, "POST", f"/api/stage-assignments/{sa_p2_id}/swap", {"newAssigneeId": "e-sw-new", "newAssigneeType": "entity", "cascadeScope": "workspace"})
            self.assertEqual(st, 200)
            self.assertEqual(set(ws_applied["affectedIdeaIds"]), {"sub-sw-int", "p-sw-2"})
        finally:
            httpd.shutdown()
            httpd.server_close()

    def test_10_gate2_regression_bvb_pool_idea_members_no_false_spof(self) -> None:
        """build_resource_graph_intelligence includes memberType=='idea' in swap pools without false isSpof alerts."""
        db.upsert_entity({"id": "ent-bvb-sup", "name": "BvB External Vendor", "role": "Vendor", "leadTimeDays": 5})
        db.upsert_idea({"id": "idea-bvb-sub", "name": "BvB Internal Sub-Idea", "oppStatus": "exploring", "outputCapability": "Internal Feed", "outputDomain": "digital", "outputUnitCost": 22, "timeToCash": "3 days", "econ": {"sellPrice": 300, "capex": 200}})
        db.upsert_idea({"id": "idea-bvb-parent", "name": "BvB Parent", "oppStatus": "exploring", "econ": {"sellPrice": 700, "capex": 300}})
        db.upsert_equivalence_class({
            "id": "eq-bvb-mix",
            "name": "Mixed Build-vs-Buy Pool",
            "domainKind": "provider",
            "members": [{"memberType": "entity", "memberId": "ent-bvb-sup"}],
            "memberIdeaIds": ["idea-bvb-sub"],
        })
        db.upsert_stage_assignment({
            "ideaId": "idea-bvb-parent",
            "stage": "build",
            "assigneeType": "entity",
            "assigneeId": "ent-bvb-sup",
            "equivalenceClassId": "eq-bvb-mix",
        })

        rg = domain_service.get_resource_graph()
        pools = {p["id"]: p for p in rg["correlations"]["equivalenceSwapPools"]}
        self.assertIn("eq-bvb-mix", pools)
        pool = pools["eq-bvb-mix"]
        self.assertEqual(pool["memberCount"], 2)
        self.assertFalse(pool["isSpof"], "1 entity + 1 sub-idea Build-vs.-Buy pool must NOT flag isSpof")
        self.assertTrue(any(m["memberType"] == "idea" and m["memberId"] == "idea-bvb-sub" for m in pool["members"]))
        spof_ids = {s["id"] for s in rg["spofAlerts"]}
        self.assertNotIn("eq-bvb-mix", spof_ids, "Mixed Build-vs.-Buy pool must NOT emit resource_spof alert")

    def test_11_gate2_regression_sync_clears_itemized_divergence(self) -> None:
        """sync_circuit_economics clears COHERENCE_RESOURCE_ECON_DELTA when an itemized idea is manually edited then re-synced."""
        idea_id = "idea-item-resync"
        db.upsert_idea({
            "id": idea_id,
            "name": "Itemized Resync Idea",
            "oppStatus": "exploring",
            "econ": {"sellPrice": 800, "landedBom": 999, "scrapPct": 0, "capex": 9999, "targetMonthlyUnits": 10},
            "resources": {
                "capexItems": [{"name": "Bench Rig", "category": "equipment", "qty": 1, "unitCost": 500, "lineTotal": 500}],
                "bomItems": [{"name": "Core Module", "category": "component", "qty": 1, "unitCost": 45, "lineTotal": 45}],
                "workingCapitalItems": [],
            },
        })
        db.upsert_entity({"id": "e-resync-sup", "name": "Resync Vendor", "role": "Vendor"})
        db.upsert_entity({"id": "e-resync-buy", "name": "Resync Buyer", "role": "Buyer"})
        db.upsert_stage_assignment({"ideaId": idea_id, "stage": "sourcing", "assigneeType": "entity", "assigneeId": "e-resync-sup"})
        db.upsert_stage_assignment({"ideaId": idea_id, "stage": "distribution", "assigneeType": "entity", "assigneeId": "e-resync-buy"})

        synced = domain_service.sync_circuit_economics(idea_id, actor="founder")
        self.assertEqual(synced["econ"]["capex"], 500)
        self.assertEqual(synced["econ"]["landedBom"], 45)
        self.assertEqual(synced["econ"]["lastSyncedPreSyncCapex"], 500)
        self.assertEqual(synced["econ"]["lastSyncedPreSyncBom"], 45)
        cand = next(c for c in db.read_state_readonly()["candidates"] if c["id"] == idea_id)
        coh = meta_loader.audit_score_coherence(cand)
        self.assertFalse(any(w["code"] == "COHERENCE_RESOURCE_ECON_DELTA" for w in coh))

        # Shared-CapEx amortized itemized case: circuitCapex < itemizedTotal
        db.upsert_standalone_resource({"id": "res-shared-cnc", "name": "Shared CNC Bench", "category": "equipment", "unitCost": 1000})
        shared_id = "idea-item-shared-resync"
        peer_id = "idea-item-shared-peer"
        db.upsert_idea({
            "id": shared_id,
            "name": "Shared CapEx Itemized Idea",
            "oppStatus": "exploring",
            "econ": {"sellPrice": 900, "landedBom": 50, "scrapPct": 0, "capex": 1000, "targetMonthlyUnits": 10},
            "resources": {
                "capexItems": [{"name": "Shared CNC Bench", "category": "equipment", "qty": 1, "unitCost": 1000, "lineTotal": 1000, "resourceId": "res-shared-cnc"}],
                "bomItems": [{"name": "Unit Gasket", "category": "component", "qty": 1, "unitCost": 50, "lineTotal": 50}],
                "workingCapitalItems": [],
            },
        })
        db.upsert_idea({
            "id": peer_id,
            "name": "Shared CapEx Peer Idea",
            "oppStatus": "exploring",
            "econ": {"sellPrice": 700, "landedBom": 40, "scrapPct": 0, "capex": 1000, "targetMonthlyUnits": 10},
            "resources": {
                "capexItems": [{"name": "Shared CNC Bench", "category": "equipment", "qty": 1, "unitCost": 1000, "lineTotal": 1000, "resourceId": "res-shared-cnc"}],
                "bomItems": [],
                "workingCapitalItems": [],
            },
        })
        db.upsert_stage_assignment({"ideaId": shared_id, "stage": "build", "assigneeType": "resource", "assigneeId": "res-shared-cnc"})
        db.upsert_stage_assignment({"ideaId": shared_id, "stage": "distribution", "assigneeType": "entity", "assigneeId": "e-resync-buy"})
        db.upsert_stage_assignment({"ideaId": peer_id, "stage": "build", "assigneeType": "resource", "assigneeId": "res-shared-cnc"})

        first_sync = domain_service.sync_circuit_economics(shared_id, actor="founder")
        self.assertEqual(first_sync["econ"]["capex"], 500)
        self.assertEqual(first_sync["econ"]["lastSyncedPreSyncCapex"], 1000)

        # Manual econ.capex edit causes DELTA_WARN
        shared_cand = next(c for c in db.read_state_readonly()["candidates"] if c["id"] == shared_id)
        db.upsert_idea({**shared_cand, "econ": {**shared_cand["econ"], "capex": 9999}}, prepend=False)
        edited_cand = next(c for c in db.read_state_readonly()["candidates"] if c["id"] == shared_id)
        edited_bd = meta_loader.compute_expense_breakdown(edited_cand)
        self.assertEqual(edited_bd["reconciliation"]["status"], "DELTA_WARN")
        self.assertTrue(any(w["code"] == "COHERENCE_RESOURCE_ECON_DELTA" for w in meta_loader.audit_score_coherence(edited_cand)))

        # Re-sync clears divergence cleanly back to RECONCILED with capexDelta == 0
        resynced = domain_service.sync_circuit_economics(shared_id, actor="founder")
        self.assertEqual(resynced["econ"]["capex"], 500)
        self.assertEqual(resynced["econ"]["lastSyncedPreSyncCapex"], 1000)
        resynced_cand = next(c for c in db.read_state_readonly()["candidates"] if c["id"] == shared_id)
        resynced_bd = meta_loader.compute_expense_breakdown(resynced_cand)
        self.assertEqual(resynced_bd["reconciliation"]["status"], "RECONCILED")
        self.assertEqual(resynced_bd["reconciliation"]["capexDelta"], 0)
        self.assertFalse(any(w["code"] == "COHERENCE_RESOURCE_ECON_DELTA" for w in meta_loader.audit_score_coherence(resynced_cand)))

    def test_12_gate2_regression_missing_idea_notes_404(self) -> None:
        """POST /api/ideas/<nonexistent>/notes returns 404 (not 500)."""
        httpd, port = self._start_server()
        try:
            st, body = self._http_json(port, "POST", "/api/ideas/nonexistent-idea-xyz/notes", {"body": "Orphan note", "category": "FIELD_NOTE"})
            self.assertEqual(st, 404)
            self.assertFalse(body.get("ok", True))
        finally:
            httpd.shutdown()
            httpd.server_close()

    def test_13_internal_enabler_equipment_guardrail_and_3state_swap_pools(self) -> None:
        """Overhaul: INTERNAL_DEMAND_SATISFIED sub-idea, EQUIPMENT_AS_PER_UNIT_FLOW guardrail, and 3-state swap pool health."""
        db.reset_to_seed()
        db.save_self_graph({"capitalCeiling": 25000, "weeklyHoursAvailable": 20, "paybackHorizonDays": 60, "riskTolerance": "balanced"})
        db.upsert_entity({"id": "ent-smt", "name": "Metro SMT Line", "role": "Supplier", "leadTimeDays": 7, "minUnitPrice": 35})
        db.upsert_entity({"id": "ent-encl", "name": "Nordic Enclosures", "role": "Supplier", "leadTimeDays": 6, "minUnitPrice": 12})
        db.upsert_entity({"id": "ent-lab-buyer", "name": "Alpine Diagnostic Clinics", "role": "Buyer", "leadTimeDays": 3, "budgetSignal": 260})
        db.upsert_standalone_resource({"id": "res-test-jig", "name": "Automated Calibration Jig", "category": "equipment", "resourceDomain": "physical", "unitCost": 450, "isStandalone": True})
        # 3 swap pools: 1-member unused (amber), 1-member active (crimson SPOF), 0-member empty, 2-member redundant
        db.upsert_equivalence_class({"id": "eq-unused-single", "name": "Single Field Installer Pool", "domainKind": "provider", "members": [{"memberType": "entity", "memberId": "ent-encl"}]})
        db.upsert_equivalence_class({"id": "eq-empty", "name": "Empty Pool", "domainKind": "provider", "members": []})
        db.upsert_equivalence_class({"id": "eq-redundant", "name": "Redundant Supply Pool", "domainKind": "provider", "members": [{"memberType": "entity", "memberId": "ent-smt"}, {"memberType": "entity", "memberId": "ent-encl"}]})

        # Foundational internal sub-idea (NO direct external buyer, declares outputCapability, feeds paying downstream vertical)
        db.upsert_idea({
            "id": "opp-core-hw",
            "name": "MetricCore Telemetry Box",
            "track": "Hybrid HW/SW System",
            "oppStatus": "exploring",
            "outputCapability": "IP65 4G Telemetry Hardware Core",
            "outputDomain": "physical",
            "requiredWeeklyHours": 6,
            "econ": {"sellPrice": 0, "landedBom": 55, "capex": 1200, "targetMonthlyUnits": 25},
        })
        db.upsert_idea({
            "id": "opp-medlab-vert",
            "name": "ColdChain MedLab Vertical",
            "track": "Hybrid HW/SW System",
            "oppStatus": "exploring",
            "requiredWeeklyHours": 6,
            "econ": {"sellPrice": 240, "landedBom": 20, "capex": 1500, "targetMonthlyUnits": 20},
        })
        db.upsert_stage_assignment({"ideaId": "opp-core-hw", "stage": "sourcing", "assigneeType": "entity", "assigneeId": "ent-smt", "sequenceStep": 1, "costEstimate": 35})
        db.upsert_stage_assignment({"ideaId": "opp-core-hw", "stage": "prototype", "assigneeType": "resource", "assigneeId": "res-test-jig", "sequenceStep": 2, "costEstimate": 450})
        db.upsert_circuit_flow({"ideaId": "opp-core-hw", "fromNodeType": "entity", "fromNodeId": "ent-smt", "toNodeType": "idea", "toNodeId": "opp-core-hw", "flowType": "material", "stage": "sourcing", "unitValueUsd": 35, "latencyDays": 7})
        # Deliberately wire equipment asset as per-unit material -> must auto-route to CapEx and emit EQUIPMENT_AS_PER_UNIT_FLOW
        db.upsert_circuit_flow({"id": "cf-bad-equip", "ideaId": "opp-core-hw", "fromNodeType": "resource", "fromNodeId": "res-test-jig", "toNodeType": "idea", "toNodeId": "opp-core-hw", "flowType": "material", "stage": "prototype", "unitValueUsd": 450, "latencyDays": 2})

        # Downstream vertical consumes MetricCore + sells to Alpine Diagnostic Clinics
        db.upsert_stage_assignment({"ideaId": "opp-medlab-vert", "stage": "build", "assigneeType": "idea", "assigneeId": "opp-core-hw", "sequenceStep": 2})
        db.upsert_stage_assignment({"ideaId": "opp-medlab-vert", "stage": "distribution", "assigneeType": "entity", "assigneeId": "ent-lab-buyer", "sequenceStep": 5})
        db.upsert_circuit_flow({"ideaId": "opp-medlab-vert", "fromNodeType": "idea", "fromNodeId": "opp-core-hw", "toNodeType": "idea", "toNodeId": "opp-medlab-vert", "flowType": "material", "stage": "build", "unitValueUsd": 47, "latencyDays": 7})
        db.upsert_circuit_flow({"ideaId": "opp-medlab-vert", "fromNodeType": "idea", "fromNodeId": "opp-medlab-vert", "toNodeType": "entity", "toNodeId": "ent-lab-buyer", "flowType": "revenue", "stage": "distribution", "unitValueUsd": 240, "latencyDays": 3})

        ctx = domain_service._build_circuit_context()
        evals = meta_loader.evaluate_all_circuits(ctx)
        core_ev = evals["opp-core-hw"]
        vert_ev = evals["opp-medlab-vert"]

        # Equipment flow auto-routed to CapEx (NOT multiplied into per-unit BOM!) and flagged
        self.assertEqual(core_ev["demandSatisfaction"], "internal_enabler")
        self.assertEqual(core_ev["downstreamConsumerIds"], ["opp-medlab-vert"])
        self.assertEqual(core_ev["circuitDirectBom"], 35)
        self.assertEqual(core_ev["circuitCapex"], 1650)
        self.assertTrue(any(h["code"] == "EQUIPMENT_AS_PER_UNIT_FLOW" for h in core_ev["circuitDefects"]["highResistanceHops"]))
        # Because of the equipment warning, core is CLOSED_FRAGILE (NOT OPEN_NO_DEMAND!) and vert is CLOSED_FRAGILE (never OPEN_NO_DEMAND)
        self.assertEqual(core_ev["verdict"], "CLOSED_FRAGILE")
        self.assertEqual(vert_ev["verdict"], "CLOSED_FRAGILE")

        # Convert equipment flow to capital/one_time -> warning clears and core upgrades cleanly to INTERNAL_DEMAND_SATISFIED, vert to CLOSED_PROFITABLE!
        db.upsert_circuit_flow({"id": "cf-bad-equip", "ideaId": "opp-core-hw", "fromNodeType": "resource", "fromNodeId": "res-test-jig", "toNodeType": "idea", "toNodeId": "opp-core-hw", "flowType": "capital", "billingCadence": "one_time", "stage": "prototype", "unitValueUsd": 450, "latencyDays": 2})
        ctx2 = domain_service._build_circuit_context()
        evals2 = meta_loader.evaluate_all_circuits(ctx2)
        self.assertEqual(evals2["opp-core-hw"]["verdict"], "INTERNAL_DEMAND_SATISFIED")
        self.assertEqual(evals2["opp-medlab-vert"]["verdict"], "CLOSED_PROFITABLE")

        # Both MetricCore & ColdChain MedLab must schedule cleanly in Portfolio Launch Sequencer!
        seq_plan = meta_loader.compute_portfolio_sequence_plan(ctx2, options={"horizonMonths": 12, "maxConcurrentIdeas": 2, "reinvestSurplus": True})
        scheduled_ids = {row["ideaId"] for row in seq_plan["selectedSequence"]}
        self.assertIn("opp-core-hw", scheduled_ids)
        self.assertIn("opp-medlab-vert", scheduled_ids)

        # 3-state (+ empty) swap pool health classification on /api/resources/graph
        graph = domain_service.get_resource_graph()
        pools_by_id = {p["id"]: p for p in graph["correlations"]["equivalenceSwapPools"]}
        self.assertEqual(pools_by_id["eq-unused-single"]["poolHealth"], "single_unused")
        self.assertFalse(pools_by_id["eq-unused-single"]["isSpof"])
        self.assertEqual(pools_by_id["eq-unused-single"]["poolHealthTone"], "amber")
        self.assertEqual(pools_by_id["eq-empty"]["poolHealth"], "empty")
        self.assertEqual(pools_by_id["eq-redundant"]["poolHealth"], "redundant")
        self.assertEqual(pools_by_id["eq-redundant"]["poolHealthTone"], "emerald")


if __name__ == "__main__":
    unittest.main()
