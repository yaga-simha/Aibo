// @ts-check
/**
 * Aibo Phase 2 — Interactive Node-Based Circuit & Patterns Canvas (Cytoscape.js + Semantic DOM)
 * UMD module (`window.VentureCircuitGraph` & `module.exports`).
 * 100% offline-first, zero hardcoded colors, zero emojis, zero sub-11px fonts.
 */
(function (root, factory) {
  const api = factory(root);
  if (root && typeof root === "object") root.VentureCircuitGraph = api;
  if (typeof window !== "undefined") window.VentureCircuitGraph = api;
  if (typeof module === "object" && module.exports) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : /** @type {any} */ (this), function (root) {
  "use strict";

  const KG_METRICS = Object.freeze({
    personal_edge: { label: "Personal Edge", short: "Edge" },
    market_pull: { label: "Market Pull", short: "Pull" },
    interest_fit: { label: "Interest Fit", short: "Interest" },
    confidence: { label: "Evidence Confidence", short: "Confidence" },
    feasibility: { label: "Feasibility Score", short: "Feasibility" },
    convergence: { label: "Convergence", short: "Convergence" }
  });

  const CANONICAL_STAGE_ORDER = Object.freeze({
    discovery: 1,
    sourcing: 2,
    prototype: 3,
    build: 4,
    pilot: 5,
    fulfillment: 6,
    distribution: 7,
    finance: 8,
    support: 9
  });

  const STAGE_ALIASES = Object.freeze({
    validation: "pilot",
    sales: "distribution"
  });

  const FLOW_TYPES = Object.freeze(["agency", "material", "data", "capital", "revenue"]);

  const VERDICT_META = Object.freeze({
    CLOSED_PROFITABLE: { label: "Closed · Profitable", cssClass: "is-closed-profitable", token: "--verdict-closed-profitable" },
    INTERNAL_DEMAND_SATISFIED: { label: "Closed · Internal Sub-Idea", cssClass: "is-internal-satisfied", token: "--verdict-internal-satisfied" },
    CLOSED_FRAGILE: { label: "Closed · Fragile", cssClass: "is-closed-fragile", token: "--verdict-closed-fragile" },
    CASH_STALLED: { label: "Cash Stalled", cssClass: "is-cash-stalled", token: "--verdict-cash-stalled" },
    OPEN_NO_SUPPLY: { label: "Open · No Supply", cssClass: "is-open-no-supply", token: "--verdict-open-supply" },
    OPEN_NO_DEMAND: { label: "Open · No Demand", cssClass: "is-open-no-demand", token: "--verdict-open-demand" }
  });

  let _dagreRegistered = false;

  function _getEngine() {
    if (root && root.VentureEngine) return root.VentureEngine;
    if (typeof require === "function") {
      try {
        return require("./engine.js");
      } catch (_) {
        return null;
      }
    }
    return null;
  }

  function _esc(txt) {
    return String(txt ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;");
  }

  function _normStage(stage) {
    const raw = String(stage || "build").trim().toLowerCase().replace(/[\s-]+/g, "_");
    const mapped = STAGE_ALIASES[raw] || raw;
    return Object.prototype.hasOwnProperty.call(CANONICAL_STAGE_ORDER, mapped) ? mapped : "build";
  }

  function _normMode(raw) {
    const m = String(raw || "circuit").trim().toLowerCase();
    if (m === "cluster" || m === "constellation") return "constellation";
    if (m === "quadrants" || m === "quadrant") return "quadrants";
    if (m === "focus") return "focus";
    return "circuit";
  }

  function _humanizeLabel(raw) {
    const str = String(raw || "").trim();
    if (!str) return "";
    return str
      .replace(/[_-]+/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .split(" ")
      .map((w) => (/^(AI|API|SLA|MCP|MOQ|ROI|B2B|CNC|IP|OK|SPOF)$/i.test(w) ? w.toUpperCase() : w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()))
      .join(" ");
  }

  function _hashUnit(str) {
    let h = 2166136261;
    const s = String(str || "");
    for (let i = 0; i < s.length; i += 1) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return ((h >>> 0) % 10000) / 10000;
  }

  function _isKilledOpp(c) {
    if (!c) return false;
    const st = String(c.oppStatus || c.status || "").trim().toLowerCase();
    if (st === "killed") return true;
    if (!st && c.reviewStatus === "dismissed") return true;
    return false;
  }

  function _classifyRoleGroup(role) {
    const eng = _getEngine();
    if (eng && typeof eng.classifyEntityRoleGroup === "function") {
      return eng.classifyEntityRoleGroup(role);
    }
    const r = String(role || "").trim().toLowerCase();
    if (["buyer", "customer", "client", "integrator"].includes(r)) return "demand";
    if (r === "financial provider") return "finance";
    if (r === "partner") return "enabling";
    if (r === "supply chain manager" || r === "distributor") return "supply_chain";
    return "supply";
  }

  function _inferFallbackFlowsForIdea(idea, stageAssignments, entitiesById, resourcesById) {
    const eng = _getEngine();
    if (eng && typeof eng.inferSequentialFallbackFlows === "function") {
      return eng.inferSequentialFallbackFlows(idea.id, stageAssignments, entitiesById, resourcesById) || [];
    }
    const saList = (stageAssignments || [])
      .filter((sa) => sa.ideaId === idea.id)
      .slice()
      .sort((a, b) => {
        const stepDiff = Number(a.sequenceStep || 99) - Number(b.sequenceStep || 99);
        if (stepDiff !== 0) return stepDiff;
        const stA = CANONICAL_STAGE_ORDER[_normStage(a.stage)] || 99;
        const stB = CANONICAL_STAGE_ORDER[_normStage(b.stage)] || 99;
        if (stA !== stB) return stA - stB;
        return String(a.id || "").localeCompare(String(b.id || ""));
      });

    const out = [];
    for (let i = 0; i < saList.length - 1; i += 1) {
      const cur = saList[i];
      const nxt = saList[i + 1];
      const curStage = _normStage(cur.stage);
      const nxtStage = _normStage(nxt.stage);
      const ent = cur.assigneeType === "entity" ? entitiesById.get(cur.assigneeId) : null;
      const res = cur.assigneeType === "resource" ? resourcesById.get(cur.assigneeId) : null;
      const rg = ent ? _classifyRoleGroup(ent.role) : "";
      let flowType = "material";
      if (curStage === "finance") flowType = "capital";
      else if (rg === "enabling" || rg === "supply_chain") flowType = "agency";
      else if (res && res.resourceDomain === "digital") flowType = "data";

      out.push({
        id: `cf-inf-${cur.id || i}-${nxt.id || i + 1}`,
        ideaId: idea.id,
        fromNodeType: cur.assigneeType || "entity",
        fromNodeId: cur.assigneeId || "",
        toNodeType: nxt.assigneeType || "entity",
        toNodeId: nxt.assigneeId || "",
        flowType,
        stage: nxtStage,
        label: _humanizeLabel(nxtStage),
        unitValueUsd: 0,
        latencyDays: Number(ent?.leadTimeDays || 0),
        isInferred: true
      });
    }

    for (let i = 0; i < saList.length; i += 1) {
      const sa = saList[i];
      if (sa.assigneeType !== "entity") continue;
      const ent = entitiesById.get(sa.assigneeId);
      const rg = ent ? _classifyRoleGroup(ent.role) : "";
      const st = _normStage(sa.stage);
      if (rg === "demand" || (st === "distribution" && rg !== "supply")) {
        out.push({
          id: `cf-inf-rev-${sa.id || i}`,
          ideaId: idea.id,
          fromNodeType: "entity",
          fromNodeId: sa.assigneeId,
          toNodeType: "idea",
          toNodeId: idea.id,
          flowType: "revenue",
          stage: st,
          label: "Revenue",
          unitValueUsd: Number(idea?.econ?.sellPrice || 0),
          latencyDays: 0,
          isInferred: true
        });
      }
    }
    return out;
  }

  function _lightweightEvaluateIdeaCircuit(idea, context, visited = new Set()) {
    const iid = String(idea?.id || "");
    if (!iid || visited.has(iid)) {
      return {
        ideaId: iid,
        verdict: "OPEN_NO_SUPPLY",
        circuitDefects: { missingHops: ["CYCLE_OR_MISSING"], spofFuses: [], highResistanceHops: [] },
        circuitCapex: Number(idea?.econ?.capex || 0),
        circuitDirectBom: Number(idea?.econ?.landedBom || 0),
        circuitVariableCost: Number(idea?.econ?.landedBom || 0),
        circuitLeadTimeDays: 30,
        amortizedCapexSavings: 0,
        impliedContributionMargin: 0,
        impliedGrossMarginPct: 0,
        impliedBreakEvenUnitsMo: null,
        circuitTotalCapitalAtRisk: Number(idea?.econ?.capex || 0),
        subIdeaIds: [],
        hasExplicitFlows: false,
        flowCount: 0,
        stageAssignmentCount: 0
      };
    }
    const nextVisited = new Set(visited);
    nextVisited.add(iid);

    const state = context || {};
    const entitiesById = new Map((state.entities || []).map((e) => [e.id, e]));
    const resourcesById = new Map((state.resources || []).map((r) => [r.id, r]));
    const eqById = new Map((state.equivalenceClasses || []).map((ec) => [ec.id, ec]));
    const candById = new Map((state.candidates || []).map((c) => [c.id, c]));

    const ideaAssignments = (state.stageAssignments || []).filter((sa) => sa.ideaId === iid);
    const explicitFlows = (state.circuitFlows || []).filter((cf) => cf.ideaId === iid);
    const activeFlows = explicitFlows.length
      ? explicitFlows
      : _inferFallbackFlowsForIdea(idea, state.stageAssignments || [], entitiesById, resourcesById);

    const supplyNodes = new Set();
    const demandNodes = new Set();
    const subIdeaIds = [];

    const classifyEndpoint = (nType, nId) => {
      const k = `${nType}:${nId}`;
      if (nType === "entity") {
        const ent = entitiesById.get(nId);
        const rg = _classifyRoleGroup(ent?.role || "");
        if (rg === "demand") demandNodes.add(k);
        else if (rg === "supply" || rg === "supply_chain" || rg === "enabling") supplyNodes.add(k);
      } else if (nType === "resource") {
        const res = resourcesById.get(nId);
        if (res?.resourceDomain !== "financial") supplyNodes.add(k);
      } else if (nType === "idea" && nId !== iid) {
        if (!subIdeaIds.includes(nId)) subIdeaIds.push(nId);
        supplyNodes.add(k);
      } else if (nType === "equivalence_class") {
        const ec = eqById.get(nId);
        if (ec?.domainKind === "buyer_segment") demandNodes.add(k);
        else supplyNodes.add(k);
      }
    };

    ideaAssignments.forEach((sa) => classifyEndpoint(sa.assigneeType, sa.assigneeId));
    activeFlows.forEach((cf) => {
      classifyEndpoint(cf.fromNodeType, cf.fromNodeId);
      classifyEndpoint(cf.toNodeType, cf.toNodeId);
      if (cf.flowType === "revenue") {
        if (cf.fromNodeType !== "idea" || cf.fromNodeId !== iid) demandNodes.add(`${cf.fromNodeType}:${cf.fromNodeId}`);
        else demandNodes.add(`${cf.toNodeType}:${cf.toNodeId}`);
      } else if (["material", "agency", "data"].includes(cf.flowType)) {
        if (cf.fromNodeType !== "idea" || cf.fromNodeId !== iid) supplyNodes.add(`${cf.fromNodeType}:${cf.fromNodeId}`);
      }
    });

    if (ideaAssignments.length === 0 && activeFlows.length === 0) {
      for (const le of idea?.linkedEntities || []) {
        if (le?.entityId) classifyEndpoint("entity", le.entityId);
      }
    }

    const spofFuses = [];
    for (const sa of ideaAssignments) {
      if (sa.equivalenceClassId) {
        const ec = eqById.get(sa.equivalenceClassId);
        if (ec && (ec.members || []).length <= 1) {
          spofFuses.push({ id: ec.id, name: ec.name || ec.id, stage: sa.stage });
        }
      } else if (sa.assigneeType === "equivalence_class") {
        const ec = eqById.get(sa.assigneeId);
        if (ec && (ec.members || []).length <= 1) {
          spofFuses.push({ id: ec.id, name: ec.name || ec.id, stage: sa.stage });
        }
      }
    }

    const highResistanceHops = [];
    for (const cf of explicitFlows) {
      if (Number(cf.latencyDays || 0) > 14) {
        highResistanceHops.push({ id: cf.id, reason: `Latency ${cf.latencyDays}d > 14d` });
      }
    }

    const missingHops = [];
    if (supplyNodes.size === 0) missingHops.push("NO_SUPPLY_NODE");
    if (demandNodes.size === 0) missingHops.push("NO_DEMAND_NODE");

    const econ = idea?.econ || {};
    const sellPrice = Math.max(0, Number(econ.sellPrice || 0));
    const landedBom = Math.max(0, Number(econ.landedBom || 0));
    const outMfg = Math.max(0, Number(econ.outsourcedMfg || 0));
    const pkgShip = Math.max(0, Number(econ.pkgShip || 0));
    const scrapPct = Math.max(0, Math.min(50, Number(econ.scrapPct || 0)));
    const flowVar = explicitFlows
      .filter((cf) => ["material", "agency", "data"].includes(cf.flowType))
      .reduce((s, cf) => s + Math.max(0, Number(cf.unitValueUsd || 0)), 0);
    const circuitDirectBom = Math.round(landedBom + flowVar);
    const circuitVariableCost = Math.round((circuitDirectBom + outMfg + pkgShip) * (1 + scrapPct / 100));
    const impliedContributionMargin = Math.round(sellPrice - circuitVariableCost);
    const impliedGrossMarginPct = sellPrice > 0 ? Math.round((impliedContributionMargin / sellPrice) * 1000) / 10 : 0;
    const circuitCapex = Math.max(0, Math.round(Number(econ.capex || 0)));

    let verdict = "CLOSED_PROFITABLE";
    if (missingHops.includes("NO_SUPPLY_NODE")) verdict = "OPEN_NO_SUPPLY";
    else if (missingHops.includes("NO_DEMAND_NODE")) verdict = "OPEN_NO_DEMAND";
    else if (impliedContributionMargin <= 0 || impliedGrossMarginPct < 15) verdict = "CASH_STALLED";
    else if (spofFuses.length > 0 || highResistanceHops.length > 0) verdict = "CLOSED_FRAGILE";

    for (const subId of subIdeaIds) {
      const subIdea = candById.get(subId);
      if (subIdea) {
        const subEval = _lightweightEvaluateIdeaCircuit(subIdea, context, nextVisited);
        if (subEval.verdict === "OPEN_NO_SUPPLY") verdict = "OPEN_NO_SUPPLY";
        else if (subEval.verdict === "OPEN_NO_DEMAND" && verdict !== "OPEN_NO_SUPPLY") verdict = "OPEN_NO_DEMAND";
        else if (subEval.verdict === "CASH_STALLED" && !verdict.startsWith("OPEN_")) verdict = "CASH_STALLED";
        else if (subEval.verdict === "CLOSED_FRAGILE" && verdict === "CLOSED_PROFITABLE") verdict = "CLOSED_FRAGILE";
      }
    }

    return {
      ideaId: iid,
      verdict,
      circuitDefects: { missingHops, spofFuses, highResistanceHops },
      circuitCapex,
      circuitDirectBom,
      circuitVariableCost,
      circuitLeadTimeDays: Number(idea?.paybackDays || 30),
      amortizedCapexSavings: 0,
      impliedContributionMargin,
      impliedGrossMarginPct,
      impliedBreakEvenUnitsMo: impliedContributionMargin > 0 ? Math.ceil(2000 / impliedContributionMargin) : null,
      circuitTotalCapitalAtRisk: circuitCapex + Math.max(0, Number(econ.initialInventory || 0)),
      subIdeaIds,
      hasExplicitFlows: explicitFlows.length > 0,
      flowCount: explicitFlows.length,
      stageAssignmentCount: ideaAssignments.length
    };
  }

  function _enrichMetrics(ctx, nodes, edges) {
    const state = ctx?.state || {};
    const Engine = _getEngine();
    const candMap = new Map((state.candidates || []).map((c) => [c.id, c]));
    const thMap = new Map((state.thoughts || []).map((t) => [t.id, t]));
    const dsOppMap = new Map((ctx?.decisionState?.opportunities || []).map((o) => [o.id, o]));
    const sg = state.selfGraph || {};
    const evs = state.evidenceLedger || [];
    const clamp = (v, lo = 4, hi = 96) => Math.max(lo, Math.min(hi, Math.round(Number(v) || 0)));

    nodes.forEach((n) => {
      if (n.type === "idea") {
        const c = candMap.get(n.id);
        const dsO = dsOppMap.get(n.id);
        const mcda = dsO?.scores
          || (c && Engine?.computeOpportunityMcda
            ? Engine.computeOpportunityMcda(c, sg, evs, state.validationBets, state.profile, state.buyers, state.experiments)
            : null)
          || { market_pull: 50, personal_edge: 50, interest_fit: 50, confidence: 25 };
        const ce = dsO?.constraints
          || (c && Engine?.evaluateSelfGraphConstraints
            ? Engine.evaluateSelfGraphConstraints(c, sg, state.profile)
            : { passes: n.passesConstraints !== false, advisories: [] });
        const pull = clamp(mcda.market_pull ?? 50);
        const edge = clamp(mcda.personal_edge ?? 50);
        const interest = clamp(mcda.interest_fit ?? 50);
        const conf = clamp(mcda.confidence ?? 25);
        const conv = clamp(0.35 * pull + 0.35 * edge + 0.30 * interest);
        const passes = ce.passes !== false;
        const advCount = (ce.advisories || []).length;
        const isDead = n.status === "killed";
        const feas = isDead ? 8 : clamp((passes ? 62 : 24) + edge * 0.22 + conf * 0.16 - advCount * 6, 8, 96);
        n.passesConstraints = passes;
        n.advisoriesCount = advCount;
        n.track = String(c?.track || dsO?.track || "Unassigned Track").trim() || "Unassigned Track";
        n.tags = Array.isArray(c?.leverageTags)
          ? c.leverageTags.map((t) => String(t || "").trim().toLowerCase()).filter(Boolean)
          : (n.tags || []);
        n.metrics = { market_pull: pull, personal_edge: edge, interest_fit: interest, confidence: conf, convergence: conv, feasibility: feas };
      } else if (n.type === "thought") {
        const th = thMap.get(n.id);
        const energy = clamp((Number(th?.energyScore || 4)) * 20, 20, 96);
        n.tags = Array.isArray(th?.tags)
          ? th.tags.map((t) => String(t || "").trim().toLowerCase()).filter(Boolean)
          : (n.tags || []);
        n.linkedIdeaIds = Array.from(new Set([
          ...(Array.isArray(th?.linkedIdeaIds) ? th.linkedIdeaIds : []),
          ...(th?.promotedIdeaId ? [th.promotedIdeaId] : [])
        ]));
        n.metrics = { market_pull: 50, personal_edge: 50, interest_fit: energy, confidence: 35, convergence: Math.round(energy * 0.65 + 18), feasibility: 56 };
      } else {
        n.tags = Array.isArray(n.tags) && n.tags.length ? n.tags : [String(n.id || "").trim().toLowerCase()].filter(Boolean);
        n.metrics = n.metrics || { market_pull: 50, personal_edge: 50, interest_fit: 60, confidence: 50, convergence: 55, feasibility: 60 };
      }
    });

    const byKey = new Map(nodes.map((n) => [n.nodeKey, n]));
    const adjIdeas = new Map();
    edges.forEach((e) => {
      const a = byKey.get(e.sourceKey);
      const b = byKey.get(e.targetKey);
      if (!a || !b) return;
      if (a.type === "idea" && b.type !== "idea") {
        if (!adjIdeas.has(b.nodeKey)) adjIdeas.set(b.nodeKey, []);
        adjIdeas.get(b.nodeKey).push(a);
      } else if (b.type === "idea" && a.type !== "idea") {
        if (!adjIdeas.has(a.nodeKey)) adjIdeas.set(a.nodeKey, []);
        adjIdeas.get(a.nodeKey).push(b);
      }
    });
    nodes.forEach((n) => {
      if (n.type === "idea") return;
      const peers = adjIdeas.get(n.nodeKey) || [];
      if (!peers.length) return;
      const avg = (k) => Math.round(peers.reduce((s, p) => s + (p.metrics?.[k] ?? 50), 0) / peers.length);
      n.metrics.market_pull = avg("market_pull");
      n.metrics.personal_edge = avg("personal_edge");
      n.metrics.confidence = avg("confidence");
      n.metrics.feasibility = avg("feasibility");
      n.metrics.convergence = avg("convergence");
      if (n.type === "theme") n.metrics.interest_fit = avg("interest_fit");
    });
  }

  /**
   * Pure deterministic builder producing all nodes, edges, compound containers,
   * quadrant bounds, circuit verdicts, and metrics for the 4 canvas modes.
   * @param {UiContext} ctx
   * @param {Record<string, any> | null | undefined} pat
   * @param {Record<string, any> | null | undefined} uiState
   * @returns {CanvasModel}
   */
  function buildCanvasModel(ctx, pat, uiState) {
    const state = ctx?.state || {};
    const ui = uiState || {};
    const mode = _normMode(ui.mode || ui.layoutMode);
    const Engine = _getEngine();

    const cands = Array.isArray(state.candidates) ? state.candidates : [];
    const thoughts = Array.isArray(state.thoughts) ? state.thoughts : [];
    const entities = Array.isArray(state.entities) ? state.entities : [];
    const resources = Array.isArray(state.resources) ? state.resources : [];
    const eqClasses = Array.isArray(state.equivalenceClasses) ? state.equivalenceClasses : [];
    const stageAssignments = Array.isArray(state.stageAssignments) ? state.stageAssignments : [];
    const explicitFlows = Array.isArray(state.circuitFlows)
      ? state.circuitFlows
      : (Array.isArray(pat?.circuitFlows) ? pat.circuitFlows : []);
    const links = Array.isArray(state.ideaLinks) ? state.ideaLinks : [];
    const canvasLayouts = Array.isArray(state.canvasLayouts)
      ? state.canvasLayouts
      : (Array.isArray(pat?.canvasLayouts) ? pat.canvasLayouts : []);
    const resGraph = pat?.resourceIntelligence || ctx?.resourceGraph || null;

    const entitiesById = new Map(entities.map((e) => [e.id, e]));
    const resourcesById = new Map(resources.map((r) => [r.id, r]));
    const eqById = new Map(eqClasses.map((ec) => [ec.id, ec]));

    // 1. Evaluate Circuit Continuity Verdicts for all candidates
    /** @type {Record<string, IdeaCircuitEvaluation>} */
    const circuitVerdictByIdea = {};
    const precomputedEvals = pat?.circuitEvaluations || ctx?.decisionState?.circuitEvaluations || {};
    const evalContext = {
      candidates: cands,
      entities,
      resources,
      equivalenceClasses: eqClasses,
      stageAssignments,
      circuitFlows: explicitFlows,
      profile: state.profile || {},
      selfGraph: state.selfGraph || {},
      meta: ctx?.meta || (Engine?.getMeta ? Engine.getMeta() : {})
    };
    for (const c of cands) {
      if (!c || !c.id) continue;
      if (precomputedEvals && precomputedEvals[c.id]) {
        circuitVerdictByIdea[c.id] = precomputedEvals[c.id];
      } else if (Engine && typeof Engine.evaluateIdeaCircuit === "function") {
        circuitVerdictByIdea[c.id] = Engine.evaluateIdeaCircuit(c, evalContext);
      } else {
        circuitVerdictByIdea[c.id] = _lightweightEvaluateIdeaCircuit(c, evalContext);
      }
    }

    // 2. Collect unified nodes
    const rawNodeMap = new Map();
    const resUnitMap = new Map(((resGraph?.units || []).map((u) => [u.unitKey, u])));

    const addNode = (node) => {
      if (!node || !node.nodeKey) return;
      const prev = rawNodeMap.get(node.nodeKey);
      rawNodeMap.set(node.nodeKey, prev ? { ...prev, ...node } : node);
    };

    for (const n of pat?.graph?.nodes || []) {
      addNode({ ...n });
    }

    for (const c of cands) {
      if (!c || !c.id) continue;
      const isDead = _isKilledOpp(c);
      const ev = circuitVerdictByIdea[c.id];
      addNode({
        nodeKey: `idea:${c.id}`,
        type: "idea",
        id: c.id,
        label: c.name || c.title || c.id,
        status: isDead ? "killed" : (c.oppStatus || "exploring"),
        verdict: ev?.verdict || "",
        passesConstraints: true,
        outputCapability: c.outputCapability || "",
        outputDomain: c.outputDomain || "",
        outputUnitCost: c.outputUnitCost ?? null,
        stages: stageAssignments.filter((sa) => sa.ideaId === c.id).map((sa) => _normStage(sa.stage)),
        equivalenceClassIds: (rawNodeMap.get(`idea:${c.id}`)?.equivalenceClassIds || [])
      });
    }

    for (const t of thoughts) {
      if (!t || !t.id || t.status === "archived") continue;
      addNode({
        nodeKey: `thought:${t.id}`,
        type: "thought",
        id: t.id,
        label: t.title || t.id,
        status: t.status || "raw",
        linkedResourceKeys: Array.isArray(t.linkedResourceKeys) ? t.linkedResourceKeys : [],
        passesConstraints: true
      });
    }

    for (const e of entities) {
      if (!e || !e.id) continue;
      const uk = `entity:${e.id}`;
      const ru = resUnitMap.get(uk);
      const rg = ru?.roleGroup || _classifyRoleGroup(e.role);
      addNode({
        nodeKey: uk,
        type: "entity",
        id: e.id,
        label: e.name || e.id,
        status: e.status || "Active",
        roleGroup: rg,
        roleOrCategory: e.role || "Supplier",
        resourceDomain: ru?.resourceDomain || (rg === "finance" ? "financial" : "operational"),
        reuseTier: ru?.reuseTier || "single",
        equivalenceClassIds: Array.isArray(e.equivalenceClassIds) ? e.equivalenceClassIds : (ru?.equivalenceClasses || []).map((ec) => ec.id),
        capabilityCategories: [...(e.capabilities || []).map((c) => c.category), ...(e.needs || []).map((n) => n.category)].filter(Boolean),
        stages: stageAssignments.filter((sa) => sa.assigneeType === "entity" && sa.assigneeId === e.id).map((sa) => _normStage(sa.stage)),
        passesConstraints: true
      });
    }

    for (const r of resources) {
      if (!r || !r.id) continue;
      const uk = `resource:${r.id}`;
      const ru = resUnitMap.get(uk);
      addNode({
        nodeKey: uk,
        type: "resource",
        id: r.id,
        label: r.name || r.id,
        status: r.status || (r.isStandalone ? "Standalone" : "Itemized"),
        roleGroup: ru?.roleGroup || (r.resourceDomain === "financial" ? "finance" : "physical"),
        roleOrCategory: r.category || "component",
        resourceDomain: r.resourceDomain || ru?.resourceDomain || "physical",
        reuseTier: ru?.reuseTier || "single",
        equivalenceClassIds: Array.isArray(r.equivalenceClassIds) ? r.equivalenceClassIds : (r.equivalenceClassId ? [r.equivalenceClassId] : []),
        stages: stageAssignments.filter((sa) => sa.assigneeType === "resource" && sa.assigneeId === r.id).map((sa) => _normStage(sa.stage)),
        passesConstraints: true
      });
    }

    const eqIdsReferenced = new Set();
    stageAssignments.forEach((sa) => {
      if (sa.assigneeType === "equivalence_class" && sa.assigneeId) eqIdsReferenced.add(sa.assigneeId);
      if (sa.equivalenceClassId) eqIdsReferenced.add(sa.equivalenceClassId);
    });
    explicitFlows.forEach((cf) => {
      if (cf.fromNodeType === "equivalence_class") eqIdsReferenced.add(cf.fromNodeId);
      if (cf.toNodeType === "equivalence_class") eqIdsReferenced.add(cf.toNodeId);
    });
    for (const ec of eqClasses) {
      if (!ec || !ec.id) continue;
      if (eqIdsReferenced.has(ec.id) || mode === "circuit" || mode === "focus" || mode === "constellation") {
        const mCnt = (ec.members || []).length;
        const depIdeas = new Set();
        const memKeySet = new Set((ec.members || []).map((m) => `${m.memberType}:${m.memberId}`));
        for (const sa of stageAssignments) {
          if (!sa || !sa.ideaId) continue;
          if (sa.equivalenceClassId === ec.id || (sa.assigneeType === "equivalence_class" && sa.assigneeId === ec.id) || memKeySet.has(`${sa.assigneeType}:${sa.assigneeId}`)) {
            depIdeas.add(sa.ideaId);
          }
        }
        const ph = Engine && typeof Engine.classifySwapPoolHealth === "function"
          ? Engine.classifySwapPoolHealth(mCnt, depIdeas.size)
          : (mCnt <= 0
            ? { status: "empty", label: "Empty Pool", isSpof: false }
            : (mCnt === 1
              ? (depIdeas.size >= 1 ? { status: "spof", label: "SPOF", isSpof: true } : { status: "single_unused", label: "Single-Source", isSpof: false })
              : { status: "redundant", label: "Redundant", isSpof: false }));
        addNode({
          nodeKey: `equivalence_class:${ec.id}`,
          type: "equivalence_class",
          id: ec.id,
          label: ec.name || ec.id,
          status: ph.status === "spof" ? "SPOF" : (ph.status === "single_unused" ? "Single-Source" : (ph.status === "empty" ? "Empty" : "Redundant")),
          poolHealth: ph.status,
          roleGroup: ec.domainKind === "buyer_segment" ? "demand" : "supply",
          roleOrCategory: ec.domainKind || "provider",
          equivalenceClassIds: [ec.id],
          memberCount: mCnt,
          passesConstraints: !ph.isSpof && ph.status !== "single_unused" && ph.status !== "empty"
        });
      }
    }

    // Track equivalenceClassIds on ideas composed into pools
    for (const ec of eqClasses) {
      for (const mem of ec.members || []) {
        const mk = `${mem.memberType}:${mem.memberId}`;
        const n = rawNodeMap.get(mk);
        if (n) {
          const prevEcs = Array.isArray(n.equivalenceClassIds) ? n.equivalenceClassIds : [];
          if (!prevEcs.includes(ec.id)) n.equivalenceClassIds = [...prevEcs, ec.id];
        }
      }
    }

    // 3. Collect all candidate edges (circuit flows + inferred flows + cross-links + stage assignments)
    const rawEdges = [];
    const seenEdgeIds = new Set();
    const ideasWithExplicitFlows = new Set(explicitFlows.map((cf) => cf.ideaId).filter(Boolean));

    const pushEdge = (edge) => {
      if (!edge || !edge.sourceKey || !edge.targetKey || edge.sourceKey === edge.targetKey) return;
      const eid = String(edge.id || `${edge.sourceKey}->${edge.targetKey}:${edge.flowType || edge.relation}`);
      if (seenEdgeIds.has(eid)) return;
      seenEdgeIds.add(eid);
      rawEdges.push({ ...edge, id: eid });
    };

    for (const cf of explicitFlows) {
      const fType = FLOW_TYPES.includes(cf.flowType) ? cf.flowType : "material";
      pushEdge({
        id: cf.id,
        ideaId: cf.ideaId,
        sourceKey: `${cf.fromNodeType}:${cf.fromNodeId}`,
        targetKey: `${cf.toNodeType}:${cf.toNodeId}`,
        flowType: fType,
        relation: fType,
        stage: _normStage(cf.stage),
        label: cf.label || _humanizeLabel(fType),
        unitValueUsd: Number(cf.unitValueUsd || 0),
        latencyDays: Number(cf.latencyDays || 0),
        strength: 5,
        isCircuitFlow: true,
        isInferred: false,
        note: cf.notes || ""
      });
    }

    for (const c of cands) {
      if (!c || !c.id || ideasWithExplicitFlows.has(c.id)) continue;
      const inferred = _inferFallbackFlowsForIdea(c, stageAssignments, entitiesById, resourcesById);
      for (const cf of inferred) {
        pushEdge({
          id: cf.id,
          ideaId: cf.ideaId,
          sourceKey: `${cf.fromNodeType}:${cf.fromNodeId}`,
          targetKey: `${cf.toNodeType}:${cf.toNodeId}`,
          flowType: FLOW_TYPES.includes(cf.flowType) ? cf.flowType : "material",
          relation: cf.flowType || "material",
          stage: _normStage(cf.stage),
          label: cf.label || _humanizeLabel(cf.stage),
          unitValueUsd: Number(cf.unitValueUsd || 0),
          latencyDays: Number(cf.latencyDays || 0),
          strength: 4,
          isCircuitFlow: true,
          isInferred: true,
          note: "Inferred sequential stage flow"
        });
      }
    }

    // Add stage assignment edges connecting assignee -> idea when no explicit circuit flow connects them directly
    for (const sa of stageAssignments) {
      if (!sa || !sa.ideaId || !sa.assigneeId) continue;
      const srcKey = `${sa.assigneeType}:${sa.assigneeId}`;
      const tgtKey = `idea:${sa.ideaId}`;
      const ent = sa.assigneeType === "entity" ? entitiesById.get(sa.assigneeId) : null;
      const rg = ent ? _classifyRoleGroup(ent.role) : "";
      const st = _normStage(sa.stage);
      const isDemand = rg === "demand";
      const flowType = st === "finance" ? "capital" : (isDemand ? "revenue" : (sa.assigneeType === "idea" ? "data" : (rg === "enabling" || rg === "supply_chain" ? "agency" : "material")));
      pushEdge({
        id: `sa-edge-${sa.id || `${srcKey}-${tgtKey}-${st}`}`,
        ideaId: sa.ideaId,
        sourceKey: isDemand ? tgtKey : srcKey,
        targetKey: isDemand ? srcKey : tgtKey,
        flowType,
        relation: sa.assigneeType === "idea" ? "composes_idea" : "provides_to",
        stage: st,
        label: _humanizeLabel(st),
        unitValueUsd: Number(sa.costEstimate || 0),
        latencyDays: Number(ent?.leadTimeDays || 0),
        strength: 4,
        isCircuitFlow: false,
        isStageEdge: true,
        isInferred: true
      });
    }

    for (const lk of links) {
      if (!lk || !lk.sourceId || !lk.targetId) continue;
      pushEdge({
        id: lk.id,
        sourceKey: `${lk.sourceType || "idea"}:${lk.sourceId}`,
        targetKey: `${lk.targetType || "idea"}:${lk.targetId}`,
        relation: lk.relation || "synergy",
        flowType: "",
        label: _humanizeLabel(lk.relation || "synergy"),
        note: lk.note || "",
        strength: Math.max(1, Math.min(5, Number(lk.strength || 3))),
        isCircuitFlow: false,
        isInferred: false
      });
    }

    for (const pe of pat?.graph?.edges || []) {
      pushEdge({
        id: pe.id,
        sourceKey: pe.sourceKey,
        targetKey: pe.targetKey,
        relation: pe.relation || "synergy",
        flowType: pe.flowType || "",
        label: pe.label || _humanizeLabel(pe.relation || "synergy"),
        note: pe.note || "",
        strength: Math.max(1, Math.min(5, Number(pe.strength || 3))),
        isCircuitFlow: Boolean(pe.isCircuitFlow),
        isInferred: Boolean(pe.isInferred)
      });
    }

    // 4. Resolve Focus Mode subgraph if mode === "focus"
    let focusIdeaId = String(ui.focusIdeaId || "").trim();
    if (mode === "focus" && !focusIdeaId) {
      const firstActive = cands.find((c) => !_isKilledOpp(c)) || cands[0];
      focusIdeaId = firstActive?.id || "";
    }

    let focusAllowedKeys = null;
    if (mode === "focus" && focusIdeaId) {
      focusAllowedKeys = new Set([`idea:${focusIdeaId}`]);
      const visitedIdeas = new Set();
      const queue = [focusIdeaId];
      while (queue.length) {
        const curId = queue.shift();
        if (!curId || visitedIdeas.has(curId)) continue;
        visitedIdeas.add(curId);
        focusAllowedKeys.add(`idea:${curId}`);

        for (const sa of stageAssignments) {
          if (sa.ideaId !== curId) continue;
          const ak = `${sa.assigneeType}:${sa.assigneeId}`;
          focusAllowedKeys.add(ak);
          if (sa.equivalenceClassId) focusAllowedKeys.add(`equivalence_class:${sa.equivalenceClassId}`);
          if (sa.assigneeType === "idea" && !visitedIdeas.has(sa.assigneeId)) queue.push(sa.assigneeId);
          if (sa.assigneeType === "equivalence_class" || sa.equivalenceClassId) {
            const ec = eqById.get(sa.assigneeType === "equivalence_class" ? sa.assigneeId : sa.equivalenceClassId);
            for (const m of ec?.members || []) {
              focusAllowedKeys.add(`${m.memberType}:${m.memberId}`);
              if (m.memberType === "idea" && !visitedIdeas.has(m.memberId)) queue.push(m.memberId);
            }
          }
        }

        for (const cf of explicitFlows) {
          if (cf.ideaId !== curId) continue;
          focusAllowedKeys.add(`${cf.fromNodeType}:${cf.fromNodeId}`);
          focusAllowedKeys.add(`${cf.toNodeType}:${cf.toNodeId}`);
          if (cf.fromNodeType === "idea" && !visitedIdeas.has(cf.fromNodeId)) queue.push(cf.fromNodeId);
        }
      }
      for (const lk of links) {
        const sk = `${lk.sourceType}:${lk.sourceId}`;
        const tk = `${lk.targetType}:${lk.targetId}`;
        if (sk === `idea:${focusIdeaId}`) focusAllowedKeys.add(tk);
        if (tk === `idea:${focusIdeaId}`) focusAllowedKeys.add(sk);
      }
    }

    // 5. Filter nodes
    const showKilled = ui.showKilled !== false;
    const showResources = ui.showResources !== false;
    const nodeFilter = String(ui.nodeFilter || "all");
    const minStrength = Math.max(1, Number(ui.minStrength || 1));
    const activeFlowTypes = Array.isArray(ui.activeFlowTypes) && ui.activeFlowTypes.length
      ? new Set(ui.activeFlowTypes)
      : null;

    let visibleNodes = [...rawNodeMap.values()].filter((n) => {
      if (focusAllowedKeys && !focusAllowedKeys.has(n.nodeKey)) return false;
      if (!showKilled && n.status === "killed" && n.nodeKey !== `idea:${focusIdeaId}`) return false;
      if (!showResources && (n.type === "entity" || n.type === "resource" || n.type === "equivalence_class")) return false;
      if (nodeFilter === "ideas" && n.type !== "idea") return false;
      if (nodeFilter === "thoughts" && n.type !== "thought") return false;
      if (nodeFilter === "ideas_thoughts" && n.type !== "idea" && n.type !== "thought") return false;
      if (nodeFilter === "resources" && n.type !== "entity" && n.type !== "resource" && n.type !== "equivalence_class") return false;
      return true;
    });

    if (mode === "constellation" && !ui.constellationShowAll && visibleNodes.length > 20) {
      const linked = new Set();
      rawEdges.forEach((e) => {
        linked.add(e.sourceKey);
        linked.add(e.targetKey);
      });
      const picked = visibleNodes.filter((n) => linked.has(n.nodeKey));
      if (picked.length < 20) {
        for (const n of visibleNodes) {
          if (picked.length >= 20) break;
          if (!linked.has(n.nodeKey)) picked.push(n);
        }
      }
      visibleNodes = picked;
    }

    let hiddenBenchCount = 0;
    const rawScope = String(/** @type {any} */ (ui).canvasScope || "all").trim().toLowerCase();
    const effectiveScope = mode === "circuit"
      ? (rawScope === "active_circuits" || (rawScope === "auto" && visibleNodes.length > 35 && rawEdges.length > 0) ? "active_circuits" : "all")
      : "all";
    if (effectiveScope === "active_circuits") {
      const linkedKeys = new Set();
      rawEdges.forEach((e) => {
        if (e.isCircuitFlow || e.isStageEdge || e.relation) {
          linkedKeys.add(e.sourceKey);
          linkedKeys.add(e.targetKey);
        }
      });
      const kept = visibleNodes.filter((n) => n.type === "idea" || linkedKeys.has(n.nodeKey));
      if (kept.length > 0) {
        hiddenBenchCount = Math.max(0, visibleNodes.length - kept.length);
        visibleNodes = kept;
      }
    }

    const nodeMap = new Map();
    const modelNodes = visibleNodes.map((n) => {
      const item = {
        ...n,
        shortLabel: String(n.label || n.id || "").length > 26 ? `${String(n.label || n.id).slice(0, 24)}…` : String(n.label || n.id || ""),
        degree: 0,
        pinnedPosition: null,
        parentCompoundId: null
      };
      nodeMap.set(item.nodeKey, item);
      return item;
    });

    const pairCounts = new Map();
    const modelEdges = [];
    for (const e of rawEdges) {
      if (!nodeMap.has(e.sourceKey) || !nodeMap.has(e.targetKey)) continue;
      if (mode === "focus" && e.ideaId && e.ideaId !== focusIdeaId && !focusAllowedKeys?.has(`idea:${e.ideaId}`)) continue;
      if (!e.isCircuitFlow && !e.isStageEdge && (e.strength || 3) < minStrength) continue;
      if (activeFlowTypes && e.flowType && !activeFlowTypes.has(e.flowType)) continue;
      const pk = e.sourceKey < e.targetKey ? `${e.sourceKey}|${e.targetKey}` : `${e.targetKey}|${e.sourceKey}`;
      const pIdx = pairCounts.get(pk) || 0;
      pairCounts.set(pk, pIdx + 1);
      modelEdges.push({ ...e, parallelIdx: pIdx });
      nodeMap.get(e.sourceKey).degree += 1;
      nodeMap.get(e.targetKey).degree += 1;
    }

    // Add shared theme nodes in constellation mode
    if (mode === "constellation" && ui.showThemes !== false && nodeFilter === "all") {
      for (const th of (pat?.recurringThemes || []).slice(0, 6)) {
        const memberKeys = [
          ...(th.ideaIds || []).map((id) => `idea:${id}`),
          ...(th.thoughtIds || []).map((id) => `thought:${id}`)
        ].filter((k) => nodeMap.has(k));
        const uniqueMembers = [...new Set(memberKeys)];
        if (uniqueMembers.length < 2) continue;
        const tKey = `theme:${th.theme}`;
        if (nodeMap.has(tKey)) continue;
        const themeNode = {
          nodeKey: tKey,
          type: "theme",
          id: th.theme,
          label: `#${th.theme}`,
          shortLabel: `#${th.theme}`,
          status: "theme",
          passesConstraints: true,
          degree: uniqueMembers.length,
          tags: [String(th.theme || "").toLowerCase()],
          pinnedPosition: null,
          parentCompoundId: null
        };
        nodeMap.set(tKey, themeNode);
        modelNodes.push(themeNode);
        uniqueMembers.forEach((mk) => {
          modelEdges.push({
            id: `th-edge-${th.theme}-${mk}`,
            sourceKey: tKey,
            targetKey: mk,
            relation: "shared_theme",
            flowType: "",
            label: `#${th.theme}`,
            note: `Shared theme #${th.theme}`,
            strength: Math.min(4, Math.max(2, Math.round(uniqueMembers.length / 2) + 1)),
            implicit: true,
            isCircuitFlow: false,
            parallelIdx: 0
          });
          nodeMap.get(mk).degree += 1;
        });
      }
    }

    _enrichMetrics(ctx, modelNodes, modelEdges);

    // 6. Attach pinned positions from canvasLayouts
    const viewKey = mode === "focus" && focusIdeaId ? `focus:${focusIdeaId}` : mode;
    const layoutByNode = new Map();
    for (const lay of canvasLayouts) {
      if (!lay || !lay.nodeKey) continue;
      if (lay.viewKey === viewKey || (!layoutByNode.has(lay.nodeKey) && lay.viewKey === `patterns:${mode}`)) {
        const lx = Number(lay.x);
        const ly = Number(lay.y);
        if (Number.isFinite(lx) && Number.isFinite(ly)) {
          layoutByNode.set(lay.nodeKey, { x: lx, y: ly });
        }
      }
    }
    let pinnedCount = 0;
    for (const n of modelNodes) {
      const p = layoutByNode.get(n.nodeKey);
      if (p) {
        n.pinnedPosition = p;
        pinnedCount += 1;
      }
    }

    // 7. Build Compound Parent Containers in Constellation Mode
    const collapsedSet = new Set(Array.isArray(ui.collapsedCompounds) ? ui.collapsedCompounds : [...(ui.collapsedCompounds || [])]);
    /** @type {CanvasCompound[]} */
    const compounds = [];
    if (mode === "constellation") {
      const clusterBy = String(ui.clusterBy || "equivalence_class");
      const adj = new Map();
      modelNodes.forEach((n) => adj.set(n.nodeKey, []));
      modelEdges.forEach((e) => {
        adj.get(e.sourceKey)?.push(e.targetKey);
        adj.get(e.targetKey)?.push(e.sourceKey);
      });

      const groupMap = new Map();
      const addToGroup = (gKey, gLabel, n) => {
        if (!groupMap.has(gKey)) groupMap.set(gKey, { key: gKey, label: gLabel, memberKeys: [] });
        const g = groupMap.get(gKey);
        if (!g.memberKeys.includes(n.nodeKey)) g.memberKeys.push(n.nodeKey);
      };

      if (clusterBy === "connectedness") {
        const visited = new Set();
        let compIdx = 0;
        for (const n of modelNodes) {
          if (visited.has(n.nodeKey)) continue;
          const comp = [];
          const q = [n.nodeKey];
          visited.add(n.nodeKey);
          while (q.length) {
            const cur = q.shift();
            comp.push(cur);
            for (const nxt of adj.get(cur) || []) {
              if (!visited.has(nxt)) {
                visited.add(nxt);
                q.push(nxt);
              }
            }
          }
          if (comp.length >= 2) {
            compIdx += 1;
            const ideaMember = comp.map((k) => nodeMap.get(k)).find((m) => m?.type === "idea");
            const themeMember = comp.map((k) => nodeMap.get(k)).find((m) => m?.type === "theme");
            const lbl = themeMember ? themeMember.label : (ideaMember ? `Circuit: ${ideaMember.shortLabel}` : `Cluster ${compIdx}`);
            const gKey = `conn:${compIdx}`;
            comp.forEach((k) => addToGroup(gKey, lbl, nodeMap.get(k)));
          }
        }
      } else {
        const tagFreq = new Map();
        modelNodes.forEach((n) => (n.tags || []).forEach((tg) => tagFreq.set(tg, (tagFreq.get(tg) || 0) + 1)));

        for (const n of modelNodes) {
          if (clusterBy === "equivalence_class") {
            const ecs = n.equivalenceClassIds || [];
            if (ecs.length) {
              const ec = eqById.get(ecs[0]);
              addToGroup(`eq:${ecs[0]}`, ec?.name || ecs[0], n);
            } else {
              addToGroup("eq:__unassigned", "Unassigned Pool", n);
            }
          } else if (clusterBy === "resource_role") {
            const rg = n.roleGroup || (n.type === "idea" ? "ideas" : (n.type === "thought" ? "sparks" : "supply"));
            const lblMap = { supply: "Supply & Fulfillment", demand: "Demand & Buyers", finance: "Finance & Capital", supply_chain: "Supply Chain & 3PL", enabling: "Partners", physical: "Physical Assets", digital: "Digital Assets", ideas: "Ideas", sparks: "Thoughts & Sparks" };
            addToGroup(`rr:${rg}`, lblMap[rg] || _humanizeLabel(rg), n);
          } else if (clusterBy === "idea_stage") {
            const st = (n.stages && n.stages[0]) ? _normStage(n.stages[0]) : (n.type === "idea" ? "pilot" : "discovery");
            addToGroup(`st:${st}`, _humanizeLabel(st), n);
          } else if (clusterBy === "capability_need") {
            const caps = n.capabilityCategories || [];
            if (caps.length) addToGroup(`cap:${caps[0]}`, _humanizeLabel(caps[0]), n);
            else if (n.type === "resource") addToGroup(`cap:${n.roleOrCategory || "asset"}`, _humanizeLabel(n.roleOrCategory || "Asset"), n);
            else addToGroup("cap:__general", "General Ideas & Sparks", n);
          } else if (clusterBy === "reuse_tier") {
            const rt = n.reuseTier || (n.degree >= 3 ? "hub" : (n.degree >= 2 ? "shared" : "single"));
            const rtLabels = { hub: "Core Hub (3+)", shared: "Shared (2)", single: "Single-Idea", bench: "Ready on Bench" };
            addToGroup(`rt:${rt}`, rtLabels[rt] || _humanizeLabel(rt), n);
          } else if (clusterBy === "theme") {
            const tags = n.tags || [];
            if (tags.length) {
              const best = tags.slice().sort((a, b) => (tagFreq.get(b) || 0) - (tagFreq.get(a) || 0) || a.localeCompare(b))[0];
              addToGroup(`theme:${best}`, `#${best}`, n);
            } else {
              addToGroup("theme:__untagged", "Untagged", n);
            }
          } else if (clusterBy === "thought") {
            if (n.type === "thought") addToGroup(n.nodeKey, `Spark: ${n.shortLabel}`, n);
            else {
              const linkedTh = (adj.get(n.nodeKey) || []).map((k) => nodeMap.get(k)).find((p) => p?.type === "thought");
              if (linkedTh) addToGroup(linkedTh.nodeKey, `Spark: ${linkedTh.shortLabel}`, n);
              else addToGroup("thought:__independent", "Independent Nodes", n);
            }
          } else if (clusterBy === "track") {
            const trk = n.track || (adj.get(n.nodeKey) || []).map((k) => nodeMap.get(k)).find((p) => p?.type === "idea")?.track || "Shared & Sparks";
            addToGroup(`track:${trk}`, trk, n);
          } else if (clusterBy === "feasibility") {
            if (n.status === "killed") addToGroup("feas:killed", "Graveyard", n);
            else if (n.passesConstraints === false) addToGroup("feas:over", "Over Limit", n);
            else addToGroup("feas:ok", "Feasible", n);
          }
        }
      }

      for (const grp of groupMap.values()) {
        const compId = `comp:${grp.key}`;
        const collapsed = collapsedSet.has(grp.key);
        compounds.push({
          id: compId,
          key: grp.key,
          label: grp.label,
          memberKeys: grp.memberKeys,
          collapsed,
          count: grp.memberKeys.length
        });
        for (const mk of grp.memberKeys) {
          const mn = nodeMap.get(mk);
          if (mn) mn.parentCompoundId = compId;
        }
      }
    }

    // 8. Compute deterministic layout coordinates (Quadrants / Circuit LR / Constellation)
    const W = 960;
    const H = 560;
    const quadrantBounds = {
      width: W,
      height: H,
      plotLeft: 74,
      plotRight: W - 46,
      plotTop: 66,
      plotBot: H - 78,
      plotW: W - 120,
      plotH: H - 144,
      xAxis: String(ui.xAxis || "personal_edge"),
      yAxis: String(ui.yAxis || "market_pull")
    };

    if (mode === "quadrants") {
      const { plotLeft, plotRight, plotTop, plotBot, plotW, plotH, xAxis, yAxis } = quadrantBounds;
      const toX = (v) => plotLeft + (Math.max(4, Math.min(96, Number(v) || 50)) / 100) * plotW;
      const toY = (v) => plotBot - (Math.max(4, Math.min(96, Number(v) || 50)) / 100) * plotH;
      const pts = modelNodes.map((n) => {
        if (n.pinnedPosition) return { n, x: n.pinnedPosition.x, y: n.pinnedPosition.y, pinned: true };
        const ax = toX(n.metrics?.[xAxis] ?? 50);
        const ay = toY(n.metrics?.[yAxis] ?? 50);
        return {
          n,
          x: ax + (_hashUnit(`${n.nodeKey}:qx`) - 0.5) * 14,
          y: ay + (_hashUnit(`${n.nodeKey}:qy`) - 0.5) * 14,
          pinned: false
        };
      });
      for (let iter = 0; iter < 40; iter += 1) {
        for (let i = 0; i < pts.length; i += 1) {
          for (let j = i + 1; j < pts.length; j += 1) {
            const a = pts[i];
            const b = pts[j];
            let dx = b.x - a.x;
            let dy = b.y - a.y;
            let d = Math.hypot(dx, dy);
            if (d < 1) { dx = 1; dy = 0.4; d = 1.08; }
            if (d < 42) {
              const push = (42 - d) * 0.35;
              const ux = dx / d;
              const uy = dy / d;
              if (!a.pinned) { a.x -= ux * push; a.y -= uy * push; }
              if (!b.pinned) { b.x += ux * push; b.y += uy * push; }
            }
          }
        }
        pts.forEach((p) => {
          if (!p.pinned) {
            p.x = Math.round(Math.max(plotLeft + 16, Math.min(plotRight - 16, p.x)) * 10) / 10;
            p.y = Math.round(Math.max(plotTop + 16, Math.min(plotBot - 16, p.y)) * 10) / 10;
          }
        });
      }
      pts.forEach((p) => { p.n.x = p.x; p.n.y = p.y; });
    } else if (mode === "circuit" || mode === "focus") {
      // Layered left-to-right columns for deterministic fallback coords
      const cols = [[], [], [], []];
      modelNodes.forEach((n) => {
        if (n.type === "thought" || (n.type === "entity" && n.roleGroup !== "demand") || n.type === "resource") cols[0].push(n);
        else if (n.type === "equivalence_class") cols[1].push(n);
        else if (n.type === "idea") cols[2].push(n);
        else cols[3].push(n);
      });
      cols.forEach((col, ci) => {
        const cx = 120 + ci * 240;
        const stepY = Math.max(68, (H - 120) / Math.max(1, col.length));
        col.forEach((n, ri) => {
          if (n.pinnedPosition) {
            n.x = n.pinnedPosition.x;
            n.y = n.pinnedPosition.y;
          } else {
            n.x = cx;
            n.y = Math.round((80 + (ri + 0.5) * Math.min(92, stepY)) * 10) / 10;
          }
        });
      });
    } else {
      // Constellation deterministic spring layout (preserves stronger-edge shorter-distance invariant)
      const pts = modelNodes.map((n, idx) => {
        if (n.pinnedPosition) return { n, x: n.pinnedPosition.x, y: n.pinnedPosition.y, vx: 0, vy: 0, fx: 0, fy: 0, pinned: true };
        const angle = (idx / Math.max(1, modelNodes.length)) * Math.PI * 2;
        const rad = 160 + _hashUnit(n.nodeKey) * 70;
        return { n, x: W / 2 + Math.cos(angle) * rad, y: H / 2 + Math.sin(angle) * rad * 0.72, vx: 0, vy: 0, fx: 0, fy: 0, pinned: false };
      });
      const ptMap = new Map(pts.map((p) => [p.n.nodeKey, p]));
      for (let iter = 0; iter < 120; iter += 1) {
        const t = 1 - iter / 120;
        const step = 0.08 + 0.28 * t;
        pts.forEach((p) => { p.fx = 0; p.fy = 0; });
        for (let i = 0; i < pts.length; i += 1) {
          for (let j = i + 1; j < pts.length; j += 1) {
            const a = pts[i];
            const b = pts[j];
            let dx = b.x - a.x;
            let dy = b.y - a.y;
            let d2 = dx * dx + dy * dy;
            if (d2 < 1) { dx = Math.cos(i + j + 0.3); dy = Math.sin(i + j + 0.3); d2 = 1; }
            const d = Math.sqrt(d2);
            let f = 2200 / (d2 + 360);
            if (d < 64) f += (64 - d) * 0.3;
            const ux = dx / d;
            const uy = dy / d;
            a.fx -= ux * f; a.fy -= uy * f;
            b.fx += ux * f; b.fy += uy * f;
          }
        }
        modelEdges.forEach((e) => {
          const a = ptMap.get(e.sourceKey);
          const b = ptMap.get(e.targetKey);
          if (!a || !b) return;
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const d = Math.max(1, Math.hypot(dx, dy));
          const s = Math.max(1, Math.min(5, Number(e.strength || 3)));
          const target = Math.round(196 - (s - 1) * 32);
          const k = 0.1 + (s - 1) * 0.045;
          const f = (d - target) * k;
          const ux = dx / d;
          const uy = dy / d;
          a.fx += ux * f; a.fy += uy * f;
          b.fx -= ux * f; b.fy -= uy * f;
        });
        pts.forEach((p) => {
          if (p.pinned) return;
          p.fx += (W / 2 - p.x) * 0.02;
          p.fy += (H / 2 - p.y) * 0.025;
          p.vx = (p.vx + p.fx * step) * 0.72;
          p.vy = (p.vy + p.fy * step) * 0.72;
          p.x = Math.max(64, Math.min(W - 64, p.x + p.vx));
          p.y = Math.max(64, Math.min(H - 64, p.y + p.vy));
        });
      }
      pts.forEach((p) => {
        p.n.x = Math.round(p.x * 10) / 10;
        p.n.y = Math.round(p.y * 10) / 10;
      });
    }

    // 9. Aggregate summary metrics
    let closedCount = 0;
    let fragileCount = 0;
    let stalledCount = 0;
    let openCount = 0;
    Object.values(circuitVerdictByIdea).forEach((ev) => {
      if (ev.verdict === "CLOSED_PROFITABLE" || ev.verdict === "INTERNAL_DEMAND_SATISFIED") closedCount += 1;
      else if (ev.verdict === "CLOSED_FRAGILE") fragileCount += 1;
      else if (ev.verdict === "CASH_STALLED") stalledCount += 1;
      else if (String(ev.verdict || "").startsWith("OPEN_")) openCount += 1;
    });

    return /** @type {any} */ ({
      mode,
      focusIdeaId,
      viewKey,
      nodes: modelNodes,
      edges: modelEdges,
      compounds,
      quadrantBounds,
      circuitVerdictByIdea,
      shockOverlay: /** @type {any} */ (ui).shockOverlay || null,
      metrics: {
        nodeCount: modelNodes.length,
        edgeCount: modelEdges.length,
        compoundCount: compounds.length,
        closedCount,
        fragileCount,
        stalledCount,
        openCount,
        pinnedCount,
        explicitFlowCount: explicitFlows.length,
        hiddenBenchCount,
        effectiveScope
      }
    });
  }

  function _readThemeTokens(rootEl) {
    const doc = (rootEl && rootEl.ownerDocument) || (typeof document !== "undefined" ? document : null);
    const getCS = typeof getComputedStyle === "function"
      ? getComputedStyle
      : (root && typeof root.getComputedStyle === "function" ? root.getComputedStyle.bind(root) : null);
    if (!doc || !getCS) return {};
    const targetEl = rootEl || doc.documentElement;
    if (!targetEl) return {};
    const cs = getCS(targetEl);
    const mountParent = (rootEl && rootEl !== doc.documentElement && typeof rootEl.appendChild === "function")
      ? rootEl
      : (doc.body || doc.documentElement || null);
    const mountCs = (mountParent && mountParent !== targetEl) ? getCS(mountParent) : cs;

    let probe = null;
    if (mountParent && typeof doc.createElement === "function" && typeof mountParent.appendChild === "function") {
      try {
        const el = doc.createElement("span");
        if (el && el.style) {
          el.style.position = "absolute";
          el.style.visibility = "hidden";
          el.style.pointerEvents = "none";
          mountParent.appendChild(el);
          probe = el;
        }
      } catch (_err) {
        probe = null;
      }
    }

    const get = (name) => {
      const hasGetProp = Boolean(
        (cs && typeof cs.getPropertyValue === "function") ||
        (mountCs && typeof mountCs.getPropertyValue === "function")
      );
      const rawRoot = cs && typeof cs.getPropertyValue === "function" ? String(cs.getPropertyValue(name) || "").trim() : "";
      const rawMount = !rawRoot && mountCs && typeof mountCs.getPropertyValue === "function"
        ? String(mountCs.getPropertyValue(name) || "").trim()
        : "";
      const raw = rawRoot || rawMount;
      if (hasGetProp && !raw) return "";

      if (probe) {
        try {
          probe.style.color = "";
          probe.style.color = `var(${name})`;
          const resolved = String(getCS(probe)?.color || "").trim();
          if (resolved && !/^light-dark\s*\(/i.test(resolved) && !/^var\s*\(/i.test(resolved)) {
            return resolved;
          }
        } catch (_err) {
          // fall back to computed property value below
        }
      }
      return raw;
    };

    try {
      return {
        ink: get("--ink"),
        muted: get("--muted"),
        surface: get("--surface"),
        elevated: get("--elevated"),
        border: get("--border-strong"),
        cyan: get("--cyan"),
        emerald: get("--emerald"),
        amber: get("--amber"),
        crimson: get("--crimson"),
        violet: get("--violet"),
        nodeBg: get("--kg-node-bg") || get("--elevated"),
        nodeBorder: get("--kg-node-border") || get("--border-strong"),
        labelBg: get("--kg-label-bg") || get("--surface"),
        compoundBg: get("--kg-compound-bg") || get("--cyan-soft"),
        compoundBorder: get("--kg-compound-border") || get("--cyan-border"),
        verdictClosedProfitable: get("--verdict-closed-profitable") || get("--emerald"),
        verdictInternalSatisfied: get("--verdict-internal-satisfied") || get("--cyan"),
        verdictClosedFragile: get("--verdict-closed-fragile") || get("--amber"),
        verdictCashStalled: get("--verdict-cash-stalled") || get("--crimson"),
        verdictOpenSupply: get("--verdict-open-supply") || get("--crimson"),
        verdictOpenDemand: get("--verdict-open-demand") || get("--amber"),
        flowAgency: get("--flow-agency") || get("--violet"),
        flowMaterial: get("--flow-material") || get("--cyan"),
        flowData: get("--flow-data") || get("--cyan"),
        flowCapital: get("--flow-capital") || get("--amber"),
        flowRevenue: get("--flow-revenue") || get("--emerald")
      };
    } finally {
      if (probe) {
        try {
          if (typeof probe.remove === "function") probe.remove();
          else if (mountParent && typeof mountParent.removeChild === "function") mountParent.removeChild(probe);
        } catch (_err) {
          // ignore cleanup failures on minimal DOM mocks
        }
      }
    }
  }

  function _syncZoomClasses(cy) {
    if (!cy || cy.destroyed?.()) return 1;
    const z = cy.zoom();
    cy.nodes().forEach((cn) => {
      const isIdea = cn.data("nodeType") === "idea" || Boolean(cn.data("isCompound"));
      cn.toggleClass("is-zoomed-out", !isIdea && z < 0.42);
    });
    cy.edges().toggleClass("is-zoomed-in", false);
    return z;
  }

  function _layoutCircuitLandscapeGrid(cy, model, pinnedNodes) {
    if (!cy || cy.destroyed?.() || !model || !Array.isArray(model.nodes)) return false;
    const pinnedSet = new Set();
    if (pinnedNodes && typeof pinnedNodes.forEach === "function") {
      pinnedNodes.forEach((n) => pinnedSet.add(n.id()));
    }
    const visibleNodes = (model.nodes || []).filter((n) => n && n.nodeKey && !pinnedSet.has(n.nodeKey));
    const ideaNodes = visibleNodes.filter((n) => n.type === "idea");
    if (!ideaNodes.length) return false;

    const edges = Array.isArray(model.edges) ? model.edges : [];
    const ideaKeySet = new Set(ideaNodes.map((n) => n.nodeKey));
    const nodeByKey = new Map(visibleNodes.map((n) => [n.nodeKey, n]));

    // Order ideas: active first (topologically upstream sub-ideas right before consumers), killed last
    const parentDeps = new Map(ideaNodes.map((n) => [n.nodeKey, new Set()]));
    for (const e of edges) {
      if (ideaKeySet.has(e.sourceKey) && ideaKeySet.has(e.targetKey) && e.sourceKey !== e.targetKey) {
        parentDeps.get(e.targetKey)?.add(e.sourceKey);
      }
    }
    const orderedIdeas = [];
    const placedIdeas = new Set();
    const sortedBase = ideaNodes.slice().sort((a, b) => {
      const aKill = a.status === "killed" ? 1 : 0;
      const bKill = b.status === "killed" ? 1 : 0;
      if (aKill !== bKill) return aKill - bKill;
      const aOut = (parentDeps.get(a.nodeKey)?.size || 0);
      const bOut = (parentDeps.get(b.nodeKey)?.size || 0);
      if (aOut !== bOut) return aOut - bOut;
      return String(a.label || a.id).localeCompare(String(b.label || b.id));
    });
    for (const cand of sortedBase) {
      if (placedIdeas.has(cand.nodeKey)) continue;
      // Place upstream sub-ideas first so composed pairs sit side-by-side left-to-right
      for (const depKey of parentDeps.get(cand.nodeKey) || []) {
        const depNode = nodeByKey.get(depKey);
        if (depNode && !placedIdeas.has(depKey)) {
          orderedIdeas.push(depNode);
          placedIdeas.add(depKey);
        }
      }
      orderedIdeas.push(cand);
      placedIdeas.add(cand.nodeKey);
    }

    // Assign every non-idea visible node to its primary anchor idea (upstream vs downstream)
    const buckets = new Map(orderedIdeas.map((n) => [n.nodeKey, { idea: n, upstream: [], downstream: [] }]));
    const assigned = new Set(orderedIdeas.map((n) => n.nodeKey));

    for (const n of visibleNodes) {
      if (assigned.has(n.nodeKey)) continue;
      let bestIdeaKey = "";
      let bestPriority = -1;
      let isDownstream = false;
      for (const e of edges) {
        let ik = "";
        let down = false;
        if (e.sourceKey === n.nodeKey && ideaKeySet.has(e.targetKey)) {
          ik = e.targetKey;
          down = e.flowType === "revenue" || n.roleGroup === "demand";
        } else if (e.targetKey === n.nodeKey && ideaKeySet.has(e.sourceKey)) {
          ik = e.sourceKey;
          down = true;
        }
        if (!ik) continue;
        const pri = (e.isCircuitFlow ? 4 : (e.isStageEdge ? 3 : 1)) + (nodeByKey.get(ik)?.status !== "killed" ? 2 : 0);
        if (pri > bestPriority) {
          bestPriority = pri;
          bestIdeaKey = ik;
          isDownstream = down;
        }
      }
      if (bestIdeaKey && buckets.has(bestIdeaKey)) {
        const b = buckets.get(bestIdeaKey);
        if (isDownstream) b.downstream.push(n);
        else b.upstream.push(n);
        assigned.add(n.nodeKey);
      }
    }

    // Also attach 2nd-hop nodes (e.g., vendor -> swap_pool -> idea or provider -> asset -> idea) to their neighbor's bucket
    let progressed = true;
    let passes = 0;
    while (progressed && passes < 2) {
      progressed = false;
      passes += 1;
      for (const n of visibleNodes) {
        if (assigned.has(n.nodeKey)) continue;
        for (const e of edges) {
          const peerKey = e.sourceKey === n.nodeKey ? e.targetKey : (e.targetKey === n.nodeKey ? e.sourceKey : "");
          if (!peerKey || !assigned.has(peerKey)) continue;
          let targetBucket = null;
          for (const b of buckets.values()) {
            if (b.upstream.some((x) => x.nodeKey === peerKey) || b.downstream.some((x) => x.nodeKey === peerKey)) {
              targetBucket = b;
              break;
            }
          }
          if (targetBucket) {
            if (n.roleGroup === "demand") targetBucket.downstream.push(n);
            else targetBucket.upstream.push(n);
            assigned.add(n.nodeKey);
            progressed = true;
            break;
          }
        }
      }
    }

    const unlinked = visibleNodes.filter((n) => !assigned.has(n.nodeKey));

    // Layout each Idea cell compactly left-to-right (splitting >4 upstream nodes into 2 sub-columns)
    const nodeGapY = 74;
    const subColGapX = 142;
    const mainColGapX = 166;
    const cells = orderedIdeas.map((idea) => {
      const b = buckets.get(idea.nodeKey);
      const up = b.upstream;
      const down = b.downstream;
      const upCols = up.length > 4 ? 2 : (up.length > 0 ? 1 : 0);
      const upRows = upCols === 2 ? Math.ceil(up.length / 2) : up.length;
      const downRows = down.length;
      const maxRows = Math.max(1, upRows, downRows);
      const cellH = Math.max(110, (maxRows - 1) * nodeGapY + 72);
      const midY = cellH / 2;

      const positions = [];
      let curX = 68;
      if (upCols === 2) {
        const leftCount = Math.ceil(up.length / 2);
        const colA = up.slice(0, leftCount);
        const colB = up.slice(leftCount);
        colA.forEach((un, i) => {
          const yOff = (i - (colA.length - 1) / 2) * nodeGapY;
          positions.push({ key: un.nodeKey, x: curX, y: midY + yOff });
        });
        curX += subColGapX;
        colB.forEach((un, i) => {
          const yOff = (i - (colB.length - 1) / 2) * nodeGapY;
          positions.push({ key: un.nodeKey, x: curX, y: midY + yOff });
        });
        curX += mainColGapX;
      } else if (upCols === 1) {
        up.forEach((un, i) => {
          const yOff = (i - (up.length - 1) / 2) * nodeGapY;
          positions.push({ key: un.nodeKey, x: curX, y: midY + yOff });
        });
        curX += mainColGapX;
      }

      positions.push({ key: idea.nodeKey, x: curX, y: midY });
      let cellW = curX + 74;

      if (down.length > 0) {
        curX += mainColGapX;
        down.forEach((dn, i) => {
          const yOff = (i - (down.length - 1) / 2) * nodeGapY;
          positions.push({ key: dn.nodeKey, x: curX, y: midY + yOff });
        });
        cellW = curX + 74;
      }

      return { w: cellW, h: cellH, positions };
    });

    // Arrange cells in a balanced 2-column landscape grid
    const gridCols = cells.length >= 2 ? 2 : 1;
    const colGap = 112;
    const rowGap = 78;
    const colWidths = new Array(gridCols).fill(0);
    cells.forEach((cell, idx) => {
      const c = idx % gridCols;
      colWidths[c] = Math.max(colWidths[c], cell.w);
    });
    const colStartX = [];
    let accX = 0;
    for (let c = 0; c < gridCols; c++) {
      colStartX.push(accX);
      accX += colWidths[c] + colGap;
    }
    const totalGridW = Math.max(920, accX - colGap);

    let curRowY = 0;
    for (let rStart = 0; rStart < cells.length; rStart += gridCols) {
      const rowCells = cells.slice(rStart, rStart + gridCols);
      const rowH = Math.max(...rowCells.map((c) => c.h));
      rowCells.forEach((cell, cIdx) => {
        const ox = colStartX[cIdx];
        const oy = curRowY + (rowH - cell.h) / 2;
        for (const p of cell.positions) {
          const cn = cy.getElementById(p.key);
          if (cn && cn.length) cn.position({ x: ox + p.x, y: oy + p.y });
        }
      });
      curRowY += rowH + rowGap;
    }

    // Place unlinked bench/thought nodes in a neat horizontal shelf row below the grid
    if (unlinked.length) {
      const shelfGapX = 136;
      const shelfGapY = 74;
      const maxPerRow = Math.max(5, Math.floor(totalGridW / shelfGapX));
      const shelfY0 = curRowY + 18;
      unlinked.forEach((un, idx) => {
        const col = idx % maxPerRow;
        const row = Math.floor(idx / maxPerRow);
        const cn = cy.getElementById(un.nodeKey);
        if (cn && cn.length) {
          cn.position({ x: 68 + col * shelfGapX, y: shelfY0 + row * shelfGapY });
        }
      });
    }
    return true;
  }

  function _buildCytoscapeStylesheet(tok) {
    const t = tok || {};
    const ink = t.ink || "CanvasText";
    const bg = t.nodeBg || "Canvas";
    const border = t.nodeBorder || "GrayText";
    const lblBg = t.labelBg || bg;
    const cyan = t.cyan || ink;
    const emerald = t.emerald || ink;
    const amber = t.amber || ink;
    const crimson = t.crimson || ink;
    const violet = t.violet || ink;

    return [
      {
        selector: "node",
        style: {
          label: "data(shortLabel)",
          "font-size": 11,
          "font-family": "Inter, system-ui, sans-serif",
          color: ink,
          "text-valign": "bottom",
          "text-halign": "center",
          "text-margin-y": 6,
          "text-max-width": "122px",
          "text-wrap": "ellipsis",
          "text-background-color": lblBg,
          "text-background-opacity": 0.92,
          "text-background-padding": "3px",
          "text-background-shape": "roundrectangle",
          "background-color": bg,
          "border-width": 2,
          "border-color": border,
          width: 34,
          height: 34,
          "transition-property": "opacity, border-color, border-width",
          "transition-duration": "150ms"
        }
      },
      {
        selector: 'node[nodeType="idea"]',
        style: {
          shape: "round-rectangle",
          width: 44,
          height: 34,
          "background-color": cyan,
          "background-opacity": 0.16,
          "border-color": cyan,
          "border-width": 2.5,
          "font-weight": 600
        }
      },
      {
        selector: 'node[nodeType="thought"]',
        style: {
          shape: "diamond",
          width: 30,
          height: 30,
          "background-color": amber,
          "background-opacity": 0.18,
          "border-color": amber
        }
      },
      {
        selector: 'node[nodeType="entity"]',
        style: {
          shape: "hexagon",
          width: 32,
          height: 32,
          "background-color": violet,
          "background-opacity": 0.16,
          "border-color": violet
        }
      },
      {
        selector: 'node[nodeType="resource"]',
        style: {
          shape: "rectangle",
          width: 30,
          height: 26,
          "background-color": cyan,
          "background-opacity": 0.14,
          "border-color": cyan
        }
      },
      {
        selector: 'node[nodeType="equivalence_class"]',
        style: {
          shape: "octagon",
          width: 36,
          height: 36,
          "background-color": emerald,
          "background-opacity": 0.14,
          "border-color": emerald,
          "border-style": "dashed"
        }
      },
      {
        selector: 'node[nodeType="theme"]',
        style: {
          shape: "star",
          width: 24,
          height: 24,
          "background-color": emerald,
          "background-opacity": 0.25,
          "border-color": emerald
        }
      },
      {
        selector: 'node[verdict="CLOSED_PROFITABLE"]',
        style: { "border-color": t.verdictClosedProfitable || emerald, "border-width": 3 }
      },
      {
        selector: 'node[verdict="INTERNAL_DEMAND_SATISFIED"]',
        style: { "border-color": t.verdictInternalSatisfied || cyan, "border-width": 3 }
      },
      {
        selector: 'node[verdict="CLOSED_FRAGILE"]',
        style: { "border-color": t.verdictClosedFragile || amber, "border-width": 3, "border-style": "dashed" }
      },
      {
        selector: 'node[verdict="CASH_STALLED"], node[verdict="OPEN_NO_SUPPLY"]',
        style: { "border-color": t.verdictCashStalled || crimson, "border-width": 3 }
      },
      {
        selector: 'node[verdict="OPEN_NO_DEMAND"]',
        style: { "border-color": t.verdictOpenDemand || amber, "border-width": 3 }
      },
      {
        selector: "node[?isCompound]",
        style: {
          shape: "round-rectangle",
          "text-valign": "top",
          "text-halign": "center",
          "text-margin-y": -6,
          "background-color": t.compoundBg || bg,
          "background-opacity": 0.55,
          "border-color": t.compoundBorder || border,
          "border-style": "dashed",
          "border-width": 1.5,
          padding: "20px",
          "font-weight": 600
        }
      },
      {
        selector: "node.is-collapsed-child",
        style: { display: "none" }
      },
      {
        selector: "node.is-zoomed-out",
        style: { label: "" }
      },
      {
        selector: "node.is-dimmed",
        style: { opacity: 0.2 }
      },
      {
        selector: "node.is-highlighted, node.is-selected",
        style: {
          opacity: 1,
          "border-width": 3.5,
          "border-color": cyan,
          label: "data(shortLabel)"
        }
      },
      {
        selector: "node.is-shock-tripped",
        style: {
          "border-color": crimson,
          "border-width": 3.5,
          "background-color": crimson,
          "background-opacity": 0.18
        }
      },
      {
        selector: "node.is-shock-mitigated",
        style: {
          "border-color": amber,
          "border-width": 3.5,
          "background-color": amber,
          "background-opacity": 0.18
        }
      },
      {
        selector: "edge",
        style: {
          width: 2,
          "line-color": border,
          "target-arrow-color": border,
          "target-arrow-shape": "triangle",
          "curve-style": "bezier",
          "font-size": 11,
          "text-max-width": "116px",
          "text-wrap": "ellipsis",
          color: t.ink || ink,
          "text-background-color": lblBg,
          "text-background-opacity": 0.94,
          "text-background-padding": "3px",
          "text-background-shape": "roundrectangle",
          label: ""
        }
      },
      {
        selector: 'edge[flowType="agency"]',
        style: { "line-color": t.flowAgency || violet, "target-arrow-color": t.flowAgency || violet }
      },
      {
        selector: 'edge[flowType="material"]',
        style: { "line-color": t.flowMaterial || cyan, "target-arrow-color": t.flowMaterial || cyan }
      },
      {
        selector: 'edge[flowType="data"]',
        style: { "line-color": t.flowData || cyan, "target-arrow-color": t.flowData || cyan, "line-style": "dashed" }
      },
      {
        selector: 'edge[flowType="capital"]',
        style: { "line-color": t.flowCapital || amber, "target-arrow-color": t.flowCapital || amber }
      },
      {
        selector: 'edge[flowType="revenue"]',
        style: { "line-color": t.flowRevenue || emerald, "target-arrow-color": t.flowRevenue || emerald, width: 2.8 }
      },
      {
        selector: "edge[?isInferred]",
        style: { "line-style": "dotted", opacity: 0.75 }
      },
      {
        selector: "edge.is-dimmed",
        style: { opacity: 0.14 }
      },
      {
        selector: "edge.is-highlighted, edge:selected",
        style: { opacity: 0.98, width: 2.8, label: "data(label)", "z-index": 20 }
      },
      {
        selector: "edge.is-shock-tripped",
        style: {
          "line-color": crimson,
          "target-arrow-color": crimson,
          width: 3
        }
      },
      {
        selector: "edge.is-shock-mitigated",
        style: {
          "line-color": amber,
          "target-arrow-color": amber,
          width: 2.8
        }
      }
    ];
  }

  function _renderQuadBackdropHtml(quadBounds) {
    const xMeta = KG_METRICS[quadBounds?.xAxis] || KG_METRICS.personal_edge;
    const yMeta = KG_METRICS[quadBounds?.yAxis] || KG_METRICS.market_pull;
    return `
      <div class="kg-quad-backdrop" aria-hidden="true">
        <div class="kg-quad-zone kg-quad-zone-amber"><span class="kg-quad-lbl kg-quad-amber">HIGH ${yMeta.short.toUpperCase()} · BUILD ${xMeta.short.toUpperCase()}</span></div>
        <div class="kg-quad-zone kg-quad-zone-sweet"><span class="kg-quad-lbl kg-quad-sweet">FEASIBLE SWEET SPOT</span></div>
        <div class="kg-quad-zone kg-quad-zone-low"><span class="kg-quad-lbl kg-quad-low">LOW FEASIBILITY / DEFER</span></div>
        <div class="kg-quad-zone kg-quad-zone-cyan"><span class="kg-quad-lbl kg-quad-cyan">HIGH ${xMeta.short.toUpperCase()} · VALIDATE ${yMeta.short.toUpperCase()}</span></div>
      </div>
      <div class="kg-quad-axis-x" aria-hidden="true">${_esc(xMeta.label.toUpperCase())} →</div>
      <div class="kg-quad-axis-y" aria-hidden="true">${_esc(yMeta.label.toUpperCase())} →</div>
    `;
  }

  function _renderCompoundLayerHtml(compounds) {
    if (!compounds || !compounds.length) return "";
    return `
      <div class="kg-compound-layer" aria-label="Compound cluster containers">
        ${compounds.map((c) => `
          <button type="button" class="kg-compound-box" data-kg-compound="${_esc(c.key)}" data-kg-collapsed="${c.collapsed ? "true" : "false"}" title="Toggle collapse/expand ${_esc(c.label)}">
            <span>${c.collapsed ? "+" : "−"}</span>
            <strong>${_esc(c.label)}</strong>
            <span class="mono-dim">(${c.count})</span>
          </button>
        `).join("")}
      </div>
    `;
  }

  function _resolveShockOverlayHelper(shockOverlay) {
    if (!shockOverlay || typeof shockOverlay !== "object") {
      return { getNodeShock: () => "", getEdgeShock: () => "" };
    }
    const tgt = shockOverlay.target || {};
    const targetKey = tgt.nodeKey || (tgt.nodeType && tgt.nodeId ? `${tgt.nodeType}:${tgt.nodeId}` : "");
    const ideaStatusById = new Map();
    let hasTripped = false;
    for (const ai of shockOverlay.affectedIdeas || []) {
      if (!ai || !ai.ideaId) continue;
      const ms = String(ai.mitigationStatus || "").toLowerCase();
      if (ms === "tripped") {
        ideaStatusById.set(ai.ideaId, "tripped");
        hasTripped = true;
      } else if (ms === "degraded" || ms === "mitigated") {
        ideaStatusById.set(ai.ideaId, "mitigated");
      }
    }
    const slotTrippedByPool = new Map();
    const slotMitigatedByPool = new Map();
    let anySlotUnmitigated = false;
    for (const sl of shockOverlay.affectedSlots || []) {
      if (!sl) continue;
      if (sl.failoverAvailable === false) {
        anySlotUnmitigated = true;
        if (sl.poolId) slotTrippedByPool.set(sl.poolId, true);
      } else if (sl.poolId) {
        slotMitigatedByPool.set(sl.poolId, true);
      }
    }
    const affectedNodeSet = new Set(Array.isArray(shockOverlay.affectedNodeKeys) ? shockOverlay.affectedNodeKeys : []);

    const getNodeShock = (nodeKey) => {
      const k = String(nodeKey || "");
      if (!k) return "";
      if (k.startsWith("idea:")) {
        const iid = k.slice(5);
        if (ideaStatusById.has(iid)) return ideaStatusById.get(iid);
      }
      if (k === targetKey) {
        if (hasTripped) return "tripped";
        if (String(shockOverlay.shockType || "") === "offline" && anySlotUnmitigated) return "tripped";
        if (shockOverlay.autoFailover === false && (shockOverlay.affectedIdeas || []).length > 0 && Number(shockOverlay.monthlyRevenueAtRiskUsd || 0) > 0) return "tripped";
        return "mitigated";
      }
      if (k.startsWith("equivalence_class:")) {
        const pid = k.slice("equivalence_class:".length);
        if (slotTrippedByPool.get(pid)) return "tripped";
        if (slotMitigatedByPool.get(pid) || affectedNodeSet.has(k)) return "mitigated";
      }
      if (affectedNodeSet.has(k)) {
        return hasTripped ? "tripped" : "mitigated";
      }
      return "";
    };

    const getEdgeShock = (e) => {
      if (!e) return "";
      const srcSt = getNodeShock(e.sourceKey);
      const tgtSt = getNodeShock(e.targetKey);
      const ideaSt = e.ideaId ? (ideaStatusById.get(e.ideaId) || "") : "";
      if (e.sourceKey === targetKey || e.targetKey === targetKey) {
        if (srcSt === "tripped" || tgtSt === "tripped" || ideaSt === "tripped") return "tripped";
        if (srcSt || tgtSt || ideaSt) return "mitigated";
      }
      if (ideaSt && (srcSt || tgtSt)) {
        return (ideaSt === "tripped" || srcSt === "tripped" || tgtSt === "tripped") ? "tripped" : "mitigated";
      }
      return "";
    };

    return { getNodeShock, getEdgeShock };
  }

  function _renderSemanticMirrorHtml(model, selectedSet) {
    const shockHelper = _resolveShockOverlayHelper(/** @type {any} */ (model)?.shockOverlay);
    const nodesHtml = (model.nodes || []).map((n) => {
      const sel = selectedSet.has(n.nodeKey) ? " is-selected" : "";
      const verdictCls = n.verdict && VERDICT_META[n.verdict] ? ` ${VERDICT_META[n.verdict].cssClass}` : "";
      const shockSt = shockHelper.getNodeShock(n.nodeKey);
      const shockCls = shockSt ? ` is-shock-${shockSt}` : "";
      const shockAttr = shockSt ? ` data-kg-shock="${shockSt}"` : "";
      const metaSummary = `${_humanizeLabel(n.type)} · ${n.verdict ? (VERDICT_META[n.verdict]?.label || n.verdict) : _humanizeLabel(n.status)} · ${n.degree || 0} links`;
      return `<div class="kg-node${sel}${verdictCls}${shockCls}"${shockAttr} tabindex="0" data-kg-key="${_esc(n.nodeKey)}" data-kg-type="${_esc(n.type)}" data-kg-id="${_esc(n.id)}" data-kg-x="${Number(n.x || 0).toFixed(1)}" data-kg-y="${Number(n.y || 0).toFixed(1)}" data-kg-label="${_esc(n.label)}" data-kg-verdict="${_esc(n.verdict || "")}" data-kg-meta="${_esc(metaSummary)}">${_esc(n.shortLabel)}</div>`;
    }).join("");

    const edgesHtml = (model.edges || []).map((e) => {
      const shockSt = shockHelper.getEdgeShock(e);
      const shockCls = shockSt ? ` is-shock-${shockSt}` : "";
      const shockAttr = shockSt ? ` data-kg-shock="${shockSt}"` : "";
      return `
      <div class="kg-edge${shockCls}"${shockAttr} data-kg-edge-id="${_esc(e.id)}" data-kg-src="${_esc(e.sourceKey)}" data-kg-tgt="${_esc(e.targetKey)}" data-kg-flow-type="${_esc(e.flowType || "")}" data-kg-relation="${_esc(e.relation || "")}">
        <span class="kg-edge-lbl">${_esc(e.label || _humanizeLabel(e.flowType || e.relation))}</span>
      </div>
    `;
    }).join("");

    return `${nodesHtml}${edgesHtml}`;
  }

  /**
   * Mounts or updates Cytoscape canvas + semantic DOM mirror inside containerEl (`#kgCanvasStage` or `#kgCyContainer`).
   * @param {HTMLElement | null} containerEl
   * @param {CanvasModel} model
   * @param {Record<string, any>=} callbacks
   */
  function mountOrUpdate(containerEl, model, callbacks) {
    if (!containerEl || !model) return null;
    const cb = callbacks || {};
    const doc = containerEl.ownerDocument || (typeof document !== "undefined" ? document : null);
    if (!doc) return null;

    // Clean up any previous controller on this container
    const prevState = /** @type {any} */ (containerEl)._aiboCyState;
    if (prevState) {
      try { prevState.destroy(); } catch (_) {}
      /** @type {any} */ (containerEl)._aiboCyState = null;
    }

    const selectedSet = new Set(Array.isArray(cb.selectedNodeKeys) ? cb.selectedNodeKeys : [...(cb.selectedNodeKeys || [])]);
    containerEl.setAttribute("data-kg-mode", model.mode);
    containerEl.setAttribute("data-kg-node-count", String(model.nodes.length));
    containerEl.setAttribute("data-kg-edge-count", String(model.edges.length));

    let viewportHost = containerEl.querySelector?.(".kg-stage-viewport") || containerEl;
    let cyHost = containerEl.id === "kgCyContainer" ? containerEl : containerEl.querySelector?.("#kgCyContainer");
    if (!cyHost) {
      cyHost = doc.createElement("div");
      cyHost.id = "kgCyContainer";
      viewportHost.appendChild(cyHost);
    }
    cyHost.setAttribute("data-kg-mode", model.mode);
    cyHost.setAttribute("data-kg-node-count", String(model.nodes.length));
    cyHost.setAttribute("data-kg-edge-count", String(model.edges.length));

    // Quadrant backdrop & Compound container strip
    let overlaySlot = viewportHost.querySelector?.(".kg-canvas-overlays");
    if (!overlaySlot && viewportHost !== cyHost) {
      overlaySlot = doc.createElement("div");
      overlaySlot.className = "kg-canvas-overlays";
      viewportHost.appendChild(overlaySlot);
    }
    if (overlaySlot) {
      const quadHtml = model.mode === "quadrants" ? _renderQuadBackdropHtml(model.quadrantBounds) : "";
      const compHtml = model.mode === "constellation" ? _renderCompoundLayerHtml(model.compounds) : "";
      overlaySlot.innerHTML = `${quadHtml}${compHtml}`;
      overlaySlot.querySelectorAll("[data-kg-compound]").forEach((btn) => {
        btn.addEventListener("click", (ev) => {
          ev.stopPropagation();
          const compKey = btn.getAttribute("data-kg-compound");
          if (compKey && typeof cb.onToggleCompound === "function") cb.onToggleCompound(compKey);
        });
      });
    }

    // Semantic DOM mirror (for Node vm testing, search & accessibility)
    let mirrorHost = viewportHost.querySelector?.(".kg-semantic-mirror");
    if (!mirrorHost) {
      mirrorHost = doc.createElement("div");
      mirrorHost.className = "kg-semantic-mirror";
      viewportHost.appendChild(mirrorHost);
    }
    mirrorHost.innerHTML = _renderSemanticMirrorHtml(model, selectedSet);

    const mirrorNodes = [...mirrorHost.querySelectorAll(".kg-node")];
    const mirrorEdges = [...mirrorHost.querySelectorAll(".kg-edge")];

    const setHighlight = (activeKey) => {
      if (!activeKey) {
        mirrorNodes.forEach((el) => el.classList.remove("is-dimmed", "is-highlighted"));
        mirrorEdges.forEach((el) => el.classList.remove("is-dimmed", "is-highlighted"));
        if (typeof cb.onNodeHover === "function") cb.onNodeHover(null);
        return;
      }
      const neighbors = new Set([activeKey]);
      mirrorEdges.forEach((el) => {
        const s = el.getAttribute("data-kg-src");
        const t = el.getAttribute("data-kg-tgt");
        const hit = s === activeKey || t === activeKey;
        if (hit) {
          if (s) neighbors.add(s);
          if (t) neighbors.add(t);
        }
        el.classList.toggle("is-highlighted", hit);
        el.classList.toggle("is-dimmed", !hit);
      });
      let hoveredNode = null;
      mirrorNodes.forEach((el) => {
        const k = el.getAttribute("data-kg-key");
        const hit = neighbors.has(k);
        el.classList.toggle("is-highlighted", hit);
        el.classList.toggle("is-dimmed", !hit);
        if (k === activeKey) hoveredNode = model.nodes.find((n) => n.nodeKey === k) || null;
      });
      if (typeof cb.onNodeHover === "function") cb.onNodeHover(hoveredNode);
    };

    const searchHighlight = (query) => {
      const q = String(query || "").trim().toLowerCase();
      if (!q) {
        mirrorNodes.forEach((el) => el.classList.remove("is-dimmed", "is-highlighted"));
        mirrorEdges.forEach((el) => el.classList.remove("is-dimmed", "is-highlighted"));
        if (cy) {
          cy.elements().removeClass("is-dimmed is-highlighted");
        }
        return;
      }
      const matched = new Set();
      mirrorNodes.forEach((el) => {
        const hay = `${el.getAttribute("data-kg-label") || ""} ${el.getAttribute("data-kg-meta") || ""}`.toLowerCase();
        if (hay.includes(q)) matched.add(el.getAttribute("data-kg-key"));
      });
      mirrorEdges.forEach((el) => {
        const hit = matched.has(el.getAttribute("data-kg-src")) || matched.has(el.getAttribute("data-kg-tgt"));
        el.classList.toggle("is-highlighted", hit);
        el.classList.toggle("is-dimmed", !hit);
      });
      mirrorNodes.forEach((el) => {
        const hit = matched.has(el.getAttribute("data-kg-key"));
        el.classList.toggle("is-highlighted", hit);
        el.classList.toggle("is-dimmed", !hit);
      });
      if (cy) {
        cy.nodes().forEach((cn) => {
          const hit = matched.has(cn.id());
          cn.toggleClass("is-highlighted", hit);
          cn.toggleClass("is-dimmed", !hit);
        });
        cy.edges().forEach((ce) => {
          const hit = matched.has(ce.source().id()) || matched.has(ce.target().id());
          ce.toggleClass("is-highlighted", hit);
          ce.toggleClass("is-dimmed", !hit);
        });
      }
    };

    mirrorNodes.forEach((el) => {
      const nKey = el.getAttribute("data-kg-key") || "";
      const nodeObj = model.nodes.find((n) => n.nodeKey === nKey) || null;
      el.addEventListener("mouseenter", () => setHighlight(nKey));
      el.addEventListener("mouseleave", () => setHighlight(null));
      el.addEventListener("click", (ev) => {
        if (!nodeObj) return;
        if (typeof cb.isWiringMode === "function" && cb.isWiringMode()) {
          if (typeof cb.onWireTargetClick === "function") cb.onWireTargetClick(nodeObj);
          return;
        }
        if (/** @type {any} */ (ev).shiftKey && typeof cb.onNodeMultiSelect === "function") {
          cb.onNodeMultiSelect(nKey, nodeObj);
        } else if (typeof cb.onNodeSelect === "function") {
          cb.onNodeSelect(nKey, nodeObj);
        }
      });
    });

    // Mount Cytoscape when available in browser
    let cy = null;
    let themeObserver = null;
    let wheelCleanup = null;
    let layoutTimer = null;
    let zoomLevel = Number(cb.initialZoom || 1);

    const cyFn = typeof root.cytoscape === "function"
      ? root.cytoscape
      : (typeof cytoscape === "function" ? cytoscape : null);

    if (cyFn && cyHost) {
      const dagreFn = typeof root.cytoscapeDagre === "function"
        ? root.cytoscapeDagre
        : (typeof cytoscapeDagre === "function" ? cytoscapeDagre : null);
      if (!_dagreRegistered && dagreFn && typeof cyFn.use === "function") {
        cyFn.use(dagreFn);
        _dagreRegistered = true;
      }

      const elements = [];
      const collapsedCompoundIds = new Set();
      const shockHelper = _resolveShockOverlayHelper(/** @type {any} */ (model)?.shockOverlay);
      if (model.mode === "constellation") {
        for (const comp of model.compounds || []) {
          if (comp.collapsed) collapsedCompoundIds.add(comp.id);
          elements.push({
            group: "nodes",
            data: {
              id: comp.id,
              compKey: comp.key,
              label: `${comp.label} (${comp.count})`,
              shortLabel: `${comp.label} (${comp.count})`,
              isCompound: true,
              collapsed: Boolean(comp.collapsed),
              count: comp.count
            }
          });
        }
      }

      for (const n of model.nodes) {
        const isHiddenChild = Boolean(n.parentCompoundId && collapsedCompoundIds.has(n.parentCompoundId));
        const shockSt = shockHelper.getNodeShock(n.nodeKey);
        elements.push({
          group: "nodes",
          data: {
            id: n.nodeKey,
            nodeKey: n.nodeKey,
            nodeType: n.type,
            entityId: n.id,
            label: n.label,
            shortLabel: n.shortLabel,
            verdict: n.verdict || "",
            status: n.status || "",
            parent: n.parentCompoundId || undefined
          },
          position: n.pinnedPosition || { x: Number(n.x || 100), y: Number(n.y || 100) },
          classes: [
            selectedSet.has(n.nodeKey) ? "is-selected" : "",
            isHiddenChild ? "is-collapsed-child" : "",
            shockSt ? `is-shock-${shockSt}` : ""
          ].filter(Boolean).join(" ")
        });
      }

      for (const e of model.edges) {
        const srcNode = model.nodes.find((n) => n.nodeKey === e.sourceKey);
        const tgtNode = model.nodes.find((n) => n.nodeKey === e.targetKey);
        const srcId = srcNode?.parentCompoundId && collapsedCompoundIds.has(srcNode.parentCompoundId)
          ? srcNode.parentCompoundId
          : e.sourceKey;
        const tgtId = tgtNode?.parentCompoundId && collapsedCompoundIds.has(tgtNode.parentCompoundId)
          ? tgtNode.parentCompoundId
          : e.targetKey;
        if (srcId === tgtId) continue;
        const edgeShockSt = shockHelper.getEdgeShock(e);
        elements.push({
          group: "edges",
          data: {
            id: e.id,
            source: srcId,
            target: tgtId,
            flowType: e.flowType || "",
            relation: e.relation || "",
            label: e.label || "",
            isInferred: Boolean(e.isInferred),
            isCircuitFlow: Boolean(e.isCircuitFlow)
          },
          classes: edgeShockSt ? `is-shock-${edgeShockSt}` : ""
        });
      }

      const allPinned = model.nodes.length > 0 && model.nodes.every((n) => Boolean(n.pinnedPosition));
      /** @type {Record<string, any>} */
      let layoutOpts = { name: "preset", fit: true, padding: 44 };
      if (model.mode !== "quadrants" && !allPinned) {
        if (model.mode === "focus" && _dagreRegistered) {
          layoutOpts = { name: "dagre", rankDir: "LR", nodeSep: 64, rankSep: 132, edgeSep: 28, padding: 56, fit: true, animate: false };
        } else if (model.mode === "circuit" && _dagreRegistered) {
          layoutOpts = { name: "dagre", rankDir: "LR", nodeSep: 38, rankSep: 92, edgeSep: 18, padding: 44, fit: true, animate: false };
        } else if (model.mode === "constellation") {
          const boxW = Math.max(1080, (cyHost.clientWidth || 1100) * 1.15);
          const boxH = Math.max(520, cyHost.clientHeight || 540);
          layoutOpts = {
            name: "cose",
            animate: false,
            fit: true,
            padding: 48,
            nodeRepulsion: 12000,
            idealEdgeLength: 145,
            gravity: 0.25,
            componentSpacing: 90,
            nodeOverlap: 24,
            numIter: 350,
            boundingBox: { x1: 0, y1: 0, w: boxW, h: boxH }
          };
        }
      }

      cy = cyFn({
        container: cyHost,
        elements,
        style: _buildCytoscapeStylesheet(_readThemeTokens(doc.documentElement)),
        layout: { name: "preset" },
        minZoom: 0.35,
        maxZoom: 3.2,
        userZoomingEnabled: false
      });

      // Allow bare mouse-wheel scrolling to scroll the page naturally; require ⌘/Ctrl + Scroll to zoom canvas
      let lastWheelHintAt = 0;
      const onWheel = (ev) => {
        if (!cy || cy.destroyed?.()) return;
        if (ev.ctrlKey || ev.metaKey) {
          ev.preventDefault();
          const factor = ev.deltaY < 0 ? 1.12 : (1 / 1.12);
          const nextZoom = Math.max(0.35, Math.min(3.2, cy.zoom() * factor));
          const rect = typeof cyHost.getBoundingClientRect === "function"
            ? cyHost.getBoundingClientRect()
            : { left: 0, top: 0, width: cy.width(), height: cy.height() };
          cy.zoom({
            level: nextZoom,
            renderedPosition: {
              x: ev.clientX - rect.left,
              y: ev.clientY - rect.top
            }
          });
          zoomLevel = _syncZoomClasses(cy);
          if (typeof cb.onZoomChange === "function") cb.onZoomChange(zoomLevel);
        } else if (typeof cb.onWheelScrollHint === "function") {
          const now = Date.now();
          if (now - lastWheelHintAt > 2400) {
            lastWheelHintAt = now;
            cb.onWheelScrollHint();
          }
        }
      };
      if (typeof cyHost.addEventListener === "function") {
        cyHost.addEventListener("wheel", onWheel, { passive: false });
        wheelCleanup = () => cyHost.removeEventListener("wheel", onWheel);
      }

      const requestedInitialZoom = Number(cb.initialZoom);
      let pendingInitialZoom = Number.isFinite(requestedInitialZoom) && requestedInitialZoom !== 1
        ? requestedInitialZoom
        : null;

      cy.on("zoom", () => {
        const z = _syncZoomClasses(cy);
        zoomLevel = z;
        if (typeof cb.onZoomChange === "function") cb.onZoomChange(z);
      });

      // Lock pinned nodes during dagre/cose run, then unlock so user can drag interactively
      const pinnedNodes = cy.nodes().filter((cn) => {
        const mn = model.nodes.find((x) => x.nodeKey === cn.id());
        return Boolean(mn?.pinnedPosition);
      });
      if (layoutOpts.name !== "preset" && pinnedNodes.length > 0) {
        pinnedNodes.lock();
      }
      const layout = cy.layout(layoutOpts);
      layout.on("layoutstop", () => {
        if (pinnedNodes.length > 0) pinnedNodes.unlock();
        if (model.mode === "circuit" && !allPinned) {
          const packed = _layoutCircuitLandscapeGrid(cy, model, pinnedNodes);
          if (packed) {
            cy.fit(undefined, 36);
            if (cy.zoom() > 1.15) {
              cy.zoom({ level: 1.12, renderedPosition: { x: cy.width() / 2, y: cy.height() / 2 } });
              cy.center();
            }
          }
        }
        if (pendingInitialZoom !== null) {
          const targetZoom = pendingInitialZoom;
          pendingInitialZoom = null;
          cy.zoom(targetZoom);
        } else if (model.mode === "focus" && cy.zoom() > 1.32) {
          cy.zoom({ level: 1.25, renderedPosition: { x: cy.width() / 2, y: cy.height() / 2 } });
          cy.center();
        }
        zoomLevel = _syncZoomClasses(cy);
        if (typeof cb.onZoomChange === "function") cb.onZoomChange(zoomLevel);
      });
      layout.run();
      zoomLevel = _syncZoomClasses(cy);

      cy.on("mouseover", "node", (ev) => {
        const cn = ev.target;
        if (cn.data("isCompound")) return;
        const hood = cn.closedNeighborhood();
        cy.elements().not(hood).addClass("is-dimmed");
        hood.addClass("is-highlighted");
        setHighlight(cn.id());
      });

      cy.on("mouseout", "node", () => {
        cy.elements().removeClass("is-dimmed is-highlighted");
        setHighlight(null);
      });

      cy.on("mouseover", "edge", (ev) => {
        const ce = ev.target;
        const hood = ce.connectedNodes().union(ce);
        cy.elements().not(hood).addClass("is-dimmed");
        hood.addClass("is-highlighted");
      });

      cy.on("mouseout", "edge", () => {
        cy.elements().removeClass("is-dimmed is-highlighted");
      });

      cy.on("tap", "node", (ev) => {
        const cn = ev.target;
        if (cn.data("isCompound")) {
          const cKey = cn.data("compKey");
          if (cKey && typeof cb.onToggleCompound === "function") cb.onToggleCompound(cKey);
          return;
        }
        const nKey = cn.id();
        const nodeObj = model.nodes.find((n) => n.nodeKey === nKey) || null;
        if (!nodeObj) return;
        if (typeof cb.isWiringMode === "function" && cb.isWiringMode()) {
          if (typeof cb.onWireTargetClick === "function") cb.onWireTargetClick(nodeObj);
          return;
        }
        if (ev.originalEvent?.shiftKey && typeof cb.onNodeMultiSelect === "function") {
          cb.onNodeMultiSelect(nKey, nodeObj);
        } else if (typeof cb.onNodeSelect === "function") {
          cb.onNodeSelect(nKey, nodeObj);
        }
      });

      cy.on("tap", (ev) => {
        if (ev.target === cy && !ev.originalEvent?.shiftKey && typeof cb.onCanvasClear === "function") {
          cb.onCanvasClear();
        }
      });

      cy.on("dragfree", "node", (ev) => {
        const cn = ev.target;
        if (cn.data("isCompound") || typeof cb.onLayoutChange !== "function") return;
        if (layoutTimer) clearTimeout(layoutTimer);
        layoutTimer = setTimeout(() => {
          const positions = cy.nodes().filter((n) => !n.data("isCompound")).map((n) => {
            const p = n.position();
            return { nodeKey: n.id(), x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10, pinned: true };
          });
          cb.onLayoutChange(model.viewKey, positions);
        }, 220);
      });

      if (typeof MutationObserver === "function" && doc.documentElement) {
        themeObserver = new MutationObserver(() => {
          if (cy && !cy.destroyed?.()) {
            cy.style(_buildCytoscapeStylesheet(_readThemeTokens(doc.documentElement)));
          }
        });
        themeObserver.observe(doc.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
      }
    }

    const controller = {
      cy,
      model,
      setZoom(nextZoom) {
        const clamped = Math.max(0.35, Math.min(3.2, Number(nextZoom) || 1));
        zoomLevel = clamped;
        if (cy && !cy.destroyed?.()) {
          cy.zoom({ level: clamped, renderedPosition: { x: cy.width() / 2, y: cy.height() / 2 } });
        }
        if (typeof cb.onZoomChange === "function") cb.onZoomChange(clamped);
        return clamped;
      },
      zoomIn() {
        return controller.setZoom(zoomLevel * 1.22);
      },
      zoomOut() {
        return controller.setZoom(zoomLevel / 1.22);
      },
      resetZoom() {
        zoomLevel = 1;
        if (cy && !cy.destroyed?.()) {
          cy.fit(undefined, 36);
          cy.zoom(1);
          cy.center();
          _syncZoomClasses(cy);
        }
        if (typeof cb.onZoomChange === "function") cb.onZoomChange(1);
        return 1;
      },
      fit() {
        if (cy && !cy.destroyed?.()) {
          cy.fit(undefined, 36);
          zoomLevel = _syncZoomClasses(cy);
        }
        if (typeof cb.onZoomChange === "function") cb.onZoomChange(zoomLevel);
        return zoomLevel;
      },
      searchHighlight,
      setHighlight,
      getSelectedKeys() {
        return [...selectedSet];
      },
      destroy() {
        if (layoutTimer) clearTimeout(layoutTimer);
        if (wheelCleanup) wheelCleanup();
        if (themeObserver) themeObserver.disconnect();
        if (cy && !cy.destroyed?.()) cy.destroy();
      }
    };

    /** @type {any} */ (containerEl)._aiboCyState = controller;
    return controller;
  }

  return Object.freeze({
    KG_METRICS,
    CANONICAL_STAGE_ORDER,
    FLOW_TYPES,
    VERDICT_META,
    buildCanvasModel,
    mountOrUpdate
  });
});
