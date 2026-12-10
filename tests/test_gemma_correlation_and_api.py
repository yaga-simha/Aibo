#!/usr/bin/env python3
"""
End-to-End Tests for Offline Ollama Gemma Correlation, HTTP API, ETag Caching, and MCP Bridge.
Runs strictly against a TemporaryDirectory copy of SQLite + a local mock Ollama server so the
template's blank-slate database remains completely clean (0 ideas) after running.
"""

from __future__ import annotations

import http.server
import json
import math
import shutil
import socketserver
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
sys.path.insert(0, str(APP_DIR / "scripts"))

import db  # noqa: E402
import local_hygiene  # noqa: E402
import server  # noqa: E402
import aibo_mcp  # noqa: E402

NO_PROXY_OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}))


def _norm(v: list[float]) -> list[float]:
    n = math.sqrt(sum(x * x for x in v))
    return [x / n for x in v] if n > 0 else v


def _mock_vector_for_text(text: str) -> list[float]:
    t = text.lower()
    # Designed unit vectors so:
    # - Idea A & Idea B share ~0.97 cosine (near duplicate > 0.88)
    # - Idea C shares ~0.81 cosine with A/B (semantic synergy 0.72 < cos <= 0.88)
    # - Idea D is orthogonal (~0.10 cosine)
    # - Resources matching "meanwell" get ~0.95 cosine (>= 0.82 resource family merge)
    if "soc2 audit collector alpha" in t:
        return _norm([1.0, 0.15, 0.0, 0.0])
    if "soc2 evidence automation beta" in t:
        return _norm([1.0, 0.25, 0.15, 0.0])
    if "iso27001 compliance telemetry" in t:
        return _norm([0.72, 0.30, 0.62, 0.0])
    if "cleanroom wafer robot" in t:
        return _norm([0.05, 0.05, 1.0, 0.0])
    if "meanwell 24v din" in t:
        return _norm([0.0, 1.0, 0.2, 0.1])
    if "mean well hdr-60 24v" in t:
        return _norm([0.0, 1.0, 0.05, 0.1])
    return _norm([0.2, 0.3, 0.2, 0.9])


class _MockOllamaHandler(http.server.BaseHTTPRequestHandler):
    def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
        return

    def _send_json(self, obj: Any, status: int = 200) -> None:
        raw = json.dumps(obj).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def do_GET(self) -> None:  # noqa: N802
        if self.path == "/api/tags":
            self._send_json({
                "models": [
                    {"name": "embeddinggemma:latest"},
                    {"name": "gemma4:latest"},
                ]
            })
            return
        self._send_json({"error": "not found"}, status=404)

    def do_POST(self) -> None:  # noqa: N802
        length = int(self.headers.get("Content-Length") or 0)
        body = json.loads(self.rfile.read(length).decode("utf-8")) if length > 0 else {}

        if self.path == "/api/embed":
            inputs = body.get("input") or []
            if isinstance(inputs, str):
                inputs = [inputs]
            self._send_json({"embeddings": [_mock_vector_for_text(x) for x in inputs]})
            return

        if self.path == "/api/chat":
            prompt = str(((body.get("messages") or [{}])[0]).get("content") or "")
            if "Buyer-Problem Wedge" in prompt:
                content = json.dumps({
                    "wedgeName": "Automated Compliance Telemetry",
                    "wedgeThesis": "B2B teams need lightweight continuous compliance collection without enterprise bloat.",
                    "buyerProfile": "Startup CTOs and QA leads",
                    "sharedPain": "Manual audit preparation delays customer closes.",
                })
            elif "Audit these venture ideas" in prompt:
                suspects = []
                if "cand-cor-soc2-a" in prompt:
                    suspects.append({
                        "ideaId": "cand-cor-soc2-a",
                        "failedKnockouts": ["K5"],
                        "reason": "Requires third-party auditor sign-off outside initial proof boundary.",
                    })
                content = json.dumps({"suspects": suspects})
            else:
                content = "{}"
            self._send_json({"message": {"role": "assistant", "content": content}})
            return

        self._send_json({"error": "not found"}, status=404)


class _ReusableMockOllamaServer(socketserver.ThreadingMixIn, http.server.HTTPServer):
    allow_reuse_address = True
    daemon_threads = True


