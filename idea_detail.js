(function (root) {
  "use strict";

  const openDrawerKeys = new Set();
  const userToggledDrawerKeys = new Set();
  const openActualsForms = new Set();
  /** @type {Map<string, { rev: any, data: Record<string, any> }>} */
  const varianceCacheByIdea = new Map();
  /** @type {Map<string, Record<string, any>>} */
  const cccOverridesByIdea = new Map();
  /** @type {Map<string, number>} */
  const cccSimGenByIdea = new Map();

  function _cleanRound(val, digits = 2) {
    const f = 10 ** digits;
    return Math.round((Number(val) + Number.EPSILON) * f) / f;
  }

  /**
   * Computes client-side modeled-vs-actual circuit variance matching domain_service.compute_circuit_variance().
   * @param {string} ideaId
   * @param {UiContext | null | undefined} ctx
   * @returns {Record<string, any>}
   */
  function computeClientCircuitVariance(ideaId, ctx) {
    const state = ctx?.state || {};
    const cands = Array.isArray(state.candidates) ? state.candidates : [];
    const cand = cands.find((x) => x.id === ideaId);
    const entitiesById = new Map((state.entities || []).map((e) => [e.id, e]));
    const resourcesById = new Map((state.resources || []).map((r) => [r.id, r]));
    const ideaAssignments = (state.stageAssignments || []).filter((sa) => sa && sa.ideaId === ideaId);

    const hops = ideaAssignments.map((sa) => {
      const modeledCostUsd = Math.max(0, Number(sa.costEstimate || 0));
      const ent = sa.assigneeType === "entity" ? entitiesById.get(sa.assigneeId) : null;
      const res = sa.assigneeType === "resource" ? resourcesById.get(sa.assigneeId) : null;
      const modeledLeadDays = ent ? Math.max(0, Number(ent.leadTimeDays || 0)) : 0;

      const rawCost = /** @type {any} */ (sa).actualUnitCost ?? /** @type {any} */ (sa).actual_unit_cost;
      const rawLead = /** @type {any} */ (sa).actualLeadDays ?? /** @type {any} */ (sa).actual_lead_days;
      const rawNote = /** @type {any} */ (sa).actualSourceNote ?? /** @type {any} */ (sa).actual_source_note ?? "";
      const rawVerified = /** @type {any} */ (sa).actualVerifiedAt ?? /** @type {any} */ (sa).actual_verified_at ?? "";

      const actualUnitCost = rawCost !== null && rawCost !== undefined && String(rawCost).trim() !== "" && Number.isFinite(Number(rawCost))
        ? Number(rawCost)
        : null;
      const actualLeadDays = rawLead !== null && rawLead !== undefined && String(rawLead).trim() !== "" && Number.isFinite(Number(rawLead))
        ? Number(rawLead)
        : null;
      const hasActualCost = actualUnitCost !== null;
      const hasActualLead = actualLeadDays !== null;
      const effectiveCostUsd = hasActualCost ? actualUnitCost : modeledCostUsd;
      const costVarianceUsd = hasActualCost ? _cleanRound(actualUnitCost - modeledCostUsd, 2) : 0;
      const costVariancePct = hasActualCost
        ? (modeledCostUsd > 0 ? _cleanRound(((actualUnitCost - modeledCostUsd) / modeledCostUsd) * 100, 1) : (actualUnitCost > 0 ? 100 : 0))
        : 0;
      const leadTimeVarianceDays = hasActualLead ? _cleanRound(actualLeadDays - modeledLeadDays, 1) : 0;

      let calibrationStatus = "uncalibrated";
      if (hasActualCost || hasActualLead) {
        if ((hasActualCost && costVariancePct > 10) || (hasActualLead && leadTimeVarianceDays > 3)) {
          calibrationStatus = "cost_overrun";
        } else if ((hasActualCost && costVariancePct < -5) || (hasActualLead && leadTimeVarianceDays < -2)) {
          calibrationStatus = "faster_cheaper";
        } else {
          calibrationStatus = "verified_on_track";
        }
      }

      return {
        assignmentId: sa.id,
        stage: sa.stage || "build",
        assigneeType: sa.assigneeType,
        assigneeId: sa.assigneeId,
        assigneeName: ent?.name || res?.name || sa.assigneeId,
        modeledCostUsd: _cleanRound(modeledCostUsd, 2),
        modeledLeadDays: _cleanRound(modeledLeadDays, 1),
        actualUnitCost,
        actualLeadDays,
        actualSourceNote: String(rawNote || ""),
        actualVerifiedAt: String(rawVerified || ""),
        hasActualCost,
        hasActualLead,
        effectiveCostUsd: _cleanRound(effectiveCostUsd, 2),
        costVarianceUsd,
        costVariancePct,
        leadTimeVarianceDays,
        calibrationStatus
      };
    });

    const totalModeledCostUsd = _cleanRound(hops.reduce((s, h) => s + h.modeledCostUsd, 0), 2);
    const totalActualOrEstCostUsd = _cleanRound(hops.reduce((s, h) => s + h.effectiveCostUsd, 0), 2);
    const calibratedModeledCostUsd = hops.filter((h) => h.hasActualCost).reduce((s, h) => s + h.modeledCostUsd, 0);
    const calibratedHopCount = hops.filter((h) => h.hasActualCost || h.hasActualLead).length;
    const calibrationPct = totalModeledCostUsd > 0
      ? _cleanRound((calibratedModeledCostUsd / totalModeledCostUsd) * 100, 1)
      : (hops.length > 0 ? _cleanRound((calibratedHopCount / hops.length) * 100, 1) : 0);
    const netCostDriftPct = totalModeledCostUsd > 0
      ? _cleanRound(((totalActualOrEstCostUsd - totalModeledCostUsd) / totalModeledCostUsd) * 100, 1)
      : (totalActualOrEstCostUsd > 0 ? 100 : 0);
    const netLeadTimeDriftDays = _cleanRound(hops.reduce((s, h) => s + h.leadTimeVarianceDays, 0), 1);

    const ideaTitle = String(cand?.name || "").trim().toLowerCase();
    let linkedLedgerOutflowUsd = 0;
    let linkedLedgerInflowUsd = 0;
    for (const tx of state.ledger || []) {
      if (!tx) continue;
      const hay = `${tx.item || ""} ${tx.notes || ""}`.toLowerCase();
      const matched = tx.ideaId === ideaId || hay.includes(ideaId.toLowerCase()) || (ideaTitle.length >= 6 && hay.includes(ideaTitle));
      if (matched) {
        linkedLedgerOutflowUsd += Number(tx.outflow || 0);
        linkedLedgerInflowUsd += Number(tx.inflow || 0);
      }
    }
    const linkedBeliefSignals = (state.beliefUpdates || []).filter(
      (b) => b && b.linkedIdeaId === ideaId && (b.sourceType === "vendor_rfq" || b.sourceType === "buyer_call")
    );

    return {
      ok: true,
      ideaId,
      calibrationPct,
      totalModeledCostUsd,
      totalActualOrEstCostUsd,
      netCostDriftPct,
      netLeadTimeDriftDays,
      linkedLedgerOutflowUsd: _cleanRound(linkedLedgerOutflowUsd, 2),
      linkedLedgerInflowUsd: _cleanRound(linkedLedgerInflowUsd, 2),
      linkedBeliefSignals,
      hops
    };
  }

  function _calibrationBadgeMeta(status) {
    if (status === "cost_overrun") return { label: "Overrun", cls: "tag-crimson" };
    if (status === "faster_cheaper") return { label: "Faster · Cheaper", cls: "tag-emerald" };
    if (status === "verified_on_track") return { label: "Verified · On Track", cls: "tag-emerald" };
    return { label: "Uncalibrated", cls: "tag-amber" };
  }

  function ico(name, size = 13) {
    return root.AiboIcons?.svg?.(name, { size }) || "";
  }

  /**
   * @param {CashCycleSimulation | null} sim
   * @param {UiContext} ctx
   * @returns {string}
   */
  function buildCashCurveSvg(sim, ctx) {
    const curve = Array.isArray(sim?.dailyCashCurve) ? sim.dailyCashCurve : [];
    const padL = 16;
    const padR = 16;
    const padTop = 14;
    const padBot = 24;
    const width = 840;
    const height = 132;
    const plotW = width - padL - padR;
    const plotH = height - padTop - padBot;

    if (!curve.length) {
      const midY = padTop + plotH / 2;
      return `
        <svg class="det-ccc-svg" viewBox="0 0 840 132" role="img" aria-label="90-day cumulative cash conversion curve">
          <line class="det-ccc-zero-line" x1="${padL}" y1="${midY.toFixed(1)}" x2="${width - padR}" y2="${midY.toFixed(1)}" stroke-dasharray="4 3" />
          <text class="det-ccc-axis-lbl" x="${padL}" y="124">D0</text>
          <text class="det-ccc-axis-lbl" x="${(padL + plotW / 3).toFixed(1)}" y="124" text-anchor="middle">D30</text>
          <text class="det-ccc-axis-lbl" x="${(padL + (2 * plotW) / 3).toFixed(1)}" y="124" text-anchor="middle">D60</text>
          <text class="det-ccc-axis-lbl" x="${width - padR}" y="124" text-anchor="end">D90</text>
        </svg>`;
    }

    const vals = curve.map((p) => Number(p.cumulativeCashUsd || 0));
    let minV = Math.min(0, ...vals);
    let maxV = Math.max(0, ...vals);
    if (Math.abs(maxV - minV) < 1e-6) {
      minV = -100;
      maxV = 100;
    }
    const span = maxV - minV;
    const xOf = (day) => padL + (Math.max(0, Math.min(90, Number(day || 0))) / 90) * plotW;
    const yOf = (val) => padTop + ((maxV - val) / span) * plotH;
    const zeroY = yOf(0);

    const pts = curve.map((p) => ({
      x: xOf(p.day),
      y: yOf(Number(p.cumulativeCashUsd || 0))
    }));
    const linePath = pts.map((pt, idx) => `${idx === 0 ? "M" : "L"} ${pt.x.toFixed(2)} ${pt.y.toFixed(2)}`).join(" ");
    const firstX = pts[0].x.toFixed(2);
    const lastX = pts[pts.length - 1].x.toFixed(2);
    const areaPath = `${linePath} L ${lastX} ${zeroY.toFixed(2)} L ${firstX} ${zeroY.toFixed(2)} Z`;

    const isDeficit = Boolean(sim?.cashStalled) || Number(sim?.endingCashDay90Usd || 0) < 0;
    const toneCls = isDeficit ? "is-deficit" : "is-surplus";

    const peakDay = Math.max(0, Math.min(curve.length - 1, Number(sim?.peakDrawDay || 0)));
    const peakPt = curve[peakDay] || curve[0];
    const peakCx = xOf(peakPt.day).toFixed(2);
    const peakCy = yOf(Number(peakPt.cumulativeCashUsd || 0)).toFixed(2);
    const endPt = curve[curve.length - 1];
    const endCx = xOf(endPt.day).toFixed(2);
    const endCy = yOf(Number(endPt.cumulativeCashUsd || 0)).toFixed(2);

    const fmtVal = (v) => (typeof ctx?.formatCurrency === "function" ? ctx.formatCurrency(v) : `$${Math.round(Number(v || 0))}`);
    const tip = `Peak Draw: ${fmtVal(sim?.peakWorkingCapitalDrawUsd || 0)} @ D${peakDay} · Day-90: ${fmtVal(sim?.endingCashDay90Usd || 0)}`;
    const dayTicks = [0, 15, 30, 45, 60, 75, 90];

    return `
      <svg class="det-ccc-svg ${toneCls}" viewBox="0 0 840 132" role="img" aria-label="90-day cumulative cash conversion curve (${ctx.escapeHtml ? ctx.escapeHtml(tip) : tip})">
        <title>${ctx.escapeHtml ? ctx.escapeHtml(tip) : tip}</title>
        <path class="det-ccc-area ${toneCls}" d="${areaPath}" />
        <line class="det-ccc-zero-line" x1="${padL}" y1="${zeroY.toFixed(2)}" x2="${width - padR}" y2="${zeroY.toFixed(2)}" stroke-dasharray="4 3" />
        <path class="det-ccc-curve ${toneCls}" d="${linePath}" fill="none" />
        ${Number(sim?.peakWorkingCapitalDrawUsd || 0) > 0 ? `<circle class="det-ccc-peak-dot" cx="${peakCx}" cy="${peakCy}" r="3.8" />` : ""}
        <circle class="det-ccc-end-dot ${toneCls}" cx="${endCx}" cy="${endCy}" r="3.8" />
        ${dayTicks.map((d) => {
          const anchor = d === 0 ? "start" : (d === 90 ? "end" : "middle");
          return `<text class="det-ccc-axis-lbl" x="${xOf(d).toFixed(1)}" y="124" text-anchor="${anchor}">D${d}</text>`;
        }).join("")}
      </svg>`;
  }

  /**
   * @param {CashCycleSimulation | null} sim
   * @param {UiContext} ctx
   * @returns {string}
   */
  function renderCashCycleLiveHtml(sim, ctx) {
    if (!sim) {
      return `<div class="mono-dim">Cash-Conversion Cycle simulator requires VentureEngine.</div>`;
    }
    const fmt = (v) => (typeof ctx?.formatCurrency === "function" ? ctx.formatCurrency(v) : `$${Math.round(Number(v || 0))}`);
    const bd = sim.bufferDelta || {};
    const peakSaved = Number(bd.peakDrawSavedUsd || 0);
    const endGain = Number(bd.endingCashGainUsd || 0);
    const hasDelta = Math.abs(peakSaved) > 0.01 || Math.abs(endGain) > 0.01;
    const bufferDeltaText = hasDelta
      ? `${endGain >= 0 ? "+" : ""}${fmt(endGain)} Day-90 (${peakSaved >= 0 ? "-" : "+"}${fmt(Math.abs(peakSaved))} draw)`
      : `Margin ${fmt(bd.capitalBufferMarginUsd ?? 0)}`;
    const cadenceLabel = humanizeToken(String(sim.effectiveTerms?.billingCadence || "one_time"));

    let statusBadgeHtml = `<span class="mono-tag tag-cyan">${ico("banknote", 12)} Funded Working Capital</span>`;
    if (sim.cashStalled) {
      statusBadgeHtml = `<span class="mono-tag det-ccc-badge-stalled">${ico("alert", 12)} CASH_STALLED</span>`;
    } else if (sim.isNegativeWorkingCapital) {
      statusBadgeHtml = `<span class="mono-tag det-ccc-badge-surplus">${ico("trending-up", 12)} Negative Working Capital</span>`;
    } else if (!sim.passesCapitalCeiling) {
      statusBadgeHtml = `<span class="mono-tag tag-crimson">${ico("alert", 12)} Exceeds Capital Ceiling</span>`;
    }

    const negWcBadgeHtml = sim.isNegativeWorkingCapital && sim.cashStalled
      ? `<span class="mono-tag det-ccc-badge-surplus">${ico("trending-up", 12)} Negative Working Capital</span>`
      : "";

    const day90Color = Number(sim.endingCashDay90Usd || 0) >= 0 ? "var(--tone-cash-surplus-fg)" : "var(--tone-cash-stalled-fg)";
    const cccTone = sim.isNegativeWorkingCapital ? "var(--tone-cash-surplus-fg)" : (sim.cashStalled ? "var(--tone-cash-stalled-fg)" : "var(--ink)");

    return `
      <div class="det-ccc-badges chip-grid">
        ${statusBadgeHtml}
        ${negWcBadgeHtml}
        <span class="mono-tag">Cadence: ${ctx.escapeHtml(cadenceLabel)}</span>
        ${Number(sim.totalCreditInterestUsd || 0) > 0 ? `<span class="mono-tag tag-amber">90d Interest: ${fmt(sim.totalCreditInterestUsd)}</span>` : ""}
      </div>
      <div class="det-ccc-kpis mt-8">
        <div class="det-ccc-kpi">
          <span class="det-ccc-kpi-k">CCC</span>
          <strong class="det-ccc-kpi-v mono" style="color:${cccTone}">${sim.cashConversionCycleDays}d</strong>
        </div>
        <div class="det-ccc-kpi">
          <span class="det-ccc-kpi-k">DIO</span>
          <strong class="det-ccc-kpi-v mono">${sim.daysInventoryAndBuild}d</strong>
        </div>
        <div class="det-ccc-kpi">
          <span class="det-ccc-kpi-k">DSO</span>
          <strong class="det-ccc-kpi-v mono">${sim.daysSalesOutstanding}d</strong>
        </div>
        <div class="det-ccc-kpi">
          <span class="det-ccc-kpi-k">DPO</span>
          <strong class="det-ccc-kpi-v mono">${sim.daysPayableOutstanding}d</strong>
        </div>
        <div class="det-ccc-kpi">
          <span class="det-ccc-kpi-k">Peak Draw</span>
          <strong class="det-ccc-kpi-v mono">${fmt(sim.peakWorkingCapitalDrawUsd)} <span class="mono-dim">@ D${sim.peakDrawDay}</span></strong>
        </div>
        <div class="det-ccc-kpi">
          <span class="det-ccc-kpi-k">Day-90 Cash</span>
          <strong class="det-ccc-kpi-v mono" style="color:${day90Color}">${fmt(sim.endingCashDay90Usd)}</strong>
        </div>
        <div class="det-ccc-kpi det-ccc-kpi-wide">
          <span class="det-ccc-kpi-k">Buffer Delta</span>
          <strong class="det-ccc-kpi-v mono">${ctx.escapeHtml(bufferDeltaText)}</strong>
        </div>
      </div>
      <div class="det-ccc-svg-wrap mt-8">
        ${buildCashCurveSvg(sim, ctx)}
      </div>`;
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
    FIELD_NOTE: "Field Note",
    VENDOR_QUOTE: "Vendor Quote",
    TECHNICAL: "Technical",
    OBJECTION: "Objection",
    DECISION: "Decision",
    RAW_MATERIAL: "Raw Material",
    COMPONENT: "Component",
    EQUIPMENT: "Equipment",
    WORKING_CAPITAL: "Working Capital"
  };

  function humanizeToken(raw) {
    const s = String(raw || "").trim();
    if (!s) return "—";
    const upper = s.toUpperCase();
    if (HUMAN_LABEL_MAP[s]) return HUMAN_LABEL_MAP[s];
    if (HUMAN_LABEL_MAP[upper]) return HUMAN_LABEL_MAP[upper];
    if (/^[A-Za-z0-9]+(?:_[A-Za-z0-9]+)+$/.test(s)) {
      return s
        .toLowerCase()
        .replace(/_/g, " ")
        .replace(/\b\w/g, (m) => m.toUpperCase());
    }
    return s;
  }

  const CIRCUIT_VERDICT_META = Object.freeze({
    CLOSED_PROFITABLE: { label: "Closed · Profitable", cssClass: "is-closed-profitable" },
    INTERNAL_DEMAND_SATISFIED: { label: "Closed · Internal Sub-Idea", cssClass: "is-internal-satisfied" },
    CLOSED_FRAGILE: { label: "Closed · Fragile", cssClass: "is-closed-fragile" },
    CASH_STALLED: { label: "Cash Stalled", cssClass: "is-cash-stalled" },
    OPEN_NO_SUPPLY: { label: "Open · No Supply", cssClass: "is-open-no-supply" },
    OPEN_NO_DEMAND: { label: "Open · No Demand", cssClass: "is-open-no-demand" }
  });

  function renderIdeaDetail(ctx, ideaId) {
    const host = document.getElementById("ideaDetailRoot");
    if (!host) return;

    const item = ctx.evaluated.find((x) => x.candidate.id === ideaId);
    if (!item) {
      host.innerHTML = `
        <div class="panel">
          <h1>Idea Not Found</h1>
          <p class="panel-sub">Candidate ID <code>${ctx.escapeHtml(ideaId || "")}</code> does not exist in SQLite.</p>
          <a class="btn btn-primary mono mt-12" href="#/ideas">← Back to Idea Atlas</a>
        </div>`;
      return;
    }

    const c = item.candidate;
    const ev = item.eval;
    const d = c.dossier || {};
    const bp = d.ballpark || {};
    const swot = d.swot || {};
    const fr = d.fourRisks || { desirability: "MED", viability: "MED", feasibility: "MED", channelSafety: "LOW" };
    const { econ, calc } = ctx.getCandidateEconSnapshot(c);
    const ceil = ev.capitalCeiling || { unlockedCeiling: 2000000, theoreticalCeiling: 2000000, breachAllowed: false };
    const entities = ctx.state.entities || [];
    const entityById = new Map(entities.map((e) => [e.id, e]));
    const links = c.linkedEntities || [];
    const supplyLinks = links.filter((l) => ["supplier", "vendor", "distributor"].includes(l.relation));
    const buyerLinks = links.filter((l) => ["buyer", "integrator"].includes(l.relation));
    const seq = Array.isArray(d.integrationSequence) ? d.integrationSequence : [];
    const notes = (ctx.state.ideaNotes || []).filter((n) => n.ideaId === c.id);
    const sources = Array.isArray(c.sources) ? c.sources : [];

    const reasonDescriptions =
      ctx.meta?.knockouts?.limitPolicy?.outOfLimitsReasons ||
      root.VentureEngine?.LIMIT_POLICY?.outOfLimitsReasons ||
      {};
    const isMeta = c.ideaKind === "meta";
    const isOutOfLimits = ev.limitStatus === "OUT_OF_LIMITS";
    const limitReasons = Array.isArray(ev.limitReasons) ? ev.limitReasons : [];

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
      ? `<span class="mono-tag suspect-badge ${suspectTone}" title="${ctx.escapeHtml(suspect.reason || "Flagged by local Gemma 4 K1/K3/K4 pre-screener")}">${ico("alert", 12)} GEMMA4 ${ctx.escapeHtml(suspectCodes)} SUSPECT</span>`
      : "";
    const buyerResolved = typeof ctx.resolveTargetBuyer === "function"
      ? ctx.resolveTargetBuyer(c)
      : { text: c.buyer || "Not specified", inferred: false };
    const buyerDisplayHtml = `${ctx.escapeHtml(buyerResolved.text)}${buyerResolved.inferred ? ` <span class="inferred-tag mono" title="Inferred from ${ctx.escapeHtml(buyerResolved.source || "wedge")}">(inferred)</span>` : ""}`;
    const heur = Engine && typeof Engine.computeHeuristicDetails === "function"
      ? Engine.computeHeuristicDetails(c, ctx.state.profile, ctx.state.buyers)
      : { scores: c.scores || {}, rawScore: ev.rawScore, breakdown: [], conservative: ev.conservative, effectiveGate0Cost: 0, coherenceWarnings: ev.coherenceWarnings || [] };
    const breakdown = Engine && typeof Engine.computeExpenseBreakdown === "function"
      ? Engine.computeExpenseBreakdown(c, ctx.state.profile)
      : {
          oneTimeCapex: { items: [], itemCount: 0, isItemized: false, itemizedTotal: 0, econCapex: Number(econ.capex || 0), effectiveTotal: Number(econ.capex || 0), delta: 0, salvageable: Math.round((Number(econ.capex || 0) * Number(econ.liquidationPct ?? 50)) / 100), paybackMonths: calc.capexPaybackMonths },
          recurringPerUnit: { items: [], itemCount: 0, isItemized: false, itemizedBomTotal: 0, rawMaterialTotal: 0, componentTotal: 0, econLandedBom: Number(econ.landedBom || 0), bomDelta: 0, outsourcedMfg: Number(econ.outsourcedMfg || 0), pkgShip: Number(econ.pkgShip || 0), scrapPct: Number(econ.scrapPct ?? 5), scrapWarranty: 0, variableCost: calc.variableCost, sellPrice: Number(econ.sellPrice || 0), contributionMargin: calc.contributionMargin, grossMarginPct: calc.grossMarginPct, targetMonthlyUnits: Number(econ.targetMonthlyUnits || 0), monthlyBomRunRate: 0, monthlyVariableSpend: 0 },
          workingCapital: { items: [], itemCount: 0, isItemized: false, itemizedTotal: 0, econInitialInventory: Number(econ.initialInventory || 0), delta: 0, liquidationPct: Number(econ.liquidationPct ?? 50), totalCapitalAtRisk: calc.totalCapitalAtRisk, recoverable: calc.recoverableAmount, maxUnrecoverableLoss: calc.maxUnrecoverableLoss },
          reconciliation: { status: "LEGACY_FALLBACK", isLegacyFallback: true, capexDelta: 0, bomDelta: 0, workingCapitalDelta: 0, missingGroups: [] },
          isLegacyFallback: true,
          totalItemCount: 0
        };
    const liveRepo = Engine && typeof Engine.buildResourceRepository === "function"
      ? Engine.buildResourceRepository(ctx.state.candidates || [], ctx.state.resources || [])
      : (ctx.state.resources || []);
    const repoByNkey = new Map();
    const repoById = new Map();
    for (const r of liveRepo) {
      if (r.normalizedKey) repoByNkey.set(r.normalizedKey, r);
      if (r.id) repoById.set(r.id, r);
    }
    const resolveRepoRec = (item) => repoByNkey.get(item.normalizedKey) || repoById.get(item.resourceId) || null;
    const renderSharedPill = (item) => {
      const rec = resolveRepoRec(item);
      const rid = rec ? rec.id : item.resourceId;
      const cnt = rec ? Number(rec.dependentCount || 1) : 1;
      const tone = cnt >= 3 ? "tag-emerald" : cnt === 2 ? "tag-cyan" : "";
      return `<a class="mono-tag dep-count-badge ${tone}" href="#/resources/${encodeURIComponent(rid)}" title="Inspect cross-project dependencies in Resource Repository">Shared: ${cnt} ${cnt === 1 ? "project" : "projects"}</a>`;
    };
    const renderSrcCell = (item) => {
      const safeHref = ctx.safeUrl(item.sourceUrl || "");
      return safeHref
        ? `<a class="mono-tag tag-cyan" href="${ctx.escapeHtml(safeHref)}" target="_blank" rel="noopener noreferrer">Source ↗</a>`
        : `<span class="mono-dim">—</span>`;
    };

    const curSym = ctx.escapeHtml(ctx.currencySymbol || "$");
    const bdCap = breakdown.oneTimeCapex;
    const bdBom = breakdown.recurringPerUnit;
    const bdWc = breakdown.workingCapital;
    const bdRec = breakdown.reconciliation;
    const fmtSignedDelta = (n) => (n >= 0 ? `+${ctx.formatCurrency(n)}` : ctx.formatCurrency(n));

    let expStatusCls = "tag-cyan";
    let expStatusText = "Aggregate Economics";
    if (bdRec.status === "RECONCILED") {
      expStatusCls = "tag-emerald";
      expStatusText = `Itemized & Reconciled (${breakdown.totalItemCount} items)`;
    } else if (bdRec.status === "DELTA_WARN") {
      expStatusCls = "tag-amber";
      const dParts = [];
      if (bdRec.capexExceedsWarn) dParts.push(`CapEx ${fmtSignedDelta(bdRec.capexDelta)}`);
      if (bdRec.bomExceedsWarn) dParts.push(`BoM ${fmtSignedDelta(bdRec.bomDelta)}`);
      if (bdRec.workingCapitalExceedsWarn) dParts.push(`WC ${fmtSignedDelta(bdRec.workingCapitalDelta)}`);
      expStatusText = `Itemized Delta (${dParts.join(" · ") || "Check Totals"})`;
    } else if (bdRec.status === "PARTIAL_ITEMIZED") {
      expStatusCls = "tag-cyan";
      expStatusText = `Partially Itemized (${breakdown.totalItemCount} items)`;
    }

    const capexPanelBody = bdCap.isItemized
      ? `
        <div tabindex="0" role="region" aria-label="One-Time CapEx and Equipment Items" class="table-wrapper mt-8">
          <table class="data-table expense-table">
            <thead>
              <tr>
                <th scope="col">Equipment / Tooling &amp; Spec</th>
                <th scope="col">Category</th>
                <th scope="col">Qty</th>
                <th scope="col">Unit Cost (${curSym})</th>
                <th scope="col">Line Total (${curSym})</th>
                <th scope="col">Salvage / OTS</th>
                <th scope="col">Shared Across Projects</th>
                <th scope="col">Source</th>
              </tr>
            </thead>
            <tbody>
              ${bdCap.items
                .map(
                  (it) => `
                <tr>
                  <td data-label="Equipment"><strong>${ctx.escapeHtml(it.name)}</strong>${it.spec ? `<div class="task-sub">${ctx.escapeHtml(it.spec)}</div>` : ""}${it.notes ? `<div class="task-sub">${ctx.escapeHtml(it.notes)}</div>` : ""}</td>
                  <td data-label="Category"><span class="mono-tag tag-amber">${ctx.escapeHtml(humanizeToken(it.category || "equipment"))}</span></td>
                  <td data-label="Qty" class="mono">${it.qty} ${ctx.escapeHtml(it.unit || "unit")}</td>
                  <td data-label="Unit Cost" class="mono">${ctx.formatCurrency(it.unitCost)}</td>
                  <td data-label="Line Total" class="mono"><strong>${ctx.formatCurrency(it.lineTotal)}</strong></td>
                  <td data-label="Salvage / OTS" class="mono">${it.salvagePct}% · ${it.isOts ? "OTS" : "Custom"}</td>
                  <td data-label="Shared">${renderSharedPill(it)}</td>
                  <td data-label="Source">${renderSrcCell(it)}</td>
                </tr>`
                )
                .join("")}
            </tbody>
          </table>
        </div>`
      : `<div class="legacy-fallback-banner mt-8">
          <div>
            <strong>Aggregate CapEx: ${ctx.formatCurrency(bdCap.econCapex)}</strong>
            <div class="task-sub">Using Baseline CapEx until itemized Gate 1–2 equipment &amp; tooling lines are added.</div>
          </div>
          <span class="mono-tag">Salvage Est: ${ctx.formatCurrency(bdCap.salvageable)}</span>
        </div>`;

    const targetMoUnits = Number(bdBom.targetMonthlyUnits || 0);
    const bomPanelBody = bdBom.isItemized
      ? `
        <div tabindex="0" role="region" aria-label="Recurring Per-Unit Raw Materials and Components" class="table-wrapper mt-8">
          <table class="data-table expense-table">
            <thead>
              <tr>
                <th scope="col">Raw Material / Component &amp; Spec</th>
                <th scope="col">Category</th>
                <th scope="col">Qty / Unit</th>
                <th scope="col">Unit Cost (${curSym})</th>
                <th scope="col">Per-Unit Total (${curSym})</th>
                <th scope="col">Monthly @ ${targetMoUnits} u/mo</th>
                <th scope="col">Shared Across Projects</th>
                <th scope="col">Source</th>
              </tr>
            </thead>
            <tbody>
              ${bdBom.items
                .map((it) => {
                  const catUpper = String(it.category || "component").toUpperCase();
                  const catCls = it.category === "raw_material" ? "tag-emerald" : "tag-cyan";
                  const moSpend = Math.round(Number(it.lineTotal || 0) * targetMoUnits);
                  return `
                <tr>
                  <td data-label="Item"><strong>${ctx.escapeHtml(it.name)}</strong>${it.spec ? `<div class="task-sub">${ctx.escapeHtml(it.spec)}</div>` : ""}${it.notes ? `<div class="task-sub">${ctx.escapeHtml(it.notes)}</div>` : ""}</td>
                  <td data-label="Category"><span class="mono-tag ${catCls}">${ctx.escapeHtml(humanizeToken(catUpper))}</span></td>
                  <td data-label="Qty / Unit" class="mono">${it.qty} ${ctx.escapeHtml(it.unit || "pcs")}</td>
                  <td data-label="Unit Cost" class="mono">${ctx.formatCurrency(it.unitCost)}</td>
                  <td data-label="Per-Unit Total" class="mono"><strong>${ctx.formatCurrency(it.lineTotal)}</strong></td>
                  <td data-label="Monthly" class="mono">${ctx.formatCurrency(moSpend)}</td>
                  <td data-label="Shared">${renderSharedPill(it)}</td>
                  <td data-label="Source">${renderSrcCell(it)}</td>
                </tr>`;
                })
                .join("")}
            </tbody>
            <tfoot>
              <tr>
                <td colspan="4" class="mono">Raw Materials Subtotal</td>
                <td class="mono"><strong>${ctx.formatCurrency(bdBom.rawMaterialTotal)}</strong></td>
                <td class="mono">${ctx.formatCurrency(Math.round(bdBom.rawMaterialTotal * targetMoUnits))}</td>
                <td colspan="2" class="mono-dim">Category: Raw Material</td>
              </tr>
              <tr>
                <td colspan="4" class="mono">Components Subtotal</td>
                <td class="mono"><strong>${ctx.formatCurrency(bdBom.componentTotal)}</strong></td>
                <td class="mono">${ctx.formatCurrency(Math.round(bdBom.componentTotal * targetMoUnits))}</td>
                <td colspan="2" class="mono-dim">Category: Component</td>
              </tr>
              <tr>
                <td colspan="4" class="mono">Outsourced Mfg (PCBA / Machining / Assembly)</td>
                <td class="mono">${ctx.formatCurrency(bdBom.outsourcedMfg)}</td>
                <td class="mono">${ctx.formatCurrency(Math.round(bdBom.outsourcedMfg * targetMoUnits))}</td>
                <td colspan="2" class="mono-dim">Per-unit labor</td>
              </tr>
              <tr>
                <td colspan="4" class="mono">Pkg &amp; Ship</td>
                <td class="mono">${ctx.formatCurrency(bdBom.pkgShip)}</td>
                <td class="mono">${ctx.formatCurrency(Math.round(bdBom.pkgShip * targetMoUnits))}</td>
                <td colspan="2" class="mono-dim">Per-unit fulfillment</td>
              </tr>
              <tr>
                <td colspan="4" class="mono">Scrap/Warranty (${bdBom.scrapPct}%)</td>
                <td class="mono">${ctx.formatCurrency(bdBom.scrapWarranty)}</td>
                <td class="mono">${ctx.formatCurrency(Math.round(bdBom.scrapWarranty * targetMoUnits))}</td>
                <td colspan="2" class="mono-dim">Reserve on direct cost</td>
              </tr>
              <tr class="expense-total-row">
                <td colspan="4" class="mono"><strong>Total Variable Cost / Unit</strong></td>
                <td class="mono"><strong>${ctx.formatCurrency(bdBom.variableCost)}</strong></td>
                <td class="mono"><strong>${ctx.formatCurrency(bdBom.monthlyVariableSpend)}</strong></td>
                <td colspan="2" class="mono">Baseline BoM ${ctx.formatCurrency(bdBom.econLandedBom)} (${fmtSignedDelta(bdBom.bomDelta)} delta)</td>
              </tr>
            </tfoot>
          </table>
        </div>`
      : `<div class="legacy-fallback-banner mt-8">
          <div>
            <strong>Aggregate Landed BoM: ${ctx.formatCurrency(bdBom.econLandedBom)}/unit + Mfg ${ctx.formatCurrency(bdBom.outsourcedMfg)} + Pkg ${ctx.formatCurrency(bdBom.pkgShip)} + Scrap ${bdBom.scrapPct}% → Variable Cost ${ctx.formatCurrency(bdBom.variableCost)}/unit</strong>
            <div class="task-sub">Using Baseline BoM until itemized raw materials &amp; components are added.</div>
          </div>
          <span class="mono-tag">Monthly BoM: ${ctx.formatCurrency(bdBom.monthlyBomRunRate)}</span>
        </div>`;

    const wcPanelBody = bdWc.isItemized
      ? `
        <div tabindex="0" role="region" aria-label="Initial Inventory and Working Capital Items" class="table-wrapper mt-8">
          <table class="data-table expense-table">
            <thead>
              <tr>
                <th scope="col">Buffer / Inventory Lot &amp; Spec</th>
                <th scope="col">Category</th>
                <th scope="col">Qty</th>
                <th scope="col">Unit Cost (${curSym})</th>
                <th scope="col">Line Total (${curSym})</th>
                <th scope="col">Salvage / OTS</th>
                <th scope="col">Shared Across Projects</th>
                <th scope="col">Source</th>
              </tr>
            </thead>
            <tbody>
              ${bdWc.items
                .map(
                  (it) => `
                <tr>
                  <td data-label="Buffer"><strong>${ctx.escapeHtml(it.name)}</strong>${it.spec ? `<div class="task-sub">${ctx.escapeHtml(it.spec)}</div>` : ""}${it.notes ? `<div class="task-sub">${ctx.escapeHtml(it.notes)}</div>` : ""}</td>
                  <td data-label="Category"><span class="mono-tag tag-meta">Working Capital</span></td>
                  <td data-label="Qty" class="mono">${it.qty} ${ctx.escapeHtml(it.unit || "lot")}</td>
                  <td data-label="Unit Cost" class="mono">${ctx.formatCurrency(it.unitCost)}</td>
                  <td data-label="Line Total" class="mono"><strong>${ctx.formatCurrency(it.lineTotal)}</strong></td>
                  <td data-label="Salvage" class="mono">${it.salvagePct}%</td>
                  <td data-label="Shared">${renderSharedPill(it)}</td>
                  <td data-label="Source">${renderSrcCell(it)}</td>
                </tr>`
                )
                .join("")}
            </tbody>
          </table>
        </div>`
      : `<div class="legacy-fallback-banner mt-8">
          <div>
            <strong>Aggregate Initial Inventory / Working Capital Reserve: ${ctx.formatCurrency(bdWc.econInitialInventory)}</strong>
            <div class="task-sub">Total Capital at Risk (CAR = CapEx + Working Capital): ${ctx.formatCurrency(bdWc.totalCapitalAtRisk)} · Recoverable (${bdWc.liquidationPct}%): ${ctx.formatCurrency(bdWc.recoverable)} · Max Unrecoverable Loss: ${ctx.formatCurrency(bdWc.maxUnrecoverableLoss)}.</div>
          </div>
          <span class="mono-tag">Liquidation ${bdWc.liquidationPct}%</span>
        </div>`;
    const cons = ev.conservative || heur.conservative || {};
    const semClusters = ctx.meta?.taxonomy?.semanticClusters || [];
    const semKey = c.semanticCluster || ev.semanticCluster || "sem-smb-packaging";
    const semObj = semClusters.find((sc) => sc.key === semKey);
    const semLabel = semObj ? semObj.label : semKey;
    const tags = Array.isArray(c.tags) && c.tags.length ? c.tags : (ev.tags || []);
    const coherenceWarns = Array.isArray(ev.coherenceWarnings) ? ev.coherenceWarnings : (heur.coherenceWarnings || []);
    const mergedProv = Array.isArray(d.mergedProvenance) ? d.mergedProvenance : [];

    const supplyOptions = entities
      .filter((e) => ["Supplier", "Vendor", "Distributor"].includes(e.role))
      .map((e) => `<option value="${ctx.escapeHtml(e.id)}" data-role="${ctx.escapeHtml((e.role || "supplier").toLowerCase())}">[${ctx.escapeHtml(e.role || "Supplier")}] ${ctx.escapeHtml(e.name)}</option>`)
      .join("");
    const buyerOptions = entities
      .filter((e) => ["Buyer", "Integrator"].includes(e.role))
      .map((e) => `<option value="${ctx.escapeHtml(e.id)}" data-role="${ctx.escapeHtml((e.role || "buyer").toLowerCase())}">[${ctx.escapeHtml(e.role || "Buyer")}] ${ctx.escapeHtml(e.name)}</option>`)
      .join("");

    const rStatus = c.reviewStatus || "inbox";
    const rTone = rStatus === "shortlisted" ? "tag-emerald" : rStatus === "dismissed" ? "tag-crimson" : "tag-cyan";

    const noteCats = Array.isArray(ctx.meta?.taxonomy?.noteCategories) && ctx.meta.taxonomy.noteCategories.length
      ? ctx.meta.taxonomy.noteCategories
      : ["FIELD_NOTE", "VENDOR_QUOTE", "TECHNICAL", "OBJECTION", "DECISION"];

    const computeWeightedScore = (ent) => {
      if (root.VentureEcosystem && root.VentureEcosystem.computeEntityScore) {
        return root.VentureEcosystem.computeEntityScore(ent);
      }
      const s = ent.scores || {};
      const avg = ((s.priceValue || 3) + (s.reliability || 3) + (s.responsiveness || 3) + (s.moqFlex || 3) + (s.proximitySafety || 3)) / 5;
      return Math.round(avg * 20);
    };

    const supplyRows = supplyLinks.length
      ? supplyLinks
          .map((lk) => {
            const ent = entityById.get(lk.entityId);
            if (!ent) return "";
            const score = computeWeightedScore(ent);
            return `
              <tr>
                <td>
                  <strong>${ctx.escapeHtml(ent.name)}</strong>
                  <div class="task-sub">${ctx.escapeHtml(ent.productOrReq || lk.roleNote || "")}</div>
                </td>
                <td><span class="mono-tag">${ctx.escapeHtml(ent.role || "Supplier")}</span></td>
                <td class="mono">${ctx.escapeHtml(ent.moqQty || "—")}<div class="task-sub">${ctx.escapeHtml(ent.priceBand || "—")}</div></td>
                <td class="mono">${ent.leadTimeDays || "—"}d</td>
                <td class="mono"><span class="mono-tag tag-cyan">${score}/100</span></td>
                <td>
                  <button type="button" class="btn btn-sm btn-ghost mono" data-det-edit-ent="${ctx.escapeHtml(ent.id)}">Edit</button>
                  <button type="button" class="btn btn-sm btn-row-danger mono" data-det-unlink="${ctx.escapeHtml(ent.id)}" data-rel="${ctx.escapeHtml(lk.relation)}" aria-label="Unlink supplier" title="Click twice to unlink">${ico("x", 12)}</button>
                </td>
              </tr>`;
          })
          .join("")
      : `<tr><td colspan="6" class="mono-dim">No linked suppliers yet — link one below or add a new supplier in Ecosystem.</td></tr>`;

    const buyerRows = buyerLinks.length
      ? buyerLinks
          .map((lk) => {
            const ent = entityById.get(lk.entityId);
            if (!ent) return "";
            const outCls = (window.VentureEngine && typeof window.VentureEngine.classifyBuyerOutreach === "function")
              ? window.VentureEngine.classifyBuyerOutreach(ent)
              : { isVerified: window.VentureEngine.isMomTestVerified(ent), isSoftCompliment: false, status: ent.status || "Not Sent", badgeLabel: ent.status || "Not Sent" };
            const badgeHtml = outCls.status === "Pilot / LOI"
              ? "LOI"
              : outCls.isVerified
                ? `Mom-Verified ${ico("check", 12)}`
                : outCls.isSoftCompliment
                  ? "Unverified Praise"
                  : ctx.escapeHtml(outCls.status);
            return `
              <tr>
                <td>
                  <strong>${ctx.escapeHtml(ent.name)}</strong>
                  <div class="task-sub">${ctx.escapeHtml(ent.location || "")} · ${ctx.escapeHtml(ent.productOrReq || lk.roleNote || "")}</div>
                </td>
                <td><span class="mono-tag">${ctx.escapeHtml(ent.role || "Buyer")}</span></td>
                <td><span class="mono-tag ${outCls.isVerified ? "tag-emerald" : outCls.isSoftCompliment ? "tag-amber" : ""}">${badgeHtml}</span></td>
                <td class="mono">${ent.budgetSignal > 0 ? ctx.formatCurrency(ent.budgetSignal) : ctx.escapeHtml(ent.priceBand || "—")}</td>
                <td>
                  <button type="button" class="btn btn-sm btn-ghost mono" data-det-edit-ent="${ctx.escapeHtml(ent.id)}">Log</button>
                  <button type="button" class="btn btn-sm btn-row-danger mono" data-det-unlink="${ctx.escapeHtml(ent.id)}" data-rel="${ctx.escapeHtml(lk.relation)}" aria-label="Unlink buyer" title="Click twice to unlink">${ico("x", 12)}</button>
                </td>
              </tr>`;
          })
          .join("")
      : `<tr><td colspan="5" class="mono-dim">No linked buyers yet — link or create a buyer or integrator below.</td></tr>`;

    const seqHtml = seq.length
      ? seq
          .map((s) => {
            const matched = links.filter((l) => Number(l.sequenceStep) === Number(s.step)).map((l) => entityById.get(l.entityId)).filter(Boolean);
            return `
              <div class="seq-step-card">
                <div class="seq-step-head mono">
                  <span class="mono-tag tag-cyan">Step ${String(s.step).padStart(2, "0")}</span>
                  <span>${ctx.escapeHtml(s.partyRole || "")}</span>
                </div>
                <div class="seq-step-title">${ctx.escapeHtml(s.phase || "")}</div>
                <div class="seq-step-desc">${ctx.escapeHtml(s.detail || "")}</div>
                ${
                  matched.length
                    ? `<div class="chip-grid mt-8">${matched.map((e) => `<span class="mono-tag tag-emerald">${ctx.escapeHtml(e.name.split("—")[0].split("(")[0].trim())}</span>`).join("")}</div>`
                    : ""
                }
              </div>`;
          })
          .join("")
      : `<p class="mono-dim">No integration sequence defined yet.</p>`;

    const notesHtml = notes.length
      ? notes
          .map(
            (n) => `
          <div class="note-card">
            <div class="note-head">
              <span class="mono-tag tag-cyan">${ctx.escapeHtml(humanizeToken(n.category || "FIELD_NOTE"))}</span>
              <span class="mono-dim">${ctx.escapeHtml((n.createdAt || "").replace("T", " ").slice(0, 19))}</span>
              <button type="button" class="btn btn-sm btn-row-danger mono" data-del-note="${ctx.escapeHtml(n.id)}" aria-label="Delete note" title="Click twice to delete">${ico("x", 12)}</button>
            </div>
            <div class="note-body">${ctx.escapeHtml(n.body)}</div>
          </div>`
          )
          .join("")
      : `<p class="mono-dim">No notes yet — add your call notes, vendor quotes, or technical decisions above.</p>`;

    const sourcesHtml = sources.length
      ? `<ul class="sources-list">${sources
          .map((src) => {
            const rawUrl = typeof src === "string" ? src : src?.url || src?.href || "";
            const label = typeof src === "string" ? src : src?.title || src?.label || rawUrl;
            const safeHref = ctx.safeUrl(rawUrl);
            if (safeHref) {
              return `<li><a href="${ctx.escapeHtml(safeHref)}" target="_blank" rel="noopener noreferrer">${ctx.escapeHtml(label)} ↗</a></li>`;
            }
            return `<li><span>${ctx.escapeHtml(String(label || src))}</span></li>`;
          })
          .join("")}</ul>`
      : `<p class="mono-dim">No verification sources logged yet.</p>`;

    const oolBannerHtml = isOutOfLimits
      ? `<div class="ool-banner mt-12" role="status">
          <div class="ool-banner-head">
            <span class="mono-tag tag-crimson">Out of Limits</span>
            <strong>Classified outside Phase-1 constraints (${limitReasons.length} ${limitReasons.length === 1 ? "reason" : "reasons"})</strong>
          </div>
          <div class="chip-grid mt-8">
            ${limitReasons
              .map((reason) => {
                const desc = reasonDescriptions[reason] || "";
                return `<span class="mono-tag tag-crimson" title="${ctx.escapeHtml(desc)}">${ctx.escapeHtml(humanizeToken(reason))}${desc ? ` · ${ctx.escapeHtml(desc)}` : ""}</span>`;
              })
              .join("")}
          </div>
        </div>`
      : "";

    const suspectConfRaw = String(suspect?.confidence || "medium").trim();
    const suspectConfLabel = suspectConfRaw ? suspectConfRaw.charAt(0).toUpperCase() + suspectConfRaw.slice(1).toLowerCase() : "Medium";
    const suspectBannerHtml = suspect
      ? `<div class="suspect-banner ${suspect?.confidence === "high" ? "is-high" : "is-med"} mt-12" role="status">
          <div class="suspect-banner-head">
            <span class="mono-tag suspect-badge ${suspectTone}">${ico("alert", 13)} Flagged for Review · ${ctx.escapeHtml(humanizeToken(suspectCodes))} (${ctx.escapeHtml(suspectConfLabel)})</span>
            <span class="suspect-banner-reason">${ctx.escapeHtml(suspect.reason || "Flagged during offline K1/K3/K4 pre-screening for founder review.")}</span>
          </div>
        </div>`
      : "";

    const renderList = (arr) => (arr && arr.length ? arr : ["—"]).map((x) => `<li>${ctx.escapeHtml(x)}</li>`).join("");
    const renderWorkflow = (wf) => {
      if (Array.isArray(wf) && wf.length) {
        return `<ol class="workflow-steps">${wf.map((x) => `<li>${ctx.escapeHtml(x)}</li>`).join("")}</ol>`;
      }
      const txt = String(wf || "").trim();
      if (!txt) return "";
      const lines = txt.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
      if (lines.length > 1) {
        return `<ol class="workflow-steps">${lines.map((x) => `<li>${ctx.escapeHtml(x)}</li>`).join("")}</ol>`;
      }
      return `<p class="exec-brief-prose">${ctx.escapeHtml(txt)}</p>`;
    };

    const normCmp = (v) => String(v || "").trim().toLowerCase();
    const titleNorm = normCmp(c.name);
    const rawProblem = (d.problemSolved || c.demandSupply || "").trim();
    const demandExtra = (c.demandSupply && d.problemSolved && !d.problemSolved.includes(c.demandSupply))
      ? c.demandSupply.trim()
      : "";
    const whatItIsRaw = (c.whatItIs || "").trim();
    const whatItIsText = whatItIsRaw && normCmp(whatItIsRaw) !== titleNorm ? whatItIsRaw : "";
    const solDetailText = (d.solutionDetail && normCmp(d.solutionDetail) !== normCmp(whatItIsRaw) && normCmp(d.solutionDetail) !== titleNorm)
      ? d.solutionDetail.trim()
      : "";
    const physicalFormText = (d.physicalForm && normCmp(d.physicalForm) !== titleNorm && normCmp(d.physicalForm) !== normCmp(whatItIsRaw))
      ? d.physicalForm.trim()
      : "";
    const workflowHtml = renderWorkflow(d.customerWorkflow);
    const hasBuyer = Boolean(buyerResolved.text && normCmp(buyerResolved.text) !== "not specified");
    const replacesText = (d.replaces || c.competitors || "").trim();
    const competitorsExtra = (c.competitors && d.replaces && c.competitors.trim() !== d.replaces.trim())
      ? c.competitors.trim()
      : "";
    const moatText = (c.moat || "").trim();
    const sraText = (c.sra || "").trim();
    const riskCatchText = (c.riskCatch || "").trim();

    const missingDossierFields = [];
    if (!rawProblem) missingDossierFields.push("Problem");
    if (!whatItIsText && !solDetailText) missingDossierFields.push("Solution");
    if (!physicalFormText) missingDossierFields.push("Physical Form");
    if (!workflowHtml) missingDossierFields.push("Buyer Workflow");
    if (!hasBuyer) missingDossierFields.push("Target Buyer");
    if (!replacesText) missingDossierFields.push("What It Replaces");
    if (!moatText) missingDossierFields.push("Defensibility & Moat");
    if (!sraText) missingDossierFields.push("Single Riskiest Assumption");
    if (!riskCatchText) missingDossierFields.push("Go-to-Market Risk");

    const completeDossierLinkHtml = missingDossierFields.length
      ? `<button type="button" class="btn-link mono" id="detCompleteDossierBtn" title="Missing: ${ctx.escapeHtml(missingDossierFields.join(", "))}">Complete missing dossier fields (${missingDossierFields.length}) →</button>`
      : "";

    const metaCardsHtml = [
      hasBuyer
        ? `<div class="kv-box"><span class="kv-k">Target Buyer</span><div class="exec-brief-prose">${buyerDisplayHtml}</div></div>`
        : "",
      replacesText
        ? `<div class="kv-box"><span class="kv-k">What It Replaces</span><div class="exec-brief-prose">${ctx.escapeHtml(replacesText)}</div>${competitorsExtra ? `<p class="narrative-sub-note"><strong>Incumbents / Competitors:</strong> ${ctx.escapeHtml(competitorsExtra)}</p>` : ""}</div>`
        : "",
      moatText
        ? `<div class="kv-box"><span class="kv-k">Defensibility &amp; Moat</span><div class="exec-brief-prose">${ctx.escapeHtml(moatText)}</div></div>`
        : "",
      sraText
        ? `<div class="kv-box sra-box"><span class="kv-k">Single Riskiest Assumption (SRA)</span><div class="exec-brief-prose">${ctx.escapeHtml(sraText)}</div></div>`
        : "",
      riskCatchText
        ? `<div class="kv-box"><span class="kv-k">Key Catch / Go-to-Market Risk</span><div class="exec-brief-prose">${ctx.escapeHtml(riskCatchText)}</div></div>`
        : ""
    ].filter(Boolean).join("");

    const heurRowsHtml = (heur.breakdown || []).map((row) => {
      const pctStored = row.max > 0 ? Math.min(100, Math.round((row.stored / row.max) * 100)) : 0;
      const pctHeur = row.max > 0 ? Math.min(100, Math.round((row.heuristic / row.max) * 100)) : 0;
      const deltaTone = row.delta === 0 ? "tag-emerald" : Math.abs(row.delta) <= 1 ? "tag-cyan" : "tag-amber";
      const deltaText = row.delta === 0 ? "Match" : (row.delta > 0 ? `+${row.delta}` : `${row.delta}`);
      return `
        <tr>
          <td><strong>${ctx.escapeHtml(row.label)}</strong><div class="task-sub">${ctx.escapeHtml(row.group || "")}${row.help ? ` · ${ctx.escapeHtml(row.help)}` : ""}</div></td>
          <td class="mono">${row.stored}/${row.max}</td>
          <td class="mono">${row.heuristic}/${row.max}</td>
          <td class="mono"><span class="mono-tag ${deltaTone}">${ctx.escapeHtml(deltaText)}</span></td>
          <td style="min-width:130px">
            <div class="heur-mini-bar" title="Stored ${row.stored}/${row.max} vs Heuristic ${row.heuristic}/${row.max}">
              <div class="heur-mini-fill" style="width:${pctStored}%"></div>
              <div class="heur-mini-target" style="left:calc(${pctHeur}% - 1px)"></div>
            </div>
          </td>
        </tr>`;
    }).join("");

    const coherenceHtml = coherenceWarns.length
      ? `<div class="coherence-warn-list mt-8">${coherenceWarns.map((w) => {
          const sev = String(w.severity || "info").toLowerCase();
          const tagCls = sev === "error" ? "tag-crimson" : sev === "warn" ? "tag-amber" : "tag-cyan";
          return `<div class="coherence-warn-item sev-${ctx.escapeHtml(sev)}">
            <span class="mono-tag ${tagCls}">${ctx.escapeHtml(humanizeToken(w.code || "Warning"))}</span>
            <span>${ctx.escapeHtml(w.message || "")}</span>
          </div>`;
        }).join("")}</div>`
      : `<div class="mt-8"><span class="mono-tag tag-emerald">0 Warnings · Clean Alignment</span></div>`;

    const mergedProvHtml = mergedProv.length
      ? `<div class="mt-12">
          <div class="dossier-label">Merged Provenance (${mergedProv.length} consolidated ${mergedProv.length === 1 ? "duplicate" : "duplicates"})</div>
          <div class="provenance-grid mt-8">${mergedProv.map((mp) => {
            const mpSources = Array.isArray(mp.sources) ? mp.sources : [];
            return `
              <div class="provenance-card">
                <div class="audit-top">
                  <span class="mono-tag tag-meta">${ctx.escapeHtml(mp.mergedId || "merged")}</span>
                  <span class="mono-dim">${ctx.escapeHtml(mp.parametricCell || "")} · ${ctx.escapeHtml((mp.mergedAt || "").slice(0, 10))}</span>
                </div>
                <strong>${ctx.escapeHtml(mp.mergedName || "Merged Variant")}</strong>
                <div class="audit-desc">${ctx.escapeHtml(mp.whatItIs || "")}</div>
                ${mpSources.length ? `<div class="chip-grid">${mpSources.map((s) => {
                  const href = ctx.safeUrl(typeof s === "string" ? s : s?.url || "");
                  return href
                    ? `<a class="mono-tag tag-cyan" href="${ctx.escapeHtml(href)}" target="_blank" rel="noopener noreferrer">${ctx.escapeHtml(String(s).slice(0, 38))} ↗</a>`
                    : `<span class="mono-tag">${ctx.escapeHtml(String(s))}</span>`;
                }).join("")}</div>` : ""}
              </div>`;
          }).join("")}</div>
        </div>`
      : "";

    const drawerKey = (k) => `${c.id}:${k}`;
    const isDrawerOpen = (k) => openDrawerKeys.has(drawerKey(k));

    const linkedAtoms = (ctx.state.evidenceLedger || []).filter(
      (e) => e.opportunityId === c.id || (e.opportunityIds || []).includes(c.id)
    );
    const contraCount = linkedAtoms.filter((e) => e.confidence === "Contradicted").length;
    const highRiskGapCount = linkedAtoms.filter((e) => e.confidence !== "Verified" && Number(e.riskWeight || 0) >= 4).length;
    const ktDefaultOpen = contraCount > 0 || highRiskGapCount > 0;
    const ktKey = drawerKey("killtree");
    const ktOpen = userToggledDrawerKeys.has(ktKey) ? openDrawerKeys.has(ktKey) : ktDefaultOpen;
    if (ktOpen) openDrawerKeys.add(ktKey);

    const corrs = ctx.hygieneIndex?.correlationsByIdeaId?.get(c.id) || [];
    const wedge = ctx.hygieneIndex?.wedgeByIdeaId?.get(c.id) || null;
    const corrHtml = (corrs.length || wedge)
      ? `<div class="mt-12">
          <div class="dossier-label">Semantic Correlations &amp; Buyer-Problem Wedge</div>
          ${wedge ? `<div class="kv-box mt-8"><span class="kv-k">${ctx.escapeHtml(wedge.wedgeName || wedge.wedgeId)}</span>${ctx.escapeHtml(wedge.wedgeThesis || "")}</div>` : ""}
          ${corrs.length ? `
            <div class="chip-grid mt-8">
              ${corrs.slice(0, 8).map((p) => {
                const peerId = p.ideaA === c.id ? p.ideaB : p.ideaA;
                const peerName = p.ideaA === c.id ? (p.nameB || p.ideaB) : (p.nameA || p.ideaA);
                return `<a class="mono-tag tag-emerald" href="#/ideas/${encodeURIComponent(peerId)}" title="Inspect correlated idea">${ctx.escapeHtml(peerName)} · cos ${Number(p.cosine || 0).toFixed(3)}</a>`;
              }).join("")}
            </div>` : ""}
        </div>`
      : "";

    const econSchema = (window.VentureEngine && typeof window.VentureEngine.getTrackEconomicsSchema === "function")
      ? window.VentureEngine.getTrackEconomicsSchema(c)
      : { formLabel: "Physical Form", bomShort: "BoM", mfgShort: "Mfg", pkgShort: "Pkg", unitShort: "unit", recoveryLabel: "3-mo resale", costDrawerTitle: "Cost Breakdown (CapEx, Unit BoM & Working Capital)", capexCardTitle: "One-Time CapEx / Equipment", bomCardTitle: "Recurring Unit Cost & Monthly BoM", wcCardTitle: "Initial Inventory / Working Capital" };
    const cellDesc = (c.parametricCell && window.VentureEngine && typeof window.VentureEngine.describeParametricCell === "function")
      ? window.VentureEngine.describeParametricCell(c.parametricCell, ctx.meta)
      : null;

    const costSummaryPill = `${expStatusText} · ${ctx.formatCurrency(bdCap.effectiveTotal)} CapEx · ${ctx.formatCurrency(bdBom.variableCost)}/${econSchema.unitShort} Var · ${ctx.formatCurrency(bdWc.maxUnrecoverableLoss)} Max Loss`;
    const ktSummaryPill = `${linkedAtoms.length} ${linkedAtoms.length === 1 ? "atom" : "atoms"}${contraCount ? ` · ${contraCount} Contradicted` : highRiskGapCount ? ` · ${highRiskGapCount} High-Risk Gaps` : " · Clear"}`;
    const auditSummaryPill = `Stored ${ev.rawScore} · Audit ${heur.rawScore} · ${coherenceWarns.length} ${coherenceWarns.length === 1 ? "Warning" : "Warnings"}${corrs.length ? ` · ${corrs.length} Correlated` : ""}`;
    const ecoSummaryPill = `${supplyLinks.length + buyerLinks.length} Linked · ${seq.length} ${seq.length === 1 ? "Step" : "Steps"}`;
    const notesSummaryPill = `${notes.length} ${notes.length === 1 ? "Note" : "Notes"}`;
    const swotSummaryPill = `4 Quadrants · ${sources.length} ${sources.length === 1 ? "Source" : "Sources"}`;

    const evalCircuitCtx = {
      candidates: ctx.state?.candidates || [],
      entities: ctx.state?.entities || [],
      resources: ctx.state?.resources || [],
      equivalenceClasses: ctx.state?.equivalenceClasses || [],
      stageAssignments: ctx.state?.stageAssignments || [],
      circuitFlows: ctx.state?.circuitFlows || [],
      profile: ctx.state?.profile || {},
      selfGraph: (typeof ctx.getEffectiveSelfGraph === "function" ? ctx.getEffectiveSelfGraph() : null) || ctx.state?.selfGraph || {},
      meta: ctx.meta || {}
    };
    const circuitEval = (ctx.decisionState?.circuitEvaluations && ctx.decisionState.circuitEvaluations[c.id])
      || (Engine && typeof Engine.evaluateIdeaCircuit === "function"
        ? Engine.evaluateIdeaCircuit(c, evalCircuitCtx)
        : null)
      || {
        ideaId: c.id,
        verdict: "OPEN_NO_SUPPLY",
        circuitDefects: { missingHops: [], spofFuses: [], highResistanceHops: [] },
        circuitCapex: Number(econ.capex || 0),
        circuitDirectBom: Number(econ.landedBom || 0),
        circuitVariableCost: calc.variableCost,
        circuitLeadTimeDays: Number(ev.timeToCashDays || 30),
        amortizedCapexSavings: 0,
        impliedContributionMargin: calc.contributionMargin,
        impliedGrossMarginPct: calc.grossMarginPct,
        impliedBreakEvenUnitsMo: calc.breakEvenUnitsMo,
        circuitTotalCapitalAtRisk: calc.totalCapitalAtRisk,
        baselineCapex: Number(econ.capex || 0),
        baselineVariableCost: calc.variableCost,
        baselineLeadTimeDays: Number(ev.timeToCashDays || 30),
        baselineGrossMarginPct: calc.grossMarginPct,
        baselineBreakEvenUnitsMo: calc.breakEvenUnitsMo,
        subIdeaIds: [],
        hasExplicitFlows: false,
        flowCount: 0,
        stageAssignmentCount: 0
      };
    const verdictInfo = CIRCUIT_VERDICT_META[circuitEval.verdict] || { label: humanizeToken(circuitEval.verdict), cssClass: "is-open-no-supply" };
    const defects = circuitEval.circuitDefects || { missingHops: [], spofFuses: [], highResistanceHops: [] };
    const missingHops = Array.isArray(defects.missingHops) ? defects.missingHops : [];
    const spofFuses = Array.isArray(defects.spofFuses) ? defects.spofFuses : [];
    const highResHops = Array.isArray(defects.highResistanceHops) ? defects.highResistanceHops : [];
    const flowById = new Map((ctx.state?.circuitFlows || []).map((f) => [f.id, f]));
    const resNameById = new Map((ctx.state?.resources || []).map((r) => [r.id, r.name || r.id]));
    const eqNameById = new Map((ctx.state?.equivalenceClasses || []).map((e) => [e.id, e.name || e.id]));
    const resolveFlowLabel = (fid) => {
      const fl = flowById.get(fid);
      if (!fl) return fid;
      if (fl.label && String(fl.label).trim()) return String(fl.label).trim();
      const resolveEnd = (t, id) => {
        if (t === "entity") return entityById.get(id)?.name || id;
        if (t === "resource") return resNameById.get(id) || id;
        if (t === "equivalence_class") return eqNameById.get(id) || id;
        if (t === "idea") return (ctx.state?.candidates || []).find((x) => x.id === id)?.name || id;
        return id;
      };
      return `${resolveEnd(fl.fromNodeType, fl.fromNodeId)} → ${resolveEnd(fl.toNodeType, fl.toNodeId)}`;
    };
    const defectBadgesHtml = [
      ...missingHops.map((mh) => {
        const msg = typeof mh === "string" ? humanizeToken(mh) : (mh.message || humanizeToken(mh.code || "Missing Hop"));
        return `<span class="mono-tag tag-crimson">${ctx.escapeHtml(msg)}</span>`;
      }),
      ...spofFuses.map((sf) => {
        const lbl = `SPOF: ${sf.poolName || sf.poolId || sf.name || "Pool"} (${humanizeToken(sf.stage || "build")}, ${sf.memberCount ?? 1} member)`;
        return `<span class="mono-tag tag-amber">${ctx.escapeHtml(lbl)}</span>`;
      }),
      ...highResHops.map((hr) => {
        let msg = typeof hr === "string" ? hr : (hr.message || hr.reason || humanizeToken(hr.code || "High Resistance"));
        const fid = (hr && typeof hr === "object" && (hr.flowId || hr.id)) || (msg.match(/'(cf-[^']+)'/) || [])[1] || "";
        if (fid && msg.includes(fid)) {
          msg = msg.replace(fid, resolveFlowLabel(fid));
        }
        return `<span class="mono-tag tag-amber">${ctx.escapeHtml(msg)}</span>`;
      })
    ].join("");
    const candNameById = new Map((ctx.state?.candidates || []).map((x) => [x.id, x.name || x.id]));
    const subIdeaChipsHtml = (circuitEval.subIdeaIds || []).map((sid) => {
      const sName = candNameById.get(sid) || sid;
      return `<a class="mono-tag tag-cyan" href="#/ideas/${encodeURIComponent(sid)}">${ico("layers", 11)} Sub-Idea: ${ctx.escapeHtml(sName)}</a>`;
    }).join("");
    const downstreamConsumerChipsHtml = (circuitEval.downstreamConsumerIds || []).map((did) => {
      const dName = candNameById.get(did) || did;
      return `<a class="mono-tag tag-emerald" href="#/ideas/${encodeURIComponent(did)}">${ico("arrow-right", 11)} Feeds: ${ctx.escapeHtml(dName)}</a>`;
    }).join("");
    const activeBomMode = String(circuitEval.bomCostMode || econ.bomCostMode || "replace").toLowerCase() === "additive" ? "additive" : "replace";
    const equipFlowDefects = highResHops.filter((hr) => hr && typeof hr === "object" && hr.code === "EQUIPMENT_AS_PER_UNIT_FLOW");
    const bomDoubleCountWarn = circuitEval.bomDoubleCountWarning && circuitEval.bomDoubleCountWarning.detected
      ? circuitEval.bomDoubleCountWarning
      : null;
    const baseCapexCmp = circuitEval.baselineCapex ?? Number(econ.capex || 0);
    const baseVarCmp = circuitEval.baselineVariableCost ?? calc.variableCost;
    const baseGmCmp = circuitEval.baselineGrossMarginPct ?? calc.grossMarginPct;
    const baseBeCmp = circuitEval.baselineBreakEvenUnitsMo !== undefined ? circuitEval.baselineBreakEvenUnitsMo : calc.breakEvenUnitsMo;
    const baseLtCmp = circuitEval.baselineLeadTimeDays ?? (ev.timeToCashDays || 30);

    const savedCccOvr = cccOverridesByIdea.get(c.id) || {};
    const hasSavedCccOvr = Object.keys(savedCccOvr).some(
      (k) => savedCccOvr[k] !== undefined && savedCccOvr[k] !== null && String(savedCccOvr[k]).trim() !== ""
    );
    const baseCashSim = Engine && typeof Engine.simulateCashConversionCycle === "function"
      ? Engine.simulateCashConversionCycle(c, evalCircuitCtx, null, ctx.meta)
      : null;
    const activeCashSim = Engine && typeof Engine.simulateCashConversionCycle === "function"
      ? (hasSavedCccOvr ? Engine.simulateCashConversionCycle(c, evalCircuitCtx, savedCccOvr, ctx.meta) : baseCashSim)
      : null;
    const effCcc = activeCashSim?.effectiveTerms || {};
    const curBuyerTerms = savedCccOvr.buyerPaymentTermsDays ?? effCcc.buyerPaymentTermsDays ?? 0;
    const curBuyerDeposit = savedCccOvr.buyerDepositPct ?? effCcc.buyerDepositPct ?? 0;
    const curSupplierTerms = savedCccOvr.supplierTermsDays ?? effCcc.supplierTermsDays ?? 0;
    const curCreditLine = savedCccOvr.creditLineUsd ?? effCcc.creditLineUsd ?? 0;
    const curCadence = String(savedCccOvr.billingCadenceOverride || effCcc.billingCadence || "one_time");
    const isDeposit50Active = Number(savedCccOvr.buyerDepositPct) === 50;
    const isNet60CreditActive = Number(savedCccOvr.supplierTermsDays) === 60 && Number(savedCccOvr.creditLineUsd || 0) > 0;
    const isAnnualPrepayActive = savedCccOvr.billingCadenceOverride === "annual";
    const revNow = ctx.stateRevision ?? "__no_rev__";
    const cachedVar = varianceCacheByIdea.get(c.id);
    const circuitVariance = (cachedVar && cachedVar.rev === revNow && cachedVar.data)
      ? cachedVar.data
      : computeClientCircuitVariance(c.id, ctx);
    const hopBySaId = new Map((circuitVariance.hops || []).map((h) => [h.assignmentId, h]));
    const calPct = Number(circuitVariance.calibrationPct || 0);
    const netDriftPct = Number(circuitVariance.netCostDriftPct || 0);
    const driftLabel = `${netDriftPct > 0 ? "+" : ""}${netDriftPct}%`;
    const calToneCls = netDriftPct > 10 ? "tag-crimson" : (calPct > 0 ? "tag-emerald" : "tag-amber");

    host.innerHTML = `
      <div class="section-head">
        <div>
          <div class="eyebrow mono">Idea Workspace · Persistent Dossier</div>
          <h1 id="ideaDetailHeading" tabindex="-1">${ctx.escapeHtml(c.name)}</h1>
          <div class="chip-grid mt-8">
            <span class="mono-tag ${rTone}">${ctx.escapeHtml(humanizeToken(rStatus.toUpperCase()))}</span>
            ${isMeta ? `<span class="mono-tag tag-meta">Meta Idea</span>` : ""}
            ${isOutOfLimits ? `<span class="mono-tag tag-crimson">Out of Limits</span>` : ""}
            <span class="mono-tag tag-cyan">${ctx.escapeHtml(c.track || "General")}</span>
            ${c.parametricCell ? `<span class="mono-tag" title="${ctx.escapeHtml(cellDesc ? cellDesc.tooltip : c.parametricCell)}">${ctx.escapeHtml(cellDesc ? cellDesc.shortLabel : c.parametricCell)}</span>` : ""}
            <span class="mono-tag tone-${ev.verdict.tone}">${ctx.escapeHtml(ev.verdict.label)}</span>
            ${provPillHtml}
            ${suspectPillHtml}
            <span class="mono-tag">Score ${ev.rawScore}/100 · Readiness ${ev.effectiveReadiness}%</span>
          </div>
        </div>
        <div class="head-actions">
          <a class="btn btn-sm btn-ghost" href="#/ideas">← Atlas</a>
          <div class="filter-group dossier-triage-group" role="group" aria-label="Idea triage status">
            <button class="filter-btn ${rStatus === "shortlisted" ? "active" : ""}" type="button" data-det-triage="shortlisted" aria-pressed="${String(rStatus === "shortlisted")}">Shortlist</button>
            <button class="filter-btn ${rStatus === "inbox" ? "active" : ""}" type="button" data-det-triage="inbox" aria-pressed="${String(rStatus === "inbox")}">Inbox</button>
            <button class="filter-btn ${rStatus === "dismissed" ? "active" : ""}" type="button" data-det-triage="dismissed" aria-pressed="${String(rStatus === "dismissed")}">Dismiss</button>
          </div>
          <button class="btn btn-sm btn-ghost" type="button" id="detSimBtn">Simulate</button>
          <button class="btn btn-sm btn-ghost" type="button" id="detExpBtn">+ Kill Test</button>
          <button class="btn btn-sm btn-ghost" type="button" id="detEditBtn">Edit</button>
          <button class="btn btn-sm btn-danger-ghost" type="button" id="detDelBtn">Remove</button>
        </div>
      </div>

      ${oolBannerHtml}
      ${suspectBannerHtml}

      <details class="view-guide">
        <summary>
          <span class="view-guide-title">Workspace Guide · Executive Brief, Unit Economics &amp; Progressive Drawers</span>
          <span class="mono-dim">Guide</span>
        </summary>
        <div class="view-guide-body">
          <div class="guide-grid">
            <div class="guide-item"><strong>Executive Brief &amp; Economics</strong>Review the plain-English problem, solution walkthrough, buyer fit, 3-tier break-even numbers, and 4 risk dimensions above the fold.</div>
            <div class="guide-item"><strong>Progressive Drawers</strong>Expand Cost Breakdown, Kill Tree, Score Audit, Ecosystem, Research Notes, or SWOT &amp; Sources below — your open drawers stay open as you edit or add notes.</div>
            <div class="guide-item"><strong>Simulate in Telemetry</strong>Click <code>Simulate</code> above to load this idea's BOM and sell price straight into the Break-Even &amp; Downside Simulator.</div>
          </div>
        </div>
      </details>

      <!-- EXECUTIVE BRIEF: PROBLEM, SOLUTION & HOW IT WORKS -->
      <section class="panel exec-brief-panel" aria-labelledby="execBriefHeading">
        <div class="panel-head">
          <div>
            <h2 id="execBriefHeading">Executive Brief</h2>
            <p class="panel-sub">Plain-English briefing: who hurts today, how the product works end-to-end, and why buyers switch.</p>
          </div>
          <div class="head-actions">
            ${completeDossierLinkHtml}
            <span class="mono-pill tag-cyan">Plain-English Brief</span>
          </div>
        </div>

        ${rawProblem ? `
        <div class="exec-brief-section">
          <div class="dossier-label">The Problem</div>
          <div class="problem-box">
            <p class="exec-brief-prose">${ctx.escapeHtml(rawProblem)}</p>
            ${demandExtra ? `<p class="narrative-sub-note"><strong>Market &amp; Demand Pain:</strong> ${ctx.escapeHtml(demandExtra)}</p>` : ""}
          </div>
        </div>` : ""}

        ${(whatItIsText || solDetailText || physicalFormText || workflowHtml) ? `
        <div class="exec-brief-section ${rawProblem ? "mt-16" : ""}">
          <div class="dossier-label">Solution &amp; How It Works</div>
          ${(whatItIsText || solDetailText) ? `
          <div class="solution-box">
            ${whatItIsText ? `<div class="exec-brief-subblock"><span class="kv-k">Executive Summary</span><p class="exec-brief-prose">${ctx.escapeHtml(whatItIsText)}</p></div>` : ""}
            ${solDetailText ? `<div class="exec-brief-subblock ${whatItIsText ? "mt-12" : ""}"><span class="kv-k">How It Works Step-by-Step</span><p class="exec-brief-prose">${ctx.escapeHtml(solDetailText)}</p></div>` : ""}
          </div>` : ""}
          ${(physicalFormText || workflowHtml) ? `
          <div class="picture-grid mt-12">
            ${physicalFormText ? `<div class="picture-card"><span class="kv-k">${ctx.escapeHtml(econSchema.formLabel)}</span><p class="exec-brief-prose">${ctx.escapeHtml(physicalFormText)}</p></div>` : ""}
            ${workflowHtml ? `<div class="picture-card"><span class="kv-k">Day-in-the-Life Buyer Workflow</span>${workflowHtml}</div>` : ""}
          </div>` : ""}
        </div>` : ""}

        ${metaCardsHtml ? `
        <div class="exec-brief-section mt-16">
          <div class="dossier-label">Buyer, Alternatives &amp; Strategic Edge</div>
          <div class="exec-brief-meta-grid">${metaCardsHtml}</div>
        </div>` : ""}
      </section>

      <!-- 3-TIER ECONOMICS & 4-RISK STRIP -->
      <section class="panel mt-16" aria-labelledby="unitEconStripHeading">
        <div class="panel-head">
          <div>
            <h2 id="unitEconStripHeading">Unit Economics &amp; Risk Profile</h2>
            <p class="panel-sub">Operating burn, living floor, target income break-even, and downside exposure.</p>
          </div>
          <div class="chip-grid">${provPillHtml}</div>
        </div>
        <div class="ballpark-strip mt-8">
          <div class="ballpark-cell"><span class="bp-k">Gate 0 Proof</span><span class="bp-v">${ctx.escapeHtml(bp.gate0Cost || `≤ ${curSym}1,000`)}</span><span class="bp-s">${ctx.escapeHtml(bp.gate0Time || c.timeToCash)}</span></div>
          <div class="ballpark-cell"><span class="bp-k">Sell Price</span><span class="bp-v">${ctx.formatCurrency(econ.sellPrice)}</span><span class="bp-s">${ctx.escapeHtml(bp.pilotPrice || "50% upfront")}</span></div>
          <div class="ballpark-cell"><span class="bp-k">${ctx.escapeHtml(econSchema.varCostLabel || "Variable Cost")}</span><span class="bp-v">${ctx.formatCurrency(calc.variableCost)}</span><span class="bp-s">${ctx.escapeHtml(econSchema.bomShort)} ${ctx.formatCurrency(econ.landedBom)} + ${ctx.escapeHtml(econSchema.mfgShort)} ${ctx.formatCurrency(econ.outsourcedMfg)}</span></div>
          <div class="ballpark-cell"><span class="bp-k">Contribution</span><span class="bp-v" style="color:${calc.grossMarginPct >= 45 ? "var(--emerald)" : "var(--amber)"}">${calc.grossMarginPct}% GM</span><span class="bp-s">${ctx.formatCurrency(calc.contributionMargin)}/${ctx.escapeHtml(econSchema.unitShort)}</span></div>
          <div class="ballpark-cell"><span class="bp-k">3-Tier Break-Even</span><span class="bp-v">${calc.breakEvenUnitsMo ?? "—"} / ${calc.livingBreakEvenUnitsMo ?? "—"} / ${calc.targetIncomeUnitsMo ?? "—"}</span><span class="bp-s">${ctx.escapeHtml(humanizeToken(calc.defaultAliveStatus))}</span></div>
          <div class="ballpark-cell"><span class="bp-k">Max Unrecoverable Loss</span><span class="bp-v" style="color:var(--crimson)">${ctx.formatCurrency(calc.maxUnrecoverableLoss)}</span><span class="bp-s">${econ.liquidationPct}% ${ctx.escapeHtml(econSchema.recoveryLabel)}</span></div>
        </div>

        <div class="risk-row mono mt-12">
          <div class="risk-chip"><span>Desirability</span><strong class="risk-${ctx.escapeHtml(fr.desirability)}">${ctx.escapeHtml(fr.desirability)}</strong></div>
          <div class="risk-chip"><span>Viability</span><strong class="risk-${ctx.escapeHtml(fr.viability)}">${ctx.escapeHtml(fr.viability)}</strong></div>
          <div class="risk-chip"><span>Feasibility</span><strong class="risk-${ctx.escapeHtml(fr.feasibility)}">${ctx.escapeHtml(fr.feasibility)}</strong></div>
          <div class="risk-chip"><span>Channel Safety</span><strong class="risk-${ctx.escapeHtml(fr.channelSafety)}">${ctx.escapeHtml(fr.channelSafety)}</strong></div>
        </div>
      </section>

      <!-- CIRCUIT VS. BASELINE ECONOMICS & OUTPUT DECLARATIONS -->
      <section class="panel mt-16" id="detCircuitEconPanel" aria-labelledby="circuitEconHeading">
        <div class="panel-head">
          <div>
            <h2 id="circuitEconHeading">Circuit vs. Baseline Economics</h2>
            <p class="panel-sub">Evaluated revenue circuit continuity, shared CapEx amortization, and recursive sub-idea cost rollup.</p>
          </div>
          <div class="head-actions">
            <span class="kg-verdict-pill ${verdictInfo.cssClass}" id="detCircuitVerdictPill">${ctx.escapeHtml(verdictInfo.label)}</span>
            <span class="mono-tag det-calibration-pill ${calToneCls}" id="detCircuitCalibrationPill" title="Modeled vs. actual RFQ calibration coverage &amp; cost drift">Calibration ${calPct}% · Drift ${driftLabel}</span>
            <button type="button" class="btn btn-sm btn-ghost mono" id="detOpenCircuitCanvasBtn">${ico("compass", 13)} Open Circuit</button>
            <button type="button" class="btn btn-sm btn-ghost mono" id="detExportCircuitBtn" title="Export portable circuit_pack_1.0 JSON">${ico("download", 13)} Export Pack</button>
            <button type="button" class="btn btn-sm btn-primary mono" id="detSyncCircuitEconBtn">${ico("refresh", 13)} Sync Circuit Costs → Idea Economics</button>
          </div>
        </div>

        <div class="chip-grid mt-8" id="detCircuitDefectsRow">
          ${defectBadgesHtml || `<span class="mono-tag tag-emerald">0 Circuit Defects · Clean Continuity</span>`}
          <span class="mono-tag">${circuitEval.flowCount || 0} ${circuitEval.hasExplicitFlows ? "Explicit" : "Inferred"} Flows · ${circuitEval.stageAssignmentCount || 0} Stage Slots</span>
          ${circuitEval.amortizedCapexSavings > 0 ? `<span class="mono-tag tag-emerald">Amortized Shared CapEx: -${ctx.formatCurrency(circuitEval.amortizedCapexSavings)}</span>` : ""}
          ${subIdeaChipsHtml}
          ${downstreamConsumerChipsHtml}
        </div>

        <div class="det-bom-mode-bar mt-8" id="detBomModeBar">
          <div class="mono-dim micro-meta">
            <strong>Supply Flow BOM Mode:</strong>
            ${activeBomMode === "replace"
              ? "Explicit vendor flows replace ballpark baseline BOM (prevents double-counting; sub-ideas stay additive)."
              : "Explicit vendor flows add on top of baseline BOM."}
          </div>
          <div class="head-actions" role="group" aria-label="BOM Cost Mode">
            <button type="button" class="btn btn-xs ${activeBomMode === "replace" ? "btn-primary" : "btn-ghost"} mono" data-det-bom-mode="replace" aria-pressed="${activeBomMode === "replace" ? "true" : "false"}">Flows Replace Baseline</button>
            <button type="button" class="btn btn-xs ${activeBomMode === "additive" ? "btn-primary" : "btn-ghost"} mono" data-det-bom-mode="additive" aria-pressed="${activeBomMode === "additive" ? "true" : "false"}">Add to Baseline</button>
          </div>
        </div>

        ${bomDoubleCountWarn ? `
          <div class="det-guardrail-banner mt-8" id="detBomDoubleCountBanner" role="alert">
            <span>${ico("alert", 13)} <strong>Possible BOM Double-Count:</strong> ${ctx.escapeHtml(bomDoubleCountWarn.message || "Explicit supply flows are being added on top of baseline BOM.")}</span>
            <button type="button" class="btn btn-xs btn-primary mono" data-det-bom-mode="replace">Switch to Flows Replace Baseline</button>
          </div>
        ` : ""}

        ${equipFlowDefects.map((eqd) => `
          <div class="det-guardrail-banner mt-8" data-det-equip-guardrail="${ctx.escapeHtml(eqd.flowId || "")}" role="alert">
            <span>${ico("alert", 13)} <strong>Equipment Wired as Per-Unit Material:</strong> ${ctx.escapeHtml(eqd.message || "Auto-routed to one-time CapEx so unit economics aren't distorted.")}</span>
            ${eqd.flowId ? `<button type="button" class="btn btn-xs btn-primary mono" data-det-convert-cap-flow="${ctx.escapeHtml(eqd.flowId)}">Convert to Capital Flow</button>` : ""}
          </div>
        `).join("")}

        <div class="table-wrapper mt-12" tabindex="0" role="region" aria-label="Circuit vs Baseline Economics Comparison">
          <table class="data-table">
            <thead>
              <tr>
                <th scope="col">Metric</th>
                <th scope="col">Baseline Economics</th>
                <th scope="col">Evaluated Circuit</th>
                <th scope="col">Delta / Notes</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td><strong>Upfront CapEx</strong></td>
                <td class="mono">${ctx.formatCurrency(baseCapexCmp)}</td>
                <td class="mono"><strong>${ctx.formatCurrency(circuitEval.circuitCapex)}</strong></td>
                <td class="mono">${fmtSignedDelta(Number(circuitEval.circuitCapex || 0) - Number(baseCapexCmp || 0))}${circuitEval.amortizedCapexSavings > 0 ? ` · Shared -${ctx.formatCurrency(circuitEval.amortizedCapexSavings)}` : ""}</td>
              </tr>
              <tr>
                <td><strong>Variable Cost / ${ctx.escapeHtml(econSchema.unitShort)}</strong></td>
                <td class="mono">${ctx.formatCurrency(baseVarCmp)}</td>
                <td class="mono"><strong>${ctx.formatCurrency(circuitEval.circuitVariableCost)}</strong></td>
                <td class="mono">${fmtSignedDelta(Number(circuitEval.circuitVariableCost || 0) - Number(baseVarCmp || 0))} · Direct ${ctx.escapeHtml(econSchema.bomShort || "BoM")} ${ctx.formatCurrency(circuitEval.circuitDirectBom)}</td>
              </tr>
              <tr>
                <td><strong>Gross Margin %</strong></td>
                <td class="mono">${baseGmCmp}%</td>
                <td class="mono"><strong style="color:${Number(circuitEval.impliedGrossMarginPct || 0) >= 45 ? "var(--emerald)" : Number(circuitEval.impliedGrossMarginPct || 0) >= 15 ? "var(--amber)" : "var(--crimson)"}">${circuitEval.impliedGrossMarginPct}%</strong></td>
                <td class="mono">${ctx.formatCurrency(circuitEval.impliedContributionMargin)}/${ctx.escapeHtml(econSchema.unitShort)} contribution</td>
              </tr>
              <tr>
                <td><strong>Op Break-Even</strong></td>
                <td class="mono">${baseBeCmp ?? "—"} u/mo</td>
                <td class="mono"><strong>${circuitEval.impliedBreakEvenUnitsMo ?? "—"} u/mo</strong></td>
                <td class="mono">Capital at Risk: ${ctx.formatCurrency(circuitEval.circuitTotalCapitalAtRisk)}</td>
              </tr>
              <tr>
                <td><strong>Circuit Lead Time</strong></td>
                <td class="mono">${baseLtCmp}d</td>
                <td class="mono"><strong>${circuitEval.circuitLeadTimeDays}d</strong></td>
                <td class="mono">${Number(circuitEval.circuitLeadTimeDays || 0) > 14 ? "Watch (>14d)" : "Within 14d"}</td>
              </tr>
            </tbody>
          </table>
        </div>

        <div class="det-cash-cycle-panel mt-12" id="detCashCyclePanel" data-ccc-idea-id="${ctx.escapeHtml(c.id)}">
          <div class="det-ccc-head">
            <div>
              <h3>${ico("banknote", 14)} Cash-Conversion Cycle &amp; Working-Capital Buffer</h3>
              <p class="panel-sub">90-day cash trough vs. capital ceiling with live What-If payment terms and credit simulation.</p>
            </div>
            <div class="det-ccc-toggles" role="group" aria-label="Cash cycle quick What-If presets">
              <button type="button" class="btn btn-xs btn-ghost mono det-ccc-toggle-chip ${isDeposit50Active ? "is-active" : ""}" data-ccc-preset="deposit50" aria-pressed="${isDeposit50Active ? "true" : "false"}">50% Upfront Deposit</button>
              <button type="button" class="btn btn-xs btn-ghost mono det-ccc-toggle-chip ${isNet60CreditActive ? "is-active" : ""}" data-ccc-preset="net60credit" aria-pressed="${isNet60CreditActive ? "true" : "false"}">Net-60 PO Credit Line</button>
              <button type="button" class="btn btn-xs btn-ghost mono det-ccc-toggle-chip ${isAnnualPrepayActive ? "is-active" : ""}" data-ccc-preset="annualPrepay" aria-pressed="${isAnnualPrepayActive ? "true" : "false"}">Annual Prepay</button>
              <button type="button" class="btn btn-xs btn-ghost mono" id="detCccResetBtn">${ico("refresh", 12)} Reset</button>
            </div>
          </div>

          <div id="detCashCycleLive" class="mt-8">
            ${renderCashCycleLiveHtml(activeCashSim, ctx)}
          </div>

          <div class="det-ccc-inputs mt-12" aria-label="Cash cycle What-If overrides">
            <label class="kg-ctrl-select"><span>Buyer Terms (d)</span>
              <input type="number" id="detCccBuyerTerms" name="buyerPaymentTermsDays" min="0" max="365" step="1" value="${ctx.escapeHtml(String(curBuyerTerms))}" />
            </label>
            <label class="kg-ctrl-select"><span>Buyer Deposit (%)</span>
              <input type="number" id="detCccBuyerDeposit" name="buyerDepositPct" min="0" max="100" step="1" value="${ctx.escapeHtml(String(curBuyerDeposit))}" />
            </label>
            <label class="kg-ctrl-select"><span>Supplier Terms (d)</span>
              <input type="number" id="detCccSupplierTerms" name="supplierTermsDays" min="0" max="365" step="1" value="${ctx.escapeHtml(String(curSupplierTerms))}" />
            </label>
            <label class="kg-ctrl-select"><span>Credit Line (${curSym})</span>
              <input type="number" id="detCccCreditLine" name="creditLineUsd" min="0" step="any" value="${ctx.escapeHtml(String(typeof ctx.toDisplayMoney === "function" ? Math.round(ctx.toDisplayMoney(curCreditLine)) : curCreditLine))}" />
            </label>
            <label class="kg-ctrl-select"><span>Billing Cadence</span>
              <select id="detCccCadence" name="billingCadenceOverride">
                <option value="one_time" ${curCadence === "one_time" ? "selected" : ""}>One-Time</option>
                <option value="monthly" ${curCadence === "monthly" ? "selected" : ""}>Monthly</option>
                <option value="annual" ${curCadence === "annual" ? "selected" : ""}>Annual</option>
              </select>
            </label>
          </div>
        </div>

        <form id="detOutputDeclForm" class="inline-add-bar mt-12">
          <label class="kg-ctrl-select"><span>Output Capability</span>
            <input type="text" id="detOutputCapability" value="${ctx.escapeHtml(c.outputCapability || "")}" placeholder="e.g., Automated SOC2 Drift Evidence" aria-label="Reusable output capability" />
          </label>
          <label class="kg-ctrl-select"><span>Domain</span>
            <select id="detOutputDomain" aria-label="Output capability domain">
              <option value="" ${!c.outputDomain ? "selected" : ""}>Standalone</option>
              <option value="digital" ${c.outputDomain === "digital" ? "selected" : ""}>Digital</option>
              <option value="physical" ${c.outputDomain === "physical" ? "selected" : ""}>Physical</option>
              <option value="operational" ${c.outputDomain === "operational" ? "selected" : ""}>Operational</option>
              <option value="financial" ${c.outputDomain === "financial" ? "selected" : ""}>Financial</option>
            </select>
          </label>
          <label class="kg-ctrl-select"><span>Marginal Unit Cost (${curSym})</span>
            <input type="number" id="detOutputUnitCost" min="0" step="any" value="${c.outputUnitCost != null ? ctx.escapeHtml(String(typeof ctx.toDisplayMoney === "function" ? ctx.toDisplayMoney(c.outputUnitCost) : c.outputUnitCost)) : ""}" placeholder="Auto (${ctx.escapeHtml(ctx.formatCurrency(circuitEval.circuitVariableCost ?? 0))})" aria-label="Marginal unit cost override" style="max-width:120px" />
          </label>
          <button type="submit" class="btn btn-sm btn-ghost mono" id="detSaveOutputDeclBtn">Save Output Declaration</button>
        </form>
      </section>

      <!-- PROGRESSIVE DISCLOSURE DRAWERS -->
      <div class="collapsible-stack mt-16">
        <!-- 1. COST BREAKDOWN (CAPEX, UNIT BoM & WORKING CAPITAL) -->
        <details class="dossier-drawer" data-dossier-drawer="${ctx.escapeHtml(drawerKey("cost"))}" ${isDrawerOpen("cost") ? "open" : ""}>
          <summary>
            <span>${ctx.escapeHtml(econSchema.costDrawerTitle)}</span>
            <span class="mono-pill ${expStatusCls}">${ctx.escapeHtml(costSummaryPill)}</span>
          </summary>
          <div class="dossier-drawer-body">
            <div class="expense-reconcile-grid">
              <div class="expense-bucket-card">
                <div class="bp-k">${ctx.escapeHtml(econSchema.capexCardTitle)}</div>
                <div class="bp-v">${ctx.formatCurrency(bdCap.isItemized ? bdCap.itemizedTotal : bdCap.econCapex)}</div>
                <div class="bp-s">Baseline CapEx: ${ctx.formatCurrency(bdCap.econCapex)} ${bdCap.isItemized ? `· Delta ${fmtSignedDelta(bdCap.delta)}` : "· Aggregate"}</div>
                <div class="bp-s">Recoverable (${bdWc.liquidationPct}%): ${ctx.formatCurrency(bdCap.salvageable)} · Payback: ${bdCap.paybackMonths === null ? "—" : `${bdCap.paybackMonths} mo`}</div>
              </div>
              <div class="expense-bucket-card">
                <div class="bp-k">${ctx.escapeHtml(econSchema.bomCardTitle)}</div>
                <div class="bp-v">${ctx.formatCurrency(bdBom.isItemized ? bdBom.itemizedBomTotal : bdBom.econLandedBom)}/${ctx.escapeHtml(econSchema.unitShort)} <span class="mono-dim">→ Var ${ctx.formatCurrency(bdBom.variableCost)}/${ctx.escapeHtml(econSchema.unitShort)}</span></div>
                <div class="bp-s">Baseline ${ctx.escapeHtml(econSchema.bomShort)}: ${ctx.formatCurrency(bdBom.econLandedBom)} + ${ctx.escapeHtml(econSchema.mfgShort)} ${ctx.formatCurrency(bdBom.outsourcedMfg)} + ${ctx.escapeHtml(econSchema.pkgShort)} ${ctx.formatCurrency(bdBom.pkgShip)} + Buffer ${bdBom.scrapPct}%</div>
                <div class="bp-s">Price ${ctx.formatCurrency(bdBom.sellPrice)}/${ctx.escapeHtml(econSchema.unitShort)} · Monthly @ ${targetMoUnits}/mo: ${ctx.formatCurrency(bdBom.monthlyBomRunRate)}</div>
              </div>
              <div class="expense-bucket-card">
                <div class="bp-k">${ctx.escapeHtml(econSchema.wcCardTitle)}</div>
                <div class="bp-v">${ctx.formatCurrency(bdWc.isItemized ? bdWc.itemizedTotal : bdWc.econInitialInventory)}</div>
                <div class="bp-s">Baseline Working Capital: ${ctx.formatCurrency(bdWc.econInitialInventory)} ${bdWc.isItemized ? `· Delta ${fmtSignedDelta(bdWc.delta)}` : "· Aggregate"}</div>
                <div class="bp-s">CAR ${ctx.formatCurrency(bdWc.totalCapitalAtRisk)} · Recov ${ctx.formatCurrency(bdWc.recoverable)} · Max Loss ${ctx.formatCurrency(bdWc.maxUnrecoverableLoss)}</div>
              </div>
            </div>

            <div class="expense-subpanel mt-12">
              <div class="dossier-label">One-Time CapEx &amp; Equipment (${bdCap.itemCount} items)</div>
              ${capexPanelBody}
            </div>

            <div class="expense-subpanel mt-12">
              <div class="dossier-label">Recurring Per-Unit Raw Materials &amp; Components (${bdBom.itemCount} items)</div>
              ${bomPanelBody}
            </div>

            <div class="expense-subpanel mt-12">
              <div class="dossier-label">Initial Inventory &amp; Working Capital (${bdWc.itemCount} items)</div>
              ${wcPanelBody}
            </div>
          </div>
        </details>

        <!-- 1B. RESOURCES, PARTICIPANTS & MULTI-STAGE TIMELINE -->
        ${(() => {
          const rg = ctx.resourceGraph || null;
          const allSAs = (rg?.stageAssignments || ctx.state?.stageAssignments || []).filter((sa) => sa.ideaId === c.id);
          const poolMap = new Map(((rg?.correlations?.equivalenceSwapPools || []).map((p) => [p.id, p])));
          const unitMap = new Map(((rg?.units || []).map((u) => [u.unitKey, u])));
          const unitCountInIdea = new Map();
          allSAs.forEach((sa) => {
            const k = `${sa.assigneeType}:${sa.assigneeId}`;
            unitCountInIdea.set(k, (unitCountInIdea.get(k) || 0) + 1);
          });
          const reusableMatches = [
            ...((rg?.correlations?.reusableCapabilityMatches || []).filter((m) => m.targetIdeaId === c.id)),
            ...((rg?.correlations?.buyerNeedMatches || []).filter((m) => m.targetIdeaId === c.id))
          ];
          return `
        <details class="dossier-drawer" data-dossier-drawer="${ctx.escapeHtml(drawerKey("resourcesStage"))}" ${isDrawerOpen("resourcesStage") ? "open" : ""}>
          <summary>
            <span>Resources, Participants &amp; Multi-Stage Timeline</span>
            <span class="mono-pill tag-cyan">${allSAs.length} stage slot${allSAs.length === 1 ? "" : "s"}${reusableMatches.length ? ` · ${reusableMatches.length} reuse match${reusableMatches.length === 1 ? "" : "es"}` : ""}</span>
          </summary>
          <div class="dossier-drawer-body">
            <div class="res-subfilter-bar">
              <button type="button" class="btn btn-xs btn-primary mono" id="detAssignResourceBtn">+ Assign / Reuse Resource</button>
              <a class="btn btn-xs btn-ghost mono" href="#/resources">Open Resources Hub &rarr;</a>
            </div>
            ${allSAs.length ? `
              <div class="res-stage-list mt-8">
                ${allSAs.map((sa) => {
                  const uk = `${sa.assigneeType}:${sa.assigneeId}`;
                  const u = unitMap.get(uk);
                  const entFallback = sa.assigneeType === "entity" ? entityById.get(sa.assigneeId) : null;
                  const subIdeaFallback = sa.assigneeType === "idea" ? candNameById.get(sa.assigneeId) : null;
                  const label = u?.name || entFallback?.name || subIdeaFallback || sa.assigneeId;
                  const repeats = unitCountInIdea.get(uk) || 1;
                  const pool = sa.equivalenceClassId ? poolMap.get(sa.equivalenceClassId) : null;
                  const canSwap = Boolean(pool && pool.memberCount >= 2);
                  const normStage = Engine && typeof Engine.normalizeIdeaStage === "function"
                    ? Engine.normalizeIdeaStage(sa.stage || "build", "build")
                    : (sa.stage || "build");
                  const unitHref = sa.assigneeType === "idea"
                    ? `#/ideas/${encodeURIComponent(sa.assigneeId)}`
                    : `#/resources/${ctx.escapeHtml(sa.assigneeType)}/${encodeURIComponent(sa.assigneeId)}`;
                  const hop = hopBySaId.get(sa.id);
                  const calMeta = _calibrationBadgeMeta(hop?.calibrationStatus || "uncalibrated");
                  const isActualsOpen = openActualsForms.has(sa.id);
                  const actCostVal = hop?.actualUnitCost != null
                    ? String(typeof ctx.toDisplayMoney === "function" ? ctx.toDisplayMoney(hop.actualUnitCost) : hop.actualUnitCost)
                    : "";
                  const actLeadVal = hop?.actualLeadDays != null ? String(hop.actualLeadDays) : "";
                  const actNoteVal = hop?.actualSourceNote || "";
                  const hasActuals = Boolean(hop && (hop.hasActualCost || hop.hasActualLead));
                  const actualSummaryParts = [];
                  if (hop?.hasActualCost) actualSummaryParts.push(`Actual ${ctx.formatCurrency(hop.actualUnitCost)} (${hop.costVariancePct > 0 ? "+" : ""}${hop.costVariancePct}%)`);
                  if (hop?.hasActualLead) actualSummaryParts.push(`${hop.actualLeadDays}d (${hop.leadTimeVarianceDays > 0 ? "+" : ""}${hop.leadTimeVarianceDays}d)`);
                  return `
                    <div class="res-stage-row det-stage-row">
                      <div class="det-stage-row-main">
                        <span class="tag tag-cyan mono">S${sa.sequenceStep || 1} · ${ctx.escapeHtml(normStage)}</span>
                        <a href="${unitHref}"><strong>${ctx.escapeHtml(label)}</strong></a>
                        ${sa.assigneeType === "idea" ? `<span class="tag tag-cyan mono">Sub-Idea</span>` : ""}
                        ${repeats >= 2 ? `<span class="tag tag-violet mono">${repeats}x in this idea</span>` : ""}
                        <span class="mono-dim">${ctx.escapeHtml(sa.roleInStage || "")}${sa.costEstimate ? ` · ${ctx.formatCurrency(sa.costEstimate)}` : ""}</span>
                        <span class="mono-tag det-hop-cal-badge ${calMeta.cls}">${ctx.escapeHtml(calMeta.label)}</span>
                        ${actualSummaryParts.length ? `<span class="mono-dim">${ctx.escapeHtml(actualSummaryParts.join(" · "))}</span>` : ""}
                      </div>
                      <div class="row-actions">
                        <button type="button" class="btn btn-xs btn-ghost mono" data-det-actuals-toggle="${ctx.escapeHtml(sa.id)}">${hasActuals ? "Edit Actuals" : "Log Actual Quote/Lead"}</button>
                        ${canSwap ? `<button type="button" class="btn btn-xs btn-ghost mono" data-det-swap="${ctx.escapeHtml(`${sa.id}|${sa.equivalenceClassId}|${sa.assigneeId}`)}">Swap (${pool.memberCount - 1} equiv)</button>` : ""}
                      </div>
                      <form class="det-actuals-form" data-det-actuals-form="${ctx.escapeHtml(sa.id)}" ${isActualsOpen ? "" : "hidden"}>
                        <div class="det-actuals-grid">
                          <label class="kg-ctrl-select"><span>Actual Cost (${curSym})</span>
                            <input type="number" name="actualUnitCost" min="0" step="0.01" value="${ctx.escapeHtml(actCostVal)}" placeholder="Modeled ${ctx.escapeHtml(ctx.formatCurrency(sa.costEstimate || 0))}" />
                          </label>
                          <label class="kg-ctrl-select"><span>Actual Lead (d)</span>
                            <input type="number" name="actualLeadDays" min="0" step="0.1" value="${ctx.escapeHtml(actLeadVal)}" placeholder="Days" />
                          </label>
                          <label class="kg-ctrl-select"><span>Quote / Source Note</span>
                            <input type="text" name="actualSourceNote" value="${ctx.escapeHtml(actNoteVal)}" placeholder="Vendor RFQ # or quote note…" />
                          </label>
                        </div>
                        <div class="row-actions">
                          <button type="submit" class="btn btn-xs btn-primary mono">Save Actuals</button>
                          <button type="button" class="btn btn-xs btn-ghost mono" data-det-actuals-cancel="${ctx.escapeHtml(sa.id)}">Cancel</button>
                        </div>
                      </form>
                    </div>
                  `;
                }).join("")}
              </div>
            ` : `<div class="mono-dim mt-8">No per-stage resource assignments yet. Assign vendors, buyers, supply-chain managers, or financial assets to specific stages.</div>`}

            ${reusableMatches.length ? `
              <div class="dossier-label mt-12">Available Workspace Capabilities &amp; Buyer Needs Matching This Idea</div>
              <div class="res-stage-list mt-8">
                ${reusableMatches.slice(0, 5).map((m) => `
                  <div class="res-radar-row">
                    <span><strong>${ctx.escapeHtml(m.entityName)}</strong> <span class="tag ${m.needName ? "tag-amber" : "tag-cyan"} mono">${ctx.escapeHtml(m.capabilityName || m.needName || "")}</span> <span class="mono-dim">${ctx.escapeHtml(m.reason || "")}</span></span>
                    <button type="button" class="btn btn-xs btn-primary mono" data-det-reuse="${ctx.escapeHtml(`entity:${m.entityId}|${c.id}|${m.capabilityId || m.needId || ""}|${m.capabilityName || m.needName || ""}`)}">Pick Up &amp; Reuse</button>
                  </div>
                `).join("")}
              </div>
            ` : ""}
          </div>
        </details>`;
        })()}

        <!-- 2. KILL TREE & EVIDENCE LEDGER -->
        ${root.VentureDecisionUI ? `
        <details class="dossier-drawer" data-dossier-drawer="${ctx.escapeHtml(ktKey)}" ${ktOpen ? "open" : ""}>
          <summary>
            <span>Kill Tree &amp; Evidence Ledger</span>
            <span class="mono-pill ${contraCount ? "tag-crimson" : highRiskGapCount ? "tag-amber" : "tag-emerald"}">${ctx.escapeHtml(ktSummaryPill)}</span>
          </summary>
          <div class="dossier-drawer-body" id="detKillTreePanel">
            ${root.VentureDecisionUI.renderAssumptionKillTreeHtml(ctx, c.id, { embeddedInDossier: true })}
          </div>
        </details>` : ""}

        <!-- 3. SCORE & HEURISTIC AUDIT (9 CRITERIA + CORRELATIONS) -->
        <details class="dossier-drawer" data-dossier-drawer="${ctx.escapeHtml(drawerKey("audit"))}" ${isDrawerOpen("audit") ? "open" : ""}>
          <summary>
            <span>Score &amp; Heuristic Audit (9 Criteria + Correlations)</span>
            <span class="mono-pill ${ev.rawScore === heur.rawScore ? "tag-emerald" : "tag-amber"}">${ctx.escapeHtml(auditSummaryPill)}</span>
          </summary>
          <div class="dossier-drawer-body">
            <div class="chip-grid">
              <span class="mono-tag tone-${ev.verdict.tone}">${ctx.escapeHtml(humanizeToken(ev.verdict.tier || ev.verdict.code))} · ${ctx.escapeHtml(ev.verdict.shopAction || "Review")}</span>
              <span class="mono-tag tag-cyan">Cluster: ${ctx.escapeHtml(semLabel)}</span>
              ${tags.map((t) => `<span class="mono-tag">#${ctx.escapeHtml(t)}</span>`).join("")}
            </div>

            <div class="ballpark-strip mt-12">
              <div class="ballpark-cell">
                <span class="bp-k">Target Volume Status</span>
                <span class="bp-v">${ctx.escapeHtml(humanizeToken(calc.defaultAliveStatus))}</span>
                <span class="bp-s">${econ.targetMonthlyUnits} u/mo · ${ctx.formatCurrency(calc.monthlySurplus)}/mo</span>
              </div>
              <div class="ballpark-cell">
                <span class="bp-k">Conservative Stress</span>
                <span class="bp-v" style="color:${cons.conservativeAlive === "SAFE_TARGET" || cons.conservativeAlive === "LIVING_FLOOR" ? "var(--emerald)" : cons.conservativeAlive === "OP_ALIVE_ONLY" ? "var(--amber)" : "var(--crimson)"}">${ctx.escapeHtml(humanizeToken(cons.conservativeAlive || "—"))}</span>
                <span class="bp-s">@ ${cons.conservativeUnits ?? "—"} u/mo · ${ctx.formatCurrency(cons.conservativeMonthlySurplus ?? 0)}/mo</span>
              </div>
              <div class="ballpark-cell">
                <span class="bp-k">Conservative Living Net</span>
                <span class="bp-v">${ctx.formatCurrency(cons.conservativeLivingSurplus ?? 0)}/mo</span>
                <span class="bp-s">${cons.isOptimisticVolume ? `${ico("alert", 12)} Optimistic target (&gt;=12 u/mo)` : "Within solo capacity cap"}</span>
              </div>
              <div class="ballpark-cell">
                <span class="bp-k">Effective Gate 0 Cost</span>
                <span class="bp-v">${ctx.formatCurrency(heur.effectiveGate0Cost || 0)}</span>
                <span class="bp-s">Parsed: ${ctx.formatCurrency(heur.parsedGate0Cost || 0)} · ${ev.timeToCashDays ?? 90}d</span>
              </div>
              <div class="ballpark-cell">
                <span class="bp-k">Decision Fit Score</span>
                <span class="bp-v">${ev.verdict.fitScore ?? ev.rawScore}/100</span>
                <span class="bp-s">Action: ${ctx.escapeHtml(ev.verdict.shopAction || "—")}</span>
              </div>
              <div class="ballpark-cell">
                <span class="bp-k">Verification Sources</span>
                <span class="bp-v">${sources.length} URLs</span>
                <span class="bp-s">${provPillHtml} · Desk: ${c.deskPriceVerified ? "Verified (L1+)" : "Unverified (L0)"}</span>
              </div>
            </div>

            <div class="mt-12">
              <div class="dossier-label">Coherence Audit Check</div>
              ${coherenceHtml}
            </div>

            <div class="table-wrapper mt-12" tabindex="0" role="region" aria-label="9-Criterion Score vs Heuristic Audit Table">
              <table>
                <caption class="visually-hidden">9-Criterion Rubric Score vs Heuristic Audit</caption>
                <thead>
                  <tr>
                    <th scope="col">Criterion</th>
                    <th scope="col">Stored</th>
                    <th scope="col">Heuristic</th>
                    <th scope="col">Delta</th>
                    <th scope="col">Stored vs Target</th>
                  </tr>
                </thead>
                <tbody>${heurRowsHtml}</tbody>
              </table>
            </div>

            ${mergedProvHtml}
            ${corrHtml}
          </div>
        </details>

        <!-- 4. SUPPLIERS, BUYERS & INTEGRATION SEQUENCE -->
        <details class="dossier-drawer" data-dossier-drawer="${ctx.escapeHtml(drawerKey("ecosystem"))}" ${isDrawerOpen("ecosystem") ? "open" : ""}>
          <summary>
            <span>Suppliers, Buyers &amp; Integration Sequence</span>
            <span class="mono-pill tag-cyan">${ctx.escapeHtml(ecoSummaryPill)}</span>
          </summary>
          <div class="dossier-drawer-body">
            <div>
              <div class="dossier-label">Sequence of Integration (${seq.length} steps)</div>
              <div class="seq-pipeline">${seqHtml}</div>
              <form id="detAddSeqForm" class="inline-add-bar mt-12">
                <input type="text" id="seqPhase" placeholder="Phase (e.g. Enclosure Batch)" required />
                <input type="text" id="seqRole" placeholder="Party (e.g. Supplier / Vendor)" required />
                <input type="text" id="seqDetail" placeholder="What happens at this integration step…" required />
                <button type="submit" class="btn btn-sm btn-primary">+ Add Step</button>
              </form>
            </div>

            <div class="grid-two mt-16">
              <div>
                <div class="panel-head">
                  <div>
                    <div class="dossier-label" style="margin-bottom:2px">Linked Suppliers &amp; Vendors</div>
                    <p class="panel-sub">Direct fabless/COTS chain feeding this idea.</p>
                  </div>
                  <button type="button" class="btn btn-sm btn-primary" id="detNewSupplyBtn">+ New Supplier</button>
                </div>
                <div class="table-wrapper">
                  <table>
                    <thead><tr><th>Entity</th><th>Role</th><th>MOQ / ${curSym}</th><th>Lead</th><th>Score</th><th>Actions</th></tr></thead>
                    <tbody>${supplyRows}</tbody>
                  </table>
                </div>
                <form id="detLinkSupplyForm" class="inline-add-bar mt-12">
                  <select id="detSupplySel" aria-label="Select supplier to link">${supplyOptions}</select>
                  <input type="number" id="detSupplyStep" min="1" max="10" value="1" title="Integration Step #" aria-label="Integration Step" style="max-width:68px" />
                  <button type="submit" class="btn btn-sm btn-ghost">+ Link to Idea</button>
                </form>
              </div>

              <div>
                <div class="panel-head">
                  <div>
                    <div class="dossier-label" style="margin-bottom:2px">Linked Buyers &amp; Integrators</div>
                    <p class="panel-sub">Out-of-loop discovery &amp; pilot pipeline.</p>
                  </div>
                  <button type="button" class="btn btn-sm btn-primary" id="detNewBuyerBtn">+ New Buyer</button>
                </div>
                <div class="table-wrapper">
                  <table>
                    <thead><tr><th>Entity</th><th>Role</th><th>Proof</th><th>Signal / Ticket</th><th>Actions</th></tr></thead>
                    <tbody>${buyerRows}</tbody>
                  </table>
                </div>
                <form id="detLinkBuyerForm" class="inline-add-bar mt-12">
                  <select id="detBuyerSel" aria-label="Select buyer to link">${buyerOptions}</select>
                  <input type="number" id="detBuyerStep" min="1" max="10" value="4" title="Integration Step #" aria-label="Integration Step" style="max-width:68px" />
                  <button type="submit" class="btn btn-sm btn-ghost">+ Link to Idea</button>
                </form>
              </div>
            </div>
          </div>
        </details>

        <!-- 5. RESEARCH NOTES & CALL LOG -->
        <details class="dossier-drawer" data-dossier-drawer="${ctx.escapeHtml(drawerKey("notes"))}" ${isDrawerOpen("notes") ? "open" : ""}>
          <summary>
            <span>Research Notes &amp; Call Log</span>
            <span class="mono-pill">${ctx.escapeHtml(notesSummaryPill)}</span>
          </summary>
          <div class="dossier-drawer-body">
            <form id="detAddNoteForm" class="note-composer">
              <select id="detNoteCat" aria-label="Note category">
                ${noteCats.map((cat) => `<option value="${ctx.escapeHtml(cat)}">${ctx.escapeHtml(humanizeToken(cat))}</option>`).join("")}
              </select>
              <textarea id="detNoteBody" rows="2" required aria-label="Note body" placeholder="Log a vendor quote, buyer objection, tolerance catch, or technical insight…"></textarea>
              <button type="submit" class="btn btn-primary">Save Note</button>
            </form>
            <div class="notes-feed mt-12">${notesHtml}</div>
          </div>
        </details>

        <!-- 6. SWOT, ROADMAP & VERIFICATION SOURCES -->
        <details class="dossier-drawer" data-dossier-drawer="${ctx.escapeHtml(drawerKey("swot"))}" ${isDrawerOpen("swot") ? "open" : ""}>
          <summary>
            <span>SWOT, Roadmap &amp; Verification Sources</span>
            <span class="mono-pill">${ctx.escapeHtml(swotSummaryPill)}</span>
          </summary>
          <div class="dossier-drawer-body">
            <div class="swot-grid">
              <div class="swot-cell swot-s"><div class="swot-head">Strengths</div><ul class="swot-list">${renderList(swot.strengths)}</ul></div>
              <div class="swot-cell swot-w"><div class="swot-head">Weaknesses</div><ul class="swot-list">${renderList(swot.weaknesses)}</ul></div>
              <div class="swot-cell swot-o"><div class="swot-head">Opportunities</div><ul class="swot-list">${renderList(swot.opportunities)}</ul></div>
              <div class="swot-cell swot-t"><div class="swot-head">Threats</div><ul class="swot-list">${renderList(swot.threats)}</ul></div>
            </div>
            <div class="kill-grid mt-12">
              <div class="kv-box"><span class="kv-k">OTS / Black-Box Stack</span>${ctx.escapeHtml(c.blackbox || "—")}</div>
              <div class="kv-box"><span class="kv-k">L4 Revenue-Gated Ceiling</span>${ctx.formatCurrencyK(ceil.unlockedCeiling)} (Potential ${ctx.formatCurrencyK(ceil.theoreticalCeiling)} @ L4)</div>
            </div>
            ${d.distributionEngine ? `<div class="dist-box"><span class="kv-k">Distribution Engine</span>${ctx.escapeHtml(d.distributionEngine)}</div>` : ""}
            ${d.preMortem ? `<div class="premortem-box"><span class="kv-k">Pre-Mortem Risk Analysis</span>${ctx.escapeHtml(d.preMortem)}</div>` : ""}
            <div class="mt-12">
              <span class="kv-k">Launch Roadmap</span>
              <ol class="roadmap-list">${renderList(d.launchRoadmap)}</ol>
            </div>
            <div class="mt-12">
              <span class="kv-k">Verification Sources (${sources.length})</span>
              ${sourcesHtml}
            </div>
          </div>
        </details>
      </div>
    `;

    host.querySelectorAll("details.dossier-drawer[data-dossier-drawer]").forEach((det) => {
      if (!(det instanceof HTMLDetailsElement)) return;
      det.addEventListener("toggle", () => {
        const key = det.dataset.dossierDrawer;
        if (!key) return;
        userToggledDrawerKeys.add(key);
        if (det.open) openDrawerKeys.add(key);
        else openDrawerKeys.delete(key);
      });
    });

    host.querySelectorAll("[data-det-triage]").forEach((btn) => {
      if (!(btn instanceof HTMLElement)) return;
      btn.addEventListener("click", () => ctx.onTriage(c.id, btn.dataset.detTriage));
    });
    document.getElementById("detSimBtn")?.addEventListener("click", () => ctx.onSimulate(c.id));
    document.getElementById("detOpenCircuitCanvasBtn")?.addEventListener("click", () => {
      if (typeof ctx.openIdeaCircuitFocus === "function") {
        ctx.openIdeaCircuitFocus(c.id);
      } else if (root.VentureKnowledgeUI && typeof root.VentureKnowledgeUI.setFocusIdea === "function") {
        root.VentureKnowledgeUI.setFocusIdea(c.id);
        root.VentureAppHooks?.().switchTab("patterns");
      } else {
        window.location.hash = "#/patterns";
      }
    });
    document.getElementById("detSyncCircuitEconBtn")?.addEventListener("click", async () => {
      if (typeof ctx.syncCircuitEcon === "function") {
        await ctx.syncCircuitEcon(c.id);
      }
    });

    host.querySelectorAll("[data-det-bom-mode]").forEach((btn) => {
      if (!(btn instanceof HTMLElement)) return;
      btn.addEventListener("click", async () => {
        const mode = btn.dataset.detBomMode === "additive" ? "additive" : "replace";
        const anyCtx = /** @type {any} */ (ctx);
        if (typeof anyCtx.setIdeaBomCostMode === "function") {
          await anyCtx.setIdeaBomCostMode(c.id, mode);
        } else {
          c.econ = { ...(c.econ || {}), bomCostMode: mode };
          renderIdeaDetail(ctx, c.id);
        }
      });
    });

    host.querySelectorAll("[data-det-convert-cap-flow]").forEach((btn) => {
      if (!(btn instanceof HTMLElement)) return;
      btn.addEventListener("click", async () => {
        const flowId = btn.dataset.detConvertCapFlow;
        if (!flowId) return;
        const cf = (ctx.state?.circuitFlows || []).find((f) => f && f.id === flowId);
        const anyCtx = /** @type {any} */ (ctx);
        if (cf && typeof anyCtx.wireCircuitFlow === "function") {
          await anyCtx.wireCircuitFlow({
            ...cf,
            id: cf.id,
            flowType: "capital",
            billingCadence: "one_time"
          });
        }
      });
    });

    document.getElementById("detExportCircuitBtn")?.addEventListener("click", async () => {
      const anyCtx = /** @type {any} */ (ctx);
      if (typeof anyCtx.exportCircuitPack === "function") {
        const pack = await anyCtx.exportCircuitPack(c.id);
        if (pack && typeof document !== "undefined" && typeof Blob === "function" && typeof URL !== "undefined" && typeof URL.createObjectURL === "function") {
          const blob = new Blob([JSON.stringify(pack, null, 2)], { type: "application/json" });
          const url = URL.createObjectURL(blob);
          const a = document.createElement("a");
          a.href = url;
          a.download = `${c.id}_circuit_pack.json`;
          document.body.appendChild(a);
          a.click();
          a.remove();
          setTimeout(() => URL.revokeObjectURL(url), 1000);
        }
      }
    });

    host.querySelectorAll("[data-det-actuals-toggle]").forEach((btn) => {
      if (!(btn instanceof HTMLElement)) return;
      btn.addEventListener("click", () => {
        const saId = btn.dataset.detActualsToggle;
        if (!saId) return;
        if (openActualsForms.has(saId)) openActualsForms.delete(saId);
        else openActualsForms.add(saId);
        const form = host.querySelector(`[data-det-actuals-form="${saId}"]`);
        if (form instanceof HTMLElement) {
          form.hidden = !openActualsForms.has(saId);
        } else {
          renderIdeaDetail(ctx, c.id);
        }
      });
    });

    host.querySelectorAll("[data-det-actuals-cancel]").forEach((btn) => {
      if (!(btn instanceof HTMLElement)) return;
      btn.addEventListener("click", () => {
        const saId = btn.dataset.detActualsCancel;
        if (!saId) return;
        openActualsForms.delete(saId);
        const form = host.querySelector(`[data-det-actuals-form="${saId}"]`);
        if (form instanceof HTMLElement) form.hidden = true;
      });
    });

    host.querySelectorAll("[data-det-actuals-form]").forEach((form) => {
      if (!(form instanceof HTMLElement)) return;
      form.addEventListener("submit", async (e) => {
        e.preventDefault();
        const saId = form.dataset.detActualsForm;
        if (!saId) return;
        const costIn = /** @type {HTMLInputElement | null} */ (form.querySelector('input[name="actualUnitCost"]'));
        const leadIn = /** @type {HTMLInputElement | null} */ (form.querySelector('input[name="actualLeadDays"]'));
        const noteIn = /** @type {HTMLInputElement | null} */ (form.querySelector('input[name="actualSourceNote"]'));
        const rawCost = String(costIn?.value ?? "").trim();
        const rawLead = String(leadIn?.value ?? "").trim();
        const rawNote = String(noteIn?.value ?? "").trim();
        const fromDisp = (v) => (typeof (/** @type {any} */ (ctx)).fromDisplayMoney === "function" ? (/** @type {any} */ (ctx)).fromDisplayMoney(v) : v);
        const payload = {
          ...(rawCost !== "" ? { actualUnitCost: Math.max(0, fromDisp(Number(rawCost))) } : {}),
          ...(rawLead !== "" ? { actualLeadDays: Math.max(0, Number(rawLead)) } : {}),
          ...(rawNote !== "" ? { actualSourceNote: rawNote } : {})
        };
        if (!Object.keys(payload).length) return;
        const anyCtx = /** @type {any} */ (ctx);
        let out = null;
        if (typeof anyCtx.recordStageActuals === "function") {
          out = await anyCtx.recordStageActuals(saId, payload);
        } else {
          const targetSa = (ctx.state?.stageAssignments || []).find((x) => x.id === saId);
          if (targetSa) {
            if (payload.actualUnitCost !== undefined) /** @type {any} */ (targetSa).actualUnitCost = payload.actualUnitCost;
            if (payload.actualLeadDays !== undefined) /** @type {any} */ (targetSa).actualLeadDays = payload.actualLeadDays;
            if (payload.actualSourceNote !== undefined) /** @type {any} */ (targetSa).actualSourceNote = payload.actualSourceNote;
            /** @type {any} */ (targetSa).actualVerifiedAt = new Date().toISOString();
          }
          out = { ok: true, assignment: targetSa, variance: computeClientCircuitVariance(c.id, ctx) };
        }
        if (out && out.assignment) {
          const idx = (ctx.state?.stageAssignments || []).findIndex((x) => x.id === saId);
          if (idx >= 0) ctx.state.stageAssignments[idx] = { ...ctx.state.stageAssignments[idx], ...out.assignment };
        }
        if (out && out.variance) {
          varianceCacheByIdea.set(c.id, { rev: ctx.stateRevision ?? "__no_rev__", data: out.variance });
        } else {
          varianceCacheByIdea.delete(c.id);
        }
        openActualsForms.delete(saId);
        const freshCtx = /** @type {any} */ (root).VentureAppHooks?.().buildUiCtx?.() || ctx;
        renderIdeaDetail(freshCtx, c.id);
      });
    });

    const syncCccUi = (ovrMap, syncInputs = false) => {
      const cleaned = {};
      for (const [k, v] of Object.entries(ovrMap || {})) {
        if (v !== undefined && v !== null && String(v).trim() !== "") {
          cleaned[k] = v;
        }
      }
      if (Object.keys(cleaned).length) cccOverridesByIdea.set(c.id, cleaned);
      else cccOverridesByIdea.delete(c.id);

      const hasOvrNow = Object.keys(cleaned).length > 0;
      const simNow = Engine && typeof Engine.simulateCashConversionCycle === "function"
        ? Engine.simulateCashConversionCycle(c, evalCircuitCtx, hasOvrNow ? cleaned : null, ctx.meta)
        : null;
      const liveEl = document.getElementById("detCashCycleLive");
      if (liveEl) liveEl.innerHTML = renderCashCycleLiveHtml(simNow, ctx);

      const depActive = Number(cleaned.buyerDepositPct) === 50;
      const net60Active = Number(cleaned.supplierTermsDays) === 60 && Number(cleaned.creditLineUsd || 0) > 0;
      const annActive = cleaned.billingCadenceOverride === "annual";
      host.querySelectorAll("[data-ccc-preset]").forEach((b) => {
        if (!(b instanceof HTMLElement)) return;
        const p = b.dataset.cccPreset;
        const act = p === "deposit50" ? depActive : (p === "net60credit" ? net60Active : (p === "annualPrepay" ? annActive : false));
        b.classList.toggle("is-active", act);
        b.setAttribute("aria-pressed", act ? "true" : "false");
      });

      if (syncInputs && simNow?.effectiveTerms) {
        const eff = simNow.effectiveTerms;
        const btIn = /** @type {HTMLInputElement | null} */ (document.getElementById("detCccBuyerTerms"));
        const bdIn = /** @type {HTMLInputElement | null} */ (document.getElementById("detCccBuyerDeposit"));
        const stIn = /** @type {HTMLInputElement | null} */ (document.getElementById("detCccSupplierTerms"));
        const clIn = /** @type {HTMLInputElement | null} */ (document.getElementById("detCccCreditLine"));
        const cdSel = /** @type {HTMLSelectElement | null} */ (document.getElementById("detCccCadence"));
        if (btIn) btIn.value = String(cleaned.buyerPaymentTermsDays ?? eff.buyerPaymentTermsDays ?? 0);
        if (bdIn) bdIn.value = String(cleaned.buyerDepositPct ?? eff.buyerDepositPct ?? 0);
        if (stIn) stIn.value = String(cleaned.supplierTermsDays ?? eff.supplierTermsDays ?? 0);
        if (clIn) {
          const rawLineUsd = cleaned.creditLineUsd ?? eff.creditLineUsd ?? 0;
          const dispLine = typeof (/** @type {any} */ (ctx)).toDisplayMoney === "function"
            ? Math.round((/** @type {any} */ (ctx)).toDisplayMoney(rawLineUsd))
            : rawLineUsd;
          clIn.value = String(dispLine);
        }
        if (cdSel) cdSel.value = String(cleaned.billingCadenceOverride || eff.billingCadence || "one_time");
      }

      if (typeof ctx.simulateIdeaCashCycle === "function") {
        const nextGen = (cccSimGenByIdea.get(c.id) || 0) + 1;
        cccSimGenByIdea.set(c.id, nextGen);
        Promise.resolve(ctx.simulateIdeaCashCycle(c.id, cleaned))
          .then((srvSim) => {
            if (!srvSim || typeof srvSim !== "object") return;
            if (cccSimGenByIdea.get(c.id) !== nextGen) return;
            const panel = document.getElementById("detCashCyclePanel");
            if (!panel || panel.dataset.cccIdeaId !== c.id) return;
            const targetLive = document.getElementById("detCashCycleLive");
            if (targetLive) targetLive.innerHTML = renderCashCycleLiveHtml(srvSim, ctx);
          })
          .catch(() => {});
      }
    };

    host.querySelectorAll("[data-ccc-preset]").forEach((btn) => {
      if (!(btn instanceof HTMLElement)) return;
      btn.addEventListener("click", () => {
        const preset = btn.dataset.cccPreset;
        const cur = { ...(cccOverridesByIdea.get(c.id) || {}) };
        if (preset === "deposit50") {
          if (Number(cur.buyerDepositPct) === 50) delete cur.buyerDepositPct;
          else cur.buyerDepositPct = 50;
        } else if (preset === "net60credit") {
          const isSet = Number(cur.supplierTermsDays) === 60 && Number(cur.creditLineUsd || 0) > 0;
          if (isSet) {
            delete cur.supplierTermsDays;
            delete cur.creditLineUsd;
          } else {
            cur.supplierTermsDays = 60;
            const suggestedLine = Math.max(10000, Math.ceil((Number(baseCashSim?.peakWorkingCapitalDrawUsd || 0) || 10000) / 1000) * 1000);
            cur.creditLineUsd = suggestedLine;
          }
        } else if (preset === "annualPrepay") {
          if (cur.billingCadenceOverride === "annual") delete cur.billingCadenceOverride;
          else cur.billingCadenceOverride = "annual";
        }
        syncCccUi(cur, true);
      });
    });

    document.getElementById("detCccResetBtn")?.addEventListener("click", () => {
      syncCccUi({}, true);
    });

    const inputBindings = [
      { id: "detCccBuyerTerms", key: "buyerPaymentTermsDays", evt: "input", parse: (v) => Math.max(0, Math.min(365, Number(v || 0) || 0)) },
      { id: "detCccBuyerDeposit", key: "buyerDepositPct", evt: "input", parse: (v) => Math.max(0, Math.min(100, Number(v || 0) || 0)) },
      { id: "detCccSupplierTerms", key: "supplierTermsDays", evt: "input", parse: (v) => Math.max(0, Math.min(365, Number(v || 0) || 0)) },
      { id: "detCccCreditLine", key: "creditLineUsd", evt: "input", parse: (v) => {
        const n = Math.max(0, Number(v || 0) || 0);
        return typeof (/** @type {any} */ (ctx)).fromDisplayMoney === "function" ? (/** @type {any} */ (ctx)).fromDisplayMoney(n) : n;
      } },
      { id: "detCccCadence", key: "billingCadenceOverride", evt: "change", parse: (v) => String(v || "one_time") }
    ];

    inputBindings.forEach((b) => {
      const el = document.getElementById(b.id);
      if (!el) return;
      el.addEventListener(b.evt, () => {
        const cur = { ...(cccOverridesByIdea.get(c.id) || {}) };
        const raw = (/** @type {HTMLInputElement | HTMLSelectElement} */ (el)).value;
        if (String(raw ?? "").trim() === "") {
          delete cur[b.key];
        } else {
          cur[b.key] = b.parse(raw);
        }
        syncCccUi(cur, false);
      });
    });
    document.getElementById("detOutputDeclForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const capEl = /** @type {HTMLInputElement | null} */ (document.getElementById("detOutputCapability"));
      const domEl = /** @type {HTMLSelectElement | null} */ (document.getElementById("detOutputDomain"));
      const costEl = /** @type {HTMLInputElement | null} */ (document.getElementById("detOutputUnitCost"));
      const outputCapability = (capEl?.value || "").trim();
      const outputDomain = (domEl?.value || "").trim();
      const rawCost = (costEl?.value || "").trim();
      const rawNum = rawCost === "" ? null : Math.max(0, Number(rawCost) || 0);
      const outputUnitCost = rawNum === null
        ? null
        : (typeof (/** @type {any} */ (ctx)).fromDisplayMoney === "function" ? (/** @type {any} */ (ctx)).fromDisplayMoney(rawNum) : rawNum);
      if (typeof ctx.saveIdeaOutputDecl === "function") {
        await ctx.saveIdeaOutputDecl(c.id, { outputCapability, outputDomain, outputUnitCost });
      }
    });
    document.getElementById("detExpBtn")?.addEventListener("click", () => ctx.onKillTest(c.id));
    document.getElementById("detEditBtn")?.addEventListener("click", () => ctx.onEdit(c.id));
    document.getElementById("detCompleteDossierBtn")?.addEventListener("click", () => ctx.onEdit(c.id));
    document.getElementById("detDelBtn")?.addEventListener("click", () => {
      ctx.onRemove(c.id);
      window.location.hash = "#/ideas";
    });

    document.getElementById("detNewSupplyBtn")?.addEventListener("click", () => ctx.onOpenEntityModal(null, c.id, "Supplier"));
    document.getElementById("detNewBuyerBtn")?.addEventListener("click", () => ctx.onOpenEntityModal(null, c.id, "Buyer"));

    host.querySelectorAll("[data-det-edit-ent]").forEach((btn) => {
      if (!(btn instanceof HTMLElement)) return;
      btn.addEventListener("click", () => ctx.onOpenEntityModal(btn.dataset.detEditEnt, c.id));
    });

    host.querySelectorAll("[data-det-unlink]").forEach((btn) => {
      if (!(btn instanceof HTMLElement)) return;
      btn.addEventListener("click", () => {
        const doUnlink = () => ctx.onUnlinkEntity(c.id, btn.dataset.detUnlink, btn.dataset.rel);
        if (typeof root.VentureArmConfirm === "function") {
          root.VentureArmConfirm(btn, doUnlink, "Confirm?");
        } else {
          doUnlink();
        }
      });
    });

    document.getElementById("detLinkSupplyForm")?.addEventListener("submit", (e) => {
      e.preventDefault();
      const sel = /** @type {HTMLSelectElement | null} */ (document.getElementById("detSupplySel"));
      const opt = sel?.options[sel.selectedIndex];
      const stepEl = /** @type {HTMLInputElement | null} */ (document.getElementById("detSupplyStep"));
      const step = Number(stepEl?.value) || 1;
      if (sel?.value) ctx.onLinkEntity(c.id, sel.value, opt?.dataset?.role || "supplier", step);
    });

    document.getElementById("detLinkBuyerForm")?.addEventListener("submit", (e) => {
      e.preventDefault();
      const sel = /** @type {HTMLSelectElement | null} */ (document.getElementById("detBuyerSel"));
      const opt = sel?.options[sel.selectedIndex];
      const stepEl = /** @type {HTMLInputElement | null} */ (document.getElementById("detBuyerStep"));
      const step = Number(stepEl?.value) || 4;
      if (sel?.value) ctx.onLinkEntity(c.id, sel.value, opt?.dataset?.role || "buyer", step);
    });

    document.getElementById("detAddSeqForm")?.addEventListener("submit", (e) => {
      e.preventDefault();
      const phase = (/** @type {HTMLInputElement | null} */ (document.getElementById("seqPhase"))?.value || "").trim();
      const partyRole = (/** @type {HTMLInputElement | null} */ (document.getElementById("seqRole"))?.value || "").trim();
      const detail = (/** @type {HTMLInputElement | null} */ (document.getElementById("seqDetail"))?.value || "").trim();
      if (!phase || !detail) return;
      ctx.onAddSequenceStep(c.id, { phase, partyRole, detail });
    });

    document.getElementById("detAddNoteForm")?.addEventListener("submit", (e) => {
      e.preventDefault();
      const category = /** @type {HTMLSelectElement | null} */ (document.getElementById("detNoteCat"))?.value || "FIELD_NOTE";
      const body = (/** @type {HTMLTextAreaElement | null} */ (document.getElementById("detNoteBody"))?.value || "").trim();
      if (!body) return;
      ctx.onAddNote(c.id, category, body);
    });

    host.querySelectorAll("[data-del-note]").forEach((btn) => {
      if (!(btn instanceof HTMLElement)) return;
      btn.addEventListener("click", () => {
        const doDel = () => ctx.onDeleteNote(btn.dataset.delNote);
        if (typeof root.VentureArmConfirm === "function") {
          root.VentureArmConfirm(btn, doDel, "Confirm?");
        } else {
          doDel();
        }
      });
    });

    const ktPanel = document.getElementById("detKillTreePanel");
    if (ktPanel && root.VentureDecisionUI && ctx.decisionCallbacks) {
      root.VentureDecisionUI.bindAssumptionKillTreeEvents(ktPanel, ctx, ctx.decisionCallbacks);
    }

    document.getElementById("detAssignResourceBtn")?.addEventListener("click", () => {
      if (ctx.openStageReuseModal) {
        ctx.openStageReuseModal({ mode: "reuse", targetIdeaId: c.id });
      }
    });
    host.querySelectorAll("[data-det-swap]").forEach((btn) => {
      if (!(btn instanceof HTMLElement)) return;
      btn.addEventListener("click", () => {
        const [assignmentId, eqId, curId] = (btn.dataset.detSwap || "").split("|");
        if (ctx.openStageReuseModal) {
          ctx.openStageReuseModal({ mode: "swap", assignmentId, equivalenceClassId: eqId, currentAssigneeId: curId });
        }
      });
    });
    host.querySelectorAll("[data-det-reuse]").forEach((btn) => {
      if (!(btn instanceof HTMLElement)) return;
      btn.addEventListener("click", () => {
        const [uk, targetIdeaId, capId, roleInStage] = (btn.dataset.detReuse || "").split("|");
        const [unitType, unitId] = (uk || "").split(":");
        if (ctx.openStageReuseModal) {
          ctx.openStageReuseModal({ mode: "reuse", unitType, unitId, targetIdeaId, capabilityId: capId, roleInStage });
        }
      });
    });
  }

  root.VentureIdeaDetail = { renderIdeaDetail, computeClientCircuitVariance };
})(typeof globalThis !== "undefined" ? globalThis : this);
