#!/usr/bin/env python3
"""
Tests for Aibo v2 Entrepreneur Thinking, Knowledge Graph & Pattern Engine:
  1. Thought Inbox CRUD + Promote Thought -> Opportunity + Auto inspired_by Link
  2. Self-Graph Interests, Anti-Goals & Ground Realities persistence + MCDA interest_fit & ANTI_GOAL_CONFLICT
  3. Cross-Reference IdeaLinks CRUD + deduplication
  4. Pattern Intelligence Engine (/api/patterns)
  5. Universal Workspace Search (/api/search) across Thoughts, Ideas, Evidence & Graveyard
  6. Gemini v1.1 Spark Synthesis & Pattern Synthesis prompts + new_opportunities / suggested_links ingestion
"""

from __future__ import annotations

import json
import shutil
import sys
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

TESTS_DIR = Path(__file__).resolve().parent
APP_DIR = TESTS_DIR.parent
sys.path.insert(0, str(APP_DIR))

import db  # noqa: E402
import domain_service  # noqa: E402
import server  # noqa: E402

NO_PROXY_OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}))


def _http_json(url: str, method: str = "GET", body: Any = None) -> tuple[int, dict[str, Any]]:
    data = None
    headers = {"Content-Type": "application/json"}
    if body is not None:
        data = json.dumps(body).encode("utf-8")
    req = urllib.request.Request(url, data=data, method=method, headers=headers)
    try:
        with NO_PROXY_OPENER.open(req, timeout=10.0) as resp:
            return resp.status, json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        raw = exc.read().decode("utf-8", errors="replace")
        exc.close()
        return exc.code, json.loads(raw) if raw else {}


class KnowledgeAndPatternsTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmpdir = tempfile.TemporaryDirectory()
        self.tmp_path = Path(self.tmpdir.name)
        tmp_db = self.tmp_path / "aibo.db"

        self._orig_db = (db.DATA_DIR, db.DB_PATH, db.SNAPSHOT_PATH, db.BACKUPS_DIR)
        db.DATA_DIR = self.tmp_path
        db.DB_PATH = tmp_db
        db.SNAPSHOT_PATH = self.tmp_path / "aibo_snapshot.json"
        db.BACKUPS_DIR = self.tmp_path / "backups"
        db.init_db()
        db.reset_to_seed()

        self.app_srv = server.create_server("127.0.0.1", 0)
        self.app_port = self.app_srv.server_address[1]
        self.app_url = f"http://127.0.0.1:{self.app_port}"
        self.app_thread = threading.Thread(target=self.app_srv.serve_forever, daemon=True)
        self.app_thread.start()

    def tearDown(self) -> None:
        self.app_srv.shutdown()
        self.app_srv.server_close()
        db.DATA_DIR, db.DB_PATH, db.SNAPSHOT_PATH, db.BACKUPS_DIR = self._orig_db
        self.tmpdir.cleanup()

    def test_01_thoughts_promote_links_and_self_graph_interests(self) -> None:
        # 1. Save Self-Graph with Interests, Anti-Goals & Ground Realities
        code, sg_res = _http_json(
            f"{self.app_url}/api/decision/self-graph",
            method="PUT",
            body={
                "capitalCeiling": 15000,
                "weeklyHoursAvailable": 18,
                "paybackHorizonDays": 45,
                "riskTolerance": "balanced",
                "interests": [{"id": "int-dev", "name": "Developer Compliance Telemetry", "weight": 5}],
                "antiGoals": [{"id": "ag-wh", "name": "Commercial warehouse lease"}],
                "groundRealitiesNote": "Evenings + weekends solo developer.",
            },
        )
        self.assertEqual(code, 200)
        self.assertEqual(sg_res["selfGraph"]["groundRealitiesNote"], "Evenings + weekends solo developer.")
        self.assertEqual(len(sg_res["selfGraph"]["interests"]), 1)

        # 2. Capture a raw thought & promote to Opportunity
        code, th_res = _http_json(
            f"{self.app_url}/api/thoughts",
            method="POST",
            body={
                "id": "th-webhook-guard",
                "title": "Developer Compliance Webhook Sentinel",
                "body": "Alert engineering leads whenever production cloud IAM compliance drifts.",
                "kind": "spark",
                "tags": ["compliance", "cloud", "developer"],
                "energyScore": 5,
            },
        )
        self.assertEqual(code, 200)
        self.assertEqual(th_res["thought"]["status"], "raw")

        code, prom_res = _http_json(
            f"{self.app_url}/api/thoughts/th-webhook-guard/promote",
            method="POST",
            body={"target_buyer": "Seed Engineering VPs ($500/mo)"},
        )
        self.assertEqual(code, 200)
        self.assertEqual(prom_res["thought"]["status"], "promoted")
        self.assertEqual(prom_res["link"]["relation"], "inspired_by")
        new_opp_id = prom_res["opportunity"]["id"]
        self.assertGreater(prom_res["opportunity"]["scores"]["interest_fit"], 50)

        # 3. Create second opportunity hitting the anti-goal & cross-link it
        _http_json(
            f"{self.app_url}/api/decision/opportunities",
            method="POST",
            body={
                "id": "opp-warehouse-test",
                "title": "Warehouse Returns Fulfilment Depot",
                "problem_statement": "Requires commercial warehouse lease and manual sorting.",
                "target_buyer": "Apparel stores",
                "leverage_tags": ["cloud", "ops"],
            },
        )
        code, lk_res = _http_json(
            f"{self.app_url}/api/links",
            method="POST",
            body={
                "sourceType": "idea",
                "sourceId": new_opp_id,
                "targetType": "idea",
                "targetId": "opp-warehouse-test",
                "relation": "conflicts_with",
                "note": "Contrast solo software vs lease-heavy ops.",
                "strength": 4,
            },
        )
        self.assertEqual(code, 200)
        self.assertEqual(lk_res["link"]["relation"], "conflicts_with")

        # Verify patterns & anti-goal advisory
        code, pat_res = _http_json(f"{self.app_url}/api/patterns")
        self.assertEqual(code, 200)
        pat = pat_res["patterns"]
        self.assertGreaterEqual(len(pat["graph"]["nodes"]), 3)
        self.assertGreaterEqual(len(pat["graph"]["edges"]), 2)
        wh_conv = next(x for x in pat["convergenceSweetSpots"] if x["id"] == "opp-warehouse-test")
        self.assertTrue(len(wh_conv["antiGoalWarnings"]) >= 1)

        # Delete link cleanly
        code, del_lk = _http_json(f"{self.app_url}/api/links/{lk_res['link']['id']}", method="DELETE")
        self.assertEqual(code, 200)
        self.assertTrue(del_lk["ok"])

    def test_02_search_patterns_and_gemini_v11_synthesis(self) -> None:
        domain_service.seed_sample_dataset()

        # 1. Universal Search across Thoughts, Ideas, Evidence & Graveyard
        code, sr = _http_json(f"{self.app_url}/api/search?q=SOC2")
        self.assertEqual(code, 200)
        hit_types = {r["type"] for r in sr["results"]}
        self.assertIn("idea", hit_types)
        self.assertIn("thought", hit_types)
        self.assertIn("evidence", hit_types)

        code, grv_sr = _http_json(f"{self.app_url}/api/search?q=warehouse&types=graveyard")
        self.assertEqual(code, 200)
        self.assertEqual(grv_sr["results"][0]["id"], "opp-ecom-returns")

        # 2. Spark & Pattern Prompt Compilers (including constraintOverrides & 400 validation)
        code, th_pr = _http_json(
            f"{self.app_url}/api/gemini/prompt/thoughts",
            method="POST",
            body={"thoughtIds": ["th-dental-pdf-pivot"], "constraintOverrides": {"capitalCeiling": 42000, "weeklyHoursAvailable": 33}},
        )
        self.assertEqual(code, 200)
        self.assertIn("th-dental-pdf-pivot", th_pr["promptText"])
        self.assertIn("new_opportunities", th_pr["promptText"])
        self.assertIn("42,000", th_pr["promptText"])

        code, pat_pr = _http_json(
            f"{self.app_url}/api/gemini/prompt/patterns",
            method="POST",
            body={"constraintOverrides": {"capitalCeiling": 42000, "weeklyHoursAvailable": 33}},
        )
        self.assertEqual(code, 200)
        self.assertIn("suggested_links", pat_pr["promptText"])
        self.assertIn("42,000", pat_pr["promptText"])

        bad_th_code, bad_th_res = _http_json(
            f"{self.app_url}/api/gemini/prompt/thoughts",
            method="POST",
            body={"thoughtIds": ["th-dental-pdf-pivot"], "constraintOverrides": {"capitalCeiling": "not-a-number"}},
        )
        self.assertEqual(bad_th_code, 400)
        self.assertFalse(bad_th_res["ok"])

        bad_pat_code, bad_pat_res = _http_json(
            f"{self.app_url}/api/gemini/prompt/patterns",
            method="POST",
            body={"constraintOverrides": {"weeklyHoursAvailable": "abc"}},
        )
        self.assertEqual(bad_pat_code, 400)
        self.assertFalse(bad_pat_res["ok"])

        # 3. Preview & Commit v1.1 Gemini Synthesis Payload creating new_opportunities + suggested_links
        gem_md = """
Synthesized from the zero-egress EDI 835 spark:
```json
{
  "schema_version": "1.1",
  "target_opportunity_id": null,
  "new_opportunities": [
    {
      "id": "opp-edi835-local",
      "title": "Zero-Egress Dental EDI 835 Denial Appeal Desktop Tool",
      "problem_statement": "Dental billing coordinators lose weekly hours drafting denial appeal letters by hand and EHR APIs gate automated submission.",
      "target_buyer": "Multi-chair Dental Group Billing Leads ($350/mo)",
      "track": "SaaS & Workflow",
      "estimated_capital_usd": 1200,
      "required_weekly_hours": 10,
      "payback_days": 30,
      "kill_criteria": ["Fewer than 3/8 clinics adopt local PDF appeal export"],
      "leverage_tags": ["python", "workflow", "privacy"],
      "source_thought_ids": ["th-dental-pdf-pivot"]
    }
  ],
  "evidence_atoms": [
    {
      "claim": "Clearinghouse batch EDI 835 files can be exported locally from top dental practice systems as standard files.",
      "category": "feasibility",
      "confidence": "Assumed",
      "risk_weight": 5,
      "evidence_mode": "desk",
      "stance": "supports"
    }
  ],
  "suggested_links": [
    {
      "source_type": "idea",
      "source_id": "opp-edi835-local",
      "target_type": "idea",
      "target_id": "opp-dental-denials",
      "relation": "variant_of",
      "note": "Offline file-based wedge bypassing $10k EHR partner API gate",
      "strength": 5
    }
  ]
}
```
"""
        code, prev = _http_json(f"{self.app_url}/api/gemini/preview", method="POST", body={"rawText": gem_md})
        self.assertEqual(code, 200)
        self.assertTrue(prev["ok"], msg=str(prev["errors"]))
        self.assertEqual(len(prev["preview"]["newOpportunities"]), 1)
        self.assertEqual(len(prev["preview"]["suggestedLinks"]), 1)

        code, comm = _http_json(f"{self.app_url}/api/gemini/commit", method="POST", body={"rawText": gem_md, "actor": "gemini"})
        self.assertEqual(code, 200)
        self.assertEqual(comm["commitSummary"]["createdOpportunitiesCount"], 1)
        self.assertGreaterEqual(comm["commitSummary"]["createdLinksCount"], 2)

    def test_03_promote_starter_beliefs_neutral_buyer_and_patterns_exclude_killed(self) -> None:
        # 1. BUG-05 & BUG-10: Promoting SaaS & Hardware thoughts without target_buyer synthesizes neutral buyer,
        # seeds 2 starter Unknown Risk-4/5 beliefs (demand & pricing), and gives non-zero track-differentiated scores.
        _http_json(
            f"{self.app_url}/api/thoughts",
            method="POST",
            body={
                "id": "th-cold-pharma",
                "title": "Cold-chain Pharma Vial Temperature Logger",
                "body": "USB-C hardware telemetry logger for clinic vaccine refrigerators.",
                "kind": "spark",
                "tags": ["hardware", "iot"],
            },
        )
        _http_json(
            f"{self.app_url}/api/thoughts",
            method="POST",
            body={
                "id": "th-devops-saas",
                "title": "Zero-egress DevOps IAM Policy Drift Guard",
                "body": "Automated SaaS workflow alerts for cloud IAM changes.",
                "kind": "spark",
                "tags": ["saas", "cloud"],
            },
        )

        p_hw_code, p_hw = _http_json(
            f"{self.app_url}/api/thoughts/th-cold-pharma/promote",
            method="POST",
            body={"track": "Connected Hardware & IoT"},
        )
        p_sw_code, p_sw = _http_json(
            f"{self.app_url}/api/thoughts/th-devops-saas/promote",
            method="POST",
            body={"track": "SaaS & Workflow"},
        )
        self.assertEqual(p_hw_code, 200)
        self.assertEqual(p_sw_code, 200)

        hw_opp = p_hw["opportunity"]
        sw_opp = p_sw["opportunity"]
        self.assertTrue(hw_opp["target_buyer"])
        self.assertNotIn("e-commerce", hw_opp["target_buyer"].lower())
        self.assertGreater(hw_opp["scores"]["market_pull"], 0)
        self.assertGreater(hw_opp["scores"]["personal_edge"], 0)
        self.assertGreater(sw_opp["scores"]["market_pull"], 0)
        self.assertNotEqual(hw_opp["scores"]["market_pull"], sw_opp["scores"]["market_pull"])

        # Both promoted opportunities should have 2 starter Unknown Risk-4/5 beliefs (demand & pricing) and appear in NBA
        _, ds = _http_json(f"{self.app_url}/api/decision/state")
        for opp in (hw_opp, sw_opp):
            atoms = [e for e in ds["evidenceLedger"] if opp["id"] in (e.get("opportunityIds") or [e.get("opportunityId")])]
            self.assertEqual(len(atoms), 2, msg=f"Expected 2 starter beliefs for {opp['id']}, got {atoms}")
            self.assertEqual({a["category"] for a in atoms}, {"demand", "pricing"})
            self.assertTrue(all(a["confidence"] == "Unknown" and a["riskWeight"] >= 4 for a in atoms))
            self.assertTrue(any(n["opportunityId"] == opp["id"] for n in ds["nextBestActions"]))

        # 2. BUG-07: Killed Graveyard ideas excluded from Patterns blindSpotPatterns
        domain_service.seed_sample_dataset()
        pat_code, pat_res = _http_json(f"{self.app_url}/api/patterns")
        self.assertEqual(pat_code, 200)
        killed_ids = {g["id"] for g in domain_service.get_decision_state()["graveyard"]}
        self.assertIn("opp-ecom-returns", killed_ids)
        for bs in pat_res["patterns"]["blindSpotPatterns"]:
            overlap = set(bs.get("ideaIds") or []) & killed_ids
            self.assertEqual(overlap, set(), msg=f"Killed Graveyard IDs leaked into blindSpotPatterns: {overlap}")


if __name__ == "__main__":
    unittest.main()
