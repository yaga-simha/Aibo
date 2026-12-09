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
    if (c === "equipment") return "EQUIPMENT";
    if (c === "raw_material") return "RAW_MATERIAL";
    if (c === "working_capital") return "WORKING_CAPITAL";
    return "COMPONENT";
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
      const sortedCosts = nonZeroCosts.length ? nonZeroCosts : [...grp.costs].sort((a, b) => a - b);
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
        ["CAPEX", norm.capexItems],
        ["BOM", norm.bomItems],
        ["WORKING_CAPITAL", norm.workingCapitalItems]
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
          expenseGroup: "LINKED",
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

    list = [...list].sort((a, b) => {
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
                <summary class="mono">COLLAPSED VARIANTS (${selectedResource.variantCount} SKUs · ${formatPriceRange(selectedResource, ctx.formatCurrency)})</summary>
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
                    ${hasMultiVariants ? `<span class="mono-tag tag-cyan">${selectedResource.variantCount} VARIANTS</span>` : ""}
                    <span class="mono-tag ${depBadgeTone(selectedResource.dependentCount)} dep-count-badge">${selectedResource.dependentCount} ${selectedResource.dependentCount === 1 ? "PROJECT" : "PROJECTS"}</span>
                    <span class="mono-tag">${selectedResource.salvageable ? "SALVAGEABLE" : "CONSUMABLE"}</span>
                    <span class="mono-dim">${ctx.escapeHtml(selectedResource.id)}</span>
                  </div>
                  <h2 class="mt-8">${ctx.escapeHtml(selectedResource.name)}</h2>
                  <p class="panel-sub">${ctx.escapeHtml(selectedResource.spec || "No spec recorded")} · Price ${formatPriceRange(selectedResource, ctx.formatCurrency)} / ${ctx.escapeHtml(selectedResource.unit || "pcs")}${selectedResource.supplierHint ? ` · Supplier: ${ctx.escapeHtml(selectedResource.supplierHint)}` : ""}</p>
                </div>
                <div class="head-actions">
                  ${safeSrc ? `<a class="btn btn-sm btn-ghost mono" href="${ctx.escapeHtml(safeSrc)}" target="_blank" rel="noopener noreferrer">SOURCE_URL ↗</a>` : ""}
                  <button type="button" class="btn btn-sm btn-ghost mono" id="resCloseDrilldownBtn">CLOSE_DRILLDOWN</button>
                </div>
              </div>
              ${variantsHtml}
              ${selectedResource.notes ? `<div class="kv-box mt-8"><span class="kv-k">PROCUREMENT / ENGINEERING NOTES</span>${ctx.escapeHtml(selectedResource.notes)}</div>` : ""}
              <div tabindex="0" role="region" aria-label="Dependent Projects for ${ctx.escapeHtml(selectedResource.name)}" class="table-wrapper mt-12">
                <table class="data-table expense-table">
                  <thead>
                    <tr>
                      <th scope="col">DEPENDENT IDEA</th>
                      <th scope="col">TRACK</th>
                      <th scope="col">STATUS</th>
                      <th scope="col">LIMITS</th>
                      <th scope="col">USAGE GROUP</th>
                      <th scope="col">QTY</th>
                      <th scope="col">UNIT COST (${ctx.escapeHtml(ctx.currencySymbol || "$")})</th>
                      <th scope="col">LINE TOTAL (${ctx.escapeHtml(ctx.currencySymbol || "$")})</th>
                      <th scope="col">ACT</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${visibleDepRows
                      .map((dr) => {
                        const c = dr.candidate;
                        const ev = evalMap.get(c.id);
                        const rSt = (c.reviewStatus || "inbox").toUpperCase();
                        const lim = ev?.limitStatus || c.limitStatus || "IN_LIMITS";
                        return `
                          <tr>
                            <td data-label="IDEA"><strong>${ctx.escapeHtml(c.name)}</strong>${hasMultiVariants && dr.variantName ? `<div class="task-sub">Variant: ${ctx.escapeHtml(dr.variantName)}</div>` : ""}</td>
                            <td data-label="TRACK"><span class="mono-tag">${ctx.escapeHtml((c.track || "General").toUpperCase())}</span></td>
                            <td data-label="STATUS"><span class="mono-tag ${rSt === "SHORTLISTED" ? "tag-emerald" : rSt === "DISMISSED" ? "tag-crimson" : "tag-cyan"}">${ctx.escapeHtml(rSt)}</span></td>
                            <td data-label="LIMITS"><span class="mono-tag ${lim === "OUT_OF_LIMITS" ? "tag-crimson" : "tag-emerald"}">${ctx.escapeHtml(lim)}</span></td>
                            <td data-label="GROUP"><span class="mono-tag">${ctx.escapeHtml(dr.expenseGroup)}</span></td>
                            <td data-label="QTY" class="mono">${dr.qty} ${ctx.escapeHtml(dr.unit || "pcs")}</td>
                            <td data-label="UNIT_COST" class="mono">${ctx.formatCurrency(dr.unitCost)}</td>
                            <td data-label="LINE_TOTAL" class="mono"><strong>${ctx.formatCurrency(dr.lineTotal)}</strong></td>
                            <td data-label="ACT"><a class="btn btn-sm btn-primary mono" href="#/ideas/${encodeURIComponent(c.id)}">OPEN WORKSPACE →</a></td>
                          </tr>`;
                      })
                      .join("")}
                  </tbody>
                </table>
              </div>
              ${hiddenDepCount > 0 ? `<div class="mt-8"><button type="button" class="btn btn-sm btn-ghost mono" id="resDrillShowMoreBtn">SHOW MORE (+${Math.min(50, hiddenDepCount)} OF ${hiddenDepCount} PROJECTS)</button></div>` : ""}
            </section>`;
        })()
      : `<section class="panel res-drilldown-panel hidden mt-12" id="resDrilldownPanel"></section>`;

    const emptyBannerHtml = allResources.length === 0
      ? `
        <div class="legacy-fallback-banner mt-12" role="status">
          <div>
            <span class="mono-tag tag-cyan">LEGACY_CORPUS_BACKFILL_PENDING</span>
            <strong class="ml-8">0 NORMALIZED RESOURCES ITEMIZED YET</strong>
            <p class="panel-sub mt-8">All ${candidates.length} existing ideas currently use aggregate <code>econ</code> values (<code>${legacyBackfillCount}</code> ideas queued for future backfill). New Gemini research batches and backfills will automatically populate normalized equipment, raw materials, and components here with cross-project dependency counts.</p>
          </div>
          <a class="btn btn-sm btn-ghost mono" href="#/ideas">BROWSE IDEA ATLAS →</a>
        </div>`
      : "";

    const visibleResources = filtered.slice(0, localState.pageLimit);
    const hiddenResCount = Math.max(0, filtered.length - visibleResources.length);
    const rowsHtml = visibleResources.length
      ? visibleResources
          .map((res) => {
            const ub = res.usageBreakdown || {};
            const usagePills = [
              ub.capexCount > 0 ? `<span class="mono-tag tag-amber">CAPEX (${ub.capexCount})</span>` : "",
              ub.bomCount > 0 ? `<span class="mono-tag tag-cyan">BOM (${ub.bomCount})</span>` : "",
              ub.workingCapitalCount > 0 ? `<span class="mono-tag tag-meta">WC (${ub.workingCapitalCount})</span>` : ""
            ]
              .filter(Boolean)
              .join(" ");
            const depIds = res.dependentIdeaIds || [];
            const inlineChips = depIds
              .slice(0, 6)
              .map((iid) => {
                const c = candMap.get(iid);
                const shortCode = c ? c.name.split("·")[0].trim().slice(0, 24) : iid;
                return `<a class="mono-tag tag-cyan" href="#/ideas/${encodeURIComponent(iid)}" title="${ctx.escapeHtml(c?.name || iid)}">${ctx.escapeHtml(shortCode)}</a>`;
              })
              .join(" ");
            const moreCount = Math.max(0, depIds.length - 6);
            const isSel = selectedResource && selectedResource.id === res.id;
            const variantBadge = res.isFamilyGroup && (res.variantCount || 1) > 1
              ? ` <span class="mono-tag tag-cyan res-family-badge">${res.variantCount} VARIANTS</span>`
              : "";
            const priceText = formatPriceRange(res, ctx.formatCurrency);

            return `
              <tr class="${isSel ? "res-row-selected" : ""}" data-res-row="${ctx.escapeHtml(res.id)}">
                <td data-label="RESOURCE">
                  <strong>${ctx.escapeHtml(res.name)}</strong>${variantBadge}
                  <div class="task-sub">${ctx.escapeHtml(res.spec || "—")}${res.supplierHint ? ` · ${ctx.escapeHtml(res.supplierHint)}` : ""}</div>
                </td>
                <td data-label="CATEGORY">
                  <span class="mono-tag ${categoryTone(res.category)}">${categoryLabel(res.category)}</span>
                </td>
                <td data-label="USAGE">
                  <div class="chip-grid">${usagePills || `<span class="mono-dim">—</span>`}</div>
                </td>
                <td data-label="UNIT_COST" class="mono">
                  ${priceText}
                  <div class="task-sub">/ ${ctx.escapeHtml(res.unit || "pcs")}</div>
                </td>
                <td data-label="DEPENDENT_PROJECTS" class="mono">
                  <span class="mono-tag dep-count-badge ${depBadgeTone(res.dependentCount)}">${res.dependentCount} ${res.dependentCount === 1 ? "PROJECT" : "PROJECTS"}</span>
                </td>
                <td data-label="LINKED_IDEAS">
                  <div class="chip-grid">
                    ${inlineChips || `<span class="mono-dim">—</span>`}
                    ${moreCount > 0 ? `<button type="button" class="btn btn-sm btn-ghost mono" data-res-drill="${ctx.escapeHtml(res.id)}">+${moreCount} more</button>` : ""}
                  </div>
                </td>
                <td data-label="ACTIONS">
                  <button type="button" class="btn btn-sm ${isSel ? "btn-primary" : "btn-ghost"} mono" data-res-drill="${ctx.escapeHtml(res.id)}">${isSel ? "SELECTED" : "DRILL_DOWN"}</button>
                </td>
              </tr>`;
          })
          .join("")
      : `<tr><td colspan="7" class="mono-dim">${allResources.length === 0 ? "0 NORMALIZED RESOURCES POPULATED YET — LEGACY IDEAS USE AGGREGATE ECON FALLBACKS." : "NO_MATCHING_RESOURCES // ADJUST CATEGORY, USAGE, OR SEARCH FILTERS"}</td></tr>`;

    host.innerHTML = `
      <div class="section-head">
        <div>
          <div class="eyebrow mono">SYS.03R // CROSS-PROJECT RESOURCE REPOSITORY · COMPONENTS, RAW MATERIALS &amp; EQUIPMENT</div>
          <h1 id="resourcesHeading" tabindex="-1">Resource Repository &amp; Dependency Map</h1>
        </div>
        <div class="head-actions">
          <a class="btn btn-ghost mono" href="#/ideas">← IDEA_ATLAS</a>
          <a class="btn btn-ghost mono" href="#/ecosystem">ECOSYSTEM →</a>
        </div>
      </div>

      <div class="harness-strip res-kpi-strip" id="resKpiStrip">
        <div class="harness-cell">
          <span class="harness-k mono">${localState.groupByFamily ? "RESOURCE_FAMILIES" : "NORMALIZED_RESOURCES"}</span>
          <span class="harness-v mono">${displayResources.length}${localState.groupByFamily ? ` FAMILIES (FROM ${allResources.length} SKUs · ${multiVariantFamCount} MERGED)` : ` · Eq ${eqCount} / Mat ${matCount} / Comp ${compCount} / WC ${wcCount}`}</span>
        </div>
        <div class="harness-cell ${sharedCount > 0 ? "" : "warn"}">
          <span class="harness-k mono">SHARED_LEVERAGE (&gt;=2 PROJECTS)</span>
          <span class="harness-v mono">${sharedCount} SHARED (${displayResources.length ? Math.round((sharedCount / displayResources.length) * 100) : 0}%${localState.groupByFamily ? " OF FAMILIES" : ""})</span>
        </div>
        <div class="harness-cell">
          <span class="harness-k mono">ITEMIZED_IDEAS_COVERAGE</span>
          <span class="harness-v mono">${itemizedIdeasCount} / ${candidates.length} IDEAS · ${legacyBackfillCount} BACKFILL</span>
        </div>
        <div class="harness-cell">
          <span class="harness-k mono">${localState.groupByFamily ? "TOP_SHARED_FAMILY" : "TOP_SHARED_RESOURCE"}</span>
          <span class="harness-v mono">${topResource ? `${ctx.escapeHtml(topResource.name.slice(0, 24))} (${topResource.dependentCount} proj${topResource.variantCount > 1 ? ` · ${topResource.variantCount}v` : ""})` : "NONE YET"}</span>
        </div>
      </div>

      <details class="view-guide mt-12">
        <summary>
          <span class="view-guide-title">RESOURCES_GUIDE // Cross-Project Deduplication, Taxonomies &amp; Dependency Leverage</span>
          <span class="mono-dim">HOW TO USE</span>
        </summary>
        <div class="view-guide-body">
          <div class="guide-grid">
            <div class="guide-item"><strong>1. NORMALIZED CROSS-PROJECT KEYS</strong>Each line item is deterministically normalized to a canonical <code>res-&lt;slug&gt;</code> key (<code>category::clean_name</code>) so identically named PSUs, sensors, enclosures, or bench tools across ideas merge into one record.</div>
            <div class="guide-item"><strong>2. CATEGORY &amp; EXPENSE TAXONOMY</strong><code>EQUIPMENT</code> tracks reusable one-time CapEx assets; <code>RAW_MATERIAL</code> and <code>COMPONENT</code> track recurring per-unit BoM inputs; <code>WORKING_CAPITAL</code> tracks initial pilot inventory buffers.</div>
            <div class="guide-item"><strong>3. DEPENDENT_PROJECTS LEVERAGE</strong>Resources used by <code>&gt;=2 PROJECTS</code> highlight bulk-procurement, shared tooling, and common OTS building blocks that de-risk multiple ideas at once.</div>
            <div class="guide-item"><strong>4. DRILL-DOWN &amp; BACKFILL</strong>Click <code>DRILL_DOWN</code> on any row to inspect all dependent ideas, quantities, and unit costs, or jump directly to any Idea Workbench.</div>
          </div>
        </div>
      </details>

      ${emptyBannerHtml}

      <div class="toolbar mt-12">
        <div class="filter-group" id="resCatPills" role="group" aria-label="Filter by resource category">
          <button type="button" class="filter-btn ${localState.categoryFilter === "all" ? "active" : ""} mono" data-res-cat="all">ALL</button>
          <button type="button" class="filter-btn ${localState.categoryFilter === "equipment" ? "active" : ""} mono" data-res-cat="equipment">EQUIPMENT</button>
          <button type="button" class="filter-btn ${localState.categoryFilter === "raw_material" ? "active" : ""} mono" data-res-cat="raw_material">RAW_MATERIAL</button>
          <button type="button" class="filter-btn ${localState.categoryFilter === "component" ? "active" : ""} mono" data-res-cat="component">COMPONENT</button>
          <button type="button" class="filter-btn ${localState.categoryFilter === "working_capital" ? "active" : ""} mono" data-res-cat="working_capital">WORKING_CAPITAL</button>
        </div>
        <div class="head-actions">
          <div class="filter-group" id="resUsagePills" role="group" aria-label="Filter by expense usage">
            <button type="button" class="filter-btn ${localState.usageFilter === "all" ? "active" : ""} mono" data-res-usage="all">ALL_USAGE</button>
            <button type="button" class="filter-btn ${localState.usageFilter === "capex" ? "active" : ""} mono" data-res-usage="capex">CAPEX</button>
            <button type="button" class="filter-btn ${localState.usageFilter === "bom" ? "active" : ""} mono" data-res-usage="bom">BOM</button>
            <button type="button" class="filter-btn ${localState.usageFilter === "working_capital" ? "active" : ""} mono" data-res-usage="working_capital">WORKING_CAPITAL</button>
          </div>
          <button type="button" class="filter-btn ${localState.groupByFamily ? "active" : ""} mono" id="resGroupFamilyToggle" aria-pressed="${String(localState.groupByFamily)}" title="Collapse noisy screen-size, IP-rating, and word-order variants into canonical hardware families">GROUP BY FAMILY</button>
          <button type="button" class="filter-btn ${localState.sharedOnly ? "active" : ""} mono" id="resSharedToggle" aria-pressed="${String(localState.sharedOnly)}">SHARED &gt;= 2 PROJECTS</button>
          <input type="search" id="resSearchInput" class="search-input mono" value="${ctx.escapeHtml(localState.searchQuery)}" placeholder="Search resource name, spec, supplier, or dependent idea…" aria-label="Search resources" />
          <label class="select-field mono">
            <span>SORT</span>
            <select id="resSortSelect">
              <option value="dependent_desc" ${localState.sortBy === "dependent_desc" ? "selected" : ""}>DEPENDENT_COUNT</option>
              <option value="unit_cost_desc" ${localState.sortBy === "unit_cost_desc" ? "selected" : ""}>UNIT_COST_DESC</option>
              <option value="unit_cost_asc" ${localState.sortBy === "unit_cost_asc" ? "selected" : ""}>UNIT_COST_ASC</option>
              <option value="name_asc" ${localState.sortBy === "name_asc" ? "selected" : ""}>NAME_ASC</option>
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
                <th scope="col">RESOURCE &amp; SPEC</th>
                <th scope="col">CATEGORY</th>
                <th scope="col">USAGE</th>
                <th scope="col">UNIT COST (${ctx.escapeHtml(ctx.currencySymbol || "$")})</th>
                <th scope="col">DEPENDENT PROJECTS</th>
                <th scope="col">LINKED IDEAS (CLICK TO OPEN)</th>
                <th scope="col">ACTIONS</th>
              </tr>
            </thead>
            <tbody>${rowsHtml}</tbody>
          </table>
        </div>
        ${
          hiddenResCount > 0 || (localState.pageLimit > 100 && filtered.length > 100)
            ? `<div class="panel-pad mono" style="display:flex;justify-content:space-between;align-items:center;border-top:1px solid var(--border);font-size:11px">
                <span class="mono-dim">SHOWING ${visibleResources.length} OF ${filtered.length} MATCHED RESOURCES</span>
                <div class="zoom-group">
                  ${hiddenResCount > 0 ? `<button type="button" class="btn btn-sm btn-ghost mono" id="resShowMoreBtn">SHOW MORE (+${Math.min(100, hiddenResCount)} OF ${hiddenResCount})</button>` : ""}
                  ${localState.pageLimit > 100 ? `<button type="button" class="btn btn-sm btn-ghost mono" id="resCollapsePageBtn">COLLAPSE TO 100</button>` : ""}
                </div>
              </div>`
            : ""
        }
      </section>
    `;

    host.querySelectorAll("[data-res-cat]").forEach((btn) => {
      btn.addEventListener("click", () => {
        localState.categoryFilter = btn.dataset.resCat;
        localState.pageLimit = 100;
        renderResources(latestCtx);
      });
    });

    host.querySelectorAll("[data-res-usage]").forEach((btn) => {
      btn.addEventListener("click", () => {
        localState.usageFilter = btn.dataset.resUsage;
        localState.pageLimit = 100;
        renderResources(latestCtx);
      });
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
      localState.searchQuery = e.target.value.trim().toLowerCase();
      localState.pageLimit = 100;
      renderResources(latestCtx);
      const inp = document.getElementById("resSearchInput");
      if (inp) {
        inp.focus();
        inp.setSelectionRange(inp.value.length, inp.value.length);
      }
    });

    document.getElementById("resSortSelect")?.addEventListener("change", (e) => {
      localState.sortBy = e.target.value;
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
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const rid = btn.dataset.resDrill;
        localState.selectedResourceId = localState.selectedResourceId === rid ? null : rid;
        localState.drillLimit = 50;
        renderResources(latestCtx);
      });
    });

    host.querySelectorAll("tr[data-res-row]").forEach((row) => {
      row.addEventListener("click", (e) => {
        if (e.target.closest("a, button")) return;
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
