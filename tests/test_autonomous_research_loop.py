#!/usr/bin/env python3
"""
End-to-end automated test suite for Aibo's Dual-Lane Autonomous Research Loop:
  1. Queue dedup, priority, dual-lane routing, concurrent atomic claim, lease fencing,
     lease expiry backoff -> dead_letter, and outbox/ mirror + QUEUE_INDEX.md lifecycle.
  2. inbox/ watcher job_id-matched ingestion (Gemini Mac App file-drop lane).
  3. All 20 MCP tools via stdio JSON-RPC AND Streamable HTTP POST /mcp (with Bearer token auth),
     mcp_consult trace logging, and schema-error in-turn recovery.
  4. Full Auto-Commit alert badges (VERIFIED_CONTRADICTION, RECOMMEND_KILL without auto-kill),
     bounded chaining (maxChainDepth=2), and Auto-Pilot daily caps (total & Antigravity).
  5. Headless worker (`scripts/research_worker.py --runner mock`) for MCP submit,
     stdout JSON fallback, and zero-token idle exit, plus live HTTP queue endpoints.
"""
import http.server
import json
import os
import sys
import tempfile
import threading
import unittest
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import ProxyHandler, Request, build_opener

NO_PROXY_OPENER = build_opener(ProxyHandler({}))

ROOT_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT_DIR))
sys.path.insert(0, str(ROOT_DIR / "scripts"))

import db  # noqa: E402
import research_queue  # noqa: E402
import server  # noqa: E402
from scripts import aibo_mcp, ingest_research, research_worker  # noqa: E402


