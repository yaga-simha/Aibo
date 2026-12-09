(function (root) {
  "use strict";

  function renderIdeaDetail(ctx, ideaId) {
    const host = document.getElementById("ideaDetailRoot");
    if (!host) return;

    const item = ctx.evaluated.find((x) => x.candidate.id === ideaId);
    if (!item) {
      host.innerHTML = `
        <div class="panel">
          <h1>IDEA_NOT_FOUND</h1>
          <p class="panel-sub">Candidate ID <code>${ctx.escapeHtml(ideaId || "")}</code> does not exist in SQLite.</p>
          <a class="btn btn-primary mono mt-12" href="#/ideas">← BACK TO IDEA ATLAS</a>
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
      ? `<span class="mono-tag suspect-badge ${suspectTone}" title="${ctx.escapeHtml(suspect.reason || "Flagged by local Gemma 4 K1/K3/K4 pre-screener")}">⚠ GEMMA4 ${ctx.escapeHtml(suspectCodes)} SUSPECT</span>`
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
      return `<a class="mono-tag dep-count-badge ${tone}" href="#/resources/${encodeURIComponent(rid)}" title="Inspect cross-project dependencies in Resource Repository">USED BY ${cnt} ${cnt === 1 ? "PROJECT" : "PROJECTS"}</a>`;
    };
    const renderSrcCell = (item) => {
      const safeHref = ctx.safeUrl(item.sourceUrl || "");
      return safeHref
        ? `<a class="mono-tag tag-cyan" href="${ctx.escapeHtml(safeHref)}" target="_blank" rel="noopener noreferrer">SRC ↗</a>`
        : `<span class="mono-dim">—</span>`;
    };

    const curSym = ctx.escapeHtml(ctx.currencySymbol || "$");
    const bdCap = breakdown.oneTimeCapex;
    const bdBom = breakdown.recurringPerUnit;
    const bdWc = breakdown.workingCapital;
    const bdRec = breakdown.reconciliation;
    const fmtSignedDelta = (n) => (n >= 0 ? `+${ctx.formatCurrency(n)}` : ctx.formatCurrency(n));

    let expStatusCls = "tag-cyan";
    let expStatusText = "LEGACY_AGGREGATE_FALLBACK";
    if (bdRec.status === "RECONCILED") {
      expStatusCls = "tag-emerald";
      expStatusText = `ITEMIZED_RECONCILED (${breakdown.totalItemCount} items)`;
    } else if (bdRec.status === "DELTA_WARN") {
      expStatusCls = "tag-amber";
      const dParts = [];
      if (bdRec.capexExceedsWarn) dParts.push(`CapEx ${fmtSignedDelta(bdRec.capexDelta)}`);
      if (bdRec.bomExceedsWarn) dParts.push(`BoM ${fmtSignedDelta(bdRec.bomDelta)}`);
      if (bdRec.workingCapitalExceedsWarn) dParts.push(`WC ${fmtSignedDelta(bdRec.workingCapitalDelta)}`);
      expStatusText = `ITEMIZED_DELTA (${dParts.join(" · ") || "Check Totals"})`;
    } else if (bdRec.status === "PARTIAL_ITEMIZED") {
      expStatusCls = "tag-cyan";
      expStatusText = `PARTIAL_ITEMIZED (${breakdown.totalItemCount} items)`;
    }

    const capexPanelBody = bdCap.isItemized
      ? `
        <div tabindex="0" role="region" aria-label="One-Time CapEx and Equipment Items" class="table-wrapper mt-8">
          <table class="data-table expense-table">
            <thead>
              <tr>
                <th scope="col">EQUIPMENT / TOOLING &amp; SPEC</th>
                <th scope="col">CATEGORY</th>
                <th scope="col">QTY</th>
                <th scope="col">UNIT COST (${curSym})</th>
                <th scope="col">LINE TOTAL (${curSym})</th>
                <th scope="col">SALVAGE / OTS</th>
                <th scope="col">SHARED ACROSS PROJECTS</th>
                <th scope="col">SRC</th>
              </tr>
            </thead>
            <tbody>
              ${bdCap.items
                .map(
                  (it) => `
                <tr>
                  <td data-label="EQUIPMENT"><strong>${ctx.escapeHtml(it.name)}</strong>${it.spec ? `<div class="task-sub">${ctx.escapeHtml(it.spec)}</div>` : ""}${it.notes ? `<div class="task-sub">${ctx.escapeHtml(it.notes)}</div>` : ""}</td>
                  <td data-label="CATEGORY"><span class="mono-tag tag-amber">${ctx.escapeHtml(String(it.category || "equipment").toUpperCase())}</span></td>
                  <td data-label="QTY" class="mono">${it.qty} ${ctx.escapeHtml(it.unit || "unit")}</td>
                  <td data-label="UNIT_COST" class="mono">${ctx.formatCurrency(it.unitCost)}</td>
                  <td data-label="LINE_TOTAL" class="mono"><strong>${ctx.formatCurrency(it.lineTotal)}</strong></td>
                  <td data-label="SALVAGE_OTS" class="mono">${it.salvagePct}% · ${it.isOts ? "OTS" : "CUSTOM"}</td>
                  <td data-label="SHARED">${renderSharedPill(it)}</td>
                  <td data-label="SRC">${renderSrcCell(it)}</td>
                </tr>`
                )
                .join("")}
            </tbody>
          </table>
        </div>`
      : `<div class="legacy-fallback-banner mt-8">
          <div>
            <strong>Aggregate CapEx: ${ctx.formatCurrency(bdCap.econCapex)}</strong>
            <div class="task-sub">Using aggregate <code>econ.capex</code> until itemized Gate 1–2 equipment &amp; tooling lines are added.</div>
          </div>
          <span class="mono-tag">SALVAGE EST: ${ctx.formatCurrency(bdCap.salvageable)}</span>
        </div>`;

    const targetMoUnits = Number(bdBom.targetMonthlyUnits || 0);
    const bomPanelBody = bdBom.isItemized
      ? `
        <div tabindex="0" role="region" aria-label="Recurring Per-Unit Raw Materials and Components" class="table-wrapper mt-8">
          <table class="data-table expense-table">
            <thead>
              <tr>
                <th scope="col">RAW MATERIAL / COMPONENT &amp; SPEC</th>
                <th scope="col">CATEGORY</th>
                <th scope="col">QTY / UNIT</th>
                <th scope="col">UNIT COST (${curSym})</th>
                <th scope="col">PER-UNIT TOTAL (${curSym})</th>
                <th scope="col">MONTHLY @ ${targetMoUnits} u/mo</th>
                <th scope="col">SHARED ACROSS PROJECTS</th>
                <th scope="col">SRC</th>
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
                  <td data-label="ITEM"><strong>${ctx.escapeHtml(it.name)}</strong>${it.spec ? `<div class="task-sub">${ctx.escapeHtml(it.spec)}</div>` : ""}${it.notes ? `<div class="task-sub">${ctx.escapeHtml(it.notes)}</div>` : ""}</td>
                  <td data-label="CATEGORY"><span class="mono-tag ${catCls}">${ctx.escapeHtml(catUpper)}</span></td>
                  <td data-label="QTY_UNIT" class="mono">${it.qty} ${ctx.escapeHtml(it.unit || "pcs")}</td>
                  <td data-label="UNIT_COST" class="mono">${ctx.formatCurrency(it.unitCost)}</td>
                  <td data-label="PER_UNIT_TOTAL" class="mono"><strong>${ctx.formatCurrency(it.lineTotal)}</strong></td>
                  <td data-label="MONTHLY" class="mono">${ctx.formatCurrency(moSpend)}</td>
                  <td data-label="SHARED">${renderSharedPill(it)}</td>
                  <td data-label="SRC">${renderSrcCell(it)}</td>
                </tr>`;
                })
                .join("")}
            </tbody>
            <tfoot>
              <tr>
                <td colspan="4" class="mono">Raw Materials Subtotal</td>
                <td class="mono"><strong>${ctx.formatCurrency(bdBom.rawMaterialTotal)}</strong></td>
                <td class="mono">${ctx.formatCurrency(Math.round(bdBom.rawMaterialTotal * targetMoUnits))}</td>
                <td colspan="2" class="mono-dim">Category: raw_material</td>
              </tr>
              <tr>
                <td colspan="4" class="mono">Components Subtotal</td>
                <td class="mono"><strong>${ctx.formatCurrency(bdBom.componentTotal)}</strong></td>
                <td class="mono">${ctx.formatCurrency(Math.round(bdBom.componentTotal * targetMoUnits))}</td>
                <td colspan="2" class="mono-dim">Category: component</td>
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
                <td colspan="2" class="mono">econ.landedBom ${ctx.formatCurrency(bdBom.econLandedBom)} (${fmtSignedDelta(bdBom.bomDelta)} delta)</td>
              </tr>
            </tfoot>
          </table>
        </div>`
      : `<div class="legacy-fallback-banner mt-8">
          <div>
            <strong>Aggregate Landed BoM: ${ctx.formatCurrency(bdBom.econLandedBom)}/unit + Mfg ${ctx.formatCurrency(bdBom.outsourcedMfg)} + Pkg ${ctx.formatCurrency(bdBom.pkgShip)} + Scrap ${bdBom.scrapPct}% → Variable Cost ${ctx.formatCurrency(bdBom.variableCost)}/unit</strong>
            <div class="task-sub">Using aggregate <code>econ.landedBom</code> until itemized raw materials &amp; components are added.</div>
          </div>
          <span class="mono-tag">MONTHLY BoM: ${ctx.formatCurrency(bdBom.monthlyBomRunRate)}</span>
        </div>`;

    const wcPanelBody = bdWc.isItemized
      ? `
        <div tabindex="0" role="region" aria-label="Initial Inventory and Working Capital Items" class="table-wrapper mt-8">
          <table class="data-table expense-table">
            <thead>
              <tr>
                <th scope="col">BUFFER / INVENTORY LOT &amp; SPEC</th>
                <th scope="col">CATEGORY</th>
                <th scope="col">QTY</th>
                <th scope="col">UNIT COST (${curSym})</th>
                <th scope="col">LINE TOTAL (${curSym})</th>
                <th scope="col">SALVAGE / OTS</th>
                <th scope="col">SHARED ACROSS PROJECTS</th>
                <th scope="col">SRC</th>
              </tr>
            </thead>
            <tbody>
              ${bdWc.items
                .map(
                  (it) => `
                <tr>
                  <td data-label="BUFFER"><strong>${ctx.escapeHtml(it.name)}</strong>${it.spec ? `<div class="task-sub">${ctx.escapeHtml(it.spec)}</div>` : ""}${it.notes ? `<div class="task-sub">${ctx.escapeHtml(it.notes)}</div>` : ""}</td>
                  <td data-label="CATEGORY"><span class="mono-tag tag-meta">WORKING_CAPITAL</span></td>
                  <td data-label="QTY" class="mono">${it.qty} ${ctx.escapeHtml(it.unit || "lot")}</td>
                  <td data-label="UNIT_COST" class="mono">${ctx.formatCurrency(it.unitCost)}</td>
                  <td data-label="LINE_TOTAL" class="mono"><strong>${ctx.formatCurrency(it.lineTotal)}</strong></td>
                  <td data-label="SALVAGE" class="mono">${it.salvagePct}%</td>
                  <td data-label="SHARED">${renderSharedPill(it)}</td>
                  <td data-label="SRC">${renderSrcCell(it)}</td>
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
          <span class="mono-tag">LIQ ${bdWc.liquidationPct}%</span>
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
      .map((e) => `<option value="${ctx.escapeHtml(e.id)}" data-role="${ctx.escapeHtml((e.role || "supplier").toLowerCase())}">[${ctx.escapeHtml((e.role || "SUPPLIER").toUpperCase())}] ${ctx.escapeHtml(e.name)}</option>`)
      .join("");
    const buyerOptions = entities
      .filter((e) => ["Buyer", "Integrator"].includes(e.role))
      .map((e) => `<option value="${ctx.escapeHtml(e.id)}" data-role="${ctx.escapeHtml((e.role || "buyer").toLowerCase())}">[${ctx.escapeHtml((e.role || "BUYER").toUpperCase())}] ${ctx.escapeHtml(e.name)}</option>`)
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
                <td><span class="mono-tag">${ctx.escapeHtml((ent.role || "Supplier").toUpperCase())}</span></td>
                <td class="mono">${ctx.escapeHtml(ent.moqQty || "—")}<div class="task-sub">${ctx.escapeHtml(ent.priceBand || "—")}</div></td>
                <td class="mono">${ent.leadTimeDays || "—"}d</td>
                <td class="mono"><span class="mono-tag tag-cyan">${score}/100</span></td>
                <td>
                  <button type="button" class="btn btn-sm btn-ghost mono" data-det-edit-ent="${ctx.escapeHtml(ent.id)}">EDIT</button>
                  <button type="button" class="btn btn-sm btn-danger mono" data-det-unlink="${ctx.escapeHtml(ent.id)}" data-rel="${ctx.escapeHtml(lk.relation)}">✕</button>
                </td>
              </tr>`;
          })
          .join("")
      : `<tr><td colspan="6" class="mono-dim">NO_LINKED_SUPPLIERS // LINK ONE BELOW OR ADD NEW IN ECOSYSTEM</td></tr>`;

    const buyerRows = buyerLinks.length
      ? buyerLinks
          .map((lk) => {
            const ent = entityById.get(lk.entityId);
            if (!ent) return "";
            const mtOk = window.VentureEngine.isMomTestVerified(ent);
            const entStatus = ent.status || "Not Sent";
            const claimsPain = entStatus === "Pain Confirmed" || entStatus === "Spec & Price Confirmed";
            const badge = entStatus === "Pilot / LOI" ? "LOI" : mtOk ? "MOM ✓" : claimsPain ? "SOFT_COMPLIMENT" : entStatus.toUpperCase();
            return `
              <tr>
                <td>
                  <strong>${ctx.escapeHtml(ent.name)}</strong>
                  <div class="task-sub">${ctx.escapeHtml(ent.location || "")} · ${ctx.escapeHtml(ent.productOrReq || lk.roleNote || "")}</div>
                </td>
                <td><span class="mono-tag">${ctx.escapeHtml((ent.role || "Buyer").toUpperCase())}</span></td>
                <td><span class="mono-tag ${mtOk || entStatus === "Pilot / LOI" ? "tag-emerald" : claimsPain ? "tag-amber" : ""}">${ctx.escapeHtml(badge)}</span></td>
                <td class="mono">${ent.budgetSignal > 0 ? ctx.formatCurrency(ent.budgetSignal) : ctx.escapeHtml(ent.priceBand || "—")}</td>
                <td>
                  <button type="button" class="btn btn-sm btn-ghost mono" data-det-edit-ent="${ctx.escapeHtml(ent.id)}">LOG</button>
                  <button type="button" class="btn btn-sm btn-danger mono" data-det-unlink="${ctx.escapeHtml(ent.id)}" data-rel="${ctx.escapeHtml(lk.relation)}">✕</button>
                </td>
              </tr>`;
          })
          .join("")
      : `<tr><td colspan="5" class="mono-dim">NO_LINKED_BUYERS // LINK OR CREATE A BUYER / INTEGRATOR BELOW</td></tr>`;

    const seqHtml = seq.length
      ? seq
          .map((s) => {
            const matched = links.filter((l) => Number(l.sequenceStep) === Number(s.step)).map((l) => entityById.get(l.entityId)).filter(Boolean);
            return `
              <div class="seq-step-card">
                <div class="seq-step-head mono">
                  <span class="mono-tag tag-cyan">STEP ${String(s.step).padStart(2, "0")}</span>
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
      : `<p class="mono-dim">NO_SEQUENCE_DEFINED</p>`;

    const notesHtml = notes.length
      ? notes
          .map(
            (n) => `
          <div class="note-card">
            <div class="note-head">
              <span class="mono-tag tag-cyan">${ctx.escapeHtml(n.category || "FIELD_NOTE")}</span>
              <span class="mono-dim">${ctx.escapeHtml((n.createdAt || "").replace("T", " ").slice(0, 19))}</span>
              <button type="button" class="btn btn-sm btn-danger mono" data-del-note="${ctx.escapeHtml(n.id)}">✕</button>
            </div>
            <div class="note-body">${ctx.escapeHtml(n.body)}</div>
          </div>`
          )
          .join("")
      : `<p class="mono-dim">NO_NOTES_YET // ADD YOUR CALL NOTES, VENDOR QUOTES, OR TECH DECISIONS ABOVE.</p>`;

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
      : `<p class="mono-dim">NO_VERIFICATION_SOURCES_LOGGED</p>`;

    const oolBannerHtml = isOutOfLimits
      ? `<div class="ool-banner mt-12" role="status">
          <div class="ool-banner-head">
            <span class="mono-tag tag-crimson">OUT_OF_LIMITS</span>
            <strong>Classified outside Phase-1 constraints (${limitReasons.length} ${limitReasons.length === 1 ? "reason" : "reasons"})</strong>
          </div>
          <div class="chip-grid mt-8">
            ${limitReasons
              .map((reason) => {
                const desc = reasonDescriptions[reason] || "";
                return `<span class="mono-tag tag-crimson" title="${ctx.escapeHtml(desc)}">${ctx.escapeHtml(reason)}${desc ? ` · ${ctx.escapeHtml(desc)}` : ""}</span>`;
              })
              .join("")}
          </div>
        </div>`
      : "";

    const suspectBannerHtml = suspect
      ? `<div class="suspect-banner ${suspect?.confidence === "high" ? "is-high" : "is-med"} mt-12" role="status">
          <div class="suspect-banner-head">
            <span class="mono-tag suspect-badge ${suspectTone}">⚠ GEMMA4 ${ctx.escapeHtml(suspectCodes)} SUSPECT (${ctx.escapeHtml(String(suspect.confidence || "medium").toUpperCase())})</span>
            <span class="suspect-banner-reason">${ctx.escapeHtml(suspect.reason || "Flagged during offline K1/K3/K4 pre-screening for founder review.")}</span>
          </div>
        </div>`
      : "";

    const renderList = (arr) => (arr && arr.length ? arr : ["Not specified"]).map((x) => `<li>${ctx.escapeHtml(x)}</li>`).join("");
    const renderWorkflow = (wf) => {
      if (Array.isArray(wf) && wf.length) {
        return `<ol class="workflow-steps">${wf.map((x) => `<li>${ctx.escapeHtml(x)}</li>`).join("")}</ol>`;
      }
      const txt = String(wf || "").trim();
      if (!txt) return `<p class="exec-brief-prose">Not specified</p>`;
      const lines = txt.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
      if (lines.length > 1) {
        return `<ol class="workflow-steps">${lines.map((x) => `<li>${ctx.escapeHtml(x)}</li>`).join("")}</ol>`;
      }
      return `<p class="exec-brief-prose">${ctx.escapeHtml(txt)}</p>`;
    };

    const problemPrimary = (d.problemSolved || c.demandSupply || c.whatItIs || "Not specified").trim();
    const demandExtra = (c.demandSupply && d.problemSolved && !d.problemSolved.includes(c.demandSupply))
      ? c.demandSupply.trim()
      : "";
    const whatItIsText = (c.whatItIs || "").trim();
    const solDetailText = (d.solutionDetail && d.solutionDetail.trim() !== whatItIsText)
      ? d.solutionDetail.trim()
      : "";
    const physicalFormText = (d.physicalForm || whatItIsText || "Not specified").trim();
    const replacesText = (d.replaces || c.competitors || "Not specified").trim();
    const competitorsExtra = (c.competitors && d.replaces && c.competitors.trim() !== d.replaces.trim())
      ? c.competitors.trim()
      : "";

    const heurRowsHtml = (heur.breakdown || []).map((row) => {
      const pctStored = row.max > 0 ? Math.min(100, Math.round((row.stored / row.max) * 100)) : 0;
      const pctHeur = row.max > 0 ? Math.min(100, Math.round((row.heuristic / row.max) * 100)) : 0;
      const deltaTone = row.delta === 0 ? "tag-emerald" : Math.abs(row.delta) <= 1 ? "tag-cyan" : "tag-amber";
      const deltaText = row.delta === 0 ? "0 MATCH" : (row.delta > 0 ? `+${row.delta}` : `${row.delta}`);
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
            <span class="mono-tag ${tagCls}">${ctx.escapeHtml(w.code || "COHERENCE")}</span>
            <span>${ctx.escapeHtml(w.message || "")}</span>
          </div>`;
        }).join("")}</div>`
      : `<div class="mt-8"><span class="mono-tag tag-emerald">0 COHERENCE WARNINGS · CLEAN ALIGNMENT</span></div>`;

    const mergedProvHtml = mergedProv.length
      ? `<div class="mt-12">
          <div class="dossier-label">MERGED_PROVENANCE (${mergedProv.length} CONSOLIDATED ${mergedProv.length === 1 ? "DUPLICATE" : "DUPLICATES"})</div>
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

    host.innerHTML = `
      <div class="section-head">
        <div>
          <div class="eyebrow mono">SYS.02D // DEDICATED IDEA WORKSPACE · SQLITE PERSISTENT DOSSIER</div>
          <h1 id="ideaDetailHeading" tabindex="-1">${ctx.escapeHtml(c.name)}</h1>
          <div class="chip-grid mt-8">
            <span class="mono-tag ${rTone}">${ctx.escapeHtml(rStatus.toUpperCase())}</span>
            ${isMeta ? `<span class="mono-tag tag-meta">META_IDEA</span>` : ""}
            ${isOutOfLimits ? `<span class="mono-tag tag-crimson">OUT_OF_LIMITS</span>` : ""}
            <span class="mono-tag tag-cyan">${ctx.escapeHtml((c.track || "General").toUpperCase())}</span>
            ${c.parametricCell ? `<span class="mono-tag">${ctx.escapeHtml(c.parametricCell)}</span>` : ""}
            <span class="mono-tag tone-${ev.verdict.tone}">${ctx.escapeHtml(ev.verdict.label)}</span>
            ${provPillHtml}
            ${suspectPillHtml}
            <span class="mono-tag">RAW ${ev.rawScore}/100 · READY ${ev.effectiveReadiness}%</span>
          </div>
        </div>
        <div class="head-actions">
          <a class="btn btn-ghost mono" href="#/ideas">← IDEA_ATLAS</a>
          <button class="btn ${rStatus === "shortlisted" ? "btn-primary" : "btn-ghost"} mono" type="button" data-det-triage="shortlisted">SHORTLIST</button>
          <button class="btn btn-ghost mono" type="button" data-det-triage="inbox">INBOX</button>
          <button class="btn btn-ghost mono" type="button" data-det-triage="dismissed">DISMISS</button>
          <button class="btn btn-ghost mono" type="button" id="detSimBtn">SIMULATE_${curSym}</button>
          <button class="btn btn-ghost mono" type="button" id="detExpBtn">+ KILL_TEST</button>
          <button class="btn btn-ghost mono" type="button" id="detEditBtn">EDIT</button>
          <button class="btn btn-danger mono" type="button" id="detDelBtn">REMOVE</button>
        </div>
      </div>

      ${oolBannerHtml}
      ${suspectBannerHtml}

      <details class="view-guide">
        <summary>
          <span class="view-guide-title">WORKSPACE_GUIDE // Kill-Sheet Sections, Supplier/Buyer Linking &amp; Persistent Notes</span>
          <span class="mono-dim">HOW TO USE</span>
        </summary>
        <div class="view-guide-body">
          <div class="guide-grid">
            <div class="guide-item"><strong>00 // EXECUTIVE BRIEF</strong>Read the plain-English problem, end-to-end solution walkthrough, physical form, buyer workflow, and competitive moat first—no external jargon lookup required.</div>
            <div class="guide-item"><strong>01 // 3-TIER ECONOMICS</strong>Inspect Gate 0 cost, 3-tier margins, break-even volume, and CapEx salvage floor below the brief.</div>
            <div class="guide-item"><strong>01B // SCORE &amp; COHERENCE AUDIT</strong>Check whether stored rubric points match deterministic heuristics, verify conservative-volume survival, and inspect any coherence flags.</div>
            <div class="guide-item"><strong>02 // SEQUENCE OF INTEGRATION</strong>Follow the 4 numbered execution phases; badges inside each card come from linked rows in <code>03A</code> and <code>03B</code> mapped to that step.</div>
            <div class="guide-item"><strong>03–04 // LINKING &amp; FIELD NOTES</strong>Attach or create Suppliers, Vendors, Buyers, or Integrators here, and log call quotes/specs to SQLite in Section <code>04</code>.</div>
            <div class="guide-item"><strong>SIMULATE IN TELEMETRY</strong>Click <code>SIMULATE_${curSym}</code> above to load this idea's BOM/price numbers straight into the Break-Even &amp; Downside Simulator.</div>
          </div>
        </div>
      </details>

      <!-- 00 EXECUTIVE BRIEF: PROBLEM, SOLUTION & HOW IT WORKS -->
      <section class="panel exec-brief-panel" aria-labelledby="execBriefHeading">
        <div class="panel-head">
          <div>
            <h2 id="execBriefHeading">00 // EXECUTIVE BRIEF — PROBLEM, SOLUTION &amp; HOW IT WORKS</h2>
            <p class="panel-sub">Plain-English briefing: who hurts today, how the product works end-to-end, what it looks like, and why buyers switch.</p>
          </div>
          <span class="mono-pill tag-cyan">TEXT-FIRST BRIEF</span>
        </div>

        <div class="exec-brief-section">
          <div class="dossier-label">00A. THE PROBLEM (PLAIN ENGLISH &amp; MARKET PAIN)</div>
          <div class="problem-box">
            <p class="exec-brief-prose">${ctx.escapeHtml(problemPrimary)}</p>
            ${demandExtra ? `<p class="narrative-sub-note"><strong>Market &amp; Demand Pain:</strong> ${ctx.escapeHtml(demandExtra)}</p>` : ""}
          </div>
        </div>

        <div class="exec-brief-section mt-16">
          <div class="dossier-label">00B. THE SOLUTION &amp; HOW IT WORKS END-TO-END</div>
          <div class="solution-box">
            ${whatItIsText ? `<div class="exec-brief-subblock"><span class="kv-k">EXECUTIVE SUMMARY</span><p class="exec-brief-prose">${ctx.escapeHtml(whatItIsText)}</p></div>` : ""}
            ${solDetailText ? `<div class="exec-brief-subblock mt-12"><span class="kv-k">HOW IT WORKS STEP-BY-STEP</span><p class="exec-brief-prose">${ctx.escapeHtml(solDetailText)}</p></div>` : ""}
          </div>
          <div class="picture-grid mt-12">
            <div class="picture-card">
              <span class="kv-k">PHYSICAL FORM (DESK / BENCH / DIN-RAIL)</span>
              <p class="exec-brief-prose">${ctx.escapeHtml(physicalFormText)}</p>
            </div>
            <div class="picture-card">
              <span class="kv-k">DAY-IN-THE-LIFE BUYER WORKFLOW</span>
              ${renderWorkflow(d.customerWorkflow)}
            </div>
          </div>
        </div>

        <div class="exec-brief-section mt-16">
          <div class="dossier-label">00C. WHO BUYS, WHAT IT REPLACES &amp; WHY WE WIN</div>
          <div class="exec-brief-meta-grid">
            <div class="kv-box">
              <span class="kv-k">TARGET BUYER</span>
              <div class="exec-brief-prose">${buyerDisplayHtml}</div>
            </div>
            <div class="kv-box">
              <span class="kv-k">WHAT IT REPLACES</span>
              <div class="exec-brief-prose">${ctx.escapeHtml(replacesText)}</div>
              ${competitorsExtra ? `<p class="narrative-sub-note"><strong>Incumbents / Competitors:</strong> ${ctx.escapeHtml(competitorsExtra)}</p>` : ""}
            </div>
            <div class="kv-box">
              <span class="kv-k">DEFENSIBILITY &amp; MOAT</span>
              <div class="exec-brief-prose">${ctx.escapeHtml(c.moat || "Not specified")}</div>
            </div>
            <div class="kv-box sra-box">
              <span class="kv-k">SINGLE RISKIEST ASSUMPTION (SRA)</span>
              <div class="exec-brief-prose">${ctx.escapeHtml(c.sra || "Not specified")}</div>
            </div>
            <div class="kv-box">
              <span class="kv-k">KEY CATCH / GO-TO-MARKET RISK</span>
              <div class="exec-brief-prose">${ctx.escapeHtml(c.riskCatch || "Not specified")}</div>
            </div>
          </div>
        </div>
      </section>

      <!-- 01 3-TIER ECONOMICS & RISK PROFILE -->
      <section class="panel mt-16">
        <div class="panel-head">
          <div class="dossier-label" style="margin-bottom:0">01 // 3-TIER ECONOMICS &amp; RISK PROFILE (OP BURN · LIVING FLOOR · TARGET INCOME)</div>
          <div class="chip-grid">${provPillHtml}</div>
        </div>
        <div class="ballpark-strip mt-8">
          <div class="ballpark-cell"><span class="bp-k">GATE_0_PROOF</span><span class="bp-v">${ctx.escapeHtml(bp.gate0Cost || `≤ ${curSym}1,000`)}</span><span class="bp-s">${ctx.escapeHtml(bp.gate0Time || c.timeToCash)}</span></div>
          <div class="ballpark-cell"><span class="bp-k">SELL_PRICE</span><span class="bp-v">${ctx.formatCurrency(econ.sellPrice)}</span><span class="bp-s">${ctx.escapeHtml(bp.pilotPrice || "50% upfront")}</span></div>
          <div class="ballpark-cell"><span class="bp-k">VAR_COST</span><span class="bp-v">${ctx.formatCurrency(calc.variableCost)}</span><span class="bp-s">BOM ${ctx.formatCurrency(econ.landedBom)} + Mfg ${ctx.formatCurrency(econ.outsourcedMfg)}</span></div>
          <div class="ballpark-cell"><span class="bp-k">CONTRIBUTION</span><span class="bp-v" style="color:${calc.grossMarginPct >= 45 ? "var(--emerald)" : "var(--amber)"}">${calc.grossMarginPct}% GM</span><span class="bp-s">${ctx.formatCurrency(calc.contributionMargin)}/unit</span></div>
          <div class="ballpark-cell"><span class="bp-k">3-TIER_BREAK_EVEN</span><span class="bp-v">${calc.breakEvenUnitsMo ?? "—"} // ${calc.livingBreakEvenUnitsMo ?? "—"} // ${calc.targetIncomeUnitsMo ?? "—"}</span><span class="bp-s">${ctx.escapeHtml(calc.defaultAliveStatus)}</span></div>
          <div class="ballpark-cell"><span class="bp-k">MAX_UNRECOV_LOSS</span><span class="bp-v" style="color:var(--crimson)">${ctx.formatCurrency(calc.maxUnrecoverableLoss)}</span><span class="bp-s">${econ.liquidationPct}% 3-mo resale</span></div>
        </div>

        <div class="risk-row mono mt-12">
          <div class="risk-chip"><span>DESIRABILITY</span><strong class="risk-${ctx.escapeHtml(fr.desirability)}">${ctx.escapeHtml(fr.desirability)}</strong></div>
          <div class="risk-chip"><span>VIABILITY</span><strong class="risk-${ctx.escapeHtml(fr.viability)}">${ctx.escapeHtml(fr.viability)}</strong></div>
          <div class="risk-chip"><span>FEASIBILITY</span><strong class="risk-${ctx.escapeHtml(fr.feasibility)}">${ctx.escapeHtml(fr.feasibility)}</strong></div>
          <div class="risk-chip"><span>CHANNEL_SAFE</span><strong class="risk-${ctx.escapeHtml(fr.channelSafety)}">${ctx.escapeHtml(fr.channelSafety)}</strong></div>
        </div>
      </section>

      <!-- 01A EXPENSE ARCHITECTURE: CAPEX vs RECURRING BoM vs WORKING CAPITAL -->
      <section class="panel expense-split-panel mt-16" aria-labelledby="expenseArchHeading">
        <div class="panel-head">
          <div>
            <h2 id="expenseArchHeading">01A // EXPENSE ARCHITECTURE: ONE-TIME CAPEX vs. RECURRING PER-UNIT BoM vs. WORKING CAPITAL</h2>
            <p class="panel-sub">Separates reusable one-time equipment/tooling from recurring per-unit raw materials/components and initial pilot inventory, reconciled against <code>econ</code>.</p>
          </div>
          <div class="chip-grid">
            ${provPillHtml}
            <span class="mono-pill ${expStatusCls}">${ctx.escapeHtml(expStatusText)}</span>
          </div>
        </div>

        <details class="view-guide">
          <summary>
            <span class="view-guide-title">EXPENSE_01A_GUIDE // One-Time CapEx vs Recurring BoM vs Working Capital &amp; Shared Resources</span>
            <span class="mono-dim">HOW TO USE</span>
          </summary>
          <div class="view-guide-body">
            <div class="guide-grid">
              <div class="guide-item"><strong>1. ONE-TIME CAPEX (EQUIPMENT)</strong>Upfront reusable Gate 1–2 benches, fixtures, and instruments (<code>capexItems[]</code>). Reconciles with <code>econ.capex</code> and tracks salvage resale value.</div>
              <div class="guide-item"><strong>2. RECURRING PER-UNIT BoM</strong>Per-unit <code>raw_material</code> + <code>component</code> lines (<code>bomItems[]</code>) reconciling with <code>econ.landedBom</code>, plus Mfg, Pkg &amp; Ship, and Scrap % to equal <code>Variable Cost / Unit</code>.</div>
              <div class="guide-item"><strong>3. WORKING CAPITAL &amp; CAR</strong>Initial pilot stock &amp; safety buffers (<code>workingCapitalItems[]</code>) reconciling with <code>econ.initialInventory</code>. Combined with CapEx to measure Capital at Risk (<code>CAR</code>).</div>
              <div class="guide-item"><strong>4. USED BY N PROJECTS BADGES</strong>Every itemized line links deterministically to the Cross-Project Resource Repository (<code>#/resources/&lt;id&gt;</code>) showing bulk-buy and tooling reuse leverage.</div>
            </div>
          </div>
        </details>

        <div class="expense-reconcile-grid">
          <div class="expense-bucket-card">
            <div class="bp-k">ONE-TIME CAPEX / EQUIPMENT</div>
            <div class="bp-v">${ctx.formatCurrency(bdCap.isItemized ? bdCap.itemizedTotal : bdCap.econCapex)}</div>
            <div class="bp-s">econ.capex: ${ctx.formatCurrency(bdCap.econCapex)} ${bdCap.isItemized ? `· Delta ${fmtSignedDelta(bdCap.delta)}` : "· Aggregate"}</div>
            <div class="bp-s">Salvageable (${bdWc.liquidationPct}%): ${ctx.formatCurrency(bdCap.salvageable)} · Payback: ${bdCap.paybackMonths === null ? "—" : `${bdCap.paybackMonths} mo`}</div>
          </div>
          <div class="expense-bucket-card">
            <div class="bp-k">RECURRING UNIT COST &amp; MONTHLY BoM</div>
            <div class="bp-v">${ctx.formatCurrency(bdBom.isItemized ? bdBom.itemizedBomTotal : bdBom.econLandedBom)}/u <span class="mono-dim">→ Var ${ctx.formatCurrency(bdBom.variableCost)}/u</span></div>
            <div class="bp-s">econ.landedBom: ${ctx.formatCurrency(bdBom.econLandedBom)} + Mfg ${ctx.formatCurrency(bdBom.outsourcedMfg)} + Pkg ${ctx.formatCurrency(bdBom.pkgShip)} + Scrap ${bdBom.scrapPct}%</div>
            <div class="bp-s">Sell ${ctx.formatCurrency(bdBom.sellPrice)}/u · Monthly BoM @ ${targetMoUnits} u/mo: ${ctx.formatCurrency(bdBom.monthlyBomRunRate)}</div>
          </div>
          <div class="expense-bucket-card">
            <div class="bp-k">INITIAL INVENTORY / WORKING CAPITAL</div>
            <div class="bp-v">${ctx.formatCurrency(bdWc.isItemized ? bdWc.itemizedTotal : bdWc.econInitialInventory)}</div>
            <div class="bp-s">econ.initialInventory: ${ctx.formatCurrency(bdWc.econInitialInventory)} ${bdWc.isItemized ? `· Delta ${fmtSignedDelta(bdWc.delta)}` : "· Aggregate"}</div>
            <div class="bp-s">CAR ${ctx.formatCurrency(bdWc.totalCapitalAtRisk)} · Recov ${ctx.formatCurrency(bdWc.recoverable)} · Max Loss ${ctx.formatCurrency(bdWc.maxUnrecoverableLoss)}</div>
          </div>
        </div>

        <div class="expense-subpanel mt-12">
          <div class="dossier-label">01A.1 // ONE-TIME CAPEX &amp; EQUIPMENT INVESTMENTS (${bdCap.itemCount} ITEMS)</div>
          ${capexPanelBody}
        </div>

        <div class="expense-subpanel mt-12">
          <div class="dossier-label">01A.2 // RECURRING PER-UNIT RAW MATERIALS &amp; COMPONENTS (${bdBom.itemCount} ITEMS)</div>
          ${bomPanelBody}
        </div>

        <div class="expense-subpanel mt-12">
          <div class="dossier-label">01A.3 // INITIAL INVENTORY &amp; WORKING CAPITAL (${bdWc.itemCount} ITEMS)</div>
          ${wcPanelBody}
        </div>
      </section>

      <!-- 01B 9-CRITERION SCORE & HEURISTIC AUDIT -->
      <section class="panel mt-16" aria-labelledby="heurAuditHeading">
        <div class="panel-head">
          <div>
            <h2 id="heurAuditHeading">01B // 9-Criterion Score &amp; Heuristic Audit</h2>
            <p class="panel-sub">Stored rubric scores vs deterministic <code>meta/rubric.json</code> expectations, conservative volume stress-test, tags, and coherence audit.</p>
          </div>
          <div class="chip-grid">
            <span class="mono-pill tone-${ev.verdict.tone}">${ctx.escapeHtml(ev.verdict.tier || ev.verdict.code)} · ${ctx.escapeHtml(ev.verdict.shopAction || "REVIEW")}</span>
            <span class="mono-pill ${ev.rawScore === heur.rawScore ? "tag-emerald" : "tag-amber"}">STORED ${ev.rawScore}/100 · HEUR ${heur.rawScore}/100</span>
          </div>
        </div>

        <details class="view-guide">
          <summary>
            <span class="view-guide-title">AUDIT_01B_GUIDE // Stored vs Heuristic Scores, Stress Tests &amp; Coherence</span>
            <span class="mono-dim">HOW TO USE</span>
          </summary>
          <div class="view-guide-body">
            <div class="guide-grid">
              <div class="guide-item"><strong>STORED vs HEUR &amp; DELTA</strong><code>STORED</code> is the saved score; the amber tick line marks <code>HEUR</code> computed deterministically from hard facts (days to cash, unit economics, BOM/OTS purity, buyer signals, URLs). Large deltas highlight stale or inflated scores.</div>
              <div class="guide-item"><strong>CONSERVATIVE STRESS &amp; GATE 0</strong><code>CONSERVATIVE_STRESS</code> caps monthly volume to a solo-realistic pace (<code>&gt;=12 u/mo</code> is flagged optimistic). <code>EFFECTIVE_GATE0_COST</code> ensures a zero-value string doesn't hide large CapEx needed for a first unit.</div>
              <div class="guide-item"><strong>SHOPPER_FIT &amp; COHERENCE CHECK</strong><code>SHOPPER_FIT_SCORE</code> combines feasibility, evidence, cash speed, and conservative survival. <code>COHERENCE_AUDIT_CHECK</code> flags contradictions (e.g., claims L1 without URLs, or high score with high unit-volume dependence).</div>
              <div class="guide-item"><strong>MERGED_PROVENANCE</strong>When semantic duplicates were consolidated into one canonical idea in SQLite, all original titles, cells, and source URLs stay preserved in <code>MERGED_PROVENANCE</code>.</div>
            </div>
          </div>
        </details>

        <div class="chip-grid">
          <span class="mono-tag tag-cyan">CLUSTER: ${ctx.escapeHtml(semLabel)}</span>
          ${tags.map((t) => `<span class="mono-tag">#${ctx.escapeHtml(t)}</span>`).join("")}
        </div>

        <div class="ballpark-strip mt-12">
          <div class="ballpark-cell">
            <span class="bp-k">TARGET_VOLUME_ALIVE</span>
            <span class="bp-v">${ctx.escapeHtml(calc.defaultAliveStatus)}</span>
            <span class="bp-s">${econ.targetMonthlyUnits} u/mo · ${ctx.formatCurrency(calc.monthlySurplus)}/mo</span>
          </div>
          <div class="ballpark-cell">
            <span class="bp-k">CONSERVATIVE_STRESS</span>
            <span class="bp-v" style="color:${cons.conservativeAlive === "SAFE_TARGET" || cons.conservativeAlive === "LIVING_FLOOR" ? "var(--emerald)" : cons.conservativeAlive === "OP_ALIVE_ONLY" ? "var(--amber)" : "var(--crimson)"}">${ctx.escapeHtml(cons.conservativeAlive || "—")}</span>
            <span class="bp-s">@ ${cons.conservativeUnits ?? "—"} u/mo · ${ctx.formatCurrency(cons.conservativeMonthlySurplus ?? 0)}/mo</span>
          </div>
          <div class="ballpark-cell">
            <span class="bp-k">CONSERVATIVE_LIVING_NET</span>
            <span class="bp-v">${ctx.formatCurrency(cons.conservativeLivingSurplus ?? 0)}/mo</span>
            <span class="bp-s">${cons.isOptimisticVolume ? "⚠ OPTIMISTIC TARGET (>=12 u/mo)" : "Within solo capacity cap"}</span>
          </div>
          <div class="ballpark-cell">
            <span class="bp-k">EFFECTIVE_GATE0_COST</span>
            <span class="bp-v">${ctx.formatCurrency(heur.effectiveGate0Cost || 0)}</span>
            <span class="bp-s">Parsed: ${ctx.formatCurrency(heur.parsedGate0Cost || 0)} · ${ev.timeToCashDays ?? 90}d</span>
          </div>
          <div class="ballpark-cell">
            <span class="bp-k">SHOPPER_FIT_SCORE</span>
            <span class="bp-v">${ev.verdict.fitScore ?? ev.rawScore}/100</span>
            <span class="bp-s">Action: ${ctx.escapeHtml(ev.verdict.shopAction || "—")}</span>
          </div>
          <div class="ballpark-cell">
            <span class="bp-k">SOURCES_PROOF</span>
            <span class="bp-v">${sources.length} URLS</span>
            <span class="bp-s">${provPillHtml} · Desk: ${c.deskPriceVerified ? "YES (L1+)" : "NO (L0)"}</span>
          </div>
        </div>

        <div class="mt-12">
          <div class="dossier-label">COHERENCE_AUDIT_CHECK</div>
          ${coherenceHtml}
        </div>

        <div class="table-wrapper mt-12" tabindex="0" role="region" aria-label="9-Criterion Score vs Heuristic Audit Table">
          <table>
            <caption class="visually-hidden">9-Criterion Rubric Score vs Heuristic Audit</caption>
            <thead>
              <tr>
                <th scope="col">CRITERION</th>
                <th scope="col">STORED</th>
                <th scope="col">HEURISTIC</th>
                <th scope="col">DELTA</th>
                <th scope="col">STORED VS TARGET</th>
              </tr>
            </thead>
            <tbody>${heurRowsHtml}</tbody>
          </table>
        </div>

        ${mergedProvHtml}
      </section>

      <!-- 01B ASSUMPTION / KILL TREE & EVIDENCE LEDGER -->
      ${root.VentureDecisionUI ? `<section class="panel mt-16" id="detKillTreePanel">${root.VentureDecisionUI.renderAssumptionKillTreeHtml(ctx, c.id)}</section>` : ""}

      <!-- 01C LOCAL GEMMA SEMANTIC CORRELATIONS -->
      ${(() => {
        const corrs = ctx.hygieneIndex?.correlationsByIdeaId?.get(c.id) || [];
        const wedge = ctx.hygieneIndex?.wedgeByIdeaId?.get(c.id) || null;
        if (!corrs.length && !wedge) return "";
        return `
      <section class="panel mt-16">
        <div class="panel-head">
          <div>
            <h2>01C // Local Gemma Correlations &amp; Buyer-Problem Wedge</h2>
            <p class="panel-sub">Offline cosine similarity &amp; thematic grouping discovered via local Ollama Gemma.</p>
          </div>
          ${wedge ? `<span class="mono-pill tag-cyan">${ctx.escapeHtml(wedge.wedgeName || wedge.wedgeId)}</span>` : ""}
        </div>
        ${wedge?.wedgeThesis ? `<div class="kv-box mt-8"><span class="kv-k">WEDGE_THESIS</span>${ctx.escapeHtml(wedge.wedgeThesis)}</div>` : ""}
        ${corrs.length ? `
          <div class="chip-grid mt-12">
            ${corrs.slice(0, 8).map((p) => {
              const peerId = p.ideaA === c.id ? p.ideaB : p.ideaA;
              const peerName = p.ideaA === c.id ? (p.nameB || p.ideaB) : (p.nameA || p.ideaA);
              return `<a class="mono-tag tag-emerald" href="#/ideas/${encodeURIComponent(peerId)}" title="Inspect correlated idea">${ctx.escapeHtml(peerName)} · cos ${Number(p.cosine || 0).toFixed(3)}</a>`;
            }).join("")}
          </div>` : ""}
      </section>`;
      })()}

      <!-- 02 SEQUENCE OF INTEGRATION -->
      <section class="panel mt-16">
        <div class="panel-head">
          <div>
            <h2>02 // Sequence of Integration (End-to-End Execution Pipeline)</h2>
            <p class="panel-sub">Shows exact handoffs across Distributors, Suppliers, Vendors, Integrators, and Buyers.</p>
          </div>
          <span class="mono-pill tag-cyan">${seq.length} STEPS</span>
        </div>
        <div class="seq-pipeline">${seqHtml}</div>
        <form id="detAddSeqForm" class="inline-add-bar mt-12">
          <input type="text" id="seqPhase" placeholder="Phase (e.g. Enclosure Batch)" required />
          <input type="text" id="seqRole" placeholder="Party (e.g. Supplier / Vendor)" required />
          <input type="text" id="seqDetail" placeholder="What happens at this integration step…" required />
          <button type="submit" class="btn btn-sm btn-primary mono">+ ADD_STEP</button>
        </form>
      </section>

      <!-- 03 LINKED SUPPLIERS & BUYERS (SQLITE N:M) -->
      <div class="grid-two mt-16">
        <section class="panel">
          <div class="panel-head">
            <div>
              <h2>03A // Linked Suppliers, Vendors &amp; Distributors</h2>
              <p class="panel-sub">Direct fabless/COTS chain feeding this idea.</p>
            </div>
            <button type="button" class="btn btn-sm btn-primary mono" id="detNewSupplyBtn">+ NEW_SUPPLIER</button>
          </div>
          <div class="table-wrapper">
            <table>
              <thead><tr><th>ENTITY</th><th>ROLE</th><th>MOQ / ${curSym}</th><th>LEAD</th><th>SCORE</th><th>ACT</th></tr></thead>
              <tbody>${supplyRows}</tbody>
            </table>
          </div>
          <form id="detLinkSupplyForm" class="inline-add-bar mt-12">
            <select id="detSupplySel" aria-label="Select supplier to link">${supplyOptions}</select>
            <input type="number" id="detSupplyStep" min="1" max="10" value="1" title="Integration Step #" aria-label="Integration Step" style="max-width:68px" />
            <button type="submit" class="btn btn-sm btn-ghost mono">+ LINK_TO_IDEA</button>
          </form>
        </section>

        <section class="panel">
          <div class="panel-head">
            <div>
              <h2>03B // Linked Buyers &amp; Integrators</h2>
              <p class="panel-sub">Out-of-loop discovery &amp; pilot pipeline.</p>
            </div>
            <button type="button" class="btn btn-sm btn-primary mono" id="detNewBuyerBtn">+ NEW_BUYER</button>
          </div>
          <div class="table-wrapper">
            <table>
              <thead><tr><th>ENTITY</th><th>ROLE</th><th>PROOF</th><th>SIGNAL / TICKET</th><th>ACT</th></tr></thead>
              <tbody>${buyerRows}</tbody>
            </table>
          </div>
          <form id="detLinkBuyerForm" class="inline-add-bar mt-12">
            <select id="detBuyerSel" aria-label="Select buyer to link">${buyerOptions}</select>
            <input type="number" id="detBuyerStep" min="1" max="10" value="4" title="Integration Step #" aria-label="Integration Step" style="max-width:68px" />
            <button type="submit" class="btn btn-sm btn-ghost mono">+ LINK_TO_IDEA</button>
          </form>
        </section>
      </div>

      <!-- 04 IDEA NOTES (SQLITE) -->
      <section class="panel mt-16">
        <div class="panel-head">
          <div>
            <h2>04 // Research &amp; Call Notes Log (SQLite)</h2>
            <p class="panel-sub">Attach vendor quotes, cold-call learnings, DFM catches, or kill/pivot decisions directly to this idea.</p>
          </div>
          <span class="mono-pill">${notes.length} NOTES</span>
        </div>
        <form id="detAddNoteForm" class="note-composer">
          <select id="detNoteCat" aria-label="Note category">
            ${noteCats.map((cat) => `<option value="${ctx.escapeHtml(cat)}">${ctx.escapeHtml(cat)}</option>`).join("")}
          </select>
          <textarea id="detNoteBody" rows="2" required aria-label="Note body" placeholder="Log a vendor quote, buyer objection, tolerance catch, or technical insight…"></textarea>
          <button type="submit" class="btn btn-primary mono">SAVE_NOTE</button>
        </form>
        <div class="notes-feed mt-12">${notesHtml}</div>
      </section>

      <!-- 05 SWOT, OTS STACK, DISTRIBUTION, PRE-MORTEM, ROADMAP & SOURCES -->
      <section class="panel mt-16">
        <div class="dossier-label">05 // SWOT, OTS STACK, DISTRIBUTION, PRE-MORTEM, ROADMAP &amp; SOURCES</div>
        <div class="swot-grid">
          <div class="swot-cell swot-s"><div class="swot-head">STRENGTHS</div><ul class="swot-list">${renderList(swot.strengths)}</ul></div>
          <div class="swot-cell swot-w"><div class="swot-head">WEAKNESSES</div><ul class="swot-list">${renderList(swot.weaknesses)}</ul></div>
          <div class="swot-cell swot-o"><div class="swot-head">OPPORTUNITIES</div><ul class="swot-list">${renderList(swot.opportunities)}</ul></div>
          <div class="swot-cell swot-t"><div class="swot-head">THREATS</div><ul class="swot-list">${renderList(swot.threats)}</ul></div>
        </div>
        <div class="kill-grid mt-12">
          <div class="kv-box"><span class="kv-k">OTS_BLACK_BOX_STACK</span>${ctx.escapeHtml(c.blackbox || "—")}</div>
          <div class="kv-box"><span class="kv-k">L4_REVENUE_GATED_CEILING</span>${ctx.formatCurrencyK(ceil.unlockedCeiling)} (Potential ${ctx.formatCurrencyK(ceil.theoreticalCeiling)} @ L4)</div>
        </div>
        ${d.distributionEngine ? `<div class="dist-box"><span class="kv-k">DISTRIBUTION_ENGINE</span>${ctx.escapeHtml(d.distributionEngine)}</div>` : ""}
        ${d.preMortem ? `<div class="premortem-box"><span class="kv-k">GARY_KLEIN_PRE_MORTEM</span>${ctx.escapeHtml(d.preMortem)}</div>` : ""}
        <div class="mt-12">
          <span class="kv-k">LAUNCH_ROADMAP</span>
          <ol class="roadmap-list">${renderList(d.launchRoadmap)}</ol>
        </div>
        <div class="mt-12">
          <span class="kv-k">VERIFICATION_SOURCES (${sources.length})</span>
          ${sourcesHtml}
        </div>
      </section>
    `;

    host.querySelectorAll("[data-det-triage]").forEach((btn) => {
      btn.addEventListener("click", () => ctx.onTriage(c.id, btn.dataset.detTriage));
    });
    document.getElementById("detSimBtn")?.addEventListener("click", () => ctx.onSimulate(c.id));
    document.getElementById("detExpBtn")?.addEventListener("click", () => ctx.onKillTest(c.id));
    document.getElementById("detEditBtn")?.addEventListener("click", () => ctx.onEdit(c.id));
    document.getElementById("detDelBtn")?.addEventListener("click", () => {
      ctx.onRemove(c.id);
      window.location.hash = "#/ideas";
    });

    document.getElementById("detNewSupplyBtn")?.addEventListener("click", () => ctx.onOpenEntityModal(null, c.id, "Supplier"));
    document.getElementById("detNewBuyerBtn")?.addEventListener("click", () => ctx.onOpenEntityModal(null, c.id, "Buyer"));

    host.querySelectorAll("[data-det-edit-ent]").forEach((btn) => {
      btn.addEventListener("click", () => ctx.onOpenEntityModal(btn.dataset.detEditEnt, c.id));
    });

    host.querySelectorAll("[data-det-unlink]").forEach((btn) => {
      btn.addEventListener("click", () => ctx.onUnlinkEntity(c.id, btn.dataset.detUnlink, btn.dataset.rel));
    });

    document.getElementById("detLinkSupplyForm")?.addEventListener("submit", (e) => {
      e.preventDefault();
      const sel = document.getElementById("detSupplySel");
      const opt = sel.options[sel.selectedIndex];
      const step = Number(document.getElementById("detSupplyStep").value) || 1;
      if (sel.value) ctx.onLinkEntity(c.id, sel.value, opt?.dataset?.role || "supplier", step);
    });

    document.getElementById("detLinkBuyerForm")?.addEventListener("submit", (e) => {
      e.preventDefault();
      const sel = document.getElementById("detBuyerSel");
      const opt = sel.options[sel.selectedIndex];
      const step = Number(document.getElementById("detBuyerStep").value) || 4;
      if (sel.value) ctx.onLinkEntity(c.id, sel.value, opt?.dataset?.role || "buyer", step);
    });

    document.getElementById("detAddSeqForm")?.addEventListener("submit", (e) => {
      e.preventDefault();
      const phase = document.getElementById("seqPhase").value.trim();
      const partyRole = document.getElementById("seqRole").value.trim();
      const detail = document.getElementById("seqDetail").value.trim();
      if (!phase || !detail) return;
      ctx.onAddSequenceStep(c.id, { phase, partyRole, detail });
    });

    document.getElementById("detAddNoteForm")?.addEventListener("submit", (e) => {
      e.preventDefault();
      const category = document.getElementById("detNoteCat").value;
      const body = document.getElementById("detNoteBody").value.trim();
      if (!body) return;
      ctx.onAddNote(c.id, category, body);
    });

    host.querySelectorAll("[data-del-note]").forEach((btn) => {
      btn.addEventListener("click", () => ctx.onDeleteNote(btn.dataset.delNote));
    });

    const ktPanel = document.getElementById("detKillTreePanel");
    if (ktPanel && root.VentureDecisionUI && ctx.decisionCallbacks) {
      root.VentureDecisionUI.bindAssumptionKillTreeEvents(ktPanel, ctx, ctx.decisionCallbacks);
    }
  }

  root.VentureIdeaDetail = { renderIdeaDetail };
})(typeof globalThis !== "undefined" ? globalThis : this);
