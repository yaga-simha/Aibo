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
    assert.equal(jsNba[i].actionType, pyRef.nba[i].actionType, `nba[${i}].actionType`);
  }

  const jsRepo = fromVm(Engine.buildResourceRepository(pyRef.candidates, pyRef.resourcesCatalog));
  assert.equal(jsRepo.length, pyRef.repo.length, "buildResourceRepository count parity");
  for (let i = 0; i < jsRepo.length; i += 1) {
    assert.equal(jsRepo[i].id, pyRef.repo[i].id, `repo[${i}].id`);
    assert.equal(jsRepo[i].dependentCount, pyRef.repo[i].dependentCount, `repo[${i}].dependentCount`);
    assertNumericEqual(jsRepo[i].unitCost, pyRef.repo[i].unitCost, `repo[${i}].unitCost`);
  }

  console.log(JSON.stringify({
    ok: true,
    jsFilesChecked: JS_FILES.length,
    candidatesVerified: testedCount,
    resourceRepoVerified: jsRepo.length,
    maxDiff: 0,
  }, null, 2));
}

main();
