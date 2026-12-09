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

  function _esc(ctx, str) {
    return ctx && typeof ctx.escapeHtml === "function"
      ? ctx.escapeHtml(str)
      : String(str ?? "").replace(/[&<>"']/g, (m) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[m]));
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

    return cands.map((c) => {
      const status = _oppStatus(c);
      const mcda = Engine && Engine.computeOpportunityMcda
        ? Engine.computeOpportunityMcda(c, sg, evAtoms, bets, profile, buyers, exps)
        : { personal_edge: 50, market_pull: 50, confidence: 20, effort: 50, quadrant: "PRIME_WEDGE", unresolvedContradictions: 0, highestRiskAtomId: null, evidenceCount: 0 };
      const cEval = Engine && Engine.evaluateSelfGraphConstraints
        ? Engine.evaluateSelfGraphConstraints(c, sg, profile)
        : { passes: true, violations: [], metrics: { capitalRequired: 0, weeklyHours: 15, paybackDays: 45, maxUnrecoverableLoss: 0 } };
      return {
        candidate: c,
        status,
        mcda,
        constraints: cEval
      };
    });
  }

  // ---------- 1. PERSISTENT CONSTRAINT FILTER BAR ----------
  function renderConstraintFilterBar(ctx, callbacks) {
    const host = document.getElementById("constraintFilterBar");
    if (!host) return;
    const sg = _effectiveSg(ctx);
    const all = _evalAllOpportunities(ctx).filter((x) => x.status !== "killed");
    const passCnt = all.filter((x) => x.constraints.passes).length;
    const failCnt = all.length - passCnt;
    const baseCapMax = Math.max(50000, Math.ceil(Number(sg.capitalCeiling || 25000) / 5000) * 5000);

    host.innerHTML = `
      <div class="cfb-inner">
        <div class="cfb-brand">
          <span class="cfb-dot ${failCnt > 0 ? "warn" : "ok"}" aria-hidden="true"></span>
          <span class="mono-tag ${passCnt > 0 ? "tag-emerald" : "tag-amber"}">${passCnt} FIT</span>
          ${failCnt > 0 ? `<span class="mono-tag tag-crimson">${failCnt} ${filterState.violationMode === "hide" ? "HIDDEN" : "DIMMED"}</span>` : ""}
        </div>

        <label class="cfb-slider" title="Maximum upfront capital allocation">
          <span>Budget <strong class="mono" id="cfbCapVal">${_esc(ctx, ctx.formatCurrency(filterState.capitalCeiling))}</strong></span>
          <input type="range" id="cfbCapRange" min="0" max="${baseCapMax}" step="500" value="${filterState.capitalCeiling}" />
        </label>

        <label class="cfb-slider" title="Maximum weekly solo hours available">
          <span>Hours <strong class="mono" id="cfbHrsVal">${filterState.weeklyHoursAvailable}h/wk</strong></span>
          <input type="range" id="cfbHrsRange" min="5" max="60" step="1" value="${filterState.weeklyHoursAvailable}" />
        </label>

        <label class="cfb-slider" title="Maximum payback horizon in days">
          <span>Payback <strong class="mono" id="cfbPayVal">${filterState.paybackHorizonDays}d</strong></span>
          <input type="range" id="cfbPayRange" min="15" max="180" step="5" value="${filterState.paybackHorizonDays}" />
        </label>

        <label class="cfb-select">
          <span>Risk</span>
          <select id="cfbRiskSelect" aria-label="Risk Tolerance">
            <option value="conservative" ${filterState.riskTolerance === "conservative" ? "selected" : ""}>Conservative</option>
            <option value="balanced" ${filterState.riskTolerance === "balanced" ? "selected" : ""}>Balanced</option>
            <option value="aggressive" ${filterState.riskTolerance === "aggressive" ? "selected" : ""}>Aggressive</option>
          </select>
        </label>

        <div class="cfb-actions">
          <button type="button" class="btn btn-sm ${filterState.violationMode === "dim" ? "btn-primary" : "btn-ghost"}" id="cfbToggleModeBtn" title="Toggle between dimming or hiding opportunities that violate constraints">
            ${filterState.violationMode === "dim" ? "Dim" : "Hide"}
          </button>
          <button type="button" class="btn btn-sm btn-ghost" id="cfbSaveSelfGraphBtn" title="Persist current filter limits as default Self-Graph bounds">Save</button>
          <button type="button" class="btn btn-sm btn-ghost" id="cfbOpenSelfGraphBtn" title="Edit skills, owned assets, and network leverage">⚙ Limits</button>
        </div>
      </div>
    `;

    const triggerLiveUpdate = () => {
      if (callbacks && typeof callbacks.onFilterChange === "function") {
        callbacks.onFilterChange();
      }
    };

    const capEl = document.getElementById("cfbCapRange");
    const hrsEl = document.getElementById("cfbHrsRange");
    const payEl = document.getElementById("cfbPayRange");
    const riskEl = document.getElementById("cfbRiskSelect");

    capEl?.addEventListener("input", (e) => {
      filterState.capitalCeiling = Number(e.target.value);
      const lbl = document.getElementById("cfbCapVal");
      if (lbl) lbl.textContent = ctx.formatCurrency(filterState.capitalCeiling);
      triggerLiveUpdate();
    });
    hrsEl?.addEventListener("input", (e) => {
      filterState.weeklyHoursAvailable = Number(e.target.value);
      const lbl = document.getElementById("cfbHrsVal");
      if (lbl) lbl.textContent = `${filterState.weeklyHoursAvailable}h/wk`;
      triggerLiveUpdate();
    });
    payEl?.addEventListener("input", (e) => {
      filterState.paybackHorizonDays = Number(e.target.value);
      const lbl = document.getElementById("cfbPayVal");
      if (lbl) lbl.textContent = `${filterState.paybackHorizonDays}d`;
      triggerLiveUpdate();
    });
    riskEl?.addEventListener("change", (e) => {
      filterState.riskTolerance = e.target.value;
      triggerLiveUpdate();
    });
    document.getElementById("cfbToggleModeBtn")?.addEventListener("click", () => {
      filterState.violationMode = filterState.violationMode === "dim" ? "hide" : "dim";
      renderConstraintFilterBar(ctx, callbacks);
      triggerLiveUpdate();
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
      }
    });
    document.getElementById("cfbOpenSelfGraphBtn")?.addEventListener("click", () => {
      openSelfGraphModal(ctx, callbacks);
    });
  }

  // ---------- 2. 2x2 OPPORTUNITY RADAR ----------
  function renderOpportunityRadar(ctx, callbacks) {
    const container = document.getElementById("matrixContainer");
    if (!container) return;

    const all = _evalAllOpportunities(ctx).filter((x) => x.status !== "killed");
    const visible = filterState.violationMode === "hide" ? all.filter((x) => x.constraints.passes) : all;

    const countTag = document.getElementById("ovMatrixCountTag");
    if (countTag) countTag.textContent = `// 2×2 DECISION RADAR (${visible.length} ACTIVE)`;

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
      const pull = Math.max(3, Math.min(97, item.mcda.market_pull));
      const edge = Math.max(3, Math.min(97, item.mcda.personal_edge));
      const conf = item.mcda.confidence;
      const px = padL + (pull / 100) * plotW;
      const py = padT + plotH - (edge / 100) * plotH;
      const r = 7 + (conf / 100) * 13; // 7px..20px
      const baseOp = 0.38 + (conf / 100) * 0.54;
      const dimmed = !item.constraints.passes;
      return {
        item,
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

    const nodesSvg = nodes.map((n) => {
      const it = n.item;
      const c = it.candidate;
      const hasConflict = it.mcda.unresolvedContradictions > 0;
      const fill = n.dimmed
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
      const shortName = String(c.name || c.title || c.id).slice(0, 18) + (String(c.name || "").length > 18 ? "…" : "");
      const flipLeft = n.px > padL + plotW - 110;
      const lblX = flipLeft ? n.px - n.r - 6 : n.px + n.r + 6;
      const anchor = flipLeft ? "end" : "start";

      return `
        <g class="radar-node ${n.dimmed ? "is-dimmed" : ""} ${hasConflict ? "has-conflict" : ""}" tabindex="0" role="button" data-radar-id="${_esc(ctx, c.id)}" aria-label="${_esc(ctx, c.name)}">
          ${hasConflict ? `<circle cx="${n.px.toFixed(1)}" cy="${n.py.toFixed(1)}" r="${(n.r + 4.5).toFixed(1)}" fill="none" stroke="var(--crimson)" stroke-width="1.6" stroke-dasharray="3 2" />` : ""}
          ${n.dimmed ? `<circle cx="${n.px.toFixed(1)}" cy="${n.py.toFixed(1)}" r="${(n.r + 3).toFixed(1)}" fill="none" stroke="var(--muted)" stroke-width="1" stroke-dasharray="2 2" opacity="0.55" />` : ""}
          <circle cx="${n.px.toFixed(1)}" cy="${n.py.toFixed(1)}" r="${n.r.toFixed(1)}" fill="${fill}" fill-opacity="${n.opacity.toFixed(2)}" stroke="${hasConflict ? "var(--crimson)" : "var(--chart-node-stroke)"}" stroke-width="1.4" />
          <text x="${lblX.toFixed(1)}" y="${(n.py + 3.5).toFixed(1)}" text-anchor="${anchor}" class="matrix-dot-label" opacity="${n.dimmed ? "0.45" : "0.95"}">${_esc(ctx, shortName)}</text>
        </g>`;
    }).join("");

    const emptyNotice = nodes.length === 0
      ? `<text x="${midX}" y="${midY}" text-anchor="middle" class="radar-quad-label" fill="var(--muted)">NO ACTIVE OPPORTUNITIES IN CURRENT CONSTRAINT WINDOW</text>`
      : "";

    container.innerHTML = `
      <svg class="matrix-svg radar-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="2 by 2 Opportunity Radar: Market Pull vs Personal Edge sized by Confidence">
        <rect x="${midX}" y="${padT}" width="${plotW * 0.5}" height="${plotH * 0.5}" fill="var(--emerald-soft)" opacity="0.45" />
        <rect x="${padL}" y="${padT}" width="${plotW * 0.5}" height="${plotH * 0.5}" fill="var(--cyan-soft)" opacity="0.28" />
        <rect x="${midX}" y="${midY}" width="${plotW * 0.5}" height="${plotH * 0.5}" fill="var(--amber-soft)" opacity="0.26" />
        <rect x="${padL}" y="${midY}" width="${plotW * 0.5}" height="${plotH * 0.5}" fill="transparent" />

        ${xTicksSvg}
        ${yTicksSvg}
        <rect x="${padL}" y="${padT}" width="${plotW}" height="${plotH}" fill="none" stroke="var(--border-strong)" stroke-width="1.2" />

        <text x="${padL + 10}" y="${padT + 16}" class="radar-quad-label" fill="var(--cyan)">UNFAIR EDGE · TEST PULL</text>
        <text x="${padL + plotW - 10}" y="${padT + 16}" text-anchor="end" class="radar-quad-label" fill="var(--emerald)">PRIME WEDGE · VALIDATE NOW</text>
        <text x="${padL + 10}" y="${padT + plotH - 10}" class="radar-quad-label" fill="var(--muted)">ELIMINATE / DEFER</text>
        <text x="${padL + plotW - 10}" y="${padT + plotH - 10}" text-anchor="end" class="radar-quad-label" fill="var(--amber)">MARKET TRAP · BUILD EDGE</text>

        <text x="${midX}" y="${H - 10}" text-anchor="middle" class="radar-axis-title">MARKET PULL (0–100) &rarr;</text>
        <text x="18" y="${midY}" text-anchor="middle" transform="rotate(-90 18 ${midY})" class="radar-axis-title">PERSONAL EDGE (0–100) &rarr;</text>

        ${emptyNotice}
        ${nodesSvg}
      </svg>
    `;

    const hoverBar = document.getElementById("ovMatrixHoverBar");
    const byId = new Map(nodes.map((n) => [n.item.candidate.id, n.item]));
    container.querySelectorAll("[data-radar-id]").forEach((el) => {
      const oid = el.dataset.radarId;
      el.addEventListener("mouseenter", () => {
        const it = byId.get(oid);
        if (!it || !hoverBar) return;
        const violTxt = it.constraints.passes
          ? `<span style="color:var(--emerald)">CONSTRAINTS PASS</span>`
          : `<span style="color:var(--crimson)">VIOLATION: ${_esc(ctx, it.constraints.violations.map((v) => v.label).join(", "))}</span>`;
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

  // ---------- 2B. OVERVIEW 6D PARALLEL AXES ----------
  function renderOverviewParallelAxes(ctx, callbacks) {
    const container = document.getElementById("matrixContainer");
    if (!container) return;

    const all = _evalAllOpportunities(ctx).filter((x) => x.status !== "killed");
    const visible = filterState.violationMode === "hide" ? all.filter((x) => x.constraints.passes) : all;

    const countTag = document.getElementById("ovMatrixCountTag");
    if (countTag) countTag.textContent = `// 6D PARALLEL AXES (${visible.length} ACTIVE)`;

    const sym = (ctx && ctx.currencySymbol) || "$";
    const Engine = root.VentureEngine;

    const items = visible.map((it) => {
      const c = it.candidate;
      const ue = Engine && Engine.computeUnitEconomics
        ? Engine.computeUnitEconomics(c.econ || {}, ctx.state?.profile)
        : { grossMarginPct: 0 };
      return {
        ...it,
        gmPct: Math.max(0, Math.min(100, Number(ue.grossMarginPct || 0))),
        capK: Number((Number(it.constraints.metrics.capitalRequired || 0) / 1000).toFixed(2)),
        paybackDays: Number(it.constraints.metrics.paybackDays || 45)
      };
    });

    const maxCapK = Math.max(25, Math.ceil(Math.max(filterState.capitalCeiling / 1000, ...items.map((x) => x.capK)) / 5) * 5);
    const maxPayD = Math.max(120, Math.ceil(Math.max(filterState.paybackHorizonDays, ...items.map((x) => x.paybackDays)) / 30) * 30);

    const axes = [
      { key: "market_pull", label: "MARKET PULL", unit: "0–100", min: 0, max: 100, invert: false, fmt: (v) => `${Math.round(v)}`, get: (x) => x.mcda.market_pull },
      { key: "personal_edge", label: "PERS. EDGE", unit: "0–100", min: 0, max: 100, invert: false, fmt: (v) => `${Math.round(v)}`, get: (x) => x.mcda.personal_edge },
      { key: "confidence", label: "CONFIDENCE", unit: "%", min: 0, max: 100, invert: false, fmt: (v) => `${Math.round(v)}%`, get: (x) => x.mcda.confidence },
      { key: "gmPct", label: "GROSS MRG", unit: "%", min: 0, max: 100, invert: false, fmt: (v) => `${Math.round(v)}%`, get: (x) => x.gmPct },
      { key: "capK", label: "RISK CAP", unit: `${sym}k ↓`, min: 0, max: maxCapK, invert: true, fmt: (v) => `${sym}${v.toFixed(1)}k`, get: (x) => x.capK },
      { key: "paybackDays", label: "PAYBACK", unit: "days ↓", min: 0, max: maxPayD, invert: true, fmt: (v) => `${Math.round(v)}d`, get: (x) => x.paybackDays }
    ];

    const W = 680;
    const H = 376;
    const padL = 62;
    const padR = 62;
    const topY = 56;
    const botY = 324;
    const axX = axes.map((_, i) => padL + (i / (axes.length - 1)) * (W - padL - padR));

    const valToY = (val, ax) => {
      const t = Math.max(0, Math.min(1, (val - ax.min) / Math.max(1e-6, ax.max - ax.min)));
      return ax.invert ? topY + t * (botY - topY) : botY - t * (botY - topY);
    };

    const axesSvg = axes.map((ax, i) => {
      const x = axX[i].toFixed(1);
      const topTxt = ax.invert ? ax.fmt(ax.min) : ax.fmt(ax.max);
      const midTxt = ax.fmt((ax.min + ax.max) / 2);
      const botTxt = ax.invert ? ax.fmt(ax.max) : ax.fmt(ax.min);
      const midY = ((topY + botY) / 2).toFixed(1);
      return `
        <line x1="${x}" y1="${topY}" x2="${x}" y2="${botY}" stroke="var(--chart-axis)" stroke-width="1.3" />
        <line x1="${(axX[i] - 5).toFixed(1)}" y1="${topY}" x2="${(axX[i] + 5).toFixed(1)}" y2="${topY}" stroke="var(--chart-axis)" />
        <line x1="${(axX[i] - 3).toFixed(1)}" y1="${midY}" x2="${(axX[i] + 3).toFixed(1)}" y2="${midY}" stroke="var(--chart-axis)" />
        <line x1="${(axX[i] - 5).toFixed(1)}" y1="${botY}" x2="${(axX[i] + 5).toFixed(1)}" y2="${botY}" stroke="var(--chart-axis)" />
        <text x="${x}" y="22" text-anchor="middle" class="matrix-axis-title">${_esc(ctx, ax.label)}</text>
        <text x="${x}" y="36" text-anchor="middle" class="matrix-axis-hint">[${_esc(ctx, ax.unit)}]</text>
        <text x="${(axX[i] + 6).toFixed(1)}" y="${topY + 4}" class="matrix-tick">${_esc(ctx, topTxt)}</text>
        <text x="${(axX[i] + 6).toFixed(1)}" y="${midY}" class="matrix-tick">${_esc(ctx, midTxt)}</text>
        <text x="${(axX[i] + 6).toFixed(1)}" y="${botY + 3}" class="matrix-tick">${_esc(ctx, botTxt)}</text>
      `;
    }).join("") + `
      <text x="${(W / 2).toFixed(1)}" y="${H - 12}" text-anchor="middle" class="matrix-axis-hint">TOP = HIGHER PULL / EDGE / CONFIDENCE / MARGIN &amp; LOWER CAPITAL / FASTER PAYBACK · CLICK ANY STRAND</text>
    `;

    const ordered = [...items].sort((a, b) => (a.constraints.passes ? 1 : 0) - (b.constraints.passes ? 1 : 0));
    const curvesSvg = ordered.map((it, idx) => {
      const c = it.candidate;
      const dimmed = !it.constraints.passes;
      const hasConflict = it.mcda.unresolvedContradictions > 0;
      const stroke = dimmed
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

      const pts = axes.map((ax, ai) => {
        const yRaw = valToY(ax.get(it), ax);
        const jitter = ((idx % 3) - 1) * 1.4;
        return {
          x: axX[ai],
          y: Math.max(topY, Math.min(botY, yRaw + jitter))
        };
      });
      const dPath = root.VentureSpline && typeof root.VentureSpline.naturalCubicSplineToSvgPath === "function"
        ? root.VentureSpline.naturalCubicSplineToSvgPath(pts)
        : "M " + pts.map((pt) => `${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`).join(" L ");

      const shortCode = String(c.name || c.title || c.id).slice(0, 14) + (String(c.name || "").length > 14 ? "…" : "");
      const endPt = pts[pts.length - 1];
      const op = dimmed ? 0.24 : 0.88;
      const sw = dimmed ? 1.5 : 2.3;

      return `
        <g class="ov-parallel-strand ${dimmed ? "is-dimmed" : ""} ${hasConflict ? "has-conflict" : ""}" tabindex="0" role="button" data-parallel-id="${_esc(ctx, c.id)}" aria-label="${_esc(ctx, c.name)}">
          <path d="${dPath}" fill="none" stroke="transparent" stroke-width="11" />
          <path class="ov-parallel-path" d="${dPath}" fill="none" stroke="${stroke}" stroke-width="${sw}" stroke-opacity="${op}" ${dimmed ? 'stroke-dasharray="4 3"' : ""} stroke-linecap="round" />
          ${pts.map((pt) => `<circle cx="${pt.x.toFixed(1)}" cy="${pt.y.toFixed(1)}" r="${dimmed ? 2.4 : 3.2}" fill="${stroke}" fill-opacity="${op}" />`).join("")}
          <text x="${(endPt.x + 8).toFixed(1)}" y="${(endPt.y + 3.5).toFixed(1)}" class="matrix-dot-label" opacity="${dimmed ? "0.45" : "0.95"}">${_esc(ctx, shortCode)}</text>
        </g>
      `;
    }).join("");

    const emptyNotice = items.length === 0
      ? `<text x="${W / 2}" y="${(topY + botY) / 2}" text-anchor="middle" class="radar-quad-label" fill="var(--muted)">NO ACTIVE OPPORTUNITIES IN CURRENT CONSTRAINT WINDOW</text>`
      : "";

    container.innerHTML = `
      <svg class="matrix-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="6D Parallel Axes overview across active venture opportunities">
        ${axesSvg}
        ${emptyNotice}
        ${curvesSvg}
      </svg>
    `;

    const hoverBar = document.getElementById("ovMatrixHoverBar");
    const byId = new Map(items.map((x) => [x.candidate.id, x]));
    container.querySelectorAll("[data-parallel-id]").forEach((el) => {
      const oid = el.dataset.parallelId;
      el.addEventListener("mouseenter", () => {
        const it = byId.get(oid);
        if (!it || !hoverBar) return;
        const violTxt = it.constraints.passes
          ? `<span style="color:var(--emerald)">CONSTRAINTS PASS</span>`
          : `<span style="color:var(--crimson)">VIOLATION: ${_esc(ctx, it.constraints.violations.map((v) => v.label).join(", "))}</span>`;
        hoverBar.innerHTML = `
          <span><strong style="color:var(--ink)">${_esc(ctx, it.candidate.name)}</strong> · ${_esc(ctx, it.status.toUpperCase())}</span>
          <span style="color:var(--cyan)">PULL ${it.mcda.market_pull} · EDGE ${it.mcda.personal_edge} · CONF ${it.mcda.confidence}% · GM ${Math.round(it.gmPct)}% · CAP ${sym}${it.capK.toFixed(1)}k · ${it.paybackDays}d · ${violTxt}</span>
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

  // ---------- 3. NEXT-BEST-ACTION VoI QUEUE ----------
  function renderNextBestActionQueue(ctx, callbacks) {
    const listEl = document.getElementById("actionQueueList");
    if (!listEl) return;

    const Engine = root.VentureEngine;
    const sg = _effectiveSg(ctx);
    const state = ctx.state || {};
    const nba = Engine && Engine.rankNextBestActions
      ? Engine.rankNextBestActions(state.candidates || [], sg, state.evidenceLedger || [], state.validationBets || [], state.profile, state.buyers || [], state.experiments || [])
      : [];

    if (!nba.length) {
      listEl.innerHTML = `<li class="nba-empty"><strong>No active VoI gaps queued</strong><span>Add an Opportunity Node or Evidence Atom (or load sample data in Telemetry) to rank the highest Value-of-Information next move.</span></li>`;
      return;
    }

    listEl.innerHTML = nba.slice(0, 6).map((act, idx) => {
      const isDesk = act.actionType === "gemini_research";
      const confCls = act.confidence === "Contradicted" ? "tag-crimson" : (act.confidence === "Unknown" ? "tag-crimson" : "tag-amber");
      return `
        <li class="nba-card ${act.constraintPasses ? "" : "is-dimmed"}">
          <div class="nba-card-head">
            <span class="mono-tag tag-cyan">#${idx + 1} · VoI ${act.voiScore}</span>
            <span class="mono-tag ${confCls}">${_esc(ctx, act.confidence.toUpperCase())} · R${act.riskWeight}/5</span>
            <button type="button" class="btn-link mono" data-nba-open="${_esc(ctx, act.opportunityId)}">${_esc(ctx, act.opportunityTitle.slice(0, 30))}</button>
          </div>
          <div class="nba-claim">${_esc(ctx, act.claim)}</div>
          <div class="nba-card-actions mt-8">
            ${isDesk
              ? `<button type="button" class="btn btn-sm btn-primary mono" data-nba-research="${_esc(ctx, act.opportunityId)}" data-nba-ev="${_esc(ctx, act.evidenceId)}">✦ RESEARCH THIS GAP</button>
                 <button type="button" class="btn btn-sm btn-ghost mono" data-nba-paste="${_esc(ctx, act.opportunityId)}">📥 PASTE RESULT</button>`
              : `<button type="button" class="btn btn-sm btn-primary mono" data-nba-bet="${_esc(ctx, act.opportunityId)}" data-nba-ev="${_esc(ctx, act.evidenceId)}">🧪 LOG VALIDATION BET</button>
                 <button type="button" class="btn btn-sm btn-ghost mono" data-nba-research="${_esc(ctx, act.opportunityId)}" data-nba-ev="${_esc(ctx, act.evidenceId)}">✦ ASK GEMINI</button>`}
          </div>
        </li>
      `;
    }).join("");

    listEl.querySelectorAll("[data-nba-open]").forEach((btn) => {
      btn.addEventListener("click", () => openOpportunityDrawer(ctx, btn.dataset.nbaOpen, callbacks));
    });
    listEl.querySelectorAll("[data-nba-research]").forEach((btn) => {
      btn.addEventListener("click", () => openGeminiPromptModal(ctx, btn.dataset.nbaResearch, btn.dataset.nbaEv, callbacks));
    });
    listEl.querySelectorAll("[data-nba-paste]").forEach((btn) => {
      btn.addEventListener("click", () => openGeminiIngestModal(ctx, btn.dataset.nbaPaste, callbacks));
    });
    listEl.querySelectorAll("[data-nba-bet]").forEach((btn) => {
      btn.addEventListener("click", () => openValidationBetModal(ctx, btn.dataset.nbaBet, btn.dataset.nbaEv, callbacks));
    });
  }

  // ---------- 4. ASSUMPTION / KILL TREE (DRAWER + DETAIL) ----------
  function renderAssumptionKillTreeHtml(ctx, oppId) {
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

    const statusTone = item.status === "killed" ? "tag-crimson" : (item.status === "validating" || item.status === "active") ? "tag-emerald" : "tag-cyan";

    const colorForAtom = (a) => {
      if (a.confidence === "Verified") return { cls: "kt-green", label: "VERIFIED", pill: "tag-emerald" };
      if (a.confidence === "Contradicted" || (a.confidence === "Unknown" && Number(a.riskWeight || 3) >= 4)) {
        return { cls: "kt-red", label: a.confidence === "Contradicted" ? "CONTRADICTED" : "FATAL UNKNOWN", pill: "tag-crimson" };
      }
      return { cls: "kt-amber", label: String(a.confidence || "ASSUMED").toUpperCase(), pill: "tag-amber" };
    };

    const advisories = cEval.advisories || [];
    const allCands = state.candidates || [];
    const allThoughts = state.thoughts || [];
    const allLinks = (state.ideaLinks || []).filter(
      (lk) => (lk.sourceType === "idea" && lk.sourceId === oppId) || (lk.targetType === "idea" && lk.targetId === oppId)
    );
    const linkedThoughts = allThoughts.filter(
      (t) => t.promotedIdeaId === oppId || (t.linkedIdeaIds || []).includes(oppId)
    );

    const resolveRefLabel = (t, id) => {
      if (t === "thought") {
        const th = allThoughts.find((x) => x.id === id);
        return th ? `⚡ ${th.title}` : id;
      }
      const cd = allCands.find((x) => x.id === id);
      return cd ? `💡 ${cd.name}` : id;
    };

    return `
      <div class="kt-root" data-kt-opp="${_esc(ctx, oppId)}">
        <div class="kt-header">
          <div>
            <div class="chip-grid">
              <span class="mono-tag ${statusTone}">${_esc(ctx, item.status.toUpperCase())}</span>
              <span class="mono-tag">${_esc(ctx, c.track || "General")}</span>
              ${cEval.passes
                ? `<span class="mono-tag tag-emerald">CONSTRAINTS PASS</span>`
                : `<span class="mono-tag tag-crimson">VIOLATES: ${_esc(ctx, cEval.violations.map((v) => v.label).join(" · "))}</span>`}
              ${advisories.map((ad) => `<span class="mono-tag tag-amber">⚠ ANTI-GOAL: ${_esc(ctx, ad.detail)}</span>`).join("")}
            </div>
            <h2 class="mt-8">${_esc(ctx, c.name)}</h2>
            <p class="panel-sub">${_esc(ctx, (c.dossier && c.dossier.problemSolved) || c.whatItIs || "No problem statement yet.")}</p>
            <div class="mono-dim mt-8" style="font-size:11px">TARGET BUYER: <strong>${_esc(ctx, c.buyer || "Unspecified")}</strong> · CAP ${ctx.formatCurrency(cEval.metrics.capitalRequired)} · ${cEval.metrics.weeklyHours}h/wk · PAYBACK ${cEval.metrics.paybackDays}d</div>
          </div>
          <div class="kt-head-actions">
            <button type="button" class="btn btn-sm btn-primary mono" data-kt-research="${_esc(ctx, oppId)}">✦ RESEARCH THIS GAP</button>
            <button type="button" class="btn btn-sm btn-ghost mono" data-kt-paste="${_esc(ctx, oppId)}">📥 PASTE GEMINI JSON</button>
            <button type="button" class="btn btn-sm btn-ghost mono" data-kt-add-ev="${_esc(ctx, oppId)}">+ EVIDENCE</button>
            <button type="button" class="btn btn-sm btn-ghost mono" data-kt-add-bet="${_esc(ctx, oppId)}">+ BET</button>
            <button type="button" class="btn btn-sm btn-ghost mono" data-kt-add-link="${_esc(ctx, oppId)}">🔗 + LINK</button>
            ${item.status !== "killed"
              ? `<button type="button" class="btn btn-sm btn-danger mono" data-kt-kill="${_esc(ctx, oppId)}">☠ KILL</button>`
              : `<button type="button" class="btn btn-sm btn-ghost mono" data-kt-restore="${_esc(ctx, oppId)}">↺ RESTORE</button>`}
          </div>
        </div>

        <div class="kt-score-strip kt-score-strip-5 mt-12">
          <div class="kt-score-box"><span class="mono-dim">MARKET_PULL</span><strong class="mono">${mcda.market_pull}/100</strong></div>
          <div class="kt-score-box"><span class="mono-dim">PERSONAL_EDGE</span><strong class="mono">${mcda.personal_edge}/100</strong></div>
          <div class="kt-score-box"><span class="mono-dim">INTEREST_FIT</span><strong class="mono">${mcda.interest_fit ?? 50}%</strong></div>
          <div class="kt-score-box"><span class="mono-dim">CONFIDENCE</span><strong class="mono">${mcda.confidence}%</strong></div>
          <div class="kt-score-box"><span class="mono-dim">EFFORT_LOAD</span><strong class="mono">${mcda.effort}/100</strong></div>
        </div>

        ${highestAtom ? `
          <div class="kt-spotlight mt-12">
            <div>
              <span class="mono-tag tag-crimson">HIGHEST-RISK ASSUMPTION TO FALSIFY NEXT</span>
              <div class="mt-8"><strong>${_esc(ctx, highestAtom.claim)}</strong></div>
              <div class="mono-dim mt-8" style="font-size:11px">Category: ${highestAtom.category} · Risk ${highestAtom.riskWeight}/5 · Mode: ${highestAtom.evidenceMode}</div>
            </div>
            <div class="kt-head-actions">
              <button type="button" class="btn btn-sm btn-primary mono" data-kt-research="${_esc(ctx, oppId)}" data-kt-ev="${_esc(ctx, highestAtom.id)}">✦ RESEARCH THIS GAP</button>
              <button type="button" class="btn btn-sm btn-ghost mono" data-kt-add-bet="${_esc(ctx, oppId)}" data-kt-ev="${_esc(ctx, highestAtom.id)}">🧪 VALIDATE</button>
            </div>
          </div>` : ""}

        <div class="kt-tree mt-16">
          <div class="kt-branch-label mono">1 // EXPLICIT KILL CRITERIA GATES (${kcList.length})</div>
          <div class="kt-gates-row">
            ${kcList.length ? kcList.map((kc, i) => {
              const txt = typeof kc === "object" ? kc.criterion : String(kc);
              const trig = typeof kc === "object" && kc.triggered;
              return `<div class="kt-gate-node ${trig ? "is-triggered" : ""}">
                <span class="mono-tag ${trig ? "tag-crimson" : "tag-cyan"}">KC${i + 1} ${trig ? "TRIGGERED" : "ARMED"}</span>
                <span>${_esc(ctx, txt)}</span>
              </div>`;
            }).join("") : `<div class="mono-dim">No kill criteria added yet — click Research This Gap to propose falsification thresholds.</div>`}
          </div>

          <div class="kt-branch-label mono mt-16">2 // EVIDENCE LEDGER &amp; DEPENDENCY TREE (${linkedAtoms.length} ATOMS · RED=FATAL/CONTRADICTED · AMBER=ASSUMED · GREEN=VERIFIED)</div>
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
                      <span class="mono-tag">${_esc(ctx, String(a.category || "").toUpperCase())}</span>
                      <span class="mono-tag">RISK ${a.riskWeight}/5</span>
                      <span class="mono-tag">${_esc(ctx, String(a.evidenceMode || "desk").toUpperCase())}</span>
                      ${safeHref ? `<a class="mono-tag tag-cyan" href="${_esc(ctx, safeHref)}" target="_blank" rel="noopener noreferrer">SRC ↗</a>` : ""}
                    </div>
                    <div class="kt-head-actions">
                      ${a.confidence !== "Verified" ? `<button type="button" class="btn btn-sm btn-ghost mono" data-kt-research="${_esc(ctx, oppId)}" data-kt-ev="${_esc(ctx, a.id)}">✦ RESEARCH</button>` : ""}
                      <button type="button" class="btn btn-sm btn-ghost mono" data-kt-add-bet="${_esc(ctx, oppId)}" data-kt-ev="${_esc(ctx, a.id)}">+ BET</button>
                      <button type="button" class="btn btn-sm btn-ghost mono" data-kt-edit-ev="${_esc(ctx, a.id)}">EDIT</button>
                    </div>
                  </div>
                  <div class="kt-atom-claim">${_esc(ctx, a.claim)}</div>
                  ${conflictingAtom ? `<div class="kt-conflict-box mono">⚠ CONTRADICTS [${_esc(ctx, conflictingAtom.id)}]: “${_esc(ctx, conflictingAtom.claim)}”</div>` : ""}
                  ${linkedBets.length ? `
                    <div class="kt-bets-branch">
                      ${linkedBets.map((b) => `
                        <div class="kt-bet-leaf status-${_esc(ctx, b.status)}">
                          <div>
                            <span class="mono-tag ${b.status === "passed" ? "tag-emerald" : b.status === "failed" ? "tag-crimson" : "tag-cyan"}">BET · ${_esc(ctx, b.status.toUpperCase())}</span>
                            <strong>${_esc(ctx, b.hypothesis)}</strong>
                            <div class="mono-dim" style="font-size:11px">Metric: ${_esc(ctx, b.successMetric)} · Cap: ${b.timeBoxHours}h · Due: ${_esc(ctx, b.deadline || "TBD")}${b.outcome ? ` · Outcome: ${_esc(ctx, b.outcome)}` : ""}</div>
                          </div>
                          <div class="kt-head-actions">
                            ${(b.status === "planned" || b.status === "running")
                              ? `<button type="button" class="btn btn-sm btn-ghost mono" data-kt-resolve-bet="${_esc(ctx, b.id)}" data-kt-bet-status="passed">✓ PASS</button>
                                 <button type="button" class="btn btn-sm btn-ghost mono" data-kt-resolve-bet="${_esc(ctx, b.id)}" data-kt-bet-status="failed">✕ FAIL</button>`
                              : ""}
                          </div>
                        </div>`).join("")}
                    </div>` : ""}
                </article>`;
            }).join("") : `<div class="mono-dim">No Evidence atoms linked yet. Click <strong>+ EVIDENCE</strong> or <strong>✦ RESEARCH THIS GAP</strong>.</div>`}
          </div>
          <div class="kt-branch-label mono mt-16">3 // CROSS-REFERENCES &amp; LINKED THOUGHTS (${allLinks.length} LINKS · ${linkedThoughts.length} THOUGHTS)</div>
          <div class="kt-crossref-row">
            ${allLinks.map((lk) => {
              const otherIsTarget = lk.sourceType === "idea" && lk.sourceId === oppId;
              const oType = otherIsTarget ? lk.targetType : lk.sourceType;
              const oId = otherIsTarget ? lk.targetId : lk.sourceId;
              return `
                <button type="button" class="btn btn-sm btn-ghost" ${oType === "idea" ? `data-kt-jump-opp="${_esc(ctx, oId)}"` : `data-kt-jump-thought="${_esc(ctx, oId)}"`}>
                  <span class="mono-tag tag-cyan">${_esc(ctx, lk.relation)}</span>
                  <span>${_esc(ctx, resolveRefLabel(oType, oId))}</span>
                </button>`;
            }).join("")}
            ${linkedThoughts.map((th) => `
              <button type="button" class="btn btn-sm btn-ghost" data-kt-jump-thought="${_esc(ctx, th.id)}">
                <span class="mono-tag tag-amber">THOUGHT</span>
                <span>${_esc(ctx, th.title)}</span>
              </button>
            `).join("")}
            ${!allLinks.length && !linkedThoughts.length ? `<div class="mono-dim">No cross-references yet — click <strong>🔗 + LINK</strong> above to connect related ideas or thoughts.</div>` : ""}
          </div>
        </div>
      </div>
    `;
  }

  function bindAssumptionKillTreeEvents(rootEl, ctx, callbacks) {
    if (!rootEl) return;
    rootEl.querySelectorAll("[data-kt-research]").forEach((btn) => {
      btn.addEventListener("click", () => openGeminiPromptModal(ctx, btn.dataset.ktResearch, btn.dataset.ktEv || null, callbacks));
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
  async function openGeminiPromptModal(ctx, oppId, evId, callbacks) {
    const dlg = document.getElementById("geminiPromptDialog");
    const ta = document.getElementById("geminiPromptTextarea");
    const status = document.getElementById("geminiPromptStatus");
    if (!dlg || !ta) return;

    ta.value = "Compiling Context-In / Schema-Out research bundle…";
    if (status) status.textContent = "Generating prompt…";
    if (!dlg.open) dlg.showModal();

    try {
      const qs = new URLSearchParams({ opportunityId: oppId });
      if (evId) qs.set("evidenceId", evId);
      const res = await fetch(`/api/gemini/prompt?${qs.toString()}`, { cache: "no-store" });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || "Failed to compile prompt");
      ta.value = data.promptText;
      if (navigator.clipboard && navigator.clipboard.writeText) {
        try {
          await navigator.clipboard.writeText(data.promptText);
          if (status) status.textContent = `Copied prompt to clipboard (${data.gapCount} open gap(s) · Schema v${data.schemaVersion}).`;
        } catch (_) {
          if (status) status.textContent = `Prompt ready (${data.gapCount} open gap(s)). Copy manually below.`;
        }
      } else if (status) {
        status.textContent = `Prompt ready (${data.gapCount} open gap(s) · Schema v${data.schemaVersion}).`;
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
          document.execCommand("copy");
          if (status) status.textContent = "Selected prompt text for copy.";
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
  }

  function _renderPreviewSummary(ctx, prevData) {
    const host = document.getElementById("geminiPreviewHost");
    const commitBtn = document.getElementById("geminiCommitBtn");
    if (!host) return;

    if (!prevData || !prevData.ok) {
      const errs = (prevData && prevData.errors) || ["Invalid Gemini payload."];
      host.innerHTML = `<div class="kt-conflict-box mono">${errs.map((e) => `✕ ${_esc(ctx, e)}`).join("<br/>")}</div>`;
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
          ${contradictions.length ? `<span class="mono-tag tag-crimson">⚠ ${contradictions.length} CONTRADICTION(S) FLAGGED</span>` : `<span class="mono-tag tag-emerald">0 CONTRADICTIONS</span>`}
        </div>
        ${newOpps.length ? `
          <div class="mt-8">
            <div class="mono-dim" style="font-size:11px">NEW OPPORTUNITIES TO CREATE</div>
            <ul class="copilot-list mt-8">${newOpps.map((o) => `<li><strong>${_esc(ctx, o.title)}</strong> — ${_esc(ctx, o.target_buyer)}</li>`).join("")}</ul>
          </div>` : ""}
        ${suggLinks.length ? `
          <div class="mt-8">
            <div class="mono-dim" style="font-size:11px">SUGGESTED CROSS-LINKS</div>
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
            <div class="mono-dim" style="font-size:11px;color:var(--crimson)"><strong>⚠ AUTOMATIC CONTRADICTION DETECTION</strong></div>
            ${contradictions.map((c) => `
              <div class="kt-conflict-box mt-8">
                <div><strong>Existing [${_esc(ctx, c.existingConfidence)} · ${_esc(ctx, c.existingId)}]:</strong> ${_esc(ctx, c.existingClaim)}</div>
                <div class="mt-8"><strong>Incoming Conflicting Claim:</strong> ${_esc(ctx, c.incomingClaim)}</div>
                <div class="mono-dim mt-8" style="font-size:10.5px">${_esc(ctx, c.reason)} &middot; Action: ${_esc(ctx, c.suggestedAction)}</div>
              </div>
            `).join("")}
          </div>` : ""}

        <div class="mt-12">
          <div class="mono-dim" style="font-size:11px">STAGED EVIDENCE ATOMS PREVIEW</div>
          <ul class="copilot-list mt-8">
            ${(p.incomingAtoms || []).map((a) => `<li><span class="mono-tag">${_esc(ctx, a.confidence)}</span> <span class="mono-tag">R${a.riskWeight}/5</span> ${_esc(ctx, a.claim)}</li>`).join("")}
          </ul>
        </div>
      </div>
    `;
    if (commitBtn) commitBtn.disabled = false;
  }

  function openGeminiIngestModal(ctx, _defaultOppId, callbacks) {
    const dlg = document.getElementById("geminiIngestDialog");
    const ta = document.getElementById("geminiIngestTextarea");
    const fileIn = document.getElementById("geminiIngestFileInput");
    const dropZone = document.getElementById("geminiDropZone");
    const prevBtn = document.getElementById("geminiPreviewBtn");
    const commitBtn = document.getElementById("geminiCommitBtn");
    const host = document.getElementById("geminiPreviewHost");
    if (!dlg || !ta) return;

    lastPreviewToken = null;
    lastPreviewRawText = "";
    if (host) host.innerHTML = `<div class="mono-dim">Paste Gemini's markdown reply or drop a <code>.json</code>/<code>.md</code> file, then click <strong>PREVIEW &amp; CHECK CONTRADICTIONS</strong>.</div>`;
    if (commitBtn) commitBtn.disabled = true;

    const runPreview = async () => {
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

    if (prevBtn) prevBtn.onclick = runPreview;
    if (commitBtn) {
      commitBtn.onclick = async () => {
        const rawText = ta.value || lastPreviewRawText;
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
          dlg.close();
          if (callbacks && typeof callbacks.onReloadDecisionState === "function") {
            await callbacks.onReloadDecisionState();
          }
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
    const working = {
      capitalCeiling: Number(sg.capitalCeiling ?? filterState.capitalCeiling),
      runwayMonths: Number(sg.runwayMonths ?? 12),
      weeklyHoursAvailable: Number(sg.weeklyHoursAvailable ?? filterState.weeklyHoursAvailable),
      paybackHorizonDays: Number(sg.paybackHorizonDays ?? filterState.paybackHorizonDays),
      riskTolerance: String(sg.riskTolerance || filterState.riskTolerance || "balanced"),
      verifiableSkills: Array.isArray(sg.verifiableSkills) ? [...sg.verifiableSkills] : [],
      ownedAssets: Array.isArray(sg.ownedAssets) ? [...sg.ownedAssets] : [],
      socialAgency: Array.isArray(sg.socialAgency) ? [...sg.socialAgency] : [],
      interests: Array.isArray(sg.interests) ? [...sg.interests] : [],
      antiGoals: Array.isArray(sg.antiGoals) ? [...sg.antiGoals] : [],
      groundRealitiesNote: String(sg.groundRealitiesNote || "")
    };

    document.getElementById("sgCap").value = working.capitalCeiling;
    document.getElementById("sgRunway").value = working.runwayMonths;
    document.getElementById("sgHours").value = working.weeklyHoursAvailable;
    document.getElementById("sgPayback").value = working.paybackHorizonDays;
    document.getElementById("sgRisk").value = working.riskTolerance;
    const gnEl = document.getElementById("sgGroundNote");
    if (gnEl) gnEl.value = working.groundRealitiesNote;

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

    document.getElementById("selfGraphForm").onsubmit = async (e) => {
      e.preventDefault();
      const payload = {
        ...working,
        capitalCeiling: Number(document.getElementById("sgCap").value) || 0,
        runwayMonths: Number(document.getElementById("sgRunway").value) || 1,
        weeklyHoursAvailable: Number(document.getElementById("sgHours").value) || 1,
        paybackHorizonDays: Number(document.getElementById("sgPayback").value) || 1,
        riskTolerance: document.getElementById("sgRisk").value,
        groundRealitiesNote: document.getElementById("sgGroundNote")?.value.trim() || ""
      };
      syncFilterStateFromSelfGraph(payload);
      if (callbacks && typeof callbacks.onSaveSelfGraph === "function") {
        await callbacks.onSaveSelfGraph(payload);
      }
      dlg.close("save");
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
      evSel.innerHTML = `<option value="">-- Optional Linked Evidence --</option>` + evs.map((e) => `<option value="${_esc(ctx, e.id)}">[${_esc(ctx, e.confidence)} R${e.riskWeight}] ${_esc(ctx, e.claim.slice(0, 72))}</option>`).join("");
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
        budgetUsd: Number(document.getElementById("betBudget").value) || 0,
        status: "running"
      };
      if (callbacks && typeof callbacks.onSaveValidationBet === "function") {
        await callbacks.onSaveValidationBet(payload);
      }
      dlg.close("save");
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
      : `<div class="mono-dim">No pre-registered kill criteria on this wedge — document the fatal reason below.</div>`;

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
    };
    if (!dlg.open) dlg.showModal();
  }

  // ---------- 7. GRAVEYARD LOG VIEW ----------
  function renderGraveyardView(ctx, callbacks) {
    const host = document.getElementById("graveyardRoot");
    if (!host) return;
    const killed = _evalAllOpportunities(ctx).filter((x) => x.status === "killed");
    const allEv = ctx.state?.evidenceLedger || [];

    if (!killed.length) {
      host.innerHTML = `
        <div class="panel">
          <h2>Graveyard Log Empty</h2>
          <p class="panel-sub">Zero opportunities have been killed yet. When an Opportunity triggers a <code>kill_criterion</code>, use <strong>☠ KILL</strong> in its Kill Tree to archive it permanently with an explicit <code>kill_reason</code>.</p>
        </div>`;
      return;
    }

    host.innerHTML = `
      <div class="graveyard-grid">
        ${killed.map((item) => {
          const c = item.candidate;
          const kcs = Array.isArray(c.killCriteria) ? c.killCriteria : [];
          const falsifying = allEv.filter((e) => (e.opportunityId === c.id || (e.opportunityIds || []).includes(c.id)) && e.confidence === "Contradicted");
          return `
            <article class="panel graveyard-card">
              <div class="panel-head">
                <div>
                  <div class="chip-grid">
                    <span class="mono-tag tag-crimson">KILLED · GRAVEYARD</span>
                    <span class="mono-tag">${_esc(ctx, c.track || "General")}</span>
                  </div>
                  <h2 class="mt-8">${_esc(ctx, c.name)}</h2>
                </div>
                <div class="kt-head-actions">
                  <button type="button" class="btn btn-sm btn-ghost mono" data-grv-inspect="${_esc(ctx, c.id)}">INSPECT TREE</button>
                  <button type="button" class="btn btn-sm btn-ghost mono" data-grv-restore="${_esc(ctx, c.id)}">↺ RESTORE</button>
                </div>
              </div>
              <div class="kv-box mt-8">
                <span class="kv-k">KILL_REASON (WHY THIS WEDGE DIED)</span>
                <strong style="color:var(--crimson)">${_esc(ctx, c.killReason || "No kill rationale recorded.")}</strong>
              </div>
              <div class="kv-box mt-8">
                <span class="kv-k">ORIGINAL THESIS &amp; BUYER</span>
                <div>${_esc(ctx, (c.dossier && c.dossier.problemSolved) || c.whatItIs || "—")}</div>
                <div class="mono-dim mt-8" style="font-size:11px">Target Buyer: ${_esc(ctx, c.buyer || "—")}</div>
              </div>
              ${kcs.length ? `
                <div class="mt-12">
                  <div class="mono-dim" style="font-size:11px">KILL CRITERIA STATUS</div>
                  <div class="chip-grid mt-8">
                    ${kcs.map((kc) => {
                      const txt = typeof kc === "object" ? kc.criterion : String(kc);
                      const trig = typeof kc === "object" && kc.triggered;
                      return `<span class="mono-tag ${trig ? "tag-crimson" : ""}">${trig ? "✗ TRIGGERED: " : ""}${_esc(ctx, txt)}</span>`;
                    }).join("")}
                  </div>
                </div>` : ""}
              ${falsifying.length ? `
                <div class="kt-conflict-box mt-12">
                  <strong>Falsifying Evidence:</strong> ${falsifying.map((f) => _esc(ctx, f.claim)).join(" · ")}
                </div>` : ""}
            </article>
          `;
        }).join("")}
      </div>
    `;

    host.querySelectorAll("[data-grv-inspect]").forEach((btn) => {
      btn.addEventListener("click", () => openOpportunityDrawer(ctx, btn.dataset.grvInspect, callbacks));
    });
    host.querySelectorAll("[data-grv-restore]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        if (callbacks && typeof callbacks.onRestoreOpportunity === "function") {
          await callbacks.onRestoreOpportunity(btn.dataset.grvRestore);
        }
      });
    });
  }

  root.VentureDecisionUI = {
    filterState,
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