def _http_json(url: str, method: str = "GET", body: Any = None, headers: dict[str, str] | None = None) -> tuple[int, dict[str, str], Any]:
    hdrs = {"Accept": "application/json", **(headers or {})}
    data = None
    if body is not None:
        hdrs["Content-Type"] = "application/json"
        data = json.dumps(body).encode("utf-8")
    req = urllib.request.Request(url, data=data, method=method, headers=hdrs)
    try:
        with NO_PROXY_OPENER.open(req, timeout=15.0) as resp:
            raw = resp.read().decode("utf-8")
            parsed = json.loads(raw) if raw else {}
            return resp.status, {k.lower(): v for k, v in resp.headers.items()}, parsed
    except urllib.error.HTTPError as exc:
        if exc.code == 304:
            hdr_map = {k.lower(): v for k, v in exc.headers.items()}
            exc.close()
            return 304, hdr_map, None
        raw = exc.read().decode("utf-8", errors="replace")
        exc.close()
        try:
            return exc.code, {}, json.loads(raw)
        except Exception:
            return exc.code, {}, {"raw": raw}


class GemmaCorrelationAndApiTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmpdir = tempfile.TemporaryDirectory()
        self.tmp_path = Path(self.tmpdir.name)
        db.init_db()
        tmp_db = self.tmp_path / "aibo.db"
        shutil.copy2(db.DB_PATH, tmp_db)

        self._orig_db = (db.DATA_DIR, db.DB_PATH, db.SNAPSHOT_PATH, db.BACKUPS_DIR)
        self._orig_hyg_server = server.HYGIENE_REPORT_PATH
        self._orig_hyg_cli = local_hygiene.DEFAULT_REPORT_PATH

        db.DATA_DIR = self.tmp_path
        db.DB_PATH = tmp_db
        db.SNAPSHOT_PATH = self.tmp_path / "aibo_snapshot.json"
        db.BACKUPS_DIR = self.tmp_path / "backups"
        db.reset_to_seed()
        server.HYGIENE_REPORT_PATH = self.tmp_path / "hygiene_report.json"
        local_hygiene.DEFAULT_REPORT_PATH = self.tmp_path / "hygiene_report.json"

        self.ollama_srv = _ReusableMockOllamaServer(("127.0.0.1", 0), _MockOllamaHandler)
        self.ollama_port = self.ollama_srv.server_address[1]
        self.ollama_url = f"http://127.0.0.1:{self.ollama_port}"
        self.ollama_thread = threading.Thread(target=self.ollama_srv.serve_forever, daemon=True)
        self.ollama_thread.start()

        self.app_srv = server.create_server("127.0.0.1", 0)
        self.app_port = self.app_srv.server_address[1]
        self.app_url = f"http://127.0.0.1:{self.app_port}"
        self.app_thread = threading.Thread(target=self.app_srv.serve_forever, daemon=True)
        self.app_thread.start()

    def tearDown(self) -> None:
        self.app_srv.shutdown()
        self.app_srv.server_close()
        self.ollama_srv.shutdown()
        self.ollama_srv.server_close()
        db.DATA_DIR, db.DB_PATH, db.SNAPSHOT_PATH, db.BACKUPS_DIR = self._orig_db
        server.HYGIENE_REPORT_PATH = self._orig_hyg_server
        local_hygiene.DEFAULT_REPORT_PATH = self._orig_hyg_cli
        self.tmpdir.cleanup()

    def test_full_gemma_correlation_and_api_lifecycle(self) -> None:
        # 1. Blank-slate health & capabilities
        code, _, health = _http_json(f"{self.app_url}/api/health")
        self.assertEqual(code, 200)
        self.assertTrue(health["ok"])
        self.assertEqual(health["stats"]["ideasCount"], 0)
        self.assertIn("workspaceId", health)

        code, _, g_status = _http_json(
            f"{self.app_url}/api/gemma/status?ollamaUrl={self.ollama_url}"
        )
        self.assertEqual(code, 200)
        self.assertTrue(g_status["ok"])
        self.assertEqual(g_status["embedModel"], "embeddinggemma:latest")
        self.assertEqual(g_status["llmModel"], "gemma4:latest")

        # 2. Empty DB local correlation succeeds cleanly
        code, _, empty_corr = _http_json(
            f"{self.app_url}/api/gemma/correlate",
            method="POST",
            body={"ollamaUrl": self.ollama_url, "wedges": 4},
        )
        self.assertEqual(code, 200)
        self.assertTrue(empty_corr["ok"])
        self.assertEqual(empty_corr["scope"]["ideasProcessed"], 0)
        self.assertEqual(empty_corr["correlatedPairs"], [])

        # 3. Ingest 4 synthetic generic candidates + entities + shared resources
        batch = {
            "allowNearDuplicates": True,
            "entities": [
                {
                    "id": "ent-test-buyer",
                    "name": "Northstar Software Co",
                    "role": "Buyer",
                    "location": "Remote",
                    "productOrReq": "Automated compliance evidence gathering",
                    "status": "Replied",
                }
            ],
            "candidates": [
                {
                    "id": "cand-cor-soc2-a",
                    "name": "SOC2 Audit Collector Alpha for SaaS Teams",
                    "track": "SaaS & Workflow",
                    "timeToCash": "21 days",
                    "whatItIs": (
                        "SOC2 Audit Collector Alpha automates cloud evidence gathering, access-review snapshots, "
                        "and continuous posture attestations for seed and Series A SaaS engineering teams, "
                        "combining a lightweight hardware collector probe with scheduled API exporters."
                    ),
                    "buyer": "Seed CTOs ($800/mo)",
                    "sources": ["https://example.org/soc2-alpha"],
                    "knockouts": {"k1": True, "k2": True, "k3": True, "k4": True, "k5": True},
                    "scores": {"bleedingBudget": 17, "speedToCash": 13, "channelReach": 12, "unitEcon": 9, "blackBoxPurity": 8, "gate0SpeedCost": 8, "ipPilotFit": 4, "softwareAiMoat": 8, "volumeSafety": 4},
                    "econ": {"sellPrice": 800, "landedBom": 50, "outsourcedMfg": 0, "pkgShip": 0, "scrapPct": 2, "capex": 400, "initialInventory": 0, "liquidationPct": 50, "targetMonthlyUnits": 8},
                    "dossier": {
                        "problemSolved": (
                            "Early-stage B2B SaaS engineering teams routinely lose two to four weeks of senior developer "
                            "capacity every quarter manually screenshotting cloud IAM roles, CI branch protections, ticket "
                            "approvals, and endpoint encryption states when enterprise buyers demand Type I or Type II "
                            "compliance reports before signing annual procurement agreements and vendor security reviews."
                        ),
                        "solutionDetail": (
                            "SOC2 Audit Collector Alpha connects read-only cloud provider APIs, identity directories, and "
                            "an optional edge telemetry gateway powered by a 24V DIN probe to produce cryptographically "
                            "timestamped evidence bundles mapped directly to trust service criteria. Automated daily "
                            "checks flag configuration drift in Slack, export auditor-ready zip archives with deterministic "
                            "checksums, and maintain zero persistent credential storage on external multi-tenant servers."
                        ),
                        "physicalForm": (
                            "Containerized collector software appliance paired with an optional compact DIN-rail local "
                            "telemetry bridge unit powered by a standard 24V industrial DC power supply."
                        ),
                        "customerWorkflow": [
                            "1. Connect read-only IAM, GitHub, and cloud audit API keys in ten minutes via setup wizard.",
                            "2. Schedule hourly control checks and map failing controls directly to engineering ticket owners.",
                            "3. Export signed quarterly auditor evidence bundles directly to external CPA review portals.",
                        ],
                        "replaces": "Manual spreadsheet evidence trackers, ad-hoc AWS screenshots, and expensive consultant prep retainers.",
                    },
                    "resources": {
                        "capexItems": [{"name": "Test Harness Rig", "category": "equipment", "qty": 1, "unitCost": 400}],
                        "bomItems": [{"name": "MeanWell 24V DIN PSU", "category": "component", "qty": 1, "unitCost": 50}],
                        "workingCapitalItems": [],
                    },
                    "linkedEntities": [{"entityId": "ent-test-buyer", "relation": "buyer", "sequenceStep": 4}],
                },
                {
                    "id": "cand-cor-soc2-b",
                    "name": "SOC2 Evidence Automation Beta for Engineering Orgs",
                    "track": "SaaS & Workflow",
                    "timeToCash": "25 days",
                    "whatItIs": (
                        "SOC2 Evidence Automation Beta continuously exports verified security snapshots, change-log "
                        "trails, and auditor-ready control matrices for growing SaaS engineering organizations "
                        "using a local probe and standardized hardware power assembly."
                    ),
                    "buyer": "Seed CTOs ($750/mo)",
                    "sources": ["https://example.org/soc2-beta"],
                    "knockouts": {"k1": True, "k2": True, "k3": True, "k4": True, "k5": True},
                    "scores": {"bleedingBudget": 16, "speedToCash": 12, "channelReach": 11, "unitEcon": 8, "blackBoxPurity": 8, "gate0SpeedCost": 8, "ipPilotFit": 4, "softwareAiMoat": 7, "volumeSafety": 4},
                    "econ": {"sellPrice": 750, "landedBom": 55, "outsourcedMfg": 0, "pkgShip": 0, "scrapPct": 2, "capex": 400, "initialInventory": 0, "liquidationPct": 50, "targetMonthlyUnits": 8},
                    "dossier": {
                        "problemSolved": (
                            "Growing software teams fail procurement questionnaires or delay enterprise deal closures "
                            "because audit evidence sits fragmented across Git pull requests, Terraform plans, cloud "
                            "trails, and HR onboarding checklists without continuous verification, forcing frantic "
                            "manual reconciliation ahead of annual external security examinations."
                        ),
                        "solutionDetail": (
                            "SOC2 Evidence Automation Beta runs scheduled read-only collectors across source control, "
                            "ticketing, and cloud logging APIs while pairing with a small benchtop collector appliance "
                            "to capture on-premise network access proofs. Every snapshot is hashed, categorized by "
                            "control family, and rendered into concise exception queues so founders fix gaps within "
                            "minutes instead of scrambling across engineering sprints right before an audit."
                        ),
                        "physicalForm": (
                            "Self-hosted compliance runner paired with an enclosed local collector box using a compact "
                            "24V DC DIN-rail industrial supply module for site sensor verification."
                        ),
                        "customerWorkflow": [
                            "1. Deploy the read-only collector container and register production cloud and repository accounts.",
                            "2. Review weekly control-drift exceptions routed to engineering team channels automatically.",
                            "3. Download packaged Type II audit evidence archives filtered by observation window.",
                        ],
                        "replaces": "Manual screenshot folders, fragmented compliance spreadsheets, and costly fractional audit coordinators.",
                    },
                    "resources": {
                        "capexItems": [{"name": "Test Harness Rig", "category": "equipment", "qty": 1, "unitCost": 400}],
                        "bomItems": [{"name": "Mean Well HDR-60 24V Supply", "category": "component", "qty": 1, "unitCost": 55}],
                        "workingCapitalItems": [],
                    },
                },
                {
                    "id": "cand-cor-iso-c",
                    "name": "ISO27001 Compliance Telemetry Pipeline for Healthcare SaaS",
                    "track": "AI & Automation",
                    "timeToCash": "30 days",
                    "whatItIs": (
                        "ISO27001 Compliance Telemetry maps runtime IAM policies, encryption states, and clinical "
                        "workload access logs into Annex A control trails so healthcare SaaS vendors pass "
                        "enterprise hospital security assessments without dedicated compliance headcount."
                    ),
                    "buyer": "HealthTech VPs ($1,100/mo)",
                    "sources": ["https://example.org/iso"],
                    "knockouts": {"k1": True, "k2": True, "k3": True, "k4": True, "k5": True},
                    "scores": {"bleedingBudget": 17, "speedToCash": 12, "channelReach": 11, "unitEcon": 9, "blackBoxPurity": 8, "gate0SpeedCost": 8, "ipPilotFit": 4, "softwareAiMoat": 8, "volumeSafety": 4},
                    "econ": {"sellPrice": 1100, "landedBom": 40, "outsourcedMfg": 0, "pkgShip": 0, "scrapPct": 2, "capex": 300, "initialInventory": 0, "liquidationPct": 50, "targetMonthlyUnits": 6},
                    "dossier": {
                        "problemSolved": (
                            "Healthcare SaaS startups selling into hospital networks stall for months during security "
                            "reviews because proving continuous Annex A access control, key rotation, and vulnerability "
                            "remediation across dynamic Kubernetes and cloud databases requires stitching together "
                            "disparate telemetry sources and translating technical logs into auditor language."
                        ),
                        "solutionDetail": (
                            "ISO27001 Compliance Telemetry ingests cloud audit trails, IAM policy diffs, and container "
                            "vulnerability scans into a local rule engine that evaluates Annex A controls continuously "
                            "and emits signed attestation digests plus plain-English remediation playbooks. Optional "
                            "hardware signing keys lock evidence integrity inside customer-controlled VPCs, generating "
                            "auditor-verified exports on demand with immutable cryptographic timestamps."
                        ),
                        "physicalForm": (
                            "Customer-VPC software deployment accompanied by a provisioned USB hardware security "
                            "token module used for offline cryptographic attestation signing."
                        ),
                        "customerWorkflow": [
                            "1. Install the VPC telemetry forwarder and bind read-only Kubernetes and IAM policy feeds.",
                            "2. Inspect automated Annex A coverage scores and resolve flagged permission escalations.",
                            "3. Generate hospital procurement packets and auditor certification bundles on demand.",
                        ],
                        "replaces": "Manual ISO binder assembly, brittle SIEM queries, and outsourced audit readiness consultants.",
                    },
                    "resources": {
                        "capexItems": [{"name": "Signing Key Test Bench", "category": "equipment", "qty": 1, "unitCost": 300}],
                        "bomItems": [{"name": "Hardware Attestation Key Module", "category": "component", "qty": 1, "unitCost": 40}],
                        "workingCapitalItems": [],
                    },
                },
                {
                    "id": "cand-cor-wafer-d",
                    "name": "Cleanroom Wafer Robot Benchtop Carrier Alignment Aid",
                    "track": "Connected Hardware & IoT",
                    "timeToCash": "45 days",
                    "whatItIs": (
                        "Cleanroom Wafer Robot Benchtop Carrier Alignment Aid is a precision optical calibration "
                        "fixture and handheld alignment sensor module designed for university nanofab and "
                        "specialty semiconductor automation labs to verify robotic end-effector wafer handoffs."
                    ),
                    "buyer": "Lab Automation Teams ($2,400/unit)",
                    "sources": ["https://example.org/wafer"],
                    "knockouts": {"k1": True, "k2": True, "k3": True, "k4": True, "k5": True},
                    "scores": {"bleedingBudget": 15, "speedToCash": 11, "channelReach": 10, "unitEcon": 8, "blackBoxPurity": 7, "gate0SpeedCost": 7, "ipPilotFit": 4, "softwareAiMoat": 7, "volumeSafety": 4},
                    "econ": {"sellPrice": 2400, "landedBom": 600, "outsourcedMfg": 200, "pkgShip": 50, "scrapPct": 4, "capex": 2500, "initialInventory": 1200, "liquidationPct": 50, "targetMonthlyUnits": 4},
                    "dossier": {
                        "problemSolved": (
                            "Research cleanrooms and boutique packaging labs lose expensive silicon wafers and days "
                            "of tool uptime whenever benchtop transfer robots drift out of mechanical pitch or "
                            "yaw alignment after preventative maintenance, because OEM teach-pendant optical rigs cost "
                            "tens of thousands of dollars and take weeks for field service technicians to schedule."
                        ),
                        "solutionDetail": (
                            "Cleanroom Wafer Robot Benchtop Carrier Alignment Aid places dual orthogonal optical "
                            "displacement sensors inside a lightweight anodized aluminum wafer-carrier form factor "
                            "that streams micron-level XY and tilt offsets over USB-C to a local calibration viewer. "
                            "Technicians verify cassette slot centerlines in under fifteen minutes per tool without "
                            "disassembling robotic arms or sacrificing test silicon wafers during routine shift handoffs."
                        ),
                        "physicalForm": (
                            "CNC-machined anodized cleanroom-compatible carrier body housing dual optical sensors, "
                            "precision alignment pins, and an isolated USB-C telemetry interface cable."
                        ),
                        "customerWorkflow": [
                            "1. Seat the optical alignment carrier inside the load port or cassette stage under test.",
                            "2. Step the robot end-effector through three teach positions while logging live sensor offsets.",
                            "3. Adjust mechanical stops to zero X/Y/theta error and archive the calibration certificate.",
                        ],
                        "replaces": "Manual feeler-gauge eyeballing, sacrificial dummy silicon wafers, and expensive OEM service visits.",
                    },
                    "resources": {
                        "capexItems": [{"name": "Optical Calibration Jig & Reference Plate", "category": "tooling", "qty": 1, "unitCost": 2500}],
                        "bomItems": [
                            {"name": "Precision Optical Displacement Sensor Pair", "category": "component", "qty": 2, "unitCost": 225},
                            {"name": "Anodized Carrier Frame & Telemetry PCB", "category": "component", "qty": 1, "unitCost": 150},
                        ],
                        "workingCapitalItems": [],
                    },
                },
            ],
        }
        code, _, ing_res = _http_json(
            f"{self.app_url}/api/ingest",
            method="POST",
            body={"payload": batch, "archiveFile": False, "actor": "gemini"},
        )
        self.assertEqual(code, 200, msg=str(ing_res))
        self.assertEqual(ing_res["addedCount"], 4)

        # 4. Run full local Gemma correlation against mock Ollama
        code, _, report = _http_json(
            f"{self.app_url}/api/gemma/correlate",
            method="POST",
            body={
                "ollamaUrl": self.ollama_url,
                "wedges": 2,
                "corrThreshold": 0.72,
                "dupThreshold": 0.88,
                "resourceThreshold": 0.82,
                "minRawScore": 65,
                "apply": False,
            },
        )
        self.assertEqual(code, 200)
        self.assertTrue(report["ok"])
        self.assertEqual(report["scope"]["ideasProcessed"], 4)
        self.assertGreaterEqual(len(report["wedgeDiscovery"]["wedges"]), 1)
        self.assertGreaterEqual(len(report["wedgeChampions"]), 1)
        self.assertTrue(
            len(report["correlatedPairs"]) >= 1,
            f"Expected synergy correlation between 0.72 and 0.88, got {report['correlatedPairs']}",
        )
        self.assertTrue(
            len(report["nearDuplicates"]) >= 1,
            f"Expected near duplicate > 0.88, got {report['nearDuplicates']}",
        )
        self.assertTrue(
            len(report["resourceCanonicalization"]["proposedFamilies"]) >= 1,
            "Expected MeanWell PSU resource variants to cluster into 1 family",
        )
        self.assertEqual(report["knockoutSuspects"][0]["ideaId"], "cand-cor-soc2-a")

        # 5. Verify ETag & 304 Not Modified on /api/hygiene/report
        code, hdrs, fetched_rep = _http_json(f"{self.app_url}/api/hygiene/report")
        self.assertEqual(code, 200)
        self.assertTrue(fetched_rep["available"])
        etag = hdrs.get("etag")
        self.assertTrue(etag)
        code304, _, _ = _http_json(f"{self.app_url}/api/hygiene/report", headers={"If-None-Match": etag})
        self.assertEqual(code304, 304)

        # 6. Apply hygiene & correlation notes idempotently via /api/hygiene/apply
        code, _, applied = _http_json(
            f"{self.app_url}/api/hygiene/apply",
            method="POST",
            body={"applyDuplicates": True, "applyCorrelations": True, "actor": "local_gemma"},
        )
        self.assertEqual(code, 200)
        self.assertTrue(applied["ok"])
        self.assertGreaterEqual(applied["appliedNotesCount"], 3)

        # Second apply is idempotent (0 new notes added)
        code, _, applied2 = _http_json(
            f"{self.app_url}/api/hygiene/apply",
            method="POST",
            body={"applyDuplicates": True, "applyCorrelations": True, "actor": "local_gemma"},
        )
        self.assertEqual(code, 200)
        self.assertEqual(applied2["appliedNotesCount"], 0)

        # Verify agent_runs recorded events cleanly
        code, _, runs = _http_json(f"{self.app_url}/api/agent-runs?limit=20")
        self.assertEqual(code, 200)
        actions = {r["action"] for r in runs["agentRuns"]}
        self.assertIn("gemma_correlate", actions)
        self.assertIn("hygiene_apply", actions)

        # Verify MCP bridge returns populated data from our isolated running server
        bridge = aibo_mcp.VentureOSBridge(base_url=self.app_url, default_actor="gemini", use_http=True)
        q_out = bridge.vos_query_ideas({"limit_status": "IN_LIMITS", "limit": 10})
        self.assertEqual(q_out["totalMatched"], 4)

    def test_multi_variant_quantized_gemma_and_16gb_profile(self) -> None:
        recorded_chat_payloads: list[dict[str, Any]] = []
        recorded_embed_payloads: list[dict[str, Any]] = []

        class _MultiVariantHandler(http.server.BaseHTTPRequestHandler):
            def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
                return

            def _send_json(self, obj: Any, status: int = 200) -> None:
                raw = json.dumps(obj).encode("utf-8")
                self.send_response(status)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(raw)))
                self.end_headers()
                self.wfile.write(raw)

            def do_GET(self) -> None:  # noqa: N802
                if self.path == "/api/tags":
                    self._send_json({
                        "models": [
                            {
                                "name": "embeddinggemma:300m-qat-q8_0",
                                "size": 420 * 1024 * 1024,
                                "details": {"parameter_size": "308M", "quantization_level": "Q8_0", "family": "embeddinggemma"},
                            },
                            {
                                "name": "gemma3:27b-it-qat",
                                "size": 18 * 1024 ** 3,
                                "details": {"parameter_size": "27B", "quantization_level": "Q4_0", "family": "gemma3"},
                            },
                            {
                                "name": "gemma3:4b-it-qat",
                                "size": 3.3 * 1024 ** 3,
                                "details": {"parameter_size": "4.3B", "quantization_level": "Q4_0", "family": "gemma3"},
                            },
                            {
                                "name": "gemma4:e4b",
                                "size": 4.1 * 1024 ** 3,
                                "details": {"parameter_size": "4.0B", "quantization_level": "Q4_K_M", "family": "gemma4"},
                            },
                        ]
                    })
                    return
                self._send_json({"error": "not found"}, status=404)

            def do_POST(self) -> None:  # noqa: N802
                length = int(self.headers.get("Content-Length") or 0)
                body = json.loads(self.rfile.read(length).decode("utf-8")) if length > 0 else {}
                if self.path == "/api/embed":
                    recorded_embed_payloads.append(body)
                    inputs = body.get("input") or []
                    self._send_json({"embeddings": [_mock_vector_for_text(x) for x in inputs]})
                    return
                if self.path == "/api/chat":
                    recorded_chat_payloads.append(body)
                    self._send_json({
                        "message": {
                            "role": "assistant",
                            "content": json.dumps({
                                "wedgeName": "Quantized Wedge",
                                "wedgeThesis": "Compact 16GB local correlation",
                                "buyerProfile": "CTOs",
                                "sharedPain": "Audit lag",
                            }),
                        }
                    })
                    return
                self._send_json({"error": "not found"}, status=404)

        mv_srv = _ReusableMockOllamaServer(("127.0.0.1", 0), _MultiVariantHandler)
        mv_port = mv_srv.server_address[1]
        mv_url = f"http://127.0.0.1:{mv_port}"
        mv_thread = threading.Thread(target=mv_srv.serve_forever, daemon=True)
        mv_thread.start()
        try:
            # 16GB profile must avoid gemma3:27b-it-qat and auto-select gemma4:e4b
            code, _, st16 = _http_json(
                f"{self.app_url}/api/gemma/status?ollamaUrl={mv_url}&profile=compact_16gb"
            )
            self.assertEqual(code, 200)
            self.assertTrue(st16["ok"])
            self.assertEqual(st16["activeProfile"]["id"], "compact_16gb")
            self.assertEqual(st16["recommendedNumCtx"], 4096)
            self.assertEqual(st16["embedModel"], "embeddinggemma:300m-qat-q8_0")
            self.assertEqual(st16["llmModel"], "gemma4:e4b")
            self.assertTrue(st16["selectedLlmMeta"]["fits16gb"])

            # Seed sample ideas so correlate executes chat + embed calls
            import domain_service
            domain_service.seed_sample_dataset()

            code, _, rep = _http_json(
                f"{self.app_url}/api/gemma/correlate",
                method="POST",
                body={
                    "ollamaUrl": mv_url,
                    "memoryProfile": "compact_16gb",
                    "embedModel": "embeddinggemma:300m-qat-q8_0",
                    "llmModel": "gemma3:4b-it-qat",
                    "wedges": 2,
                },
            )
            self.assertEqual(code, 200)
            self.assertTrue(rep["ok"])
            self.assertEqual(rep["models"]["llmModel"], "gemma3:4b-it-qat")
            self.assertEqual(rep["models"]["memoryProfile"], "compact_16gb")
            self.assertEqual(rep["models"]["llmNumCtx"], 4096)
            self.assertTrue(rep["models"]["llmFits16gb"])
            self.assertGreaterEqual(len(recorded_chat_payloads), 1)
            self.assertEqual(recorded_chat_payloads[0]["options"]["num_ctx"], 4096)
            self.assertTrue(any(p.get("keep_alive") == "0" for p in recorded_embed_payloads))
        finally:
            mv_srv.shutdown()
            mv_srv.server_close()

    def test_anti_goal_semantic_audit_clears_false_positive_and_confirms_true_conflict(self) -> None:
        import domain_service

        # Seed a Self-Graph with the exact user-reported anti-goal
        domain_service.update_self_graph(
            {"antiGoals": [{"id": "ag-manual", "name": "Low-margin manual labor fulfillment"}]},
            actor="founder",
        )
        # Seed two opportunities:
        # 1) Software sidecar mentioning customer pain ("manual ops fire drills") -> NOT a conflict
        # 2) Manual labor fulfillment agency -> TRUE conflict
        opp_soft = domain_service.upsert_opportunity(
            {
                "name": "Self-Hosted Kubernetes Drift Sidecar",
                "track": "Developer & Data Tools",
                "whatItIs": "Automated self-hosted software sidecar eliminating manual ops fire drills for DevOps teams.",
                "problem_statement": "Customers currently suffer manual ops fire drills whenever cluster configs drift.",
                "target_buyer": "Platform Engineering Leads ($600/mo)",
            },
            actor="founder",
        )
        opp_manual = domain_service.upsert_opportunity(
            {
                "name": "Done-For-You Manual Labor Fulfillment Agency",
                "track": "Services",
                "whatItIs": "Hands-on manual labor fulfillment and physical kitting service staffed by hourly contractors.",
                "problem_statement": "Ecommerce brands need low-margin manual labor fulfillment.",
                "target_buyer": "DTC Brands",
            },
            actor="founder",
        )
        soft_id = opp_soft["opportunity"]["id"]
        manual_id = opp_manual["opportunity"]["id"]

        # Layer A (deterministic) must already NOT flag the software sidecar, while flagging the manual fulfillment agency
        dec0 = domain_service.get_decision_state()
        by_id0 = {o["id"]: o for o in dec0["opportunities"]}
        soft_ag0 = [a for a in by_id0[soft_id]["constraints"]["advisories"] if a.get("code") == "ANTI_GOAL_CONFLICT"]
        manual_ag0 = [a for a in by_id0[manual_id]["constraints"]["advisories"] if a.get("code") == "ANTI_GOAL_CONFLICT"]
        self.assertEqual(len(soft_ag0), 0, f"Deterministic filter must not false-positive on customer pain: {soft_ag0}")
        self.assertEqual(len(manual_ag0), 1, f"Deterministic filter must flag true manual labor fulfillment conflict: {manual_ag0}")

        # Layer B (Gemma semantic audit via POST /api/gemma/audit-anti-goals against a dedicated mock Ollama)
        class _AntiGoalMockHandler(http.server.BaseHTTPRequestHandler):
            def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
                return

            def _send_json(self, obj: Any, status: int = 200) -> None:
                raw = json.dumps(obj).encode("utf-8")
                self.send_response(status)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(raw)))
                self.end_headers()
                self.wfile.write(raw)

            def do_GET(self) -> None:  # noqa: N802
                if self.path == "/api/tags":
                    self._send_json({"models": [{"name": "gemma4:e4b", "size": 4 * 1024 ** 3}]})
                    return
                self._send_json({"error": "not found"}, status=404)

            def do_POST(self) -> None:  # noqa: N802
                length = int(self.headers.get("Content-Length") or 0)
                body = json.loads(self.rfile.read(length).decode("utf-8")) if length > 0 else {}
                if self.path == "/api/chat":
                    verdicts_payload = {
                        "verdicts": [
                            {
                                "ideaId": soft_id,
                                "antiGoalId": "ag-manual",
                                "antiGoalName": "Low-margin manual labor fulfillment",
                                "conflicts": False,
                                "confidence": 0.94,
                                "reason": "Software sidecar automates away customer manual ops pain rather than requiring founder manual labor.",
                            },
                            {
                                "ideaId": manual_id,
                                "antiGoalId": "ag-manual",
                                "antiGoalName": "Low-margin manual labor fulfillment",
                                "conflicts": True,
                                "confidence": 0.91,
                                "reason": "Business model directly relies on founder-managed manual labor fulfillment.",
                            },
                        ]
                    }
                    self._send_json({"message": {"role": "assistant", "content": json.dumps(verdicts_payload)}})
                    return
                self._send_json({"error": "not found"}, status=404)

        ag_srv = _ReusableMockOllamaServer(("127.0.0.1", 0), _AntiGoalMockHandler)
        ag_url = f"http://127.0.0.1:{ag_srv.server_address[1]}"
        ag_thread = threading.Thread(target=ag_srv.serve_forever, daemon=True)
        ag_thread.start()
        try:
            code, _, res = _http_json(
                f"{self.app_url}/api/gemma/audit-anti-goals",
                method="POST",
                body={"ollamaUrl": ag_url, "llmModel": "gemma4:e4b"},
            )
            self.assertEqual(code, 200, msg=str(res))
            self.assertTrue(res["ok"])
            self.assertEqual(res["engine"], "local_gemma")
            verdicts = {v["ideaId"]: v for v in res["antiGoalAudit"]["verdicts"]}
            self.assertFalse(verdicts[soft_id]["conflicts"])
            self.assertTrue(verdicts[manual_id]["conflicts"])

            # /api/decision/state reconciles cached Gemma verdicts cleanly
            dec1 = domain_service.get_decision_state()
            by_id1 = {o["id"]: o for o in dec1["opportunities"]}
            soft_ag1 = [a for a in by_id1[soft_id]["constraints"]["advisories"] if a.get("code") == "ANTI_GOAL_CONFLICT"]
            manual_ag1 = [a for a in by_id1[manual_id]["constraints"]["advisories"] if a.get("code") == "ANTI_GOAL_CONFLICT"]
            self.assertEqual(len(soft_ag1), 0)
            self.assertEqual(len(manual_ag1), 1)
            self.assertTrue(manual_ag1[0].get("gemmaVerified"))
            self.assertIn("manual labor fulfillment", manual_ag1[0].get("gemmaReason", "").lower())
        finally:
            ag_srv.shutdown()
            ag_srv.server_close()


if __name__ == "__main__":
    unittest.main()