class TestAutonomousResearchLoop(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.tmp_path = Path(self._tmp.name)

        self._orig_db_data = db.DATA_DIR
        self._orig_db_path = db.DB_PATH
        self._orig_db_snap = db.SNAPSHOT_PATH
        self._orig_db_backups = db.BACKUPS_DIR
        self._orig_outbox = research_queue.OUTBOX_DIR

        db.DATA_DIR = self.tmp_path / "data"
        db.DB_PATH = db.DATA_DIR / "aibo.db"
        db.SNAPSHOT_PATH = db.DATA_DIR / "state_snapshot.json"
        db.BACKUPS_DIR = db.DATA_DIR / "backups"
        research_queue.OUTBOX_DIR = self.tmp_path / "outbox"

        db.init_db()
        self._seed_fixture()

    def tearDown(self):
        db.DATA_DIR = self._orig_db_data
        db.DB_PATH = self._orig_db_path
        db.SNAPSHOT_PATH = self._orig_db_snap
        db.BACKUPS_DIR = self._orig_db_backups
        research_queue.OUTBOX_DIR = self._orig_outbox
        self._tmp.cleanup()

    def _seed_fixture(self):
        state = db.read_state_readonly()
        state["candidates"] = [
            {
                "id": "opp-alpha",
                "name": "Automated Compliance Pack Generator",
                "track": "SaaS & Workflow",
                "buyer": "Series A SaaS CTOs ($499/mo)",
                "oppStatus": "exploring",
                "whatItIs": "CLI that generates signed compliance evidence packs from CI logs.",
                "econ": {"arpu": 499, "cac": 300, "cogs": 50},
                "killCriteria": [
                    {"criterion": "Fewer than 2 of 10 CTOs agree to a paid pilot", "triggered": False}
                ],
            }
        ]
        state["evidenceLedger"] = [
            {
                "id": "ev-alpha-1",
                "opportunityId": "opp-alpha",
                "opportunityIds": ["opp-alpha"],
                "claim": "Mid-market CTOs spend over 40 hours per quarter compiling compliance evidence manually.",
                "category": "demand",
                "confidence": "Unknown",
                "riskWeight": 5,
                "evidenceMode": "desk",
            },
            {
                "id": "ev-alpha-2",
                "opportunityId": "opp-alpha",
                "opportunityIds": ["opp-alpha"],
                "claim": "Existing compliance platforms charge $12k+/yr and lack CI log automation.",
                "category": "competition",
                "confidence": "Verified",
                "riskWeight": 4,
                "evidenceMode": "desk",
            },
        ]
        state["thoughts"] = [
            {"id": "th-1", "title": "CI compliance pain", "body": "Teams hate manual screenshot gathering", "status": "raw", "energyScore": 5},
            {"id": "th-2", "title": "Signed audit bundles", "body": "Deterministic hash chains for auditors", "status": "raw", "energyScore": 4},
            {"id": "th-3", "title": "SOC2 pricing wedge", "body": "Undercut enterprise suites at $499/mo", "status": "raw", "energyScore": 4},
        ]
        db.save_full_state(state)

    def test_01_queue_dedup_dual_lane_concurrency_and_outbox(self):
        # Verify single mountable research_bridge/ layout defaults
        self.assertEqual(research_queue.BRIDGE_DIR.name, "research_bridge")
        self.assertEqual(self._orig_outbox, research_queue.BRIDGE_DIR / "outbox")
        self.assertEqual(ingest_research.DEFAULT_INBOX_DIR, research_queue.BRIDGE_DIR / "inbox")

        # Default lane is gemini_app
        r1 = research_queue.enqueue_job(
            job_type="research_gap",
            opportunity_id="opp-alpha",
            evidence_id="ev-alpha-1",
            priority=80.0,
        )
        self.assertTrue(r1["ok"])
        self.assertFalse(r1["deduplicated"])
        j1 = r1["job"]
        self.assertEqual(j1["targetRunner"], "gemini_app")
        self.assertTrue((self.tmp_path / j1["outboxRelPath"]).exists())
        self.assertTrue((self.tmp_path / "outbox" / "QUEUE_INDEX.md").exists())

        # Dedup returns same job
        r2 = research_queue.enqueue_job(
            job_type="research_gap",
            opportunity_id="opp-alpha",
            evidence_id="ev-alpha-1",
            priority=95.0,
        )
        self.assertTrue(r2["deduplicated"])
        self.assertEqual(r2["job"]["id"], j1["id"])

        # Default Antigravity claim MUST NOT claim gemini_app jobs
        c_empty = research_queue.claim_next_job(worker_id="agy-worker-1")
        self.assertIsNone(c_empty["job"])

        # Explicit job_id claim CAN claim a gemini_app job
        c_explicit = research_queue.claim_next_job(worker_id="agy-worker-1", job_id=j1["id"])
        self.assertEqual(c_explicit["job"]["id"], j1["id"])
        refreshed = db.get_research_job(j1["id"], include_events=False)
        assert refreshed is not None
        self.assertIn("outbox/running/", refreshed["outboxRelPath"])
        self.assertTrue((self.tmp_path / refreshed["outboxRelPath"]).exists())

        # Lease fencing: wrong token raises ValueError
        with self.assertRaises(ValueError):
            research_queue.submit_job_result(
                j1["id"],
                "{}",
                lease_token="wrong-token",
                actor="antigravity",
            )

        # Cancel & test concurrent atomic claim on antigravity lane
        research_queue.cancel_job(j1["id"])
        r_agy = research_queue.enqueue_job(
            job_type="research_gap",
            opportunity_id="opp-alpha",
            evidence_id="ev-alpha-1",
            target_runner="antigravity",
        )
        self.assertTrue(r_agy["ok"])

        winners = []
        barrier = threading.Barrier(5)

        def _racer(idx):
            barrier.wait()
            res = research_queue.claim_next_job(worker_id=f"racer-{idx}")
            if res.get("job"):
                winners.append(res["job"]["id"])

        threads = [threading.Thread(target=_racer, args=(i,)) for i in range(5)]
        for t in threads:
            t.start()
        for t in threads:
            t.join()
        self.assertEqual(len(winners), 1, f"Exactly 1 worker must win atomic claim, got {winners}")

    def test_02_lease_expiry_backoff_and_dead_letter(self):
        enq = research_queue.enqueue_job(
            job_type="custom",
            opportunity_id="opp-alpha",
            custom_brief="Check competitor pricing tiers",
            target_runner="antigravity",
        )
        jid = enq["job"]["id"]
        with db.get_connection() as conn:
            conn.execute("UPDATE research_jobs SET max_attempts = 2 WHERE id = ?", (jid,))
            conn.commit()

        c1 = research_queue.claim_next_job(worker_id="w1", lease_minutes=2)
        self.assertEqual(c1["job"]["attempts"], 1)

        # Force lease expiry in DB
        with db.get_connection() as conn:
            conn.execute("UPDATE research_jobs SET lease_expires_at = '2020-01-01T00:00:00+00:00' WHERE id = ?", (jid,))
            conn.commit()
        rec = research_queue.reclaim_expired_leases()
        self.assertEqual(len(rec), 1)
        self.assertEqual(rec[0]["nextStatus"], "queued")

        # Make retry immediately eligible and claim again
        with db.get_connection() as conn:
            conn.execute("UPDATE research_jobs SET next_eligible_at = '' WHERE id = ?", (jid,))
            conn.commit()
        c2 = research_queue.claim_next_job(worker_id="w2", lease_minutes=2)
        self.assertEqual(c2["job"]["attempts"], 2)

        with db.get_connection() as conn:
            conn.execute("UPDATE research_jobs SET lease_expires_at = '2020-01-01T00:00:00+00:00' WHERE id = ?", (jid,))
            conn.commit()
        rec2 = research_queue.reclaim_expired_leases()
        self.assertEqual(len(rec2), 1)
        self.assertEqual(rec2[0]["nextStatus"], "dead_letter")
        final_job = db.get_research_job(jid)
        assert final_job is not None
        self.assertEqual(final_job["status"], "dead_letter")
        self.assertIn("outbox/failed/", final_job["outboxRelPath"])

    def test_03_inbox_watcher_gemini_app_lane_and_alerts_no_autokill(self):
        enq = research_queue.enqueue_job(
            job_type="research_gap",
            opportunity_id="opp-alpha",
            evidence_id="ev-alpha-1",
            target_runner="gemini_app",
        )
        jid = enq["job"]["id"]
        inbox_dir = self.tmp_path / "inbox"
        inbox_dir.mkdir(parents=True, exist_ok=True)

        payload = {
            "schema_version": "1.3",
            "job_id": jid,
            "target_opportunity_id": "opp-alpha",
            "belief_id": "ev-alpha-1",
            "verdict": "refuted",
            "confidence_delta": -30,
            "evidence_quotes": ["Three enterprise vendors now bundle free CI log collectors."],
            "opportunity_updates": {
                "recommend_kill": True,
                "recommended_kill_reason": "Core differentiation is commoditized by incumbents.",
            },
            "evidence_atoms": [
                {
                    "claim": "Existing compliance platforms already include free automated CI log collection.",
                    "category": "competition",
                    "confidence": "Verified",
                    "risk_weight": 5,
                    "evidence_mode": "desk",
                    "source_url": "https://example.org/compliance-benchmark",
                    "contradicts_id": "ev-alpha-2",
                }
            ],
            "suggested_validation_bets": [],
        }
        drop_file = inbox_dir / f"{jid}__result.json"
        drop_file.write_text(json.dumps(payload, indent=2), encoding="utf-8")

        summary = ingest_research.process_inbox_once(inbox_dir=inbox_dir, actor="gemini")
        self.assertTrue(summary["ok"])
        self.assertEqual(len(summary["processed"]), 1)
        self.assertEqual(len(summary["failed"]), 0)
        self.assertFalse(drop_file.exists(), "Processed inbox file must be moved to inbox/processed/")

        job = db.get_research_job(jid)
        assert job is not None
        self.assertEqual(job["status"], "completed")
        self.assertIn("outbox/done/", job["outboxRelPath"])
        alert_codes = {a["code"] for a in job["alerts"]}
        self.assertIn("RECOMMEND_KILL", alert_codes)
        self.assertIn("VERIFIED_CONTRADICTION", alert_codes)

        # CRITICAL SAFETY INVARIANT: Never auto-kill the opportunity
        state = db.read_state_readonly()
        opp = next(c for c in state["candidates"] if c["id"] == "opp-alpha")
        self.assertNotEqual(opp.get("oppStatus"), "killed", "Autonomous research must NEVER auto-kill an opportunity")

        # Worker heartbeat recorded for gemini-app-inbox
        workers = db.list_worker_heartbeats()
        self.assertTrue(any(w["workerId"] == "gemini-app-inbox" for w in workers))

    def test_04_autopilot_caps_and_bounded_chaining(self):
        db.save_autopilot_config(
            {
                "enabled": True,
                "defaultTargetRunner": "gemini_app",
                "maxJobsPerDay": 4,
                "maxAntigravityJobsPerDay": 2,
                "maxChainDepth": 2,
                "autoEnqueueTopVoiGaps": True,
                "autoEnqueueRawThoughts": True,
                "rawThoughtsMinCount": 3,
                "autoEnqueuePatternScan": True,
                "autoChainRecommendedGaps": True,
            }
        )
        plan = research_queue.plan_autopilot_jobs(dry_run=False, actor="antigravity")
        self.assertTrue(plan["ok"])
        self.assertGreaterEqual(len(plan["enqueuedJobs"]), 1)
        # All autopilot jobs use defaultTargetRunner=gemini_app
        for j in plan["enqueuedJobs"]:
            self.assertEqual(j["targetRunner"], "gemini_app")

        # Bounded chaining: stops when chain_depth >= maxChainDepth (2)
        enq = research_queue.enqueue_job(
            job_type="research_gap",
            opportunity_id="opp-alpha",
            evidence_id="ev-alpha-1",
            target_runner="antigravity",
            chain_depth=2,
            force=True,
        )
        c = research_queue.claim_next_job(worker_id="chain-tester", job_id=enq["job"]["id"])
        sub = research_queue.submit_job_result(
            enq["job"]["id"],
            json.dumps(
                {
                    "schema_version": "1.3",
                    "job_id": enq["job"]["id"],
                    "target_opportunity_id": "opp-alpha",
                    "evidence_atoms": [
                        {
                            "claim": "Verified chain depth cap behavior.",
                            "category": "demand",
                            "confidence": "Verified",
                            "risk_weight": 3,
                            "evidence_mode": "desk",
                            "source_url": "https://example.org/chain-check",
                        }
                    ],
                    "recommended_next_gap": {
                        "claim": "Should not auto-chain at max depth 2",
                        "evidence_mode": "desk",
                        "rationale": "Testing cap",
                    },
                }
            ),
            lease_token=c["leaseToken"],
            actor="antigravity",
        )
        self.assertTrue(sub["ok"])
        self.assertIsNone(sub.get("chainedJob"), "Must not auto-chain when chain_depth >= maxChainDepth")

    def test_05_mcp_20_tools_stdio_and_streamable_http_with_auth(self):
        # 1. Verify 32 tools via aibo_mcp dispatch
        self.assertEqual(len(aibo_mcp.TOOLS), 32)
        bridge = aibo_mcp.VentureOSBridge(use_http=False)

        # Enqueue an antigravity job and claim via MCP
        enq_resp = aibo_mcp.handle_rpc_message(
            {
                "jsonrpc": "2.0",
                "id": 1,
                "method": "tools/call",
                "params": {
                    "name": "aibo_enqueue_research_job",
                    "arguments": {
                        "job_type": "research_gap",
                        "opportunity_id": "opp-alpha",
                        "evidence_id": "ev-alpha-1",
                        "target_runner": "antigravity",
                    },
                },
            },
            bridge,
        )
        assert enq_resp is not None
        enq_data = json.loads(enq_resp["result"]["content"][0]["text"])
        self.assertTrue(enq_data["ok"])
        jid = enq_data["job"]["id"]

        claim_resp = aibo_mcp.handle_rpc_message(
            {
                "jsonrpc": "2.0",
                "id": 2,
                "method": "tools/call",
                "params": {
                    "name": "aibo_claim_next_research_job",
                    "arguments": {"worker_id": "mcp-test-worker"},
                },
            },
            bridge,
        )
        assert claim_resp is not None
        claim_data = json.loads(claim_resp["result"]["content"][0]["text"])
        self.assertEqual(claim_data["job"]["id"], jid)
        lease = claim_data["leaseToken"]

        # Mid-research consultation must log mcp_consult event
        consult_resp = aibo_mcp.handle_rpc_message(
            {
                "jsonrpc": "2.0",
                "id": 3,
                "method": "tools/call",
                "params": {
                    "name": "aibo_get_opportunity_context",
                    "arguments": {"opportunity_id": "opp-alpha", "job_id": jid},
                },
            },
            bridge,
        )
        assert consult_resp is not None
        consult_data = json.loads(consult_resp["result"]["content"][0]["text"])
        self.assertTrue(consult_data["ok"])
        job_after_consult = db.get_research_job(jid)
        assert job_after_consult is not None
        self.assertTrue(any(ev["eventType"] == "mcp_consult" for ev in job_after_consult["events"]))

        # Schema error on submit returns structured errors & keeps job leased/running for in-turn self-correction
        bad_resp = aibo_mcp.handle_rpc_message(
            {
                "jsonrpc": "2.0",
                "id": 4,
                "method": "tools/call",
                "params": {
                    "name": "aibo_submit_research_result",
                    "arguments": {
                        "job_id": jid,
                        "lease_token": lease,
                        "payload": {"schema_version": "1.3"},
                    },
                },
            },
            bridge,
        )
        assert bad_resp is not None
        bad_data = json.loads(bad_resp["result"]["content"][0]["text"])
        self.assertFalse(bad_data["ok"])
        self.assertTrue(bad_data.get("retryableInTurn"))
        job_after_bad = db.get_research_job(jid)
        assert job_after_bad is not None
        self.assertIn(job_after_bad["status"], ("leased", "running"))

        # 2. Streamable HTTP POST /mcp with Bearer token auth + REST queue endpoints
        prev_token = os.environ.get("AIBO_MCP_TOKEN")
        os.environ["AIBO_MCP_TOKEN"] = "test-secret-token"
        httpd = http.server.ThreadingHTTPServer(("127.0.0.1", 0), server.AiboHTTPHandler)
        port = httpd.server_address[1]
        t = threading.Thread(target=httpd.serve_forever, daemon=True)
        t.start()
        try:
            # Unauthorized POST /mcp -> 401
            req_unauth = Request(
                f"http://127.0.0.1:{port}/mcp",
                data=json.dumps({"jsonrpc": "2.0", "id": 1, "method": "tools/list"}).encode("utf-8"),
                headers={"Content-Type": "application/json"},
                method="POST",
            )
            with self.assertRaises(HTTPError) as ctx_err:
                NO_PROXY_OPENER.open(req_unauth, timeout=5)
            self.assertEqual(ctx_err.exception.code, 401)
            ctx_err.exception.close()

            # Exercise the 3 new Phase-2 circuit MCP tools (24..26)
            ent_resp = aibo_mcp.handle_rpc_message(
                {
                    "jsonrpc": "2.0",
                    "id": 31,
                    "method": "tools/call",
                    "params": {
                        "name": "aibo_upsert_resource_or_entity",
                        "arguments": {"record_type": "entity", "data": {"id": "ent-mcp-sup", "name": "MCP Test Supplier", "role": "Supplier"}},
                    },
                },
                bridge,
            )
            assert ent_resp is not None and not ent_resp["result"].get("isError")

            wire_resp = aibo_mcp.handle_rpc_message(
                {
                    "jsonrpc": "2.0",
                    "id": 32,
                    "method": "tools/call",
                    "params": {
                        "name": "aibo_wire_circuit_flow",
                        "arguments": {
                            "idea_id": "opp-alpha",
                            "from_node_type": "entity",
                            "from_node_id": "ent-mcp-sup",
                            "to_node_type": "idea",
                            "to_node_id": "opp-alpha",
                            "flow_type": "material",
                            "stage": "sourcing",
                            "unit_value_usd": 25,
                            "latency_days": 4,
                            "job_id": jid,
                        },
                    },
                },
                bridge,
            )
            assert wire_resp is not None and not wire_resp["result"].get("isError")
            wire_data = json.loads(wire_resp["result"]["content"][0]["text"])
            self.assertTrue(wire_data["ok"])
            self.assertEqual(wire_data["circuitFlow"]["flowType"], "material")

            circ_resp = aibo_mcp.handle_rpc_message(
                {
                    "jsonrpc": "2.0",
                    "id": 33,
                    "method": "tools/call",
                    "params": {
                        "name": "aibo_get_idea_circuit",
                        "arguments": {"opportunity_id": "opp-alpha", "job_id": jid},
                    },
                },
                bridge,
            )
            assert circ_resp is not None and not circ_resp["result"].get("isError")
            circ_data = json.loads(circ_resp["result"]["content"][0]["text"])
            self.assertTrue(circ_data["ok"])
            self.assertEqual(circ_data["ideaId"], "opp-alpha")
            self.assertIn("verdict", circ_data["evaluation"])

            drv_resp = aibo_mcp.handle_rpc_message(
                {
                    "jsonrpc": "2.0",
                    "id": 34,
                    "method": "tools/call",
                    "params": {
                        "name": "aibo_derive_idea_from_resources",
                        "arguments": {
                            "node_keys": ["entity:ent-mcp-sup", "idea:opp-alpha"],
                            "title": "Derived Alpha Circuit",
                            "job_id": jid,
                        },
                    },
                },
                bridge,
            )
            assert drv_resp is not None and not drv_resp["result"].get("isError")
            drv_data = json.loads(drv_resp["result"]["content"][0]["text"])
            self.assertTrue(drv_data["ok"])
            self.assertGreaterEqual(len(drv_data["circuitFlows"]), 2)

            # Exercise the 3 new Phase-3 circuit intelligence MCP tools (27..29) via HTTP /mcp
            req_synth = Request(
                f"http://127.0.0.1:{port}/mcp",
                data=json.dumps({
                    "jsonrpc": "2.0",
                    "id": 35,
                    "method": "tools/call",
                    "params": {
                        "name": "aibo_synthesize_reverse_circuits",
                        "arguments": {"limit": 5, "min_score": 0, "job_id": jid},
                    },
                }).encode("utf-8"),
                headers={
                    "Content-Type": "application/json",
                    "Authorization": "Bearer test-secret-token",
                },
                method="POST",
            )
            with NO_PROXY_OPENER.open(req_synth, timeout=5) as resp:
                self.assertEqual(resp.status, 200)
                synth_rpc = json.loads(resp.read().decode("utf-8"))
                synth_data = json.loads(synth_rpc["result"]["content"][0]["text"])
                self.assertTrue(synth_data["ok"])
                self.assertIn("blueprints", synth_data)

            req_ccc = Request(
                f"http://127.0.0.1:{port}/mcp",
                data=json.dumps({
                    "jsonrpc": "2.0",
                    "id": 36,
                    "method": "tools/call",
                    "params": {
                        "name": "aibo_simulate_cash_cycle",
                        "arguments": {
                            "opportunity_id": "opp-alpha",
                            "overrides": {"buyerDepositPct": 50, "supplierTermsDays": 60},
                            "job_id": jid,
                        },
                    },
                }).encode("utf-8"),
                headers={
                    "Content-Type": "application/json",
                    "Authorization": "Bearer test-secret-token",
                },
                method="POST",
            )
            with NO_PROXY_OPENER.open(req_ccc, timeout=5) as resp:
                self.assertEqual(resp.status, 200)
                ccc_rpc = json.loads(resp.read().decode("utf-8"))
                ccc_data = json.loads(ccc_rpc["result"]["content"][0]["text"])
                self.assertTrue(ccc_data["ok"])
                self.assertIn("cashConversionCycleDays", ccc_data)

            req_lev = Request(
                f"http://127.0.0.1:{port}/mcp",
                data=json.dumps({
                    "jsonrpc": "2.0",
                    "id": 37,
                    "method": "tools/call",
                    "params": {
                        "name": "aibo_get_portfolio_leverage_and_salvage",
                        "arguments": {"opportunity_id": "opp-alpha", "job_id": jid},
                    },
                }).encode("utf-8"),
                headers={
                    "Content-Type": "application/json",
                    "Authorization": "Bearer test-secret-token",
                },
                method="POST",
            )
            with NO_PROXY_OPENER.open(req_lev, timeout=5) as resp:
                self.assertEqual(resp.status, 200)
                lev_rpc = json.loads(resp.read().decode("utf-8"))
                lev_data = json.loads(lev_rpc["result"]["content"][0]["text"])
                self.assertTrue(lev_data["ok"])
                self.assertIn("portfolioLeverage", lev_data)
                self.assertIn("salvageManifest", lev_data)

            # Authorized POST /mcp -> 200 with 32 tools
            req_auth = Request(
                f"http://127.0.0.1:{port}/mcp",
                data=json.dumps({"jsonrpc": "2.0", "id": 2, "method": "tools/list"}).encode("utf-8"),
                headers={
                    "Content-Type": "application/json",
                    "Authorization": "Bearer test-secret-token",
                },
                method="POST",
            )
            with NO_PROXY_OPENER.open(req_auth, timeout=5) as resp:
                self.assertEqual(resp.status, 200)
                body = json.loads(resp.read().decode("utf-8"))
                self.assertEqual(len(body["result"]["tools"]), 32)
                tool_names = {t["name"] for t in body["result"]["tools"]}
                for new_tool in (
                    "aibo_synthesize_reverse_circuits",
                    "aibo_simulate_cash_cycle",
                    "aibo_get_portfolio_leverage_and_salvage",
                    "aibo_simulate_node_shock",
                    "aibo_plan_portfolio_sequence",
                    "aibo_log_circuit_actuals_and_variance",
                ):
                    self.assertIn(new_tool, tool_names)

            # GET /api/research/queue -> 200
            with NO_PROXY_OPENER.open(f"http://127.0.0.1:{port}/api/research/queue", timeout=5) as resp:
                qdata = json.loads(resp.read().decode("utf-8"))
                self.assertTrue(qdata["ok"])
                self.assertTrue(any(j["id"] == jid for j in qdata["jobs"]))
        finally:
            httpd.shutdown()
            httpd.server_close()
            if prev_token is None:
                os.environ.pop("AIBO_MCP_TOKEN", None)
            else:
                os.environ["AIBO_MCP_TOKEN"] = prev_token

    def test_06_headless_worker_mock_mcp_stdout_and_idle(self):
        # Idle exit (zero jobs for antigravity)
        idle = research_worker.drain_queue_once(runner="mock", worker_id="test-idle", max_jobs=1)
        self.assertTrue(idle["ok"])
        self.assertEqual(idle["processedCount"], 0)

        # Enqueue antigravity job -> mock MCP submit
        e1 = research_queue.enqueue_job(
            job_type="research_gap",
            opportunity_id="opp-alpha",
            evidence_id="ev-alpha-1",
            target_runner="antigravity",
            params={"mockMode": "mcp_submit"},
        )
        r1 = research_worker.drain_queue_once(runner="mock", worker_id="test-mcp", max_jobs=1)
        self.assertTrue(r1["ok"])
        self.assertEqual(r1["processedCount"], 1)
        self.assertEqual(r1["processed"][0]["commitPath"], "mcp")
        j1_done = db.get_research_job(e1["job"]["id"])
        assert j1_done is not None
        self.assertEqual(j1_done["status"], "completed")

        # Enqueue custom job -> mock stdout fallback
        e2 = research_queue.enqueue_job(
            job_type="custom",
            opportunity_id="opp-alpha",
            custom_brief="Verify pricing sensitivity",
            target_runner="antigravity",
            params={"mockMode": "stdout_fallback"},
        )
        r2 = research_worker.drain_queue_once(runner="mock", worker_id="test-stdout", max_jobs=1)
        self.assertTrue(r2["ok"])
        self.assertEqual(r2["processedCount"], 1)
        self.assertEqual(r2["processed"][0]["commitPath"], "stdout_fallback")
        j2_done = db.get_research_job(e2["job"]["id"])
        assert j2_done is not None
        self.assertEqual(j2_done["status"], "completed")

    def test_07_docs_wiki_api_and_path_traversal_guard(self):
        httpd = http.server.ThreadingHTTPServer(("127.0.0.1", 0), server.AiboHTTPHandler)
        port = httpd.server_address[1]
        t = threading.Thread(target=httpd.serve_forever, daemon=True)
        t.start()
        try:
            with NO_PROXY_OPENER.open(f"http://127.0.0.1:{port}/api/docs", timeout=5) as resp:
                self.assertEqual(resp.status, 200)
                cat = json.loads(resp.read().decode("utf-8"))
                self.assertTrue(cat["ok"])
                slugs = [d["slug"] for d in cat["docs"]]
                self.assertIn("wiki", slugs)
                self.assertIn("api", slugs)

            with NO_PROXY_OPENER.open(f"http://127.0.0.1:{port}/api/docs/wiki", timeout=5) as resp:
                self.assertEqual(resp.status, 200)
                doc_res = json.loads(resp.read().decode("utf-8"))
                self.assertTrue(doc_res["ok"])
                self.assertIn("Aibo", doc_res["doc"]["markdown"])
                self.assertEqual(doc_res["doc"]["path"], "WIKI.md")

            with self.assertRaises(HTTPError) as ctx_err:
                NO_PROXY_OPENER.open(f"http://127.0.0.1:{port}/api/docs/..%2Fserver.py", timeout=5)
            self.assertEqual(ctx_err.exception.code, 404)
            ctx_err.exception.close()
        finally:
            httpd.shutdown()
            httpd.server_close()

    def test_08_http_post_queue_autopilot_and_static_no_cache(self):
        httpd = http.server.ThreadingHTTPServer(("127.0.0.1", 0), server.AiboHTTPHandler)
        port = httpd.server_address[1]
        t = threading.Thread(target=httpd.serve_forever, daemon=True)
        t.start()
        try:
            # 1) POST /api/research/queue creates a real job with non-null job.id (no shadowed do_GET)
            import time
            import urllib.request
            req_enq = urllib.request.Request(
                f"http://127.0.0.1:{port}/api/research/queue",
                data=json.dumps({
                    "jobType": "research_gap",
                    "opportunityId": "opp-alpha",
                    "evidenceId": "ev-alpha-1",
                    "targetRunner": "antigravity",
                    "runNow": False,
                }).encode("utf-8"),
                headers={"Content-Type": "application/json", "X-Aibo-Actor": "founder"},
                method="POST",
            )
            with NO_PROXY_OPENER.open(req_enq, timeout=5) as resp:
                self.assertEqual(resp.status, 200)
                out = json.loads(resp.read().decode("utf-8"))
                self.assertTrue(out["ok"])
                self.assertIn("job", out)
                jid = out["job"]["id"]
                self.assertTrue(isinstance(jid, str) and jid.startswith("job-"), f"Expected job-* job id, got {jid!r}")

            # 2) GET /api/research/queue sees the persisted job
            with NO_PROXY_OPENER.open(f"http://127.0.0.1:{port}/api/research/queue", timeout=5) as resp:
                self.assertEqual(resp.status, 200)
                q_out = json.loads(resp.read().decode("utf-8"))
                self.assertTrue(any(j["id"] == jid for j in q_out["jobs"]))

            # 3) POST /api/research/queue with runNow=True & cliRunner=mock drains cleanly (0 Antigravity quota)
            req_run = urllib.request.Request(
                f"http://127.0.0.1:{port}/api/research/queue",
                data=json.dumps({
                    "jobType": "custom",
                    "opportunityId": "opp-alpha",
                    "customBrief": "HTTP mock runner smoke test",
                    "targetRunner": "antigravity",
                    "runNow": True,
                    "cliRunner": "mock",
                    "params": {"mockMode": "mcp_submit"},
                }).encode("utf-8"),
                headers={"Content-Type": "application/json", "X-Aibo-Actor": "founder"},
                method="POST",
            )
            with NO_PROXY_OPENER.open(req_run, timeout=5) as resp:
                self.assertEqual(resp.status, 200)
                run_out = json.loads(resp.read().decode("utf-8"))
                self.assertTrue(run_out["ok"])
                run_jid = run_out["job"]["id"]
                self.assertTrue(run_out.get("workerTrigger", {}).get("ok"))

            deadline = time.time() + 5.0
            final_status = None
            while time.time() < deadline:
                job_row = db.get_research_job(run_jid)
                if job_row and job_row["status"] == "completed":
                    final_status = "completed"
                    break
                time.sleep(0.1)
            self.assertEqual(final_status, "completed", "Mock runner triggered via HTTP POST must complete job")

            # 4) POST /api/research/autopilot updates config (no shadowed do_GET)
            req_ap = urllib.request.Request(
                f"http://127.0.0.1:{port}/api/research/autopilot",
                data=json.dumps({"enabled": True, "maxJobsPerDay": 7}).encode("utf-8"),
                headers={"Content-Type": "application/json", "X-Aibo-Actor": "founder"},
                method="POST",
            )
            with NO_PROXY_OPENER.open(req_ap, timeout=5) as resp:
                self.assertEqual(resp.status, 200)
                ap_out = json.loads(resp.read().decode("utf-8"))
                self.assertTrue(ap_out["ok"])
                self.assertEqual(ap_out["autopilotConfig"]["maxJobsPerDay"], 7)

            # 5) Static JS & CSS assets return Cache-Control: no-cache
            for static_path in ("/spline.js", "/styles/shell.css", "/index.html"):
                with NO_PROXY_OPENER.open(f"http://127.0.0.1:{port}{static_path}", timeout=5) as resp:
                    self.assertEqual(resp.status, 200)
                    cc = str(resp.headers.get("Cache-Control") or "")
                    self.assertIn("no-cache", cc.lower(), f"{static_path} must return Cache-Control: no-cache, got {cc!r}")
        finally:
            httpd.shutdown()
            httpd.server_close()

    def test_09_agy_model_resolution_non_retryable_fail_fast_and_tweak_retry(self):
        # 1) parse_agy_models_output strips ANSI/spinner frames and extracts [{id, label}] for both tab-delimited and space-aligned rows
        sample_out = (
            "Fetching available models...\n"
            "\r\x1b[2K\x1b[36m⠋\x1b[0m Fetching available models...\r\x1b[2K"
            "gemini-4-neon-medium\tGemini 4 Neon (Medium)\n"
            "  gemini-4-carbon-medium  Gemini 4 Carbon (Medium)\n"
            "claude-sonnet-5-5-medium\tClaude Sonnet 5.5 (Medium)\n"
            "orchestrator-internal\tOrchestrator\n"
        )
        models = research_worker.parse_agy_models_output(sample_out)
        model_ids = [m["id"] for m in models]
        self.assertIn("gemini-4-neon-medium", model_ids)
        self.assertIn("gemini-4-carbon-medium", model_ids)
        self.assertIn("claude-sonnet-5-5-medium", model_ids)
        self.assertNotIn("Fetching", model_ids)

        # 2) resolve_default_agy_model respects priority: job param > autopilot > recommended available
        avail = [
            {"id": "gemini-4-carbon-medium", "label": "Gemini 4 Carbon"},
            {"id": "gemini-4-neon-medium", "label": "Gemini 4 Neon"},
        ]
        self.assertEqual(
            research_worker.resolve_default_agy_model(
                configured_model="gemini-4-carbon-medium",
                job_params={"model": "claude-sonnet-5-5-medium"},
                available_models=avail,
            ),
            "claude-sonnet-5-5-medium",
        )
        self.assertEqual(
            research_worker.resolve_default_agy_model(
                configured_model="gemini-4-carbon-medium",
                job_params={},
                available_models=avail,
            ),
            "gemini-4-carbon-medium",
        )
        self.assertEqual(
            research_worker.resolve_default_agy_model(
                configured_model="",
                job_params={},
                available_models=avail,
            ),
            "gemini-4-neon-medium",
        )

        # 3) build_cli_command wires model, effort, mode, timeout, and disableSlashCommands cleanly
        cmd = research_worker.build_cli_command(
            "/usr/local/bin/agy",
            "agy",
            "Investigate pricing",
            model="gemini-4-neon-medium",
            effort="high",
            mode="plan",
            timeout_sec=300,
            disable_slash_commands=True,
        )
        self.assertIn("--model", cmd)
        self.assertIn("gemini-4-neon-medium", cmd)
        self.assertIn("--effort", cmd)
        self.assertIn("high", cmd)
        self.assertIn("--mode", cmd)
        self.assertIn("plan", cmd)
        self.assertIn("--print-timeout", cmd)
        self.assertIn("300s", cmd)
        self.assertIn("--disable-slash-commands", cmd)

        # 4) parse_cli_error parses exact user-reported AGY_ERROR JSON and sets retryable=False
        exact_stderr = (
            'error: failed to construct executor: plan model not specified; you must specify a valid model '
            'AGY_ERROR: {"short_error":"failed to construct executor: plan model not specified; you must specify a valid model",'
            '"status":"UNKNOWN","error_code":2,"code_kind":"grpc","retryable":false,'
            '"error_id":"00dde5a8-8ba2-4c69-be8b-4944a8ddd0b7-1"}'
        )
        err_msg, is_retryable = research_worker.parse_cli_error(exact_stderr, "", 1, runner_name="agy")
        self.assertFalse(is_retryable, "AGY_ERROR with retryable:false must not enter silent retry loop")
        self.assertIn("plan model not specified", err_msg)
        self.assertIn("Tweak & Retry", err_msg)

        # 5) Failing a job with retryable=False transitions directly to 'failed' (attempt 1, no re-queue loop)
        enq = research_queue.enqueue_job(
            job_type="custom",
            opportunity_id="opp-alpha",
            custom_brief="Model failure fail-fast test",
            target_runner="antigravity",
            actor="founder",
        )
        jid = enq["job"]["id"]
        claimed = research_queue.claim_next_job("antigravity", "worker-test")
        self.assertIsNotNone(claimed)
        fail_res = research_queue.fail_job(jid, err_msg, retryable=False, actor="worker-test")
        self.assertEqual(fail_res["job"]["status"], "failed", "Non-retryable error must fail-fast instead of re-queuing")

        # 6) HTTP POST /api/research/queue/<id>/retry with params patch + /params + /workers
        httpd = http.server.ThreadingHTTPServer(("127.0.0.1", 0), server.AiboHTTPHandler)
        port = httpd.server_address[1]
        t = threading.Thread(target=httpd.serve_forever, daemon=True)
        t.start()
        try:
            import urllib.request
            # Retry failed job with tweaked CLI driver params (without firing live agy)
            req_retry = urllib.request.Request(
                f"http://127.0.0.1:{port}/api/research/queue/{jid}/retry",
                data=json.dumps({
                    "runNow": False,
                    "customBrief": "Updated brief with explicit model",
                    "params": {
                        "model": "gemini-4-neon-medium",
                        "effort": "high",
                        "mode": "plan",
                        "timeoutSec": 480,
                        "cliRunner": "mock",
                        "disableSlashCommands": True,
                    },
                }).encode("utf-8"),
                headers={"Content-Type": "application/json", "X-Aibo-Actor": "founder"},
                method="POST",
            )
            with NO_PROXY_OPENER.open(req_retry, timeout=5) as resp:
                self.assertEqual(resp.status, 200)
                out = json.loads(resp.read().decode("utf-8"))
                self.assertTrue(out["ok"])
                self.assertEqual(out["job"]["status"], "queued")
                self.assertEqual(out["job"]["params"]["model"], "gemini-4-neon-medium")
                self.assertEqual(out["job"]["params"]["effort"], "high")
                self.assertEqual(out["job"]["params"]["mode"], "plan")
                self.assertEqual(out["job"]["params"]["timeoutSec"], 480)
                self.assertEqual(out["job"]["params"]["cliRunner"], "mock")
                self.assertTrue(out["job"]["params"]["disableSlashCommands"])
                self.assertEqual(out["job"]["params"]["customBrief"], "Updated brief with explicit model")

            # Update params on queued job via POST /api/research/queue/<id>/params
            req_params = urllib.request.Request(
                f"http://127.0.0.1:{port}/api/research/queue/{jid}/params",
                data=json.dumps({"params": {"effort": "low", "timeoutSec": 240}}).encode("utf-8"),
                headers={"Content-Type": "application/json", "X-Aibo-Actor": "founder"},
                method="POST",
            )
            with NO_PROXY_OPENER.open(req_params, timeout=5) as resp:
                self.assertEqual(resp.status, 200)
                pout = json.loads(resp.read().decode("utf-8"))
                self.assertTrue(pout["ok"])
                self.assertEqual(pout["job"]["params"]["effort"], "low")
                self.assertEqual(pout["job"]["params"]["timeoutSec"], 240)
                self.assertEqual(pout["job"]["params"]["model"], "gemini-4-neon-medium")

            # GET /api/research/workers exposes agyModels list + recommendedAgyModel string
            with NO_PROXY_OPENER.open(f"http://127.0.0.1:{port}/api/research/workers", timeout=5) as resp:
                self.assertEqual(resp.status, 200)
                wout = json.loads(resp.read().decode("utf-8"))
                self.assertTrue(wout["ok"])
                self.assertIsInstance(wout.get("agyModels"), list)
                self.assertIn("recommendedAgyModel", wout)
        finally:
            httpd.shutdown()
            httpd.server_close()

    def test_10_phase2_circuit_api_schema_v15_and_subgraph_queue(self):
        import gemini_bridge

        httpd = http.server.ThreadingHTTPServer(("127.0.0.1", 0), server.AiboHTTPHandler)
        port = httpd.server_address[1]
        t = threading.Thread(target=httpd.serve_forever, daemon=True)
        t.start()

        def _http_json(method: str, path: str, body: dict | None = None) -> tuple[int, dict]:
            data = json.dumps(body).encode("utf-8") if body is not None else None
            headers = {"Content-Type": "application/json", "X-Aibo-Actor": "founder"}
            req = Request(f"http://127.0.0.1:{port}{path}", data=data, headers=headers, method=method)
            try:
                with NO_PROXY_OPENER.open(req, timeout=5) as resp:
                    return resp.status, json.loads(resp.read().decode("utf-8"))
            except HTTPError as err:
                raw = err.read().decode("utf-8")
                err.close()
                return err.code, json.loads(raw)

        try:
            # 1. Create supply & demand entities + stage assignments + swap pool
            st, _ = _http_json("POST", "/api/entities", {"id": "ent-sup-1", "name": "Precision Co", "role": "Supplier", "minUnitPrice": 40, "leadTimeDays": 5})
            self.assertEqual(st, 200)
            st, _ = _http_json("POST", "/api/entities", {"id": "ent-sup-2", "name": "Alt Precision Co", "role": "Supplier", "minUnitPrice": 25, "leadTimeDays": 4})
            self.assertEqual(st, 200)
            st, _ = _http_json("POST", "/api/entities", {"id": "ent-buy-1", "name": "Enterprise Buyer", "role": "Buyer", "budgetSignal": 500, "leadTimeDays": 3})
            self.assertEqual(st, 200)
            st, _ = _http_json("POST", "/api/equivalence-classes", {"id": "eq-sup-pool", "name": "Supply Pool", "domainKind": "provider", "memberEntityIds": ["ent-sup-1", "ent-sup-2"]})
            self.assertEqual(st, 200)
            st, sa_res = _http_json("POST", "/api/stage-assignments", {"ideaId": "opp-alpha", "stage": "sourcing", "assigneeType": "entity", "assigneeId": "ent-sup-1", "equivalenceClassId": "eq-sup-pool"})
            self.assertEqual(st, 200)
            sa_id = sa_res["assignment"]["id"]

            # 2. Circuit flows CRUD & DAG cycle 400 rejection
            st, cf1 = _http_json("POST", "/api/circuit-flows", {"ideaId": "opp-alpha", "fromNodeType": "entity", "fromNodeId": "ent-sup-1", "toNodeType": "idea", "toNodeId": "opp-alpha", "flowType": "material", "stage": "sourcing", "unitValueUsd": 40, "latencyDays": 5})
            self.assertEqual(st, 200)
            cf1_id = cf1["circuitFlow"]["id"]
            st, _ = _http_json("POST", "/api/circuit-flows", {"ideaId": "opp-alpha", "fromNodeType": "idea", "fromNodeId": "opp-alpha", "toNodeType": "entity", "toNodeId": "ent-buy-1", "flowType": "revenue", "stage": "distribution", "unitValueUsd": 499, "latencyDays": 3})
            self.assertEqual(st, 200)
            st, cf_list = _http_json("GET", "/api/circuit-flows?ideaId=opp-alpha")
            self.assertEqual(st, 200)
            self.assertEqual(cf_list["count"], 2)
            st, cf_upd = _http_json("PUT", f"/api/circuit-flows/{cf1_id}", {"ideaId": "opp-alpha", "fromNodeType": "entity", "fromNodeId": "ent-sup-1", "toNodeType": "idea", "toNodeId": "opp-alpha", "flowType": "material", "stage": "sourcing", "unitValueUsd": 38, "latencyDays": 5})
            self.assertEqual(st, 200)
            self.assertEqual(cf_upd["circuitFlow"]["unitValueUsd"], 38.0)

            # 3. GET /api/ideas/<id>/circuit & POST /api/ideas/<id>/sync-circuit-econ
            st, circ = _http_json("GET", "/api/ideas/opp-alpha/circuit")
            self.assertEqual(st, 200)
            self.assertIn(circ["evaluation"]["verdict"], ("CLOSED_PROFITABLE", "CLOSED_FRAGILE", "CASH_STALLED"))
            st, synced = _http_json("POST", "/api/ideas/opp-alpha/sync-circuit-econ", {})
            self.assertEqual(st, 200)
            self.assertEqual(synced["econ"]["lastSyncedCircuitDirectBom"], synced["evaluation"]["circuitDirectBom"])

            # 4. Zero-mutation swap preview
            before_sas = db.list_stage_assignments(idea_id="opp-alpha")
            st, prev = _http_json("POST", f"/api/stage-assignments/{sa_id}/swap/preview", {"newAssigneeId": "ent-sup-2", "newAssigneeType": "entity", "cascadeScope": "single"})
            self.assertEqual(st, 200)
            self.assertTrue(prev["ok"])
            self.assertEqual(db.list_stage_assignments(idea_id="opp-alpha"), before_sas, "Swap preview must be 100% read-only")

            # 5. Derive idea from mixed nodeKeys & test DAG cycle rejection (400)
            st, th_res = _http_json("POST", "/api/thoughts", {"id": "th-res-link", "title": "Resource-backed spark", "linkedResourceKeys": ["entity:ent-sup-1"]})
            self.assertEqual(st, 200)
            self.assertEqual(th_res["thought"]["linkedResourceKeys"], ["entity:ent-sup-1"])

            st, drv = _http_json("POST", "/api/ideas/derive-from-nodes", {"nodeKeys": ["entity:ent-sup-1", "entity:ent-buy-1", "idea:opp-alpha", "thought:th-res-link"], "title": "Derived Circuit Beta"})
            self.assertEqual(st, 200)
            beta_id = drv["idea"]["id"]
            self.assertGreaterEqual(len(drv["circuitFlows"]), 3)

            # Attempting circular composition beta -> alpha (since alpha -> beta already exists) must return 400
            st_cyc, cyc_err = _http_json("POST", "/api/stage-assignments", {"ideaId": "opp-alpha", "stage": "build", "assigneeType": "idea", "assigneeId": beta_id})
            self.assertEqual(st_cyc, 400)
            self.assertIn("Circular idea composition rejected", cyc_err["error"])

            # Thought promote inherits linkedResourceKeys
            st, prom = _http_json("POST", "/api/thoughts/th-res-link/promote", {"title": "Promoted Resource Spark"})
            self.assertEqual(st, 200)
            self.assertGreaterEqual(len(prom["inheritedLinks"]), 1)
            self.assertGreaterEqual(len(prom["inheritedStageAssignments"]), 1)

            # 6. Canvas layout persistence + reset & GET /api/patterns
            st, lay = _http_json("PUT", "/api/canvas-layout", {"viewKey": "circuit", "positions": [{"nodeKey": "idea:opp-alpha", "x": 120.5, "y": 240.0}]})
            self.assertEqual(st, 200)
            self.assertEqual(lay["count"], 1)
            st, lay_get = _http_json("GET", "/api/canvas-layout?viewKey=circuit")
            self.assertEqual(st, 200)
            self.assertEqual(lay_get["layouts"]["idea:opp-alpha"]["x"], 120.5)
            st, pat = _http_json("GET", "/api/patterns")
            self.assertEqual(st, 200)
            self.assertIn("opp-alpha", pat["circuitEvaluations"])
            self.assertGreaterEqual(len(pat["circuitFlows"]), 2)
            self.assertIn("circuit", pat["canvasLayouts"])

            # 7. Subgraph focus queue dedup & prompt compilation (zero raw {{...}})
            st, q1 = _http_json("POST", "/api/research/queue", {"jobType": "custom", "customBrief": "Investigate subgraph bottleneck", "focusNodeKey": "idea:opp-alpha", "focusSubgraphKeys": ["entity:ent-sup-1", "idea:opp-alpha"]})
            st2, q2 = _http_json("POST", "/api/research/queue", {"jobType": "custom", "customBrief": "Investigate subgraph bottleneck", "focusNodeKey": f"idea:{beta_id}", "focusSubgraphKeys": [f"idea:{beta_id}", "entity:ent-buy-1"]})
            self.assertEqual(st, 200)
            self.assertEqual(st2, 200)
            self.assertNotEqual(q1["job"]["id"], q2["job"]["id"], "Distinct subgraph jobs must not dedup-collide")
            self.assertNotIn("{{circuit_continuity_block}}", q1["job"]["promptText"])
            self.assertNotIn("{{focus_subgraph_block}}", q1["job"]["promptText"])

            # 8. Gemini v1.5 schema validation, cycle rejection & atomic commit
            bad_v15 = {
                "schema_version": "1.5",
                "target_opportunity_id": "opp-alpha",
                "idea_as_resource_assignments": [{"idea_id": "opp-alpha", "sub_idea_id": beta_id, "stage": "build"}],
            }
            prev_bad = gemini_bridge.preview_gemini_ingestion(json.dumps(bad_v15))
            self.assertFalse(prev_bad["ok"])
            self.assertTrue(any("Circular idea composition rejected" in e for e in prev_bad["errors"]))

            good_v15 = {
                "schema_version": "1.5",
                "new_opportunities": [{
                    "id": "opp-gem-v15",
                    "title": "Gemini v1.5 Circuit Idea",
                    "problem_statement": "Automated circuit verification and sourcing layer.",
                    "target_buyer": "Operations VPs ($750/mo)",
                    "output_capability": "Automated QA Gate",
                    "output_domain": "digital",
                    "output_unit_cost": 18,
                }],
                "circuit_flows": [{
                    "idea_id": "opp-gem-v15",
                    "from_node_type": "idea",
                    "from_node_id": "opp-alpha",
                    "to_node_type": "idea",
                    "to_node_id": "opp-gem-v15",
                    "flow_type": "data",
                    "stage": "build",
                    "unit_value_usd": 15,
                    "latency_days": 2,
                }],
                "idea_as_resource_assignments": [{
                    "idea_id": "opp-gem-v15",
                    "sub_idea_id": "opp-alpha",
                    "stage": "build",
                    "sequence_step": 2,
                }],
            }
            com_v15 = gemini_bridge.commit_gemini_ingestion(good_v15, actor="gemini")
            self.assertTrue(com_v15["ok"])
            self.assertEqual(com_v15["commitSummary"]["circuitFlowsCount"], 1)
            self.assertIn("opp-gem-v15", com_v15["commitSummary"]["createdOpportunityIds"])

            # Delete circuit flow
            st, del_cf = _http_json("DELETE", f"/api/circuit-flows/{cf1_id}")
            self.assertEqual(st, 200)
            self.assertTrue(del_cf["ok"])
        finally:
            httpd.shutdown()
            httpd.server_close()


if __name__ == "__main__":
    unittest.main()
