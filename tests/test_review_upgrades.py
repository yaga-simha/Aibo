#!/usr/bin/env python3
"""
Tests for external reviewer upgrades:
  1. SQLite WAL mode + busy_timeout >= 10000 + PRAGMA data_version / SSE change detection
  2. Version-controlled ./prompts/*.md live reload & variable interpolation + GET /api/prompts/templates
  3. Compact Belief Verdict v1.2 schema (belief_id, verdict, confidence_delta, evidence_quotes, source_urls, recommended_next_gap)
  4. Transactional rollback on ingest failure + POST /api/ingest/research + watched ./inbox/ (processed/ vs failed/)
  5. Single-source Self-Graph <-> profile.hardCap <-> Engine.computeBudgetHealth() ($15,000 -> $14.8k)
  6. Local Gemma Mom-Test & Bayesian pre-processor (POST /api/gemma/preprocess-ingest)
"""

from __future__ import annotations

import json
import sqlite3
import subprocess
import sys
import tempfile
import threading
import time
import unittest
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

TESTS_DIR = Path(__file__).resolve().parent
APP_DIR = TESTS_DIR.parent
sys.path.insert(0, str(APP_DIR))
sys.path.insert(0, str(APP_DIR / "scripts"))

import db  # noqa: E402
import domain_service  # noqa: E402
import gemini_bridge  # noqa: E402
import gemma_preprocessor  # noqa: E402
import ingest_research  # noqa: E402
import meta_loader  # noqa: E402
import prompt_templates  # noqa: E402
import server  # noqa: E402

NO_PROXY = urllib.request.build_opener(urllib.request.ProxyHandler({}))


def _http_json(url: str, method: str = "GET", body: dict[str, Any] | None = None) -> tuple[int, dict[str, Any]]:
    headers = {"Accept": "application/json", "X-Aibo-Actor": "gemini"}
    data = None
    if body is not None:
        headers["Content-Type"] = "application/json"
        data = json.dumps(body, ensure_ascii=False).encode("utf-8")
    req = urllib.request.Request(url, data=data, method=method, headers=headers)
    try:
        with NO_PROXY.open(req, timeout=8.0) as resp:
            return resp.status, json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        raw = exc.read().decode("utf-8", errors="replace")
        code = exc.code
        exc.close()
        return code, json.loads(raw)


class ReviewUpgradesTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmpdir = tempfile.TemporaryDirectory()
        self.tmp_path = Path(self.tmpdir.name)
        self._orig_db = (db.DATA_DIR, db.DB_PATH, db.SNAPSHOT_PATH, db.BACKUPS_DIR)
        tmp_db = self.tmp_path / "aibo.db"
        db.DATA_DIR = self.tmp_path
        db.DB_PATH = tmp_db
        db.SNAPSHOT_PATH = self.tmp_path / "aibo_snapshot.json"
        db.BACKUPS_DIR = self.tmp_path / "backups"
        db.reset_to_seed()
        domain_service.seed_sample_dataset(actor="founder")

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

    def test_01_wal_busy_timeout_and_sse_external_write(self) -> None:
        with db.get_connection() as conn:
            jm = str(conn.execute("PRAGMA journal_mode;").fetchone()[0]).lower()
            bt = int(conn.execute("PRAGMA busy_timeout;").fetchone()[0])
            self.assertEqual(jm, "wal")
            self.assertGreaterEqual(bt, 10000)

        # Open SSE stream in background reader and mutate SQLite from a separate connection
        events_seen: list[str] = []

        def _read_sse() -> None:
            req = urllib.request.Request(f"{self.app_url}/api/events")
            with NO_PROXY.open(req, timeout=6.0) as resp:
                for _ in range(12):
                    line = resp.readline().decode("utf-8", errors="replace")
                    if not line:
                        break
                    events_seen.append(line.strip())
                    if any("db_changed" in s for s in events_seen):
                        break

        t = threading.Thread(target=_read_sse, daemon=True)
        t.start()
        time.sleep(0.4)

        # Simulate external CLI writer updating SQLite directly
        ext_conn = sqlite3.connect(str(db.DB_PATH), timeout=10.0, factory=db._AutoCloseConnection)
        try:
            ext_conn.execute("PRAGMA busy_timeout = 10000;")
            ext_conn.execute(
                "UPDATE self_graph SET ground_realities_note = 'External script write test' WHERE id = 'default'"
            )
            ext_conn.commit()
        finally:
            ext_conn.close()

        t.join(timeout=4.0)
        joined = "\n".join(events_seen)
        self.assertIn("event: connected", joined)
        self.assertIn("event: db_changed", joined)

    def test_02_prompts_templates_and_unified_budget_health(self) -> None:
        code, tlist = _http_json(f"{self.app_url}/api/prompts/templates")
        self.assertEqual(code, 200)
        names = {t["name"] for t in tlist["templates"]}
        self.assertTrue({"research_gap", "ask_gemini", "log_validation_bet", "synthesize_thoughts", "analyze_patterns"}.issubset(names))

        code, p1 = _http_json(f"{self.app_url}/api/gemini/prompt?opportunityId=opp-soc2-drift&mode=research_gap")
        self.assertEqual(code, 200)
        self.assertIn("24,000", p1["promptText"])
        self.assertIn(p1["beliefId"], p1["promptText"])
        self.assertIn("recommended_next_gap", p1["promptText"])

        code, p2 = _http_json(f"{self.app_url}/api/gemini/prompt?opportunityId=opp-soc2-drift&mode=ask_gemini")
        self.assertEqual(code, 200)
        self.assertIn("Adversarial Market & Buyer Validation", p2["promptText"])

        # Live edit on a temporary template reloads cleanly from disk without restart
        orig_dir = prompt_templates.PROMPTS_DIR
        try:
            custom_dir = self.tmp_path / "prompts"
            custom_dir.mkdir(parents=True, exist_ok=True)
            (custom_dir / "research_gap.md").write_text("---\nid: research_gap\n---\nCUSTOM TOKEN {{focus_belief_id}}", encoding="utf-8")
            prompt_templates.PROMPTS_DIR = custom_dir
            res_custom = gemini_bridge.compile_research_prompt("opp-soc2-drift")
            self.assertIn("CUSTOM TOKEN ", res_custom["promptText"])
        finally:
            prompt_templates.PROMPTS_DIR = orig_dir

        # Unified budget health in Engine.computeBudgetHealth() using state from SQLite ($24,000 - $180 net spend)
        st = db.read_state_readonly()
        self.assertEqual(float(st["selfGraph"]["capitalCeiling"]), 24000.0)
        self.assertEqual(float(st["profile"]["hardCap"]), 24000.0)
        js_out = subprocess.check_output(
            [
                "node", "-e",
                (
                    "const E = require('./engine.js'); "
                    "const fs = require('fs'); "
                    "const meta = {"
                    "  constraints: JSON.parse(fs.readFileSync('meta/founder_constraints.json','utf8')),"
                    "  knockouts: JSON.parse(fs.readFileSync('meta/knockouts.json','utf8')),"
                    "  rubric: JSON.parse(fs.readFileSync('meta/rubric.json','utf8')),"
                    "  taxonomy: JSON.parse(fs.readFileSync('meta/taxonomy.json','utf8')),"
                    "  ecosystemRules: JSON.parse(fs.readFileSync('meta/ecosystem_rules.json','utf8')),"
                    "  coherenceRules: JSON.parse(fs.readFileSync('meta/coherence_rules.json','utf8')),"
                    "  narrativePolicy: JSON.parse(fs.readFileSync('meta/narrative_policy.json','utf8'))"
                    "};"
                    "E.configureMeta(meta);"
                    f"const st = {json.dumps({'selfGraph': st['selfGraph'], 'profile': st['profile'], 'ledger': st['ledger']})};"
                    "console.log(JSON.stringify(E.computeBudgetHealth(st)));"
                ),
            ],
            cwd=str(APP_DIR),
            text=True,
        )
        b_obj = json.loads(js_out.strip())
        self.assertEqual(b_obj["hardCap"], 24000)
        self.assertEqual(b_obj["netBusinessBalance"], 24000 + b_obj["pilotRevenue"] - b_obj["totalBusinessOutflow"])
        self.assertEqual(b_obj["netBusinessBalance"], 23820)

    def test_03_compact_verdict_rollback_and_inbox_watcher(self) -> None:
        inbox_dir = self.tmp_path / "inbox"
        inbox_dir.mkdir(parents=True, exist_ok=True)

        before_ev_cnt = len(db.list_evidence("opp-soc2-drift"))
        # Valid compact v1.2 fenced markdown dropped into ./inbox/
        valid_md = """
Summary bullets from Gemini.

```json
{
  "schema_version": "1.2",
  "target_opportunity_id": "opp-soc2-drift",
  "belief_id": "ev-soc2-assumed-price",
  "verdict": "refuted",
  "confidence_delta": -30,
  "evidence_quotes": [
    "Seed CTOs reported competitor bundles include continuous drift monitoring for $250/mo."
  ],
  "source_urls": [
    "https://example.org/grc-pricing-review"
  ],
  "recommended_next_gap": "Test a $299/mo standalone wedge pitch with 6 Seed CTOs."
}
```
"""
        (inbox_dir / "valid_verdict.md").write_text(valid_md, encoding="utf-8")
        # Invalid file dropped into ./inbox/ (must fail cleanly and move to failed/ without corrupting DB)
        (inbox_dir / "broken.json").write_text('{"schema_version":"1.2","verdict":"bogus"}', encoding="utf-8")

        report = ingest_research.process_inbox_once(inbox_dir, actor="gemini")
        self.assertEqual(report["scanned"], 2)
        self.assertEqual(report["processedCount"], 1)
        self.assertEqual(report["failedCount"], 1)
        self.assertTrue(list((inbox_dir / "processed").glob("*_valid_verdict.md")))
        self.assertTrue(list((inbox_dir / "failed").glob("*_broken.json")))
        self.assertTrue(list((inbox_dir / "failed").glob("*_broken.json.error.json")))

        # Confirm evidence atoms increased by 2 (1 verdict quote + 1 recommended_next_gap) and ev-soc2-assumed-price flipped Contradicted
        after_ev = db.list_evidence("opp-soc2-drift")
        self.assertGreaterEqual(len(after_ev), before_ev_cnt + 2)
        updated_target = next(e for e in after_ev if e["id"] == "ev-soc2-assumed-price")
        self.assertEqual(updated_target["confidence"], "Contradicted")

        # HTTP endpoint /api/ingest/research rejects malformed payload cleanly with 400 and rolls back
        pre_cnt = len(db.list_evidence("opp-soc2-drift"))
        bad_code, bad_res = _http_json(
            f"{self.app_url}/api/ingest/research",
            method="POST",
            body={
                "schema_version": "1.2",
                "target_opportunity_id": "opp-soc2-drift",
                "evidence_atoms": [
                    {"claim": "Valid claim text >= 8 chars", "category": "demand", "confidence": "Verified", "risk_weight": 4},
                    {"claim": "Bad URL", "category": "pricing", "confidence": "Verified", "risk_weight": 5, "source_url": "not-a-url"},
                ],
            },
        )
        self.assertEqual(bad_code, 400)
        self.assertFalse(bad_res["ok"])
        self.assertEqual(len(db.list_evidence("opp-soc2-drift")), pre_cnt)

    def test_04_gemma_mom_test_and_bayesian_preprocessor(self) -> None:
        # Direct Bayesian formula sanity checks: Cash supports >> Time supports >> Opinion supports
        op = gemma_preprocessor.compute_bayesian_update(0.50, "Opinion", "supports")
        tm = gemma_preprocessor.compute_bayesian_update(0.50, "Time", "supports")
        ca = gemma_preprocessor.compute_bayesian_update(0.50, "Cash", "supports")
        self.assertGreater(ca["posteriorPct"], tm["posteriorPct"])
        self.assertGreater(tm["posteriorPct"], op["posteriorPct"])

        # Test HTTP pre-processor endpoint (offline heuristic fallback cleanly returns classified items + valid v1.2 payload)
        code, res = _http_json(
            f"{self.app_url}/api/gemma/preprocess-ingest",
            method="POST",
            body={
                "opportunityId": "opp-soc2-drift",
                "ollamaUrl": "http://127.0.0.1:1",  # forces clean offline fallback
                "rawText": (
                    "CTO loved the demo idea and thinks teams need SOC2 monitoring.\n"
                    "VP Engineering scheduled a 45-minute staging VPC pilot call for Thursday.\n"
                    "CFO approved $650/mo pilot budget and requested the first invoice."
                ),
            },
        )
        self.assertEqual(code, 200)
        self.assertTrue(res["ok"])
        strengths = [it["commitment_strength"] for it in res["items"]]
        self.assertIn("Opinion", strengths)
        self.assertIn("Time", strengths)
        self.assertIn("Cash", strengths)
        self.assertEqual(res["geminiPayload"]["schema_version"], "1.2")

        # Staged payload commits cleanly via /api/ingest/research
        c_code, c_res = _http_json(
            f"{self.app_url}/api/ingest/research",
            method="POST",
            body=res["geminiPayload"],
        )
        self.assertEqual(c_code, 200)
        self.assertTrue(c_res["ok"])

    def test_05_dr_patel_mom_test_and_preprocessor_precision(self) -> None:
        # 1. Abbreviation-safe sentence splitting + refusal + negative LR
        dr_patel_note = (
            "Dr. Patel (5-chair practice) said HIPAA BAA + SOC2 audit costs $3,200/yr "
            "and refused a $200 pilot deposit."
        )
        code, res = _http_json(
            f"{self.app_url}/api/gemma/preprocess-ingest",
            method="POST",
            body={
                "opportunityId": "opp-dental-denials",
                "ollamaUrl": "http://127.0.0.1:1",
                "rawText": dr_patel_note,
            },
        )
        self.assertEqual(code, 200)
        self.assertTrue(res["ok"])
        self.assertEqual(res["engine"], "heuristic_fallback")
        self.assertEqual(len(res["items"]), 1)
        it = res["items"][0]
        self.assertTrue(it["claim"].startswith("Dr. Patel"))
        self.assertEqual(it["stance"], "refutes")
        self.assertLess(it["likelihoodRatio"], 1.0)
        self.assertLess(it["confidenceDelta"], 0)
        self.assertEqual(it["proposedConfidence"], "Contradicted")
        self.assertEqual(it["belief_id"], "ev-dental-3")

        # 2. Quoted expense ($3,200/yr) without payment cues must NOT false-trigger Cash,
        # and upper-bound numeric clash ($3,200 vs "under $2,000") forces stance='refutes'
        quote_only = "HIPAA BAA + SOC2 audit insurance costs $3,200/yr before signing first dental group."
        code2, res2 = _http_json(
            f"{self.app_url}/api/gemma/preprocess-ingest",
            method="POST",
            body={
                "opportunityId": "opp-dental-denials",
                "ollamaUrl": "http://127.0.0.1:1",
                "rawText": quote_only,
            },
        )
        self.assertEqual(code2, 200)
        it2 = res2["items"][0]
        self.assertNotEqual(it2["commitment_strength"], "Cash")
        self.assertEqual(it2["belief_id"], "ev-dental-3")
        self.assertEqual(it2["stance"], "refutes")
        self.assertLess(it2["confidenceDelta"], 0)

        # 3. Bare "call" without active commitment cue stays Opinion; expanded refusal verbs refute
        bare_call = (
            "Had a quick call with a friend about the workflow.\n"
            "Clinic manager declined the onboarding and changed the subject when pricing exceeds budget."
        )
        code3, res3 = _http_json(
            f"{self.app_url}/api/gemma/preprocess-ingest",
            method="POST",
            body={
                "opportunityId": "opp-dental-denials",
                "ollamaUrl": "http://127.0.0.1:1",
                "rawText": bare_call,
            },
        )
        self.assertEqual(code3, 200)
        self.assertEqual(res3["items"][0]["commitment_strength"], "Opinion")
        self.assertEqual(res3["items"][1]["stance"], "refutes")

        # 4. Conditional/hypothetical hedging downgrades $200 deposit to Opinion / neutral (never Verified Cash +41%)
        hedged_note = "Dr. Park said he might pay a $200 deposit next year if his partner agrees."
        code4, res4 = _http_json(
            f"{self.app_url}/api/gemma/preprocess-ingest",
            method="POST",
            body={
                "opportunityId": "opp-dental-denials",
                "ollamaUrl": "http://127.0.0.1:1",
                "rawText": hedged_note,
            },
        )
        self.assertEqual(code4, 200)
        it4 = res4["items"][0]
        self.assertEqual(it4["commitment_strength"], "Opinion")
        self.assertEqual(it4["stance"], "neutral")
        self.assertEqual(it4["confidenceDelta"], 0)
        self.assertNotEqual(it4["proposedConfidence"], "Verified")

        # 5. Non-currency bounds ("under 10 hours") do not false-trigger numeric currency clash against "$200"
        self.assertFalse(gemma_preprocessor._detect_numeric_upper_bound_clash(
            "Onboarding cost $200 during pilot.",
            "Setup takes under 10 hours for clinics.",
        ))
        self.assertFalse(gemini_bridge._has_upper_bound_clash(
            "Solo tier pricing is $50/mo per clinic.",
            "Setup takes under 10 hours for clinics.",
        ))
        self.assertTrue(gemini_bridge._has_upper_bound_clash(
            "HIPAA BAA + SOC2 audit costs $3,200/yr.",
            "HIPAA audit costs under $2,000 before pilot.",
        ))

    def test_06_ingest_aliases_unknown_flip_and_refutation_confidence(self) -> None:
        # Baseline opp-dental-denials confidence is 2% (Assumed=0.05, desk=0.45)
        _, ds_before = _http_json(f"{self.app_url}/api/decision/state")
        dental_before = next(o for o in ds_before["opportunities"] if o["id"] == "opp-dental-denials")
        self.assertEqual(dental_before["scores"]["confidence"], 2)

        # Validation rejects invalid risk_score values
        bad_val = gemini_bridge.validate_gemini_response({
            "schema_version": "1.2",
            "target_opportunity_id": "opp-dental-denials",
            "evidence_atoms": [
                {"claim": "Invalid risk score range test", "category": "pricing", "confidence": "Assumed", "risk_score": 6}
            ],
        })
        self.assertFalse(bad_val["ok"])

        # Valid payload using root source_url (string), atom source_urls[], risk_score alias, and omitted risk_weight
        refute_payload = {
            "schema_version": "1.2",
            "target_opportunity_id": "opp-dental-denials",
            "source_url": "https://example.org/hipaa-audit-benchmark",
            "evidence_atoms": [
                {
                    "id": "ev-dental-refute-1",
                    "claim": "HIPAA BAA + third-party audit insurance costs $3,200/yr minimum before pilot.",
                    "category": "regulatory",
                    "confidence": "Verified",
                    "risk_score": 5,
                    "evidence_mode": "market",
                    "source_urls": ["https://example.org/hipaa-quote-primary"],
                    "stance": "refutes",
                    "contradicts_id": "ev-dental-3",
                },
                {
                    "id": "ev-dental-inherited-url",
                    "claim": "Dental group owners also require signed vendor security questionnaire.",
                    "category": "regulatory",
                    "confidence": "Verified",
                    "evidence_mode": "desk",
                    "stance": "neutral",
                },
            ],
        }
        val_ok = gemini_bridge.validate_gemini_response(refute_payload)
        self.assertTrue(val_ok["ok"], msg=str(val_ok["errors"]))
        self.assertEqual(val_ok["warnings"], [])  # inherited root source_url avoids missing-URL warning
        atoms_norm = val_ok["normalized"]["evidence_atoms"]
        self.assertEqual(atoms_norm[0]["riskWeight"], 5)
        self.assertEqual(atoms_norm[0]["sourceUrl"], "https://example.org/hipaa-quote-primary")
        self.assertEqual(atoms_norm[1]["riskWeight"], 3)
        self.assertEqual(atoms_norm[1]["sourceUrl"], "https://example.org/hipaa-audit-benchmark")

        # Preview & commit single refutation against Unknown ev-dental-3: flips Unknown -> Contradicted and drops confidence 2% -> 0%
        single_refute = {
            "schema_version": "1.2",
            "target_opportunity_id": "opp-dental-denials",
            "evidence_atoms": [refute_payload["evidence_atoms"][0]],
        }
        p_code, prev = _http_json(f"{self.app_url}/api/gemini/preview", method="POST", body={"rawText": json.dumps(single_refute)})
        self.assertEqual(p_code, 200)
        self.assertIn("ev-dental-3", prev["preview"]["flippedAssumedIds"])
        self.assertEqual(prev["preview"]["afterScores"]["confidence"], 0)

        c_code, comm = _http_json(f"{self.app_url}/api/gemini/commit", method="POST", body={"rawText": json.dumps(single_refute), "actor": "gemini"})
        self.assertEqual(c_code, 200)
        self.assertIn("ev-dental-3", comm["commitSummary"]["flippedAssumedIds"])
        self.assertEqual(comm["commitSummary"]["afterScores"]["confidence"], 0)

        _, ds_after = _http_json(f"{self.app_url}/api/decision/state")
        ev3 = next(e for e in ds_after["evidenceLedger"] if e["id"] == "ev-dental-3")
        ev_ref = next(e for e in ds_after["evidenceLedger"] if e["id"] == "ev-dental-refute-1")
        dental_after = next(o for o in ds_after["opportunities"] if o["id"] == "opp-dental-denials")
        self.assertEqual(ev3["confidence"], "Contradicted")
        self.assertEqual(ev_ref["stance"], "refutes")
        self.assertEqual(dental_after["scores"]["confidence"], 0)
        self.assertGreaterEqual(dental_after["mcda"]["research_coverage"], 0)
        self.assertLessEqual(dental_after["mcda"]["research_coverage"], 100)

        # Python <-> JS parity on active_refute_only_cnt + research_coverage
        state_now = db.read_state_readonly()
        cand_dental = next(c for c in state_now["candidates"] if c["id"] == "opp-dental-denials")
        ev_with_orphan_refute = [
            *state_now["evidenceLedger"],
            {
                "id": "ev-orphan-refute",
                "opportunityId": "opp-dental-denials",
                "opportunityIds": ["opp-dental-denials"],
                "claim": "Clinics reject standalone portal login.",
                "category": "demand",
                "confidence": "Verified",
                "riskWeight": 4,
                "stance": "refutes",
            },
        ]
        py_mcda = meta_loader.compute_opportunity_mcda(
            cand_dental, self_graph=state_now["selfGraph"], evidence_atoms=ev_with_orphan_refute, bets=state_now["validationBets"]
        )
        js_mcda_out = subprocess.check_output(
            [
                "node", "-e",
                (
                    "const E = require('./engine.js');"
                    f"const res = E.computeOpportunityMcda({json.dumps(cand_dental)}, {json.dumps(state_now['selfGraph'])}, {json.dumps(ev_with_orphan_refute)}, {json.dumps(state_now['validationBets'])});"
                    "console.log(JSON.stringify(res));"
                ),
            ],
            cwd=str(APP_DIR),
            text=True,
        )
        js_mcda = json.loads(js_mcda_out.strip())
        self.assertEqual(py_mcda["confidence"], js_mcda["confidence"])
        self.assertEqual(py_mcda["research_coverage"], js_mcda["research_coverage"])
        self.assertLessEqual(py_mcda["confidence"], 5)

        # Explicit riskWeight=None parity check (both Python and JS must default to 3, never 0->1)
        ev_null_rw = [
            {
                "id": "ev-null-rw-1",
                "opportunityId": "opp-dental-denials",
                "opportunityIds": ["opp-dental-denials"],
                "claim": "Null riskWeight defaults cleanly to 3.",
                "category": "demand",
                "confidence": "Verified",
                "riskWeight": None,
                "stance": "supports",
            },
        ]
        py_null = meta_loader.compute_opportunity_mcda(
            cand_dental, self_graph=state_now["selfGraph"], evidence_atoms=ev_null_rw, bets=[]
        )
        js_null = json.loads(subprocess.check_output(
            [
                "node", "-e",
                (
                    "const E = require('./engine.js');"
                    f"console.log(JSON.stringify(E.computeOpportunityMcda({json.dumps(cand_dental)}, {json.dumps(state_now['selfGraph'])}, {json.dumps(ev_null_rw)}, [])));"
                ),
            ],
            cwd=str(APP_DIR),
            text=True,
        ).strip())
        self.assertEqual(py_null["confidence"], js_null["confidence"])
        self.assertEqual(py_null["confidence"], 27)
        self.assertEqual(py_null["research_coverage"], js_null["research_coverage"])

    def test_07_track_aware_promote_patterns_titles_and_clean_search(self) -> None:
        # 1. Track-aware defaults on thought promotion (no flat 96% GM)
        for tid, track_name, gm_low, gm_high, pb in (
            ("th-prom-sw", "SaaS & Workflow", 80.0, 85.0, 30),
            ("th-prom-hw", "Connected Hardware & IoT", 45.0, 55.0, 60),
            ("th-prom-svc", "Tech-Enabled Service", 60.0, 70.0, 30),
        ):
            _http_json(
                f"{self.app_url}/api/thoughts",
                method="POST",
                body={"id": tid, "title": f"Idea for {track_name}", "body": "Realistic track unit economics check.", "kind": "spark"},
            )
            p_code, p_res = _http_json(
                f"{self.app_url}/api/thoughts/{tid}/promote",
                method="POST",
                body={"track": track_name, "target_buyer": "B2B Ops Leads"},
            )
            self.assertEqual(p_code, 200)
            opp = p_res["opportunity"]
            gm = meta_loader.compute_unit_economics(opp["econ"])["grossMarginPct"]
            self.assertGreaterEqual(gm, gm_low, msg=f"{track_name} GM {gm}")
            self.assertLessEqual(gm, gm_high, msg=f"{track_name} GM {gm}")
            self.assertEqual(opp["payback_days"], pb)

        # Explicit econ override is preserved
        _http_json(
            f"{self.app_url}/api/thoughts",
            method="POST",
            body={"id": "th-prom-ovr", "title": "Explicit Econ Override Idea", "body": "Custom econ check.", "kind": "spark"},
        )
        ovr_code, ovr_res = _http_json(
            f"{self.app_url}/api/thoughts/th-prom-ovr/promote",
            method="POST",
            body={"track": "Connected Hardware & IoT", "econ": {"sellPrice": 1000, "landedBom": 100, "outsourcedMfg": 0, "pkgShip": 0, "scrapPct": 0}},
        )
        self.assertEqual(ovr_code, 200)
        self.assertEqual(meta_loader.compute_unit_economics(ovr_res["opportunity"]["econ"])["grossMarginPct"], 90.0)

        # 2. Patterns API exposes ideaTitles alongside ideaIds
        pat_code, pat_res = _http_json(f"{self.app_url}/api/patterns")
        self.assertEqual(pat_code, 200)
        pat = pat_res["patterns"]
        self.assertTrue(len(pat["recurringThemes"]) > 0)
        for th in pat["recurringThemes"]:
            self.assertIn("ideaTitles", th)
            self.assertEqual(len(th["ideaTitles"]), len(th["ideaIds"]))
        for bs in pat["blindSpotPatterns"]:
            self.assertIn("ideaTitles", bs)
            self.assertEqual(len(bs["ideaTitles"]), len(bs["ideaIds"]))

        # 3. Search snippets have no leading pipes or repeated titles
        for q_str in ("SOC2", ""):
            s_code, s_res = _http_json(f"{self.app_url}/api/search?q={q_str}")
            self.assertEqual(s_code, 200)
            self.assertTrue(len(s_res["results"]) > 0)
            for item in s_res["results"]:
                snip = str(item.get("snippet") or "")
                title = str(item.get("title") or "")
                self.assertFalse(snip.startswith("|"), msg=f"Leading pipe in snippet: {snip!r}")
                self.assertFalse(snip.startswith(" |"), msg=f"Leading pipe in snippet: {snip!r}")
                self.assertFalse(snip.startswith("·"), msg=f"Leading dot in snippet: {snip!r}")
                if title:
                    self.assertNotEqual(snip.strip().lower(), title.strip().lower(), msg=f"Duplicate title in snippet: {snip!r}")

    def test_08_mom_test_incumbent_refusal_clean_claims_and_belief_matching(self) -> None:
        # Gate 2 fix: Abbreviation-safe single sentence + pricing synonym match, while generic refusal stays new_belief
        abbrev_note = "Dr. Smith at Acme Inc. said $1.5k/mo is already covered by their existing tier."
        c_ab, r_ab = _http_json(
            f"{self.app_url}/api/gemma/preprocess-ingest",
            method="POST",
            body={"opportunityId": "opp-soc2-drift", "ollamaUrl": "http://127.0.0.1:1", "rawText": abbrev_note},
        )
        self.assertEqual(c_ab, 200)
        self.assertEqual(len(r_ab["items"]), 1)
        ab_it = r_ab["items"][0]
        self.assertEqual(ab_it["claim"], abbrev_note)
        self.assertEqual(ab_it["stance"], "refutes")
        self.assertEqual(ab_it["category"], "pricing")
        self.assertEqual(ab_it["belief_id"], "ev-soc2-assumed-price")

        gen_note = "Happy with our current vendor, not a priority right now."
        c_gen, r_gen = _http_json(
            f"{self.app_url}/api/gemma/preprocess-ingest",
            method="POST",
            body={"opportunityId": "opp-soc2-drift", "ollamaUrl": "http://127.0.0.1:1", "rawText": gen_note},
        )
        self.assertEqual(c_gen, 200)
        self.assertEqual(len(r_gen["items"]), 1)
        self.assertEqual(r_gen["items"][0]["stance"], "refutes")
        self.assertEqual(r_gen["items"][0]["belief_id"], "new_belief")

        # BUG-03: Polite B2B incumbent-substitution refusal classifies as refutes, matches pricing belief,
        # preserves clean claim text, and exposes availableBeliefs[] + structured commitment_tier/Bayesian fields.
        note = "Our existing vendor already bundles this for free."
        code, res = _http_json(
            f"{self.app_url}/api/gemma/preprocess-ingest",
            method="POST",
            body={
                "opportunityId": "opp-soc2-drift",
                "ollamaUrl": "http://127.0.0.1:1",
                "rawText": note,
            },
        )
        self.assertEqual(code, 200)
        self.assertTrue(res["ok"])
        self.assertEqual(res["engine"], "heuristic_fallback")
        self.assertEqual(len(res["items"]), 1)
        it = res["items"][0]
        self.assertEqual(it["stance"], "refutes")
        self.assertEqual(it["commitment_strength"], "Opinion")
        self.assertEqual(it["belief_id"], "ev-soc2-assumed-price")
        self.assertEqual(it["claim"], note)
        self.assertFalse(it["claim"].startswith("["))

        avail = res.get("availableBeliefs") or []
        self.assertTrue(any(b["id"] == "ev-soc2-assumed-price" for b in avail))

        atom = res["geminiPayload"]["evidence_atoms"][0]
        self.assertEqual(atom["claim"], note)
        self.assertEqual(atom["commitment_tier"], "opinion")
        self.assertEqual(atom["bayesian_prior_pct"], it["priorPct"])
        self.assertEqual(atom["bayesian_posterior_pct"], it["posteriorPct"])
        self.assertEqual(atom.get("contradicts_id"), "ev-soc2-assumed-price")

        # Commit staged payload and verify SQLite + snapshot persistence of structured fields
        c_code, c_res = _http_json(
            f"{self.app_url}/api/ingest/research",
            method="POST",
            body=res["geminiPayload"],
        )
        self.assertEqual(c_code, 200)
        self.assertTrue(c_res["ok"])
        ev_rows = db.list_evidence("opp-soc2-drift")
        saved = next(e for e in ev_rows if e["claim"] == note)
        self.assertEqual(saved["commitmentTier"], "opinion")
        self.assertEqual(saved["bayesianPriorPct"], it["priorPct"])
        self.assertEqual(saved["bayesianPosteriorPct"], it["posteriorPct"])

        snap = db.get_full_state()
        snap_ev = next(e for e in snap["evidenceLedger"] if e["claim"] == note)
        self.assertEqual(snap_ev["commitmentTier"], "opinion")
        self.assertEqual(snap_ev["bayesianPriorPct"], it["priorPct"])
        self.assertEqual(snap_ev["bayesianPosteriorPct"], it["posteriorPct"])

        # Snapshot export + restore round-trip preserves structured fields
        snap_path = db.export_snapshot()
        snap_json = json.loads(snap_path.read_text(encoding="utf-8"))
        snap_json_ev = next(e for e in snap_json["evidenceLedger"] if e["claim"] == note)
        self.assertEqual(snap_json_ev["commitmentTier"], "opinion")
        self.assertEqual(snap_json_ev["bayesianPriorPct"], it["priorPct"])
        self.assertEqual(snap_json_ev["bayesianPosteriorPct"], it["posteriorPct"])

        st_code, st_res = _http_json(f"{self.app_url}/api/state", method="POST", body=snap)
        self.assertEqual(st_code, 200)
        self.assertTrue(st_res["ok"])
        reloaded_ev = next(e for e in db.list_evidence("opp-soc2-drift") if e["claim"] == note)
        self.assertEqual(reloaded_ev["commitmentTier"], "opinion")
        self.assertEqual(reloaded_ev["bayesianPriorPct"], it["priorPct"])
        self.assertEqual(reloaded_ev["bayesianPosteriorPct"], it["posteriorPct"])

    def test_09_prompt_templates_zero_double_dollar_and_existing_beliefs(self) -> None:
        # BUG-09 & P1-3: All 5 prompts/*.md use {{currency_symbol}}, never emit $$,
        # include {{existing_beliefs_block}} in research_gap & ask_gemini, and honor live constraint overrides.
        cur_sym = meta_loader.get_currency_symbol()
        for tpl_name in ("research_gap", "ask_gemini", "log_validation_bet", "synthesize_thoughts", "analyze_patterns"):
            raw_tpl = (APP_DIR / "prompts" / f"{tpl_name}.md").read_text(encoding="utf-8")
            self.assertNotIn(f"{cur_sym}{{{{", raw_tpl, msg=f"{tpl_name}.md hardcodes currency before placeholder")
            if tpl_name in ("research_gap", "ask_gemini"):
                self.assertIn("{{existing_beliefs_block}}", raw_tpl)

        for mode in ("research_gap", "ask_gemini", "log_validation_bet"):
            code, p_res = _http_json(
                f"{self.app_url}/api/gemini/prompt?opportunityId=opp-soc2-drift&mode={mode}&capitalCeiling=50000&weeklyHoursAvailable=35"
            )
            self.assertEqual(code, 200)
            ptxt = p_res["promptText"]
            self.assertNotIn("$$", ptxt, msg=f"Double dollar found in mode={mode}")
            self.assertIn(f"{cur_sym}50,000", ptxt)
            if mode in ("research_gap", "ask_gemini"):
                self.assertIn("ev-soc2-assumed-price", ptxt)

        # Confirm SQLite self_graph remained untouched at 24000 despite live query override
        sg_now = db.get_self_graph()
        self.assertEqual(sg_now["capitalCeiling"], 24000.0)

        code_th, th_res = _http_json(f"{self.app_url}/api/gemini/prompt/thoughts", method="POST", body={"thoughtIds": ["th-dental-pdf-pivot"]})
        self.assertEqual(code_th, 200)
        self.assertNotIn("$$", th_res["promptText"])

        code_pat, pat_res = _http_json(f"{self.app_url}/api/gemini/prompt/patterns", method="POST", body={})
        self.assertEqual(code_pat, 200)
        self.assertNotIn("$$", pat_res["promptText"])


if __name__ == "__main__":
    unittest.main()
