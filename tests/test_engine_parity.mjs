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

  console.log(JSON.stringify({
    ok: true,
    jsFilesChecked: JS_FILES.length,
    candidatesVerified: testedCount,
    scaleIdeasVerified: p1.scaleOpps.length,
    scaleAtomsVerified: p1.scaleAtoms.length,
    resourceRepoVerified: jsRepo.length,
    maxDiff: 0,
  }, null, 2));
}

main();
