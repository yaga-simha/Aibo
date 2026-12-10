(function (root, factory) {
  const api = factory(root);
  if (root && typeof root === "object") root.VentureResources = api;
  if (typeof window !== "undefined") window.VentureResources = api;
  if (typeof module === "object" && module.exports) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function (root) {
  "use strict";

  const localState = {
    categoryFilter: "all",
    usageFilter: "all",
    sharedOnly: false,
    groupByFamily: true,
    searchQuery: "",
    sortBy: "dependent_desc",
    selectedResourceId: null,
    lastRouteHighlightId: null,
    pageLimit: 100,
    drillLimit: 50
  };

  let latestCtx = null;
  let cachedRepoSig = "";
  let cachedRepoList = [];
  let cachedFamSig = "";
  let cachedFamList = [];

  function getEngine() {
    if (root && root.VentureEngine) return root.VentureEngine;
    if (typeof require === "function") {
      try {
        return require("./engine.js");
      } catch (_) {}
    }
    return null;
  }

  function categoryLabel(cat) {
    const c = String(cat || "component").toLowerCase();
    if (c === "equipment") return "Equipment";
    if (c === "raw_material") return "Raw Material";
    if (c === "working_capital") return "Working Capital";
    return "Component";
  }

  function categoryTone(cat) {
    const c = String(cat || "component").toLowerCase();
    if (c === "equipment") return "tag-amber";
    if (c === "raw_material") return "tag-emerald";
    if (c === "working_capital") return "tag-meta";
    return "tag-cyan";
  }

  function depBadgeTone(count) {
    if (count >= 3) return "tag-emerald";
    if (count === 2) return "tag-cyan";
    return "";
  }

  function formatPriceRange(res, formatCurrency) {
    const mn = Number(res.minUnitCost ?? res.unitCost ?? 0);
    const mx = Number(res.maxUnitCost ?? res.unitCost ?? 0);
    if (res.isFamilyGroup && res.variantCount > 1 && mx > mn && mn >= 0) {
      return `${formatCurrency(mn)} – ${formatCurrency(mx)}`;
    }
    return formatCurrency(res.unitCost ?? 0);
  }

  function groupResourcesByFamily(allResources, candidates, engine) {
    const eng = engine || getEngine();
    const candMap = new Map((candidates || []).map((c) => [c.id, c]));
    const famMap = new Map();

    for (const r of allResources || []) {
      if (!r || typeof r !== "object") continue;
      let fKey = r.familyKey;
      let fName = r.familyName;
      if (!fKey || !fName) {
        if (eng && typeof eng.canonicalizeResourceFamily === "function") {
          const cf = eng.canonicalizeResourceFamily(r.name, r.category);
          fKey = fKey || cf.familyKey;
          fName = fName || cf.familyName;
        } else {
          fKey = fKey || r.normalizedKey || r.id;
          fName = fName || r.name;
        }
      }
      if (!famMap.has(fKey)) {
        famMap.set(fKey, {
          familyKey: fKey,
          familyName: fName,
          variants: [],
          catCounts: new Map(),
          ideaIds: new Set(),
          capexIdeaIds: new Set(),
          bomIdeaIds: new Set(),
          wcIdeaIds: new Set(),
          costs: [],
          salvageCount: 0,
          supplierHints: new Set(),
          sourceUrl: "",
          unit: r.unit || "pcs"
        });
      }
      const grp = famMap.get(fKey);
      grp.variants.push(r);
      const cat = r.category || "component";
      grp.catCounts.set(cat, (grp.catCounts.get(cat) || 0) + Number(r.dependentCount || 1));
      const ub = r.usageBreakdown || {};
      for (const iid of r.dependentIdeaIds || []) {
        grp.ideaIds.add(iid);
        // Track exact group membership when single-usage or via candidate lookup
        if (ub.capexCount > 0 && !(ub.bomCount > 0) && !(ub.workingCapitalCount > 0)) {
          grp.capexIdeaIds.add(iid);
        } else if (ub.bomCount > 0 && !(ub.capexCount > 0) && !(ub.workingCapitalCount > 0)) {
          grp.bomIdeaIds.add(iid);
        } else if (ub.workingCapitalCount > 0 && !(ub.capexCount > 0) && !(ub.bomCount > 0)) {
          grp.wcIdeaIds.add(iid);
        } else {
          const c = candMap.get(iid);
          if (c && eng && typeof eng.normalizeIdeaResources === "function") {
            const nr = eng.normalizeIdeaResources(c);
            if (nr.capexItems.some((it) => it.normalizedKey === r.normalizedKey || it.resourceId === r.id)) grp.capexIdeaIds.add(iid);
            if (nr.bomItems.some((it) => it.normalizedKey === r.normalizedKey || it.resourceId === r.id)) grp.bomIdeaIds.add(iid);
            if (nr.workingCapitalItems.some((it) => it.normalizedKey === r.normalizedKey || it.resourceId === r.id)) grp.wcIdeaIds.add(iid);
          } else {
            if (ub.capexCount > 0) grp.capexIdeaIds.add(iid);
            if (ub.bomCount > 0) grp.bomIdeaIds.add(iid);
            if (ub.workingCapitalCount > 0) grp.wcIdeaIds.add(iid);
          }
        }
      }
      const uc = Number(r.unitCost || 0);
      if (Number.isFinite(uc) && uc >= 0) grp.costs.push(uc);
      if (r.salvageable) grp.salvageCount += 1;
      if (r.supplierHint) grp.supplierHints.add(r.supplierHint);
      if (!grp.sourceUrl && r.sourceUrl) grp.sourceUrl = r.sourceUrl;
    }

    const out = [];
    for (const grp of famMap.values()) {
      grp.variants.sort((a, b) => Number(b.dependentCount || 0) - Number(a.dependentCount || 0) || Number(a.unitCost || 0) - Number(b.unitCost || 0));
      let domCat = grp.variants[0]?.category || "component";
      let domCnt = -1;
      for (const [k, cnt] of grp.catCounts.entries()) {
        if (cnt > domCnt) {
          domCnt = cnt;
          domCat = k;
        }
      }
      const nonZeroCosts = grp.costs.filter((c) => c > 0).sort((a, b) => a - b);
      const sortedCosts = nonZeroCosts.length ? nonZeroCosts : grp.costs.toSorted((a, b) => a - b);
      const minCost = sortedCosts.length ? sortedCosts[0] : 0;
      const maxCost = sortedCosts.length ? sortedCosts[sortedCosts.length - 1] : 0;
      const medCost = sortedCosts.length ? sortedCosts[Math.floor(sortedCosts.length / 2)] : 0;
      const depIds = Array.from(grp.ideaIds).sort();
      const variantCount = grp.variants.length;
      const single = variantCount === 1 ? grp.variants[0] : null;
      const sampleNames = grp.variants.slice(0, 3).map((v) => v.name).join(" · ");
      const specText = single
        ? (single.spec || "")
        : `${variantCount} variants: ${sampleNames}${variantCount > 3 ? ` (+${variantCount - 3} more)` : ""}`;

      out.push({
        id: single ? single.id : `fam::${grp.familyKey}`,
        isFamilyGroup: true,
        familyKey: grp.familyKey,
        familyName: grp.familyName,
        name: single ? single.name : grp.familyName,
        normalizedKey: single ? single.normalizedKey : grp.familyKey,
        category: domCat,
        spec: specText,
        unit: grp.unit || "pcs",
        unitCost: medCost,
        minUnitCost: minCost,
        maxUnitCost: maxCost,
        sourceUrl: grp.sourceUrl,
        supplierHint: Array.from(grp.supplierHints).slice(0, 2).join(", "),
        salvageable: grp.salvageCount >= Math.ceil(variantCount / 2),
        notes: single ? (single.notes || "") : "",
        variantCount,
        variants: grp.variants,
        dependentCount: depIds.length,
        dependentIdeaIds: depIds,
        usageBreakdown: {
          capexCount: grp.capexIdeaIds.size,
          bomCount: grp.bomIdeaIds.size,
          workingCapitalCount: grp.wcIdeaIds.size
        }
      });
    }

    out.sort((a, b) => {
      if (b.dependentCount !== a.dependentCount) return b.dependentCount - a.dependentCount;
      if ((b.variantCount || 1) !== (a.variantCount || 1)) return (b.variantCount || 1) - (a.variantCount || 1);
      return String(a.name || "").localeCompare(String(b.name || ""));
    });
    return out;
  }

  function collectDependentRows(resource, candidates, engine) {
    const candMap = new Map((candidates || []).map((c) => [c.id, c]));
    const rows = [];
    const matchNkeys = new Set();
    const matchIds = new Set();
    if (resource.isFamilyGroup && Array.isArray(resource.variants) && resource.variants.length) {
      for (const v of resource.variants) {
        if (v.normalizedKey) matchNkeys.add(v.normalizedKey);
        if (v.id) matchIds.add(v.id);
      }
    } else {
      if (resource.normalizedKey) matchNkeys.add(resource.normalizedKey);
      if (resource.id) matchIds.add(resource.id);
    }

    for (const ideaId of resource.dependentIdeaIds || []) {
      const c = candMap.get(ideaId);
      if (!c) continue;
      const norm = engine && typeof engine.normalizeIdeaResources === "function"
        ? engine.normalizeIdeaResources(c)
        : { capexItems: [], bomItems: [], workingCapitalItems: [] };
      const groups = [
        ["CapEx", norm.capexItems],
        ["BoM", norm.bomItems],
        ["Working Capital", norm.workingCapitalItems]
      ];
      let matchedAny = false;
      for (const [grpLabel, items] of groups) {
        for (const it of items) {
          if (matchNkeys.has(it.normalizedKey) || matchIds.has(it.resourceId)) {
            matchedAny = true;
            rows.push({
              candidate: c,
              variantName: it.name,
              expenseGroup: grpLabel,
              qty: it.qty,
              unit: it.unit,
              unitCost: it.unitCost,
              lineTotal: it.lineTotal
            });
          }
        }
      }
      if (!matchedAny) {
        rows.push({
          candidate: c,
          variantName: resource.name,
          expenseGroup: "Linked",
          qty: 1,
          unit: resource.unit || "pcs",
          unitCost: resource.unitCost || 0,
          lineTotal: resource.unitCost || 0
        });
      }
    }
    return rows;
  }

  function filterAndSortResources(allResources, candidates) {
    const candMap = new Map((candidates || []).map((c) => [c.id, c]));
    let list = (allResources || []).filter((r) => {
      if (localState.categoryFilter !== "all" && r.category !== localState.categoryFilter) return false;
      const ub = r.usageBreakdown || {};
      if (localState.usageFilter === "capex" && !(ub.capexCount > 0)) return false;
      if (localState.usageFilter === "bom" && !(ub.bomCount > 0)) return false;
      if (localState.usageFilter === "working_capital" && !(ub.workingCapitalCount > 0)) return false;
      if (localState.sharedOnly && Number(r.dependentCount || 0) < 2) return false;
      if (localState.searchQuery) {
        const ideaNames = (r.dependentIdeaIds || [])
          .map((iid) => {
            const c = candMap.get(iid);
            return c ? `${iid} ${c.name || ""}` : iid;
          })
          .join(" ");
        const varNames = Array.isArray(r.variants) ? r.variants.map((v) => `${v.name || ""} ${v.spec || ""}`).join(" ") : "";
        const hay = `${r.id || ""} ${r.name || ""} ${r.familyName || ""} ${r.spec || ""} ${r.supplierHint || ""} ${r.notes || ""} ${varNames} ${ideaNames}`.toLowerCase();
        if (!hay.includes(localState.searchQuery)) return false;
      }
      return true;
    });

    list = list.toSorted((a, b) => {
      if (localState.sortBy === "unit_cost_desc") {
        return Number(b.unitCost || 0) - Number(a.unitCost || 0) || Number(b.dependentCount || 0) - Number(a.dependentCount || 0);
      }
      if (localState.sortBy === "unit_cost_asc") {
        return Number(a.unitCost || 0) - Number(b.unitCost || 0) || Number(b.dependentCount || 0) - Number(a.dependentCount || 0);
      }
      if (localState.sortBy === "name_asc") {
        return String(a.name || "").localeCompare(String(b.name || "")) || Number(b.dependentCount || 0) - Number(a.dependentCount || 0);
      }
      if (b.dependentCount !== a.dependentCount) return b.dependentCount - a.dependentCount;
      return String(a.name || "").localeCompare(String(b.name || "")) || String(a.id || "").localeCompare(String(b.id || ""));
    });

    return list;
  }

  function renderResources(ctx) {
    latestCtx = ctx;
    if (typeof document === "undefined") return;
    const host = document.getElementById("resourcesRoot");
    if (!host) return;

    const engine = getEngine();
    const candidates = ctx?.state?.candidates || [];
    const catalog = ctx?.state?.resources || [];
    let allResources;
    if (Array.isArray(ctx?.resourceRepo) && ctx.resourceRepo.length > 0) {
      allResources = ctx.resourceRepo;
    } else {
      const repoSig = `${ctx?.stateRevision ?? 0}|${candidates.length}|${catalog.length}`;
      if (repoSig !== cachedRepoSig) {
        cachedRepoList = engine && typeof engine.buildResourceRepository === "function"
          ? engine.buildResourceRepository(candidates, catalog)
          : [];
        cachedRepoSig = repoSig;
      }
      allResources = cachedRepoList;
    }

    const famSig = `${ctx?.stateRevision ?? 0}|${allResources.length}|${candidates.length}`;
    if (famSig !== cachedFamSig) {
      cachedFamList = groupResourcesByFamily(allResources, candidates, engine);
      cachedFamSig = famSig;
    }
    const displayResources = localState.groupByFamily ? cachedFamList : allResources;

    if (ctx && ctx.highlightResourceId && ctx.highlightResourceId !== localState.lastRouteHighlightId) {
      localState.lastRouteHighlightId = ctx.highlightResourceId;
      let targetSelId = ctx.highlightResourceId;
      if (localState.groupByFamily && !displayResources.some((r) => r.id === targetSelId)) {
        const owningFam = displayResources.find((fam) => Array.isArray(fam.variants) && fam.variants.some((v) => v.id === targetSelId));
        if (owningFam) targetSelId = owningFam.id;
      }
      localState.selectedResourceId = targetSelId;
      localState.drillLimit = 50;
      if (displayResources.some((r) => r.id === targetSelId)) {
        localState.categoryFilter = "all";
        localState.usageFilter = "all";
        localState.sharedOnly = false;
      }
    } else if (ctx && !ctx.highlightResourceId) {
      localState.lastRouteHighlightId = null;
    }

    const eqCount = displayResources.filter((r) => r.category === "equipment").length;
    const matCount = displayResources.filter((r) => r.category === "raw_material").length;
    const compCount = displayResources.filter((r) => r.category === "component").length;
    const wcCount = displayResources.filter((r) => r.category === "working_capital").length;
    const sharedCount = displayResources.filter((r) => Number(r.dependentCount || 0) >= 2).length;
    const multiVariantFamCount = localState.groupByFamily
      ? displayResources.filter((r) => Number(r.variantCount || 1) >= 2).length
      : 0;

    let itemizedIdeasCount = 0;
    for (const c of candidates) {
      const norm = engine && typeof engine.normalizeIdeaResources === "function"
        ? engine.normalizeIdeaResources(c)
        : { capexItems: [], bomItems: [], workingCapitalItems: [] };
      if (norm.capexItems.length || norm.bomItems.length || norm.workingCapitalItems.length) {
        itemizedIdeasCount++;
      }
    }
    const legacyBackfillCount = Math.max(0, candidates.length - itemizedIdeasCount);
    const topResource = displayResources[0] || null;
    const filtered = filterAndSortResources(displayResources, candidates);
    const candMap = new Map(candidates.map((c) => [c.id, c]));
    const evalMap = new Map((ctx?.evaluated || []).map((x) => [x.candidate.id, x.eval]));

    const selectedResource = localState.selectedResourceId
      ? displayResources.find((r) => r.id === localState.selectedResourceId) || null
      : null;

    const drilldownHtml = selectedResource
      ? (() => {
          const depRows = collectDependentRows(selectedResource, candidates, engine);
          const visibleDepRows = depRows.slice(0, localState.drillLimit);
          const hiddenDepCount = Math.max(0, depRows.length - visibleDepRows.length);
          const safeSrc = ctx.safeUrl(selectedResource.sourceUrl || "");
          const hasMultiVariants = selectedResource.isFamilyGroup && (selectedResource.variantCount || 1) > 1;
          const variantsHtml = hasMultiVariants
            ? `
              <details class="res-variants-box mt-8" open>
                <summary class="mono">Grouped Variants (${selectedResource.variantCount} SKUs · ${formatPriceRange(selectedResource, ctx.formatCurrency)})</summary>
                <div class="res-variants-list mt-8">
                  ${selectedResource.variants
                    .map(
                      (v) => `<div class="res-variant-row"><span>${ctx.escapeHtml(v.name)}</span><span class="mono-dim">${ctx.formatCurrency(v.unitCost)} · ${v.dependentCount} proj</span></div>`
                    )
                    .join("")}
                </div>
              </details>`
            : "";
          return `
            <section class="panel res-drilldown-panel mt-12" id="resDrilldownPanel" aria-label="Selected Resource Drill-Down">
              <div class="panel-head">
                <div>
                  <div class="chip-grid">
                    <span class="mono-tag ${categoryTone(selectedResource.category)}">${categoryLabel(selectedResource.category)}</span>
                    ${hasMultiVariants ? `<span class="mono-tag tag-cyan">${selectedResource.variantCount} Variants</span>` : ""}
                    <span class="mono-tag ${depBadgeTone(selectedResource.dependentCount)} dep-count-badge">${selectedResource.dependentCount} ${selectedResource.dependentCount === 1 ? "Project" : "Projects"}</span>
                    <span class="mono-tag">${selectedResource.salvageable ? "Salvageable" : "Consumable"}</span>
                    <span class="mono-dim">${ctx.escapeHtml(selectedResource.id)}</span>
                  </div>
                  <h2 class="mt-8">${ctx.escapeHtml(selectedResource.name)}</h2>
                  <p class="panel-sub">${ctx.escapeHtml(selectedResource.spec || "No spec recorded")} · Price ${formatPriceRange(selectedResource, ctx.formatCurrency)} / ${ctx.escapeHtml(selectedResource.unit || "pcs")}${selectedResource.supplierHint ? ` · Supplier: ${ctx.escapeHtml(selectedResource.supplierHint)}` : ""}</p>
                </div>
                <div class="head-actions">
                  ${safeSrc ? `<a class="btn btn-sm btn-ghost mono" href="${ctx.escapeHtml(safeSrc)}" target="_blank" rel="noopener noreferrer">Source Link ↗</a>` : ""}
                  <button type="button" class="btn btn-sm btn-ghost mono" id="resCloseDrilldownBtn">Close Drill-Down</button>
                </div>
              </div>
              ${variantsHtml}
              ${selectedResource.notes ? `<div class="kv-box mt-8"><span class="kv-k">Procurement &amp; Engineering Notes</span>${ctx.escapeHtml(selectedResource.notes)}</div>` : ""}
              <div tabindex="0" role="region" aria-label="Dependent Projects for ${ctx.escapeHtml(selectedResource.name)}" class="table-wrapper mt-12">
                <table class="data-table expense-table">
                  <thead>
                    <tr>
                      <th scope="col">Dependent Idea</th>
                      <th scope="col">Track</th>
                      <th scope="col">Status</th>
                      <th scope="col">Limits</th>
                      <th scope="col">Usage Group</th>
                      <th scope="col">Qty</th>
                      <th scope="col">Unit Cost (${ctx.escapeHtml(ctx.currencySymbol || "$")})</th>
                      <th scope="col">Line Total (${ctx.escapeHtml(ctx.currencySymbol || "$")})</th>
                      <th scope="col">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${visibleDepRows
                      .map((dr) => {
                        const c = dr.candidate;
                        const ev = evalMap.get(c.id);
                        const rStRaw = String(c.reviewStatus || "inbox").toLowerCase();
                        const rSt = rStRaw.charAt(0).toUpperCase() + rStRaw.slice(1);
                        const lim = ev?.limitStatus || c.limitStatus || "IN_LIMITS";
                        const limLabel = lim === "OUT_OF_LIMITS" ? "Out of Limits" : "In Limits";
                        return `
                          <tr>
                            <td data-label="Idea"><strong>${ctx.escapeHtml(c.name)}</strong>${hasMultiVariants && dr.variantName ? `<div class="task-sub">Variant: ${ctx.escapeHtml(dr.variantName)}</div>` : ""}</td>
                            <td data-label="Track"><span class="mono-tag">${ctx.escapeHtml(c.track || "General")}</span></td>
                            <td data-label="Status"><span class="mono-tag ${rStRaw === "shortlisted" ? "tag-emerald" : rStRaw === "dismissed" ? "tag-crimson" : "tag-cyan"}">${ctx.escapeHtml(rSt)}</span></td>
                            <td data-label="Limits"><span class="mono-tag ${lim === "OUT_OF_LIMITS" ? "tag-crimson" : "tag-emerald"}">${ctx.escapeHtml(limLabel)}</span></td>
                            <td data-label="Group"><span class="mono-tag">${ctx.escapeHtml(dr.expenseGroup)}</span></td>
                            <td data-label="Qty" class="mono">${dr.qty} ${ctx.escapeHtml(dr.unit || "pcs")}</td>
                            <td data-label="Unit Cost" class="mono">${ctx.formatCurrency(dr.unitCost)}</td>
                            <td data-label="Line Total" class="mono"><strong>${ctx.formatCurrency(dr.lineTotal)}</strong></td>
                            <td data-label="Actions"><a class="btn btn-sm btn-primary mono res-drilldown-btn" href="#/ideas/${encodeURIComponent(c.id)}">Open Workspace →</a></td>
                          </tr>`;
                      })
                      .join("")}
                  </tbody>
                </table>
              </div>
              ${hiddenDepCount > 0 ? `<div class="mt-8"><button type="button" class="btn btn-sm btn-ghost mono" id="resDrillShowMoreBtn">Show More (+${Math.min(50, hiddenDepCount)} of ${hiddenDepCount} projects)</button></div>` : ""}
            </section>`;
        })()
      : `<section class="panel res-drilldown-panel hidden mt-12" id="resDrilldownPanel"></section>`;

    const emptyBannerHtml = allResources.length === 0
      ? `
        <div class="legacy-fallback-banner mt-12" role="status">
          <div>
            <span class="mono-tag tag-cyan">Legacy Backfill Pending</span>
            <strong class="ml-8">0 Normalized Resources Itemized Yet</strong>
            <p class="panel-sub mt-8">All ${candidates.length} existing ideas currently use aggregate <code>econ</code> values (<code>${legacyBackfillCount}</code> ideas queued for future backfill). New Gemini research batches and backfills will automatically populate normalized equipment, raw materials, and components here with cross-project dependency counts.</p>
          </div>
          <a class="btn btn-sm btn-ghost mono" href="#/ideas">Browse Idea Atlas →</a>
        </div>`
      : "";

    const visibleResources = filtered.slice(0, localState.pageLimit);
    const hiddenResCount = Math.max(0, filtered.length - visibleResources.length);
    const rowsHtml = visibleResources.length
      ? visibleResources
          .map((res) => {
            const ub = res.usageBreakdown || {};
            const usagePills = [
              ub.capexCount > 0 ? `<span class="mono-tag tag-amber">CapEx (${ub.capexCount})</span>` : "",
              ub.bomCount > 0 ? `<span class="mono-tag tag-cyan">BoM (${ub.bomCount})</span>` : "",
              ub.workingCapitalCount > 0 ? `<span class="mono-tag tag-meta">WC (${ub.workingCapitalCount})</span>` : ""
            ]
              .filter(Boolean)
              .join(" ");
            const depIds = res.dependentIdeaIds || [];
            const depCands = depIds.map((iid) => candMap.get(iid)).filter(Boolean);
            const Eng = root.VentureEngine;
            const allNonHw = depCands.length > 0 && Eng && typeof Eng.classifyIdeaTrack === "function" && depCands.every((c) => Eng.classifyIdeaTrack(c) !== "hardware");
            const allService = allNonHw && depCands.every((c) => Eng.classifyIdeaTrack(c) === "service");
            const rawUnit = String(res.unit || "pcs").trim();
            const displayUnit = (allNonHw && rawUnit.toLowerCase() === "pcs")
              ? (res.category === "equipment" ? "setup" : res.category === "working_capital" ? "reserve" : (allService ? "cli/mo" : "acct/mo"))
              : rawUnit;
            const inlineChips = depIds
              .slice(0, 6)
              .map((iid) => {
                const c = candMap.get(iid);
                const fullShort = c ? c.name.split("·")[0].trim() : iid;
                return `<a class="mono-tag tag-cyan res-idea-chip" href="#/ideas/${encodeURIComponent(iid)}" title="${ctx.escapeHtml(c?.name || iid)}">${ctx.escapeHtml(fullShort)}</a>`;
              })
              .join(" ");
            const moreCount = Math.max(0, depIds.length - 6);
            const isSel = selectedResource && selectedResource.id === res.id;
            const variantBadge = res.isFamilyGroup && (res.variantCount || 1) > 1
              ? ` <span class="mono-tag tag-cyan res-family-badge">${res.variantCount} Variants</span>`
              : "";
            const priceText = formatPriceRange(res, ctx.formatCurrency);

            return `
              <tr class="${isSel ? "res-row-selected" : ""}" data-res-row="${ctx.escapeHtml(res.id)}">
                <td data-label="Resource">
                  <strong>${ctx.escapeHtml(res.name)}</strong>${variantBadge}
                  <div class="task-sub">${ctx.escapeHtml(res.spec || "—")}${res.supplierHint ? ` · ${ctx.escapeHtml(res.supplierHint)}` : ""}</div>
                </td>
                <td data-label="Category">
                  <span class="mono-tag ${categoryTone(res.category)}">${categoryLabel(res.category)}</span>
                </td>
                <td data-label="Usage">
                  <div class="chip-grid">${usagePills || `<span class="mono-dim">—</span>`}</div>
                </td>
                <td data-label="Unit Cost" class="mono">
                  ${priceText}
                  <div class="task-sub">/ ${ctx.escapeHtml(displayUnit)}</div>
                </td>
                <td data-label="Dependent Projects" class="mono">
                  <span class="mono-tag dep-count-badge ${depBadgeTone(res.dependentCount)}">${res.dependentCount} ${res.dependentCount === 1 ? "Project" : "Projects"}</span>
                </td>
                <td data-label="Linked Ideas">
                  <div class="chip-grid">
                    ${inlineChips || `<span class="mono-dim">—</span>`}
                    ${moreCount > 0 ? `<button type="button" class="btn btn-sm btn-ghost mono" data-res-drill="${ctx.escapeHtml(res.id)}">+${moreCount} more</button>` : ""}
                  </div>
                </td>
                <td data-label="Actions">
                  <button type="button" class="btn btn-sm ${isSel ? "btn-primary" : "btn-ghost"} mono res-drilldown-btn" style="white-space:nowrap" data-res-drill="${ctx.escapeHtml(res.id)}">${isSel ? "Selected" : "Drill Down"}</button>
                </td>
              </tr>`;
          })
          .join("")
      : `<tr><td colspan="7" class="mono-dim">${allResources.length === 0 ? "0 normalized resources populated yet — legacy ideas use aggregate econ fallbacks." : "No matching resources — adjust category, usage, or search filters"}</td></tr>`;

    host.innerHTML = `
      <div class="section-head">
        <div>
          <div class="eyebrow mono">Resources // Cross-Project Dependency Map</div>
          <h1 id="resourcesHeading" tabindex="-1">Resource Repository &amp; Dependency Map</h1>
        </div>
        <div class="head-actions">
          <a class="btn btn-ghost mono" href="#/ideas">← Idea Atlas</a>
          <a class="btn btn-ghost mono" href="#/ecosystem">Ecosystem →</a>
        </div>
      </div>

      <div class="harness-strip res-kpi-strip" id="resKpiStrip">
        <div class="harness-cell">
          <span class="harness-k mono">${localState.groupByFamily ? "Resource Families" : "Normalized Resources"}</span>
          <span class="harness-v mono">${displayResources.length}${localState.groupByFamily ? ` families (from ${allResources.length} SKUs · ${multiVariantFamCount} merged)` : ` · Eq ${eqCount} / Mat ${matCount} / Comp ${compCount} / WC ${wcCount}`}</span>
        </div>
        <div class="harness-cell ${sharedCount > 0 ? "" : "warn"}">
          <span class="harness-k mono">Shared Leverage (&ge;2 Projects)</span>
          <span class="harness-v mono">${sharedCount} shared (${displayResources.length ? Math.round((sharedCount / displayResources.length) * 100) : 0}%${localState.groupByFamily ? " of families" : ""})</span>
        </div>
        <div class="harness-cell">
          <span class="harness-k mono">Itemized Ideas Coverage</span>
          <span class="harness-v mono">${itemizedIdeasCount} / ${candidates.length} ideas · ${legacyBackfillCount} backfill</span>
        </div>
        <div class="harness-cell">
          <span class="harness-k mono">${localState.groupByFamily ? "Top Shared Family" : "Top Shared Resource"}</span>
          <span class="harness-v mono eco-kpi-ellipsis" title="${sharedCount > 0 && topResource ? ctx.escapeHtml(topResource.name) : "None yet (0 shared)"}">${sharedCount > 0 && topResource ? `${ctx.escapeHtml(topResource.name)} (${topResource.dependentCount} proj${topResource.variantCount > 1 ? ` · ${topResource.variantCount}v` : ""})` : "None yet (0 shared)"}</span>
        </div>
      </div>

      <details class="view-guide mt-12">
        <summary>
          <span class="view-guide-title">Resources Guide — Cross-Project Deduplication, Taxonomies &amp; Dependency Leverage</span>
          <span class="mono-dim">How to Use</span>
        </summary>
        <div class="view-guide-body">
          <div class="guide-grid">
            <div class="guide-item"><strong>1. Normalized Cross-Project Keys</strong>Each line item is deterministically normalized to a canonical <code>res-&lt;slug&gt;</code> key (<code>category::clean_name</code>) so identically named PSUs, sensors, enclosures, or bench tools across ideas merge into one record.</div>
            <div class="guide-item"><strong>2. Category &amp; Expense Taxonomy</strong><code>Equipment</code> tracks reusable one-time CapEx assets; <code>Raw Material</code> and <code>Component</code> track recurring per-unit BoM inputs; <code>Working Capital</code> tracks initial pilot inventory buffers.</div>
            <div class="guide-item"><strong>3. Dependent Projects Leverage</strong>Resources used by <code>&gt;=2 Projects</code> highlight bulk-procurement, shared tooling, and common OTS building blocks that de-risk multiple ideas at once.</div>
            <div class="guide-item"><strong>4. Drill-Down &amp; Backfill</strong>Click <code>Drill Down</code> on any row to inspect all dependent ideas, quantities, and unit costs, or jump directly to any Idea Workbench.</div>
          </div>
        </div>
      </details>

      ${emptyBannerHtml}

      <div class="toolbar mt-12">
        <div class="filter-group" role="group" aria-label="Filter resources">
          <label class="select-field mono">
            <span>Category</span>
            <select id="resCatSelect" aria-label="Filter by resource category">
              <option value="all"${localState.categoryFilter === "all" ? " selected" : ""}>All Categories</option>
              <option value="equipment"${localState.categoryFilter === "equipment" ? " selected" : ""}>Equipment</option>
              <option value="raw_material"${localState.categoryFilter === "raw_material" ? " selected" : ""}>Raw Material</option>
              <option value="component"${localState.categoryFilter === "component" ? " selected" : ""}>Component</option>
              <option value="working_capital"${localState.categoryFilter === "working_capital" ? " selected" : ""}>Working Capital</option>
            </select>
          </label>
          <label class="select-field mono">
            <span>Usage</span>
            <select id="resUsageSelect" aria-label="Filter by expense usage">
              <option value="all"${localState.usageFilter === "all" ? " selected" : ""}>All Usage</option>
              <option value="capex"${localState.usageFilter === "capex" ? " selected" : ""}>CapEx</option>
              <option value="bom"${localState.usageFilter === "bom" ? " selected" : ""}>BoM</option>
              <option value="working_capital"${localState.usageFilter === "working_capital" ? " selected" : ""}>Working Capital</option>
            </select>
          </label>
          <button type="button" class="filter-btn ${localState.sharedOnly ? "active" : ""} mono" id="resSharedToggle" aria-pressed="${String(localState.sharedOnly)}">Shared &ge; 2</button>
          <button type="button" class="filter-btn ${localState.groupByFamily ? "active" : ""} mono" id="resGroupFamilyToggle" aria-pressed="${String(localState.groupByFamily)}" title="Collapse noisy screen-size, IP-rating, and word-order variants into canonical hardware families">Group by Family</button>
        </div>
        <div class="head-actions">
          <input type="search" id="resSearchInput" class="search-input mono" value="${ctx.escapeHtml(localState.searchQuery)}" placeholder="Search resource, spec, supplier, or idea…" aria-label="Search resources" />
          <label class="select-field mono">
            <span>Sort</span>
            <select id="resSortSelect">
              <option value="dependent_desc" ${localState.sortBy === "dependent_desc" ? "selected" : ""}>Most Dependent</option>
              <option value="unit_cost_desc" ${localState.sortBy === "unit_cost_desc" ? "selected" : ""}>Unit Cost (High → Low)</option>
              <option value="unit_cost_asc" ${localState.sortBy === "unit_cost_asc" ? "selected" : ""}>Unit Cost (Low → High)</option>
              <option value="name_asc" ${localState.sortBy === "name_asc" ? "selected" : ""}>Name (A → Z)</option>
            </select>
          </label>
        </div>
      </div>

      ${drilldownHtml}

      <section class="panel panel-flush mt-12">
        <div tabindex="0" role="region" aria-labelledby="resourcesTableCaption" class="table-wrapper">
          <table class="data-table expense-table" id="resourcesTable">
            <caption id="resourcesTableCaption" class="visually-hidden">Cross-Project Normalized Resource Repository and Dependency Counts</caption>
            <thead>
              <tr>
                <th scope="col">Resource &amp; Spec</th>
                <th scope="col">Category</th>
                <th scope="col">Usage</th>
                <th scope="col">Unit Cost (${ctx.escapeHtml(ctx.currencySymbol || "$")})</th>
                <th scope="col">Dependent Projects</th>
                <th scope="col">Linked Ideas</th>
                <th scope="col">Actions</th>
              </tr>
            </thead>
            <tbody>${rowsHtml}</tbody>
          </table>
        </div>
        ${
          hiddenResCount > 0 || (localState.pageLimit > 100 && filtered.length > 100)
            ? `<div class="panel-pad micro-meta" style="display:flex;justify-content:space-between;align-items:center;border-top:1px solid var(--border)">
                <span>Showing ${visibleResources.length} of ${filtered.length} matched resources</span>
                <div class="zoom-group">
                  ${hiddenResCount > 0 ? `<button type="button" class="btn btn-sm btn-ghost mono" id="resShowMoreBtn">Show More (+${Math.min(100, hiddenResCount)} of ${hiddenResCount})</button>` : ""}
                  ${localState.pageLimit > 100 ? `<button type="button" class="btn btn-sm btn-ghost mono" id="resCollapsePageBtn">Collapse to 100</button>` : ""}
                </div>
              </div>`
            : ""
        }
      </section>
    `;

    document.getElementById("resCatSelect")?.addEventListener("change", (e) => {
      const target = /** @type {HTMLSelectElement | null} */ (e.target);
      localState.categoryFilter = target?.value || "all";
      localState.pageLimit = 100;
      renderResources(latestCtx);
    });

    document.getElementById("resUsageSelect")?.addEventListener("change", (e) => {
      const target = /** @type {HTMLSelectElement | null} */ (e.target);
      localState.usageFilter = target?.value || "all";
      localState.pageLimit = 100;
      renderResources(latestCtx);
    });

    document.getElementById("resGroupFamilyToggle")?.addEventListener("click", () => {
      localState.groupByFamily = !localState.groupByFamily;
      localState.selectedResourceId = null;
      localState.pageLimit = 100;
      renderResources(latestCtx);
    });

    document.getElementById("resSharedToggle")?.addEventListener("click", () => {
      localState.sharedOnly = !localState.sharedOnly;
      localState.pageLimit = 100;
      renderResources(latestCtx);
    });

    document.getElementById("resSearchInput")?.addEventListener("input", (e) => {
      const target = /** @type {HTMLInputElement | null} */ (e.target);
      localState.searchQuery = (target?.value || "").trim().toLowerCase();
      localState.pageLimit = 100;
      renderResources(latestCtx);
      const inp = /** @type {HTMLInputElement | null} */ (document.getElementById("resSearchInput"));
      if (inp) {
        inp.focus();
        inp.setSelectionRange(inp.value.length, inp.value.length);
      }
    });

    document.getElementById("resSortSelect")?.addEventListener("change", (e) => {
      const target = /** @type {HTMLSelectElement | null} */ (e.target);
      localState.sortBy = target?.value || localState.sortBy;
      localState.pageLimit = 100;
      renderResources(latestCtx);
    });

    document.getElementById("resShowMoreBtn")?.addEventListener("click", () => {
      localState.pageLimit += 100;
      renderResources(latestCtx);
    });

    document.getElementById("resCollapsePageBtn")?.addEventListener("click", () => {
      localState.pageLimit = 100;
      renderResources(latestCtx);
    });

    document.getElementById("resDrillShowMoreBtn")?.addEventListener("click", () => {
      localState.drillLimit += 50;
      renderResources(latestCtx);
    });

    document.getElementById("resCloseDrilldownBtn")?.addEventListener("click", () => {
      localState.selectedResourceId = null;
      localState.drillLimit = 50;
      renderResources(latestCtx);
    });

    host.querySelectorAll("[data-res-drill]").forEach((btn) => {
      if (!(btn instanceof HTMLElement)) return;
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const rid = btn.dataset.resDrill;
        localState.selectedResourceId = localState.selectedResourceId === rid ? null : rid;
        localState.drillLimit = 50;
        renderResources(latestCtx);
      });
    });

    host.querySelectorAll("tr[data-res-row]").forEach((row) => {
      if (!(row instanceof HTMLElement)) return;
      row.addEventListener("click", (e) => {
        if (e.target instanceof Element && e.target.closest("a, button")) return;
        localState.selectedResourceId = row.dataset.resRow;
        localState.drillLimit = 50;
        renderResources(latestCtx);
      });
    });
  }

  return {
    renderResources,
    filterAndSortResources,
    collectDependentRows,
    groupResourcesByFamily
  };
});
