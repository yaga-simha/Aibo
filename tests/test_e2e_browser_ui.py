#!/usr/bin/env python3
"""
Real Headless Chrome End-to-End Browser UI Test Suite for Aibo Overhaul.

Runs against an isolated temporary SQLite database and temporary outbox/inbox
populated with a realistic 65+ node multi-idea workspace (never touching
data/aibo.db), driving real Google Chrome via Playwright across desktop
viewports (1280x800 and 1600x960) in both Dark and Light themes.

Run directly with uvx:
    uvx --with playwright python3 tests/test_e2e_browser_ui.py

When discovered by plain stdlib `python3 -m unittest discover -s tests` without
Playwright installed, tests cleanly skip rather than failing with ImportError.
"""

from __future__ import annotations

import http.server
import importlib
import json
import sys
import tempfile
import threading
import unittest
import urllib.request
from pathlib import Path
from typing import Any

TESTS_DIR = Path(__file__).resolve().parent
APP_DIR = TESTS_DIR.parent
if str(APP_DIR) not in sys.path:
    sys.path.insert(0, str(APP_DIR))
if str(APP_DIR / "scripts") not in sys.path:
    sys.path.insert(0, str(APP_DIR / "scripts"))

import db  # noqa: E402
import ingest_research  # noqa: E402
import research_queue  # noqa: E402
import server  # noqa: E402

sync_playwright: Any = None
try:
    sync_playwright = importlib.import_module("playwright.sync_api").sync_playwright
    HAS_PLAYWRIGHT = True
except Exception:
    HAS_PLAYWRIGHT = False

CHROME_EXECUTABLE = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
HAS_CHROME = Path(CHROME_EXECUTABLE).is_file()
NO_PROXY_OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}))


