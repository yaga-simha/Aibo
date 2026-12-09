#!/usr/bin/env python3
"""
End-to-End Tests for Aibo Entrepreneurship Decision Dashboard:
  1. 4 Linked Entities CRUD (Self-Graph, Opportunity Nodes, M:N Evidence Ledger, Validation Bets)
  2. Strict kill_reason enforcement when status = 'killed'
  3. MCDA scoring (personal_edge, market_pull, confidence, effort) & Constraint Filtering
  4. Value-of-Information (VoI) Next-Best-Action ranking
  5. Bidirectional Gemini Loop (Context-In Prompt Compiler, Fenced JSON Extractor, Schema Validation)
  6. Automatic Contradiction Detection (explicit contradicts_id + implicit quantitative/polarity conflict)
  7. Live HTTP REST lifecycle (/api/decision/* and /api/gemini/*) in an isolated temp workspace
"""

from __future__ import annotations

import http.server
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
import gemini_bridge  # noqa: E402
import meta_loader  # noqa: E402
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
        code = exc.code
        exc.close()
        return code, json.loads(raw) if raw else {}


class DecisionDashboardTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmpdir = tempfile.TemporaryDirectory()
        self.tmp_path = Path(self.tmpdir.name)
        db.init_db()
        tmp_db = self.tmp_path / "aibo.db"
        shutil.copy2(db.DB_PATH, tmp_db)

        self._orig_db = (db.DATA_DIR, db.DB_PATH, db.SNAPSHOT_PATH, db.BACKUPS_DIR)
        db.DATA_DIR = self.tmp_path
        db.DB_PATH = tmp_db
        db.SNAPSHOT_PATH = self.tmp_path / "aibo_snapshot.json"
        db.BACKUPS_DIR = self.tmp_path / "backups"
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

    def test_01_four_entities_kill_invariant_and_constraints(self) -> None:
        # 1. Configure Self-Graph constraints & leverage
        sg = domain_service.update_self_graph({
            "capitalCeiling": 10000,
            "runwayMonths": 6,
            "weeklyHoursAvailable": 15,
            "paybackHorizonDays": 40,
            "riskTolerance": "conservative",
            "verifiableSkills": [{"id": "s1", "name": "Python API Automation", "domain": "software"}],
            "socialAgency": [{"id": "a1", "network": "B2B DevOps CTOs", "distributionReach": "DevOps CTOs"}],
        })
        self.assertEqual(sg["capitalCeiling"], 10000.0)

        # 2. Upsert two Opportunity Nodes (one fits, one breaches CapEx & Hours)
        domain_service.upsert_opportunity({
            "id": "opp-fit",
            "title": "DevOps Audit Log Webhook Guard",
            "problem_statement": "Automated audit trail alert pipeline for B2B DevOps engineering teams.",
            "target_buyer": "B2B DevOps CTOs ($500/mo)",
            "status": "validating",
            "kill_criteria": ["Fewer than 2/5 DevOps CTOs pay $500/mo"],
            "required_weekly_hours": 10,
            "capital_required": 1200,
            "payback_days": 25,
            "leverage_tags": ["python", "devops", "api"],
            "scores": {"bleedingBudget": 17, "speedToCash": 13, "channelReach": 12, "unitEcon": 9, "blackBoxPurity": 9, "gate0SpeedCost": 9, "ipPilotFit": 4, "softwareAiMoat": 8, "volumeSafety": 4},
        })
        domain_service.upsert_opportunity({
            "id": "opp-breach",
            "title": "Heavy Hardware Edge Rack Appliance",
            "problem_statement": "On-premise GPU cluster box requiring $18,000 inventory.",
            "target_buyer": "Plant Directors",
            "status": "exploring",
            "kill_criteria": ["Inventory exceeds $10k ceiling"],
            "required_weekly_hours": 28,
            "capital_required": 18000,
            "payback_days": 90,
        })

        # 3. Strict invariant: killed status without kill_reason must raise ValueError
        with self.assertRaises(ValueError):
            domain_service.kill_opportunity("opp-breach", kill_reason="   ")

        # 4. Kill with valid rationale & verify Graveyard
        killed = domain_service.kill_opportunity("opp-breach", kill_reason="Violates $10k capital ceiling and 15h/wk solo limit", triggered_criteria=["kc-1"])
        self.assertEqual(killed["opportunity"]["status"], "killed")

        ds = domain_service.get_decision_state()
        self.assertEqual(len(ds["activeOpportunities"]), 1)
        self.assertEqual(len(ds["graveyard"]), 1)
        self.assertTrue(ds["activeOpportunities"][0]["constraints"]["passes"])
        self.assertGreater(ds["activeOpportunities"][0]["scores"]["personal_edge"], 65)

        # Constraint check flips dynamically when hours slider is tightened to 8h/wk
        tight_ds = domain_service.get_decision_state({"weeklyHoursAvailable": 8})
        self.assertFalse(tight_ds["activeOpportunities"][0]["constraints"]["passes"])
        self.assertEqual(tight_ds["activeOpportunities"][0]["constraints"]["violations"][0]["code"], "HOURS_EXCEEDED")

    def test_02_evidence_linking_bets_and_voi_queue(self) -> None:
        domain_service.seed_sample_dataset()
        ds = domain_service.get_decision_state()
        # Shared atom ev-shared-llm links to both opp-soc2-drift and opp-dental-denials
        shared = next(e for e in ds["evidenceLedger"] if e["id"] == "ev-shared-llm")
        self.assertIn("opp-soc2-drift", shared["opportunityIds"])
        self.assertIn("opp-dental-denials", shared["opportunityIds"])

        # VoI Next-Best-Action Queue must prioritize high-risk Contradicted / Unknown atoms
        nba = ds["nextBestActions"]
        self.assertGreaterEqual(len(nba), 4)
        self.assertGreaterEqual(nba[0]["riskWeight"], 4)
        self.assertIn(nba[0]["actionType"], ("gemini_research", "validation_bet"))

        # Resolve validation bet -> updates linked evidence to Verified
        bet_res = domain_service.resolve_validation_bet(
            "bet-soc2-1",
            status="passed",
            outcome="4/8 Seed CTOs booked staging install at $650/mo",
            update_evidence_confidence="Verified",
        )
        self.assertEqual(bet_res["bet"]["status"], "passed")
        self.assertEqual(bet_res["updatedEvidence"]["confidence"], "Verified")

    def test_03_gemini_prompt_compiler_and_contradiction_ingestion(self) -> None:
        domain_service.seed_sample_dataset()

        # 1. Tool -> Gemini Gap Prompt Compiler
        prompt_out = gemini_bridge.compile_research_prompt("opp-soc2-drift", focus_evidence_id="ev-soc2-assumed-price")
        ptxt = prompt_out["promptText"]
        self.assertIn("Founder Self-Graph", ptxt)
        self.assertIn("opp-soc2-drift", ptxt)
        self.assertIn("Explicit Kill Criteria", ptxt)
        self.assertIn("PRIMARY FOCUS GAP", ptxt)
        self.assertIn('"schema_version"', ptxt)

        # 2. Invalid schema fails gracefully with errors
        bad_raw = "Here is text without a valid JSON object"
        with self.assertRaises(ValueError):
            gemini_bridge.extract_json_block(bad_raw)

        bad_schema_res = gemini_bridge.preview_gemini_ingestion('```json\n{"schema_version":"1.0","target_opportunity_id":"opp-soc2-drift","evidence_atoms":[{"claim":"ok","category":"bad","confidence":"Wrong","risk_weight":9}]}\n```')
        self.assertFalse(bad_schema_res["ok"])
        self.assertGreaterEqual(len(bad_schema_res["errors"]), 3)

        # 3. Gemini -> Tool: Paste raw markdown with fenced json conflicting with Assumed pricing atom ev-soc2-assumed-price
        mock_gemini_md = """
Here is what desk pricing benchmarks show:
- Compliance platforms include drift monitoring free in their $199/mo starter bundle.

```json
{
  "schema_version": "1.0",
  "target_opportunity_id": "opp-soc2-drift",
  "opportunity_updates": {
    "kill_criteria_additions": ["Competitors offer drift alerts at $0 add-on cost"],
    "required_weekly_hours": 14
  },
  "evidence_atoms": [
    {
      "id": "ev-soc2-gem-pricing-1",
      "claim": "Incumbent compliance suites bundle drift monitoring at $199/mo free add-on, so Seed SaaS CTOs refuse $650/month standalone pricing.",
      "category": "pricing",
      "confidence": "Verified",
      "risk_weight": 5,
      "evidence_mode": "desk",
      "source_url": "https://example.org/pricing-audit-2026",
      "stance": "refutes"
    }
  ],
  "suggested_validation_bets": [
    {
      "linked_claim_index": 0,
      "hypothesis": "Pitch $350/mo drift monitoring to 5 Seed CTOs who rejected $15k annual GRC contracts",
      "success_metric": ">= 2/5 agree to $350/mo pilot invoice",
      "time_box_hours": 3,
      "deadline_days": 4,
      "budget_usd": 0
    }
  ]
}
```
"""
        prev = gemini_bridge.preview_gemini_ingestion(mock_gemini_md)
        self.assertTrue(prev["ok"], msg=str(prev["errors"]))
        contras = prev["preview"]["contradictions"]
        self.assertTrue(any(c["existingId"] == "ev-soc2-assumed-price" for c in contras), msg=str(contras))
        self.assertIn("ev-soc2-assumed-price", prev["preview"]["flippedAssumedIds"])

        # 4. HTTP lifecycle via live test server: preview -> commit -> verify updated Confidence & Contradicted status
        code, http_prev = _http_json(f"{self.app_url}/api/gemini/preview", method="POST", body={"rawText": mock_gemini_md})
        self.assertEqual(code, 200)
        self.assertTrue(http_prev["ok"])

        code, http_commit = _http_json(f"{self.app_url}/api/gemini/commit", method="POST", body={"rawText": mock_gemini_md, "actor": "gemini"})
        self.assertEqual(code, 200)
        self.assertTrue(http_commit["ok"])
        self.assertGreaterEqual(http_commit["commitSummary"]["contradictionsFlagged"], 1)
        self.assertIn("ev-soc2-assumed-price", http_commit["commitSummary"]["flippedAssumedIds"])

        # Verify HTTP GET /api/decision/state shows updated atom & constraint slider override
        code, http_ds = _http_json(f"{self.app_url}/api/decision/state?capitalCeiling=25000&weeklyHoursAvailable=30&paybackHorizonDays=90")
        self.assertEqual(code, 200)
        ev_flipped = next(e for e in http_ds["evidenceLedger"] if e["id"] == "ev-soc2-assumed-price")
        self.assertEqual(ev_flipped["confidence"], "Contradicted")
        cnc_opp = next(o for o in http_ds["opportunities"] if o["id"] == "opp-cnc-spindle")
        self.assertTrue(cnc_opp["constraints"]["passes"])


if __name__ == "__main__":
    unittest.main()
