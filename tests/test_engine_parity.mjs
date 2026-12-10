#!/usr/bin/env node
/**
 * Aibo — Python <-> JS Engine Parity & Module Verification Test
 *
 * 1. Verifies `node --check` syntax across all 9 browser JS modules.
 * 2. Compares Python `meta_loader.py` vs Node `engine.js` across diverse synthetic generic
 *    candidates (plus any stored DB rows) and asserts exact 0-diff parity on:
 *      - computeUnitEconomics
 *      - computeConservativeAlive
 *      - computeHeuristicDetails
 *      - evaluateCandidate (rawScore, effectiveScore, limitStatus, limitReasons, verdict)
 *      - deriveTagsAndCluster
 *      - normalizeIdeaResources, computeExpenseBreakdown, buildResourceRepository
 */

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const APP_DIR = path.resolve(__dirname, "..");

const JS_FILES = [
  "icons.js",
  "engine.js",
  "cache.js",
  "spline.js",
  "seed_data.js",
  "atlas.js",
  "ecosystem.js",
  "idea_detail.js",
  "resources.js",
  "circuit_graph.js",
  "decision_ui.js",
  "knowledge_ui.js",
  "queue_ui.js",
  "wiki_ui.js",
  "demo_tour.js",
  "app.js",
];

function checkJsSyntax() {
  for (const rel of JS_FILES) {
    const full = path.join(APP_DIR, rel);
    assert.ok(fs.existsSync(full), `Missing JS file: ${rel}`);
    execFileSync(process.execPath, ["--check", full], { stdio: "pipe" });
  }
}

function loadMetaFromDisk() {
  const readJson = (f) => JSON.parse(fs.readFileSync(path.join(APP_DIR, "meta", f), "utf8"));
  return {
    founderConstraints: readJson("founder_constraints.json"),
    knockouts: readJson("knockouts.json"),
    rubric: readJson("rubric.json"),
    coherenceRules: readJson("coherence_rules.json"),
    ecosystemRules: readJson("ecosystem_rules.json"),
    taxonomy: readJson("taxonomy.json"),
    narrativePolicy: readJson("narrative_policy.json"),
  };
}

function runPythonReference() {
  const pyScript = `
import json, sys
sys.path.insert(0, ".")
import db, meta_loader

meta = meta_loader.load_meta_bundle()
state = db.read_state_readonly()
profile = state.get("profile") or meta_loader.get_default_profile(meta)
buyers = state.get("buyers", [])
experiments = state.get("experiments", [])
db_candidates = state.get("candidates", [])
entities = state.get("entities", [])
resources_catalog = state.get("resources", [])

synthetic_fixtures = [
    {
        "id": "cand-parity-saas-1",
        "name": "Automated SOC2 Evidence & Log Collector for Fintech Startups",
        "track": "SaaS & Workflow",
        "ideaKind": "product",
        "reviewStatus": "inbox",
        "parametricCell": "L01-A3-G1",
        "timeToCash": "21-30 days",
        "whatItIs": "Lightweight CLI and agent collecting signed audit artifacts across CI and cloud APIs.",
        "buyer": "Series A CTOs ($500-$1,500/mo)",
        "competitors": "Heavy enterprise GRC suites at $15k+/yr",
        "demandSupply": "Growing engineering compliance backlog",
        "blackbox": "Cloud IAM read-only connectors + encrypted archive",
        "moat": "Automated auditor-ready evidence mapping",
        "sra": "CTOs will pay $500/mo for automated evidence packs without human consultants.",
        "riskCatch": "Incumbent bundling",
        "sources": ["https://example.org/compliance-bench"],
        "knockouts": {"k1": True, "k2": True, "k3": True, "k4": True, "k5": True},
        "flags": {},
        "scores": {"bleedingBudget": 17, "speedToCash": 13, "channelReach": 12, "unitEcon": 9, "blackBoxPurity": 9, "gate0SpeedCost": 8, "ipPilotFit": 4, "softwareAiMoat": 9, "volumeSafety": 4},
        "econ": {"sellPrice": 1200, "landedBom": 40, "outsourcedMfg": 0, "pkgShip": 0, "scrapPct": 2, "capex": 800, "initialInventory": 0, "liquidationPct": 50, "targetMonthlyUnits": 10},
        "resources": {
            "capexItems": [{"name": "Dedicated Test Cloud Account Reserve", "category": "equipment", "qty": 1, "unitCost": 800, "salvagePct": 0}],
            "bomItems": [{"name": "Managed Postgres Audit Snapshot Storage", "category": "component", "qty": 1, "unitCost": 40, "salvagePct": 0}],
            "workingCapitalItems": []
        }
    },
    {
        "id": "cand-parity-hw-1",
        "name": "USB-C Industrial Serial Protocol Tap & Telemetry Recorder",
        "track": "Connected Hardware & IoT",
        "ideaKind": "product",
        "reviewStatus": "shortlisted",
        "parametricCell": "L04-A5-G1",
        "timeToCash": "30-45 days",
        "whatItIs": "Pocket-sized hardware protocol analyzer with desktop browser decoder for RS485 and CAN buses.",
        "buyer": "Field automation engineers ($650/unit)",
        "competitors": "Expensive rack analyzers ($4,000+)",
        "demandSupply": "Field debug delays cost hours per site visit",
        "blackbox": "COTS STM32 board + aluminum enclosure + USB-C isolation",
        "moat": "Offline protocol signature library + local web viewer",
        "sra": "Field engineers buy a sub-$700 isolated tap instead of sharing $4,000 lab units.",
        "riskCatch": "Low-volume CNC enclosure MOQ",
        "sources": ["https://example.org/rs485-tap", "https://example.org/can-debug"],
        "knockouts": {"k1": True, "k2": True, "k3": True, "k4": True, "k5": True},
        "flags": {"isHybridSoftwareAppliance": True},
        "scores": {},
        "econ": {"sellPrice": 650, "landedBom": 180, "outsourcedMfg": 45, "pkgShip": 25, "scrapPct": 4, "capex": 2400, "initialInventory": 1800, "liquidationPct": 50, "targetMonthlyUnits": 14},
        "resources": {
            "capexItems": [{"name": "Bench Logic Analyzer Scope", "category": "equipment", "qty": 1, "unitCost": 2400, "salvagePct": 65}],
            "bomItems": [
                {"name": "Isolated Transceiver Carrier PCB", "category": "component", "qty": 2, "unitCost": 45, "salvagePct": 50},
                {"name": "Anodized Extruded Enclosure", "category": "raw_material", "qty": 1, "unitCost": 90, "salvagePct": 30}
            ],
            "workingCapitalItems": [{"name": "10-Unit Pilot Component Lot", "category": "working_capital", "qty": 1, "unitCost": 1800, "salvagePct": 55}]
        }
    },
    {
        "id": "cand-parity-hw-2",
        "name": "Portable Cleanroom Airflow & Differential Pressure Datalogger",
        "track": "Hybrid HW/SW System",
        "ideaKind": "product",
        "reviewStatus": "inbox",
        "parametricCell": "L03-A5-G2",
        "timeToCash": "45 days",
        "whatItIs": "Battery-backed differential pressure logger with instant calibration certificate export.",
        "buyer": "Lab facilities managers ($950/unit)",
        "competitors": "Legacy handheld manometers ($3,000)",
        "demandSupply": "Compliance logs currently typed manually into spreadsheets",
        "blackbox": "COTS MEMS pressure sensor + STM32 + wall bracket",
        "moat": "Automated PDF calibration trail",
        "sra": "Facilities managers value automatic export enough to switch.",
        "riskCatch": "Calibration drift",
        "sources": ["https://example.org/dp-sensor"],
        "knockouts": {"k1": True, "k2": True, "k3": True, "k4": True, "k5": True},
        "flags": {},
        "scores": {"bleedingBudget": 15, "speedToCash": 11, "channelReach": 10, "unitEcon": 8, "blackBoxPurity": 8, "gate0SpeedCost": 8, "ipPilotFit": 4, "softwareAiMoat": 7, "volumeSafety": 4},
        "econ": {"sellPrice": 950, "landedBom": 220, "outsourcedMfg": 60, "pkgShip": 30, "scrapPct": 4, "capex": 2400, "initialInventory": 2000, "liquidationPct": 50, "targetMonthlyUnits": 8},
        "resources": {
            "capexItems": [{"name": "Bench Logic Analyzer Scope", "category": "equipment", "qty": 1, "unitCost": 2400, "salvagePct": 65}],
            "bomItems": [{"name": "Isolated Transceiver Carrier PCB", "category": "component", "qty": 1, "unitCost": 45, "salvagePct": 50}, {"name": "MEMS Pressure Module", "category": "component", "qty": 1, "unitCost": 175, "salvagePct": 40}],
            "workingCapitalItems": []
        }
    },
    {
        "id": "cand-parity-ai-1",
        "name": "Local AI Invoice & BOM Anomaly Checker for Contract Manufacturers",
        "track": "AI & Automation",
        "ideaKind": "product",
        "reviewStatus": "inbox",
        "parametricCell": "L02-A3-G1",
        "timeToCash": "14 days",
        "whatItIs": "Offline desktop tool flagging pricing errors and quantity mismatches across vendor PDFs.",
        "buyer": "Operations leads ($400/mo)",
        "competitors": "Manual spreadsheet checks",
        "demandSupply": "Billing discrepancies slip past receiving teams weekly",
        "blackbox": "Local OCR + structured parser + rule checks",
        "moat": "Zero-cloud privacy guarantee + custom ERP adapters",
        "sra": "Ops leads want an offline tool vs ERP add-ons.",
        "riskCatch": "OCR edge cases",
        "sources": [],
        "knockouts": {"k1": True, "k2": True, "k3": True, "k4": True, "k5": True},
        "flags": {},
        "scores": {},
        "econ": {"sellPrice": 400, "landedBom": 15, "outsourcedMfg": 0, "pkgShip": 0, "scrapPct": 1, "capex": 500, "initialInventory": 0, "liquidationPct": 50, "targetMonthlyUnits": 12}
    },
    {
        "id": "cand-parity-meta-1",
        "name": "Venture Hypothesis & Supplier Scorecard Template Pack",
        "track": "Developer & Data Tools",
        "ideaKind": "meta",
        "reviewStatus": "dismissed",
        "parametricCell": "L06-A7-G1",
        "timeToCash": "10 days",
        "whatItIs": "Open template repository for evaluating early-stage unit economics.",
        "buyer": "Independent founders",
        "competitors": "Ad-hoc spreadsheets",
        "demandSupply": "Founders skip sensitivity checks",
        "blackbox": "JSON schema + evaluation script",
        "moat": "Community templates",
        "sra": "Paid template pack demand",
        "riskCatch": "Free alternatives",
        "sources": [],
        "knockouts": {"k1": True, "k2": True, "k3": True, "k4": True, "k5": True},
        "flags": {"isMetaTooling": True},
        "scores": {},
        "econ": {"sellPrice": 120, "landedBom": 5, "outsourcedMfg": 0, "pkgShip": 0, "scrapPct": 0, "capex": 0, "initialInventory": 0, "liquidationPct": 0, "targetMonthlyUnits": 15}
    },
    {
        "id": "cand-parity-ool-1",
        "name": "Automated Wafer Metrology Handler (Capital-Intensive Stage-2 Concept)",
        "track": "Physical Product & Supply",
        "ideaKind": "product",
        "reviewStatus": "inbox",
        "parametricCell": "L04-A5-G3",
        "timeToCash": "210 days",
        "whatItIs": "Cleanroom optical inspection robot requiring specialized linear stages.",
        "buyer": "Semiconductor fabs ($150k/unit)",
        "competitors": "Incumbent metrology ($400k+)",
        "demandSupply": "High wafer yield pressure",
        "blackbox": "Custom optical bench + granite frame",
        "moat": "Sub-micron alignment firmware",
        "sra": "Fabs pilot an independent startup metrology tool.",
        "riskCatch": "CapEx > hard cap",
        "sources": ["https://example.org/metrology"],
        "knockouts": {"k1": True, "k2": False, "k3": True, "k4": True, "k5": False},
        "flags": {},
        "scores": {},
        "econ": {"sellPrice": 90000, "landedBom": 35000, "outsourcedMfg": 12000, "pkgShip": 3000, "scrapPct": 5, "capex": 60000, "initialInventory": 40000, "liquidationPct": 40, "targetMonthlyUnits": 1}
    },
    {
        "id": "cand-parity-promoted-empty",
        "name": "Promoted Cloud DevOps Compliance Helper",
        "track": "Developer & Data Tools",
        "ideaKind": "product",
        "reviewStatus": "inbox",
        "parametricCell": "L01-A2-G1",
        "timeToCash": "30 days",
        "whatItIs": "DevOps pipeline compliance helper for capital markets teams.",
        "buyer": "Engineering Leads ($400/mo)",
        "competitors": "Manual scripts",
        "demandSupply": "Teams lack automated audit trails",
        "blackbox": "CLI exporter",
        "moat": "Schema rules",
        "sra": "Teams adopt CLI compliance checks",
        "riskCatch": "Low ACV",
        "sources": [],
        "knockouts": {"k1": True, "k2": True, "k3": True, "k4": True, "k5": True},
        "flags": {"isSoftwareOrDigital": True},
        "scores": {},
        "econ": {"sellPrice": 400, "landedBom": 30, "outsourcedMfg": 0, "pkgShip": 0, "scrapPct": 0, "capex": 800, "initialInventory": 0, "liquidationPct": 50, "targetMonthlyUnits": 10}
    }
]

all_candidates = list(db_candidates) + synthetic_fixtures
self_graph = {
    "id": "default",
    "capitalCeiling": 15000,
    "runwayMonths": 9,
    "weeklyHoursAvailable": 18,
    "paybackHorizonDays": 45,
    "riskTolerance": "balanced",
    "verifiableSkills": [{"id": "sk-1", "name": "Python Cloud API Automation", "domain": "saas"}],
    "ownedAssets": [{"id": "as-1", "name": "Bench Logic Probe", "category": "equipment"}],
    "socialAgency": [{"id": "ag-1", "network": "Seed CTOs", "distributionReach": "Series A CTOs"}],
    "interests": [{"id": "int-1", "name": "Compliance Telemetry & Cloud Automation", "weight": 5}],
    "antiGoals": [{"id": "ag-g1", "name": "Cleanroom wafer metrology hardware"}],
    "groundRealitiesNote": "Solo 18h/wk evening builder.",
}
synthetic_evidence = [
    {"id": "ev-p-1", "opportunityId": "cand-parity-saas-1", "opportunityIds": ["cand-parity-saas-1"], "claim": "Enterprise GRC costs $15k+/yr.", "category": "pricing", "confidence": "Verified", "riskWeight": 4, "evidenceMode": "desk"},
    {"id": "ev-p-2", "opportunityId": "cand-parity-saas-1", "opportunityIds": ["cand-parity-saas-1"], "claim": "CTOs pay $500/mo standalone.", "category": "pricing", "confidence": "Unknown", "riskWeight": 5, "evidenceMode": "market"},
    {"id": "ev-p-3", "opportunityId": "cand-parity-hw-1", "opportunityIds": ["cand-parity-hw-1"], "claim": "RS485 isolation fits enclosure.", "category": "feasibility", "confidence": "Contradicted", "riskWeight": 4, "evidenceMode": "desk"},
    {"id": "ev-p-4", "opportunityId": "cand-parity-saas-1", "opportunityIds": ["cand-parity-saas-1"], "claim": "Seed CTOs reject $500/mo standalone pricing.", "category": "pricing", "confidence": "Verified", "riskWeight": 4, "evidenceMode": "market", "stance": "refutes", "contradictsId": "ev-p-2"},
    {"id": "ev-p-5", "opportunityId": "cand-parity-ai-1", "opportunityIds": ["cand-parity-ai-1"], "claim": "Ops leads use spreadsheet macros weekly.", "category": "demand", "confidence": "Verified", "riskWeight": None, "evidenceMode": "desk"},
]
synthetic_bets = [
    {"id": "bet-p-1", "opportunityId": "cand-parity-saas-1", "evidenceId": "ev-p-2", "hypothesis": "Test $500/mo CTO demand", "successMetric": ">= 2/5 pay", "status": "running"}
]

all_norm_res = {c["id"]: meta_loader.normalize_idea_resources(c, meta=meta) for c in all_candidates}
all_breakdowns = {c["id"]: meta_loader.compute_expense_breakdown(c, profile=profile, meta=meta) for c in all_candidates}
repo_built = meta_loader.build_resource_repository(all_candidates, resources_catalog=resources_catalog, meta=meta)

evals = {}
for c in all_candidates:
    ev = meta_loader.evaluate_candidate(c, profile=profile, meta=meta, buyers=buyers, experiments=experiments)
    tags, cluster = meta_loader.derive_tags_and_cluster(c, eval_info=ev, meta=meta)
    mcda = meta_loader.compute_opportunity_mcda(c, self_graph=self_graph, evidence_atoms=synthetic_evidence, bets=synthetic_bets, profile=profile, buyers=buyers, experiments=experiments, meta=meta)
    c_chk = meta_loader.evaluate_self_graph_constraints(c, self_graph=self_graph, profile=profile, meta=meta)
    evals[c["id"]] = {
        "eval": ev,
        "tags": tags,
        "cluster": cluster,
        "mcda": mcda,
        "constraintCheck": c_chk,
    }

nba_py = meta_loader.rank_next_best_actions(
    all_candidates, self_graph=self_graph, evidence_atoms=synthetic_evidence, bets=synthetic_bets, profile=profile, buyers=buyers, experiments=experiments, meta=meta
)

print(json.dumps({
    "profile": profile,
    "buyers": buyers,
    "experiments": experiments,
    "resourcesCatalog": resources_catalog,
    "candidates": all_candidates,
    "selfGraph": self_graph,
    "syntheticEvidence": synthetic_evidence,
    "syntheticBets": synthetic_bets,
    "nba": nba_py,
    "normRes": all_norm_res,
    "breakdowns": all_breakdowns,
    "repo": repo_built,
    "evals": evals,
}, ensure_ascii=False))
`;
  const out = execFileSync("python3", ["-c", pyScript], {
    cwd: APP_DIR,
    encoding: "utf8",
    maxBuffer: 50 * 1024 * 1024,
  });
  return JSON.parse(out);
}

