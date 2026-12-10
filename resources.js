(function (root, factory) {
  const api = factory(root);
  if (root && typeof root === "object") root.VentureResources = api;
  if (typeof window !== "undefined") window.VentureResources = api;
  if (typeof module === "object" && module.exports) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function (root) {
  "use strict";

  const localState = {
    hubTab: "all", // "all" | "participants" | "assets" | "pools" | "radar"
    viewMode: "table", // "table" | "clustered"
    clusterCategory: "role_group", // "role_group" | "equivalence_class" | "capability_need" | "idea_stage" | "reuse_tier" | "asset_domain"
    roleGroupFilter: "all",
    domainFilter: "all",
    categoryFilter: "all",
    usageFilter: "all",
    sharedOnly: false,
    groupByFamily: true,
    searchQuery: "",
    sortBy: "dependent_desc",
    selectedUnitKey: null, // "entity:<id>" | "resource:<id>"
    selectedResourceId: null,
    lastRouteHighlightId: null,
    compareIds: new Set(),
    pageLimit: 100,
    drillLimit: 50,
    reverseBlueprintsOverride: null, // { rev: any, list: ReverseCircuitBlueprint[] } | null
    reverseSynthesizing: false,
    materializingBpId: "",
    portfolioLeverageOverride: null, // { rev: any, data: Record<string, any> } | null
    portfolioLeverageFetchedRev: null,
    fetchingPortfolioLeverage: false,
    blastResultByUnitKey: null, // { unitKey: string, rev: string, sim: Record<string, any> } | null
    blastLoading: false
  };

  let latestCtx = null;

  const CLUSTER_CATEGORIES = [
    { id: "role_group", label: "Role Group" },
    { id: "equivalence_class", label: "Equivalence Swap Pool" },
    { id: "capability_need", label: "Capability & Need" },
    { id: "idea_stage", label: "Idea Stage" },
    { id: "reuse_tier", label: "Reuse Tier" },
    { id: "asset_domain", label: "Asset Domain" }
  ];

  const STAGE_LABELS = {
    discovery: "Discovery",
    sourcing: "Sourcing",
    prototype: "Prototype",
    build: "Build / Mfg",
    pilot: "Pilot & QA",
    fulfillment: "Fulfillment / 3PL",
    distribution: "Distribution & Sales",
    finance: "Finance / Capital",
    support: "Support"
  };

  const STAGE_FALLBACK_ALIASES = {
    validation: "pilot",
    sales: "distribution"
  };

  function normalizeStageKey(stage, defaultStage = "build") {
    const eng = getEngine();
    if (eng && typeof eng.normalizeIdeaStage === "function") {
      return eng.normalizeIdeaStage(stage, defaultStage);
    }
    const raw = String(stage || "").trim().toLowerCase().replace(/[\s-]+/g, "_");
    const mapped = STAGE_FALLBACK_ALIASES[raw] || raw;
    if (Object.prototype.hasOwnProperty.call(STAGE_LABELS, mapped)) return mapped;
    const defRaw = String(defaultStage || "build").trim().toLowerCase().replace(/[\s-]+/g, "_");
    const defMapped = STAGE_FALLBACK_ALIASES[defRaw] || defRaw;
    return Object.prototype.hasOwnProperty.call(STAGE_LABELS, defMapped) ? defMapped : "build";
  }

  function getEngine() {
    if (root && root.VentureEngine) return root.VentureEngine;
    if (typeof require === "function") {
      try {
        return require("./engine.js");
      } catch (_) {}
    }
    return null;
  }

  function _ico(name, size = 14, className = "") {
    const icons = root.AiboIcons || (typeof window !== "undefined" ? window.AiboIcons : null);
    if (icons && typeof icons.svg === "function") {
      return icons.svg(name, className ? { size, className } : { size });
    }
    return "";
  }

  function _esc(ctx, txt) {
    if (ctx && typeof ctx.escapeHtml === "function") return ctx.escapeHtml(txt);
    return String(txt ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;");
  }

  function _fmtCurr(ctx, val) {
    if (ctx && typeof ctx.formatCurrency === "function") return ctx.formatCurrency(val);
    if (ctx && typeof ctx.fmtMoney === "function") return ctx.fmtMoney(val);
    const n = Number(val || 0);
    return "$" + (Number.isFinite(n) ? Math.round(n).toLocaleString("en-US") : "0");
  }

  function categoryLabel(cat) {
    const c = String(cat || "component").toLowerCase();
    const map = {
      equipment: "Equipment",
      raw_material: "Raw Material",
      working_capital: "Working Capital",
      facility: "Facility",
      capital_facility: "Capital Facility",
      grant_credit: "Grant / Credit",
      payment_rail: "Payment Rail",
      software_api: "Software / API",
      service_capability: "Service Capability",
      certification: "Certification",
      component: "Component"
    };
    return map[c] || c.replaceAll("_", " ").replace(/\b\w/g, (m) => m.toUpperCase());
  }

  function domainTone(dom) {
    const d = String(dom || "").toLowerCase();
    if (d === "financial") return "tag-amber";
    if (d === "physical") return "tag-emerald";
    if (d === "digital") return "tag-violet";
    return "tag-cyan";
  }

  function roleGroupTone(rg) {
    const g = String(rg || "").toLowerCase();
    if (g === "demand") return "tag-emerald";
    if (g === "finance") return "tag-amber";
    if (g === "ops") return "tag-violet";
    return "tag-cyan";
  }

  function depBadgeTone(count) {
    if (count >= 3) return "tag-emerald";
    if (count === 2) return "tag-cyan";
    return "";
  }

  function unitIconName(u) {
    if (u?.unitType === "idea") return "lightbulb";
    if (u?.unitType === "entity") return "users";
    return u?.resourceDomain === "financial" ? "wallet" : "box";
  }

  function unitToneClass(u) {
    if (u?.unitType === "idea") return "tag-violet";
    if (u?.unitType === "entity") return roleGroupTone(u.roleGroup);
    return domainTone(u?.resourceDomain);
  }

  function unitRoleText(u) {
    if (u?.unitType === "idea") return u.roleOrCategory || "Sub-Idea";
    if (u?.unitType === "entity") return u.roleOrCategory;
    return categoryLabel(u?.roleOrCategory);
  }

  // ---- Preserved Repository Helpers (used by tests & legacy callers) ----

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
    const q = String(localState.searchQuery || "").trim().toLowerCase();
    let list = (allResources || []).filter((r) => {
      if (localState.categoryFilter !== "all" && r.category !== localState.categoryFilter) return false;
      const ub = r.usageBreakdown || {};
      if (localState.usageFilter === "capex" && !(ub.capexCount > 0)) return false;
      if (localState.usageFilter === "bom" && !(ub.bomCount > 0)) return false;
      if (localState.usageFilter === "working_capital" && !(ub.workingCapitalCount > 0)) return false;
      if (localState.sharedOnly && Number(r.dependentCount || 0) < 2) return false;
      if (q) {
        const ideaNames = (r.dependentIdeaIds || []).map((id) => candMap.get(id)?.name || id).join(" ");
        const hay = `${r.name || ""} ${r.spec || ""} ${r.category || ""} ${r.supplierHint || ""} ${ideaNames}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    list = list.slice().sort((a, b) => {
      if (localState.sortBy === "cost_desc") return Number(b.unitCost || 0) - Number(a.unitCost || 0);
      if (localState.sortBy === "cost_asc") return Number(a.unitCost || 0) - Number(b.unitCost || 0);
      if (localState.sortBy === "name_asc") return String(a.name || "").localeCompare(String(b.name || ""));
      return (Number(b.dependentCount || 0) - Number(a.dependentCount || 0)) || String(a.name || "").localeCompare(String(b.name || ""));
    });
    return list;
  }

  // ---- Client-side Fallback Graph Builder (when API /api/resources/graph is unavailable) ----

  function buildClientFallbackGraph(ctx) {
    const state = ctx?.state || {};
    const eng = getEngine();
    const entities = Array.isArray(state.entities) ? state.entities : [];
    const candidates = Array.isArray(state.candidates) ? state.candidates : [];
    const eqClasses = Array.isArray(state.equivalenceClasses) ? state.equivalenceClasses : [];
    const stageAssignments = Array.isArray(state.stageAssignments) ? state.stageAssignments : [];
    const resources = Array.isArray(state.resources) && state.resources.length
      ? state.resources
      : (eng && typeof eng.buildResourceRepository === "function" ? eng.buildResourceRepository(candidates) : []);

    const candMap = new Map(candidates.map((c) => [c.id, c]));
    const eqMap = new Map(eqClasses.map((ec) => [ec.id, ec]));
    const units = [];

    for (const ent of entities) {
      if (!ent || !ent.id) continue;
      const role = ent.role || "Supplier";
      const rg = eng && typeof eng.classifyEntityRoleGroup === "function"
        ? eng.classifyEntityRoleGroup(role)
        : (["Buyer", "Customer", "Client", "Integrator"].includes(role) ? "demand" : (role === "Financial Provider" ? "finance" : "supply"));
      const rdom = rg === "finance" ? "financial" : "operational";
      const saList = stageAssignments.filter((sa) => sa.assigneeType === "entity" && sa.assigneeId === ent.id);
      const ideaMap = new Map();
      for (const sa of saList) {
        if (!ideaMap.has(sa.ideaId)) ideaMap.set(sa.ideaId, []);
        ideaMap.get(sa.ideaId).push({
          assignmentId: sa.id,
          stage: normalizeStageKey(sa.stage, "build"),
          sequenceStep: sa.sequenceStep || 1,
          roleInStage: sa.roleInStage || role,
          equivalenceClassId: sa.equivalenceClassId || "",
          costEstimate: Number(sa.costEstimate || 0),
          status: sa.status || "planned",
          notes: sa.notes || ""
        });
      }
      for (const iid of ent.linkedIdeaIds || []) {
        if (iid && !ideaMap.has(iid) && candMap.has(iid)) {
          ideaMap.set(iid, [{
            assignmentId: "",
            stage: rg === "demand" ? "distribution" : "sourcing",
            sequenceStep: 2,
            roleInStage: role,
            equivalenceClassId: "",
            costEstimate: 0,
            status: "active",
            notes: ""
          }]);
        }
      }
      const assocIdeas = Array.from(ideaMap.entries()).map(([iid, stList]) => ({
        ideaId: iid,
        ideaTitle: candMap.get(iid)?.name || iid,
        ideaStatus: candMap.get(iid)?.oppStatus || "exploring",
        stages: stList,
        repeatCount: stList.length
      }));
      const activeAssoc = assocIdeas.filter((ai) =>
        String(ai.ideaStatus || "").toLowerCase() !== "killed" &&
        (ai.stages || []).some((s) => {
          const st = String(s.status || "planned").toLowerCase();
          return st !== "salvaged" && st !== "replaced";
        })
      );
      const ideaCount = activeAssoc.length;
      const reuseTier = ideaCount >= 3 ? "hub" : (ideaCount === 2 ? "shared" : (ideaCount === 1 ? "single" : "bench"));
      const salvagedFromIdeaIds = (ent.tags || [])
        .filter((t) => String(t || "").toLowerCase().startsWith("salvaged_from:"))
        .map((t) => String(t).slice("salvaged_from:".length))
        .filter(Boolean);
      const unitEcs = (ent.equivalenceClassIds || []).map((ecId) => {
        const ec = eqMap.get(ecId);
        if (!ec) return null;
        const mCnt = (ec.members || []).length;
        return { id: ec.id, name: ec.name, domainKind: ec.domainKind, memberCount: mCnt, swappablePeerCount: Math.max(0, mCnt - 1), isSpof: mCnt <= 1 };
      }).filter(Boolean);

      units.push({
        unitKey: `entity:${ent.id}`,
        unitType: "entity",
        id: ent.id,
        name: ent.name || ent.id,
        roleOrCategory: role,
        roleGroup: rg,
        resourceDomain: rdom,
        entityKind: ent.entityKind || "organization",
        location: ent.location || "",
        corridor: ent.corridor || "",
        summary: ent.productOrReq || "",
        status: ent.status || "Active",
        priceBand: ent.priceBand || "",
        moqQty: ent.moqQty || "",
        leadTimeDays: Number(ent.leadTimeDays || 0),
        budgetSignal: Number(ent.budgetSignal || 0),
        painQuote: ent.painQuote || "",
        weightedScore: 3.0,
        tags: ent.tags || [],
        salvagedFromIdeaIds,
        capabilities: ent.capabilities || [],
        needs: ent.needs || [],
        providedByEntities: [],
        equivalenceClasses: unitEcs,
        associatedIdeas: assocIdeas,
        ideaCount,
        totalStageUsages: assocIdeas.reduce((acc, a) => acc + a.repeatCount, 0),
        multiStageIdeaCount: assocIdeas.filter((a) => a.repeatCount >= 2).length,
        reuseTier
      });
    }

    for (const res of resources) {
      if (!res || !res.id) continue;
      const cat = res.category || "component";
      const rdom = eng && typeof eng.inferResourceDomain === "function"
        ? eng.inferResourceDomain(cat, res.resourceDomain || "")
        : (["working_capital", "capital_facility", "grant_credit", "payment_rail"].includes(cat) ? "financial" : "physical");
      const rgroup = rdom === "financial" ? "finance" : (rdom === "digital" ? "digital" : "physical");
      const depIds = res.dependentIdeaIds || [];
      const assocIdeas = depIds.filter((iid) => candMap.has(iid)).map((iid) => ({
        ideaId: iid,
        ideaTitle: candMap.get(iid)?.name || iid,
        ideaStatus: candMap.get(iid)?.oppStatus || "exploring",
        stages: [{ assignmentId: "", stage: rdom === "financial" ? "finance" : "build", sequenceStep: 2, roleInStage: cat, equivalenceClassId: res.equivalenceClassId || "", costEstimate: Number(res.unitCost || 0), status: "itemized", notes: "" }],
        repeatCount: 1
      }));
      const activeAssocRes = assocIdeas.filter((ai) => String(ai.ideaStatus || "").toLowerCase() !== "killed");
      const ideaCount = activeAssocRes.length;
      const reuseTier = ideaCount >= 3 ? "hub" : (ideaCount === 2 ? "shared" : (ideaCount === 1 ? "single" : "bench"));
      const salvagedFromIdeaIds = (res.tags || [])
        .filter((t) => String(t || "").toLowerCase().startsWith("salvaged_from:"))
        .map((t) => String(t).slice("salvaged_from:".length))
        .filter(Boolean);
      units.push({
        unitKey: `resource:${res.id}`,
        unitType: "resource",
        id: res.id,
        name: res.name || res.id,
        roleOrCategory: cat,
        roleGroup: rgroup,
        resourceDomain: rdom,
        entityKind: "asset",
        location: "",
        corridor: "",
        summary: res.spec || "",
        status: res.isStandalone ? "Standalone" : "Itemized",
        unitCost: Number(res.unitCost || 0),
        unitLabel: res.unit || "unit",
        isStandalone: Boolean(res.isStandalone),
        tags: res.tags || [],
        salvagedFromIdeaIds,
        capabilities: [],
        needs: [],
        providedByEntities: [],
        equivalenceClasses: [],
        associatedIdeas: assocIdeas,
        ideaCount,
        totalStageUsages: assocIdeas.reduce((acc, a) => acc + a.repeatCount, 0),
        multiStageIdeaCount: 0,
        reuseTier
      });
    }

    const composedIdeaIds = new Set();
    for (const sa of stageAssignments) {
      if (sa && sa.assigneeType === "idea" && sa.assigneeId) composedIdeaIds.add(sa.assigneeId);
    }
    for (const ec of eqClasses) {
      for (const m of ec.members || []) {
        if (m && m.memberType === "idea" && m.memberId) composedIdeaIds.add(m.memberId);
      }
      for (const mid of ec.memberIdeaIds || []) {
        if (mid) composedIdeaIds.add(mid);
      }
    }
    for (const cand of candidates) {
      if (!cand || !cand.id) continue;
      if (!composedIdeaIds.has(cand.id) && !cand.outputCapability) continue;
      const saList = stageAssignments.filter((sa) => sa.assigneeType === "idea" && sa.assigneeId === cand.id);
      const ideaMap = new Map();
      for (const sa of saList) {
        if (!ideaMap.has(sa.ideaId)) ideaMap.set(sa.ideaId, []);
        ideaMap.get(sa.ideaId).push({
          assignmentId: sa.id,
          stage: normalizeStageKey(sa.stage, "build"),
          sequenceStep: sa.sequenceStep || 1,
          roleInStage: sa.roleInStage || cand.outputCapability || "Sub-Idea",
          equivalenceClassId: sa.equivalenceClassId || "",
          costEstimate: Number(sa.costEstimate || 0),
          status: sa.status || "active",
          notes: sa.notes || ""
        });
      }
      const assocIdeas = Array.from(ideaMap.entries()).map(([iid, stList]) => ({
        ideaId: iid,
        ideaTitle: candMap.get(iid)?.name || iid,
        ideaStatus: candMap.get(iid)?.oppStatus || "exploring",
        stages: stList,
        repeatCount: stList.length
      }));
      const ideaCount = assocIdeas.length;
      const reuseTier = ideaCount >= 3 ? "hub" : (ideaCount === 2 ? "shared" : (ideaCount === 1 ? "single" : "bench"));
      const odom = String(cand.outputDomain || "digital").trim().toLowerCase() || "digital";
      const unitEcs = eqClasses
        .filter((ec) => (ec.members || []).some((m) => m.memberType === "idea" && m.memberId === cand.id) || (ec.memberIdeaIds || []).includes(cand.id))
        .map((ec) => {
          const mCnt = (ec.members || []).length || ((ec.memberEntityIds || []).length + (ec.memberResourceIds || []).length + (ec.memberIdeaIds || []).length);
          return { id: ec.id, name: ec.name, domainKind: ec.domainKind, memberCount: mCnt, swappablePeerCount: Math.max(0, mCnt - 1), isSpof: mCnt <= 1 };
        });

      units.push({
        unitKey: `idea:${cand.id}`,
        unitType: "idea",
        id: cand.id,
        name: cand.name || cand.id,
        roleOrCategory: cand.outputCapability || "Sub-Idea",
        roleGroup: odom === "financial" ? "finance" : "supply",
        resourceDomain: odom,
        entityKind: "idea",
        location: "",
        corridor: cand.track || "",
        summary: cand.whatItIs || "",
        status: cand.oppStatus || "exploring",
        unitCost: Number(cand.outputUnitCost ?? cand.econ?.landedBom ?? 0),
        unitLabel: "unit",
        tags: cand.tags || [],
        capabilities: cand.outputCapability ? [{ id: `cap-${cand.id}`, name: cand.outputCapability, category: odom }] : [],
        needs: [],
        providedByEntities: [],
        equivalenceClasses: unitEcs,
        associatedIdeas: assocIdeas,
        ideaCount,
        totalStageUsages: assocIdeas.reduce((acc, a) => acc + a.repeatCount, 0),
        multiStageIdeaCount: assocIdeas.filter((a) => a.repeatCount >= 2).length,
        reuseTier
      });
    }

    function bucketize(keyFn) {
      const m = new Map();
      for (const u of units) {
        for (const [k, label] of keyFn(u)) {
          if (!m.has(k)) m.set(k, { key: k, label, unitKeys: [], unitCount: 0, ideaIds: new Set(), spofCount: 0 });
          const b = m.get(k);
          if (!b.unitKeys.includes(u.unitKey)) {
            b.unitKeys.push(u.unitKey);
            b.unitCount += 1;
            for (const ai of u.associatedIdeas) b.ideaIds.add(ai.ideaId);
          }
        }
      }
      return Array.from(m.values()).map((b) => ({
        key: b.key,
        label: b.label,
        unitKeys: b.unitKeys,
        unitCount: b.unitCount,
        ideaCount: b.ideaIds.size,
        spofCount: b.spofCount
      })).sort((a, b) => b.unitCount - a.unitCount || a.label.localeCompare(b.label));
    }

    const clustersByCategory = {
      role_group: bucketize((u) => [[`rg::${u.roleGroup}`, u.roleGroup.toUpperCase()]]),
      equivalence_class: bucketize((u) => u.equivalenceClasses.length ? u.equivalenceClasses.map((ec) => [`eq::${ec.id}`, ec.name]) : [["eq::unassigned", "Unassigned to Swap Pool"]]),
      capability_need: bucketize((u) => {
        const out = [];
        for (const c of u.capabilities) out.push([`cap::${c.category || "general"}`, `Provides: ${c.category || "General"}`]);
        for (const n of u.needs) out.push([`need::${n.category || "general"}`, `Needs: ${n.category || "General"}`]);
        return out.length ? out : [[`dom::${u.resourceDomain}`, u.resourceDomain]];
      }),
      idea_stage: bucketize((u) => {
        const st = [];
        for (const ai of u.associatedIdeas) for (const s of ai.stages) {
          const sk = normalizeStageKey(s.stage);
          st.push([`st::${sk}`, STAGE_LABELS[sk] || sk]);
        }
        return st.length ? st : [["st::bench", "Ready on Bench"]];
      }),
      reuse_tier: bucketize((u) => [[`rt::${u.reuseTier}`, u.reuseTier.toUpperCase()]]),
      asset_domain: bucketize((u) => [[`dom::${u.resourceDomain}`, u.resourceDomain.toUpperCase()]])
    };

    const swapPools = eqClasses.map((ec) => {
      const members = (ec.members || []).map((m) => {
        const u = units.find((x) => x.unitType === m.memberType && x.id === m.memberId);
        const candFallback = !u && m.memberType === "idea" ? candMap.get(m.memberId) : null;
        return {
          ...m,
          name: u ? u.name : (candFallback ? candFallback.name : m.memberId),
          roleOrCategory: u ? u.roleOrCategory : (m.memberType === "idea" ? (candFallback?.outputCapability || "Sub-Idea") : m.memberType),
          ideaCount: u ? u.ideaCount : 0
        };
      });
      const memberKeys = new Set(members.map((m) => `${m.memberType}:${m.memberId}`));
      const depIdeaIds = new Set();
      let saCount = 0;
      for (const sa of stageAssignments) {
        if (!sa || !sa.ideaId) continue;
        const cand = candMap.get(sa.ideaId);
        if (cand && String(cand.oppStatus || "").toLowerCase() === "killed") continue;
        const matchesPool = sa.equivalenceClassId === ec.id
          || (sa.assigneeType === "equivalence_class" && sa.assigneeId === ec.id)
          || memberKeys.has(`${sa.assigneeType}:${sa.assigneeId}`);
        if (matchesPool) {
          depIdeaIds.add(sa.ideaId);
          saCount += 1;
        }
      }
      const health = eng && typeof eng.classifySwapPoolHealth === "function"
        ? eng.classifySwapPoolHealth(members.length, depIdeaIds.size)
        : (members.length === 0
          ? { status: "empty", label: "Empty Pool", tone: "neutral", isSpof: false }
          : (members.length === 1
            ? (depIdeaIds.size >= 1
              ? { status: "spof", label: "SPOF Risk", tone: "crimson", isSpof: true }
              : { status: "single_unused", label: "Single-Source (0 Ideas)", tone: "amber", isSpof: false })
            : { status: "redundant", label: "Redundant", tone: "emerald", isSpof: false }));
      return {
        id: ec.id,
        name: ec.name,
        domainKind: ec.domainKind || "provider",
        description: ec.description || "",
        switchingCriteria: ec.switchingCriteria || "",
        members,
        memberCount: members.length,
        isSpof: Boolean(health.isSpof),
        poolHealth: health.status,
        poolHealthLabel: health.label,
        poolHealthTone: health.tone,
        activeIdeaIds: Array.from(depIdeaIds),
        activeIdeaCount: depIdeaIds.size,
        stageAssignmentCount: saCount
      };
    });

    return {
      ok: true,
      units,
      entities,
      resources,
      equivalenceClasses: eqClasses,
      stageAssignments,
      correlations: {
        reusableCapabilityMatches: [],
        buyerNeedMatches: [],
        supplyDemandMatches: [],
        coOccurrencePairs: [],
        multiStageAnchors: [],
        equivalenceSwapPools: swapPools,
        semanticEquivalenceCandidates: [],
        semanticReuseMatches: []
      },
      spofAlerts: swapPools.filter((p) => p.isSpof),
      clustersByCategory,
      summaryKpis: {
        totalUnits: units.length,
        participantsCount: units.filter((u) => u.unitType === "entity").length,
        physicalAssetsCount: units.filter((u) => u.unitType === "resource" && u.resourceDomain === "physical").length,
        financialAssetsCount: units.filter((u) => u.unitType === "resource" && u.resourceDomain === "financial").length,
        digitalAssetsCount: units.filter((u) => u.unitType === "resource" && (u.resourceDomain === "digital" || u.resourceDomain === "operational")).length,
        capabilitiesCount: units.reduce((acc, u) => acc + (u.capabilities || []).length, 0),
        needsCount: units.reduce((acc, u) => acc + (u.needs || []).length, 0),
        swapPoolsCount: swapPools.length,
        spofCount: swapPools.filter((p) => p.isSpof).length,
        sharedUnitsCount: units.filter((u) => u.ideaCount >= 2).length,
        benchUnitsCount: units.filter((u) => u.ideaCount === 0).length,
        multiStageAnchorsCount: 0,
        reuseMatchesCount: 0
      }
    };
  }

  function resolveGraph(ctx) {
    if (ctx && ctx.resourceGraph && Array.isArray(ctx.resourceGraph.units)) {
      return ctx.resourceGraph;
    }
    return buildClientFallbackGraph(ctx);
  }

  // ---- Render Helpers ----

  function filterUnits(units) {
    const q = String(localState.searchQuery || "").trim().toLowerCase();
    return (units || []).filter((u) => {
      if (localState.roleGroupFilter !== "all" && u.roleGroup !== localState.roleGroupFilter) return false;
      if (localState.domainFilter !== "all" && u.resourceDomain !== localState.domainFilter) return false;
      if (localState.sharedOnly && Number(u.ideaCount || 0) < 2) return false;
      if (q) {
        const capsTxt = (u.capabilities || []).map((c) => `${c.name} ${c.category}`).join(" ");
        const needsTxt = (u.needs || []).map((n) => `${n.name} ${n.category}`).join(" ");
        const ideasTxt = (u.associatedIdeas || []).map((ai) => ai.ideaTitle).join(" ");
        const hay = `${u.name} ${u.roleOrCategory} ${u.roleGroup} ${u.resourceDomain} ${u.summary || ""} ${(u.tags || []).join(" ")} ${capsTxt} ${needsTxt} ${ideasTxt}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    }).sort((a, b) => {
      if (localState.sortBy === "name_asc") return String(a.name || "").localeCompare(String(b.name || ""));
      if (localState.sortBy === "caps_desc") return ((b.capabilities?.length || 0) + (b.needs?.length || 0)) - ((a.capabilities?.length || 0) + (a.needs?.length || 0));
      if (localState.sortBy === "stages_desc") return Number(b.totalStageUsages || 0) - Number(a.totalStageUsages || 0);
      return (Number(b.ideaCount || 0) - Number(a.ideaCount || 0)) || String(a.name || "").localeCompare(String(b.name || ""));
    });
  }

  function renderAllUnitsView(ctx, graph) {
    const filtered = filterUnits(graph.units || []);
    const unitMap = new Map((graph.units || []).map((u) => [u.unitKey, u]));

    if (localState.viewMode === "clustered") {
      const cat = localState.clusterCategory || "role_group";
      const buckets = (graph.clustersByCategory && graph.clustersByCategory[cat]) || [];
      const filteredKeys = new Set(filtered.map((u) => u.unitKey));
      const nonEmpty = buckets.map((b) => ({
        ...b,
        members: (b.unitKeys || []).filter((k) => filteredKeys.has(k)).map((k) => unitMap.get(k)).filter(Boolean)
      })).filter((b) => b.members.length > 0);

      if (!nonEmpty.length) {
        return `<div class="empty-state mono">No resource units match the active filter. Add a participant, asset, or clear filters.</div>`;
      }

      return `
        <div class="res-cluster-grid">
          ${nonEmpty.map((b) => `
            <article class="panel res-cluster-card">
              <div class="res-cluster-head">
                <div>
                  <div class="res-cluster-title">${_esc(ctx, b.label)}</div>
                  <div class="mono-dim">${b.members.length} unit(s) · ${b.ideaCount || 0} idea(s)${b.spofCount ? ` · <span class="text-crimson">${b.spofCount} SPOF</span>` : ""}</div>
                </div>
              </div>
              <div class="res-cluster-members">
                ${b.members.map((u) => {
                  const isSel = localState.selectedUnitKey === u.unitKey;
                  const repeatFlag = u.multiStageIdeaCount > 0 ? `<span class="tag tag-violet mono">${u.totalStageUsages} stages</span>` : "";
                  return `
                    <button type="button" class="res-unit-pill ${isSel ? "active" : ""}" data-select-unit="${_esc(ctx, u.unitKey)}">
                      <span class="res-unit-pill-name">${_ico(unitIconName(u), 13)} ${_esc(ctx, u.name)}</span>
                      <span class="res-unit-pill-meta">
                        <span class="tag ${unitToneClass(u)} mono">${_esc(ctx, unitRoleText(u))}</span>
                        <span class="tag ${depBadgeTone(u.ideaCount)} mono">${u.ideaCount} idea${u.ideaCount === 1 ? "" : "s"}</span>
                        ${repeatFlag}
                      </span>
                    </button>
                  `;
                }).join("")}
              </div>
            </article>
          `).join("")}
        </div>
      `;
    }

    if (!filtered.length) {
      return `
        <div class="empty-state">
          <div class="empty-state-title">No participants or resource assets yet</div>
          <p class="mono-dim">Track vendors, buyers, supply chain managers, financial facilities, and physical equipment as standalone reusable units.</p>
          <div class="res-empty-actions">
            <button type="button" class="btn btn-primary mono" data-res-action="add-entity">+ Add Participant</button>
            <button type="button" class="btn btn-ghost mono" data-res-action="add-asset">+ Add Physical / Financial Asset</button>
          </div>
        </div>
      `;
    }

    const slice = filtered.slice(0, localState.pageLimit);
    return `
      <div class="table-wrap">
        <table class="data-table" id="resUnifiedTable">
          <thead>
            <tr>
              <th>Unit / Name</th>
              <th>Role / Domain</th>
              <th>Provides &amp; Needs</th>
              <th>Ideas &amp; Stages</th>
              <th>Swap Pool</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            ${slice.map((u) => {
              const isSel = localState.selectedUnitKey === u.unitKey;
              const capCnt = (u.capabilities || []).length;
              const needCnt = (u.needs || []).length;
              const poolHtml = (u.equivalenceClasses || []).length
                ? u.equivalenceClasses.map((ec) => `<span class="tag ${ec.isSpof ? "tag-crimson" : "tag-emerald"} mono" title="${ec.isSpof ? "Single Point of Failure (1 member)" : `${ec.swappablePeerCount} swappable peer(s)`}">${_esc(ctx, ec.name)} (${ec.memberCount})</span>`).join(" ")
                : `<span class="mono-dim">—</span>`;
              const topCaps = (u.capabilities || []).slice(0, 2).map((c) => `<span class="tag tag-cyan mono">+ ${_esc(ctx, c.name)}</span>`).join(" ");
              const topNeeds = (u.needs || []).slice(0, 2).map((n) => `<span class="tag tag-amber mono">? ${_esc(ctx, n.name)}</span>`).join(" ");
              return `
                <tr class="res-unit-row ${isSel ? "selected" : ""}" data-select-unit="${_esc(ctx, u.unitKey)}">
                  <td>
                    <div class="res-name-cell">
                      <span class="res-unit-icon">${_ico(unitIconName(u), 14)}</span>
                      <div>
                        <strong>${_esc(ctx, u.name)}</strong>
                        ${u.summary ? `<div class="mono-dim res-summary-line">${_esc(ctx, u.summary.slice(0, 90))}${u.summary.length > 90 ? "…" : ""}</div>` : ""}
                      </div>
                    </div>
                  </td>
                  <td>
                    <span class="tag ${unitToneClass(u)} mono">${_esc(ctx, unitRoleText(u))}</span>
                    <div class="mono-dim">${_esc(ctx, u.resourceDomain)}</div>
                  </td>
                  <td>
                    <div class="res-pill-wrap">
                      ${topCaps}${topNeeds}
                      ${(capCnt + needCnt) === 0 ? `<span class="mono-dim">${u.unitType === "resource" ? _fmtCurr(ctx, u.unitCost) : "No atoms yet"}</span>` : ""}
                      ${(capCnt > 2 || needCnt > 2) ? `<span class="mono-dim">+${Math.max(0, capCnt - 2) + Math.max(0, needCnt - 2)} more</span>` : ""}
                    </div>
                  </td>
                  <td>
                    <div class="res-pill-wrap">
                      <span class="tag ${depBadgeTone(u.ideaCount)} mono">${u.ideaCount} idea${u.ideaCount === 1 ? "" : "s"}</span>
                      ${u.totalStageUsages > u.ideaCount ? `<span class="tag tag-violet mono" title="Repeats across multiple stages inside an idea">${u.totalStageUsages} stage slots</span>` : ""}
                    </div>
                  </td>
                  <td>${poolHtml}</td>
                  <td>
                    <div class="row-actions">
                      <button type="button" class="btn btn-xs btn-ghost mono" data-select-unit="${_esc(ctx, u.unitKey)}">Dossier</button>
                      <button type="button" class="btn btn-xs btn-primary mono" data-res-reuse="${_esc(ctx, u.unitKey)}" title="Pick Up &amp; Reuse in another idea">Reuse</button>
                    </div>
                  </td>
                </tr>
              `;
            }).join("")}
          </tbody>
        </table>
      </div>
      ${filtered.length > slice.length ? `<div class="res-pager"><button type="button" class="btn btn-sm btn-ghost mono" id="resShowMoreBtn">Show more (${filtered.length - slice.length} remaining)</button></div>` : ""}
    `;
  }

  function renderParticipantsView(ctx, graph) {
    const participants = filterUnits((graph.units || []).filter((u) => u.unitType === "entity"));
    const selectedCompare = participants.filter((u) => localState.compareIds.has(u.id)).slice(0, 4);

    return `
      <div class="res-subfilter-bar">
        ${[["all", "All Roles"], ["supply", "Supply & Fulfillment"], ["demand", "Demand & Buyers"], ["finance", "Finance"], ["ops", "Ops & Partners"]].map(([val, lbl]) => `
          <button type="button" class="filter-pill mono ${localState.roleGroupFilter === val ? "active" : ""}" data-res-rolegroup="${val}">${lbl}</button>
        `).join("")}
        <span class="mono-dim res-compare-hint">Check up to 4 participants to compare side-by-side (${localState.compareIds.size}/4)</span>
      </div>

      ${selectedCompare.length >= 2 ? `
        <div class="panel res-compare-panel">
          <div class="res-compare-head">
            <strong class="mono">Side-by-Side Participant Comparator (${selectedCompare.length})</strong>
            <button type="button" class="btn btn-xs btn-ghost mono" id="resClearCompareBtn">Clear</button>
          </div>
          <div class="res-compare-grid">
            ${selectedCompare.map((u) => `
              <div class="res-compare-col">
                <div class="res-compare-title">${_esc(ctx, u.name)}</div>
                <div class="tag ${roleGroupTone(u.roleGroup)} mono">${_esc(ctx, u.roleOrCategory)}</div>
                <div class="mono-dim">Price: ${_esc(ctx, u.priceBand || "n/a")} · MOQ: ${_esc(ctx, u.moqQty || "n/a")}</div>
                <div class="mono-dim">Lead Time: ${u.leadTimeDays || 0}d · Score: ${Number(u.weightedScore || 0).toFixed(1)}/5</div>
                <div class="res-compare-list"><strong>Provides (${(u.capabilities || []).length}):</strong> ${(u.capabilities || []).map((c) => _esc(ctx, c.name)).join(", ") || "—"}</div>
                <div class="res-compare-list"><strong>Needs (${(u.needs || []).length}):</strong> ${(u.needs || []).map((n) => _esc(ctx, n.name)).join(", ") || "—"}</div>
                <div class="res-compare-list"><strong>Ideas:</strong> ${u.ideaCount} (${u.totalStageUsages} stage slots)</div>
              </div>
            `).join("")}
          </div>
        </div>
      ` : ""}

      <div class="res-cards-grid">
        ${participants.length ? participants.map((u) => `
          <article class="panel res-unit-card ${localState.selectedUnitKey === u.unitKey ? "selected" : ""}">
            <div class="res-card-head">
              <label class="res-compare-check">
                <input type="checkbox" data-res-compare="${_esc(ctx, u.id)}" ${localState.compareIds.has(u.id) ? "checked" : ""} />
                <strong>${_esc(ctx, u.name)}</strong>
              </label>
              <span class="tag ${roleGroupTone(u.roleGroup)} mono">${_esc(ctx, u.roleOrCategory)}</span>
            </div>
            ${u.summary ? `<p class="res-card-summary">${_esc(ctx, u.summary)}</p>` : ""}
            <div class="res-card-atoms">
              ${(u.capabilities || []).slice(0, 3).map((c) => `<span class="tag tag-cyan mono">+ ${_esc(ctx, c.name)}</span>`).join("")}
              ${(u.needs || []).slice(0, 3).map((n) => `<span class="tag tag-amber mono">? ${_esc(ctx, n.name)}</span>`).join("")}
            </div>
            <div class="res-card-foot">
              <span class="mono-dim">${u.ideaCount} idea(s) · ${u.totalStageUsages} stage slot(s)</span>
              <div class="row-actions">
                <button type="button" class="btn btn-xs btn-ghost mono" data-select-unit="${_esc(ctx, u.unitKey)}">Full Dossier</button>
                <button type="button" class="btn btn-xs btn-primary mono" data-res-reuse="${_esc(ctx, u.unitKey)}">Reuse</button>
              </div>
            </div>
          </article>
        `).join("") : `<div class="empty-state mono">No participants found in this role group. <button type="button" class="btn btn-sm btn-primary mono" data-res-action="add-entity">+ Add Participant</button></div>`}
      </div>
    `;
  }

  function renderAssetsView(ctx, graph) {
    const assets = filterUnits((graph.units || []).filter((u) => u.unitType === "resource"));
    return `
      <div class="res-subfilter-bar">
        ${[["all", "All Assets"], ["physical", "Physical"], ["financial", "Financial"], ["digital", "Digital / API"], ["operational", "Operational"]].map(([val, lbl]) => `
          <button type="button" class="filter-pill mono ${localState.domainFilter === val ? "active" : ""}" data-res-domain="${val}">${lbl}</button>
        `).join("")}
      </div>
      <div class="res-cards-grid">
        ${assets.length ? assets.map((u) => `
          <article class="panel res-unit-card ${localState.selectedUnitKey === u.unitKey ? "selected" : ""}">
            <div class="res-card-head">
              <strong>${_ico(u.resourceDomain === "financial" ? "wallet" : "box", 14)} ${_esc(ctx, u.name)}</strong>
              <span class="tag ${domainTone(u.resourceDomain)} mono">${_esc(ctx, categoryLabel(u.roleOrCategory))}</span>
            </div>
            <div class="mono-dim">${_fmtCurr(ctx, u.unitCost)} / ${_esc(ctx, u.unitLabel || "unit")} · ${u.isStandalone ? "Standalone Bench Asset" : "Itemized Cost Asset"}</div>
            ${u.summary ? `<p class="res-card-summary">${_esc(ctx, u.summary)}</p>` : ""}
            <div class="res-card-foot">
              <span class="mono-dim">${u.ideaCount} dependent idea(s)</span>
              <div class="row-actions">
                <button type="button" class="btn btn-xs btn-ghost mono" data-select-unit="${_esc(ctx, u.unitKey)}">Dossier</button>
                <button type="button" class="btn btn-xs btn-primary mono" data-res-reuse="${_esc(ctx, u.unitKey)}">Reuse</button>
              </div>
            </div>
          </article>
        `).join("") : `<div class="empty-state mono">No physical, financial, or digital assets match this filter. <button type="button" class="btn btn-sm btn-primary mono" data-res-action="add-asset">+ Add Asset</button></div>`}
      </div>
    `;
  }

  function renderPoolsView(ctx, graph) {
    const pools = (graph.correlations && graph.correlations.equivalenceSwapPools) || [];
    if (!pools.length) {
      return `
        <div class="empty-state">
          <div class="empty-state-title">No Equivalence Swap Pools defined yet</div>
          <p class="mono-dim">Group interchangeable vendors, buyers, supply chain managers, or financial facilities into a Swap Pool to prevent single-point-of-failure bottlenecks and swap them cleanly across ideas.</p>
          <button type="button" class="btn btn-primary mono" data-res-action="add-pool">+ Create Swap Pool</button>
        </div>
      `;
    }
    const eng = getEngine();
    const resolvePoolHealth = (p) => {
      if (p.poolHealth && p.poolHealthLabel) {
        return {
          status: p.poolHealth,
          label: p.poolHealthLabel,
          tone: p.poolHealthTone || (p.poolHealth === "spof" ? "crimson" : (p.poolHealth === "single_unused" ? "amber" : (p.poolHealth === "redundant" ? "emerald" : "neutral"))),
          isSpof: Boolean(p.isSpof || p.poolHealth === "spof")
        };
      }
      const mCnt = Number(p.memberCount ?? (p.members || []).length);
      const depCnt = Number(p.activeIdeaCount ?? (p.activeIdeaIds || []).length);
      if (eng && typeof eng.classifySwapPoolHealth === "function") {
        return eng.classifySwapPoolHealth(mCnt, depCnt);
      }
      if (mCnt <= 0) return { status: "empty", label: "Empty Pool", tone: "neutral", isSpof: false };
      if (mCnt === 1 && depCnt >= 1) return { status: "spof", label: "SPOF Risk", tone: "crimson", isSpof: true };
      if (mCnt === 1) return { status: "single_unused", label: "Single-Source (0 Ideas)", tone: "amber", isSpof: false };
      return { status: "redundant", label: "Redundant", tone: "emerald", isSpof: false };
    };
    return `
      <div class="res-cards-grid">
        ${pools.map((p) => {
          const ph = resolvePoolHealth(p);
          const tagCls = ph.tone === "crimson" ? "tag-crimson" : (ph.tone === "amber" ? "tag-amber" : (ph.tone === "emerald" ? "tag-emerald" : ""));
          const cardCls = ph.status === "spof" ? "res-pool-spof" : (ph.status === "single_unused" ? "res-pool-single-unused" : "");
          return `
          <article class="panel res-pool-card ${cardCls}" data-pool-health="${_esc(ctx, ph.status)}">
            <div class="res-card-head">
              <div>
                <strong>${_ico("swap", 14)} ${_esc(ctx, p.name)}</strong>
                <div class="mono-dim">${_esc(ctx, p.domainKind)} · ${p.memberCount} member(s) · ${p.activeIdeaCount || 0} idea(s)</div>
              </div>
              <span class="tag ${tagCls} mono" data-pool-health-badge="${_esc(ctx, ph.status)}">${_esc(ctx, ph.label)}</span>
            </div>
            ${p.description ? `<p class="res-card-summary">${_esc(ctx, p.description)}</p>` : ""}
            ${p.switchingCriteria ? `<div class="mono-dim res-pool-criteria"><strong>Switching Criteria:</strong> ${_esc(ctx, p.switchingCriteria)}</div>` : ""}
            <div class="res-pool-members">
              ${(p.members || []).map((m, idx) => `
                <button type="button" class="res-unit-pill" data-select-unit="${_esc(ctx, `${m.memberType}:${m.memberId}`)}">
                  <span class="mono">${_ico(m.memberType === "idea" ? "lightbulb" : (m.memberType === "entity" ? "users" : "box"), 12)} #${idx + 1} ${_esc(ctx, m.name || m.memberId)}</span>
                  <span class="tag ${m.memberType === "idea" ? "tag-violet" : ""} mono">${_esc(ctx, m.memberType === "idea" ? (m.roleOrCategory || "Sub-Idea") : (m.roleOrCategory || m.memberType))}</span>
                </button>
              `).join("")}
            </div>
            <div class="res-card-foot">
              <span class="mono-dim">${p.stageAssignmentCount || 0} stage slot(s)</span>
              <div class="row-actions">
                <button type="button" class="btn btn-xs btn-ghost mono" data-res-edit-pool="${_esc(ctx, p.id)}">Edit Pool</button>
                <button type="button" class="btn btn-xs btn-danger mono" data-res-del-pool="${_esc(ctx, p.id)}">Delete</button>
              </div>
            </div>
          </article>`;
        }).join("")}
      </div>
    `;
  }

  function _revKey(ctx) {
    return ctx && ctx.stateRevision !== undefined && ctx.stateRevision !== null ? String(ctx.stateRevision) : "__no_rev__";
  }

  function _normalizePortfolioLeverageSummary(raw) {
    if (!raw || typeof raw !== "object") return null;
    const src = (raw.portfolioLeverageSummary && typeof raw.portfolioLeverageSummary === "object")
      ? raw.portfolioLeverageSummary
      : ((raw.summary && typeof raw.summary === "object" && (Array.isArray(raw.summary.agencies) || Array.isArray(raw.agencies)))
        ? { ...raw, ...raw.summary }
        : raw);
    const agencies = Array.isArray(src.agencies) ? src.agencies : [];
    const dualSidedEntities = Array.isArray(src.dualSidedEntities) ? src.dualSidedEntities : [];
    return {
      agencyCount: Number(src.agencyCount ?? agencies.length),
      dualSidedCount: Number(src.dualSidedCount ?? dualSidedEntities.length),
      moqPoolCount: Number(src.moqPoolCount ?? agencies.filter((a) => Boolean(a?.moqPoolingEligible)).length),
      highConcentrationCount: Number(src.highConcentrationCount ?? agencies.filter((a) => Number(a?.portfolioConcentrationPct || 0) >= 50).length),
      agencies,
      dualSidedEntities
    };
  }

  function computeClientFallbackPortfolioLeverage(ctx, graph) {
    const state = ctx?.state || {};
    const eng = getEngine();
    const cands = Array.isArray(state.candidates) ? state.candidates : [];
    const entities = Array.isArray(state.entities) && state.entities.length
      ? state.entities
      : (Array.isArray(graph?.entities) ? graph.entities : []);
    const stageAssignments = Array.isArray(state.stageAssignments) && state.stageAssignments.length
      ? state.stageAssignments
      : (Array.isArray(graph?.stageAssignments) ? graph.stageAssignments : []);
    const circuitFlows = Array.isArray(state.circuitFlows) ? state.circuitFlows : [];

    const activeIdeas = cands.filter((c) => {
      if (!c || !c.id) return false;
      const st = String(c.oppStatus || c.status || "").trim().toLowerCase();
      return st !== "killed" && c.reviewStatus !== "dismissed";
    });
    const activeCandMap = new Map(activeIdeas.map((c) => [String(c.id), c]));
    const activeIdeaTotal = activeIdeas.length;

    const DEMAND_ROLES = new Set(["Buyer", "Customer", "Client", "Integrator"]);
    const SUPPLY_CHANNEL_ROLES = new Set([
      "Supplier", "Vendor", "Seller", "Distributor", "Supply Chain Manager",
      "Manufacturer", "Service Provider", "Integrator", "Partner", "Financial Provider"
    ]);
    const DEMAND_STAGES = new Set(["distribution", "pilot", "discovery"]);
    const SUPPLY_STAGES = new Set(["sourcing", "prototype", "build", "fulfillment", "finance", "support"]);

    const agencies = [];
    const dualSidedEntities = [];

    for (const ent of entities) {
      if (!ent || !ent.id) continue;
      const eid = String(ent.id);
      const role = String(ent.role || "Supplier");
      const rg = eng && typeof eng.classifyEntityRoleGroup === "function"
        ? eng.classifyEntityRoleGroup(role)
        : (DEMAND_ROLES.has(role) ? "demand" : (role === "Financial Provider" ? "finance" : "supply"));

      const ideaSlots = new Map();
      const ensureIdeaSlot = (iid) => {
        if (!ideaSlots.has(iid)) {
          ideaSlots.set(iid, { stages: new Set(), slots: 0, unitCostSum: 0, hasExplicitCost: false });
        }
        return ideaSlots.get(iid);
      };

      const demandStagesHit = new Set();
      const supplyStagesHit = new Set();

      for (const sa of stageAssignments) {
        if (!sa || sa.assigneeType !== "entity" || String(sa.assigneeId) !== eid) continue;
        const iid = String(sa.ideaId || "");
        if (!activeCandMap.has(iid)) continue;
        const st = String(sa.status || "planned").toLowerCase();
        if (st === "salvaged" || st === "replaced") continue;
        const nst = normalizeStageKey(sa.stage, "build");
        const entry = ensureIdeaSlot(iid);
        entry.stages.add(nst);
        entry.slots += 1;
        const ce = Number(sa.costEstimate || 0);
        if (ce > 0) {
          entry.unitCostSum += ce;
          entry.hasExplicitCost = true;
        }
        if (DEMAND_STAGES.has(nst)) demandStagesHit.add(nst);
        if (SUPPLY_STAGES.has(nst)) supplyStagesHit.add(nst);
      }

      for (const cf of circuitFlows) {
        if (!cf) continue;
        const iid = String(cf.ideaId || "");
        if (!activeCandMap.has(iid)) continue;
        const matchesFrom = cf.fromNodeType === "entity" && String(cf.fromNodeId) === eid;
        const matchesTo = cf.toNodeType === "entity" && String(cf.toNodeId) === eid;
        if (!matchesFrom && !matchesTo) continue;
        const nst = normalizeStageKey(cf.stage, "build");
        const entry = ensureIdeaSlot(iid);
        entry.stages.add(nst);
        if (entry.slots === 0) entry.slots = 1;
        const uv = Number(cf.unitValueUsd || 0);
        if (!entry.hasExplicitCost && uv > 0) {
          entry.unitCostSum += uv;
          entry.hasExplicitCost = true;
        }
      }

      for (const iid of ent.linkedIdeaIds || []) {
        if (!activeCandMap.has(String(iid))) continue;
        const entry = ensureIdeaSlot(String(iid));
        if (entry.slots === 0) entry.slots = 1;
        if (!entry.stages.size) entry.stages.add(rg === "demand" ? "distribution" : "sourcing");
      }

      const activeIdeaCount = ideaSlots.size;
      const totalStageSlots = Array.from(ideaSlots.values()).reduce((acc, s) => acc + s.slots, 0);

      if (activeIdeaCount > 0) {
        const capPrice = (ent.capabilities || []).reduce((mx, c) => Math.max(mx, Number(c?.unitPrice || 0)), 0);
        const fallbackUnit = capPrice || Number(ent.minUnitPrice || 0);
        let projectedMonthlySpendUsd = 0;
        const sharedIdeaBreakdown = [];
        for (const [iid, info] of ideaSlots.entries()) {
          const cand = activeCandMap.get(iid);
          const unitsMo = Math.max(1, Number(cand?.econ?.targetMonthlyUnits || 0));
          const perUnit = info.hasExplicitCost ? info.unitCostSum : fallbackUnit;
          const monthlySpend = Math.round(perUnit * unitsMo * 100) / 100;
          projectedMonthlySpendUsd += monthlySpend;
          sharedIdeaBreakdown.push({
            ideaId: iid,
            ideaTitle: cand?.name || iid,
            stages: Array.from(info.stages),
            stageSlots: info.slots,
            monthlySpendUsd: monthlySpend
          });
        }
        projectedMonthlySpendUsd = Math.round(projectedMonthlySpendUsd * 100) / 100;
        const projectedAnnualSpendUsd = Math.round(projectedMonthlySpendUsd * 12 * 100) / 100;
        const portfolioConcentrationPct = activeIdeaTotal > 0
          ? Math.round((activeIdeaCount / activeIdeaTotal) * 1000) / 10
          : 0;
        const moqPoolingEligible = activeIdeaCount >= 2;
        const playbookParts = [];
        const fmtAnnual = _fmtCurr(ctx, projectedAnnualSpendUsd);
        if (moqPoolingEligible) {
          playbookParts.push(`Pool MOQ & volume rebates across ${activeIdeaCount} active ideas (${totalStageSlots} slots, ${fmtAnnual}/yr).`);
        } else {
          playbookParts.push(`Single-idea exposure (${fmtAnnual}/yr); pre-qualify backup peer before scaling.`);
        }
        if (portfolioConcentrationPct >= 50) {
          playbookParts.push(`Concentration alert (${portfolioConcentrationPct}% of portfolio): add swap backup.`);
        }
        agencies.push({
          entityId: eid,
          name: ent.name || eid,
          role,
          roleGroup: rg,
          activeIdeaCount,
          totalStageSlots,
          projectedMonthlySpendUsd,
          projectedAnnualSpendUsd,
          portfolioConcentrationPct,
          moqPoolingEligible,
          negotiationPlaybook: playbookParts.join(" "),
          sharedIdeaBreakdown
        });
      }

      const hasProvides = (ent.capabilities || []).length > 0;
      const hasNeeds = (ent.needs || []).length > 0;
      const isDemandActor = hasNeeds || DEMAND_ROLES.has(role) || demandStagesHit.size > 0;
      const isSupplyActor = hasProvides || SUPPLY_CHANNEL_ROLES.has(role) || supplyStagesHit.size > 0;
      if ((hasProvides && hasNeeds) || (isDemandActor && isSupplyActor)) {
        const supplyRoles = hasProvides ? [role, ...(ent.capabilities || []).slice(0, 2).map((c) => c.name)] : [role];
        const demandRoles = hasNeeds ? (ent.needs || []).slice(0, 2).map((n) => n.name) : [role];
        dualSidedEntities.push({
          entityId: eid,
          name: ent.name || eid,
          role,
          supplyRoles,
          demandRoles,
          supplyIdeaIds: Array.from(ideaSlots.keys()),
          demandIdeaIds: Array.from(ideaSlots.keys()),
          warmBridgeRecommendation: `Dual-sided partner (${ent.name || eid}): leverage existing supply trust for warm cross-sell / pilot referral.`
        });
      }
    }

    agencies.sort((a, b) =>
      (b.projectedAnnualSpendUsd - a.projectedAnnualSpendUsd) ||
      (b.activeIdeaCount - a.activeIdeaCount) ||
      String(a.name).localeCompare(String(b.name))
    );
    dualSidedEntities.sort((a, b) => String(a.name).localeCompare(String(b.name)));

    return {
      agencyCount: agencies.length,
      dualSidedCount: dualSidedEntities.length,
      moqPoolCount: agencies.filter((a) => a.moqPoolingEligible).length,
      highConcentrationCount: agencies.filter((a) => a.portfolioConcentrationPct >= 50).length,
      agencies,
      dualSidedEntities
    };
  }

  function resolvePortfolioLeverage(ctx, graph) {
    const rev = _revKey(ctx);
    if (localState.portfolioLeverageOverride && localState.portfolioLeverageOverride.rev === rev) {
      return localState.portfolioLeverageOverride.data;
    }
    const rawFromGraph = graph?.portfolioLeverageSummary || ctx?.resourceGraph?.portfolioLeverageSummary;
    if (rawFromGraph) {
      const norm = _normalizePortfolioLeverageSummary(rawFromGraph);
      if (norm) return norm;
    }
    return computeClientFallbackPortfolioLeverage(ctx, graph);
  }

  function resolveReverseBlueprints(ctx, graph) {
    const rev = _revKey(ctx);
    if (localState.reverseBlueprintsOverride && localState.reverseBlueprintsOverride.rev === rev) {
      return localState.reverseBlueprintsOverride.list;
    }
    if (Array.isArray(graph?.reverseCircuits)) return graph.reverseCircuits;
    if (Array.isArray(ctx?.resourceGraph?.reverseCircuits)) return ctx.resourceGraph.reverseCircuits;

    const eng = getEngine();
    if (eng && typeof eng.synthesizeReverseCircuitsPure === "function") {
      const state = ctx?.state || {};
      const synthCtx = {
        candidates: Array.isArray(state.candidates) ? state.candidates : [],
        entities: Array.isArray(state.entities) && state.entities.length ? state.entities : (Array.isArray(graph?.entities) ? graph.entities : []),
        resources: Array.isArray(state.resources) && state.resources.length ? state.resources : (Array.isArray(graph?.resources) ? graph.resources : []),
        stageAssignments: Array.isArray(state.stageAssignments) && state.stageAssignments.length ? state.stageAssignments : (Array.isArray(graph?.stageAssignments) ? graph.stageAssignments : []),
        circuitFlows: Array.isArray(state.circuitFlows) ? state.circuitFlows : [],
        entityCapabilities: Array.isArray(state.entityCapabilities) ? state.entityCapabilities : [],
        meta: ctx?.meta
      };
      try {
        return eng.synthesizeReverseCircuitsPure(synthCtx, { limit: 12 }, ctx?.meta || null) || [];
      } catch (_) {
        return [];
      }
    }
    return [];
  }

  const MISSING_HOP_HUMAN_LABELS = {
    NO_SUPPLY_NODE: "Supply Node",
    NO_CORE_BUILD: "Core Build",
    NO_FINANCE_CHANNEL: "Finance / Channel"
  };

  function _formatMissingHopText(hop) {
    if (!hop) return "";
    if (typeof hop === "string") return MISSING_HOP_HUMAN_LABELS[hop] || hop.replace(/_/g, " ").toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
    const code = String(hop.code || "").trim();
    const label = MISSING_HOP_HUMAN_LABELS[code] || (code ? code.replace(/_/g, " ").toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase()) : "");
    const msg = String(hop.message || "").trim();
    if (label && msg) return `${label}: ${msg}`;
    return msg || label;
  }

  function renderReverseCircuitsPanel(ctx, graph) {
    const blueprints = resolveReverseBlueprints(ctx, graph);
    const hasSynthCb = Boolean(ctx && typeof ctx.synthesizeReverseCircuits === "function");

    return `
      <section class="panel res-radar-section res-reverse-circuits-panel" id="resReverseCircuitsPanel">
        <div class="res-radar-head res-panel-head-row">
          <div>
            <h3>${_ico("sparkles", 15)} Reverse-Circuit Blueprints (${blueprints.length})</h3>
            <span class="mono-dim">Surplus participant capabilities, bench assets &amp; sub-ideas matched to documented buyer needs</span>
          </div>
          ${hasSynthCb ? `
            <button type="button" class="btn btn-xs btn-ghost mono" id="resRefreshBlueprintsBtn" ${localState.reverseSynthesizing ? "disabled" : ""}>
              ${_ico("refresh", 12)} ${localState.reverseSynthesizing ? "Synthesizing…" : "Re-Synthesize"}
            </button>
          ` : ""}
        </div>

        ${blueprints.length ? `
          <div class="res-bp-grid">
            ${blueprints.map((bp) => {
              const bpId = String(bp.blueprintId || "");
              const prePct = Math.max(0, Math.min(100, Number(bp.preWiredPct || 0)));
              const trust = Number(bp.trustScore || 0);
              const capex = Number(bp.estimatedCapexUsd || 0);
              const providers = Array.isArray(bp.matchedProviderUnits) ? bp.matchedProviderUnits : [];
              const bench = Array.isArray(bp.matchedBenchAssets) ? bp.matchedBenchAssets : [];
              const subIdeas = Array.isArray(bp.matchedSubIdeas) ? bp.matchedSubIdeas : [];
              const channels = Array.isArray(bp.matchedChannelUnits) ? bp.matchedChannelUnits : [];
              const buyers = Array.isArray(bp.matchedBuyerUnits) ? bp.matchedBuyerUnits : [];
              const missingHops = Array.isArray(bp.missingHops) ? bp.missingHops : [];
              const hasMissing = missingHops.length > 0;
              const isBusy = localState.materializingBpId === bpId;

              return `
                <article class="res-bp-card" data-bp-id="${_esc(ctx, bpId)}">
                  <div class="res-bp-head">
                    <div>
                      <div class="res-bp-title">${_esc(ctx, bp.proposedTitle || bpId)}</div>
                      <div class="res-pill-wrap">
                        <span class="mono-tag res-bp-prewired-pill">${prePct}% Pre-Wired</span>
                        <span class="mono-tag tag-cyan">Trust ${trust.toFixed(0)}</span>
                        <span class="mono-tag">Est. CapEx ${_esc(ctx, _fmtCurr(ctx, capex))}</span>
                      </div>
                    </div>
                    <div class="res-bp-meter-wrap" aria-label="Pre-wired readiness ${prePct}%">
                      <div class="res-bp-meter">
                        <div class="res-bp-meter-fill" style="width:${prePct}%"></div>
                      </div>
                    </div>
                  </div>

                  <div class="res-pill-wrap res-bp-matches">
                    ${providers.map((p) => `<span class="tag tag-cyan mono" title="Provider capability">${_ico("users", 11)} ${_esc(ctx, p.name)}: ${_esc(ctx, p.capabilityName || p.role || "Provider")}</span>`).join("")}
                    ${bench.map((b) => `<span class="tag res-salvage-pill mono" title="Bench asset">${_ico("box", 11)} Bench: ${_esc(ctx, b.name)}</span>`).join("")}
                    ${subIdeas.map((s) => `<span class="tag tag-violet mono" title="Internal sub-idea">${_ico("lightbulb", 11)} Sub-Idea: ${_esc(ctx, s.outputCapability || s.name)}</span>`).join("")}
                    ${channels.map((ch) => `<span class="tag mono" title="Channel / Finance agency">${_ico("building", 11)} ${_esc(ctx, ch.name)} (${_esc(ctx, ch.role || ch.stage || "Channel")})</span>`).join("")}
                    ${buyers.map((bu) => `<span class="tag tag-amber mono" title="Buyer need">${_ico("target", 11)} ${_esc(ctx, bu.name)}: ${_esc(ctx, bu.needName || "Need")}</span>`).join("")}
                  </div>

                  ${hasMissing ? `
                    <div class="res-bp-missing" role="status">
                      ${missingHops.map((h) => `<span class="mono-tag tag-amber">${_ico("alert", 11)} ${_esc(ctx, _formatMissingHopText(h))}</span>`).join("")}
                    </div>
                  ` : `<div class="res-bp-closed mono-tag tag-emerald">${_ico("check-circle", 11)} All Supply, Build &amp; Demand Hops Pre-Wired</div>`}

                  ${bp.rationale ? `<p class="res-bp-rationale">${_esc(ctx, bp.rationale)}</p>` : ""}

                  <div class="res-bp-actions">
                    <button type="button" class="btn btn-xs btn-primary mono" data-materialize-bp="${_esc(ctx, bpId)}" ${isBusy ? "disabled" : ""}>
                      ${_ico("sparkles", 12)} ${isBusy ? "Materializing…" : "Materialize Blueprint"}
                    </button>
                    <button type="button" class="btn btn-xs btn-ai mono" data-close-hops-bp="${_esc(ctx, bpId)}" ${(!hasMissing || isBusy) ? "disabled" : ""} title="${hasMissing ? "Materialize idea and enqueue Gemini job to close missing hops" : "No missing hops to close"}">
                      ${_ico("bolt", 12)} Ask Gemini to Close Missing Hops
                    </button>
                  </div>
                </article>
              `;
            }).join("")}
          </div>
        ` : `<div class="mono-dim">No pre-wired reverse-circuit blueprints synthesized yet. Add unused participant capabilities, bench assets, or buyer needs to synthesize ideas automatically.</div>`}
      </section>
    `;
  }

  function renderPortfolioLeverageStrip(ctx, graph) {
    const lev = resolvePortfolioLeverage(ctx, graph);
    const agencies = Array.isArray(lev?.agencies) ? lev.agencies : [];
    const dualSided = Array.isArray(lev?.dualSidedEntities) ? lev.dualSidedEntities : [];
    const hasFetchCb = Boolean(ctx && typeof ctx.fetchPortfolioLeverage === "function");

    return `
      <section class="panel res-radar-section res-leverage-strip" id="resPortfolioLeverageStrip">
        <div class="res-radar-head res-panel-head-row">
          <div>
            <h3>${_ico("trending-up", 15)} Portfolio Leverage &amp; Dual-Sided Bridges</h3>
            <span class="mono-dim">Cross-idea agency spend rollup, MOQ pooling rebates, concentration alerts &amp; supply/demand bridges</span>
          </div>
          <div class="row-actions">
            <span class="mono-tag tag-cyan">${lev?.agencyCount ?? agencies.length} Active Agencies</span>
            <span class="mono-tag tag-emerald">${lev?.moqPoolCount ?? 0} MOQ Pooling</span>
            ${(lev?.highConcentrationCount ?? 0) > 0 ? `<span class="mono-tag tag-crimson">${lev.highConcentrationCount} High Concentration</span>` : ""}
            <span class="mono-tag res-dual-sided-pill">${lev?.dualSidedCount ?? dualSided.length} Dual-Sided</span>
            ${hasFetchCb ? `
              <button type="button" class="btn btn-xs btn-ghost mono" id="resRefreshLeverageBtn" ${localState.fetchingPortfolioLeverage ? "disabled" : ""}>
                ${_ico("refresh", 12)} Refresh
              </button>
            ` : ""}
          </div>
        </div>

        <div class="res-lev-columns">
          <div class="res-lev-col">
            <div class="subhead mono">Top Agencies &amp; Spend Leverage (${agencies.length})</div>
            ${agencies.length ? agencies.slice(0, 8).map((ag) => {
              const conc = Number(ag.portfolioConcentrationPct || 0);
              const highConc = conc >= 50;
              return `
                <div class="res-lev-card" data-lev-entity="${_esc(ctx, ag.entityId)}">
                  <div class="res-lev-card-head">
                    <div>
                      <button type="button" class="res-lev-name-btn" data-select-unit="entity:${_esc(ctx, ag.entityId)}"><strong>${_esc(ctx, ag.name)}</strong></button>
                      <span class="tag ${roleGroupTone(ag.roleGroup)} mono">${_esc(ctx, ag.role || ag.roleGroup)}</span>
                    </div>
                    <div class="res-pill-wrap">
                      <span class="mono-tag">${ag.activeIdeaCount} idea(s) · ${ag.totalStageSlots} slot(s)</span>
                      <span class="mono-tag tag-cyan">${_esc(ctx, _fmtCurr(ctx, ag.projectedAnnualSpendUsd))}/yr</span>
                      <span class="mono-tag ${highConc ? "tag-crimson" : "tag-amber"}" title="Share of active ideas relying on this agency">${highConc ? _ico("alert", 11) + " " : ""}${conc}% concentration</span>
                      ${ag.moqPoolingEligible ? `<span class="mono-tag tag-emerald">${_ico("layers", 11)} MOQ Pooling</span>` : ""}
                    </div>
                  </div>
                  ${ag.negotiationPlaybook ? `<div class="mono-dim res-lev-playbook">${_esc(ctx, ag.negotiationPlaybook)}</div>` : ""}
                </div>
              `;
            }).join("") : `<div class="mono-dim">Assign agencies to active ideas to compute cross-idea spend &amp; MOQ pooling leverage.</div>`}
          </div>

          <div class="res-lev-col">
            <div class="subhead mono">Dual-Sided Entities &amp; Warm Bridges (${dualSided.length})</div>
            ${dualSided.length ? dualSided.slice(0, 8).map((ds) => `
              <div class="res-lev-card res-dual-card" data-dual-entity="${_esc(ctx, ds.entityId)}">
                <div class="res-lev-card-head">
                  <div>
                    <button type="button" class="res-lev-name-btn" data-select-unit="entity:${_esc(ctx, ds.entityId)}"><strong>${_esc(ctx, ds.name)}</strong></button>
                    <span class="mono-tag res-dual-sided-pill">${_ico("swap", 11)} Dual-Sided Bridge</span>
                  </div>
                  <span class="tag mono">${_esc(ctx, ds.role || "Partner")}</span>
                </div>
                <div class="res-pill-wrap">
                  ${(ds.supplyRoles || []).slice(0, 2).map((r) => `<span class="tag tag-cyan mono">Supply: ${_esc(ctx, r)}</span>`).join("")}
                  ${(ds.demandRoles || []).slice(0, 2).map((r) => `<span class="tag tag-amber mono">Demand: ${_esc(ctx, r)}</span>`).join("")}
                </div>
                ${ds.warmBridgeRecommendation ? `<div class="mono-dim res-lev-playbook">${_esc(ctx, ds.warmBridgeRecommendation)}</div>` : ""}
              </div>
            `).join("") : `<div class="mono-dim">No dual-sided supply + demand entities detected yet.</div>`}
          </div>
        </div>
      </section>
    `;
  }

  function renderRadarView(ctx, graph) {
    const corrs = graph.correlations || {};
    const capMatches = corrs.reusableCapabilityMatches || [];
    const buyerMatches = corrs.buyerNeedMatches || [];
    const sdMatches = corrs.supplyDemandMatches || [];
    const coOcc = corrs.coOccurrencePairs || [];
    const anchors = corrs.multiStageAnchors || [];
    const semEq = corrs.semanticEquivalenceCandidates || [];

    return `
      ${renderReverseCircuitsPanel(ctx, graph)}
      ${renderPortfolioLeverageStrip(ctx, graph)}
      <div class="res-radar-grid">
        <section class="panel res-radar-section">
          <div class="res-radar-head">
            <h3>${_ico("radar", 15)} Reusable Capability Matches (${capMatches.length})</h3>
            <span class="mono-dim">Untapped capabilities on existing participants that fit other ideas</span>
          </div>
          ${capMatches.length ? capMatches.slice(0, 12).map((m) => `
            <div class="res-radar-row">
              <div>
                <strong>${_esc(ctx, m.entityName)}</strong> <span class="tag tag-cyan mono">${_esc(ctx, m.capabilityName)}</span>
                <div class="mono-dim">Matches <strong>${_esc(ctx, m.targetIdeaTitle)}</strong> · ${_esc(ctx, m.reason || "")}</div>
              </div>
              <button type="button" class="btn btn-xs btn-primary mono" data-res-quick-reuse="${_esc(ctx, `entity:${m.entityId}|${m.targetIdeaId}|${m.capabilityId || ""}|${m.capabilityName || ""}`)}">Pick Up &amp; Reuse</button>
            </div>
          `).join("") : `<div class="mono-dim">Add capabilities to participants to uncover cross-idea reuse matches.</div>`}
        </section>

        <section class="panel res-radar-section">
          <div class="res-radar-head">
            <h3>${_ico("target", 15)} Buyer &amp; Client Need Matches (${buyerMatches.length})</h3>
            <span class="mono-dim">Documented buyer/client needs satisfied by unlinked ideas</span>
          </div>
          ${buyerMatches.length ? buyerMatches.slice(0, 12).map((m) => `
            <div class="res-radar-row">
              <div>
                <strong>${_esc(ctx, m.entityName)}</strong> <span class="tag tag-amber mono">Needs: ${_esc(ctx, m.needName)}</span>
                <div class="mono-dim">Candidate fit: <strong>${_esc(ctx, m.targetIdeaTitle)}</strong> · ${_esc(ctx, m.reason || "")}</div>
              </div>
              <button type="button" class="btn btn-xs btn-primary mono" data-res-quick-reuse="${_esc(ctx, `entity:${m.entityId}|${m.targetIdeaId}|${m.needId || ""}|${m.needName || ""}`)}">Link Buyer</button>
            </div>
          `).join("") : `<div class="mono-dim">Add exhaustive needs to buyers/customers to auto-match against your idea portfolio.</div>`}
        </section>

        <section class="panel res-radar-section">
          <div class="res-radar-head">
            <h3>${_ico("swap", 15)} Supply &harr; Demand Matches (${sdMatches.length})</h3>
            <span class="mono-dim">Direct capability-to-need bridges across your participants</span>
          </div>
          ${sdMatches.length ? sdMatches.slice(0, 10).map((m) => `
            <div class="res-radar-row">
              <div>
                <strong>${_esc(ctx, m.providerName)}</strong> <span class="mono-dim">provides</span> <span class="tag tag-cyan mono">${_esc(ctx, m.capabilityName)}</span>
                <span class="mono-dim">&rarr;</span> <strong>${_esc(ctx, m.buyerName)}</strong> <span class="tag tag-amber mono">${_esc(ctx, m.needName)}</span>
              </div>
              <button type="button" class="btn btn-xs btn-ghost mono" data-select-unit="entity:${_esc(ctx, m.providerId)}">Inspect</button>
            </div>
          `).join("") : `<div class="mono-dim">No direct provider-capability to buyer-need overlaps detected yet.</div>`}
        </section>

        <section class="panel res-radar-section">
          <div class="res-radar-head">
            <h3>${_ico("layers", 15)} Multi-Stage Anchors (${anchors.length}) &amp; Co-Occurrence (${coOcc.length})</h3>
            <span class="mono-dim">Units repeating across stages inside the same idea or co-occurring across ideas</span>
          </div>
          ${anchors.slice(0, 6).map((a) => `
            <div class="res-radar-row">
              <div>
                <strong>${_esc(ctx, a.unitName)}</strong> in <strong>${_esc(ctx, a.ideaTitle)}</strong>
                <div class="mono-dim">Repeats ${a.repeatCount}x: ${(a.stages || []).map((s) => STAGE_LABELS[normalizeStageKey(s)] || s).join(" -> ")}</div>
              </div>
              <button type="button" class="btn btn-xs btn-ghost mono" data-select-unit="${_esc(ctx, a.unitKey)}">Inspect</button>
            </div>
          `).join("")}
          ${coOcc.slice(0, 6).map((p) => `
            <div class="res-radar-row">
              <div>
                <strong>${_esc(ctx, p.unitAName)}</strong> + <strong>${_esc(ctx, p.unitBName)}</strong>
                <div class="mono-dim">Co-occur in ${p.sharedIdeaCount} shared idea(s) (Jaccard ${p.jaccard})</div>
              </div>
              <button type="button" class="btn btn-xs btn-ghost mono" data-select-unit="${_esc(ctx, p.unitAKey)}">Inspect</button>
            </div>
          `).join("")}
          ${semEq.length ? `<div class="mono-dim res-sem-note">Local Gemma also flagged ${semEq.length} semantic equivalence candidate(s).</div>` : ""}
          ${(!anchors.length && !coOcc.length) ? `<div class="mono-dim">Assign participants across multiple idea stages to surface anchors &amp; co-occurrence bundles.</div>` : ""}
        </section>
      </div>
    `;
  }

  function _fallbackSimulateShock(unitType, unitId, ctx, graph) {
    const state = ctx?.state || {};
    const cands = Array.isArray(state.candidates) ? state.candidates : [];
    const entities = Array.isArray(state.entities) ? state.entities : (graph?.entities || []);
    const resources = Array.isArray(state.resources) ? state.resources : (graph?.resources || []);
    const eqClasses = Array.isArray(state.equivalenceClasses) ? state.equivalenceClasses : (graph?.equivalenceClasses || []);
    const stageAssignments = Array.isArray(state.stageAssignments) ? state.stageAssignments : (graph?.stageAssignments || []);
    const circuitFlows = Array.isArray(state.circuitFlows) ? state.circuitFlows : [];
    const candMap = new Map(cands.map((c) => [c.id, c]));
    const eqMap = new Map(eqClasses.map((ec) => [ec.id, ec]));
    const entMap = new Map(entities.map((e) => [e.id, e]));
    const resMap = new Map(resources.map((r) => [r.id, r]));
    const unitObj = unitType === "entity" ? entMap.get(unitId) : (unitType === "resource" ? resMap.get(unitId) : candMap.get(unitId));
    const directIds = new Set();
    const affectedSlots = [];
    const failoverPlan = [];
    if (unitType === "idea" && candMap.has(unitId)) directIds.add(unitId);
    for (const sa of stageAssignments) {
      if (!sa || sa.status === "salvaged" || sa.status === "replaced") continue;
      if (sa.assigneeType === unitType && sa.assigneeId === unitId) {
        directIds.add(sa.ideaId);
        const ec = sa.equivalenceClassId ? eqMap.get(sa.equivalenceClassId) : null;
        const backup = (ec?.members || []).find((m) => `${m.memberType}:${m.memberId}` !== `${unitType}:${unitId}`);
        const bEnt = backup?.memberType === "entity" ? entMap.get(backup.memberId) : null;
        const bRes = backup?.memberType === "resource" ? resMap.get(backup.memberId) : null;
        const bIdea = backup?.memberType === "idea" ? candMap.get(backup.memberId) : null;
        const backupName = bEnt?.name || bRes?.name || bIdea?.name || backup?.memberId || "";
        const slot = {
          assignmentId: sa.id,
          ideaId: sa.ideaId,
          stage: sa.stage || "build",
          poolId: sa.equivalenceClassId || "",
          beforeVerdict: "ACTIVE",
          afterVerdict: backup ? "MITIGATED" : "OPEN_NO_SUPPLY",
          failoverAvailable: Boolean(backup),
          recommendedBackupType: backup?.memberType || "",
          recommendedBackupId: backup?.memberId || "",
          recommendedBackupName: backupName,
          failoverCostDeltaUsd: 0,
          failoverLeadDaysDelta: 0
        };
        affectedSlots.push(slot);
        if (backup) {
          failoverPlan.push({
            assignmentId: sa.id,
            ideaId: sa.ideaId,
            stage: sa.stage || "build",
            poolId: sa.equivalenceClassId || "",
            oldAssigneeType: unitType,
            oldAssigneeId: unitId,
            newAssigneeType: backup.memberType,
            newAssigneeId: backup.memberId,
            newAssigneeName: backupName,
            failoverCostDeltaUsd: 0,
            failoverLeadDaysDelta: 0
          });
        }
      }
    }
    for (const cf of circuitFlows) {
      if ((cf.fromNodeType === unitType && cf.fromNodeId === unitId) || (cf.toNodeType === unitType && cf.toNodeId === unitId)) {
        if (cf.ideaId) directIds.add(cf.ideaId);
      }
    }
    const activeCands = cands.filter((c) => String(c.oppStatus || "").toLowerCase() !== "killed" && c.reviewStatus !== "dismissed");
    const affectedIdeas = [];
    let unmitRev = 0;
    let mitRev = 0;
    for (const iid of Array.from(directIds).sort()) {
      const c = candMap.get(iid);
      if (!c || String(c.oppStatus || "").toLowerCase() === "killed") continue;
      const rev = Math.max(0, Number(c.econ?.sellPrice || 0) * Number(c.econ?.targetMonthlyUnits || 0));
      const hasBackup = affectedSlots.some((s) => s.ideaId === iid && s.failoverAvailable);
      unmitRev += rev;
      if (!hasBackup) mitRev += rev;
      affectedIdeas.push({
        ideaId: iid,
        ideaTitle: c.name || iid,
        isDirectHit: true,
        hopDepth: 0,
        beforeVerdict: "ACTIVE",
        afterVerdict: hasBackup ? "MITIGATED" : "OPEN_NO_SUPPLY",
        mitigationStatus: hasBackup ? "mitigated" : "tripped",
        unmitigatedRevenueAtRiskUsd: Math.round(rev),
        mitigatedRevenueAtRiskUsd: hasBackup ? 0 : Math.round(rev)
      });
    }
    const score = activeCands.length ? Math.min(100, Math.round((affectedIdeas.length / activeCands.length) * 55 + (mitRev > 0 ? 35 : 0))) : 0;
    return {
      ok: true,
      target: { nodeType: unitType, nodeId: unitId, nodeName: unitObj?.name || unitId, nodeKey: `${unitType}:${unitId}` },
      shockType: "offline",
      magnitude: 0,
      autoFailover: true,
      blastRadiusScore: score,
      affectedIdeaIds: affectedIdeas.map((a) => a.ideaId),
      affectedNodeKeys: [`${unitType}:${unitId}`, ...affectedIdeas.map((a) => `idea:${a.ideaId}`)],
      monthlyRevenueAtRiskUsd: Math.round(mitRev),
      unmitigatedMonthlyRevenueAtRiskUsd: Math.round(unmitRev),
      mitigatedMonthlyRevenueAtRiskUsd: Math.round(mitRev),
      monthlyMarginDeltaUsd: 0,
      affectedIdeas,
      affectedSlots,
      failoverPlan
    };
  }

  function renderUnitDossier(ctx, graph) {
    if (!localState.selectedUnitKey) return "";
    const unit = (graph.units || []).find((u) => u.unitKey === localState.selectedUnitKey);
    if (!unit) return "";

    const corrs = graph.correlations || {};
    const unitCapMatches = unit.unitType === "entity"
      ? (corrs.reusableCapabilityMatches || []).filter((m) => m.entityId === unit.id)
      : [];
    const unitNeedMatches = unit.unitType === "entity"
      ? (corrs.buyerNeedMatches || []).filter((m) => m.entityId === unit.id)
      : [];
    const poolById = new Map(((corrs.equivalenceSwapPools || []).map((p) => [p.id, p])));
    const candNameMap = new Map(((ctx?.state?.candidates) || []).map((c) => [c.id, c.name || c.id]));

    const salvagedFromIds = Array.isArray(unit.salvagedFromIdeaIds) && unit.salvagedFromIdeaIds.length
      ? unit.salvagedFromIdeaIds
      : (unit.tags || [])
          .filter((t) => String(t || "").toLowerCase().startsWith("salvaged_from:"))
          .map((t) => String(t).slice("salvaged_from:".length))
          .filter(Boolean);

    const levSummary = resolvePortfolioLeverage(ctx, graph);
    const portfolioLeverage = unit.portfolioLeverage || (unit.unitType === "entity"
      ? (levSummary?.agencies || []).find((a) => a.entityId === unit.id) || null
      : null);
    const dualSidedBridge = unit.dualSidedBridge || (unit.unitType === "entity"
      ? (levSummary?.dualSidedEntities || []).find((d) => d.entityId === unit.id) || null
      : null);

    const revNow = _revKey(ctx);
    const activeBlast = localState.blastResultByUnitKey &&
      localState.blastResultByUnitKey.unitKey === unit.unitKey &&
      localState.blastResultByUnitKey.rev === revNow
      ? localState.blastResultByUnitKey.sim
      : null;

    return `
      <div class="res-dossier-backdrop" id="resDrilldownBackdrop" aria-hidden="true"></div>
      <aside class="panel res-dossier-panel" id="resDrilldownPanel" aria-label="Standalone Resource Unit Dossier">
        <div class="res-dossier-head">
          <div>
            <div class="eyebrow mono">${unit.unitType === "idea" ? "Composable Sub-Idea Unit" : (unit.unitType === "entity" ? "Standalone Participant Unit" : "Standalone Resource Asset")} · ${_esc(ctx, unit.resourceDomain)}</div>
            <h2>${_esc(ctx, unit.name)}</h2>
            <div class="res-pill-wrap">
              <span class="tag ${unitToneClass(unit)} mono">${_esc(ctx, unitRoleText(unit))}</span>
              <span class="tag ${depBadgeTone(unit.ideaCount)} mono">${unit.ideaCount} idea(s) · ${unit.totalStageUsages} stage slot(s)</span>
              ${unit.multiStageIdeaCount > 0 ? `<span class="tag tag-violet mono">Multi-Stage Repeat</span>` : ""}
              ${dualSidedBridge ? `<span class="mono-tag res-dual-sided-pill">${_ico("swap", 11)} Dual-Sided Bridge</span>` : ""}
              ${salvagedFromIds.map((sid) => `<a href="#/ideas/${encodeURIComponent(sid)}" class="mono-tag res-salvage-pill" title="Salvaged provenance">${_ico("recycle", 11)} Salvaged from ${_esc(ctx, candNameMap.get(sid) || sid)}</a>`).join("")}
            </div>
          </div>
          <div class="row-actions">
            <button type="button" class="btn btn-xs btn-ghost mono" id="resUnitBlastRadiusBtn" data-res-blast-unit="${_esc(ctx, unit.unitKey)}" ${localState.blastLoading ? "disabled" : ""}>${_ico("bolt", 12)} ${localState.blastLoading ? "Testing…" : "Blast Radius &amp; Failover Test"}</button>
            <button type="button" class="btn btn-xs btn-primary mono" data-res-reuse="${_esc(ctx, unit.unitKey)}">Pick Up &amp; Reuse</button>
            <button type="button" class="btn btn-xs btn-ghost mono" data-res-edit-unit="${_esc(ctx, unit.unitKey)}">Edit</button>
            <button type="button" class="btn btn-xs btn-ghost mono" id="resCloseDrilldownBtn" aria-label="Close dossier">Close</button>
          </div>
        </div>

        <div id="resUnitBlastResult" class="res-blast-result" ${activeBlast ? "" : "hidden"}>
          ${activeBlast ? `
            <div class="res-blast-card">
              <div class="res-blast-head">
                <strong class="mono">${_ico("bolt", 13)} Offline Blast Radius &amp; Failover Test</strong>
                <div class="res-pill-wrap">
                  <span class="mono-tag ${Number(activeBlast.blastRadiusScore || 0) >= 50 ? "tag-crimson" : Number(activeBlast.blastRadiusScore || 0) > 0 ? "tag-amber" : "tag-emerald"}">Blast Score ${Number(activeBlast.blastRadiusScore || 0)}/100</span>
                  <span class="mono-tag tag-cyan">${(activeBlast.affectedIdeaIds || []).length} Affected Idea(s)</span>
                  <span class="mono-tag ${Number(activeBlast.monthlyRevenueAtRiskUsd || 0) > 0 ? "tag-crimson" : "tag-emerald"}">Rev at Risk ${_esc(ctx, _fmtCurr(ctx, activeBlast.monthlyRevenueAtRiskUsd || 0))}/mo</span>
                  <span class="mono-tag ${(activeBlast.failoverPlan || []).length > 0 ? "tag-emerald" : "tag-amber"}">${(activeBlast.failoverPlan || []).length} Backup Swap(s) Ready</span>
                  <button type="button" class="btn btn-xs btn-ghost mono" id="resClearBlastBtn">Clear</button>
                </div>
              </div>
              ${(activeBlast.affectedIdeas || []).length ? `
                <div class="res-blast-rows">
                  ${activeBlast.affectedIdeas.map((ai) => `
                    <div class="res-blast-row">
                      <span><strong>${_esc(ctx, ai.ideaTitle || ai.ideaId)}</strong> <span class="mono-dim">${_esc(ctx, ai.beforeVerdict)} &rarr; ${_esc(ctx, ai.afterVerdict)}</span></span>
                      <span class="mono-tag ${ai.mitigationStatus === "tripped" ? "tag-crimson" : "tag-amber"}">${_esc(ctx, ai.mitigationStatus || "mitigated")}</span>
                    </div>
                  `).join("")}
                </div>
              ` : `<div class="mono-dim">0 active ideas exposed to this unit offline.</div>`}
              ${(activeBlast.failoverPlan || []).length ? `
                <div class="mono-dim res-blast-meta">Available Failover(s): ${activeBlast.failoverPlan.map((fp) => `${_esc(ctx, fp.stage)} -> ${_esc(ctx, fp.newAssigneeName || fp.newAssigneeId)}`).join(" · ")}</div>
              ` : ""}
            </div>
          ` : ""}
        </div>

        ${unit.summary ? `<p class="res-dossier-summary">${_esc(ctx, unit.summary)}</p>` : ""}

        ${(portfolioLeverage || dualSidedBridge || salvagedFromIds.length) ? `
          <div class="res-dossier-intel-strip">
            ${portfolioLeverage ? `
              <div class="res-dossier-intel-card">
                <div class="res-dossier-intel-head">
                  <strong class="mono">${_ico("trending-up", 13)} Portfolio Volume &amp; Spend Leverage</strong>
                  <div class="res-pill-wrap">
                    <span class="mono-tag tag-cyan">${_esc(ctx, _fmtCurr(ctx, portfolioLeverage.projectedAnnualSpendUsd))}/yr</span>
                    <span class="mono-tag ${Number(portfolioLeverage.portfolioConcentrationPct || 0) >= 50 ? "tag-crimson" : "tag-amber"}">${Number(portfolioLeverage.portfolioConcentrationPct || 0)}% concentration</span>
                    ${portfolioLeverage.moqPoolingEligible ? `<span class="mono-tag tag-emerald">${_ico("layers", 11)} MOQ Pooling</span>` : ""}
                  </div>
                </div>
                ${portfolioLeverage.negotiationPlaybook ? `<div class="mono-dim">${_esc(ctx, portfolioLeverage.negotiationPlaybook)}</div>` : ""}
              </div>
            ` : ""}
            ${dualSidedBridge ? `
              <div class="res-dossier-intel-card res-dual-card">
                <div class="res-dossier-intel-head">
                  <strong class="mono">${_ico("swap", 13)} Dual-Sided Bridge Recommendation</strong>
                  <span class="mono-tag res-dual-sided-pill">Dual-Sided Bridge</span>
                </div>
                <div class="mono-dim">${_esc(ctx, dualSidedBridge.warmBridgeRecommendation || "Acts on both supply and demand sides — leverage trust for warm referral or cross-sell.")}</div>
              </div>
            ` : ""}
            ${salvagedFromIds.length ? `
              <div class="res-dossier-intel-card res-salvage-card">
                <div class="res-dossier-intel-head">
                  <strong class="mono">${_ico("recycle", 13)} Salvaged Bench Provenance</strong>
                  <div class="res-pill-wrap">
                    ${salvagedFromIds.map((sid) => `<span class="mono-tag res-salvage-pill">salvaged_from:${_esc(ctx, sid)}</span>`).join("")}
                  </div>
                </div>
                <div class="mono-dim">Recycled from retired graveyard idea(s) and available for 1-click reuse on surviving circuits.</div>
              </div>
            ` : ""}
          </div>
        ` : ""}

        <div class="res-dossier-grid">
          ${unit.unitType === "entity" ? `
            <section class="res-dossier-block">
              <h3>Exhaustive Capabilities Provided (${(unit.capabilities || []).length})</h3>
              <div class="res-atom-list">
                ${(unit.capabilities || []).length ? unit.capabilities.map((c) => `
                  <div class="res-atom-row">
                    <div>
                      <strong>${_esc(ctx, c.name)}</strong> <span class="tag tag-cyan mono">${_esc(ctx, c.category)}</span>
                      ${c.specs ? `<div class="mono-dim">${_esc(ctx, c.specs)}</div>` : ""}
                      ${c.unitPrice ? `<div class="mono-dim">${_fmtCurr(ctx, c.unitPrice)}${c.leadTimeDays ? ` · ${c.leadTimeDays}d lead` : ""}</div>` : ""}
                    </div>
                    <button type="button" class="btn btn-xs btn-ghost mono" data-res-del-cap="${_esc(ctx, `${unit.id}|${c.id}`)}" title="Remove capability">&times;</button>
                  </div>
                `).join("") : `<div class="mono-dim">No capabilities recorded yet.</div>`}
              </div>

              <h3>Exhaustive Needs Required (${(unit.needs || []).length})</h3>
              <div class="res-atom-list">
                ${(unit.needs || []).length ? unit.needs.map((n) => `
                  <div class="res-atom-row">
                    <div>
                      <strong>${_esc(ctx, n.name)}</strong> <span class="tag tag-amber mono">${_esc(ctx, n.category)}</span>
                      ${n.specs ? `<div class="mono-dim">${_esc(ctx, n.specs)}</div>` : ""}
                    </div>
                    <button type="button" class="btn btn-xs btn-ghost mono" data-res-del-cap="${_esc(ctx, `${unit.id}|${n.id}`)}" title="Remove need">&times;</button>
                  </div>
                `).join("") : `<div class="mono-dim">No needs recorded yet.</div>`}
              </div>

              <form class="res-inline-cap-form" id="resInlineCapForm" data-entity-id="${_esc(ctx, unit.id)}">
                <div class="mono-dim">Quick-Add Capability or Need</div>
                <div class="res-inline-cap-row">
                  <select id="resInlineCapDir">
                    <option value="provides">Provides (Capability)</option>
                    <option value="needs">Needs (Requirement)</option>
                  </select>
                  <input type="text" id="resInlineCapName" required placeholder="e.g., Type-III Anodizing or SOC2 Audit Evidence" />
                  <input type="text" id="resInlineCapCat" placeholder="Category (manufacturing, compliance…)" value="general" />
                  <button type="submit" class="btn btn-xs btn-primary mono">+ Add</button>
                </div>
              </form>
            </section>
          ` : unit.unitType === "idea" ? `
            <section class="res-dossier-block">
              <h3>Composable Sub-Idea Output</h3>
              <div class="mono-dim">Output Capability: <strong>${_esc(ctx, unit.roleOrCategory || "Sub-Idea")}</strong> · Domain: ${_esc(ctx, unit.resourceDomain)}</div>
              <div class="mono-dim">Marginal Output Cost: <strong>${_fmtCurr(ctx, unit.unitCost)}</strong> / ${_esc(ctx, unit.unitLabel || "unit")}</div>
              <div style="margin-top: 8px;"><a href="#/idea/${encodeURIComponent(unit.id)}" class="btn btn-xs btn-ghost mono">Open Idea Dossier &rarr;</a></div>
            </section>
          ` : `
            <section class="res-dossier-block">
              <h3>Asset Economics &amp; Terms</h3>
              <div class="mono-dim">Unit Cost: <strong>${_fmtCurr(ctx, unit.unitCost)}</strong> / ${_esc(ctx, unit.unitLabel || "unit")}</div>
              <div class="mono-dim">Status: ${_esc(ctx, unit.status || "Active")} · Domain: ${_esc(ctx, unit.resourceDomain)}</div>
              ${(unit.providedByEntities || []).length ? `
                <h3>Provided By Participants</h3>
                <div class="res-pill-wrap">
                  ${unit.providedByEntities.map((pe) => `<button type="button" class="tag tag-cyan mono" data-select-unit="entity:${_esc(ctx, pe.id)}">${_esc(ctx, pe.name)} (${_esc(ctx, pe.role)})</button>`).join("")}
                </div>
              ` : ""}
            </section>
          `}

          <section class="res-dossier-block">
            <h3>Associated Ideas &amp; Multi-Stage Timeline (${(unit.associatedIdeas || []).length})</h3>
            ${(unit.associatedIdeas || []).length ? unit.associatedIdeas.map((ai) => `
              <div class="res-idea-timeline-card">
                <div class="res-idea-timeline-head">
                  <a href="#/idea/${encodeURIComponent(ai.ideaId)}" class="res-idea-link"><strong>${_esc(ctx, ai.ideaTitle)}</strong></a>
                  ${ai.repeatCount >= 2 ? `<span class="tag tag-violet mono">${ai.repeatCount}x stages in same idea</span>` : ""}
                </div>
                <div class="res-stage-list">
                  ${(ai.stages || []).map((st) => {
                    const pool = st.equivalenceClassId ? poolById.get(st.equivalenceClassId) : null;
                    const canSwap = Boolean(st.assignmentId && pool && pool.memberCount >= 2);
                    return `
                      <div class="res-stage-row">
                        <span class="tag mono">S${st.sequenceStep || 1} · ${_esc(ctx, STAGE_LABELS[normalizeStageKey(st.stage)] || st.stage)}</span>
                        <span class="mono-dim">${_esc(ctx, st.roleInStage || "")}${st.costEstimate ? ` · ${_fmtCurr(ctx, st.costEstimate)}` : ""}</span>
                        ${canSwap ? `<button type="button" class="btn btn-xs btn-ghost mono" data-res-swap="${_esc(ctx, `${st.assignmentId}|${st.equivalenceClassId}|${unit.id}`)}">Swap (${pool.memberCount - 1} equiv)</button>` : ""}
                      </div>
                    `;
                  }).join("")}
                </div>
              </div>
            `).join("") : `<div class="mono-dim">Not yet assigned to an idea — ready on the bench for 1-click reuse.</div>`}

            ${(unit.equivalenceClasses || []).length ? `
              <h3>Equivalence Swap Pools</h3>
              <div class="res-pill-wrap">
                ${unit.equivalenceClasses.map((ec) => `<span class="tag ${ec.isSpof ? "tag-crimson" : "tag-emerald"} mono">${_esc(ctx, ec.name)} (${ec.memberCount} member${ec.memberCount === 1 ? "" : "s"})</span>`).join("")}
              </div>
            ` : ""}

            ${(unitCapMatches.length || unitNeedMatches.length) ? `
              <h3>Encoded Reuse Correlations</h3>
              ${unitCapMatches.slice(0, 4).map((m) => `
                <div class="res-radar-row">
                  <span class="mono-dim"><strong>${_esc(ctx, m.capabilityName)}</strong> &rarr; ${_esc(ctx, m.targetIdeaTitle)}</span>
                  <button type="button" class="btn btn-xs btn-primary mono" data-res-quick-reuse="${_esc(ctx, `entity:${unit.id}|${m.targetIdeaId}|${m.capabilityId || ""}|${m.capabilityName || ""}`)}">Reuse</button>
                </div>
              `).join("")}
              ${unitNeedMatches.slice(0, 4).map((m) => `
                <div class="res-radar-row">
                  <span class="mono-dim">Needs <strong>${_esc(ctx, m.needName)}</strong> &rarr; ${_esc(ctx, m.targetIdeaTitle)}</span>
                  <button type="button" class="btn btn-xs btn-primary mono" data-res-quick-reuse="${_esc(ctx, `entity:${unit.id}|${m.targetIdeaId}|${m.needId || ""}|${m.needName || ""}`)}">Link</button>
                </div>
              `).join("")}
            ` : ""}
          </section>
        </div>
      </aside>
    `;
  }

  function renderResources(ctx, opts = {}) {
    latestCtx = ctx;
    const host = document.getElementById("resourcesRoot");
    if (!host) return;

    if (opts && opts.hubTab && ["all", "participants", "assets", "pools", "radar"].includes(opts.hubTab)) {
      localState.hubTab = opts.hubTab;
    }
    if (opts && opts.selectedUnitKey) {
      localState.selectedUnitKey = opts.selectedUnitKey;
    } else if (opts && opts.highlightResourceId && opts.highlightResourceId !== localState.lastRouteHighlightId) {
      localState.lastRouteHighlightId = opts.highlightResourceId;
      localState.selectedResourceId = opts.highlightResourceId;
      localState.selectedUnitKey = opts.highlightResourceId.includes(":")
        ? opts.highlightResourceId
        : `resource:${opts.highlightResourceId}`;
    }

    const graph = resolveGraph(ctx);
    const kpis = graph.summaryKpis || {};

    let tabBody = "";
    if (localState.hubTab === "participants") tabBody = renderParticipantsView(ctx, graph);
    else if (localState.hubTab === "assets") tabBody = renderAssetsView(ctx, graph);
    else if (localState.hubTab === "pools") tabBody = renderPoolsView(ctx, graph);
    else if (localState.hubTab === "radar") tabBody = renderRadarView(ctx, graph);
    else tabBody = renderAllUnitsView(ctx, graph);

    const tabs = [
      { id: "all", label: "All Units", count: kpis.totalUnits || 0 },
      { id: "participants", label: "Participants", count: kpis.participantsCount || 0 },
      { id: "assets", label: "Physical & Financial Assets", count: (kpis.physicalAssetsCount || 0) + (kpis.financialAssetsCount || 0) + (kpis.digitalAssetsCount || 0) },
      { id: "pools", label: "Swap Pools", count: kpis.swapPoolsCount || 0 },
      { id: "radar", label: "Reuse & Correlation Radar", count: kpis.reuseMatchesCount || 0 }
    ];

    host.innerHTML = `
      <div class="section-head">
        <div>
          <div class="eyebrow mono">First-Class Building Blocks // Participants, Assets &amp; Swap Pools</div>
          <h1 id="resourcesHeading" tabindex="-1">Resources &amp; Ecosystem Graph</h1>
        </div>
        <div class="head-actions">
          <button class="btn btn-primary mono" type="button" id="resAddEntityBtn" data-res-action="add-entity">+ Add Participant</button>
          <button class="btn btn-ghost mono" type="button" id="resAddAssetBtn" data-res-action="add-asset">+ Add Asset</button>
          <button class="btn btn-ghost mono" type="button" id="resAddPoolBtn" data-res-action="add-pool">+ New Swap Pool</button>
          <a class="btn btn-ghost mono" href="#/patterns">View in Patterns &rarr;</a>
        </div>
      </div>

      <div class="harness-strip" id="resHubKpiStrip">
        <div class="kpi-tile"><span class="kpi-lbl mono">Total Units</span><strong class="kpi-val mono">${kpis.totalUnits || 0}</strong></div>
        <div class="kpi-tile"><span class="kpi-lbl mono">Participants</span><strong class="kpi-val mono">${kpis.participantsCount || 0}</strong></div>
        <div class="kpi-tile"><span class="kpi-lbl mono">Physical / Fin Assets</span><strong class="kpi-val mono">${(kpis.physicalAssetsCount || 0) + (kpis.financialAssetsCount || 0) + (kpis.digitalAssetsCount || 0)}</strong></div>
        <div class="kpi-tile"><span class="kpi-lbl mono">Capabilities / Needs</span><strong class="kpi-val mono">${kpis.capabilitiesCount || 0} / ${kpis.needsCount || 0}</strong></div>
        <div class="kpi-tile"><span class="kpi-lbl mono">Swap Pools / SPOF</span><strong class="kpi-val mono ${kpis.spofCount ? "text-crimson" : ""}">${kpis.swapPoolsCount || 0} / ${kpis.spofCount || 0}</strong></div>
        <div class="kpi-tile"><span class="kpi-lbl mono">Shared / Reuse Hits</span><strong class="kpi-val mono">${kpis.sharedUnitsCount || 0} / ${kpis.reuseMatchesCount || 0}</strong></div>
      </div>

      <div class="res-hub-tabs" role="tablist" focusgroup="tablist nomemory" aria-label="Resources Hub Views">
        ${tabs.map((t) => `
          <button type="button" role="tab" class="res-hub-tab mono ${localState.hubTab === t.id ? "active" : ""}" aria-selected="${localState.hubTab === t.id ? "true" : "false"}" data-res-hub-tab="${t.id}">
            <span>${t.label}</span>
            <span class="tab-count mono">${t.count}</span>
          </button>
        `).join("")}
      </div>

      <div class="res-toolbar">
        <input type="search" id="resSearchInput" class="res-search-input" value="${_esc(ctx, localState.searchQuery)}" placeholder="Search units, capabilities, buyer needs, tags, or ideas…" aria-label="Search resources and participants" />
        ${localState.hubTab === "all" ? `
          <div class="res-view-toggle" role="group" aria-label="Layout Mode">
            <button type="button" class="btn btn-xs mono ${localState.viewMode === "table" ? "btn-primary" : "btn-ghost"}" data-res-viewmode="table">Table</button>
            <button type="button" class="btn btn-xs mono ${localState.viewMode === "clustered" ? "btn-primary" : "btn-ghost"}" data-res-viewmode="clustered">Clustered Cards</button>
          </div>
          ${localState.viewMode === "clustered" ? `
            <select id="resClusterCatSelect" aria-label="Cluster resources by category">
              ${CLUSTER_CATEGORIES.map((c) => `<option value="${c.id}" ${localState.clusterCategory === c.id ? "selected" : ""}>Cluster: ${c.label}</option>`).join("")}
            </select>
          ` : `
            <select id="resSortSelect" aria-label="Sort resources">
              <option value="dependent_desc" ${localState.sortBy === "dependent_desc" ? "selected" : ""}>Most Reused (Ideas)</option>
              <option value="stages_desc" ${localState.sortBy === "stages_desc" ? "selected" : ""}>Most Stage Slots</option>
              <option value="caps_desc" ${localState.sortBy === "caps_desc" ? "selected" : ""}>Most Capabilities / Needs</option>
              <option value="name_asc" ${localState.sortBy === "name_asc" ? "selected" : ""}>Name (A–Z)</option>
            </select>
          `}
        ` : ""}
        <label class="res-shared-toggle mono">
          <input type="checkbox" id="resSharedOnlyToggle" ${localState.sharedOnly ? "checked" : ""} />
          <span>Shared (&ge;2 ideas)</span>
        </label>
      </div>

      <div id="resHubBody" class="res-hub-body">
        ${tabBody}
      </div>

      ${renderUnitDossier(ctx, graph)}
    `;

    bindEvents(host, ctx, graph);

    const rev = _revKey(ctx);
    const needsLevHydrate = (localState.hubTab === "radar" || Boolean(localState.selectedUnitKey)) &&
      !graph?.portfolioLeverageSummary &&
      !ctx?.resourceGraph?.portfolioLeverageSummary &&
      (!localState.portfolioLeverageOverride || localState.portfolioLeverageOverride.rev !== rev) &&
      localState.portfolioLeverageFetchedRev !== rev &&
      typeof ctx?.fetchPortfolioLeverage === "function";
    if (needsLevHydrate) {
      localState.portfolioLeverageFetchedRev = rev;
      Promise.resolve(ctx.fetchPortfolioLeverage()).then((res) => {
        const norm = _normalizePortfolioLeverageSummary(res);
        if (norm) {
          localState.portfolioLeverageOverride = { rev, data: norm };
          if (typeof document !== "undefined" && document.getElementById("resourcesRoot")) {
            renderResources(latestCtx || ctx);
          }
        }
      }).catch(() => {});
    }
  }

  function bindEvents(host, ctx, graph) {
    host.querySelectorAll("[data-res-hub-tab]").forEach((btn) => {
      if (!(btn instanceof HTMLElement)) return;
      btn.addEventListener("click", () => {
        localState.hubTab = btn.dataset.resHubTab || "all";
        renderResources(latestCtx);
      });
    });

    host.querySelectorAll("[data-res-viewmode]").forEach((btn) => {
      if (!(btn instanceof HTMLElement)) return;
      btn.addEventListener("click", () => {
        localState.viewMode = btn.dataset.resViewmode || "table";
        renderResources(latestCtx);
      });
    });

    document.getElementById("resClusterCatSelect")?.addEventListener("change", (e) => {
      const target = /** @type {HTMLSelectElement | null} */ (e.target);
      localState.clusterCategory = target?.value || "role_group";
      renderResources(latestCtx);
    });

    document.getElementById("resSortSelect")?.addEventListener("change", (e) => {
      const target = /** @type {HTMLSelectElement | null} */ (e.target);
      localState.sortBy = target?.value || "dependent_desc";
      renderResources(latestCtx);
    });

    document.getElementById("resSharedOnlyToggle")?.addEventListener("change", (e) => {
      const target = /** @type {HTMLInputElement | null} */ (e.target);
      localState.sharedOnly = Boolean(target?.checked);
      renderResources(latestCtx);
    });

    document.getElementById("resSearchInput")?.addEventListener("input", (e) => {
      const target = /** @type {HTMLInputElement | null} */ (e.target);
      localState.searchQuery = (target?.value || "").trim().toLowerCase();
      renderResources(latestCtx);
      const inp = /** @type {HTMLInputElement | null} */ (document.getElementById("resSearchInput"));
      if (inp) {
        inp.focus();
        inp.setSelectionRange(inp.value.length, inp.value.length);
      }
    });

    host.querySelectorAll("[data-res-rolegroup]").forEach((btn) => {
      if (!(btn instanceof HTMLElement)) return;
      btn.addEventListener("click", () => {
        localState.roleGroupFilter = btn.dataset.resRolegroup || "all";
        renderResources(latestCtx);
      });
    });

    host.querySelectorAll("[data-res-domain]").forEach((btn) => {
      if (!(btn instanceof HTMLElement)) return;
      btn.addEventListener("click", () => {
        localState.domainFilter = btn.dataset.resDomain || "all";
        renderResources(latestCtx);
      });
    });

    host.querySelectorAll("[data-res-compare]").forEach((cb) => {
      if (!cb) return;
      cb.addEventListener("change", () => {
        const id = cb.dataset?.resCompare;
        if (!id) return;
        if (/** @type {HTMLInputElement} */ (cb).checked && localState.compareIds.size < 4) localState.compareIds.add(id);
        else localState.compareIds.delete(id);
        renderResources(latestCtx);
      });
    });

    document.getElementById("resClearCompareBtn")?.addEventListener("click", () => {
      localState.compareIds.clear();
      renderResources(latestCtx);
    });

    host.querySelectorAll("[data-select-unit]").forEach((el) => {
      if (!(el instanceof HTMLElement)) return;
      el.addEventListener("click", (e) => {
        if (el.tagName === "TR" && e.target instanceof Element && e.target.closest("button, a, input")) return;
        const uk = el.dataset.selectUnit || null;
        localState.selectedUnitKey = uk;
        renderResources(latestCtx);
      });
    });

    const closeDossier = () => {
      localState.selectedUnitKey = null;
      localState.blastResultByUnitKey = null;
      renderResources(latestCtx);
    };
    document.getElementById("resCloseDrilldownBtn")?.addEventListener("click", closeDossier);
    document.getElementById("resDrilldownBackdrop")?.addEventListener("click", closeDossier);
    if (localState.selectedUnitKey && typeof document !== "undefined" && !localState._escBound) {
      localState._escBound = true;
      document.addEventListener("keydown", (ev) => {
        if (ev.key === "Escape" && localState.selectedUnitKey && document.getElementById("resDrilldownPanel")) {
          closeDossier();
        }
      });
    }

    document.getElementById("resUnitBlastRadiusBtn")?.addEventListener("click", async () => {
      const btn = document.getElementById("resUnitBlastRadiusBtn");
      const uk = btn?.dataset?.resBlastUnit || localState.selectedUnitKey || "";
      const sep = uk.indexOf(":");
      if (sep <= 0) return;
      const unitType = uk.slice(0, sep);
      const unitId = uk.slice(sep + 1);
      localState.blastLoading = true;
      renderResources(latestCtx || ctx);
      try {
        let sim = null;
        const anyCtx = /** @type {any} */ (latestCtx || ctx);
        const eng = getEngine();
        if (anyCtx && typeof anyCtx.simulateNodeShock === "function") {
          sim = await anyCtx.simulateNodeShock(unitType, unitId, "offline", 0, true);
        } else if (eng && typeof /** @type {any} */ (eng).simulateNodeShock === "function") {
          const st = (latestCtx || ctx)?.state || {};
          sim = /** @type {any} */ (eng).simulateNodeShock(unitType, unitId, "offline", 0, true, {
            candidates: st.candidates || [],
            entities: st.entities || graph?.entities || [],
            resources: st.resources || graph?.resources || [],
            equivalenceClasses: st.equivalenceClasses || graph?.equivalenceClasses || [],
            stageAssignments: st.stageAssignments || graph?.stageAssignments || [],
            circuitFlows: st.circuitFlows || [],
            selfGraph: st.selfGraph || {},
            profile: st.profile || {},
            meta: (latestCtx || ctx)?.meta || {}
          });
        }
        if (!sim || typeof sim !== "object") {
          sim = _fallbackSimulateShock(unitType, unitId, latestCtx || ctx, graph);
        }
        localState.blastResultByUnitKey = { unitKey: uk, rev: _revKey(latestCtx || ctx), sim };
      } catch (_) {
        localState.blastResultByUnitKey = { unitKey: uk, rev: _revKey(latestCtx || ctx), sim: _fallbackSimulateShock(unitType, unitId, latestCtx || ctx, graph) };
      } finally {
        localState.blastLoading = false;
        if (typeof document !== "undefined" && document.getElementById("resourcesRoot")) {
          renderResources(latestCtx || ctx);
        }
      }
    });

    document.getElementById("resClearBlastBtn")?.addEventListener("click", () => {
      localState.blastResultByUnitKey = null;
      renderResources(latestCtx || ctx);
    });

    document.getElementById("resShowMoreBtn")?.addEventListener("click", () => {
      localState.pageLimit += 100;
      renderResources(latestCtx);
    });

    host.querySelectorAll("[data-res-action]").forEach((btn) => {
      if (!(btn instanceof HTMLElement)) return;
      btn.addEventListener("click", () => {
        const act = btn.dataset.resAction;
        if (act === "add-entity" && ctx?.openEntityModal) ctx.openEntityModal(null);
        else if (act === "add-asset" && ctx?.openResourceAssetModal) ctx.openResourceAssetModal(null);
        else if (act === "add-pool" && ctx?.openEquivalenceClassModal) ctx.openEquivalenceClassModal(null);
      });
    });

    host.querySelectorAll("[data-res-edit-unit]").forEach((btn) => {
      if (!(btn instanceof HTMLElement)) return;
      btn.addEventListener("click", () => {
        const uk = btn.dataset.resEditUnit || "";
        const [ut, uid] = uk.split(":");
        if (ut === "entity" && ctx?.openEntityModal) {
          const ent = (graph.entities || []).find((e) => e.id === uid);
          ctx.openEntityModal(ent || null);
        } else if (ut === "resource" && ctx?.openResourceAssetModal) {
          const res = (graph.resources || []).find((r) => r.id === uid);
          ctx.openResourceAssetModal(res || null);
        } else if (ut === "idea" && uid) {
          window.location.hash = `#/idea/${encodeURIComponent(uid)}`;
        }
      });
    });

    host.querySelectorAll("[data-res-reuse]").forEach((btn) => {
      if (!(btn instanceof HTMLElement)) return;
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const uk = btn.dataset.resReuse || "";
        const [ut, uid] = uk.split(":");
        if (ctx?.openStageReuseModal) {
          ctx.openStageReuseModal({ mode: "reuse", unitType: ut, unitId: uid });
        }
      });
    });

    host.querySelectorAll("[data-res-quick-reuse]").forEach((btn) => {
      if (!(btn instanceof HTMLElement)) return;
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const [uk, targetIdeaId, capId, capName] = (btn.dataset.resQuickReuse || "").split("|");
        const [ut, uid] = (uk || "").split(":");
        if (ctx?.openStageReuseModal) {
          ctx.openStageReuseModal({
            mode: "reuse",
            unitType: ut || "entity",
            unitId: uid || "",
            targetIdeaId: targetIdeaId || "",
            capabilityId: capId || "",
            roleInStage: capName || ""
          });
        }
      });
    });

    host.querySelectorAll("[data-res-swap]").forEach((btn) => {
      if (!(btn instanceof HTMLElement)) return;
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const [assignmentId, eqId, curId] = (btn.dataset.resSwap || "").split("|");
        if (ctx?.openStageReuseModal) {
          ctx.openStageReuseModal({ mode: "swap", assignmentId, equivalenceClassId: eqId, currentAssigneeId: curId });
        }
      });
    });

    host.querySelectorAll("[data-res-edit-pool]").forEach((btn) => {
      if (!(btn instanceof HTMLElement)) return;
      btn.addEventListener("click", () => {
        const pid = btn.dataset.resEditPool;
        const pool = (graph.equivalenceClasses || []).find((p) => p.id === pid);
        if (pool && ctx?.openEquivalenceClassModal) ctx.openEquivalenceClassModal(pool);
      });
    });

    host.querySelectorAll("[data-res-del-pool]").forEach((btn) => {
      if (!(btn instanceof HTMLElement)) return;
      btn.addEventListener("click", () => {
        const pid = btn.dataset.resDelPool;
        if (pid && ctx?.deleteEquivalenceClass) ctx.deleteEquivalenceClass(pid);
      });
    });

    host.querySelectorAll("[data-res-del-cap]").forEach((btn) => {
      if (!(btn instanceof HTMLElement)) return;
      btn.addEventListener("click", () => {
        const [entId, capId] = (btn.dataset.resDelCap || "").split("|");
        if (entId && capId && ctx?.deleteEntityCapability) ctx.deleteEntityCapability(entId, capId);
      });
    });

    const capForm = document.getElementById("resInlineCapForm");
    if (capForm) {
      capForm.addEventListener("submit", (e) => {
        e.preventDefault();
        const entId = capForm.dataset.entityId;
        const dirEl = /** @type {HTMLSelectElement | null} */ (document.getElementById("resInlineCapDir"));
        const nameEl = /** @type {HTMLInputElement | null} */ (document.getElementById("resInlineCapName"));
        const catEl = /** @type {HTMLInputElement | null} */ (document.getElementById("resInlineCapCat"));
        const name = (nameEl?.value || "").trim();
        if (!entId || !name) return;
        if (ctx?.saveEntityCapability) {
          ctx.saveEntityCapability(entId, {
            direction: dirEl?.value || "provides",
            name,
            category: (catEl?.value || "general").trim() || "general"
          });
        }
      });
    }

    document.getElementById("resRefreshBlueprintsBtn")?.addEventListener("click", async () => {
      if (!ctx || typeof ctx.synthesizeReverseCircuits !== "function") return;
      localState.reverseSynthesizing = true;
      renderResources(latestCtx || ctx);
      try {
        const res = await ctx.synthesizeReverseCircuits({ limit: 12 });
        const list = Array.isArray(res) ? res : (Array.isArray(res?.blueprints) ? res.blueprints : null);
        if (list) {
          localState.reverseBlueprintsOverride = { rev: _revKey(latestCtx || ctx), list };
        }
      } catch (_) {
      } finally {
        localState.reverseSynthesizing = false;
        if (typeof document !== "undefined" && document.getElementById("resourcesRoot")) {
          renderResources(latestCtx || ctx);
        }
      }
    });

    document.getElementById("resRefreshLeverageBtn")?.addEventListener("click", async () => {
      if (!ctx || typeof ctx.fetchPortfolioLeverage !== "function") return;
      localState.fetchingPortfolioLeverage = true;
      renderResources(latestCtx || ctx);
      try {
        const res = await ctx.fetchPortfolioLeverage();
        const norm = _normalizePortfolioLeverageSummary(res);
        if (norm) {
          localState.portfolioLeverageOverride = { rev: _revKey(latestCtx || ctx), data: norm };
        }
      } catch (_) {
      } finally {
        localState.fetchingPortfolioLeverage = false;
        if (typeof document !== "undefined" && document.getElementById("resourcesRoot")) {
          renderResources(latestCtx || ctx);
        }
      }
    });

    const handleMaterializeClick = async (bpId, enqueueMissingHopsResearch) => {
      if (!bpId || !ctx || typeof ctx.materializeReverseCircuit !== "function") return;
      const bps = resolveReverseBlueprints(ctx, graph);
      const blueprint = bps.find((b) => String(b.blueprintId) === bpId) || null;
      localState.materializingBpId = bpId;
      renderResources(latestCtx || ctx);
      try {
        await ctx.materializeReverseCircuit(bpId, {
          enqueueMissingHopsResearch: Boolean(enqueueMissingHopsResearch),
          blueprint
        });
        localState.reverseBlueprintsOverride = null;
      } catch (_) {
      } finally {
        localState.materializingBpId = "";
        if (typeof document !== "undefined" && document.getElementById("resourcesRoot")) {
          renderResources(latestCtx || ctx);
        }
      }
    };

    host.querySelectorAll("[data-materialize-bp]").forEach((btn) => {
      if (!(btn instanceof HTMLElement)) return;
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const bpId = btn.dataset.materializeBp || "";
        handleMaterializeClick(bpId, false);
      });
    });

    host.querySelectorAll("[data-close-hops-bp]").forEach((btn) => {
      if (!(btn instanceof HTMLElement)) return;
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const bpId = btn.dataset.closeHopsBp || "";
        handleMaterializeClick(bpId, true);
      });
    });
  }

  return {
    STAGE_LABELS,
    normalizeStageKey,
    buildClientFallbackGraph,
    renderResources,
    filterAndSortResources,
    collectDependentRows,
    groupResourcesByFamily
  };
});