def _seed_65node_workspace() -> None:
    """Populate an isolated 65+ node multi-idea workspace exercising every overhaul surface."""
    db.reset_to_seed()
    db.save_self_graph({
        "capitalCeiling": 24000,
        "runwayMonths": 24,
        "weeklyHoursAvailable": 18,
        "paybackHorizonDays": 45,
        "riskTolerance": "balanced",
        "currencyCode": "USD",
        "fxRateToUsd": 1.0,
        "interests": ["Industrial Telemetry", "Cold-Chain QA", "Embedded Firmware"],
        "skills": ["ESP32 Firmware", "Cloud APIs", "PCB Review"],
        "assets": ["Oscilloscope", "Thermal Chamber"],
        "agencyProviders": ["Local SMT Shop", "Calibration Lab"],
        "antiGoals": [
            "No B2C consumer hardware support",
            "No Net-90 enterprise payment traps",
            "No custom silicon or ASIC tooling",
            "No single-customer revenue > 40%",
            "No unlicensed radio hardware sales",
            "No mandatory 24/7 field dispatch",
        ],
    })

    # Core participants (with distinct cities, capabilities, and needs)
    core_entities: list[dict[str, Any]] = [
        {
            "id": "ent-smt",
            "name": "Bavaria Precision SMT",
            "role": "Supplier",
            "location": "Munich, Germany",
            "minUnitPrice": 35,
            "leadTimeDays": 7,
            "capabilities": [{"direction": "provides", "name": "ESP32-S3 SMT PCBA & RF Testing", "domain": "physical", "unitCost": 35}],
        },
        {
            "id": "ent-encl-primary",
            "name": "Zurich IP65 Enclosures",
            "role": "Manufacturer",
            "location": "Zurich, Switzerland",
            "minUnitPrice": 12,
            "leadTimeDays": 6,
            "capabilities": [{"direction": "provides", "name": "IP65 Powder-Coated Sheet Metal Enclosures", "domain": "physical", "unitCost": 12}],
        },
        {
            "id": "ent-encl-backup",
            "name": "Basel Precision Fabrication",
            "role": "Manufacturer",
            "location": "Basel, Switzerland",
            "minUnitPrice": 14,
            "leadTimeDays": 8,
            "capabilities": [{"direction": "provides", "name": "IP65 Anodized Aluminum Enclosures", "domain": "physical", "unitCost": 14}],
        },
        {
            "id": "ent-amc-spof",
            "name": "Rhine Field AMC",
            "role": "Service Provider",
            "location": "Munich, Germany",
            "minUnitPrice": 18,
            "leadTimeDays": 2,
            "capabilities": [{"direction": "provides", "name": "Cold-Room Probe Installation & Annual AMC", "domain": "operational", "unitCost": 18}],
        },
        {
            "id": "ent-unused-cal",
            "name": "Vienna Metrology Partner",
            "role": "Service Provider",
            "location": "Vienna, Austria",
            "minUnitPrice": 22,
            "leadTimeDays": 5,
            "capabilities": [{"direction": "provides", "name": "ISO 17025 Temperature Calibration Certificate", "domain": "operational", "unitCost": 22}],
        },
        {
            "id": "ent-buyer-alpine",
            "name": "Alpine Pharma Cold-Rooms",
            "role": "Buyer",
            "location": "Munich, Germany",
            "budgetSignal": 240,
            "leadTimeDays": 3,
            "needs": [{"direction": "needs", "name": "21 CFR Part 11 Cold-Room Telemetry & Alerts", "domain": "physical"}],
        },
        {
            "id": "ent-buyer-nordic",
            "name": "Nordic Diagnostic Labs",
            "role": "Buyer",
            "location": "Oslo, Norway",
            "budgetSignal": 180,
            "leadTimeDays": 4,
            "needs": [{"direction": "needs", "name": "ISO 15189 Multi-Fridge Calibration Telemetry", "domain": "physical"}],
        },
        {
            "id": "ent-buyer-genset",
            "name": "Rotterdam Fleet Operators",
            "role": "Buyer",
            "location": "Rotterdam, Netherlands",
            "budgetSignal": 120,
            "leadTimeDays": 5,
            "needs": [{"direction": "needs", "name": "Backup Generator Runtime Telemetry", "domain": "physical"}],
        },
    ]
    for e in core_entities:
        db.upsert_entity(e)

    # Add 26 additional entities (total = 34 entities -> exceeds legacy 24-chip cutoff & creates 65+ node canvas)
    cities = ["Munich, Germany", "Zurich, Switzerland", "Oslo, Norway", "Lyon, France", "Milan, Italy", "Austin, Texas"]
    roles = ["Supplier", "Vendor", "Manufacturer", "Service Provider", "Distributor", "Buyer"]
    for idx in range(1, 27):
        db.upsert_entity({
            "id": f"ent-ext-{idx:02d}",
            "name": f"Catalog Unit {idx + 8:02d} Partner",
            "role": roles[idx % len(roles)],
            "location": cities[idx % len(cities)],
            "minUnitPrice": 15 + idx,
            "leadTimeDays": 4 + (idx % 7),
        })

    # 18 standalone assets (including the $450 equipment fixture wired deliberately as material)
    db.upsert_standalone_resource({
        "id": "res-bench-jig",
        "name": "Bench Calibration Fixture",
        "category": "equipment",
        "resourceDomain": "physical",
        "unitCost": 450,
        "isStandalone": True,
    })
    for idx in range(1, 18):
        db.upsert_standalone_resource({
            "id": f"res-asset-{idx:02d}",
            "name": f"Bench Asset {idx:02d} Module",
            "category": "component" if idx % 3 else "software_api",
            "resourceDomain": "physical" if idx % 3 else "digital",
            "unitCost": 25 + idx * 5,
            "isStandalone": True,
        })

    # 4 Swap Pools covering ALL 4 states: SPOF active, Single-Source unused, Redundant, Empty
    db.upsert_equivalence_class({
        "id": "eq-spof-active",
        "name": "Active Field AMC Pool",
        "domainKind": "provider",
        "members": [{"memberType": "entity", "memberId": "ent-amc-spof"}],
    })
    db.upsert_equivalence_class({
        "id": "eq-single-unused",
        "name": "Single Metrology Lab Pool",
        "domainKind": "provider",
        "members": [{"memberType": "entity", "memberId": "ent-unused-cal"}],
    })
    db.upsert_equivalence_class({
        "id": "eq-redundant",
        "name": "Redundant IP65 Enclosure Pool",
        "domainKind": "provider",
        "members": [
            {"memberType": "entity", "memberId": "ent-encl-primary"},
            {"memberType": "entity", "memberId": "ent-encl-backup"},
        ],
    })
    db.upsert_equivalence_class({
        "id": "eq-empty",
        "name": "Unfilled Logistics Pool",
        "domainKind": "provider",
        "members": [],
    })

    # 4 Interconnected Ideas:
    # 1) MetricCore (foundational internal sub-idea, NO direct external buyer, outputCapability set, equipment flow wired as material)
    db.upsert_idea({
        "id": "opp-metriccore",
        "name": "MetricCore Telemetry Box",
        "track": "Hybrid HW/SW System",
        "oppStatus": "exploring",
        "outputCapability": "IP65 4G Telemetry Hardware Core",
        "outputDomain": "physical",
        "requiredWeeklyHours": 6,
        "paybackDays": 35,
        "whatItIs": "Standardized ESP32-S3 + 4G LTE IP65 telemetry core reused across regulated cold-chain verticals.",
        "econ": {"sellPrice": 0, "landedBom": 55, "capex": 1200, "targetMonthlyUnits": 25, "bomCostMode": "replace"},
    })
    # 2) Alpine ColdChain GDP (downstream vertical consuming MetricCore + selling to Alpine Pharma)
    db.upsert_idea({
        "id": "opp-coldchain",
        "name": "Alpine ColdChain GDP",
        "track": "Hybrid HW/SW System",
        "oppStatus": "validating",
        "requiredWeeklyHours": 6,
        "paybackDays": 30,
        "buyer": "Alpine Pharma Cold-Rooms",
        "whatItIs": "21 CFR Part 11 cold-room telemetry subscription powered by MetricCore hardware.",
        "killCriteria": [{"id": "kc-1", "criterion": "Cold-room pricing below $150/mo", "triggered": False}],
        "econ": {"sellPrice": 240, "landedBom": 15, "capex": 1500, "targetMonthlyUnits": 20, "bomCostMode": "replace"},
    })
    # 3) Nordic Diagnostic Labs vertical (downstream consuming MetricCore + active SPOF pool)
    db.upsert_idea({
        "id": "opp-medlab",
        "name": "Nordic MedLab Monitor",
        "track": "Hybrid HW/SW System",
        "oppStatus": "exploring",
        "requiredWeeklyHours": 6,
        "paybackDays": 40,
        "buyer": "Nordic Diagnostic Labs",
        "whatItIs": "Multi-fridge ISO 15189 monitoring bundle with annual calibration and field AMC.",
        "econ": {"sellPrice": 180, "landedBom": 12, "capex": 1400, "targetMonthlyUnits": 18, "bomCostMode": "replace"},
    })
    # 4) GridGen Monitor (Net-90 cash-stalled idea)
    db.upsert_idea({
        "id": "opp-gridgen",
        "name": "GridGen Diesel Monitor",
        "track": "Connected Hardware & IoT",
        "oppStatus": "exploring",
        "requiredWeeklyHours": 5,
        "paybackDays": 90,
        "buyer": "Rotterdam Fleet Operators",
        "whatItIs": "Generator telemetry box sold on Net-90 terms to fleet operators.",
        "econ": {"sellPrice": 120, "landedBom": 70, "capex": 2200, "targetMonthlyUnits": 15, "bomCostMode": "replace"},
    })

    # Stage assignments & circuit flows
    db.upsert_stage_assignment({"ideaId": "opp-metriccore", "stage": "sourcing", "assigneeType": "entity", "assigneeId": "ent-smt", "sequenceStep": 1, "costEstimate": 35})
    db.upsert_stage_assignment({"ideaId": "opp-metriccore", "stage": "prototype", "assigneeType": "resource", "assigneeId": "res-bench-jig", "sequenceStep": 2, "costEstimate": 450})
    db.upsert_stage_assignment({"ideaId": "opp-metriccore", "stage": "build", "assigneeType": "entity", "assigneeId": "ent-encl-primary", "equivalenceClassId": "eq-redundant", "sequenceStep": 3, "costEstimate": 12})
    db.upsert_circuit_flow({"id": "cf-core-smt", "ideaId": "opp-metriccore", "fromNodeType": "entity", "fromNodeId": "ent-smt", "toNodeType": "idea", "toNodeId": "opp-metriccore", "flowType": "material", "stage": "sourcing", "unitValueUsd": 35, "latencyDays": 7})
    # Deliberately wire equipment fixture as per-unit material to test UI 1-click guardrail fix!
    db.upsert_circuit_flow({"id": "cf-core-bad-equip", "ideaId": "opp-metriccore", "fromNodeType": "resource", "fromNodeId": "res-bench-jig", "toNodeType": "idea", "toNodeId": "opp-metriccore", "flowType": "material", "stage": "prototype", "unitValueUsd": 450, "latencyDays": 2})

    db.upsert_stage_assignment({"ideaId": "opp-coldchain", "stage": "build", "assigneeType": "idea", "assigneeId": "opp-metriccore", "sequenceStep": 2})
    db.upsert_stage_assignment({"ideaId": "opp-coldchain", "stage": "distribution", "assigneeType": "entity", "assigneeId": "ent-buyer-alpine", "sequenceStep": 5})
    db.upsert_circuit_flow({"id": "cf-cold-core", "ideaId": "opp-coldchain", "fromNodeType": "idea", "fromNodeId": "opp-metriccore", "toNodeType": "idea", "toNodeId": "opp-coldchain", "flowType": "material", "stage": "build", "unitValueUsd": 47, "latencyDays": 7})
    db.upsert_circuit_flow({"id": "cf-cold-rev", "ideaId": "opp-coldchain", "fromNodeType": "idea", "fromNodeId": "opp-coldchain", "toNodeType": "entity", "toNodeId": "ent-buyer-alpine", "flowType": "revenue", "stage": "distribution", "unitValueUsd": 240, "latencyDays": 3})

    db.upsert_stage_assignment({"ideaId": "opp-medlab", "stage": "build", "assigneeType": "idea", "assigneeId": "opp-metriccore", "sequenceStep": 2})
    db.upsert_stage_assignment({"ideaId": "opp-medlab", "stage": "fulfillment", "assigneeType": "entity", "assigneeId": "ent-amc-spof", "equivalenceClassId": "eq-spof-active", "sequenceStep": 4})
    db.upsert_stage_assignment({"ideaId": "opp-medlab", "stage": "distribution", "assigneeType": "entity", "assigneeId": "ent-buyer-nordic", "sequenceStep": 5})
    db.upsert_circuit_flow({"id": "cf-med-core", "ideaId": "opp-medlab", "fromNodeType": "idea", "fromNodeId": "opp-metriccore", "toNodeType": "idea", "toNodeId": "opp-medlab", "flowType": "material", "stage": "build", "unitValueUsd": 47, "latencyDays": 7})
    db.upsert_circuit_flow({"id": "cf-med-amc", "ideaId": "opp-medlab", "fromNodeType": "entity", "fromNodeId": "ent-amc-spof", "toNodeType": "idea", "toNodeId": "opp-medlab", "flowType": "agency", "stage": "fulfillment", "unitValueUsd": 18, "latencyDays": 2})
    db.upsert_circuit_flow({"id": "cf-med-rev", "ideaId": "opp-medlab", "fromNodeType": "idea", "fromNodeId": "opp-medlab", "toNodeType": "entity", "toNodeId": "ent-buyer-nordic", "flowType": "revenue", "stage": "distribution", "unitValueUsd": 180, "latencyDays": 4})

    db.upsert_stage_assignment({"ideaId": "opp-gridgen", "stage": "sourcing", "assigneeType": "entity", "assigneeId": "ent-smt", "sequenceStep": 1})
    db.upsert_stage_assignment({"ideaId": "opp-gridgen", "stage": "distribution", "assigneeType": "entity", "assigneeId": "ent-buyer-genset", "sequenceStep": 5})
    db.upsert_circuit_flow({"id": "cf-gen-smt", "ideaId": "opp-gridgen", "fromNodeType": "entity", "fromNodeId": "ent-smt", "toNodeType": "idea", "toNodeId": "opp-gridgen", "flowType": "material", "stage": "sourcing", "unitValueUsd": 70, "latencyDays": 10, "upfrontDepositPct": 100})
    db.upsert_circuit_flow({"id": "cf-gen-rev", "ideaId": "opp-gridgen", "fromNodeType": "idea", "fromNodeId": "opp-gridgen", "toNodeType": "entity", "toNodeId": "ent-buyer-genset", "flowType": "revenue", "stage": "distribution", "unitValueUsd": 120, "latencyDays": 5, "paymentTermsDays": 90})

    # Seed 1 thought + run real standalone workspace evidence job + real opportunity research job with humanized alert!
    db.upsert_thought({
        "id": "th-core-idea",
        "title": "Shared telemetry core across cold-room verticals",
        "body": "Reuse one cellular telemetry enclosure across pharma GDP and diagnostic labs.",
        "tags": ["telemetry", "hardware"],
    })
    ws_job = research_queue.enqueue_job(
        job_type="custom",
        title="Radio Certification Brief",
        custom_brief="Verify cellular IoT radio certification rules.",
        target_runner="antigravity",
        actor="founder",
    )["job"]
    research_queue.submit_job_result(
        ws_job["id"],
        {
            "schema_version": "1.5",
            "target_opportunity_id": "",
            "evidence_atoms": [
                {
                    "id": "ev-ws-radio-1",
                    "claim": "Commercial cellular IoT gateways require finished-product radio type approval even when using pre-certified modules.",
                    "category": "regulatory",
                    "confidence": "Verified",
                    "risk_weight": 5,
                    "evidence_mode": "desk",
                    "source_url": "https://example.org/radio-type-approval-guide",
                }
            ],
        },
        actor="antigravity",
    )
    opp_job = research_queue.enqueue_job(
        job_type="custom",
        opportunity_id="opp-coldchain",
        title="ColdChain Pricing Verification",
        custom_brief="Verify cold-room telemetry subscription benchmarks.",
        target_runner="antigravity",
        actor="founder",
    )["job"]
    research_queue.submit_job_result(
        opp_job["id"],
        {
            "schema_version": "1.5",
            "target_opportunity_id": "opp-coldchain",
            "evidence_atoms": [
                {
                    "id": "ev-cold-pricing-1",
                    "claim": "Regulated pharma cold-room telemetry contracts benchmark at $220-$280/site/month with annual calibration.",
                    "category": "pricing",
                    "confidence": "Verified",
                    "risk_weight": 4,
                    "evidence_mode": "desk",
                    "source_url": "https://example.org/pharma-coldroom-pricing",
                }
            ],
            "kill_criteria_triggered": ["kc-1"],
        },
        actor="antigravity",
    )