function loadJsEngine(meta) {
  const engineCode = fs.readFileSync(path.join(APP_DIR, "engine.js"), "utf8");
  const sandbox = { window: {}, globalThis: null, console };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(engineCode, sandbox, { filename: "engine.js" });
  const Engine = sandbox.window.VentureEngine || sandbox.VentureEngine;
  assert.ok(Engine, "VentureEngine must attach to window/globalThis");
  Engine.configureMeta(meta);
  return Engine;
}

function assertNumericEqual(a, b, label) {
  assert.equal(Number(a ?? 0), Number(b ?? 0), `Numeric mismatch at ${label}: ${a} !== ${b}`);
}

function fromVm(val) {
  return JSON.parse(JSON.stringify(val));
}

function main() {
  checkJsSyntax();
  const meta = loadMetaFromDisk();
  const Engine = loadJsEngine(meta);
  const pyRef = runPythonReference();

  const fakeState = {
    profile: pyRef.profile,
    buyers: pyRef.buyers,
    experiments: pyRef.experiments,
  };

  let testedCount = 0;
  for (const cand of pyRef.candidates) {
    testedCount += 1;
    const py = pyRef.evals[cand.id];
    const pyEv = py.eval;

    const jsEv = fromVm(Engine.evaluateCandidate(cand, fakeState));
    assert.equal(jsEv.rawScore, pyEv.rawScore, `${cand.id}.rawScore`);
    assert.deepEqual(jsEv.effectiveScores, pyEv.effectiveScores, `${cand.id}.effectiveScores`);
    assert.equal(jsEv.effectiveScore, pyEv.effectiveScore, `${cand.id}.effectiveScore`);
    assert.equal(jsEv.effectiveReadiness, pyEv.effectiveReadiness, `${cand.id}.effectiveReadiness`);
    assert.equal(jsEv.limitStatus, pyEv.limitStatus, `${cand.id}.limitStatus`);
    assert.deepEqual(jsEv.limitReasons, pyEv.limitReasons, `${cand.id}.limitReasons`);
    assert.equal(jsEv.verdict.code, pyEv.verdict.code, `${cand.id}.verdict.code`);
    assert.equal(jsEv.verdict.tier, pyEv.verdict.tier, `${cand.id}.verdict.tier`);
    assert.equal(jsEv.conservative.conservativeAlive, pyEv.conservative.conservativeAlive, `${cand.id}.conservativeAlive`);
    assertNumericEqual(jsEv.unitEcon.breakEvenUnitsMo, pyEv.unitEcon.breakEvenUnitsMo, `${cand.id}.breakEvenUnitsMo`);
    assertNumericEqual(jsEv.unitEcon.livingBreakEvenUnitsMo, pyEv.unitEcon.livingBreakEvenUnitsMo, `${cand.id}.livingBreakEvenUnitsMo`);
    assertNumericEqual(jsEv.unitEcon.targetIncomeUnitsMo, pyEv.unitEcon.targetIncomeUnitsMo, `${cand.id}.targetIncomeUnitsMo`);
    assertNumericEqual(jsEv.unitEcon.annualNetSurplus, pyEv.unitEcon.annualNetSurplus, `${cand.id}.annualNetSurplus`);

    const jsTagOut = fromVm(Engine.deriveTagsAndCluster(cand, jsEv));
    assert.deepEqual(jsTagOut.tags, py.tags, `${cand.id}.tags`);
    assert.equal(jsTagOut.semanticCluster, py.cluster, `${cand.id}.semanticCluster`);

    const jsNorm = fromVm(Engine.normalizeIdeaResources(cand));
    const pyNorm = pyRef.normRes[cand.id];
    assert.equal(jsNorm.capexItems.length, pyNorm.capexItems.length, `${cand.id}.capexItems.length`);
    assert.equal(jsNorm.bomItems.length, pyNorm.bomItems.length, `${cand.id}.bomItems.length`);
    assert.equal(jsNorm.workingCapitalItems.length, pyNorm.workingCapitalItems.length, `${cand.id}.workingCapitalItems.length`);

    const jsBd = fromVm(Engine.computeExpenseBreakdown(cand, pyRef.profile));
    const pyBd = pyRef.breakdowns[cand.id];
    assertNumericEqual(jsBd.oneTimeCapex.effectiveTotal, pyBd.oneTimeCapex.effectiveTotal, `${cand.id}.effectiveTotal`);
    assertNumericEqual(jsBd.recurringPerUnit.variableCost, pyBd.recurringPerUnit.variableCost, `${cand.id}.variableCost`);
    assertNumericEqual(jsBd.workingCapital.totalCapitalAtRisk, pyBd.workingCapital.totalCapitalAtRisk, `${cand.id}.totalCapitalAtRisk`);
    assert.equal(jsBd.reconciliation.status, pyBd.reconciliation.status, `${cand.id}.reconciliation.status`);

    const jsMcda = fromVm(Engine.computeOpportunityMcda(
      cand,
      pyRef.selfGraph,
      pyRef.syntheticEvidence,
      pyRef.syntheticBets,
      pyRef.profile,
      pyRef.buyers,
      pyRef.experiments
    ));
    assertNumericEqual(jsMcda.personal_edge, py.mcda.personal_edge, `${cand.id}.mcda.personal_edge`);
    assertNumericEqual(jsMcda.market_pull, py.mcda.market_pull, `${cand.id}.mcda.market_pull`);
    assertNumericEqual(jsMcda.confidence, py.mcda.confidence, `${cand.id}.mcda.confidence`);
    assertNumericEqual(jsMcda.research_coverage, py.mcda.research_coverage, `${cand.id}.mcda.research_coverage`);
    assertNumericEqual(jsMcda.effort, py.mcda.effort, `${cand.id}.mcda.effort`);
    assertNumericEqual(jsMcda.interest_fit, py.mcda.interest_fit, `${cand.id}.mcda.interest_fit`);
    assert.equal(jsMcda.quadrant, py.mcda.quadrant, `${cand.id}.mcda.quadrant`);
    assert.equal(jsMcda.highestRiskAtomId, py.mcda.highestRiskAtomId, `${cand.id}.mcda.highestRiskAtomId`);

    const jsCon = fromVm(Engine.evaluateSelfGraphConstraints(cand, pyRef.selfGraph, pyRef.profile));
    assert.equal(jsCon.passes, py.constraintCheck.passes, `${cand.id}.constraintCheck.passes`);
    assert.deepEqual(jsCon.violations, py.constraintCheck.violations, `${cand.id}.constraintCheck.violations`);
    assert.deepEqual(jsCon.advisories, py.constraintCheck.advisories, `${cand.id}.constraintCheck.advisories`);
  }

  const jsNba = fromVm(Engine.rankNextBestActions(
    pyRef.candidates,
    pyRef.selfGraph,
    pyRef.syntheticEvidence,
    pyRef.syntheticBets,
    pyRef.profile,
    pyRef.buyers,
    pyRef.experiments
  ));
  assert.equal(jsNba.length, pyRef.nba.length, "rankNextBestActions length parity");
  for (let i = 0; i < jsNba.length; i += 1) {
    assert.equal(jsNba[i].id, pyRef.nba[i].id, `nba[${i}].id`);
    assertNumericEqual(jsNba[i].voiScore, pyRef.nba[i].voiScore, `nba[${i}].voiScore`);
    assertNumericEqual(jsNba[i].effortHours, pyRef.nba[i].effortHours, `nba[${i}].effortHours`);
    assert.equal(Boolean(jsNba[i].hasRunningBet), Boolean(pyRef.nba[i].hasRunningBet), `nba[${i}].hasRunningBet`);
    assert.equal(jsNba[i].actionType, pyRef.nba[i].actionType, `nba[${i}].actionType`);
  }

  const jsRepo = fromVm(Engine.buildResourceRepository(pyRef.candidates, pyRef.resourcesCatalog));
  assert.equal(jsRepo.length, pyRef.repo.length, "buildResourceRepository count parity");
  for (let i = 0; i < jsRepo.length; i += 1) {
    assert.equal(jsRepo[i].id, pyRef.repo[i].id, `repo[${i}].id`);
    assert.equal(jsRepo[i].dependentCount, pyRef.repo[i].dependentCount, `repo[${i}].dependentCount`);
    assertNumericEqual(jsRepo[i].unitCost, pyRef.repo[i].unitCost, `repo[${i}].unitCost`);
  }

  // P1-1 & 20-idea / 200-atom Scale Parity (Python meta_loader <-> Node engine.js)
  const scalePy = `
import json, sys
sys.path.insert(0, ".")
import meta_loader

meta = meta_loader.load_meta_bundle()
opp_substr = {
    "id": "opp-wb-substr",
    "name": "DevOps Capital Pipeline Monitor",
    "track": "Developer & Data Tools",
    "whatItIs": "DevOps workflow automation for capital markets engineering teams.",
    "buyer": "DevOps Directors",
    "scores": {"blackBoxPurity": 8, "gate0SpeedCost": 8, "ipPilotFit": 4, "bleedingBudget": 16, "speedToCash": 12, "channelReach": 11, "unitEcon": 8, "softwareAiMoat": 8, "volumeSafety": 4},
    "econ": {"sellPrice": 500, "landedBom": 30, "capex": 500, "targetMonthlyUnits": 10},
}
opp_exact = {
    **opp_substr,
    "id": "opp-wb-exact",
    "name": "Ops API Gateway Monitor",
    "whatItIs": "Dedicated ops team API telemetry.",
}
sg_tok = {
    "capitalCeiling": 15000, "runwayMonths": 9, "weeklyHoursAvailable": 18, "paybackHorizonDays": 45, "riskTolerance": "balanced",
    "verifiableSkills": [{"id": "s1", "name": "ops"}],
    "ownedAssets": [{"id": "a1", "name": "api"}],
    "socialAgency": [],
}
sg_empty = {
    "capitalCeiling": 15000, "runwayMonths": 9, "weeklyHoursAvailable": 18, "paybackHorizonDays": 45, "riskTolerance": "balanced",
    "verifiableSkills": [], "ownedAssets": [], "socialAgency": [],
}
assumed_5 = [
    {"id": f"ev-as-{i}", "opportunityId": "opp-wb-exact", "opportunityIds": ["opp-wb-exact"], "claim": f"Assumed claim {i}", "category": "demand", "confidence": "Assumed", "riskWeight": 5, "evidenceMode": "desk"}
    for i in range(5)
]
desk_1 = [
    {"id": "ev-desk-1", "opportunityId": "opp-wb-exact", "opportunityIds": ["opp-wb-exact"], "claim": "Desk stat", "category": "demand", "confidence": "Verified", "riskWeight": 5, "evidenceMode": "desk", "commitmentTier": "desk"}
]
cash_1 = [
    {"id": "ev-cash-1", "opportunityId": "opp-wb-exact", "opportunityIds": ["opp-wb-exact"], "claim": "Signed PO", "category": "pricing", "confidence": "Verified", "riskWeight": 5, "evidenceMode": "market", "commitmentTier": "cash"}
]

# 20-idea / 200-atom scale set
scale_opps = []
scale_atoms = []
for i in range(20):
    oid = f"opp-scale-{i:02d}"
    scale_opps.append({
        "id": oid,
        "name": f"Scale Venture {i} Telemetry",
        "track": "SaaS & Workflow" if i % 2 == 0 else "Connected Hardware & IoT",
        "oppStatus": "exploring",
        "whatItIs": "Scale parity benchmark.",
        "buyer": "Ops leads",
        "requiredWeeklyHours": 10 + (i % 6),
        "paybackDays": 20 + i,
        "econ": {"sellPrice": 600 + i * 25, "landedBom": 40 + i * 5, "capex": 800 + i * 150, "targetMonthlyUnits": 10},
        "scores": {},
    })
    for j in range(10):
        aid = f"ev-scale-{i:02d}-{j}"
        scale_atoms.append({
            "id": aid,
            "opportunityId": oid,
            "opportunityIds": [oid],
            "claim": f"Scale belief {i}-{j}",
            "category": "pricing" if j % 2 == 0 else "demand",
            "confidence": ["Unknown", "Assumed", "Verified", "Contradicted"][(i + j) % 4],
            "riskWeight": 3 + ((i + j) % 3),
            "evidenceMode": "market" if j % 2 == 0 else "desk",
            "commitmentTier": "cash" if (i + j) % 4 == 2 and j == 0 else "",
        })
scale_bets = [
    {"id": "bet-scale-run", "opportunityId": "opp-scale-00", "evidenceId": "ev-scale-00-0", "hypothesis": "Run pilot", "successMetric": ">=2", "timeBoxHours": 8, "status": "running"}
]

print(json.dumps({
    "oppSubstr": opp_substr,
    "oppExact": opp_exact,
    "sgTok": sg_tok,
    "sgEmpty": sg_empty,
    "assumed5": assumed_5,
    "desk1": desk_1,
    "cash1": cash_1,
    "mcdaSubstr": meta_loader.compute_opportunity_mcda(opp_substr, self_graph=sg_tok, evidence_atoms=[], meta=meta),
    "mcdaExact": meta_loader.compute_opportunity_mcda(opp_exact, self_graph=sg_tok, evidence_atoms=[], meta=meta),
    "mcdaNeutral": meta_loader.compute_opportunity_mcda(opp_exact, self_graph=sg_empty, evidence_atoms=[], meta=meta),
    "mcdaAssumed5": meta_loader.compute_opportunity_mcda(opp_exact, self_graph=sg_tok, evidence_atoms=assumed_5, meta=meta),
    "mcdaDesk1": meta_loader.compute_opportunity_mcda(opp_exact, self_graph=sg_tok, evidence_atoms=desk_1, meta=meta),
    "mcdaCash1": meta_loader.compute_opportunity_mcda(opp_exact, self_graph=sg_tok, evidence_atoms=cash_1, meta=meta),
    "scaleOpps": scale_opps,
    "scaleAtoms": scale_atoms,
    "scaleBets": scale_bets,
    "scaleMcda": {o["id"]: meta_loader.compute_opportunity_mcda(o, self_graph=sg_tok, evidence_atoms=scale_atoms, bets=scale_bets, meta=meta) for o in scale_opps},
    "scaleNba": meta_loader.rank_next_best_actions(scale_opps, self_graph=sg_tok, evidence_atoms=scale_atoms, bets=scale_bets, meta=meta),
}, ensure_ascii=False))
`;
  const p1 = JSON.parse(execFileSync("python3", ["-c", scalePy], { cwd: APP_DIR, encoding: "utf8", maxBuffer: 50 * 1024 * 1024 }));
  const jsSubstr = fromVm(Engine.computeOpportunityMcda(p1.oppSubstr, p1.sgTok, []));
  const jsExact = fromVm(Engine.computeOpportunityMcda(p1.oppExact, p1.sgTok, []));
  const jsNeutral = fromVm(Engine.computeOpportunityMcda(p1.oppExact, p1.sgEmpty, []));
  assert.equal(jsSubstr.personal_edge, p1.mcdaSubstr.personal_edge, "word-boundary substr personal_edge parity");
  assert.equal(jsExact.personal_edge, p1.mcdaExact.personal_edge, "word-boundary exact personal_edge parity");
  assert.ok(jsExact.personal_edge > jsSubstr.personal_edge, "Whole-word ops/api must score higher than false substring devops/capital");
  assert.equal(jsNeutral.personal_edge, p1.mcdaNeutral.personal_edge, "empty leverage baseline parity");

  const jsAssumed5 = fromVm(Engine.computeOpportunityMcda(p1.oppExact, p1.sgTok, p1.assumed5));
  const jsDesk1 = fromVm(Engine.computeOpportunityMcda(p1.oppExact, p1.sgTok, p1.desk1));
  const jsCash1 = fromVm(Engine.computeOpportunityMcda(p1.oppExact, p1.sgTok, p1.cash1));
  assert.equal(jsAssumed5.confidence, p1.mcdaAssumed5.confidence);
  assert.ok(jsAssumed5.confidence < 10, `5 Assumed atoms must stay <10% confidence, got ${jsAssumed5.confidence}`);
  assert.equal(jsDesk1.confidence, p1.mcdaDesk1.confidence);
  assert.equal(jsCash1.confidence, p1.mcdaCash1.confidence);
  assert.ok(jsCash1.confidence > jsDesk1.confidence * 2, `Cash PO (${jsCash1.confidence}%) must lift confidence >2x Desk (${jsDesk1.confidence}%)`);

  for (const so of p1.scaleOpps) {
    const jsM = fromVm(Engine.computeOpportunityMcda(so, p1.sgTok, p1.scaleAtoms, p1.scaleBets));
    const pyM = p1.scaleMcda[so.id];
    assert.equal(jsM.personal_edge, pyM.personal_edge, `${so.id}.personal_edge`);
    assert.equal(jsM.market_pull, pyM.market_pull, `${so.id}.market_pull`);
    assert.equal(jsM.confidence, pyM.confidence, `${so.id}.confidence`);
    assert.equal(jsM.effort, pyM.effort, `${so.id}.effort`);
  }
  const jsScaleNba = fromVm(Engine.rankNextBestActions(p1.scaleOpps, p1.sgTok, p1.scaleAtoms, p1.scaleBets));
  assert.equal(jsScaleNba.length, p1.scaleNba.length, "20-idea/200-atom NBA count parity");
  for (let i = 0; i < jsScaleNba.length; i += 1) {
    assert.equal(jsScaleNba[i].id, p1.scaleNba[i].id, `scaleNba[${i}].id`);
    assertNumericEqual(jsScaleNba[i].voiScore, p1.scaleNba[i].voiScore, `scaleNba[${i}].voiScore`);
    assertNumericEqual(jsScaleNba[i].effortHours, p1.scaleNba[i].effortHours, `scaleNba[${i}].effortHours`);
    assert.equal(Boolean(jsScaleNba[i].hasRunningBet), Boolean(p1.scaleNba[i].hasRunningBet), `scaleNba[${i}].hasRunningBet`);
  }

  // Capital ceiling override, proportional Stage-Gate scaling ($500 / 50,000 high-scale min step), and unified Mom-Test outreach parity
  const ssotPy = `
import json, meta_loader
meta = meta_loader.load_meta_bundle()
buyers = [
  {"id": "b1", "status": "Not Sent", "momTest": {}},
  {"id": "b2", "status": "Replied", "momTest": {"pastBehavior": True, "spendConfirmed": True, "concreteCommitment": False}},
  {"id": "b3", "status": "Pain Confirmed", "momTest": {"pastBehavior": False, "spendConfirmed": False, "concreteCommitment": False}},
  {"id": "b4", "status": "Pilot / LOI", "momTest": {}},
]
print(json.dumps({
  "ceil12k": meta_loader.compute_capital_ceiling(95, 4, 12000, meta=meta),
  "step12kUsd": meta_loader.get_capital_step_size(12000, 1000, meta=meta),
  "step100kUsd": meta_loader.get_capital_step_size(100000, 1000, meta=meta),
  "step12lHigh": meta_loader.get_capital_step_size(1200000, 100000, meta=meta),
  "tr12kUsd": [t["cap"] for t in meta_loader.scale_budget_tranches(12000, scale_divisor=1000, meta=meta)],
  "tr25kUsd": [t["cap"] for t in meta_loader.scale_budget_tranches(25000, scale_divisor=1000, meta=meta)],
  "tr100kUsd": [t["cap"] for t in meta_loader.scale_budget_tranches(100000, scale_divisor=1000, meta=meta)],
  "tr12lHigh": [t["cap"] for t in meta_loader.scale_budget_tranches(1200000, scale_divisor=100000, meta=meta)],
  "outreach": [meta_loader.classify_buyer_outreach(b, meta=meta) for b in buyers],
  "buyers": buyers,
}, ensure_ascii=False))
`;
  const ssot = JSON.parse(execFileSync("python3", ["-c", ssotPy], { cwd: APP_DIR, encoding: "utf8" }));
  assert.deepEqual(fromVm(Engine.computeCapitalCeiling(95, 4, 12000)), ssot.ceil12k, "computeCapitalCeiling 12k override parity");
  assert.equal(Engine.getCapitalStepSize(12000, 1000), ssot.step12kUsd);
  assert.equal(ssot.step12kUsd, 500, "1k-scale minimum step must be 500");
  assert.equal(Engine.getCapitalStepSize(100000, 1000), ssot.step100kUsd);
  assert.equal(ssot.step100kUsd, 2000, "$100k linear proportional step must be 2,000");
  assert.equal(Engine.getCapitalStepSize(1200000, 100000), ssot.step12lHigh);
  assert.equal(ssot.step12lHigh, 50000, "100k-scale minimum step must be 50,000");
  assert.deepEqual(fromVm(Engine.scaleBudgetTranches(12000, null, 1000)).map((t) => t.cap), ssot.tr12kUsd);
  assert.deepEqual(ssot.tr12kUsd, [500, 2000, 4000, 5500], "$12k tranches must step in $500 and sum to $12k");
  assert.deepEqual(fromVm(Engine.scaleBudgetTranches(25000, null, 1000)).map((t) => t.cap), ssot.tr25kUsd);
  assert.deepEqual(ssot.tr25kUsd, [1000, 4000, 8000, 12000], "$25k tranches must match baseline");
  assert.deepEqual(fromVm(Engine.scaleBudgetTranches(100000, null, 1000)).map((t) => t.cap), ssot.tr100kUsd);
  assert.deepEqual(ssot.tr100kUsd, [4000, 16000, 32000, 48000], "$100k tranches must scale linearly");
  assert.deepEqual(fromVm(Engine.scaleBudgetTranches(1200000, null, 100000)).map((t) => t.cap), ssot.tr12lHigh);
  assert.deepEqual(ssot.tr12lHigh, [50000, 200000, 400000, 550000], "100k-scale 1.2M tranches must step in 50,000");
  ssot.buyers.forEach((b, idx) => {
    assert.deepEqual(fromVm(Engine.classifyBuyerOutreach(b)), ssot.outreach[idx], `classifyBuyerOutreach[${idx}] parity`);
  });
  assert.equal(ssot.outreach[1].bucket, "verified", "Replied buyer with 2/3 Mom-Test proofs must classify as verified");
  assert.equal(ssot.outreach[2].isSoftCompliment, true, "Pain Confirmed with 0 proofs must flag isSoftCompliment");
  assert.equal(fromVm(Engine.getTrackEconomicsSchema("saas")).bomShort, "Infra/API");
  assert.match(fromVm(Engine.describeParametricCell("L01-A3-G1")).shortLabel, /B2B Workflow Ops/i);

  // Anti-Goal false-positive suppression parity (JS <-> Python):
  // Customer pain clause ("customers currently suffer manual ops fire drills") on a software sidecar must NOT trigger
  // "Low-margin manual labor fulfillment", while a manual labor fulfillment agency MUST trigger.
  const agPy = `
import json, meta_loader
meta = meta_loader.load_meta_bundle()
sg = {"capitalCeiling": 15000, "runwayMonths": 9, "weeklyHoursAvailable": 18, "paybackHorizonDays": 45, "antiGoals": [{"id": "ag1", "name": "Low-margin manual labor fulfillment"}]}
sidecar = {
  "id": "opp-sidecar",
  "name": "Self-Hosted Drift Sidecar",
  "track": "Developer & Data Tools",
  "whatItIs": "Automated self-hosted software sidecar for DevOps teams. Customers currently suffer manual ops fire drills during deployments.",
  "buyer": "Platform Leads",
  "econ": {"sellPrice": 600, "capex": 500, "targetMonthlyUnits": 10},
}
agency = {
  "id": "opp-agency",
  "name": "Manual Labor Fulfillment Depot",
  "track": "Services",
  "whatItIs": "Hands-on manual labor fulfillment and physical packing service.",
  "buyer": "DTC Brands",
  "econ": {"sellPrice": 600, "capex": 500, "targetMonthlyUnits": 10},
}
print(json.dumps({
  "sg": sg, "sidecar": sidecar, "agency": agency,
  "pySidecar": meta_loader.evaluate_self_graph_constraints(sidecar, self_graph=sg, meta=meta),
  "pyAgency": meta_loader.evaluate_self_graph_constraints(agency, self_graph=sg, meta=meta),
}, ensure_ascii=False))
`;
  const ag = JSON.parse(execFileSync("python3", ["-c", agPy], { cwd: APP_DIR, encoding: "utf8" }));
  const jsSidecar = fromVm(Engine.evaluateSelfGraphConstraints(ag.sidecar, ag.sg));
  const jsAgency = fromVm(Engine.evaluateSelfGraphConstraints(ag.agency, ag.sg));
  assert.deepEqual(jsSidecar.advisories, ag.pySidecar.advisories, "Anti-Goal software sidecar advisories parity");
  assert.equal(jsSidecar.advisories.length, 0, "Software sidecar mentioning customer manual ops pain must have 0 Anti-Goal advisories");
  assert.deepEqual(jsAgency.advisories, ag.pyAgency.advisories, "Anti-Goal manual labor agency advisories parity");
  assert.equal(jsAgency.advisories.length, 1, "Manual labor fulfillment agency must trigger 1 Anti-Goal advisory");

  // Resources & Ecosystem Graph parity (inferResourceDomain, classifyEntityRoleGroup, normalizeCapabilityKey, standalone retention)
  const rgPy = `
import json, meta_loader
meta = meta_loader.load_meta_bundle()
cats = ["equipment", "capital_facility", "software_api", "certification", "working_capital"]
roles = ["Vendor", "Buyer", "Client", "Supply Chain Manager", "Financial Provider", "Partner"]
caps = ["5-Axis CNC Aluminum Machining!!", "SOC2 Type II Drift Export"]
existing = [{"id": "res-standalone-1", "name": "Revolving Credit Line", "category": "capital_facility", "resourceDomain": "financial", "unitCost": 25000, "isStandalone": True}]
print(json.dumps({
  "domains": [meta_loader.infer_resource_domain(c) for c in cats],
  "roleGroups": [meta_loader.classify_entity_role_group(r, meta=meta) for r in roles],
  "capKeys": [meta_loader.normalize_capability_key(k) for k in caps],
  "repoStandalone": [r["id"] for r in meta_loader.build_resource_repository([], resources_catalog=existing)],
}))
`;
  const rgOut = JSON.parse(execFileSync("python3", ["-c", rgPy], { cwd: APP_DIR, encoding: "utf8" }));
  const cats = ["equipment", "capital_facility", "software_api", "certification", "working_capital"];
  const roles = ["Vendor", "Buyer", "Client", "Supply Chain Manager", "Financial Provider", "Partner"];
  const caps = ["5-Axis CNC Aluminum Machining!!", "SOC2 Type II Drift Export"];
  assert.deepEqual(cats.map((c) => Engine.inferResourceDomain(c)), rgOut.domains, "inferResourceDomain parity");
  assert.deepEqual(roles.map((r) => Engine.classifyEntityRoleGroup(r)), rgOut.roleGroups, "classifyEntityRoleGroup parity");
  assert.deepEqual(caps.map((k) => Engine.normalizeCapabilityKey(k)), rgOut.capKeys, "normalizeCapabilityKey parity");
  const jsStandaloneRepo = fromVm(Engine.buildResourceRepository([], [{ id: "res-standalone-1", name: "Revolving Credit Line", category: "capital_facility", resourceDomain: "financial", unitCost: 25000, isStandalone: true }]));
  assert.deepEqual(jsStandaloneRepo.map((r) => r.id), rgOut.repoStandalone, "Standalone resource retention parity");

  // Phase 2 Composable Circuits Parity (Stages, Cycles, Inferred Flows, 5+ Level Diamond DAG, Verdicts, Amortization, Sync, Swaps, 100+ Node Scale)
  const circuitPy = `
import json, sys
sys.path.insert(0, ".")
import meta_loader

meta = meta_loader.load_meta_bundle()
stage_inputs = ["discovery", "validation", "sales", "Pilot & QA", "  support ", "unknown-stage", "finance"]
stage_norm = [meta_loader.normalize_idea_stage(s, meta=meta) for s in stage_inputs]

dag_edges = [("idea-1", "idea-2"), ("idea-2", "idea-3"), ("idea-1", "idea-3")]
cycle_checks = {
    "diamond_ok": meta_loader.would_create_idea_cycle(dag_edges, ("idea-3", "idea-4")),
    "self_loop": meta_loader.would_create_idea_cycle(dag_edges, ("idea-2", "idea-2")),
    "back_2node": meta_loader.would_create_idea_cycle(dag_edges, ("idea-3", "idea-1")),
    "back_path": meta_loader.find_idea_cycle_path(dag_edges, ("idea-3", "idea-1")),
}

entities = [
    {"id": "ent-sup-fast", "name": "Fast CNC Co", "role": "Vendor", "leadTimeDays": 4, "minUnitPrice": 40},
    {"id": "ent-sup-alt", "name": "Alt Low-Cost CNC", "role": "Vendor", "leadTimeDays": 6, "minUnitPrice": 15},
    {"id": "ent-sup-slow", "name": "Slow Overseas Mold", "role": "Vendor", "leadTimeDays": 22, "minUnitPrice": 35},
    {"id": "ent-partner", "name": "Integration Partner", "role": "Partner", "leadTimeDays": 3, "minUnitPrice": 20},
    {"id": "ent-fin", "name": "Working Capital Bank", "role": "Financial Provider", "leadTimeDays": 2, "minUnitPrice": 0},
    {"id": "ent-buyer", "name": "Enterprise Buyer", "role": "Buyer", "leadTimeDays": 2, "minUnitPrice": 0},
]
resources = [
    {"id": "res-shared-cnc", "name": "Shared 5-Axis CNC Rig", "normalizedKey": "equipment:shared_5_axis_cnc_rig", "category": "equipment", "resourceDomain": "physical", "unitCost": 3000},
    {"id": "res-comp-low", "name": "COTS Sensor Module", "normalizedKey": "component:cots_sensor_module", "category": "component", "resourceDomain": "physical", "unitCost": 18},
    {"id": "res-cloud-api", "name": "Cloud Telemetry API", "normalizedKey": "software_api:cloud_telemetry_api", "category": "software_api", "resourceDomain": "digital", "unitCost": 12},
]
eq_classes = [
    {"id": "eq-spof", "name": "Single Clearinghouse", "domainKind": "provider", "switchingCost": "high", "members": [{"memberType": "entity", "memberId": "ent-sup-fast"}]},
    {"id": "eq-dual", "name": "Dual Vendor Pool", "domainKind": "provider", "switchingCost": "low", "members": [{"memberType": "entity", "memberId": "ent-sup-fast"}, {"memberType": "entity", "memberId": "ent-sup-alt"}]},
]
# 5-level + diamond DAG:
# L5: idea-l5-base -> L4: idea-l4-a & idea-l4-b -> L3: idea-l3 -> L2: idea-l2 -> L1: idea-l1-top
# Plus verdicts: idea-open-supply, idea-open-demand, idea-disconnected, idea-stalled, idea-fragile, idea-synced
cands = [
    {"id": "idea-l5-base", "name": "L5 Base", "oppStatus": "exploring", "timeToCash": "5 days", "outputCapability": "Base Feed", "outputDomain": "digital", "econ": {"sellPrice": 300, "landedBom": 20, "scrapPct": 0, "capex": 1200, "targetMonthlyUnits": 10}},
    {"id": "idea-l4-a", "name": "L4 A", "oppStatus": "exploring", "timeToCash": "5 days", "outputUnitCost": 35, "econ": {"sellPrice": 400, "landedBom": 15, "scrapPct": 0, "capex": 600, "targetMonthlyUnits": 10}, "resources": {"capexItems": [{"resourceId": "res-shared-cnc", "normalizedKey": "equipment:shared_5_axis_cnc_rig", "name": "Shared 5-Axis CNC Rig", "category": "equipment", "qty": 1, "unitCost": 3000, "lineTotal": 3000}], "bomItems": [], "workingCapitalItems": []}},
    {"id": "idea-l4-b", "name": "L4 B", "oppStatus": "exploring", "timeToCash": "5 days", "econ": {"sellPrice": 420, "landedBom": 25, "scrapPct": 0, "capex": 600, "targetMonthlyUnits": 10}, "resources": {"capexItems": [{"resourceId": "res-shared-cnc", "normalizedKey": "equipment:shared_5_axis_cnc_rig", "name": "Shared 5-Axis CNC Rig", "category": "equipment", "qty": 1, "unitCost": 3000, "lineTotal": 3000}], "bomItems": [], "workingCapitalItems": []}},
    {"id": "idea-l3", "name": "L3 Mid", "oppStatus": "exploring", "timeToCash": "7 days", "econ": {"sellPrice": 600, "landedBom": 30, "scrapPct": 0, "capex": 400, "targetMonthlyUnits": 10}},
    {"id": "idea-l2", "name": "L2 Sub", "oppStatus": "exploring", "timeToCash": "8 days", "econ": {"sellPrice": 800, "landedBom": 20, "scrapPct": 0, "capex": 200, "targetMonthlyUnits": 10}},
    {"id": "idea-l1-top", "name": "L1 Top", "oppStatus": "validating", "timeToCash": "10 days", "econ": {"sellPrice": 1200, "landedBom": 40, "scrapPct": 5, "capex": 500, "targetMonthlyUnits": 10}},
    {"id": "idea-open-supply", "name": "Open Supply", "oppStatus": "exploring", "econ": {"sellPrice": 500, "landedBom": 20, "capex": 200, "targetMonthlyUnits": 10}},
    {"id": "idea-open-demand", "name": "Open Demand", "oppStatus": "exploring", "econ": {"sellPrice": 500, "landedBom": 20, "capex": 200, "targetMonthlyUnits": 10}},
    {"id": "idea-disconnected", "name": "Disconnected Supply Flow", "oppStatus": "exploring", "econ": {"sellPrice": 500, "landedBom": 20, "capex": 200, "targetMonthlyUnits": 10}},
    {"id": "idea-disconnected-demand", "name": "Disconnected Demand Flow", "oppStatus": "exploring", "econ": {"sellPrice": 500, "landedBom": 20, "capex": 200, "targetMonthlyUnits": 10}},
    {"id": "idea-stalled", "name": "Cash Stalled Margin", "oppStatus": "exploring", "econ": {"sellPrice": 100, "landedBom": 90, "scrapPct": 5, "capex": 200, "targetMonthlyUnits": 10}},
    {"id": "idea-fragile", "name": "Closed Fragile", "oppStatus": "exploring", "econ": {"sellPrice": 800, "landedBom": 40, "scrapPct": 0, "capex": 400, "targetMonthlyUnits": 10}},
    {"id": "idea-synced", "name": "Synced Econ Idea", "oppStatus": "exploring", "econ": {"sellPrice": 900, "landedBom": 140, "scrapPct": 0, "capex": 1200, "lastSyncedCircuitCapex": 1200, "lastSyncedPreSyncCapex": 500, "lastSyncedCircuitDirectBom": 140, "lastSyncedPreSyncBom": 40, "targetMonthlyUnits": 10}, "resources": {"capexItems": [{"name": "Bench Rig", "category": "equipment", "qty": 1, "unitCost": 500, "lineTotal": 500}], "bomItems": [{"name": "Cloud Base", "category": "component", "qty": 1, "unitCost": 40, "lineTotal": 40}], "workingCapitalItems": []}},
]
sas = [
    {"id": "sa-l5-1", "ideaId": "idea-l5-base", "stage": "sourcing", "assigneeType": "entity", "assigneeId": "ent-sup-fast", "sequenceStep": 1},
    {"id": "sa-l5-2", "ideaId": "idea-l5-base", "stage": "distribution", "assigneeType": "entity", "assigneeId": "ent-buyer", "sequenceStep": 2},
    {"id": "sa-l4a-1", "ideaId": "idea-l4-a", "stage": "build", "assigneeType": "idea", "assigneeId": "idea-l5-base", "sequenceStep": 1},
    {"id": "sa-l4a-2", "ideaId": "idea-l4-a", "stage": "distribution", "assigneeType": "entity", "assigneeId": "ent-buyer", "sequenceStep": 2},
    {"id": "sa-l4b-1", "ideaId": "idea-l4-b", "stage": "build", "assigneeType": "idea", "assigneeId": "idea-l5-base", "sequenceStep": 1},
    {"id": "sa-l4b-2", "ideaId": "idea-l4-b", "stage": "distribution", "assigneeType": "entity", "assigneeId": "ent-buyer", "sequenceStep": 2},
    {"id": "sa-l3-1", "ideaId": "idea-l3", "stage": "sourcing", "assigneeType": "idea", "assigneeId": "idea-l4-a", "sequenceStep": 1},
    {"id": "sa-l3-2", "ideaId": "idea-l3", "stage": "build", "assigneeType": "idea", "assigneeId": "idea-l4-b", "sequenceStep": 2},
    {"id": "sa-l3-3", "ideaId": "idea-l3", "stage": "distribution", "assigneeType": "entity", "assigneeId": "ent-buyer", "sequenceStep": 3},
    {"id": "sa-l2-1", "ideaId": "idea-l2", "stage": "build", "assigneeType": "idea", "assigneeId": "idea-l3", "sequenceStep": 1},
    {"id": "sa-l2-2", "ideaId": "idea-l2", "stage": "distribution", "assigneeType": "entity", "assigneeId": "ent-buyer", "sequenceStep": 2},
    {"id": "sa-l1-1", "ideaId": "idea-l1-top", "stage": "sourcing", "assigneeType": "entity", "assigneeId": "ent-sup-fast", "equivalenceClassId": "eq-dual", "sequenceStep": 1},
    {"id": "sa-l1-1b", "ideaId": "idea-l1-top", "stage": "pilot", "assigneeType": "entity", "assigneeId": "ent-sup-fast", "sequenceStep": 2},
    {"id": "sa-l1-2", "ideaId": "idea-l1-top", "stage": "build", "assigneeType": "idea", "assigneeId": "idea-l2", "sequenceStep": 3},
    {"id": "sa-l1-3", "ideaId": "idea-l1-top", "stage": "distribution", "assigneeType": "entity", "assigneeId": "ent-buyer", "sequenceStep": 4},
    {"id": "sa-inf-mix-1", "ideaId": "idea-l4-a", "stage": "sourcing", "assigneeType": "resource", "assigneeId": "res-cloud-api", "sequenceStep": 0},
    {"id": "sa-os-1", "ideaId": "idea-open-supply", "stage": "distribution", "assigneeType": "entity", "assigneeId": "ent-buyer", "sequenceStep": 1},
    {"id": "sa-od-1", "ideaId": "idea-open-demand", "stage": "sourcing", "assigneeType": "entity", "assigneeId": "ent-sup-fast", "sequenceStep": 1},
    {"id": "sa-od-2", "ideaId": "idea-open-demand", "stage": "finance", "assigneeType": "entity", "assigneeId": "ent-fin", "sequenceStep": 2},
    {"id": "sa-dis-1", "ideaId": "idea-disconnected", "stage": "sourcing", "assigneeType": "entity", "assigneeId": "ent-sup-fast", "sequenceStep": 1},
    {"id": "sa-dis-2", "ideaId": "idea-disconnected", "stage": "distribution", "assigneeType": "entity", "assigneeId": "ent-buyer", "sequenceStep": 2},
    {"id": "sa-disd-1", "ideaId": "idea-disconnected-demand", "stage": "sourcing", "assigneeType": "entity", "assigneeId": "ent-sup-fast", "sequenceStep": 1},
    {"id": "sa-disd-2", "ideaId": "idea-disconnected-demand", "stage": "distribution", "assigneeType": "entity", "assigneeId": "ent-buyer", "sequenceStep": 2},
    {"id": "sa-st-1", "ideaId": "idea-stalled", "stage": "sourcing", "assigneeType": "entity", "assigneeId": "ent-sup-fast", "sequenceStep": 1},
    {"id": "sa-st-2", "ideaId": "idea-stalled", "stage": "distribution", "assigneeType": "entity", "assigneeId": "ent-buyer", "sequenceStep": 2},
    {"id": "sa-fr-1", "ideaId": "idea-fragile", "stage": "sourcing", "assigneeType": "entity", "assigneeId": "ent-sup-fast", "equivalenceClassId": "eq-spof", "sequenceStep": 1},
    {"id": "sa-fr-2", "ideaId": "idea-fragile", "stage": "distribution", "assigneeType": "entity", "assigneeId": "ent-buyer", "sequenceStep": 2},
    {"id": "sa-sy-1", "ideaId": "idea-synced", "stage": "sourcing", "assigneeType": "entity", "assigneeId": "ent-sup-fast", "sequenceStep": 1},
    {"id": "sa-sy-2", "ideaId": "idea-synced", "stage": "distribution", "assigneeType": "entity", "assigneeId": "ent-buyer", "sequenceStep": 2},
]
flows = [
    {"id": "cf-dis-1", "ideaId": "idea-disconnected", "fromNodeType": "entity", "fromNodeId": "ent-sup-fast", "toNodeType": "resource", "toNodeId": "res-comp-low", "flowType": "material", "stage": "sourcing", "unitValueUsd": 10, "latencyDays": 2},
    {"id": "cf-dis-2", "ideaId": "idea-disconnected", "fromNodeType": "entity", "fromNodeId": "ent-buyer", "toNodeType": "idea", "toNodeId": "idea-disconnected", "flowType": "revenue", "stage": "distribution", "unitValueUsd": 500, "latencyDays": 1},
    {"id": "cf-disd-1", "ideaId": "idea-disconnected-demand", "fromNodeType": "entity", "fromNodeId": "ent-sup-fast", "toNodeType": "idea", "toNodeId": "idea-disconnected-demand", "flowType": "material", "stage": "sourcing", "unitValueUsd": 10, "latencyDays": 2},
    {"id": "cf-sy-1", "ideaId": "idea-synced", "fromNodeType": "entity", "fromNodeId": "ent-sup-fast", "toNodeType": "idea", "toNodeId": "idea-synced", "flowType": "material", "stage": "sourcing", "unitValueUsd": 100, "latencyDays": 3},
    {"id": "cf-sy-2", "ideaId": "idea-synced", "fromNodeType": "entity", "fromNodeId": "ent-sup-fast", "toNodeType": "idea", "toNodeId": "idea-synced", "flowType": "capital", "stage": "finance", "unitValueUsd": 700, "latencyDays": 1},
    {"id": "cf-sy-3", "ideaId": "idea-synced", "fromNodeType": "entity", "fromNodeId": "ent-buyer", "toNodeType": "idea", "toNodeId": "idea-synced", "flowType": "revenue", "stage": "distribution", "unitValueUsd": 900, "latencyDays": 1},
]
sg = {"capitalCeiling": 25000, "paybackHorizonDays": 60, "weeklyHoursAvailable": 20, "runwayMonths": 9}
profile = meta_loader.get_default_profile(meta)
ctx = {
    "candidates": cands,
    "entities": entities,
    "resources": resources,
    "equivalenceClasses": eq_classes,
    "stageAssignments": sas,
    "circuitFlows": flows,
    "selfGraph": sg,
    "profile": profile,
    "meta": meta,
}
inferred_od = meta_loader.infer_sequential_fallback_flows(
    "idea-open-demand",
    sas,
    {e["id"]: e for e in entities},
    {r["id"]: r for r in resources},
    {c["id"]: c for c in cands},
    meta=meta,
)
inferred_l4a = meta_loader.infer_sequential_fallback_flows(
    "idea-l4-a",
    sas,
    {e["id"]: e for e in entities},
    {r["id"]: r for r in resources},
    {c["id"]: c for c in cands},
    meta=meta,
)
all_evals = meta_loader.evaluate_all_circuits(ctx)
synced_bd = meta_loader.compute_expense_breakdown(cands[-1], profile=profile, meta=meta)
synced_coh = meta_loader.audit_score_coherence(cands[-1], profile=profile, meta=meta)

swap_single = meta_loader.simulate_circuit_swap("sa-l1-1", "ent-sup-alt", "entity", "single", ctx)
swap_idea = meta_loader.simulate_circuit_swap("sa-l1-1", "ent-sup-alt", "entity", "idea", ctx)
swap_ws = meta_loader.simulate_circuit_swap("sa-l1-1", "ent-sup-alt", "entity", "workspace", ctx)
swap_bvb = meta_loader.simulate_circuit_swap("sa-fr-1", "idea-l5-base", "idea", "single", ctx)
swap_cycle = meta_loader.simulate_circuit_swap("sa-l5-1", "idea-l1-top", "idea", "single", ctx)

# 100+ node dense graph/circuit scale stress (30 ideas + 40 entities + 35 resources = 105 nodes, 120+ flows)
dense_cands = [
    {"id": f"d-idea-{i:02d}", "name": f"Dense Idea {i}", "oppStatus": "exploring", "timeToCash": "20 days", "econ": {"sellPrice": 700 + i * 10, "landedBom": 30 + i, "scrapPct": 2, "capex": 800 + i * 50, "targetMonthlyUnits": 10}}
    for i in range(30)
]
dense_ents = [
    {"id": f"d-ent-{i:02d}", "name": f"Dense Ent {i}", "role": "Buyer" if i % 4 == 0 else "Vendor", "leadTimeDays": 2 + (i % 7), "minUnitPrice": 10 + i}
    for i in range(40)
]
dense_ress = [
    {"id": f"d-res-{i:02d}", "name": f"Dense Res {i}", "category": "equipment" if i % 3 == 0 else "component", "resourceDomain": "physical", "unitCost": 100 + i * 10}
    for i in range(35)
]
dense_sas = []
dense_flows = []
for i in range(30):
    iid = f"d-idea-{i:02d}"
    sup_e = f"d-ent-{(i * 4 + 1) % 40:02d}"
    buy_e = f"d-ent-{(i * 4) % 40:02d}"
    res_i = f"d-res-{i % 35:02d}"
    dense_sas.append({"id": f"dsa-{i}-1", "ideaId": iid, "stage": "sourcing", "assigneeType": "entity", "assigneeId": sup_e, "sequenceStep": 1})
    dense_sas.append({"id": f"dsa-{i}-2", "ideaId": iid, "stage": "build", "assigneeType": "resource", "assigneeId": res_i, "sequenceStep": 2})
    dense_sas.append({"id": f"dsa-{i}-3", "ideaId": iid, "stage": "distribution", "assigneeType": "entity", "assigneeId": buy_e, "sequenceStep": 3})
    if i > 0 and i % 3 == 0:
        sub_i = f"d-idea-{i - 1:02d}"
        dense_sas.append({"id": f"dsa-{i}-sub", "ideaId": iid, "stage": "prototype", "assigneeType": "idea", "assigneeId": sub_i, "sequenceStep": 0})
        dense_flows.append({"id": f"dcf-{i}-sub", "ideaId": iid, "fromNodeType": "idea", "fromNodeId": sub_i, "toNodeType": "idea", "toNodeId": iid, "flowType": "data", "stage": "prototype", "unitValueUsd": 15, "latencyDays": 1})
    dense_flows.append({"id": f"dcf-{i}-1", "ideaId": iid, "fromNodeType": "entity", "fromNodeId": sup_e, "toNodeType": "resource", "toNodeId": res_i, "flowType": "material", "stage": "sourcing", "unitValueUsd": 12, "latencyDays": 2})
    dense_flows.append({"id": f"dcf-{i}-2", "ideaId": iid, "fromNodeType": "resource", "fromNodeId": res_i, "toNodeType": "idea", "toNodeId": iid, "flowType": "material", "stage": "build", "unitValueUsd": 20, "latencyDays": 2})
    dense_flows.append({"id": f"dcf-{i}-3", "ideaId": iid, "fromNodeType": "entity", "fromNodeId": buy_e, "toNodeType": "idea", "toNodeId": iid, "flowType": "revenue", "stage": "distribution", "unitValueUsd": 700 + i * 10, "latencyDays": 1})

dense_ctx = {
    "candidates": dense_cands,
    "entities": dense_ents,
    "resources": dense_ress,
    "equivalenceClasses": [],
    "stageAssignments": dense_sas,
    "circuitFlows": dense_flows,
    "selfGraph": sg,
    "profile": profile,
    "meta": meta,
}
dense_evals = meta_loader.evaluate_all_circuits(dense_ctx)

print(json.dumps({
    "stageInputs": stage_inputs,
    "stageNorm": stage_norm,
    "dagEdges": dag_edges,
    "cycleChecks": cycle_checks,
    "ctx": ctx,
    "inferredOd": inferred_od,
    "inferredL4a": inferred_l4a,
    "allEvals": all_evals,
    "syncedBd": synced_bd,
    "syncedCoh": synced_coh,
    "swapSingle": swap_single,
    "swapIdea": swap_idea,
    "swapWs": swap_ws,
    "swapBvb": swap_bvb,
    "swapCycle": swap_cycle,
    "denseCtx": dense_ctx,
    "denseEvals": dense_evals,
}, ensure_ascii=False))
`;
  const cp = JSON.parse(execFileSync("python3", ["-c", circuitPy], { cwd: APP_DIR, encoding: "utf8", maxBuffer: 50 * 1024 * 1024 }));
  assert.deepEqual(cp.stageInputs.map((s) => Engine.normalizeIdeaStage(s)), cp.stageNorm, "normalizeIdeaStage parity");
  assert.equal(Engine.wouldCreateIdeaCycle(cp.dagEdges, ["idea-3", "idea-4"]), cp.cycleChecks.diamond_ok);
  assert.equal(cp.cycleChecks.diamond_ok, false, "Diamond DAG extension must be allowed");
  assert.equal(Engine.wouldCreateIdeaCycle(cp.dagEdges, ["idea-2", "idea-2"]), cp.cycleChecks.self_loop);
  assert.equal(cp.cycleChecks.self_loop, true, "Self-loop must be rejected");
  assert.equal(Engine.wouldCreateIdeaCycle(cp.dagEdges, ["idea-3", "idea-1"]), cp.cycleChecks.back_2node);
  assert.equal(cp.cycleChecks.back_2node, true, "3-node cycle must be rejected");
  assert.deepEqual(fromVm(Engine.findIdeaCyclePath(cp.dagEdges, ["idea-3", "idea-1"])), cp.cycleChecks.back_path);

  const jsEntMapObj = Object.fromEntries(cp.ctx.entities.map((e) => [e.id, e]));
  const jsResMapObj = Object.fromEntries(cp.ctx.resources.map((r) => [r.id, r]));
  const jsCandMapObj = Object.fromEntries(cp.ctx.candidates.map((c) => [c.id, c]));
  const jsInfOd = fromVm(Engine.inferSequentialFallbackFlows("idea-open-demand", cp.ctx.stageAssignments, jsEntMapObj, jsResMapObj, jsCandMapObj));
  assert.deepEqual(jsInfOd, cp.inferredOd, "inferSequentialFallbackFlows plain-object parity");

  // Cross-realm vm Map instances must resolve identically via _mapLookup (latencyDays, data flow, revenue flow)
  const jsEntMapCrossRealm = new Map(cp.ctx.entities.map((e) => [e.id, e]));
  const jsResMapCrossRealm = new Map(cp.ctx.resources.map((r) => [r.id, r]));
  const jsCandMapCrossRealm = new Map(cp.ctx.candidates.map((c) => [c.id, c]));
  const jsInfOdCross = fromVm(Engine.inferSequentialFallbackFlows("idea-open-demand", cp.ctx.stageAssignments, jsEntMapCrossRealm, jsResMapCrossRealm, jsCandMapCrossRealm));
  assert.deepEqual(jsInfOdCross, cp.inferredOd, "inferSequentialFallbackFlows cross-realm Map latencyDays parity");
  const jsInfL4aCross = fromVm(Engine.inferSequentialFallbackFlows("idea-l4-a", cp.ctx.stageAssignments, jsEntMapCrossRealm, jsResMapCrossRealm, jsCandMapCrossRealm));
  assert.deepEqual(jsInfL4aCross, cp.inferredL4a, "inferSequentialFallbackFlows cross-realm Map data+revenue flow parity");
  assert.ok(jsInfL4aCross.some((f) => f.flowType === "data"), "Cross-realm Map must preserve digital resource/idea 'data' flowType");
  assert.ok(jsInfL4aCross.some((f) => f.flowType === "revenue"), "Cross-realm Map must preserve closing 'revenue' flowType");

  const jsAllEvals = fromVm(Engine.evaluateAllCircuits(cp.ctx));
  assert.deepEqual(jsAllEvals, cp.allEvals, "evaluateAllCircuits deep DAG + 5 verdicts + shared CapEx + sync parity (maxDiff: 0)");
  assert.equal(jsAllEvals["idea-l1-top"].verdict, "CLOSED_PROFITABLE");
  assert.equal(jsAllEvals["idea-fragile"].verdict, "CLOSED_FRAGILE");
  assert.equal(jsAllEvals["idea-open-supply"].verdict, "OPEN_NO_SUPPLY");
  assert.equal(jsAllEvals["idea-open-demand"].verdict, "OPEN_NO_DEMAND");
  assert.equal(jsAllEvals["idea-disconnected"].verdict, "OPEN_NO_SUPPLY");
  assert.equal(jsAllEvals["idea-disconnected-demand"].verdict, "OPEN_NO_DEMAND");
  assert.equal(jsAllEvals["idea-stalled"].verdict, "CASH_STALLED");
  assert.ok(jsAllEvals["idea-l4-a"].amortizedCapexSavings === 1500 && jsAllEvals["idea-l4-b"].amortizedCapexSavings === 1500, "Shared CapEx must split 50/50 across 2 active ideas");

  const syncedCand = cp.ctx.candidates[cp.ctx.candidates.length - 1];
  const jsSyncedBd = fromVm(Engine.computeExpenseBreakdown(syncedCand, cp.ctx.profile));
  assert.equal(jsSyncedBd.reconciliation.status, cp.syncedBd.reconciliation.status, "Synced idea reconciliation status parity");
  assert.equal(jsSyncedBd.reconciliation.status, "RECONCILED", "Synced idea must NOT emit false DELTA_WARN");
  const jsSyncedCoh = fromVm(Engine.auditScoreCoherence(syncedCand, cp.ctx.profile));
  assert.deepEqual(jsSyncedCoh, cp.syncedCoh, "Synced idea coherenceWarnings parity");
  assert.ok(!jsSyncedCoh.some((w) => w.code === "COHERENCE_RESOURCE_ECON_DELTA"), "Synced idea must have zero COHERENCE_RESOURCE_ECON_DELTA warning");

  assert.deepEqual(fromVm(Engine.simulateCircuitSwap("sa-l1-1", "ent-sup-alt", "entity", "single", cp.ctx)), cp.swapSingle, "simulateCircuitSwap single parity");
  assert.deepEqual(fromVm(Engine.simulateCircuitSwap("sa-l1-1", "ent-sup-alt", "entity", "idea", cp.ctx)), cp.swapIdea, "simulateCircuitSwap idea parity");
  assert.deepEqual(cp.swapIdea.affectedAssignmentIds, ["sa-l1-1", "sa-l1-1b"], "idea scope must include both ent-sup-fast slots on idea-l1-top");
  assert.deepEqual(fromVm(Engine.simulateCircuitSwap("sa-l1-1", "ent-sup-alt", "entity", "workspace", cp.ctx)), cp.swapWs, "simulateCircuitSwap workspace parity");
  assert.deepEqual(fromVm(Engine.simulateCircuitSwap("sa-fr-1", "idea-l5-base", "idea", "single", cp.ctx)), cp.swapBvb, "simulateCircuitSwap Build-vs.-Buy parity");
  assert.deepEqual(fromVm(Engine.simulateCircuitSwap("sa-l5-1", "idea-l1-top", "idea", "single", cp.ctx)), cp.swapCycle, "simulateCircuitSwap cycle rejection parity");
  assert.equal(cp.swapCycle.wouldCreateCycle, true);

  const jsDenseEvals = fromVm(Engine.evaluateAllCircuits(cp.denseCtx));
  assert.deepEqual(jsDenseEvals, cp.denseEvals, "105-node dense circuit scale parity (maxDiff: 0)");
  const CircuitGraph = require(path.join(APP_DIR, "circuit_graph.js"));
  const denseModel = CircuitGraph.buildCanvasModel({ state: cp.denseCtx, meta }, {}, { mode: "circuit" });
  assert.ok(denseModel.nodes.length >= 105 && denseModel.edges.length >= 90, `Dense canvas model must build >=105 nodes and >=90 edges, got ${denseModel.nodes.length} nodes, ${denseModel.edges.length} edges`);

  // Phase 3 Parity: Reverse-Circuit Synthesizer (P1) & Cash-Conversion Cycle Simulator (P2)
  const phase3Py = `
import json, sys
sys.path.insert(0, ".")
import meta_loader

meta = meta_loader.load_meta_bundle()
tok_samples = [
    "5-Axis CNC Aluminum Machining & Anodizing for Medical Enclosures!!",
    "The a an and or for with of in to on by per from into via is as X",
    "",
]
tok_out = [meta_loader._tokenize_circuit_text(t) for t in tok_samples]

pair_cases = [
    (
        {"unitType": "resource", "name": "5-Axis CNC Mill", "category": "equipment", "resourceDomain": "physical", "unitCost": 120, "isStandalone": True, "tags": ["salvaged_from:idea-old"], "leadTimeDays": 3},
        {"unitType": "entity", "name": "MedTech OEM", "needName": "CNC Aluminum Machining Enclosures", "category": "equipment", "resourceDomain": "physical", "budgetSignal": 450},
    ),
    (
        {"unitType": "entity", "name": "Slow Overpriced Lab", "category": "certification", "resourceDomain": "operational", "unitCost": 900, "leadTimeDays": 25, "trustScore": 55},
        {"unitType": "entity", "name": "Seed Buyer", "needName": "CNC Machining", "category": "equipment", "resourceDomain": "physical", "budgetSignal": 400},
    ),
    (
        {"unitType": "entity", "name": "Zero Budget Test", "category": "software_api", "resourceDomain": "digital", "unitCost": 50},
        {"unitType": "entity", "name": "Unknown Budget Buyer", "needName": "Software API Telemetry", "category": "software_api", "resourceDomain": "digital", "budgetSignal": 0},
    ),
]
pair_scores = [meta_loader.score_reverse_circuit_match(s, d, None, meta) for s, d in pair_cases]

# Reverse-Circuit Synthesis Context (all 5 pools + active exclusion + killed non-exclusion + 50x30 scale)
rc_cands = [
    {"id": "idea-active-1", "name": "Active Wired Idea", "oppStatus": "active", "econ": {"sellPrice": 500, "landedBom": 50}},
    {"id": "idea-killed-1", "name": "Killed Idea", "oppStatus": "killed", "econ": {"sellPrice": 500, "landedBom": 50}},
    {"id": "idea-sub-1", "name": "Sub Telemetry Pipeline", "oppStatus": "exploring", "outputCapability": "CNC Enclosure Telemetry QA Stream", "outputDomain": "digital", "outputUnitCost": 25, "econ": {"sellPrice": 200, "landedBom": 20}},
]
rc_ents = [
    {
        "id": "ent-prov-unused", "name": "Precision Anodizing Shop", "role": "Vendor", "corridor": "US-West",
        "leadTimeDays": 5, "minUnitPrice": 40, "scores": {"priceValue": 5, "reliability": 4, "responsiveness": 4, "moqFlex": 4, "proximitySafety": 4},
        "capabilities": [{"id": "cap-anodize", "direction": "provides", "name": "CNC Aluminum Enclosure Machining & Anodizing", "category": "service_capability", "resourceDomain": "physical", "leadTimeDays": 5}],
    },
    {
        "id": "ent-prov-active", "name": "Already Wired Vendor", "role": "Vendor",
        "capabilities": [{"id": "cap-wired", "direction": "provides", "name": "CNC Aluminum Enclosure Machining", "category": "service_capability", "resourceDomain": "physical"}],
    },
    {
        "id": "ent-buyer-open", "name": "Robotics OEM Buyer", "role": "Buyer", "corridor": "US-West",
        "needs": [{"id": "need-enc", "direction": "needs", "name": "CNC Aluminum Enclosure Machining & Telemetry QA", "category": "equipment", "resourceDomain": "physical", "budgetSignal": 420}],
    },
    {
        "id": "ent-buyer-fallback", "name": "Fallback Req Buyer", "role": "Customer",
        "productOrReq": "Precision CNC Aluminum Enclosure", "budgetSignal": 350,
    },
    {
        "id": "ent-fin-west", "name": "US-West Hardware Credit Fund", "role": "Financial Provider", "corridor": "US-West",
        "productOrReq": "Working capital for CNC hardware", "scores": {"priceValue": 4, "reliability": 5, "responsiveness": 4, "moqFlex": 4, "proximitySafety": 4},
    },
]
rc_ress = [
    {"id": "res-bench-cnc", "name": "Bench 5-Axis CNC Mill Enclosure Rig", "category": "equipment", "resourceDomain": "physical", "unitCost": 3500, "isStandalone": True, "tags": ["salvaged_from:idea-killed-1"]},
]
rc_sas = [
    {"id": "sa-ex-1", "ideaId": "idea-active-1", "stage": "sourcing", "assigneeType": "entity", "assigneeId": "ent-prov-active", "status": "active"},
    {"id": "sa-ex-2", "ideaId": "idea-active-1", "stage": "distribution", "assigneeType": "entity", "assigneeId": "ent-buyer-open", "status": "active"},
    {"id": "sa-k-1", "ideaId": "idea-killed-1", "stage": "sourcing", "assigneeType": "entity", "assigneeId": "ent-prov-unused", "status": "salvaged"},
    {"id": "sa-k-2", "ideaId": "idea-killed-1", "stage": "distribution", "assigneeType": "entity", "assigneeId": "ent-buyer-open", "status": "salvaged"},
]
rc_ctx = {"candidates": rc_cands, "entities": rc_ents, "resources": rc_ress, "stageAssignments": rc_sas, "circuitFlows": [], "meta": meta}
rc_blueprints_all = meta_loader.synthesize_reverse_circuits_pure(rc_ctx, {"limit": 20, "minScore": 20}, meta)
rc_blueprints_bench = meta_loader.synthesize_reverse_circuits_pure(rc_ctx, {"limit": 20, "includeBenchOnly": True, "minScore": 20}, meta)

# 50 bench capabilities x 30 buyer needs scale parity
scale_rc_ents = [
    {"id": f"s-prov-{i:02d}", "name": f"Scale Supplier {i}", "role": "Vendor", "leadTimeDays": 4 + (i % 7), "capabilities": [{"id": f"sc-{i:02d}", "direction": "provides", "name": f"Precision CNC Module Group {i % 5} Calibration", "category": "service_capability", "resourceDomain": "physical"}]}
    for i in range(25)
] + [
    {"id": f"s-buy-{j:02d}", "name": f"Scale Buyer {j}", "role": "Buyer", "needs": [{"id": f"sn-{j:02d}", "direction": "needs", "name": f"Precision CNC Module Group {j % 5} Enclosure", "category": "equipment", "resourceDomain": "physical", "budgetSignal": 500 + j * 10}]}
    for j in range(30)
]
scale_rc_ress = [
    {"id": f"s-res-{i:02d}", "name": f"Bench Rig Group {i % 5} CNC Tool", "category": "equipment", "resourceDomain": "physical", "unitCost": 1000 + i * 50, "isStandalone": True}
    for i in range(25)
]
scale_rc_ctx = {"candidates": [], "entities": scale_rc_ents, "resources": scale_rc_ress, "stageAssignments": [], "circuitFlows": [], "meta": meta}
scale_rc_out = meta_loader.synthesize_reverse_circuits_pure(scale_rc_ctx, {"limit": 15, "minScore": 25}, meta)

# P2: Cash-Conversion Cycle Extreme Edge Cases
ccc_sg = {"capitalCeiling": 15000, "paybackHorizonDays": 60}
ccc_idea_base = {
    "id": "idea-ccc-1",
    "name": "Net-120 Hardware Concept",
    "timeToCash": "15 days",
    "econ": {"sellPrice": 1000, "landedBom": 400, "outsourcedMfg": 0, "pkgShip": 0, "scrapPct": 0, "capex": 4000, "targetMonthlyUnits": 10},
}
ccc_ents = [
    {"id": "e-sup-1", "name": "Upfront Mfg", "role": "Vendor", "leadTimeDays": 5},
    {"id": "e-sup-2", "name": "Fulfillment 3PL", "role": "Supply Chain Manager", "leadTimeDays": 2},
    {"id": "e-buy-1", "name": "Slow Enterprise", "role": "Buyer", "leadTimeDays": 1},
    {"id": "e-fin-1", "name": "PO Credit Bank", "role": "Financial Provider", "metadata": {"creditLimitUsd": 10000, "aprPct": 9.0}},
]
ccc_flows_stalled = [
    {"id": "cf-1", "ideaId": "idea-ccc-1", "fromNodeType": "entity", "fromNodeId": "e-sup-1", "toNodeType": "idea", "toNodeId": "idea-ccc-1", "flowType": "material", "stage": "sourcing", "unitValueUsd": 400, "latencyDays": 5, "paymentTermsDays": 0, "upfrontDepositPct": 100},
    {"id": "cf-2", "ideaId": "idea-ccc-1", "fromNodeType": "entity", "fromNodeId": "e-buy-1", "toNodeType": "idea", "toNodeId": "idea-ccc-1", "flowType": "revenue", "stage": "distribution", "unitValueUsd": 1000, "latencyDays": 1, "paymentTermsDays": 120, "upfrontDepositPct": 0, "billingCadence": "monthly"},
]
ccc_ctx_stalled = {"candidates": [ccc_idea_base], "entities": ccc_ents, "resources": [], "stageAssignments": [], "circuitFlows": ccc_flows_stalled, "selfGraph": ccc_sg, "meta": meta}

ccc_stalled = meta_loader.simulate_cash_conversion_cycle(ccc_idea_base, ccc_ctx_stalled, None, meta)
ccc_flipped = meta_loader.simulate_cash_conversion_cycle(ccc_idea_base, ccc_ctx_stalled, {"buyerDepositPct": 60, "supplierTermsDays": 60, "creditLineUsd": 20000, "creditAprPct": 8.0}, meta)
ccc_annual = meta_loader.simulate_cash_conversion_cycle(ccc_idea_base, ccc_ctx_stalled, {"buyerDepositPct": 50, "billingCadenceOverride": "annual"}, meta)
ccc_zero_units = meta_loader.simulate_cash_conversion_cycle(ccc_idea_base, ccc_ctx_stalled, {"monthlyUnitsOverride": 0}, meta)
ccc_zero_price = meta_loader.simulate_cash_conversion_cycle({**ccc_idea_base, "econ": {**ccc_idea_base["econ"], "sellPrice": 0}}, ccc_ctx_stalled, None, meta)

# Staggered multi-stage supplier payments + linked capital facility (zero magic APR vs explicit APR)
ccc_flows_staggered = [
    {"id": "cf-st-1", "ideaId": "idea-ccc-1", "fromNodeType": "entity", "fromNodeId": "e-sup-1", "toNodeType": "idea", "toNodeId": "idea-ccc-1", "flowType": "material", "stage": "sourcing", "unitValueUsd": 300, "latencyDays": 4, "paymentTermsDays": 30, "upfrontDepositPct": 20},
    {"id": "cf-st-2", "ideaId": "idea-ccc-1", "fromNodeType": "entity", "fromNodeId": "e-sup-2", "toNodeType": "idea", "toNodeId": "idea-ccc-1", "flowType": "agency", "stage": "fulfillment", "unitValueUsd": 100, "latencyDays": 2, "paymentTermsDays": 0, "upfrontDepositPct": 100},
    {"id": "cf-st-3", "ideaId": "idea-ccc-1", "fromNodeType": "entity", "fromNodeId": "e-buy-1", "toNodeType": "idea", "toNodeId": "idea-ccc-1", "flowType": "revenue", "stage": "distribution", "unitValueUsd": 1000, "latencyDays": 1, "paymentTermsDays": 15, "upfrontDepositPct": 50, "billingCadence": "monthly"},
]
ccc_ctx_staggered = {"candidates": [ccc_idea_base], "entities": ccc_ents, "resources": [], "stageAssignments": [], "circuitFlows": ccc_flows_staggered, "selfGraph": ccc_sg, "meta": meta}
ccc_staggered = meta_loader.simulate_cash_conversion_cycle(ccc_idea_base, ccc_ctx_staggered, None, meta)

ccc_ctx_with_fin = {
    **ccc_ctx_staggered,
    "stageAssignments": [
        {"id": "sa-fin-1", "ideaId": "idea-ccc-1", "stage": "finance", "assigneeType": "entity", "assigneeId": "e-fin-1", "status": "active"},
    ],
}
ccc_with_fin = meta_loader.simulate_cash_conversion_cycle(ccc_idea_base, ccc_ctx_with_fin, None, meta)

print(json.dumps({
    "tokSamples": tok_samples,
    "tokOut": tok_out,
    "pairCases": pair_cases,
    "pairScores": pair_scores,
    "rcCtx": rc_ctx,
    "rcBlueprintsAll": rc_blueprints_all,
    "rcBlueprintsBench": rc_blueprints_bench,
    "scaleRcCtx": scale_rc_ctx,
    "scaleRcOut": scale_rc_out,
    "cccIdeaBase": ccc_idea_base,
    "cccCtxStalled": ccc_ctx_stalled,
    "cccStalled": ccc_stalled,
    "cccFlipped": ccc_flipped,
    "cccAnnual": ccc_annual,
    "cccZeroUnits": ccc_zero_units,
    "cccZeroPrice": ccc_zero_price,
    "cccCtxStaggered": ccc_ctx_staggered,
    "cccStaggered": ccc_staggered,
    "cccCtxWithFin": ccc_ctx_with_fin,
    "cccWithFin": ccc_with_fin,
}, ensure_ascii=False))
`;
  const p3 = JSON.parse(execFileSync("python3", ["-c", phase3Py], { cwd: APP_DIR, encoding: "utf8", maxBuffer: 50 * 1024 * 1024 }));

  // P1 Tokenization parity
  assert.deepEqual(p3.tokSamples.map((t) => fromVm(Engine.tokenizeCircuitText(t))), p3.tokOut, "tokenizeCircuitText parity");

  // P1 Pair Scoring parity
  p3.pairCases.forEach(([s, d], idx) => {
    assert.deepEqual(fromVm(Engine.scoreReverseCircuitMatch(s, d)), p3.pairScores[idx], `scoreReverseCircuitMatch[${idx}] parity`);
  });

  // P1 Reverse-Circuit Synthesis parity
  const jsRcAll = fromVm(Engine.synthesizeReverseCircuitsPure(p3.rcCtx, { limit: 20, minScore: 20 }));
  assert.deepEqual(jsRcAll, p3.rcBlueprintsAll, "synthesizeReverseCircuitsPure all parity (maxDiff: 0)");
  assert.ok(jsRcAll.length >= 2, "Must synthesize blueprints across unused provider, bench asset & sub-idea");
  assert.ok(!jsRcAll.some((bp) => bp.matchedProviderUnits.some((p) => p.unitId === "ent-prov-active") && bp.matchedBuyerUnits.some((b) => b.unitId === "ent-buyer-open")), "Already co-assigned active pair must be excluded");
  assert.ok(jsRcAll.some((bp) => bp.matchedProviderUnits.some((p) => p.unitId === "ent-prov-unused") && bp.matchedBuyerUnits.some((b) => b.unitId === "ent-buyer-open")), "Killed-idea pair must remain eligible for reverse synthesis");
  assert.ok(jsRcAll.some((bp) => bp.matchedSubIdeas.length > 0 && bp.matchedBenchAssets.length > 0), "Companion sub-ideas and bench assets must enrich blueprints");
  const validStages = new Set(["discovery", "sourcing", "prototype", "build", "pilot", "fulfillment", "distribution", "finance", "support"]);
  const validFlowTypes = new Set(["agency", "material", "data", "capital", "revenue"]);
  for (const bp of jsRcAll) {
    assert.match(bp.blueprintId, /^bp-[a-f0-9]{12}$/);
    for (const fl of bp.proposedFlows) {
      assert.ok(validStages.has(fl.stage), `Invalid proposedFlow stage: ${fl.stage}`);
      assert.ok(validFlowTypes.has(fl.flowType), `Invalid proposedFlow flowType: ${fl.flowType}`);
    }
  }
  const jsRcBench = fromVm(Engine.synthesizeReverseCircuitsPure(p3.rcCtx, { limit: 20, includeBenchOnly: true, minScore: 20 }));
  assert.deepEqual(jsRcBench, p3.rcBlueprintsBench, "synthesizeReverseCircuitsPure benchOnly parity (maxDiff: 0)");

  const jsScaleRc = fromVm(Engine.synthesizeReverseCircuitsPure(p3.scaleRcCtx, { limit: 15, minScore: 25 }));
  assert.deepEqual(jsScaleRc, p3.scaleRcOut, "50 bench x 30 buyer scale reverse synthesis parity (maxDiff: 0)");

  // P2 Cash-Conversion Cycle parity & extreme edge cases
  const jsCccStalled = fromVm(Engine.simulateCashConversionCycle(p3.cccIdeaBase, p3.cccCtxStalled));
  assert.deepEqual(jsCccStalled, p3.cccStalled, "CCC Net-120 stalled baseline parity (maxDiff: 0)");
  assert.equal(jsCccStalled.dailyCashCurve.length, 91, "dailyCashCurve must cover Days 0..90");
  assert.equal(jsCccStalled.cashStalled, true, "Net-120 buyer vs 100% upfront supplier must flag cashStalled");
  assert.equal(jsCccStalled.isNegativeWorkingCapital, false);
  assert.equal(jsCccStalled.totalCreditInterestUsd, 0, "Zero magic default APR when no credit facility configured");

  const jsCccFlipped = fromVm(Engine.simulateCashConversionCycle(p3.cccIdeaBase, p3.cccCtxStalled, { buyerDepositPct: 60, supplierTermsDays: 60, creditLineUsd: 20000, creditAprPct: 8.0 }));
  assert.deepEqual(jsCccFlipped, p3.cccFlipped, "CCC flipped to Negative Working Capital parity (maxDiff: 0)");
  assert.equal(jsCccFlipped.isNegativeWorkingCapital, true, "60% deposit + Net-60 supplier must flip to Negative Working Capital");
  assert.equal(jsCccFlipped.passesCapitalCeiling, true);
  assert.ok(jsCccFlipped.bufferDelta.peakDrawSavedUsd > 0, "What-If must report positive peakDrawSavedUsd");

  const jsCccAnnual = fromVm(Engine.simulateCashConversionCycle(p3.cccIdeaBase, p3.cccCtxStalled, { buyerDepositPct: 50, billingCadenceOverride: "annual" }));
  assert.deepEqual(jsCccAnnual, p3.cccAnnual, "CCC annual prepay parity (maxDiff: 0)");
  assert.ok(jsCccAnnual.endingCashDay90Usd > jsCccStalled.endingCashDay90Usd);

  const jsCccZeroUnits = fromVm(Engine.simulateCashConversionCycle(p3.cccIdeaBase, p3.cccCtxStalled, { monthlyUnitsOverride: 0 }));
  assert.deepEqual(jsCccZeroUnits, p3.cccZeroUnits, "CCC 0-unit boundary parity (maxDiff: 0)");

  const zeroPriceIdea = { ...p3.cccIdeaBase, econ: { ...p3.cccIdeaBase.econ, sellPrice: 0 } };
  const jsCccZeroPrice = fromVm(Engine.simulateCashConversionCycle(zeroPriceIdea, p3.cccCtxStalled));
  assert.deepEqual(jsCccZeroPrice, p3.cccZeroPrice, "CCC 0-price boundary parity (maxDiff: 0)");

  const jsCccStaggered = fromVm(Engine.simulateCashConversionCycle(p3.cccIdeaBase, p3.cccCtxStaggered));
  assert.deepEqual(jsCccStaggered, p3.cccStaggered, "CCC staggered multi-stage supplier parity (maxDiff: 0)");

  const jsCccWithFin = fromVm(Engine.simulateCashConversionCycle(p3.cccIdeaBase, p3.cccCtxWithFin));
  assert.deepEqual(jsCccWithFin, p3.cccWithFin, "CCC linked financial entity credit+APR parity (maxDiff: 0)");

  // Phase 4 Parity: Node Shock Simulator (P1) & Portfolio Launch Sequencer (P2)
  const phase4Py = `
import json, sys
sys.path.insert(0, ".")
import meta_loader

meta = meta_loader.load_meta_bundle()
profile = meta_loader.get_default_profile(meta)
sample_seed = json.loads(open("data/sample_decision_seed.json", "r", encoding="utf-8").read())
sample_ctx = {
    "candidates": sample_seed.get("candidates", []),
    "entities": sample_seed.get("entities", []),
    "resources": sample_seed.get("resources", []),
    "equivalenceClasses": sample_seed.get("equivalenceClasses", []),
    "stageAssignments": sample_seed.get("stageAssignments", []),
    "circuitFlows": sample_seed.get("circuitFlows", []),
    "evidenceLedger": sample_seed.get("evidenceLedger", []),
    "validationBets": sample_seed.get("validationBets", []),
    "buyers": sample_seed.get("buyers", []),
    "experiments": sample_seed.get("experiments", []),
    "selfGraph": sample_seed.get("selfGraph") or meta_loader.get_default_self_graph(meta),
    "profile": sample_seed.get("profile") or profile,
    "meta": meta,
}

# Contrived 5-level diamond DAG + 0-cost node + resource latency + swap pool
p4_ents = [
    {"id": "p4-ent-root", "name": "Root Precision CNC", "role": "Vendor", "leadTimeDays": 6, "minUnitPrice": 40},
    {"id": "p4-ent-bak", "name": "Backup Rapid CNC", "role": "Vendor", "leadTimeDays": 4, "minUnitPrice": 45},
    {"id": "p4-ent-zero", "name": "Zero Cost Host", "role": "Service Provider", "leadTimeDays": 2, "minUnitPrice": 0},
    {"id": "p4-ent-buy", "name": "OEM Buyer", "role": "Buyer", "leadTimeDays": 1, "minUnitPrice": 0},
]
p4_ress = [
    {"id": "p4-res-ic", "name": "Telemetry IC", "category": "component", "resourceDomain": "physical", "unitCost": 15},
    {"id": "p4-res-bench", "name": "Shared Fixture Bench", "normalizedKey": "equipment::shared_fixture_bench", "category": "equipment", "resourceDomain": "physical", "unitCost": 2000},
]
p4_eqs = [
    {"id": "p4-eq-cnc", "name": "CNC Pool", "domainKind": "provider", "members": [{"memberType": "entity", "memberId": "p4-ent-root", "rankOrder": 1}, {"memberType": "entity", "memberId": "p4-ent-bak", "rankOrder": 2}]},
]
def _p4_idea(iid, sell=500, bom=20, capex=300, units=10, hrs=4):
    return {"id": iid, "name": f"Idea {iid}", "track": "SaaS & Workflow", "oppStatus": "validating", "timeToCash": "10 days", "requiredWeeklyHours": hrs, "econ": {"sellPrice": sell, "landedBom": bom, "scrapPct": 0, "capex": capex, "targetMonthlyUnits": units}}

p4_cands = [
    {**_p4_idea("p4-l5", sell=250, capex=400), "outputUnitCost": 45},
    _p4_idea("p4-l4a", sell=400),
    _p4_idea("p4-l4b", sell=420),
    _p4_idea("p4-l3", sell=650),
    _p4_idea("p4-l2", sell=850),
    _p4_idea("p4-l1a", sell=1100),
    _p4_idea("p4-l1b", sell=1200),
    _p4_idea("p4-l1c", sell=1050),
    _p4_idea("p4-l1d", sell=1150),
    _p4_idea("p4-l1e", sell=1250),
    {**_p4_idea("p4-killed", sell=9000), "oppStatus": "killed", "killReason": "Archived"},
]
p4_sas = [
    {"id": "p4-sa-l5-1", "ideaId": "p4-l5", "stage": "sourcing", "assigneeType": "entity", "assigneeId": "p4-ent-root", "equivalenceClassId": "p4-eq-cnc", "sequenceStep": 1},
    {"id": "p4-sa-l5-2", "ideaId": "p4-l5", "stage": "distribution", "assigneeType": "entity", "assigneeId": "p4-ent-buy", "sequenceStep": 2},
    {"id": "p4-sa-l4a-1", "ideaId": "p4-l4a", "stage": "build", "assigneeType": "idea", "assigneeId": "p4-l5", "sequenceStep": 1},
    {"id": "p4-sa-l4a-2", "ideaId": "p4-l4a", "stage": "sourcing", "assigneeType": "resource", "assigneeId": "p4-res-ic", "sequenceStep": 2},
    {"id": "p4-sa-l4a-3", "ideaId": "p4-l4a", "stage": "support", "assigneeType": "entity", "assigneeId": "p4-ent-zero", "sequenceStep": 3},
    {"id": "p4-sa-l4a-4", "ideaId": "p4-l4a", "stage": "distribution", "assigneeType": "entity", "assigneeId": "p4-ent-buy", "sequenceStep": 4},
    {"id": "p4-sa-l4b-1", "ideaId": "p4-l4b", "stage": "build", "assigneeType": "idea", "assigneeId": "p4-l5", "sequenceStep": 1},
    {"id": "p4-sa-l4b-2", "ideaId": "p4-l4b", "stage": "distribution", "assigneeType": "entity", "assigneeId": "p4-ent-buy", "sequenceStep": 2},
    {"id": "p4-sa-l3-1", "ideaId": "p4-l3", "stage": "sourcing", "assigneeType": "idea", "assigneeId": "p4-l4a", "sequenceStep": 1},
    {"id": "p4-sa-l3-2", "ideaId": "p4-l3", "stage": "build", "assigneeType": "idea", "assigneeId": "p4-l4b", "sequenceStep": 2},
    {"id": "p4-sa-l3-3", "ideaId": "p4-l3", "stage": "distribution", "assigneeType": "entity", "assigneeId": "p4-ent-buy", "sequenceStep": 3},
    {"id": "p4-sa-l2-1", "ideaId": "p4-l2", "stage": "build", "assigneeType": "idea", "assigneeId": "p4-l3", "sequenceStep": 1},
    {"id": "p4-sa-l2-2", "ideaId": "p4-l2", "stage": "distribution", "assigneeType": "entity", "assigneeId": "p4-ent-buy", "sequenceStep": 2},
    {"id": "p4-sa-l1a-1", "ideaId": "p4-l1a", "stage": "build", "assigneeType": "idea", "assigneeId": "p4-l2", "sequenceStep": 1},
    {"id": "p4-sa-l1a-2", "ideaId": "p4-l1a", "stage": "distribution", "assigneeType": "entity", "assigneeId": "p4-ent-buy", "sequenceStep": 2},
    {"id": "p4-sa-l1b-1", "ideaId": "p4-l1b", "stage": "build", "assigneeType": "idea", "assigneeId": "p4-l2", "sequenceStep": 1},
    {"id": "p4-sa-l1b-2", "ideaId": "p4-l1b", "stage": "distribution", "assigneeType": "entity", "assigneeId": "p4-ent-buy", "sequenceStep": 2},
    {"id": "p4-sa-l1c-1", "ideaId": "p4-l1c", "stage": "build", "assigneeType": "idea", "assigneeId": "p4-l2", "sequenceStep": 1},
    {"id": "p4-sa-l1c-2", "ideaId": "p4-l1c", "stage": "distribution", "assigneeType": "entity", "assigneeId": "p4-ent-buy", "sequenceStep": 2},
    {"id": "p4-sa-l1d-1", "ideaId": "p4-l1d", "stage": "build", "assigneeType": "idea", "assigneeId": "p4-l2", "sequenceStep": 1},
    {"id": "p4-sa-l1d-2", "ideaId": "p4-l1d", "stage": "distribution", "assigneeType": "entity", "assigneeId": "p4-ent-buy", "sequenceStep": 2},
    {"id": "p4-sa-l1e-1", "ideaId": "p4-l1e", "stage": "build", "assigneeType": "idea", "assigneeId": "p4-l2", "sequenceStep": 1},
    {"id": "p4-sa-l1e-2", "ideaId": "p4-l1e", "stage": "distribution", "assigneeType": "entity", "assigneeId": "p4-ent-buy", "sequenceStep": 2},
]
p4_dag_ctx = {
    "candidates": p4_cands, "entities": p4_ents, "resources": p4_ress,
    "equivalenceClasses": p4_eqs, "stageAssignments": p4_sas, "circuitFlows": [],
    "selfGraph": {"capitalCeiling": 25000, "weeklyHoursAvailable": 30, "paybackHorizonDays": 60},
    "profile": profile, "meta": meta,
}

# 20-idea sequencer stress context
seq_cands = []
seq_sas = []
for i in range(1, 21):
    iid = f"sq-{i:02d}"
    if i == 1:
        seq_cands.append({**_p4_idea(iid, sell=350, capex=2500, hrs=4), "resources": {"capexItems": [{"resourceId": "p4-res-bench", "normalizedKey": "equipment::shared_fixture_bench", "name": "Shared Fixture Bench", "category": "equipment", "qty": 1, "unitCost": 2000, "lineTotal": 2000}, {"name": "Bench Addon", "category": "equipment", "qty": 1, "unitCost": 500, "lineTotal": 500}], "bomItems": [], "workingCapitalItems": []}})
        seq_sas.extend([{"id": f"sa-{iid}-1", "ideaId": iid, "stage": "sourcing", "assigneeType": "entity", "assigneeId": "p4-ent-root"}, {"id": f"sa-{iid}-2", "ideaId": iid, "stage": "distribution", "assigneeType": "entity", "assigneeId": "p4-ent-buy"}])
    elif i == 2:
        seq_cands.append(_p4_idea(iid, sell=400, capex=2400, hrs=4))
        seq_sas.extend([{"id": f"sa-{iid}-1", "ideaId": iid, "stage": "sourcing", "assigneeType": "entity", "assigneeId": "p4-ent-root"}, {"id": f"sa-{iid}-2", "ideaId": iid, "stage": "distribution", "assigneeType": "entity", "assigneeId": "p4-ent-buy"}])
    elif i == 3:
        seq_cands.append({**_p4_idea(iid, sell=600, capex=3500, hrs=3), "resources": {"capexItems": [{"resourceId": "p4-res-bench", "normalizedKey": "equipment::shared_fixture_bench", "name": "Shared Fixture Bench", "category": "equipment", "qty": 1, "unitCost": 2000, "lineTotal": 2000}, {"name": "Parent Tool", "category": "equipment", "qty": 1, "unitCost": 1500, "lineTotal": 1500}], "bomItems": [], "workingCapitalItems": []}})
        seq_sas.extend([{"id": f"sa-{iid}-1", "ideaId": iid, "stage": "build", "assigneeType": "idea", "assigneeId": "sq-01"}, {"id": f"sa-{iid}-2", "ideaId": iid, "stage": "distribution", "assigneeType": "entity", "assigneeId": "p4-ent-buy"}])
    elif i == 15:
        seq_cands.append(_p4_idea(iid, sell=1500, capex=500000, hrs=1))
        seq_sas.extend([{"id": f"sa-{iid}-1", "ideaId": iid, "stage": "sourcing", "assigneeType": "entity", "assigneeId": "p4-ent-root"}, {"id": f"sa-{iid}-2", "ideaId": iid, "stage": "distribution", "assigneeType": "entity", "assigneeId": "p4-ent-buy"}])
    elif i in (16, 17):
        seq_cands.append(_p4_idea(iid, sell=900, capex=400, hrs=17))
        seq_sas.extend([{"id": f"sa-{iid}-1", "ideaId": iid, "stage": "sourcing", "assigneeType": "entity", "assigneeId": "p4-ent-root"}, {"id": f"sa-{iid}-2", "ideaId": iid, "stage": "distribution", "assigneeType": "entity", "assigneeId": "p4-ent-buy"}])
    elif i == 18:
        seq_cands.append(_p4_idea(iid, sell=500, capex=400, hrs=4))
        seq_sas.append({"id": f"sa-{iid}-1", "ideaId": iid, "stage": "sourcing", "assigneeType": "entity", "assigneeId": "p4-ent-root"})
    elif i in (19, 20):
        seq_cands.append(_p4_idea(iid, sell=500, capex=400, hrs=3))
        other = "sq-20" if i == 19 else "sq-19"
        seq_sas.extend([{"id": f"sa-{iid}-1", "ideaId": iid, "stage": "build", "assigneeType": "idea", "assigneeId": other}, {"id": f"sa-{iid}-2", "ideaId": iid, "stage": "distribution", "assigneeType": "entity", "assigneeId": "p4-ent-buy"}])
    else:
        seq_cands.append(_p4_idea(iid, sell=350 + i * 15, capex=3200 + i * 350, hrs=5 + (i % 4)))
        seq_sas.extend([{"id": f"sa-{iid}-1", "ideaId": iid, "stage": "sourcing", "assigneeType": "entity", "assigneeId": "p4-ent-root"}, {"id": f"sa-{iid}-2", "ideaId": iid, "stage": "distribution", "assigneeType": "entity", "assigneeId": "p4-ent-buy"}])

seq_ctx = {
    "candidates": seq_cands, "entities": p4_ents, "resources": p4_ress,
    "equivalenceClasses": [], "stageAssignments": seq_sas, "circuitFlows": [],
    "selfGraph": {"capitalCeiling": 5000, "weeklyHoursAvailable": 15, "paybackHorizonDays": 60},
    "profile": profile, "meta": meta,
}

stopword_ctx = {
    "candidates": [],
    "entities": [
        {
            "id": "sw-cnc",
            "name": "Apex 5-Axis CNC Works",
            "role": "Manufacturer",
            "capabilities": [{"id": "c-cnc", "name": "5-Axis CNC Aluminum Machining", "category": "service_capability", "resourceDomain": "physical"}],
            "needs": [],
        },
        {
            "id": "sw-dental",
            "name": "Harbor Dental Group",
            "role": "Buyer",
            "capabilities": [],
            "needs": [{"id": "n-edi", "name": "Automated EDI 835 Dental Insurance Denial Appeal Packets", "category": "service_capability", "resourceDomain": "digital"}],
        },
        {
            "id": "sw-soc2-sup",
            "name": "LedgerGuard Audit Automation",
            "role": "Compliance Partner",
            "capabilities": [{"id": "c-soc2", "name": "SOC2 Type II Attestation & Evidence Export", "category": "service_capability", "resourceDomain": "digital"}],
            "needs": [],
        },
        {
            "id": "sw-soc2-buy",
            "name": "Northstar Cloud Infrastructure",
            "role": "Buyer",
            "capabilities": [],
            "needs": [{"id": "n-soc2", "name": "Continuous SOC2 & Cloud Audit Posture", "category": "service_capability", "resourceDomain": "digital"}],
        },
    ],
    "resources": [],
    "equivalenceClasses": [],
    "stageAssignments": [],
    "circuitFlows": [],
    "selfGraph": {"capitalCeiling": 25000, "weeklyHoursAvailable": 20, "paybackHorizonDays": 60},
    "profile": profile,
    "meta": meta,
}

print(json.dumps({
    "sampleCtx": sample_ctx,
    "stopwordCtx": stopword_ctx,
    "p4DagCtx": p4_dag_ctx,
    "seqCtx": seq_ctx,
    "sampleReverseSynth": meta_loader.synthesize_reverse_circuits_pure(sample_ctx, {"limit": 12, "minScore": 0}, meta),
    "stopwordReverseSynth": meta_loader.synthesize_reverse_circuits_pure(stopword_ctx, {"limit": 12, "minScore": 0}, meta),
    "sampleShockCncFailover": meta_loader.simulate_node_shock("entity", "ent-cnc-precision", "offline", 0, True, sample_ctx),
    "sampleShockCncUnmit": meta_loader.simulate_node_shock("entity", "ent-cnc-precision", "offline", 0, False, sample_ctx),
    "sampleShockCostSpike": meta_loader.simulate_node_shock("entity", "ent-partner-cpa", "cost_spike", 40, False, sample_ctx),
    "dagShockOffUnmit": meta_loader.simulate_node_shock("entity", "p4-ent-root", "offline", 0, False, p4_dag_ctx),
    "dagShockOffMit": meta_loader.simulate_node_shock("entity", "p4-ent-root", "offline", 0, True, p4_dag_ctx),
    "dagShockZeroCost": meta_loader.simulate_node_shock("entity", "p4-ent-zero", "cost_spike", 40, False, p4_dag_ctx),
    "dagShockResLat": meta_loader.simulate_node_shock("resource", "p4-res-ic", "latency_shock", 75, False, p4_dag_ctx),
    "dagShockIdeaOff": meta_loader.simulate_node_shock("idea", "p4-l5", "offline", 0, True, p4_dag_ctx),
    "dagShockKilled": meta_loader.simulate_node_shock("idea", "p4-killed", "offline", 0, True, p4_dag_ctx),
    "sampleSeqPlan": meta_loader.compute_portfolio_sequence_plan(sample_ctx, {"horizonMonths": 12, "maxConcurrentIdeas": 2, "reinvestSurplus": True}, meta),
    "seqReinvest": meta_loader.compute_portfolio_sequence_plan(seq_ctx, {"horizonMonths": 12, "maxConcurrentIdeas": 2, "reinvestSurplus": True}, meta),
    "seqNoReinvest": meta_loader.compute_portfolio_sequence_plan(seq_ctx, {"horizonMonths": 12, "maxConcurrentIdeas": 2, "reinvestSurplus": False}, meta),
    "seqSubset": meta_loader.compute_portfolio_sequence_plan(seq_ctx, {"horizonMonths": 12, "maxConcurrentIdeas": 2, "includeIdeaIds": ["sq-01", "sq-03"]}, meta),
}, ensure_ascii=False))
`;
  const p4 = JSON.parse(execFileSync("python3", ["-c", phase4Py], { cwd: APP_DIR, encoding: "utf8", maxBuffer: 50 * 1024 * 1024 }));

  // P1 Node Shock parity (maxDiff: 0)
  assert.deepEqual(fromVm(Engine.simulateNodeShock("entity", "ent-cnc-precision", "offline", 0, true, p4.sampleCtx)), p4.sampleShockCncFailover, "sample ent-cnc-precision offline+failover parity");
  assert.deepEqual(fromVm(Engine.simulateNodeShock("entity", "ent-cnc-precision", "offline", 0, false, p4.sampleCtx)), p4.sampleShockCncUnmit, "sample ent-cnc-precision offline unmitigated parity");
  assert.deepEqual(fromVm(Engine.simulateNodeShock("entity", "ent-partner-cpa", "cost_spike", 40, false, p4.sampleCtx)), p4.sampleShockCostSpike, "sample ent-partner-cpa +40% cost_spike parity");
  assert.deepEqual(fromVm(Engine.simulateNodeShock("entity", "p4-ent-root", "offline", 0, false, p4.p4DagCtx)), p4.dagShockOffUnmit, "5-level diamond DAG unmitigated offline parity");
  assert.deepEqual(fromVm(Engine.simulateNodeShock("entity", "p4-ent-root", "offline", 0, true, p4.p4DagCtx)), p4.dagShockOffMit, "5-level diamond DAG mitigated offline parity");
  assert.deepEqual(fromVm(Engine.simulateNodeShock("entity", "p4-ent-zero", "cost_spike", 40, false, p4.p4DagCtx)), p4.dagShockZeroCost, "0-cost node cost_spike parity");
  assert.deepEqual(fromVm(Engine.simulateNodeShock("resource", "p4-res-ic", "latency_shock", 75, false, p4.p4DagCtx)), p4.dagShockResLat, "resource latency_shock parity");
  assert.deepEqual(fromVm(Engine.simulateNodeShock("idea", "p4-l5", "offline", 0, true, p4.p4DagCtx)), p4.dagShockIdeaOff, "sub-idea offline shock parity");
  assert.deepEqual(fromVm(Engine.simulateNodeShock("idea", "p4-killed", "offline", 0, true, p4.p4DagCtx)), p4.dagShockKilled, "killed idea offline shock parity");
  assert.equal(p4.dagShockOffUnmit.affectedIdeaIds.length, 10, "5-level diamond DAG must affect all 10 active ideas");
  assert.equal(p4.dagShockOffMit.mitigatedMonthlyRevenueAtRiskUsd, 0, "Swap Pool failover must mitigate all 10 ideas");

  // P2 Portfolio Sequencer parity (maxDiff: 0)
  assert.deepEqual(fromVm(Engine.computePortfolioSequencePlan(p4.sampleCtx, { horizonMonths: 12, maxConcurrentIdeas: 2, reinvestSurplus: true })), p4.sampleSeqPlan, "sample seed sequence plan parity");
  const jsSeqReinvest = fromVm(Engine.computePortfolioSequencePlan(p4.seqCtx, { horizonMonths: 12, maxConcurrentIdeas: 2, reinvestSurplus: true }));
  const jsSeqNoReinvest = fromVm(Engine.computePortfolioSequencePlan(p4.seqCtx, { horizonMonths: 12, maxConcurrentIdeas: 2, reinvestSurplus: false }));
  const jsSeqSubset = fromVm(Engine.computePortfolioSequencePlan(p4.seqCtx, { horizonMonths: 12, maxConcurrentIdeas: 2, includeIdeaIds: ["sq-01", "sq-03"] }));
  assert.deepEqual(jsSeqReinvest, p4.seqReinvest, "20-idea reinvestSurplus=true parity");
  assert.deepEqual(jsSeqNoReinvest, p4.seqNoReinvest, "20-idea reinvestSurplus=false parity");
  assert.deepEqual(jsSeqSubset, p4.seqSubset, "includeIdeaIds subset parity");
  assert.ok(jsSeqReinvest.sharedCapexAvoidedUsd >= 2000, "Shared bench CapEx avoidance must be >= $2,000");
  assert.ok(jsSeqReinvest.totalHorizonNetProfitUsd > jsSeqNoReinvest.totalHorizonNetProfitUsd, "Wave 1 reinvestment must increase horizon net profit");
  assert.ok(jsSeqReinvest.monthByMonthTimeline.every((m) => m.hoursUsed <= 15), "Every month must obey 15h/wk founder bandwidth cap");

  // Reviewer Feedback Polish: Reverse-Circuit Stopword, Cross-Domain & Humanized Rationale Parity (maxDiff: 0)
  const jsSampleRc = fromVm(Engine.synthesizeReverseCircuitsPure(p4.sampleCtx, { limit: 12, minScore: 0 }));
  const jsStopwordRc = fromVm(Engine.synthesizeReverseCircuitsPure(p4.stopwordCtx, { limit: 12, minScore: 0 }));
  assert.deepEqual(jsSampleRc, p4.sampleReverseSynth, "Sample seed reverse synthesis Python/JS parity");
  assert.deepEqual(jsStopwordRc, p4.stopwordReverseSynth, "Stopword/cross-domain reverse synthesis Python/JS parity");
  assert.equal(jsStopwordRc.length, 1, "Stopword/cross-domain test must emit only the valid SOC2↔SOC2 match");
  assert.ok((jsStopwordRc[0].nodeKeys || []).includes("entity:sw-soc2-sup"));
  assert.ok((jsStopwordRc[0].nodeKeys || []).includes("entity:sw-soc2-buy"));
  for (const bp of [...jsSampleRc, ...jsStopwordRc]) {
    assert.ok(!/\(entity:|\(resource:|\(idea:/.test(bp.rationale || ""), `Blueprint rationale must not leak raw node keys: ${bp.rationale}`);
    assert.ok(!/NO_CORE_BUILD|NO_DEMAND_CHANNEL|NO_UPSTREAM_SUPPLY/.test(bp.rationale || ""), `Blueprint rationale must not leak raw enum codes: ${bp.rationale}`);
    const titleLow = String(bp.proposedTitle || "").toLowerCase();
    const nodes = bp.nodeKeys || [];
    const hasCnc = /cnc|anodizing|kitting/.test(titleLow) || nodes.includes("entity:ent-cnc-precision") || nodes.includes("entity:ent-cnc-backup");
    const hasDentalOrSoc2 = /dental|edi 835|soc2/.test(titleLow);
    assert.ok(!(hasCnc && hasDentalOrSoc2), `Hardware/CNC must never match Dental EDI or SOC2: ${bp.proposedTitle}`);
  }

  // Overhaul Parity Block: INTERNAL_DEMAND_SATISFIED, bomCostMode (replace vs additive), EQUIPMENT_AS_PER_UNIT_FLOW, 3-state Swap Pool Health, & Reverse-Circuit Gating
  const overhaulPy = `
import json, meta_loader
meta = meta_loader.load_meta_bundle()
oh_ctx = {
    "meta": meta,
    "selfGraph": {"capitalCeiling": 24000, "weeklyHoursAvailable": 18, "paybackHorizonDays": 60, "riskTolerance": "balanced"},
    "profile": {"hardCap": 24000},
    "entities": [
        {"id": "oh-smt", "name": "Metro SMT Assembly", "role": "Supplier", "location": "Munich, Germany", "leadTimeDays": 8, "minUnitPrice": 35, "capabilities": [{"direction": "provides", "name": "4-Layer Telemetry PCBA ($35/mo, assembly only)"}]},
        {"id": "oh-buy", "name": "Alpine Diagnostic Labs", "role": "Buyer", "location": "Munich, Germany", "leadTimeDays": 2, "budgetSignal": 240, "needs": [{"direction": "needs", "name": "Automated Cold-Room Telemetry Logging"}]},
        {"id": "oh-tpl", "name": "Placeholder Vendor", "role": "Supplier", "tags": ["template_placeholder"], "capabilities": [{"direction": "provides", "name": "Automated Cold-Room Telemetry Logging"}]},
        {"id": "oh-sim", "name": "Cellular M2M IoT SIM", "role": "Supplier", "location": "Zurich, Switzerland", "capabilities": [{"direction": "provides", "name": "M2M IoT SIM ($3/mo, data only)"}]},
        {"id": "oh-grc", "name": "Cloud Compliance SaaS Buyer", "role": "Buyer", "location": "Austin, Texas", "needs": [{"direction": "needs", "name": "SOC2 Drift Evidence Export ($500/mo, read-only)"}]},
    ],
    "resources": [
        {"id": "oh-jig", "name": "Automated Calibration Jig", "category": "equipment", "resourceDomain": "physical", "unitCost": 450, "isStandalone": True},
    ],
    "equivalenceClasses": [],
    "candidates": [
        {
            "id": "oh-core",
            "name": "MetricCore Telemetry Box",
            "track": "Hybrid HW/SW System",
            "oppStatus": "exploring",
            "outputCapability": "IP65 4G Telemetry Hardware Core",
            "outputDomain": "physical",
            "requiredWeeklyHours": 6,
            "econ": {"sellPrice": 0, "landedBom": 55, "capex": 1200, "targetMonthlyUnits": 25},
        },
        {
            "id": "oh-vert-replace",
            "name": "ColdChain Alpha (Replace BOM)",
            "track": "Hybrid HW/SW System",
            "oppStatus": "exploring",
            "requiredWeeklyHours": 6,
            "econ": {"sellPrice": 240, "landedBom": 55, "capex": 1000, "targetMonthlyUnits": 20, "bomCostMode": "replace"},
        },
        {
            "id": "oh-vert-add",
            "name": "ColdChain Beta (Additive BOM)",
            "track": "Hybrid HW/SW System",
            "oppStatus": "exploring",
            "requiredWeeklyHours": 6,
            "econ": {"sellPrice": 240, "landedBom": 55, "capex": 1000, "targetMonthlyUnits": 20, "bomCostMode": "additive"},
        },
    ],
    "stageAssignments": [
        {"id": "sa-c1", "ideaId": "oh-core", "stage": "sourcing", "assigneeType": "entity", "assigneeId": "oh-smt", "sequenceStep": 1, "costEstimate": 35},
        {"id": "sa-c2", "ideaId": "oh-core", "stage": "prototype", "assigneeType": "resource", "assigneeId": "oh-jig", "sequenceStep": 2, "costEstimate": 450},
        {"id": "sa-r1", "ideaId": "oh-vert-replace", "stage": "build", "assigneeType": "idea", "assigneeId": "oh-core", "sequenceStep": 2},
        {"id": "sa-r2", "ideaId": "oh-vert-replace", "stage": "sourcing", "assigneeType": "entity", "assigneeId": "oh-smt", "sequenceStep": 1, "costEstimate": 35},
        {"id": "sa-r3", "ideaId": "oh-vert-replace", "stage": "distribution", "assigneeType": "entity", "assigneeId": "oh-buy", "sequenceStep": 5},
        {"id": "sa-a1", "ideaId": "oh-vert-add", "stage": "sourcing", "assigneeType": "entity", "assigneeId": "oh-smt", "sequenceStep": 1, "costEstimate": 35},
        {"id": "sa-a2", "ideaId": "oh-vert-add", "stage": "distribution", "assigneeType": "entity", "assigneeId": "oh-buy", "sequenceStep": 5},
    ],
    "circuitFlows": [
        {"id": "cf-c-smt", "ideaId": "oh-core", "fromNodeType": "entity", "fromNodeId": "oh-smt", "toNodeType": "idea", "toNodeId": "oh-core", "flowType": "material", "stage": "sourcing", "unitValueUsd": 35, "latencyDays": 8},
        {"id": "cf-c-jig", "ideaId": "oh-core", "fromNodeType": "resource", "fromNodeId": "oh-jig", "toNodeType": "idea", "toNodeId": "oh-core", "flowType": "material", "stage": "prototype", "unitValueUsd": 450, "latencyDays": 2},
        {"id": "cf-r-core", "ideaId": "oh-vert-replace", "fromNodeType": "idea", "fromNodeId": "oh-core", "toNodeType": "idea", "toNodeId": "oh-vert-replace", "flowType": "material", "stage": "build", "unitValueUsd": 35, "latencyDays": 8},
        {"id": "cf-r-smt", "ideaId": "oh-vert-replace", "fromNodeType": "entity", "fromNodeId": "oh-smt", "toNodeType": "idea", "toNodeId": "oh-vert-replace", "flowType": "material", "stage": "sourcing", "unitValueUsd": 15, "latencyDays": 3},
        {"id": "cf-r-rev", "ideaId": "oh-vert-replace", "fromNodeType": "idea", "fromNodeId": "oh-vert-replace", "toNodeType": "entity", "toNodeId": "oh-buy", "flowType": "revenue", "stage": "distribution", "unitValueUsd": 240, "latencyDays": 2},
        {"id": "cf-a-smt", "ideaId": "oh-vert-add", "fromNodeType": "entity", "fromNodeId": "oh-smt", "toNodeType": "idea", "toNodeId": "oh-vert-add", "flowType": "material", "stage": "sourcing", "unitValueUsd": 35, "latencyDays": 8},
        {"id": "cf-a-rev", "ideaId": "oh-vert-add", "fromNodeType": "idea", "fromNodeId": "oh-vert-add", "toNodeType": "entity", "toNodeId": "oh-buy", "flowType": "revenue", "stage": "distribution", "unitValueUsd": 240, "latencyDays": 2},
    ],
}
oh_ctx_clean = {**oh_ctx, "circuitFlows": [{**f, "flowType": "capital", "billingCadence": "one_time"} if f["id"] == "cf-c-jig" else f for f in oh_ctx["circuitFlows"]]}
print(json.dumps({
    "ohCtx": oh_ctx,
    "ohCtxClean": oh_ctx_clean,
    "evalEquip": meta_loader.evaluate_all_circuits(oh_ctx),
    "evalClean": meta_loader.evaluate_all_circuits(oh_ctx_clean),
    "cccCore": meta_loader.simulate_cash_conversion_cycle(oh_ctx["candidates"][0], oh_ctx, None, meta),
    "reverseGating": meta_loader.synthesize_reverse_circuits_pure(oh_ctx, {"limit": 12, "minScore": 0}, meta),
    "poolHealth": [
        meta_loader.classify_swap_pool_health(0, 0),
        meta_loader.classify_swap_pool_health(1, 0),
        meta_loader.classify_swap_pool_health(1, 2),
        meta_loader.classify_swap_pool_health(2, 0),
        meta_loader.classify_swap_pool_health(3, 2),
    ],
}, ensure_ascii=False))
`;
  const oh = JSON.parse(execFileSync("python3", ["-c", overhaulPy], { cwd: APP_DIR, encoding: "utf8", maxBuffer: 20 * 1024 * 1024 }));
  assert.deepEqual(fromVm(Engine.evaluateAllCircuits(oh.ohCtx)), oh.evalEquip, "Overhaul equipment guardrail & replace/additive BOM parity");
  assert.deepEqual(fromVm(Engine.evaluateAllCircuits(oh.ohCtxClean)), oh.evalClean, "Overhaul INTERNAL_DEMAND_SATISFIED parity");
  assert.deepEqual(fromVm(Engine.simulateCashConversionCycle(oh.ohCtx.candidates[0], oh.ohCtx, null, meta)), oh.cccCore, "Overhaul equipment CCC exclusion parity");
  assert.deepEqual(fromVm(Engine.synthesizeReverseCircuitsPure(oh.ohCtx, { limit: 12, minScore: 0 })), oh.reverseGating, "Overhaul reverse-circuit placeholder/vertical/geo gating parity");
  assert.deepEqual([
    fromVm(Engine.classifySwapPoolHealth(0, 0)),
    fromVm(Engine.classifySwapPoolHealth(1, 0)),
    fromVm(Engine.classifySwapPoolHealth(1, 2)),
    fromVm(Engine.classifySwapPoolHealth(2, 0)),
    fromVm(Engine.classifySwapPoolHealth(3, 2)),
  ], oh.poolHealth, "Overhaul 3-state classifySwapPoolHealth parity");
  assert.equal(oh.evalClean["oh-core"].verdict, "INTERNAL_DEMAND_SATISFIED");
  assert.equal(oh.evalClean["oh-vert-replace"].verdict, "CLOSED_PROFITABLE");
  assert.equal(oh.evalClean["oh-vert-replace"].circuitDirectBom, 50, "replace mode = sub-idea ($35) + explicit external flow ($15), replacing ballpark baseline ($55)");
  assert.equal(oh.evalClean["oh-vert-add"].circuitDirectBom, 90);
  assert.equal(oh.evalClean["oh-vert-add"].bomDoubleCountWarning.detected, true);
  assert.equal(oh.reverseGating.length, 0, "Placeholder, M2M<->SOC2, and mismatched pairs must all be filtered out");

  console.log(JSON.stringify({
    ok: true,
    jsFilesChecked: JS_FILES.length,
    candidatesVerified: testedCount,
    scaleIdeasVerified: p1.scaleOpps.length,
    scaleAtomsVerified: p1.scaleAtoms.length,
    resourceRepoVerified: jsRepo.length,
    circuitIdeasVerified: Object.keys(jsAllEvals).length,
    denseCircuitNodesVerified: denseModel.nodes.length,
    reverseBlueprintsVerified: jsScaleRc.length,
    cccCasesVerified: 7,
    phase4ShockCasesVerified: 9,
    phase4SequencerCasesVerified: 4,
    overhaulVectorsVerified: 8,
    maxDiff: 0,
  }, null, 2));
}

main();
