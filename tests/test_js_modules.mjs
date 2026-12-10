#!/usr/bin/env node
/**
 * Zero-dependency Node ESM unit tests for Aibo core JS modules & frontend hygiene contracts:
 *   - icons.js: 50+ icons, SVG output, XSS className sanitization, brandMark, unknown fallback
 *   - spline.js: quintic smoothstep, Fritsch-Carlson monotone spline clamping, natural spline, area path
 *   - cache.js: in-memory fallback CRUD, TTL freshness, formatAge, getStats
 *   - seed_data.js: strict 0-record blank-slate contract
 *   - static hygiene: 0 document.execCommand() in app JS, unified ?v=20261210d in index.html, IME guards
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, "..");
const require = createRequire(import.meta.url);

const APP_JS_FILES = [
  "icons.js",
  "spline.js",
  "cache.js",
  "engine.js",
  "seed_data.js",
  "atlas.js",
  "idea_detail.js",
  "resources.js",
  "ecosystem.js",
  "circuit_graph.js",
  "decision_ui.js",
  "knowledge_ui.js",
  "queue_ui.js",
  "wiki_ui.js",
  "demo_tour.js",
  "app.js",
];

const passed = [];

async function runTest(name, fn) {
  await fn();
  passed.push(name);
}

await runTest("1. icons.js: >=50 icons, valid SVG, XSS className escaping, brandMark & fallback", () => {
  const Icons = require(path.join(ROOT, "icons.js"));
  const names = Icons.names();
  assert.ok(Array.isArray(names) && names.length >= 50, `Expected >=50 icons, got ${names.length}`);
  assert.equal(Icons.has("search"), true);
  assert.equal(Icons.has("nonexistent-icon-xyz"), false);
  assert.equal(Icons.svg("nonexistent-icon-xyz"), "");

  const rendered = Icons.svg("search", { size: 18, className: 'my-ico" onclick="alert(1)' });
  assert.ok(rendered.startsWith("<svg ") && rendered.endsWith("</svg>"));
  assert.ok(rendered.includes('width="18" height="18"'));
  assert.ok(!rendered.includes("onclick="), "className must strip unsafe characters");

  const mark = Icons.brandMark(28, "hdr-mark");
  assert.ok(mark.includes("<svg ") && mark.includes('width="28"') && mark.includes("hdr-mark"));
});

await runTest("2. spline.js: quintic smoothstep, monotone clamping, natural cubic & area path", () => {
  const Spline = require(path.join(ROOT, "spline.js"));
  assert.equal(Spline.quinticSmoothstep(-0.5), 0);
  assert.equal(Spline.quinticSmoothstep(0), 0);
  assert.equal(Spline.quinticSmoothstep(0.5), 0.5);
  assert.equal(Spline.quinticSmoothstep(1), 1);
  assert.equal(Spline.quinticSmoothstep(2), 1);

  assert.equal(Spline.monotoneCubicSplineToSvgPath([]), "");
  assert.equal(Spline.monotoneCubicSplineToSvgPath([{ x: 10, y: 20 }]), "M 10.00 20.00");
  assert.equal(
    Spline.monotoneCubicSplineToSvgPath([
      { x: 0, y: 10 },
      { x: 50, y: 30 },
    ]),
    "M 0.00 10.00 L 50.00 30.00"
  );

  const pts = Spline.mapSeriesToPoints([0, 100, 100, 0], 200, 100, 10, 10);
  assert.equal(pts.length, 4);
  const dMono = Spline.monotoneCubicSplineToSvgPath(pts, { bounds: { minY: 10, maxY: 90 } });
  assert.ok(dMono.startsWith("M ") && dMono.includes(" C "));

  const dNat = Spline.naturalCubicSplineToSvgPath(pts);
  assert.ok(dNat.startsWith("M ") && dNat.includes(" C "));

  const area = Spline.buildAreaPath(pts, 90);
  assert.ok(area.endsWith(" Z"));
});

await runTest("3. cache.js: memory fallback CRUD, freshness, formatAge & stats", async () => {
  const Cache = require(path.join(ROOT, "cache.js"));
  await Cache.clear();
  assert.equal(await Cache.get("missing"), null);

  const okSet = await Cache.set("state:v1", { candidates: [{ id: "c1" }] }, { etag: '"abc"', ttlMs: 60_000 });
  assert.equal(okSet, true);

  const entry = await Cache.get("state:v1");
  assert.ok(entry && entry.etag === '"abc"' && entry.count === 1);
  assert.equal(Cache.isFresh(entry, 60_000), true);
  assert.equal(Cache.isFresh({ savedAtMs: Date.now() - 120_000, ttlMs: 60_000 }, 60_000), false);
  assert.equal(Cache.formatAge(0), "cold");
  assert.ok(Cache.formatAge(Date.now() - 5_000).endsWith("s"));

  const stats = await Cache.getStats();
  assert.equal(stats.backend, "memory");
  assert.ok(stats.keys.includes("state:v1"));

  await Cache.del("state:v1");
  assert.equal(await Cache.get("state:v1"), null);
});

await runTest("4. seed_data.js: strict 0-record blank-slate invariant", () => {
  const seed = require(path.join(ROOT, "seed_data.js"));
  assert.ok(seed && typeof seed === "object");
  for (const k of ["candidates", "entities", "buyers", "experiments", "ledger", "ideaNotes", "beliefUpdates"]) {
    if (k in seed) {
      assert.deepEqual(seed[k], [], `seed_data.${k} must remain empty`);
    }
  }
});

await runTest("5. static hygiene: 0 execCommand, unified ?v=20261210d, IME isComposing guards", () => {
  for (const rel of APP_JS_FILES) {
    const src = fs.readFileSync(path.join(ROOT, rel), "utf8");
    assert.ok(!src.includes("execCommand("), `Deprecated document.execCommand() found in ${rel}`);
  }

  const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
  const verTokens = [...html.matchAll(/\?v=([A-Za-z0-9_-]+)/g)].map((m) => m[1]);
  assert.ok(verTokens.length >= 16, `Expected >=16 versioned assets in index.html, got ${verTokens.length}`);
  assert.deepEqual([...new Set(verTokens)], ["20261210d"], `Mixed ?v= tokens in index.html: ${verTokens}`);

  const decSrc = fs.readFileSync(path.join(ROOT, "decision_ui.js"), "utf8");
  const imeGuards = (decSrc.match(/e\.isComposing\s*\|\|\s*e\.keyCode\s*===\s*229/g) || []).length;
  assert.ok(imeGuards >= 3, `Expected >=3 IME Enter guards in decision_ui.js, got ${imeGuards}`);
});

await runTest("6. circuit_graph.js: UMD export, 4-mode buildCanvasModel & semantic DOM mountOrUpdate", () => {
  const CircuitGraph = require(path.join(ROOT, "circuit_graph.js"));
  assert.ok(CircuitGraph && typeof CircuitGraph.buildCanvasModel === "function", "VentureCircuitGraph must export buildCanvasModel");
  assert.ok(typeof CircuitGraph.mountOrUpdate === "function", "VentureCircuitGraph must export mountOrUpdate");

  const sampleCtx = {
    state: {
      candidates: [
        { id: "idea-a", name: "Idea Alpha", oppStatus: "validating", econ: { sellPrice: 500, landedBom: 40, capex: 600, targetMonthlyUnits: 10 } },
        { id: "idea-b", name: "Idea Beta", oppStatus: "exploring", outputCapability: "API Feed", outputDomain: "digital", econ: { sellPrice: 200, landedBom: 10, capex: 200, targetMonthlyUnits: 10 } },
      ],
      entities: [
        { id: "ent-sup", name: "Vendor Co", role: "Vendor", leadTimeDays: 5 },
        { id: "ent-buy", name: "Buyer Co", role: "Buyer", leadTimeDays: 2 },
      ],
      resources: [
        { id: "res-1", name: "Test Rig", category: "equipment", resourceDomain: "physical", unitCost: 500 },
      ],
      equivalenceClasses: [
        { id: "eq-1", name: "Vendor Pool", domainKind: "provider", members: [{ memberType: "entity", memberId: "ent-sup" }] },
      ],
      stageAssignments: [
        { id: "sa-1", ideaId: "idea-a", stage: "sourcing", assigneeType: "entity", assigneeId: "ent-sup", equivalenceClassId: "eq-1", sequenceStep: 1 },
        { id: "sa-2", ideaId: "idea-a", stage: "build", assigneeType: "idea", assigneeId: "idea-b", sequenceStep: 2 },
        { id: "sa-3", ideaId: "idea-a", stage: "distribution", assigneeType: "entity", assigneeId: "ent-buy", sequenceStep: 3 },
      ],
      circuitFlows: [
        { id: "cf-1", ideaId: "idea-a", fromNodeType: "entity", fromNodeId: "ent-sup", toNodeType: "idea", toNodeId: "idea-a", flowType: "material", stage: "sourcing", unitValueUsd: 25, latencyDays: 3 },
        { id: "cf-2", ideaId: "idea-a", fromNodeType: "idea", fromNodeId: "idea-b", toNodeType: "idea", toNodeId: "idea-a", flowType: "data", stage: "build", unitValueUsd: 10, latencyDays: 1 },
        { id: "cf-3", ideaId: "idea-a", fromNodeType: "entity", fromNodeId: "ent-buy", toNodeType: "idea", toNodeId: "idea-a", flowType: "revenue", stage: "distribution", unitValueUsd: 500, latencyDays: 1 },
      ],
      thoughts: [{ id: "th-1", title: "Market spark", status: "raw", tags: ["api"] }],
      ideaLinks: [],
      canvasLayouts: [{ viewKey: "circuit", nodeKey: "idea:idea-a", x: 320, y: 180 }],
    },
  };

  for (const mode of ["circuit", "constellation", "quadrants", "focus"]) {
    const model = CircuitGraph.buildCanvasModel(sampleCtx, {}, { mode, focusIdeaId: "idea-a", clusterBy: "equivalence_class" });
    assert.equal(model.mode, mode, `buildCanvasModel mode=${mode}`);
    assert.ok(Array.isArray(model.nodes) && model.nodes.length >= 2, `mode=${mode} must emit nodes`);
    assert.ok(Array.isArray(model.edges), `mode=${mode} must emit edges`);
    if (mode === "constellation") {
      assert.ok(model.compounds.length >= 1, "constellation mode must produce compound containers");
    }
    if (mode === "circuit") {
      const pinned = model.nodes.find((n) => n.nodeKey === "idea:idea-a");
      assert.deepEqual(pinned?.pinnedPosition, { x: 320, y: 180 }, "circuit mode must attach pinnedPosition from canvasLayouts");
    }
    if (mode === "focus") {
      assert.equal(model.focusIdeaId, "idea-a");
      assert.ok(model.nodes.some((n) => n.nodeKey === "idea:idea-b"), "focus mode must include composed sub-idea");
    }
  }
});

console.log(JSON.stringify({ ok: true, passedCount: passed.length, passed }, null, 2));
