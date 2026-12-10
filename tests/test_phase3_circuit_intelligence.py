#!/usr/bin/env python3
"""
Exhaustive Phase 3 Acceptance & Contrived Stress-Test Suite:
  1. Additive SQLite migration continuity (7 new columns across circuit_flows &
     idea_stage_assignments), empty tag clearing fix (db.update_record_tags),
     _backfill_idea_classifications() preservation of salvaged_from:* / reverse_circuit,
     and export_snapshot() / _restore_from_snapshot() roundtrip.
  2. P1 Reverse-Circuit Opportunity Synthesizer: 50+ bench capabilities x 30+ buyer needs
     scale, determinism, dedup, exclusion of active pairs, inclusion of killed-idea pairs,
     materialization via POST /api/resources/reverse-circuits/materialize (201) + optional
     hop-closing Gemini research job.
  3. P2 Cash-Conversion Cycle (CCC) extreme edge cases: Net-120 buyer vs 100% upfront
     supplier (CASH_STALLED) -> flipped to isNegativeWorkingCapital=True via 60% deposit
     + Net-60 supplier/PO credit, 0-unit / 0-price boundaries, annual prepay (12x inflow),
     multi-stage staggered supplier payments, and GET/POST cash-cycle REST endpoints.
  4. P3 Cross-Idea Agency Concentration Stress (1 vendor x 15 active ideas x 30 stage slots ->
     100.0% concentration, annual spend rollup, moqPoolingEligible=True, negotiationPlaybook),
     Dual-Sided Entity detection, GET /api/resources/portfolio-leverage, get_unit_dossier,
     and get_resource_graph enrichments.
  5. P4 Kill-to-Salvage -> Restore -> Re-Kill Roundtrip Idempotency: empty kill_reason
     rejection, 'salvaged' assignment transition + pre_salvage_status, tagging resources +
     verified entities/capabilities + reusable sub-ideas, bench reuse recalculation,
     freedCapitalUsd, idempotent recycle/salvage endpoints, lossless restore & un-kill
     clearing sole provenance tag ('[]') + reverting reuseTier off bench, and clean re-kill.
  6. P5 Auto-Pilot Rule 4 (SPOF_FUSE via equivalence_class:{poolId}, OPEN_NO_DEMAND,
     CASH_STALLED) under tight maxJobsPerDay, circuitDefectLimit, cooldowns, dedup,
     zero auto-kill invariant + multi-threaded concurrent SQLite WAL stress across P1-P5.
"""

from __future__ import annotations

import contextlib
import http.server
import json
import sqlite3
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

import db  # noqa: E402
import domain_service  # noqa: E402
import research_queue  # noqa: E402
import server  # noqa: E402

NO_PROXY_OPENER = build_opener(ProxyHandler({}))


