/**
 * Aibo — Elimination-First Entrepreneurship Decision UI
 * Implements:
 *   1. Persistent Constraint Filter Bar (Self-Graph sliders + Dim/Hide)
 *   2. 2x2 Opportunity Radar (Market Pull x Personal Edge x Confidence)
 *   3. Next-Best-Action VoI Queue (Research This Gap / Validation Bet)
 *   4. Interactive Assumption / Kill Tree Drawer (Red / Amber / Green)
 *   5. Bidirectional Gemini Prompt Compiler & Paste/Drop Ingestion Modal (Contradiction Preview)
 *   6. Self-Graph Editor, Validation Bet Logger/Resolver, Kill Gate & Graveyard Log
 */
(function (root) {
  "use strict";

  const filterState = {
    initialized: false,
    capitalCeiling: 25000,
    weeklyHoursAvailable: 20,
    paybackHorizonDays: 60,
    riskTolerance: "balanced",
    violationMode: "dim", // "dim" | "hide"
    overviewPlotMode: "parallel" // "parallel" | "cluster2d"
  };

  let activeDrawerOppId = null;
  let lastPreviewToken = null;
  let lastPreviewRawText = "";
  let _filterUpdateRaf = 0;
  let showAllNba = false;
  let nbaCategoryFilter = "all";
  let stagedPreprocessState = null;
  const openGraveyardIds = new Set();
  const salvageManifestCache = new Map(); // oppId -> { rev, manifest }
  const salvageFetchAttempted = new Map(); // oppId -> rev
  let recyclingOppId = "";
  let latestGraveyardCtx = null;
  let latestGraveyardCallbacks = null;
  let latestGraveyardRev = "__no_rev__";

  function _resolveFreshGraveyardCtx(fallbackCtx, fallbackCallbacks) {
    const cbFresh = fallbackCallbacks && typeof fallbackCallbacks.getFreshCtx === "function"
      ? fallbackCallbacks.getFreshCtx()
      : null;
    if (cbFresh && typeof cbFresh === "object") return cbFresh;
    const hookFresh = root.VentureAppHooks && typeof root.VentureAppHooks === "function"
      ? root.VentureAppHooks()?.buildUiCtx?.()
      : null;
    if (hookFresh && typeof hookFresh === "object") return hookFresh;
    return latestGraveyardCtx || fallbackCtx;
  }

  const OV_AXES_STORAGE_KEY = "aibo_overview_parallel_axes_v1";
  const DEFAULT_OV_AXIS_KEYS = ["market_pull", "personal_edge", "confidence", "capK", "gmPct", "paybackDays"];
  const parallelUiState = {
    activeAxisKeys: null,
    selectedAxisKey: "market_pull",
    brushes: {}, // { [axisKey]: { minVal, maxVal, intent: "more" | "avoid" } }
    focusedOppId: null,
    showAxesPopover: false,
    showRangePicker: false,
    showAllStrands: false,
    nbaMatchChart: false,
    lastCtx: null,
    lastCallbacks: null,
    lastMeta: null, // { axes, catalogByKey, topY, botY, svgW, svgH, matchedSorted, byId }
    keysBound: false,
    dragBound: false
  };

  function _esc(ctx, str) {
    return ctx && typeof ctx.escapeHtml === "function"
      ? ctx.escapeHtml(str)
      : String(str ?? "").replace(/[&<>"']/g, (m) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[m]));
  }

  function _ico(name, size = 13, className = "") {
    return root.AiboIcons && typeof root.AiboIcons.svg === "function"
      ? root.AiboIcons.svg(name, { size, className })
      : "";
  }

  function _notifyToast(msg, tone = "ok") {
    if (typeof root.VentureToast === "function") {
      root.VentureToast(msg, tone);
      return;
    }
    if (typeof document === "undefined") return;
    const host = document.getElementById("aiboToastHost");
    if (!host) return;
    const item = document.createElement("div");
    item.className = `aibo-toast tone-${tone || "ok"}`;
    item.setAttribute("role", "status");
    item.textContent = String(msg || "");
    host.appendChild(item);
    setTimeout(() => {
      try {
        item.remove();
      } catch (_) {}
    }, 3000);
  }

  function _fmtMoney(ctx, usd) {
    if (ctx && typeof ctx.formatCurrency === "function") return ctx.formatCurrency(usd);
    if (ctx && typeof ctx.fmtMoney === "function") return ctx.fmtMoney(usd);
    const sym = (ctx && ctx.currencySymbol) || "$";
    const n = Number(usd || 0);
    return `${sym}${Number.isFinite(n) ? Math.round(n).toLocaleString("en-US") : "0"}`;
  }

  function _formatCurrencyK(ctx, usd) {
    if (ctx && typeof ctx.formatCurrencyK === "function") return ctx.formatCurrencyK(usd);
    const sym = (ctx && ctx.currencySymbol) || "$";
    const n = Number(usd || 0);
    if (Math.abs(n) >= 1000) return `${sym}${(n / 1000).toFixed(1)}k`;
    return `${sym}${Math.round(n)}`;
  }

  function _formatViolationShort(v) {
    if (!v) return "Over Limits";
    switch (v.code) {
      case "CAPITAL_EXCEEDED": return "Over Budget";
      case "HOURS_EXCEEDED": return "Over Hours";
      case "PAYBACK_EXCEEDED": return "Slow Payback";
      case "RUNWAY_EXCEEDED": return "Beyond Runway";
      case "RISK_EXCEEDED": return "High Loss Risk";
      default: return v.label || "Over Limits";
    }
  }

  function _formatViolationDetail(ctx, v) {
    if (!v) return "Exceeds active limits";
    switch (v.code) {
      case "CAPITAL_EXCEEDED":
        return `Over Budget: ${_formatCurrencyK(ctx, v.actual)} > ${_formatCurrencyK(ctx, v.limit)} cap`;
      case "HOURS_EXCEEDED":
        return `Over Hours: ${v.actual}h > ${v.limit}h/wk`;
      case "PAYBACK_EXCEEDED":
        return `Slow Payback: ${v.actual}d > ${v.limit}d`;
      case "RUNWAY_EXCEEDED":
        return `Beyond Runway: ${v.actual}d > ${v.limit}d`;
      case "RISK_EXCEEDED":
        return `High Loss Risk: ${_formatCurrencyK(ctx, v.actual)} > ${_formatCurrencyK(ctx, v.limit)}`;
      default:
        return v.label || "Exceeds active limits";
    }
  }

  function _formatViolations(ctx, violations) {
    return (violations || []).map((v) => _formatViolationDetail(ctx, v)).join(" · ");
  }

  const _PRIOR_BY_CONFIDENCE = {
    Verified: 85,
    Assumed: 50,
    Unknown: 35,
    Contradicted: 20
  };

  function isFilterDirty(selfGraph) {
    if (!filterState.initialized) return false;
    const saved = selfGraph || (root.VentureEngine && root.VentureEngine.getDefaultSelfGraph && root.VentureEngine.getDefaultSelfGraph()) || {};
    return (
      Number(filterState.capitalCeiling) !== Number(saved.capitalCeiling ?? 25000) ||
      Number(filterState.weeklyHoursAvailable) !== Number(saved.weeklyHoursAvailable ?? 20) ||
      Number(filterState.paybackHorizonDays) !== Number(saved.paybackHorizonDays ?? 60) ||
      String(filterState.riskTolerance || "balanced") !== String(saved.riskTolerance || "balanced")
    );
  }

  function _isFilterDirty(ctx) {
    return isFilterDirty(ctx && ctx.state && ctx.state.selfGraph);
  }

  function _syncConstraintSaveButton(ctx) {
    if (typeof document === "undefined") return;
    const btn = document.getElementById("cfbSaveSelfGraphBtn");
    const resetBtn = document.getElementById("cfbResetSelfGraphBtn");
    const dirty = _isFilterDirty(ctx);
    if (btn) {
      btn.textContent = dirty ? "Save *" : "Save";
      btn.classList.toggle("btn-primary", dirty);
      btn.classList.toggle("btn-ghost", !dirty);
      btn.dataset.dirty = dirty ? "1" : "0";
      btn.title = dirty
        ? "Unsaved limit changes — click to save to workspace"
        : "Save current filter limits to My Limits";
    }
    if (resetBtn) {
      resetBtn.hidden = !dirty;
      resetBtn.classList.toggle("hidden", !dirty);
      resetBtn.disabled = !dirty;
    }
  }

  function _updateMobileToggleSummary(ctx, passCntOverride) {
    if (typeof document === "undefined") return;
    const btn = document.getElementById("cfbMobileToggleBtn");
    const shell = document.getElementById("constraintBarShell");
    const bar = document.getElementById("constraintFilterBar");
    if (!btn) return;
    let passCnt = passCntOverride;
    if (passCnt === undefined || passCnt === null) {
      const all = _evalAllOpportunities(ctx).filter((x) => x.status !== "killed");
      passCnt = all.filter((x) => x.constraints.passes).length;
    }
    const capTxt = _formatCurrencyK(ctx, filterState.capitalCeiling || 0);
    const isOpen = Boolean(shell?.classList.contains("is-open") || bar?.classList.contains("is-open"));
    btn.innerHTML = `${_ico("sliders", 13)} Filters (${passCnt} Fit · ${_esc(ctx, capTxt)} · ${filterState.weeklyHoursAvailable}h/wk) ${isOpen ? "&#9652;" : "&#9662;"}`;
    btn.setAttribute("aria-expanded", String(isOpen));
  }

  function _updateOverviewSubtitle(mode) {
    if (typeof document === "undefined") return;
    const subEl = document.getElementById("ovMatrixSubtitle");
    if (!subEl) return;
    subEl.textContent = mode === "cluster2d"
      ? "Market Pull (X) vs Personal Edge (Y) · Bubble size = Confidence · Top-right = Prime Wedge · Click any bubble to inspect."
      : "Higher curves fit stronger · Dashed strands breach active limits · Click any strand for Kill Tree.";
  }

  function _effectiveSg(ctx) {
    const base = (ctx.state && ctx.state.selfGraph) || (root.VentureEngine && root.VentureEngine.getDefaultSelfGraph()) || {
      capitalCeiling: 25000,
      runwayMonths: 12,
      weeklyHoursAvailable: 20,
      paybackHorizonDays: 60,
      riskTolerance: "balanced",
      verifiableSkills: [],
      ownedAssets: [],
      socialAgency: []
    };
    if (!filterState.initialized) {
      filterState.capitalCeiling = Number(base.capitalCeiling ?? 25000);
      filterState.weeklyHoursAvailable = Number(base.weeklyHoursAvailable ?? 20);
      filterState.paybackHorizonDays = Number(base.paybackHorizonDays ?? 60);
      filterState.riskTolerance = String(base.riskTolerance || "balanced");
      filterState.initialized = true;
    }
    return {
      ...base,
      capitalCeiling: filterState.capitalCeiling,
      weeklyHoursAvailable: filterState.weeklyHoursAvailable,
      paybackHorizonDays: filterState.paybackHorizonDays,
      riskTolerance: filterState.riskTolerance
    };
  }

  function syncFilterStateFromSelfGraph(selfGraph) {
    if (!selfGraph || typeof selfGraph !== "object") return;
    filterState.capitalCeiling = Number(selfGraph.capitalCeiling ?? 25000);
    filterState.weeklyHoursAvailable = Number(selfGraph.weeklyHoursAvailable ?? 20);
    filterState.paybackHorizonDays = Number(selfGraph.paybackHorizonDays ?? 60);
    filterState.riskTolerance = String(selfGraph.riskTolerance || "balanced");
    filterState.initialized = true;
  }

  function _oppStatus(c) {
    const raw = String(c?.oppStatus || c?.status || "").trim().toLowerCase();
    if (raw === "exploring" || raw === "validating" || raw === "active" || raw === "killed") return raw;
    if (c?.reviewStatus === "dismissed") return "killed";
    if (c?.reviewStatus === "shortlisted") return "validating";
    return "exploring";
  }

  let _evalOppMemo = { key: "", list: null };

  function _indexEvAndBets(evAtoms, bets) {
    const evByOpp = new Map();
    for (const a of evAtoms || []) {
      if (!a || typeof a !== "object") continue;
      const aIds = Array.isArray(a.opportunityIds) ? a.opportunityIds : (Array.isArray(a.opportunity_ids) ? a.opportunity_ids : []);
      const aPrim = String(a.opportunityId || a.opportunity_id || "");
      const seen = new Set();
      if (aPrim) {
        seen.add(aPrim);
        if (!evByOpp.has(aPrim)) evByOpp.set(aPrim, []);
        evByOpp.get(aPrim).push(a);
      }
      for (const rawOid of aIds) {
        const oid = String(rawOid || "");
        if (oid && !seen.has(oid)) {
          seen.add(oid);
          if (!evByOpp.has(oid)) evByOpp.set(oid, []);
          evByOpp.get(oid).push(a);
        }
      }
    }
    const betsByOpp = new Map();
    for (const b of bets || []) {
      if (!b || typeof b !== "object") continue;
      const oid = String(b.opportunityId || b.opportunity_id || "");
      if (oid) {
        if (!betsByOpp.has(oid)) betsByOpp.set(oid, []);
        betsByOpp.get(oid).push(b);
      }
    }
    return { evByOpp, betsByOpp };
  }

  function _evalAllOpportunities(ctx) {
    const Engine = root.VentureEngine;
    const sg = _effectiveSg(ctx);
    const state = ctx.state || {};
    const cands = state.candidates || [];
    const evAtoms = state.evidenceLedger || [];
    const bets = state.validationBets || [];
    const profile = state.profile || {};
    const buyers = state.buyers || [];
    const exps = state.experiments || [];

    const hasRev = typeof ctx?.stateRevision === "number";
    const memoKey = hasRev
      ? `${ctx.stateRevision}|${cands.length}|${evAtoms.length}|${bets.length}|${sg.capitalCeiling}|${sg.weeklyHoursAvailable}|${sg.paybackHorizonDays}|${sg.riskTolerance}|${(sg.antiGoals || []).length}`
      : "";
    if (hasRev && _evalOppMemo.list && _evalOppMemo.key === memoKey) {
      return _evalOppMemo.list;
    }

    const { evByOpp, betsByOpp } = _indexEvAndBets(evAtoms, bets);
    const list = cands.map((c) => {
      const oid = String(c?.id || "");
      const status = _oppStatus(c);
      const cEval = Engine && Engine.evaluateSelfGraphConstraints
        ? Engine.evaluateSelfGraphConstraints(c, sg, profile)
        : { passes: true, violations: [], metrics: { capitalRequired: 0, weeklyHours: 15, paybackDays: 45, maxUnrecoverableLoss: 0 } };
      const mcda = Engine && Engine.computeOpportunityMcda
        ? Engine.computeOpportunityMcda(c, sg, evAtoms, bets, profile, buyers, exps, {
            linkedAtoms: evByOpp.get(oid) || [],
            linkedBets: betsByOpp.get(oid) || [],
            constraintEval: cEval
          })
        : { personal_edge: 50, market_pull: 50, confidence: 20, effort: 50, quadrant: "PRIME_WEDGE", unresolvedContradictions: 0, highestRiskAtomId: null, evidenceCount: 0 };
      return {
        candidate: c,
        status,
        mcda,
        constraints: cEval
      };
    });
    if (hasRev) {
      _evalOppMemo = { key: memoKey, list };
    }
    return list;
  }

  // ---------- 1. PERSISTENT CONSTRAINT FILTER BAR ----------
  function renderConstraintFilterBar(ctx, callbacks) {
    const host = document.getElementById("constraintFilterBar");
    if (!host) return;
    const Engine = root.VentureEngine;
    const sg = _effectiveSg(ctx);
    const state = ctx.state || {};
    const profile = state.profile || {};
    let activeCnt = 0;
    let passCnt = 0;
    for (const c of state.candidates || []) {
      if (_oppStatus(c) === "killed") continue;
      activeCnt += 1;
      const cEval = Engine && Engine.evaluateSelfGraphConstraints
        ? Engine.evaluateSelfGraphConstraints(c, sg, profile)
        : { passes: true };
      if (cEval.passes) passCnt += 1;
    }
    const failCnt = activeCnt - passCnt;
    const scaleDiv = Number(root.VentureEngine?.getCurrencyConfig?.()?.scaleDivisor || 1000);
    const minStep = Math.max(500, Math.round(scaleDiv / 2));
    const roundUnit = minStep * 10;
    const baseCapMax = Math.max(minStep * 100, Math.ceil(Math.max(Number(sg.capitalCeiling || 25000), Number(filterState.capitalCeiling || 0)) / roundUnit) * roundUnit);
    const capSliderStep = Math.max(minStep, Math.floor((baseCapMax / 100) / minStep) * minStep);
    const baseHrsMax = Math.max(60, Math.min(80, Math.ceil(Number(filterState.weeklyHoursAvailable || 20) / 5) * 5));
    const basePayMax = Math.max(180, Math.ceil(Number(filterState.paybackHorizonDays || 60) / 30) * 30);

    host.innerHTML = `
      <div class="cfb-inner">
        <div class="cfb-brand">
          <span class="cfb-dot ${failCnt > 0 ? "warn" : "ok"}" aria-hidden="true"></span>
          <span class="mono-tag ${passCnt > 0 ? "tag-emerald" : "tag-amber"}">${passCnt} FIT</span>
          ${failCnt > 0 ? `<span class="mono-tag tag-crimson">${failCnt} ${filterState.violationMode === "hide" ? "HIDDEN" : "DIMMED"}</span>` : ""}
        </div>

        <div class="cfb-slider" title="Maximum upfront capital allocation (click number to type exact amount)">
          <label for="cfbCapRange">Budget</label>
          <button type="button" class="cfb-val-pill mono" id="cfbCapVal" data-cfb-pill="cap" title="Click to enter exact budget (e.g. $5,000)">${_esc(ctx, ctx.formatCurrency(filterState.capitalCeiling))}</button>
          <input type="range" id="cfbCapRange" min="0" max="${baseCapMax}" step="${capSliderStep}" value="${filterState.capitalCeiling}" />
        </div>

        <div class="cfb-slider" title="Maximum weekly solo hours available (click number to type exact hours)">
          <label for="cfbHrsRange">Hours</label>
          <button type="button" class="cfb-val-pill mono" id="cfbHrsVal" data-cfb-pill="hrs" title="Click to enter exact hours (e.g. 18h)">${filterState.weeklyHoursAvailable}h/wk</button>
          <input type="range" id="cfbHrsRange" min="5" max="${baseHrsMax}" step="1" value="${filterState.weeklyHoursAvailable}" />
        </div>

        <div class="cfb-slider" title="Maximum payback horizon in days (click number to type exact days)">
          <label for="cfbPayRange">Payback</label>
          <button type="button" class="cfb-val-pill mono" id="cfbPayVal" data-cfb-pill="pay" title="Click to enter exact payback days (e.g. 45d)">${filterState.paybackHorizonDays}d</button>
          <input type="range" id="cfbPayRange" min="15" max="${basePayMax}" step="5" value="${filterState.paybackHorizonDays}" />
        </div>

        <label class="cfb-select">
          <span>Risk</span>
          <select id="cfbRiskSelect" aria-label="Risk Tolerance">
            <option value="conservative" ${filterState.riskTolerance === "conservative" ? "selected" : ""}>Conservative</option>
            <option value="balanced" ${filterState.riskTolerance === "balanced" ? "selected" : ""}>Balanced</option>
            <option value="aggressive" ${filterState.riskTolerance === "aggressive" ? "selected" : ""}>Aggressive</option>
          </select>
        </label>

        <div class="cfb-actions">
          <button type="button" class="btn btn-sm ${filterState.violationMode === "dim" ? "btn-primary" : "btn-ghost"}" id="cfbToggleModeBtn" title="Toggle between dimming or hiding ideas that exceed your limits">
            ${filterState.violationMode === "dim" ? "Dim" : "Hide"}
          </button>
          <button type="button" class="btn btn-sm btn-ghost hidden" id="cfbResetSelfGraphBtn" hidden disabled title="Discard unsaved slider changes and revert to saved limits">Reset</button>
          <button type="button" class="btn btn-sm btn-ghost" id="cfbSaveSelfGraphBtn" title="Save current filter limits to My Limits">Save</button>
          <button type="button" class="btn btn-sm btn-ghost" id="cfbOpenSelfGraphBtn" title="Edit skills, owned assets, and network leverage">${_ico("sliders", 13)} Limits</button>
        </div>
      </div>
    `;

    _syncConstraintSaveButton(ctx);
    _updateMobileToggleSummary(ctx, passCnt);

    const mobileToggleBtn = document.getElementById("cfbMobileToggleBtn");
    if (mobileToggleBtn) {
      mobileToggleBtn.onclick = () => {
        const shell = document.getElementById("constraintBarShell");
        const nextOpen = !(shell?.classList.contains("is-open") || host.classList.contains("is-open"));
        if (shell) shell.classList.toggle("is-open", nextOpen);
        host.classList.toggle("is-open", nextOpen);
        _updateMobileToggleSummary(ctx);
      };
    }

    const triggerImmediateUpdate = () => {
      _syncConstraintSaveButton(ctx);
      if (callbacks && typeof callbacks.onFilterChange === "function") {
        callbacks.onFilterChange();
      }
      _syncConstraintSaveButton(ctx);
      _updateMobileToggleSummary(ctx);
    };

    const scheduleLiveUpdate = () => {
      _syncConstraintSaveButton(ctx);
      _updateMobileToggleSummary(ctx);
      if (_filterUpdateRaf) return;
      const raf = typeof requestAnimationFrame === "function" ? requestAnimationFrame : (fn) => setTimeout(fn, 16);
      _filterUpdateRaf = raf(() => {
        _filterUpdateRaf = 0;
        triggerImmediateUpdate();
      });
    };

    const capEl = document.getElementById("cfbCapRange");
    const hrsEl = document.getElementById("cfbHrsRange");
    const payEl = document.getElementById("cfbPayRange");
    const riskEl = document.getElementById("cfbRiskSelect");

    const bindEditablePill = (pillId, kind) => {
      const attach = (pill) => {
        if (!pill) return;
        pill.onclick = (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          const toDisp = (v) => (ctx && typeof ctx.toDisplayMoney === "function" ? Math.round(ctx.toDisplayMoney(v)) : v);
          const fromDisp = (v) => (ctx && typeof ctx.fromDisplayMoney === "function" ? Math.round(ctx.fromDisplayMoney(v)) : Math.round(v));
          const curVal = kind === "cap"
            ? toDisp(filterState.capitalCeiling)
            : kind === "hrs"
            ? filterState.weeklyHoursAvailable
            : filterState.paybackHorizonDays;
          const inp = document.createElement("input");
          inp.type = "text";
          inp.inputMode = "decimal";
          inp.className = "cfb-inline-num-input mono";
          inp.value = String(curVal);
          inp.setAttribute("aria-label", kind === "cap" ? `Exact budget amount (${(ctx && ctx.currencyCode) || "USD"})` : kind === "hrs" ? "Exact weekly hours" : "Exact payback days");
          pill.replaceWith(inp);
          inp.focus();
          inp.select();

          let done = false;
          const restorePill = () => {
            const nextPill = document.createElement("button");
            nextPill.type = "button";
            nextPill.className = "cfb-val-pill mono";
            nextPill.id = pillId;
            nextPill.dataset.cfbPill = kind;
            nextPill.title = pill.title;
            nextPill.textContent = kind === "cap"
              ? ctx.formatCurrency(filterState.capitalCeiling)
              : kind === "hrs"
              ? `${filterState.weeklyHoursAvailable}h/wk`
              : `${filterState.paybackHorizonDays}d`;
            if (inp.parentNode) inp.replaceWith(nextPill);
            attach(nextPill);
            return nextPill;
          };

          const commit = () => {
            if (done) return;
            done = true;
            const cleaned = String(inp.value || "").replace(/[^0-9.-]/g, "").trim();
            const parsed = cleaned === "" ? NaN : Number(cleaned);
            if (Number.isFinite(parsed)) {
              if (kind === "cap" && parsed >= 0) {
                filterState.capitalCeiling = Math.max(0, fromDisp(parsed));
                if (capEl) {
                  if (filterState.capitalCeiling > Number(capEl.max)) {
                    capEl.max = String(Math.ceil(filterState.capitalCeiling / 5000) * 5000);
                  }
                  capEl.value = String(filterState.capitalCeiling);
                }
              } else if (kind === "hrs" && parsed >= 1) {
                filterState.weeklyHoursAvailable = Math.max(1, Math.min(80, Math.round(parsed)));
                if (hrsEl) {
                  if (filterState.weeklyHoursAvailable > Number(hrsEl.max)) {
                    hrsEl.max = String(filterState.weeklyHoursAvailable);
                  }
                  hrsEl.value = String(filterState.weeklyHoursAvailable);
                }
              } else if (kind === "pay" && parsed >= 1) {
                filterState.paybackHorizonDays = Math.max(1, Math.round(parsed));
                if (payEl) {
                  if (filterState.paybackHorizonDays > Number(payEl.max)) {
                    payEl.max = String(Math.ceil(filterState.paybackHorizonDays / 30) * 30);
                  }
                  payEl.value = String(filterState.paybackHorizonDays);
                }
              }
            }
            restorePill();
            triggerImmediateUpdate();
          };

          inp.addEventListener("keydown", (e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              if (e.isComposing || e.keyCode === 229) return;
              commit();
            } else if (e.key === "Escape") {
              e.preventDefault();
              done = true;
              restorePill();
            }
          });
          inp.addEventListener("blur", commit);
        };
      };
      attach(document.getElementById(pillId));
    };

    bindEditablePill("cfbCapVal", "cap");
    bindEditablePill("cfbHrsVal", "hrs");
    bindEditablePill("cfbPayVal", "pay");

    capEl?.addEventListener("input", (e) => {
      filterState.capitalCeiling = Number(e.target.value);
      const lbl = document.getElementById("cfbCapVal");
      if (lbl) lbl.textContent = ctx.formatCurrency(filterState.capitalCeiling);
      scheduleLiveUpdate();
    });
    hrsEl?.addEventListener("input", (e) => {
      filterState.weeklyHoursAvailable = Number(e.target.value);
      const lbl = document.getElementById("cfbHrsVal");
      if (lbl) lbl.textContent = `${filterState.weeklyHoursAvailable}h/wk`;
      scheduleLiveUpdate();
    });
    payEl?.addEventListener("input", (e) => {
      filterState.paybackHorizonDays = Number(e.target.value);
      const lbl = document.getElementById("cfbPayVal");
      if (lbl) lbl.textContent = `${filterState.paybackHorizonDays}d`;
      scheduleLiveUpdate();
    });
    riskEl?.addEventListener("change", (e) => {
      filterState.riskTolerance = e.target.value;
      triggerImmediateUpdate();
    });
    document.getElementById("cfbToggleModeBtn")?.addEventListener("click", () => {
      filterState.violationMode = filterState.violationMode === "dim" ? "hide" : "dim";
      renderConstraintFilterBar(ctx, callbacks);
      triggerImmediateUpdate();
    });
    document.getElementById("cfbResetSelfGraphBtn")?.addEventListener("click", () => {
      const saved = (ctx && ctx.state && ctx.state.selfGraph) || (root.VentureEngine && root.VentureEngine.getDefaultSelfGraph && root.VentureEngine.getDefaultSelfGraph());
      if (saved) syncFilterStateFromSelfGraph(saved);
      renderConstraintFilterBar(ctx, callbacks);
      triggerImmediateUpdate();
      if (!callbacks?.handlesToasts) _notifyToast("Reverted limits to last saved workspace state", "info");
    });
    document.getElementById("cfbSaveSelfGraphBtn")?.addEventListener("click", async () => {
      if (callbacks && typeof callbacks.onSaveSelfGraph === "function") {
        await callbacks.onSaveSelfGraph({
          ...(ctx.state.selfGraph || {}),
          capitalCeiling: filterState.capitalCeiling,
          weeklyHoursAvailable: filterState.weeklyHoursAvailable,
          paybackHorizonDays: filterState.paybackHorizonDays,
          riskTolerance: filterState.riskTolerance
        });
        _syncConstraintSaveButton(ctx);
        _updateMobileToggleSummary(ctx);
        if (!callbacks?.handlesToasts) _notifyToast("Saved limits to workspace", "ok");
      }
    });
    document.getElementById("cfbOpenSelfGraphBtn")?.addEventListener("click", () => {
      openSelfGraphModal(ctx, callbacks);
    });
  }

  // ---------- 2. 2x2 OPPORTUNITY RADAR ----------
  const radarAxisState = {
    xKey: "market_pull",
    yKey: "personal_edge",
    colorKey: "quadrant"
  };

  function _getRadarAxisDefs() {
    return [
      {
        key: "market_pull",
        label: "Market Pull",
        axisTitle: "MARKET PULL (0–100)",
        get: (item) => Number(item.mcda.market_pull ?? 50),
        fmt: (v) => `${Math.round(v)}`
      },
      {
        key: "personal_edge",
        label: "Personal Edge",
        axisTitle: "PERSONAL EDGE (0–100)",
        get: (item) => Number(item.mcda.personal_edge ?? 50),
        fmt: (v) => `${Math.round(v)}`
      },
      {
        key: "confidence",
        label: "Evidence Conf",
        axisTitle: "EVIDENCE CONFIDENCE (0–100%)",
        get: (item) => Number(item.mcda.confidence ?? 25),
        fmt: (v) => `${Math.round(v)}%`
      },
      {
        key: "interest_fit",
        label: "Interest Fit",
        axisTitle: "INTEREST FIT (0–100)",
        get: (item) => Number(item.mcda.interest_fit ?? 50),
        fmt: (v) => `${Math.round(v)}`
      },
      {
        key: "capital_efficiency",
        label: "Capital Safety",
        axisTitle: "CAPITAL SAFETY (100 = LOWEST RISK)",
        get: (item) => {
          const cap = Math.max(1000, Number(filterState.capitalCeiling || 12000));
          const req = Math.max(0, Number(item.constraints?.metrics?.capitalRequired ?? 0));
          return Math.max(0, Math.min(100, Math.round((1 - req / (cap * 1.5)) * 100)));
        },
        fmt: (v) => `${Math.round(v)}`
      },
      {
        key: "speed",
        label: "Speed to Cash",
        axisTitle: "SPEED TO CASH (100 = FASTEST)",
        get: (item) => {
          const pb = Math.max(1, Number(item.constraints?.metrics?.paybackDays ?? 60));
          return Math.max(0, Math.min(100, Math.round((1 - Math.min(pb, 180) / 180) * 100)));
        },
        fmt: (v) => `${Math.round(v)}`
      }
    ];
  }

  function renderOpportunityRadar(ctx, callbacks) {
    const container = document.getElementById("matrixContainer");
    if (!container) return;

    _updateOverviewSubtitle("cluster2d");

    const allWithKilled = _evalAllOpportunities(ctx);
    const all = allWithKilled.filter((x) => x.status !== "killed");
    const visible = filterState.violationMode === "hide" ? all.filter((x) => x.constraints.passes) : all;

    const countTag = document.getElementById("ovMatrixCountTag");
    if (countTag) countTag.textContent = `(${visible.length} active)`;

    const axisDefs = _getRadarAxisDefs();
    const xDef = axisDefs.find((d) => d.key === radarAxisState.xKey) || axisDefs[0];
    const yDef = axisDefs.find((d) => d.key === radarAxisState.yKey) || axisDefs[1];
    const isDefaultAxes = xDef.key === "market_pull" && yDef.key === "personal_edge";

    const W = 680;
    const H = 376;
    const padL = 62;
    const padR = 26;
    const padT = 28;
    const padB = 50;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;
    const midX = padL + plotW * 0.5;
    const midY = padT + plotH * 0.5;

    const gridTicks = [0, 25, 50, 75, 100];
    const xTicksSvg = gridTicks.map((v) => {
      const px = padL + (v / 100) * plotW;
      return `
        <line x1="${px}" y1="${padT}" x2="${px}" y2="${padT + plotH}" stroke="${v === 50 ? "var(--border-strong)" : "var(--chart-grid)"}" stroke-width="${v === 50 ? 1.4 : 1}" ${v === 50 ? 'stroke-dasharray="4 3"' : ""} />
        <text x="${px}" y="${padT + plotH + 16}" text-anchor="middle" class="chart-axis-text">${v}</text>`;
    }).join("");

    const yTicksSvg = gridTicks.map((v) => {
      const py = padT + plotH - (v / 100) * plotH;
      return `
        <line x1="${padL}" y1="${py}" x2="${padL + plotW}" y2="${py}" stroke="${v === 50 ? "var(--border-strong)" : "var(--chart-grid)"}" stroke-width="${v === 50 ? 1.4 : 1}" ${v === 50 ? 'stroke-dasharray="4 3"' : ""} />
        <text x="${padL - 8}" y="${py + 3}" text-anchor="end" class="chart-axis-text">${v}</text>`;
    }).join("");

    const nodes = visible.map((item) => {
      const xRaw = xDef.get(item);
      const yRaw = yDef.get(item);
      const xv = Math.max(3, Math.min(97, xRaw));
      const yv = Math.max(3, Math.min(97, yRaw));
      const conf = item.mcda.confidence;
      const px = padL + (xv / 100) * plotW;
      const py = padT + plotH - (yv / 100) * plotH;
      const r = 7 + (conf / 100) * 13; // 7px..20px
      const baseOp = 0.38 + (conf / 100) * 0.54;
      const dimmed = !item.constraints.passes;
      return {
        item,
        xRaw,
        yRaw,
        px,
        py,
        r,
        opacity: dimmed ? 0.20 : baseOp,
        dimmed
      };
    });

    // Light anti-overlap repulsion
    for (let it = 0; it < 12; it++) {
      for (let i = 0; i < nodes.length; i++) {
        for (let j = i + 1; j < nodes.length; j++) {
          const a = nodes[i];
          const b = nodes[j];
          const dx = b.px - a.px;
          const dy = b.py - a.py;
          const dist = Math.hypot(dx, dy);
          const minD = a.r + b.r + 4;
          if (dist < minD) {
            const ang = dist > 0.01 ? Math.atan2(dy, dx) : ((i * 2.1) % (Math.PI * 2));
            const push = (minD - dist) * 0.4;
            a.px = Math.max(padL + a.r, Math.min(padL + plotW - a.r, a.px - Math.cos(ang) * push));
            a.py = Math.max(padT + a.r, Math.min(padT + plotH - a.r, a.py - Math.sin(ang) * push));
            b.px = Math.max(padL + b.r, Math.min(padL + plotW - b.r, b.px + Math.cos(ang) * push));
            b.py = Math.max(padT + b.r, Math.min(padT + plotH - b.r, b.py + Math.sin(ang) * push));
          }
        }
      }
    }

    const hoverBar = document.getElementById("ovMatrixHoverBar");
    if (hoverBar) {
      hoverBar.textContent = `HOVER ANY BUBBLE TO INSPECT ${xDef.label.toUpperCase()} × ${yDef.label.toUpperCase()} · CLICK TO OPEN KILL TREE`;
    }

    // Greedy 2D candidate placement + collision suppression (zero label/watermark overlaps at 20+ ideas)
    const watermarkBoxes = [
      { x1: padL + 4, y1: padT - 20, x2: padL + 184, y2: padT + 4 },
      { x1: padL + plotW - 194, y1: padT - 20, x2: padL + plotW - 4, y2: padT + 4 },
      { x1: padL + 4, y1: padT + plotH - 24, x2: padL + 156, y2: padT + plotH },
      { x1: padL + plotW - 190, y1: padT + plotH - 24, x2: padL + plotW - 4, y2: padT + plotH }
    ];
    const minPlotX = padL + 4;
    const maxPlotX = padL + plotW - 4;
    const minPlotY = padT + 8;
    const maxPlotY = padT + plotH - 6;

    const getLblBox = (lx, ly, anchor, boxW) => {
      const x1 = anchor === "end" ? lx - boxW : anchor === "middle" ? lx - boxW * 0.5 : lx;
      const x2 = x1 + boxW;
      const y1 = ly - 10;
      const y2 = ly + 3;
      return { x1, y1, x2, y2 };
    };
    const boxesOverlap = (a, b, pad = 3) =>
      a.x1 < b.x2 + pad && a.x2 + pad > b.x1 && a.y1 < b.y2 + pad && a.y2 + pad > b.y1;
    const boxHitsCircle = (box, cx, cy, cr) => {
      const nx = Math.max(box.x1, Math.min(box.x2, cx));
      const ny = Math.max(box.y1, Math.min(box.y2, cy));
      return Math.hypot(cx - nx, cy - ny) < cr + 2;
    };

    const sortedNodes = nodes.toSorted((a, b) => {
      const af = a.item.candidate.id === parallelUiState.focusedOppId ? 1 : 0;
      const bf = b.item.candidate.id === parallelUiState.focusedOppId ? 1 : 0;
      if (af !== bf) return bf - af;
      if (a.dimmed !== b.dimmed) return a.dimmed ? 1 : -1;
      const sa = Number(a.item.mcda.market_pull || 0) + Number(a.item.mcda.personal_edge || 0) + Number(a.item.mcda.confidence || 0) * 0.5;
      const sb = Number(b.item.mcda.market_pull || 0) + Number(b.item.mcda.personal_edge || 0) + Number(b.item.mcda.confidence || 0) * 0.5;
      return sb - sa;
    });

    const placedBoxes = [];
    const placedByNode = new Map();
    const dySteps = [3.5, -10, 16, -22, 28, -34, 40];
    for (const n of sortedNodes) {
      const c = n.item.candidate;
      const shortName = String(c.name || c.title || c.id).slice(0, 18) + (String(c.name || "").length > 18 ? "…" : "");
      const boxW = Math.max(48, shortName.length * 6.4 + 4);
      const candidates = [];
      // Preferred side first
      const preferLeft = n.px > padL + plotW * 0.62;
      const sideOrder = preferLeft ? ["end", "start", "middle"] : ["start", "end", "middle"];
      candidates.push({ lx: n.px, ly: n.py - n.r - 6, anchor: "middle", prio: 1 });
      candidates.push({ lx: n.px, ly: n.py + n.r + 13, anchor: "middle", prio: 2 });
      for (const dy of dySteps) {
        for (const anchor of sideOrder) {
          const lx = anchor === "start" ? n.px + n.r + 6 : anchor === "end" ? n.px - n.r - 6 : n.px;
          candidates.push({ lx, ly: n.py + dy, anchor, prio: Math.abs(dy - 3.5) * 0.2 });
        }
      }
      // Wider horizontal reach fallback
      for (const dy of [-16, 20, -30, 34]) {
        candidates.push({ lx: n.px + n.r + 18, ly: n.py + dy, anchor: "start", prio: 12 });
        candidates.push({ lx: n.px - n.r - 18, ly: n.py + dy, anchor: "end", prio: 12 });
      }

      const tryScore = (cand) => {
        const box = getLblBox(cand.lx, cand.ly, cand.anchor, boxW);
        if (box.x1 < minPlotX || box.x2 > maxPlotX || box.y1 < minPlotY || box.y2 > maxPlotY) return null;
        if (watermarkBoxes.some((wb) => boxesOverlap(box, wb, 2))) return null;
        if (placedBoxes.some((pb) => boxesOverlap(box, pb, 3))) return null;
        let circleHits = 0;
        for (const other of nodes) {
          if (boxHitsCircle(box, other.px, other.py, other.r)) {
            circleHits += other === n ? 50 : 12;
          }
        }
        const cx = (box.x1 + box.x2) * 0.5;
        const cy = (box.y1 + box.y2) * 0.5;
        const dist = Math.hypot(cx - n.px, cy - n.py);
        return { ...cand, box, score: circleHits + dist * 0.35 + (cand.prio || 0) };
      };

      let best = null;
      for (const cand of candidates) {
        const res = tryScore(cand);
        if (res && (!best || res.score < best.score)) best = res;
      }

      // Plot-wide grid fallback so clustered 20-idea corners fan out into open whitespace cleanly
      if (!best) {
        for (let gy = minPlotY + 10; gy <= maxPlotY - 4; gy += 14) {
          for (let gx = minPlotX; gx <= maxPlotX - boxW; gx += 32) {
            const res = tryScore({ lx: gx, ly: gy, anchor: "start", prio: 25 });
            if (res && (!best || res.score < best.score)) best = res;
          }
        }
      }

      if (best) {
        placedBoxes.push(best.box);
        const cx = (best.box.x1 + best.box.x2) * 0.5;
        const cy = (best.box.y1 + best.box.y2) * 0.5;
        const dist = Math.hypot(cx - n.px, cy - n.py);
        placedByNode.set(c.id, {
          visible: true,
          shortName,
          lx: best.lx,
          ly: best.ly,
          anchor: best.anchor,
          needsLeader: dist > n.r + 32,
          box: best.box
        });
      } else {
        placedByNode.set(c.id, { visible: false, shortName, lx: n.px, ly: n.py, anchor: "start", needsLeader: false });
      }
    }

    const lblState = nodes.map((n) => {
      const c = n.item.candidate;
      const placed = placedByNode.get(c.id);
      return { n, ...placed };
    });

    const nodesSvg = lblState.map((lb) => {
      const n = lb.n;
      const it = n.item;
      const c = it.candidate;
      const hasConflict = it.mcda.unresolvedContradictions > 0;
      const fill = radarAxisState.colorKey === "limits"
        ? (it.constraints.passes ? "var(--emerald)" : "var(--crimson)")
        : radarAxisState.colorKey === "confidence"
        ? (it.mcda.confidence >= 65 ? "var(--emerald)" : it.mcda.confidence >= 40 ? "var(--cyan)" : "var(--amber)")
        : n.dimmed
        ? "var(--muted)"
        : hasConflict
        ? "var(--crimson)"
        : it.mcda.quadrant === "PRIME_WEDGE"
        ? "var(--emerald)"
        : it.mcda.quadrant === "UNFAIR_EDGE"
        ? "var(--cyan)"
        : it.mcda.quadrant === "MARKET_TRAP"
        ? "var(--amber)"
        : "var(--muted)";
      const breachTxt = !it.constraints.passes ? ` · Breaches: ${_formatViolations(ctx, it.constraints.violations)}` : "";
      const leaderEl = lb.visible && lb.needsLeader && lb.box
        ? `<line x1="${n.px.toFixed(1)}" y1="${n.py.toFixed(1)}" x2="${Math.max(lb.box.x1, Math.min(lb.box.x2, n.px)).toFixed(1)}" y2="${((lb.box.y1 + lb.box.y2) * 0.5).toFixed(1)}" stroke="var(--border-strong)" stroke-width="0.9" stroke-dasharray="2 2" opacity="0.65" />`
        : "";

      return `
        <g class="radar-node ${n.dimmed ? "is-dimmed" : ""} ${hasConflict ? "has-conflict" : ""}" tabindex="0" role="button" data-radar-id="${_esc(ctx, c.id)}" aria-label="${_esc(ctx, c.name)}">
          <title>${_esc(ctx, c.name)} (${_esc(ctx, it.status.toUpperCase())}) · Pull ${it.mcda.market_pull} · Edge ${it.mcda.personal_edge} · Confidence ${it.mcda.confidence}%${_esc(ctx, breachTxt)}</title>
          ${leaderEl}
          ${hasConflict ? `<circle cx="${n.px.toFixed(1)}" cy="${n.py.toFixed(1)}" r="${(n.r + 4.5).toFixed(1)}" fill="none" stroke="var(--crimson)" stroke-width="1.6" stroke-dasharray="3 2" />` : ""}
          ${n.dimmed ? `<circle cx="${n.px.toFixed(1)}" cy="${n.py.toFixed(1)}" r="${(n.r + 3).toFixed(1)}" fill="none" stroke="var(--muted)" stroke-width="1" stroke-dasharray="2 2" opacity="0.55" />` : ""}
          <circle cx="${n.px.toFixed(1)}" cy="${n.py.toFixed(1)}" r="${n.r.toFixed(1)}" fill="${fill}" fill-opacity="${n.opacity.toFixed(2)}" stroke="${hasConflict ? "var(--crimson)" : "var(--chart-node-stroke)"}" stroke-width="1.4" />
          ${lb.visible ? `<text x="${lb.lx.toFixed(1)}" y="${lb.ly.toFixed(1)}" text-anchor="${lb.anchor}" paint-order="stroke" stroke="var(--chart-halo)" stroke-width="3.5" stroke-linejoin="round" class="matrix-dot-label" opacity="${n.dimmed ? "0.45" : "0.95"}">${_esc(ctx, lb.shortName)}</text>` : ""}
        </g>`;
    }).join("");

    const emptyNotice = nodes.length === 0
      ? `<text x="${midX}" y="${midY}" text-anchor="middle" class="radar-quad-label" fill="var(--muted)">NO ACTIVE IDEAS IN CURRENT LIMIT WINDOW</text>`
      : "";

    const axisOptsHtml = (selKey) => axisDefs
      .map((d) => `<option value="${_esc(ctx, d.key)}" ${d.key === selKey ? "selected" : ""}>${_esc(ctx, d.label)}</option>`)
      .join("");
    const radarAxisBarHtml = `
      <div class="radar-axis-bar" role="group" aria-label="2D Cluster Axis Controls">
        <label class="kg-ctrl-select"><span>X</span><select id="ovRadarXSel" aria-label="2D X axis">${axisOptsHtml(xDef.key)}</select></label>
        <label class="kg-ctrl-select"><span>Y</span><select id="ovRadarYSel" aria-label="2D Y axis">${axisOptsHtml(yDef.key)}</select></label>
        <label class="kg-ctrl-select"><span>Color</span>
          <select id="ovRadarColorSel" aria-label="2D bubble color mode">
            <option value="quadrant" ${radarAxisState.colorKey === "quadrant" ? "selected" : ""}>Quadrant</option>
            <option value="confidence" ${radarAxisState.colorKey === "confidence" ? "selected" : ""}>Evidence</option>
            <option value="limits" ${radarAxisState.colorKey === "limits" ? "selected" : ""}>Limit Fit</option>
          </select>
        </label>
      </div>
    `;

    const quadLabelsSvg = isDefaultAxes
      ? `
        <text x="${padL + 10}" y="${padT - 8}" class="radar-quad-label" fill="var(--cyan)">UNFAIR EDGE · TEST PULL</text>
        <text x="${padL + plotW - 10}" y="${padT - 8}" text-anchor="end" class="radar-quad-label" fill="var(--emerald)">PRIME WEDGE · VALIDATE NOW</text>
        <text x="${padL + 10}" y="${padT + plotH - 10}" class="radar-quad-label" fill="var(--muted)">ELIMINATE / DEFER</text>
        <text x="${padL + plotW - 10}" y="${padT + plotH - 10}" text-anchor="end" class="radar-quad-label" fill="var(--amber)">MARKET TRAP · BUILD EDGE</text>
      `
      : `
        <text x="${padL + plotW - 10}" y="${padT - 8}" text-anchor="end" class="radar-quad-label" fill="var(--emerald)">HIGH ${_esc(ctx, xDef.label.toUpperCase())} × HIGH ${_esc(ctx, yDef.label.toUpperCase())}</text>
      `;

    container.innerHTML = `
      ${radarAxisBarHtml}
      <svg class="matrix-svg ov-radar-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="2D Cluster View: ${_esc(ctx, xDef.label)} vs ${_esc(ctx, yDef.label)} sized by Confidence">
        <rect x="${midX}" y="${padT}" width="${plotW * 0.5}" height="${plotH * 0.5}" fill="var(--emerald-soft)" opacity="0.45" />
        <rect x="${padL}" y="${padT}" width="${plotW * 0.5}" height="${plotH * 0.5}" fill="var(--cyan-soft)" opacity="0.28" />
        <rect x="${midX}" y="${midY}" width="${plotW * 0.5}" height="${plotH * 0.5}" fill="var(--amber-soft)" opacity="0.26" />
        <rect x="${padL}" y="${midY}" width="${plotW * 0.5}" height="${plotH * 0.5}" fill="transparent" />

        ${xTicksSvg}
        ${yTicksSvg}
        <rect x="${padL}" y="${padT}" width="${plotW}" height="${plotH}" fill="none" stroke="var(--border-strong)" stroke-width="1.2" />

        ${quadLabelsSvg}

        <text x="${midX}" y="${H - 10}" text-anchor="middle" class="radar-axis-title">${_esc(ctx, xDef.axisTitle)} &rarr;</text>
        <text x="18" y="${midY}" text-anchor="middle" transform="rotate(-90 18 ${midY})" class="radar-axis-title">${_esc(ctx, yDef.axisTitle)} &rarr;</text>

        ${emptyNotice}
        ${nodesSvg}
      </svg>
    `;

    document.getElementById("ovRadarXSel")?.addEventListener("change", (e) => {
      radarAxisState.xKey = e.target.value;
      renderOpportunityRadar(ctx, callbacks);
    });
    document.getElementById("ovRadarYSel")?.addEventListener("change", (e) => {
      radarAxisState.yKey = e.target.value;
      renderOpportunityRadar(ctx, callbacks);
    });
    document.getElementById("ovRadarColorSel")?.addEventListener("change", (e) => {
      radarAxisState.colorKey = e.target.value;
      renderOpportunityRadar(ctx, callbacks);
    });

    const byId = new Map(nodes.map((n) => [n.item.candidate.id, n.item]));
    container.querySelectorAll("[data-radar-id]").forEach((el) => {
      const oid = el.dataset.radarId;
      el.addEventListener("mouseenter", () => {
        const it = byId.get(oid);
        if (!it || !hoverBar) return;
        const violTxt = it.constraints.passes
          ? `<span style="color:var(--emerald)">FITS LIMITS</span>`
          : `<span style="color:var(--crimson)">${_esc(ctx, _formatViolations(ctx, it.constraints.violations))}</span>`;
        hoverBar.innerHTML = `
          <span><strong style="color:var(--ink)">${_esc(ctx, it.candidate.name)}</strong> · ${_esc(ctx, it.status.toUpperCase())}</span>
          <span style="color:var(--cyan)">PULL ${it.mcda.market_pull} · EDGE ${it.mcda.personal_edge} · CONF ${it.mcda.confidence}% · EFFORT ${it.mcda.effort} · ${violTxt}</span>
        `;
      });
      el.addEventListener("click", () => openOpportunityDrawer(ctx, oid, callbacks));
      el.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          openOpportunityDrawer(ctx, oid, callbacks);
        }
      });
    });
  }

  // ---------- 2B. OVERVIEW CONFIGURABLE N-DIMENSIONAL PARALLEL AXES ----------
  function _getOverviewAxisPresets() {
    return [
      { id: "decision_fit", label: "Decision Fit 6D", keys: ["market_pull", "personal_edge", "confidence", "capK", "gmPct", "paybackDays"] },
      { id: "unit_econ_moat", label: "Unit Econ & Moat 6D", keys: ["rawScore", "gmPct", "paybackDays", "capK", "moat", "annualSurplusK"] },
      { id: "founder", label: "Founder Fit 6D", keys: ["interest_fit", "personal_edge", "weeklyHours", "capK", "paybackDays", "confidence"] },
      { id: "core8", label: "Core 8D", keys: ["market_pull", "personal_edge", "interest_fit", "confidence", "gmPct", "capK", "paybackDays", "weeklyHours"] }
    ];
  }

  function _buildOverviewAxisCatalog(items, ctxOrSym) {
    const ctxObj = ctxOrSym && typeof ctxOrSym === "object" ? ctxOrSym : null;
    const sym = ctxObj ? (ctxObj.currencySymbol || "$") : String(ctxOrSym || "$");
    const fmtCompactUsd = (usd) => _formatCurrencyK(ctxObj || { currencySymbol: sym }, usd);
    const maxCapK = Math.max(25, Math.ceil(Math.max(filterState.capitalCeiling / 1000, ...items.map((x) => x.capK)) / 5) * 5);
    const maxPayD = Math.max(120, Math.ceil(Math.max(filterState.paybackHorizonDays, ...items.map((x) => x.paybackDays)) / 30) * 30);
    const maxHrs = Math.max(30, Math.ceil(Math.max(filterState.weeklyHoursAvailable, ...items.map((x) => x.weeklyHours)) / 5) * 5);
    const minSur = Math.min(-10, Math.floor(Math.min(0, ...items.map((x) => x.annualSurplusK)) / 10) * 10);
    const maxSur = Math.max(200, Math.ceil(Math.max(100, ...items.map((x) => x.annualSurplusK)) / 50) * 50);

    return [
      { key: "market_pull", label: "MARKET PULL", unit: "0–100", min: 0, max: 100, step: 1, invert: false, fmt: (v) => `${Math.round(v)}`, get: (x) => Number(x.mcda.market_pull || 0) },
      { key: "personal_edge", label: "PERS. EDGE", unit: "0–100", min: 0, max: 100, step: 1, invert: false, fmt: (v) => `${Math.round(v)}`, get: (x) => Number(x.mcda.personal_edge || 0) },
      { key: "confidence", label: "CONFIDENCE", unit: "%", min: 0, max: 100, step: 1, invert: false, fmt: (v) => `${Math.round(v)}%`, get: (x) => Number(x.mcda.confidence || 0) },
      { key: "gmPct", label: "GROSS MRG", unit: "%", min: 0, max: 100, step: 1, invert: false, fmt: (v) => `${Math.round(v)}%`, get: (x) => Number(x.gmPct || 0) },
      { key: "capK", label: "RISK CAP", unit: `${sym} ↓`, min: 0, max: maxCapK, step: 0.5, invert: true, fmt: (v) => fmtCompactUsd(Number(v) * 1000), get: (x) => Number(x.capK || 0) },
      { key: "paybackDays", label: "PAYBACK", unit: "days ↓", min: 0, max: maxPayD, step: 1, invert: true, fmt: (v) => `${Math.round(v)}d`, get: (x) => Number(x.paybackDays || 0) },
      { key: "interest_fit", label: "INTEREST FIT", unit: "%", min: 0, max: 100, step: 1, invert: false, fmt: (v) => `${Math.round(v)}%`, get: (x) => Number(x.mcda.interest_fit ?? 50) },
      { key: "weeklyHours", label: "WEEKLY HRS", unit: "h/wk ↓", min: 0, max: maxHrs, step: 1, invert: true, fmt: (v) => `${Number(v).toFixed(0)}h`, get: (x) => Number(x.weeklyHours || 0) },
      { key: "effort", label: "EFFORT", unit: "0–100 ↓", min: 0, max: 100, step: 1, invert: true, fmt: (v) => `${Math.round(v)}`, get: (x) => Number(x.mcda.effort || 0) },
      { key: "moat", label: "MOAT", unit: "0–10", min: 0, max: 10, step: 0.5, invert: false, fmt: (v) => `${Number(v).toFixed(1)}`, get: (x) => Number(x.moatScore || 0) },
      { key: "annualSurplusK", label: "12M SURPLUS", unit: `${sym}/yr`, min: minSur, max: maxSur, step: 5, invert: false, fmt: (v) => fmtCompactUsd(Number(v) * 1000), get: (x) => Number(x.annualSurplusK || 0) },
      { key: "rawScore", label: "FEASIBILITY", unit: "0–100", min: 0, max: 100, step: 1, invert: false, fmt: (v) => `${Math.round(v)}`, get: (x) => Number(x.rawScore || 0) }
    ];
  }

  function _loadActiveOvAxisKeys(catalog) {
    const valid = new Set(catalog.map((a) => a.key));
    if (!parallelUiState.activeAxisKeys) {
      let saved = null;
      try {
        saved = JSON.parse(localStorage.getItem(OV_AXES_STORAGE_KEY) || "null");
      } catch (_) {}
      const clean = Array.isArray(saved) ? saved.filter((k) => valid.has(k)) : [];
      parallelUiState.activeAxisKeys = clean.length >= 2 && clean.length <= 10 ? clean : [...DEFAULT_OV_AXIS_KEYS];
    } else {
      parallelUiState.activeAxisKeys = parallelUiState.activeAxisKeys.filter((k) => valid.has(k));
      if (parallelUiState.activeAxisKeys.length < 2) {
        parallelUiState.activeAxisKeys = [...DEFAULT_OV_AXIS_KEYS];
      }
    }
    return parallelUiState.activeAxisKeys;
  }

  function _saveActiveOvAxisKeys(keys) {
    parallelUiState.activeAxisKeys = keys;
    try {
      localStorage.setItem(OV_AXES_STORAGE_KEY, JSON.stringify(keys));
    } catch (_) {}
  }

  function _ovValToY(val, ax, topY, botY) {
    const t = Math.max(0, Math.min(1, (val - ax.min) / Math.max(1e-6, ax.max - ax.min)));
    return ax.invert ? topY + t * (botY - topY) : botY - t * (botY - topY);
  }

  function _ovYToVal(y, ax, topY, botY) {
    const cy = Math.max(topY, Math.min(botY, y));
    let t = (botY - cy) / Math.max(1e-6, botY - topY);
    if (ax.invert) t = 1 - t;
    return ax.min + t * (ax.max - ax.min);
  }

  function _stepOverviewStrand(delta) {
    const meta = parallelUiState.lastMeta;
    if (!meta || !meta.matchedSorted.length || !parallelUiState.lastCtx) return;
    const list = meta.matchedSorted;
    const idx = list.findIndex((x) => x.candidate.id === parallelUiState.focusedOppId);
    const nextIdx = idx === -1
      ? (delta >= 0 ? 0 : list.length - 1)
      : (idx + delta + list.length) % list.length;
    parallelUiState.focusedOppId = list[nextIdx].candidate.id;
    renderOverviewParallelAxes(parallelUiState.lastCtx, parallelUiState.lastCallbacks);
  }

  function _bindOverviewGlobalKeys() {
    if (parallelUiState.keysBound || typeof document === "undefined") return;
    parallelUiState.keysBound = true;
    document.addEventListener("keydown", (e) => {
      if (filterState.overviewPlotMode !== "parallel") return;
      const panel = document.getElementById("tab-dashboard");
      if (!panel || !panel.classList.contains("active")) return;
      if (document.querySelector("dialog[open]")) return;
      const ae = document.activeElement;
      const tag = (ae && ae.tagName ? ae.tagName : "").toUpperCase();
      if (["INPUT", "TEXTAREA", "SELECT"].includes(tag) || ae?.isContentEditable) return;

      if (e.key === "ArrowRight") {
        if (!parallelUiState.lastMeta?.matchedSorted?.length) return;
        e.preventDefault();
        _stepOverviewStrand(1);
      } else if (e.key === "ArrowLeft") {
        if (!parallelUiState.lastMeta?.matchedSorted?.length) return;
        e.preventDefault();
        _stepOverviewStrand(-1);
      } else if (e.key === "Enter" && parallelUiState.focusedOppId && !["BUTTON", "A"].includes(tag)) {
        if (!ae?.closest("[data-parallel-id]") && parallelUiState.lastCtx) {
          e.preventDefault();
          openOpportunityDrawer(parallelUiState.lastCtx, parallelUiState.focusedOppId, parallelUiState.lastCallbacks);
        }
      } else if (e.key === "Escape" && parallelUiState.focusedOppId) {
        parallelUiState.focusedOppId = null;
        if (parallelUiState.lastCtx) renderOverviewParallelAxes(parallelUiState.lastCtx, parallelUiState.lastCallbacks);
      }
    });
  }

  function _buildOverviewBrushesSvg(ctx, axes, axX, topY, botY) {
    return axes.map((ax, i) => {
      const x = axX[i];
      const rail = `<rect x="${(x - 14).toFixed(1)}" y="${topY}" width="28" height="${(botY - topY).toFixed(1)}" fill="transparent" class="p-axis-rail" data-ov-brush-axis="${_esc(ctx, ax.key)}" />`;
      const br = parallelUiState.brushes[ax.key];
      if (!br) return rail;
      const yA = _ovValToY(br.minVal, ax, topY, botY);
      const yB = _ovValToY(br.maxVal, ax, topY, botY);
      const yTop = Math.min(yA, yB);
      const yBot = Math.max(yA, yB);
      const hBox = Math.max(8, yBot - yTop);
      const avoidCls = br.intent === "avoid" ? "is-avoid" : "";
      const topNum = ax.fmt(_ovYToVal(yTop, ax, topY, botY));
      const botNum = ax.fmt(_ovYToVal(yBot, ax, topY, botY));
      const prefix = br.intent === "avoid" ? "AVOID " : "";
      return `
        ${rail}
        <rect x="${(x - 11).toFixed(1)}" y="${yTop.toFixed(1)}" width="22" height="${hBox.toFixed(1)}" rx="2" class="p-brush-rect ${avoidCls}" data-ov-brush-rect="${_esc(ctx, ax.key)}" />
        <rect x="${(x - 12).toFixed(1)}" y="${(yTop - 3).toFixed(1)}" width="24" height="6" rx="1" class="p-brush-handle ${avoidCls}" data-ov-brush-handle="top" data-ov-brush-axis="${_esc(ctx, ax.key)}" />
        <rect x="${(x - 12).toFixed(1)}" y="${(yBot - 3).toFixed(1)}" width="24" height="6" rx="1" class="p-brush-handle ${avoidCls}" data-ov-brush-handle="bot" data-ov-brush-axis="${_esc(ctx, ax.key)}" />
        <text x="${(x - 15).toFixed(1)}" y="${(yTop + 4).toFixed(1)}" text-anchor="end" class="p-brush-badge">${_esc(ctx, prefix + topNum)}</text>
        <text x="${(x - 15).toFixed(1)}" y="${(yBot + 3).toFixed(1)}" text-anchor="end" class="p-brush-badge">${_esc(ctx, botNum)}</text>
      `;
    }).join("");
  }

  function _syncOverviewDragVisuals(container) {
    const meta = parallelUiState.lastMeta;
    const ctx = parallelUiState.lastCtx;
    if (!container || !meta || !ctx) return;
    const brushLayer = container.querySelector('[data-ov-layer="brushes"]');
    if (brushLayer) {
      brushLayer.innerHTML = _buildOverviewBrushesSvg(ctx, meta.axes, meta.axX, meta.topY, meta.botY);
    }
    const brushEntries = Object.entries(parallelUiState.brushes).filter(([k, br]) => meta.catalogByKey.has(k) && br);
    let matchedCount = 0;
    let totalCount = 0;
    container.querySelectorAll("[data-parallel-id]").forEach((gEl) => {
      const it = meta.byId.get(gEl.dataset.parallelId);
      if (!it) return;
      totalCount += 1;
      let brushPasses = true;
      for (const [k, br] of brushEntries) {
        const ax = meta.catalogByKey.get(k);
        const v = ax.get(it);
        const lo = Math.min(br.minVal, br.maxVal);
        const hi = Math.max(br.minVal, br.maxVal);
        if (br.intent === "avoid") {
          if (v >= lo - 1e-6 && v <= hi + 1e-6) {
            brushPasses = false;
            break;
          }
        } else if (v < lo - 1e-6 || v > hi + 1e-6) {
          brushPasses = false;
          break;
        }
      }
      const inFocus = it.constraints.passes && brushPasses;
      if (inFocus) matchedCount += 1;
      gEl.classList.toggle("is-dimmed", !inFocus);
      const pathEl = gEl.querySelector(".ov-parallel-path");
      if (pathEl) {
        pathEl.setAttribute("stroke-opacity", inFocus ? "0.88" : "0.18");
        pathEl.setAttribute("stroke-width", inFocus ? "2.3" : "1.4");
        if (!inFocus) pathEl.setAttribute("stroke-dasharray", "4 3");
        else pathEl.removeAttribute("stroke-dasharray");
      }
    });
    const countTag = document.getElementById("ovMatrixCountTag");
    if (countTag) {
      countTag.textContent = `(${matchedCount}/${totalCount} matched)`;
    }
  }

  function _bindOverviewDrag(container) {
    if (parallelUiState.dragBound || !container || typeof document === "undefined") return;
    parallelUiState.dragBound = true;

    let dragState = null;
    let rafPending = false;

    const toSvgY = (svgRect, clientY) => {
      const H = parallelUiState.lastMeta?.svgH || 376;
      if (!svgRect || !svgRect.height) return 0;
      return ((clientY - svgRect.top) / svgRect.height) * H;
    };

    container.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 || !parallelUiState.lastMeta) return;
      const svgEl = container.querySelector("svg.matrix-svg");
      if (!svgEl) return;
      const handleEl = e.target.closest("[data-ov-brush-handle]");
      const rectEl = e.target.closest("[data-ov-brush-rect]");
      const railEl = e.target.closest("[data-ov-brush-axis]");
      const axKey = handleEl?.dataset.ovBrushAxis || rectEl?.dataset.ovBrushRect || railEl?.dataset.ovBrushAxis;
      if (!axKey) return;

      const ax = parallelUiState.lastMeta.catalogByKey.get(axKey);
      if (!ax) return;
      e.preventDefault();

      const svgRect = svgEl.getBoundingClientRect();
      const { topY, botY } = parallelUiState.lastMeta;
      const yNow = Math.max(topY, Math.min(botY, toSvgY(svgRect, e.clientY)));
      const existing = parallelUiState.brushes[axKey];

      if (handleEl && existing) {
        const yA = _ovValToY(existing.minVal, ax, topY, botY);
        const yB = _ovValToY(existing.maxVal, ax, topY, botY);
        dragState = { svgRect, axKey, mode: handleEl.dataset.ovBrushHandle === "top" ? "top" : "bot", startY: yNow, origTopY: Math.min(yA, yB), origBotY: Math.max(yA, yB) };
      } else if (rectEl && existing) {
        const yA = _ovValToY(existing.minVal, ax, topY, botY);
        const yB = _ovValToY(existing.maxVal, ax, topY, botY);
        dragState = { svgRect, axKey, mode: "move", startY: yNow, origTopY: Math.min(yA, yB), origBotY: Math.max(yA, yB) };
      } else {
        dragState = { svgRect, axKey, mode: "new", startY: yNow, origTopY: yNow, origBotY: yNow };
      }
    });

    container.addEventListener("dblclick", (e) => {
      const target = e.target.closest("[data-ov-brush-axis], [data-ov-brush-rect], [data-ov-brush-handle]");
      const axKey = target?.dataset.ovBrushAxis || target?.dataset.ovBrushRect;
      if (axKey && parallelUiState.brushes[axKey]) {
        delete parallelUiState.brushes[axKey];
        if (parallelUiState.lastCtx) {
          renderOverviewParallelAxes(parallelUiState.lastCtx, parallelUiState.lastCallbacks);
          if (parallelUiState.nbaMatchChart) renderNextBestActionQueue(parallelUiState.lastCtx, parallelUiState.lastCallbacks);
        }
      }
    });

    const onMove = (e) => {
      if (!dragState || !parallelUiState.lastMeta) return;
      const { catalogByKey, topY, botY } = parallelUiState.lastMeta;
      const ax = catalogByKey.get(dragState.axKey);
      if (!ax) return;
      const yCur = Math.max(topY, Math.min(botY, toSvgY(dragState.svgRect, e.clientY)));
      let y1 = dragState.origTopY;
      let y2 = dragState.origBotY;

      if (dragState.mode === "new") {
        y1 = dragState.startY;
        y2 = yCur;
      } else if (dragState.mode === "move") {
        const hSpan = dragState.origBotY - dragState.origTopY;
        const clampedTop = Math.max(topY, Math.min(botY - hSpan, dragState.origTopY + (yCur - dragState.startY)));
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
        const v1 = _ovYToVal(y1, ax, topY, botY);
        const v2 = _ovYToVal(y2, ax, topY, botY);
        const prevIntent = parallelUiState.brushes[dragState.axKey]?.intent || "more";
        parallelUiState.brushes[dragState.axKey] = {
          minVal: Number(Math.min(v1, v2).toFixed(2)),
          maxVal: Number(Math.max(v1, v2).toFixed(2)),
          intent: prevIntent
        };
      }

      if (!rafPending) {
        rafPending = true;
        requestAnimationFrame(() => {
          rafPending = false;
          _syncOverviewDragVisuals(container);
        });
      }
    };

    const onUp = (e) => {
      if (!dragState) return;
      const wasTap = dragState.mode === "new" && Math.abs(toSvgY(dragState.svgRect, e.clientY) - dragState.startY) < 4;
      if (wasTap) {
        delete parallelUiState.brushes[dragState.axKey];
      }
      dragState = null;
      if (parallelUiState.lastCtx) {
        renderOverviewParallelAxes(parallelUiState.lastCtx, parallelUiState.lastCallbacks);
        if (parallelUiState.nbaMatchChart) renderNextBestActionQueue(parallelUiState.lastCtx, parallelUiState.lastCallbacks);
      }
    };

    document.addEventListener("pointermove", onMove);
    document.addEventListener("pointerup", onUp);
    document.addEventListener("pointercancel", onUp);
  }

  function _enrichOverviewItems(ctx, visible) {
    const Engine = root.VentureEngine;
    return visible.map((it) => {
      const c = it.candidate;
      const ue = Engine && Engine.computeUnitEconomics
        ? Engine.computeUnitEconomics(c.econ || {}, ctx.state?.profile)
        : { grossMarginPct: 0, annualSurplus: 0 };
      const evalRes = Engine && Engine.evaluateCandidate
        ? Engine.evaluateCandidate(c, ctx.state?.profile, null, ctx.state?.buyers || [], ctx.state?.experiments || [])
        : { rawScore: 0 };
      return {
        ...it,
        gmPct: Math.max(0, Math.min(100, Number(ue.grossMarginPct || 0))),
        capK: Number((Number(it.constraints.metrics.capitalRequired || 0) / 1000).toFixed(2)),
        paybackDays: Number(it.constraints.metrics.paybackDays || 45),
        weeklyHours: Number(it.constraints.metrics.weeklyHours || 0),
        moatScore: Number(c.scores?.softwareAiMoat || 0),
        annualSurplusK: Number((Number(ue.annualSurplus || 0) / 1000).toFixed(1)),
        rawScore: Number(evalRes.rawScore || 0)
      };
    });
  }

  function _itemMatchesOverviewBrushes(it, catalogByKey) {
    const brushEntries = Object.entries(parallelUiState.brushes).filter(([k, br]) => catalogByKey.has(k) && br);
    for (const [k, br] of brushEntries) {
      const ax = catalogByKey.get(k);
      const v = ax.get(it);
      const lo = Math.min(br.minVal, br.maxVal);
      const hi = Math.max(br.minVal, br.maxVal);
      if (br.intent === "avoid") {
        if (v >= lo - 1e-6 && v <= hi + 1e-6) return false;
      } else if (v < lo - 1e-6 || v > hi + 1e-6) {
        return false;
      }
    }
    return true;
  }

  function _relaxVerticalLabels(entries, minY, maxY, minGap = 19) {
    if (!entries.length) return new Map();
    const sorted = entries.toSorted((a, b) => (a.rawY !== b.rawY ? a.rawY - b.rawY : String(a.id).localeCompare(String(b.id))));
    const n = sorted.length;
    const avail = Math.max(0, maxY - minY);
    const gap = (n - 1) * minGap > avail && n > 1 ? avail / (n - 1) : minGap;
    const ys = sorted.map((e) => Math.max(minY, Math.min(maxY, e.rawY)));
    for (let i = 1; i < n; i++) {
      ys[i] = Math.max(ys[i], ys[i - 1] + gap);
    }
    if (ys[n - 1] > maxY) {
      ys[n - 1] = maxY;
      for (let i = n - 2; i >= 0; i--) {
        ys[i] = Math.min(ys[i], ys[i + 1] - gap);
      }
    }
    return new Map(sorted.map((e, i) => [e.id, ys[i]]));
  }

  function _monotoneCubicSplineToSvgPath(points) {
    if (!points || points.length === 0) return "";
    if (points.length === 1) return `M ${points[0].x.toFixed(2)} ${points[0].y.toFixed(2)}`;
    if (points.length === 2) return `M ${points[0].x.toFixed(2)} ${points[0].y.toFixed(2)} L ${points[1].x.toFixed(2)} ${points[1].y.toFixed(2)}`;
    const n = points.length;
    const xs = points.map((p) => Number(p.x));
    const ys = points.map((p) => Number(p.y));
    const h = new Array(n - 1);
    const delta = new Array(n - 1);
    for (let i = 0; i < n - 1; i++) {
      h[i] = Math.max(1e-6, xs[i + 1] - xs[i]);
      delta[i] = (ys[i + 1] - ys[i]) / h[i];
    }
    const m = new Array(n).fill(0);
    m[0] = delta[0];
    m[n - 1] = delta[n - 2];
    for (let i = 1; i < n - 1; i++) {
      m[i] = delta[i - 1] * delta[i] <= 0 ? 0 : (delta[i - 1] + delta[i]) * 0.5;
    }
    for (let i = 0; i < n - 1; i++) {
      if (Math.abs(delta[i]) < 1e-9) {
        m[i] = 0;
        m[i + 1] = 0;
      } else {
        const alpha = m[i] / delta[i];
        const beta = m[i + 1] / delta[i];
        const mag = Math.hypot(alpha, beta);
        if (mag > 3) {
          const tau = 3 / mag;
          m[i] = tau * alpha * delta[i];
          m[i + 1] = tau * beta * delta[i];
        }
      }
    }
    let d = `M ${xs[0].toFixed(2)} ${ys[0].toFixed(2)}`;
    for (let i = 0; i < n - 1; i++) {
      const cx1 = xs[i] + h[i] / 3;
      const cy1 = ys[i] + (h[i] / 3) * m[i];
      const cx2 = xs[i + 1] - h[i] / 3;
      const cy2 = ys[i + 1] - (h[i] / 3) * m[i + 1];
      d += ` C ${cx1.toFixed(2)} ${cy1.toFixed(2)}, ${cx2.toFixed(2)} ${cy2.toFixed(2)}, ${xs[i + 1].toFixed(2)} ${ys[i + 1].toFixed(2)}`;
    }
    return d;
  }

  function renderOverviewParallelAxes(ctx, callbacks) {
    const container = document.getElementById("matrixContainer");
    if (!container) return;

    _updateOverviewSubtitle("parallel");
    parallelUiState.lastCtx = ctx;
    parallelUiState.lastCallbacks = callbacks;
    _bindOverviewGlobalKeys();
    _bindOverviewDrag(container);

    const allWithKilled = _evalAllOpportunities(ctx);
    const killedCount = allWithKilled.filter((x) => x.status === "killed").length;
    const all = allWithKilled.filter((x) => x.status !== "killed");
    const visible = filterState.violationMode === "hide" ? all.filter((x) => x.constraints.passes) : all;

    const rawItems = _enrichOverviewItems(ctx, visible);

    const catalog = _buildOverviewAxisCatalog(rawItems, ctx);
    const catalogByKey = new Map(catalog.map((a) => [a.key, a]));
    const activeKeys = _loadActiveOvAxisKeys(catalog);
    const axes = activeKeys.map((k) => catalogByKey.get(k)).filter(Boolean);

    if (!activeKeys.includes(parallelUiState.selectedAxisKey)) {
      parallelUiState.selectedAxisKey = axes[0]?.key || "market_pull";
    }
    const selAxis = catalogByKey.get(parallelUiState.selectedAxisKey) || axes[0];

    const brushEntries = Object.entries(parallelUiState.brushes).filter(([k, br]) => catalogByKey.has(k) && br);
    const items = rawItems.map((it) => {
      const brushPasses = _itemMatchesOverviewBrushes(it, catalogByKey);
      return {
        ...it,
        brushPasses,
        inFocus: it.constraints.passes && brushPasses
      };
    });

    const matchedSorted = items
      .filter((x) => x.inFocus)
      .sort((a, b) => {
        const av = selAxis.get(a);
        const bv = selAxis.get(b);
        if (av !== bv) return selAxis.invert ? av - bv : bv - av;
        return String(a.candidate.id).localeCompare(String(b.candidate.id));
      });

    if (parallelUiState.focusedOppId && !matchedSorted.some((x) => x.candidate.id === parallelUiState.focusedOppId)) {
      parallelUiState.focusedOppId = null;
    }

    const canCapStrands = items.length > 8;
    let renderedItems = items;
    let pillOppIds = null;
    if (canCapStrands && !parallelUiState.showAllStrands) {
      const rankPool = items.toSorted((a, b) => {
        if (a.candidate.id === parallelUiState.focusedOppId) return -1;
        if (b.candidate.id === parallelUiState.focusedOppId) return 1;
        if (a.inFocus !== b.inFocus) return a.inFocus ? -1 : 1;
        if (a.constraints.passes !== b.constraints.passes) return a.constraints.passes ? -1 : 1;
        const av = selAxis.get(a);
        const bv = selAxis.get(b);
        if (av !== bv) return selAxis.invert ? av - bv : bv - av;
        return String(a.candidate.id).localeCompare(String(b.candidate.id));
      });
      renderedItems = rankPool.slice(0, 8);
      pillOppIds = new Set(rankPool.slice(0, 5).map((x) => x.candidate.id));
      if (parallelUiState.focusedOppId) pillOppIds.add(parallelUiState.focusedOppId);
      if (parallelUiState.hoveredOppId) pillOppIds.add(parallelUiState.hoveredOppId);
    }

    const capTag = canCapStrands && !parallelUiState.showAllStrands ? ` · top 8/${items.length}` : "";
    const countLabel = `(${matchedSorted.length}/${items.length} active${capTag}${killedCount ? ` · ${killedCount} graveyard` : ""})`;
    const titleEl = document.getElementById("matrixTitle");
    if (titleEl) {
      titleEl.innerHTML = `${axes.length}D Parallel Axes <span class="mono-dim" id="ovMatrixCountTag">${countLabel}</span>`;
    } else {
      const countTag = document.getElementById("ovMatrixCountTag");
      if (countTag) countTag.textContent = countLabel;
    }

    const W = axes.length <= 6 ? 780 : 780 + (axes.length - 6) * 86;
    const H = 352;
    const padL = 68;
    const padR = 186;
    const topY = 56;
    const botY = 304;
    const axX = axes.map((_, i) => padL + (i / Math.max(1, axes.length - 1)) * (W - padL - padR));
    const byId = new Map(items.map((x) => [x.candidate.id, x]));

    parallelUiState.lastMeta = { axes, axX, catalogByKey, topY, botY, svgW: W, svgH: H, matchedSorted, byId };

    const hasFocus = Boolean(parallelUiState.focusedOppId);
    const ordered = renderedItems.toSorted((a, b) => {
      if (a.inFocus !== b.inFocus) return a.inFocus ? 1 : -1;
      const af = a.candidate.id === parallelUiState.focusedOppId ? 1 : 0;
      const bf = b.candidate.id === parallelUiState.focusedOppId ? 1 : 0;
      return af - bf;
    });

    const strandNodes = ordered.map((it, idx) => {
      const pts = axes.map((ax, ai) => {
        const val = ax.get(it);
        const yRaw = _ovValToY(val, ax, topY, botY);
        const jitter = ((idx % 3) - 1) * 1.4;
        return {
          key: ax.key,
          x: axX[ai],
          y: Math.max(topY, Math.min(botY, yRaw + jitter)),
          valTxt: ax.fmt(val)
        };
      });
      return { it, pts, endPt: pts[pts.length - 1] };
    });

    let capCalloutSvg = "";
    const axesSvg = axes.map((ax, i) => {
      const xNum = axX[i];
      const x = xNum.toFixed(1);
      const isSel = ax.key === selAxis.key;
      const topTxt = ax.invert ? ax.fmt(ax.min) : ax.fmt(ax.max);
      const midTxt = ax.fmt((ax.min + ax.max) / 2);
      const botTxt = ax.invert ? ax.fmt(ax.max) : ax.fmt(ax.min);
      const midYNum = (topY + botY) / 2;
      const midY = midYNum.toFixed(1);
      let capThresholdSvg = "";
      if (ax.key === "capK") {
        const capValK = Number(filterState.capitalCeiling || 0) / 1000;
        const capLineY = _ovValToY(capValK, ax, topY, botY);
        const capDotYs = strandNodes
          .filter((sn) => sn.it.inFocus)
          .map((sn) => sn.pts[i]?.y)
          .filter((v) => Number.isFinite(v));
        const tickYs = [topY, midYNum, botY];
        const minBandY = topY + 14;
        const maxBandY = botY - 14;
        const candidates = [capLineY, capLineY - 22, capLineY + 22];
        for (let cy = minBandY; cy <= maxBandY; cy += 4) {
          candidates.push(cy);
        }
        let bestY = Math.max(minBandY, Math.min(maxBandY, capLineY));
        let bestScore = -Infinity;
        for (const rawCy of candidates) {
          const cy = Math.max(minBandY, Math.min(maxBandY, rawCy));
          const minTickDist = Math.min(...tickYs.map((ty) => Math.abs(cy - ty)));
          const minDotDist = capDotYs.length ? Math.min(...capDotYs.map((dy) => Math.abs(cy - dy))) : 999;
          const distFromCap = Math.abs(cy - capLineY);
          const tickClear = Math.min(28, minTickDist);
          const dotClear = Math.min(20, minDotDist);
          const tickPenalty = minTickDist < 19 ? (19 - minTickDist) * 14 : 0;
          const dotPenalty = minDotDist < 14 ? (14 - minDotDist) * 7 : 0;
          const score = tickClear * 2.4 + dotClear * 1.4 - tickPenalty - dotPenalty - distFromCap * 0.2;
          if (score > bestScore) {
            bestScore = score;
            bestY = cy;
          }
        }
        const capText = `CAP ${_formatCurrencyK(ctx, filterState.capitalCeiling)}`;
        const badgeW = Math.max(60, capText.length * 6.4 + 12);
        const badgeH = 16;
        const badgeRightX = xNum - 22;
        const badgeX = badgeRightX - badgeW;
        const leaderPath = Math.abs(bestY - capLineY) > 1.5
          ? `M ${badgeRightX.toFixed(1)} ${bestY.toFixed(1)} L ${(xNum - 18).toFixed(1)} ${bestY.toFixed(1)} L ${(xNum - 18).toFixed(1)} ${capLineY.toFixed(1)}`
          : `M ${badgeRightX.toFixed(1)} ${capLineY.toFixed(1)} L ${(xNum - 18).toFixed(1)} ${capLineY.toFixed(1)}`;
        capThresholdSvg = `
          <line x1="${(xNum - 18).toFixed(1)}" y1="${capLineY.toFixed(1)}" x2="${(xNum + 18).toFixed(1)}" y2="${capLineY.toFixed(1)}" stroke="var(--amber)" stroke-width="1.6" stroke-dasharray="4 2" data-ov-cap-threshold="1" />
        `;
        capCalloutSvg = `
          <path d="${leaderPath}" class="ov-cap-leader" />
          <rect x="${badgeX.toFixed(1)}" y="${(bestY - badgeH / 2).toFixed(1)}" width="${badgeW.toFixed(1)}" height="${badgeH}" rx="4" class="ov-cap-pill-rect" />
          <text x="${(badgeX + badgeW / 2).toFixed(1)}" y="${(bestY + 3.6).toFixed(1)}" text-anchor="middle" class="ov-cap-pill-text">${_esc(ctx, capText)}</text>
        `;
      }
      return `
        <g class="ov-axis-head ${isSel ? "is-selected" : ""}" data-ov-axis-select="${_esc(ctx, ax.key)}" tabindex="0" role="button" aria-label="Select ${_esc(ctx, ax.label)} for arrow-key cycling">
          <rect x="${(xNum - 57).toFixed(1)}" y="5" width="114" height="36" rx="5" fill="${isSel ? "var(--cyan-soft)" : "transparent"}" stroke="${isSel ? "var(--cyan)" : "transparent"}" stroke-width="1" />
          <text x="${x}" y="20" text-anchor="middle" class="matrix-axis-title ${isSel ? "ov-axis-title-selected" : ""}">${isSel ? "▼ " : ""}${_esc(ctx, ax.label)}</text>
          <text x="${x}" y="34" text-anchor="middle" class="matrix-axis-hint">[${_esc(ctx, ax.unit)}]</text>
        </g>
        <line x1="${x}" y1="${topY}" x2="${x}" y2="${botY}" stroke="${isSel ? "var(--cyan)" : "var(--chart-axis)"}" stroke-width="${isSel ? "2" : "1.3"}" stroke-opacity="${isSel ? "0.85" : "1"}" />
        <line x1="${(xNum - 5).toFixed(1)}" y1="${topY}" x2="${(xNum + 5).toFixed(1)}" y2="${topY}" stroke="var(--chart-axis)" />
        <line x1="${(xNum - 3).toFixed(1)}" y1="${midY}" x2="${(xNum + 3).toFixed(1)}" y2="${midY}" stroke="var(--chart-axis)" />
        <line x1="${(xNum - 5).toFixed(1)}" y1="${botY}" x2="${(xNum + 5).toFixed(1)}" y2="${botY}" stroke="var(--chart-axis)" />
        ${capThresholdSvg}
        <text x="${(xNum + 9).toFixed(1)}" y="${topY + 4}" paint-order="stroke" stroke="var(--chart-halo)" stroke-width="3" stroke-linejoin="round" class="matrix-tick">${_esc(ctx, topTxt)}</text>
        <text x="${(xNum + 9).toFixed(1)}" y="${midY}" paint-order="stroke" stroke="var(--chart-halo)" stroke-width="3" stroke-linejoin="round" class="matrix-tick">${_esc(ctx, midTxt)}</text>
        <text x="${(xNum + 9).toFixed(1)}" y="${botY + 3}" paint-order="stroke" stroke="var(--chart-halo)" stroke-width="3" stroke-linejoin="round" class="matrix-tick">${_esc(ctx, botTxt)}</text>
      `;
    }).join("") + `
      <text x="${(W / 2).toFixed(1)}" y="${H - 12}" text-anchor="middle" class="matrix-axis-hint">DRAG RAIL TO FILTER · CLICK AXIS TO SELECT · ←/→ CYCLE · ENTER OPEN</text>
    `;

    const pillStrands = pillOppIds ? strandNodes.filter((sn) => pillOppIds.has(sn.it.candidate.id)) : strandNodes;
    const strandCount = pillStrands.length;
    const pillMinGap = strandCount >= 16
      ? Math.max(11, Math.floor((botY - topY - 12) / strandCount))
      : 19;
    const pillH = Math.min(16, Math.max(10, pillMinGap - 1));
    const pillHalfH = pillH / 2;
    const pillPadEdge = Math.max(6, Math.ceil(pillHalfH));
    const pillFontAttr = pillH < 14 ? ` font-size="${Math.max(11, pillH - 1).toFixed(1)}"` : "";

    const relaxedYMap = _relaxVerticalLabels(
      pillStrands.map((sn) => ({ id: sn.it.candidate.id, rawY: sn.endPt.y })),
      topY + pillPadEdge,
      botY - pillPadEdge,
      pillMinGap
    );

    const splineFn = root.VentureSpline && typeof root.VentureSpline.monotoneCubicSplineToSvgPath === "function"
      ? root.VentureSpline.monotoneCubicSplineToSvgPath
      : _monotoneCubicSplineToSvgPath;

    let calloutsSvg = capCalloutSvg;
    const curvesSvg = strandNodes.map(({ it, pts, endPt }) => {
      const c = it.candidate;
      const dimmed = !it.inFocus;
      const isFocused = !dimmed && c.id === parallelUiState.focusedOppId;
      const hasConflict = it.mcda.unresolvedContradictions > 0;
      const stroke = dimmed
        ? "var(--chart-text-muted)"
        : hasConflict
        ? "var(--crimson)"
        : it.mcda.quadrant === "PRIME_WEDGE"
        ? "var(--emerald)"
        : it.mcda.quadrant === "UNFAIR_EDGE"
        ? "var(--cyan)"
        : it.mcda.quadrant === "MARKET_TRAP"
        ? "var(--amber)"
        : "var(--muted)";

      const dPath = splineFn(pts, { bounds: { minY: topY, maxY: botY } });

      const fullTitle = String(c.name || c.title || c.id);
      const shortCode = fullTitle.length > 18 ? `${fullTitle.slice(0, 17).trim()}…` : fullTitle;
      const showPill = !pillOppIds || pillOppIds.has(c.id);
      const pillY = relaxedYMap.get(c.id) ?? endPt.y;
      const op = dimmed ? 0.44 : isFocused ? 1 : hasFocus ? 0.32 : 0.9;
      const sw = isFocused ? 3.4 : dimmed ? 1.6 : 2.3;
      const pillX = endPt.x + 44;
      const pillW = Math.min(134, W - pillX - 6, Math.max(66, shortCode.length * 6.4 + 12));
      const breachReason = !it.constraints.passes
        ? ` · ${_formatViolations(ctx, it.constraints.violations)}`
        : !it.brushPasses
        ? " · Outside active axis filter"
        : "";

      const focusDots = isFocused
        ? pts.map((pt, pIdx) => {
            const onSel = pt.key === selAxis.key;
            const nearTop = pt.y < topY + 26;
            const anchorLeft = pIdx === pts.length - 1 || (nearTop && pIdx > 0);
            const calloutX = anchorLeft ? pt.x - 9 : pt.x + 9;
            const calloutY = nearTop ? Math.max(topY + 18, pt.y + 16) : pt.y - 8;
            calloutsSvg += `<text x="${calloutX.toFixed(1)}" y="${calloutY.toFixed(1)}" text-anchor="${anchorLeft ? "end" : "start"}" paint-order="stroke" stroke="var(--chart-halo)" stroke-width="3.5" stroke-linejoin="round" class="p-val-callout">${_esc(ctx, pt.valTxt)}</text>`;
            return `<circle cx="${pt.x.toFixed(1)}" cy="${pt.y.toFixed(1)}" r="${onSel ? 6 : 4.2}" fill="${stroke}" stroke="var(--ink)" stroke-width="${onSel ? 2 : 1.2}" />`;
          }).join("")
        : pts.map((pt) => `<circle cx="${pt.x.toFixed(1)}" cy="${pt.y.toFixed(1)}" r="${dimmed ? 2.5 : 3.2}" fill="${stroke}" fill-opacity="${dimmed ? 0.65 : op}" />`).join("");

      const pillSvg = showPill
        ? `<line x1="${(endPt.x + 2).toFixed(1)}" y1="${endPt.y.toFixed(1)}" x2="${pillX.toFixed(1)}" y2="${pillY.toFixed(1)}" stroke="${stroke}" stroke-opacity="${(dimmed ? 0.52 : Math.max(0.45, op * 0.75)).toFixed(2)}" stroke-width="1" ${dimmed ? 'stroke-dasharray="2 2"' : ""} />
           <rect x="${pillX.toFixed(1)}" y="${(pillY - pillHalfH).toFixed(1)}" width="${pillW.toFixed(1)}" height="${pillH.toFixed(1)}" rx="4" class="ov-strand-pill-bg ${isFocused ? "is-focused" : ""}" opacity="${dimmed ? "0.75" : "0.96"}" />
           <text x="${(pillX + 5).toFixed(1)}" y="${(pillY + pillH * 0.22).toFixed(1)}" class="matrix-dot-label"${pillFontAttr} opacity="${dimmed ? "0.78" : isFocused ? "1" : "0.96"}">${_esc(ctx, shortCode)}</text>`
        : "";

      return `
        <g class="ov-parallel-strand ${dimmed ? "is-dimmed" : ""} ${isFocused ? "is-focused" : ""} ${hasConflict ? "has-conflict" : ""}" tabindex="0" role="button" data-parallel-id="${_esc(ctx, c.id)}" aria-label="${_esc(ctx, fullTitle)}">
          <title>${_esc(ctx, fullTitle)} (${_esc(ctx, it.status.toUpperCase())})${_esc(ctx, breachReason)}</title>
          <path d="${dPath}" fill="none" stroke="transparent" stroke-width="11" />
          <path class="ov-parallel-path" d="${dPath}" fill="none" stroke="${stroke}" stroke-width="${sw}" stroke-opacity="${op}" ${dimmed ? 'stroke-dasharray="4 3"' : ""} stroke-linecap="round" />
          ${focusDots}
          ${pillSvg}
        </g>
      `;
    }).join("");

    const brushesSvg = _buildOverviewBrushesSvg(ctx, axes, axX, topY, botY);

    const emptyNotice = items.length === 0
      ? `<text x="${W / 2}" y="${(topY + botY) / 2}" text-anchor="middle" class="radar-quad-label" fill="var(--muted)">NO ACTIVE IDEAS IN CURRENT LIMIT WINDOW</text>`
      : "";

    const selBrush = parallelUiState.brushes[selAxis.key];
    const minPlaceholder = selBrush ? Number(Math.min(selBrush.minVal, selBrush.maxVal).toFixed(1)) : "";
    const maxPlaceholder = selBrush ? Number(Math.max(selBrush.minVal, selBrush.maxVal).toFixed(1)) : "";
    const curRank = parallelUiState.focusedOppId
      ? matchedSorted.findIndex((x) => x.candidate.id === parallelUiState.focusedOppId) + 1
      : 0;
    const rankTxt = matchedSorted.length ? (curRank > 0 ? `#${curRank}/${matchedSorted.length}` : `0/${matchedSorted.length}`) : "0/0";

    const brushPillsHtml = brushEntries.map(([k, br]) => {
      const ax = catalogByKey.get(k);
      const isAvoid = br.intent === "avoid";
      return `
        <span class="brush-pill ${isAvoid ? "is-avoid" : ""}">
          <span>${_esc(ctx, ax.label)}: ${_esc(ctx, ax.fmt(Math.min(br.minVal, br.maxVal)))}–${_esc(ctx, ax.fmt(Math.max(br.minVal, br.maxVal)))}</span>
          <button type="button" class="brush-intent-btn" data-ov-brush-intent="${_esc(ctx, k)}" title="Toggle Keep (+MORE) vs Exclude (−AVOID)">${isAvoid ? "−AVOID" : "+MORE"}</button>
          <button type="button" class="brush-clear-btn" data-ov-brush-del="${_esc(ctx, k)}" title="Remove range">×</button>
        </span>
      `;
    }).join("");

    const presets = _getOverviewAxisPresets();
    const activeKeyStr = activeKeys.join(",");
    const axesPopoverHtml = parallelUiState.showAxesPopover ? `
      <div class="ov-axes-popover" id="ovAxesPopover" role="region" aria-label="Configure Parallel Axes">
        <div class="ov-axes-presets">
          <span class="micro-meta">Presets:</span>
          ${presets.map((pr) => {
            const isActivePreset = pr.keys.join(",") === activeKeyStr;
            return `<button type="button" class="btn btn-sm ${isActivePreset ? "btn-primary" : "btn-ghost"} mono" data-ov-preset="${_esc(ctx, pr.id)}">${_esc(ctx, pr.label)}</button>`;
          }).join("")}
        </div>
        <div class="micro-meta">Decision Fit 6D compares Market Pull, Edge, Confidence &amp; Cash · Unit Econ &amp; Moat 6D matches the Ideas Atlas default lens.</div>
        <div class="ov-axes-list">
          ${catalog.map((ax) => {
            const pos = activeKeys.indexOf(ax.key);
            const checked = pos >= 0;
            return `
              <div class="ov-axis-cfg-row ${checked ? "is-on" : ""}">
                <label class="ov-axis-chk">
                  <input type="checkbox" data-ov-axis-toggle="${_esc(ctx, ax.key)}" ${checked ? "checked" : ""} />
                  <span>${_esc(ctx, ax.label)}</span>
                  <span class="mono-dim">[${_esc(ctx, ax.unit)}]</span>
                </label>
                ${checked ? `
                  <div class="ov-axis-move">
                    <button type="button" class="btn btn-sm btn-ghost mono" data-ov-axis-move="${_esc(ctx, ax.key)}:-1" ${pos === 0 ? "disabled" : ""} title="Move left" aria-label="Move ${_esc(ctx, ax.label)} left">${_ico("arrow-left", 12)}</button>
                    <button type="button" class="btn btn-sm btn-ghost mono" data-ov-axis-move="${_esc(ctx, ax.key)}:1" ${pos === activeKeys.length - 1 ? "disabled" : ""} title="Move right" aria-label="Move ${_esc(ctx, ax.label)} right">${_ico("arrow-right", 12)}</button>
                  </div>
                ` : ""}
              </div>
            `;
          }).join("")}
        </div>
      </div>
    ` : "";

    const showRangeRow = parallelUiState.showRangePicker || Boolean(selBrush);
    container.innerHTML = `
      <div class="ov-parallel-bar">
        <div class="ov-cycle-group">
          <label class="micro-meta" for="ovCycleAxisSel">Axis</label>
          <select id="ovCycleAxisSel" class="select-compact mono" title="Selected axis for ←/→ strand cycling & range picker">
            ${axes.map((ax) => `<option value="${_esc(ctx, ax.key)}" ${ax.key === selAxis.key ? "selected" : ""}>${_esc(ctx, ax.label)}</option>`).join("")}
          </select>
          <button type="button" class="btn btn-sm btn-ghost mono" id="ovCyclePrevBtn" ${matchedSorted.length ? "" : "disabled"} title="Previous strand along ${_esc(ctx, selAxis.label)} (←)" aria-label="Previous strand">${_ico("arrow-left", 12)}</button>
          <span class="mono-dim" id="ovCycleRankTxt" style="min-width:34px;text-align:center">${rankTxt}</span>
          <button type="button" class="btn btn-sm btn-ghost mono" id="ovCycleNextBtn" ${matchedSorted.length ? "" : "disabled"} title="Next strand along ${_esc(ctx, selAxis.label)} (→)" aria-label="Next strand">${_ico("arrow-right", 12)}</button>
        </div>

        <button type="button" class="btn btn-sm ${showRangeRow ? "btn-primary" : "btn-ghost"} mono" id="ovRangeToggleBtn" aria-expanded="${String(showRangeRow)}" aria-controls="ovRangeMiniRow" title="Filter numeric range for ${_esc(ctx, selAxis.label)}">Range${selBrush ? " *" : ""}</button>

        <div class="head-actions" style="margin-left:auto">
          ${canCapStrands ? `<button type="button" class="btn btn-sm ${parallelUiState.showAllStrands ? "btn-primary" : "btn-ghost"} mono" id="ovToggleAllStrandsBtn" title="Toggle between top 8 strands and all ${items.length} active ideas">${parallelUiState.showAllStrands ? "Top 8" : `All (${items.length})`}</button>` : ""}
          <button type="button" class="btn btn-sm ${parallelUiState.showAxesPopover ? "btn-primary" : "btn-ghost"} mono" id="ovAxesConfigBtn">${_ico("sliders", 13)} Axes (${axes.length}/10)</button>
        </div>

        <div class="ov-range-mini${showRangeRow ? "" : " hidden"}" id="ovRangeMiniRow" style="flex-basis:100%" title="Numeric range filter for ${_esc(ctx, selAxis.label)} (${_esc(ctx, selAxis.min)}..${_esc(ctx, selAxis.max)})">
          <span class="micro-meta">${_esc(ctx, selAxis.label)} Range</span>
          <input type="number" id="ovRangeMinInput" class="ov-range-inp mono" step="${selAxis.step}" placeholder="${selAxis.min}" value="${minPlaceholder}" aria-label="Range min for ${_esc(ctx, selAxis.label)}" />
          <span class="mono-dim">–</span>
          <input type="number" id="ovRangeMaxInput" class="ov-range-inp mono" step="${selAxis.step}" placeholder="${selAxis.max}" value="${maxPlaceholder}" aria-label="Range max for ${_esc(ctx, selAxis.label)}" />
          <button type="button" class="btn btn-sm btn-primary mono" id="ovRangeApplyBtn">Filter</button>
          ${selBrush ? `<button type="button" class="btn btn-sm btn-ghost mono" id="ovRangeClearAxisBtn" title="Clear range on ${_esc(ctx, selAxis.label)}">×</button>` : ""}
        </div>
      </div>
      ${axesPopoverHtml}
      <svg class="matrix-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="${axes.length}D Parallel Axes overview across active venture ideas">
        ${axesSvg}
        ${emptyNotice}
        <g data-ov-layer="curves">${curvesSvg}</g>
        <g data-ov-layer="brushes">${brushesSvg}</g>
        <g data-ov-layer="callouts">${calloutsSvg}</g>
      </svg>
      ${brushEntries.length ? `
        <div class="ov-brush-pills-row">
          ${brushPillsHtml}
          <button type="button" class="btn btn-sm btn-ghost mono" id="ovClearAllBrushesBtn">Clear Ranges (${brushEntries.length})</button>
        </div>
      ` : ""}
    `;

    // Bind toolbar controls
    document.getElementById("ovCycleAxisSel")?.addEventListener("change", (e) => {
      parallelUiState.selectedAxisKey = e.target.value;
      renderOverviewParallelAxes(ctx, callbacks);
    });
    document.getElementById("ovCyclePrevBtn")?.addEventListener("click", () => _stepOverviewStrand(-1));
    document.getElementById("ovCycleNextBtn")?.addEventListener("click", () => _stepOverviewStrand(1));
    document.getElementById("ovToggleAllStrandsBtn")?.addEventListener("click", () => {
      parallelUiState.showAllStrands = !parallelUiState.showAllStrands;
      renderOverviewParallelAxes(ctx, callbacks);
    });
    document.getElementById("ovAxesConfigBtn")?.addEventListener("click", () => {
      parallelUiState.showAxesPopover = !parallelUiState.showAxesPopover;
      renderOverviewParallelAxes(ctx, callbacks);
    });
    document.getElementById("ovRangeToggleBtn")?.addEventListener("click", () => {
      parallelUiState.showRangePicker = !parallelUiState.showRangePicker;
      renderOverviewParallelAxes(ctx, callbacks);
    });

    const syncNbaIfMatched = () => {
      if (parallelUiState.nbaMatchChart) renderNextBestActionQueue(ctx, callbacks);
    };

    const applyNumericRange = () => {
      const minRaw = document.getElementById("ovRangeMinInput")?.value;
      const maxRaw = document.getElementById("ovRangeMaxInput")?.value;
      const lo = minRaw === "" || minRaw === undefined ? selAxis.min : Number(minRaw);
      const hi = maxRaw === "" || maxRaw === undefined ? selAxis.max : Number(maxRaw);
      if (Number.isNaN(lo) || Number.isNaN(hi)) return;
      const prevIntent = parallelUiState.brushes[selAxis.key]?.intent || "more";
      parallelUiState.brushes[selAxis.key] = {
        minVal: Math.min(lo, hi),
        maxVal: Math.max(lo, hi),
        intent: prevIntent
      };
      renderOverviewParallelAxes(ctx, callbacks);
      syncNbaIfMatched();
    };
    document.getElementById("ovRangeApplyBtn")?.addEventListener("click", applyNumericRange);
    ["ovRangeMinInput", "ovRangeMaxInput"].forEach((id) => {
      document.getElementById(id)?.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          if (e.isComposing || e.keyCode === 229) return;
          applyNumericRange();
        }
      });
    });
    document.getElementById("ovRangeClearAxisBtn")?.addEventListener("click", () => {
      delete parallelUiState.brushes[selAxis.key];
      renderOverviewParallelAxes(ctx, callbacks);
      syncNbaIfMatched();
    });
    document.getElementById("ovClearAllBrushesBtn")?.addEventListener("click", () => {
      parallelUiState.brushes = {};
      renderOverviewParallelAxes(ctx, callbacks);
      syncNbaIfMatched();
    });

    container.querySelectorAll("[data-ov-brush-intent]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const k = btn.dataset.ovBrushIntent;
        if (parallelUiState.brushes[k]) {
          parallelUiState.brushes[k].intent = parallelUiState.brushes[k].intent === "avoid" ? "more" : "avoid";
          renderOverviewParallelAxes(ctx, callbacks);
          syncNbaIfMatched();
        }
      });
    });
    container.querySelectorAll("[data-ov-brush-del]").forEach((btn) => {
      btn.addEventListener("click", () => {
        delete parallelUiState.brushes[btn.dataset.ovBrushDel];
        renderOverviewParallelAxes(ctx, callbacks);
        syncNbaIfMatched();
      });
    });

    container.querySelectorAll("[data-ov-preset]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const pr = _getOverviewAxisPresets().find((p) => p.id === btn.dataset.ovPreset);
        if (pr) {
          _saveActiveOvAxisKeys([...pr.keys]);
          if (!pr.keys.includes(parallelUiState.selectedAxisKey)) {
            parallelUiState.selectedAxisKey = pr.keys[0];
          }
          renderOverviewParallelAxes(ctx, callbacks);
        }
      });
    });
    container.querySelectorAll("[data-ov-axis-toggle]").forEach((chk) => {
      chk.addEventListener("change", () => {
        const k = chk.dataset.ovAxisToggle;
        let next = [...activeKeys];
        if (chk.checked && !next.includes(k)) {
          if (next.length >= 10) {
            chk.checked = false;
            return;
          }
          next.push(k);
        } else if (!chk.checked && next.includes(k)) {
          if (next.length <= 2) {
            chk.checked = true;
            return;
          }
          next = next.filter((x) => x !== k);
        }
        _saveActiveOvAxisKeys(next);
        renderOverviewParallelAxes(ctx, callbacks);
      });
    });
    container.querySelectorAll("[data-ov-axis-move]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const [k, dirStr] = btn.dataset.ovAxisMove.split(":");
        const dir = Number(dirStr);
        const next = [...activeKeys];
        const i = next.indexOf(k);
        const j = i + dir;
        if (i >= 0 && j >= 0 && j < next.length) {
          const tmp = next[i];
          next[i] = next[j];
          next[j] = tmp;
          _saveActiveOvAxisKeys(next);
          renderOverviewParallelAxes(ctx, callbacks);
        }
      });
    });

    // Clickable SVG Axis Headers
    container.querySelectorAll("[data-ov-axis-select]").forEach((el) => {
      const pick = () => {
        parallelUiState.selectedAxisKey = el.dataset.ovAxisSelect;
        renderOverviewParallelAxes(ctx, callbacks);
      };
      el.addEventListener("click", pick);
      el.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          pick();
        }
      });
    });

    const hoverBar = document.getElementById("ovMatrixHoverBar");
    const renderHoverSummary = (it, rankIdx = 0) => {
      if (!it || !hoverBar) return;
      const violTxt = !it.constraints.passes
        ? `<span style="color:var(--crimson)">${_esc(ctx, _formatViolations(ctx, it.constraints.violations))}</span>`
        : !it.brushPasses
        ? `<span style="color:var(--amber)">OUTSIDE RANGE FILTER</span>`
        : `<span style="color:var(--emerald)">FITS LIMITS</span>`;
      const rankBadge = rankIdx > 0 ? `#${rankIdx}/${matchedSorted.length} BY ${_esc(ctx, selAxis.label)} (${_esc(ctx, selAxis.fmt(selAxis.get(it)))}) · ` : "";
      hoverBar.innerHTML = `
        <span><strong style="color:var(--ink)">${rankBadge}${_esc(ctx, it.candidate.name)}</strong> · ${_esc(ctx, it.status.toUpperCase())}</span>
        <span style="color:var(--cyan)">PULL ${it.mcda.market_pull} · EDGE ${it.mcda.personal_edge} · CONF ${it.mcda.confidence}% · GM ${Math.round(it.gmPct)}% · CAP ${_esc(ctx, _formatCurrencyK(ctx, it.capK * 1000))} · ${it.paybackDays}d · ${violTxt}</span>
      `;
    };

    if (hoverBar) {
      if (parallelUiState.focusedOppId && byId.has(parallelUiState.focusedOppId)) {
        const fItem = byId.get(parallelUiState.focusedOppId);
        const rIdx = matchedSorted.findIndex((x) => x.candidate.id === parallelUiState.focusedOppId) + 1;
        renderHoverSummary(fItem, rIdx);
      } else {
        hoverBar.textContent = `Active axis: ${selAxis.label} · ${matchedSorted.length} of ${items.length} matched · Hover any strand to inspect`;
      }
    }

    container.querySelectorAll("[data-parallel-id]").forEach((el) => {
      const oid = el.dataset.parallelId;
      el.addEventListener("mouseenter", () => {
        const it = byId.get(oid);
        const rIdx = matchedSorted.findIndex((x) => x.candidate.id === oid) + 1;
        renderHoverSummary(it, rIdx);
      });
      el.addEventListener("click", () => {
        parallelUiState.focusedOppId = oid;
        openOpportunityDrawer(ctx, oid, callbacks);
      });
      el.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          parallelUiState.focusedOppId = oid;
          openOpportunityDrawer(ctx, oid, callbacks);
        }
      });
    });
  }

  // ---------- 3. NEXT-BEST-ACTION PRIORITY QUEUE ----------
  function _classifyNbaAction(act) {
    const needsDecide = act.confidence === "Contradicted" && Number(act.riskWeight || 0) >= 4;
    if (act.actionType === "gemini_research") {
      return {
        key: "research",
        label: "Research",
        icon: "search",
        cls: "nba-cat-research",
        tip: "AI desk research — gather external market, pricing, or technical proof",
        needsDecide
      };
    }
    return {
      key: "reach_out",
      label: "Reach Out",
      icon: "message",
      cls: "nba-cat-reachout",
      tip: "Customer or vendor reach-out — run a real-world call, DM, or validation bet",
      needsDecide
    };
  }

  function renderNextBestActionQueue(ctx, callbacks) {
    const listEl = document.getElementById("actionQueueList");
    if (!listEl) return;
    const catBarEl = document.getElementById("nbaCategoryFilterBar");

    const Engine = root.VentureEngine;
    const sg = _effectiveSg(ctx);
    const state = ctx.state || {};
    const evalList = _evalAllOpportunities(ctx);
    const evalByOppId = new Map();
    const mcdaById = new Map();
    const constraintsById = new Map();
    for (const item of evalList) {
      const oid = item.candidate.id;
      evalByOppId.set(oid, item);
      mcdaById.set(oid, item.mcda);
      constraintsById.set(oid, item.constraints);
    }
    const nba = Engine && Engine.rankNextBestActions
      ? Engine.rankNextBestActions(
          state.candidates || [],
          sg,
          state.evidenceLedger || [],
          state.validationBets || [],
          state.profile,
          state.buyers || [],
          state.experiments || [],
          { mcdaById, constraintsById }
        )
      : [];

    const matchBtn = document.getElementById("nbaMatchChartBtn");
    const isCluster2d = filterState.overviewPlotMode === "cluster2d";
    if (matchBtn) {
      matchBtn.disabled = false;
      matchBtn.title = isCluster2d
        ? "Filter Next-Best Actions to ideas passing active My Limits"
        : "Filter Next-Best Actions to match active chart limits & Parallel Axes brushes";
      const activeMatch = Boolean(parallelUiState.nbaMatchChart);
      matchBtn.setAttribute("aria-pressed", String(activeMatch));
      matchBtn.classList.toggle("btn-primary", activeMatch);
      matchBtn.classList.toggle("btn-ghost", !activeMatch);
      matchBtn.onclick = () => {
        parallelUiState.nbaMatchChart = !parallelUiState.nbaMatchChart;
        renderNextBestActionQueue(ctx, callbacks);
      };
    }

    let filteredNba = nba;
    if (parallelUiState.nbaMatchChart) {
      const activeEval = evalList.filter((x) => x.status !== "killed");
      if (isCluster2d) {
        const matchedOppIds = new Set(
          activeEval.filter((it) => it.constraints.passes).map((it) => it.candidate.id)
        );
        filteredNba = nba.filter((act) => matchedOppIds.has(act.opportunityId));
      } else {
        const enriched = _enrichOverviewItems(ctx, activeEval);
        const catalog = _buildOverviewAxisCatalog(enriched, ctx);
        const catalogByKey = new Map(catalog.map((a) => [a.key, a]));
        const matchedOppIds = new Set(
          enriched.filter((it) => it.constraints.passes && _itemMatchesOverviewBrushes(it, catalogByKey)).map((it) => it.candidate.id)
        );
        filteredNba = nba.filter((act) => matchedOppIds.has(act.opportunityId));
      }
    }

    if (!nba.length) {
      if (catBarEl) catBarEl.replaceChildren();
      listEl.innerHTML = `<li class="nba-empty"><strong>No open validation gaps queued</strong><span>Add an Idea or Evidence Atom (or load example data in Telemetry) to rank the highest-impact next move.</span></li>`;
      return;
    }

    if (!filteredNba.length) {
      if (catBarEl) catBarEl.replaceChildren();
      listEl.innerHTML = `
        <li class="nba-empty">
          <strong>No actions match active chart filters</strong>
          <span>Adjust or clear your Parallel Axes range filters, or turn off Match Chart.</span>
          <button type="button" class="btn btn-sm btn-ghost mono mt-8" id="nbaClearMatchBtn">Show All Actions</button>
        </li>`;
      document.getElementById("nbaClearMatchBtn")?.addEventListener("click", () => {
        parallelUiState.nbaMatchChart = false;
        renderNextBestActionQueue(ctx, callbacks);
      });
      return;
    }

    const total = filteredNba.length;
    let researchCount = 0;
    let reachOutCount = 0;
    let decideCount = 0;
    for (const act of filteredNba) {
      const cat = _classifyNbaAction(act);
      if (cat.key === "research") researchCount += 1;
      else reachOutCount += 1;
      if (cat.needsDecide) decideCount += 1;
    }

    if (catBarEl) {
      const pills = [
        { key: "all", cls: "", html: `All <span class="nba-cat-count mono">${total}</span>` },
        { key: "research", cls: "nba-cat-research", html: `${_ico("search", 12)} Research <span class="nba-cat-count mono">${researchCount}</span>` },
        { key: "reach_out", cls: "nba-cat-reachout", html: `${_ico("message", 12)} Reach Out <span class="nba-cat-count mono">${reachOutCount}</span>` }
      ];
      if (decideCount > 0) {
        pills.push({ key: "decide", cls: "nba-cat-decide", html: `${_ico("alert", 12)} Decide <span class="nba-cat-count mono">${decideCount}</span>` });
      }
      catBarEl.innerHTML = pills.map((p) => {
        const active = nbaCategoryFilter === p.key;
        return `<button type="button" class="nba-cat-filter-btn ${p.cls} ${active ? "is-active" : ""}" data-nba-cat="${p.key}" aria-pressed="${active ? "true" : "false"}">${p.html}</button>`;
      }).join("");
      catBarEl.querySelectorAll("[data-nba-cat]").forEach((btn) => {
        btn.addEventListener("click", () => {
          nbaCategoryFilter = btn.dataset.nbaCat || "all";
          renderNextBestActionQueue(ctx, callbacks);
        });
      });
    }

    const catFilteredNba = nbaCategoryFilter === "all"
      ? filteredNba
      : filteredNba.filter((act) => {
          const cat = _classifyNbaAction(act);
          if (nbaCategoryFilter === "decide") return cat.needsDecide;
          return cat.key === nbaCategoryFilter;
        });

    if (!catFilteredNba.length) {
      const labelMap = { research: "Research", reach_out: "Reach Out", decide: "Decide" };
      const catLabel = labelMap[nbaCategoryFilter] || "selected";
      listEl.innerHTML = `
        <li class="nba-empty">
          <strong>No ${catLabel} actions queued</strong>
          <span>Switch to another category or view all ranked next-best actions.</span>
          <button type="button" class="btn btn-sm btn-ghost mono mt-8" id="nbaClearCatBtn">Show All Actions</button>
        </li>`;
      document.getElementById("nbaClearCatBtn")?.addEventListener("click", () => {
        nbaCategoryFilter = "all";
        renderNextBestActionQueue(ctx, callbacks);
      });
      return;
    }

    const initialLimit = 3;
    const visibleNba = showAllNba ? catFilteredNba : catFilteredNba.slice(0, initialLimit);
    const activeByEv = (state.researchQueueSummary && state.researchQueueSummary.activeByEvidenceId) || {};
    const highAlerts = (state.unreadResearchAlerts || []).filter((a) => a.severity === "high");

    const alertStripHtml = highAlerts.length ? `
      <li class="nba-card rq-alert-banner-card">
        <div class="nba-card-head">
          <span class="mono-tag tag-crimson">${_ico("alert", 12)} ${highAlerts.length} Research ${highAlerts.length > 1 ? "Alerts" : "Alert"}</span>
          <button type="button" class="btn-link mono" id="nbaOpenQueueAlertsBtn">Review in Research Queue →</button>
        </div>
        <div class="nba-claim">${_esc(ctx, highAlerts[0].message || highAlerts[0].code)}${highAlerts.length > 1 ? ` (+${highAlerts.length - 1} more)` : ""}</div>
      </li>` : "";

    listEl.innerHTML = alertStripHtml + visibleNba.map((act, idx) => {
      const cat = _classifyNbaAction(act);
      const isDesk = cat.key === "research";
      const statusDotCls = act.confidence === "Contradicted"
        ? "is-crimson"
        : (act.confidence === "Unknown" ? "is-crimson" : (act.confidence === "Verified" ? "is-emerald" : "is-amber"));
      const oppEval = evalByOppId.get(act.opportunityId);
      const violations = oppEval?.constraints?.violations || [];
      const breachDetail = _formatViolations(ctx, violations);
      const breachBadge = !act.constraintPasses
        ? (violations.length
            ? `<span class="mono-tag tag-crimson" title="${_esc(ctx, breachDetail)}">${_ico("alert", 11)} ${_esc(ctx, _formatViolationShort(violations[0]))}${violations.length > 1 ? ` +${violations.length - 1}` : ""}</span>`
            : `<span class="mono-tag tag-crimson" title="Exceeds active My Limits">${_ico("alert", 11)} Over Limits</span>`)
        : "";
      const activeJob = activeByEv[act.evidenceId];
      const jobBadge = activeJob
        ? `<span class="mono-tag ${activeJob.status === "queued" ? "tag-amber" : "tag-cyan rq-pulse"}" title="Job ${_esc(ctx, activeJob.id)} (${_esc(ctx, activeJob.targetRunner || "gemini_app")})">${activeJob.status === "queued" ? `${_ico("clock", 11)} Queued` : `${_ico("bolt", 11)} Running`}</span>`
        : "";
      const decideBadge = cat.needsDecide
        ? `<span class="nba-cat-pill nba-cat-decide" title="Contradicted high-risk claim — decide whether to kill or pivot">${_ico("alert", 11)} Decide</span>`
        : "";
      return `
        <li class="nba-card ${act.constraintPasses ? "" : "is-dimmed"}" ${!act.constraintPasses && breachDetail ? `title="${_esc(ctx, breachDetail)}"` : ""}>
          <div class="nba-card-head">
            <span class="nba-cat-pill ${cat.cls}" title="${_esc(ctx, cat.tip)}">${_ico(cat.icon, 11)} ${cat.label}</span>
            <span class="nba-rank-badge mono" title="Value-of-Information priority score (${act.voiScore})">#${idx + 1} · VoI ${Math.round(Number(act.voiScore || 0))}</span>
            ${decideBadge}
            <span class="nba-status-meta mono" title="Confidence: ${_esc(ctx, act.confidence)} · Risk ${act.riskWeight}/5"><span class="nba-status-dot ${statusDotCls}" aria-hidden="true"></span>${_esc(ctx, act.confidence)} · R${act.riskWeight}/5</span>
            ${jobBadge}
            ${breachBadge}
          </div>
          <button type="button" class="btn-link nba-idea-link" data-nba-open="${_esc(ctx, act.opportunityId)}" title="${_esc(ctx, act.opportunityTitle)}">${_esc(ctx, act.opportunityTitle)}</button>
          <div class="nba-claim">${_esc(ctx, act.claim)}</div>
          <div class="nba-card-actions">
            ${isDesk
              ? `<button type="button" class="btn btn-sm btn-ai" data-nba-research="${_esc(ctx, act.opportunityId)}" data-nba-ev="${_esc(ctx, act.evidenceId)}" data-nba-mode="research_gap" title="1-click enqueue into Research Queue">${activeJob ? `${_ico("clock", 13)} Queued` : `${_ico("sparkle", 13)} Research This Gap`}</button>
                 <button type="button" class="btn btn-sm btn-ghost" data-nba-inspect="${_esc(ctx, act.opportunityId)}" data-nba-ev="${_esc(ctx, act.evidenceId)}" data-nba-mode="research_gap" title="Inspect or copy prompt manually" aria-label="Inspect prompt">${_ico("eye", 13)}</button>
                 <button type="button" class="btn btn-sm btn-ghost" data-nba-paste="${_esc(ctx, act.opportunityId)}" title="Paste Gemini research JSON result">${_ico("download", 13)} Paste</button>`
              : `<button type="button" class="btn btn-sm btn-primary" data-nba-bet="${_esc(ctx, act.opportunityId)}" data-nba-ev="${_esc(ctx, act.evidenceId)}" title="Log a real-world validation bet">${_ico("flask", 13)} Log Bet</button>
                 <button type="button" class="btn btn-sm btn-ghost" data-nba-research="${_esc(ctx, act.opportunityId)}" data-nba-ev="${_esc(ctx, act.evidenceId)}" data-nba-mode="ask_gemini" title="1-click enqueue into Research Queue">${_ico("sparkle", 13)} Ask AI</button>
                 <button type="button" class="btn btn-sm btn-ghost" data-nba-inspect="${_esc(ctx, act.opportunityId)}" data-nba-ev="${_esc(ctx, act.evidenceId)}" data-nba-mode="ask_gemini" title="Inspect or copy prompt manually" aria-label="Inspect prompt">${_ico("eye", 13)}</button>`}
            ${cat.needsDecide
              ? `<button type="button" class="btn btn-sm btn-danger-ghost" data-nba-kill="${_esc(ctx, act.opportunityId)}">${_ico("skull", 13)} Kill / Pivot</button>`
              : ""}
          </div>
        </li>
      `;
    }).join("") + (catFilteredNba.length > initialLimit ? `
      <li class="nba-show-all-row">
        <button type="button" class="btn btn-sm btn-ghost mono" id="nbaShowAllBtn">${showAllNba ? `Show top ${initialLimit}` : `Show all (${catFilteredNba.length})`}</button>
      </li>` : "");

    document.getElementById("nbaOpenQueueAlertsBtn")?.addEventListener("click", () => {
      root.VentureAppHooks?.().switchTab("queue");
    });

    document.getElementById("nbaShowAllBtn")?.addEventListener("click", () => {
      showAllNba = !showAllNba;
      renderNextBestActionQueue(ctx, callbacks);
    });

    listEl.querySelectorAll("[data-nba-open]").forEach((btn) => {
      btn.addEventListener("click", () => openOpportunityDrawer(ctx, btn.dataset.nbaOpen, callbacks));
    });
    listEl.querySelectorAll("[data-nba-research]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (root.VentureQueueUI && typeof root.VentureQueueUI.enqueueResearchJob === "function") {
          root.VentureQueueUI.enqueueResearchJob(ctx, {
            jobType: btn.dataset.nbaMode || "research_gap",
            opportunityId: btn.dataset.nbaResearch,
            evidenceId: btn.dataset.nbaEv || null
          }, callbacks);
        } else {
          openGeminiPromptModal(ctx, btn.dataset.nbaResearch, btn.dataset.nbaEv, callbacks, btn.dataset.nbaMode || "research_gap");
        }
      });
    });
    listEl.querySelectorAll("[data-nba-inspect]").forEach((btn) => {
      btn.addEventListener("click", () => openGeminiPromptModal(ctx, btn.dataset.nbaInspect, btn.dataset.nbaEv, callbacks, btn.dataset.nbaMode || "research_gap"));
    });
    listEl.querySelectorAll("[data-nba-paste]").forEach((btn) => {
      btn.addEventListener("click", () => openGeminiIngestModal(ctx, btn.dataset.nbaPaste, callbacks));
    });
    listEl.querySelectorAll("[data-nba-bet]").forEach((btn) => {
      btn.addEventListener("click", () => openValidationBetModal(ctx, btn.dataset.nbaBet, btn.dataset.nbaEv, callbacks));
    });
    listEl.querySelectorAll("[data-nba-kill]").forEach((btn) => {
      btn.addEventListener("click", () => openKillOpportunityModal(ctx, btn.dataset.nbaKill, callbacks));
    });
  }

  // ---------- 4. ASSUMPTION / KILL TREE (DRAWER + DETAIL) ----------
  function renderAssumptionKillTreeHtml(ctx, oppId, opts = {}) {
    const all = _evalAllOpportunities(ctx);
    const item = all.find((x) => x.candidate.id === oppId);
    if (!item) return "";

    const c = item.candidate;
    const mcda = item.mcda;
    const cEval = item.constraints;
    const state = ctx.state || {};
    const allAtoms = state.evidenceLedger || [];
    const linkedAtoms = allAtoms
      .filter((e) => e.opportunityId === oppId || (e.opportunityIds || []).includes(oppId))
      .sort((a, b) => {
        const ra = a.confidence === "Contradicted" ? 3 : (a.confidence === "Unknown" && a.riskWeight >= 4 ? 2 : a.confidence === "Assumed" ? 1 : 0);
        const rb = b.confidence === "Contradicted" ? 3 : (b.confidence === "Unknown" && b.riskWeight >= 4 ? 2 : b.confidence === "Assumed" ? 1 : 0);
        if (rb !== ra) return rb - ra;
        return Number(b.riskWeight || 3) - Number(a.riskWeight || 3);
      });
    const atomById = new Map(allAtoms.map((e) => [e.id, e]));
    const bets = (state.validationBets || []).filter((b) => b.opportunityId === oppId);
    const betsByEv = new Map();
    for (const b of bets) {
      if (!betsByEv.has(b.evidenceId)) betsByEv.set(b.evidenceId, []);
      betsByEv.get(b.evidenceId).push(b);
    }

    const kcList = Array.isArray(c.killCriteria) ? c.killCriteria : [];
    const highestAtom = linkedAtoms.find((a) => a.id === mcda.highestRiskAtomId) || linkedAtoms.find((a) => a.confidence !== "Verified") || null;
    const activeByEv = (state.researchQueueSummary && state.researchQueueSummary.activeByEvidenceId) || {};
    const oppAlerts = (state.unreadResearchAlerts || []).filter((al) => al.opportunityId === oppId && al.severity === "high");

    const statusTone = item.status === "killed" ? "tag-crimson" : (item.status === "validating" || item.status === "active") ? "tag-emerald" : "tag-cyan";

    const colorForAtom = (a) => {
      if (a.confidence === "Verified") return { cls: "kt-green", label: "Verified", pill: "tag-emerald" };
      if (a.confidence === "Contradicted" || (a.confidence === "Unknown" && Number(a.riskWeight || 3) >= 4)) {
        return { cls: "kt-red", label: a.confidence === "Contradicted" ? "Contradicted" : "Fatal Unknown", pill: "tag-crimson" };
      }
      return { cls: "kt-amber", label: a.confidence === "Assumed" ? "Assumed" : (a.confidence || "Assumed"), pill: "tag-amber" };
    };

    const rawAdvisories = cEval.advisories || [];
    const gemmaVerdicts = (ctx?.hygieneReport?.antiGoalAudit?.verdicts || []).filter(
      (v) => v && String(v.ideaId || "") === String(oppId)
    );
    const verdictByName = new Map(
      gemmaVerdicts.map((v) => [String(v.antiGoalName || "").trim().toLowerCase(), v])
    );
    const advisories = [];
    const seenAg = new Set();
    for (const ad of rawAdvisories) {
      const k = String(ad.detail || "").trim().toLowerCase();
      const gv = verdictByName.get(k);
      if (gv && gv.conflicts === false && Number(gv.confidence || 0) >= 0.65) {
        continue; // Cleared as false positive by local Gemma semantic audit
      }
      seenAg.add(k);
      advisories.push({
        ...ad,
        source: gv ? "local_gemma" : "deterministic",
        reason: gv && gv.reason ? gv.reason : ""
      });
    }
    for (const gv of gemmaVerdicts) {
      if (gv.conflicts && Number(gv.confidence || 0) >= 0.65) {
        const k = String(gv.antiGoalName || "").trim().toLowerCase();
        if (!seenAg.has(k)) {
          seenAg.add(k);
          advisories.push({
            code: "ANTI_GOAL_CONFLICT",
            label: "Conflicts with Anti-Goal",
            detail: gv.antiGoalName,
            source: "local_gemma",
            reason: gv.reason || ""
          });
        }
      }
    }
    const hasUnverifiedAg = advisories.some((ad) => ad.source !== "local_gemma");
    const allCands = state.candidates || [];
    const allThoughts = state.thoughts || [];
    const allLinks = (state.ideaLinks || []).filter(
      (lk) => (lk.sourceType === "idea" && lk.sourceId === oppId) || (lk.targetType === "idea" && lk.targetId === oppId)
    );
    const linkedThoughts = allThoughts.filter(
      (t) => t.promotedIdeaId === oppId || (t.linkedIdeaIds || []).includes(oppId)
    );

    const allEntities = Array.isArray(ctx.state?.entities) ? ctx.state.entities : [];
    const allResources = Array.isArray(ctx.state?.resources) ? ctx.state.resources : [];
    const allPools = Array.isArray(ctx.state?.equivalenceClasses) ? ctx.state.equivalenceClasses : [];
    const resolveRefLabel = (t, id) => {
      if (t === "thought") {
        const th = allThoughts.find((x) => x.id === id);
        return th ? th.title : id;
      }
      if (t === "entity") {
        const en = allEntities.find((x) => x.id === id);
        return en ? en.name : id;
      }
      if (t === "resource") {
        const rs = allResources.find((x) => x.id === id);
        return rs ? rs.name : id;
      }
      if (t === "equivalence_class") {
        const eq = allPools.find((x) => x.id === id);
        return eq ? eq.name : id;
      }
      const cd = allCands.find((x) => x.id === id);
      if (cd) return cd.name;
      const enFallback = allEntities.find((x) => x.id === id);
      if (enFallback) return enFallback.name;
      const rsFallback = allResources.find((x) => x.id === id);
      return rsFallback ? rsFallback.name : id;
    };

    return `
      <div class="kt-root" data-kt-opp="${_esc(ctx, oppId)}">
        <div class="kt-header">
          <div>
            <div class="chip-grid">
              <span class="mono-tag ${statusTone}">${_esc(ctx, item.status === "killed" ? "Killed" : item.status === "validating" ? "Validating" : item.status === "active" ? "Active" : "Exploring")}</span>
              <span class="mono-tag">${_esc(ctx, c.track || "General")}</span>
              ${cEval.passes
                ? `<span class="mono-tag tag-emerald">Fits Limits</span>`
                : `<span class="mono-tag tag-crimson">Over Limits: ${_esc(ctx, _formatViolations(ctx, cEval.violations))}</span>`}
              ${advisories.map((ad) => `<span class="mono-tag tag-amber" title="${_esc(ctx, ad.reason || "Matched against Self-Graph Anti-Goal")}">${_ico("alert", 12)} Anti-Goal${ad.source === "local_gemma" ? " (Gemma)" : ""}: ${_esc(ctx, ad.detail)}</span>`).join("")}
              ${hasUnverifiedAg ? `<button type="button" class="btn btn-sm btn-ghost mono" data-kt-audit-ag="${_esc(ctx, oppId)}" title="Ask local Ollama Gemma to semantically verify whether this Anti-Goal is a real operational conflict or customer pain being automated">${_ico("sparkle", 12)} Verify w/ Gemma</button>` : ""}
            </div>
            <h2 class="mt-8">${_esc(ctx, c.name)}</h2>
            <p class="panel-sub">${_esc(ctx, (c.dossier && c.dossier.problemSolved) || c.whatItIs || "No problem statement yet.")}</p>
            <div class="mono-dim mt-8">Target Buyer: <strong>${_esc(ctx, c.buyer || "Unspecified")}</strong> · Cap ${ctx.formatCurrency(cEval.metrics.capitalRequired)} · ${cEval.metrics.weeklyHours}h/wk · Payback ${cEval.metrics.paybackDays}d</div>
          </div>
          <div style="display:flex;flex-direction:column;align-items:flex-end;gap:6px">
            <div class="kt-head-actions">
              <button type="button" class="btn btn-sm btn-ai" data-kt-research="${_esc(ctx, oppId)}" title="1-click enqueue into Research Queue">${_ico("sparkle", 13)} Research This Gap</button>
              <button type="button" class="btn btn-sm btn-ghost" data-kt-inspect="${_esc(ctx, oppId)}" title="Inspect or copy prompt manually" aria-label="Inspect prompt">${_ico("eye", 13)}</button>
              <button type="button" class="btn btn-sm btn-ghost" data-kt-paste="${_esc(ctx, oppId)}">${_ico("download", 13)} Paste Result</button>
              ${item.status !== "killed"
                ? `<button type="button" class="btn btn-sm btn-danger-ghost" data-kt-kill="${_esc(ctx, oppId)}">${_ico("skull", 13)} Kill</button>`
                : `<button type="button" class="btn btn-sm btn-ghost" data-kt-restore="${_esc(ctx, oppId)}">${_ico("refresh", 13)} Restore</button>`}
            </div>
            <div class="kt-head-actions">
              <button type="button" class="btn btn-sm btn-ghost" data-kt-add-ev="${_esc(ctx, oppId)}">+ Evidence</button>
              <button type="button" class="btn btn-sm btn-ghost" data-kt-add-bet="${_esc(ctx, oppId)}">+ Bet</button>
              <button type="button" class="btn btn-sm btn-ghost" data-kt-add-link="${_esc(ctx, oppId)}">${_ico("link", 13)} + Link</button>
              ${opts && opts.embeddedInDossier ? "" : `<a class="btn btn-sm btn-ghost" href="#/ideas/${_esc(ctx, oppId)}" data-kt-open-dossier="1">Open Full Dossier →</a>`}
            </div>
          </div>
        </div>

        <div class="kt-score-strip kt-score-strip-5 mt-12">
          <div class="kt-score-box"><span class="micro-meta">Market Pull</span><strong class="mono">${mcda.market_pull}/100</strong></div>
          <div class="kt-score-box"><span class="micro-meta">Personal Edge</span><strong class="mono">${mcda.personal_edge}/100</strong></div>
          <div class="kt-score-box"><span class="micro-meta">Interest Fit</span><strong class="mono">${mcda.interest_fit ?? 50}%</strong></div>
          <div class="kt-score-box"><span class="micro-meta">Confidence</span><strong class="mono">${mcda.confidence}%</strong></div>
          <div class="kt-score-box"><span class="micro-meta">Effort Load</span><strong class="mono">${mcda.effort}/100</strong></div>
        </div>

        ${oppAlerts.length ? `
          <div class="kt-conflict-box mt-12">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
              <div>
                <span class="mono-tag tag-crimson">${_ico("alert", 12)} Autonomous Research Alert</span>
                <div class="mt-8"><strong>${_esc(ctx, oppAlerts[0].message || oppAlerts[0].code)}</strong></div>
              </div>
              <div class="kt-head-actions">
                ${item.status !== "killed" ? `<button type="button" class="btn btn-sm btn-danger-ghost" data-kt-kill="${_esc(ctx, oppId)}">${_ico("skull", 13)} Review &amp; Kill</button>` : ""}
                <button type="button" class="btn btn-sm btn-ghost" data-kt-ack-alert="${_esc(ctx, oppAlerts[0].jobId)}">${_ico("check", 13)} Ack</button>
              </div>
            </div>
          </div>` : ""}

        ${highestAtom ? `
          <div class="kt-spotlight mt-12">
            <div>
              <span class="mono-tag tag-crimson">High-Risk Assumption to Test Next</span>
              ${activeByEv[highestAtom.id] ? `<span class="mono-tag ${activeByEv[highestAtom.id].status === "queued" ? "tag-amber" : "tag-cyan rq-pulse"}">${activeByEv[highestAtom.id].status === "queued" ? `${_ico("clock", 12)} Queued` : `${_ico("bolt", 12)} Running`}</span>` : ""}
              <div class="mt-8"><strong>${_esc(ctx, highestAtom.claim)}</strong></div>
              <div class="mono-dim mt-8">Category: ${_esc(ctx, highestAtom.category)} · Risk ${highestAtom.riskWeight}/5 · Mode: ${_esc(ctx, highestAtom.evidenceMode)}</div>
            </div>
            <div class="kt-head-actions">
              <button type="button" class="btn btn-sm btn-ai" data-kt-research="${_esc(ctx, oppId)}" data-kt-ev="${_esc(ctx, highestAtom.id)}" title="1-click enqueue into Research Queue">${activeByEv[highestAtom.id] ? `${_ico("clock", 13)} Queued` : `${_ico("sparkle", 13)} Research This Gap`}</button>
              <button type="button" class="btn btn-sm btn-ghost" data-kt-inspect="${_esc(ctx, oppId)}" data-kt-ev="${_esc(ctx, highestAtom.id)}" title="Inspect or copy prompt manually" aria-label="Inspect prompt">${_ico("eye", 13)}</button>
              <button type="button" class="btn btn-sm btn-primary" data-kt-add-bet="${_esc(ctx, oppId)}" data-kt-ev="${_esc(ctx, highestAtom.id)}">${_ico("flask", 13)} Validate</button>
            </div>
          </div>` : ""}

        <div class="kt-tree mt-16">
          <div class="kt-branch-label mono">Explicit Kill Criteria (${kcList.length})</div>
          <div class="kt-gates-row">
            ${kcList.length ? kcList.map((kc, i) => {
              const txt = typeof kc === "object" ? kc.criterion : String(kc);
              const trig = typeof kc === "object" && kc.triggered;
              return `<div class="kt-gate-node ${trig ? "is-triggered" : ""}">
                <span class="mono-tag ${trig ? "tag-crimson" : "tag-cyan"}">KC${i + 1} · ${trig ? "Triggered" : "Armed"}</span>
                <span>${_esc(ctx, txt)}</span>
              </div>`;
            }).join("") : `<div class="mono-dim">No kill criteria added yet — click Research This Gap to propose falsification thresholds.</div>`}
          </div>

          <div class="kt-branch-label mono mt-16">Evidence &amp; Assumptions (${linkedAtoms.length} atoms)</div>
          <div class="kt-nodes-stack">
            ${linkedAtoms.length ? linkedAtoms.map((a) => {
              const meta = colorForAtom(a);
              const linkedBets = betsByEv.get(a.id) || [];
              const conflictingAtom = a.contradictsId ? atomById.get(a.contradictsId) : null;
              const safeHref = ctx.safeUrl ? ctx.safeUrl(a.sourceUrl || "") : "";
              return `
                <article class="kt-atom-node ${meta.cls}">
                  <div class="kt-atom-head">
                    <div class="chip-grid">
                      <span class="mono-tag ${meta.pill}">${meta.label}</span>
                      <span class="mono-tag">${_esc(ctx, String(a.category || "").replace(/_/g, " "))}</span>
                      <span class="mono-tag">Risk ${a.riskWeight}/5</span>
                      <span class="mono-tag">${_esc(ctx, String(a.evidenceMode || "desk"))}</span>
                      ${activeByEv[a.id] ? `<span class="mono-tag ${activeByEv[a.id].status === "queued" ? "tag-amber" : "tag-cyan rq-pulse"}">${activeByEv[a.id].status === "queued" ? `${_ico("clock", 12)} Queued` : `${_ico("bolt", 12)} Running`}</span>` : ""}
                      ${safeHref ? `<a class="mono-tag tag-cyan" href="${_esc(ctx, safeHref)}" target="_blank" rel="noopener noreferrer">Source ↗</a>` : ""}
                    </div>
                    <div class="kt-head-actions">
                      ${a.confidence !== "Verified" ? `<button type="button" class="btn btn-sm btn-ai" data-kt-research="${_esc(ctx, oppId)}" data-kt-ev="${_esc(ctx, a.id)}" title="1-click enqueue into Research Queue">${_ico("sparkle", 13)} Research</button>
                      <button type="button" class="btn btn-sm btn-ghost" data-kt-inspect="${_esc(ctx, oppId)}" data-kt-ev="${_esc(ctx, a.id)}" title="Inspect or copy prompt manually" aria-label="Inspect prompt">${_ico("eye", 13)}</button>` : ""}
                      <button type="button" class="btn btn-sm btn-ghost" data-kt-add-bet="${_esc(ctx, oppId)}" data-kt-ev="${_esc(ctx, a.id)}">+ Bet</button>
                      <button type="button" class="btn btn-sm btn-ghost" data-kt-edit-ev="${_esc(ctx, a.id)}">Edit</button>
                    </div>
                  </div>
                  <div class="kt-atom-claim">${_esc(ctx, a.claim)}</div>
                  ${conflictingAtom ? (() => {
                    const aid = String(conflictingAtom.id || "");
                    const srcType = String(conflictingAtom.sourceType || conflictingAtom.actor || "").toLowerCase();
                    const srcName = srcType.includes("antigravity") || aid.startsWith("ev-agy-")
                      ? "Antigravity Research"
                      : srcType.includes("gemini") || aid.startsWith("ev-gem-")
                      ? "Gemini Research"
                      : srcType.includes("buyer") || srcType.includes("interview")
                      ? "Buyer Interview"
                      : srcType.includes("founder") || srcType.includes("manual")
                      ? "Founder Note"
                      : "Evidence";
                    const rawDt = conflictingAtom.updatedAt || conflictingAtom.createdAt || "";
                    const parsedDt = rawDt ? new Date(rawDt) : null;
                    const dtLabel = parsedDt && Number.isFinite(parsedDt.getTime())
                      ? parsedDt.toLocaleDateString("en-US", { month: "short", day: "numeric" })
                      : "";
                    const chipTxt = dtLabel ? `${srcName} · ${dtLabel}` : srcName;
                    return `<div class="kt-conflict-box mono">${_ico("alert", 12)} Contradicts <span class="mono-tag tag-crimson" title="Evidence ID: ${_esc(ctx, aid)}">${_esc(ctx, chipTxt)}</span>: “${_esc(ctx, conflictingAtom.claim)}”</div>`;
                  })() : ""}
                  ${linkedBets.length ? `
                    <div class="kt-bets-branch">
                      ${linkedBets.map((b) => `
                        <div class="kt-bet-leaf status-${_esc(ctx, b.status)}">
                          <div>
                            <span class="mono-tag ${b.status === "passed" ? "tag-emerald" : b.status === "failed" ? "tag-crimson" : "tag-cyan"}">Bet · ${_esc(ctx, b.status)}</span>
                            <strong>${_esc(ctx, b.hypothesis)}</strong>
                            <div class="mono-dim">Metric: ${_esc(ctx, b.successMetric)} · Cap: ${b.timeBoxHours}h · Due: ${_esc(ctx, b.deadline || "TBD")}${b.outcome ? ` · Outcome: ${_esc(ctx, b.outcome)}` : ""}</div>
                          </div>
                          <div class="kt-head-actions">
                            ${(b.status === "planned" || b.status === "running")
                              ? `<button type="button" class="btn btn-sm btn-ghost" data-kt-resolve-bet="${_esc(ctx, b.id)}" data-kt-bet-status="passed">${_ico("check", 13)} Pass</button>
                                 <button type="button" class="btn btn-sm btn-ghost" data-kt-resolve-bet="${_esc(ctx, b.id)}" data-kt-bet-status="failed">${_ico("x", 13)} Fail</button>`
                              : ""}
                          </div>
                        </div>`).join("")}
                    </div>` : ""}
                </article>`;
            }).join("") : `<div class="mono-dim">No Evidence atoms linked yet. Click <strong>+ Evidence</strong> or <strong>${_ico("sparkle", 12)} Research This Gap</strong>.</div>`}
          </div>
          <div class="kt-branch-label mono mt-16">Cross-References &amp; Linked Thoughts (${(() => {
            const seenThoughtIds = new Set();
            for (const lk of allLinks) {
              const otherIsTarget = lk.sourceType === "idea" && lk.sourceId === oppId;
              const oType = otherIsTarget ? lk.targetType : lk.sourceType;
              const oId = otherIsTarget ? lk.targetId : lk.sourceId;
              if (oType === "thought") seenThoughtIds.add(oId);
            }
            const extraThoughtCnt = linkedThoughts.filter((th) => !seenThoughtIds.has(th.id)).length;
            const totalThoughtCnt = extraThoughtCnt + seenThoughtIds.size;
            return `${allLinks.length} ${allLinks.length === 1 ? "link" : "links"} · ${totalThoughtCnt} ${totalThoughtCnt === 1 ? "thought" : "thoughts"}`;
          })()})</div>
          <div class="kt-crossref-row">
            ${(() => {
              const seenThoughtIds = new Set();
              const groupedLinks = [];
              const linkMap = new Map();
              for (const lk of allLinks) {
                const otherIsTarget = lk.sourceType === "idea" && lk.sourceId === oppId;
                const oType = otherIsTarget ? lk.targetType : lk.sourceType;
                const oId = otherIsTarget ? lk.targetId : lk.sourceId;
                if (oType === "thought") seenThoughtIds.add(oId);
                const key = `${oType}:${oId}`;
                if (linkMap.has(key)) {
                  const existing = linkMap.get(key);
                  if (!existing.relations.includes(lk.relation)) existing.relations.push(lk.relation);
                } else {
                  const entry = { oType, oId, relations: [lk.relation] };
                  linkMap.set(key, entry);
                  groupedLinks.push(entry);
                }
              }
              const extraThoughts = linkedThoughts.filter((th) => !seenThoughtIds.has(th.id));
              const linkBtns = groupedLinks.map((g) => `
                <button type="button" class="btn btn-sm btn-ghost" ${g.oType === "idea" ? `data-kt-jump-opp="${_esc(ctx, g.oId)}"` : `data-kt-jump-thought="${_esc(ctx, g.oId)}"`}>
                  ${g.relations.map((r) => `<span class="mono-tag tag-cyan">${_esc(ctx, r.replace(/_/g, " "))}</span>`).join("")}
                  <span>${_ico(g.oType === "thought" ? "bolt" : "lightbulb", 12)} ${_esc(ctx, resolveRefLabel(g.oType, g.oId))}</span>
                </button>`).join("");
              const thBtns = extraThoughts.map((th) => `
                <button type="button" class="btn btn-sm btn-ghost" data-kt-jump-thought="${_esc(ctx, th.id)}">
                  <span class="mono-tag tag-amber">Thought</span>
                  <span>${_ico("bolt", 12)} ${_esc(ctx, th.title)}</span>
                </button>`).join("");
              if (!groupedLinks.length && !extraThoughts.length) {
                return `<div class="mono-dim">No cross-references yet — click <strong>${_ico("link", 12)} + Link</strong> above to connect related ideas or thoughts.</div>`;
              }
              return linkBtns + thBtns;
            })()}
          </div>
        </div>
      </div>
    `;
  }

  function bindAssumptionKillTreeEvents(rootEl, ctx, callbacks) {
    if (!rootEl) return;
    rootEl.querySelectorAll("[data-kt-research]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (root.VentureQueueUI && typeof root.VentureQueueUI.enqueueResearchJob === "function") {
          root.VentureQueueUI.enqueueResearchJob(ctx, {
            jobType: "research_gap",
            opportunityId: btn.dataset.ktResearch,
            evidenceId: btn.dataset.ktEv || null
          }, callbacks);
        } else {
          openGeminiPromptModal(ctx, btn.dataset.ktResearch, btn.dataset.ktEv || null, callbacks);
        }
      });
    });
    rootEl.querySelectorAll("[data-kt-inspect]").forEach((btn) => {
      btn.addEventListener("click", () => openGeminiPromptModal(ctx, btn.dataset.ktInspect, btn.dataset.ktEv || null, callbacks));
    });
    rootEl.querySelectorAll("[data-kt-audit-ag]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const oid = btn.dataset.ktAuditAg;
        if (!oid) return;
        btn.disabled = true;
        const origTxt = btn.textContent;
        btn.textContent = "Verifying…";
        try {
          const res = await fetch("/api/gemma/audit-anti-goals", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ opportunityId: oid })
          });
          const out = await res.json();
          if (res.ok && out.ok) {
            if (ctx && out.antiGoalAudit) {
              if (typeof ctx.mergeAntiGoalAudit === "function") ctx.mergeAntiGoalAudit(out.antiGoalAudit);
              ctx.hygieneReport = { ...(ctx.hygieneReport || {}), antiGoalAudit: out.antiGoalAudit };
            }
            const clearedN = (out.antiGoalAudit?.cleared || []).filter((v) => v.ideaId === oid).length;
            if (typeof root.showVentureToast === "function") {
              root.showVentureToast(
                out.ollamaReachable
                  ? (clearedN > 0 ? `Gemma cleared ${clearedN} false-positive Anti-Goal warning(s).` : "Gemma semantic Anti-Goal check complete.")
                  : (out.note || "Local Ollama offline — deterministic filter applied."),
                out.ollamaReachable ? "ok" : "info"
              );
            }
            if (callbacks && typeof callbacks.onReloadDecisionState === "function") {
              await callbacks.onReloadDecisionState();
            }
            if (document.getElementById("opportunityDrawerDialog")?.open && activeDrawerOppId) {
              const freshCtx = root.VentureAppHooks?.().buildUiCtx?.() || ctx;
              openOpportunityDrawer(freshCtx, activeDrawerOppId, callbacks);
            }
          }
        } catch (_) {
          btn.disabled = false;
          btn.textContent = origTxt;
        }
      });
    });
    rootEl.querySelectorAll("[data-kt-ack-alert]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const jid = btn.dataset.ktAckAlert;
        if (!jid) return;
        await fetch(`/api/research/queue/${encodeURIComponent(jid)}/ack-alerts`, { method: "POST" });
        if (callbacks && typeof callbacks.onReloadDecisionState === "function") {
          await callbacks.onReloadDecisionState();
        }
        if (document.getElementById("opportunityDrawerDialog")?.open && activeDrawerOppId) {
          const freshCtx = root.VentureAppHooks?.().buildUiCtx?.() || ctx;
          openOpportunityDrawer(freshCtx, activeDrawerOppId, callbacks);
        }
      });
    });
    rootEl.querySelectorAll("[data-kt-paste]").forEach((btn) => {
      btn.addEventListener("click", () => openGeminiIngestModal(ctx, btn.dataset.ktPaste, callbacks));
    });
    rootEl.querySelectorAll("[data-kt-add-ev]").forEach((btn) => {
      btn.addEventListener("click", () => openEvidenceModal(ctx, btn.dataset.ktAddEv, null, callbacks));
    });
    rootEl.querySelectorAll("[data-kt-edit-ev]").forEach((btn) => {
      btn.addEventListener("click", () => openEvidenceModal(ctx, activeDrawerOppId, btn.dataset.ktEditEv, callbacks));
    });
    rootEl.querySelectorAll("[data-kt-add-bet]").forEach((btn) => {
      btn.addEventListener("click", () => openValidationBetModal(ctx, btn.dataset.ktAddBet, btn.dataset.ktEv || "", callbacks));
    });
    rootEl.querySelectorAll("[data-kt-kill]").forEach((btn) => {
      btn.addEventListener("click", () => openKillOpportunityModal(ctx, btn.dataset.ktKill, callbacks));
    });
    rootEl.querySelectorAll("[data-kt-add-link]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (root.VentureKnowledgeUI) {
          root.VentureKnowledgeUI.openIdeaLinkModal(ctx, { sourceType: "idea", sourceId: btn.dataset.ktAddLink }, callbacks);
        }
      });
    });
    rootEl.querySelectorAll("[data-kt-open-dossier]").forEach((lnk) => {
      lnk.addEventListener("click", () => {
        document.getElementById("opportunityDrawerDialog")?.close();
      });
    });
    rootEl.querySelectorAll("[data-kt-jump-opp]").forEach((btn) => {
      btn.addEventListener("click", () => openOpportunityDrawer(ctx, btn.dataset.ktJumpOpp, callbacks));
    });
    rootEl.querySelectorAll("[data-kt-jump-thought]").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.getElementById("opportunityDrawerDialog")?.close();
        root.VentureAppHooks?.().switchTab("thoughts");
      });
    });
    rootEl.querySelectorAll("[data-kt-restore]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        if (callbacks && typeof callbacks.onRestoreOpportunity === "function") {
          await callbacks.onRestoreOpportunity(btn.dataset.ktRestore);
        }
      });
    });
    rootEl.querySelectorAll("[data-kt-resolve-bet]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const betId = btn.dataset.ktResolveBet;
        const st = btn.dataset.ktBetStatus;
        const outcome = window.prompt(`Record outcome for Validation Bet (${st.toUpperCase()}):`, st === "passed" ? "Metric threshold met in real-world test" : "Hypothesis falsified in real-world test");
        if (outcome === null) return;
        if (callbacks && typeof callbacks.onResolveBet === "function") {
          await callbacks.onResolveBet(betId, st, outcome, st === "passed" ? "Verified" : "Contradicted");
          if (document.getElementById("opportunityDrawerDialog")?.open && activeDrawerOppId) {
            openOpportunityDrawer(ctx, activeDrawerOppId, callbacks);
          }
        }
      });
    });
  }

  function openOpportunityDrawer(ctx, oppId, callbacks) {
    activeDrawerOppId = oppId;
    const dlg = document.getElementById("opportunityDrawerDialog");
    const body = document.getElementById("opportunityDrawerBody");
    if (!dlg || !body) return;
    body.innerHTML = renderAssumptionKillTreeHtml(ctx, oppId);
    bindAssumptionKillTreeEvents(body, ctx, callbacks);
    if (!dlg.open) dlg.showModal();
  }

  // ---------- 5. BIDIRECTIONAL GEMINI MODALS ----------
  async function openGeminiPromptModal(ctx, oppId, evId, callbacks, mode = "research_gap") {
    const dlg = document.getElementById("geminiPromptDialog");
    const ta = document.getElementById("geminiPromptTextarea");
    const status = document.getElementById("geminiPromptStatus");
    const titleEl = document.getElementById("geminiPromptTitle");
    if (!dlg || !ta) return;

    if (titleEl) {
      titleEl.textContent = mode === "ask_gemini"
        ? "Ask Gemini (Market & Buyer Test Copilot)"
        : "Research This Gap (Context-In / Schema-Out)";
    }
    ta.value = "Compiling Context-In / Schema-Out research bundle from ./prompts/*.md…";
    if (status) status.textContent = "Generating prompt…";
    if (!dlg.open) dlg.showModal();

    try {
      const liveSg = _effectiveSg(ctx);
      const qs = new URLSearchParams({
        opportunityId: oppId,
        mode: mode || "research_gap",
        capitalCeiling: String(liveSg.capitalCeiling ?? 25000),
        weeklyHoursAvailable: String(liveSg.weeklyHoursAvailable ?? 20),
        paybackHorizonDays: String(liveSg.paybackHorizonDays ?? 60),
        riskTolerance: String(liveSg.riskTolerance || "balanced"),
        runwayMonths: String(liveSg.runwayMonths ?? 12)
      });
      if (evId) qs.set("evidenceId", evId);
      const res = await fetch(`/api/gemini/prompt?${qs.toString()}`, { cache: "no-store" });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || "Failed to compile prompt");
      ta.value = data.promptText;
      let copied = false;
      if (navigator.clipboard && navigator.clipboard.writeText) {
        try {
          await navigator.clipboard.writeText(data.promptText);
          copied = true;
        } catch (_) {}
      }
      if (!copied) {
        ta.select();
      }
      if (status) {
        status.innerHTML = copied
          ? `${_ico("check", 12)} COPIED TO CLIPBOARD · belief_id=${_esc(ctx, data.beliefId || evId || "auto")} · ${data.gapCount} open gap(s) · Schema v${_esc(ctx, data.schemaVersion)}`
          : `Prompt ready (belief_id=${_esc(ctx, data.beliefId || evId || "auto")} · ${data.gapCount} open gap(s)). Copy manually below.`;
      }
    } catch (err) {
      if (status) status.textContent = `Error: ${err.message}`;
    }

    const copyBtn = document.getElementById("geminiCopyPromptBtn");
    if (copyBtn) {
      copyBtn.onclick = async () => {
        try {
          await navigator.clipboard.writeText(ta.value);
          if (status) status.textContent = "Copied prompt to clipboard!";
        } catch (_) {
          ta.select();
          if (status) status.textContent = "Selected prompt text for manual copy (Cmd/Ctrl+C).";
        }
      };
    }
    const gotoIngestBtn = document.getElementById("geminiOpenIngestFromPromptBtn");
    if (gotoIngestBtn) {
      gotoIngestBtn.onclick = () => {
        dlg.close();
        openGeminiIngestModal(ctx, oppId, callbacks);
      };
    }
    const enqBtn = document.getElementById("geminiEnqueuePromptBtn");
    if (enqBtn) {
      enqBtn.onclick = async () => {
        const lane = document.getElementById("geminiPromptLaneSelect")?.value || "gemini_app";
        if (root.VentureQueueUI && typeof root.VentureQueueUI.enqueueResearchJob === "function") {
          const out = await root.VentureQueueUI.enqueueResearchJob(ctx, {
            jobType: mode || "research_gap",
            opportunityId: oppId,
            evidenceId: evId || null,
            targetRunner: lane
          }, callbacks);
          if (out && out.ok) dlg.close();
        }
      };
    }
    const enqRunBtn = document.getElementById("geminiEnqueueRunBtn");
    if (enqRunBtn) {
      enqRunBtn.onclick = async () => {
        if (root.VentureQueueUI && typeof root.VentureQueueUI.enqueueResearchJob === "function") {
          const out = await root.VentureQueueUI.enqueueResearchJob(ctx, {
            jobType: mode || "research_gap",
            opportunityId: oppId,
            evidenceId: evId || null,
            targetRunner: "antigravity"
          }, callbacks, { runNow: true });
          if (out && out.ok) dlg.close();
        }
      };
    }
  }

  function _renderPreviewSummary(ctx, prevData) {
    const host = document.getElementById("geminiPreviewHost");
    const commitBtn = document.getElementById("geminiCommitBtn");
    if (!host) return;

    if (!prevData || !prevData.ok) {
      const errs = (prevData && prevData.errors) || ["Invalid Gemini payload."];
      host.innerHTML = `<div class="kt-conflict-box mono">${errs.map((e) => `${_ico("x", 12)} ${_esc(ctx, e)}`).join("<br/>")}</div>`;
      if (commitBtn) commitBtn.disabled = true;
      return;
    }

    const p = prevData.preview;
    const contradictions = p.contradictions || [];
    const newOpps = p.newOpportunities || [];
    const suggLinks = p.suggestedLinks || [];
    const warnings = prevData.warnings || [];
    const before = p.beforeScores || {};
    const after = p.afterScores || {};

    host.innerHTML = `
      <div class="gemini-preview-card">
        <div class="chip-grid">
          <span class="mono-tag tag-emerald">SCHEMA VALID</span>
          <span class="mono-tag tag-cyan">${(p.incomingAtoms || []).length} EVIDENCE ATOMS</span>
          ${newOpps.length ? `<span class="mono-tag tag-cyan">${newOpps.length} NEW OPPORTUNITIES</span>` : ""}
          ${suggLinks.length ? `<span class="mono-tag tag-cyan">${suggLinks.length} CROSS-LINKS</span>` : ""}
          <span class="mono-tag">${(p.suggestedBets || []).length} SUGGESTED BETS</span>
          ${contradictions.length ? `<span class="mono-tag tag-crimson">${_ico("alert", 12)} ${contradictions.length} CONTRADICTION(S) FLAGGED</span>` : `<span class="mono-tag tag-emerald">0 CONTRADICTIONS</span>`}
        </div>
        ${newOpps.length ? `
          <div class="mt-8">
            <div class="micro-meta">New Opportunities to Create</div>
            <ul class="copilot-list mt-8">${newOpps.map((o) => `<li><strong>${_esc(ctx, o.title)}</strong> — ${_esc(ctx, o.target_buyer)}</li>`).join("")}</ul>
          </div>` : ""}
        ${suggLinks.length ? `
          <div class="mt-8">
            <div class="micro-meta">Suggested Cross-Links</div>
            <ul class="copilot-list mt-8">${suggLinks.map((l) => `<li><span class="mono-tag">${_esc(ctx, l.relation)}</span> ${_esc(ctx, l.sourceId)} &rarr; ${_esc(ctx, l.targetId)}</li>`).join("")}</ul>
          </div>` : ""}

        <div class="kt-score-strip mt-8">
          <div class="kt-score-box"><span class="mono-dim">PULL DELTA</span><strong class="mono">${before.market_pull ?? 0} &rarr; ${after.market_pull ?? 0}</strong></div>
          <div class="kt-score-box"><span class="mono-dim">EDGE DELTA</span><strong class="mono">${before.personal_edge ?? 0} &rarr; ${after.personal_edge ?? 0}</strong></div>
          <div class="kt-score-box"><span class="mono-dim">CONFIDENCE</span><strong class="mono">${before.confidence ?? 0}% &rarr; ${after.confidence ?? 0}%</strong></div>
          <div class="kt-score-box"><span class="mono-dim">TARGET</span><strong class="mono">${_esc(ctx, p.opportunityTitle || p.opportunityId)}</strong></div>
        </div>

        ${warnings.length ? `<div class="alert-banner alert-amber mt-8">${warnings.map((w) => _esc(ctx, w)).join("<br/>")}</div>` : ""}

        ${contradictions.length ? `
          <div class="mt-12">
            <div class="mono-dim" style="color:var(--crimson)"><strong>${_ico("alert", 12)} Automatic Contradiction Detection</strong></div>
            ${contradictions.map((c) => `
              <div class="kt-conflict-box mt-8">
                <div><strong>Existing [${_esc(ctx, c.existingConfidence)} · ${_esc(ctx, c.existingId)}]:</strong> ${_esc(ctx, c.existingClaim)}</div>
                <div class="mt-8"><strong>Incoming Conflicting Claim:</strong> ${_esc(ctx, c.incomingClaim)}</div>
                <div class="micro-meta mt-8">${_esc(ctx, c.reason)} &middot; Action: ${_esc(ctx, c.suggestedAction)}</div>
              </div>
            `).join("")}
          </div>` : ""}

        <div class="mt-12">
          <div class="micro-meta">Staged Evidence Atoms Preview</div>
          <ul class="copilot-list mt-8">
            ${(p.incomingAtoms || []).map((a) => `<li><span class="mono-tag">${_esc(ctx, a.confidence)}</span> <span class="mono-tag">Risk ${a.riskWeight}/5</span> ${_esc(ctx, a.claim)}</li>`).join("")}
          </ul>
        </div>
        ${(() => {
          const rp = p.resourcePreview || {};
          const ents = rp.entities || [];
          const ress = rp.resources || [];
          const eqs = rp.equivalenceClasses || [];
          if (!ents.length && !ress.length && !eqs.length) return "";
          return `
        <div class="mt-12">
          <div class="micro-meta">Discovered Entities, Resources &amp; Swap Pools (v1.4)</div>
          <ul class="copilot-list mt-8">
            ${ents.map((e) => { const act = e.matchAction || e.action || "NEW"; return `<li><span class="mono-tag ${act === "NEW" ? "tag-emerald" : "tag-cyan"}">${_esc(ctx, act)}</span> <strong>${_esc(ctx, e.name)}</strong> (${_esc(ctx, e.role)}) · ${e.capabilitiesCount || 0} cap, ${e.needsCount || 0} need, ${e.stageUsagesCount || 0} stage(s)</li>`; }).join("")}
            ${ress.map((r) => { const act = r.matchAction || r.action || "NEW"; return `<li><span class="mono-tag ${act === "NEW" ? "tag-emerald" : "tag-cyan"}">${_esc(ctx, act)}</span> <strong>${_esc(ctx, r.name)}</strong> (${_esc(ctx, r.resourceDomain)} · ${_esc(ctx, r.category)})</li>`; }).join("")}
            ${eqs.map((ec) => { const act = ec.matchAction || ec.action || "NEW"; return `<li><span class="mono-tag tag-violet">${_esc(ctx, act)}</span> Swap Pool: <strong>${_esc(ctx, ec.name)}</strong> (${_esc(ctx, ec.domainKind)})</li>`; }).join("")}
          </ul>
        </div>`;
        })()}
      </div>
    `;
    if (commitBtn) commitBtn.disabled = false;
  }

  const _PREPROCESS_LR = {
    Opinion: { supports: 1.25, refutes: 0.75, neutral: 1.0 },
    Time: { supports: 2.5, refutes: 0.40, neutral: 1.0 },
    Cash: { supports: 6.0, refutes: 0.15, neutral: 1.0 }
  };

  function _computeClientBayesItem(item) {
    const strength = item.commitment_strength === "Cash" ? "Cash" : (item.commitment_strength === "Time" ? "Time" : "Opinion");
    const stance = item.stance === "refutes" || item.stance === "neutral" ? item.stance : "supports";
    const lr = (_PREPROCESS_LR[strength] || _PREPROCESS_LR.Opinion)[stance] ?? 1.0;
    const priorPctRaw = Number(item.priorPct ?? 35);
    const p0 = Math.max(0.05, Math.min(0.95, priorPctRaw / 100));
    const num = p0 * lr;
    const den = num + (1 - p0);
    const p1 = Math.max(0.02, Math.min(0.98, num / Math.max(1e-9, den)));
    const priorPct = Math.round(p0 * 100);
    const posteriorPct = Math.round(p1 * 100);
    const confidenceDelta = posteriorPct - priorPct;

    let proposedConfidence = "Assumed";
    let riskWeight = 3;
    if (stance === "refutes" && (strength === "Time" || strength === "Cash")) {
      proposedConfidence = "Contradicted";
      riskWeight = 5;
    } else if (strength === "Cash" && stance === "supports") {
      proposedConfidence = "Verified";
      riskWeight = 4;
    } else if (strength === "Time" && stance === "supports") {
      proposedConfidence = posteriorPct >= 70 ? "Verified" : "Assumed";
      riskWeight = 4;
    } else if (stance === "refutes") {
      proposedConfidence = "Contradicted";
      riskWeight = 4;
    }

    return {
      ...item,
      commitment_strength: strength,
      stance,
      likelihoodRatio: lr,
      priorPct,
      posteriorPct,
      confidenceDelta,
      proposedConfidence,
      riskWeight
    };
  }

  function _rebuildStagedPayload() {
    if (!stagedPreprocessState || !stagedPreprocessState.ok) return null;
    const updatedItems = (stagedPreprocessState.items || []).map((it) => ({
      ..._computeClientBayesItem(it),
      included: it.included !== false
    }));
    stagedPreprocessState.items = updatedItems;
    const included = updatedItems.filter((it) => it.included);
    const evidenceAtoms = included.map((it) => {
      const cleanClaim = String(it.claim || "").replace(/^\[(?:Opinion|Time|Cash)\s*·[^\]]*\]\s*/i, "").trim();
      const atom = {
        claim: cleanClaim,
        category: it.category || "demand",
        confidence: it.proposedConfidence,
        risk_weight: it.riskWeight || 3,
        evidence_mode: "market",
        stance: it.stance,
        commitment_tier: String(it.commitment_strength || "Opinion").toLowerCase(),
        bayesian_prior_pct: it.priorPct,
        bayesian_posterior_pct: it.posteriorPct
      };
      if (it.belief_id && it.belief_id !== "new_belief" && it.stance === "refutes") {
        atom.contradicts_id = it.belief_id;
      }
      return atom;
    });

    const payload = {
      schema_version: "1.2",
      target_opportunity_id: stagedPreprocessState.opportunityId || null,
      evidence_atoms: evidenceAtoms
    };
    const primary = included[0];
    if (primary && primary.belief_id && primary.belief_id !== "new_belief") {
      payload.belief_id = primary.belief_id;
      payload.verdict = primary.stance === "refutes" ? "refuted" : (primary.stance === "supports" ? "supported" : "inconclusive");
      payload.confidence_delta = primary.confidenceDelta;
      payload.evidence_quotes = included.slice(0, 3).map((x) => x.claim);
    }
    stagedPreprocessState.geminiPayload = payload;
    lastPreviewRawText = JSON.stringify(payload, null, 2);
    return payload;
  }

  function _renderBayesianPreprocessPreview(ctx, out) {
    const host = document.getElementById("geminiPreviewHost");
    const commitBtn = document.getElementById("geminiCommitBtn");
    if (!host) return;
    if (!out || !out.ok) {
      stagedPreprocessState = null;
      host.innerHTML = `<div class="kt-conflict-box mono">${_ico("x", 12)} ${_esc(ctx, (out && out.error) || "Pre-processing failed.")}</div>`;
      if (commitBtn) commitBtn.disabled = true;
      return;
    }

    if (stagedPreprocessState !== out) {
      stagedPreprocessState = {
        ...out,
        items: (out.items || []).map((it) => ({
          ..._computeClientBayesItem(it),
          included: it.included !== false
        }))
      };
    }
    const payload = _rebuildStagedPayload();
    const items = stagedPreprocessState.items || [];
    const includedCount = items.filter((it) => it.included).length;
    const isLocalGemma = stagedPreprocessState.engine === "local_gemma";
    const strengthCls = (s) => (s === "Cash" ? "tag-emerald" : s === "Time" ? "tag-cyan" : "tag-amber");
    const oppIdTarget = stagedPreprocessState.opportunityId || "";
    const availableBeliefs = Array.isArray(stagedPreprocessState.availableBeliefs) && stagedPreprocessState.availableBeliefs.length
      ? stagedPreprocessState.availableBeliefs
      : ((ctx?.state?.evidenceLedger || []).filter((e) => !oppIdTarget || e.opportunityId === oppIdTarget || (e.opportunityIds || []).includes(oppIdTarget)));
    const beliefById = new Map(availableBeliefs.map((b) => [b.id, b]));
    const jsonStr = JSON.stringify(payload, null, 2);

    host.innerHTML = `
      <div class="gemini-preview-card">
        ${!isLocalGemma ? `<div class="alert-banner alert-amber mb-8" role="status">${_ico("alert", 13)} Ollama offline — Heuristic preview (verify before saving)</div>` : ""}
        <div class="chip-grid">
          <span class="mono-tag tag-cyan">MOM-TEST PRE-PROCESSOR</span>
          <span class="mono-tag">${_esc(ctx, isLocalGemma ? `Local Gemma (${stagedPreprocessState.model})` : `Offline Heuristic (${stagedPreprocessState.model})`)}</span>
          <span class="mono-tag tag-emerald">${includedCount}/${items.length} CLAIMS SELECTED</span>
        </div>
        <div class="gemma-preprocess-list mt-8">
          ${items.map((it, idx) => {
            const deltaSign = it.confidenceDelta >= 0 ? `+${it.confidenceDelta}` : String(it.confidenceDelta);
            const stanceCls = it.stance === "refutes" ? "tag-crimson" : (it.stance === "supports" ? "tag-emerald" : "");
            const stanceLabel = it.stance === "refutes" ? "Refutes" : (it.stance === "supports" ? "Supports" : "Neutral");
            const curBid = it.belief_id || "new_belief";
            const hasUnknownExtra = curBid !== "new_belief" && !beliefById.has(curBid);
            const beliefOptsHtml = `
              <option value="new_belief" ${curBid === "new_belief" ? "selected" : ""}>New Belief (35% prior)</option>
              ${hasUnknownExtra ? `<option value="${_esc(ctx, curBid)}" selected>${_esc(ctx, curBid)}${it.mappedClaim ? ` · ${_esc(ctx, String(it.mappedClaim).slice(0, 48))}` : ""}</option>` : ""}
              ${availableBeliefs.map((b) => `<option value="${_esc(ctx, b.id)}" ${curBid === b.id ? "selected" : ""}>[${_esc(ctx, b.confidence || "Unknown")}] ${_esc(ctx, String(b.claim || b.id).slice(0, 56))}</option>`).join("")}
            `;
            return `
              <div class="gemma-preprocess-row ${it.included ? "" : "is-dimmed"}">
                <div class="chip-grid" style="align-items:center">
                  <label class="toggle-pill mono" style="cursor:pointer">
                    <input type="checkbox" data-gemma-include="${idx}" ${it.included ? "checked" : ""} />
                    <span>Include</span>
                  </label>
                  <label class="select-compact mono" style="display:inline-flex;align-items:center;gap:4px">
                    <span>Signal</span>
                    <select data-gemma-strength="${idx}" aria-label="Signal strength for claim ${idx + 1}" style="background:transparent;border:none;color:inherit;font:inherit">
                      <option value="Opinion" ${it.commitment_strength === "Opinion" ? "selected" : ""}>Opinion</option>
                      <option value="Time" ${it.commitment_strength === "Time" ? "selected" : ""}>Time</option>
                      <option value="Cash" ${it.commitment_strength === "Cash" ? "selected" : ""}>Cash</option>
                    </select>
                  </label>
                  <span class="mono-tag ${strengthCls(it.commitment_strength)}" title="Signal strength: ${it.commitment_strength} (Likelihood ratio ${it.likelihoodRatio}×)">${_esc(ctx, it.commitment_strength.toUpperCase())}</span>
                  <label class="select-compact mono" style="display:inline-flex;align-items:center;gap:4px">
                    <span>Stance</span>
                    <select data-gemma-stance="${idx}" aria-label="Stance for claim ${idx + 1}" style="background:transparent;border:none;color:inherit;font:inherit">
                      <option value="supports" ${it.stance === "supports" ? "selected" : ""}>Supports</option>
                      <option value="refutes" ${it.stance === "refutes" ? "selected" : ""}>Refutes</option>
                      <option value="neutral" ${it.stance === "neutral" ? "selected" : ""}>Neutral</option>
                    </select>
                  </label>
                  <label class="select-compact mono" style="display:inline-flex;align-items:center;gap:4px;max-width:260px">
                    <span>Belief</span>
                    <select data-gemma-belief="${idx}" aria-label="Target belief for claim ${idx + 1}" style="background:transparent;border:none;color:inherit;font:inherit;max-width:200px">
                      ${beliefOptsHtml}
                    </select>
                  </label>
                  <span class="mono-tag ${stanceCls}">${_esc(ctx, stanceLabel.toUpperCase())}</span>
                  <span class="mono-tag tag-cyan" title="Bayesian confidence update (${it.likelihoodRatio}× signal)">Confidence: ${it.priorPct}% &rarr; ${it.posteriorPct}% (${deltaSign}%)</span>
                </div>
                <div class="mt-8"><strong>${_esc(ctx, it.claim)}</strong></div>
                <div class="micro-meta">${_esc(ctx, it.rationale)}${it.mappedClaim ? ` · Mapped to: "${_esc(ctx, it.mappedClaim.slice(0, 90))}"` : ""}</div>
              </div>
            `;
          }).join("")}
        </div>
        <details class="mt-8" id="gemmaStagedJsonDetails">
          <summary class="micro-meta" style="cursor:pointer">Inspect staged JSON payload (Schema v1.2)</summary>
          <pre class="help-code-block mt-8" id="gemmaStagedJsonPre">${_esc(ctx, jsonStr)}</pre>
        </details>
        <div class="micro-meta mt-8">Your raw notes remain intact above — click <strong>Save to Workspace</strong> to commit selected claims atomically.</div>
      </div>
    `;

    host.querySelectorAll("[data-gemma-include]").forEach((chk) => {
      chk.addEventListener("change", () => {
        const i = Number(chk.dataset.gemmaInclude);
        if (stagedPreprocessState?.items?.[i]) {
          stagedPreprocessState.items[i].included = chk.checked;
          _renderBayesianPreprocessPreview(ctx, stagedPreprocessState);
        }
      });
    });
    host.querySelectorAll("[data-gemma-strength]").forEach((sel) => {
      sel.addEventListener("change", () => {
        const i = Number(sel.dataset.gemmaStrength);
        if (stagedPreprocessState?.items?.[i]) {
          stagedPreprocessState.items[i].commitment_strength = sel.value;
          _renderBayesianPreprocessPreview(ctx, stagedPreprocessState);
        }
      });
    });
    host.querySelectorAll("[data-gemma-stance]").forEach((sel) => {
      sel.addEventListener("change", () => {
        const i = Number(sel.dataset.gemmaStance);
        if (stagedPreprocessState?.items?.[i]) {
          stagedPreprocessState.items[i].stance = sel.value;
          _renderBayesianPreprocessPreview(ctx, stagedPreprocessState);
        }
      });
    });
    host.querySelectorAll("[data-gemma-belief]").forEach((sel) => {
      sel.addEventListener("change", () => {
        const i = Number(sel.dataset.gemmaBelief);
        const item = stagedPreprocessState?.items?.[i];
        if (!item) return;
        const bid = sel.value || "new_belief";
        item.belief_id = bid;
        if (bid === "new_belief") {
          item.priorConfidence = "Unknown";
          item.priorPct = _PRIOR_BY_CONFIDENCE.Unknown;
          item.mappedClaim = null;
          delete item.contradicts_id;
        } else {
          const targetBelief = beliefById.get(bid);
          const conf = targetBelief?.confidence || "Unknown";
          item.priorConfidence = conf;
          item.priorPct = _PRIOR_BY_CONFIDENCE[conf] ?? 35;
          item.mappedClaim = targetBelief?.claim || null;
        }
        _renderBayesianPreprocessPreview(ctx, stagedPreprocessState);
      });
    });

    if (commitBtn) commitBtn.disabled = includedCount === 0;
  }

  function openGeminiIngestModal(ctx, _defaultOppId, callbacks) {
    const dlg = document.getElementById("geminiIngestDialog");
    const ta = document.getElementById("geminiIngestTextarea");
    const fileIn = document.getElementById("geminiIngestFileInput");
    const dropZone = document.getElementById("geminiDropZone");
    const gemmaBtn = document.getElementById("geminiGemmaPreprocessBtn");
    const prevBtn = document.getElementById("geminiPreviewBtn");
    const commitBtn = document.getElementById("geminiCommitBtn");
    const host = document.getElementById("geminiPreviewHost");
    if (!dlg || !ta) return;

    lastPreviewToken = null;
    lastPreviewRawText = "";
    stagedPreprocessState = null;
    if (host) host.replaceChildren();
    if (commitBtn) commitBtn.disabled = true;

    ta.oninput = () => {
      stagedPreprocessState = null;
      lastPreviewToken = null;
    };

    const runPreview = async () => {
      stagedPreprocessState = null;
      const rawText = ta.value;
      lastPreviewRawText = rawText;
      const res = await fetch("/api/gemini/preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rawText })
      });
      const data = await res.json();
      lastPreviewToken = res.ok && data.ok ? data : null;
      _renderPreviewSummary(ctx, data);
    };

    if (gemmaBtn) {
      gemmaBtn.onclick = async () => {
        const rawText = String(ta.value || "").trim();
        if (rawText.length < 8) {
          _renderBayesianPreprocessPreview(ctx, { ok: false, error: "Paste raw notes, call transcript lines, or an email first (>= 8 chars)." });
          return;
        }
        gemmaBtn.disabled = true;
        const origTxt = gemmaBtn.textContent;
        gemmaBtn.textContent = "PRE-PROCESSING…";
        try {
          const res = await fetch("/api/gemma/preprocess-ingest", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              rawText,
              opportunityId: _defaultOppId || activeDrawerOppId || null,
              profile: "compact_16gb"
            })
          });
          const out = await res.json();
          if (!res.ok || !out.ok) {
            _renderBayesianPreprocessPreview(ctx, { ok: false, error: out.error || "Pre-process failed" });
            return;
          }
          stagedPreprocessState = null;
          _renderBayesianPreprocessPreview(ctx, out);
        } catch (err) {
          _renderBayesianPreprocessPreview(ctx, { ok: false, error: err.message });
        } finally {
          gemmaBtn.disabled = false;
          gemmaBtn.textContent = origTxt;
        }
      };
    }

    if (prevBtn) prevBtn.onclick = runPreview;
    if (commitBtn) {
      commitBtn.onclick = async () => {
        const rawText = stagedPreprocessState?.geminiPayload
          ? JSON.stringify(stagedPreprocessState.geminiPayload)
          : (ta.value || lastPreviewRawText);
        const applyFlips = document.getElementById("geminiFlipContradictedToggle")?.checked !== false;
        const createBets = document.getElementById("geminiCreateBetsToggle")?.checked !== false;
        commitBtn.disabled = true;
        try {
          const res = await fetch("/api/gemini/commit", {
            method: "POST",
            headers: { "Content-Type": "application/json", "X-Aibo-Actor": "gemini" },
            body: JSON.stringify({
              rawText,
              applyContradictionFlips: applyFlips,
              createBets,
              actor: "gemini"
            })
          });
          const out = await res.json();
          if (!res.ok || !out.ok) {
            _renderPreviewSummary(ctx, { ok: false, errors: [out.error || "Commit failed"] });
            return;
          }
          stagedPreprocessState = null;
          dlg.close();
          if (callbacks && typeof callbacks.onReloadDecisionState === "function") {
            await callbacks.onReloadDecisionState();
          }
          _notifyToast("Saved research to workspace", "ok");
        } catch (err) {
          _renderPreviewSummary(ctx, { ok: false, errors: [err.message] });
        }
      };
    }

    if (fileIn) {
      fileIn.onchange = (e) => {
        const f = e.target.files?.[0];
        if (!f) return;
        const r = new FileReader();
        r.onload = () => {
          ta.value = String(r.result || "");
          runPreview();
        };
        r.readAsText(f);
      };
    }

    if (dropZone && !dropZone.dataset.boundDrop) {
      dropZone.dataset.boundDrop = "1";
      dropZone.addEventListener("dragover", (e) => {
        e.preventDefault();
        dropZone.classList.add("drag-over");
      });
      dropZone.addEventListener("dragleave", () => dropZone.classList.remove("drag-over"));
      dropZone.addEventListener("drop", (e) => {
        e.preventDefault();
        dropZone.classList.remove("drag-over");
        const f = e.dataTransfer?.files?.[0];
        if (f) {
          const r = new FileReader();
          r.onload = () => {
            ta.value = String(r.result || "");
            runPreview();
          };
          r.readAsText(f);
        }
      });
    }

    if (!dlg.open) dlg.showModal();
  }

  // ---------- 6. SELF-GRAPH, EVIDENCE, BET & KILL MODALS ----------
  function openSelfGraphModal(ctx, callbacks) {
    const dlg = document.getElementById("selfGraphDialog");
    if (!dlg) return;
    const sg = { ...(ctx.state?.selfGraph || {}) };
    const initCode = String(sg.currencyCode || ctx.currencyCode || "USD").trim().toUpperCase();
    const initFx = Number(sg.fxRateToUsd ?? ctx.fxRateToUsd ?? 1);
    const safeFx = Number.isFinite(initFx) && initFx > 0 ? initFx : 1;
    const working = {
      capitalCeiling: filterState.initialized ? Number(filterState.capitalCeiling) : Number(sg.capitalCeiling ?? 25000),
      runwayMonths: Number(sg.runwayMonths ?? 12),
      weeklyHoursAvailable: filterState.initialized ? Number(filterState.weeklyHoursAvailable) : Number(sg.weeklyHoursAvailable ?? 20),
      paybackHorizonDays: filterState.initialized ? Number(filterState.paybackHorizonDays) : Number(sg.paybackHorizonDays ?? 60),
      riskTolerance: filterState.initialized ? String(filterState.riskTolerance || "balanced") : String(sg.riskTolerance || "balanced"),
      currencyCode: /^[A-Z]{3}$/.test(initCode) ? initCode : "USD",
      fxRateToUsd: safeFx,
      verifiableSkills: Array.isArray(sg.verifiableSkills) ? [...sg.verifiableSkills] : [],
      ownedAssets: Array.isArray(sg.ownedAssets) ? [...sg.ownedAssets] : [],
      socialAgency: Array.isArray(sg.socialAgency) ? [...sg.socialAgency] : [],
      interests: Array.isArray(sg.interests) ? [...sg.interests] : [],
      antiGoals: Array.isArray(sg.antiGoals) ? [...sg.antiGoals] : [],
      groundRealitiesNote: String(sg.groundRealitiesNote || "")
    };

    const errBox = document.getElementById("sgFormError");
    if (errBox) {
      errBox.hidden = true;
      errBox.textContent = "";
    }

    const curSel = document.getElementById("sgCurrencyCode");
    const fxEl = document.getElementById("sgFxRate");
    const fxUnitEl = document.getElementById("sgFxUnitLabel");
    const capSymEl = document.getElementById("sgCapSym");
    const fxPrevEl = document.getElementById("sgFxPreview");
    const supported = typeof ctx.getSupportedCurrencies === "function"
      ? ctx.getSupportedCurrencies()
      : { presets: [{ code: "USD", symbol: "$", label: "US Dollar", defaultFxToUsd: 1 }], others: [], all: [{ code: "USD", symbol: "$", label: "US Dollar", defaultFxToUsd: 1 }] };
    const byCode = new Map((supported.all || []).map((c) => [c.code, c]));
    if (curSel) {
      const fmtCurOpt = (c) => {
        const cleanLbl = String(c.label || c.code).replace(new RegExp(`\\s*\\(${c.code}\\)$`, "i"), "").trim();
        return `<option value="${_esc(ctx, c.code)}">${_esc(ctx, `${c.code} — ${cleanLbl} (${c.symbol})`)}</option>`;
      };
      const presetOpts = (supported.presets || []).map(fmtCurOpt).join("");
      const otherOpts = (supported.others || []).map(fmtCurOpt).join("");
      curSel.innerHTML = `<optgroup label="Common Currencies">${presetOpts}</optgroup>`
        + (otherOpts ? `<optgroup label="All ISO-4217 Currencies">${otherOpts}</optgroup>` : "");
      if (!byCode.has(working.currencyCode)) {
        curSel.insertAdjacentHTML("afterbegin", `<option value="${_esc(ctx, working.currencyCode)}">${_esc(ctx, working.currencyCode)}</option>`);
      }
      curSel.value = working.currencyCode;
    }
    if (fxEl) fxEl.value = String(working.fxRateToUsd);

    const capElInit = document.getElementById("sgCap");
    if (capElInit) capElInit.value = String(Math.round(working.capitalCeiling * working.fxRateToUsd));
    document.getElementById("sgRunway").value = working.runwayMonths;
    document.getElementById("sgHours").value = working.weeklyHoursAvailable;
    document.getElementById("sgPayback").value = working.paybackHorizonDays;
    document.getElementById("sgRisk").value = working.riskTolerance;
    const gnEl = document.getElementById("sgGroundNote");
    if (gnEl) gnEl.value = working.groundRealitiesNote;

    let activeModalFx = working.fxRateToUsd;
    const refreshCurrencyPreview = () => {
      const code = String(curSel?.value || "USD").trim().toUpperCase();
      const entry = byCode.get(code);
      const sym = entry?.symbol || (code === "USD" ? "$" : code);
      const fx = Number(fxEl?.value);
      const validFx = Number.isFinite(fx) && fx > 0 ? fx : 1;
      if (fxUnitEl) fxUnitEl.textContent = code;
      if (capSymEl) capSymEl.textContent = sym;
      if (fxPrevEl) {
        const capDisp = Number(capElInit?.value || 0);
        const capUsd = validFx > 0 ? Math.round(capDisp / validFx) : 0;
        if (code === "USD" && Math.abs(validFx - 1) < 1e-9) {
          fxPrevEl.textContent = `Canonical currency: USD ($${capUsd.toLocaleString("en-US")})`;
        } else {
          let fmtDisp = `${sym}${Math.round(capDisp).toLocaleString("en-US")}`;
          try {
            fmtDisp = new Intl.NumberFormat(entry?.locale, {
              style: "currency",
              currency: code,
              currencyDisplay: "narrowSymbol",
              maximumFractionDigits: 0
            }).format(Math.round(capDisp));
          } catch (_) {}
          fxPrevEl.textContent = `Display: ${fmtDisp} · Canonical SQLite baseline: $${capUsd.toLocaleString("en-US")} (1 USD = ${validFx} ${code})`;
        }
      }
    };
    if (curSel) {
      curSel.onchange = () => {
        const code = String(curSel.value || "USD").trim().toUpperCase();
        const entry = byCode.get(code);
        const curCapDisp = Number(capElInit?.value || 0);
        const curUsd = activeModalFx > 0 ? curCapDisp / activeModalFx : working.capitalCeiling;
        const nextFx = code === "USD"
          ? 1
          : (entry && entry.isPreset && entry.defaultFxToUsd > 0 ? entry.defaultFxToUsd : (code === working.currencyCode ? working.fxRateToUsd : 1));
        activeModalFx = nextFx;
        if (fxEl) fxEl.value = String(nextFx);
        if (capElInit && Number.isFinite(curUsd)) {
          capElInit.value = String(Math.round(curUsd * nextFx));
        }
        refreshCurrencyPreview();
      };
    }
    if (fxEl) {
      fxEl.oninput = () => {
        const nextFx = Number(fxEl.value);
        if (Number.isFinite(nextFx) && nextFx > 0) activeModalFx = nextFx;
        refreshCurrencyPreview();
      };
    }
    if (capElInit) {
      capElInit.oninput = refreshCurrencyPreview;
    }
    refreshCurrencyPreview();

    const renderChips = () => {
      const renderGroup = (id, arr, labelKey) => {
        const host = document.getElementById(id);
        if (!host) return;
        host.innerHTML = arr.length
          ? arr.map((it, idx) => `<span class="mono-tag tag-cyan">${_esc(ctx, typeof it === "object" ? it[labelKey] || it.name : it)} <button type="button" class="chip-x" data-sg-del="${idx}" aria-label="Remove">×</button></span>`).join("")
          : `<span class="mono-dim">None yet</span>`;
        host.querySelectorAll("[data-sg-del]").forEach((btn) => {
          btn.addEventListener("click", () => {
            arr.splice(Number(btn.dataset.sgDel), 1);
            renderChips();
          });
        });
      };
      renderGroup("sgSkillsList", working.verifiableSkills, "name");
      renderGroup("sgAssetsList", working.ownedAssets, "name");
      renderGroup("sgAgencyList", working.socialAgency, "network");
      renderGroup("sgInterestsList", working.interests, "name");
      renderGroup("sgAntiGoalsList", working.antiGoals, "name");
    };
    renderChips();

    document.getElementById("sgAddInterestBtn").onclick = () => {
      const inp = document.getElementById("sgInterestInput");
      const val = inp?.value.trim();
      if (!val) return;
      working.interests.push({ id: `int-${Date.now()}`, name: val, weight: 4 });
      inp.value = "";
      renderChips();
    };
    document.getElementById("sgAddAntiGoalBtn").onclick = () => {
      const inp = document.getElementById("sgAntiGoalInput");
      const val = inp?.value.trim();
      if (!val) return;
      working.antiGoals.push({ id: `ag-${Date.now()}`, name: val });
      inp.value = "";
      renderChips();
    };

    document.getElementById("sgAddSkillBtn").onclick = () => {
      const inp = document.getElementById("sgSkillInput");
      const val = inp.value.trim();
      if (!val) return;
      working.verifiableSkills.push({ id: `sk-${Date.now()}`, name: val, domain: "technical", level: "strong" });
      inp.value = "";
      renderChips();
    };
    document.getElementById("sgAddAssetBtn").onclick = () => {
      const inp = document.getElementById("sgAssetInput");
      const val = inp.value.trim();
      if (!val) return;
      working.ownedAssets.push({ id: `as-${Date.now()}`, name: val, category: "equipment" });
      inp.value = "";
      renderChips();
    };
    document.getElementById("sgAddAgencyBtn").onclick = () => {
      const inp = document.getElementById("sgAgencyInput");
      const val = inp.value.trim();
      if (!val) return;
      working.socialAgency.push({ id: `ag-${Date.now()}`, network: val, accessLevel: "direct", distributionReach: val });
      inp.value = "";
      renderChips();
    };

    [
      ["sgInterestInput", "sgAddInterestBtn"],
      ["sgAntiGoalInput", "sgAddAntiGoalBtn"],
      ["sgSkillInput", "sgAddSkillBtn"],
      ["sgAssetInput", "sgAddAssetBtn"],
      ["sgAgencyInput", "sgAddAgencyBtn"]
    ].forEach(([inputId, btnId]) => {
      const inp = document.getElementById(inputId);
      if (inp) {
        inp.onkeydown = (e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            if (e.isComposing || e.keyCode === 229) return;
            document.getElementById(btnId)?.click();
          }
        };
      }
    });

    document.getElementById("selfGraphForm").onsubmit = async (e) => {
      e.preventDefault();
      const capEl = document.getElementById("sgCap");
      const runwayEl = document.getElementById("sgRunway");
      const hrsEl = document.getElementById("sgHours");
      const payEl = document.getElementById("sgPayback");
      const riskEl = document.getElementById("sgRisk");
      const codeEl = document.getElementById("sgCurrencyCode");
      const fxRateEl = document.getElementById("sgFxRate");

      const capRaw = String(capEl?.value ?? "").trim();
      const runwayRaw = String(runwayEl?.value ?? "").trim();
      const hrsRaw = String(hrsEl?.value ?? "").trim();
      const payRaw = String(payEl?.value ?? "").trim();
      const fxRaw = String(fxRateEl?.value ?? "1").trim();

      const capVal = capRaw === "" ? NaN : Number(capRaw);
      const runwayVal = runwayRaw === "" ? NaN : Number(runwayRaw);
      const hrsVal = hrsRaw === "" ? NaN : Number(hrsRaw);
      const payVal = payRaw === "" ? NaN : Number(payRaw);
      const fxVal = fxRaw === "" ? NaN : Number(fxRaw);
      const currencyCode = String(codeEl?.value || "USD").trim().toUpperCase();

      const errors = [];
      let firstBadEl = null;
      if (!Number.isFinite(capVal) || capVal < 0) {
        errors.push("Capital Ceiling must be a finite number ≥ 0.");
        firstBadEl = firstBadEl || capEl;
      }
      if (!Number.isFinite(fxVal) || fxVal <= 0) {
        errors.push("Exchange Rate (1 USD = ...) must be > 0.");
        firstBadEl = firstBadEl || fxRateEl;
      }
      if (!Number.isFinite(runwayVal) || runwayVal < 0) {
        errors.push("Runway (Months) must be a finite number ≥ 0.");
        firstBadEl = firstBadEl || runwayEl;
      }
      if (!Number.isFinite(hrsVal) || hrsVal < 1 || hrsVal > 80) {
        errors.push("Weekly Hours Available must be between 1 and 80.");
        firstBadEl = firstBadEl || hrsEl;
      }
      if (!Number.isFinite(payVal) || payVal < 1) {
        errors.push("Max Payback Horizon (Days) must be a finite number ≥ 1.");
        firstBadEl = firstBadEl || payEl;
      }

      if (errors.length) {
        if (errBox) {
          errBox.innerHTML = errors.map((msg) => `${_ico("x", 12)} ${_esc(ctx, msg)}`).join("<br/>");
          errBox.hidden = false;
        }
        firstBadEl?.focus();
        return;
      }
      if (errBox) {
        errBox.hidden = true;
        errBox.textContent = "";
      }

      const capUsd = currencyCode === "USD" && Math.abs(fxVal - 1) < 1e-9
        ? Math.round(capVal)
        : Math.round(capVal / fxVal);
      const payload = {
        ...working,
        capitalCeiling: capUsd,
        currencyCode,
        fxRateToUsd: Math.round(fxVal * 10000) / 10000,
        runwayMonths: runwayVal,
        weeklyHoursAvailable: hrsVal,
        paybackHorizonDays: payVal,
        riskTolerance: riskEl.value,
        groundRealitiesNote: document.getElementById("sgGroundNote")?.value.trim() || ""
      };
      syncFilterStateFromSelfGraph(payload);
      if (callbacks && typeof callbacks.onSaveSelfGraph === "function") {
        await callbacks.onSaveSelfGraph(payload);
      }
      dlg.close("save");
      if (!callbacks?.handlesToasts) _notifyToast("Saved limits to workspace", "ok");
    };

    if (!dlg.open) dlg.showModal();
  }

  function openEvidenceModal(ctx, oppId, evId, callbacks) {
    const dlg = document.getElementById("evidenceAtomDialog");
    if (!dlg) return;
    const form = document.getElementById("evidenceAtomForm");
    form.reset();

    const oppSel = document.getElementById("evOppSelect");
    const cands = ctx.state?.candidates || [];
    oppSel.innerHTML = cands.map((c) => `<option value="${_esc(ctx, c.id)}">${_esc(ctx, c.name)}</option>`).join("");

    const existing = evId ? (ctx.state?.evidenceLedger || []).find((x) => x.id === evId) : null;
    document.getElementById("evId").value = existing ? existing.id : "";
    oppSel.value = existing ? existing.opportunityId : (oppId || (cands[0]?.id || ""));
    document.getElementById("evClaim").value = existing ? existing.claim : "";
    document.getElementById("evCategory").value = existing ? existing.category : "demand";
    document.getElementById("evConfidence").value = existing ? existing.confidence : "Unknown";
    document.getElementById("evRiskWeight").value = existing ? existing.riskWeight : 4;
    document.getElementById("evMode").value = existing ? existing.evidenceMode : "desk";
    document.getElementById("evSourceUrl").value = existing ? (existing.sourceUrl || "") : "";

    form.onsubmit = async (e) => {
      e.preventDefault();
      if (!form.checkValidity()) {
        form.reportValidity();
        return;
      }
      const payload = {
        id: document.getElementById("evId").value || undefined,
        opportunityId: oppSel.value,
        claim: document.getElementById("evClaim").value.trim(),
        category: document.getElementById("evCategory").value,
        confidence: document.getElementById("evConfidence").value,
        riskWeight: Number(document.getElementById("evRiskWeight").value) || 3,
        evidenceMode: document.getElementById("evMode").value,
        sourceUrl: document.getElementById("evSourceUrl").value.trim()
      };
      if (callbacks && typeof callbacks.onSaveEvidence === "function") {
        await callbacks.onSaveEvidence(payload);
      }
      dlg.close("save");
      if (!callbacks?.handlesToasts) _notifyToast("Saved evidence to workspace", "ok");
      if (document.getElementById("opportunityDrawerDialog")?.open && oppSel.value) {
        openOpportunityDrawer(ctx, oppSel.value, callbacks);
      }
    };
    if (!dlg.open) dlg.showModal();
  }

  function openValidationBetModal(ctx, oppId, evId, callbacks) {
    const dlg = document.getElementById("validationBetDialog");
    if (!dlg) return;
    const form = document.getElementById("validationBetForm");
    form.reset();

    const oppSel = document.getElementById("betOppSelect");
    const evSel = document.getElementById("betEvSelect");
    const cands = ctx.state?.candidates || [];
    oppSel.innerHTML = cands.map((c) => `<option value="${_esc(ctx, c.id)}">${_esc(ctx, c.name)}</option>`).join("");
    oppSel.value = oppId || (cands[0]?.id || "");

    const populateEvs = () => {
      const targetOid = oppSel.value;
      const evs = (ctx.state?.evidenceLedger || []).filter((e) => e.opportunityId === targetOid || (e.opportunityIds || []).includes(targetOid));
      evSel.innerHTML = `<option value="">-- Optional Linked Evidence --</option>` + evs.map((e) => `<option value="${_esc(ctx, e.id)}">[${_esc(ctx, e.confidence)} Risk ${e.riskWeight}/5] ${_esc(ctx, e.claim.slice(0, 72))}</option>`).join("");
      if (evId) evSel.value = evId;
    };
    oppSel.onchange = populateEvs;
    populateEvs();

    const defDl = new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10);
    document.getElementById("betDeadline").value = defDl;

    form.onsubmit = async (e) => {
      e.preventDefault();
      if (!form.checkValidity()) {
        form.reportValidity();
        return;
      }
      const payload = {
        opportunityId: oppSel.value,
        evidenceId: evSel.value,
        hypothesis: document.getElementById("betHypothesis").value.trim(),
        successMetric: document.getElementById("betMetric").value.trim(),
        deadline: document.getElementById("betDeadline").value || defDl,
        timeBoxHours: Number(document.getElementById("betHours").value) || 4,
        budgetUsd: typeof ctx.fromDisplayMoney === "function"
          ? ctx.fromDisplayMoney(Number(document.getElementById("betBudget").value) || 0)
          : (Number(document.getElementById("betBudget").value) || 0),
        status: "running"
      };
      if (callbacks && typeof callbacks.onSaveValidationBet === "function") {
        await callbacks.onSaveValidationBet(payload);
      }
      dlg.close("save");
      if (!callbacks?.handlesToasts) _notifyToast("Validation bet launched", "ok");
      if (document.getElementById("opportunityDrawerDialog")?.open && oppSel.value) {
        openOpportunityDrawer(ctx, oppSel.value, callbacks);
      }
    };
    if (!dlg.open) dlg.showModal();
  }

  function openKillOpportunityModal(ctx, oppId, callbacks) {
    const dlg = document.getElementById("killOpportunityDialog");
    if (!dlg) return;
    const cand = (ctx.state?.candidates || []).find((c) => c.id === oppId);
    if (!cand) return;

    document.getElementById("killOppId").value = oppId;
    document.getElementById("killOppTitle").textContent = cand.name;
    document.getElementById("killReasonInput").value = cand.killReason || "";
    const kcHost = document.getElementById("killCriteriaCheckboxes");
    const kcs = Array.isArray(cand.killCriteria) ? cand.killCriteria : [];
    kcHost.innerHTML = kcs.length
      ? kcs.map((kc, i) => {
          const txt = typeof kc === "object" ? kc.criterion : String(kc);
          const kid = typeof kc === "object" ? (kc.id || `kc-${i + 1}`) : `kc-${i + 1}`;
          return `<label class="toggle-pill"><input type="checkbox" name="triggeredKc" value="${_esc(ctx, kid)}" /><span>${_esc(ctx, txt)}</span></label>`;
        }).join("")
      : `<div class="mono-dim">No pre-registered kill criteria on this idea — document the fatal reason below.</div>`;

    document.getElementById("killOpportunityForm").onsubmit = async (e) => {
      e.preventDefault();
      const reason = document.getElementById("killReasonInput").value.trim();
      if (!reason) {
        document.getElementById("killReasonInput").setCustomValidity("Kill reason is required.");
        document.getElementById("killReasonInput").reportValidity();
        return;
      }
      document.getElementById("killReasonInput").setCustomValidity("");
      const triggered = Array.from(kcHost.querySelectorAll('input[name="triggeredKc"]:checked')).map((el) => el.value);
      if (callbacks && typeof callbacks.onKillOpportunity === "function") {
        await callbacks.onKillOpportunity(oppId, reason, triggered);
      }
      dlg.close("save");
      document.getElementById("opportunityDrawerDialog")?.close();
      if (!callbacks?.handlesToasts) _notifyToast("Idea moved to Graveyard", "ok");
    };
    if (!dlg.open) dlg.showModal();
  }

  function _resolveGraveyardFalsifyingEvidence(oppId, allEv) {
    const oppAtoms = allEv.filter((e) => e.opportunityId === oppId || (e.opportunityIds || []).includes(oppId));
    const atomById = new Map(allEv.map((e) => [e.id, e]));
    const picked = [];
    const seen = new Set();
    const pushAtom = (atom) => {
      if (!atom || !atom.claim) return;
      const key = atom.id || atom.claim;
      if (seen.has(key)) return;
      seen.add(key);
      picked.push(atom);
    };

    const contradicted = oppAtoms.filter((e) => e.confidence === "Contradicted");
    const explicitRefuters = oppAtoms.filter((e) => String(e.stance || "").toLowerCase() === "refutes" && e.confidence !== "Contradicted");
    for (const ref of explicitRefuters) {
      pushAtom(ref);
    }

    for (const ca of contradicted) {
      const refuters = [];
      if (ca.contradictsId) {
        const directTarget = atomById.get(ca.contradictsId);
        if (directTarget && directTarget.confidence !== "Contradicted") {
          refuters.push(directTarget);
        }
      }
      for (const cand of oppAtoms) {
        if (cand.id === ca.id) continue;
        if (cand.contradictsId === ca.id && (cand.confidence !== "Contradicted" || String(cand.stance || "").toLowerCase() === "refutes")) {
          refuters.push(cand);
        }
      }
      if (refuters.length) {
        refuters.forEach(pushAtom);
      } else {
        pushAtom(ca);
      }
    }
    return picked;
  }

  function _normalizeSalvageManifest(raw, oppId) {
    if (!raw || typeof raw !== "object") return null;
    const src = raw.salvageManifest && typeof raw.salvageManifest === "object" ? raw.salvageManifest : raw;
    if (!("salvagedAssignmentCount" in src) && !("recycledUnits" in src) && !("freedCapitalUsd" in src) && !("newReuseMatches" in src)) {
      return null;
    }
    return {
      killedIdeaId: String(src.killedIdeaId || oppId || ""),
      salvagedAssignmentCount: Number(src.salvagedAssignmentCount || 0),
      recycledUnits: Array.isArray(src.recycledUnits) ? src.recycledUnits : [],
      newReuseMatches: Array.isArray(src.newReuseMatches) ? src.newReuseMatches : [],
      freedCapitalUsd: Number(src.freedCapitalUsd || 0)
    };
  }

  function _resolveGraveyardSalvageManifest(ctx, c) {
    const oppId = String(c?.id || "");
    const rev = ctx?.stateRevision !== undefined && ctx?.stateRevision !== null ? String(ctx.stateRevision) : "__no_rev__";

    if (c?.salvageManifest && typeof c.salvageManifest === "object") {
      const direct = _normalizeSalvageManifest(c.salvageManifest, oppId);
      if (direct) return direct;
    }

    const cached = salvageManifestCache.get(oppId);
    if (cached && cached.rev === rev && cached.manifest) {
      return cached.manifest;
    }

    const state = ctx?.state || {};
    const sas = Array.isArray(state.stageAssignments) ? state.stageAssignments : [];
    const salvagedSas = sas.filter((sa) => sa && sa.ideaId === oppId && String(sa.status || "").toLowerCase() === "salvaged");

    const tagNeedle = `salvaged_from:${oppId}`.toLowerCase();
    const hasSalvageTag = (u) => {
      const tags = Array.isArray(u?.tags) ? u.tags : [];
      if (tags.some((t) => String(t || "").toLowerCase() === tagNeedle)) return true;
      const sfIds = Array.isArray(u?.salvagedFromIdeaIds) ? u.salvagedFromIdeaIds : [];
      return sfIds.includes(oppId);
    };

    const unitMap = new Map();
    const pushUnit = (u) => {
      if (!u || !u.unitKey || unitMap.has(u.unitKey)) return;
      unitMap.set(u.unitKey, u);
    };

    for (const u of ctx?.resourceGraph?.units || []) {
      if (hasSalvageTag(u)) {
        pushUnit({
          unitKey: u.unitKey,
          unitType: u.unitType || "resource",
          unitId: u.id,
          name: u.name || u.id,
          reuseTier: u.reuseTier || "bench"
        });
      }
    }
    for (const r of state.resources || []) {
      if (r && r.id && hasSalvageTag(r)) {
        pushUnit({
          unitKey: `resource:${r.id}`,
          unitType: "resource",
          unitId: r.id,
          name: r.name || r.id,
          reuseTier: r.reuseTier || "bench"
        });
      }
    }
    for (const e of state.entities || []) {
      if (e && e.id && hasSalvageTag(e)) {
        pushUnit({
          unitKey: `entity:${e.id}`,
          unitType: "entity",
          unitId: e.id,
          name: e.name || e.id,
          reuseTier: e.reuseTier || "bench"
        });
      }
    }
    for (const cand of state.candidates || []) {
      if (cand && cand.id && hasSalvageTag(cand)) {
        pushUnit({
          unitKey: `idea:${cand.id}`,
          unitType: "idea",
          unitId: cand.id,
          name: cand.name || cand.id,
          reuseTier: cand.reuseTier || "bench"
        });
      }
    }

    const recycledUnits = Array.from(unitMap.values());
    const recycledKeys = new Set(recycledUnits.map((u) => u.unitKey));

    let freedCapitalUsd = 0;
    if (salvagedSas.length > 0 || recycledUnits.length > 0) {
      for (const sa of salvagedSas) {
        const ce = Number(sa.costEstimate || 0);
        if (ce > 0) freedCapitalUsd += ce;
      }
      const capexItems = Array.isArray(c?.resources?.capexItems) ? c.resources.capexItems : [];
      if (capexItems.length) {
        for (const it of capexItems) {
          const lt = Number(it?.lineTotal || (Number(it?.unitCost || 0) * Number(it?.qty || 1)) || 0);
          const sp = Number(it?.salvagePct ?? c?.econ?.liquidationPct ?? 50);
          if (lt > 0 && sp > 0) freedCapitalUsd += lt * (sp / 100);
        }
      } else if (Number(c?.econ?.capex || 0) > 0) {
        const liq = Number(c?.econ?.liquidationPct ?? 50);
        if (liq > 0) freedCapitalUsd += Number(c.econ.capex) * (liq / 100);
      }
      freedCapitalUsd = Math.round(freedCapitalUsd * 100) / 100;
    }

    let newReuseMatches = [];
    if (recycledKeys.size > 0) {
      let bps = Array.isArray(ctx?.resourceGraph?.reverseCircuits) ? ctx.resourceGraph.reverseCircuits : null;
      if (!bps && root.VentureEngine && typeof root.VentureEngine.synthesizeReverseCircuitsPure === "function") {
        try {
          bps = root.VentureEngine.synthesizeReverseCircuitsPure(state, { limit: 12 }, ctx?.meta || null) || [];
        } catch (_) {
          bps = [];
        }
      }
      if (Array.isArray(bps)) {
        newReuseMatches = bps.filter((bp) => {
          const nks = Array.isArray(bp?.nodeKeys) ? bp.nodeKeys : [];
          return nks.some((nk) => recycledKeys.has(nk));
        });
      }
    }

    return {
      killedIdeaId: oppId,
      salvagedAssignmentCount: salvagedSas.length,
      recycledUnits,
      newReuseMatches,
      freedCapitalUsd
    };
  }

  // ---------- 7. GRAVEYARD LOG VIEW ----------
  function renderGraveyardView(ctx, callbacks) {
    const host = document.getElementById("graveyardRoot");
    if (!host) return;
    const rev = ctx?.stateRevision !== undefined && ctx?.stateRevision !== null ? String(ctx.stateRevision) : "__no_rev__";
    latestGraveyardCtx = ctx;
    latestGraveyardCallbacks = callbacks;
    latestGraveyardRev = rev;
    const killed = _evalAllOpportunities(ctx).filter((x) => x.status === "killed");
    const allEv = ctx.state?.evidenceLedger || [];

    if (!killed.length) {
      host.innerHTML = `
        <div class="panel">
          <h2>Graveyard Log Empty</h2>
          <p class="panel-sub">Zero ideas have been retired yet. When an idea triggers a kill criterion, use <strong>${_ico("skull", 12)} Kill</strong> in its Idea Dossier to archive it permanently with an explicit reason.</p>
        </div>`;
      return;
    }

    const fetchManifestFn = (callbacks && typeof callbacks.fetchSalvageManifest === "function")
      ? callbacks.fetchSalvageManifest
      : (ctx && typeof ctx.fetchSalvageManifest === "function" ? ctx.fetchSalvageManifest : null);

    host.innerHTML = `
      <div class="graveyard-grid">
        ${killed.map((item) => {
          const c = item.candidate;
          const kcs = Array.isArray(c.killCriteria) ? c.killCriteria : [];
          const falsifying = _resolveGraveyardFalsifyingEvidence(c.id, allEv);
          const isOpen = openGraveyardIds.has(c.id);
          const manifest = _resolveGraveyardSalvageManifest(ctx, c);
          const salvCount = Number(manifest.salvagedAssignmentCount || 0);
          const freedUsd = Number(manifest.freedCapitalUsd || 0);
          const recycledUnits = Array.isArray(manifest.recycledUnits) ? manifest.recycledUnits : [];
          const reuseMatches = Array.isArray(manifest.newReuseMatches) ? manifest.newReuseMatches : [];
          const isRecycling = recyclingOppId === c.id;
          const detailsMeta = [
            kcs.length ? `${kcs.length} ${kcs.length === 1 ? "criterion" : "criteria"}` : "",
            falsifying.length ? `${falsifying.length} falsifying` : ""
          ].filter(Boolean).join(" · ");
          return `
            <article class="panel graveyard-card" data-grv-card="${_esc(ctx, c.id)}">
              <div class="panel-head">
                <div>
                  <div class="chip-grid">
                    <span class="mono-tag tag-crimson">Killed · Graveyard</span>
                    <span class="mono-tag">${_esc(ctx, c.track || "General")}</span>
                    <span class="mono-tag grv-salvage-badge">${_ico("recycle", 12)} Salvaged Assets &amp; Bench Reuse</span>
                  </div>
                  <h2 class="mt-8">${_esc(ctx, c.name)}</h2>
                </div>
                <div class="kt-head-actions">
                  <button type="button" class="btn btn-sm btn-ghost" data-grv-inspect="${_esc(ctx, c.id)}">Inspect Tree</button>
                  <button type="button" class="btn btn-sm btn-ghost grv-recycle-btn" data-recycle-opp="${_esc(ctx, c.id)}" ${isRecycling ? "disabled" : ""}>${_ico("recycle", 13)} ${isRecycling ? "Recycling…" : "Recycle to Bench / Reuse"}</button>
                  <button type="button" class="btn btn-sm btn-ghost" data-restore-opp="${_esc(ctx, c.id)}" data-grv-restore="${_esc(ctx, c.id)}">${_ico("refresh", 13)} Restore to Pipeline</button>
                </div>
              </div>
              <div class="kv-box mt-8">
                <span class="kv-k">Why It Died</span>
                <strong style="color:var(--crimson)">${_esc(ctx, c.killReason || "No kill rationale recorded.")}</strong>
              </div>
              <div class="grv-salvage-panel mt-12">
                <div class="grv-salvage-head">
                  <span class="kv-k">Salvage &amp; Bench Manifest</span>
                  <div class="chip-grid">
                    <span class="mono-tag grv-salvage-stat">${salvCount} salvaged slot${salvCount === 1 ? "" : "s"}</span>
                    <span class="mono-tag grv-salvage-stat">Freed ${_esc(ctx, _fmtMoney(ctx, freedUsd))}</span>
                    <span class="mono-tag ${reuseMatches.length ? "tag-emerald" : ""}">${reuseMatches.length} new reuse match${reuseMatches.length === 1 ? "" : "es"}</span>
                  </div>
                </div>
                ${recycledUnits.length ? `
                  <div class="chip-grid mt-8">
                    ${recycledUnits.map((ru) => {
                      const uType = String(ru.unitType || "resource");
                      const uId = String(ru.unitId || ru.id || "");
                      const uName = String(ru.name || uId);
                      const tier = String(ru.reuseTier || "bench").toUpperCase();
                      return `<span class="mono-tag grv-salvage-unit">${_ico(uType === "entity" ? "users" : (uType === "idea" ? "lightbulb" : "box"), 11)} ${_esc(ctx, uName)} · ${_esc(ctx, tier)}</span>`;
                    }).join("")}
                  </div>
                ` : `<div class="micro-meta mt-8">No units currently tagged on the bench — click <strong>Recycle to Bench / Reuse</strong> to harvest linked assets &amp; capabilities.</div>`}
                ${reuseMatches.length ? `
                  <div class="grv-reuse-matches mt-8">
                    <span class="micro-meta">Ready matches:</span>
                    ${reuseMatches.slice(0, 3).map((m) => `<a href="#/resources/radar" class="mono-tag tag-cyan">${_esc(ctx, m.proposedTitle || m.blueprintId || "Blueprint")} (${Number(m.preWiredPct || 0)}%)</a>`).join("")}
                  </div>
                ` : ""}
              </div>
              <details class="graveyard-details mt-12" data-grv-details="${_esc(ctx, c.id)}" ${isOpen ? "open" : ""}>
                <summary>
                  <span>View Original Thesis &amp; Evidence</span>
                  ${detailsMeta ? `<span class="micro-meta">${_esc(ctx, detailsMeta)}</span>` : ""}
                </summary>
                <div class="graveyard-details-body">
                  <div class="kv-box mt-8">
                    <span class="kv-k">Original Thesis &amp; Buyer</span>
                    <div>${_esc(ctx, (c.dossier && c.dossier.problemSolved) || c.whatItIs || "—")}</div>
                    <div class="micro-meta mt-8">Target Buyer: ${_esc(ctx, c.buyer || "—")}</div>
                  </div>
                  ${kcs.length ? `
                    <div class="mt-12">
                      <div class="micro-meta">Kill Criteria Status</div>
                      <div class="chip-grid mt-8">
                        ${kcs.map((kc) => {
                          const txt = typeof kc === "object" ? kc.criterion : String(kc);
                          const trig = typeof kc === "object" && kc.triggered;
                          return `<span class="mono-tag ${trig ? "tag-crimson" : ""}">${trig ? `${_ico("x", 12)} Triggered: ` : ""}${_esc(ctx, txt)}</span>`;
                        }).join("")}
                      </div>
                    </div>` : ""}
                  ${falsifying.length ? `
                    <div class="kt-conflict-box mt-12">
                      <strong>Falsifying Evidence:</strong> ${falsifying.map((f) => _esc(ctx, f.claim)).join(" · ")}
                    </div>` : ""}
                </div>
              </details>
            </article>
          `;
        }).join("")}
      </div>
    `;

    host.querySelectorAll("[data-grv-details]").forEach((det) => {
      det.addEventListener("toggle", () => {
        const id = det.dataset.grvDetails;
        if (!id) return;
        if (det.open) openGraveyardIds.add(id);
        else openGraveyardIds.delete(id);
      });
    });
    host.querySelectorAll("[data-grv-inspect]").forEach((btn) => {
      btn.addEventListener("click", () => openOpportunityDrawer(ctx, btn.dataset.grvInspect, callbacks));
    });
    host.querySelectorAll("[data-recycle-opp]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const oppId = btn.dataset.recycleOpp;
        if (!oppId) return;
        const recycleFn = (callbacks && typeof callbacks.onRecycleOpportunity === "function")
          ? callbacks.onRecycleOpportunity
          : (ctx && typeof ctx.onRecycleOpportunity === "function" ? ctx.onRecycleOpportunity : null);
        if (!recycleFn) return;
        recyclingOppId = oppId;
        renderGraveyardView(ctx, callbacks);
        let recycleOut = null;
        try {
          recycleOut = await recycleFn(oppId);
        } finally {
          recyclingOppId = "";
          const freshCtx = _resolveFreshGraveyardCtx(ctx, latestGraveyardCallbacks || callbacks);
          const freshCallbacks = latestGraveyardCallbacks || callbacks;
          const freshRev = freshCtx?.stateRevision !== undefined && freshCtx?.stateRevision !== null
            ? String(freshCtx.stateRevision)
            : rev;
          const norm = _normalizeSalvageManifest(recycleOut, oppId);
          if (norm) {
            salvageManifestCache.set(oppId, { rev: freshRev, manifest: norm });
          }
          if (typeof document !== "undefined" && document.getElementById("graveyardRoot")) {
            renderGraveyardView(freshCtx, freshCallbacks);
          }
        }
      });
    });
    host.querySelectorAll("[data-restore-opp]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const oppId = btn.dataset.restoreOpp;
        if (!oppId) return;
        const restoreFn = (callbacks && typeof callbacks.onRestoreOpportunity === "function")
          ? callbacks.onRestoreOpportunity
          : (ctx && typeof ctx.onRestoreOpportunity === "function" ? ctx.onRestoreOpportunity : null);
        if (restoreFn) {
          salvageManifestCache.delete(oppId);
          await restoreFn(oppId);
        }
      });
    });

    if (fetchManifestFn) {
      for (const item of killed) {
        const oppId = item.candidate.id;
        if (item.candidate.salvageManifest) continue;
        const cached = salvageManifestCache.get(oppId);
        if (cached && cached.rev === rev) continue;
        if (salvageFetchAttempted.get(oppId) === rev) continue;
        salvageFetchAttempted.set(oppId, rev);
        Promise.resolve(fetchManifestFn(oppId)).then((res) => {
          if (latestGraveyardRev !== rev) return;
          const freshCtx = _resolveFreshGraveyardCtx(ctx, latestGraveyardCallbacks || callbacks);
          const freshRev = freshCtx?.stateRevision !== undefined && freshCtx?.stateRevision !== null
            ? String(freshCtx.stateRevision)
            : rev;
          if (freshRev !== rev) return;
          const norm = _normalizeSalvageManifest(res, oppId);
          if (norm) {
            salvageManifestCache.set(oppId, { rev: freshRev, manifest: norm });
            if (typeof document !== "undefined" && document.getElementById("graveyardRoot")) {
              renderGraveyardView(freshCtx, latestGraveyardCallbacks || callbacks);
            }
          }
        }).catch(() => {});
      }
    }
  }

  root.VentureDecisionUI = {
    filterState,
    isFilterDirty,
    syncFilterStateFromSelfGraph,
    renderConstraintFilterBar,
    renderOverviewParallelAxes,
    renderOpportunityRadar,
    renderNextBestActionQueue,
    renderAssumptionKillTreeHtml,
    bindAssumptionKillTreeEvents,
    openOpportunityDrawer,
    openGeminiPromptModal,
    openGeminiIngestModal,
    openSelfGraphModal,
    openEvidenceModal,
    openValidationBetModal,
    openKillOpportunityModal,
    renderGraveyardView
  };
})(typeof globalThis !== "undefined" ? globalThis : this);