@unittest.skipUnless(HAS_PLAYWRIGHT and HAS_CHROME, "Requires Playwright (uvx --with playwright) and Google Chrome")
class AiboE2EBrowserUITests(unittest.TestCase):
    _tmpdir: tempfile.TemporaryDirectory[str]
    _orig_db: tuple[Path, Path, Path, Path]
    _orig_outbox: Path
    _orig_inbox: Path
    _httpd: http.server.ThreadingHTTPServer
    _server_thread: threading.Thread
    base_url: str
    _pw: Any
    _browser: Any

    @classmethod
    def setUpClass(cls) -> None:
        cls._orig_db = (db.DATA_DIR, db.DB_PATH, db.SNAPSHOT_PATH, db.BACKUPS_DIR)
        cls._orig_outbox = research_queue.OUTBOX_DIR
        cls._orig_inbox = ingest_research.DEFAULT_INBOX_DIR

        cls._tmpdir = tempfile.TemporaryDirectory(prefix="aibo_e2e_")
        tmp = Path(cls._tmpdir.name)
        db.DATA_DIR = tmp / "data"
        db.DB_PATH = db.DATA_DIR / "aibo.db"
        db.SNAPSHOT_PATH = db.DATA_DIR / "aibo_snapshot.json"
        db.BACKUPS_DIR = db.DATA_DIR / "backups"
        research_queue.OUTBOX_DIR = tmp / "outbox"
        ingest_research.DEFAULT_INBOX_DIR = tmp / "inbox"
        db.reset_init_cache()
        _seed_65node_workspace()
        research_queue._ensure_outbox_dirs()
        server.SERVER_CACHE.invalidate_all(reason="e2e_setup")

        cls._httpd = http.server.ThreadingHTTPServer(("127.0.0.1", 0), server.AiboHTTPHandler)
        port = cls._httpd.server_address[1]
        cls.base_url = f"http://127.0.0.1:{port}"
        cls._server_thread = threading.Thread(target=cls._httpd.serve_forever, daemon=True)
        cls._server_thread.start()

        assert sync_playwright is not None
        cls._pw = sync_playwright().start()
        cls._browser = cls._pw.chromium.launch(
            executable_path=CHROME_EXECUTABLE,
            headless=True,
            args=["--no-sandbox", "--disable-gpu"],
        )

    @classmethod
    def tearDownClass(cls) -> None:
        try:
            if getattr(cls, "_browser", None) is not None:
                cls._browser.close()
        finally:
            if getattr(cls, "_pw", None) is not None:
                cls._pw.stop()
            if getattr(cls, "_httpd", None) is not None:
                cls._httpd.shutdown()
                cls._httpd.server_close()
            db.DATA_DIR, db.DB_PATH, db.SNAPSHOT_PATH, db.BACKUPS_DIR = cls._orig_db
            research_queue.OUTBOX_DIR = cls._orig_outbox
            ingest_research.DEFAULT_INBOX_DIR = cls._orig_inbox
            db.reset_init_cache()
            server.SERVER_CACHE.invalidate_all(reason="e2e_teardown")
            cls._tmpdir.cleanup()

    def _new_page(self, width: int = 1280, height: int = 800):
        ctx = self._browser.new_context(viewport={"width": width, "height": height})
        page = ctx.new_page()
        console_errors: list[str] = []
        page_errors: list[str] = []
        http_errors: list[str] = []

        page.on("console", lambda m: console_errors.append(m.text) if m.type == "error" else None)
        page.on("pageerror", lambda exc: page_errors.append(str(exc)))
        page.on("response", lambda r: http_errors.append(f"{r.status} {r.url}") if r.status >= 400 else None)
        return ctx, page, console_errors, page_errors, http_errors

    def _goto_route(self, page, route_hash: str) -> None:
        url = f"{self.base_url}/{route_hash}"
        if not page.url or not page.url.startswith(self.base_url):
            page.goto(url, wait_until="networkidle")
        else:
            page.evaluate("(h) => { window.location.hash = h; }", route_hash)
            page.wait_for_timeout(350)
        page.wait_for_timeout(300)

    def _assert_clean_page(self, page, console_errors: list[str], page_errors: list[str], http_errors: list[str], label: str) -> None:
        self.assertEqual(console_errors, [], f"Console errors on {label}: {console_errors}")
        self.assertEqual(page_errors, [], f"Uncaught page errors on {label}: {page_errors}")
        self.assertEqual(http_errors, [], f"HTTP >=400 errors on {label}: {http_errors}")
        overflow = page.evaluate("() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth })")
        self.assertLessEqual(
            overflow["sw"],
            overflow["iw"] + 2,
            f"Horizontal overflow on {label}: scrollWidth={overflow['sw']} > innerWidth={overflow['iw']}",
        )

    def test_01_multi_viewport_dark_and_light_zero_errors_zero_overflow(self) -> None:
        """All primary routes load cleanly with 0 console/page/HTTP errors and 0 horizontal overflow in Dark (1280x800) & Light (1600x960)."""
        routes = [
            "#/overview",
            "#/thoughts",
            "#/patterns",
            "#/resources",
            "#/ideas/opp-metriccore",
            "#/ideas/opp-coldchain",
            "#/queue",
            "#/graveyard",
        ]
        for theme, (w, h) in [("dark", (1280, 800)), ("light", (1600, 960))]:
            ctx, page, c_errs, p_errs, h_errs = self._new_page(w, h)
            try:
                self._goto_route(page, "#/overview")
                page.evaluate("(t) => { document.documentElement.setAttribute('data-theme', t); }", theme)
                for route in routes:
                    self._goto_route(page, route)
                    self._assert_clean_page(page, c_errs, p_errs, h_errs, f"{theme} {w}x{h} {route}")
            finally:
                ctx.close()

    def test_02_overview_antigoals_disclosure_and_multicurrency_roundtrip(self) -> None:
        """#/overview shows +2 more anti-goals disclosure; My Limits USD -> EUR -> JPY -> USD roundtrip updates all monetary surfaces."""
        ctx, page, c_errs, p_errs, h_errs = self._new_page(1280, 800)
        try:
            self._goto_route(page, "#/overview")
            more_btn = page.locator("#dashAntiGoalsMoreBtn")
            more_btn.wait_for(state="visible", timeout=5000)
            self.assertIn("+2 more", more_btn.inner_text())
            more_btn.click()
            page.wait_for_timeout(150)
            self.assertIn("Show less", more_btn.inner_text())
            profile_text = page.locator("#dashProfileChips").inner_text()
            self.assertIn("No unlicensed radio hardware sales", profile_text)
            self.assertIn("No mandatory 24/7 field dispatch", profile_text)

            # Open My Limits modal and switch USD -> EUR (auto-fills preset 0.92 and converts $24,000 -> €22,080)
            page.locator("#cfbOpenSelfGraphBtn").click()
            page.locator("#selfGraphDialog").wait_for(state="visible", timeout=5000)
            page.select_option("#sgCurrencyCode", "EUR")
            page.wait_for_timeout(150)
            self.assertAlmostEqual(float(page.locator("#sgFxRate").input_value()), 0.92, places=2)
            self.assertIn("€", page.locator("#sgFxPreview").inner_text())
            self.assertEqual(round(float(page.locator("#sgCap").input_value())), 22080)

            page.locator("#selfGraphDialog button[type='submit']").click()
            page.wait_for_timeout(500)

            # Verify EUR symbol renders across Overview, Resources, and Idea Detail
            self.assertIn("€", page.locator("#cfbCapVal").inner_text())
            self._goto_route(page, "#/resources")
            self.assertIn("€", page.locator("#resourcesRoot").inner_text())
            self._goto_route(page, "#/ideas/opp-coldchain")
            self.assertIn("€", page.locator("#detCircuitEconPanel").inner_text())

            # Roundtrip to JPY (preset 152) then back to USD (1) and confirm canonical $24,000 preserved
            self._goto_route(page, "#/overview")
            page.locator("#cfbOpenSelfGraphBtn").click()
            page.locator("#selfGraphDialog").wait_for(state="visible", timeout=5000)
            page.select_option("#sgCurrencyCode", "JPY")
            page.wait_for_timeout(150)
            jpy_prev = page.locator("#sgFxPreview").inner_text()
            self.assertTrue("¥" in jpy_prev or "￥" in jpy_prev, f"Expected yen symbol in preview: {jpy_prev}")
            page.locator("#selfGraphDialog button[type='submit']").click()
            page.wait_for_timeout(450)
            jpy_bar = page.locator("#cfbCapVal").inner_text()
            self.assertTrue("¥" in jpy_bar or "￥" in jpy_bar, f"Expected yen symbol in constraint bar: {jpy_bar}")

            page.locator("#cfbOpenSelfGraphBtn").click()
            page.locator("#selfGraphDialog").wait_for(state="visible", timeout=5000)
            page.select_option("#sgCurrencyCode", "USD")
            page.wait_for_timeout(150)
            self.assertEqual(round(float(page.locator("#sgCap").input_value())), 24000)
            page.locator("#selfGraphDialog button[type='submit']").click()
            page.wait_for_timeout(450)
            self._assert_clean_page(page, c_errs, p_errs, h_errs, "test_02_multicurrency")
        finally:
            db.save_self_graph({**db.read_state_readonly()["selfGraph"], "currencyCode": "USD", "fxRateToUsd": 1.0})
            ctx.close()

    def test_03_resources_3state_pools_sticky_entity_modal_and_searchable_pool_picker(self) -> None:
        """3-state swap pool badges (never false-green unused), sticky Save button in #entityDialog, inline capabilities above fold, empty placeholder fields, and searchable Swap Pool picker past 30 items."""
        ctx, page, c_errs, p_errs, h_errs = self._new_page(1280, 800)
        try:
            self._goto_route(page, "#/resources")
            page.wait_for_selector("#resourcesRoot", state="visible", timeout=5000)
            # Switch to the Swap Pools sub-tab to inspect all 3-state (+ empty) pool cards
            page.locator("#resourcesRoot [data-res-subtab='pools'], #resourcesRoot button:has-text('Swap Pools')").first.click()
            page.wait_for_timeout(250)
            hub_txt = page.locator("#resourcesRoot").inner_text()
            self.assertIn("Single-Source (0 Ideas)", hub_txt)
            self.assertIn("SPOF Risk", hub_txt)
            self.assertIn("Redundant", hub_txt)

            # Verify eq-single-unused specifically carries Single-Source (0 Ideas) and NOT Redundant
            unused_badge_ok = page.evaluate("""() => {
                const cards = Array.from(document.querySelectorAll('#resourcesRoot .eq-pool-card, #resourcesRoot .res-pool-card, #resourcesRoot [data-eq-id], #resourcesRoot article, #resourcesRoot .panel'));
                const card = cards.find((el) => (el.textContent || '').includes('Single Metrology Lab Pool') && !(el.textContent || '').includes('Active Field AMC Pool'));
                if (!card) return { found: false, text: '' };
                const t = card.textContent || '';
                return { found: true, hasSingle: t.includes('Single-Source (0 Ideas)'), hasRedundant: t.includes('Redundant'), text: t.slice(0, 220) };
            }""")
            self.assertTrue(unused_badge_ok["found"], f"Unused pool card not found: {unused_badge_ok}")
            self.assertTrue(unused_badge_ok["hasSingle"], f"Expected amber Single-Source badge: {unused_badge_ok}")
            self.assertFalse(unused_badge_ok["hasRedundant"], f"Unused 1-member pool must NEVER show Redundant: {unused_badge_ok}")

            # Switch back to All Units before verifying added entity in main table
            page.locator("#resourcesRoot [data-res-subtab='all'], #resourcesRoot button:has-text('All Units')").first.click()
            page.wait_for_timeout(200)

            # Open #entityDialog and verify sticky Save button, above-the-fold capabilities, and clean placeholder-only inputs
            page.locator("#resAddEntityBtn").click()
            page.locator("#entityDialog").wait_for(state="visible", timeout=5000)

            save_btn = page.locator("#entityDialog button[type='submit']")
            box = save_btn.bounding_box()
            self.assertIsNotNone(box)
            assert box is not None
            self.assertLessEqual(
                box["y"] + box["height"],
                800 + 2,
                f"Sticky Save to Workspace button fell below 800px fold: {box}",
            )
            self.assertTrue(page.locator("#entCapNeedBuilder").is_visible(), "Capabilities/Needs builder must be visible above the fold")
            adv_open = page.evaluate("() => Boolean(document.getElementById('entAdvancedDrawer')?.open)")
            self.assertFalse(adv_open, "Advanced drawer should start collapsed")

            self.assertEqual(page.locator("#entMoq").input_value(), "")
            self.assertEqual(page.locator("#entLocation").input_value(), "")
            self.assertTrue(bool(page.locator("#entMoq").get_attribute("placeholder")))
            self.assertTrue(bool(page.locator("#entLocation").get_attribute("placeholder")))

            # Add an entity with an inline capability + unit cost and verify save
            page.fill("#entName", "Lyon Thermal Calibration")
            page.select_option("#entRole", "Service Provider")
            page.fill("#entLocation", "Lyon, France")
            cap_row = page.locator("#entCapsList .cap-builder-row").first
            cap_row.locator("[data-cap-name]").fill("Cryogenic Probe Traceable Calibration")
            cap_row.locator("[data-cap-cost]").fill("28")
            save_btn.click()
            page.wait_for_timeout(500)
            self.assertIn("Lyon Thermal Calibration", page.locator("#resourcesRoot").inner_text())

            # Open + New Swap Pool and verify searchable picker finds 30th+ member
            page.locator("#resAddPoolBtn").click()
            page.locator("#equivalenceClassDialog").wait_for(state="visible", timeout=5000)
            search_in = page.locator("#eqMemberSearchInput")
            search_in.wait_for(state="visible", timeout=5000)
            search_in.fill("Catalog Unit 32")
            page.wait_for_timeout(150)
            matched_cb = page.locator("#eqClassMembersChecklist input[type='checkbox']")
            self.assertGreaterEqual(matched_cb.count(), 1, "Searchable swap pool picker must find Catalog Unit 32 past 24-item cutoff")
            page.locator("#equivalenceClassDialog [data-close-dialog='equivalenceClassDialog']").first.click()
            self._assert_clean_page(page, c_errs, p_errs, h_errs, "test_03_resources")
        finally:
            ctx.close()

    def test_04_thoughts_searchable_resource_picker_past_24_cutoff(self) -> None:
        """#/thoughts resource attachment uses unified searchable multi-picker and finds 30th+ items cleanly."""
        ctx, page, c_errs, p_errs, h_errs = self._new_page(1280, 800)
        try:
            self._goto_route(page, "#/thoughts")
            drawer = page.locator("#thoughtComposerMore")
            drawer.wait_for(state="visible", timeout=5000)
            if not page.evaluate("() => Boolean(document.getElementById('thoughtComposerMore')?.open)"):
                drawer.locator("summary").click()
                page.wait_for_timeout(200)
            search_in = page.locator("#thResPickerSearch")
            search_in.wait_for(state="visible", timeout=5000)
            search_in.fill("Catalog Unit 33")
            page.wait_for_timeout(150)
            items = page.locator("#thComposerResPickerHost .aibo-picker-opt")
            self.assertGreaterEqual(items.count(), 1, "Thoughts picker must find Catalog Unit 33 past old 24-chip cutoff")
            self.assertIn("Catalog Unit 33", items.first.inner_text())
            self._assert_clean_page(page, c_errs, p_errs, h_errs, "test_04_thoughts")
        finally:
            ctx.close()

    def test_05_patterns_scope_filter_derive_modal_template_modal_and_wheel_scroll(self) -> None:
        """#/patterns defaults to Active Circuits on 65+ node workspace, wheel scroll scrolls page, Derive & Template modals work with 0 placeholder clutter."""
        ctx, page, c_errs, p_errs, h_errs = self._new_page(1280, 800)
        try:
            self._goto_route(page, "#/patterns")
            scope_sel = page.locator("#kgScopeSelect")
            scope_sel.wait_for(state="visible", timeout=5000)
            self.assertEqual(scope_sel.input_value(), "active_circuits", "65+ node workspace must default to active_circuits scope")

            # Toggle scope to 'all' and back to 'active_circuits'
            scope_sel.select_option("all")
            page.wait_for_timeout(350)
            scope_sel.select_option("active_circuits")
            page.wait_for_timeout(350)

            # Bare wheel over Cytoscape container must scroll the page (NOT trap scroll to zoom)
            cy_box = page.locator("#kgCyContainer").bounding_box()
            self.assertIsNotNone(cy_box)
            assert cy_box is not None
            page.evaluate("() => window.scrollTo(0, 0)")
            page.mouse.move(cy_box["x"] + cy_box["width"] / 2, cy_box["y"] + cy_box["height"] / 2)
            page.mouse.wheel(0, 500)
            page.wait_for_timeout(250)
            scroll_y = page.evaluate("() => window.scrollY")
            self.assertGreater(scroll_y, 50, f"Bare mouse wheel over canvas should scroll page down, got scrollY={scroll_y}")
            page.evaluate("() => window.scrollTo(0, 0)")

            # Searchable Derive From Nodes modal (no Shift+Click at 36% zoom required)
            page.locator("#kgDeriveNodesBtn").click()
            page.locator("#deriveNodesDialog").wait_for(state="visible", timeout=5000)
            page.fill("#deriveTitleInput", "Alpine Vaccine Couriers")
            derive_search = page.locator("#deriveNodesPickerHost input.aibo-picker-search").first
            derive_search.fill("MetricCore")
            page.wait_for_timeout(150)
            page.locator("#deriveNodesPickerHost .aibo-picker-opt input[type='checkbox']").first.check()
            derive_search.fill("Alpine Pharma")
            page.wait_for_timeout(150)
            page.locator("#deriveNodesPickerHost .aibo-picker-opt input[type='checkbox']").first.check()
            page.locator("#deriveNodesDialog button[type='submit']").click()
            page.wait_for_timeout(600)

            toast_txt = page.locator("#aiboToastHost").inner_text()
            self.assertNotIn("opp-drv-", toast_txt, f"Toast leaked raw idea ID: {toast_txt}")

            # Pre-Instantiation Template Modal: map slots to existing units -> 0 template_placeholder entities!
            self._goto_route(page, "#/patterns")
            page.select_option("#kgFromTemplateSelect", "hardware_3pl_subscription")
            page.locator("#kgFromTemplateBtn").click()
            page.locator("#templateInstantiateDialog").wait_for(state="visible", timeout=5000)
            page.fill("#tplIdeaTitle", "Alpine ColdGuard Custom")
            # Map every stage slot select to an existing entity so ZERO placeholders are created
            page.evaluate("""() => {
                const sels = Array.from(document.querySelectorAll('#tplSlotMappingsList [data-tpl-slot-select]'));
                for (const s of sels) {
                    const skey = (s.dataset.tplSlotSelect || '').toLowerCase();
                    if (skey.includes('dist') || skey.includes('buy') || skey.includes('demand')) {
                        s.value = 'entity:ent-buyer-alpine';
                    } else {
                        s.value = 'entity:ent-smt';
                    }
                    s.dispatchEvent(new Event('change', { bubbles: true }));
                }
            }""")
            self.assertTrue(page.locator("#tplSkipPlaceholderPools").is_checked())
            page.locator("#templateInstantiateDialog button[type='submit']").click()
            page.wait_for_timeout(700)

            toast_tpl = page.locator("#aiboToastHost").inner_text()
            self.assertNotIn("opp-tpl-", toast_tpl, f"Template toast leaked raw idea ID: {toast_tpl}")

            # Verify via API that ZERO template_placeholder entities exist in SQLite!
            with NO_PROXY_OPENER.open(f"{self.base_url}/api/state", timeout=5) as resp:
                st_now = json.loads(resp.read().decode("utf-8"))
            placeholders = [
                e for e in (st_now.get("entities") or [])
                if "template_placeholder" in [str(t).lower() for t in (e.get("tags") or [])]
            ]
            self.assertEqual(placeholders, [], f"Expected 0 template_placeholder entities, found: {placeholders}")
            self._assert_clean_page(page, c_errs, p_errs, h_errs, "test_05_patterns")
        finally:
            ctx.close()

    def test_06_idea_detail_internal_enabler_bom_toggle_and_1click_equipment_fix(self) -> None:
        """MetricCore detail shows BOM mode toggle, double-count banner in additive mode, 1-click Equipment->Capital fix, and upgrades to Closed · Internal Sub-Idea with Feeds: links."""
        ctx, page, c_errs, p_errs, h_errs = self._new_page(1280, 800)
        try:
            self._goto_route(page, "#/ideas/opp-metriccore")
            page.locator("#detBomModeBar").wait_for(state="visible", timeout=5000)

            # Equipment guardrail banner + 1-click fix button must be visible initially
            equip_btn = page.locator("[data-det-convert-cap-flow]").first
            equip_btn.wait_for(state="visible", timeout=5000)

            # Downstream Feeds chips must be present
            defects_row_txt = page.locator("#detCircuitDefectsRow").inner_text()
            self.assertIn("Feeds: Alpine ColdChain GDP", defects_row_txt)

            # Switch BOM mode to 'additive' -> double-count banner appears!
            page.locator("#detBomModeBar [data-det-bom-mode='additive']").click()
            page.wait_for_timeout(500)
            page.locator("#detBomDoubleCountBanner").wait_for(state="visible", timeout=5000)
            self.assertIn("Possible BOM Double-Count", page.locator("#detBomDoubleCountBanner").inner_text())

            # Switch BOM mode back to 'replace' -> double-count banner clears!
            page.locator("#detBomModeBar [data-det-bom-mode='replace']").click()
            page.wait_for_timeout(500)
            self.assertEqual(page.locator("#detBomDoubleCountBanner").count(), 0)

            # Click 1-click Convert to Capital Flow -> warning clears and verdict upgrades to Closed · Internal Sub-Idea!
            page.locator("[data-det-convert-cap-flow]").first.click()
            page.wait_for_timeout(650)
            self.assertEqual(page.locator("[data-det-convert-cap-flow]").count(), 0)
            verdict_txt = page.locator("#detCircuitVerdictPill").inner_text()
            self.assertIn("Closed · Internal Sub-Idea", verdict_txt)
            self._assert_clean_page(page, c_errs, p_errs, h_errs, "test_06_idea_detail")
        finally:
            ctx.close()

    def test_07_queue_autopilot_zero_flicker_humanized_alerts_and_workspace_evidence_link(self) -> None:
        """#/queue renders humanized alerts (no raw opp-* IDs), links standalone Workspace Evidence to ideas, and Auto-Pilot Save has ZERO revert flicker across 1200ms."""
        ctx, page, c_errs, p_errs, h_errs = self._new_page(1280, 800)
        try:
            self._goto_route(page, "#/queue")
            page.locator("#rqWorkspaceEvidencePanel").wait_for(state="visible", timeout=5000)

            # Verify humanized alerts (never leak raw opp-coldchain)
            q_txt = page.locator("#tab-queue").inner_text()
            self.assertIn("Alpine ColdChain GDP", q_txt)
            self.assertNotIn("opp-coldchain", q_txt)

            # Link standalone Workspace Evidence atom to Alpine ColdChain GDP via inline searchable picker
            ws_panel = page.locator("#rqWorkspaceEvidencePanel")
            self.assertIn("finished-product radio type approval", ws_panel.inner_text())
            ws_panel.locator("[data-rq-ev-link-toggle='ev-ws-radio-1']").click()
            page.wait_for_timeout(200)
            picker_box = ws_panel.locator("[data-rq-ev-picker='ev-ws-radio-1']")
            picker_box.locator("input.aibo-picker-search").first.fill("Alpine ColdChain")
            page.wait_for_timeout(150)
            picker_box.locator(".aibo-picker-opt input[type='checkbox']").first.check()
            ws_panel.locator("[data-rq-ev-link-save='ev-ws-radio-1']").click()
            page.wait_for_timeout(600)
            # Once linked, the unlinked workspace evidence panel disappears or drops the atom
            still_unlinked = page.evaluate("""() => {
                const p = document.getElementById('rqWorkspaceEvidencePanel');
                return Boolean(p && (p.textContent || '').includes('finished-product radio type approval'));
            }""")
            self.assertFalse(still_unlinked, "Linked workspace evidence atom should leave the unlinked Workspace Evidence inbox")

            # Open Auto-Pilot Rules panel, update to antigravity / 20 / 12, and poll every 50ms for 1200ms after Save to prove ZERO revert flicker!
            page.locator("#rqAutopilotSettingsBtn").click()
            page.locator("#rqAutopilotForm").wait_for(state="visible", timeout=5000)
            page.select_option("#apDefaultRunner", "antigravity")
            page.fill("#apMaxDay", "20")
            page.fill("#apMaxAgyDay", "12")

            # Submit and continuously sample the live DOM inputs every 50ms for 1200ms
            samples = page.evaluate("""async () => {
                const form = document.getElementById('rqAutopilotForm');
                const btn = form.querySelector('button[type="submit"]');
                btn.click();
                const out = [];
                const t0 = performance.now();
                while (performance.now() - t0 < 1200) {
                    await new Promise((r) => setTimeout(r, 50));
                    const rEl = document.getElementById('apDefaultRunner');
                    const mEl = document.getElementById('apMaxDay');
                    const aEl = document.getElementById('apMaxAgyDay');
                    if (rEl && mEl && aEl) {
                        out.push({
                            ms: Math.round(performance.now() - t0),
                            runner: rEl.value,
                            maxDay: mEl.value,
                            maxAgy: aEl.value
                        });
                    }
                }
                return out;
            }""")
            self.assertGreaterEqual(len(samples), 10, f"Expected >= 10 post-save DOM samples, got {len(samples)}")
            bad_ticks = [
                s for s in samples
                if s["runner"] != "antigravity" or s["maxDay"] != "20" or s["maxAgy"] != "12"
            ]
            self.assertEqual(bad_ticks, [], f"Auto-Pilot inputs flickered/reverted after Save: {bad_ticks}")
            self._assert_clean_page(page, c_errs, p_errs, h_errs, "test_07_queue")
        finally:
            ctx.close()


if __name__ == "__main__":
    if not HAS_PLAYWRIGHT:
        sys.stderr.write("ERROR: playwright not installed. Run with: uvx --with playwright python3 tests/test_e2e_browser_ui.py\n")
        sys.exit(2)
    if not HAS_CHROME:
        sys.stderr.write(f"ERROR: Chrome executable not found at {CHROME_EXECUTABLE}\n")
        sys.exit(2)
    unittest.main(verbosity=2)
