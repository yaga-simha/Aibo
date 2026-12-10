(function (root) {
  "use strict";

  const localState = {
    xDim: "rawScore",
    yDim: "grossMarginPct",
    sizeDim: "surplus",
    clusterMode: "track",
    viewMode: "parallel", // "parallel" | "scatter" | "wedges"
    layoutMode: "split", // "split" | "wide" | "fullscreen"
    parallelScale: "focus", // "focus" | "full"
    parallelSpread: true,
    parallelOrder: [],
    enabledParallelAxes: null, // null = load from localStorage / default 6 meta axes
    showParallelAxesPopover: false,
    selectedParallelAxisKey: "rawScore",
    brushes: {}, // { [axisKey]: { minVal, maxVal, intent: "more" | "avoid" } }
    showGapDrawer: false,
    gapCopyStatus: "",
    strandChipLimit: 80,
    activeWedgeId: null,
    suspectFilterMode: "all", // "all" | "hide" | "only"
    triageBrushedQueue: false,
    brushedQueueCap: 60,
    expandedClusters: new Set(),
    expandedSolutionIds: new Set(),
    excludedClusters: new Set(),
    tagClickMode: "include", // "include" | "exclude"
    searchQuery: "",
    activePreset: "all",
    includeGraveyard: false,
    selectedTags: new Set(),
    tagCategory: "all",
    paretoSpotlight: false,
    compareIds: new Set(),
    hoveredId: null,
    pinnedId: null,
    inspMoreOpen: false,
    zoom: 1,
    panX: 0,
    panY: 0
  };
  let latestCtx = null;
  let latestParallelMeta = null; // { dynamicAxes, axX, topY, botY, dims, matched }
  let latestNavigableList = [];
  let latestGroupColorMap = new Map();
  let controlsBound = false;
  let panZoomBound = false;
  let parallelDragBound = false;
  let globalKeysBound = false;
  let renderAtlasRafId = null;

  function ico(name, size = 13) {
    return root.AiboIcons?.svg?.(name, { size }) || "";
  }

  const HUMAN_LABEL_MAP = {
    SAFE_TARGET: "Target Surplus",
    LIVING_FLOOR: "Living Floor",
    OP_ALIVE_ONLY: "Ops-Only Break-Even",
    BELOW_OP: "Below Break-Even",
    DEFICIT: "Deficit",
    MARGIN_OR_VOLUME_WATCH: "Margin / Volume Watch",
    STRONG_CONTENDER: "Strong Contender",
    SOLID_DESK_VERIFIED: "Desk Verified",
    NEEDS_PRICE_PROOF: "Needs Price Proof",
    LOCK_READY: "Lock Ready",
    SPEC_CONFIRMED: "Spec Confirmed",
    KILL_STAGE2_OOL: "Out of Limits",
    KILL_HARD: "Auto-Killed",
    OUT_OF_LIMITS: "Out of Limits",
    IN_LIMITS: "In Limits",
    LEGACY_FALLBACK: "Aggregate Econ",
    PARTIAL_ITEMIZED: "Partially Itemized",
    DELTA_WARN: "Econ Delta",
    RECONCILED: "Reconciled"
  };

  function humanizeToken(raw) {
    const s = String(raw || "").trim();
    if (!s) return "—";
    if (HUMAN_LABEL_MAP[s]) return HUMAN_LABEL_MAP[s];
    if (/^[A-Z0-9]+(?:_[A-Z0-9]+)+$/.test(s)) {
      return s
        .toLowerCase()
        .replace(/_/g, " ")
        .replace(/\b\w/g, (m) => m.toUpperCase());
    }
    return s;
  }

  function isKilledCandidate(c) {
    if (!c) return false;
    const raw = String(c.oppStatus || c.status || "").trim().toLowerCase();
    if (raw === "killed") return true;
    if (!raw && c.reviewStatus === "dismissed") return true;
    return false;
  }

  function resolveEffectiveScores(c, ev, ctx) {
    if (ev && ev.effectiveScores && typeof ev.effectiveScores === "object") {
      return ev.effectiveScores;
    }
    const stored = (c && c.scores && typeof c.scores === "object") ? c.scores : {};
    const hasNonZero = Object.values(stored).some((v) => Number(v || 0) > 0);
    if (hasNonZero) return stored;
    const Engine = root.VentureEngine;
    if (Engine && typeof Engine.computeHeuristicScores === "function") {
      const heur = Engine.computeHeuristicScores(c, ctx?.state?.profile, ctx?.state?.buyers);
      if (heur && typeof heur === "object") return heur;
    }
    return stored;
  }

  function scheduleRenderAtlas(ctx) {
    if (typeof requestAnimationFrame !== "function") {
      renderAtlas(ctx);
      return;
    }
    latestCtx = ctx;
    if (renderAtlasRafId !== null) return;
    renderAtlasRafId = requestAnimationFrame(() => {
      renderAtlasRafId = null;
      if (latestCtx) renderAtlas(latestCtx);
    });
  }

  function formatStrandChipLabel(name) {
    const raw = String(name || "").replace(/\s+/g, " ").trim();
    const dotIdx = raw.indexOf("·");
    if (dotIdx > 0 && dotIdx <= 12) {
      const code = raw.slice(0, dotIdx).trim();
      const rest = raw.slice(dotIdx + 1).trim();
      const title = rest.length > 24 ? `${rest.slice(0, 23).trim()}…` : rest;
      return { code, title };
    }
    const title = raw.length > 28 ? `${raw.slice(0, 27).trim()}…` : raw;
    return { code: "", title };
  }

  function setAtlasMode(nextMode) {
    localState.viewMode = nextMode === "parallel" || nextMode === "wedges" ? nextMode : "scatter";
    if (typeof document === "undefined") return;
    document.getElementById("atlasPanel")?.setAttribute("data-atlas-mode", localState.viewMode);
    document.querySelectorAll("#atlasModeToggle [data-atlas-mode]").forEach((b) => {
      const act = b.dataset.atlasMode === localState.viewMode;
      b.classList.toggle("active", act);
      b.setAttribute("aria-pressed", String(act));
    });
  }

  function getActiveInspectorId() {
    if (localState.pinnedId && latestNavigableList.some((p) => p.candidate.id === localState.pinnedId)) {
      return localState.pinnedId;
    }
    if (localState.hoveredId && latestNavigableList.some((p) => p.candidate.id === localState.hoveredId)) {
      return localState.hoveredId;
    }
    return latestNavigableList[0]?.candidate?.id || localState.pinnedId || localState.hoveredId || null;
  }

  function stepNavigableIdea(delta) {
    if (!latestNavigableList.length || !latestCtx) return;
    const curId = getActiveInspectorId();
    const idx = latestNavigableList.findIndex((p) => p.candidate.id === curId);
    const nextIdx = idx === -1 ? 0 : (idx + delta + latestNavigableList.length) % latestNavigableList.length;
    const nextId = latestNavigableList[nextIdx].candidate.id;
    localState.pinnedId = nextId;
    localState.hoveredId = nextId;
    if (localState.viewMode === "wedges") {
      setAtlasMode("parallel");
    }
    renderAtlas(latestCtx);
    const inspEl = document.getElementById("atlasInspector");
    if (inspEl) inspEl.scrollTop = 0;
  }

  function toggleShortlistActive(targetId = null) {
    if (!latestCtx) return;
    const cid = targetId || getActiveInspectorId();
    if (!cid) return;
    const cand = (latestCtx.state?.candidates || []).find((x) => x.id === cid);
    if (!cand) return;
    const nextVal = cand.reviewStatus === "shortlisted" ? "inbox" : "shortlisted";
    localState.pinnedId = cid;
    localState.hoveredId = cid;
    latestCtx.onTriage(cid, nextVal);
  }

  function toggleCompareActive(targetId = null) {
    if (!latestCtx) return;
    const cid = targetId || getActiveInspectorId();
    if (!cid) return;
    if (localState.compareIds.has(cid)) {
      localState.compareIds.delete(cid);
      latestCtx.onStatusNotice?.(`REMOVED FROM COMPARE (${localState.compareIds.size}/3)`, "ok");
    } else if (localState.compareIds.size >= 3) {
      latestCtx.onStatusNotice?.("COMPARE FULL (MAX 3) · REMOVE ONE FIRST", "warn");
      return;
    } else {
      localState.compareIds.add(cid);
      latestCtx.onStatusNotice?.(`PINNED TO COMPARE (${localState.compareIds.size}/3)`, "ok");
    }
    renderAtlas(latestCtx);
  }

  function dismissActiveAndAdvance(targetId = null) {
    if (!latestCtx) return;
    const cid = targetId || getActiveInspectorId();
    if (!cid) return;
    const idx = latestNavigableList.findIndex((p) => p.candidate.id === cid);
    let nextId = null;
    if (latestNavigableList.length > 1 && idx !== -1) {
      nextId = latestNavigableList[(idx + 1) % latestNavigableList.length].candidate.id;
      if (nextId === cid) nextId = null;
    }
    localState.pinnedId = nextId;
    localState.hoveredId = nextId;
    latestCtx.onTriage(cid, "dismissed");
    latestCtx.onStatusNotice?.(nextId ? "DISMISSED · ADVANCED →" : "DISMISSED", "ok");
    const inspEl = document.getElementById("atlasInspector");
    if (inspEl) inspEl.scrollTop = 0;
  }

  function openActiveKillSheet(targetId = null) {
    const cid = targetId || getActiveInspectorId();
    if (!cid || typeof window === "undefined") return;
    window.location.hash = `#/ideas/${encodeURIComponent(cid)}`;
  }

  function cleanClusterLabel(raw) {
    const stripped = String(raw || "")
      .replace(/^(CLUSTER|ECO|CHANNEL)\s*\/\/\s*/i, "")
      .trim();
    if (!stripped) return "General";
    const ACRONYMS = {
      SAAS: "SaaS",
      AI: "AI",
      B2B: "B2B",
      API: "API",
      IOT: "IoT",
      HW: "HW",
      SW: "SW",
      OPS: "Ops",
      "3PL": "3PL",
      G1: "G1",
      G2: "G2",
      G3: "G3"
    };
    return stripped
      .split(/\s+/)
      .map((tok) => {
        const up = tok.toUpperCase();
        if (ACRONYMS[up]) return ACRONYMS[up];
        if (tok === "&" || tok === "/" || tok === "–" || tok === "-") return tok;
        if (/^[A-Z0-9&-]+$/.test(tok) && tok.length > 1) {
          return tok
            .split("-")
            .map((part) => ACRONYMS[part.toUpperCase()] || (part.charAt(0).toUpperCase() + part.slice(1).toLowerCase()))
            .join("-");
        }
        return tok;
      })
      .join(" ");
  }

  function getSvgDims() {
    if (localState.viewMode === "parallel") {
      return localState.layoutMode === "split" ? { w: 1040, h: 460 } : { w: 1200, h: 520 };
    }
    return { w: 880, h: 440 };
  }

  const CLUSTER_COLORS = [
    { stroke: "var(--cl-0)", fill: "var(--cl-0-fill)", text: "var(--cl-0-ink)" },
    { stroke: "var(--cl-1)", fill: "var(--cl-1-fill)", text: "var(--cl-1-ink)" },
    { stroke: "var(--cl-2)", fill: "var(--cl-2-fill)", text: "var(--cl-2-ink)" },
    { stroke: "var(--cl-3)", fill: "var(--cl-3-fill)", text: "var(--cl-3-ink)" },
    { stroke: "var(--cl-4)", fill: "var(--cl-4-fill)", text: "var(--cl-4-ink)" },
    { stroke: "var(--cl-5)", fill: "var(--cl-5-fill)", text: "var(--cl-5-ink)" },
    { stroke: "var(--cl-6)", fill: "var(--cl-6-fill)", text: "var(--cl-6-ink)" },
    { stroke: "var(--cl-7)", fill: "var(--cl-7-fill)", text: "var(--cl-7-ink)" },
    { stroke: "var(--cl-8)", fill: "var(--cl-8-fill)", text: "var(--cl-8-ink)" },
    { stroke: "var(--cl-9)", fill: "var(--cl-9-fill)", text: "var(--cl-9-ink)" }
  ];

  // Dynamic meta-populated stores (configured via Atlas.configureMeta(meta))
  const LENS_NAMES = {};
  const GEOS = [];
  const TRACK_CLUSTERS = [];
  const SEMANTIC_CLUSTERS = [];
  const VERDICT_CLUSTERS = [];
  const TAG_DEFINITIONS = {};
  const KILLED_CLUSTER = { key: "trk-killed", label: "Auto-Killed & Archive" };
  const ECOSYSTEM_CLUSTER_RULES = [];
  const DEFAULT_ECOSYSTEM_CLUSTER = { clusterKey: "eco-general", clusterLabel: "General Supply" };
  const DIMS = [];
  const PARALLEL_AXES = [];

  function makeFormatter(fmtType) {
    switch (fmtType) {
      case "score100":
        return (v) => `${Math.round(v)}/100`;
      case "pct1":
        return (v) => `${Number(v).toFixed(1)}%`;
      case "pct0":
        return (v) => `${Math.round(v)}%`;
      case "days":
        return (v) => `${Math.round(v)}d`;
      case "k2":
      case "currencyK2":
        return (v) => `${root.VentureEngine?.getCurrencyConfig?.().symbol || "$"}${Number(v).toFixed(2)}k`;
      case "k1":
      case "currencyK1":
        return (v) => `${root.VentureEngine?.getCurrencyConfig?.().symbol || "$"}${Number(v).toFixed(1)}k`;
      case "k0":
      case "currencyK0":
        return (v) => `${root.VentureEngine?.getCurrencyConfig?.().symbol || "$"}${Math.round(v)}k`;
      case "umo":
        return (v) => `${Math.round(v)} u/mo`;
      case "u":
        return (v) => `${Math.round(v)}u`;
      case "score10":
        return (v) => `${Math.round(v)}/10`;
      case "score15":
        return (v) => `${Math.round(v)}/15`;
      case "int":
      default:
        return (v) => `${Math.round(v)}`;
    }
  }

  function replaceArrayInPlace(target, next) {
    target.splice(0, target.length, ...(Array.isArray(next) ? next : []));
  }

  function configureMeta(meta) {
    if (!meta || typeof meta !== "object") return;
    const tax = meta.taxonomy || {};
    const eco = meta.ecosystemRules || {};

    for (const k of Object.keys(LENS_NAMES)) delete LENS_NAMES[k];
    for (const l of tax.lenses || []) {
      if (l && l.code) LENS_NAMES[l.code] = l.shortName || l.name || l.code;
    }

    replaceArrayInPlace(GEOS, tax.geos || []);
    replaceArrayInPlace(TRACK_CLUSTERS, tax.trackClusters || []);
    replaceArrayInPlace(SEMANTIC_CLUSTERS, tax.semanticClusters || []);
    replaceArrayInPlace(VERDICT_CLUSTERS, tax.verdictClusters || []);
    for (const k of Object.keys(TAG_DEFINITIONS)) delete TAG_DEFINITIONS[k];
    if (tax.tagDefinitions && typeof tax.tagDefinitions === "object") {
      Object.assign(TAG_DEFINITIONS, tax.tagDefinitions);
    }
    if (tax.killedCluster && tax.killedCluster.key) {
      KILLED_CLUSTER.key = tax.killedCluster.key;
      KILLED_CLUSTER.label = tax.killedCluster.label || KILLED_CLUSTER.label;
    }

    replaceArrayInPlace(ECOSYSTEM_CLUSTER_RULES, eco.ecosystemClusterRules || []);
    if (eco.defaultEcosystemCluster) {
      DEFAULT_ECOSYSTEM_CLUSTER.clusterKey = eco.defaultEcosystemCluster.clusterKey || "eco-general";
      DEFAULT_ECOSYSTEM_CLUSTER.clusterLabel = eco.defaultEcosystemCluster.clusterLabel || "General Supply";
    }

    const nextDims = (tax.atlasDimensions || []).map((d) => ({
      ...d,
      fmt: makeFormatter(d.fmtType),
      tick: makeFormatter(d.tickType)
    }));
    const extraDimsCatalog = [
      { key: "marketPull", label: "Market Pull [0-100 pts]", title: "MARKET PULL", unit: "pts (0-100)", hint: "Higher -> stronger commercial pull", min: 0, max: 100, fmtType: "score100", tickType: "int" },
      { key: "personalEdge", label: "Personal Edge [0-100 pts]", title: "PERSONAL EDGE", unit: "pts (0-100)", hint: "Higher -> stronger skill/asset fit", min: 0, max: 100, fmtType: "score100", tickType: "int" },
      { key: "confidencePct", label: "Confidence [%]", title: "CONFIDENCE", unit: "% proof", hint: "Higher -> more verified buyer/market proof", min: 0, max: 100, fmtType: "pct0", tickType: "pct0" },
      { key: "interestFit", label: "Interest Fit [%]", title: "INTEREST FIT", unit: "% curiosity", hint: "Higher -> stronger founder curiosity alignment", min: 0, max: 100, fmtType: "pct0", tickType: "pct0" },
      { key: "effortScore", label: "Founder Effort [0-100]", title: "FOUNDER EFFORT", unit: "pts (0-100)", hint: "Lower <- less founder time & capital strain", min: 0, max: 100, fmtType: "int", tickType: "int" }
    ]
      .filter((ex) => !nextDims.some((d) => d.key === ex.key))
      .map((ex) => ({ ...ex, fmt: makeFormatter(ex.fmtType), tick: makeFormatter(ex.tickType) }));
    replaceArrayInPlace(DIMS, [...nextDims, ...extraDimsCatalog]);

    const nextParallelBase = (tax.parallelAxes || []).map((ax) => ({
      ...ax,
      fmt: makeFormatter(ax.fmtType),
      isExtra: false
    }));
    const extraParallelCatalog = [
      { key: "interestFit", label: "INTEREST FIT", unit: "%", hint: "Higher = stronger curiosity alignment", min: 0, max: 100, invert: false, fmtType: "pct0", isExtra: true },
      { key: "marketPull", label: "MARKET PULL", unit: "pts (0-100)", hint: "Higher = stronger commercial pull", min: 0, max: 100, invert: false, fmtType: "int", isExtra: true },
      { key: "personalEdge", label: "PERS. EDGE", unit: "pts (0-100)", hint: "Higher = stronger skill/asset fit", min: 0, max: 100, invert: false, fmtType: "int", isExtra: true },
      { key: "confidencePct", label: "CONFIDENCE", unit: "%", hint: "Higher = more verified proof", min: 0, max: 100, invert: false, fmtType: "pct0", isExtra: true },
      { key: "weeklyHours", label: "WEEKLY HRS", unit: "h/wk", hint: "Top = fewer hours/wk", min: 0, max: 60, invert: true, fmtType: "int", isExtra: true },
      { key: "effortScore", label: "EFFORT", unit: "0-100 ↓", hint: "Top = lower founder strain", min: 0, max: 100, invert: true, fmtType: "int", isExtra: true }
    ].filter((ex) => !nextParallelBase.some((b) => b.key === ex.key)).map((ex) => ({ ...ex, fmt: makeFormatter(ex.fmtType) }));

    const nextParallel = [...nextParallelBase, ...extraParallelCatalog];
    replaceArrayInPlace(PARALLEL_AXES, nextParallel);

    const validOrderKeys = new Set(nextParallel.map((a) => a.key));
    localState.parallelOrder = localState.parallelOrder.filter((k) => validOrderKeys.has(k));
    for (const ax of nextParallel) {
      if (!localState.parallelOrder.includes(ax.key)) localState.parallelOrder.push(ax.key);
    }

    const defaultEnabled = nextParallelBase.map((a) => a.key);
    if (!localState.enabledParallelAxes) {
      let savedEnabled = null;
      try {
        savedEnabled = JSON.parse(localStorage.getItem("aibo_atlas_parallel_axes_v1") || "null");
      } catch (_) {}
      const cleanEnabled = Array.isArray(savedEnabled) ? savedEnabled.filter((k) => validOrderKeys.has(k)) : [];
      localState.enabledParallelAxes = cleanEnabled.length >= 2 ? cleanEnabled : defaultEnabled;
    } else {
      localState.enabledParallelAxes = localState.enabledParallelAxes.filter((k) => validOrderKeys.has(k));
      if (localState.enabledParallelAxes.length < 2) localState.enabledParallelAxes = defaultEnabled;
    }
    if (!localState.enabledParallelAxes.includes(localState.selectedParallelAxisKey)) {
      localState.selectedParallelAxisKey = localState.enabledParallelAxes[0] || nextParallel[0]?.key || "rawScore";
    }

    populateAxisSelects();
  }

  function populateAxisSelects() {
    if (typeof document === "undefined") return;
    const xSel = document.getElementById("atlasXDim");
    const ySel = document.getElementById("atlasYDim");
    if (!xSel || !ySel || !DIMS.length) return;
    const escape = (v) =>
      String(v ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");
    const optsHtml = DIMS.map((d) => `<option value="${escape(d.key)}">${escape(d.label)}</option>`).join("");
    xSel.innerHTML = optsHtml;
    ySel.innerHTML = optsHtml;
    if (DIMS.some((d) => d.key === localState.xDim)) xSel.value = localState.xDim;
    if (DIMS.some((d) => d.key === localState.yDim)) ySel.value = localState.yDim;
  }

  function parseSpeedDays(str) {
    const m = String(str || "90").match(/\d+/);
    return m ? Number(m[0]) : 90;
  }

  function extractMetrics(item, ctx) {
    const c = item.candidate;
    const ev = item.eval;
    const { econ, calc } = ctx.getCandidateEconSnapshot(c);
    const links = c.linkedEntities || [];
    const notesCount = (ctx.state.ideaNotes || []).filter((n) => n.ideaId === c.id).length;
    const sourcesCount = (c.sources || []).filter((s) => String(s || "").trim()).length;
    const tags = Array.isArray(c.tags) && c.tags.length ? c.tags : (ev.tags || []);
    const semanticCluster = c.semanticCluster || ev.semanticCluster || "sem-general";
    const cons = ev.conservative || {
      conservativeUnits: econ.targetMonthlyUnits || 0,
      conservativeAlive: calc.defaultAliveStatus,
      conservativeMonthlySurplus: calc.monthlySurplus,
      conservativeLivingSurplus: calc.livingMonthlySurplus
    };
    const Engine = root.VentureEngine;
    const divK = Number(Engine?.getCurrencyConfig?.().atlasDivisor || 1000) || 1000;
    const expenseBreakdown = Engine && typeof Engine.computeExpenseBreakdown === "function"
      ? Engine.computeExpenseBreakdown(c, ctx.state.profile)
      : {
          oneTimeCapex: { items: [], itemCount: 0, isItemized: false, itemizedTotal: 0, econCapex: Number(econ.capex || 0), effectiveTotal: Number(econ.capex || 0), delta: 0 },
          recurringPerUnit: { items: [], itemCount: 0, isItemized: false, itemizedBomTotal: 0, rawMaterialTotal: 0, componentTotal: 0, econLandedBom: Number(econ.landedBom || 0), outsourcedMfg: Number(econ.outsourcedMfg || 0), pkgShip: Number(econ.pkgShip || 0), variableCost: calc.variableCost, sellPrice: Number(econ.sellPrice || 0) },
          workingCapital: { items: [], itemCount: 0, isItemized: false, itemizedTotal: 0, econInitialInventory: Number(econ.initialInventory || 0), totalCapitalAtRisk: calc.totalCapitalAtRisk, maxUnrecoverableLoss: calc.maxUnrecoverableLoss },
          reconciliation: { status: "LEGACY_FALLBACK", isLegacyFallback: true },
          isLegacyFallback: true,
          totalItemCount: 0
        };

    const mcda = Engine && typeof Engine.computeOpportunityMcda === "function"
      ? Engine.computeOpportunityMcda(
          c,
          ctx.state?.selfGraph,
          ctx.state?.evidenceLedger || [],
          ctx.state?.validationBets || [],
          ctx.state?.profile,
          ctx.state?.buyers || [],
          ctx.state?.experiments || []
        )
      : null;

    const effScores = resolveEffectiveScores(c, ev, ctx);
    const pbDays = Math.max(1, Number(c.paybackDays ?? c.payback_days ?? parseSpeedDays(c.timeToCash)));

    return {
      rawScore: ev.rawScore,
      effectiveReadiness: ev.effectiveReadiness,
      grossMarginPct: Math.max(0, calc.grossMarginPct),
      timeToCashDays: pbDays,
      paybackDays: pbDays,
      capitalAtRiskK: Number((calc.totalCapitalAtRisk / divK).toFixed(2)),
      annualSurplusK: Number((calc.annualNetSurplus / divK).toFixed(2)),
      livingBe: Math.max(1, calc.livingBreakEvenUnitsMo || 1),
      moat: Number(effScores.softwareAiMoat || 0),
      channelReach: Number(effScores.channelReach || 0),
      marketPull: Number(mcda?.market_pull ?? ev.rawScore),
      personalEdge: Number(mcda?.personal_edge ?? 50),
      confidencePct: Number(mcda?.confidence ?? 0),
      interestFit: Number(mcda?.interest_fit ?? 50),
      weeklyHours: Number(c.requiredWeeklyHours ?? c.required_weekly_hours ?? 12),
      effortScore: Number(mcda?.effort ?? 50),
      sellPrice: Number(econ.sellPrice || 0),
      linksCount: links.length,
      notesCount,
      sourcesCount,
      tags,
      semanticCluster,
      conservative: cons,
      conservativeAlive: cons.conservativeAlive,
      conservativeMonthlySurplus: cons.conservativeMonthlySurplus,
      maxUnrecoverableLoss: calc.maxUnrecoverableLoss,
      expenseBreakdown,
      calc,
      econ
    };
  }

  function runDeterministicKMeans(points, k = 5) {
    if (points.length <= k) return points.map((_, i) => i);
    const vecs = points.map((p) => [
      p.metrics.rawScore / 100,
      p.metrics.grossMarginPct / 100,
      1 - Math.min(1, p.metrics.timeToCashDays / 120),
      1 - Math.min(1, p.metrics.capitalAtRiskK / 25),
      p.metrics.moat / 10,
      p.candidate.flags?.isHybridSoftwareAppliance ? 1 : 0
    ]);

    const sortedIdx = vecs
      .map((v, idx) => ({ idx, s: v[0] + v[1] + v[4] }))
      .sort((a, b) => b.s - a.s)
      .map((x) => x.idx);
    const centroids = [];
    for (let ci = 0; ci < k; ci++) {
      const pick = sortedIdx[Math.min(sortedIdx.length - 1, Math.floor((ci * sortedIdx.length) / k))];
      centroids.push([...vecs[pick]]);
    }

    const assign = new Array(vecs.length).fill(0);
    for (let iter = 0; iter < 15; iter++) {
      for (let i = 0; i < vecs.length; i++) {
        let best = 0;
        let bestDist = Infinity;
        for (let ci = 0; ci < k; ci++) {
          let d = 0;
          for (let j = 0; j < vecs[i].length; j++) {
            const diff = vecs[i][j] - centroids[ci][j];
            d += diff * diff;
          }
          if (d < bestDist) {
            bestDist = d;
            best = ci;
          }
        }
        assign[i] = best;
      }
      for (let ci = 0; ci < k; ci++) {
        const members = vecs.filter((_, i) => assign[i] === ci);
        if (!members.length) continue;
        for (let j = 0; j < centroids[ci].length; j++) {
          centroids[ci][j] = members.reduce((acc, m) => acc + m[j], 0) / members.length;
        }
      }
    }
    return assign;
  }

  function assignClusters(items, mode) {
    if (mode === "semantic") {
      const scMap = new Map(SEMANTIC_CLUSTERS.map((sc) => [sc.key, sc]));
      return items.map((item) => {
        const scKey = item.metrics?.semanticCluster || item.candidate.semanticCluster || item.eval.semanticCluster || "sem-smb-packaging";
        const scObj = scMap.get(scKey);
        return {
          ...item,
          clusterKey: scKey,
          clusterLabel: scObj ? scObj.label : scKey.toUpperCase()
        };
      });
    }

    if (mode === "verdict") {
      return items.map((item) => {
        const tier = String(item.eval?.verdict?.tier || "MARGIN_OR_VOLUME_WATCH");
        const vcObj = VERDICT_CLUSTERS.find((vc) => Array.isArray(vc.tiers) && vc.tiers.includes(tier));
        return {
          ...item,
          clusterKey: vcObj ? `verd-${vcObj.key}` : `verd-${tier}`,
          clusterLabel: vcObj ? vcObj.label : humanizeToken(tier)
        };
      });
    }

    if (mode === "kmeans") {
      const ids = runDeterministicKMeans(items, 5);
      const labels = [
        "Cluster 01 · Elite Hybrid Margin",
        "Cluster 02 · Fast Cash & Lean",
        "Cluster 03 · Industrial HW/SW",
        "Cluster 04 · Niche & Specialized",
        "Cluster 05 · High-Drag / Killed"
      ];
      return items.map((item, idx) => {
        const cid = ids[idx] || 0;
        return { ...item, clusterKey: `km-${cid}`, clusterLabel: labels[cid] || `K-CLUSTER ${cid + 1}` };
      });
    }

    if (mode === "lens") {
      return items.map((item) => {
        const cell = String(item.candidate.parametricCell || "");
        const m = cell.match(/L\d{2}/);
        const lcode = m ? m[0] : "MANUAL";
        return {
          ...item,
          clusterKey: `lens-${lcode}`,
          clusterLabel: LENS_NAMES[lcode] || `Lens ${humanizeToken(lcode)}`
        };
      });
    }

    if (mode === "ecosystem") {
      return items.map((item) => {
        const links = item.candidate.linkedEntities || [];
        const eids = new Set(links.map((l) => l.entityId));
        let clusterKey = DEFAULT_ECOSYSTEM_CLUSTER.clusterKey;
        let clusterLabel = DEFAULT_ECOSYSTEM_CLUSTER.clusterLabel;

        for (const rule of ECOSYSTEM_CLUSTER_RULES) {
          if (rule.whenAllKnockoutsPass === false && !item.eval.allKnockoutsPass) {
            clusterKey = rule.clusterKey;
            clusterLabel = rule.clusterLabel;
            break;
          }
          if (Array.isArray(rule.entityIdsAny) && rule.entityIdsAny.some((eid) => eids.has(eid))) {
            clusterKey = rule.clusterKey;
            clusterLabel = rule.clusterLabel;
            break;
          }
        }
        return { ...item, clusterKey, clusterLabel };
      });
    }

    if (mode === "geo") {
      const defaultGeo = GEOS.find((g) => g.code === "G2") || GEOS[0] || { code: "G2", clusterLabel: "Channel G2" };
      return items.map((item) => {
        const cell = String(item.candidate.parametricCell || "");
        if (!item.eval.allKnockoutsPass) {
          return { ...item, clusterKey: "geo-killed", clusterLabel: "Demoted / Auto-Killed" };
        }
        const matched = GEOS.find((g) => cell.includes(g.code)) || defaultGeo;
        return {
          ...item,
          clusterKey: `geo-${String(matched.code || "g2").toLowerCase()}`,
          clusterLabel: matched.clusterLabel || `Channel ${matched.code}`
        };
      });
    }

    // Default: track cluster mode driven by meta/taxonomy.json
    const defaultCluster = TRACK_CLUSTERS.find((tc) => tc.isDefault) || TRACK_CLUSTERS[TRACK_CLUSTERS.length - 1] || {
      key: "trk-hybrid",
      label: "Hybrid Appliances & Rigs"
    };
    return items.map((item) => {
      const c = item.candidate;
      const trk = String(c.track || "Hybrid Appliance");
      if (!item.eval.allKnockoutsPass || c.reviewStatus === "dismissed") {
        return { ...item, clusterKey: KILLED_CLUSTER.key, clusterLabel: KILLED_CLUSTER.label };
      }
      const matched =
        TRACK_CLUSTERS.find(
          (tc) =>
            (tc.flagTrue && Boolean(c.flags?.[tc.flagTrue])) ||
            (Array.isArray(tc.tracks) && tc.tracks.includes(trk))
        ) || defaultCluster;
      return { ...item, clusterKey: matched.key, clusterLabel: matched.label };
    });
  }

  function convexHull(pts) {
    if (pts.length <= 2) return pts;
    const sorted = [...pts].sort((a, b) => a.x - b.x || a.y - b.y);
    const cross = (o, a, b) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
    const lower = [];
    for (const p of sorted) {
      while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
      lower.push(p);
    }
    const upper = [];
    for (let i = sorted.length - 1; i >= 0; i--) {
      const p = sorted[i];
      while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
      upper.push(p);
    }
    lower.pop();
    upper.pop();
    return lower.concat(upper);
  }

  function buildPaddedEnvelopePath(pts, pad = 22) {
    if (!pts.length) return { path: "", lx: 0, ly: 0 };
    const cx = pts.reduce((a, p) => a + p.x, 0) / pts.length;
    const cy = pts.reduce((a, p) => a + p.y, 0) / pts.length;
    if (pts.length === 1) {
      const p = pts[0];
      return {
        path: `M ${p.x - pad} ${p.y} a ${pad} ${pad} 0 1 0 ${pad * 2} 0 a ${pad} ${pad} 0 1 0 ${-pad * 2} 0 Z`,
        lx: Math.max(115, Math.min(820, p.x)),
        ly: Math.max(46, p.y - pad - 5)
      };
    }
    const hull = convexHull(pts);
    const padded = hull.map((p) => {
      const dx = p.x - cx;
      const dy = p.y - cy;
      const len = Math.hypot(dx, dy) || 1;
      return {
        x: Math.max(82, Math.min(848, p.x + (dx / len) * pad)),
        y: Math.max(38, Math.min(372, p.y + (dy / len) * pad))
      };
    });
    if (padded.length === 2) {
      const [a, b] = padded;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len = Math.hypot(dx, dy) || 1;
      const nx = (-dy / len) * (pad * 0.65);
      const ny = (dx / len) * (pad * 0.65);
      const poly = [
        { x: a.x + nx, y: a.y + ny },
        { x: b.x + nx, y: b.y + ny },
        { x: b.x - nx, y: b.y - ny },
        { x: a.x - nx, y: a.y - ny }
      ];
      return {
        path: "M " + poly.map((pt) => `${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`).join(" L ") + " Z",
        lx: Math.max(115, Math.min(820, cx)),
        ly: Math.max(46, Math.min(...poly.map((p) => p.y)) - 4)
      };
    }
    const n = padded.length;
    let d = "";
    for (let i = 0; i < n; i++) {
      const curr = padded[i];
      const next = padded[(i + 1) % n];
      const mx = ((curr.x + next.x) / 2).toFixed(1);
      const my = ((curr.y + next.y) / 2).toFixed(1);
      if (i === 0) {
        const prev = padded[n - 1];
        d += `M ${((prev.x + curr.x) / 2).toFixed(1)} ${((prev.y + curr.y) / 2).toFixed(1)} `;
      }
      d += `Q ${curr.x.toFixed(1)} ${curr.y.toFixed(1)} ${mx} ${my} `;
    }
    d += "Z";
    const topY = Math.min(...padded.map((p) => p.y));
    return { path: d, lx: Math.max(115, Math.min(820, cx)), ly: Math.max(46, topY - 4) };
  }

  function relaxOverlaps(nodes) {
    if (!nodes || nodes.length > 700) return;
    const maxIter = nodes.length > 350 ? 2 : nodes.length > 150 ? 6 : 16;
    for (let iter = 0; iter < maxIter; iter++) {
      for (let i = 0; i < nodes.length; i++) {
        for (let j = i + 1; j < nodes.length; j++) {
          const a = nodes[i];
          const b = nodes[j];
          const dx = b.px - a.px;
          const dy = b.py - a.py;
          const dist = Math.hypot(dx, dy);
          const minDist = a.rad + b.rad + 4;
          if (dist < minDist) {
            const angle = dist > 0.01 ? Math.atan2(dy, dx) : ((i * 2.39996) % (Math.PI * 2));
            const push = (minDist - dist) * 0.45;
            const ox = Math.cos(angle) * push;
            const oy = Math.sin(angle) * push;
            a.px = Math.max(84, Math.min(846, a.px - ox));
            a.py = Math.max(48, Math.min(368, a.py - oy));
            b.px = Math.max(84, Math.min(846, b.px + ox));
            b.py = Math.max(48, Math.min(368, b.py + oy));
          }
        }
      }
    }
  }

  function relaxScatterLabels(entries, padL, padT, plotW, plotH) {
    const out = new Map();
    if (!entries || !entries.length) return out;
    if (entries.length > 120) {
      for (const e of entries) {
        const flipLeft = e.px + e.rad + 4 + e.w > padL + plotW - 4;
        out.set(e.id, {
          lx: flipLeft ? e.px - e.rad - 4 : e.px + e.rad + 4,
          ly: e.py + 3,
          anchor: flipLeft ? "end" : "start"
        });
      }
      return out;
    }

    const boxes = entries.map((e) => {
      const flipLeft = e.px + e.rad + 4 + e.w > padL + plotW - 4;
      const anchor = flipLeft ? "end" : "start";
      const lx = flipLeft ? e.px - e.rad - 4 : e.px + e.rad + 4;
      const ly = e.py + 3;
      const x0 = anchor === "start" ? lx : lx - e.w;
      return {
        id: e.id,
        px: e.px,
        py: e.py,
        rad: e.rad,
        anchor,
        w: e.w,
        h: 11,
        lx,
        ly,
        x0,
        y0: ly - 9
      };
    });

    const minY = padT + 4;
    const maxY = padT + plotH - 12;
    for (let iter = 0; iter < 18; iter++) {
      for (let i = 0; i < boxes.length; i++) {
        for (let j = i + 1; j < boxes.length; j++) {
          const a = boxes[i];
          const b = boxes[j];
          const overlapX = Math.min(a.x0 + a.w, b.x0 + b.w) - Math.max(a.x0, b.x0);
          const overlapY = Math.min(a.y0 + a.h, b.y0 + b.h) - Math.max(a.y0, b.y0);
          if (overlapX > 0 && overlapY > 0) {
            const pushY = (overlapY + 1.5) * 0.52;
            if (a.y0 <= b.y0) {
              a.y0 -= pushY;
              b.y0 += pushY;
            } else {
              a.y0 += pushY;
              b.y0 -= pushY;
            }
          }
        }
        // Nudge label vertically clear of other nearby bubble circles
        const box = boxes[i];
        for (let k = 0; k < boxes.length; k++) {
          if (i === k) continue;
          const dot = boxes[k];
          const nearX = dot.px + dot.rad + 2 > box.x0 && dot.px - dot.rad - 2 < box.x0 + box.w;
          const nearY = dot.py + dot.rad + 2 > box.y0 && dot.py - dot.rad - 2 < box.y0 + box.h;
          if (nearX && nearY) {
            box.y0 += box.y0 + box.h * 0.5 <= dot.py ? -4 : 4;
          }
        }
        box.y0 = Math.max(minY, Math.min(maxY, box.y0));
      }
    }

    for (const b of boxes) {
      out.set(b.id, { lx: b.lx, ly: b.y0 + 9, anchor: b.anchor });
    }
    return out;
  }

  function renderRadarSvg(m, colStroke) {
    const cx = 96;
    const cy = 78;
    const R = 42;
    const sym = root.VentureEngine?.getCurrencyConfig?.().symbol || "$";
    const axes = [
      { label: "FEAS", valStr: `${Math.round(m.rawScore)}`, val: m.rawScore / 100 },
      { label: "GM%", valStr: `${Math.round(m.grossMarginPct)}%`, val: Math.min(1, m.grossMarginPct / 85) },
      { label: "SPEED", valStr: `${Math.round(m.timeToCashDays)}d`, val: Math.max(0.05, 1 - m.timeToCashDays / 180) },
      { label: "RISK", valStr: `${sym}${m.capitalAtRiskK.toFixed(1)}k`, val: Math.max(0.05, 1 - m.capitalAtRiskK / 25) },
      { label: "MOAT", valStr: `${Math.round(m.moat)}/10`, val: m.moat / 10 },
      { label: "REACH", valStr: `${Math.round(m.channelReach)}/15`, val: m.channelReach / 15 }
    ];
    const ptAt = (i, frac) => {
      const ang = -Math.PI / 2 + (i * 2 * Math.PI) / 6;
      return { x: cx + Math.cos(ang) * R * frac, y: cy + Math.sin(ang) * R * frac };
    };
    const rings = [0.33, 0.66, 1.0]
      .map((f) => {
        const pts = axes.map((_, i) => ptAt(i, f));
        return `<polygon points="${pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ")}" fill="none" stroke="var(--chart-grid-major)" stroke-width="0.9" />`;
      })
      .join("");
    const spokes = axes
      .map((a, i) => {
        const outer = ptAt(i, 1);
        const lbl = ptAt(i, 1.38);
        return `
          <line x1="${cx}" y1="${cy}" x2="${outer.x.toFixed(1)}" y2="${outer.y.toFixed(1)}" stroke="var(--chart-axis)" stroke-width="0.8" />
          <text x="${lbl.x.toFixed(1)}" y="${(lbl.y - 2).toFixed(1)}" text-anchor="middle" fill="var(--chart-text)" font-family="var(--font-mono)" font-size="11" font-weight="600">${a.label}</text>
          <text x="${lbl.x.toFixed(1)}" y="${(lbl.y + 10).toFixed(1)}" text-anchor="middle" fill="var(--chart-text-muted)" font-family="var(--font-mono)" font-size="11">${a.valStr}</text>`;
      })
      .join("");
    const polyPts = axes.map((a, i) => ptAt(i, Math.max(0.08, Math.min(1, a.val))));
    return `
      <svg viewBox="0 0 192 156" class="radar-svg" role="img" aria-label="6-axis score profile">
        ${rings}
        ${spokes}
        <polygon points="${polyPts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ")}" fill="${colStroke}" fill-opacity="0.22" stroke="${colStroke}" stroke-width="1.6" />
      </svg>`;
  }

  function excerptText(text, maxLen = 140) {
    const clean = String(text || "").replace(/\s+/g, " ").trim();
    if (!clean || clean.length <= maxLen) return clean;
    const cut = clean.slice(0, maxLen).replace(/\s+\S*$/, "").trim();
    return `${cut || clean.slice(0, maxLen)}…`;
  }

  function renderInspector(item, allItems, ctx, colorStroke = "var(--cl-0)") {
    const el = document.getElementById("atlasInspector");
    if (!el) return;
    if (!item) {
      el.innerHTML = `<div class="mono-dim">HOVER OR CLICK ANY NODE TO PIN · DOUBLE-CLICK TO OPEN WORKSPACE</div>`;
      return;
    }
    const c = item.candidate;
    const ev = item.eval;
    const m = item.metrics;
    const d = c.dossier || {};
    const myEids = new Set((c.linkedEntities || []).map((l) => l.entityId));
    const peers = allItems
      .filter((other) => other.candidate.id !== c.id)
      .map((other) => {
        const shared = (other.candidate.linkedEntities || []).filter((l) => myEids.has(l.entityId)).length;
        return { other, shared };
      })
      .filter((x) => x.shared > 0)
      .sort((a, b) => b.shared - a.shared)
      .slice(0, 3);

    const isPinned = localState.pinnedId === c.id;
    const isMeta = c.ideaKind === "meta";
    const isOol = ev.limitStatus === "OUT_OF_LIMITS";
    const cons = ev.conservative || m.conservative || {};
    const consTone = cons.conservativeAlive === "SAFE_TARGET" || cons.conservativeAlive === "LIVING_FLOOR"
      ? "tag-emerald"
      : cons.conservativeAlive === "OP_ALIVE_ONLY"
        ? "tag-amber"
        : "tag-crimson";

    const problemText = d.problemSolved || c.demandSupply || c.whatItIs || "Not specified";
    const whatItIs = (c.whatItIs || "").trim();
    const solDetail = (d.solutionDetail && d.solutionDetail.trim() !== whatItIs) ? d.solutionDetail.trim() : "";
    const isSolLong = solDetail.length > 850;
    const isSolExpanded = localState.expandedSolutionIds.has(c.id);
    const visibleSolDetail = isSolLong && !isSolExpanded
      ? `${solDetail.slice(0, 620).replace(/\s+\S*$/, "").trim()}…`
      : solDetail;
    const replacesText = d.replaces || c.competitors || "Not specified";

    const Engine = root.VentureEngine;
    const provBadge = Engine && typeof Engine.getProvenanceBadge === "function"
      ? Engine.getProvenanceBadge(c)
      : { key: "ai_ballpark", label: "AI BALLPARK ±35%", tone: "tag-amber", tooltip: "Unverified LLM ballpark estimate" };
    const provPillHtml = `<span class="mono-tag provenance-badge ${provBadge.tone}" title="${ctx.escapeHtml(provBadge.tooltip)}">${ctx.escapeHtml(provBadge.label)}</span>`;
    const suspect = typeof ctx.getHygieneSuspect === "function" ? ctx.getHygieneSuspect(c) : null;
    const suspectCodes = suspect && Array.isArray(suspect.failedKnockouts) && suspect.failedKnockouts.length
      ? suspect.failedKnockouts.join("/")
      : "K?";
    const suspectTone = suspect?.confidence === "high" ? "tag-crimson" : "tag-amber";
    const suspectPillHtml = suspect
      ? `<span class="mono-tag suspect-badge ${suspectTone}" title="${ctx.escapeHtml(suspect.reason || "Flagged for pre-screen review")}">${ico("alert", 12)} Flagged · ${ctx.escapeHtml(humanizeToken(suspectCodes))}</span>`
      : "";
    const buyerResolved = typeof ctx.resolveTargetBuyer === "function"
      ? ctx.resolveTargetBuyer(c)
      : { text: c.buyer || "Not specified", inferred: false };
    const buyerHtml = `${ctx.escapeHtml(buyerResolved.text)}${buyerResolved.inferred ? ` <span class="inferred-tag mono" title="Inferred from ${ctx.escapeHtml(buyerResolved.source || "wedge")}">(inferred)</span>` : ""}`;
    const rStatus = c.reviewStatus || "inbox";
    const isShortlisted = rStatus === "shortlisted";
    const isCompared = localState.compareIds.has(c.id);
    const navIdx = latestNavigableList.findIndex((p) => p.candidate.id === c.id);
    const navPosText = latestNavigableList.length
      ? `${navIdx >= 0 ? navIdx + 1 : 1}/${latestNavigableList.length}`
      : "0/0";
    const navDisabled = latestNavigableList.length <= 1 ? "disabled" : "";
    const heur = Engine && typeof Engine.computeHeuristicDetails === "function"
      ? Engine.computeHeuristicDetails(c, ctx.state.profile, ctx.state.buyers)
      : { breakdown: [], coherenceWarnings: ev.coherenceWarnings || [] };
    const heurBarsHtml = (heur.breakdown || [])
      .map((row) => {
        const pctS = row.max > 0 ? Math.min(100, Math.round((row.stored / row.max) * 100)) : 0;
        const pctH = row.max > 0 ? Math.min(100, Math.round((row.heuristic / row.max) * 100)) : 0;
        const shortLabel = row.shortLabel || row.label;
        const tipText = `${row.label} (0–${row.max} pts)${row.help ? `: ${row.help}` : ""}`;
        return `<div class="heur-mini-row">
          <span class="heur-mini-lbl" title="${ctx.escapeHtml(tipText)}">${ctx.escapeHtml(shortLabel)}</span>
          <div class="heur-mini-bar" title="Stored ${row.stored}/${row.max} · Heuristic ${row.heuristic}/${row.max}">
            <div class="heur-mini-fill" style="width:${pctS}%"></div>
            <div class="heur-mini-target" style="left:calc(${pctH}% - 1px)"></div>
          </div>
          <span>${row.stored}/${row.max}${row.delta !== 0 ? ` (${row.delta > 0 ? "+" : ""}${row.delta})` : ""}</span>
        </div>`;
      })
      .join("");

    const inspTags = (m.tags || []).slice(0, 10);
    const inspTagsHtml = inspTags.length
      ? `<div class="chip-grid">${inspTags
          .map((t) => {
            const act = localState.selectedTags.has(t);
            return `<button type="button" class="tag-filter-chip ${act ? "active" : ""}" data-insp-tag="${ctx.escapeHtml(t)}" aria-pressed="${String(act)}">#${ctx.escapeHtml(t)}</button>`;
          })
          .join("")}</div>`
      : "";

    const warns = Array.isArray(ev.coherenceWarnings) ? ev.coherenceWarnings : [];
    const warnsHtml = warns.length
      ? `<div class="coherence-warn-list">${warns
          .map((w) => {
            const sev = String(w.severity || "info").toLowerCase();
            const cls = sev === "error" ? "tag-crimson" : sev === "warn" ? "tag-amber" : "tag-cyan";
            return `<div class="coherence-warn-item sev-${ctx.escapeHtml(sev)}"><span class="mono-tag ${cls}">${ctx.escapeHtml(humanizeToken(w.code || "Warn"))}</span><span>${ctx.escapeHtml(w.message || "")}</span></div>`;
          })
          .join("")}</div>`
      : "";

    const bd = m.expenseBreakdown || {};
    const cap = bd.oneTimeCapex || {};
    const bom = bd.recurringPerUnit || {};
    const wc = bd.workingCapital || {};
    const rec = bd.reconciliation || {};
    const expBadgeCls = rec.status === "RECONCILED"
      ? "tag-emerald"
      : rec.status === "PARTIAL_ITEMIZED"
        ? "tag-cyan"
        : "tag-amber";
    const expBadgeTxt = rec.status === "DELTA_WARN"
      ? "Econ Delta"
      : rec.isLegacyFallback
        ? "Aggregate Econ"
        : "Itemized";
    const capItems = Array.isArray(cap.items) ? cap.items : [];
    const bomItems = Array.isArray(bom.items) ? bom.items : [];
    const wcItems = Array.isArray(wc.items) ? wc.items : [];
    const shownCap = capItems.slice(0, 3);
    const shownBom = bomItems.slice(0, 3);
    const shownWc = wcItems.slice(0, 2);
    const overflowItems =
      Math.max(0, capItems.length - shownCap.length) +
      Math.max(0, bomItems.length - shownBom.length) +
      Math.max(0, wcItems.length - shownWc.length);
    const fmtLineList = (items, emptyMsg) =>
      items.length
        ? `<ul class="insp-exp-lines">${items
            .map(
              (it) =>
                `<li><span>${it.qty} × ${ctx.escapeHtml(it.name)}</span><strong class="mono">${ctx.formatCurrency(it.lineTotal)}</strong></li>`
            )
            .join("")}</ul>`
        : `<div class="micro-meta">${emptyMsg}</div>`;

    const econSchema = (root.VentureEngine && typeof root.VentureEngine.getTrackEconomicsSchema === "function")
      ? root.VentureEngine.getTrackEconomicsSchema(c)
      : { costDrawerTitle: "Expense Split · CapEx vs. Recurring BoM vs. Working Capital", capexCardTitle: "One-Time CapEx", bomCardTitle: "Recurring Unit BoM", wcCardTitle: "Working Capital", bomShort: "BoM", mfgShort: "Mfg", pkgShort: "Pkg", unitShort: "u" };
    const inspExpenseHtml = `
      <div class="insp-expense-box">
        <div class="insp-exp-head mono">
          <span>${ctx.escapeHtml(econSchema.costDrawerTitle)}</span>
          <span class="chip-grid">${provPillHtml}<span class="mono-tag ${expBadgeCls}">${expBadgeTxt}</span></span>
        </div>
        <div class="insp-exp-rows">
          <div class="insp-exp-row">
            <div class="insp-exp-row-top mono">
              <span>${ctx.escapeHtml(econSchema.capexCardTitle)}</span>
              <strong>${ctx.formatCurrency(cap.effectiveTotal ?? m.econ.capex ?? 0)}</strong>
            </div>
            ${fmtLineList(shownCap, "Aggregate CapEx (pending itemized list)")}
          </div>
          <div class="insp-exp-row">
            <div class="insp-exp-row-top mono">
              <span>${ctx.escapeHtml(econSchema.bomCardTitle)}</span>
              <strong>${ctx.formatCurrency(bom.isItemized ? bom.itemizedBomTotal : (bom.econLandedBom ?? m.econ.landedBom ?? 0))}/${ctx.escapeHtml(econSchema.unitShort)} <span class="mono-dim">(Var ${ctx.formatCurrency(bom.variableCost ?? m.calc.variableCost)}/${ctx.escapeHtml(econSchema.unitShort)} · Sell ${ctx.formatCurrency(bom.sellPrice ?? m.econ.sellPrice ?? 0)}/${ctx.escapeHtml(econSchema.unitShort)})</span></strong>
            </div>
            ${fmtLineList(shownBom, `Aggregate ${econSchema.bomShort} + ${econSchema.mfgShort} ${ctx.formatCurrency(bom.outsourcedMfg ?? m.econ.outsourcedMfg ?? 0)} + ${econSchema.pkgShort} ${ctx.formatCurrency(bom.pkgShip ?? m.econ.pkgShip ?? 0)}`)}
          </div>
          <div class="insp-exp-row">
            <div class="insp-exp-row-top mono">
              <span>${ctx.escapeHtml(econSchema.wcCardTitle)}</span>
              <strong>${ctx.formatCurrency(wc.isItemized ? wc.itemizedTotal : (wc.econInitialInventory ?? m.econ.initialInventory ?? 0))} <span class="mono-dim">(CAR ${ctx.formatCurrency(wc.totalCapitalAtRisk ?? m.calc.totalCapitalAtRisk)} · Max Loss ${ctx.formatCurrency(wc.maxUnrecoverableLoss ?? m.maxUnrecoverableLoss)})</span></strong>
            </div>
            ${fmtLineList(shownWc, `Aggregate ${econSchema.inventoryLabel || "working capital reserve"}`)}
          </div>
        </div>
        ${overflowItems > 0 ? `<a class="link-help-btn mono" href="#/ideas/${encodeURIComponent(c.id)}">+${overflowItems} more items in Dossier →</a>` : ""}
      </div>
    `;

    const inspCorrs = ctx.hygieneIndex?.correlationsByIdeaId?.get(c.id) || [];
    const inspWedge = ctx.hygieneIndex?.wedgeByIdeaId?.get(c.id) || null;
    const inspCorrsHtml = (inspCorrs.length || inspWedge)
      ? `<div class="insp-cons-box">
          <div class="micro-meta">Gemma Correlations${inspWedge ? ` · ${ctx.escapeHtml(inspWedge.wedgeName || inspWedge.wedgeId)}` : ""}</div>
          ${inspCorrs.length ? `<div class="chip-grid mt-8">${inspCorrs.slice(0, 5).map((p) => {
            const peerId = p.ideaA === c.id ? p.ideaB : p.ideaA;
            const peerName = p.ideaA === c.id ? (p.nameB || p.ideaB) : (p.nameA || p.ideaA);
            return `<a class="mono-tag tag-emerald" href="#/ideas/${encodeURIComponent(peerId)}">${ctx.escapeHtml(String(peerName).split("·")[0].trim())} · cos ${Number(p.cosine || 0).toFixed(2)}</a>`;
          }).join("")}</div>` : ""}
        </div>`
      : "";

    const cleanClusterBadge = String(item.clusterLabel || "").replace(/^(CLUSTER|ECO|CHANNEL|VERDICT|LENS)\s*\/\/\s*/i, "");

    el.innerHTML = `
      <div class="atlas-insp-sticky-head">
        <div class="atlas-insp-top">
          <div class="chip-grid">
            <span class="mono-tag tag-cyan">${ctx.escapeHtml(cleanClusterBadge)}</span>
            ${provPillHtml}
            ${suspectPillHtml}
            ${isMeta ? `<span class="mono-tag tag-meta">Meta</span>` : ""}
            ${isOol ? `<span class="mono-tag tag-crimson">Out of Limits</span>` : ""}
          </div>
          <span class="micro-meta">${isPinned ? "Pinned" : "Quick Preview"}</span>
        </div>
        <h3 class="atlas-insp-title">${ctx.escapeHtml(c.name)}</h3>
        <div class="atlas-insp-triage-bar" role="toolbar" aria-label="Quick idea triage actions">
          <button type="button" class="btn btn-sm btn-ghost insp-triage-btn ${isShortlisted ? "is-shortlisted" : ""}" data-insp-act="shortlist" aria-pressed="${String(isShortlisted)}" title="Toggle shortlist respecting WIP=2 (Shortcut: S)">${ico("star", 13)} ${isShortlisted ? "Shortlisted" : "Shortlist"}</button>
          <button type="button" class="btn btn-sm btn-ghost insp-triage-btn ${isCompared ? "is-compared" : ""}" data-insp-act="compare" aria-pressed="${String(isCompared)}" title="Add or remove from comparator (Shortcut: C)">${ico("layers", 13)} ${isCompared ? "Compared" : "Compare"}</button>
          <button type="button" class="btn btn-sm btn-ghost insp-triage-btn" data-insp-act="dismiss" title="Dismiss and advance to next idea (Shortcut: X)">${ico("x", 13)} Dismiss</button>
          <a class="btn btn-sm btn-primary insp-triage-btn" href="#/ideas/${encodeURIComponent(c.id)}" title="Open full Idea Dossier (Shortcut: Enter)">Open Dossier →</a>
          <div class="insp-nav-group mono">
            <button type="button" class="btn btn-sm btn-ghost insp-triage-btn" data-insp-nav="-1" ${navDisabled} title="Previous idea (Shortcut: K or ↑)">← Prev</button>
            <span class="insp-nav-pos">${ctx.escapeHtml(navPosText)}</span>
            <button type="button" class="btn btn-sm btn-ghost insp-triage-btn" data-insp-nav="1" ${navDisabled} title="Next idea (Shortcut: J or ↓)">Next →</button>
          </div>
        </div>
      </div>

      ${
        suspect
          ? `<div class="insp-suspect-strip ${suspect.confidence === "high" ? "is-high" : "is-med"}" role="status">
              <strong class="mono">${ico("alert", 13)} Gemma ${ctx.escapeHtml(suspectCodes)} (${ctx.escapeHtml(String(suspect.confidence || "medium"))})</strong>
              <span>${ctx.escapeHtml(suspect.reason || "Flagged by local Gemma K1/K3/K4 pre-screener.")}</span>
            </div>`
          : ""
      }

      <div class="atlas-insp-narrative">
        <div class="insp-narrative-section insp-problem">
          <div class="insp-section-k">The Problem</div>
          <p class="atlas-insp-prob">${ctx.escapeHtml(problemText)}</p>
        </div>
        <div class="insp-narrative-section insp-solution">
          <div class="insp-section-k">Solution &amp; How It Works</div>
          ${whatItIs ? `<p class="atlas-insp-sol">${ctx.escapeHtml(whatItIs)}</p>` : ""}
          ${visibleSolDetail ? `<p class="atlas-insp-sol mt-8">${ctx.escapeHtml(visibleSolDetail)}</p>` : ""}
          ${isSolLong ? `<button type="button" class="link-help-btn mono mt-8" data-insp-toggle-sol="${ctx.escapeHtml(c.id)}" aria-expanded="${String(isSolExpanded)}">${isSolExpanded ? "Collapse Walkthrough" : "Read Full Walkthrough"}</button>` : ""}
        </div>
        <div class="insp-narrative-section insp-buyer-grid">
          <div>
            <div class="insp-section-k">Target Buyer</div>
            <p class="atlas-insp-meta-text">${buyerHtml}</p>
          </div>
          <div>
            <div class="insp-section-k">What It Replaces</div>
            <p class="atlas-insp-meta-text">${ctx.escapeHtml(replacesText)}</p>
          </div>
        </div>
      </div>

      <div class="atlas-insp-analytics">
        <div class="atlas-insp-head">
          <div class="atlas-insp-analytics-meta">
            <div class="chip-grid">
              <span class="mono-tag tone-${ev.verdict.tone}">${ctx.escapeHtml(ev.verdict.label)}</span>
              <span class="mono-tag">${ctx.escapeHtml(c.track || "General")}</span>
              ${ev.verdict.shopAction ? `<span class="mono-tag">${ctx.escapeHtml(humanizeToken(ev.verdict.tier || ""))} → ${ctx.escapeHtml(humanizeToken(ev.verdict.shopAction))}</span>` : ""}
            </div>
            <div class="atlas-insp-metrics mono mt-8">
              <span>Score ${ev.rawScore}/100</span>
              <span>GM ${m.grossMarginPct}%</span>
              <span>TTC ${m.timeToCashDays}d</span>
              <span>Sources ${m.sourcesCount}</span>
              <span>Links ${m.linksCount} · Notes ${m.notesCount}</span>
            </div>
          </div>
          ${renderRadarSvg(m, colorStroke)}
        </div>
        <details class="atlas-insp-more" id="atlasInspMoreDetails" ${localState.inspMoreOpen ? "open" : ""}>
          <summary>
            <span>9-Criterion Breakdown, Unit Econ &amp; Correlations</span>
            <span class="micro-meta">${heur.breakdown?.length || 9} criteria${inspCorrs.length ? ` · ${inspCorrs.length} correlated` : ""}</span>
          </summary>
          <div class="atlas-insp-more-body">
            <div class="insp-cons-box mono">
              <div>Target (${m.econ.targetMonthlyUnits || 0}u/mo): <strong>${ctx.escapeHtml(humanizeToken(m.calc.defaultAliveStatus))}</strong> (${ctx.formatCurrency(m.calc.monthlySurplus)}/mo · OP ${m.calc.breakEvenUnitsMo ?? "—"}u / LIV ${m.calc.livingBreakEvenUnitsMo ?? "—"}u)</div>
              <div>Conservative (${cons.conservativeUnits ?? "—"}u/mo): <span class="mono-tag ${consTone}">${ctx.escapeHtml(humanizeToken(cons.conservativeAlive || "—"))}</span> (${ctx.formatCurrency(cons.conservativeMonthlySurplus ?? 0)}/mo)</div>
            </div>
            ${inspExpenseHtml}
            ${
              heurBarsHtml
                ? `<div class="heur-mini-grid">
                    <div class="heur-mini-head mono">
                      <span>9-Criterion Score (Bar = Stored · Tick = Audit)</span>
                      <button type="button" class="link-help-btn mono" data-open-help="rubric" title="Open Glossary explanation for all 9 scoring criteria">? Glossary</button>
                    </div>
                    ${heurBarsHtml}
                  </div>`
                : ""
            }
            ${inspCorrsHtml}
            ${inspTagsHtml}
            ${warnsHtml}
            ${
              peers.length
                ? `<div class="atlas-peers mono-dim">Shared Ecosystem: ${peers
                    .map((p) => `${ctx.escapeHtml(p.other.candidate.name.split("·")[0].trim())} (${p.shared} shared)`)
                    .join(" · ")}</div>`
                : ""
            }
          </div>
        </details>
        <div class="atlas-insp-kbd-hint mono">J/K Navigate · S Shortlist · X Dismiss · C Compare · Enter Dossier</div>
      </div>
    `;

    el.querySelector("#atlasInspMoreDetails")?.addEventListener("toggle", (e) => {
      localState.inspMoreOpen = Boolean(e.currentTarget.open);
    });

    el.querySelector('[data-insp-act="shortlist"]')?.addEventListener("click", () => toggleShortlistActive(c.id));
    el.querySelector('[data-insp-act="compare"]')?.addEventListener("click", () => toggleCompareActive(c.id));
    el.querySelector('[data-insp-act="dismiss"]')?.addEventListener("click", () => dismissActiveAndAdvance(c.id));
    el.querySelectorAll("[data-insp-nav]").forEach((btn) => {
      btn.addEventListener("click", () => stepNavigableIdea(Number(btn.dataset.inspNav || 1)));
    });

    el.querySelectorAll("[data-insp-toggle-sol]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const cid = btn.dataset.inspToggleSol;
        if (localState.expandedSolutionIds.has(cid)) localState.expandedSolutionIds.delete(cid);
        else localState.expandedSolutionIds.add(cid);
        renderInspector(item, allItems, ctx, colorStroke);
      });
    });
    el.querySelectorAll("[data-insp-tag]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const tag = btn.dataset.inspTag;
        if (localState.selectedTags.has(tag)) localState.selectedTags.delete(tag);
        else localState.selectedTags.add(tag);
        renderAtlas(latestCtx);
      });
    });
    el.querySelectorAll("[data-open-help]").forEach((btn) => {
      btn.addEventListener("click", () => {
        root.VentureOpenHelp?.(btn.dataset.openHelp || "");
      });
    });
  }

  function applySvgViewBox(svg) {
    if (!svg) return;
    const { w: W, h: H } = getSvgDims();
    if (localState.viewMode === "parallel" || localState.zoom <= 1.01) {
      svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
      return;
    }
    const vw = W / localState.zoom;
    const vh = H / localState.zoom;
    const vx = Math.max(0, Math.min(W - vw, localState.panX));
    const vy = Math.max(0, Math.min(H - vh, localState.panY));
    localState.panX = vx;
    localState.panY = vy;
    svg.setAttribute("viewBox", `${vx.toFixed(1)} ${vy.toFixed(1)} ${vw.toFixed(1)} ${vh.toFixed(1)}`);
  }

  function applyLayoutModeUi() {
    const panel = document.getElementById("atlasPanel");
    if (panel) {
      panel.classList.toggle("atlas-wide", localState.layoutMode === "wide");
      panel.classList.toggle("atlas-fullscreen", localState.layoutMode === "fullscreen");
    }
    if (typeof document !== "undefined" && document.body) {
      document.body.style.overflow = localState.layoutMode === "fullscreen" ? "hidden" : "";
    }
    document.querySelectorAll("#atlasLayoutToggle [data-atlas-layout]").forEach((btn) => {
      const act = btn.dataset.atlasLayout === localState.layoutMode;
      btn.classList.toggle("active", act);
      btn.setAttribute("aria-pressed", String(act));
    });
  }

  function getOrderedParallelAxes() {
    const byKey = new Map(PARALLEL_AXES.map((a) => [a.key, a]));
    const enabledSet = new Set(
      Array.isArray(localState.enabledParallelAxes) && localState.enabledParallelAxes.length >= 2
        ? localState.enabledParallelAxes
        : PARALLEL_AXES.filter((a) => !a.isExtra).map((a) => a.key)
    );
    const res = [];
    for (const k of localState.parallelOrder) {
      if (byKey.has(k) && enabledSet.has(k)) res.push(byKey.get(k));
    }
    for (const ax of PARALLEL_AXES) {
      if (enabledSet.has(ax.key) && !res.some((r) => r.key === ax.key)) res.push(ax);
    }
    return res.length >= 2 ? res : PARALLEL_AXES.slice(0, 6);
  }

  function computeDynamicAxes(plotted) {
    const ordered = getOrderedParallelAxes();
    return ordered.map((ax) => {
      const vals = plotted.map((p) => Number(p.metrics[ax.key] || 0));
      const dataMin = vals.length ? Math.min(...vals) : ax.min;
      const dataMax = vals.length ? Math.max(...vals) : ax.max;
      const dMin = localState.parallelScale === "full" ? Math.min(ax.min, dataMin) : ax.min;
      const dMax = localState.parallelScale === "full" ? Math.max(ax.max, dataMax) : ax.max;
      return {
        ...ax,
        dMin,
        dMax,
        mid: (dMin + dMax) / 2,
        hasClippedAbove: dataMax > dMax,
        hasClippedBelow: dataMin < dMin
      };
    });
  }

  function valToY(rawV, ax, topY, botY) {
    let t = (rawV - ax.dMin) / Math.max(1e-6, ax.dMax - ax.dMin);
    t = Math.max(0, Math.min(1, t));
    if (ax.invert) t = 1 - t;
    return botY - t * (botY - topY);
  }

  function yToVal(y, ax, topY, botY) {
    const cy = Math.max(topY, Math.min(botY, y));
    let t = (botY - cy) / Math.max(1e-6, botY - topY);
    if (ax.invert) t = 1 - t;
    return ax.dMin + t * (ax.dMax - ax.dMin);
  }

  function passesBrushes(item) {
    const entries = Object.entries(localState.brushes || {});
    if (!entries.length) return true;
    for (const [axKey, br] of entries) {
      if (!br) continue;
      const v = Number(item.metrics?.[axKey] ?? 0);
      const lo = Math.min(br.minVal, br.maxVal);
      const hi = Math.max(br.minVal, br.maxVal);
      if (br.intent === "avoid") {
        if (v >= lo - 1e-6 && v <= hi + 1e-6) return false;
      } else {
        if (v < lo - 1e-6 || v > hi + 1e-6) return false;
      }
    }
    return true;
  }

  function stepMatchedStrand(delta) {
    if (!latestParallelMeta || !latestParallelMeta.matched?.length || !latestCtx) return;
    const dynAxes = latestParallelMeta.dynamicAxes || [];
    const selAx = dynAxes.find((a) => a.key === localState.selectedParallelAxisKey) || dynAxes[0];
    const list = [...latestParallelMeta.matched];
    if (selAx) {
      list.sort((a, b) => {
        const av = Number(a.metrics?.[selAx.key] ?? 0);
        const bv = Number(b.metrics?.[selAx.key] ?? 0);
        if (av !== bv) return selAx.invert ? av - bv : bv - av;
        return String(a.candidate.id).localeCompare(String(b.candidate.id));
      });
    }
    const curId = localState.pinnedId || localState.hoveredId;
    const idx = list.findIndex((p) => p.candidate.id === curId);
    const nextIdx = idx === -1 ? (delta >= 0 ? 0 : list.length - 1) : (idx + delta + list.length) % list.length;
    const nextId = list[nextIdx].candidate.id;
    localState.pinnedId = nextId;
    localState.hoveredId = nextId;
    renderAtlas(latestCtx);
  }

  function detectSparseGaps(plotted, dynamicAxes) {
    const gaps = [];
    for (const ax of dynamicAxes) {
      const span = Math.max(1e-6, ax.dMax - ax.dMin);
      const step = span / 3;
      const bandLabels = ax.invert ? ["OPTIMAL", "MID", "STRETCH"] : ["LOW", "MID", "HIGH"];
      for (let bi = 0; bi < 3; bi++) {
        const lo = ax.dMin + bi * step;
        const hi = ax.dMin + (bi + 1) * step;
        const count = plotted.filter((p) => {
          const v = Number(p.metrics[ax.key] || 0);
          return bi === 2 ? v >= lo && v <= hi + 1e-6 : v >= lo && v < hi;
        }).length;
        gaps.push({
          key: ax.key,
          label: ax.label,
          unit: ax.unit,
          fmt: ax.fmt,
          bandName: bandLabels[ax.invert ? 2 - bi : bi],
          minVal: Number(lo.toFixed(2)),
          maxVal: Number(hi.toFixed(2)),
          count
        });
      }
    }
    return gaps.sort((a, b) => a.count - b.count).slice(0, 6);
  }

  function buildGeminiGapBrief(plotted, matched, dynamicAxes, topGaps) {
    const brushEntries = Object.entries(localState.brushes || {});
    const targetLines = [];
    if (brushEntries.length) {
      for (const [k, br] of brushEntries) {
        const ax = dynamicAxes.find((a) => a.key === k) || PARALLEL_AXES.find((a) => a.key === k);
        if (!ax) continue;
        const lo = ax.fmt(Math.min(br.minVal, br.maxVal));
        const hi = ax.fmt(Math.max(br.minVal, br.maxVal));
        const verb = br.intent === "avoid" ? "AVOID / DO NOT TARGET" : "FETCH MORE IDEAS IN TARGET";
        targetLines.push(`- ${ax.label} [${ax.unit}]: ${verb} range ${lo} .. ${hi}`);
      }
    } else {
      for (const g of topGaps.slice(0, 3)) {
        targetLines.push(`- [Auto-Detected Gap · only ${g.count} existing] ${g.label} [${g.unit}]: FETCH MORE in ${g.fmt(g.minVal)} .. ${g.fmt(g.maxVal)}`);
      }
    }

    const symGap = root.VentureEngine?.getCurrencyConfig?.().symbol || "$";
    const activeSample = matched.slice(0, 12).map((p) => {
      const c = p.candidate;
      return `  - ${c.name} (${c.parametricCell || c.track}) [FEAS ${p.metrics.rawScore}, GM ${Math.round(p.metrics.grossMarginPct)}%, ${Math.round(p.metrics.timeToCashDays)}d, ${symGap}${p.metrics.capitalAtRiskK.toFixed(1)}k]`;
    });

    const lensCounts = new Map();
    for (const p of plotted) {
      const m = String(p.candidate.parametricCell || "").match(/L\d{2}/);
      if (m) lensCounts.set(m[0], (lensCounts.get(m[0]) || 0) + 1);
    }
    const sparseLenses = Object.keys(LENS_NAMES)
      .map((code) => ({ code, name: LENS_NAMES[code], cnt: lensCounts.get(code) || 0 }))
      .sort((a, b) => a.cnt - b.cnt)
      .slice(0, 4)
      .map((l) => `${l.code} (${l.name}: ${l.cnt} ideas)`);

    return [
      "You are generating a targeted Gemini Aibo research batch strictly guided by our 6D Parallel Atlas gap analysis.",
      "",
      "### 1. Mandatory Docs to Read First (do NOT read application code)",
      "- `docs/AGENT_ONBOARDING.md`",
      "- `meta/founder_constraints.json`, `meta/knockouts.json`, `meta/rubric.json`, `meta/taxonomy.json`, `meta/ecosystem_rules.json`",
      "- `meta/schemas/idea_batch.schema.json`",
      "",
      "### 2. 6D Quantitative Threshold Targets (Brushed in Aibo)",
      ...targetLines,
      "",
      `### 3. Under-Explored Lenses in Corpus (${plotted.length} total · ${matched.length} currently matched)`,
      `- Prioritize: ${sparseLenses.join(" | ")}`,
      "",
      `### 4. Existing Ideas Already in Current Window (${matched.length}) — DO NOT DUPLICATE`,
      ...(activeSample.length ? activeSample : ["  - (0 existing ideas fall inside this brushed threshold window — high-priority greenfield gap!)"]),
      "",
      "### 5. Deliverable & Dry-Run Contract",
      "- Research real COTS parts, competitor pricing (with real verified URLs in `sources[]`), and real regional or global Suppliers & Buyers (`entities[]` + `links[]`).",
      "- Classify honestly (`IN_LIMITS` vs `OUT_OF_LIMITS`, `ideaKind`: `product` or `meta`, `reviewStatus: \"inbox\"`, `liquidationPct: 50` baseline).",
      "- Output valid JSON matching `meta/schemas/idea_batch.schema.json`, then validate via `python3 research/ingest_ideas.py <file>.json --dry-run` before ingesting."
    ].join("\n");
  }

  function bindGlobalStudioKeys() {
    if (globalKeysBound || typeof window === "undefined") return;
    globalKeysBound = true;
    window.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        const pop = document.getElementById("atlasViewOptionsPopover");
        const popBtn = document.getElementById("atlasViewOptionsBtn");
        if (pop && !pop.classList.contains("hidden")) {
          pop.classList.add("hidden");
          if (popBtn) popBtn.setAttribute("aria-expanded", "false");
          return;
        }
        if (localState.layoutMode === "fullscreen") {
          localState.layoutMode = "split";
          applyLayoutModeUi();
          if (latestCtx) renderAtlas(latestCtx);
          return;
        }
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const ideasTab = document.getElementById("tab-ideas");
      if (!ideasTab || !ideasTab.classList.contains("active")) return;
      if (document.querySelector("dialog[open]")) return;

      const activeEl = document.activeElement;
      const tag = (activeEl?.tagName || "").toUpperCase();
      if (["INPUT", "TEXTAREA", "SELECT"].includes(tag) || activeEl?.isContentEditable) return;

      const key = e.key;
      const lower = key.toLowerCase();

      if (lower === "j" || key === "ArrowDown") {
        if (!latestNavigableList.length) return;
        e.preventDefault();
        stepNavigableIdea(1);
        return;
      }
      if (lower === "k" || key === "ArrowUp") {
        if (!latestNavigableList.length) return;
        e.preventDefault();
        stepNavigableIdea(-1);
        return;
      }
      if (localState.viewMode === "parallel" && latestParallelMeta?.matched?.length) {
        if (key === "ArrowLeft") {
          e.preventDefault();
          stepMatchedStrand(-1);
          return;
        }
        if (key === "ArrowRight") {
          e.preventDefault();
          stepMatchedStrand(1);
          return;
        }
      }
      if (lower === "s") {
        e.preventDefault();
        toggleShortlistActive();
        return;
      }
      if (lower === "x") {
        e.preventDefault();
        dismissActiveAndAdvance();
        return;
      }
      if (lower === "c") {
        e.preventDefault();
        toggleCompareActive();
        return;
      }
      if (key === "Enter" && !["BUTTON", "A"].includes(tag) && !activeEl?.closest("[data-atlas-id]")) {
        const cid = getActiveInspectorId();
        if (cid) {
          e.preventDefault();
          openActiveKillSheet(cid);
        }
      }
    });
  }

  function bindParallelBrushInteraction(svg) {
    if (!svg || parallelDragBound) return;
    parallelDragBound = true;

    let dragState = null; // { svgRect, axKey, mode: 'new'|'move'|'top'|'bot', startY, origTopY, origBotY }
    let rafPending = false;

    const toSvgY = (svgRect, clientY) => {
      const { h: H } = getSvgDims();
      if (!svgRect || !svgRect.height) return 0;
      return ((clientY - svgRect.top) / svgRect.height) * H;
    };

    svg.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 || localState.viewMode !== "parallel" || !latestParallelMeta) return;
      const handleEl = e.target.closest("[data-brush-handle]");
      const rectEl = e.target.closest("[data-brush-rect]");
      const railEl = e.target.closest("[data-brush-axis]");
      const axKey = handleEl?.dataset.brushAxis || rectEl?.dataset.brushRect || railEl?.dataset.brushAxis;
      if (!axKey) return;

      const ax = latestParallelMeta.dynamicAxes.find((a) => a.key === axKey);
      if (!ax) return;
      e.preventDefault();

      const svgRect = svg.getBoundingClientRect();
      const { topY, botY } = latestParallelMeta;
      const yNow = Math.max(topY, Math.min(botY, toSvgY(svgRect, e.clientY)));
      const existing = localState.brushes[axKey];

      if (handleEl && existing) {
        const yA = valToY(existing.minVal, ax, topY, botY);
        const yB = valToY(existing.maxVal, ax, topY, botY);
        dragState = {
          svgRect,
          axKey,
          mode: handleEl.dataset.brushHandle === "top" ? "top" : "bot",
          startY: yNow,
          origTopY: Math.min(yA, yB),
          origBotY: Math.max(yA, yB)
        };
      } else if (rectEl && existing) {
        const yA = valToY(existing.minVal, ax, topY, botY);
        const yB = valToY(existing.maxVal, ax, topY, botY);
        rectEl.classList.add("dragging");
        dragState = {
          svgRect,
          axKey,
          mode: "move",
          startY: yNow,
          origTopY: Math.min(yA, yB),
          origBotY: Math.max(yA, yB)
        };
      } else {
        dragState = {
          svgRect,
          axKey,
          mode: "new",
          startY: yNow,
          origTopY: yNow,
          origBotY: yNow
        };
      }
    });

    svg.addEventListener("dblclick", (e) => {
      if (localState.viewMode !== "parallel") return;
      const target = e.target.closest("[data-brush-axis], [data-brush-rect], [data-brush-handle]");
      const axKey = target?.dataset.brushAxis || target?.dataset.brushRect;
      if (axKey && localState.brushes[axKey]) {
        delete localState.brushes[axKey];
        if (latestCtx) renderAtlas(latestCtx);
      }
    });

    const onMove = (e) => {
      if (!dragState || !latestParallelMeta) return;
      const { dynamicAxes, topY, botY } = latestParallelMeta;
      const ax = dynamicAxes.find((a) => a.key === dragState.axKey);
      if (!ax) return;
      const yCur = Math.max(topY, Math.min(botY, toSvgY(dragState.svgRect, e.clientY)));
      let y1 = dragState.origTopY;
      let y2 = dragState.origBotY;

      if (dragState.mode === "new") {
        y1 = dragState.startY;
        y2 = yCur;
      } else if (dragState.mode === "move") {
        const hSpan = dragState.origBotY - dragState.origTopY;
        const dy = yCur - dragState.startY;
        const clampedTop = Math.max(topY, Math.min(botY - hSpan, dragState.origTopY + dy));
        y1 = clampedTop;
        y2 = clampedTop + hSpan;
      } else if (dragState.mode === "top") {
        y1 = Math.min(dragState.origBotY - 6, Math.max(topY, yCur));
        y2 = dragState.origBotY;
      } else if (dragState.mode === "bot") {
        y1 = dragState.origTopY;
        y2 = Math.max(dragState.origTopY + 6, Math.min(botY, yCur));
      }

      if (Math.abs(y2 - y1) >= 4) {
        const v1 = yToVal(y1, ax, topY, botY);
        const v2 = yToVal(y2, ax, topY, botY);
        const prevIntent = localState.brushes[dragState.axKey]?.intent || "more";
        localState.brushes[dragState.axKey] = {
          minVal: Math.min(v1, v2),
          maxVal: Math.max(v1, v2),
          intent: prevIntent
        };
      }

      if (!rafPending) {
        rafPending = true;
        requestAnimationFrame(() => {
          rafPending = false;
          if (latestCtx) renderAtlas(latestCtx);
        });
      }
    };

    const onUp = (e) => {
      if (!dragState) return;
      const wasNewTap = dragState.mode === "new" && Math.abs(toSvgY(dragState.svgRect, e.clientY) - dragState.startY) < 4;
      if (wasNewTap) {
        delete localState.brushes[dragState.axKey];
      }
      dragState = null;
      if (latestCtx) renderAtlas(latestCtx);
    };

    document.addEventListener("pointermove", onMove);
    document.addEventListener("pointerup", onUp);
    document.addEventListener("pointercancel", onUp);
  }

  function bindAtlasControls(ctx) {
    bindGlobalStudioKeys();
    if (controlsBound) return;
    controlsBound = true;

    const xSel = document.getElementById("atlasXDim");
    const ySel = document.getElementById("atlasYDim");
    const cSel = document.getElementById("atlasClusterMode");
    const sSel = document.getElementById("atlasSizeDim");
    if (xSel && !xSel.options.length && DIMS.length) {
      populateAxisSelects();
    }
    xSel?.addEventListener("change", () => {
      localState.xDim = xSel.value;
      renderAtlas(latestCtx);
    });
    ySel?.addEventListener("change", () => {
      localState.yDim = ySel.value;
      renderAtlas(latestCtx);
    });
    cSel?.addEventListener("change", () => {
      localState.clusterMode = cSel.value;
      localState.excludedClusters.clear();
      renderAtlas(latestCtx);
    });
    sSel?.addEventListener("change", () => {
      localState.sizeDim = sSel.value;
      renderAtlas(latestCtx);
    });

    let searchDebounceTimer = null;
    document.getElementById("atlasSearchInput")?.addEventListener("input", (e) => {
      const nextQ = e.target.value.trim().toLowerCase();
      clearTimeout(searchDebounceTimer);
      searchDebounceTimer = setTimeout(() => {
        localState.searchQuery = nextQ;
        renderAtlas(latestCtx);
      }, 100);
    });

    const viewOptsBtn = document.getElementById("atlasViewOptionsBtn");
    const viewOptsPop = document.getElementById("atlasViewOptionsPopover");
    if (viewOptsBtn && viewOptsPop) {
      viewOptsBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        const isHidden = viewOptsPop.classList.toggle("hidden");
        viewOptsBtn.setAttribute("aria-expanded", String(!isHidden));
      });
      document.addEventListener("click", (e) => {
        if (!viewOptsPop.classList.contains("hidden") && !viewOptsPop.contains(e.target) && e.target !== viewOptsBtn) {
          viewOptsPop.classList.add("hidden");
          viewOptsBtn.setAttribute("aria-expanded", "false");
        }
      });
    }

    document.getElementById("atlasModeToggle")?.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-atlas-mode]");
      if (!btn) return;
      setAtlasMode(btn.dataset.atlasMode);
      renderAtlas(latestCtx);
    });

    document.getElementById("atlasSuspectFilterBtn")?.addEventListener("click", () => {
      if (localState.suspectFilterMode === "all") localState.suspectFilterMode = "hide";
      else if (localState.suspectFilterMode === "hide") localState.suspectFilterMode = "only";
      else localState.suspectFilterMode = "all";
      renderAtlas(latestCtx);
    });

    document.getElementById("atlasLayoutToggle")?.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-atlas-layout]");
      if (!btn) return;
      localState.layoutMode = btn.dataset.atlasLayout;
      applyLayoutModeUi();
      renderAtlas(latestCtx);
    });

    document.getElementById("atlasZoomIn")?.addEventListener("click", () => {
      const { w: W, h: H } = getSvgDims();
      const prevZoom = localState.zoom;
      localState.zoom = Math.min(5, Number((localState.zoom * 1.4).toFixed(2)));
      const cx = localState.panX + (W / prevZoom) / 2;
      const cy = localState.panY + (H / prevZoom) / 2;
      localState.panX = cx - (W / localState.zoom) / 2;
      localState.panY = cy - (H / localState.zoom) / 2;
      renderAtlas(latestCtx);
    });
    document.getElementById("atlasZoomOut")?.addEventListener("click", () => {
      localState.zoom = Math.max(1, Number((localState.zoom / 1.4).toFixed(2)));
      if (localState.zoom <= 1.05) {
        localState.zoom = 1;
        localState.panX = 0;
        localState.panY = 0;
      }
      renderAtlas(latestCtx);
    });
    document.getElementById("atlasParetoBtn")?.addEventListener("click", (e) => {
      localState.paretoSpotlight = !localState.paretoSpotlight;
      e.currentTarget.classList.toggle("btn-spotlight-active", localState.paretoSpotlight);
      e.currentTarget.setAttribute("aria-pressed", String(localState.paretoSpotlight));
      renderAtlas(latestCtx);
    });

    document.getElementById("atlasZoomReset")?.addEventListener("click", () => {
      localState.zoom = 1;
      localState.panX = 0;
      localState.panY = 0;
      localState.excludedClusters.clear();
      localState.brushes = {};
      localState.pinnedId = null;
      localState.activePreset = "all";
      localState.activeWedgeId = null;
      localState.suspectFilterMode = "all";
      localState.triageBrushedQueue = false;
      localState.selectedTags.clear();
      localState.paretoSpotlight = false;
      const pBtn = document.getElementById("atlasParetoBtn");
      if (pBtn) {
        pBtn.classList.remove("btn-spotlight-active");
        pBtn.setAttribute("aria-pressed", "false");
      }
      renderAtlas(latestCtx);
    });

    const grvToggle = document.getElementById("atlasIncludeGraveyardToggle");
    if (grvToggle) {
      grvToggle.checked = Boolean(localState.includeGraveyard);
      grvToggle.addEventListener("change", () => {
        if (latestCtx?.candFilter === "killed") {
          localState.includeGraveyard = Boolean(grvToggle.checked);
          if (!grvToggle.checked) {
            const allPill = document.querySelector('#candFilterPills [data-filter="all"]');
            if (allPill) {
              allPill.click();
              return;
            }
          }
        } else {
          localState.includeGraveyard = Boolean(grvToggle.checked);
        }
        if (latestCtx) renderAtlas(latestCtx);
      });
    }

    const svg = document.getElementById("atlasClusterSvg");
    if (svg && !panZoomBound) {
      panZoomBound = true;
      bindParallelBrushInteraction(svg);
      let panZoomRaf = false;
      const scheduleViewBox = () => {
        if (typeof requestAnimationFrame !== "function") {
          applySvgViewBox(svg);
          return;
        }
        if (panZoomRaf) return;
        panZoomRaf = true;
        requestAnimationFrame(() => {
          panZoomRaf = false;
          applySvgViewBox(svg);
        });
      };
      svg.addEventListener("wheel", (e) => {
        if (localState.viewMode !== "scatter") return;
        e.preventDefault();
        const { w: W, h: H } = getSvgDims();
        const factor = e.deltaY < 0 ? 1.2 : 0.84;
        const prevZ = localState.zoom;
        const nextZ = Math.max(1, Math.min(5, prevZ * factor));
        if (Math.abs(nextZ - prevZ) < 0.01) return;
        const rect = svg.getBoundingClientRect();
        const fx = (e.clientX - rect.left) / rect.width;
        const fy = (e.clientY - rect.top) / rect.height;
        const worldX = localState.panX + fx * (W / prevZ);
        const worldY = localState.panY + fy * (H / prevZ);
        localState.zoom = nextZ;
        localState.panX = worldX - fx * (W / nextZ);
        localState.panY = worldY - fy * (H / nextZ);
        if (nextZ <= 1.02) {
          localState.zoom = 1;
          localState.panX = 0;
          localState.panY = 0;
        }
        scheduleViewBox();
      }, { passive: false });

      let dragging = false;
      let startX = 0;
      let startY = 0;
      let startPanX = 0;
      let startPanY = 0;
      svg.addEventListener("pointerdown", (e) => {
        if (localState.viewMode !== "scatter" || e.target.closest("[data-atlas-id]") || localState.zoom <= 1.01) return;
        dragging = true;
        startX = e.clientX;
        startY = e.clientY;
        startPanX = localState.panX;
        startPanY = localState.panY;
        svg.setPointerCapture(e.pointerId);
      });
      svg.addEventListener("pointermove", (e) => {
        if (!dragging) return;
        const { w: W, h: H } = getSvgDims();
        const rect = svg.getBoundingClientRect();
        const dxWorld = ((e.clientX - startX) / rect.width) * (W / localState.zoom);
        const dyWorld = ((e.clientY - startY) / rect.height) * (H / localState.zoom);
        localState.panX = startPanX - dxWorld;
        localState.panY = startPanY - dyWorld;
        scheduleViewBox();
      });
      svg.addEventListener("pointerup", () => { dragging = false; });
    }
  }

  const LOWER_IS_BETTER_AXES = new Set(["timeToCashDays", "paybackDays", "capitalAtRiskK", "livingBe", "weeklyHours", "effortScore"]);
  const CONTENDER_TIERS = new Set(["STRONG_CONTENDER", "LOCK_READY", "SPEC_CONFIRMED", "VALIDATING"]);

  function matchesShoppingPreset(item, presetKey) {
    if (!presetKey || presetKey === "all") return true;
    const c = item.candidate;
    const ev = item.eval;
    const m = item.metrics;
    const inLim = ev.limitStatus === "IN_LIMITS";
    if (presetKey === "top_contenders") {
      return (
        ev.evidence.level >= 1 &&
        inLim &&
        ev.rawScore >= 76 &&
        m.timeToCashDays <= 45 &&
        (m.conservativeAlive === "SAFE_TARGET" || m.conservativeAlive === "LIVING_FLOOR")
      );
    }
    if (presetKey === "fast_cash_30d") {
      return inLim && m.timeToCashDays <= 30;
    }
    if (presetKey === "low_tech_cad") {
      return inLim && (Boolean(c.flags?.isQuietLowTech) || (m.tags || []).includes("low-complexity-build"));
    }
    if (presetKey === "low_capex") {
      const lowCap = Number(root.VentureEngine?.getMeta?.()?.founderConstraints?.budgetTranches?.[1]?.cap || 4000);
      return inLim && m.calc.totalCapitalAtRisk <= lowCap;
    }
    if (presetKey === "global_exw_g1") {
      return inLim && String(c.parametricCell || "").toUpperCase().includes("G1");
    }
    if (presetKey === "needs_l1_proof") {
      return ev.evidence.level === 0 && m.sourcesCount === 0;
    }
    return true;
  }

  const MAX_SCATTER_NODES = 600;
  const MAX_PARALLEL_STRANDS = 450;

  function pickVisualSubset(items, maxItems, activeId, paretoIds = null) {
    if (!Array.isArray(items) || items.length <= maxItems) return items || [];
    const picked = [];
    const pickedIds = new Set();
    const add = (it) => {
      const id = it?.candidate?.id;
      if (!id || pickedIds.has(id)) return;
      pickedIds.add(id);
      picked.push(it);
    };
    for (const it of items) {
      if (it.candidate.id === activeId || it.candidate.id === localState.pinnedId || it.candidate.id === localState.hoveredId) add(it);
    }
    for (const it of items) {
      if (picked.length >= maxItems) break;
      if (it.candidate.reviewStatus === "shortlisted" || (paretoIds && paretoIds.has(it.candidate.id))) add(it);
    }
    if (picked.length < maxItems) {
      const rem = items.filter((it) => !pickedIds.has(it.candidate.id));
      const need = maxItems - picked.length;
      const step = rem.length / Math.max(1, need);
      for (let i = 0; i < need && Math.floor(i * step) < rem.length; i++) {
        add(rem[Math.floor(i * step)]);
      }
    }
    return picked;
  }

  function computeParetoIds(items, axisKeys) {
    const pool = items.filter((x) => x.eval.limitStatus === "IN_LIMITS");
    const pareto = new Set();
    if (!pool.length || !Array.isArray(axisKeys) || !axisKeys.length) return pareto;

    // Exact O(N log N) skyline sweep for 2D
    if (axisKeys.length === 2) {
      const [k0, k1] = axisKeys;
      const lb0 = LOWER_IS_BETTER_AXES.has(k0);
      const lb1 = LOWER_IS_BETTER_AXES.has(k1);
      const beats0 = (a, b) => (lb0 ? a < b - 1e-9 : a > b + 1e-9);
      const beats1 = (a, b) => (lb1 ? a < b - 1e-9 : a > b + 1e-9);

      const sorted = pool
        .map((it) => ({
          id: it.candidate.id,
          v0: Number(it.metrics[k0] || 0),
          v1: Number(it.metrics[k1] || 0)
        }))
        .sort((a, b) => {
          if (Math.abs(a.v0 - b.v0) > 1e-9) return lb0 ? a.v0 - b.v0 : b.v0 - a.v0;
          if (Math.abs(a.v1 - b.v1) > 1e-9) return lb1 ? a.v1 - b.v1 : b.v1 - a.v1;
          return 0;
        });

      let prevBest1 = null;
      let i = 0;
      while (i < sorted.length) {
        const gV0 = sorted[i].v0;
        const grpBest1 = sorted[i].v1; // best v1 in equal-v0 group
        let j = i;
        while (j < sorted.length && Math.abs(sorted[j].v0 - gV0) <= 1e-9) {
          const item = sorted[j];
          const strictlyBeatsPrev = prevBest1 === null || beats1(item.v1, prevBest1);
          const dominatedInGroup = beats1(grpBest1, item.v1);
          if (strictlyBeatsPrev && !dominatedInGroup) pareto.add(item.id);
          j++;
        }
        if (prevBest1 === null || beats1(grpBest1, prevBest1)) prevBest1 = grpBest1;
        i = j;
      }
      return pareto;
    }

    // For >2 axes on very large pools (>800), pre-rank to shortlisted + top 800 to keep render bounded
    let evalPool = pool;
    if (pool.length > 800) {
      const spans = axisKeys.map((k) => {
        let lo = Infinity;
        let hi = -Infinity;
        for (const it of pool) {
          const v = Number(it.metrics[k] || 0);
          if (v < lo) lo = v;
          if (v > hi) hi = v;
        }
        return { k, lo, span: Math.max(1e-6, hi - lo), lb: LOWER_IS_BETTER_AXES.has(k) };
      });
      const ranked = pool.map((it) => {
        let s = 0;
        for (const sp of spans) {
          const norm = (Number(it.metrics[sp.k] || 0) - sp.lo) / sp.span;
          s += sp.lb ? 1 - norm : norm;
        }
        return { it, s: (it.candidate.reviewStatus === "shortlisted" ? 10 : 0) + s };
      });
      ranked.sort((a, b) => b.s - a.s);
      evalPool = ranked.slice(0, 800).map((r) => r.it);
    }

    for (let i = 0; i < evalPool.length; i++) {
      const a = evalPool[i];
      let dominated = false;
      for (let j = 0; j < evalPool.length; j++) {
        if (i === j) continue;
        const b = evalPool[j];
        let bGeAll = true;
        let bStrict = false;
        for (const k of axisKeys) {
          const av = Number(a.metrics[k] || 0);
          const bv = Number(b.metrics[k] || 0);
          const lowerBetter = LOWER_IS_BETTER_AXES.has(k);
          if (lowerBetter) {
            if (bv > av + 1e-9) { bGeAll = false; break; }
            if (bv < av - 1e-9) bStrict = true;
          } else {
            if (bv < av - 1e-9) { bGeAll = false; break; }
            if (bv > av + 1e-9) bStrict = true;
          }
        }
        if (bGeAll && bStrict) {
          dominated = true;
          break;
        }
      }
      if (!dominated) pareto.add(a.candidate.id);
    }
    return pareto;
  }

  function renderPresetStrip(baseItems, ctx) {
    const el = document.getElementById("candPresetPills");
    if (!el) return;
    const presets = [
      { key: "all", label: "All Ideas" },
      { key: "top_contenders", label: "Top Contenders" },
      { key: "fast_cash_30d", label: "Fast Cash <=30d" },
      { key: "low_tech_cad", label: "Low-Tech CAD" },
      { key: "low_capex", label: "Low CapEx" },
      { key: "global_exw_g1", label: "Global EXW (G1)" },
      { key: "needs_l1_proof", label: "Needs L1 Proof" }
    ];
    el.innerHTML = `<span class="micro-meta">Presets:</span>` + presets
      .map((p) => {
        const cnt = p.key === "all" ? baseItems.length : baseItems.filter((it) => matchesShoppingPreset(it, p.key)).length;
        const act = localState.activePreset === p.key;
        return `<button type="button" class="preset-btn ${act ? "active" : ""}" data-shop-preset="${ctx.escapeHtml(p.key)}" aria-pressed="${String(act)}">
          <span>${ctx.escapeHtml(p.label)}</span>
          <span class="preset-count">${cnt}</span>
        </button>`;
      })
      .join("");
    el.querySelectorAll("[data-shop-preset]").forEach((btn) => {
      btn.addEventListener("click", () => {
        localState.activePreset = btn.dataset.shopPreset;
        renderAtlas(latestCtx);
      });
    });
  }

  function renderTagFilterBar(baseItems, ctx) {
    const el = document.getElementById("atlasTagFilterBar");
    if (!el) return;
    const tagCounts = new Map();
    for (const item of baseItems) {
      for (const t of item.metrics.tags || []) {
        tagCounts.set(t, (tagCounts.get(t) || 0) + 1);
      }
    }
    const cats = ["all", "domain", "stack", "channel", "fit"];
    let allowedTags = null;
    if (localState.tagCategory !== "all" && Array.isArray(TAG_DEFINITIONS[localState.tagCategory])) {
      allowedTags = new Set(TAG_DEFINITIONS[localState.tagCategory].map((d) => d.tag));
    }
    const sortedTags = Array.from(tagCounts.entries())
      .filter(([t]) => !allowedTags || allowedTags.has(t))
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));

    const catBtns = cats
      .map((cat) => {
        const act = localState.tagCategory === cat;
        return `<button type="button" class="legend-ctrl-btn mono ${act ? "is-exclude" : ""}" data-tag-cat="${cat}">${cat.toUpperCase()}</button>`;
      })
      .join("");

    const clearBtn = localState.selectedTags.size
      ? `<button type="button" class="btn btn-sm btn-ghost mono" id="atlasClearTagsBtn">Clear Tags (${localState.selectedTags.size})</button>`
      : "";

    const tagChips = sortedTags
      .map(([tag, cnt]) => {
        const act = localState.selectedTags.has(tag);
        return `<button type="button" class="tag-filter-chip ${act ? "active" : ""}" data-filter-tag="${ctx.escapeHtml(tag)}" aria-pressed="${String(act)}">#${ctx.escapeHtml(tag)} (${cnt})</button>`;
      })
      .join("");

    el.innerHTML = `<span class="micro-meta">Tags:</span>${catBtns}${clearBtn}${tagChips}`;
    el.querySelectorAll("[data-tag-cat]").forEach((btn) => {
      btn.addEventListener("click", () => {
        localState.tagCategory = btn.dataset.tagCat;
        renderAtlas(latestCtx);
      });
    });
    el.querySelector("#atlasClearTagsBtn")?.addEventListener("click", () => {
      localState.selectedTags.clear();
      renderAtlas(latestCtx);
    });
    el.querySelectorAll("[data-filter-tag]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const t = btn.dataset.filterTag;
        if (localState.selectedTags.has(t)) localState.selectedTags.delete(t);
        else localState.selectedTags.add(t);
        renderAtlas(latestCtx);
      });
    });
  }

  function renderIdeaComparisonPanel(allItems, ctx) {
    const panel = document.getElementById("ideaComparePanel");
    if (!panel) return;
    const byId = new Map(allItems.map((it) => [it.candidate.id, it]));
    const picked = Array.from(localState.compareIds).map((id) => byId.get(id)).filter(Boolean);

    if (picked.length === 0) {
      panel.classList.add("hidden");
      panel.innerHTML = "";
      return;
    }

    panel.classList.remove("hidden");
    if (picked.length === 1) {
      const only = picked[0];
      panel.innerHTML = `
        <div class="panel-head" style="margin-bottom:0">
          <div>
            <h2>Idea Comparator (1/3 Selected)</h2>
            <p class="panel-sub">Selected: <strong>${ctx.escapeHtml(only.candidate.name)}</strong> — tick <code>CMP</code> on 1 or 2 more idea cards below for head-to-head comparison.</p>
          </div>
          <button type="button" class="btn btn-sm btn-ghost mono" id="ideaClearCmpBtn">Clear Compare</button>
        </div>
      `;
      document.getElementById("ideaClearCmpBtn")?.addEventListener("click", () => {
        localState.compareIds.clear();
        renderAtlas(latestCtx);
      });
      return;
    }

    const Engine = root.VentureEngine;
    const rubric = Engine?.RUBRIC || [];
    const entitiesById = new Map((ctx.state.entities || []).map((e) => [e.id, e]));
    const entCounts = new Map();
    for (const p of picked) {
      const seen = new Set();
      for (const lk of p.candidate.linkedEntities || []) {
        if (!seen.has(lk.entityId)) {
          seen.add(lk.entityId);
          entCounts.set(lk.entityId, (entCounts.get(lk.entityId) || 0) + 1);
        }
      }
    }
    const sharedEntityNames = Array.from(entCounts.entries())
      .filter(([, cnt]) => cnt >= 2)
      .map(([eid, cnt]) => `${entitiesById.get(eid)?.name || eid} (${cnt}/${picked.length})`);

    const colWidth = picked.length === 2 ? "repeat(2, minmax(0,1fr))" : "repeat(3, minmax(0,1fr))";
    const cardsHtml = picked
      .map((item) => {
        const c = item.candidate;
        const ev = item.eval;
        const m = item.metrics;
        const cons = m.conservative || {};
        const effScores = resolveEffectiveScores(c, ev, ctx);
        const barsHtml = rubric
          .map((r) => {
            const val = Math.round(Number(effScores?.[r.key] ?? 0));
            const pct = r.max > 0 ? Math.min(100, Math.round((val / r.max) * 100)) : 0;
            const shortLabel = r.shortLabel || r.label;
            const tipText = `${r.label} (0–${r.max} pts)${r.help ? `: ${r.help}` : ""}`;
            return `<div class="heur-mini-row">
              <span class="heur-mini-lbl" title="${ctx.escapeHtml(tipText)}">${ctx.escapeHtml(shortLabel)}</span>
              <div class="heur-mini-bar"><div class="heur-mini-fill" style="width:${pct}%"></div></div>
              <span>${val}/${r.max}</span>
            </div>`;
          })
          .join("");
        const itemShared = (c.linkedEntities || [])
          .filter((l) => (entCounts.get(l.entityId) || 0) >= 2)
          .map((l) => entitiesById.get(l.entityId)?.name || l.entityId);
        const uniqShared = Array.from(new Set(itemShared));

        return `<article class="idea-cmp-card">
          <div class="audit-top">
            <span class="mono-tag tone-${ev.verdict.tone}">${ctx.escapeHtml(humanizeToken(ev.verdict.tier || ev.verdict.code))}</span>
            <span class="mono-pill tag-cyan">${ev.rawScore}/100</span>
          </div>
          <h3 style="margin:2px 0;font-size:var(--text-md)"><a href="#/ideas/${encodeURIComponent(c.id)}" class="atlas-card-title-link">${ctx.escapeHtml(c.name)}</a></h3>
          <div class="micro-meta">${ctx.escapeHtml(c.parametricCell || c.track)} · Action: ${ctx.escapeHtml(ev.verdict.shopAction || "—")}</div>
          <div class="cmp-metrics mono">
            <span>Price ${ctx.formatCurrency(m.econ.sellPrice)}</span>
            <span>GM ${m.grossMarginPct}%</span>
            <span>TTC ${m.timeToCashDays}d</span>
            <span>Sources ${m.sourcesCount}</span>
          </div>
          <div class="insp-cons-box mono">
            <div>3-Tier BE: OP ${m.calc.breakEvenUnitsMo ?? "—"}u / LIV ${m.calc.livingBreakEvenUnitsMo ?? "—"}u / TGT ${m.calc.targetIncomeUnitsMo ?? "—"}u</div>
            <div>Conservative (${cons.conservativeUnits ?? "—"}u): <strong>${ctx.escapeHtml(humanizeToken(cons.conservativeAlive || "—"))}</strong> · ${ctx.formatCurrency(cons.conservativeMonthlySurplus ?? 0)}/mo</div>
            <div>Max Loss: <strong style="color:var(--crimson)">${ctx.formatCurrency(m.maxUnrecoverableLoss)}</strong> · CAR ${ctx.formatCurrency(m.calc.totalCapitalAtRisk)}</div>
            <div>CapEx ${ctx.formatCurrency(m.expenseBreakdown?.oneTimeCapex?.effectiveTotal ?? m.econ.capex ?? 0)} · ${(root.VentureEngine?.getTrackEconomicsSchema?.(c)?.bomShort || "Unit BoM")} ${ctx.formatCurrency(m.expenseBreakdown?.recurringPerUnit?.isItemized ? m.expenseBreakdown.recurringPerUnit.itemizedBomTotal : (m.econ.landedBom ?? 0))}/${(root.VentureEngine?.getTrackEconomicsSchema?.(c)?.unitShort || "u")} · Reserve ${ctx.formatCurrency(m.expenseBreakdown?.workingCapital?.isItemized ? m.expenseBreakdown.workingCapital.itemizedTotal : (m.econ.initialInventory ?? 0))} (${m.expenseBreakdown?.isLegacyFallback ? "Aggregate" : "Itemized"})</div>
          </div>
          <div class="heur-mini-grid">${barsHtml}</div>
          <div class="micro-meta">Shared Entities (${uniqShared.length}): ${uniqShared.length ? ctx.escapeHtml(uniqShared.slice(0, 4).join(", ")) : "None with other picked ideas"}</div>
          <div class="head-actions">
            <a class="btn btn-sm btn-primary" href="#/ideas/${encodeURIComponent(c.id)}">Open Dossier →</a>
            <button type="button" class="btn btn-sm btn-ghost" data-idea-uncmp="${ctx.escapeHtml(c.id)}">Remove</button>
          </div>
        </article>`;
      })
      .join("");

    panel.innerHTML = `
      <div class="panel-head">
        <div>
          <h2>Head-to-Head Idea Comparator (${picked.length}/3 Selected)</h2>
          <p class="panel-sub">${sharedEntityNames.length ? `Shared Ecosystem Entities: <strong>${ctx.escapeHtml(sharedEntityNames.slice(0, 4).join(" · "))}</strong>` : "Comparing 9-criterion scores, break-even, conservative surplus, and downside loss."}</p>
        </div>
        <div class="head-actions">
          <button type="button" class="btn btn-sm btn-ghost" id="cmpHelpBtn">? Glossary</button>
          <button type="button" class="btn btn-sm btn-ghost" id="ideaClearCmpBtn">Clear Compare</button>
        </div>
      </div>
      <details class="view-guide mt-8">
        <summary>
          <span class="view-guide-title">Comparator Guide · How to Read Head-to-Head Metrics &amp; Bars</span>
          <span class="mono-dim">Guide</span>
        </summary>
        <div class="view-guide-body">
          <div class="guide-grid">
            <div class="guide-item"><strong>3-TIER BE (OP / LIVING / TARGET)</strong>Units/month needed to cover: Operating Burn, Living Floor, and Target Income Bracket. Lower is easier.</div>
            <div class="guide-item"><strong>CONS (CONSERVATIVE STRESS)</strong>Stresses each idea at a solo-realistic monthly unit volume cap so optimistic 12–20 u/mo projections do not disguise weak unit economics.</div>
            <div class="guide-item"><strong>MAX LOSS vs CAR</strong><code>CAR</code> is total CapEx + initial inventory locked upfront; <code>MAX LOSS</code> deducts 3-month salvage liquidation value to show true worst-case downside.</div>
            <div class="guide-item"><strong>9 CRITERION BARS &amp; ENTITIES</strong>Hover any bar label for its full rubric definition; <code>SHARED ENTITIES</code> reveals ideas sharing vendors or buyers so one outreach batch validates multiple candidates.</div>
          </div>
        </div>
      </details>
      <div class="idea-cmp-grid mt-12" style="grid-template-columns:${colWidth}">${cardsHtml}</div>
    `;
    document.getElementById("cmpHelpBtn")?.addEventListener("click", () => {
      root.VentureOpenHelp?.("rubric");
    });
    document.getElementById("ideaClearCmpBtn")?.addEventListener("click", () => {
      localState.compareIds.clear();
      renderAtlas(latestCtx);
    });
    panel.querySelectorAll("[data-idea-uncmp]").forEach((btn) => {
      btn.addEventListener("click", () => {
        localState.compareIds.delete(btn.dataset.ideaUncmp);
        renderAtlas(latestCtx);
      });
    });
  }

  function renderWedgesGrid(allEvaluated, ctx) {
    const gridEl = document.getElementById("atlasWedgesGrid");
    if (!gridEl) return;
    const hIdx = ctx.hygieneIndex;
    if (!hIdx || !hIdx.available || !Array.isArray(hIdx.wedges) || !hIdx.wedges.length) {
      gridEl.innerHTML = `<div class="panel" style="grid-column:1/-1;display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap">
        <p class="mono-dim" style="margin:0">Gemma Wedges not generated yet — run local Ollama Gemma correlation to discover Buyer-Problem Wedges &amp; semantic correlations.</p>
        <button type="button" class="btn btn-sm btn-primary btn-ai mono" id="wedgesOpenGemmaBtn">${ico("sparkle", 13)} Run Gemma Correlation</button>
      </div>`;
      gridEl.querySelector("#wedgesOpenGemmaBtn")?.addEventListener("click", () => {
        if (typeof ctx.openGemmaDialog === "function") ctx.openGemmaDialog();
      });
      return;
    }

    const evalById = new Map(allEvaluated.map((x) => [x.candidate.id, x]));
    const Engine = root.VentureEngine;
    const q = localState.searchQuery;
    const wedges = q
      ? hIdx.wedges.filter((w) => {
          const hay = `${w.wedgeId} ${w.wedgeName} ${w.buyerPersona} ${w.sharedPain} ${w.champion?.name || ""} ${w.runnerUp?.name || ""}`.toLowerCase();
          return hay.includes(q);
        })
      : hIdx.wedges;

    if (!wedges.length) {
      gridEl.innerHTML = `<div class="panel" style="grid-column:1/-1"><p class="mono-dim">0 WEDGES MATCH SEARCH "${ctx.escapeHtml(q)}" // CLEAR SEARCH TO SEE ALL ${hIdx.wedges.length} WEDGES.</p></div>`;
      return;
    }

    const renderPickChip = (pick, roleLabel) => {
      if (!pick || !pick.ideaId) return "";
      const liveItem = evalById.get(pick.ideaId);
      const liveCand = liveItem?.candidate;
      const rawScore = liveItem ? liveItem.eval.rawScore : Number(pick.rawScore || 0);
      const sellPrice = liveItem ? Number(liveItem.metrics.econ.sellPrice || 0) : Number(pick.sellPrice || 0);
      const gmPct = liveItem ? liveItem.metrics.grossMarginPct : Number(pick.grossMarginPct || 0);
      const provBadge = Engine && typeof Engine.getProvenanceBadge === "function"
        ? Engine.getProvenanceBadge(liveCand || { dataProvenance: pick.dataProvenance || "ai_ballpark" })
        : { label: String(pick.dataProvenance || "ai_ballpark").toUpperCase(), tone: "tag-amber", tooltip: "" };
      const susp = liveCand && typeof ctx.getHygieneSuspect === "function" ? ctx.getHygieneSuspect(liveCand) : null;
      return `
        <a class="wedge-pick-chip" href="#/ideas/${encodeURIComponent(pick.ideaId)}" data-wedge-pick-link="1" title="Open ${ctx.escapeHtml(pick.name)} Kill-Sheet">
          <div class="wedge-pick-head">
            <span class="mono-tag ${roleLabel === "CHAMPION" ? "tag-emerald" : "tag-cyan"}">${roleLabel === "CHAMPION" ? `${ico("star", 12)} Champion` : "▸ Runner-Up"}</span>
            <span class="chip-grid">
              <span class="mono-tag provenance-badge ${provBadge.tone}" title="${ctx.escapeHtml(provBadge.tooltip || "")}">${ctx.escapeHtml(provBadge.label)}</span>
              ${susp ? `<span class="mono-tag tag-amber">${ico("alert", 12)} ${ctx.escapeHtml((susp.failedKnockouts || ["K?"]).join("/"))}</span>` : ""}
            </span>
          </div>
          <div class="wedge-pick-name">${ctx.escapeHtml(liveCand?.name || pick.name)}</div>
          <div class="wedge-pick-metrics mono">
            <span>RAW <strong>${Math.round(rawScore)}</strong></span>
            <span>ASP <strong>${ctx.formatCurrency(sellPrice)}</strong></span>
            <span>GM <strong>${Number(gmPct).toFixed(1)}%</strong></span>
          </div>
        </a>
      `;
    };

    gridEl.innerHTML = wedges
      .map((w, idx) => {
        const wCode = String(w.wedgeId || `W${idx + 1}`).replace(/^wedge-/i, "W");
        const isAct = localState.activeWedgeId === w.wedgeId;
        return `
          <article class="wedge-card ${isAct ? "is-active" : ""}" data-wedge-select="${ctx.escapeHtml(w.wedgeId)}" tabindex="0" role="button" aria-pressed="${String(isAct)}" aria-label="Filter IDEAS workspace to ${ctx.escapeHtml(w.wedgeName)}">
            <div class="wedge-card-top">
              <span class="mono-tag ${isAct ? "tag-emerald" : "tag-cyan"}">${ctx.escapeHtml(wCode.toUpperCase())}</span>
              <span class="micro-meta"><strong>${w.ideaCount}</strong> Ideas · <strong>${w.inLimitsCount}</strong> In Limits</span>
            </div>
            <h3 class="wedge-card-title">${ctx.escapeHtml(w.wedgeName)}</h3>
            <div class="wedge-persona mono" title="${ctx.escapeHtml(w.buyerPersona || "")}">Buyer: ${ctx.escapeHtml(w.buyerPersona || "Industrial B2B Buyer")}</div>
            <p class="wedge-pain" title="${ctx.escapeHtml(w.sharedPain || "")}">${ctx.escapeHtml(w.sharedPain || "")}</p>
            <div class="wedge-picks">
              ${renderPickChip(w.champion, "CHAMPION")}
              ${renderPickChip(w.runnerUp, "RUNNER-UP")}
            </div>
            <div class="wedge-card-foot mono">
              <span>${isAct ? "Active Wedge Filter" : "Click to filter workspace"}</span>
              <span>${isAct ? `${ico("check", 12)} Filtered` : "Open Wedge →"}</span>
            </div>
          </article>
        `;
      })
      .join("");

    gridEl.querySelectorAll("[data-wedge-pick-link]").forEach((a) => {
      a.addEventListener("click", (e) => e.stopPropagation());
    });

    const activateWedge = (wedgeId) => {
      const wObj = hIdx.wedgeById.get(wedgeId);
      if (!wObj) return;
      localState.activeWedgeId = wedgeId;
      localState.excludedClusters.clear();
      localState.triageBrushedQueue = false;
      localState.pinnedId = wObj.champion?.ideaId || wObj.ideaIds?.[0] || null;
      localState.hoveredId = localState.pinnedId;
      setAtlasMode("scatter");
      renderAtlas(latestCtx);
    };

    gridEl.querySelectorAll("[data-wedge-select]").forEach((card) => {
      card.addEventListener("click", (e) => {
        if (e.target.closest("a, button")) return;
        activateWedge(card.dataset.wedgeSelect);
      });
      card.addEventListener("keydown", (e) => {
        if (e.target.closest("a, button")) return;
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          activateWedge(card.dataset.wedgeSelect);
        }
      });
    });
  }

  function renderActiveChipsBar(ctx, activeWedge, suspectTotal, brushKeys) {
    const bar = document.getElementById("atlasActiveChips");
    const filterBadge = document.getElementById("atlasActiveFilterBadge");
    const drawerCandCount = ["automation", "lowtech", "meta"].includes(ctx?.candFilter) ? 1 : 0;
    const extraCount =
      drawerCandCount +
      (localState.activePreset !== "all" ? 1 : 0) +
      localState.selectedTags.size +
      (localState.suspectFilterMode !== "all" ? 1 : 0) +
      (localState.includeGraveyard && ctx?.candFilter !== "killed" ? 1 : 0);
    if (filterBadge) {
      filterBadge.textContent = extraCount > 0 ? `(${extraCount})` : "";
    }
    if (!bar) return;

    const chips = [];
    if (activeWedge) {
      chips.push(`
        <span class="active-filter-chip mono">
          <span>WEDGE: ${ctx.escapeHtml(activeWedge.wedgeName)} (${activeWedge.ideaCount})</span>
          <button type="button" class="active-chip-x" id="clearActiveWedgeBtn" aria-label="Remove wedge filter" title="Clear wedge filter">×</button>
        </span>
        <button type="button" class="btn btn-sm btn-ghost mono" id="backToWedgesBtn">← Gemma Wedges</button>
      `);
    }
    if (localState.suspectFilterMode === "hide") {
      chips.push(`
        <span class="active-filter-chip is-amber mono">
          <span>Suspects Hidden (${suspectTotal})</span>
          <button type="button" class="active-chip-x" id="clearSuspectFilterBtn" aria-label="Show suspects" title="Show all ideas">×</button>
        </span>
      `);
    } else if (localState.suspectFilterMode === "only") {
      chips.push(`
        <span class="active-filter-chip is-crimson mono">
          <span>Suspects Only (${suspectTotal})</span>
          <button type="button" class="active-chip-x" id="clearSuspectFilterBtn" aria-label="Show suspects" title="Show all ideas">×</button>
        </span>
      `);
    }
    if (localState.viewMode === "parallel" && localState.triageBrushedQueue && brushKeys.length) {
      chips.push(`
        <span class="active-filter-chip mono">
          <span>6D Brushed Triage Queue</span>
          <button type="button" class="active-chip-x" id="clearBrushedQueueChipBtn" aria-label="Exit flat brushed queue" title="Return to clustered cards">×</button>
        </span>
      `);
    }

    if (!chips.length) {
      bar.classList.add("hidden");
      bar.innerHTML = "";
      return;
    }
    bar.classList.remove("hidden");
    bar.innerHTML = chips.join("");
    document.getElementById("clearActiveWedgeBtn")?.addEventListener("click", () => {
      localState.activeWedgeId = null;
      renderAtlas(latestCtx);
    });
    document.getElementById("backToWedgesBtn")?.addEventListener("click", () => {
      setAtlasMode("wedges");
      renderAtlas(latestCtx);
    });
    document.getElementById("clearSuspectFilterBtn")?.addEventListener("click", () => {
      localState.suspectFilterMode = "all";
      renderAtlas(latestCtx);
    });
    document.getElementById("clearBrushedQueueChipBtn")?.addEventListener("click", () => {
      localState.triageBrushedQueue = false;
      renderAtlas(latestCtx);
    });
  }

  function renderAtlas(ctx) {
    if (renderAtlasRafId !== null && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(renderAtlasRafId);
      renderAtlasRafId = null;
    }
    latestCtx = ctx;
    bindAtlasControls(ctx);
    setAtlasMode(localState.viewMode);

    const grvToggle = document.getElementById("atlasIncludeGraveyardToggle");
    if (grvToggle) {
      grvToggle.checked = ctx.candFilter === "killed" ? true : Boolean(localState.includeGraveyard);
    }

    const inboxCount = ctx.state.candidates.filter((c) => !isKilledCandidate(c) && (c.reviewStatus || "inbox") === "inbox").length;
    const inboxBadge = document.getElementById("inboxCountTag");
    if (inboxBadge) inboxBadge.textContent = String(inboxCount);

    const wip = window.VentureEngine.computeWipHealth(ctx.state);
    const wipBanner = document.getElementById("findingsWipBanner");
    if (wipBanner) {
      if (wip.overLimit) {
        wipBanner.classList.remove("hidden");
        wipBanner.innerHTML = `<span class="mono-tag tag-amber">WIP Cap Exceeded</span> Shortlist is <strong>${wip.shortlistedCount} / ${wip.maxWip}</strong>. Demote one candidate before shortlisting another.`;
      } else {
        wipBanner.classList.add("hidden");
        wipBanner.textContent = "";
      }
    }

    document.querySelector('#atlasModeToggle [data-atlas-mode="wedges"]')?.classList.add("btn-ai");
    document.getElementById("runGemmaCorrelateDrawerBtn")?.classList.add("btn-ai");

    const allEvaluated = ctx.evaluated.map((x) => ({ ...x, metrics: extractMetrics(x, ctx) }));
    const isSuspectItem = (x) => Boolean(typeof ctx.getHygieneSuspect === "function" && ctx.getHygieneSuspect(x.candidate));
    const suspectTotal = allEvaluated.reduce((acc, x) => acc + (isSuspectItem(x) ? 1 : 0), 0);
    const suspBtn = document.getElementById("atlasSuspectFilterBtn");
    if (suspBtn) {
      if (localState.suspectFilterMode === "hide") {
        suspBtn.innerHTML = `${ico("check", 13)} Suspects Hidden (${suspectTotal})`;
        suspBtn.className = "btn btn-sm btn-ghost btn-spotlight-active mono";
        suspBtn.setAttribute("aria-pressed", "true");
      } else if (localState.suspectFilterMode === "only") {
        suspBtn.innerHTML = `${ico("alert", 13)} Only Suspects (${suspectTotal})`;
        suspBtn.className = "btn btn-sm btn-danger mono";
        suspBtn.setAttribute("aria-pressed", "true");
      } else {
        suspBtn.innerHTML = `${ico("alert", 13)} Hide Suspects (${suspectTotal})`;
        suspBtn.className = "btn btn-sm btn-ghost mono";
        suspBtn.setAttribute("aria-pressed", "false");
      }
    }

    const activeWedge = localState.activeWedgeId && ctx.hygieneIndex?.wedgeById
      ? ctx.hygieneIndex.wedgeById.get(localState.activeWedgeId) || null
      : null;
    if (localState.activeWedgeId && !activeWedge) {
      localState.activeWedgeId = null;
    }

    const presetBaseItems = (ctx.candFilter === "killed" || localState.includeGraveyard)
      ? allEvaluated
      : allEvaluated.filter((x) => !isKilledCandidate(x.candidate));
    renderPresetStrip(presetBaseItems, ctx);

    let items = allEvaluated;
    if (activeWedge && activeWedge.ideaIdSet) {
      items = items.filter((x) => activeWedge.ideaIdSet.has(x.candidate.id));
    }
    if (localState.suspectFilterMode === "hide") {
      items = items.filter((x) => !isSuspectItem(x));
    } else if (localState.suspectFilterMode === "only") {
      items = items.filter((x) => isSuspectItem(x));
    }
    if (ctx.candFilter === "killed") {
      items = items.filter((x) => isKilledCandidate(x.candidate) || !x.eval.allKnockoutsPass || x.eval.mismatches.length > 0 || x.candidate.reviewStatus === "dismissed");
    } else {
      if (!localState.includeGraveyard) {
        items = items.filter((x) => !isKilledCandidate(x.candidate));
      }
      if (ctx.candFilter === "inbox") items = items.filter((x) => (x.candidate.reviewStatus || "inbox") === "inbox");
      else if (ctx.candFilter === "shortlisted") items = items.filter((x) => x.candidate.reviewStatus === "shortlisted");
      else if (ctx.candFilter === "automation") items = items.filter((x) => Boolean(x.candidate.flags?.isHybridSoftwareAppliance) && x.eval.allKnockoutsPass);
      else if (ctx.candFilter === "lowtech") items = items.filter((x) => Boolean(x.candidate.flags?.isQuietLowTech));
      else if (ctx.candFilter === "meta") items = items.filter((x) => x.candidate.ideaKind === "meta");
      else if (ctx.candFilter === "outside") items = items.filter((x) => x.eval.limitStatus === "OUT_OF_LIMITS");
    }

    if (localState.activePreset && localState.activePreset !== "all") {
      items = items.filter((x) => matchesShoppingPreset(x, localState.activePreset));
    }

    renderTagFilterBar(items, ctx);
    if (localState.selectedTags.size > 0) {
      items = items.filter((x) => {
        const tagSet = new Set(x.metrics.tags || []);
        for (const reqTag of localState.selectedTags) {
          if (!tagSet.has(reqTag)) return false;
        }
        return true;
      });
    }

    if (localState.searchQuery) {
      items = items.filter((x) => {
        const c = x.candidate;
        const hay = `${c.name} ${c.track || ""} ${c.parametricCell || ""} ${c.ideaKind || ""} ${c.whatItIs || ""} ${c.buyer || ""} ${c.dossier?.problemSolved || ""} ${(x.metrics.tags || []).join(" ")}`.toLowerCase();
        return hay.includes(localState.searchQuery);
      });
    }

    const clustered = assignClusters(items, localState.clusterMode);

    const xSelEl = document.getElementById("atlasXDim");
    const ySelEl = document.getElementById("atlasYDim");
    const cSelEl = document.getElementById("atlasClusterMode");
    const sSelEl = document.getElementById("atlasSizeDim");
    if (xSelEl) xSelEl.value = localState.xDim;
    if (ySelEl) ySelEl.value = localState.yDim;
    if (cSelEl) cSelEl.value = localState.clusterMode;
    if (sSelEl) sSelEl.value = localState.sizeDim;

    const clusterGroups = new Map();
    for (const p of clustered) {
      if (!clusterGroups.has(p.clusterKey)) {
        clusterGroups.set(p.clusterKey, { key: p.clusterKey, label: p.clusterLabel, items: [] });
      }
      clusterGroups.get(p.clusterKey).items.push(p);
    }

    let colorIdx = 0;
    const groupColorMap = new Map();
    for (const grp of clusterGroups.values()) {
      const isKillGrp = grp.key.includes("killed") || grp.key.includes("AUTO_KILLED") || grp.key.includes("STAGE2_OOL") || grp.key.includes("ool");
      const col = isKillGrp ? CLUSTER_COLORS[6] : CLUSTER_COLORS[colorIdx % CLUSTER_COLORS.length];
      groupColorMap.set(grp.key, col);
      colorIdx++;
    }

    const validKeys = new Set(clusterGroups.keys());
    for (const k of Array.from(localState.excludedClusters)) {
      if (!validKeys.has(k)) localState.excludedClusters.delete(k);
    }

    const legendBar = document.getElementById("atlasLegendBar");
    if (legendBar) {
      const totalClusters = clusterGroups.size;
      const exclCount = localState.excludedClusters.size;
      const includedCount = totalClusters - exclCount;
      const visibleIdeasCount = clustered.filter((p) => !localState.excludedClusters.has(p.clusterKey)).length;

      const ctrlBtns = `
        <button type="button" class="legend-ctrl-btn mono" id="atlasClusterAll" title="Show all clusters">${exclCount === 0 ? `All (${clustered.length})` : `Show All (${includedCount}/${totalClusters})`}</button>
        <span class="micro-meta">${visibleIdeasCount}/${clustered.length} shown</span>
      `;

      const pills = Array.from(clusterGroups.values())
        .map((grp) => {
          const col = groupColorMap.get(grp.key);
          const isExcluded = localState.excludedClusters.has(grp.key);
          const isHighlighted = !isExcluded && exclCount > 0;
          return `<button type="button" class="legend-pill mono ${isHighlighted ? "active" : ""} ${isExcluded ? "excluded" : ""}" data-legend-cluster="${ctx.escapeHtml(grp.key)}" aria-pressed="${String(!isExcluded)}" style="border-color:${isExcluded ? "var(--border)" : isHighlighted ? col.stroke : "var(--border-strong)"};color:${isExcluded ? "var(--muted)" : col.text}" title="Click to ${localState.tagClickMode === "exclude" ? "exclude/restore" : "isolate/toggle"} · Right-click or Alt+Click to exclude">
            <i class="led" style="background:${isExcluded ? "transparent" : col.stroke};border:1px solid ${col.stroke}"></i>
            <span class="legend-pill-text">${ctx.escapeHtml(cleanClusterLabel(grp.label))} (${grp.items.length})</span>
            ${isExcluded ? `<span aria-hidden="true">⊘</span>` : ""}
          </button>`;
        })
        .join("");
      legendBar.innerHTML = ctrlBtns + pills;

      document.getElementById("atlasClusterAll")?.addEventListener("click", () => {
        localState.excludedClusters.clear();
        renderAtlas(latestCtx);
      });

      const toggleExcludeKey = (k) => {
        if (localState.excludedClusters.has(k)) {
          localState.excludedClusters.delete(k);
        } else {
          localState.excludedClusters.add(k);
          if (localState.excludedClusters.size >= validKeys.size) {
            localState.excludedClusters.clear();
          }
        }
        renderAtlas(latestCtx);
      };

      legendBar.querySelectorAll("[data-legend-cluster]").forEach((btn) => {
        btn.addEventListener("click", (e) => {
          const k = btn.dataset.legendCluster;
          if (e.altKey || localState.tagClickMode === "exclude") {
            toggleExcludeKey(k);
            return;
          }
          if (localState.excludedClusters.size === 0) {
            for (const other of validKeys) {
              if (other !== k) localState.excludedClusters.add(other);
            }
            if (localState.excludedClusters.size === 0) localState.excludedClusters.clear();
          } else {
            toggleExcludeKey(k);
            return;
          }
          renderAtlas(latestCtx);
        });
        btn.addEventListener("contextmenu", (e) => {
          e.preventDefault();
          toggleExcludeKey(btn.dataset.legendCluster);
        });
      });
    }

    applyLayoutModeUi();

    const viewDynEl = document.getElementById("atlasViewOptionsDynamic");
    if (viewDynEl) {
      viewDynEl.innerHTML = `
        <button type="button" class="btn btn-sm btn-ghost" id="atlasScaleBtn" title="Toggle Focus scale (clips extreme outliers cleanly) vs Full Range">${localState.parallelScale === "focus" ? "Scale: Focus" : "Scale: Full"}</button>
        <button type="button" class="btn btn-sm btn-ghost" id="atlasSpreadBtn" title="Toggle slight vertical fan-out to separate coincident curves">${localState.parallelSpread ? "Spread: On" : "Spread: Off"}</button>
        <button type="button" class="btn btn-sm btn-ghost" id="atlasClusterInvert" title="${localState.excludedClusters.size > 0 ? "Invert selected ↔ excluded clusters" : "Switch click mode to Exclude and invert filtering"}">⇄ Invert</button>
        <button type="button" class="btn btn-sm ${localState.tagClickMode === "exclude" ? "btn-primary" : "btn-ghost"}" id="atlasClusterModeBtn" title="Toggle click behavior between Isolate/Include vs Exclude">${localState.tagClickMode === "exclude" ? "Click: Exclude" : "Click: Include"}</button>
      `;
      document.getElementById("atlasScaleBtn")?.addEventListener("click", () => {
        localState.parallelScale = localState.parallelScale === "focus" ? "full" : "focus";
        renderAtlas(latestCtx);
      });
      document.getElementById("atlasSpreadBtn")?.addEventListener("click", () => {
        localState.parallelSpread = !localState.parallelSpread;
        renderAtlas(latestCtx);
      });
      document.getElementById("atlasClusterInvert")?.addEventListener("click", () => {
        if (localState.excludedClusters.size === 0) {
          localState.tagClickMode = localState.tagClickMode === "include" ? "exclude" : "include";
        } else {
          const nextExcluded = new Set();
          for (const k of validKeys) {
            if (!localState.excludedClusters.has(k)) nextExcluded.add(k);
          }
          localState.excludedClusters = nextExcluded;
        }
        renderAtlas(latestCtx);
      });
      document.getElementById("atlasClusterModeBtn")?.addEventListener("click", () => {
        localState.tagClickMode = localState.tagClickMode === "include" ? "exclude" : "include";
        renderAtlas(latestCtx);
      });
    }

    const svg = document.getElementById("atlasClusterSvg");
    const parallelBarEl = document.getElementById("atlasParallelBar");
    const gapDrawerEl = document.getElementById("atlasGapDrawer");
    const strandDockEl = document.getElementById("atlasStrandDock");

    const fallbackDim = { key: "rawScore", label: "Raw Feasibility", title: "RAW FEASIBILITY", unit: "pts", hint: "", min: 0, max: 100, fmt: (v) => String(Math.round(v)), tick: (v) => String(Math.round(v)) };
    const xDim = DIMS.find((d) => d.key === localState.xDim) || DIMS[0] || fallbackDim;
    const yDim = DIMS.find((d) => d.key === localState.yDim) || DIMS[1] || DIMS[0] || fallbackDim;
    const xVals = clustered.map((x) => x.metrics[xDim.key]);
    const yVals = clustered.map((x) => x.metrics[yDim.key]);
    const xMin = Math.min(xDim.min, ...(xVals.length ? xVals : [0]));
    const xMax = Math.max(xDim.max, ...(xVals.length ? xVals : [100]));
    const yMin = Math.min(yDim.min, ...(yVals.length ? yVals : [0]));
    const yMax = Math.max(yDim.max, ...(yVals.length ? yVals : [100]));
    const xSpan = Math.max(1e-6, xMax - xMin);
    const ySpan = Math.max(1e-6, yMax - yMin);

    const { w: SVG_W, h: SVG_H } = getSvgDims();
    const padL = 78;
    const padR = 26;
    const padT = 34;
    const padB = 64;
    const plotW = SVG_W - padL - padR;
    const plotH = SVG_H - padT - padB;

    const plotted = clustered.map((item) => {
      const xv = item.metrics[xDim.key];
      const yv = item.metrics[yDim.key];
      const px = padL + ((xv - xMin) / xSpan) * plotW;
      const py = padT + plotH - ((yv - yMin) / ySpan) * plotH;
      let rad = 7;
      if (localState.sizeDim === "surplus") {
        rad = Math.max(5.5, Math.min(16, 6 + Math.max(0, item.metrics.annualSurplusK) * 0.04));
      } else if (localState.sizeDim === "price") {
        rad = Math.max(5.5, Math.min(16, 5.5 + item.metrics.sellPrice / 1000));
      } else {
        rad = Math.max(5.5, Math.min(16, 5.5 + item.metrics.linksCount * 0.7));
      }
      return { ...item, px, py, rad };
    });

    if (localState.viewMode === "scatter") {
      relaxOverlaps(plotted);
    }

    const isWedges = localState.viewMode === "wedges";
    const isParallel = localState.viewMode === "parallel" && PARALLEL_AXES.length >= 2;
    const brushKeys = Object.keys(localState.brushes || {});
    renderActiveChipsBar(ctx, activeWedge, suspectTotal, brushKeys);

    const wedgesGridEl = document.getElementById("atlasWedgesGrid");
    const splitPaneEl = document.getElementById("atlasSplitPane");
    if (wedgesGridEl) wedgesGridEl.classList.toggle("hidden", !isWedges);
    if (splitPaneEl) splitPaneEl.classList.toggle("hidden", isWedges);
    if (isWedges) {
      renderWedgesGrid(allEvaluated, ctx);
    }

    const isMatchedItem = (p) => !localState.excludedClusters.has(p.clusterKey) && (!isParallel || passesBrushes(p));
    const matchedItems = plotted.filter(isMatchedItem);

    const TIER_RANK = {
      LOCK_READY: 10,
      SPEC_CONFIRMED: 9,
      VALIDATING: 8,
      STRONG_CONTENDER: 7,
      SOLID_DESK_VERIFIED: 6,
      NEEDS_PRICE_PROOF: 5,
      MARGIN_OR_VOLUME_WATCH: 4,
      MISMATCH: 3,
      KILL_STAGE2_OOL: 2,
      KILL_HARD: 1
    };

    const sortFn = (a, b) => {
      if (ctx.candSort === "fit") {
        const ra = TIER_RANK[a.eval?.verdict?.tier] || 0;
        const rb = TIER_RANK[b.eval?.verdict?.tier] || 0;
        if (rb !== ra) return rb - ra;
        return (b.eval?.verdict?.fitScore ?? b.eval.rawScore) - (a.eval?.verdict?.fitScore ?? a.eval.rawScore);
      }
      if (ctx.candSort === "conservative_surplus") {
        return (b.metrics.conservativeMonthlySurplus ?? -1e9) - (a.metrics.conservativeMonthlySurplus ?? -1e9) || b.eval.rawScore - a.eval.rawScore;
      }
      if (ctx.candSort === "capital_safety") {
        return a.metrics.calc.totalCapitalAtRisk - b.metrics.calc.totalCapitalAtRisk || a.metrics.maxUnrecoverableLoss - b.metrics.maxUnrecoverableLoss;
      }
      if (ctx.candSort === "raw") return b.eval.rawScore - a.eval.rawScore;
      if (ctx.candSort === "speed") return a.metrics.timeToCashDays - b.metrics.timeToCashDays;
      if (ctx.candSort === "evidence") return b.eval.evidence.level - a.eval.evidence.level || b.eval.rawScore - a.eval.rawScore;
      return b.eval.effectiveReadiness - a.eval.effectiveReadiness || b.eval.rawScore - a.eval.rawScore;
    };

    latestGroupColorMap = groupColorMap;
    latestNavigableList = [...matchedItems].sort(sortFn);
    const activeId =
      (localState.pinnedId && latestNavigableList.some((x) => x.candidate.id === localState.pinnedId) ? localState.pinnedId : null) ||
      (localState.hoveredId && latestNavigableList.some((x) => x.candidate.id === localState.hoveredId) ? localState.hoveredId : null) ||
      latestNavigableList[0]?.candidate?.id ||
      plotted[0]?.candidate?.id;

    if (parallelBarEl) parallelBarEl.classList.toggle("hidden", !isParallel);
    if (gapDrawerEl) gapDrawerEl.classList.toggle("hidden", !(isParallel && localState.showGapDrawer));
    if (strandDockEl) strandDockEl.classList.toggle("hidden", !isParallel);

    if (svg && !isWedges) {
      if (isParallel) {
        const dynamicAxes = computeDynamicAxes(plotted);
        if (!dynamicAxes.some((a) => a.key === localState.selectedParallelAxisKey)) {
          localState.selectedParallelAxisKey = dynamicAxes[0]?.key || "rawScore";
        }
        const selAxisMeta = dynamicAxes.find((a) => a.key === localState.selectedParallelAxisKey) || dynamicAxes[0];
        const marginX = 86;
        const axX = dynamicAxes.map((_, i) => marginX + (i / Math.max(1, dynamicAxes.length - 1)) * (SVG_W - marginX * 2));
        const topY = 58;
        const botY = SVG_H - 72;
        latestParallelMeta = { dynamicAxes, axX, topY, botY, dims: { w: SVG_W, h: SVG_H }, matched: latestNavigableList };

        // Deterministic fan-out spread per axis when SPREAD is ON to separate bunched strands
        const spreadYById = new Map();
        for (const p of plotted) spreadYById.set(p.candidate.id, new Array(dynamicAxes.length));
        dynamicAxes.forEach((ax, i) => {
          const baseList = plotted.map((p) => ({
            id: p.candidate.id,
            inMatch: isMatchedItem(p),
            baseY: valToY(Number(p.metrics[ax.key] || 0), ax, topY, botY)
          }));
          if (localState.parallelSpread) {
            const bins = new Map();
            for (const row of baseList) {
              if (!row.inMatch) continue;
              const bKey = Math.round(row.baseY / 3.2);
              if (!bins.has(bKey)) bins.set(bKey, []);
              bins.get(bKey).push(row);
            }
            for (const row of baseList) {
              if (!row.inMatch) {
                spreadYById.get(row.id)[i] = row.baseY;
                continue;
              }
              const bKey = Math.round(row.baseY / 3.2);
              const bucket = bins.get(bKey) || [row];
              bucket.sort((a, b) => a.id.localeCompare(b.id));
              const rank = bucket.indexOf(row);
              const offset = Math.max(-11, Math.min(11, (rank - (bucket.length - 1) / 2) * 2.8));
              spreadYById.get(row.id)[i] = Math.max(topY, Math.min(botY, row.baseY + offset));
            }
          } else {
            for (const row of baseList) {
              spreadYById.get(row.id)[i] = row.baseY;
            }
          }
        });

        const axesSvg = dynamicAxes.map((ax, i) => {
          const x = axX[i];
          const xStr = x.toFixed(1);
          const topVal = (ax.invert ? ax.fmt(ax.dMin) : ax.fmt(ax.dMax)) + (!ax.invert && ax.hasClippedAbove ? "+" : ax.invert && ax.hasClippedBelow ? "-" : "");
          const midVal = ax.fmt(ax.mid);
          const botVal = (ax.invert ? ax.fmt(ax.dMax) : ax.fmt(ax.dMin)) + (ax.invert && ax.hasClippedAbove ? "+" : !ax.invert && ax.hasClippedBelow ? "-" : "");
          const midY = ((topY + botY) / 2).toFixed(1);
          const leftArrow = i > 0 ? `<text x="${(x - 64).toFixed(1)}" y="20" text-anchor="middle" class="p-axis-swap" data-axis-swap="${ctx.escapeHtml(ax.key)}:-1" title="Move axis left">‹</text>` : "";
          const rightArrow = i < dynamicAxes.length - 1 ? `<text x="${(x + 64).toFixed(1)}" y="20" text-anchor="middle" class="p-axis-swap" data-axis-swap="${ctx.escapeHtml(ax.key)}:1" title="Move axis right">›</text>` : "";
          const isSelAx = selAxisMeta && ax.key === selAxisMeta.key;

          return `
            ${leftArrow}${rightArrow}
            <g class="ov-axis-head ${isSelAx ? "is-selected" : ""}" data-axis-select="${ctx.escapeHtml(ax.key)}" tabindex="0" role="button" aria-label="Select ${ctx.escapeHtml(ax.label)} for left/right arrow cycling">
              <rect x="${(x - 59).toFixed(1)}" y="5" width="118" height="34" rx="5" fill="${isSelAx ? "var(--cyan-soft)" : "transparent"}" stroke="${isSelAx ? "var(--cyan)" : "transparent"}" stroke-width="1" />
              <text x="${xStr}" y="20" text-anchor="middle" class="matrix-axis-title ${isSelAx ? "ov-axis-title-selected" : ""}">${isSelAx ? "▼ " : ""}${ctx.escapeHtml(ax.label)}</text>
              <text x="${xStr}" y="34" text-anchor="middle" class="matrix-axis-hint">[${ctx.escapeHtml(ax.unit)}]</text>
            </g>
            <line x1="${xStr}" y1="${topY}" x2="${xStr}" y2="${botY}" stroke="${isSelAx ? "var(--cyan)" : "var(--chart-axis)"}" stroke-width="${isSelAx ? "2" : "1.3"}" />
            <line x1="${(x - 5).toFixed(1)}" y1="${topY}" x2="${(x + 5).toFixed(1)}" y2="${topY}" stroke="var(--chart-axis)" />
            <line x1="${(x - 3).toFixed(1)}" y1="${midY}" x2="${(x + 3).toFixed(1)}" y2="${midY}" stroke="var(--chart-axis)" />
            <line x1="${(x - 5).toFixed(1)}" y1="${botY}" x2="${(x + 5).toFixed(1)}" y2="${botY}" stroke="var(--chart-axis)" />
            <text x="${(x + 9).toFixed(1)}" y="${(topY + 4).toFixed(1)}" paint-order="stroke" stroke="var(--chart-halo)" stroke-width="3" stroke-linejoin="round" class="matrix-tick">${ctx.escapeHtml(topVal)}</text>
            <text x="${(x + 9).toFixed(1)}" y="${midY}" paint-order="stroke" stroke="var(--chart-halo)" stroke-width="3" stroke-linejoin="round" class="matrix-tick">${ctx.escapeHtml(midVal)}</text>
            <text x="${(x + 9).toFixed(1)}" y="${(botY + 3).toFixed(1)}" paint-order="stroke" stroke="var(--chart-halo)" stroke-width="3" stroke-linejoin="round" class="matrix-tick">${ctx.escapeHtml(botVal)}</text>
            <text x="${xStr}" y="${botY + 22}" text-anchor="middle" class="matrix-axis-hint">${ctx.escapeHtml(ax.hint)}</text>
          `;
        }).join("") + `
          <text x="${(SVG_W / 2).toFixed(1)}" y="${SVG_H - 14}" text-anchor="middle" class="matrix-axis-hint">DRAG AXIS RAIL TO FILTER · CLICK ANY AXIS HEADER TO SELECT · ←/→ CYCLE ALONG ${ctx.escapeHtml(selAxisMeta?.label || "")} · ${matchedItems.length}/${plotted.length} MATCHED</text>
        `;

        const hasFocusStrand = Boolean(localState.pinnedId || localState.hoveredId);
        const parallelParetoIds = localState.paretoSpotlight
          ? computeParetoIds(matchedItems, dynamicAxes.map((a) => a.key))
          : new Set();
        const isParallelSpotlight = (p) =>
          parallelParetoIds.has(p.candidate.id) || CONTENDER_TIERS.has(p.eval?.verdict?.tier);

        const renderParallelPool = plotted.length > MAX_PARALLEL_STRANDS
          ? (() => {
              const matchedVis = pickVisualSubset(matchedItems, MAX_PARALLEL_STRANDS, activeId, parallelParetoIds);
              if (matchedVis.length >= MAX_PARALLEL_STRANDS) return matchedVis;
              const matchedSet = new Set(matchedVis.map((x) => x.candidate.id));
              const extraDim = plotted.filter((x) => !isMatchedItem(x) && !matchedSet.has(x.candidate.id));
              return matchedVis.concat(pickVisualSubset(extraDim, MAX_PARALLEL_STRANDS - matchedVis.length, activeId));
            })()
          : plotted;

        const orderedPlotted = [...renderParallelPool].sort((a, b) => {
          const am = isMatchedItem(a) ? 1 : 0;
          const bm = isMatchedItem(b) ? 1 : 0;
          if (am !== bm) return am - bm;
          return (a.candidate.id === activeId ? 1 : 0) - (b.candidate.id === activeId ? 1 : 0);
        });
        const parallelSampleBadge = plotted.length > renderParallelPool.length
          ? `<text x="${(SVG_W / 2).toFixed(1)}" y="48" text-anchor="middle" class="matrix-axis-hint" style="fill:var(--amber)">RENDERING ${renderParallelPool.length} / ${plotted.length} STRANDS (TOP + STRATIFIED) · FILTER OR BRUSH TO DRILL IN</text>`
          : "";

        const curvesSvg = orderedPlotted
          .map((p) => {
            const col = groupColorMap.get(p.clusterKey) || CLUSTER_COLORS[0];
            const isMatched = isMatchedItem(p);
            const isHi = isMatched && p.candidate.id === activeId;
            const inSpot = !localState.paretoSpotlight || isParallelSpotlight(p);
            const yArr = spreadYById.get(p.candidate.id) || [];
            const pts = dynamicAxes.map((ax, i) => ({
              x: axX[i],
              y: yArr[i] ?? valToY(Number(p.metrics[ax.key] || 0), ax, topY, botY),
              valText: ax.fmt(Number(p.metrics[ax.key] || 0))
            }));
            const splineFn = root.VentureSpline?.monotoneCubicSplineToSvgPath || root.VentureSpline?.naturalCubicSplineToSvgPath;
            const dPath = typeof splineFn === "function"
              ? splineFn(pts, { bounds: { minY: topY, maxY: botY } })
              : "M " + pts.map((pt) => `${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`).join(" L ");

            const strokeOp = !isMatched ? 0.045 : isHi ? 1 : (localState.paretoSpotlight && !inSpot) ? 0.075 : hasFocusStrand ? 0.24 : (localState.paretoSpotlight && inSpot) ? 0.92 : 0.72;
            const strokeW = isHi ? 3.0 : (localState.paretoSpotlight && inSpot && isMatched) ? 2.15 : isMatched ? 1.35 : 0.9;
            const dotsAndCallouts = isHi
              ? pts
                  .map((pt, idx) => {
                    const prevY = idx > 0 ? pts[idx - 1].y : pt.y;
                    const nextY = idx < pts.length - 1 ? pts[idx + 1].y : pt.y;
                    const neighborAvgY = idx > 0 && idx < pts.length - 1
                      ? (prevY + nextY) / 2
                      : idx > 0 ? prevY : nextY;
                    let calloutY;
                    if (pt.y < topY + 22) {
                      calloutY = Math.max(pt.y + 18, topY + 22);
                    } else if (pt.y > botY - 22) {
                      calloutY = pt.y - 12;
                    } else if (neighborAvgY < pt.y - 6) {
                      calloutY = pt.y + 17;
                    } else {
                      calloutY = pt.y - 12;
                    }
                    const calloutX = idx === dynamicAxes.length - 1 ? pt.x - 8 : pt.x + 8;
                    return `
                  <circle cx="${pt.x.toFixed(1)}" cy="${pt.y.toFixed(1)}" r="4.5" fill="${col.stroke}" stroke="var(--chart-node-stroke)" stroke-width="1.4" />
                  <text x="${calloutX.toFixed(1)}" y="${calloutY.toFixed(1)}" text-anchor="${idx === dynamicAxes.length - 1 ? "end" : "start"}" paint-order="stroke" stroke="var(--chart-halo)" stroke-width="3.5" stroke-linejoin="round" class="p-val-callout">${ctx.escapeHtml(pt.valText)}</text>
                `;
                  })
                  .join("")
              : "";

            return `
              <g class="atlas-node ${!isMatched ? "atlas-strand-dim" : ""}" data-atlas-id="${ctx.escapeHtml(p.candidate.id)}" tabindex="${isMatched ? "0" : "-1"}" role="button" aria-label="${ctx.escapeHtml(p.candidate.name)}">
                ${isMatched ? `<path d="${dPath}" fill="none" stroke="transparent" stroke-width="10" />` : ""}
                <path d="${dPath}" fill="none" stroke="${col.stroke}" stroke-width="${strokeW}" opacity="${strokeOp}" />
                ${dotsAndCallouts}
              </g>
            `;
          })
          .join("");

        // Interactive brush overlays rendered ABOVE curves so axis dragging always captures cleanly
        const brushesSvg = dynamicAxes
          .map((ax, i) => {
            const x = axX[i];
            const rail = `<rect x="${(x - 14).toFixed(1)}" y="${topY}" width="28" height="${(botY - topY).toFixed(1)}" fill="transparent" class="p-axis-rail" data-brush-axis="${ctx.escapeHtml(ax.key)}" />`;
            const br = localState.brushes[ax.key];
            if (!br) return rail;
            const yA = valToY(br.minVal, ax, topY, botY);
            const yB = valToY(br.maxVal, ax, topY, botY);
            const yTop = Math.min(yA, yB);
            const yBot = Math.max(yA, yB);
            const hBox = Math.max(8, yBot - yTop);
            const avoidCls = br.intent === "avoid" ? "is-avoid" : "";
            const topNum = ax.fmt(yToVal(yTop, ax, topY, botY));
            const botNum = ax.fmt(yToVal(yBot, ax, topY, botY));
            const prefix = br.intent === "avoid" ? "AVOID " : "";
            return `
              ${rail}
              <rect x="${(x - 12).toFixed(1)}" y="${yTop.toFixed(1)}" width="24" height="${hBox.toFixed(1)}" rx="2" class="p-brush-rect ${avoidCls}" data-brush-rect="${ctx.escapeHtml(ax.key)}" />
              <rect x="${(x - 13).toFixed(1)}" y="${(yTop - 3).toFixed(1)}" width="26" height="6" rx="1" class="p-brush-handle ${avoidCls}" data-brush-handle="top" data-brush-axis="${ctx.escapeHtml(ax.key)}" />
              <rect x="${(x - 13).toFixed(1)}" y="${(yBot - 3).toFixed(1)}" width="26" height="6" rx="1" class="p-brush-handle ${avoidCls}" data-brush-handle="bot" data-brush-axis="${ctx.escapeHtml(ax.key)}" />
              <text x="${(x - 16).toFixed(1)}" y="${(yTop + 4).toFixed(1)}" text-anchor="end" class="p-brush-badge">${ctx.escapeHtml(prefix + topNum)}</text>
              <text x="${(x - 16).toFixed(1)}" y="${(yBot + 3).toFixed(1)}" text-anchor="end" class="p-brush-badge">${ctx.escapeHtml(botNum)}</text>
            `;
          })
          .join("");

        svg.innerHTML = axesSvg + parallelSampleBadge + curvesSvg + brushesSvg;

        svg.querySelectorAll("[data-axis-select]").forEach((el) => {
          const selectAx = (e) => {
            e.stopPropagation();
            localState.selectedParallelAxisKey = el.dataset.axisSelect;
            renderAtlas(latestCtx);
          };
          el.addEventListener("click", selectAx);
          el.addEventListener("keydown", (e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              selectAx(e);
            }
          });
        });

        svg.querySelectorAll("[data-axis-swap]").forEach((el) => {
          el.addEventListener("click", (e) => {
            e.stopPropagation();
            const [key, dirStr] = el.dataset.axisSwap.split(":");
            const dir = Number(dirStr);
            const cur = getOrderedParallelAxes().map((a) => a.key);
            const idx = cur.indexOf(key);
            const nextIdx = idx + dir;
            if (idx >= 0 && nextIdx >= 0 && nextIdx < cur.length) {
              const tmp = cur[idx];
              cur[idx] = cur[nextIdx];
              cur[nextIdx] = tmp;
              localState.parallelOrder = cur;
              renderAtlas(latestCtx);
            }
          });
        });

        // Render 6D Parallel Toolbar
        if (parallelBarEl) {
          const brushPills = brushKeys
            .map((k) => {
              const br = localState.brushes[k];
              const ax = dynamicAxes.find((a) => a.key === k);
              if (!br || !ax) return "";
              const loStr = ax.fmt(Math.min(br.minVal, br.maxVal));
              const hiStr = ax.fmt(Math.max(br.minVal, br.maxVal));
              const isAvoid = br.intent === "avoid";
              return `<span class="brush-pill ${isAvoid ? "is-avoid" : ""}">
                <span>${ctx.escapeHtml(ax.label)}: ${ctx.escapeHtml(loStr)}..${ctx.escapeHtml(hiStr)}</span>
                <button type="button" class="brush-intent-btn" data-brush-intent="${ctx.escapeHtml(k)}" title="Toggle target (+MORE) vs exclude (-AVOID)">${isAvoid ? "−AVOID" : "+MORE"}</button>
                <button type="button" class="brush-clear-btn" data-brush-del="${ctx.escapeHtml(k)}" title="Remove threshold">×</button>
              </span>`;
            })
            .join("");

          const atlasPresets = [
            { id: "decision_fit", label: "Decision Fit 6D", keys: ["marketPull", "personalEdge", "confidencePct", "grossMarginPct", "capitalAtRiskK", "timeToCashDays"] },
            { id: "unit_econ", label: "Unit Econ & Moat 6D", keys: ["rawScore", "grossMarginPct", "timeToCashDays", "capitalAtRiskK", "moat", "annualSurplusK"] },
            { id: "founder", label: "Founder Fit 6D", keys: ["interestFit", "personalEdge", "weeklyHours", "capitalAtRiskK", "timeToCashDays", "confidencePct"] },
            { id: "core8", label: "Core 8D", keys: ["marketPull", "personalEdge", "interestFit", "confidencePct", "grossMarginPct", "capitalAtRiskK", "timeToCashDays", "weeklyHours"] }
          ];
          const activeAxisKeyStr = dynamicAxes.map((a) => a.key).join(",");
          const axesCfgPopover = localState.showParallelAxesPopover ? `
            <div class="ov-axes-popover atlas-axes-popover" id="atlasAxesPopover">
              <div class="ov-axes-presets">
                <span class="micro-meta">Presets:</span>
                ${atlasPresets.map((pr) => `<button type="button" class="btn btn-sm ${pr.keys.join(",") === activeAxisKeyStr ? "btn-primary" : "btn-ghost"} mono" data-atlas-ax-preset="${ctx.escapeHtml(pr.id)}">${ctx.escapeHtml(pr.label)}</button>`).join("")}
              </div>
              <div class="ov-axes-list">
                ${PARALLEL_AXES.map((ax) => {
                  const enabled = (localState.enabledParallelAxes || []).includes(ax.key);
                  return `
                    <div class="ov-axis-cfg-row ${enabled ? "is-on" : ""}">
                      <label class="ov-axis-chk">
                        <input type="checkbox" data-atlas-ax-toggle="${ctx.escapeHtml(ax.key)}" ${enabled ? "checked" : ""} />
                        <span>${ctx.escapeHtml(ax.label)}</span>
                        <span class="mono-dim">[${ctx.escapeHtml(ax.unit)}]</span>
                      </label>
                    </div>
                  `;
                }).join("")}
              </div>
            </div>
          ` : "";

          parallelBarEl.innerHTML = `
            <label class="select-field mono" title="Axis sorted and cycled via ← / →"><span>Cycle Axis</span>
              <select id="atlasCycleAxisSel" class="select-compact mono">
                ${dynamicAxes.map((ax) => `<option value="${ctx.escapeHtml(ax.key)}" ${ax.key === selAxisMeta?.key ? "selected" : ""}>${ctx.escapeHtml(ax.label)}</option>`).join("")}
              </select>
            </label>
            <button type="button" class="btn btn-sm ${localState.showParallelAxesPopover ? "btn-primary" : "btn-ghost"}" id="atlasAxesConfigBtn">${ico("sliders", 13)} Axes (${dynamicAxes.length})</button>
            ${brushPills || `<span class="micro-meta">Drag any rail to filter</span>`}
            ${brushKeys.length ? `<button type="button" class="btn btn-sm btn-ghost" id="atlasClearBrushesBtn">Clear (${brushKeys.length})</button>` : ""}
            <button type="button" class="btn btn-sm ${localState.showGapDrawer ? "btn-primary" : "btn-ghost"} btn-ai" id="atlasGapBriefBtn" style="margin-left:auto">${ico("sparkle", 13)} Gemini Gap Brief${brushKeys.length ? ` (${brushKeys.length})` : ""}</button>
            ${axesCfgPopover}
          `;

          document.getElementById("atlasCycleAxisSel")?.addEventListener("change", (e) => {
            localState.selectedParallelAxisKey = e.target.value;
            renderAtlas(latestCtx);
          });
          document.getElementById("atlasAxesConfigBtn")?.addEventListener("click", () => {
            localState.showParallelAxesPopover = !localState.showParallelAxesPopover;
            renderAtlas(latestCtx);
          });
          parallelBarEl.querySelectorAll("[data-atlas-ax-preset]").forEach((btn) => {
            btn.addEventListener("click", () => {
              const found = atlasPresets.find((p) => p.id === btn.dataset.atlasAxPreset);
              if (!found) return;
              const validKeysSet = new Set(PARALLEL_AXES.map((a) => a.key));
              const nextKeys = found.keys.filter((k) => validKeysSet.has(k));
              if (nextKeys.length >= 2) {
                localState.enabledParallelAxes = nextKeys;
                const remainingOrder = (localState.parallelOrder || []).filter((k) => !nextKeys.includes(k));
                localState.parallelOrder = [...nextKeys, ...remainingOrder];
                if (!nextKeys.includes(localState.selectedParallelAxisKey)) {
                  localState.selectedParallelAxisKey = nextKeys[0];
                }
                try {
                  localStorage.setItem("aibo_atlas_parallel_axes_v1", JSON.stringify(nextKeys));
                } catch (_) {}
                renderAtlas(latestCtx);
              }
            });
          });
          parallelBarEl.querySelectorAll("[data-atlas-ax-toggle]").forEach((chk) => {
            chk.addEventListener("change", () => {
              const k = chk.dataset.atlasAxToggle;
              let cur = [...(localState.enabledParallelAxes || [])];
              if (chk.checked && !cur.includes(k)) {
                cur.push(k);
              } else if (!chk.checked && cur.includes(k)) {
                if (cur.length <= 2) {
                  chk.checked = true;
                  return;
                }
                cur = cur.filter((x) => x !== k);
              }
              localState.enabledParallelAxes = cur;
              try {
                localStorage.setItem("aibo_atlas_parallel_axes_v1", JSON.stringify(cur));
              } catch (_) {}
              renderAtlas(latestCtx);
            });
          });

          document.getElementById("atlasClearBrushesBtn")?.addEventListener("click", () => {
            localState.brushes = {};
            renderAtlas(latestCtx);
          });
          document.getElementById("atlasGapBriefBtn")?.addEventListener("click", () => {
            localState.showGapDrawer = !localState.showGapDrawer;
            localState.gapCopyStatus = "";
            renderAtlas(latestCtx);
          });
          parallelBarEl.querySelectorAll("[data-brush-intent]").forEach((btn) => {
            btn.addEventListener("click", () => {
              const k = btn.dataset.brushIntent;
              if (localState.brushes[k]) {
                localState.brushes[k].intent = localState.brushes[k].intent === "avoid" ? "more" : "avoid";
                renderAtlas(latestCtx);
              }
            });
          });
          parallelBarEl.querySelectorAll("[data-brush-del]").forEach((btn) => {
            btn.addEventListener("click", () => {
              delete localState.brushes[btn.dataset.brushDel];
              renderAtlas(latestCtx);
            });
          });
        }

        // Render Matched Strands Dock (easy individual access & stepping for overlapping lines)
        if (strandDockEl) {
          const curSelId = localState.pinnedId || localState.hoveredId || matchedItems[0]?.candidate?.id;
          const visibleStrands = matchedItems.slice(0, localState.strandChipLimit);
          const hiddenStrandCount = Math.max(0, matchedItems.length - visibleStrands.length);
          const chipsHtml = visibleStrands.length
            ? visibleStrands
                .map((p) => {
                  const col = groupColorMap.get(p.clusterKey) || CLUSTER_COLORS[0];
                  const { code, title } = formatStrandChipLabel(p.candidate.name);
                  const isAct = p.candidate.id === curSelId;
                  return `<button type="button" class="strand-chip ${isAct ? "active" : ""}" data-strand-chip="${ctx.escapeHtml(p.candidate.id)}" title="${ctx.escapeHtml(p.candidate.name)} · Click to pin (Click again to open workspace)">
                    <i class="led" style="background:${col.stroke}"></i>
                    ${code ? `<strong>${ctx.escapeHtml(code)}</strong>` : ""}
                    <span>${ctx.escapeHtml(title)}</span>
                    <span class="mono-dim">${p.eval.rawScore}</span>
                  </button>`;
                })
                .join("") +
              (hiddenStrandCount > 0
                ? `<button type="button" class="btn btn-sm btn-ghost" id="strandShowMoreBtn">Show More (+${Math.min(80, hiddenStrandCount)} of ${hiddenStrandCount})</button>`
                : localState.strandChipLimit > 80 && matchedItems.length > 80
                  ? `<button type="button" class="btn btn-sm btn-ghost" id="strandCollapseBtn">Collapse (80)</button>`
                  : "")
            : `<span class="micro-meta">0 strands in current window — open Gemini Gap Brief to explore this gap.</span>`;

          strandDockEl.innerHTML = `
            <div class="strand-dock-head">
              <span class="micro-meta">Matched Strands: <strong>${matchedItems.length}</strong> / ${plotted.length}${brushKeys.length ? " · Filtered" : ""}${hiddenStrandCount > 0 ? ` · Showing ${visibleStrands.length}` : ""}</span>
              <div class="zoom-group mono">
                <button type="button" class="btn btn-sm btn-primary" id="strandTriageMatchedBtn" ${matchedItems.length ? "" : "disabled"} title="Filter triage cards below to these exact matched strands and scroll into view">Triage Matched (${matchedItems.length})</button>
                <button type="button" class="btn btn-sm btn-ghost" id="strandPrevBtn" ${matchedItems.length ? "" : "disabled"} title="Previous strand (← / K)">← Prev</button>
                <button type="button" class="btn btn-sm btn-ghost" id="strandNextBtn" ${matchedItems.length ? "" : "disabled"} title="Next strand (→ / J)">Next →</button>
                ${localState.pinnedId ? `<button type="button" class="btn btn-sm btn-ghost" id="strandUnpinBtn" title="Clear pin">Unpin</button>` : ""}
              </div>
            </div>
            <div class="strand-chips">${chipsHtml}</div>
          `;

          document.getElementById("strandTriageMatchedBtn")?.addEventListener("click", () => {
            localState.triageBrushedQueue = true;
            if (matchedItems.length && !matchedItems.some((p) => p.candidate.id === localState.pinnedId)) {
              localState.pinnedId = latestNavigableList[0]?.candidate?.id || matchedItems[0].candidate.id;
              localState.hoveredId = localState.pinnedId;
            }
            renderAtlas(latestCtx);
            document.getElementById("atlasClusterCards")?.scrollIntoView({ behavior: "smooth", block: "start" });
          });
          document.getElementById("strandPrevBtn")?.addEventListener("click", () => stepMatchedStrand(-1));
          document.getElementById("strandNextBtn")?.addEventListener("click", () => stepMatchedStrand(1));
          document.getElementById("strandShowMoreBtn")?.addEventListener("click", () => {
            localState.strandChipLimit += 80;
            renderAtlas(latestCtx);
          });
          document.getElementById("strandCollapseBtn")?.addEventListener("click", () => {
            localState.strandChipLimit = 80;
            renderAtlas(latestCtx);
          });
          document.getElementById("strandUnpinBtn")?.addEventListener("click", () => {
            localState.pinnedId = null;
            localState.hoveredId = null;
            renderAtlas(latestCtx);
          });
          strandDockEl.querySelectorAll("[data-strand-chip]").forEach((btn) => {
            btn.addEventListener("click", () => {
              const cid = btn.dataset.strandChip;
              if (localState.pinnedId === cid) {
                window.location.hash = `#/ideas/${encodeURIComponent(cid)}`;
                return;
              }
              localState.pinnedId = cid;
              localState.hoveredId = cid;
              renderAtlas(latestCtx);
            });
          });
        }

        // Render Gap Brief Drawer
        if (gapDrawerEl && localState.showGapDrawer) {
          const topGaps = detectSparseGaps(plotted, dynamicAxes);
          const briefText = buildGeminiGapBrief(plotted, matchedItems, dynamicAxes, topGaps);
          const gapPillsHtml = topGaps
            .map(
              (g) => `<button type="button" class="gap-band-pill" data-apply-gap="${ctx.escapeHtml(g.key)}:${g.minVal}:${g.maxVal}" title="Apply this sparse band as a target brush">
                <span>${ctx.escapeHtml(g.label)} · ${ctx.escapeHtml(g.bandName)} (${ctx.escapeHtml(g.fmt(g.minVal))}..${ctx.escapeHtml(g.fmt(g.maxVal))})</span>
                <strong>${g.count} ideas</strong>
              </button>`
            )
            .join("");

          gapDrawerEl.innerHTML = `
            <div class="gap-brief-head">
              <div>
                <strong class="mono-dim" style="color:var(--cyan)">${ico("sparkle", 13)} Gemini 6D Threshold &amp; Gap Research Brief</strong>
                <div class="micro-meta">Click a sparse band below to apply a range filter, copy the brief, or automate via <code>GET /api/gaps?count=40&amp;shards=8</code>.</div>
              </div>
              <div class="zoom-group mono">
                <span class="micro-meta" id="gapCopyMsg" style="margin-right:6px">${ctx.escapeHtml(localState.gapCopyStatus)}</span>
                <button type="button" class="btn btn-sm btn-primary" id="gapCopyBtn">Copy Brief</button>
                <button type="button" class="btn btn-sm btn-ghost" id="gapCloseBtn">Close</button>
              </div>
            </div>
            <div class="gap-bands-row">${gapPillsHtml}</div>
            <textarea class="gap-brief-text" id="gapBriefTextarea" readonly>${ctx.escapeHtml(briefText)}</textarea>
          `;

          gapDrawerEl.querySelectorAll("[data-apply-gap]").forEach((btn) => {
            btn.addEventListener("click", () => {
              const [k, lo, hi] = btn.dataset.applyGap.split(":");
              localState.brushes[k] = { minVal: Number(lo), maxVal: Number(hi), intent: "more" };
              renderAtlas(latestCtx);
            });
          });
          document.getElementById("gapCloseBtn")?.addEventListener("click", () => {
            localState.showGapDrawer = false;
            renderAtlas(latestCtx);
          });
          document.getElementById("gapCopyBtn")?.addEventListener("click", async () => {
            const ta = document.getElementById("gapBriefTextarea");
            try {
              if (navigator.clipboard && navigator.clipboard.writeText) {
                await navigator.clipboard.writeText(ta.value);
              } else {
                ta.select();
                document.execCommand("copy");
              }
              localState.gapCopyStatus = "COPIED TO CLIPBOARD";
            } catch (_) {
              ta.select();
              localState.gapCopyStatus = "Selected for copy (Cmd/Ctrl+C)";
            }
            const msg = document.getElementById("gapCopyMsg");
            if (msg) msg.textContent = localState.gapCopyStatus;
          });
        }
      } else {
        let hullSvg = "";
        const visibleHullGroupCount = [...clusterGroups.values()].filter((g) => !localState.excludedClusters.has(g.key)).length;
        const showHullLabels = localState.zoom >= 1.35 || visibleHullGroupCount <= 3;
        for (const grp of clusterGroups.values()) {
          const isExcluded = localState.excludedClusters.has(grp.key);
          const col = groupColorMap.get(grp.key);
          const groupPts = plotted.filter((p) => p.clusterKey === grp.key).map((i) => ({ x: i.px, y: i.py }));
          const env = buildPaddedEnvelopePath(groupPts, 20);
          if (env.path) {
            hullSvg += `
              <path d="${env.path}" fill="${col.fill}" stroke="${col.stroke}" stroke-width="1" stroke-dasharray="4 3" opacity="${isExcluded ? 0.08 : 0.85}"></path>
              ${showHullLabels && !isExcluded ? `<text x="${env.lx.toFixed(1)}" y="${env.ly.toFixed(1)}" text-anchor="middle" fill="${col.text}" opacity="0.95" class="atlas-cluster-tag">${ctx.escapeHtml(cleanClusterLabel(grp.label))} (${grp.items.length})</text>` : ""}
            `;
          }
        }

        const visibleScatter = plotted.filter((p) => !localState.excludedClusters.has(p.clusterKey));
        const scatterParetoIds = localState.paretoSpotlight
          ? computeParetoIds(visibleScatter, [xDim.key, yDim.key])
          : new Set();
        const renderScatterPool = plotted.length > MAX_SCATTER_NODES
          ? (() => {
              const visSub = pickVisualSubset(visibleScatter, Math.min(MAX_SCATTER_NODES, visibleScatter.length || MAX_SCATTER_NODES), activeId, scatterParetoIds);
              if (visSub.length >= MAX_SCATTER_NODES) return visSub;
              const visSet = new Set(visSub.map((x) => x.candidate.id));
              const exclPool = plotted.filter((p) => !visSet.has(p.candidate.id));
              return visSub.concat(pickVisualSubset(exclPool, MAX_SCATTER_NODES - visSub.length, activeId, scatterParetoIds));
            })()
          : plotted;

        let linksSvg = "";
        const activePlotNode = renderScatterPool.find((x) => x.candidate.id === activeId) || plotted.find((x) => x.candidate.id === activeId);
        if (activePlotNode) {
          const activeEids = new Set((activePlotNode.candidate.linkedEntities || []).map((l) => l.entityId));
          if (activeEids.size > 0) {
            const peerEdges = [];
            for (const other of renderScatterPool) {
              if (other.candidate.id === activePlotNode.candidate.id) continue;
              let shared = 0;
              for (const l of other.candidate.linkedEntities || []) {
                if (activeEids.has(l.entityId)) shared++;
              }
              if (shared >= 1) peerEdges.push({ other, shared });
            }
            peerEdges.sort((a, b) => b.shared - a.shared);
            for (const { other, shared } of peerEdges.slice(0, 30)) {
              linksSvg += `<line x1="${activePlotNode.px.toFixed(1)}" y1="${activePlotNode.py.toFixed(1)}" x2="${other.px.toFixed(1)}" y2="${other.py.toFixed(1)}" stroke="var(--cl-0)" stroke-width="${Math.min(2.2, 0.8 + shared * 0.4)}" stroke-dasharray="3 3" opacity="0.65" />`;
            }
          }
        }

        const tickFracs = [0, 0.25, 0.5, 0.75, 1];
        const xTicksSvg = tickFracs
          .map((f) => {
            const gx = (padL + f * plotW).toFixed(1);
            const val = xMin + f * xSpan;
            const lineStyle = f > 0 && f < 1 ? `stroke="var(--chart-grid)" stroke-dasharray="3 3"` : `stroke="var(--chart-axis)"`;
            return `
              <line x1="${gx}" y1="${padT}" x2="${gx}" y2="${padT + plotH}" ${lineStyle} />
              <text x="${gx}" y="${padT + plotH + 13}" text-anchor="middle" class="matrix-tick">${ctx.escapeHtml(xDim.tick(val))}</text>
            `;
          })
          .join("");

        const yTicksSvg = tickFracs
          .map((f) => {
            const gy = (padT + plotH - f * plotH).toFixed(1);
            const val = yMin + f * ySpan;
            const lineStyle = f > 0 && f < 1 ? `stroke="var(--chart-grid)" stroke-dasharray="3 3"` : `stroke="var(--chart-axis)"`;
            return `
              <line x1="${padL}" y1="${gy}" x2="${padL + plotW}" y2="${gy}" ${lineStyle} />
              <text x="${padL - 7}" y="${(Number(gy) + 3).toFixed(1)}" text-anchor="end" class="matrix-tick">${ctx.escapeHtml(yDim.tick(val))}</text>
            `;
          })
          .join("");

        const symAxis = root.VentureEngine?.getCurrencyConfig?.().symbol || "$";
        const sizeLegendMap = {
          surplus: `BUBBLE SIZE = 12-MO SURPLUS (${symAxis}k)`,
          price: `BUBBLE SIZE = SELL PRICE (${symAxis})`,
          links: "BUBBLE SIZE = ECOSYSTEM LINKS"
        };

        const scatterSampleBadge = plotted.length > renderScatterPool.length
          ? `<text x="${(padL + plotW / 2).toFixed(1)}" y="${(padT + 14).toFixed(1)}" text-anchor="middle" class="matrix-axis-hint" style="fill:var(--amber)">RENDERING ${renderScatterPool.length} / ${plotted.length} (TOP + STRATIFIED) · FILTER OR SEARCH TO DRILL IN</text>`
          : "";

        const gridSvg = `
          <rect x="${padL}" y="${padT}" width="${plotW}" height="${plotH}" fill="none" stroke="var(--chart-axis)" stroke-width="1" />
          ${xTicksSvg}
          ${yTicksSvg}
          ${scatterSampleBadge}
          <text x="${padL}" y="19" class="matrix-axis-hint">${ctx.escapeHtml(yDim.hint)} · DASHED RING = SHORTLISTED · DIAMOND = META</text>
          <text x="${SVG_W - padR}" y="19" text-anchor="end" class="matrix-axis-hint">${sizeLegendMap[localState.sizeDim] || ""}</text>
          <text x="${(padL + plotW / 2).toFixed(1)}" y="${SVG_H - 22}" text-anchor="middle" class="matrix-axis-title">${ctx.escapeHtml(xDim.title)} [${ctx.escapeHtml(xDim.unit)}]</text>
          <text x="${(padL + plotW / 2).toFixed(1)}" y="${SVG_H - 8}" text-anchor="middle" class="matrix-axis-hint">${ctx.escapeHtml(xDim.hint)} · SCALE ${ctx.escapeHtml(xDim.fmt(xMin))} → ${ctx.escapeHtml(xDim.fmt(xMax))}</text>
          <text x="16" y="${(padT + plotH / 2).toFixed(1)}" text-anchor="middle" transform="rotate(-90 16 ${(padT + plotH / 2).toFixed(1)})" class="matrix-axis-title">${ctx.escapeHtml(yDim.title)} [${ctx.escapeHtml(yDim.unit)}]</text>
        `;

        const isScatterSpotlight = (p) =>
          scatterParetoIds.has(p.candidate.id) || CONTENDER_TIERS.has(p.eval?.verdict?.tier);

        let paretoSvg = "";
        if (localState.paretoSpotlight && scatterParetoIds.size >= 2) {
          const frontierPts = visibleScatter
            .filter((p) => scatterParetoIds.has(p.candidate.id))
            .sort((a, b) => a.px - b.px || a.py - b.py);
          const polyPts = frontierPts.map((p) => `${p.px.toFixed(1)},${p.py.toFixed(1)}`).join(" ");
          paretoSvg = `<polyline points="${polyPts}" class="atlas-pareto-line" />`;
        }

        const activeClusterCount = visibleScatter.length;
        const showAllLabels = activeClusterCount <= 22 || localState.zoom >= 1.5 || Boolean(localState.searchQuery);
        const scatterLabelEntries = [];
        for (const p of renderScatterPool) {
          const isExcluded = localState.excludedClusters.has(p.clusterKey);
          const inSpot = !localState.paretoSpotlight || isScatterSpotlight(p);
          const isShort = p.candidate.reviewStatus === "shortlisted";
          const isMeta = p.candidate.ideaKind === "meta";
          const isActive = p.candidate.id === activeId;
          const showLabel = !isExcluded && (!localState.paretoSpotlight || inSpot) && (showAllLabels || isShort || isMeta || isActive || (localState.paretoSpotlight && inSpot));
          if (showLabel) {
            const code = p.candidate.name.split("·")[0].trim().slice(0, 6);
            scatterLabelEntries.push({
              id: p.candidate.id,
              px: p.px,
              py: p.py,
              rad: p.rad,
              w: Math.max(24, code.length * 6.4 + 4)
            });
          }
        }
        const relaxedScatterLabels = relaxScatterLabels(scatterLabelEntries, padL, padT, plotW, plotH);

        const nodesSvg = renderScatterPool
          .map((p) => {
            const col = groupColorMap.get(p.clusterKey) || CLUSTER_COLORS[0];
            const isExcluded = localState.excludedClusters.has(p.clusterKey);
            const inSpot = !localState.paretoSpotlight || isScatterSpotlight(p);
            const code = p.candidate.name.split("·")[0].trim().slice(0, 6);
            const isShort = p.candidate.reviewStatus === "shortlisted";
            const isMeta = p.candidate.ideaKind === "meta";
            const isActive = p.candidate.id === activeId;
            const lblPos = relaxedScatterLabels.get(p.candidate.id);
            const nodeOpacity = isExcluded ? 0.10 : (localState.paretoSpotlight && !inSpot && !isActive) ? 0.15 : 1;
            const metaDiam = isMeta
              ? `<rect x="${(p.px - p.rad - 2.5).toFixed(1)}" y="${(p.py - p.rad - 2.5).toFixed(1)}" width="${((p.rad + 2.5) * 2).toFixed(1)}" height="${((p.rad + 2.5) * 2).toFixed(1)}" fill="none" stroke="var(--cl-3)" stroke-width="1.3" transform="rotate(45 ${p.px.toFixed(1)} ${p.py.toFixed(1)})" />`
              : "";
            const spotRing = (localState.paretoSpotlight && inSpot && !isExcluded)
              ? `<circle cx="${p.px.toFixed(1)}" cy="${p.py.toFixed(1)}" r="${(p.rad + 4.5).toFixed(1)}" class="atlas-pareto-ring" />`
              : "";
            return `
              <g class="atlas-node ${isActive ? "active" : ""}" data-atlas-id="${ctx.escapeHtml(p.candidate.id)}" tabindex="0" role="button" aria-label="${ctx.escapeHtml(p.candidate.name)}" opacity="${nodeOpacity}">
                ${metaDiam}
                ${spotRing}
                ${isShort ? `<circle cx="${p.px.toFixed(1)}" cy="${p.py.toFixed(1)}" r="${(p.rad + 3.5).toFixed(1)}" fill="none" stroke="var(--cl-1)" stroke-width="1.2" stroke-dasharray="2 2" />` : ""}
                <circle cx="${p.px.toFixed(1)}" cy="${p.py.toFixed(1)}" r="${p.rad.toFixed(1)}" fill="${col.stroke}" fill-opacity="${isActive ? 0.96 : 0.80}" stroke="${isActive ? "var(--chart-node-active)" : "var(--chart-node-stroke)"}" stroke-width="${isActive ? 2 : 1.2}" />
                ${lblPos ? `<text x="${lblPos.lx.toFixed(1)}" y="${lblPos.ly.toFixed(1)}" text-anchor="${lblPos.anchor}" class="matrix-dot-label">${ctx.escapeHtml(code)}</text>` : ""}
              </g>
            `;
          })
          .join("");

        svg.innerHTML = gridSvg + hullSvg + paretoSvg + linksSvg + nodesSvg;
      }

      applySvgViewBox(svg);

      const firstIncluded = latestNavigableList[0] || matchedItems[0] || plotted.find((x) => !localState.excludedClusters.has(x.clusterKey));
      const activePoolMatch = latestNavigableList.find((x) => x.candidate.id === activeId) || plotted.find((x) => x.candidate.id === activeId);
      const selectedObj = activePoolMatch || firstIncluded || plotted[0];
      const selCol = selectedObj ? groupColorMap.get(selectedObj.clusterKey)?.stroke || "var(--cl-0)" : "var(--cl-0)";
      renderInspector(selectedObj, plotted, ctx, selCol);

      svg.querySelectorAll("[data-atlas-id]").forEach((g) => {
        if (g.classList.contains("atlas-strand-dim")) return;
        g.addEventListener("mouseenter", () => {
          if (localState.pinnedId) return;
          localState.hoveredId = g.dataset.atlasId;
          const match = plotted.find((x) => x.candidate.id === localState.hoveredId);
          const col = match ? groupColorMap.get(match.clusterKey)?.stroke || "var(--cl-0)" : "var(--cl-0)";
          renderInspector(match, plotted, ctx, col);
        });
        g.addEventListener("click", () => {
          const cid = g.dataset.atlasId;
          if (localState.pinnedId === cid) {
            window.location.hash = `#/ideas/${encodeURIComponent(cid)}`;
            return;
          }
          localState.pinnedId = cid;
          localState.hoveredId = cid;
          renderAtlas(latestCtx);
        });
        g.addEventListener("dblclick", () => {
          window.location.hash = `#/ideas/${encodeURIComponent(g.dataset.atlasId)}`;
        });
        g.addEventListener("keydown", (e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            window.location.hash = `#/ideas/${encodeURIComponent(g.dataset.atlasId)}`;
          }
        });
      });
    }

    renderIdeaComparisonPanel(allEvaluated, ctx);

    const gridEl = document.getElementById("atlasClusterCards");
    if (!gridEl) return;
    if (!plotted.length) {
      gridEl.innerHTML = `<div class="panel mt-12"><p class="mono-dim">No ideas match current filters — adjust search, presets, tags, or filter pills.</p></div>`;
      return;
    }

    const renderIdeaCard = ({ candidate: c, eval: ev, metrics: m }) => {
      const rStatus = c.reviewStatus || "inbox";
      const rTone = rStatus === "shortlisted" ? "tag-emerald" : rStatus === "dismissed" ? "tag-crimson" : "tag-cyan";
      const links = c.linkedEntities || [];
      const supCount = links.filter((l) => ["supplier", "vendor", "distributor"].includes(l.relation)).length;
      const buyCount = links.filter((l) => ["buyer", "integrator"].includes(l.relation)).length;
      const isMeta = c.ideaKind === "meta";
      const isOol = ev.limitStatus === "OUT_OF_LIMITS";
      const isCmpChecked = localState.compareIds.has(c.id);
      const cardTags = (m.tags || []).slice(0, 4);
      const probSrc = (c.dossier?.problemSolved || c.demandSupply || "").trim();
      const solSrc = (c.whatItIs || c.dossier?.solutionDetail || "").trim();
      const probExcerpt = probSrc ? excerptText(probSrc, 145) : "";
      const solExcerpt = solSrc && solSrc !== probSrc ? excerptText(solSrc, 145) : "";
      const cardSuspect = typeof ctx.getHygieneSuspect === "function" ? ctx.getHygieneSuspect(c) : null;
      const cardSuspectHtml = cardSuspect
        ? `<span class="mono-tag suspect-badge ${cardSuspect.confidence === "high" ? "tag-crimson" : "tag-amber"}" title="${ctx.escapeHtml(cardSuspect.reason || "")}">${ico("alert", 12)} Flagged · ${ctx.escapeHtml((cardSuspect.failedKnockouts || ["K?"]).join("/"))}</span>`
        : "";

      return `
        <article class="idea-tile ${!ev.allKnockoutsPass ? "tile-killed" : ""} ${isMeta ? "tile-meta" : ""}">
          <div class="idea-tile-top">
            <div class="chip-grid">
              <span class="mono-tag ${rTone}">${ctx.escapeHtml(humanizeToken(rStatus.toUpperCase()))}</span>
              ${cardSuspectHtml}
              ${isMeta ? `<span class="mono-tag tag-meta">Meta</span>` : ""}
              ${isOol ? `<span class="mono-tag tag-crimson">Out of Limits</span>` : ""}
              <span class="mono-tag">${ctx.escapeHtml(c.track || "General")}</span>
            </div>
            <label class="cmp-check-pill"><input type="checkbox" data-idea-cmp="${ctx.escapeHtml(c.id)}" ${isCmpChecked ? "checked" : ""} aria-label="Compare ${ctx.escapeHtml(c.name)}" /><span>Compare</span></label>
          </div>
          <h3 class="idea-tile-title">
            <a href="#/ideas/${encodeURIComponent(c.id)}" class="atlas-card-title-link">${ctx.escapeHtml(c.name)}</a>
          </h3>
          <div class="idea-tile-narrative">
            ${probExcerpt ? `<p class="idea-tile-prob"><strong>Problem:</strong> ${ctx.escapeHtml(probExcerpt)}</p>` : ""}
            ${solExcerpt ? `<p class="idea-tile-sol"><strong>Solution:</strong> ${ctx.escapeHtml(solExcerpt)}</p>` : ""}
          </div>
          ${cardTags.length ? `<div class="chip-grid">${cardTags.map((t) => `<button type="button" class="tag-filter-chip ${localState.selectedTags.has(t) ? "active" : ""}" data-card-tag="${ctx.escapeHtml(t)}">#${ctx.escapeHtml(t)}</button>`).join("")}</div>` : ""}
          <div class="idea-tile-stats mono">
            <span class="mono-tag tone-${ev.verdict.tone}">${ctx.escapeHtml(humanizeToken(ev.verdict.tier || ev.evidence.code))}</span>
            <span>Score ${ev.rawScore}/100</span>
            <span>GM ${m.grossMarginPct}%</span>
            <span>${ctx.escapeHtml(humanizeToken(m.conservativeAlive || "—"))}</span>
            <span>TTC ${m.timeToCashDays}d</span>
            <span>CapEx ${ctx.formatCurrency(m.expenseBreakdown?.oneTimeCapex?.effectiveTotal ?? m.econ.capex ?? 0)} · ${(root.VentureEngine?.getTrackEconomicsSchema?.(c)?.bomShort || "BoM")} ${ctx.formatCurrency(m.expenseBreakdown?.recurringPerUnit?.isItemized ? m.expenseBreakdown.recurringPerUnit.itemizedBomTotal : (m.econ.landedBom ?? 0))}/${(root.VentureEngine?.getTrackEconomicsSchema?.(c)?.unitShort || "u")} · Reserve ${ctx.formatCurrency(m.expenseBreakdown?.workingCapital?.isItemized ? m.expenseBreakdown.workingCapital.itemizedTotal : (m.econ.initialInventory ?? 0))}</span>
            <span class="mono-tag ${m.expenseBreakdown?.isLegacyFallback ? "" : "tag-emerald"}">${m.expenseBreakdown?.isLegacyFallback ? "Aggregate Econ" : `Itemized (${m.expenseBreakdown?.totalItemCount || 0})`}</span>
            <span>${supCount} Sup · ${buyCount} Buy · ${m.notesCount} Notes</span>
          </div>
          <div class="idea-tile-actions">
            <a class="btn btn-sm btn-primary" href="#/ideas/${encodeURIComponent(c.id)}">Open Dossier →</a>
            <button class="btn btn-sm ${rStatus === "shortlisted" ? "btn-primary" : "btn-ghost"}" type="button" data-atlas-triage="${ctx.escapeHtml(c.id)}" data-val="shortlisted">Shortlist</button>
            <button class="btn btn-sm btn-ghost" type="button" data-atlas-triage="${ctx.escapeHtml(c.id)}" data-val="inbox">Inbox</button>
            <button class="btn btn-sm btn-ghost" type="button" data-atlas-triage="${ctx.escapeHtml(c.id)}" data-val="dismissed">Dismiss</button>
          </div>
        </article>
      `;
    };

    const CLUSTER_CARD_CAP = 24;
    const groupedHtml = [];
    const sortLabelMap = {
      effective: "Effective Readiness",
      fit: "Best Decision Fit",
      conservative_surplus: "Conservative Monthly Surplus",
      capital_safety: "Lowest Capital at Risk",
      raw: "Feasibility Score",
      speed: "Fastest Time to Cash",
      evidence: "Highest Evidence Level"
    };

    if (isParallel && localState.triageBrushedQueue && latestNavigableList.length) {
      const cap = localState.brushedQueueCap || 60;
      const visibleFlat = latestNavigableList.slice(0, cap);
      const moreLeft = Math.max(0, latestNavigableList.length - visibleFlat.length);
      groupedHtml.push(`
        <section class="cluster-section mt-16">
          <div class="brushed-queue-banner">
            <div class="mono-dim">
              <strong>6D Filtered Queue</strong> · <strong>${latestNavigableList.length}</strong> matched strands (Sorted by ${ctx.escapeHtml(sortLabelMap[ctx.candSort] || humanizeToken(ctx.candSort || "effective"))}) · Use <code>J/K/S/X/C</code> to triage
            </div>
            <div class="zoom-group mono">
              ${moreLeft > 0 ? `<button type="button" class="btn btn-sm btn-ghost" id="brushedShowMoreBtn">Show More (+${Math.min(60, moreLeft)})</button>` : ""}
              <button type="button" class="btn btn-sm btn-ghost" id="brushedExitFlatBtn">Grouped View</button>
              ${brushKeys.length ? `<button type="button" class="btn btn-sm btn-ghost" id="brushedClearAllBtn">Clear Filters</button>` : ""}
            </div>
          </div>
          <div class="cluster-card-grid mt-12">${visibleFlat.map(renderIdeaCard).join("")}</div>
        </section>
      `);
    } else {
      for (const grp of clusterGroups.values()) {
        if (localState.excludedClusters.has(grp.key)) continue;
        const filteredGrpItems = isParallel ? grp.items.filter(passesBrushes) : grp.items;
        if (!filteredGrpItems.length) continue;
        const sortedGroup = [...filteredGrpItems].sort(sortFn);
        const isExpanded = localState.expandedClusters.has(grp.key);
        const visibleGroup = isExpanded ? sortedGroup : sortedGroup.slice(0, CLUSTER_CARD_CAP);
        const cardsHtml = visibleGroup.map(renderIdeaCard).join("");

        const toggleClusterBtn = sortedGroup.length > CLUSTER_CARD_CAP
          ? `<button type="button" class="btn btn-sm btn-ghost" data-toggle-cluster="${ctx.escapeHtml(grp.key)}">${isExpanded ? `Show Top ${CLUSTER_CARD_CAP}` : `Show All ${sortedGroup.length}`}</button>`
          : "";

        const cleanGrpLabel = String(grp.label || "").replace(/^(CLUSTER|ECO|CHANNEL|VERDICT|LENS)\s*\/\/\s*/i, "");
        groupedHtml.push(`
          <section class="cluster-section mt-16">
            <div class="cluster-section-head mono">
              <span>${ctx.escapeHtml(cleanGrpLabel)}</span>
              <div class="zoom-group mono">
                <span class="mono-dim">${visibleGroup.length}/${sortedGroup.length} ideas</span>
                ${toggleClusterBtn}
              </div>
            </div>
            <div class="cluster-card-grid">${cardsHtml}</div>
          </section>
        `);
      }
    }

    if (!groupedHtml.length && isParallel && brushKeys.length) {
      gridEl.innerHTML = `<div class="panel mt-12" style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap">
        <p class="mono-dim">0 ideas match current 6D brush thresholds — potential research gap detected.</p>
        <div class="zoom-group mono">
          <button type="button" class="btn btn-sm btn-primary btn-ai mono" id="emptyGapBriefBtn">${ico("sparkle", 13)} Open Gemini Gap Brief</button>
          <button type="button" class="btn btn-sm btn-ghost mono" id="emptyClearBrushesBtn">Clear Brushes</button>
        </div>
      </div>`;
      document.getElementById("emptyGapBriefBtn")?.addEventListener("click", () => {
        localState.showGapDrawer = true;
        renderAtlas(latestCtx);
      });
      document.getElementById("emptyClearBrushesBtn")?.addEventListener("click", () => {
        localState.brushes = {};
        renderAtlas(latestCtx);
      });
      return;
    }

    gridEl.innerHTML = groupedHtml.join("");
    document.getElementById("brushedShowMoreBtn")?.addEventListener("click", () => {
      localState.brushedQueueCap += 60;
      renderAtlas(latestCtx);
    });
    document.getElementById("brushedExitFlatBtn")?.addEventListener("click", () => {
      localState.triageBrushedQueue = false;
      renderAtlas(latestCtx);
    });
    document.getElementById("brushedClearAllBtn")?.addEventListener("click", () => {
      localState.brushes = {};
      localState.triageBrushedQueue = false;
      renderAtlas(latestCtx);
    });
    gridEl.querySelectorAll("[data-idea-cmp]").forEach((cb) => {
      cb.addEventListener("change", () => {
        const cid = cb.dataset.ideaCmp;
        if (cb.checked) {
          if (localState.compareIds.size >= 3) {
            cb.checked = false;
            return;
          }
          localState.compareIds.add(cid);
        } else {
          localState.compareIds.delete(cid);
        }
        renderIdeaComparisonPanel(allEvaluated, ctx);
      });
    });
    gridEl.querySelectorAll("[data-card-tag]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const t = btn.dataset.cardTag;
        if (localState.selectedTags.has(t)) localState.selectedTags.delete(t);
        else localState.selectedTags.add(t);
        renderAtlas(latestCtx);
      });
    });
    gridEl.querySelectorAll("[data-atlas-triage]").forEach((btn) => {
      btn.addEventListener("click", () => ctx.onTriage(btn.dataset.atlasTriage, btn.dataset.val));
    });
    gridEl.querySelectorAll("[data-toggle-cluster]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const key = btn.dataset.toggleCluster;
        if (localState.expandedClusters.has(key)) localState.expandedClusters.delete(key);
        else localState.expandedClusters.add(key);
        renderAtlas(latestCtx);
      });
    });
  }

  root.VentureAtlas = {
    renderAtlas,
    scheduleRenderAtlas,
    configureMeta,
    computeParetoIds,
    pickVisualSubset,
    formatStrandChipLabel,
    isKilledCandidate,
    MAX_SCATTER_NODES,
    MAX_PARALLEL_STRANDS,
    DIMS,
    PARALLEL_AXES,
    LENS_NAMES
  };
})(typeof globalThis !== "undefined" ? globalThis : this);