class Phase3CircuitIntelligenceTests(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.tmp_path = Path(self._tmp.name)
        self._orig_db = (db.DATA_DIR, db.DB_PATH, db.SNAPSHOT_PATH, db.BACKUPS_DIR)
        self._orig_outbox = research_queue.OUTBOX_DIR

        db.DATA_DIR = self.tmp_path / "data"
        db.DB_PATH = db.DATA_DIR / "aibo.db"
        db.SNAPSHOT_PATH = db.DATA_DIR / "aibo_snapshot.json"
        db.BACKUPS_DIR = db.DATA_DIR / "backups"
        research_queue.OUTBOX_DIR = self.tmp_path / "outbox"

        db.reset_init_cache()
        db.reset_to_seed()

    def tearDown(self) -> None:
        db.DATA_DIR, db.DB_PATH, db.SNAPSHOT_PATH, db.BACKUPS_DIR = self._orig_db
        research_queue.OUTBOX_DIR = self._orig_outbox
        db.reset_init_cache()
        server.SERVER_CACHE.invalidate_all(reason="phase3_test_teardown")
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
            with NO_PROXY_OPENER.open(req, timeout=15) as resp:
                return resp.status, json.loads(resp.read().decode("utf-8"))
        except HTTPError as err:
            raw = err.read().decode("utf-8")
            err.close()
            try:
                return err.code, json.loads(raw)
            except json.JSONDecodeError:
                return err.code, {"ok": False, "error": raw}

    def test_01_additive_migration_7_columns_tag_fixes_and_snapshot_roundtrip(self) -> None:
        """Legacy Phase 2 DB without 7 columns migrates cleanly; tag clearing & backfill preserve provenance; snapshot roundtrips."""
        # 1. Seed basic records, then recreate idea_stage_assignments & circuit_flows without the 7 Phase 3 columns
        db.upsert_idea({
            "id": "mig-idea-1",
            "name": "Migration Test Idea",
            "oppStatus": "exploring",
            "tags": ["salvaged_from:old-dead-idea", "reverse_circuit"],
            "econ": {"sellPrice": 600, "landedBom": 50, "capex": 400},
        })
        db.upsert_entity({
            "id": "mig-ent-1",
            "name": "Migration Vendor",
            "role": "Vendor",
            "tags": ["salvaged_from:old-dead-idea"],
            "capabilities": [{"id": "mig-cap-1", "direction": "provides", "name": "CNC Machining", "tags": ["salvaged_from:old-dead-idea"]}],
        })
        saved_res = db.upsert_standalone_resource({
            "id": "res-mig-1",
            "name": "Migration Bench Rig",
            "category": "equipment",
            "unitCost": 1200,
            "tags": ["salvaged_from:old-dead-idea"],
        })
        self.assertEqual(saved_res["id"], "res-mig-1")

        now = db.utc_now_iso()
        with contextlib.closing(sqlite3.connect(db.DB_PATH)) as raw_conn:
            raw_conn.execute("DROP TABLE idea_stage_assignments")
            raw_conn.execute(
                """CREATE TABLE idea_stage_assignments (
                    id TEXT PRIMARY KEY,
                    idea_id TEXT NOT NULL,
                    stage TEXT NOT NULL DEFAULT 'build',
                    sequence_step INTEGER NOT NULL DEFAULT 1,
                    assignee_type TEXT NOT NULL DEFAULT 'entity',
                    assignee_id TEXT NOT NULL,
                    role_in_stage TEXT NOT NULL DEFAULT '',
                    capability_id TEXT NOT NULL DEFAULT '',
                    equivalence_class_id TEXT NOT NULL DEFAULT '',
                    is_swappable INTEGER NOT NULL DEFAULT 1,
                    is_primary INTEGER NOT NULL DEFAULT 1,
                    quantity_or_scope TEXT NOT NULL DEFAULT '',
                    cost_estimate REAL NOT NULL DEFAULT 0,
                    status TEXT NOT NULL DEFAULT 'planned',
                    notes TEXT NOT NULL DEFAULT '',
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                )"""
            )
            raw_conn.execute(
                """INSERT INTO idea_stage_assignments (
                    id, idea_id, stage, sequence_step, assignee_type, assignee_id, status, created_at, updated_at
                ) VALUES ('sa-leg-1', 'mig-idea-1', 'sourcing', 1, 'entity', 'mig-ent-1', 'active', ?, ?)""",
                (now, now),
            )
            raw_conn.execute("DROP TABLE circuit_flows")
            raw_conn.execute(
                """CREATE TABLE circuit_flows (
                    id TEXT PRIMARY KEY,
                    idea_id TEXT NOT NULL,
                    from_node_type TEXT NOT NULL,
                    from_node_id TEXT NOT NULL,
                    to_node_type TEXT NOT NULL,
                    to_node_id TEXT NOT NULL,
                    flow_type TEXT NOT NULL DEFAULT 'material',
                    stage TEXT NOT NULL DEFAULT 'build',
                    label TEXT NOT NULL DEFAULT '',
                    unit_value_usd REAL NOT NULL DEFAULT 0,
                    latency_days REAL NOT NULL DEFAULT 0,
                    notes TEXT NOT NULL DEFAULT '',
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                )"""
            )
            raw_conn.execute(
                """INSERT INTO circuit_flows (
                    id, idea_id, from_node_type, from_node_id, to_node_type, to_node_id, flow_type, stage, unit_value_usd, latency_days, created_at, updated_at
                ) VALUES ('cf-leg-1', 'mig-idea-1', 'entity', 'mig-ent-1', 'idea', 'mig-idea-1', 'material', 'sourcing', 50, 4, ?, ?)""",
                (now, now),
            )
            raw_conn.commit()

        # 2. Run db.init_db() -> verify all 7 columns added and legacy rows default cleanly
        db.reset_init_cache()
        db.init_db()
        with db.get_connection() as conn:
            sa_cols = {r["name"] for r in conn.execute("PRAGMA table_info(idea_stage_assignments)").fetchall()}
            cf_cols = {r["name"] for r in conn.execute("PRAGMA table_info(circuit_flows)").fetchall()}
            for col in ("payment_terms_days", "upfront_deposit_pct", "billing_cadence", "pre_salvage_status"):
                self.assertIn(col, sa_cols)
            for col in ("payment_terms_days", "upfront_deposit_pct", "billing_cadence"):
                self.assertIn(col, cf_cols)

            # Verify _backfill_idea_classifications() preserves salvaged_from:* and reverse_circuit tags
            db._backfill_idea_classifications(conn)
            conn.commit()
            idea_tags_row = conn.execute("SELECT tags_json FROM ideas WHERE id = 'mig-idea-1'").fetchone()
            idea_tags = json.loads(idea_tags_row["tags_json"])
            self.assertIn("salvaged_from:old-dead-idea", idea_tags)
            self.assertIn("reverse_circuit", idea_tags)

        sas = db.list_stage_assignments(idea_id="mig-idea-1")
        self.assertEqual(len(sas), 1)
        self.assertEqual(sas[0]["paymentTermsDays"], 0)
        self.assertEqual(sas[0]["upfrontDepositPct"], 0.0)
        self.assertEqual(sas[0]["billingCadence"], "one_time")
        self.assertEqual(sas[0]["preSalvageStatus"], "")

        cfs = db.list_circuit_flows(idea_id="mig-idea-1")
        self.assertEqual(len(cfs), 1)
        self.assertEqual(cfs[0]["paymentTermsDays"], 0)
        self.assertEqual(cfs[0]["upfrontDepositPct"], 0.0)
        self.assertEqual(cfs[0]["billingCadence"], "one_time")

        # 3. Verify empty tag clearing fix across entities, resources, entity_capabilities, ideas
        db.update_record_tags(None, "entities", "mig-ent-1", [])
        db.update_record_tags(None, "resources", "res-mig-1", [])
        db.update_record_tags(None, "entity_capabilities", "mig-cap-1", [])
        st_after_clear = db.read_state_readonly()
        ent_c = next(e for e in st_after_clear["entities"] if e["id"] == "mig-ent-1")
        res_c = next(r for r in st_after_clear["resources"] if r["id"] == "res-mig-1")
        self.assertEqual(ent_c["tags"], [], "Clearing final tag on entity must persist []")
        self.assertEqual(ent_c["capabilities"][0]["tags"], [], "Clearing final tag on capability must persist []")
        self.assertEqual(res_c["tags"], [], "Clearing final tag on resource must persist []")

        # 4. Write explicit Phase 3 values + test export_snapshot() / _restore_from_snapshot() roundtrip
        db.upsert_stage_assignment({
            "id": "sa-leg-1",
            "ideaId": "mig-idea-1",
            "stage": "sourcing",
            "assigneeType": "entity",
            "assigneeId": "mig-ent-1",
            "status": "salvaged",
            "preSalvageStatus": "active",
            "paymentTermsDays": 45,
            "upfrontDepositPct": 25.0,
            "billingCadence": "monthly",
        })
        db.upsert_circuit_flow({
            "id": "cf-leg-1",
            "ideaId": "mig-idea-1",
            "fromNodeType": "entity",
            "fromNodeId": "mig-ent-1",
            "toNodeType": "idea",
            "toNodeId": "mig-idea-1",
            "flowType": "material",
            "stage": "sourcing",
            "unitValueUsd": 50,
            "latencyDays": 4,
            "paymentTermsDays": 30,
            "upfrontDepositPct": 20.0,
            "billingCadence": "annual",
        })

        snap_path = db.export_snapshot()
        snap = json.loads(snap_path.read_text(encoding="utf-8"))

        # Recreate DB from scratch and restore from snapshot
        db.DB_PATH.unlink(missing_ok=True)
        db.reset_init_cache()
        db.init_db()
        with db.get_connection() as conn:
            db._restore_from_snapshot(conn, snap)
            conn.commit()
            db._backfill_idea_classifications(conn)
            conn.commit()

        restored_sa = db.list_stage_assignments(idea_id="mig-idea-1")[0]
        self.assertEqual(restored_sa["status"], "salvaged")
        self.assertEqual(restored_sa["preSalvageStatus"], "active")
        self.assertEqual(restored_sa["paymentTermsDays"], 45)
        self.assertEqual(restored_sa["upfrontDepositPct"], 25.0)
        self.assertEqual(restored_sa["billingCadence"], "monthly")

        restored_cf = db.list_circuit_flows(idea_id="mig-idea-1")[0]
        self.assertEqual(restored_cf["paymentTermsDays"], 30)
        self.assertEqual(restored_cf["upfrontDepositPct"], 20.0)
        self.assertEqual(restored_cf["billingCadence"], "annual")

        restored_state = db.read_state_readonly()
        restored_idea = next(c for c in restored_state["candidates"] if c["id"] == "mig-idea-1")
        self.assertIn("salvaged_from:old-dead-idea", restored_idea["tags"])
        self.assertIn("reverse_circuit", restored_idea["tags"])

    def test_02_p1_reverse_circuits_50x30_scale_determinism_and_materialization(self) -> None:
        """50+ bench capabilities x 30+ buyer needs scale, deterministic blueprintId/ranking, and HTTP 201 materialize + research job."""
        st = db.get_full_state()
        # 26 unused provider capabilities + 26 standalone bench assets = 52 bench capabilities across 5 niche groups
        domains = ["precision_cnc", "sterile_packaging", "compliance_telemetry", "thermal_enclosure", "cold_chain_iot"]
        for i in range(26):
            dom = domains[i % 5]
            st["entities"].append({
                "id": f"rc-prov-{i:02d}",
                "name": f"Bench Shop {i:02d} ({dom})",
                "role": "Vendor",
                "corridor": "US-Midwest",
                "leadTimeDays": 4 + (i % 6),
                "minUnitPrice": 40 + (i % 5) * 10,
                "scores": {"priceValue": 5, "reliability": 4, "responsiveness": 4, "moqFlex": 4, "proximitySafety": 4},
                "capabilities": [{
                    "id": f"rc-cap-{i:02d}",
                    "direction": "provides",
                    "name": f"{dom.replace('_', ' ').title()} Automated Fabrication Module {i:02d}",
                    "category": "service_capability",
                    "resourceDomain": "physical",
                    "leadTimeDays": 4 + (i % 6),
                }],
            })
            st["resources"].append({
                "id": f"rc-bench-{i:02d}",
                "name": f"{dom.replace('_', ' ').title()} Bench Fixture {i:02d}",
                "category": "equipment",
                "resourceDomain": "physical",
                "unitCost": 800 + i * 25,
                "isStandalone": True,
                "tags": ["salvaged_from:old-bench"] if i % 2 == 0 else [],
            })

        # 32 buyer needs
        for j in range(32):
            dom = domains[j % 5]
            st["entities"].append({
                "id": f"rc-buy-{j:02d}",
                "name": f"Enterprise Buyer {j:02d}",
                "role": "Buyer",
                "corridor": "US-Midwest",
                "needs": [{
                    "id": f"rc-need-{j:02d}",
                    "direction": "needs",
                    "name": f"{dom.replace('_', ' ').title()} Automated Module Demand {j:02d}",
                    "category": "equipment",
                    "resourceDomain": "physical",
                    "budgetSignal": 450 + j * 15,
                }],
            })

        # Add a reusable internal sub-idea and an active finance agency
        st["candidates"].append({
            "id": "rc-sub-telemetry",
            "name": "Telemetry QA Sub-Module",
            "oppStatus": "exploring",
            "outputCapability": "Automated Fabrication Module Telemetry QA",
            "outputDomain": "digital",
            "outputUnitCost": 20,
            "econ": {"sellPrice": 250, "landedBom": 20, "capex": 300, "targetMonthlyUnits": 10},
        })
        st["entities"].append({
            "id": "rc-fin-agency",
            "name": "Midwest Working Capital Facility",
            "role": "Financial Provider",
            "corridor": "US-Midwest",
            "productOrReq": "Working capital automated fabrication module",
            "scores": {"priceValue": 4, "reliability": 5, "responsiveness": 4, "moqFlex": 4, "proximitySafety": 4},
        })

        # Pre-wire pair (rc-prov-00, rc-buy-00) into an active idea -> MUST be excluded from synthesis
        st["candidates"].append({
            "id": "rc-already-wired",
            "name": "Already Wired Idea",
            "oppStatus": "active",
            "econ": {"sellPrice": 600, "landedBom": 50, "capex": 400},
        })
        st["stageAssignments"].extend([
            {"id": "sa-rc-ex-1", "ideaId": "rc-already-wired", "stage": "sourcing", "assigneeType": "entity", "assigneeId": "rc-prov-00", "status": "active"},
            {"id": "sa-rc-ex-2", "ideaId": "rc-already-wired", "stage": "distribution", "assigneeType": "entity", "assigneeId": "rc-buy-00", "status": "active"},
        ])
        db.save_full_state(st)

        t0 = time.monotonic()
        synth1 = domain_service.synthesize_reverse_circuits(limit=30, min_score=25.0)
        elapsed = time.monotonic() - t0
        synth2 = domain_service.synthesize_reverse_circuits(limit=30, min_score=25.0)

        self.assertTrue(synth1["ok"])
        self.assertLess(elapsed, 3.0, f"52x32 reverse synthesis took too long: {elapsed:.2f}s")
        self.assertGreaterEqual(synth1["summary"]["totalBenchAssets"], 26)
        self.assertGreaterEqual(synth1["summary"]["totalUnusedCapabilities"], 25)
        self.assertGreaterEqual(synth1["summary"]["totalBuyerNeeds"], 32)
        self.assertEqual(len(synth1["blueprints"]), 30)

        # Determinism & zero duplicates
        self.assertEqual([b["blueprintId"] for b in synth1["blueprints"]], [b["blueprintId"] for b in synth2["blueprints"]])
        bp_ids = [b["blueprintId"] for b in synth1["blueprints"]]
        self.assertEqual(len(bp_ids), len(set(bp_ids)), "Blueprint IDs must be strictly deduplicated")

        # Verify ranking order & exclusion of active pre-wired pair
        prev_sort = None
        for bp in synth1["blueprints"]:
            cur_sort = (-float(bp["preWiredPct"]), -float(bp["compatibilityScore"]), -float(bp["trustScore"]), str(bp["blueprintId"]))
            if prev_sort is not None:
                self.assertGreaterEqual(cur_sort, prev_sort)
            prev_sort = cur_sort
            prov_ids = {p["unitId"] for p in bp["matchedProviderUnits"]}
            buy_ids = {b["unitId"] for b in bp["matchedBuyerUnits"]}
            self.assertFalse("rc-prov-00" in prov_ids and "rc-buy-00" in buy_ids, "Active wired pair must be excluded")

        # Materialize via HTTP POST /api/resources/reverse-circuits/materialize (201) + enqueue research job
        target_bp = next(
            (bp for bp in synth1["blueprints"] if bp.get("missingHops")),
            synth1["blueprints"][0],
        )
        # Ensure we also test missingHops research enqueueing cleanly
        if not target_bp.get("missingHops"):
            target_bp = {
                **target_bp,
                "missingHops": [{"code": "NO_FINANCE_CHANNEL", "message": "No finance/channel hop wired yet"}],
            }

        httpd, port = self._start_server()
        try:
            st_get, get_res = self._http_json(port, "GET", "/api/resources/reverse-circuits?limit=15&minScore=25")
            self.assertEqual(st_get, 200)
            self.assertEqual(len(get_res["blueprints"]), 15)

            st_mat, mat_res = self._http_json(
                port,
                "POST",
                "/api/resources/reverse-circuits/materialize",
                {
                    "blueprint": target_bp,
                    "enqueueMissingHopsResearch": True,
                },
            )
            self.assertEqual(st_mat, 201)
            self.assertTrue(mat_res["ok"])
            new_idea_id = mat_res["ideaId"]
            self.assertEqual(mat_res["blueprintId"], target_bp["blueprintId"])
            self.assertIsNotNone(mat_res.get("researchJob"))
            self.assertEqual(mat_res["researchJob"]["opportunityId"], new_idea_id)
            mat_cand = next(c for c in db.read_state_readonly()["candidates"] if c["id"] == new_idea_id)
            self.assertIn("reverse_circuit", mat_cand.get("tags", []))
            self.assertGreaterEqual(len(mat_res["circuit"]["circuitFlows"]), 1)

            # Subsequent synthesis excludes the newly materialized pair
            post_synth = domain_service.synthesize_reverse_circuits(limit=50, min_score=25.0)
            self.assertFalse(
                any(bp["blueprintId"] == target_bp["blueprintId"] for bp in post_synth["blueprints"]),
                "Newly materialized blueprint pair must be excluded from subsequent synthesis",
            )
        finally:
            httpd.shutdown()
            httpd.server_close()

    def test_03_p2_ccc_extreme_edge_cases_and_http_endpoints(self) -> None:
        """Net-120 stalled -> negative WC flip, 0-unit/0-price, annual prepay, staggered supplier, and HTTP endpoints."""
        db.save_self_graph({"capitalCeiling": 12000, "paybackHorizonDays": 60, "weeklyHoursAvailable": 20, "runwayMonths": 9})
        db.upsert_entity({"id": "ccc-sup-1", "name": "Upfront Mfg", "role": "Vendor", "leadTimeDays": 5})
        db.upsert_entity({"id": "ccc-sup-2", "name": "3PL Packer", "role": "Supply Chain Manager", "leadTimeDays": 2})
        db.upsert_entity({"id": "ccc-buy-1", "name": "Net-120 Enterprise", "role": "Buyer", "leadTimeDays": 1})
        db.upsert_idea({
            "id": "ccc-stalled-idea",
            "name": "Net-120 Working Capital Stress",
            "oppStatus": "exploring",
            "timeToCash": "15 days",
            "econ": {"sellPrice": 1000, "landedBom": 400, "scrapPct": 0, "capex": 4000, "targetMonthlyUnits": 10},
        })
        db.upsert_stage_assignment({"id": "sa-ccc-1", "ideaId": "ccc-stalled-idea", "stage": "sourcing", "assigneeType": "entity", "assigneeId": "ccc-sup-1"})
        db.upsert_stage_assignment({"id": "sa-ccc-2", "ideaId": "ccc-stalled-idea", "stage": "distribution", "assigneeType": "entity", "assigneeId": "ccc-buy-1"})

        httpd, port = self._start_server()
        try:
            # 1. Persist Net-120 buyer & 100% upfront supplier via POST /api/circuit-flows
            st1, cf_sup = self._http_json(port, "POST", "/api/circuit-flows", {
                "id": "cf-ccc-sup",
                "ideaId": "ccc-stalled-idea",
                "fromNodeType": "entity",
                "fromNodeId": "ccc-sup-1",
                "toNodeType": "idea",
                "toNodeId": "ccc-stalled-idea",
                "flowType": "material",
                "stage": "sourcing",
                "unitValueUsd": 400,
                "latencyDays": 5,
                "paymentTermsDays": 0,
                "upfrontDepositPct": 100,
                "billingCadence": "one_time",
            })
            self.assertEqual(st1, 200)
            self.assertEqual(cf_sup["circuitFlow"]["upfrontDepositPct"], 100.0)

            st2, cf_buy = self._http_json(port, "POST", "/api/circuit-flows", {
                "id": "cf-ccc-buy",
                "ideaId": "ccc-stalled-idea",
                "fromNodeType": "entity",
                "fromNodeId": "ccc-buy-1",
                "toNodeType": "idea",
                "toNodeId": "ccc-stalled-idea",
                "flowType": "revenue",
                "stage": "distribution",
                "unitValueUsd": 1000,
                "latencyDays": 1,
                "paymentTermsDays": 120,
                "upfrontDepositPct": 0,
                "billingCadence": "monthly",
            })
            self.assertEqual(st2, 200)
            self.assertEqual(cf_buy["circuitFlow"]["paymentTermsDays"], 120)
            self.assertEqual(cf_buy["circuitFlow"]["billingCadence"], "monthly")

            # 2. Baseline GET /api/ideas/<id>/cash-cycle -> cashStalled == True, isNegativeWorkingCapital == False
            st_base, base_res = self._http_json(port, "GET", "/api/ideas/ccc-stalled-idea/cash-cycle")
            self.assertEqual(st_base, 200)
            self.assertTrue(base_res["cashStalled"])
            self.assertFalse(base_res["isNegativeWorkingCapital"])
            self.assertEqual(len(base_res["dailyCashCurve"]), 91)
            self.assertEqual(base_res["totalCreditInterestUsd"], 0.0)

            # 3. Flip to Negative Working Capital via 60% buyer deposit + Net-60 supplier + PO credit line
            st_flip, flip_res = self._http_json(port, "POST", "/api/ideas/ccc-stalled-idea/cash-cycle/simulate", {
                "overrides": {
                    "buyerDepositPct": 60,
                    "supplierTermsDays": 60,
                    "creditLineUsd": 15000,
                    "creditAprPct": 8.0,
                }
            })
            self.assertEqual(st_flip, 200)
            self.assertTrue(flip_res["isNegativeWorkingCapital"])
            self.assertLess(flip_res["cashConversionCycleDays"], 0)
            self.assertTrue(flip_res["passesCapitalCeiling"])
            self.assertGreater(flip_res["bufferDelta"]["peakDrawSavedUsd"], 0)
            self.assertGreater(flip_res["bufferDelta"]["endingCashGainUsd"], 0)

            # 4. Annual prepay -> sharp positive ending cash & bufferDelta
            st_ann, ann_res = self._http_json(port, "POST", "/api/ideas/ccc-stalled-idea/cash-cycle/simulate", {
                "buyerDepositPct": 50,
                "billingCadenceOverride": "annual",
            })
            self.assertEqual(st_ann, 200)
            self.assertGreater(ann_res["endingCashDay90Usd"], base_res["endingCashDay90Usd"] + 50000)

            # 5. 0-unit and 0-price boundaries (no ZeroDivisionError)
            st_z0, z0_res = self._http_json(port, "POST", "/api/ideas/ccc-stalled-idea/cash-cycle/simulate", {
                "monthlyUnitsOverride": 0,
            })
            self.assertEqual(st_z0, 200)
            self.assertEqual(z0_res["endingCashDay90Usd"], -4000.0)

            db.upsert_idea({
                "id": "ccc-zero-price",
                "name": "Zero Price Idea",
                "oppStatus": "exploring",
                "econ": {"sellPrice": 0, "landedBom": 50, "capex": 500, "targetMonthlyUnits": 10},
            })
            st_zp, zp_res = self._http_json(port, "GET", "/api/ideas/ccc-zero-price/cash-cycle")
            self.assertEqual(st_zp, 200)
            self.assertEqual(len(zp_res["dailyCashCurve"]), 91)

            # 6. Multi-stage staggered supplier payments (sourcing Net-30 vs fulfillment upfront)
            db.upsert_idea({
                "id": "ccc-staggered",
                "name": "Staggered Supplier Idea",
                "oppStatus": "exploring",
                "timeToCash": "10 days",
                "econ": {"sellPrice": 1000, "landedBom": 0, "scrapPct": 0, "capex": 0, "targetMonthlyUnits": 10},
            })
            self._http_json(port, "POST", "/api/circuit-flows", {
                "id": "cf-stag-1",
                "ideaId": "ccc-staggered",
                "fromNodeType": "entity",
                "fromNodeId": "ccc-sup-1",
                "toNodeType": "idea",
                "toNodeId": "ccc-staggered",
                "flowType": "material",
                "stage": "sourcing",
                "unitValueUsd": 300,
                "latencyDays": 4,
                "paymentTermsDays": 30,
                "upfrontDepositPct": 0,
            })
            self._http_json(port, "POST", "/api/circuit-flows", {
                "id": "cf-stag-2",
                "ideaId": "ccc-staggered",
                "fromNodeType": "entity",
                "fromNodeId": "ccc-sup-2",
                "toNodeType": "idea",
                "toNodeId": "ccc-staggered",
                "flowType": "agency",
                "stage": "fulfillment",
                "unitValueUsd": 100,
                "latencyDays": 2,
                "paymentTermsDays": 0,
                "upfrontDepositPct": 100,
            })
            self._http_json(port, "POST", "/api/circuit-flows", {
                "id": "cf-stag-3",
                "ideaId": "ccc-staggered",
                "fromNodeType": "entity",
                "fromNodeId": "ccc-buy-1",
                "toNodeType": "idea",
                "toNodeId": "ccc-staggered",
                "flowType": "revenue",
                "stage": "distribution",
                "unitValueUsd": 1000,
                "latencyDays": 1,
                "paymentTermsDays": 15,
                "upfrontDepositPct": 50,
            })
            st_stag, stag_res = self._http_json(port, "GET", "/api/ideas/ccc-staggered/cash-cycle")
            self.assertEqual(st_stag, 200)
            # 300/400 * $4000 = $3000 due at day 30; 100/400 * $4000 = $1000 paid at day 0
            day0_out = stag_res["dailyCashCurve"][0]["outflowUsd"]
            day30_out = stag_res["dailyCashCurve"][30]["outflowUsd"]
            self.assertAlmostEqual(day0_out, 1000.0, places=2)
            self.assertAlmostEqual(day30_out, 4000.0, places=2)  # $3000 cohort-0 balance + $1000 cohort-1 upfront
        finally:
            httpd.shutdown()
            httpd.server_close()

    def test_04_p3_portfolio_concentration_1x15x30_and_dual_sided_bridge(self) -> None:
        """1 vendor x 15 active ideas x 30 stage slots -> 100.0% concentration, annual spend rollup & dual-sided entity."""
        st = db.get_full_state()
        st["entities"].extend([
            {
                "id": "ent-mono-vendor",
                "name": "Monolith Precision CNC",
                "role": "Vendor",
                "minUnitPrice": 100,
                "capabilities": [{"id": "cap-mono", "direction": "provides", "name": "CNC Machining"}],
            },
            {
                "id": "ent-dual-bridge",
                "name": "Apex Robotics Integrator",
                "role": "Partner",
                "capabilities": [{"id": "cap-db-sup", "direction": "provides", "name": "Sensor Calibration"}],
                "needs": [{"id": "need-db-buy", "direction": "needs", "name": "CNC Machined Housings", "budgetSignal": 800}],
            },
        ])
        for i in range(15):
            iid = f"conc-idea-{i:02d}"
            st["candidates"].append({
                "id": iid,
                "name": f"Portfolio Idea {i:02d}",
                "oppStatus": "active",
                "econ": {"sellPrice": 1000, "landedBom": 200, "capex": 500, "targetMonthlyUnits": 10},
            })
            # 2 stage slots per idea = 30 total stage slots, $100/unit * 10 units/mo * 2 stages = $2,000/mo/idea -> $30,000/mo = $360,000/yr
            st["stageAssignments"].extend([
                {
                    "id": f"sa-conc-{i:02d}-a",
                    "ideaId": iid,
                    "stage": "sourcing",
                    "assigneeType": "entity",
                    "assigneeId": "ent-mono-vendor",
                    "costEstimate": 100,
                    "status": "active",
                },
                {
                    "id": f"sa-conc-{i:02d}-b",
                    "ideaId": iid,
                    "stage": "build",
                    "assigneeType": "entity",
                    "assigneeId": "ent-mono-vendor",
                    "costEstimate": 100,
                    "status": "active",
                },
            ])
        # Also wire ent-dual-bridge across supply (idea 0) and demand (idea 1)
        st["stageAssignments"].extend([
            {"id": "sa-dual-sup", "ideaId": "conc-idea-00", "stage": "prototype", "assigneeType": "entity", "assigneeId": "ent-dual-bridge", "costEstimate": 50, "status": "active"},
            {"id": "sa-dual-dem", "ideaId": "conc-idea-01", "stage": "distribution", "assigneeType": "entity", "assigneeId": "ent-dual-bridge", "status": "active"},
        ])
        db.save_full_state(st)

        httpd, port = self._start_server()
        try:
            st_lev, lev = self._http_json(port, "GET", "/api/resources/portfolio-leverage")
            self.assertEqual(st_lev, 200)
            self.assertTrue(lev["ok"])
            self.assertEqual(lev["activeIdeaCount"], 15)

            mono = next(a for a in lev["agencies"] if a["entityId"] == "ent-mono-vendor")
            self.assertEqual(mono["activeIdeaCount"], 15)
            self.assertEqual(mono["totalStageSlots"], 30)
            self.assertEqual(mono["portfolioConcentrationPct"], 100.0)
            self.assertEqual(mono["projectedMonthlySpendUsd"], 30000.0)
            self.assertEqual(mono["projectedAnnualSpendUsd"], 360000.0)
            self.assertTrue(mono["moqPoolingEligible"])
            self.assertIn("100.0%", mono["negotiationPlaybook"])

            dual = next(d for d in lev["dualSidedEntities"] if d["entityId"] == "ent-dual-bridge")
            self.assertIn("conc-idea-00", dual["supplyIdeaIds"])
            self.assertIn("conc-idea-01", dual["demandIdeaIds"])
            self.assertIn("Dual-sided bridge", dual["warmBridgeRecommendation"])

            # Verify get_resource_graph & get_unit_dossier enrichments
            rg = domain_service.get_resource_graph()
            self.assertIn("portfolioLeverageSummary", rg)
            dual_unit = next(u for u in rg["units"] if u["unitKey"] == "entity:ent-dual-bridge")
            self.assertTrue(dual_unit["isDualSided"])

            dossier = domain_service.get_unit_dossier("entity", "ent-mono-vendor")
            self.assertEqual(dossier["portfolioLeverage"]["portfolioConcentrationPct"], 100.0)
            self.assertEqual(dossier["portfolioLeverage"]["totalStageSlots"], 30)

            dual_dossier = domain_service.get_unit_dossier("entity", "ent-dual-bridge")
            self.assertIsNotNone(dual_dossier["dualSidedBridge"])
            self.assertTrue(dual_dossier["unit"]["isDualSided"])
        finally:
            httpd.shutdown()
            httpd.server_close()

    def test_05_p4_kill_salvage_restore_rekill_roundtrip_idempotency(self) -> None:
        """kill_opportunity rejects empty kill_reason; salvage->recycle->restore->un-kill->re-kill lossless & idempotent."""
        st = db.get_full_state()
        st["entities"].extend([
            {
                "id": "salv-ent-sup",
                "name": "Verified CNC Salvage Shop",
                "role": "Vendor",
                "status": "Verified",
                "scores": {"priceValue": 4, "reliability": 5, "responsiveness": 4, "moqFlex": 4, "proximitySafety": 4},
                "capabilities": [{
                    "id": "salv-cap-cnc",
                    "direction": "provides",
                    "name": "Precision Aluminum Fixture CNC Machining",
                    "category": "service_capability",
                    "resourceDomain": "physical",
                    "verified": True,
                }],
            },
            {
                "id": "salv-ent-buyer",
                "name": "Active Surviving Buyer",
                "role": "Buyer",
                "needs": [{
                    "id": "salv-need-cnc",
                    "direction": "needs",
                    "name": "Precision Aluminum Fixture CNC Machining",
                    "category": "equipment",
                    "resourceDomain": "physical",
                    "budgetSignal": 600,
                }],
            },
        ])
        st["resources"].append({
            "id": "res-salv-mill",
            "name": "Precision Aluminum Fixture Mill",
            "category": "equipment",
            "resourceDomain": "physical",
            "unitCost": 3000,
            "isStandalone": False,
            "salvageable": True,
        })
        st["candidates"].extend([
            {
                "id": "salv-sub-idea",
                "name": "Reusable Telemetry Sub-Idea",
                "oppStatus": "exploring",
                "outputCapability": "Aluminum Fixture Telemetry QA",
                "outputDomain": "digital",
                "outputUnitCost": 25,
                "econ": {"sellPrice": 300, "landedBom": 20, "capex": 400, "targetMonthlyUnits": 10},
            },
            {
                "id": "salv-target-idea",
                "name": "Doomed Hardware Venture",
                "oppStatus": "validating",
                "outputCapability": "Fixture Calibration Service",
                "outputDomain": "operational",
                "econ": {"sellPrice": 800, "landedBom": 100, "capex": 3000, "targetMonthlyUnits": 10},
                "resources": {
                    "capexItems": [{
                        "resourceId": "res-salv-mill",
                        "name": "Precision Aluminum Fixture Mill",
                        "category": "equipment",
                        "qty": 1,
                        "unitCost": 3000,
                        "lineTotal": 3000,
                        "salvagePct": 60,
                    }],
                    "bomItems": [],
                    "workingCapitalItems": [],
                },
            },
            {
                "id": "salv-surviving-idea",
                "name": "Surviving Companion Idea",
                "oppStatus": "active",
                "econ": {"sellPrice": 700, "landedBom": 50, "capex": 500, "targetMonthlyUnits": 10},
            },
        ])
        st["stageAssignments"].extend([
            {"id": "sa-salv-1", "ideaId": "salv-target-idea", "stage": "sourcing", "assigneeType": "entity", "assigneeId": "salv-ent-sup", "capabilityId": "salv-cap-cnc", "costEstimate": 150, "status": "verified"},
            {"id": "sa-salv-2", "ideaId": "salv-target-idea", "stage": "prototype", "assigneeType": "resource", "assigneeId": "res-salv-mill", "costEstimate": 0, "status": "active"},
            {"id": "sa-salv-3", "ideaId": "salv-target-idea", "stage": "build", "assigneeType": "idea", "assigneeId": "salv-sub-idea", "costEstimate": 50, "status": "planned"},
            {"id": "sa-surv-1", "ideaId": "salv-surviving-idea", "stage": "distribution", "assigneeType": "entity", "assigneeId": "salv-ent-buyer", "status": "active"},
        ])
        db.save_full_state(st)

        # 1. Empty kill_reason MUST raise ValueError
        with self.assertRaises(ValueError):
            domain_service.kill_opportunity("salv-target-idea", "   ", actor="founder")

        # 2. Kill -> Salvage
        killed = domain_service.kill_opportunity("salv-target-idea", "Unit economics failed pilot", actor="founder")
        manifest = killed["salvageManifest"]
        self.assertEqual(manifest["killedIdeaId"], "salv-target-idea")
        self.assertEqual(manifest["salvagedAssignmentCount"], 3)
        # Freed capital = 3000 * 0.60 + 150 + 50 = 2000.0
        self.assertEqual(manifest["freedCapitalUsd"], 2000.0)
        self.assertGreaterEqual(len(manifest["newReuseMatches"]), 1)

        # Check assignments transitioned to 'salvaged' saving pre_salvage_status
        sas_after_kill = {sa["id"]: sa for sa in db.list_stage_assignments(idea_id="salv-target-idea")}
        self.assertEqual(sas_after_kill["sa-salv-1"]["status"], "salvaged")
        self.assertEqual(sas_after_kill["sa-salv-1"]["preSalvageStatus"], "verified")
        self.assertEqual(sas_after_kill["sa-salv-2"]["status"], "salvaged")
        self.assertEqual(sas_after_kill["sa-salv-2"]["preSalvageStatus"], "active")
        self.assertEqual(sas_after_kill["sa-salv-3"]["status"], "salvaged")
        self.assertEqual(sas_after_kill["sa-salv-3"]["preSalvageStatus"], "planned")

        # Check all 3 unit types carry salvaged_from:salv-target-idea & bench reuseTier
        prov_tag = "salvaged_from:salv-target-idea"
        st_post_kill = db.read_state_readonly()
        res_mill = next(r for r in st_post_kill["resources"] if r["id"] == "res-salv-mill")
        ent_sup = next(e for e in st_post_kill["entities"] if e["id"] == "salv-ent-sup")
        sub_idea = next(c for c in st_post_kill["candidates"] if c["id"] == "salv-sub-idea")
        self.assertTrue(res_mill["isStandalone"])
        self.assertIn(prov_tag, res_mill["tags"])
        self.assertIn(prov_tag, ent_sup["tags"])
        self.assertIn(prov_tag, ent_sup["capabilities"][0]["tags"])
        self.assertIn(prov_tag, sub_idea["tags"])

        rg_after_kill = domain_service.get_resource_graph()
        unit_mill = next(u for u in rg_after_kill["units"] if u["unitKey"] == "resource:res-salv-mill")
        self.assertEqual(unit_mill["reuseTier"], "bench")

        httpd, port = self._start_server()
        try:
            # 3. Idempotent recycle & GET salvage endpoint
            runs_before = len(db.list_agent_runs(limit=50, action="graveyard_salvage"))
            st_rec, rec_res = self._http_json(port, "POST", "/api/decision/opportunities/salv-target-idea/recycle", {})
            self.assertEqual(st_rec, 200)
            self.assertEqual(rec_res["salvageManifest"]["salvagedAssignmentCount"], 3)
            runs_after = len(db.list_agent_runs(limit=50, action="graveyard_salvage"))
            self.assertEqual(runs_after, runs_before, "Idempotent recycle must not emit duplicate agent_runs")

            st_get_sal, sal_res = self._http_json(port, "GET", "/api/decision/opportunities/salv-target-idea/salvage")
            self.assertEqual(st_get_sal, 200)
            self.assertEqual(sal_res["freedCapitalUsd"], 2000.0)

            # 4. Restore via POST /api/decision/opportunities/<id>/restore -> clears sole tag ('[]'), restores pre_salvage_status, reverts reuseTier off bench
            st_rest, rest_res = self._http_json(port, "POST", "/api/decision/opportunities/salv-target-idea/restore", {"targetStatus": "validating"})
            self.assertEqual(st_rest, 200)
            self.assertEqual(rest_res["status"], "validating")
            self.assertEqual(rest_res["restoredAssignmentCount"], 3)

            sas_restored = {sa["id"]: sa for sa in db.list_stage_assignments(idea_id="salv-target-idea")}
            self.assertEqual(sas_restored["sa-salv-1"]["status"], "verified")
            self.assertEqual(sas_restored["sa-salv-1"]["preSalvageStatus"], "")
            self.assertEqual(sas_restored["sa-salv-2"]["status"], "active")
            self.assertEqual(sas_restored["sa-salv-3"]["status"], "planned")

            st_restored = db.read_state_readonly()
            self.assertEqual(next(r for r in st_restored["resources"] if r["id"] == "res-salv-mill")["tags"], [])
            ent_rest = next(e for e in st_restored["entities"] if e["id"] == "salv-ent-sup")
            self.assertEqual(ent_rest["tags"], [])
            self.assertEqual(ent_rest["capabilities"][0]["tags"], [])
            sub_rest_tags = next(c for c in st_restored["candidates"] if c["id"] == "salv-sub-idea")["tags"]
            self.assertNotIn(prov_tag, sub_rest_tags)

            rg_restored = domain_service.get_resource_graph()
            unit_mill_rest = next(u for u in rg_restored["units"] if u["unitKey"] == "resource:res-salv-mill")
            self.assertEqual(unit_mill_rest["reuseTier"], "single")

            # 5. Re-kill -> Restore via POST /api/decision/opportunities un-kill hook -> Re-kill again (no duplicate tags/rows)
            rekill1 = domain_service.kill_opportunity("salv-target-idea", "Re-killed after restore", actor="founder")
            self.assertEqual(rekill1["salvageManifest"]["salvagedAssignmentCount"], 3)
            st_unkill, unkill_res = self._http_json(port, "POST", "/api/decision/opportunities", {"id": "salv-target-idea", "status": "exploring"})
            self.assertEqual(st_unkill, 200)
            self.assertEqual(unkill_res["restoredAssignmentCount"], 3)
            self.assertEqual(next(r for r in db.read_state_readonly()["resources"] if r["id"] == "res-salv-mill")["tags"], [])

            rekill2 = domain_service.kill_opportunity("salv-target-idea", "Re-killed final", actor="founder")
            self.assertEqual(rekill2["salvageManifest"]["freedCapitalUsd"], 2000.0)
            mill_tags = next(r for r in db.read_state_readonly()["resources"] if r["id"] == "res-salv-mill")["tags"]
            self.assertEqual(mill_tags.count(prov_tag), 1, "Re-kill must never duplicate provenance tags")
        finally:
            httpd.shutdown()
            httpd.server_close()

    def test_06_p5_autopilot_rule4_caps_cooldowns_and_concurrent_wal_stress(self) -> None:
        """Auto-Pilot Rule 4 (SPOF_FUSE, OPEN_NO_DEMAND, CASH_STALLED) respects caps/cooldowns/no-autokill + concurrent WAL stress."""
        db.save_self_graph({"capitalCeiling": 5000, "paybackHorizonDays": 60})
        st = db.get_full_state()
        st["entities"].extend([
            {"id": "ap-sup-1", "name": "Single Pool Vendor", "role": "Vendor", "leadTimeDays": 4, "minUnitPrice": 100},
            {"id": "ap-buy-1", "name": "Slow Buyer", "role": "Buyer", "leadTimeDays": 1},
        ])
        st["equivalenceClasses"].append({
            "id": "eq-ap-spof",
            "name": "SPOF Machining Pool",
            "domainKind": "provider",
            "members": [{"memberType": "entity", "memberId": "ap-sup-1"}],
        })
        st["candidates"].extend([
            {
                "id": "ap-idea-spof",
                "name": "SPOF Idea",
                "oppStatus": "validating",
                "econ": {"sellPrice": 900, "landedBom": 50, "capex": 300, "targetMonthlyUnits": 10},
            },
            {
                "id": "ap-idea-nodemand",
                "name": "Open Demand Idea",
                "oppStatus": "exploring",
                "econ": {"sellPrice": 800, "landedBom": 50, "capex": 300, "targetMonthlyUnits": 10},
            },
            {
                "id": "ap-idea-stalled",
                "name": "Cash Stalled Idea",
                "oppStatus": "exploring",
                "econ": {"sellPrice": 1000, "landedBom": 400, "capex": 4500, "targetMonthlyUnits": 10},
            },
        ])
        st["stageAssignments"].extend([
            {"id": "sa-ap-1", "ideaId": "ap-idea-spof", "stage": "sourcing", "assigneeType": "entity", "assigneeId": "ap-sup-1", "equivalenceClassId": "eq-ap-spof"},
            {"id": "sa-ap-2", "ideaId": "ap-idea-spof", "stage": "distribution", "assigneeType": "entity", "assigneeId": "ap-buy-1"},
            {"id": "sa-ap-3", "ideaId": "ap-idea-nodemand", "stage": "sourcing", "assigneeType": "entity", "assigneeId": "ap-sup-1"},
            {"id": "sa-ap-4", "ideaId": "ap-idea-stalled", "stage": "sourcing", "assigneeType": "entity", "assigneeId": "ap-sup-1"},
            {"id": "sa-ap-5", "ideaId": "ap-idea-stalled", "stage": "distribution", "assigneeType": "entity", "assigneeId": "ap-buy-1"},
        ])
        st["circuitFlows"].extend([
            {"id": "cf-ap-stall-sup", "ideaId": "ap-idea-stalled", "fromNodeType": "entity", "fromNodeId": "ap-sup-1", "toNodeType": "idea", "toNodeId": "ap-idea-stalled", "flowType": "material", "stage": "sourcing", "unitValueUsd": 400, "paymentTermsDays": 0, "upfrontDepositPct": 100},
            {"id": "cf-ap-stall-buy", "ideaId": "ap-idea-stalled", "fromNodeType": "entity", "fromNodeId": "ap-buy-1", "toNodeType": "idea", "toNodeId": "ap-idea-stalled", "flowType": "revenue", "stage": "distribution", "unitValueUsd": 1000, "paymentTermsDays": 120, "upfrontDepositPct": 0},
        ])
        db.save_full_state(st)

        # Configure tight daily cap & Rule 4 circuitDefectLimit = 3
        db.save_autopilot_config({
            "enabled": True,
            "defaultTargetRunner": "gemini_app",
            "maxJobsPerDay": 3,
            "cooldownHoursPerTarget": 24,
            "autoEnqueueTopVoiGaps": False,
            "autoEnqueueRawThoughts": False,
            "autoEnqueuePatternScan": False,
            "autoEnqueueCircuitDefects": True,
            "circuitDefectLimit": 3,
        })

        plan1 = research_queue.plan_autopilot_jobs(dry_run=False, actor="antigravity")
        self.assertTrue(plan1["ok"])
        self.assertEqual(len(plan1["enqueuedJobs"]), 3, "Must enqueue SPOF_FUSE, OPEN_NO_DEMAND, and CASH_STALLED within cap=3")
        defects_seen = {j["params"].get("defectType") for j in plan1["enqueuedJobs"]}
        self.assertEqual(defects_seen, {"SPOF_FUSE", "OPEN_NO_DEMAND", "CASH_STALLED"})

        spof_job = next(j for j in plan1["enqueuedJobs"] if j["params"].get("defectType") == "SPOF_FUSE")
        self.assertEqual(spof_job["params"].get("focusNodeKey"), "equivalence_class:eq-ap-spof")
        self.assertIn("equivalence_class:eq-ap-spof", spof_job["params"].get("focusSubgraphKeys", []))

        # Immediate re-run must hit cooldown / daily cap and enqueue 0 duplicates
        plan2 = research_queue.plan_autopilot_jobs(dry_run=False, actor="antigravity")
        self.assertEqual(len(plan2["enqueuedJobs"]), 0)

        # Verify zero auto-kills
        for cid in ("ap-idea-spof", "ap-idea-nodemand", "ap-idea-stalled"):
            cand = next(c for c in db.read_state_readonly()["candidates"] if c["id"] == cid)
            self.assertNotEqual(cand.get("oppStatus"), "killed")

        # Seed a killed idea for P4 concurrent recycle stress alongside P1, P2, P3, P5
        db.upsert_idea({
            "id": "ap-idea-killed",
            "name": "Concurrent Salvage Idea",
            "oppStatus": "exploring",
            "outputCapability": "Concurrent Salvage Module",
            "econ": {"sellPrice": 500, "landedBom": 40, "capex": 300},
        })
        db.upsert_stage_assignment({
            "id": "sa-ap-killed",
            "ideaId": "ap-idea-killed",
            "stage": "sourcing",
            "assigneeType": "entity",
            "assigneeId": "ap-sup-1",
            "status": "active",
        })
        domain_service.kill_opportunity("ap-idea-killed", "Seed killed for WAL stress", actor="founder")

        # Concurrent SQLite WAL read/write stress across P1, P2, P3, P4, and P5
        errors: list[str] = []
        barrier = threading.Barrier(10)

        def _wal_worker(idx: int) -> None:
            try:
                barrier.wait(timeout=5)
                mode = idx % 5
                if mode == 0:
                    r = domain_service.synthesize_reverse_circuits(limit=5, min_score=0)
                    if not r.get("ok"):
                        errors.append(f"p1-{idx}")
                elif mode == 1:
                    r = domain_service.simulate_idea_cash_cycle("ap-idea-stalled", overrides={"buyerDepositPct": 50})
                    if not r.get("ok"):
                        errors.append(f"p2-{idx}")
                elif mode == 2:
                    r = domain_service.compute_portfolio_agency_leverage()
                    if not r.get("ok"):
                        errors.append(f"p3-{idx}")
                elif mode == 3:
                    r = domain_service.recycle_opportunity("ap-idea-killed", actor="founder")
                    if not r.get("ok"):
                        errors.append(f"p4-{idx}")
                else:
                    r = research_queue.plan_autopilot_jobs(dry_run=True, actor="antigravity")
                    if not r.get("ok"):
                        errors.append(f"p5-{idx}")
            except Exception as exc:
                errors.append(f"exc-{idx}: {type(exc).__name__}: {exc}")

        threads = [threading.Thread(target=_wal_worker, args=(i,)) for i in range(10)]
        for t in threads:
            t.start()
        for t in threads:
            t.join(timeout=20)
        self.assertEqual(errors, [], f"Concurrent WAL stress must have zero errors, got: {errors}")

    def test_reverse_circuit_stopword_filtering_and_patterns_units(self) -> None:
        """Reviewer P1 regressions: stopword/cross-domain filtering, humanized rationale, and patterns resourceIntelligence.units."""
        sample_path = ROOT_DIR / "data" / "sample_decision_seed.json"
        sample_state = json.loads(sample_path.read_text(encoding="utf-8"))
        db.save_full_state(sample_state)

        # 1. Reverse-Circuit Synthesizer on sample seed must eliminate CNC<->Dental EDI/SOC2 false positives & raw leaks
        synth = domain_service.synthesize_reverse_circuits(limit=30, min_score=0)
        self.assertTrue(synth["ok"])
        bps = synth["blueprints"]
        self.assertGreaterEqual(len(bps), 3)
        for bp in bps:
            title_low = str(bp.get("proposedTitle") or "").lower()
            node_keys = list(bp.get("nodeKeys") or [])
            has_cnc = (
                "cnc" in title_low
                or "anodizing" in title_low
                or "kitting" in title_low
                or "entity:ent-cnc-precision" in node_keys
                or "entity:ent-cnc-backup" in node_keys
            )
            has_dental_or_soc2 = ("dental" in title_low or "edi 835" in title_low or "soc2" in title_low)
            self.assertFalse(
                has_cnc and has_dental_or_soc2,
                f"False positive cross-domain pairing leaked: {bp.get('proposedTitle')} ({node_keys})",
            )
            rat = str(bp.get("rationale") or "")
            self.assertNotIn("(entity:", rat)
            self.assertNotIn("(resource:", rat)
            self.assertNotIn("NO_CORE_BUILD", rat)
            self.assertNotIn("NO_DEMAND_CHANNEL", rat)

        self.assertTrue(
            any("soc2" in str(bp.get("proposedTitle") or "").lower() for bp in bps),
            "Genuine SOC2 attestation <-> SOC2 audit posture blueprint must appear",
        )

        # 2. Patterns payload must include resourceIntelligence.units matching totalUnits (never stale 0 Units)
        pat_res = domain_service.build_patterns_payload()
        pat = pat_res.get("patterns") or {}
        ri = pat.get("resourceIntelligence") or {}
        units = ri.get("units") or []
        self.assertGreater(len(units), 0, "build_patterns_payload must include resourceIntelligence.units")
        self.assertEqual(len(units), int((ri.get("summaryKpis") or {}).get("totalUnits", 0)))

    def test_overhaul_currency_workspace_evidence_template_slots_and_reverse_gating(self) -> None:
        """Overhaul: multi-currency self_graph, standalone workspace evidence ingest & linking, template slotMappings, and reverse-circuit gating."""
        import gemini_bridge

        # 1. Multi-currency persistence & prompt note (neutral global EUR @ 0.92)
        saved_sg = db.save_self_graph({
            "capitalCeiling": 24000,
            "runwayMonths": 24,
            "weeklyHoursAvailable": 18,
            "paybackHorizonDays": 45,
            "riskTolerance": "balanced",
            "currencyCode": "EUR",
            "fxRateToUsd": 0.92,
        })
        self.assertEqual(saved_sg["currencyCode"], "EUR")
        self.assertAlmostEqual(float(saved_sg["fxRateToUsd"]), 0.92, places=3)
        st_read = db.read_state_readonly()
        self.assertEqual(st_read["selfGraph"]["currencyCode"], "EUR")
        self.assertAlmostEqual(float(st_read["selfGraph"]["fxRateToUsd"]), 0.92, places=3)
        prompt_out = gemini_bridge.compile_custom_research_prompt("Check regional hardware radio certification requirements.")
        self.assertIn("EUR", prompt_out["promptText"])
        self.assertIn("0.92", prompt_out["promptText"])

        # 2. Standalone custom research job (opportunity_id = "") ingests cleanly into Workspace Evidence without crashing!
        db.upsert_idea({"id": "opp-target-1", "name": "Cold-Room Telemetry Unit", "oppStatus": "exploring"})
        db.upsert_idea({"id": "opp-target-2", "name": "Diagnostic Fridge Monitor", "oppStatus": "exploring"})
        standalone_payload = {
            "schema_version": "1.5",
            "target_opportunity_id": "",
            "evidence_atoms": [
                {
                    "id": "ev-ws-reg-1",
                    "claim": "Finished commercial cellular IoT enclosures require equipment type approval even with pre-certified radio modules.",
                    "category": "regulatory",
                    "confidence": "Verified",
                    "risk_weight": 5,
                    "evidence_mode": "desk",
                    "source_url": "https://example.org/iot-radio-type-approval",
                }
            ],
        }
        prev = gemini_bridge.preview_gemini_ingestion(json.dumps(standalone_payload))
        self.assertTrue(prev["ok"], f"Standalone workspace evidence preview must succeed, got: {prev}")
        committed = gemini_bridge.commit_gemini_ingestion(json.dumps(standalone_payload), actor="antigravity")
        self.assertTrue(committed["ok"])
        self.assertEqual(committed["commitSummary"]["workspaceEvidenceCount"], 1)
        st_after = db.read_state_readonly()
        ws_atom = next((a for a in st_after["evidenceLedger"] if a["id"] == "ev-ws-reg-1"), None)
        self.assertIsNotNone(ws_atom)
        assert ws_atom is not None
        self.assertEqual(ws_atom["scope"], "workspace")
        self.assertEqual(ws_atom["opportunityId"], db.WORKSPACE_EVIDENCE_OPP_ID)

        # Link workspace evidence atom to 2 ideas via HTTP POST /api/evidence/<id>/link-ideas
        httpd, port = self._start_server()
        try:
            st_link, link_res = self._http_json(
                port,
                "POST",
                "/api/evidence/ev-ws-reg-1/link-ideas",
                {"opportunityIds": ["opp-target-1", "opp-target-2"]},
            )
            self.assertEqual(st_link, 200)
            self.assertTrue(link_res["ok"])
            self.assertEqual(link_res["evidence"]["scope"], "opportunity")
            self.assertEqual(set(link_res["evidence"]["opportunityIds"]), {"opp-target-1", "opp-target-2"})

            # 3. Template instantiation with slotMappings + skipPlaceholderPools creates ZERO template_placeholder entities!
            db.upsert_entity({"id": "ent-real-build", "name": "Nordic Precision EMS", "role": "Manufacturer", "location": "Munich, Germany"})
            db.upsert_entity({"id": "ent-real-buyer", "name": "Alpine Pharma Cold-Rooms", "role": "Buyer", "location": "Munich, Germany"})
            st_tpl, tpl_res = self._http_json(
                port,
                "POST",
                "/api/circuits/from-template",
                {
                    "templateId": "hardware_3pl_subscription",
                    "customTitle": "Alpine Telemetry Monitor",
                    "overrides": {
                        "track": "Hybrid HW/SW System",
                        "skipPlaceholderPools": True,
                        "econ": {"sellPrice": 220, "capex": 2800, "targetMonthlyUnits": 15, "bomCostMode": "replace"},
                        "slotMappings": {
                            "sourcing": {"existingType": "entity", "existingId": "ent-real-build"},
                            "prototype": {"existingType": "entity", "existingId": "ent-real-build"},
                            "build": {"existingType": "entity", "existingId": "ent-real-build"},
                            "fulfillment": {"createName": "Bavaria Cold Logistics"},
                            "distribution": {"existingType": "entity", "existingId": "ent-real-buyer"},
                            "finance": {"createName": "SME Equipment Credit Line"},
                        },
                    },
                },
            )
            self.assertEqual(st_tpl, 201)
            self.assertTrue(tpl_res["ok"])
            st_tpl_after = db.read_state_readonly()
            placeholders = [
                e for e in st_tpl_after["entities"]
                if "template_placeholder" in [str(t).lower() for t in (e.get("tags") or [])]
            ]
            self.assertEqual(placeholders, [], f"Mapped template must create 0 template_placeholder entities, got: {placeholders}")
            self.assertEqual(len(tpl_res["equivalenceClasses"]), 0)
        finally:
            httpd.shutdown()
            httpd.server_close()

        # 4. Reverse-Circuit Synthesizer precision: excludes template_placeholder, blocks 2-letter/billing stopwords, blocks cross-vertical & disjoint cities
        db.upsert_entity({
            "id": "ent-tpl-dummy",
            "name": "Generic Placeholder Vendor",
            "role": "Supplier",
            "tags": ["template_placeholder", "telemetry"],
            "capabilities": [{"direction": "provides", "name": "Cold-Room Telemetry Sensor Assembly"}],
        })
        db.upsert_entity({
            "id": "ent-iot-sim",
            "name": "Cellular M2M IoT SIM",
            "role": "Supplier",
            "location": "Zurich, Switzerland",
            "capabilities": [{"direction": "provides", "name": "M2M IoT SIM data plan ($3/mo, data only)"}],
        })
        db.upsert_entity({
            "id": "ent-saas-grc",
            "name": "Cloud SaaS Compliance Team",
            "role": "Buyer",
            "location": "Austin, Texas",
            "needs": [{"direction": "needs", "name": "Continuous SOC2 Drift Evidence Export ($500/mo, read-only)"}],
        })
        db.upsert_entity({
            "id": "ent-munich-hw",
            "name": "Munich Cold-Room Fabricator",
            "role": "Supplier",
            "location": "Munich, Germany",
            "capabilities": [{"direction": "provides", "name": "Insulated Cryogenic Probe Fabrication"}],
        })
        db.upsert_entity({
            "id": "ent-tokyo-hw",
            "name": "Tokyo Cryogenic Lab",
            "role": "Buyer",
            "location": "Tokyo, Japan",
            "needs": [{"direction": "needs", "name": "Insulated Cryogenic Probe Fabrication"}],
        })
        synth_gate = domain_service.synthesize_reverse_circuits(limit=20, min_score=0)
        for bp in synth_gate["blueprints"]:
            nks = set(bp.get("nodeKeys") or [])
            self.assertNotIn("entity:ent-tpl-dummy", nks, "template_placeholder must never appear in Reverse-Circuit blueprints")
            self.assertFalse(
                "entity:ent-iot-sim" in nks and "entity:ent-saas-grc" in nks,
                f"M2M IoT SIM must never pair with SOC2 SaaS buyer on mo/only: {bp}",
            )
            self.assertFalse(
                "entity:ent-munich-hw" in nks and "entity:ent-tokyo-hw" in nks,
                f"Disjoint physical cities must not pair in Reverse-Circuit synthesis: {bp}",
            )


if __name__ == "__main__":
    unittest.main()
