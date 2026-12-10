(function (root, factory) {
  const api = factory(root);
  if (root && typeof root === "object") root.VentureKnowledgeUI = api;
  if (typeof window !== "undefined") window.VentureKnowledgeUI = api;
  if (typeof module === "object" && module.exports) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function (root) {
  "use strict";

  const thoughtUiState = {
    statusFilter: "all",
    kindFilter: "all",
    composerMoreOpen: false,
    composerResourceKeys: new Set(),
    selectedIds: new Set()
  };

  const searchUiState = {
    query: "",
    typeFilter: "all",
    activeIndex: 0,
    lastResults: []
  };

  const patternUiState = {
    constellationShowAll: false,
    layoutMode: "circuit",          // "circuit" | "constellation" | "quadrants" | "focus"
    clusterBy: "equivalence_class", // "equivalence_class" | "connectedness" | "theme" | "thought" | "track" | "feasibility" | "resource_role" | "capability_need" | "idea_stage" | "reuse_tier"
    focusIdeaId: "",
    nodeFilter: "all",              // "all" | "ideas" | "thoughts" | "ideas_thoughts" | "resources"
    canvasScope: "auto",            // "auto" | "active_circuits" | "all"
    xAxis: "personal_edge",
    yAxis: "market_pull",
    colorBy: "type",                // "type" | "feasibility" | "confidence" | "interest_fit"
    sizeBy: "degree",               // "degree" | "convergence" | "confidence" | "market_pull"
    minStrength: 1,
    activeFlowTypes: new Set(),
    showThemes: true,
    showResources: true,
    showKilled: true,
    resourceClusterCat: "role_group",
    optionsOpen: false,
    legendOpen: false,
    selectedNodeKeys: [],
    activeNodeKey: null,
    drawerOpen: false,
    drawerQuickMode: "",            // "" | "thought" | "derive"
    wiringSourceKey: null,
    wiringTargetKey: null,
    wirePopoverOpen: false,
    editingFlowId: "",
    collapsedCompounds: new Set(),
    lastSwapPreview: null,
    focusCccExpanded: false,
    reverseSynthOpen: false,
    reverseSynthData: null,
    reverseSynthLoading: false,
    openSections: {
      sweetSpots: false,
      themes: false,
      leverage: false,
      blindSpots: false,
      resourceClusters: true,
      sequencePlanner: false,
      linksLedger: false
    },
    shockOverlay: null,
    shockLoading: false,
    drawerActualsOpen: false,
    seqHorizon: 12,
    seqMaxConcurrent: 2,
    seqReinvest: true,
    seqPlanCache: null,
    circuitTemplatesCache: null,
    zoom: 1,
    panX: 0,
    panY: 0,
    _wheelHintTimer: null
  };

  const STARTER_CIRCUIT_TEMPLATES = [
    { id: "micro_saas_zero_egress", title: "B2B Micro-SaaS Zero-Egress" },
    { id: "hardware_3pl_subscription", title: "Hardware-as-a-Service + 3PL Fulfillment" },
    { id: "concierge_to_software_swap", title: "Concierge Agency -> Internal Software Swap" },
    { id: "agency_arbitrage_channel", title: "Partner Referral & Service Arbitrage" },
    { id: "platform_enabler_vertical", title: "Reusable Enabler Sub-Idea -> Vertical Stack" }
  ];

  const CANONICAL_STAGES = [
    { key: "discovery", label: "Discovery & Validation" },
    { key: "sourcing", label: "Sourcing & Procurement" },
    { key: "prototype", label: "Prototyping & Tooling" },
    { key: "build", label: "Core Build & Assembly" },
    { key: "pilot", label: "Pilot & QA Verification" },
    { key: "fulfillment", label: "Fulfillment & Supply Chain" },
    { key: "distribution", label: "Distribution & Sales Channel" },
    { key: "finance", label: "Capital, Credit & Billing" },
    { key: "support", label: "Support & Retention" }
  ];

  const FLOW_TYPE_OPTIONS = [
    { key: "material", label: "Material" },
    { key: "agency", label: "Agency / Partner" },
    { key: "data", label: "Data / Digital" },
    { key: "capital", label: "Capital" },
    { key: "revenue", label: "Revenue" }
  ];

  const CIRCUIT_VERDICT_META = {
    CLOSED_PROFITABLE: { label: "Closed · Profitable", cssClass: "is-closed-profitable" },
    INTERNAL_DEMAND_SATISFIED: { label: "Closed · Internal Sub-Idea", cssClass: "is-internal-satisfied" },
    CLOSED_FRAGILE: { label: "Closed · Fragile", cssClass: "is-closed-fragile" },
    CASH_STALLED: { label: "Cash Stalled", cssClass: "is-cash-stalled" },
    OPEN_NO_SUPPLY: { label: "Open · No Supply", cssClass: "is-open-no-supply" },
    OPEN_NO_DEMAND: { label: "Open · No Demand", cssClass: "is-open-no-demand" }
  };

  const KG_METRICS = {
    personal_edge: { label: "Personal Edge", short: "Edge" },
    market_pull: { label: "Market Pull", short: "Pull" },
    interest_fit: { label: "Interest Fit", short: "Interest" },
    confidence: { label: "Evidence Confidence", short: "Confidence" },
    feasibility: { label: "Feasibility Score", short: "Feasibility" },
    convergence: { label: "Convergence", short: "Convergence" }
  };

  const REL_COLORS = {
    synergy: "var(--cyan)",
    builds_on: "var(--emerald)",
    variant_of: "var(--violet)",
    prerequisite: "var(--amber)",
    shared_buyer: "var(--cyan)",
    shared_tech: "var(--emerald)",
    conflicts_with: "var(--crimson)",
    inspired_by: "var(--amber)",
    provides_to: "var(--cyan)",
    repeats_in_stage: "var(--violet)",
    equivalent_to: "var(--emerald)",
    needs_from: "var(--amber)",
    capability_match: "var(--cyan)"
  };

  function _makeKgLabelBox(x, y, w, h, anchor) {
    const left = anchor === "start" ? x : (anchor === "end" ? x - w : x - w / 2);
    const right = left + w;
    const top = y - 12;
    const bottom = top + h;
    return { left, right, top, bottom };
  }

  function _esc(ctx, txt) {
    if (ctx && typeof ctx.escapeHtml === "function") return ctx.escapeHtml(txt);
    return String(txt ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;");
  }

  function _ico(name, size = 14, className = "") {
    const icons = root.AiboIcons || (typeof window !== "undefined" ? window.AiboIcons : null);
    if (icons && typeof icons.svg === "function") {
      return icons.svg(name, className ? { size, className } : { size });
    }
    return "";
  }

  const _HUMAN_LABELS = {
    buyer_access: "Buyer Access",
    pricing: "Pricing",
    demand: "Demand",
    regulatory: "Regulatory",
    competition: "Competition",
    technical: "Technical",
    unit_econ: "Unit Economics",
    channel: "Channel",
    inspired_by: "Inspired By",
    shared_buyer: "Shared Buyer",
    shared_tech: "Shared Tech",
    builds_on: "Builds On",
    variant_of: "Variant Of",
    conflicts_with: "Conflicts With",
    synergizes_with: "Synergizes With",
    synergy: "Synergy",
    prerequisite: "Prerequisite",
    shared_theme: "Shared Theme",
    gemma_correlate: "Gemma Synergy",
    manual: "Manual",
    auto_promote: "Promoted",
    spark: "Spark",
    observation: "Buyer Observation",
    market_note: "Market Note",
    interest: "Personal Interest",
    question: "Open Question",
    gemini_snippet: "Gemini Snippet",
    cmd: "Action",
    wiki: "Wiki",
    queue: "Queue",
    idea: "Idea",
    thought: "Thought",
    evidence: "Evidence",
    graveyard: "Graveyard",
    bet: "Bet",
    entity: "Participant",
    resource: "Resource",
    equivalence_class: "Swap Pool",
    about_resource: "About Resource",
    composes_idea: "Composes Idea",
    flows_into: "Flows Into",
    discovery: "Discovery & Validation",
    sourcing: "Sourcing & Procurement",
    prototype: "Prototyping & Tooling",
    build: "Core Build & Assembly",
    pilot: "Pilot & QA Verification",
    fulfillment: "Fulfillment & Supply Chain",
    distribution: "Distribution & Sales Channel",
    finance: "Capital, Credit & Billing",
    support: "Support & Retention",
    agency: "Agency",
    material: "Material",
    data: "Data",
    capital: "Capital",
    revenue: "Revenue"
  };

  function _humanizeLabel(raw) {
    const str = String(raw || "").trim();
    if (!str) return "";
    const low = str.toLowerCase();
    if (_HUMAN_LABELS[low]) return _HUMAN_LABELS[low];
    return str
      .replace(/[_-]+/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .split(" ")
      .map((w) => (/^(AI|API|SLA|MCP|MOQ|ROI|B2B|CNC|IP|OK)$/i.test(w) ? w.toUpperCase() : w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()))
      .join(" ");
  }

  function _normTitle(str) {
    return String(str || "").trim().toLowerCase().replace(/\s+/g, " ");
  }

  function _resolveItemTitle(ctx, type, id, extraTitles) {
    const state = ctx.state || {};
    if (type === "thought") {
      const t = (state.thoughts || []).find((x) => x.id === id);
      if (t && t.title) return t.title;
      if (extraTitles && extraTitles[id]) return extraTitles[id];
      return id;
    }
    if (type === "entity") {
      const e = (state.entities || []).find((x) => x.id === id);
      if (e && e.name) return e.name;
      return id;
    }
    if (type === "resource") {
      const r = (state.resources || []).find((x) => x.id === id);
      if (r && r.name) return r.name;
      return id;
    }
    if (type === "equivalence_class") {
      const ec = (state.equivalenceClasses || []).find((x) => x.id === id);
      if (ec && ec.name) return ec.name;
      return id;
    }
    const c = (state.candidates || []).find((x) => x.id === id);
    if (c && (c.name || c.title)) return c.name || c.title;
    if (extraTitles && extraTitles[id]) return extraTitles[id];
    return id;
  }

  function _listAttachableResources(ctx) {
    const state = ctx.state || {};
    const out = [];
    for (const e of [...(state.entities || [])].reverse()) {
      if (e?.id) {
        out.push({
          key: `entity:${e.id}`,
          type: "entity",
          group: "entity",
          id: e.id,
          label: `${e.name || e.id} (${e.role || "Entity"})`,
          sublabel: [e.role || "Entity", e.location || "", e.corridor || ""].filter(Boolean).join(" · ")
        });
      }
    }
    for (const r of [...(state.resources || [])].reverse()) {
      if (r?.id) {
        out.push({
          key: `resource:${r.id}`,
          type: "resource",
          group: "resource",
          id: r.id,
          label: `Asset: ${r.name || r.id}`,
          sublabel: [r.resourceDomain || "asset", r.category || ""].filter(Boolean).join(" · ")
        });
      }
    }
    for (const ec of [...(state.equivalenceClasses || [])].reverse()) {
      if (ec?.id) {
        out.push({
          key: `equivalence_class:${ec.id}`,
          type: "equivalence_class",
          group: "equivalence_class",
          id: ec.id,
          label: `Pool: ${ec.name || ec.id}`,
          sublabel: `Swap Pool · ${ec.domainKind || "provider"}`
        });
      }
    }
    for (const c of [...(state.candidates || [])].reverse()) {
      if (c?.id && !_isKilledOpp(c)) {
        out.push({
          key: `idea:${c.id}`,
          type: "idea",
          group: "idea",
          id: c.id,
          label: `Idea: ${c.name || c.id}`,
          sublabel: c.track || "Idea"
        });
      }
    }
    return out;
  }

  function _resolveResourceKeyLabel(ctx, resKey) {
    const raw = String(resKey || "").trim();
    const idx = raw.indexOf(":");
    if (idx <= 0) return raw;
    const tp = raw.slice(0, idx);
    const id = raw.slice(idx + 1);
    return _resolveItemTitle(ctx, tp, id);
  }

  function _normStage(stage, fallback = "build") {
    const Engine = root.VentureEngine;
    if (Engine && typeof Engine.normalizeIdeaStage === "function") {
      return Engine.normalizeIdeaStage(stage, fallback);
    }
    const raw = String(stage || fallback).trim().toLowerCase().replace(/[\s-]+/g, "_");
    if (raw === "validation") return "pilot";
    if (raw === "sales") return "distribution";
    return CANONICAL_STAGES.some((s) => s.key === raw) ? raw : fallback;
  }

  function _cleanSearchSnippet(title, rawSnippet) {
    const titleLow = String(title || "").trim().toLowerCase();
    const parts = String(rawSnippet || "")
      .split(/\s*\|\s*|\s+·\s+/)
      .map((s) => s.trim())
      .filter(Boolean);
    const seen = new Set();
    const out = [];
    for (const part of parts) {
      const low = part.toLowerCase();
      if (low === titleLow || seen.has(low)) continue;
      seen.add(low);
      out.push(part);
    }
    return out.join(" · ");
  }

  function _isKilledOpp(c) {
    if (!c) return false;
    const st = String(c.oppStatus || c.status || "").trim().toLowerCase();
    if (st === "killed") return true;
    if (!st && c.reviewStatus === "dismissed") return true;
    return false;
  }

  function _defaultBuyerPlaceholderForTrack(track) {
    const t = String(track || "").toLowerCase();
    if (t.includes("hardware") || t.includes("hybrid")) return "e.g., Operations / QA lab leads ($1,500+ unit + support)";
    if (t.includes("physical") || t.includes("marketplace")) return "e.g., B2B procurement & supply managers ($300–$800/mo)";
    if (t.includes("developer")) return "e.g., Seed–Series B engineering & DevOps teams ($199–$499/mo)";
    if (t.includes("ai")) return "e.g., Compliance / workflow operations leads ($399/mo)";
    if (t.includes("service")) return "e.g., Mid-market ops teams needing turnkey SLA ($1,500/mo)";
    return "e.g., Target B2B workflow buyers ($299–$599/mo)";
  }

  function _inferTrackAndBuyerForThought(th) {
    const hay = `${th?.title || ""} ${th?.body || ""} ${(th?.tags || []).join(" ")}`.toLowerCase();
    let track = "SaaS & Workflow";
    if (/\b(hardware|sensor|iot|pcb|cnc|spindle|benchtop|device|enclosure|machining)\b/.test(hay)) {
      track = /\b(cloud|software|dashboard|saas|telemetry|ai)\b/.test(hay) ? "Hybrid HW/SW System" : "Connected Hardware & IoT";
    } else if (/\b(ai|llm|agent|gemma|copilot|model|ml|rag)\b/.test(hay)) {
      track = "AI & Automation";
    } else if (/\b(sdk|cli|api|developer|devops|github|ci\/cd|terraform)\b/.test(hay)) {
      track = "Developer & Data Tools";
    } else if (/\b(marketplace|directory|broker|matching)\b/.test(hay)) {
      track = "Marketplace & Distribution";
    } else if (/\b(agency|consulting|audit|concierge|service)\b/.test(hay)) {
      track = "Tech-Enabled Service";
    }
    const isHw = /Hardware|Hybrid|Physical/.test(track);
    const capital = isHw ? 2500 : 500;
    const hours = 10;
    let buyer = _defaultBuyerPlaceholderForTrack(track);
    if (/\b(clinic|dental|medical|hospital|patient|ehr|hipaa)\b/.test(hay)) {
      buyer = "Independent dental & medical clinic operators ($350–$650/mo)";
    } else if (/\b(soc2|compliance|security|iam|audit|cto|saas|devops)\b/.test(hay)) {
      buyer = "Seed & Series A SaaS CTOs ($499/mo)";
    } else if (/\b(cnc|factory|plant|machining|shop|manufacturing)\b/.test(hay)) {
      buyer = "Precision manufacturing & CNC shop leads ($1,500+)";
    } else if (/\b(ecommerce|shopify|returns|warehouse|logistics)\b/.test(hay)) {
      buyer = "Mid-market e-commerce operations leads ($399/mo)";
    }
    return { track, capital, hours, buyer };
  }

  function openPromoteThoughtModal(ctx, th, callbacks) {
    const dlg = document.getElementById("promoteThoughtDialog");
    const form = document.getElementById("promoteThoughtForm");
    if (!dlg || !form || !th) return;

    const defaults = _inferTrackAndBuyerForThought(th);
    const idEl = document.getElementById("promThoughtId");
    const titleEl = document.getElementById("promoteThoughtTitle");
    const prevEl = document.getElementById("promThoughtPreview");
    const trackEl = document.getElementById("promTrack");
    const capEl = document.getElementById("promCapital");
    const hrsEl = document.getElementById("promHours");
    const buyerEl = document.getElementById("promBuyer");

    if (idEl) idEl.value = th.id;
    if (titleEl) titleEl.textContent = `Promote: ${th.title}`;
    if (prevEl) prevEl.textContent = th.body || th.title;
    const toDisp = (v) => (ctx && typeof ctx.toDisplayMoney === "function" ? Math.round(ctx.toDisplayMoney(v)) : v);
    const fromDisp = (v) => (ctx && typeof ctx.fromDisplayMoney === "function" ? ctx.fromDisplayMoney(v) : v);
    if (capEl) capEl.value = String(toDisp(defaults.capital));
    if (hrsEl) hrsEl.value = String(defaults.hours);
    if (buyerEl) {
      buyerEl.removeAttribute("required");
      buyerEl.value = "";
      buyerEl.placeholder = defaults.buyer || _defaultBuyerPlaceholderForTrack(defaults.track);
    }
    if (trackEl) {
      trackEl.value = defaults.track;
      trackEl.onchange = () => {
        if (buyerEl && !buyerEl.value.trim()) {
          buyerEl.placeholder = _defaultBuyerPlaceholderForTrack(trackEl.value);
        }
      };
    }

    form.onsubmit = async (e) => {
      e.preventDefault();
      if (!form.checkValidity()) {
        form.reportValidity();
        return;
      }
      const tid = idEl ? idEl.value : th.id;
      const track = trackEl ? trackEl.value : defaults.track;
      const capitalRequired = Math.max(0, fromDisp(Number(capEl ? capEl.value : defaults.capital) || 0));
      const weeklyHours = Math.max(1, Number(hrsEl ? hrsEl.value : defaults.hours) || 10);
      const coreBuyer = buyerEl ? buyerEl.value.trim() : "";

      try {
        const res = await fetch(`/api/thoughts/${encodeURIComponent(tid)}/promote`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            track,
            capitalRequired,
            weeklyHours,
            coreBuyer,
            estimated_capital_usd: capitalRequired,
            required_weekly_hours: weeklyHours,
            target_buyer: coreBuyer
          })
        });
        const out = await res.json();
        if (!res.ok || !out.ok) {
          root.VentureToast?.(out.error || "Could not promote thought.", "error");
          return;
        }
        dlg.close("promote");
        if (callbacks?.onReloadDecisionState) {
          await callbacks.onReloadDecisionState();
        }
        const freshCtx = callbacks?.getFreshCtx?.() || root.VentureAppHooks?.().buildUiCtx?.() || ctx;
        root.VentureToast?.(`Promoted "${out.opportunity?.title || th.title}" to Ideas.`, "ok");
        if (out.opportunity?.id) {
          _openOppDrawer(freshCtx, out.opportunity.id, callbacks);
        }
      } catch (err) {
        root.VentureToast?.(`Promote error: ${err.message}`, "error");
      }
    };

    if (!dlg.open) dlg.showModal();
  }

  function _openOppDrawer(ctx, oppId, callbacks) {
    const DecisionUI = root.VentureDecisionUI;
    if (DecisionUI && typeof DecisionUI.openOpportunityDrawer === "function" && oppId) {
      DecisionUI.openOpportunityDrawer(ctx, oppId, callbacks || ctx.decisionCallbacks);
    }
  }

  function _getLiveConstraintOverrides(ctx) {
    const eff = (ctx && typeof ctx.getEffectiveSelfGraph === "function" ? ctx.getEffectiveSelfGraph() : null) || {};
    const sg = (ctx && ctx.state && ctx.state.selfGraph) || {};
    const fs = root.VentureDecisionUI && root.VentureDecisionUI.filterState ? root.VentureDecisionUI.filterState : null;

    const getEl = (id1, id2) => (typeof document !== "undefined" ? (document.getElementById(id1) || document.getElementById(id2)) : null);
    const capEl = getEl("filterCapitalCeiling", "cfbCapRange");
    const hrsEl = getEl("filterWeeklyHours", "cfbHrsRange");
    const payEl = getEl("filterPaybackDays", "cfbPayRange");
    const riskEl = getEl("filterRiskTolerance", "cfbRiskSelect");

    const numOr = (v, fallback) => {
      if (v === undefined || v === null || v === "") return fallback;
      const n = Number(v);
      return Number.isFinite(n) ? n : fallback;
    };

    const capitalCeiling = numOr(
      capEl?.value,
      numOr(fs?.initialized ? fs.capitalCeiling : undefined, numOr(eff.capitalCeiling, numOr(sg.capitalCeiling, 25000)))
    );
    const weeklyHoursAvailable = numOr(
      hrsEl?.value,
      numOr(fs?.initialized ? fs.weeklyHoursAvailable : undefined, numOr(eff.weeklyHoursAvailable, numOr(sg.weeklyHoursAvailable, 20)))
    );
    const paybackHorizonDays = numOr(
      payEl?.value,
      numOr(fs?.initialized ? fs.paybackHorizonDays : undefined, numOr(eff.paybackHorizonDays, numOr(sg.paybackHorizonDays, 60)))
    );
    const riskTolerance = String(
      riskEl?.value ||
      (fs?.initialized ? fs.riskTolerance : "") ||
      eff.riskTolerance ||
      sg.riskTolerance ||
      "balanced"
    ).trim() || "balanced";
    const runwayMonths = numOr(eff.runwayMonths, numOr(sg.runwayMonths, 12));

    return {
      capitalCeiling,
      weeklyHoursAvailable,
      paybackHorizonDays,
      riskTolerance,
      runwayMonths
    };
  }

  async function openCompiledPromptModal(ctx, title, endpoint, payload, callbacks) {
    const dlg = document.getElementById("geminiPromptDialog");
    const ta = document.getElementById("geminiPromptTextarea");
    const status = document.getElementById("geminiPromptStatus");
    const hTitle = document.getElementById("geminiPromptTitle");
    if (!dlg || !ta) return;

    if (hTitle) hTitle.textContent = title || "Context-In / Schema-Out Gemini Prompt Bundle";
    ta.value = "Compiling workspace context + schema prompt…";
    if (status) status.textContent = "Generating prompt…";
    if (!dlg.open) dlg.showModal();

    const liveConstraints = _getLiveConstraintOverrides(ctx);
    const bodyPayload = {
      ...(payload || {}),
      constraintOverrides: {
        ...liveConstraints,
        ...((payload && payload.constraintOverrides) || {})
      }
    };

    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(bodyPayload)
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || "Prompt generation failed");
      ta.value = data.promptText || "";
      if (status) status.textContent = `Ready · Schema v${data.schemaVersion || "1.1"} — Copy into Gemini, then click Paste Gemini Response.`;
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
          if (status) status.textContent = "Prompt text selected for manual copy (Cmd/Ctrl+C).";
        }
      };
    }
    const gotoIngest = document.getElementById("geminiOpenIngestFromPromptBtn");
    if (gotoIngest) {
      gotoIngest.onclick = () => {
        dlg.close();
        const DecisionUI = root.VentureDecisionUI;
        if (DecisionUI) DecisionUI.openGeminiIngestModal(ctx, "", callbacks || ctx.decisionCallbacks);
      };
    }
    const inferredJobType = String(endpoint || "").includes("thoughts") ? "synthesize_thoughts" : "analyze_patterns";
    const enqBtn = document.getElementById("geminiEnqueuePromptBtn");
    if (enqBtn) {
      enqBtn.onclick = async () => {
        const lane = document.getElementById("geminiPromptLaneSelect")?.value || "gemini_app";
        if (root.VentureQueueUI && typeof root.VentureQueueUI.enqueueResearchJob === "function") {
          const out = await root.VentureQueueUI.enqueueResearchJob(ctx, {
            jobType: inferredJobType,
            thoughtIds: (payload && payload.thoughtIds) || undefined,
            targetRunner: lane
          }, callbacks || ctx.decisionCallbacks);
          if (out && out.ok) dlg.close();
        }
      };
    }
    const enqRunBtn = document.getElementById("geminiEnqueueRunBtn");
    if (enqRunBtn) {
      enqRunBtn.onclick = async () => {
        if (root.VentureQueueUI && typeof root.VentureQueueUI.enqueueResearchJob === "function") {
          const out = await root.VentureQueueUI.enqueueResearchJob(ctx, {
            jobType: inferredJobType,
            thoughtIds: (payload && payload.thoughtIds) || undefined,
            targetRunner: "antigravity"
          }, callbacks || ctx.decisionCallbacks, { runNow: true });
          if (out && out.ok) dlg.close();
        }
      };
    }
  }

  // ---------- 1. THOUGHT INBOX (#/thoughts) ----------
  function renderThoughtsView(ctx, callbacks) {
    const host = document.getElementById("thoughtsViewHost");
    if (!host) return;
    const state = ctx.state || {};
    const allThoughts = state.thoughts || [];
    const cands = state.candidates || [];
    const allLinks = state.ideaLinks || [];

    const filtered = allThoughts.filter((t) => {
      if (thoughtUiState.statusFilter !== "all" && t.status !== thoughtUiState.statusFilter) return false;
      if (thoughtUiState.kindFilter !== "all" && t.kind !== thoughtUiState.kindFilter) return false;
      return true;
    });

    const selectedCnt = [...thoughtUiState.selectedIds].filter((id) => allThoughts.some((t) => t.id === id)).length;
    const attachableResources = _listAttachableResources(ctx);

    host.innerHTML = `
      <div class="section-head section-head-compact">
        <div>
          <h1 id="thoughtsHeading">Thought Inbox</h1>
          <p class="panel-sub">Capture fleeting sparks, market observations &amp; Gemini snippets fast — then connect, promote, or synthesize them into structured ideas.</p>
        </div>
        <div class="head-actions">
          <button type="button" class="btn btn-sm btn-ai" id="thSynthesizeBtn" title="1-click enqueue into Research Queue">${_ico("sparkle", 14)} Synthesize ${selectedCnt ? `${selectedCnt} Selected ` : ""}with Gemini</button>
          <button type="button" class="btn btn-sm btn-ghost" id="thInspectPromptBtn" title="Inspect or copy prompt manually">${_ico("eye", 14)} Prompt</button>
          <button type="button" class="btn btn-sm btn-ghost" id="thOpenPatternsBtn">Patterns &amp; Graph →</button>
        </div>
      </div>

      <section class="panel mt-12">
        <form id="thoughtQuickForm" class="thought-composer">
          <div class="thought-composer-row">
            <input type="text" id="thTitleInput" required minlength="3" placeholder="Quick spark or observation (e.g., Independent clinics struggle with manual denial letters)…" aria-label="Thought title" />
            <select id="thKindSelect" aria-label="Thought kind">
              <option value="spark">Spark</option>
              <option value="observation">Buyer Observation</option>
              <option value="market_note">Market Note</option>
              <option value="interest">Personal Interest</option>
              <option value="question">Open Question</option>
              <option value="gemini_snippet">Gemini Snippet</option>
            </select>
            <select id="thEnergySelect" aria-label="Excitement level">
              <option value="5">Energy 5/5</option>
              <option value="4" selected>Energy 4/5</option>
              <option value="3">Energy 3/5</option>
              <option value="2">Energy 2/5</option>
              <option value="1">Energy 1/5</option>
            </select>
            <button type="submit" class="btn btn-sm btn-primary">+ Save Thought</button>
          </div>
          <details class="thought-composer-more" id="thoughtComposerMore"${thoughtUiState.composerMoreOpen ? " open" : ""}>
            <summary class="mono">+ Add Details, Tags &amp; Resource Links</summary>
            <div class="thought-composer-sub mt-8">
              <textarea id="thBodyInput" rows="2" placeholder="Details, why it matters, quote, or link context (optional)…"></textarea>
              <div class="thought-composer-meta">
                <input type="text" id="thTagsInput" placeholder="Tags (comma-separated, e.g., ai, compliance, healthcare)" aria-label="Thought tags" />
                <select id="thLinkIdeaSelect" aria-label="Optional linked idea">
                  <option value="">Link to existing Idea (optional)</option>
                  ${cands.map((c) => `<option value="${_esc(ctx, c.id)}">${_esc(ctx, c.name)}</option>`).join("")}
                </select>
              </div>
            </div>
            ${attachableResources.length ? `
              <div class="thought-res-chip-picker mt-8">
                <span class="mono-dim micro-meta">Attach Resources / Swap Pools / Sub-Ideas (inherited on Promote)</span>
                <div id="thComposerResPickerHost"></div>
              </div>
            ` : ""}
          </details>
        </form>
      </section>

      <div class="toolbar mt-12">
        <div class="filter-group">
          ${["all", "raw", "incubating", "promoted", "archived"].map((st) => `
            <button type="button" class="btn btn-sm ${thoughtUiState.statusFilter === st ? "btn-primary" : "btn-ghost"}" data-th-status="${st}">${st === "all" ? `All (${allThoughts.length})` : st.charAt(0).toUpperCase() + st.slice(1)}</button>
          `).join("")}
        </div>
        <select id="thKindFilterSelect" aria-label="Filter by kind">
          <option value="all">All kinds</option>
          ${["spark", "observation", "market_note", "interest", "question", "gemini_snippet"].map((k) => `<option value="${k}" ${thoughtUiState.kindFilter === k ? "selected" : ""}>${_esc(ctx, _humanizeLabel(k))}</option>`).join("")}
        </select>
      </div>

      <div class="thought-grid mt-12">
        ${filtered.length ? filtered.map((th) => {
          const isSel = thoughtUiState.selectedIds.has(th.id);
          const linksForTh = allLinks.filter((l) => (l.sourceType === "thought" && l.sourceId === th.id) || (l.targetType === "thought" && l.targetId === th.id));
          const linkedIdeaIds = Array.from(new Set([...(th.linkedIdeaIds || []), ...(th.promotedIdeaId ? [th.promotedIdeaId] : [])]));
          const stTone = th.status === "promoted" ? "tag-emerald" : th.status === "incubating" ? "tag-cyan" : th.status === "archived" ? "" : "tag-amber";
          const thTitleNorm = _normTitle(th.title);
          const hasPromotedPill = th.status === "promoted" && linkedIdeaIds.length > 0;
          const dedupedLinks = linksForTh.filter((lk) => {
            const otherIsSrc = !(lk.sourceType === "thought" && lk.sourceId === th.id);
            const oType = otherIsSrc ? lk.sourceType : lk.targetType;
            const oId = otherIsSrc ? lk.sourceId : lk.targetId;
            if (oType === "idea" && linkedIdeaIds.includes(oId)) {
              const oTitleNorm = _normTitle(_resolveItemTitle(ctx, oType, oId));
              if (oTitleNorm === thTitleNorm || oId === th.promotedIdeaId) return false;
            }
            return true;
          });
          return `
            <article class="panel thought-card ${isSel ? "is-selected" : ""}">
              <div class="thought-card-top">
                <label class="thought-select-check">
                  <input type="checkbox" data-th-check="${_esc(ctx, th.id)}" ${isSel ? "checked" : ""} />
                  ${hasPromotedPill ? "" : `<span class="mono-tag ${stTone}">${_esc(ctx, _humanizeLabel(th.status))}</span>`}
                  <span class="mono-tag">${_esc(ctx, _humanizeLabel(th.kind))}</span>
                  <span class="mono-tag tag-cyan">${_ico("bolt", 12)} ${th.energyScore}/5</span>
                </label>
                <div class="head-actions">
                  ${th.status !== "promoted" ? `<button type="button" class="btn btn-sm btn-primary" data-th-promote="${_esc(ctx, th.id)}">${_ico("arrow-right", 13)} Promote</button>` : ""}
                  <button type="button" class="btn btn-sm btn-ghost" data-th-link="${_esc(ctx, th.id)}">${_ico("link", 13)} Link</button>
                  <button type="button" class="btn btn-sm btn-ghost" data-th-del="${_esc(ctx, th.id)}" title="Delete thought" aria-label="Delete thought">${_ico("x", 13)}</button>
                </div>
              </div>
              <h3 class="thought-title">${_esc(ctx, th.title)}</h3>
              ${th.body ? `<p class="thought-body">${_esc(ctx, th.body)}</p>` : ""}
              <div class="chip-grid mt-8">
                ${(th.tags || []).map((tg) => `<span class="mono-tag">#${_esc(ctx, tg)}</span>`).join("")}
                ${linkedIdeaIds.map((iid, idx) => {
                  const ideaTitle = _resolveItemTitle(ctx, "idea", iid);
                  const isPromotedTarget = (th.promotedIdeaId && th.promotedIdeaId === iid) || (th.status === "promoted" && idx === 0);
                  const sameTitle = _normTitle(ideaTitle) === thTitleNorm;
                  const pillLabel = isPromotedTarget
                    ? "Promoted → Idea"
                    : (sameTitle ? "Linked → Idea" : ideaTitle);
                  return `
                  <button type="button" class="btn btn-sm btn-ghost mono ${isPromotedTarget || sameTitle ? "thought-promoted-pill" : ""}" data-th-open-idea="${_esc(ctx, iid)}" title="${_esc(ctx, ideaTitle)}">
                    ${_ico("lightbulb", 13)} ${_esc(ctx, pillLabel)}
                  </button>`;
                }).join("")}
                ${dedupedLinks.map((lk) => {
                  const otherIsSrc = !(lk.sourceType === "thought" && lk.sourceId === th.id);
                  const oType = otherIsSrc ? lk.sourceType : lk.targetType;
                  const oId = otherIsSrc ? lk.sourceId : lk.targetId;
                  return `<span class="mono-tag tag-cyan">${_esc(ctx, _humanizeLabel(lk.relation))} → ${_esc(ctx, _resolveItemTitle(ctx, oType, oId))}</span>`;
                }).join("")}
                ${(th.linkedResourceKeys || []).map((rk) => `
                  <span class="thought-res-chip is-selected">
                    ${_ico("box", 11)} ${_esc(ctx, _resolveResourceKeyLabel(ctx, rk))}
                    <button type="button" class="icon-close mono" data-th-detach-res="${_esc(ctx, `${th.id}|${rk}`)}" title="Detach resource" aria-label="Detach resource">${_ico("x", 11)}</button>
                  </span>
                `).join("")}
              </div>
              ${attachableResources.length ? `
                <div class="inline-add-bar mt-8">
                  <select data-th-attach-select="${_esc(ctx, th.id)}" aria-label="Attach resource to thought">
                    <option value="">+ Attach resource / entity / pool…</option>
                    ${attachableResources.filter((r) => !(th.linkedResourceKeys || []).includes(r.key)).map((r) => `
                      <option value="${_esc(ctx, r.key)}">${_esc(ctx, r.label)}</option>
                    `).join("")}
                  </select>
                  <button type="button" class="btn btn-xs btn-ghost mono" data-th-attach-btn="${_esc(ctx, th.id)}">Attach</button>
                </div>
              ` : ""}
            </article>
          `;
        }).join("") : `
          <div class="panel"><div class="mono-dim">No thoughts match this filter. Capture a raw thought above!</div></div>
        `}
      </div>
    `;

    document.getElementById("thoughtComposerMore")?.addEventListener("toggle", (ev) => {
      thoughtUiState.composerMoreOpen = Boolean(ev.currentTarget.open);
    });

    const thPickerHost = document.getElementById("thComposerResPickerHost");
    const mountPickerFn = ctx?.mountMultiPicker || root.AiboMultiPicker?.mount;
    if (thPickerHost && typeof mountPickerFn === "function" && attachableResources.length) {
      const entCnt = attachableResources.filter((r) => r.group === "entity").length;
      const resCnt = attachableResources.filter((r) => r.group === "resource").length;
      const poolCnt = attachableResources.filter((r) => r.group === "equivalence_class").length;
      const ideaCnt = attachableResources.filter((r) => r.group === "idea").length;
      mountPickerFn(thPickerHost, {
        items: attachableResources,
        selectedKeys: thoughtUiState.composerResourceKeys,
        groups: [
          { key: "all", label: `All (${attachableResources.length})` },
          ...(entCnt ? [{ key: "entity", label: `Participants (${entCnt})` }] : []),
          ...(resCnt ? [{ key: "resource", label: `Assets (${resCnt})` }] : []),
          ...(poolCnt ? [{ key: "equivalence_class", label: `Pools (${poolCnt})` }] : []),
          ...(ideaCnt ? [{ key: "idea", label: `Ideas (${ideaCnt})` }] : [])
        ],
        searchId: "thResPickerSearch",
        placeholder: "Search participants, assets, swap pools, or sub-ideas…",
        emptyText: "No matching resources.",
        onChange: (keys) => {
          thoughtUiState.composerResourceKeys = new Set(keys);
        }
      });
    } else if (thPickerHost && attachableResources.length) {
      thPickerHost.innerHTML = `<div class="thought-res-chip-list">${attachableResources.map((r) => {
        const active = thoughtUiState.composerResourceKeys.has(r.key);
        return `<button type="button" class="thought-res-chip ${active ? "is-selected" : ""}" data-th-composer-res="${_esc(ctx, r.key)}" aria-pressed="${active ? "true" : "false"}">${_esc(ctx, r.label)}</button>`;
      }).join("")}</div>`;
      thPickerHost.querySelectorAll("[data-th-composer-res]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const rk = btn.dataset.thComposerRes;
          if (!rk) return;
          if (thoughtUiState.composerResourceKeys.has(rk)) thoughtUiState.composerResourceKeys.delete(rk);
          else thoughtUiState.composerResourceKeys.add(rk);
          const isSel = thoughtUiState.composerResourceKeys.has(rk);
          btn.classList.toggle("is-selected", isSel);
          btn.setAttribute("aria-pressed", isSel ? "true" : "false");
        });
      });
    }

    document.getElementById("thOpenPatternsBtn")?.addEventListener("click", () => {
      root.VentureAppHooks?.().switchTab("patterns");
    });

    document.getElementById("thSynthesizeBtn")?.addEventListener("click", () => {
      const ids = [...thoughtUiState.selectedIds];
      const constraintOverrides = _getLiveConstraintOverrides(ctx);
      if (root.VentureQueueUI && typeof root.VentureQueueUI.enqueueResearchJob === "function") {
        root.VentureQueueUI.enqueueResearchJob(ctx, { jobType: "synthesize_thoughts", thoughtIds: ids, constraintOverrides }, callbacks);
      } else {
        openCompiledPromptModal(
          ctx,
          "Spark-to-Opportunity Gemini Synthesis Prompt",
          "/api/gemini/prompt/thoughts",
          { thoughtIds: ids, constraintOverrides },
          callbacks
        );
      }
    });
    document.getElementById("thInspectPromptBtn")?.addEventListener("click", () => {
      const ids = [...thoughtUiState.selectedIds];
      openCompiledPromptModal(
        ctx,
        "Spark-to-Opportunity Gemini Synthesis Prompt",
        "/api/gemini/prompt/thoughts",
        { thoughtIds: ids, constraintOverrides: _getLiveConstraintOverrides(ctx) },
        callbacks
      );
    });

    document.getElementById("thoughtQuickForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const title = document.getElementById("thTitleInput")?.value.trim();
      const body = document.getElementById("thBodyInput")?.value.trim() || "";
      const kind = document.getElementById("thKindSelect")?.value || "spark";
      const energyScore = Number(document.getElementById("thEnergySelect")?.value || 4);
      const tagsRaw = document.getElementById("thTagsInput")?.value || "";
      const tags = tagsRaw.split(",").map((x) => x.trim().toLowerCase()).filter(Boolean);
      const linkedIdea = document.getElementById("thLinkIdeaSelect")?.value || "";
      const linkedResourceKeys = [...thoughtUiState.composerResourceKeys];
      if (!title) return;
      const res = await fetch("/api/thoughts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title,
          body,
          kind,
          energyScore,
          tags,
          status: linkedIdea ? "incubating" : "raw",
          linkedIdeaIds: linkedIdea ? [linkedIdea] : [],
          linkedResourceKeys
        })
      });
      if (res.ok && callbacks?.onReloadDecisionState) {
        thoughtUiState.composerResourceKeys.clear();
        await callbacks.onReloadDecisionState();
        root.VentureToast?.("Saved thought to Inbox.", "ok");
      }
    });

    host.querySelectorAll("[data-th-status]").forEach((btn) => {
      btn.addEventListener("click", () => {
        thoughtUiState.statusFilter = btn.dataset.thStatus;
        renderThoughtsView(ctx, callbacks);
      });
    });

    document.getElementById("thKindFilterSelect")?.addEventListener("change", (e) => {
      thoughtUiState.kindFilter = e.target.value;
      renderThoughtsView(ctx, callbacks);
    });

    host.querySelectorAll("[data-th-check]").forEach((chk) => {
      chk.addEventListener("change", () => {
        if (chk.checked) thoughtUiState.selectedIds.add(chk.dataset.thCheck);
        else thoughtUiState.selectedIds.delete(chk.dataset.thCheck);
        renderThoughtsView(ctx, callbacks);
      });
    });

    host.querySelectorAll("[data-th-promote]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const tid = btn.dataset.thPromote;
        const th = allThoughts.find((x) => x.id === tid);
        if (th) openPromoteThoughtModal(ctx, th, callbacks);
      });
    });

    host.querySelectorAll("[data-th-link]").forEach((btn) => {
      btn.addEventListener("click", () => {
        openIdeaLinkModal(ctx, { sourceType: "thought", sourceId: btn.dataset.thLink }, callbacks);
      });
    });

    host.querySelectorAll("[data-th-open-idea]").forEach((btn) => {
      btn.addEventListener("click", () => _openOppDrawer(ctx, btn.dataset.thOpenIdea, callbacks));
    });

    host.querySelectorAll("[data-th-detach-res]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const [tid, ...rkParts] = (btn.dataset.thDetachRes || "").split("|");
        const rk = rkParts.join("|");
        const th = allThoughts.find((x) => x.id === tid);
        if (!th || !rk) return;
        const nextKeys = (th.linkedResourceKeys || []).filter((k) => k !== rk);
        if (typeof ctx.attachThoughtResources === "function") {
          await ctx.attachThoughtResources(tid, nextKeys);
        } else {
          const res = await fetch("/api/thoughts", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ ...th, linkedResourceKeys: nextKeys })
          });
          if (res.ok && callbacks?.onReloadDecisionState) await callbacks.onReloadDecisionState();
        }
      });
    });

    host.querySelectorAll("[data-th-attach-btn]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const tid = btn.dataset.thAttachBtn;
        const sel = host.querySelector(`[data-th-attach-select="${tid}"]`);
        const rk = sel?.value || "";
        const th = allThoughts.find((x) => x.id === tid);
        if (!th || !rk) return;
        const nextKeys = Array.from(new Set([...(th.linkedResourceKeys || []), rk]));
        if (typeof ctx.attachThoughtResources === "function") {
          await ctx.attachThoughtResources(tid, nextKeys);
        } else {
          const res = await fetch("/api/thoughts", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ ...th, linkedResourceKeys: nextKeys })
          });
          if (res.ok && callbacks?.onReloadDecisionState) await callbacks.onReloadDecisionState();
        }
      });
    });

    host.querySelectorAll("[data-th-del]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const res = await fetch(`/api/thoughts/${encodeURIComponent(btn.dataset.thDel)}`, { method: "DELETE" });
        if (res.ok && callbacks?.onReloadDecisionState) {
          thoughtUiState.selectedIds.delete(btn.dataset.thDel);
          await callbacks.onReloadDecisionState();
          root.VentureToast?.("Deleted thought.", "info");
        }
      });
    });
  }

  // ---------- 2. PATTERNS & REVENUE CIRCUIT CANVAS (#/patterns) ----------
  function _normalizeCanvasLayoutsList(rawLayouts) {
    if (Array.isArray(rawLayouts)) return rawLayouts;
    if (!rawLayouts || typeof rawLayouts !== "object") return [];
    const out = [];
    for (const [viewKey, nodesMap] of Object.entries(rawLayouts)) {
      if (!nodesMap || typeof nodesMap !== "object") continue;
      if (Array.isArray(nodesMap)) {
        for (const item of nodesMap) {
          if (item && item.nodeKey) out.push({ viewKey, ...item });
        }
      } else {
        for (const [nodeKey, pos] of Object.entries(nodesMap)) {
          if (pos && typeof pos === "object") {
            out.push({ viewKey, nodeKey, x: pos.x, y: pos.y, pinned: pos.pinned !== false });
          }
        }
      }
    }
    return out;
  }

  function _computeClientPatternSummary(ctx) {
    const state = ctx.state || {};
    const Engine = root.VentureEngine;
    const cands = state.candidates || [];
    const thoughts = state.thoughts || [];
    const links = state.ideaLinks || [];
    const evs = state.evidenceLedger || [];
    const sg = state.selfGraph || {};
    const activeCands = cands.filter((c) => !_isKilledOpp(c));
    const activeCandIds = new Set(activeCands.map((c) => c.id));
    const themeMap = new Map();
    const touch = (tg, kind, id) => {
      const k = String(tg || "").trim().toLowerCase();
      if (k.length < 2) return;
      if (!themeMap.has(k)) themeMap.set(k, { theme: k, count: 0, ideaIds: [], thoughtIds: [] });
      const b = themeMap.get(k);
      b.count += 1;
      const arr = kind === "idea" ? b.ideaIds : b.thoughtIds;
      if (!arr.includes(id)) arr.push(id);
    };
    cands.forEach((c) => (c.leverageTags || []).forEach((tg) => touch(tg, "idea", c.id)));
    thoughts.forEach((th) => (th.tags || []).forEach((tg) => touch(tg, "thought", th.id)));
    const recurringThemes = [...themeMap.values()].filter((x) => x.ideaIds.length + x.thoughtIds.length >= 2).sort((a, b) => b.count - a.count);

    const convergenceSweetSpots = activeCands
      .map((c) => {
        const mcda = Engine?.computeOpportunityMcda ? Engine.computeOpportunityMcda(c, sg, evs, state.validationBets, state.profile, state.buyers, state.experiments) : { personal_edge: 50, market_pull: 50, interest_fit: 50, confidence: 20 };
        const ce = Engine?.evaluateSelfGraphConstraints ? Engine.evaluateSelfGraphConstraints(c, sg, state.profile) : { passes: true, advisories: [] };
        const conv = Math.round((0.35 * mcda.market_pull + 0.35 * mcda.personal_edge + 0.30 * (mcda.interest_fit ?? 50)) * 10) / 10;
        return { id: c.id, title: c.name, status: c.oppStatus || "exploring", convergenceScore: conv, market_pull: mcda.market_pull, personal_edge: mcda.personal_edge, interest_fit: mcda.interest_fit ?? 50, passesConstraints: ce.passes, antiGoalWarnings: (ce.advisories || []).map((a) => a.detail) };
      })
      .sort((a, b) => b.convergenceScore - a.convergenceScore);

    const catMap = new Map();
    evs.filter((e) => e.confidence !== "Verified" && Number(e.riskWeight || 3) >= 4).forEach((e) => {
      const rawIds = Array.isArray(e.opportunityIds) && e.opportunityIds.length
        ? e.opportunityIds
        : (e.opportunityId ? [e.opportunityId] : []);
      const linkedActiveIds = rawIds.filter((oid) => activeCandIds.has(oid));
      if (!linkedActiveIds.length) return;
      if (!catMap.has(e.category)) catMap.set(e.category, { category: e.category, gapCount: 0, contradictions: 0, ideaIds: [] });
      const b = catMap.get(e.category);
      b.gapCount += 1;
      if (e.confidence === "Contradicted") b.contradictions += 1;
      linkedActiveIds.forEach((oid) => {
        if (!b.ideaIds.includes(oid)) b.ideaIds.push(oid);
      });
    });

    const sharedLeverage = [];
    [
      ["interest", sg.interests || []],
      ["skill", sg.verifiableSkills || []],
      ["asset", sg.ownedAssets || []],
      ["network", sg.socialAgency || []]
    ].forEach(([tp, pool]) => {
      pool.forEach((item) => {
        const lbl = typeof item === "object" ? (item.name || item.network || "") : String(item || "");
        const toks = lbl.toLowerCase().match(/[a-z0-9]{3,}/g) || [];
        const filteredToks = toks.filter((w) => !["and", "the", "for", "with"].includes(w));
        if (!filteredToks.length) return;
        const matched = activeCands
          .filter((c) => {
            const hay = `${c.name || ""} ${c.whatItIs || ""} ${(c.leverageTags || []).join(" ")}`.toLowerCase();
            return filteredToks.some((t) => hay.includes(t));
          })
          .map((c) => c.id);
        if (matched.length >= 2) {
          sharedLeverage.push({ type: tp, label: lbl, ideaIds: matched, count: matched.length });
        }
      });
    });

    const resGraph = ctx.resourceGraph || null;
    const circuitEvaluations = Engine && typeof Engine.evaluateAllCircuits === "function"
      ? Engine.evaluateAllCircuits({
          candidates: cands,
          entities: state.entities || [],
          resources: state.resources || [],
          equivalenceClasses: state.equivalenceClasses || [],
          stageAssignments: state.stageAssignments || [],
          circuitFlows: state.circuitFlows || [],
          profile: state.profile || {},
          selfGraph: sg,
          meta: ctx.meta || {}
        })
      : {};

    return {
      recurringThemes,
      convergenceSweetSpots,
      sharedLeverage,
      blindSpotPatterns: [...catMap.values()],
      resourceIntelligence: resGraph,
      circuitFlows: state.circuitFlows || [],
      canvasLayouts: _normalizeCanvasLayoutsList(state.canvasLayouts),
      circuitEvaluations,
      graph: { nodes: [], edges: [] }
    };
  }

  function _fallbackBuildCanvasModel(ctx, pat, uiState) {
    const state = ctx.state || {};
    const cands = state.candidates || [];
    const thoughts = (state.thoughts || []).filter((t) => t.status !== "archived");
    const entities = state.entities || [];
    const resources = state.resources || [];
    const eqClasses = state.equivalenceClasses || [];
    const explicitFlows = state.circuitFlows || pat?.circuitFlows || [];
    const mode = uiState.mode || "circuit";
    const nodes = [
      ...cands.map((c) => ({
        nodeKey: `idea:${c.id}`,
        type: "idea",
        id: c.id,
        label: c.name || c.id,
        shortLabel: (c.name || c.id).slice(0, 24),
        status: _isKilledOpp(c) ? "killed" : (c.oppStatus || "exploring"),
        verdict: pat?.circuitEvaluations?.[c.id]?.verdict || "",
        x: 420,
        y: 220,
        degree: 0
      })),
      ...thoughts.map((t) => ({
        nodeKey: `thought:${t.id}`,
        type: "thought",
        id: t.id,
        label: t.title || t.id,
        shortLabel: (t.title || t.id).slice(0, 24),
        status: t.status || "raw",
        x: 160,
        y: 140,
        degree: 0
      })),
      ...entities.map((e) => ({
        nodeKey: `entity:${e.id}`,
        type: "entity",
        id: e.id,
        label: e.name || e.id,
        shortLabel: (e.name || e.id).slice(0, 24),
        status: e.status || "Active",
        x: 160,
        y: 280,
        degree: 0
      })),
      ...resources.map((r) => ({
        nodeKey: `resource:${r.id}`,
        type: "resource",
        id: r.id,
        label: r.name || r.id,
        shortLabel: (r.name || r.id).slice(0, 24),
        status: r.status || "Standalone",
        x: 160,
        y: 360,
        degree: 0
      })),
      ...eqClasses.map((ec) => ({
        nodeKey: `equivalence_class:${ec.id}`,
        type: "equivalence_class",
        id: ec.id,
        label: ec.name || ec.id,
        shortLabel: (ec.name || ec.id).slice(0, 24),
        status: (ec.members || []).length <= 1 ? "SPOF" : "Redundant",
        x: 280,
        y: 220,
        degree: 0
      }))
    ];
    const edges = explicitFlows.map((cf) => ({
      id: cf.id,
      ideaId: cf.ideaId,
      sourceKey: `${cf.fromNodeType}:${cf.fromNodeId}`,
      targetKey: `${cf.toNodeType}:${cf.toNodeId}`,
      flowType: cf.flowType || "material",
      relation: cf.flowType || "material",
      stage: _normStage(cf.stage, "pilot"),
      label: cf.label || _humanizeLabel(cf.flowType || "material"),
      isCircuitFlow: true,
      isInferred: false
    }));
    const firstActive = cands.find((c) => !_isKilledOpp(c)) || cands[0];
    return {
      mode,
      focusIdeaId: uiState.focusIdeaId || firstActive?.id || "",
      viewKey: mode === "focus" && (uiState.focusIdeaId || firstActive?.id) ? `focus:${uiState.focusIdeaId || firstActive?.id}` : mode,
      nodes,
      edges,
      compounds: [],
      quadrantBounds: { xAxis: uiState.xAxis || "personal_edge", yAxis: uiState.yAxis || "market_pull" },
      circuitVerdictByIdea: pat?.circuitEvaluations || {},
      shockOverlay: uiState.shockOverlay || null,
      metrics: { nodeCount: nodes.length, edgeCount: edges.length, compoundCount: 0, closedCount: 0, fragileCount: 0, stalledCount: 0, openCount: 0, pinnedCount: 0, explicitFlowCount: explicitFlows.length }
    };
  }

  function _fallbackMountCanvas(stageEl, model) {
    if (!stageEl || !model) return null;
    stageEl.setAttribute("data-kg-mode", model.mode);
    stageEl.setAttribute("data-kg-node-count", String(model.nodes.length));
    stageEl.setAttribute("data-kg-edge-count", String(model.edges.length));
    const cyHost = stageEl.querySelector("#kgCyContainer");
    if (cyHost) {
      cyHost.setAttribute("data-kg-mode", model.mode);
      cyHost.setAttribute("data-kg-node-count", String(model.nodes.length));
      cyHost.setAttribute("data-kg-edge-count", String(model.edges.length));
    }
    const overlaySlot = stageEl.querySelector(".kg-canvas-overlays");
    if (overlaySlot) {
      overlaySlot.innerHTML = model.mode === "quadrants" ? `
        <div class="kg-quad-backdrop" aria-hidden="true">
          <div class="kg-quad-zone kg-quad-zone-amber"><span class="kg-quad-lbl kg-quad-amber">HIGH PULL · BUILD EDGE</span></div>
          <div class="kg-quad-zone kg-quad-zone-sweet"><span class="kg-quad-lbl kg-quad-sweet">FEASIBLE SWEET SPOT</span></div>
          <div class="kg-quad-zone kg-quad-zone-low"><span class="kg-quad-lbl kg-quad-low">LOW FEASIBILITY / DEFER</span></div>
          <div class="kg-quad-zone kg-quad-zone-cyan"><span class="kg-quad-lbl kg-quad-cyan">HIGH EDGE · VALIDATE PULL</span></div>
        </div>` : "";
    }
    const mirrorHost = stageEl.querySelector(".kg-semantic-mirror");
    if (mirrorHost) {
      const shock = model.shockOverlay || null;
      const shockIdeas = new Map((shock?.affectedIdeas || []).map((a) => [a.ideaId, a.mitigationStatus]));
      const shockTargetKey = shock?.target?.nodeKey || "";
      mirrorHost.innerHTML = (model.nodes || []).map((n) => {
        let st = "";
        if (shock) {
          if (n.type === "idea" && shockIdeas.has(n.id)) {
            st = shockIdeas.get(n.id) === "tripped" ? "tripped" : "mitigated";
          } else if (n.nodeKey === shockTargetKey || (shock.affectedNodeKeys || []).includes(n.nodeKey)) {
            st = (shock.affectedIdeas || []).some((a) => a.mitigationStatus === "tripped") ? "tripped" : "mitigated";
          }
        }
        return `<div class="kg-node${st ? ` is-shock-${st}` : ""}"${st ? ` data-kg-shock="${st}"` : ""} data-kg-key="${_esc(null, n.nodeKey)}" data-kg-type="${_esc(null, n.type)}" data-kg-id="${_esc(null, n.id)}" data-kg-x="${Number(n.x || 0).toFixed(1)}" data-kg-y="${Number(n.y || 0).toFixed(1)}" data-kg-label="${_esc(null, n.label)}">${_esc(null, n.shortLabel)}</div>`;
      }).join("");
    }
    return { setZoom: () => 1, zoomIn: () => 1, zoomOut: () => 1, resetZoom: () => 1, searchHighlight: () => {} };
  }

  function _renderCircuitLegendHtml() {
    return `
      <div class="kg-hud-legend" aria-label="Circuit graph legend">
        <div class="kg-legend-row">
          <span class="kg-legend-title">Verdicts</span>
          <span class="kg-leg-item"><span class="kg-leg-swatch" style="background:var(--verdict-closed-profitable)"></span>Closed · Profitable</span>
          <span class="kg-leg-item"><span class="kg-leg-swatch" style="background:var(--verdict-internal-satisfied)"></span>Closed · Internal Sub-Idea</span>
          <span class="kg-leg-item"><span class="kg-leg-swatch" style="background:var(--verdict-closed-fragile)"></span>Closed · Fragile</span>
          <span class="kg-leg-item"><span class="kg-leg-swatch" style="background:var(--verdict-cash-stalled)"></span>Cash Stalled / No Supply</span>
          <span class="kg-leg-item"><span class="kg-leg-swatch" style="background:var(--verdict-open-demand)"></span>Open · No Demand</span>
        </div>
        <div class="kg-legend-row">
          <span class="kg-legend-title">Flows</span>
          <span class="kg-leg-item"><span class="kg-leg-swatch" style="background:var(--flow-material)"></span>Material</span>
          <span class="kg-leg-item"><span class="kg-leg-swatch" style="background:var(--flow-agency)"></span>Agency</span>
          <span class="kg-leg-item"><span class="kg-leg-swatch" style="background:var(--flow-data)"></span>Data</span>
          <span class="kg-leg-item"><span class="kg-leg-swatch" style="background:var(--flow-capital)"></span>Capital</span>
          <span class="kg-leg-item"><span class="kg-leg-swatch" style="background:var(--flow-revenue)"></span>Revenue</span>
        </div>
      </div>
    `;
  }

  function _findNodeInModelOrState(ctx, model, nodeKey) {
    if (!nodeKey) return null;
    const fromModel = (model?.nodes || []).find((n) => n.nodeKey === nodeKey);
    if (fromModel) return fromModel;
    const idx = nodeKey.indexOf(":");
    if (idx <= 0) return null;
    const type = nodeKey.slice(0, idx);
    const id = nodeKey.slice(idx + 1);
    return { nodeKey, type, id, label: _resolveItemTitle(ctx, type, id), shortLabel: _resolveItemTitle(ctx, type, id) };
  }

  function _renderFloatingPillBarHtml(ctx, model) {
    const keys = patternUiState.selectedNodeKeys || [];
    if (!keys.length) return "";
    if (keys.length >= 2) {
      return `
        <span class="kg-pill-selection-lbl">${keys.length} nodes selected</span>
        <button type="button" class="btn btn-xs btn-primary mono" data-kg-act="derive-from-selection">${_ico("layers", 12)} Derive Circuit</button>
        <button type="button" class="btn btn-xs btn-ghost mono" data-kg-act="group-swap-pool">${_ico("swap", 12)} Group Swap Pool</button>
        <button type="button" class="btn btn-xs btn-ghost mono" data-kg-act="investigate-subgraph">${_ico("sparkle", 12)} Investigate</button>
        <button type="button" class="icon-close mono" data-kg-act="clear-selection" aria-label="Clear selection">${_ico("x", 12)}</button>
      `;
    }
    const node = _findNodeInModelOrState(ctx, model, keys[0]);
    if (!node) return "";
    const lbl = node.shortLabel || node.label || node.id;
    let btns = "";
    if (node.type === "idea") {
      btns = `
        <button type="button" class="btn btn-xs btn-primary mono" data-kg-act="open-circuit">${_ico("compass", 12)} Open Circuit</button>
        <button type="button" class="btn btn-xs btn-ghost mono" data-kg-act="use-sub-idea">${_ico("layers", 12)} Use as Sub-Idea</button>
        <button type="button" class="btn btn-xs btn-ghost mono" data-kg-act="derive-idea">${_ico("arrow-right", 12)} Derive Idea</button>
        <button type="button" class="btn btn-xs btn-ghost mono" data-kg-act="investigate">${_ico("sparkle", 12)} Investigate</button>
        <button type="button" class="btn btn-xs btn-ghost mono" data-kg-act="add-thought">${_ico("plus", 12)} Thought</button>
      `;
    } else if (node.type === "thought") {
      btns = `
        <button type="button" class="btn btn-xs btn-primary mono" data-kg-act="promote-thought">${_ico("arrow-right", 12)} Promote to Idea</button>
        <button type="button" class="btn btn-xs btn-ghost mono" data-kg-act="attach-resource">${_ico("link", 12)} Attach Resource</button>
        <button type="button" class="btn btn-xs btn-ghost mono" data-kg-act="investigate">${_ico("sparkle", 12)} Investigate</button>
      `;
    } else {
      btns = `
        <button type="button" class="btn btn-xs btn-ghost mono" data-kg-act="add-thought">${_ico("plus", 12)} Thought</button>
        <button type="button" class="btn btn-xs btn-primary mono" data-kg-act="derive-idea">${_ico("lightbulb", 12)} Derive Idea</button>
        <button type="button" class="btn btn-xs btn-ghost mono" data-kg-act="investigate">${_ico("sparkle", 12)} Investigate</button>
        <button type="button" class="btn btn-xs btn-ghost mono" data-kg-act="wire-flow">${_ico("arrow-right", 12)} Wire Flow</button>
        <button type="button" class="btn btn-xs btn-ghost mono" data-kg-act="swap-equiv">${_ico("swap", 12)} Swap Peer</button>
      `;
    }
    return `
      <span class="kg-pill-selection-lbl" title="${_esc(ctx, node.label)}">${_esc(ctx, lbl)}</span>
      ${btns}
      <button type="button" class="icon-close mono" data-kg-act="clear-selection" aria-label="Clear selection">${_ico("x", 12)}</button>
    `;
  }

  function _renderWireFlowPopoverHtml(ctx, model) {
    if (!patternUiState.wirePopoverOpen) return "";
    const state = ctx.state || {};
    const cands = (state.candidates || []).filter((c) => !_isKilledOpp(c));
    const allNodes = model?.nodes || [];
    const nodeChoices = allNodes.length
      ? allNodes.map((n) => ({ key: n.nodeKey, label: `${_humanizeLabel(n.type)}: ${n.label}` }))
      : _listAttachableResources(ctx).map((r) => ({ key: r.key, label: r.label }));

    const srcKey = patternUiState.wiringSourceKey || (nodeChoices[0]?.key || "");
    const tgtKey = patternUiState.wiringTargetKey || (nodeChoices.find((n) => n.key !== srcKey)?.key || "");
    const editingFlow = patternUiState.editingFlowId
      ? (state.circuitFlows || []).find((cf) => cf.id === patternUiState.editingFlowId)
      : null;

    let defaultIdeaId = editingFlow?.ideaId || patternUiState.focusIdeaId || "";
    if (!defaultIdeaId && srcKey.startsWith("idea:")) defaultIdeaId = srcKey.slice(5);
    if (!defaultIdeaId && tgtKey.startsWith("idea:")) defaultIdeaId = tgtKey.slice(5);
    if (!defaultIdeaId) defaultIdeaId = cands[0]?.id || "";

    const _isEquipResourceKey = (nk) => {
      if (!nk || !String(nk).startsWith("resource:")) return false;
      const rid = String(nk).slice(9);
      const rObj = (state.resources || []).find((x) => x && x.id === rid);
      const cat = String(rObj?.category || "").toLowerCase();
      return cat === "equipment" || cat === "facility" || cat === "tooling" || cat === "capital_facility";
    };
    const isEquipEndpoint = _isEquipResourceKey(srcKey) || _isEquipResourceKey(tgtKey);
    const curFlowType = editingFlow?.flowType || (isEquipEndpoint ? "capital" : "material");
    const curStage = _normStage(editingFlow?.stage || "build", "build");
    const curSym = (ctx && ctx.currencySymbol) || "$";
    const toDispVal = (v) => (ctx && typeof ctx.toDisplayMoney === "function" ? ctx.toDisplayMoney(v) : v);
    const curUnitVal = editingFlow ? toDispVal(Number(editingFlow.unitValueUsd || 0)) : 0;
    const curLatency = editingFlow ? Number(editingFlow.latencyDays || 0) : 0;
    const curPaymentTerms = editingFlow ? Number(editingFlow.paymentTermsDays ?? editingFlow.payment_terms_days ?? 0) : 0;
    const curDepositPct = editingFlow ? Number(editingFlow.upfrontDepositPct ?? editingFlow.upfront_deposit_pct ?? 0) : 0;
    const curCadence = String(editingFlow?.billingCadence || editingFlow?.billing_cadence || "one_time");
    const curLabel = editingFlow?.label || "";

    return `
      <form id="kgWireFlowForm" class="modal-form">
        <input type="hidden" id="kgWireFlowId" value="${_esc(ctx, editingFlow?.id || "")}" />
        <div class="bet-resolve-head">
          <strong class="mono">${editingFlow ? "Edit Circuit Flow" : "Wire Directed Circuit Flow"}</strong>
          <button type="button" class="icon-close mono" id="kgWireCancelBtn" aria-label="Close edge wiring popover">${_ico("x", 13)}</button>
        </div>
        <div class="mono-dim micro-meta">Click any target node on the canvas or pick endpoints below.</div>
        <div class="kg-wire-popover-grid">
          <label class="kg-ctrl-select"><span>Source</span>
            <select id="kgWireSourceSelect" required>
              ${nodeChoices.map((n) => `<option value="${_esc(ctx, n.key)}" ${n.key === srcKey ? "selected" : ""}>${_esc(ctx, n.label)}</option>`).join("")}
            </select>
          </label>
          <label class="kg-ctrl-select"><span>Target</span>
            <select id="kgWireTargetSelect" required>
              ${nodeChoices.map((n) => `<option value="${_esc(ctx, n.key)}" ${n.key === tgtKey ? "selected" : ""}>${_esc(ctx, n.label)}</option>`).join("")}
            </select>
          </label>
        </div>
        <label class="kg-ctrl-select"><span>Target Idea Context</span>
          <select id="kgWireIdeaContextSelect" required>
            ${cands.length
              ? cands.map((c) => `<option value="${_esc(ctx, c.id)}" ${c.id === defaultIdeaId ? "selected" : ""}>${_esc(ctx, c.name)}</option>`).join("")
              : `<option value="">No active ideas yet</option>`}
          </select>
        </label>
        <div class="kg-wire-popover-grid">
          <label class="kg-ctrl-select"><span>Flow Type</span>
            <select id="kgWireFlowTypeSelect">
              ${FLOW_TYPE_OPTIONS.map((ft) => `<option value="${ft.key}" ${ft.key === curFlowType ? "selected" : ""}>${_esc(ctx, ft.label)}</option>`).join("")}
            </select>
          </label>
          <label class="kg-ctrl-select"><span>Stage</span>
            <select id="kgWireStageSelect">
              ${CANONICAL_STAGES.map((st) => `<option value="${st.key}" ${st.key === curStage ? "selected" : ""}>${_esc(ctx, st.label)}</option>`).join("")}
            </select>
          </label>
        </div>
        <div class="det-guardrail-banner" id="kgWireEquipWarn" ${isEquipEndpoint && curFlowType === "material" ? "" : "hidden"}>
          <span>${_ico("alert", 12)} Equipment assets are one-time CapEx — use <strong>Capital</strong> flow instead of per-unit Material.</span>
        </div>
        <div class="kg-wire-popover-grid">
          <label class="kg-ctrl-select"><span>${_esc(ctx, curSym)}/unit</span>
            <input type="number" id="kgWireUnitValueInput" min="0" step="any" value="${curUnitVal}" />
          </label>
          <label class="kg-ctrl-select"><span>Lead Days</span>
            <input type="number" id="kgWireLatencyInput" min="0" step="1" value="${curLatency}" />
          </label>
        </div>
        <div class="kg-wire-popover-grid-3">
          <label class="kg-ctrl-select"><span>Payment Terms (d)</span>
            <input type="number" id="kgWirePaymentTermsInput" name="paymentTermsDays" min="0" max="365" step="1" value="${curPaymentTerms}" />
          </label>
          <label class="kg-ctrl-select"><span>Upfront Deposit (%)</span>
            <input type="number" id="kgWireDepositPctInput" name="upfrontDepositPct" min="0" max="100" step="1" value="${curDepositPct}" />
          </label>
          <label class="kg-ctrl-select"><span>Billing Cadence</span>
            <select id="kgWireCadenceSelect" name="billingCadence">
              <option value="one_time" ${curCadence === "one_time" ? "selected" : ""}>One-Time</option>
              <option value="monthly" ${curCadence === "monthly" ? "selected" : ""}>Monthly</option>
              <option value="annual" ${curCadence === "annual" ? "selected" : ""}>Annual</option>
            </select>
          </label>
        </div>
        <label class="kg-ctrl-select"><span>Edge Label (Optional)</span>
          <input type="text" id="kgWireLabelInput" value="${_esc(ctx, curLabel)}" placeholder="e.g., CNC Enclosure Supply" />
        </label>
        <div class="dialog-actions">
          <button type="button" class="btn btn-xs btn-ghost mono" id="kgWireCancelFooterBtn">Cancel</button>
          <button type="submit" class="btn btn-xs btn-primary mono" id="kgWireSubmitBtn">${editingFlow ? "Update Flow" : "Wire Flow"}</button>
        </div>
      </form>
    `;
  }

  function _computeDrawerVarianceFallback(ideaId, ctx) {
    const state = ctx?.state || {};
    const entitiesById = new Map((state.entities || []).map((e) => [e.id, e]));
    const sas = (state.stageAssignments || []).filter((sa) => sa && sa.ideaId === ideaId);
    const hops = sas.map((sa) => {
      const modCost = Math.max(0, Number(sa.costEstimate || 0));
      const ent = sa.assigneeType === "entity" ? entitiesById.get(sa.assigneeId) : null;
      const modLead = ent ? Math.max(0, Number(ent.leadTimeDays || 0)) : 0;
      const actCost = sa.actualUnitCost != null && String(sa.actualUnitCost).trim() !== "" ? Number(sa.actualUnitCost) : null;
      const actLead = sa.actualLeadDays != null && String(sa.actualLeadDays).trim() !== "" ? Number(sa.actualLeadDays) : null;
      const hasActualCost = actCost !== null && Number.isFinite(actCost);
      const hasActualLead = actLead !== null && Number.isFinite(actLead);
      return {
        assignmentId: sa.id,
        modeledCostUsd: modCost,
        effectiveCostUsd: hasActualCost ? actCost : modCost,
        hasActualCost,
        hasActualLead,
        leadTimeVarianceDays: hasActualLead ? Math.round((actLead - modLead) * 10) / 10 : 0
      };
    });
    const totMod = hops.reduce((s, h) => s + h.modeledCostUsd, 0);
    const totAct = hops.reduce((s, h) => s + h.effectiveCostUsd, 0);
    const calMod = hops.filter((h) => h.hasActualCost).reduce((s, h) => s + h.modeledCostUsd, 0);
    const calCnt = hops.filter((h) => h.hasActualCost || h.hasActualLead).length;
    const calibrationPct = totMod > 0 ? Math.round((calMod / totMod) * 1000) / 10 : (hops.length ? Math.round((calCnt / hops.length) * 1000) / 10 : 0);
    const netCostDriftPct = totMod > 0 ? Math.round(((totAct - totMod) / totMod) * 1000) / 10 : (totAct > 0 ? 100 : 0);
    return { ok: true, ideaId, calibrationPct, netCostDriftPct, hops };
  }

  function _fallbackSimulateShock(nodeType, nodeId, shockType, magnitude, ctx) {
    const state = ctx?.state || {};
    const cands = state.candidates || [];
    const entities = state.entities || [];
    const resources = state.resources || [];
    const eqClasses = state.equivalenceClasses || [];
    const stageAssignments = state.stageAssignments || [];
    const circuitFlows = state.circuitFlows || [];
    const candMap = new Map(cands.map((c) => [c.id, c]));
    const eqMap = new Map(eqClasses.map((ec) => [ec.id, ec]));
    const entMap = new Map(entities.map((e) => [e.id, e]));
    const resMap = new Map(resources.map((r) => [r.id, r]));
    const nodeObj = nodeType === "entity" ? entMap.get(nodeId) : (nodeType === "resource" ? resMap.get(nodeId) : candMap.get(nodeId));

    const directIds = new Set();
    const affectedSlots = [];
    const failoverPlan = [];
    if (nodeType === "idea" && candMap.has(nodeId)) directIds.add(nodeId);
    for (const sa of stageAssignments) {
      if (!sa || sa.status === "salvaged" || sa.status === "replaced") continue;
      if (sa.assigneeType === nodeType && sa.assigneeId === nodeId) {
        directIds.add(sa.ideaId);
        const ec = sa.equivalenceClassId ? eqMap.get(sa.equivalenceClassId) : null;
        const backup = (ec?.members || []).find((m) => `${m.memberType}:${m.memberId}` !== `${nodeType}:${nodeId}`);
        const backupName = backup
          ? (backup.memberType === "entity" ? entMap.get(backup.memberId)?.name : backup.memberType === "resource" ? resMap.get(backup.memberId)?.name : candMap.get(backup.memberId)?.name) || backup.memberId
          : "";
        affectedSlots.push({
          assignmentId: sa.id,
          ideaId: sa.ideaId,
          stage: sa.stage || "build",
          poolId: sa.equivalenceClassId || "",
          beforeVerdict: "ACTIVE",
          afterVerdict: backup ? "MITIGATED" : "OPEN_NO_SUPPLY",
          failoverAvailable: Boolean(backup),
          recommendedBackupType: backup?.memberType || "",
          recommendedBackupId: backup?.memberId || "",
          recommendedBackupName: backupName
        });
        if (backup) {
          failoverPlan.push({
            assignmentId: sa.id,
            ideaId: sa.ideaId,
            stage: sa.stage || "build",
            poolId: sa.equivalenceClassId || "",
            oldAssigneeType: nodeType,
            oldAssigneeId: nodeId,
            newAssigneeType: backup.memberType,
            newAssigneeId: backup.memberId,
            newAssigneeName: backupName
          });
        }
      }
    }
    for (const cf of circuitFlows) {
      if ((cf.fromNodeType === nodeType && cf.fromNodeId === nodeId) || (cf.toNodeType === nodeType && cf.toNodeId === nodeId)) {
        if (cf.ideaId) directIds.add(cf.ideaId);
      }
    }
    const queue = [...directIds];
    const seenIdeas = new Set(queue);
    while (queue.length) {
      const subId = queue.shift();
      for (const sa of stageAssignments) {
        if (sa?.assigneeType === "idea" && sa.assigneeId === subId && !seenIdeas.has(sa.ideaId)) {
          seenIdeas.add(sa.ideaId);
          queue.push(sa.ideaId);
        }
      }
    }
    const activeCands = cands.filter((c) => !_isKilledOpp(c));
    const affectedIdeas = [];
    let unmitRev = 0;
    let mitRev = 0;
    for (const iid of Array.from(seenIdeas).sort()) {
      const c = candMap.get(iid);
      if (!c || _isKilledOpp(c)) continue;
      const rev = Math.max(0, Number(c.econ?.sellPrice || 0) * Number(c.econ?.targetMonthlyUnits || 0));
      const hasBackup = affectedSlots.some((s) => s.ideaId === iid && s.failoverAvailable);
      unmitRev += rev;
      if (!hasBackup && shockType === "offline") mitRev += rev;
      affectedIdeas.push({
        ideaId: iid,
        ideaTitle: c.name || iid,
        isDirectHit: directIds.has(iid),
        hopDepth: directIds.has(iid) ? 0 : 1,
        beforeVerdict: "ACTIVE",
        afterVerdict: (shockType === "offline" && !hasBackup) ? "OPEN_NO_SUPPLY" : "MITIGATED",
        mitigationStatus: (shockType === "offline" && !hasBackup) ? "tripped" : (hasBackup ? "mitigated" : "degraded"),
        unmitigatedRevenueAtRiskUsd: Math.round(rev),
        mitigatedRevenueAtRiskUsd: (shockType === "offline" && !hasBackup) ? Math.round(rev) : 0
      });
    }
    const score = activeCands.length ? Math.min(100, Math.round((affectedIdeas.length / activeCands.length) * 55 + (mitRev > 0 ? 35 : 0))) : 0;
    return {
      ok: true,
      target: { nodeType, nodeId, nodeName: nodeObj?.name || nodeId, nodeKey: `${nodeType}:${nodeId}` },
      shockType,
      magnitude,
      autoFailover: true,
      blastRadiusScore: score,
      affectedIdeaIds: affectedIdeas.map((a) => a.ideaId),
      affectedNodeKeys: [`${nodeType}:${nodeId}`, ...affectedIdeas.map((a) => `idea:${a.ideaId}`)],
      monthlyRevenueAtRiskUsd: Math.round(mitRev),
      unmitigatedMonthlyRevenueAtRiskUsd: Math.round(unmitRev),
      mitigatedMonthlyRevenueAtRiskUsd: Math.round(mitRev),
      affectedIdeas,
      affectedSlots,
      failoverPlan
    };
  }

  function _computeClientSequencePlanFallback(ctx, options = {}) {
    const state = ctx?.state || {};
    const Engine = root.VentureEngine;
    const sg = (typeof ctx?.getEffectiveSelfGraph === "function" ? ctx.getEffectiveSelfGraph() : null) || state.selfGraph || {};
    if (Engine && typeof Engine.computePortfolioSequencePlan === "function") {
      return Engine.computePortfolioSequencePlan(
        {
          candidates: state.candidates || [],
          entities: state.entities || [],
          resources: state.resources || [],
          equivalenceClasses: state.equivalenceClasses || [],
          stageAssignments: state.stageAssignments || [],
          circuitFlows: state.circuitFlows || [],
          evidenceLedger: state.evidenceLedger || [],
          validationBets: state.validationBets || [],
          buyers: state.buyers || [],
          experiments: state.experiments || [],
          profile: state.profile || {},
          selfGraph: sg,
          meta: ctx?.meta || {}
        },
        options,
        ctx?.meta || {}
      );
    }

    const horizonMonths = Math.max(1, Math.min(36, Math.round(Number(options.horizonMonths ?? 12) || 12)));
    const maxConcurrent = Math.max(1, Math.min(10, Math.round(Number(options.maxConcurrentIdeas ?? 2) || 2)));
    const reinvestSurplus = options.reinvestSurplus !== false;
    const capCeil = Math.max(0, Number(sg.capitalCeiling ?? 25000));
    const hrsAvail = Math.max(1, Number(sg.weeklyHoursAvailable ?? 20));
    const active = (state.candidates || []).filter((c) => !_isKilledOpp(c));
    const selectedSequence = [];
    const excludedIdeas = [];
    let availCash = capCeil;
    let usedHours = 0;
    let waveIdx = 1;
    let sharedCapexAvoidedUsd = 0;
    const seenRes = new Set();

    for (const c of active) {
      const ev = ctx?.decisionState?.circuitEvaluations?.[c.id] || null;
      const verdict = ev?.verdict || "";
      if (verdict === "OPEN_NO_SUPPLY" || verdict === "OPEN_NO_DEMAND") {
        excludedIdeas.push({ ideaId: c.id, ideaTitle: c.name || c.id, reason: "unclosed_circuit", detail: `Circuit verdict is ${verdict}.` });
        continue;
      }
      const hrs = Math.max(0, Number(c.requiredWeeklyHours || c.weeklyHours || 10));
      const rawCapex = Math.max(0, Number(ev?.circuitCapex ?? c.econ?.capex ?? 0));
      const amortizedSavings = Number(ev?.amortizedCapexSavings || 0);
      const itemKeys = ((c.resources?.capexItems || []).map((it) => String(it.name || "").toLowerCase())).filter(Boolean);
      let avoided = 0;
      for (const k of itemKeys) {
        if (seenRes.has(k)) avoided += Math.round(rawCapex * 0.25);
        else seenRes.add(k);
      }
      if (amortizedSavings > 0 && seenRes.size > 1) avoided = Math.max(avoided, amortizedSavings);
      const effCapex = Math.max(0, rawCapex - avoided);
      const margin = ev ? Number(ev.impliedContributionMargin || 0) : Math.max(0, Number(c.econ?.sellPrice || 0) - Number(c.econ?.landedBom || 0));
      const units = Math.max(0, Number(c.econ?.targetMonthlyUnits || 0));
      const monthlyNet = Math.round(margin * units);

      if (usedHours + hrs > hrsAvail) {
        excludedIdeas.push({ ideaId: c.id, ideaTitle: c.name || c.id, reason: "hours_cap", detail: `${hrs}h/wk exceeds remaining bandwidth.` });
        continue;
      }
      const startMonth = selectedSequence.length < maxConcurrent ? 1 : Math.min(horizonMonths, 1 + Math.floor(selectedSequence.length / maxConcurrent) * 2);
      if (effCapex > availCash && (!reinvestSurplus || startMonth === 1)) {
        const fmtC = (v) => (ctx && typeof ctx.formatCurrency === "function" ? ctx.formatCurrency(v) : `$${Math.round(Number(v || 0))}`);
        excludedIdeas.push({ ideaId: c.id, ideaTitle: c.name || c.id, reason: "capital_cap", detail: `CapEx ${fmtC(effCapex)} exceeds available capital ${fmtC(Math.round(availCash))}.` });
        continue;
      }
      availCash = Math.max(0, availCash - effCapex + (reinvestSurplus ? monthlyNet : 0));
      usedHours += hrs;
      sharedCapexAvoidedUsd += avoided;
      const rampMonths = Math.max(0, Math.min(horizonMonths - 1, Math.floor(Number(ev?.circuitLeadTimeDays ?? c.paybackDays ?? 30) / 30)));
      selectedSequence.push({
        waveIndex: startMonth === 1 ? 1 : Math.max(2, waveIdx++),
        startMonth,
        liveMonth: Math.min(horizonMonths, startMonth + rampMonths),
        ideaId: c.id,
        ideaTitle: c.name || c.id,
        effectiveCapexUsd: effCapex,
        amortizedSavingsUsd: avoided,
        weeklyHours: hrs,
        monthlyNetContributionUsd: monthlyNet,
        unlocksDownstreamIds: []
      });
    }

    const timeline = [];
    let cumCash = 0;
    let peakDraw = 0;
    let peakHours = 0;
    for (let m = 1; m <= horizonMonths; m += 1) {
      const launching = selectedSequence.filter((w) => w.startMonth === m);
      const activeHere = selectedSequence.filter((w) => w.startMonth <= m);
      const capOut = launching.reduce((s, w) => s + w.effectiveCapexUsd, 0);
      const opIn = activeHere.filter((w) => m >= w.liveMonth).reduce((s, w) => s + w.monthlyNetContributionUsd, 0);
      const hrsHere = activeHere.reduce((s, w) => s + w.weeklyHours, 0);
      const drawAtLaunch = Math.max(0, -(cumCash - capOut));
      const net = Math.round((opIn - capOut) * 100) / 100;
      cumCash = Math.round((cumCash + net) * 100) / 100;
      peakDraw = Math.max(peakDraw, drawAtLaunch, Math.max(0, -cumCash));
      peakHours = Math.max(peakHours, hrsHere);
      timeline.push({
        month: m,
        activeIdeaIds: activeHere.map((w) => w.ideaId),
        launchingIdeaIds: launching.map((w) => w.ideaId),
        hoursUsed: hrsHere,
        capexOutflowUsd: capOut,
        operatingInflowUsd: opIn,
        netCashflowUsd: net,
        cumulativeCashUsd: cumCash
      });
    }
    return {
      ok: true,
      horizonMonths,
      maxConcurrentIdeas: maxConcurrent,
      reinvestSurplus,
      constraints: { capitalCeilingUsd: capCeil, weeklyHoursAvailable: hrsAvail },
      selectedSequence,
      excludedIdeas,
      monthByMonthTimeline: timeline,
      totalHorizonNetProfitUsd: cumCash,
      peakCapitalDrawUsd: peakDraw,
      peakWeeklyHours: peakHours,
      sharedCapexAvoidedUsd
    };
  }

  function _resolveSequencePlan(ctx) {
    const rev = ctx?.stateRevision ?? "__no_rev__";
    const opts = {
      horizonMonths: patternUiState.seqHorizon || 12,
      maxConcurrentIdeas: patternUiState.seqMaxConcurrent || 2,
      reinvestSurplus: patternUiState.seqReinvest !== false
    };
    const key = `${rev}|${opts.horizonMonths}|${opts.maxConcurrentIdeas}|${opts.reinvestSurplus ? 1 : 0}`;
    if (patternUiState.seqPlanCache && patternUiState.seqPlanCache.key === key && patternUiState.seqPlanCache.plan) {
      return patternUiState.seqPlanCache.plan;
    }
    return _computeClientSequencePlanFallback(ctx, opts);
  }

  function _renderSequenceCurveSvg(plan, ctx) {
    const timeline = Array.isArray(plan?.monthByMonthTimeline) ? plan.monthByMonthTimeline : [];
    const w = 420;
    const h = 112;
    const padL = 12;
    const padR = 12;
    const padT = 12;
    const padB = 22;
    if (!timeline.length) {
      return `<svg class="pat-seq-svg" viewBox="0 0 ${w} ${h}" role="img" aria-label="Cumulative net cash curve"><line class="pat-seq-zero-line" x1="${padL}" y1="${(h / 2).toFixed(1)}" x2="${w - padR}" y2="${(h / 2).toFixed(1)}" stroke-dasharray="4 3" /></svg>`;
    }
    const vals = timeline.map((p) => Number(p.cumulativeCashUsd || 0));
    let minV = Math.min(0, ...vals);
    let maxV = Math.max(0, ...vals);
    if (Math.abs(maxV - minV) < 1e-6) {
      minV = -100;
      maxV = 100;
    }
    const plotW = w - padL - padR;
    const plotH = h - padT - padB;
    const span = maxV - minV;
    const xAt = (idx) => padL + (timeline.length === 1 ? plotW / 2 : (idx / (timeline.length - 1)) * plotW);
    const yAt = (val) => padT + ((maxV - val) / span) * plotH;
    const zeroY = yAt(0);
    const pts = timeline.map((p, idx) => ({ x: xAt(idx), y: yAt(Number(p.cumulativeCashUsd || 0)) }));
    const Spline = root.VentureSpline || (typeof window !== "undefined" ? window.VentureSpline : null) || (typeof require === "function" ? (() => { try { return require("./spline.js"); } catch (_) { return null; } })() : null);
    const lineD = (Spline && typeof Spline.monotoneCubicSplineToSvgPath === "function")
      ? Spline.monotoneCubicSplineToSvgPath(pts, { bounds: { minY: padT, maxY: padT + plotH } })
      : pts.map((pt, i) => `${i === 0 ? "M" : "L"} ${pt.x.toFixed(2)} ${pt.y.toFixed(2)}`).join(" ");
    const areaD = (Spline && typeof Spline.buildAreaPath === "function")
      ? Spline.buildAreaPath(pts, zeroY)
      : `${lineD} L ${pts[pts.length - 1].x.toFixed(2)} ${zeroY.toFixed(2)} L ${pts[0].x.toFixed(2)} ${zeroY.toFixed(2)} Z`;
    const endVal = vals[vals.length - 1] || 0;
    const toneCls = endVal >= 0 ? "is-surplus" : "is-deficit";
    const midIdx = Math.floor((timeline.length - 1) / 2);
    const fmt = (v) => (ctx && typeof ctx.formatCurrency === "function" ? ctx.formatCurrency(v) : `$${Math.round(Number(v || 0)).toLocaleString("en-US")}`);
    return `
      <svg class="pat-seq-svg ${toneCls}" viewBox="0 0 ${w} ${h}" role="img" aria-label="Portfolio cumulative net cash curve over ${timeline.length} months">
        <title>End Cash (M${timeline.length}): ${_esc(ctx, fmt(endVal))}</title>
        <path class="pat-seq-area ${toneCls}" d="${areaD}" />
        <line class="pat-seq-zero-line" x1="${padL}" y1="${zeroY.toFixed(2)}" x2="${w - padR}" y2="${zeroY.toFixed(2)}" stroke-dasharray="4 3" />
        <path class="pat-seq-curve ${toneCls}" d="${lineD}" fill="none" />
        <circle class="pat-seq-end-dot ${toneCls}" cx="${pts[pts.length - 1].x.toFixed(2)}" cy="${pts[pts.length - 1].y.toFixed(2)}" r="3.4" />
        <text class="pat-seq-axis-lbl" x="${padL}" y="${h - 5}">M1</text>
        <text class="pat-seq-axis-lbl" x="${xAt(midIdx).toFixed(1)}" y="${h - 5}" text-anchor="middle">M${timeline[midIdx].month}</text>
        <text class="pat-seq-axis-lbl" x="${w - padR}" y="${h - 5}" text-anchor="end">M${timeline[timeline.length - 1].month}</text>
      </svg>
    `;
  }

  function _renderSequencePlannerInnerHtml(ctx, plan) {
    const fmt = (v) => (ctx && typeof ctx.formatCurrency === "function" ? ctx.formatCurrency(v) : `$${Math.round(Number(v || 0)).toLocaleString("en-US")}`);
    const waves = Array.isArray(plan?.selectedSequence) ? plan.selectedSequence : [];
    const excluded = Array.isArray(plan?.excludedIdeas) ? plan.excludedIdeas : [];
    const cons = plan?.constraints || {};
    const reasonMap = {
      hours_cap: "Hours Cap",
      capital_cap: "Capital Cap",
      unclosed_circuit: "Unclosed Circuit",
      cycle_blocked: "Cycle Blocked"
    };

    return `
      <div class="pat-seq-controls">
        <label class="kg-ctrl-select"><span>Horizon</span>
          <select id="patSeqHorizonSelect" aria-label="Sequencer horizon months">
            <option value="6" ${Number(patternUiState.seqHorizon) === 6 ? "selected" : ""}>6 mo</option>
            <option value="12" ${Number(patternUiState.seqHorizon) === 12 ? "selected" : ""}>12 mo</option>
            <option value="18" ${Number(patternUiState.seqHorizon) === 18 ? "selected" : ""}>18 mo</option>
          </select>
        </label>
        <label class="kg-ctrl-select"><span>Max Concurrent</span>
          <select id="patSeqMaxConcurrentSelect" aria-label="Maximum concurrent launching ideas">
            <option value="1" ${Number(patternUiState.seqMaxConcurrent) === 1 ? "selected" : ""}>1</option>
            <option value="2" ${Number(patternUiState.seqMaxConcurrent) === 2 ? "selected" : ""}>2</option>
            <option value="3" ${Number(patternUiState.seqMaxConcurrent) === 3 ? "selected" : ""}>3</option>
          </select>
        </label>
        <label class="toggle-pill mono">
          <input type="checkbox" id="patSeqReinvestToggle" ${patternUiState.seqReinvest !== false ? "checked" : ""} />
          <span>Reinvest Wave 1 Surplus</span>
        </label>
      </div>

      <div class="pat-seq-kpis mt-12">
        <div class="pat-seq-kpi-card">
          <span class="pat-seq-kpi-k">Horizon Net Profit</span>
          <strong class="pat-seq-kpi-v mono ${Number(plan?.totalHorizonNetProfitUsd || 0) >= 0 ? "text-emerald" : "text-crimson"}">${_esc(ctx, fmt(plan?.totalHorizonNetProfitUsd || 0))}</strong>
        </div>
        <div class="pat-seq-kpi-card">
          <span class="pat-seq-kpi-k">Peak Capital Draw</span>
          <strong class="pat-seq-kpi-v mono">${_esc(ctx, fmt(plan?.peakCapitalDrawUsd || 0))} <span class="mono-dim">/ ${_esc(ctx, fmt(cons.capitalCeilingUsd || 0))}</span></strong>
        </div>
        <div class="pat-seq-kpi-card">
          <span class="pat-seq-kpi-k">Peak Bandwidth</span>
          <strong class="pat-seq-kpi-v mono">${Number(plan?.peakWeeklyHours || 0)}h/wk <span class="mono-dim">/ ${Number(cons.weeklyHoursAvailable || 0)}h</span></strong>
        </div>
        <div class="pat-seq-kpi-card">
          <span class="pat-seq-kpi-k">Avoided Shared CapEx</span>
          <strong class="pat-seq-kpi-v mono">${_esc(ctx, fmt(plan?.sharedCapexAvoidedUsd || 0))}</strong>
        </div>
      </div>

      <div class="pat-seq-body-grid mt-12">
        <div class="pat-seq-waves">
          <div class="subhead mono">Launch Waves (${waves.length})</div>
          ${waves.length ? waves.map((w) => `
            <div class="pat-seq-wave-row">
              <div class="pat-seq-wave-head">
                <span class="mono-tag tag-cyan">Wave ${w.waveIndex} · M${w.startMonth} &rarr; M${w.liveMonth}</span>
                <strong>${_esc(ctx, w.ideaTitle || w.ideaId)}</strong>
              </div>
              <div class="chip-grid mt-4">
                <span class="mono-tag">CapEx ${_esc(ctx, fmt(w.effectiveCapexUsd || 0))}</span>
                ${Number(w.amortizedSavingsUsd || 0) > 0 ? `<span class="mono-tag tag-emerald">Saved ${_esc(ctx, fmt(w.amortizedSavingsUsd))}</span>` : ""}
                <span class="mono-tag">${Number(w.weeklyHours || 0)}h/wk</span>
                <span class="mono-tag tag-emerald">+${_esc(ctx, fmt(w.monthlyNetContributionUsd || 0))}/mo</span>
                ${(w.unlocksDownstreamIds || []).length ? `<span class="mono-tag tag-cyan">Unlocks ${w.unlocksDownstreamIds.length} downstream</span>` : ""}
              </div>
            </div>
          `).join("") : `<div class="mono-dim">No eligible closed circuits fit current capital/bandwidth limits.</div>`}

          ${excluded.length ? `
            <div class="subhead mono mt-12">Excluded Bottlenecks (${excluded.length})</div>
            <div class="pat-seq-excluded">
              ${excluded.map((ex) => `
                <div class="pat-seq-excluded-row">
                  <span class="mono-tag ${ex.reason === "cycle_blocked" || ex.reason === "unclosed_circuit" ? "tag-crimson" : "tag-amber"}">${_esc(ctx, reasonMap[ex.reason] || ex.reason)}</span>
                  <strong>${_esc(ctx, ex.ideaTitle || ex.ideaId)}</strong>
                  ${ex.detail ? `<span class="mono-dim">${_esc(ctx, ex.detail)}</span>` : ""}
                </div>
              `).join("")}
            </div>
          ` : ""}
        </div>

        <div class="pat-seq-chart-col">
          <div class="subhead mono">${Number(plan?.horizonMonths || 12)}-Month Cumulative Net Cash</div>
          <div class="pat-seq-svg-wrap mt-8">
            ${_renderSequenceCurveSvg(plan, ctx)}
          </div>
        </div>
      </div>
    `;
  }

  function _renderNodeDrawerHtml(ctx, pat, model) {
    if (!patternUiState.drawerOpen || !patternUiState.activeNodeKey) return "";
    const node = _findNodeInModelOrState(ctx, model, patternUiState.activeNodeKey);
    if (!node) return "";

    const state = ctx.state || {};
    const cands = state.candidates || [];
    const entities = state.entities || [];
    const resources = state.resources || [];
    const eqClasses = state.equivalenceClasses || [];
    const stageAssignments = state.stageAssignments || [];
    const explicitFlows = state.circuitFlows || pat?.circuitFlows || [];
    const selectedKeys = patternUiState.selectedNodeKeys || [node.nodeKey];

    // Quick inline forms when triggered from Floating Pill Bar
    let quickFormHtml = "";
    if (patternUiState.drawerQuickMode === "thought") {
      const preLinkedRes = selectedKeys.filter((k) => !k.startsWith("thought:"));
      quickFormHtml = `
        <form id="kgQuickThoughtForm" class="kg-node-drawer-section">
          <h4>Capture Linked Thought</h4>
          <input type="text" id="kgQuickThoughtTitle" required minlength="3" placeholder="Thought / spark about ${_esc(ctx, node.label)}…" />
          <textarea id="kgQuickThoughtBody" rows="2" placeholder="Optional details, vendor quote, or observation…"></textarea>
          <div class="mono-dim micro-meta">Attached: ${preLinkedRes.map((k) => _esc(ctx, _resolveResourceKeyLabel(ctx, k))).join(", ") || "None"}</div>
          <div class="head-actions">
            <button type="submit" class="btn btn-xs btn-primary mono">Save Thought</button>
            <button type="button" class="btn btn-xs btn-ghost mono" data-kg-cancel-quick="1">Cancel</button>
          </div>
        </form>
      `;
    } else if (patternUiState.drawerQuickMode === "derive") {
      const defTitle = selectedKeys.length >= 2
        ? `Circuit: ${selectedKeys.slice(0, 2).map((k) => _resolveResourceKeyLabel(ctx, k)).join(" + ")}`
        : `Venture from ${_resolveResourceKeyLabel(ctx, node.nodeKey)}`;
      quickFormHtml = `
        <form id="kgDeriveIdeaForm" class="kg-node-drawer-section">
          <h4>Derive Idea Circuit (${selectedKeys.length} node${selectedKeys.length === 1 ? "" : "s"})</h4>
          <input type="text" id="kgDeriveIdeaTitle" required minlength="3" value="${_esc(ctx, defTitle)}" placeholder="New idea title…" />
          <div class="kg-wire-popover-grid">
            <select id="kgDeriveIdeaStage" aria-label="Assignment stage">
              ${CANONICAL_STAGES.map((st) => `<option value="${st.key}" ${st.key === "build" ? "selected" : ""}>${_esc(ctx, st.label)}</option>`).join("")}
            </select>
            <select id="kgDeriveIdeaFlowType" aria-label="Flow type">
              ${FLOW_TYPE_OPTIONS.map((ft) => `<option value="${ft.key}" ${ft.key === "material" ? "selected" : ""}>${_esc(ctx, ft.label)}</option>`).join("")}
            </select>
          </div>
          <div class="head-actions">
            <button type="submit" class="btn btn-xs btn-primary mono" id="kgDeriveSubmitBtn">Create Idea Circuit</button>
            <button type="button" class="btn btn-xs btn-ghost mono" data-kg-cancel-quick="1">Cancel</button>
          </div>
        </form>
      `;
    }

    let typeSectionHtml = "";
    const fmtUsd = (v) => (ctx && typeof ctx.formatCurrency === "function" ? ctx.formatCurrency(v) : `$${Math.round(Number(v || 0)).toLocaleString("en-US")}`);
    if (node.type === "idea") {
      const cand = cands.find((c) => c.id === node.id);
      const ev = model?.circuitVerdictByIdea?.[node.id] || pat?.circuitEvaluations?.[node.id] || null;
      const vMeta = CIRCUIT_VERDICT_META[ev?.verdict] || { label: _humanizeLabel(ev?.verdict || "Evaluating"), cssClass: "is-open-no-supply" };
      const defects = ev?.circuitDefects || { missingHops: [], spofFuses: [], highResistanceHops: [] };
      const allDefectMsgs = [
        ...(defects.missingHops || []).map((m) => (typeof m === "string" ? _humanizeLabel(m) : (m.message || _humanizeLabel(m.code || "")))),
        ...(defects.spofFuses || []).map((sf) => `SPOF: ${sf.poolName || sf.poolId || sf.name} (${sf.memberCount ?? 1} member)`),
        ...(defects.highResistanceHops || []).map((hr) => (typeof hr === "string" ? hr : (hr.message || hr.reason || hr.code)))
      ].filter(Boolean);

      const ideaSAs = stageAssignments.filter((sa) => sa && sa.ideaId === node.id);
      const variance = (root.VentureIdeaDetail && typeof root.VentureIdeaDetail.computeClientCircuitVariance === "function")
        ? root.VentureIdeaDetail.computeClientCircuitVariance(node.id, ctx)
        : _computeDrawerVarianceFallback(node.id, ctx);
      const calPct = Number(variance?.calibrationPct || 0);
      const netDrift = Number(variance?.netCostDriftPct || 0);
      const driftSign = netDrift > 0 ? "+" : "";
      const calTone = netDrift > 10 ? "tag-crimson" : (calPct > 0 ? "tag-emerald" : "tag-amber");
      const calibratedCount = (variance?.hops || []).filter((h) => h.hasActualCost || h.hasActualLead).length;

      typeSectionHtml = `
        <div class="kg-node-drawer-section">
          <h4>Circuit Continuity &amp; Economics</h4>
          <div class="chip-grid">
            <span class="kg-verdict-pill ${vMeta.cssClass}">${_esc(ctx, vMeta.label)}</span>
            <span class="mono-tag ${calTone}" id="kgDrawerCalibrationPill">Calibration ${calPct}% · Drift ${driftSign}${netDrift}%</span>
            ${cand?.track ? `<span class="mono-tag tag-cyan">${_esc(ctx, cand.track)}</span>` : ""}
          </div>
          ${allDefectMsgs.length
            ? `<div class="chip-grid">${allDefectMsgs.map((msg) => `<span class="mono-tag tag-amber">${_esc(ctx, msg)}</span>`).join("")}</div>`
            : `<div class="mono-dim">0 defects · clean circuit path</div>`}
          ${ev ? `
            <div class="mono-dim">
              CapEx: <strong>${fmtUsd(ev.circuitCapex)}</strong> ·
              Var: <strong>${fmtUsd(ev.circuitVariableCost)}</strong> ·
              GM: <strong>${ev.impliedGrossMarginPct}%</strong> ·
              Lead: <strong>${ev.circuitLeadTimeDays}d</strong>
            </div>
          ` : ""}
          <div class="mono-dim">${calibratedCount}/${(variance?.hops || []).length} stage hop(s) backed by actual quotes</div>
          ${cand?.outputCapability ? `<div class="mono-dim">Emits: <strong>${_esc(ctx, cand.outputCapability)}</strong> (${_esc(ctx, cand.outputDomain || "digital")})</div>` : ""}
          <div class="head-actions">
            <button type="button" class="btn btn-xs btn-primary mono" data-kg-drawer-focus-idea="${_esc(ctx, node.id)}">Open Circuit</button>
            <a class="btn btn-xs btn-ghost mono" href="#/ideas/${encodeURIComponent(node.id)}">Full Dossier</a>
            <button type="button" class="btn btn-xs btn-ghost mono" data-kg-drawer-sync-econ="${_esc(ctx, node.id)}">Sync Costs</button>
            <button type="button" class="btn btn-xs btn-ghost mono" id="kgDrawerExportCircuitBtn" data-kg-export-idea="${_esc(ctx, node.id)}" title="Export circuit_pack_1.0 JSON">${_ico("download", 11)} Export</button>
            ${ideaSAs.length ? `<button type="button" class="btn btn-xs btn-ghost mono" id="kgDrawerLogActualsBtn">${patternUiState.drawerActualsOpen ? "Hide Actuals" : "Log Actuals"}</button>` : ""}
          </div>
          ${ideaSAs.length && patternUiState.drawerActualsOpen ? `
            <form id="kgDrawerActualsForm" class="det-actuals-form mt-4">
              <select id="kgDrawerActualsSaSelect" aria-label="Stage assignment">
                ${ideaSAs.map((sa) => `<option value="${_esc(ctx, sa.id)}">${_esc(ctx, _normStage(sa.stage, "build"))} · ${_esc(ctx, _resolveResourceKeyLabel(ctx, `${sa.assigneeType}:${sa.assigneeId}`))}</option>`).join("")}
              </select>
              <div class="kg-wire-popover-grid">
                <input type="number" id="kgDrawerActualCost" min="0" step="0.01" placeholder="Actual ${_esc(ctx, (ctx && ctx.currencySymbol) || "$")}/u" aria-label="Actual unit cost" />
                <input type="number" id="kgDrawerActualLead" min="0" step="0.1" placeholder="Lead days" aria-label="Actual lead days" />
              </div>
              <input type="text" id="kgDrawerActualNote" placeholder="Vendor RFQ / quote note…" aria-label="Quote source note" />
              <button type="submit" class="btn btn-xs btn-primary mono">Save Actuals</button>
            </form>
          ` : ""}
        </div>
      `;
    } else if (node.type === "thought") {
      const th = (state.thoughts || []).find((t) => t.id === node.id);
      const attachable = _listAttachableResources(ctx);
      const attachedKeys = th?.linkedResourceKeys || [];
      typeSectionHtml = `
        <div class="kg-node-drawer-section">
          <h4>Thought Context &amp; Attached Resources</h4>
          <div class="chip-grid">
            <span class="mono-tag tag-amber">${_esc(ctx, _humanizeLabel(th?.kind || "spark"))}</span>
            <span class="mono-tag tag-cyan">Energy ${th?.energyScore || 4}/5</span>
          </div>
          ${th?.body ? `<div class="mono-dim">${_esc(ctx, th.body)}</div>` : ""}
          <div class="thought-res-chip-list">
            ${attachedKeys.length ? attachedKeys.map((rk) => `
              <span class="thought-res-chip is-selected">
                ${_esc(ctx, _resolveResourceKeyLabel(ctx, rk))}
                <button type="button" class="icon-close mono" data-kg-detach-res="${_esc(ctx, `${node.id}|${rk}`)}" aria-label="Detach resource">${_ico("x", 11)}</button>
              </span>
            `).join("") : `<span class="mono-dim">No resources attached yet.</span>`}
          </div>
          <div class="inline-add-bar">
            <select id="kgDrawerAttachResourceSelect" aria-label="Attach resource to thought">
              <option value="">Attach resource / pool / idea…</option>
              ${attachable.filter((r) => !attachedKeys.includes(r.key)).slice(0, 40).map((r) => `
                <option value="${_esc(ctx, r.key)}">${_esc(ctx, r.label)}</option>
              `).join("")}
            </select>
            <button type="button" class="btn btn-xs btn-primary mono" id="kgDrawerAttachResourceBtn">Attach</button>
          </div>
        </div>
      `;
    } else if (node.type === "entity" || node.type === "resource" || node.type === "equivalence_class") {
      const ent = node.type === "entity" ? entities.find((e) => e.id === node.id) : null;
      const resObj = node.type === "resource" ? resources.find((r) => r.id === node.id) : null;
      const ecObj = node.type === "equivalence_class" ? eqClasses.find((ec) => ec.id === node.id) : null;

      const caps = ent?.capabilities || [];
      const needs = ent?.needs || [];
      const matchingPools = ecObj
        ? [ecObj]
        : eqClasses.filter((ec) => (ec.members || []).some((m) => m.memberType === node.type && m.memberId === node.id));
      const matchingSAs = stageAssignments.filter((sa) =>
        (sa.assigneeType === node.type && sa.assigneeId === node.id) ||
        (node.type === "equivalence_class" && sa.equivalenceClassId === node.id)
      );
      const swapCandidates = [];
      for (const ec of matchingPools) {
        for (const m of ec.members || []) {
          const mk = `${m.memberType}:${m.memberId}`;
          if (mk !== node.nodeKey && !swapCandidates.some((x) => x.key === mk)) {
            swapCandidates.push({ key: mk, type: m.memberType, id: m.memberId, label: _resolveItemTitle(ctx, m.memberType, m.memberId) });
          }
        }
      }
      const prevRes = patternUiState.lastSwapPreview;
      const previewHtml = prevRes && prevRes.assignmentId ? `
        <div class="kg-flow-row" style="flex-direction:column;align-items:stretch">
          ${prevRes.wouldCreateCycle
            ? `<span class="mono-tag tag-crimson">${_esc(ctx, prevRes.cycleError || "Cycle rejected")}</span>`
            : `
              <div class="chip-grid">
                <span class="mono-tag">${_esc(ctx, prevRes.before?.verdict || "")} → ${_esc(ctx, prevRes.after?.verdict || "")}</span>
                <span class="mono-tag">CapEx ${prevRes.deltas?.capexDelta >= 0 ? "+" : ""}${prevRes.deltas?.capexDelta ?? 0}</span>
                <span class="mono-tag">Var ${prevRes.deltas?.variableCostDelta >= 0 ? "+" : ""}${prevRes.deltas?.variableCostDelta ?? 0}</span>
                <span class="mono-tag">Lead ${prevRes.deltas?.leadTimeDelta >= 0 ? "+" : ""}${prevRes.deltas?.leadTimeDelta ?? 0}d</span>
              </div>
              <button type="button" class="btn btn-xs btn-primary mono mt-4" id="kgDrawerSwapApplyBtn">Apply Swap</button>
            `}
        </div>
      ` : "";

      typeSectionHtml = `
        <div class="kg-node-drawer-section">
          <h4>Capabilities, Needs &amp; Swap Pools</h4>
          <div class="chip-grid">
            <span class="mono-tag tag-cyan">${_esc(ctx, node.roleOrCategory || _humanizeLabel(node.type))}</span>
            ${ent?.leadTimeDays ? `<span class="mono-tag">Lead ${ent.leadTimeDays}d</span>` : ""}
            ${resObj?.unitCost ? `<span class="mono-tag">${ctx.formatCurrency ? ctx.formatCurrency(resObj.unitCost) : `$${resObj.unitCost}`}</span>` : ""}
            ${matchingPools.map((ec) => `<span class="mono-tag ${(ec.members || []).length <= 1 ? "tag-crimson" : "tag-emerald"}">${_esc(ctx, ec.name)} (${(ec.members || []).length})</span>`).join("")}
          </div>
          ${caps.length ? `<div class="mono-dim">Provides: ${caps.map((x) => _esc(ctx, x.name)).join(", ")}</div>` : ""}
          ${needs.length ? `<div class="mono-dim">Needs: ${needs.map((x) => _esc(ctx, x.name)).join(", ")}</div>` : ""}
          ${ecObj ? `<div class="mono-dim">Members: ${(ecObj.members || []).map((m) => _esc(ctx, _resolveItemTitle(ctx, m.memberType, m.memberId))).join(", ") || "None"}</div>` : ""}
          ${matchingSAs.length && swapCandidates.length ? `
            <div class="kg-node-drawer-section">
              <h4>Inline Swap Preview</h4>
              <select id="kgDrawerSwapSaSelect" aria-label="Stage assignment slot">
                ${matchingSAs.map((sa) => `<option value="${_esc(ctx, sa.id)}">${_esc(ctx, _resolveItemTitle(ctx, "idea", sa.ideaId))} · ${_esc(ctx, _normStage(sa.stage, "build"))}</option>`).join("")}
              </select>
              <div class="kg-wire-popover-grid">
                <select id="kgDrawerSwapPeerSelect" aria-label="Replacement peer">
                  ${swapCandidates.map((p) => `<option value="${_esc(ctx, p.key)}">${_esc(ctx, p.label)}</option>`).join("")}
                </select>
                <select id="kgDrawerSwapScopeSelect" aria-label="Swap cascade scope">
                  <option value="single">Single Slot</option>
                  <option value="idea">Idea-Wide</option>
                  <option value="workspace">Workspace-Wide</option>
                </select>
              </div>
              <button type="button" class="btn btn-xs btn-ghost mono" id="kgDrawerSwapPreviewBtn">Preview Swap Impact</button>
              ${previewHtml}
            </div>
          ` : ""}
        </div>
      `;
    }

    // Incoming & Outgoing Circuit Flows
    const touchingExplicit = explicitFlows.filter((cf) =>
      `${cf.fromNodeType}:${cf.fromNodeId}` === node.nodeKey || `${cf.toNodeType}:${cf.toNodeId}` === node.nodeKey
    );
    const touchingInferred = (model?.edges || []).filter((e) =>
      e.isCircuitFlow && e.isInferred && (e.sourceKey === node.nodeKey || e.targetKey === node.nodeKey)
    );

    const flowRowsHtml = [
      ...touchingExplicit.map((cf) => {
        const srcKey = `${cf.fromNodeType}:${cf.fromNodeId}`;
        const tgtKey = `${cf.toNodeType}:${cf.toNodeId}`;
        const isOut = srcKey === node.nodeKey;
        const peerKey = isOut ? tgtKey : srcKey;
        return `
          <div class="kg-flow-row">
            <div>
              <div class="chip-grid">
                <span class="kg-flow-pill is-${_esc(ctx, cf.flowType || "material")}">${isOut ? "Out" : "In"} · ${_esc(ctx, _humanizeLabel(cf.flowType || "material"))}</span>
                <span class="mono-dim">${_esc(ctx, _normStage(cf.stage, "build"))}</span>
                ${Number(cf.unitValueUsd || 0) > 0 ? `<span class="mono-dim">${_esc(ctx, ctx.formatCurrency ? ctx.formatCurrency(cf.unitValueUsd) : `$${Number(cf.unitValueUsd)}`)}/u</span>` : ""}
                ${Number(cf.latencyDays || 0) > 0 ? `<span class="mono-dim">${Number(cf.latencyDays)}d</span>` : ""}
                ${Number(cf.paymentTermsDays || 0) > 0 ? `<span class="mono-dim">Net-${Number(cf.paymentTermsDays)}d</span>` : ""}
                ${Number(cf.upfrontDepositPct || 0) > 0 ? `<span class="mono-dim">${Number(cf.upfrontDepositPct)}% dep</span>` : ""}
                ${cf.billingCadence && cf.billingCadence !== "one_time" ? `<span class="mono-dim">${_esc(ctx, _humanizeLabel(cf.billingCadence))}</span>` : ""}
              </div>
              <div><strong>${isOut ? "→" : "←"} ${_esc(ctx, _resolveResourceKeyLabel(ctx, peerKey))}</strong> <span class="mono-dim">(${_esc(ctx, _resolveItemTitle(ctx, "idea", cf.ideaId))})</span></div>
            </div>
            <div class="head-actions">
              <button type="button" class="btn btn-xs btn-ghost mono" data-kg-edit-flow="${_esc(ctx, cf.id)}">Edit</button>
              <button type="button" class="icon-close mono" data-kg-del-flow="${_esc(ctx, cf.id)}" aria-label="Delete circuit flow">${_ico("x", 11)}</button>
            </div>
          </div>
        `;
      }),
      ...touchingInferred.map((e) => {
        const isOut = e.sourceKey === node.nodeKey;
        const peerKey = isOut ? e.targetKey : e.sourceKey;
        return `
          <div class="kg-flow-row">
            <div>
              <span class="kg-flow-pill is-${_esc(ctx, e.flowType || "material")}">${isOut ? "Out" : "In"} · ${_esc(ctx, _humanizeLabel(e.flowType || "material"))} (inferred)</span>
              <div>${isOut ? "→" : "←"} ${_esc(ctx, _resolveResourceKeyLabel(ctx, peerKey))}</div>
            </div>
          </div>
        `;
      })
    ].join("");

    const shockSim = patternUiState.shockOverlay;
    const canShockNode = node.type === "entity" || node.type === "resource" || node.type === "idea";
    const shockPanelHtml = canShockNode ? `
      <div class="kg-node-drawer-section kg-shock-panel" id="kgDrawerShockPanel">
        <h4>${_ico("bolt", 12)} Simulate Shock (Circuit Chaos Mode)</h4>
        <div class="kg-shock-triggers">
          <button type="button" class="btn btn-xs ${shockSim?.target?.nodeKey === node.nodeKey && shockSim?.shockType === "offline" ? "btn-primary" : "btn-ghost"} mono" data-kg-shock="offline" data-kg-shock-mag="0">Offline</button>
          <button type="button" class="btn btn-xs ${shockSim?.target?.nodeKey === node.nodeKey && shockSim?.shockType === "cost_spike" ? "btn-primary" : "btn-ghost"} mono" data-kg-shock="cost_spike" data-kg-shock-mag="40">+40% Cost</button>
          <button type="button" class="btn btn-xs ${shockSim?.target?.nodeKey === node.nodeKey && shockSim?.shockType === "latency_shock" ? "btn-primary" : "btn-ghost"} mono" data-kg-shock="latency_shock" data-kg-shock-mag="30">+30d Delay</button>
        </div>
        ${shockSim ? `
          <div class="kg-shock-summary">
            <div class="chip-grid">
              <span class="mono-tag ${Number(shockSim.blastRadiusScore || 0) >= 50 ? "tag-crimson" : Number(shockSim.blastRadiusScore || 0) > 0 ? "tag-amber" : "tag-emerald"}">Blast ${Number(shockSim.blastRadiusScore || 0)}/100</span>
              <span class="mono-tag tag-cyan">${(shockSim.affectedIdeaIds || []).length} Idea(s)</span>
              <span class="mono-tag ${Number(shockSim.monthlyRevenueAtRiskUsd || 0) > 0 ? "tag-crimson" : "tag-emerald"}">Risk ${fmtUsd(shockSim.monthlyRevenueAtRiskUsd || 0)}/mo</span>
              <span class="mono-tag ${(shockSim.failoverPlan || []).length > 0 ? "tag-emerald" : "tag-amber"}">${(shockSim.failoverPlan || []).length} Swap(s)</span>
            </div>
            ${(shockSim.affectedIdeas || []).length ? `
              <div class="kg-shock-ideas">
                ${shockSim.affectedIdeas.slice(0, 6).map((ai) => `
                  <div class="kg-shock-idea-row">
                    <span><strong>${_esc(ctx, ai.ideaTitle || ai.ideaId)}</strong> <span class="mono-dim">${_esc(ctx, ai.beforeVerdict)} &rarr; ${_esc(ctx, ai.afterVerdict)}</span></span>
                    <span class="mono-tag kg-shock-status ${ai.mitigationStatus === "tripped" ? "tag-crimson is-tripped" : "tag-amber is-mitigated"}">${_esc(ctx, ai.mitigationStatus)}</span>
                  </div>
                `).join("")}
              </div>
            ` : `<div class="mono-dim">0 active ideas impacted.</div>`}
            <div class="head-actions">
              <button type="button" class="btn btn-xs btn-primary mono" id="kgShockApplyFailoverBtn" ${(shockSim.failoverPlan || []).length === 0 ? "disabled" : ""}>Apply Failover Swaps</button>
              <button type="button" class="btn btn-xs btn-ghost mono" id="kgShockClearBtn">Clear Shock Overlay</button>
            </div>
          </div>
        ` : `<div class="mono-dim">Trigger a node failure, cost spike, or lead-time shock to inspect portfolio blast radius &amp; Swap Pool failovers.</div>`}
      </div>
    ` : "";

    return `
      <div class="kg-node-drawer-head">
        <div>
          <span class="mono-tag tag-cyan">${_esc(ctx, _humanizeLabel(node.type))}</span>
          <h3 class="kg-node-drawer-title mt-4">${_esc(ctx, node.label)}</h3>
        </div>
        <button type="button" class="icon-close mono" id="kgNodeDrawerCloseBtn" aria-label="Close node drawer">${_ico("x", 14)}</button>
      </div>
      <div class="kg-node-drawer-body">
        ${quickFormHtml}
        ${typeSectionHtml}
        ${shockPanelHtml}
        <div class="kg-node-drawer-section">
          <div class="bet-resolve-head">
            <h4>Circuit Flows (${touchingExplicit.length} explicit · ${touchingInferred.length} inferred)</h4>
            <button type="button" class="btn btn-xs btn-ghost mono" id="kgDrawerWireFlowBtn">+ Wire Flow</button>
          </div>
          ${flowRowsHtml || `<div class="mono-dim">No circuit flows attached to this node yet.</div>`}
        </div>
      </div>
    `;
  }

  function _getReverseSynthBlueprints(ctx) {
    const Engine = root.VentureEngine;
    if (patternUiState.reverseSynthData && Array.isArray(patternUiState.reverseSynthData.blueprints)) {
      return patternUiState.reverseSynthData.blueprints;
    }
    if (Engine && typeof Engine.synthesizeReverseCircuitsPure === "function") {
      const state = ctx.state || {};
      return Engine.synthesizeReverseCircuitsPure(
        {
          candidates: state.candidates || [],
          entities: state.entities || [],
          resources: state.resources || [],
          stageAssignments: state.stageAssignments || [],
          circuitFlows: state.circuitFlows || [],
          meta: ctx.meta || {}
        },
        { limit: 12 },
        ctx.meta
      );
    }
    return [];
  }

  function _renderReverseSynthDrawerInnerHtml(ctx, blueprints) {
    const fmt = (v) => (ctx && typeof ctx.formatCurrency === "function" ? ctx.formatCurrency(v) : `$${Math.round(Number(v || 0))}`);
    const list = Array.isArray(blueprints) ? blueprints : [];
    return `
      <div class="panel-head">
        <div>
          <h2>${_ico("sparkles", 15)} Reverse-Synthesized Bench Blueprints (${list.length})</h2>
          <p class="panel-sub">Deterministic intersection of unused capabilities, standalone bench assets, reusable sub-ideas, and documented buyer needs.</p>
        </div>
        <div class="head-actions">
          <button type="button" class="btn btn-xs btn-ghost mono" id="kgReverseSynthRefreshBtn">${_ico("refresh", 12)} Refresh</button>
          <button type="button" class="icon-close mono" id="kgReverseSynthCloseBtn" aria-label="Close Reverse-Synthesize drawer">${_ico("x", 13)}</button>
        </div>
      </div>
      ${patternUiState.reverseSynthLoading && !list.length ? `<div class="mono-dim">Synthesizing bench capabilities against buyer needs…</div>` : ""}
      ${list.length ? `
        <div class="kg-synth-grid">
          ${list.map((bp) => {
            const hops = Array.isArray(bp.missingHops) ? bp.missingHops : [];
            const providers = Array.isArray(bp.matchedProviderUnits) ? bp.matchedProviderUnits : [];
            const bench = Array.isArray(bp.matchedBenchAssets) ? bp.matchedBenchAssets : [];
            const subs = Array.isArray(bp.matchedSubIdeas) ? bp.matchedSubIdeas : [];
            const buyers = Array.isArray(bp.matchedBuyerUnits) ? bp.matchedBuyerUnits : [];
            const channels = Array.isArray(bp.matchedChannelUnits) ? bp.matchedChannelUnits : [];
            const preTone = Number(bp.preWiredPct || 0) >= 85 ? "tag-emerald" : (Number(bp.preWiredPct || 0) >= 65 ? "tag-cyan" : "tag-amber");
            return `
              <article class="kg-synth-card" data-kg-bp-id="${_esc(ctx, bp.blueprintId)}">
                <div class="kg-synth-card-head">
                  <strong>${_esc(ctx, bp.proposedTitle)}</strong>
                  <div class="chip-grid">
                    <span class="mono-tag ${preTone}">${Number(bp.preWiredPct || 0)}% Pre-Wired</span>
                    <span class="mono-tag">Trust ${Number(bp.trustScore || 0)}</span>
                    <span class="mono-tag">CapEx ${fmt(bp.estimatedCapexUsd || 0)}</span>
                  </div>
                </div>
                <div class="chip-grid mt-4">
                  ${providers.map((p) => `<span class="mono-tag tag-cyan">${_esc(ctx, p.name)} · ${_esc(ctx, p.capabilityName || p.role)}</span>`).join("")}
                  ${bench.map((b) => `<span class="mono-tag tag-emerald">${_ico("box", 11)} ${_esc(ctx, b.name)}</span>`).join("")}
                  ${subs.map((s) => `<span class="mono-tag tag-meta">${_ico("layers", 11)} ${_esc(ctx, s.outputCapability || s.name)}</span>`).join("")}
                  ${channels.map((ch) => `<span class="mono-tag">${_esc(ctx, ch.name)} (${_esc(ctx, ch.role)})</span>`).join("")}
                  ${buyers.map((bu) => `<span class="mono-tag tag-amber">Need: ${_esc(ctx, bu.needName || bu.name)}</span>`).join("")}
                </div>
                ${hops.length ? `
                  <div class="kg-synth-hops chip-grid mt-4">
                    ${hops.map((h) => {
                      const hopLabels = { NO_SUPPLY_NODE: "Missing Supply Node", NO_CORE_BUILD: "Missing Core Build", NO_FINANCE_CHANNEL: "Missing Finance / Channel" };
                      const code = typeof h === "string" ? h : (h.code || "MISSING_HOP");
                      const label = hopLabels[code] || _humanizeLabel(code);
                      const msg = typeof h === "string" ? label : (h.message || label);
                      return `<span class="mono-tag tag-crimson" title="${_esc(ctx, msg)}">${_esc(ctx, label)}</span>`;
                    }).join("")}
                  </div>` : `<div class="chip-grid mt-4"><span class="mono-tag tag-emerald">Full Closed Path</span></div>`}
                <div class="mono-dim micro-meta mt-4">${_esc(ctx, bp.rationale || "")}</div>
                <div class="kg-synth-actions mt-8">
                  <button type="button" class="btn btn-xs btn-primary mono" data-kg-materialize-bp="${_esc(ctx, bp.blueprintId)}">${_ico("plus", 12)} Materialize Blueprint</button>
                  ${hops.length ? `<button type="button" class="btn btn-xs btn-ai mono" data-kg-close-hops-bp="${_esc(ctx, bp.blueprintId)}">${_ico("sparkle", 12)} Ask Gemini to Close Missing Hops</button>` : ""}
                </div>
              </article>`;
          }).join("")}
        </div>` : `<div class="mono-dim">No unlinked bench capability + buyer need blueprints detected yet. Add unused capabilities, standalone bench assets, or buyer needs in Resources.</div>`}
    `;
  }

  function renderPatternsView(ctx, callbacks) {
    const host = document.getElementById("patternsViewHost");
    if (!host) return;
    const state = ctx.state || {};
    const Engine = root.VentureEngine;
    const ds = ctx.decisionState || {};
    const pat = ds.patternSummary || _computeClientPatternSummary(ctx);

    const patWithLayouts = {
      ...pat,
      circuitFlows: pat.circuitFlows || state.circuitFlows || [],
      canvasLayouts: _normalizeCanvasLayoutsList(state.canvasLayouts || pat.canvasLayouts),
      resourceIntelligence: pat.resourceIntelligence || ctx.resourceGraph || null
    };

    const uiState = {
      mode: patternUiState.layoutMode || "circuit",
      focusIdeaId: patternUiState.focusIdeaId || "",
      clusterBy: patternUiState.clusterBy || "equivalence_class",
      nodeFilter: patternUiState.nodeFilter || "all",
      canvasScope: patternUiState.canvasScope || "auto",
      xAxis: patternUiState.xAxis || "personal_edge",
      yAxis: patternUiState.yAxis || "market_pull",
      colorBy: patternUiState.colorBy || "type",
      sizeBy: patternUiState.sizeBy || "degree",
      minStrength: patternUiState.minStrength || 1,
      activeFlowTypes: [...patternUiState.activeFlowTypes],
      showThemes: patternUiState.showThemes !== false,
      showResources: patternUiState.showResources !== false,
      showKilled: patternUiState.showKilled !== false,
      constellationShowAll: Boolean(patternUiState.constellationShowAll),
      collapsedCompounds: [...patternUiState.collapsedCompounds],
      shockOverlay: patternUiState.shockOverlay || null
    };

    const CircuitGraph = root.VentureCircuitGraph || (typeof require === "function" ? (() => { try { return require("./circuit_graph.js"); } catch (_) { return null; } })() : null);
    const model = CircuitGraph && typeof CircuitGraph.buildCanvasModel === "function"
      ? CircuitGraph.buildCanvasModel(ctx, patWithLayouts, uiState)
      : _fallbackBuildCanvasModel(ctx, patWithLayouts, uiState);

    if (model.mode === "focus" && model.focusIdeaId && !patternUiState.focusIdeaId) {
      patternUiState.focusIdeaId = model.focusIdeaId;
    }

    const links = state.ideaLinks || [];
    const totalGraphNodes = model.nodes.length;
    const totalGraphEdges = model.edges.length;
    const extraTitles = pat.ideaTitles || {};
    const formatRefLink = (type, id) => {
      const lbl = _resolveItemTitle(ctx, type, id, extraTitles);
      const attr = type === "thought"
        ? `data-pat-open-thought="${_esc(ctx, id)}"`
        : `data-pat-open-idea="${_esc(ctx, id)}"`;
      const prefix = type === "thought" ? `${_ico("bolt", 12)} ` : `${_ico("lightbulb", 12)} `;
      return `<button type="button" class="btn btn-sm btn-ghost pat-ref-chip" ${attr}>${prefix}${_esc(ctx, lbl)}</button>`;
    };

    const focusCand = model.mode === "focus" && model.focusIdeaId
      ? (state.candidates || []).find((c) => c.id === model.focusIdeaId)
      : null;
    const focusEval = focusCand ? (model.circuitVerdictByIdea?.[focusCand.id] || patWithLayouts.circuitEvaluations?.[focusCand.id]) : null;
    const focusVerdictMeta = CIRCUIT_VERDICT_META[focusEval?.verdict] || { label: _humanizeLabel(focusEval?.verdict || "Evaluating"), cssClass: "is-open-no-supply" };
    const focusDefects = focusEval?.circuitDefects || { missingHops: [], spofFuses: [], highResistanceHops: [] };
    const focusCcc = focusCand
      ? ((Engine && typeof Engine.simulateCashConversionCycle === "function")
        ? Engine.simulateCashConversionCycle(
            focusCand,
            {
              candidates: state.candidates || [],
              entities: state.entities || [],
              resources: state.resources || [],
              equivalenceClasses: state.equivalenceClasses || [],
              stageAssignments: state.stageAssignments || [],
              circuitFlows: state.circuitFlows || [],
              profile: state.profile || {},
              selfGraph: (typeof ctx.getEffectiveSelfGraph === "function" ? ctx.getEffectiveSelfGraph() : null) || state.selfGraph || {},
              meta: ctx.meta || {},
              circuitEvaluation: focusEval || undefined
            },
            null,
            ctx.meta
          )
        : (focusEval?.cashCycleSummary || null))
      : null;

    const activeIdeas = (state.candidates || []).filter((c) => !_isKilledOpp(c));
    const hasDrawer = Boolean(patternUiState.drawerOpen && patternUiState.activeNodeKey && _findNodeInModelOrState(ctx, model, patternUiState.activeNodeKey));
    const pillBarHtml = _renderFloatingPillBarHtml(ctx, model);
    const wirePopoverHtml = _renderWireFlowPopoverHtml(ctx, model);
    const nodeDrawerHtml = hasDrawer ? _renderNodeDrawerHtml(ctx, patWithLayouts, model) : "";
    const synthBlueprints = patternUiState.reverseSynthOpen ? _getReverseSynthBlueprints(ctx) : [];
    const sequencePlan = _resolveSequencePlan(ctx);
    const tplOptions = Array.isArray(patternUiState.circuitTemplatesCache) && patternUiState.circuitTemplatesCache.length
      ? patternUiState.circuitTemplatesCache
      : (Array.isArray(ctx?.meta?.circuitTemplates?.templates) && ctx.meta.circuitTemplates.templates.length
        ? ctx.meta.circuitTemplates.templates
        : STARTER_CIRCUIT_TEMPLATES);

    host.innerHTML = `
      <div class="section-head section-head-compact">
        <div>
          <h1 id="patternsHeading">Patterns &amp; Revenue Circuit Canvas</h1>
          <p class="panel-sub">Design composable revenue circuits, inspect continuity verdicts, cluster ecosystem resources, and derive new ideas directly on the graph.</p>
        </div>
        <div class="head-actions pat-head-actions">
          <div class="kg-template-picker">
            <select id="kgFromTemplateSelect" aria-label="Select starter circuit template">
              ${tplOptions.map((t) => `<option value="${_esc(ctx, t.id)}">${_esc(ctx, t.title || t.id)}</option>`).join("")}
            </select>
            <button type="button" class="btn btn-sm btn-primary mono" id="kgFromTemplateBtn">${_ico("plus", 13)} From Template</button>
          </div>
          <button type="button" class="btn btn-sm ${patternUiState.reverseSynthOpen ? "btn-primary" : "btn-ghost"} kg-reverse-synth-trigger" id="kgReverseSynthBtn" aria-expanded="${patternUiState.reverseSynthOpen ? "true" : "false"}">${_ico("sparkles", 13)} Reverse-Synthesize</button>
          <button type="button" class="btn btn-sm btn-ghost" id="patSyncGemmaBtn">${_ico("refresh", 13)} Gemma Sync</button>
          <button type="button" class="btn btn-sm btn-ghost" id="patNewLinkBtn">+ Cross-Link</button>
          <button type="button" class="btn btn-sm btn-ai" id="patAskGeminiBtn" title="1-click enqueue into Research Queue">${_ico("sparkle", 14)} Analyze w/ Gemini</button>
          <button type="button" class="btn btn-sm btn-ghost" id="patInspectPromptBtn" title="Inspect or copy prompt manually">${_ico("eye", 14)} Prompt</button>
        </div>
      </div>

      <section class="panel kg-reverse-synth-drawer mt-12" id="kgReverseSynthDrawer" ${patternUiState.reverseSynthOpen ? "" : "hidden"}>
        ${patternUiState.reverseSynthOpen ? _renderReverseSynthDrawerInnerHtml(ctx, synthBlueprints) : ""}
      </section>

      <section class="panel kg-canvas-panel mt-8">
        <div class="panel-head kg-panel-head-compact">
          <div>
            <h2>Composable Revenue Circuit &amp; Ecosystem Canvas</h2>
            <p class="panel-sub">Click a node for in-situ authoring &amp; wiring, Shift+Click to multi-select, drag to pin coordinates.</p>
          </div>
          <div class="chip-grid">
            <button type="button" class="btn btn-xs btn-ghost mono" id="kgJumpSequencerBtn" title="Jump to Portfolio Launch Sequencer">${_ico("trending-up", 12)} Sequencer &darr;</button>
            ${model.mode === "constellation" ? `<button type="button" class="btn btn-sm ${patternUiState.constellationShowAll ? "btn-primary" : "btn-ghost"} mono" id="patConstellationToggleBtn">${patternUiState.constellationShowAll ? `All (${totalGraphNodes})` : "Top Linked (20)"}</button>` : ""}
            <span class="mono-tag tag-cyan">${totalGraphNodes} Nodes</span>
            <span class="mono-tag tag-emerald">${totalGraphEdges} Edges</span>
            ${model.metrics?.closedCount ? `<span class="mono-tag tag-emerald">${model.metrics.closedCount} Closed</span>` : ""}
            ${model.metrics?.fragileCount ? `<span class="mono-tag tag-amber">${model.metrics.fragileCount} Fragile</span>` : ""}
            ${(model.metrics?.openCount || 0) + (model.metrics?.stalledCount || 0) > 0 ? `<span class="mono-tag tag-crimson">${(model.metrics?.openCount || 0) + (model.metrics?.stalledCount || 0)} Open / Stalled</span>` : ""}
          </div>
        </div>

        <div class="kg-bar-top" role="toolbar" aria-label="Canvas modes and multi-dimensional controls">
          <div class="kg-ctrl-group" role="tablist" aria-label="Canvas mode tabs">
            <button type="button" class="btn btn-sm ${model.mode === "circuit" ? "btn-primary" : "btn-ghost"} mono" id="kgModeCircuitBtn" title="Directed DAG revenue circuits">${_ico("bolt", 13)} Circuit Flow</button>
            <button type="button" class="btn btn-sm ${model.mode === "constellation" ? "btn-primary" : "btn-ghost"} mono" id="kgModeConstellationBtn" title="Collapsible compound ecosystem containers">${_ico("sparkle", 13)} Constellation</button>
            <button type="button" class="btn btn-sm ${model.mode === "quadrants" ? "btn-primary" : "btn-ghost"} mono" id="kgModeQuadBtn" title="4-quadrant MCDA feasibility projection">${_ico("target", 13)} Quadrants</button>
            <button type="button" class="btn btn-sm ${model.mode === "focus" ? "btn-primary" : "btn-ghost"} mono" id="kgModeFocusBtn" title="Single-idea circuit drill-in">${_ico("compass", 13)} Idea Focus</button>
          </div>

          ${model.mode === "quadrants" ? `
            <div class="kg-ctrl-group">
              <label class="kg-ctrl-select"><span>X</span>
                <select id="kgXAxisSelect" aria-label="Horizontal quadrant axis">
                  ${Object.entries(KG_METRICS).map(([k, v]) => `<option value="${k}" ${patternUiState.xAxis === k ? "selected" : ""}>${_esc(ctx, v.label)}</option>`).join("")}
                </select>
              </label>
              <label class="kg-ctrl-select"><span>Y</span>
                <select id="kgYAxisSelect" aria-label="Vertical quadrant axis">
                  ${Object.entries(KG_METRICS).map(([k, v]) => `<option value="${k}" ${patternUiState.yAxis === k ? "selected" : ""}>${_esc(ctx, v.label)}</option>`).join("")}
                </select>
              </label>
            </div>
          ` : model.mode === "constellation" ? `
            <div class="kg-ctrl-group">
              <label class="kg-ctrl-select"><span>Group By</span>
                <select id="kgClusterBySelect" aria-label="Group compound containers by dimension">
                  <option value="equivalence_class" ${patternUiState.clusterBy === "equivalence_class" ? "selected" : ""}>Equivalence Swap Pool</option>
                  <option value="connectedness" ${patternUiState.clusterBy === "connectedness" ? "selected" : ""}>Connectedness</option>
                  <option value="resource_role" ${patternUiState.clusterBy === "resource_role" ? "selected" : ""}>Resource Role Group</option>
                  <option value="idea_stage" ${patternUiState.clusterBy === "idea_stage" ? "selected" : ""}>Idea Stage</option>
                  <option value="capability_need" ${patternUiState.clusterBy === "capability_need" ? "selected" : ""}>Capability &amp; Need</option>
                  <option value="reuse_tier" ${patternUiState.clusterBy === "reuse_tier" ? "selected" : ""}>Reuse Tier</option>
                  <option value="theme" ${patternUiState.clusterBy === "theme" ? "selected" : ""}>Theme (#tags)</option>
                  <option value="thought" ${patternUiState.clusterBy === "thought" ? "selected" : ""}>Thought (sparks)</option>
                  <option value="track" ${patternUiState.clusterBy === "track" ? "selected" : ""}>Track</option>
                  <option value="feasibility" ${patternUiState.clusterBy === "feasibility" ? "selected" : ""}>Feasibility</option>
                </select>
              </label>
            </div>
          ` : `
            <div class="kg-ctrl-group" aria-label="Filter flow types">
              ${FLOW_TYPE_OPTIONS.map((ft) => {
                const isAct = patternUiState.activeFlowTypes.has(ft.key);
                return `<button type="button" class="btn btn-xs ${isAct ? "btn-primary" : "btn-ghost"} mono" data-kg-flow-filter="${ft.key}">${_esc(ctx, ft.label)}</button>`;
              }).join("")}
            </div>
          `}

          <div class="kg-ctrl-group">
            ${model.mode === "circuit" ? `
              <label class="kg-ctrl-select"><span>Scope</span>
                <select id="kgScopeSelect" aria-label="Canvas scope filter">
                  <option value="active_circuits" ${(model.metrics?.effectiveScope || patternUiState.canvasScope) === "active_circuits" ? "selected" : ""}>Active Circuits${model.metrics?.hiddenBenchCount ? ` (-${model.metrics.hiddenBenchCount} bench)` : ""}</option>
                  <option value="all" ${(model.metrics?.effectiveScope || patternUiState.canvasScope) === "all" ? "selected" : ""}>All Nodes</option>
                </select>
              </label>
            ` : ""}
            <input type="search" id="kgSearchInput" class="kg-hud-search" placeholder="Find node…" aria-label="Highlight node in graph" />
            <button type="button" class="btn btn-sm btn-ghost mono" id="kgDeriveNodesBtn" title="Search and select nodes to derive a new composed idea circuit">${_ico("layers", 13)} Derive from Nodes</button>
            <details class="kg-options-popover" id="kgOptionsPopover"${patternUiState.optionsOpen ? " open" : ""}>
              <summary class="btn btn-sm btn-ghost mono">${_ico("sliders", 13)} Graph Options</summary>
              <div class="kg-options-panel">
                <label class="kg-ctrl-select"><span>Show</span>
                  <select id="kgNodeFilterSelect" aria-label="Filter visible node types">
                    <option value="all" ${patternUiState.nodeFilter === "all" ? "selected" : ""}>All</option>
                    <option value="ideas" ${patternUiState.nodeFilter === "ideas" ? "selected" : ""}>Ideas</option>
                    <option value="thoughts" ${patternUiState.nodeFilter === "thoughts" ? "selected" : ""}>Thoughts</option>
                    <option value="ideas_thoughts" ${patternUiState.nodeFilter === "ideas_thoughts" ? "selected" : ""}>Ideas + Thoughts</option>
                    <option value="resources" ${patternUiState.nodeFilter === "resources" ? "selected" : ""}>Resources &amp; Participants</option>
                  </select>
                </label>
                <label class="kg-ctrl-select"><span>Color</span>
                  <select id="kgColorBySelect" aria-label="Color nodes by dimension">
                    <option value="type" ${patternUiState.colorBy === "type" ? "selected" : ""}>Type</option>
                    <option value="feasibility" ${patternUiState.colorBy === "feasibility" ? "selected" : ""}>Feasibility</option>
                    <option value="confidence" ${patternUiState.colorBy === "confidence" ? "selected" : ""}>Confidence</option>
                    <option value="interest_fit" ${patternUiState.colorBy === "interest_fit" ? "selected" : ""}>Interest</option>
                  </select>
                </label>
                <label class="kg-ctrl-select"><span>Size</span>
                  <select id="kgSizeBySelect" aria-label="Size nodes by dimension">
                    <option value="degree" ${patternUiState.sizeBy === "degree" ? "selected" : ""}>Links</option>
                    <option value="convergence" ${patternUiState.sizeBy === "convergence" ? "selected" : ""}>Convergence</option>
                    <option value="confidence" ${patternUiState.sizeBy === "confidence" ? "selected" : ""}>Confidence</option>
                    <option value="market_pull" ${patternUiState.sizeBy === "market_pull" ? "selected" : ""}>Pull</option>
                  </select>
                </label>
                <label class="kg-ctrl-select"><span>Min Link</span>
                  <select id="kgMinStrengthSelect" aria-label="Minimum link closeness">
                    <option value="1" ${patternUiState.minStrength === 1 ? "selected" : ""}>≥1/5</option>
                    <option value="3" ${patternUiState.minStrength === 3 ? "selected" : ""}>≥3/5</option>
                    <option value="4" ${patternUiState.minStrength === 4 ? "selected" : ""}>≥4/5</option>
                  </select>
                </label>
                <div class="kg-ctrl-group">
                  <button type="button" class="btn btn-sm ${patternUiState.showResources !== false ? "btn-primary" : "btn-ghost"} mono" id="kgToggleResourcesBtn" title="Toggle first-party Participants &amp; Resource Assets">Resources</button>
                  <button type="button" class="btn btn-sm ${patternUiState.showThemes ? "btn-primary" : "btn-ghost"} mono" id="kgToggleThemesBtn" title="Toggle shared theme star hubs">#Themes</button>
                  <button type="button" class="btn btn-sm ${patternUiState.showKilled ? "btn-primary" : "btn-ghost"} mono" id="kgToggleKilledBtn" title="Toggle killed graveyard ideas">Graveyard</button>
                </div>
              </div>
            </details>
          </div>
        </div>

        ${model.mode === "focus" ? `
          <div class="kg-focus-breadcrumb" id="kgFocusBreadcrumb">
            <div class="kg-focus-breadcrumb-trail">
              <button type="button" class="btn btn-xs btn-ghost mono" id="kgFocusBackBtn">${_ico("arrow-left", 12)} All Circuits</button>
              <span class="mono-dim">&rsaquo;</span>
              <strong>${_esc(ctx, focusCand?.name || "Select Idea")}</strong>
            </div>
            <label class="kg-ctrl-select"><span>Focus Idea</span>
              <select id="kgFocusIdeaSelect" aria-label="Select idea for circuit focus">
                ${activeIdeas.map((c) => `<option value="${_esc(ctx, c.id)}" ${c.id === model.focusIdeaId ? "selected" : ""}>${_esc(ctx, c.name)}</option>`).join("")}
              </select>
            </label>
          </div>
          ${focusEval ? `
            <div class="kg-focus-pnl-bar" id="kgFocusPnLBar">
              <div class="kg-focus-pnl-stats">
                <span class="kg-verdict-pill ${focusVerdictMeta.cssClass}">${_esc(ctx, focusVerdictMeta.label)}</span>
                <span class="kg-focus-pnl-stat">CapEx <strong>${ctx.formatCurrency ? ctx.formatCurrency(focusEval.circuitCapex) : `$${focusEval.circuitCapex}`}</strong> <span class="mono-dim">(Base ${ctx.formatCurrency ? ctx.formatCurrency(focusEval.baselineCapex ?? 0) : `$${focusEval.baselineCapex ?? 0}`})</span></span>
                <span class="kg-focus-pnl-stat">Var/u <strong>${ctx.formatCurrency ? ctx.formatCurrency(focusEval.circuitVariableCost) : `$${focusEval.circuitVariableCost}`}</strong></span>
                <span class="kg-focus-pnl-stat">Margin <strong>${focusEval.impliedGrossMarginPct}%</strong></span>
                <span class="kg-focus-pnl-stat">Break-Even <strong>${focusEval.impliedBreakEvenUnitsMo ?? "—"} u/mo</strong></span>
                <span class="kg-focus-pnl-stat">Lead <strong>${focusEval.circuitLeadTimeDays}d</strong></span>
                ${focusEval.demandSatisfaction === "internal_enabler" && (focusEval.downstreamConsumerIds || []).length
                  ? `<span class="mono-tag tag-cyan">Feeds ${(focusEval.downstreamConsumerIds || []).length} Downstream Idea(s)</span>`
                  : ""}
                ${focusEval.bomDoubleCountWarning?.detected
                  ? `<span class="mono-tag tag-amber" title="${_esc(ctx, focusEval.bomDoubleCountWarning.message || "")}">Check BOM Mode</span>`
                  : ""}
                ${((focusDefects.missingHops || []).length + (focusDefects.spofFuses || []).length + (focusDefects.highResistanceHops || []).length) > 0
                  ? `<span class="mono-tag tag-amber">${(focusDefects.missingHops || []).length + (focusDefects.spofFuses || []).length + (focusDefects.highResistanceHops || []).length} Defects</span>`
                  : `<span class="mono-tag tag-emerald">0 Defects</span>`}
                ${focusCcc ? `
                  <button type="button" class="btn btn-xs btn-ghost mono kg-focus-ccc-btn" id="kgFocusCccToggleBtn" aria-expanded="${patternUiState.focusCccExpanded ? "true" : "false"}" title="Inspect Cash-Conversion Cycle & Working-Capital Buffer">
                    ${_ico("banknote", 12)} CCC ${focusCcc.cashConversionCycleDays}d
                    ${focusCcc.isNegativeWorkingCapital
                      ? `<span class="mono-tag det-ccc-badge-surplus">Negative WC</span>`
                      : (focusCcc.cashStalled
                        ? `<span class="mono-tag det-ccc-badge-stalled">CASH STALLED</span>`
                        : `<span class="mono-tag tag-cyan">Peak ${ctx.formatCurrency ? ctx.formatCurrency(focusCcc.peakWorkingCapitalDrawUsd) : `$${focusCcc.peakWorkingCapitalDrawUsd}`}</span>`)}
                  </button>` : ""}
              </div>
              <div class="head-actions">
                <button type="button" class="btn btn-xs btn-ghost mono" id="kgExportCircuitBtn" data-kg-export-idea="${_esc(ctx, focusCand.id)}" title="Export portable circuit_pack_1.0 JSON">${_ico("download", 12)} Export Pack</button>
                <button type="button" class="btn btn-xs btn-primary mono" id="kgFocusSyncEconBtn">${_ico("refresh", 12)} Sync Circuit Costs → Idea Economics</button>
              </div>
            </div>
            ${focusCcc && patternUiState.focusCccExpanded ? `
              <div class="kg-focus-ccc-detail" id="kgFocusCccDetail">
                <span class="kg-focus-pnl-stat">DIO <strong>${focusCcc.daysInventoryAndBuild}d</strong></span>
                <span class="kg-focus-pnl-stat">DSO <strong>${focusCcc.daysSalesOutstanding}d</strong></span>
                <span class="kg-focus-pnl-stat">DPO <strong>${focusCcc.daysPayableOutstanding}d</strong></span>
                <span class="kg-focus-pnl-stat">Peak Draw <strong>${ctx.formatCurrency ? ctx.formatCurrency(focusCcc.peakWorkingCapitalDrawUsd) : `$${focusCcc.peakWorkingCapitalDrawUsd}`} @ D${focusCcc.peakDrawDay}</strong></span>
                <span class="kg-focus-pnl-stat">Day-90 Cash <strong>${ctx.formatCurrency ? ctx.formatCurrency(focusCcc.endingCashDay90Usd) : `$${focusCcc.endingCashDay90Usd}`}</strong></span>
                <a class="btn btn-xs btn-ghost mono" href="#/ideas/${encodeURIComponent(focusCand.id)}">Open CCC Simulator &rarr;</a>
              </div>` : ""}
          ` : ""}
        ` : ""}

        <div class="kg-canvas-stage ${hasDrawer ? "has-node-drawer" : ""}" id="kgCanvasStage">
          <div class="kg-stage-viewport">
            <div class="kg-floating-pill-bar" id="kgFloatingActionBar" ${pillBarHtml ? "" : "hidden"}>${pillBarHtml}</div>
            <div id="kgCyContainer" aria-label="Interactive Revenue Circuit &amp; Ecosystem Graph"></div>
            <div class="kg-canvas-overlays"></div>
            <div class="kg-semantic-mirror"></div>

            <details class="kg-legend-chip" id="kgLegendDrawer"${patternUiState.legendOpen ? " open" : ""}>
              <summary class="mono" aria-label="Toggle graph legend">
                <span class="kg-leg-item"><span class="kg-leg-swatch" style="background:var(--cyan)"></span>Idea</span>
                <span class="kg-leg-item"><span class="kg-leg-swatch" style="background:var(--amber)"></span>Thought</span>
                <span class="kg-leg-item"><span class="kg-leg-swatch" style="background:var(--violet)"></span>Participant</span>
                <span class="kg-leg-item"><span class="kg-leg-swatch" style="background:var(--emerald)"></span>Swap Pool</span>
                <span class="mono-tag">Legend</span>
              </summary>
              ${_renderCircuitLegendHtml()}
            </details>

            <div class="kg-hud-inspector" id="kgInspectorBar">
              <span class="mono-dim">Hover a node to inspect · &#8984;/Ctrl + Scroll to zoom</span>
            </div>

            <div class="kg-hud-zoom" aria-label="Zoom and layout controls">
              <button type="button" class="btn btn-sm btn-ghost mono" id="kgZoomOutBtn" title="Zoom out">−</button>
              <span class="mono-dim kg-zoom-readout" id="kgZoomLabel">${Math.round(patternUiState.zoom * 100)}%</span>
              <button type="button" class="btn btn-sm btn-ghost mono" id="kgZoomInBtn" title="Zoom in">+</button>
              <button type="button" class="btn btn-sm btn-ghost mono" id="kgZoomResetBtn" title="Reset zoom &amp; fit" aria-label="Reset zoom">${_ico("refresh", 13)}</button>
              <button type="button" class="btn btn-sm btn-ghost mono" id="kgAutoLayoutResetBtn" title="Clear pinned coordinates &amp; re-run auto-layout">Auto-Layout Reset</button>
            </div>

            <div id="kgWireFlowPopover" ${wirePopoverHtml ? "" : "hidden"}>${wirePopoverHtml}</div>
          </div>

          <aside id="kgNodeDrawer" aria-label="Selected node context drawer" ${hasDrawer ? "" : "hidden"}>${nodeDrawerHtml}</aside>
        </div>
      </section>

      <div class="patterns-4-grid mt-16">
        <details class="accordion-panel patterns-drawer" data-pat-section="sweetSpots"${patternUiState.openSections.sweetSpots ? " open" : ""}>
          <summary class="accordion-head">
            <div>
              <strong>Sweet-Spot Convergence (Interest × Edge × Pull)</strong>
            </div>
            <span class="mono-tag tag-cyan">${(pat.convergenceSweetSpots || []).length} Ranked</span>
          </summary>
          <div class="accordion-body">
            <div style="display:flex;flex-direction:column;gap:8px">
              ${(pat.convergenceSweetSpots || []).slice(0, 6).map((s, idx) => `
                <button type="button" class="kv-box pat-row-btn" data-pat-open-idea="${_esc(ctx, s.id)}">
                  <div class="chip-grid">
                    <span class="mono-tag tag-cyan">#${idx + 1} Score ${s.convergenceScore}</span>
                    <span class="mono-tag ${s.passesConstraints ? "tag-emerald" : "tag-crimson"}">${s.passesConstraints ? "Fits Limits" : "Over Limit"}</span>
                    ${(s.antiGoalWarnings || []).length ? `<span class="mono-tag tag-amber">${_ico("alert", 12)} Anti-Goal</span>` : ""}
                  </div>
                  <strong>${_esc(ctx, s.title)}</strong>
                  <div class="mono-dim pat-meta-line">Pull ${s.market_pull} · Edge ${s.personal_edge} · Interest Fit ${s.interest_fit}%</div>
                </button>
              `).join("") || `<div class="mono-dim">Add active opportunities to rank convergence.</div>`}
            </div>
          </div>
        </details>

        <details class="accordion-panel patterns-drawer" data-pat-section="themes"${patternUiState.openSections.themes ? " open" : ""}>
          <summary class="accordion-head">
            <div>
              <strong>Recurring Themes Across Thoughts &amp; Ideas</strong>
            </div>
            <span class="mono-tag tag-emerald">${(pat.recurringThemes || []).length} Themes</span>
          </summary>
          <div class="accordion-body">
            <div style="display:flex;flex-direction:column;gap:8px">
              ${(pat.recurringThemes || []).map((th) => {
                const ideaChips = (th.ideaIds || []).map((iid) => formatRefLink("idea", iid));
                const thChips = (th.thoughtIds || []).map((tid) => formatRefLink("thought", tid));
                return `
                <div class="kv-box">
                  <span class="kv-k">#${_esc(ctx, th.theme)} · ${th.ideaIds.length} ideas, ${th.thoughtIds.length} thoughts</span>
                  <div class="chip-grid mt-8">${ideaChips.concat(thChips).join("") || _esc(ctx, (th.titles || []).join(" · "))}</div>
                </div>`;
              }).join("") || `<div class="mono-dim">Add overlapping tags across thoughts &amp; ideas to reveal themes.</div>`}
            </div>
          </div>
        </details>

        <details class="accordion-panel patterns-drawer" data-pat-section="leverage"${patternUiState.openSections.leverage ? " open" : ""}>
          <summary class="accordion-head">
            <div>
              <strong>Shared Leverage &amp; Reusable Assets</strong>
            </div>
            <span class="mono-tag">${(pat.sharedLeverage || []).length} Shared</span>
          </summary>
          <div class="accordion-body">
            <div style="display:flex;flex-direction:column;gap:8px">
              ${(pat.sharedLeverage || []).map((lv) => `
                <div class="kv-box">
                  <span class="kv-k">${_esc(ctx, _humanizeLabel(lv.type))} · Reused by ${lv.count} ideas</span>
                  <strong>${_esc(ctx, lv.label)}</strong>
                </div>
              `).join("") || `<div class="mono-dim">Populate skills, interests &amp; itemized resources to spot shared leverage.</div>`}
            </div>
          </div>
        </details>

        <details class="accordion-panel patterns-drawer" data-pat-section="blindSpots"${patternUiState.openSections.blindSpots ? " open" : ""}>
          <summary class="accordion-head">
            <div>
              <strong>Blind Spots &amp; Bottleneck Patterns</strong>
            </div>
            <span class="mono-tag ${(pat.blindSpotPatterns || []).length ? "tag-crimson" : ""}">${(pat.blindSpotPatterns || []).length} Patterns</span>
          </summary>
          <div class="accordion-body">
            <div style="display:flex;flex-direction:column;gap:8px">
              ${(pat.blindSpotPatterns || []).map((bs) => {
                const bsLinks = (bs.ideaIds || []).map((oid) => formatRefLink("idea", oid)).join("");
                return `
                <div class="kv-box">
                  <span class="kv-k" style="color:var(--crimson)">${_esc(ctx, _humanizeLabel(bs.category))} · ${bs.gapCount} high-risk gaps (${bs.contradictions} conflicts)</span>
                  <div class="task-sub">Affects ${(bs.ideaIds || []).length} idea(s):</div>
                  ${bsLinks ? `<div class="chip-grid mt-8">${bsLinks}</div>` : ""}
                </div>`;
              }).join("") || `<div class="mono-dim">No repeated high-risk blind spots detected yet.</div>`}
            </div>
          </div>
        </details>
      </div>

      ${(() => {
        const ri = patWithLayouts.resourceIntelligence || ctx.resourceGraph || null;
        const clustersByCat = ri?.clustersByCategory || {};
        const activeCat = patternUiState.resourceClusterCat || "role_group";
        const buckets = clustersByCat[activeCat] || [];
        const riUnits = (Array.isArray(ri?.units) && ri.units.length)
          ? ri.units
          : (Array.isArray(ctx.resourceGraph?.units) ? ctx.resourceGraph.units : []);
        const unitMap = new Map(riUnits.map((u) => [u.unitKey, u]));
        const totalUnitsCount = riUnits.length
          || Number(ri?.summaryKpis?.totalUnits || 0)
          || buckets.reduce((acc, b) => acc + Number(b.unitCount || 0), 0);
        const spofList = ri?.spofAlerts || [];
        const catTabs = [
          ["role_group", "Role Group"],
          ["equivalence_class", "Swap Pools"],
          ["capability_need", "Capabilities & Needs"],
          ["idea_stage", "Idea Stage"],
          ["reuse_tier", "Reuse Tier"],
          ["asset_domain", "Asset Domain"]
        ];
        return `
      <details class="accordion-panel patterns-drawer mt-16" id="patResourceClusterStudio" data-pat-section="resourceClusters"${patternUiState.openSections.resourceClusters ? " open" : ""}>
        <summary class="accordion-head">
          <div>
            <strong>Resource &amp; Ecosystem Clustering Studio</strong>
            <span class="mono-dim"> · Group participants, physical/financial assets &amp; swap pools across 6 categories</span>
          </div>
          <div class="chip-grid">
            <span class="mono-tag tag-cyan">${totalUnitsCount} Units</span>
            ${spofList.length ? `<span class="mono-tag tag-crimson">${spofList.length} SPOF Alert${spofList.length === 1 ? "" : "s"}</span>` : ""}
          </div>
        </summary>
        <div class="accordion-body">
          <div class="res-subfilter-bar" role="tablist" aria-label="Resource clustering categories">
            ${catTabs.map(([cid, clbl]) => `<button type="button" class="filter-pill mono ${activeCat === cid ? "active" : ""}" data-pat-res-cat="${cid}">${clbl}</button>`).join("")}
            <a class="btn btn-xs btn-ghost mono" href="#/resources" style="margin-left:auto">Open Resources Hub &rarr;</a>
          </div>
          ${spofList.length ? `
            <div class="alert-banner alert-amber mt-8">
              <strong>Single Point of Failure Alert:</strong> ${spofList.map((s) => `${_esc(ctx, s.name)} (${s.memberCount} member)`).join(" · ")} — add backup equivalents in Resources &rarr; Swap Pools.
            </div>
          ` : ""}
          <div class="res-cluster-grid mt-12">
            ${buckets.length ? buckets.map((b) => `
              <div class="kv-box res-pat-cluster-box">
                <div class="res-cluster-head">
                  <strong>${_esc(ctx, b.label)}</strong>
                  <span class="mono-tag">${b.unitCount} unit${b.unitCount === 1 ? "" : "s"} · ${b.ideaCount || 0} idea${(b.ideaCount || 0) === 1 ? "" : "s"}</span>
                </div>
                <div class="chip-grid mt-8">
                  ${(b.unitKeys || []).slice(0, 8).map((uk) => {
                    const u = unitMap.get(uk);
                    if (!u) return "";
                    return `<a class="btn btn-xs btn-ghost mono" href="#/resources/${u.unitType}/${encodeURIComponent(u.id)}">${_ico(u.unitType === "entity" ? "users" : "box", 12)} ${_esc(ctx, u.name)}</a>`;
                  }).join("")}
                </div>
              </div>
            `).join("") : `<div class="mono-dim">Add participants, capabilities, or assets in the Resources tab to inspect clusters here.</div>`}
          </div>
        </div>
      </details>`;
      })()}

      <details class="dossier-drawer patterns-drawer mt-16" id="patSequencePlannerDrawer" data-pat-section="sequencePlanner"${patternUiState.openSections.sequencePlanner ? " open" : ""}>
        <summary class="accordion-head">
          <div>
            <strong>${_ico("trending-up", 14)} Portfolio Launch Sequencer</strong>
            <span class="mono-dim"> · Capital &amp; founder-bandwidth wave planner with surplus compounding</span>
          </div>
          <div class="chip-grid">
            <span class="mono-tag tag-cyan">${(sequencePlan.selectedSequence || []).length} Waved</span>
            <span class="mono-tag ${Number(sequencePlan.totalHorizonNetProfitUsd || 0) >= 0 ? "tag-emerald" : "tag-crimson"}">Net ${_esc(ctx, ctx?.formatCurrency ? ctx.formatCurrency(sequencePlan.totalHorizonNetProfitUsd || 0) : `$${Math.round(Number(sequencePlan.totalHorizonNetProfitUsd || 0))}`)}</span>
          </div>
        </summary>
        <div class="dossier-drawer-body accordion-body" id="patSequencePlannerBody">
          ${_renderSequencePlannerInnerHtml(ctx, sequencePlan)}
        </div>
      </details>

      <details class="accordion-panel patterns-drawer mt-16" data-pat-section="linksLedger"${patternUiState.openSections.linksLedger ? " open" : ""}>
        <summary class="accordion-head">
          <div>
            <strong>Cross-Reference Links Ledger (${links.length})</strong>
            <div class="panel-sub">Explicit relationships connecting ideas and thoughts.</div>
          </div>
          <span class="mono-tag tag-cyan">${links.length} Links</span>
        </summary>
        <div class="accordion-body">
          <div style="display:flex;flex-direction:column;gap:8px">
            ${links.length ? links.map((lk) => `
              <div class="kv-box link-ledger-row">
                <div>
                  <div class="chip-grid">
                    <span class="mono-tag tag-cyan">${_esc(ctx, _humanizeLabel(lk.relation))}</span>
                    <span class="mono-tag">Strength ${lk.strength}/5</span>
                    <span class="mono-tag">${_esc(ctx, _humanizeLabel(lk.origin))}</span>
                  </div>
                  <div class="mt-8">
                    <strong>${_esc(ctx, _resolveItemTitle(ctx, lk.sourceType, lk.sourceId))}</strong>
                    <span class="mono-dim"> → </span>
                    <strong>${_esc(ctx, _resolveItemTitle(ctx, lk.targetType, lk.targetId))}</strong>
                  </div>
                  ${lk.note ? `<div class="mono-dim pat-ledger-note">${_esc(ctx, lk.note)}</div>` : ""}
                </div>
                <button type="button" class="btn btn-sm btn-ghost" data-lk-del="${_esc(ctx, lk.id)}" title="Delete cross-link" aria-label="Delete cross-link">${_ico("x", 13)}</button>
              </div>
            `).join("") : `<div class="mono-dim">No cross-links yet. Click <strong>+ Cross-Link</strong> above.</div>`}
          </div>
        </div>
      </details>
    `;

    const stageEl = document.getElementById("kgCanvasStage");
    const inspectorBar = document.getElementById("kgInspectorBar");
    const defaultInspectorHtml = inspectorBar ? inspectorBar.innerHTML : "";
    const zoomLbl = document.getElementById("kgZoomLabel");
    let cyController = null;

    const refreshCanvasOverlays = () => {
      const pillEl = document.getElementById("kgFloatingActionBar");
      const wireEl = document.getElementById("kgWireFlowPopover");
      const drawerEl = document.getElementById("kgNodeDrawer");
      const selSet = new Set(patternUiState.selectedNodeKeys || []);

      if (pillEl) {
        const html = _renderFloatingPillBarHtml(ctx, model);
        pillEl.innerHTML = html;
        pillEl.hidden = !html;
      }
      if (wireEl) {
        const html = _renderWireFlowPopoverHtml(ctx, model);
        wireEl.innerHTML = html;
        wireEl.hidden = !html;
      }
      const openDrawer = Boolean(patternUiState.drawerOpen && patternUiState.activeNodeKey && _findNodeInModelOrState(ctx, model, patternUiState.activeNodeKey));
      if (drawerEl) {
        drawerEl.innerHTML = openDrawer ? _renderNodeDrawerHtml(ctx, patWithLayouts, model) : "";
        drawerEl.hidden = !openDrawer;
      }
      if (stageEl) {
        stageEl.classList.toggle("has-node-drawer", openDrawer);
        stageEl.querySelectorAll(".kg-semantic-mirror .kg-node").forEach((el) => {
          el.classList.toggle("is-selected", selSet.has(el.getAttribute("data-kg-key")));
        });
      }
      if (cyController?.cy && !cyController.cy.destroyed?.()) {
        cyController.cy.nodes().forEach((cn) => {
          cn.toggleClass("is-selected", selSet.has(cn.id()));
        });
        if (typeof cyController.cy.resize === "function") {
          const doResize = () => {
            if (cyController?.cy && !cyController.cy.destroyed?.()) {
              cyController.cy.resize();
            }
          };
          if (typeof requestAnimationFrame === "function") requestAnimationFrame(doResize);
          else doResize();
        }
      }
      bindOverlayHandlers();
    };

    const bindOverlayHandlers = () => {
      const pillEl = document.getElementById("kgFloatingActionBar");
      const drawerEl = document.getElementById("kgNodeDrawer");
      const wireEl = document.getElementById("kgWireFlowPopover");

      pillEl?.querySelectorAll("[data-kg-act]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const act = btn.dataset.kgAct;
          const selKeys = patternUiState.selectedNodeKeys || [];
          const primaryNode = _findNodeInModelOrState(ctx, model, patternUiState.activeNodeKey || selKeys[0]);

          if (act === "clear-selection") {
            patternUiState.selectedNodeKeys = [];
            patternUiState.activeNodeKey = null;
            patternUiState.drawerOpen = false;
            patternUiState.drawerQuickMode = "";
            patternUiState.wirePopoverOpen = false;
            patternUiState.lastSwapPreview = null;
            refreshCanvasOverlays();
            return;
          }
          if (act === "open-circuit" && primaryNode?.type === "idea") {
            patternUiState.layoutMode = "focus";
            patternUiState.focusIdeaId = primaryNode.id;
            renderPatternsView(ctx, callbacks);
            return;
          }
          if (act === "use-sub-idea" && primaryNode?.type === "idea") {
            if (ctx.openStageReuseModal) {
              ctx.openStageReuseModal({
                mode: "reuse",
                unitType: "idea",
                unitId: primaryNode.id,
                roleInStage: primaryNode.outputCapability || primaryNode.label
              });
            }
            return;
          }
          if (act === "add-thought") {
            patternUiState.drawerOpen = true;
            patternUiState.drawerQuickMode = "thought";
            refreshCanvasOverlays();
            return;
          }
          if (act === "derive-idea" || act === "derive-from-selection") {
            patternUiState.drawerOpen = true;
            patternUiState.drawerQuickMode = "derive";
            refreshCanvasOverlays();
            return;
          }
          if (act === "wire-flow" && primaryNode) {
            patternUiState.wiringSourceKey = primaryNode.nodeKey;
            patternUiState.wiringTargetKey = null;
            patternUiState.editingFlowId = "";
            patternUiState.wirePopoverOpen = true;
            refreshCanvasOverlays();
            return;
          }
          if (act === "swap-equiv" && primaryNode) {
            const matchingSA = (state.stageAssignments || []).find((sa) =>
              (sa.assigneeType === primaryNode.type && sa.assigneeId === primaryNode.id && sa.equivalenceClassId) ||
              (primaryNode.type === "equivalence_class" && sa.equivalenceClassId === primaryNode.id)
            );
            if (matchingSA && ctx.openStageReuseModal) {
              ctx.openStageReuseModal({
                mode: "swap",
                assignmentId: matchingSA.id,
                equivalenceClassId: matchingSA.equivalenceClassId,
                currentAssigneeId: matchingSA.assigneeId
              });
            } else {
              patternUiState.drawerOpen = true;
              refreshCanvasOverlays();
              root.VentureToast?.("Add this unit to an Equivalence Swap Pool to swap peers.", "info");
            }
            return;
          }
          if (act === "promote-thought" && primaryNode?.type === "thought") {
            const th = (state.thoughts || []).find((t) => t.id === primaryNode.id);
            if (th) openPromoteThoughtModal(ctx, th, callbacks);
            return;
          }
          if (act === "attach-resource") {
            patternUiState.drawerOpen = true;
            patternUiState.drawerQuickMode = "";
            refreshCanvasOverlays();
            document.getElementById("kgDrawerAttachResourceSelect")?.focus();
            return;
          }
          if (act === "group-swap-pool") {
            const poolKeys = selKeys.filter((k) => /^(entity|resource|idea):/.test(k));
            if (ctx.openEquivalenceClassModal) {
              ctx.openEquivalenceClassModal(null, { preselectedKeys: poolKeys });
            }
            return;
          }
          if (act === "investigate" || act === "investigate-subgraph") {
            const focusNodeKey = primaryNode?.nodeKey || selKeys[0] || "";
            const focusSubgraphKeys = selKeys.length ? [...selKeys] : (focusNodeKey ? [focusNodeKey] : []);
            const oppId = primaryNode?.type === "idea" ? primaryNode.id : "";
            if (typeof ctx.investigateSubgraph === "function") {
              await ctx.investigateSubgraph({
                opportunityId: oppId,
                focusNodeKey,
                focusSubgraphKeys,
                title: selKeys.length >= 2
                  ? `Subgraph Investigation (${selKeys.length} nodes)`
                  : `Investigate: ${primaryNode?.label || focusNodeKey}`
              });
            }
          }
        });
      });

      document.getElementById("kgNodeDrawerCloseBtn")?.addEventListener("click", () => {
        patternUiState.drawerOpen = false;
        patternUiState.drawerQuickMode = "";
        patternUiState.selectedNodeKeys = [];
        patternUiState.activeNodeKey = null;
        patternUiState.wirePopoverOpen = false;
        patternUiState.lastSwapPreview = null;
        refreshCanvasOverlays();
      });

      drawerEl?.querySelectorAll("[data-kg-cancel-quick]").forEach((btn) => {
        btn.addEventListener("click", () => {
          patternUiState.drawerQuickMode = "";
          refreshCanvasOverlays();
        });
      });

      document.getElementById("kgQuickThoughtForm")?.addEventListener("submit", async (e) => {
        e.preventDefault();
        const title = document.getElementById("kgQuickThoughtTitle")?.value.trim();
        const body = document.getElementById("kgQuickThoughtBody")?.value.trim() || "";
        if (!title) return;
        const selKeys = patternUiState.selectedNodeKeys || [];
        const linkedIdeaIds = selKeys.filter((k) => k.startsWith("idea:")).map((k) => k.slice(5));
        const linkedResourceKeys = selKeys.filter((k) => /^(entity|resource|equivalence_class|idea):/.test(k));
        const res = await fetch("/api/thoughts", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            title,
            body,
            kind: "spark",
            energyScore: 4,
            status: linkedIdeaIds.length ? "incubating" : "raw",
            linkedIdeaIds,
            linkedResourceKeys
          })
        });
        if (res.ok) {
          patternUiState.drawerQuickMode = "";
          root.VentureToast?.("Captured linked thought.", "ok");
          if (callbacks?.onReloadDecisionState) await callbacks.onReloadDecisionState();
        }
      });

      document.getElementById("kgDeriveIdeaForm")?.addEventListener("submit", async (e) => {
        e.preventDefault();
        const title = document.getElementById("kgDeriveIdeaTitle")?.value.trim() || "";
        const stage = _normStage(document.getElementById("kgDeriveIdeaStage")?.value || "build", "build");
        const flowType = document.getElementById("kgDeriveIdeaFlowType")?.value || "material";
        const nodeKeys = (patternUiState.selectedNodeKeys || []).length
          ? [...patternUiState.selectedNodeKeys]
          : (patternUiState.activeNodeKey ? [patternUiState.activeNodeKey] : []);
        if (!nodeKeys.length) return;
        if (typeof ctx.deriveIdeaFromNodes === "function") {
          const out = await ctx.deriveIdeaFromNodes({ nodeKeys, title, stage, flowType });
          if (out && out.ok) {
            patternUiState.drawerQuickMode = "";
            if (out.idea?.id) {
              patternUiState.layoutMode = "focus";
              patternUiState.focusIdeaId = out.idea.id;
            }
            const freshCtx = callbacks?.getFreshCtx?.() || root.VentureAppHooks?.().buildUiCtx?.() || ctx;
            const freshCbs = root.VentureAppHooks?.().getDecisionCallbacks?.() || callbacks;
            renderPatternsView(freshCtx, freshCbs);
          }
        }
      });

      drawerEl?.querySelectorAll("[data-kg-drawer-focus-idea]").forEach((btn) => {
        btn.addEventListener("click", () => {
          patternUiState.layoutMode = "focus";
          patternUiState.focusIdeaId = btn.dataset.kgDrawerFocusIdea || "";
          renderPatternsView(ctx, callbacks);
        });
      });

      drawerEl?.querySelectorAll("[data-kg-drawer-sync-econ]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const iid = btn.dataset.kgDrawerSyncEcon;
          if (iid && typeof ctx.syncCircuitEcon === "function") {
            await ctx.syncCircuitEcon(iid);
          }
        });
      });

      drawerEl?.querySelectorAll("[data-kg-export-idea]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const iid = btn.dataset.kgExportIdea;
          if (iid && typeof ctx.exportCircuitPack === "function") {
            const pack = await ctx.exportCircuitPack(iid);
            if (pack && typeof document !== "undefined" && typeof Blob === "function" && typeof URL !== "undefined" && typeof URL.createObjectURL === "function") {
              const blob = new Blob([JSON.stringify(pack, null, 2)], { type: "application/json" });
              const url = URL.createObjectURL(blob);
              const a = document.createElement("a");
              a.href = url;
              a.download = `${iid}_circuit_pack.json`;
              document.body.appendChild(a);
              a.click();
              a.remove();
              setTimeout(() => URL.revokeObjectURL(url), 1000);
            }
          }
        });
      });

      document.getElementById("kgDrawerLogActualsBtn")?.addEventListener("click", () => {
        patternUiState.drawerActualsOpen = !patternUiState.drawerActualsOpen;
        refreshCanvasOverlays();
      });

      document.getElementById("kgDrawerActualsForm")?.addEventListener("submit", async (e) => {
        e.preventDefault();
        const saId = document.getElementById("kgDrawerActualsSaSelect")?.value || "";
        const rawCost = String(document.getElementById("kgDrawerActualCost")?.value ?? "").trim();
        const rawLead = String(document.getElementById("kgDrawerActualLead")?.value ?? "").trim();
        const rawNote = String(document.getElementById("kgDrawerActualNote")?.value ?? "").trim();
        const fromDispCost = (v) => (ctx && typeof ctx.fromDisplayMoney === "function" ? ctx.fromDisplayMoney(v) : v);
        const payload = {
          ...(rawCost !== "" ? { actualUnitCost: Math.max(0, fromDispCost(Number(rawCost))) } : {}),
          ...(rawLead !== "" ? { actualLeadDays: Math.max(0, Number(rawLead)) } : {}),
          ...(rawNote !== "" ? { actualSourceNote: rawNote } : {})
        };
        if (!saId || !Object.keys(payload).length) return;
        if (typeof ctx.recordStageActuals === "function") {
          await ctx.recordStageActuals(saId, payload);
        } else {
          const sa = (state.stageAssignments || []).find((x) => x.id === saId);
          if (sa) {
            if (payload.actualUnitCost !== undefined) sa.actualUnitCost = payload.actualUnitCost;
            if (payload.actualLeadDays !== undefined) sa.actualLeadDays = payload.actualLeadDays;
            if (payload.actualSourceNote !== undefined) sa.actualSourceNote = payload.actualSourceNote;
            sa.actualVerifiedAt = new Date().toISOString();
          }
        }
        patternUiState.drawerActualsOpen = false;
        const freshCtx = callbacks?.getFreshCtx?.() || root.VentureAppHooks?.().buildUiCtx?.() || ctx;
        const freshCbs = root.VentureAppHooks?.().getDecisionCallbacks?.() || callbacks;
        renderPatternsView(freshCtx, freshCbs);
      });

      drawerEl?.querySelectorAll("[data-kg-shock]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const primaryNode = _findNodeInModelOrState(ctx, model, patternUiState.activeNodeKey);
          if (!primaryNode) return;
          const shockType = btn.dataset.kgShock || "offline";
          const mag = Number(btn.dataset.kgShockMag || 0) || 0;
          let sim = null;
          if (typeof ctx.simulateNodeShock === "function") {
            sim = await ctx.simulateNodeShock(primaryNode.type, primaryNode.id, shockType, mag, true);
          } else if (Engine && typeof Engine.simulateNodeShock === "function") {
            sim = Engine.simulateNodeShock(primaryNode.type, primaryNode.id, shockType, mag, true, {
              candidates: state.candidates || [],
              entities: state.entities || [],
              resources: state.resources || [],
              equivalenceClasses: state.equivalenceClasses || [],
              stageAssignments: state.stageAssignments || [],
              circuitFlows: state.circuitFlows || [],
              selfGraph: state.selfGraph || {},
              profile: state.profile || {},
              meta: ctx.meta || {}
            });
          }
          if (!sim || typeof sim !== "object") {
            sim = _fallbackSimulateShock(primaryNode.type, primaryNode.id, shockType, mag, ctx);
          }
          patternUiState.shockOverlay = sim;
          renderPatternsView(ctx, callbacks);
        });
      });

      document.getElementById("kgShockApplyFailoverBtn")?.addEventListener("click", async () => {
        const sim = patternUiState.shockOverlay;
        if (!sim || !(sim.failoverPlan || []).length) return;
        const tgt = sim.target || {};
        if (typeof ctx.applyShockFailover === "function") {
          await ctx.applyShockFailover(tgt.nodeType, tgt.nodeId, sim.shockType || "offline", Number(sim.magnitude || 0));
        }
        patternUiState.shockOverlay = null;
        const freshCtx = callbacks?.getFreshCtx?.() || root.VentureAppHooks?.().buildUiCtx?.() || ctx;
        const freshCbs = root.VentureAppHooks?.().getDecisionCallbacks?.() || callbacks;
        renderPatternsView(freshCtx, freshCbs);
      });

      document.getElementById("kgShockClearBtn")?.addEventListener("click", () => {
        patternUiState.shockOverlay = null;
        renderPatternsView(ctx, callbacks);
      });

      document.getElementById("kgDrawerAttachResourceBtn")?.addEventListener("click", async () => {
        const tid = patternUiState.activeNodeKey?.startsWith("thought:") ? patternUiState.activeNodeKey.slice(8) : "";
        const rk = document.getElementById("kgDrawerAttachResourceSelect")?.value || "";
        const th = (state.thoughts || []).find((t) => t.id === tid);
        if (!tid || !rk || !th) return;
        const nextKeys = Array.from(new Set([...(th.linkedResourceKeys || []), rk]));
        if (typeof ctx.attachThoughtResources === "function") {
          await ctx.attachThoughtResources(tid, nextKeys);
        }
      });

      drawerEl?.querySelectorAll("[data-kg-detach-res]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const [tid, ...rkParts] = (btn.dataset.kgDetachRes || "").split("|");
          const rk = rkParts.join("|");
          const th = (state.thoughts || []).find((t) => t.id === tid);
          if (!th || !rk || typeof ctx.attachThoughtResources !== "function") return;
          const nextKeys = (th.linkedResourceKeys || []).filter((k) => k !== rk);
          await ctx.attachThoughtResources(tid, nextKeys);
        });
      });

      document.getElementById("kgDrawerSwapPreviewBtn")?.addEventListener("click", async () => {
        const saId = document.getElementById("kgDrawerSwapSaSelect")?.value || "";
        const peerVal = document.getElementById("kgDrawerSwapPeerSelect")?.value || "";
        const scope = document.getElementById("kgDrawerSwapScopeSelect")?.value || "single";
        const [newType, ...rest] = peerVal.split(":");
        const newId = rest.join(":");
        if (!saId || !newId || typeof ctx.previewCircuitSwap !== "function") return;
        patternUiState.lastSwapPreview = await ctx.previewCircuitSwap(saId, newId, newType, scope);
        refreshCanvasOverlays();
      });

      document.getElementById("kgDrawerSwapApplyBtn")?.addEventListener("click", async () => {
        const prev = patternUiState.lastSwapPreview;
        if (!prev || prev.wouldCreateCycle || typeof ctx.applyCircuitSwap !== "function") return;
        patternUiState.lastSwapPreview = null;
        const out = await ctx.applyCircuitSwap(
          prev.assignmentId,
          prev.newAssignee?.id,
          prev.newAssignee?.type || "entity",
          prev.cascadeScope || "single",
          "Swapped from Circuit Canvas drawer"
        );
        if (!out) {
          patternUiState.lastSwapPreview = prev;
          refreshCanvasOverlays();
        }
      });

      document.getElementById("kgDrawerWireFlowBtn")?.addEventListener("click", () => {
        patternUiState.wiringSourceKey = patternUiState.activeNodeKey;
        patternUiState.wiringTargetKey = null;
        patternUiState.editingFlowId = "";
        patternUiState.wirePopoverOpen = true;
        refreshCanvasOverlays();
      });

      drawerEl?.querySelectorAll("[data-kg-edit-flow]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const cf = (state.circuitFlows || []).find((x) => x.id === btn.dataset.kgEditFlow);
          if (!cf) return;
          patternUiState.editingFlowId = cf.id;
          patternUiState.wiringSourceKey = `${cf.fromNodeType}:${cf.fromNodeId}`;
          patternUiState.wiringTargetKey = `${cf.toNodeType}:${cf.toNodeId}`;
          patternUiState.wirePopoverOpen = true;
          refreshCanvasOverlays();
        });
      });

      drawerEl?.querySelectorAll("[data-kg-del-flow]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const fid = btn.dataset.kgDelFlow;
          if (fid && typeof ctx.deleteCircuitFlow === "function") {
            await ctx.deleteCircuitFlow(fid);
          }
        });
      });

      const closeWirePopover = () => {
        patternUiState.wirePopoverOpen = false;
        patternUiState.editingFlowId = "";
        patternUiState.wiringTargetKey = null;
        refreshCanvasOverlays();
      };
      document.getElementById("kgWireCancelBtn")?.addEventListener("click", closeWirePopover);
      document.getElementById("kgWireCancelFooterBtn")?.addEventListener("click", closeWirePopover);

      const syncWireEquipGuardrail = (autoSwitch = false) => {
        const sVal = document.getElementById("kgWireSourceSelect")?.value || "";
        const tVal = document.getElementById("kgWireTargetSelect")?.value || "";
        const ftSel = document.getElementById("kgWireFlowTypeSelect");
        const cadSel = document.getElementById("kgWireCadenceSelect");
        const warnEl = document.getElementById("kgWireEquipWarn");
        const isEq = [sVal, tVal].some((k) => {
          if (!k.startsWith("resource:")) return false;
          const rObj = (state.resources || []).find((x) => x && x.id === k.slice(9));
          const cat = String(rObj?.category || "").toLowerCase();
          return cat === "equipment" || cat === "facility" || cat === "tooling" || cat === "capital_facility";
        });
        if (autoSwitch && isEq && ftSel && ftSel.value === "material") {
          ftSel.value = "capital";
          if (cadSel) cadSel.value = "one_time";
        }
        if (warnEl) warnEl.hidden = !(isEq && ftSel && ftSel.value === "material");
      };
      document.getElementById("kgWireSourceSelect")?.addEventListener("change", () => syncWireEquipGuardrail(true));
      document.getElementById("kgWireTargetSelect")?.addEventListener("change", () => syncWireEquipGuardrail(true));
      document.getElementById("kgWireFlowTypeSelect")?.addEventListener("change", () => syncWireEquipGuardrail(false));

      wireEl?.querySelector("#kgWireFlowForm")?.addEventListener("submit", async (e) => {
        e.preventDefault();
        const flowId = document.getElementById("kgWireFlowId")?.value.trim() || "";
        const srcRaw = document.getElementById("kgWireSourceSelect")?.value || "";
        const tgtRaw = document.getElementById("kgWireTargetSelect")?.value || "";
        const ideaId = document.getElementById("kgWireIdeaContextSelect")?.value || "";
        const flowType = document.getElementById("kgWireFlowTypeSelect")?.value || "material";
        const stage = _normStage(document.getElementById("kgWireStageSelect")?.value || "build", "build");
        const rawUnitDisp = Math.max(0, Number(document.getElementById("kgWireUnitValueInput")?.value || 0) || 0);
        const unitValueUsd = ctx && typeof ctx.fromDisplayMoney === "function" ? ctx.fromDisplayMoney(rawUnitDisp) : rawUnitDisp;
        const latencyDays = Math.max(0, Number(document.getElementById("kgWireLatencyInput")?.value || 0) || 0);
        const paymentTermsDays = Math.max(0, Math.min(365, Math.round(Number(document.getElementById("kgWirePaymentTermsInput")?.value || 0) || 0)));
        const upfrontDepositPct = Math.max(0, Math.min(100, Number(document.getElementById("kgWireDepositPctInput")?.value || 0) || 0));
        const billingCadence = document.getElementById("kgWireCadenceSelect")?.value || "one_time";
        const label = document.getElementById("kgWireLabelInput")?.value.trim() || "";
        const [fromNodeType, ...fromRest] = srcRaw.split(":");
        const [toNodeType, ...toRest] = tgtRaw.split(":");
        const fromNodeId = fromRest.join(":");
        const toNodeId = toRest.join(":");
        if (!ideaId || !fromNodeId || !toNodeId || srcRaw === tgtRaw) {
          root.VentureToast?.("Pick two distinct nodes and a Target Idea Context.", "warn");
          return;
        }
        if (typeof ctx.wireCircuitFlow === "function") {
          const prevPopover = {
            wirePopoverOpen: patternUiState.wirePopoverOpen,
            editingFlowId: patternUiState.editingFlowId,
            wiringSourceKey: patternUiState.wiringSourceKey,
            wiringTargetKey: patternUiState.wiringTargetKey
          };
          patternUiState.wirePopoverOpen = false;
          patternUiState.editingFlowId = "";
          patternUiState.wiringSourceKey = null;
          patternUiState.wiringTargetKey = null;
          const out = await ctx.wireCircuitFlow({
            ...(flowId ? { id: flowId } : {}),
            ideaId,
            fromNodeType,
            fromNodeId,
            toNodeType,
            toNodeId,
            flowType,
            stage,
            label,
            unitValueUsd,
            latencyDays,
            paymentTermsDays,
            upfrontDepositPct,
            billingCadence
          });
          if (out && out.ok === false) {
            patternUiState.wirePopoverOpen = prevPopover.wirePopoverOpen;
            patternUiState.editingFlowId = prevPopover.editingFlowId;
            patternUiState.wiringSourceKey = prevPopover.wiringSourceKey;
            patternUiState.wiringTargetKey = prevPopover.wiringTargetKey;
            refreshCanvasOverlays();
          }
        }
      });
    };

    const cyCallbacks = {
      selectedNodeKeys: patternUiState.selectedNodeKeys,
      initialZoom: patternUiState.zoom,
      isWiringMode: () => Boolean(patternUiState.wirePopoverOpen && patternUiState.wiringSourceKey && !patternUiState.wiringTargetKey),
      onWireTargetClick: (targetNode) => {
        if (!targetNode?.nodeKey) return;
        patternUiState.wiringTargetKey = targetNode.nodeKey;
        const tgtSel = document.getElementById("kgWireTargetSelect");
        if (tgtSel) tgtSel.value = targetNode.nodeKey;
        refreshCanvasOverlays();
      },
      onNodeSelect: (nodeKey) => {
        patternUiState.selectedNodeKeys = [nodeKey];
        patternUiState.activeNodeKey = nodeKey;
        patternUiState.drawerOpen = true;
        patternUiState.drawerQuickMode = "";
        patternUiState.lastSwapPreview = null;
        refreshCanvasOverlays();
      },
      onNodeMultiSelect: (nodeKey) => {
        const cur = new Set(patternUiState.selectedNodeKeys || []);
        if (cur.has(nodeKey)) cur.delete(nodeKey);
        else cur.add(nodeKey);
        patternUiState.selectedNodeKeys = [...cur];
        patternUiState.activeNodeKey = cur.has(nodeKey) ? nodeKey : (patternUiState.selectedNodeKeys[0] || null);
        patternUiState.drawerOpen = patternUiState.selectedNodeKeys.length > 0;
        patternUiState.drawerQuickMode = "";
        refreshCanvasOverlays();
      },
      onCanvasClear: () => {
        patternUiState.selectedNodeKeys = [];
        patternUiState.activeNodeKey = null;
        patternUiState.drawerOpen = false;
        patternUiState.drawerQuickMode = "";
        patternUiState.wirePopoverOpen = false;
        patternUiState.wiringTargetKey = null;
        patternUiState.lastSwapPreview = null;
        refreshCanvasOverlays();
      },
      onNodeHover: (nodeObj) => {
        if (!inspectorBar) return;
        if (!nodeObj) {
          inspectorBar.innerHTML = defaultInspectorHtml;
          return;
        }
        const vLabel = nodeObj.verdict ? ` · ${(CIRCUIT_VERDICT_META[nodeObj.verdict]?.label || nodeObj.verdict)}` : "";
        inspectorBar.innerHTML = `<strong>${_esc(ctx, nodeObj.label)}</strong> <span class="mono-dim">· ${_esc(ctx, _humanizeLabel(nodeObj.type))}${_esc(ctx, vLabel)} · ${nodeObj.degree || 0} links</span>`;
      },
      onWheelScrollHint: () => {
        if (!inspectorBar) return;
        inspectorBar.innerHTML = `<span class="mono-dim">Scrolling page · hold <strong>&#8984;/Ctrl + Scroll</strong> to zoom canvas</span>`;
        clearTimeout(patternUiState._wheelHintTimer);
        patternUiState._wheelHintTimer = setTimeout(() => {
          if (inspectorBar && document.body?.contains?.(inspectorBar)) {
            inspectorBar.innerHTML = defaultInspectorHtml;
          }
        }, 2200);
      },
      onToggleCompound: (compKey) => {
        if (patternUiState.collapsedCompounds.has(compKey)) patternUiState.collapsedCompounds.delete(compKey);
        else patternUiState.collapsedCompounds.add(compKey);
        renderPatternsView(ctx, callbacks);
      },
      onZoomChange: (z) => {
        patternUiState.zoom = z;
        if (zoomLbl) zoomLbl.textContent = `${Math.round(z * 100)}%`;
      },
      onLayoutChange: (viewKey, positions) => {
        if (typeof ctx.saveCanvasLayout === "function") {
          ctx.saveCanvasLayout(viewKey, positions, false);
        }
      }
    };

    cyController = CircuitGraph && typeof CircuitGraph.mountOrUpdate === "function"
      ? CircuitGraph.mountOrUpdate(stageEl, model, cyCallbacks)
      : _fallbackMountCanvas(stageEl, model);

    bindOverlayHandlers();

    document.getElementById("kgSearchInput")?.addEventListener("input", (ev) => {
      cyController?.searchHighlight?.(ev.target.value);
    });
    document.getElementById("kgZoomInBtn")?.addEventListener("click", () => cyController?.zoomIn?.());
    document.getElementById("kgZoomOutBtn")?.addEventListener("click", () => cyController?.zoomOut?.());
    document.getElementById("kgZoomResetBtn")?.addEventListener("click", () => cyController?.resetZoom?.());
    document.getElementById("kgAutoLayoutResetBtn")?.addEventListener("click", async () => {
      if (typeof ctx.saveCanvasLayout === "function") {
        await ctx.saveCanvasLayout(model.viewKey, [], true);
      }
      patternUiState.zoom = 1;
      renderPatternsView(ctx, callbacks);
    });

    document.getElementById("kgOptionsPopover")?.addEventListener("toggle", (ev) => {
      patternUiState.optionsOpen = Boolean(ev.currentTarget.open);
    });
    document.getElementById("kgLegendDrawer")?.addEventListener("toggle", (ev) => {
      patternUiState.legendOpen = Boolean(ev.currentTarget.open);
    });
    host.querySelectorAll("[data-pat-section]").forEach((det) => {
      det.addEventListener("toggle", () => {
        const key = det.dataset.patSection;
        if (key && Object.prototype.hasOwnProperty.call(patternUiState.openSections, key)) {
          patternUiState.openSections[key] = Boolean(det.open);
        }
      });
    });

    const bindReverseSynthDrawer = () => {
      const drawerHost = document.getElementById("kgReverseSynthDrawer");
      if (!drawerHost) return;
      const curBps = _getReverseSynthBlueprints(ctx);
      const bpMap = new Map(curBps.map((b) => [b.blueprintId, b]));

      document.getElementById("kgReverseSynthCloseBtn")?.addEventListener("click", () => {
        patternUiState.reverseSynthOpen = false;
        renderPatternsView(ctx, callbacks);
      });

      document.getElementById("kgReverseSynthRefreshBtn")?.addEventListener("click", async () => {
        if (typeof ctx.synthesizeReverseCircuits === "function") {
          patternUiState.reverseSynthLoading = true;
          try {
            const out = await ctx.synthesizeReverseCircuits({ limit: 12 });
            if (out && Array.isArray(out.blueprints)) {
              patternUiState.reverseSynthData = out;
            }
          } catch (_) {}
          patternUiState.reverseSynthLoading = false;
        } else {
          patternUiState.reverseSynthData = null;
        }
        if (patternUiState.reverseSynthOpen) {
          const target = document.getElementById("kgReverseSynthDrawer");
          if (target) {
            target.innerHTML = _renderReverseSynthDrawerInnerHtml(ctx, _getReverseSynthBlueprints(ctx));
            bindReverseSynthDrawer();
          }
        }
      });

      drawerHost.querySelectorAll("[data-kg-materialize-bp]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const bpId = btn.dataset.kgMaterializeBp;
          const bp = bpMap.get(bpId);
          if (!bpId) return;
          if (typeof ctx.materializeReverseCircuit === "function") {
            const out = await ctx.materializeReverseCircuit(bpId, {
              enqueueMissingHopsResearch: false,
              blueprint: bp
            });
            const newId = out?.ideaId || out?.opportunity?.id;
            if (newId) {
              patternUiState.layoutMode = "focus";
              patternUiState.focusIdeaId = newId;
              patternUiState.reverseSynthOpen = false;
              const freshCtx = callbacks?.getFreshCtx?.() || root.VentureAppHooks?.().buildUiCtx?.() || ctx;
              const freshCbs = root.VentureAppHooks?.().getDecisionCallbacks?.() || callbacks;
              renderPatternsView(freshCtx, freshCbs);
            }
          } else {
            root.VentureToast?.("Materialize endpoint unavailable in offline mode.", "warn");
          }
        });
      });

      drawerHost.querySelectorAll("[data-kg-close-hops-bp]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const bpId = btn.dataset.kgCloseHopsBp;
          const bp = bpMap.get(bpId);
          if (!bpId) return;
          if (typeof ctx.materializeReverseCircuit === "function") {
            const out = await ctx.materializeReverseCircuit(bpId, {
              enqueueMissingHopsResearch: true,
              askGeminiToCloseHops: true,
              blueprint: bp
            });
            const newId = out?.ideaId || out?.opportunity?.id;
            if (newId) {
              patternUiState.layoutMode = "focus";
              patternUiState.focusIdeaId = newId;
              patternUiState.reverseSynthOpen = false;
              const freshCtx = callbacks?.getFreshCtx?.() || root.VentureAppHooks?.().buildUiCtx?.() || ctx;
              const freshCbs = root.VentureAppHooks?.().getDecisionCallbacks?.() || callbacks;
              renderPatternsView(freshCtx, freshCbs);
            }
          } else {
            root.VentureToast?.("Gemini hop-closing requires server wiring.", "warn");
          }
        });
      });
    };

    if (patternUiState.reverseSynthOpen) {
      bindReverseSynthDrawer();
    }

    document.getElementById("kgReverseSynthBtn")?.addEventListener("click", async () => {
      patternUiState.reverseSynthOpen = !patternUiState.reverseSynthOpen;
      renderPatternsView(ctx, callbacks);
      if (patternUiState.reverseSynthOpen && typeof ctx.synthesizeReverseCircuits === "function") {
        patternUiState.reverseSynthLoading = true;
        try {
          const out = await ctx.synthesizeReverseCircuits({ limit: 12 });
          if (out && Array.isArray(out.blueprints)) {
            patternUiState.reverseSynthData = out;
          }
        } catch (_) {}
        patternUiState.reverseSynthLoading = false;
        const target = document.getElementById("kgReverseSynthDrawer");
        if (target && patternUiState.reverseSynthOpen) {
          target.innerHTML = _renderReverseSynthDrawerInnerHtml(ctx, _getReverseSynthBlueprints(ctx));
          bindReverseSynthDrawer();
        }
      }
    });

    document.getElementById("patNewLinkBtn")?.addEventListener("click", () => openIdeaLinkModal(ctx, {}, callbacks));
    document.getElementById("patAskGeminiBtn")?.addEventListener("click", () => {
      const constraintOverrides = _getLiveConstraintOverrides(ctx);
      if (root.VentureQueueUI && typeof root.VentureQueueUI.enqueueResearchJob === "function") {
        root.VentureQueueUI.enqueueResearchJob(ctx, { jobType: "analyze_patterns", constraintOverrides }, callbacks);
      } else {
        openCompiledPromptModal(
          ctx,
          "Cross-Idea Pattern & Portfolio Leverage Prompt",
          "/api/gemini/prompt/patterns",
          { constraintOverrides },
          callbacks
        );
      }
    });
    document.getElementById("patInspectPromptBtn")?.addEventListener("click", () => {
      openCompiledPromptModal(
        ctx,
        "Cross-Idea Pattern & Portfolio Leverage Prompt",
        "/api/gemini/prompt/patterns",
        { constraintOverrides: _getLiveConstraintOverrides(ctx) },
        callbacks
      );
    });
    document.getElementById("patConstellationToggleBtn")?.addEventListener("click", () => {
      patternUiState.constellationShowAll = !patternUiState.constellationShowAll;
      renderPatternsView(ctx, callbacks);
    });
    document.getElementById("kgJumpSequencerBtn")?.addEventListener("click", () => {
      patternUiState.openSections.sequencePlanner = true;
      const drawer = document.getElementById("patSequencePlannerDrawer");
      if (drawer) {
        /** @type {HTMLDetailsElement} */ (drawer).open = true;
        drawer.scrollIntoView?.({ behavior: "smooth", block: "start" });
      }
    });

    const switchMode = (nextMode) => {
      patternUiState.layoutMode = nextMode;
      patternUiState.zoom = 1;
      patternUiState.panX = 0;
      patternUiState.panY = 0;
      patternUiState.selectedNodeKeys = [];
      patternUiState.activeNodeKey = null;
      patternUiState.drawerOpen = false;
      patternUiState.drawerQuickMode = "";
      patternUiState.wirePopoverOpen = false;
      patternUiState.lastSwapPreview = null;
      patternUiState.shockOverlay = null;
      renderPatternsView(ctx, callbacks);
    };
    if (typeof document !== "undefined" && !patternUiState._escDismissBound) {
      patternUiState._escDismissBound = true;
      document.addEventListener("keydown", (ev) => {
        if (ev.key !== "Escape") return;
        const hasOverlay = patternUiState.drawerOpen || patternUiState.wirePopoverOpen || (patternUiState.selectedNodeKeys || []).length > 0;
        if (!hasOverlay || !document.getElementById("kgCanvasStage")) return;
        patternUiState.drawerOpen = false;
        patternUiState.drawerQuickMode = "";
        patternUiState.wirePopoverOpen = false;
        patternUiState.selectedNodeKeys = [];
        patternUiState.activeNodeKey = null;
        patternUiState.lastSwapPreview = null;
        if (typeof patternUiState._refreshOverlaysFn === "function") {
          patternUiState._refreshOverlaysFn();
        }
      });
    }
    patternUiState._refreshOverlaysFn = refreshCanvasOverlays;
    document.getElementById("kgModeCircuitBtn")?.addEventListener("click", () => switchMode("circuit"));
    document.getElementById("kgModeConstellationBtn")?.addEventListener("click", () => switchMode("constellation"));
    document.getElementById("kgModeQuadBtn")?.addEventListener("click", () => switchMode("quadrants"));
    document.getElementById("kgModeFocusBtn")?.addEventListener("click", () => switchMode("focus"));

    document.getElementById("kgFocusBackBtn")?.addEventListener("click", () => switchMode("circuit"));
    document.getElementById("kgFocusIdeaSelect")?.addEventListener("change", (ev) => {
      patternUiState.focusIdeaId = ev.target.value;
      renderPatternsView(ctx, callbacks);
    });
    document.getElementById("kgFocusSyncEconBtn")?.addEventListener("click", async () => {
      if (model.focusIdeaId && typeof ctx.syncCircuitEcon === "function") {
        await ctx.syncCircuitEcon(model.focusIdeaId);
      }
    });
    document.getElementById("kgExportCircuitBtn")?.addEventListener("click", async () => {
      const iid = model.focusIdeaId;
      if (iid && typeof ctx.exportCircuitPack === "function") {
        const pack = await ctx.exportCircuitPack(iid);
        if (pack && typeof document !== "undefined" && typeof Blob === "function" && typeof URL !== "undefined" && typeof URL.createObjectURL === "function") {
          const blob = new Blob([JSON.stringify(pack, null, 2)], { type: "application/json" });
          const url = URL.createObjectURL(blob);
          const a = document.createElement("a");
          a.href = url;
          a.download = `${iid}_circuit_pack.json`;
          document.body.appendChild(a);
          a.click();
          a.remove();
          setTimeout(() => URL.revokeObjectURL(url), 1000);
        }
      }
    });

    const refreshSeqPlanner = async () => {
      const rev = ctx?.stateRevision ?? "__no_rev__";
      const opts = {
        horizonMonths: patternUiState.seqHorizon || 12,
        maxConcurrentIdeas: patternUiState.seqMaxConcurrent || 2,
        reinvestSurplus: patternUiState.seqReinvest !== false
      };
      const key = `${rev}|${opts.horizonMonths}|${opts.maxConcurrentIdeas}|${opts.reinvestSurplus ? 1 : 0}`;
      let plan = null;
      if (typeof ctx.planPortfolioSequence === "function") {
        try {
          plan = await ctx.planPortfolioSequence(opts);
        } catch (_) {
          plan = null;
        }
      }
      if (!plan || typeof plan !== "object") {
        plan = _computeClientSequencePlanFallback(ctx, opts);
      }
      patternUiState.seqPlanCache = { key, plan };
      const bodyEl = document.getElementById("patSequencePlannerBody");
      if (bodyEl) {
        bodyEl.innerHTML = _renderSequencePlannerInnerHtml(ctx, plan);
        bindSeqPlannerEvents();
      } else {
        renderPatternsView(ctx, callbacks);
      }
    };

    const bindSeqPlannerEvents = () => {
      document.getElementById("patSeqHorizonSelect")?.addEventListener("change", (ev) => {
        patternUiState.seqHorizon = Number(ev.target.value) || 12;
        refreshSeqPlanner();
      });
      document.getElementById("patSeqMaxConcurrentSelect")?.addEventListener("change", (ev) => {
        patternUiState.seqMaxConcurrent = Number(ev.target.value) || 2;
        refreshSeqPlanner();
      });
      document.getElementById("patSeqReinvestToggle")?.addEventListener("change", (ev) => {
        patternUiState.seqReinvest = Boolean(ev.target.checked);
        refreshSeqPlanner();
      });
    };
    bindSeqPlannerEvents();

    document.getElementById("kgDeriveNodesBtn")?.addEventListener("click", () => {
      openDeriveNodesModal(ctx, callbacks);
    });

    document.getElementById("kgFromTemplateBtn")?.addEventListener("click", async () => {
      const sel = document.getElementById("kgFromTemplateSelect");
      const tplId = sel?.value || STARTER_CIRCUIT_TEMPLATES[0].id;
      if (!tplId) return;
      await openTemplateInstantiateModal(ctx, tplId, callbacks);
    });

    if (patternUiState.circuitTemplatesCache === null && typeof ctx.listCircuitTemplates === "function") {
      Promise.resolve(ctx.listCircuitTemplates()).then((res) => {
        const tpls = Array.isArray(res?.templates) ? res.templates : (Array.isArray(res) ? res : null);
        if (tpls && tpls.length) {
          patternUiState.circuitTemplatesCache = tpls;
          const sel = document.getElementById("kgFromTemplateSelect");
          if (sel) {
            const prevVal = sel.value;
            sel.innerHTML = tpls.map((t) => `<option value="${_esc(ctx, t.id)}">${_esc(ctx, t.title || t.id)}</option>`).join("");
            if (tpls.some((t) => t.id === prevVal)) sel.value = prevVal;
          }
        }
      }).catch(() => {});
    }
    document.getElementById("kgFocusCccToggleBtn")?.addEventListener("click", () => {
      patternUiState.focusCccExpanded = !patternUiState.focusCccExpanded;
      renderPatternsView(ctx, callbacks);
    });

    host.querySelectorAll("[data-kg-flow-filter]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const ft = btn.dataset.kgFlowFilter;
        if (!ft) return;
        if (patternUiState.activeFlowTypes.has(ft)) patternUiState.activeFlowTypes.delete(ft);
        else patternUiState.activeFlowTypes.add(ft);
        renderPatternsView(ctx, callbacks);
      });
    });

    document.getElementById("kgScopeSelect")?.addEventListener("change", (ev) => {
      patternUiState.canvasScope = ev.target.value === "active_circuits" ? "active_circuits" : "all";
      renderPatternsView(ctx, callbacks);
    });
    document.getElementById("kgNodeFilterSelect")?.addEventListener("change", (ev) => {
      patternUiState.nodeFilter = ev.target.value;
      renderPatternsView(ctx, callbacks);
    });
    document.getElementById("kgClusterBySelect")?.addEventListener("change", (ev) => {
      patternUiState.clusterBy = ev.target.value;
      renderPatternsView(ctx, callbacks);
    });
    document.getElementById("kgXAxisSelect")?.addEventListener("change", (ev) => {
      patternUiState.xAxis = ev.target.value;
      renderPatternsView(ctx, callbacks);
    });
    document.getElementById("kgYAxisSelect")?.addEventListener("change", (ev) => {
      patternUiState.yAxis = ev.target.value;
      renderPatternsView(ctx, callbacks);
    });
    document.getElementById("kgColorBySelect")?.addEventListener("change", (ev) => {
      patternUiState.colorBy = ev.target.value;
      renderPatternsView(ctx, callbacks);
    });
    document.getElementById("kgSizeBySelect")?.addEventListener("change", (ev) => {
      patternUiState.sizeBy = ev.target.value;
      renderPatternsView(ctx, callbacks);
    });
    document.getElementById("kgMinStrengthSelect")?.addEventListener("change", (ev) => {
      patternUiState.minStrength = Number(ev.target.value) || 1;
      renderPatternsView(ctx, callbacks);
    });
    document.getElementById("kgToggleResourcesBtn")?.addEventListener("click", () => {
      patternUiState.showResources = patternUiState.showResources === false;
      renderPatternsView(ctx, callbacks);
    });
    document.getElementById("kgToggleThemesBtn")?.addEventListener("click", () => {
      patternUiState.showThemes = !patternUiState.showThemes;
      renderPatternsView(ctx, callbacks);
    });
    host.querySelectorAll("[data-pat-res-cat]").forEach((btn) => {
      btn.addEventListener("click", () => {
        patternUiState.resourceClusterCat = btn.dataset.patResCat || "role_group";
        renderPatternsView(ctx, callbacks);
      });
    });
    document.getElementById("kgToggleKilledBtn")?.addEventListener("click", () => {
      patternUiState.showKilled = !patternUiState.showKilled;
      renderPatternsView(ctx, callbacks);
    });
    document.getElementById("patSyncGemmaBtn")?.addEventListener("click", async () => {
      const res = await fetch("/api/links/sync-gemma", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
      const out = await res.json();
      if (ctx.onStatusNotice) {
        ctx.onStatusNotice(`IMPORTED ${out.importedCount ?? 0} GEMMA SYNERGIES`, "ok");
      }
      root.VentureToast?.(`Imported ${out.importedCount ?? 0} Gemma synergies.`, "ok");
      if (callbacks?.onReloadDecisionState) await callbacks.onReloadDecisionState();
    });

    host.querySelectorAll("[data-pat-open-idea]").forEach((el) => {
      el.addEventListener("click", () => {
        const oid = el.dataset.patOpenIdea;
        if (oid) _openOppDrawer(ctx, oid, callbacks);
      });
    });
    host.querySelectorAll("[data-pat-open-thought]").forEach((el) => {
      el.addEventListener("click", () => {
        root.VentureAppHooks?.().switchTab("thoughts");
      });
    });
    host.querySelectorAll("[data-lk-del]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const res = await fetch(`/api/links/${encodeURIComponent(btn.dataset.lkDel)}`, { method: "DELETE" });
        if (res.ok && callbacks?.onReloadDecisionState) {
          await callbacks.onReloadDecisionState();
          root.VentureToast?.("Removed cross-link.", "info");
        }
      });
    });
  }

  async function openTemplateInstantiateModal(ctx, tplId, callbacks) {
    const dlg = document.getElementById("templateInstantiateDialog");
    const form = document.getElementById("templateInstantiateForm");
    if (!dlg || !form) {
      if (typeof ctx.instantiateCircuitTemplate === "function") {
        const out = await ctx.instantiateCircuitTemplate(tplId);
        const newId = out?.idea?.id || out?.ideaId;
        if (newId) {
          patternUiState.layoutMode = "focus";
          patternUiState.focusIdeaId = newId;
          const freshCtx = callbacks?.getFreshCtx?.() || root.VentureAppHooks?.().buildUiCtx?.() || ctx;
          const freshCbs = root.VentureAppHooks?.().getDecisionCallbacks?.() || callbacks;
          renderPatternsView(freshCtx, freshCbs);
        }
      }
      return;
    }

    let templates = Array.isArray(patternUiState.circuitTemplatesCache) && patternUiState.circuitTemplatesCache.length
      ? patternUiState.circuitTemplatesCache
      : (Array.isArray(ctx?.meta?.circuitTemplates?.templates) ? ctx.meta.circuitTemplates.templates : []);
    if (!templates.some((t) => t.id === tplId && Array.isArray(t.stages)) && typeof ctx.listCircuitTemplates === "function") {
      try {
        const res = await ctx.listCircuitTemplates();
        const loaded = Array.isArray(res?.templates) ? res.templates : (Array.isArray(res) ? res : []);
        if (loaded.length) {
          patternUiState.circuitTemplatesCache = loaded;
          templates = loaded;
        }
      } catch (_) {}
    }
    const tpl = templates.find((t) => t.id === tplId)
      || STARTER_CIRCUIT_TEMPLATES.find((t) => t.id === tplId)
      || { id: tplId, title: tplId, track: "SaaS & Workflow", defaults: {}, stages: [] };

    const defs = tpl.defaults || {};
    const toDisp = (v) => (ctx && typeof ctx.toDisplayMoney === "function" ? Math.round(ctx.toDisplayMoney(v)) : Math.round(Number(v || 0)));
    const fromDisp = (v) => (ctx && typeof ctx.fromDisplayMoney === "function" ? ctx.fromDisplayMoney(v) : Number(v || 0));

    document.getElementById("templateInstantiateTitle").textContent = `Configure Circuit · ${tpl.title || tpl.id}`;
    document.getElementById("tplTemplateId").value = tpl.id;
    const sumEl = document.getElementById("tplSummarySub");
    if (sumEl) {
      sumEl.textContent = tpl.description
        ? `${tpl.description} Map any stage below to an existing workspace unit to avoid creating placeholder entities.`
        : "Name your venture and map each template stage to an existing workspace unit — or create a custom named unit.";
    }
    const titleIn = document.getElementById("tplIdeaTitle");
    if (titleIn) titleIn.value = tpl.title || "";
    const trackSel = document.getElementById("tplIdeaTrack");
    if (trackSel) {
      const targetTrack = tpl.track || "SaaS & Workflow";
      if (!Array.from(trackSel.options).some((o) => o.value === targetTrack)) {
        trackSel.insertAdjacentHTML("beforeend", `<option value="${_esc(ctx, targetTrack)}">${_esc(ctx, targetTrack)}</option>`);
      }
      trackSel.value = targetTrack;
    }
    const sellIn = document.getElementById("tplSellPrice");
    if (sellIn) sellIn.value = String(toDisp(defs.sellPrice ?? 500));
    const capexIn = document.getElementById("tplCapex");
    if (capexIn) capexIn.value = String(toDisp(defs.capex ?? 1200));
    const unitsIn = document.getElementById("tplTargetUnits");
    if (unitsIn) unitsIn.value = String(Math.max(1, Math.round(Number(defs.targetMonthlyUnits ?? 10))));
    const hrsIn = document.getElementById("tplWeeklyHours");
    if (hrsIn) hrsIn.value = String(Math.max(1, Math.round(Number(defs.requiredWeeklyHours ?? 12))));
    const bomSel = document.getElementById("tplBomMode");
    if (bomSel) bomSel.value = "replace";
    const skipChk = document.getElementById("tplSkipPlaceholderPools");
    if (skipChk) skipChk.checked = true;

    const state = ctx.state || {};
    const ents = [...(state.entities || [])].reverse();
    const resList = [...(state.resources || [])].filter((r) => r.isStandalone).reverse();
    const ideas = [...(state.candidates || [])].filter((c) => !_isKilledOpp(c)).reverse();
    const slotListHost = document.getElementById("tplSlotMappingsList");
    const stages = Array.isArray(tpl.stages) ? tpl.stages : [];
    if (slotListHost) {
      if (!stages.length) {
        slotListHost.innerHTML = `<div class="mono-dim micro-meta">This template has no configurable stage slots.</div>`;
      } else {
        slotListHost.innerHTML = stages.map((st) => {
          const skey = String(st.key || st.stage || "");
          const stLabel = _humanizeLabel(st.stage || skey);
          const roleHint = st.roleInStage || st.placeholderName || skey;
          const defName = st.placeholderName || roleHint;
          return `
            <div class="tpl-slot-row" data-tpl-slot-row="${_esc(ctx, skey)}">
              <div class="tpl-slot-head">
                <span class="mono-tag tag-cyan">S${st.sequenceStep || 1} · ${_esc(ctx, stLabel)}</span>
                <strong>${_esc(ctx, roleHint)}</strong>
                <span class="mono-dim micro-meta">${_esc(ctx, st.roleOrCategory || st.assigneeKind || "entity")}</span>
              </div>
              <div class="tpl-slot-controls">
                <select data-tpl-slot-select="${_esc(ctx, skey)}" aria-label="Map stage ${_esc(ctx, stLabel)}">
                  <option value="__create__" selected>+ Create new named unit…</option>
                  ${ents.length ? `<optgroup label="Existing Participants (${ents.length})">${ents.map((e) => `<option value="entity:${_esc(ctx, e.id)}">${_esc(ctx, `${e.name} (${e.role || "Entity"})`)}</option>`).join("")}</optgroup>` : ""}
                  ${resList.length ? `<optgroup label="Existing Assets (${resList.length})">${resList.map((r) => `<option value="resource:${_esc(ctx, r.id)}">${_esc(ctx, `Asset: ${r.name}`)}</option>`).join("")}</optgroup>` : ""}
                  ${ideas.length ? `<optgroup label="Active Sub-Ideas (${ideas.length})">${ideas.map((c) => `<option value="idea:${_esc(ctx, c.id)}">${_esc(ctx, `Sub-Idea: ${c.name}`)}</option>`).join("")}</optgroup>` : ""}
                </select>
                <input type="text" data-tpl-slot-name="${_esc(ctx, skey)}" value="${_esc(ctx, defName)}" placeholder="Custom unit name…" aria-label="Custom unit name for ${_esc(ctx, stLabel)}" />
              </div>
            </div>
          `;
        }).join("");
        slotListHost.querySelectorAll("[data-tpl-slot-select]").forEach((selEl) => {
          const skey = selEl.dataset.tplSlotSelect;
          const nameIn = slotListHost.querySelector(`[data-tpl-slot-name="${skey}"]`);
          const syncVis = () => {
            const isCreate = selEl.value === "__create__";
            if (nameIn) {
              nameIn.disabled = !isCreate;
              nameIn.hidden = !isCreate;
            }
          };
          selEl.addEventListener("change", syncVis);
          syncVis();
        });
      }
    }

    form.onsubmit = async (ev) => {
      ev.preventDefault();
      if (!form.checkValidity()) {
        form.reportValidity();
        return;
      }
      const customTitle = String(titleIn?.value || tpl.title || "").trim();
      const track = String(trackSel?.value || tpl.track || "SaaS & Workflow");
      const sellPrice = Math.max(1, fromDisp(Number(sellIn?.value || 0)));
      const capex = Math.max(0, fromDisp(Number(capexIn?.value || 0)));
      const targetMonthlyUnits = Math.max(1, Math.round(Number(unitsIn?.value || 10)));
      const requiredWeeklyHours = Math.max(1, Math.round(Number(hrsIn?.value || 12)));
      const bomCostMode = bomSel?.value === "additive" ? "additive" : "replace";
      const skipPlaceholderPools = Boolean(skipChk?.checked);

      const slotMappings = {};
      if (slotListHost) {
        slotListHost.querySelectorAll("[data-tpl-slot-row]").forEach((row) => {
          const skey = row.dataset.tplSlotRow;
          if (!skey) return;
          const selEl = row.querySelector(`[data-tpl-slot-select="${skey}"]`);
          const nameEl = row.querySelector(`[data-tpl-slot-name="${skey}"]`);
          const val = String(selEl?.value || "__create__");
          if (val === "__create__") {
            const cname = String(nameEl?.value || "").trim();
            if (cname) slotMappings[skey] = { createName: cname };
          } else if (val.includes(":")) {
            const [existingType, ...rest] = val.split(":");
            const existingId = rest.join(":");
            if (existingType && existingId) {
              slotMappings[skey] = { existingType, existingId };
            }
          }
        });
      }

      if (typeof ctx.instantiateCircuitTemplate !== "function") {
        root.VentureToast?.("Template instantiation requires server wiring.", "warn");
        return;
      }
      const out = await ctx.instantiateCircuitTemplate({
        templateId: tpl.id,
        customTitle,
        overrides: {
          track,
          requiredWeeklyHours,
          econ: { sellPrice, capex, targetMonthlyUnits, bomCostMode },
          slotMappings,
          skipPlaceholderPools
        }
      });
      const newId = out?.idea?.id || out?.ideaId;
      if (newId) {
        dlg.close("save");
        patternUiState.layoutMode = "focus";
        patternUiState.focusIdeaId = newId;
        const freshCtx = callbacks?.getFreshCtx?.() || root.VentureAppHooks?.().buildUiCtx?.() || ctx;
        const freshCbs = root.VentureAppHooks?.().getDecisionCallbacks?.() || callbacks;
        renderPatternsView(freshCtx, freshCbs);
      }
    };

    if (!dlg.open) dlg.showModal();
  }

  function openDeriveNodesModal(ctx, callbacks) {
    const dlg = document.getElementById("deriveNodesDialog");
    const form = document.getElementById("deriveNodesForm");
    if (!dlg || !form) return;
    form.reset();

    const pickerHost = document.getElementById("deriveNodesPickerHost");
    const attachable = _listAttachableResources(ctx);
    const preselected = (patternUiState.selectedNodeKeys || []).filter((k) => attachable.some((a) => a.key === k));
    const mountPickerFn = ctx?.mountMultiPicker || root.AiboMultiPicker?.mount;
    let pickerApi = null;
    if (pickerHost && typeof mountPickerFn === "function") {
      const entCnt = attachable.filter((r) => r.group === "entity").length;
      const resCnt = attachable.filter((r) => r.group === "resource").length;
      const poolCnt = attachable.filter((r) => r.group === "equivalence_class").length;
      const ideaCnt = attachable.filter((r) => r.group === "idea").length;
      pickerApi = mountPickerFn(pickerHost, {
        items: attachable,
        selectedKeys: preselected,
        groups: [
          { key: "all", label: `All (${attachable.length})` },
          ...(ideaCnt ? [{ key: "idea", label: `Sub-Ideas (${ideaCnt})` }] : []),
          ...(entCnt ? [{ key: "entity", label: `Participants (${entCnt})` }] : []),
          ...(resCnt ? [{ key: "resource", label: `Assets (${resCnt})` }] : []),
          ...(poolCnt ? [{ key: "equivalence_class", label: `Pools (${poolCnt})` }] : [])
        ],
        inputName: "deriveNodeKey",
        searchId: "deriveNodesSearchInput",
        placeholder: "Search participants, assets, pools, sub-ideas…",
        emptyText: "No workspace nodes match your search."
      });
    }

    form.onsubmit = async (ev) => {
      ev.preventDefault();
      if (!form.checkValidity()) {
        form.reportValidity();
        return;
      }
      const nodeKeys = pickerApi
        ? pickerApi.getSelectedKeys()
        : Array.from(form.querySelectorAll('input[name="deriveNodeKey"]:checked')).map((el) => el.value);
      if (!nodeKeys.length) {
        root.VentureToast?.("Select at least 1 workspace node to compose.", "warn");
        return;
      }
      const title = String(document.getElementById("deriveTitleInput")?.value || "").trim();
      const track = String(document.getElementById("deriveTrackSelect")?.value || "Hybrid HW/SW System");
      const targetBuyer = String(document.getElementById("deriveBuyerInput")?.value || "").trim();
      const stage = String(document.getElementById("deriveStageSelect")?.value || "build");
      if (typeof ctx.deriveIdeaFromNodes !== "function") {
        root.VentureToast?.("Circuit idea derivation requires server wiring.", "warn");
        return;
      }
      const out = await ctx.deriveIdeaFromNodes({ nodeKeys, title, track, targetBuyer, stage });
      const newId = out?.idea?.id || out?.ideaId;
      if (newId) {
        dlg.close("save");
        patternUiState.layoutMode = "focus";
        patternUiState.focusIdeaId = newId;
        patternUiState.selectedNodeKeys = [];
        const freshCtx = callbacks?.getFreshCtx?.() || root.VentureAppHooks?.().buildUiCtx?.() || ctx;
        const freshCbs = root.VentureAppHooks?.().getDecisionCallbacks?.() || callbacks;
        renderPatternsView(freshCtx, freshCbs);
      }
    };

    if (!dlg.open) dlg.showModal();
  }

  function setFocusIdea(ideaId) {
    patternUiState.layoutMode = "focus";
    patternUiState.focusIdeaId = String(ideaId || "").trim();
  }

  // ---------- 3. CROSS-LINK MODAL ----------
  function openIdeaLinkModal(ctx, defaults, callbacks) {
    const dlg = document.getElementById("ideaLinkDialog");
    if (!dlg) return;
    const state = ctx.state || {};
    const options = [
      ...(state.candidates || []).map((c) => ({ key: `idea:${c.id}`, label: `Idea: ${c.name}` })),
      ...(state.thoughts || []).map((t) => ({ key: `thought:${t.id}`, label: `Thought: ${t.title}` })),
      ...(state.entities || []).map((e) => ({ key: `entity:${e.id}`, label: `Participant (${e.role || "Entity"}): ${e.name}` })),
      ...(state.resources || []).map((r) => ({ key: `resource:${r.id}`, label: `Asset: ${r.name}` })),
      ...(state.equivalenceClasses || []).map((ec) => ({ key: `equivalence_class:${ec.id}`, label: `Swap Pool: ${ec.name}` }))
    ];
    const srcSel = document.getElementById("lkSourceSelect");
    const tgtSel = document.getElementById("lkTargetSelect");
    const relSel = document.getElementById("lkRelationSelect");
    const strIn = document.getElementById("lkStrengthInput");
    const noteIn = document.getElementById("lkNoteInput");

    const optsHtml = options.map((o) => `<option value="${_esc(ctx, o.key)}">${_esc(ctx, o.label)}</option>`).join("");
    if (srcSel) srcSel.innerHTML = optsHtml;
    if (tgtSel) tgtSel.innerHTML = optsHtml;

    if (defaults?.sourceId && srcSel) {
      srcSel.value = `${defaults.sourceType || "idea"}:${defaults.sourceId}`;
    }
    if (tgtSel && tgtSel.options.length > 1) {
      tgtSel.selectedIndex = srcSel && srcSel.selectedIndex === 0 ? 1 : 0;
    }
    if (defaults?.relation && relSel) relSel.value = defaults.relation;
    if (strIn) strIn.value = String(defaults?.strength || 4);
    if (noteIn) noteIn.value = defaults?.note || "";

    document.getElementById("ideaLinkForm").onsubmit = async (e) => {
      e.preventDefault();
      const [sourceType, ...srcRest] = (srcSel.value || "idea:").split(":");
      const [targetType, ...tgtRest] = (tgtSel.value || "idea:").split(":");
      const sourceId = srcRest.join(":");
      const targetId = tgtRest.join(":");
      if (!sourceId || !targetId || `${sourceType}:${sourceId}` === `${targetType}:${targetId}`) return;
      const res = await fetch("/api/links", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sourceType,
          sourceId,
          targetType,
          targetId,
          relation: relSel.value,
          strength: Number(strIn.value || 4),
          note: noteIn.value.trim(),
          origin: "manual"
        })
      });
      if (res.ok) {
        dlg.close();
        if (callbacks?.onReloadDecisionState) await callbacks.onReloadDecisionState();
        root.VentureToast?.("Saved cross-link.", "ok");
      }
    };

    if (!dlg.open) dlg.showModal();
  }

  // ---------- 4. UNIVERSAL ⌘K SEARCH & COMMAND PALETTE ----------
  function _localSearchFallback(ctx, q, typeFilter) {
    const terms = String(q || "").toLowerCase().trim().split(/\s+/).filter((t) => t.length >= 2);
    const st = ctx.state || {};
    const out = [];
    const want = (t) => typeFilter === "all" || typeFilter === t;
    if (want("thought")) {
      (st.thoughts || []).forEach((th) => {
        const hay = `${th.title} ${th.body} ${(th.tags || []).join(" ")}`.toLowerCase();
        if (!terms.length || terms.every((t) => hay.includes(t))) {
          out.push({ type: "thought", id: th.id, title: th.title, snippet: th.body || th.kind, badge: `${th.kind} · ${th.status}`, opportunityId: th.promotedIdeaId || "" });
        }
      });
    }
    (st.candidates || []).forEach((c) => {
      const dead = (c.oppStatus || (c.reviewStatus === "dismissed" ? "killed" : "exploring")) === "killed";
      const tp = dead ? "graveyard" : "idea";
      if (typeFilter !== "all" && typeFilter !== tp) return;
      const hay = `${c.name} ${c.whatItIs} ${c.buyer} ${(c.leverageTags || []).join(" ")} ${c.killReason || ""}`.toLowerCase();
      if (!terms.length || terms.every((t) => hay.includes(t))) {
        out.push({ type: tp, id: c.id, title: c.name, snippet: c.whatItIs || c.buyer, badge: dead ? "Killed" : (c.track || "Idea"), opportunityId: c.id });
      }
    });
    if (want("evidence")) {
      (st.evidenceLedger || []).forEach((e) => {
        const hay = `${e.claim} ${e.category} ${e.confidence}`.toLowerCase();
        if (!terms.length || terms.every((t) => hay.includes(t))) {
          out.push({ type: "evidence", id: e.id, title: e.claim.slice(0, 88), snippet: e.claim, badge: `${e.confidence} · R${e.riskWeight}`, opportunityId: e.opportunityId || "" });
        }
      });
    }
    return out.slice(0, 30);
  }

  function _activateSearchResult(ctx, item, callbacks) {
    const dlg = document.getElementById("globalSearchDialog");
    if (dlg?.open) dlg.close();
    const hooks = root.VentureAppHooks?.();
    if (!item) return;
    if (item.type === "cmd") {
      item.run?.();
      return;
    }
    if (item.type === "idea" || item.type === "evidence" || item.type === "bet") {
      if (item.opportunityId) {
        _openOppDrawer(ctx, item.opportunityId, callbacks);
        return;
      }
    }
    if (item.type === "graveyard") {
      hooks?.switchTab("graveyard");
      return;
    }
    if (item.type === "thought") {
      hooks?.switchTab("thoughts");
      return;
    }
    if (item.type === "resource") {
      if (item.id && typeof window !== "undefined") {
        window.location.hash = `#/resources/resource/${encodeURIComponent(item.id)}`;
      } else {
        hooks?.switchTab("resources");
      }
      return;
    }
    if (item.type === "entity") {
      if (item.id && typeof window !== "undefined") {
        window.location.hash = `#/resources/entity/${encodeURIComponent(item.id)}`;
      } else {
        hooks?.switchTab("resources");
      }
      return;
    }
    if (item.type === "equivalence_class") {
      if (typeof window !== "undefined") {
        window.location.hash = "#/resources/pools";
      } else {
        hooks?.switchTab("resources");
      }
    }
  }

  function openGlobalSearchModal(ctx, callbacks) {
    const dlg = document.getElementById("globalSearchDialog");
    const inp = document.getElementById("globalSearchInput");
    const host = document.getElementById("globalSearchResultsHost");
    const filterHost = document.getElementById("globalSearchTypeFilters");
    if (!dlg || !inp || !host) return;

    const types = [
      { id: "all", label: "All" },
      { id: "thought", label: "Thoughts" },
      { id: "idea", label: "Ideas" },
      { id: "evidence", label: "Evidence" },
      { id: "graveyard", label: "Graveyard" },
      { id: "bet", label: "Bets" },
      { id: "entity", label: "Buyers" },
      { id: "resource", label: "Resources" }
    ];

    const quickCommands = [
      { type: "cmd", id: "cmd-wiki", title: "Open In-App Documentation Wiki", snippet: "Browse the complete 16-chapter Reference Manual, Composable Circuits, REST API, 32 MCP tools & playbooks.", badge: "Wiki", run: () => root.VentureAppHooks?.().switchTab("wiki") },
      { type: "cmd", id: "cmd-queue", title: "Open Research Queue & Auto-Pilot", snippet: "Manage Gemini App outbox jobs, Antigravity MCP lane, alerts & Auto-Pilot.", badge: "Queue", run: () => root.VentureAppHooks?.().switchTab("queue") },
      { type: "cmd", id: "cmd-gemini-batch", title: "Copy Gemini Mac App Batch Prompt", snippet: "Copy instructions for Gemini Mac App to process outbox/pending/ into inbox/.", badge: "Gemini App", run: async () => {
        try {
          const res = await fetch("/api/research/queue?limit=20", { cache: "no-store" });
          const data = await res.json();
          if (data && data.geminiAppBatchPrompt && navigator.clipboard && navigator.clipboard.writeText) {
            await navigator.clipboard.writeText(data.geminiAppBatchPrompt);
            root.VentureToast?.("Copied Gemini Mac App batch prompt to clipboard.", "ok");
          } else {
            root.VentureAppHooks?.().switchTab("queue");
          }
        } catch (_) {
          root.VentureAppHooks?.().switchTab("queue");
        }
      } },
      { type: "cmd", id: "cmd-thought", title: "Capture a Quick Thought", snippet: "Jump to Thought Inbox to jot down a spark or observation.", badge: "Action", run: () => root.VentureAppHooks?.().switchTab("thoughts") },
      { type: "cmd", id: "cmd-patterns", title: "View Patterns & Cross-Link Graph", snippet: "See converging themes, Interest × Edge sweet spots, and links.", badge: "View", run: () => root.VentureAppHooks?.().switchTab("patterns") },
      { type: "cmd", id: "cmd-sg", title: "Edit Ground Realities, Interests & Anti-Goals", snippet: "Configure your budget, hours, skills, passions & dealbreakers.", badge: "Limits", run: () => root.VentureDecisionUI?.openSelfGraphModal(ctx, callbacks) },
      { type: "cmd", id: "cmd-ingest", title: "Paste Gemini Research JSON", snippet: "Extract, check contradictions, and commit structured Gemini output.", badge: "Gemini", run: () => root.VentureDecisionUI?.openGeminiIngestModal(ctx, "", callbacks) }
    ];

    const renderList = (items) => {
      searchUiState.lastResults = items;
      if (searchUiState.activeIndex >= items.length) searchUiState.activeIndex = 0;
      if (!items.length) {
        host.innerHTML = `<div class="mono-dim" style="padding:18px;text-align:center">No matches found for “${_esc(ctx, searchUiState.query)}”.</div>`;
        return;
      }
      host.innerHTML = items.map((it, idx) => {
        const cleanSnip = _cleanSearchSnippet(it.title, it.snippet);
        return `
        <button type="button" class="search-hit-row ${idx === searchUiState.activeIndex ? "is-active" : ""}" data-sr-idx="${idx}">
          <div class="search-hit-top">
            <span class="mono-tag ${it.type === "graveyard" ? "tag-crimson" : it.type === "thought" ? "tag-amber" : it.type === "idea" ? "tag-emerald" : "tag-cyan"}">${_esc(ctx, _humanizeLabel(it.type))}</span>
            <span class="mono-tag">${_esc(ctx, it.badge || "")}</span>
          </div>
          <div class="search-hit-title">${_esc(ctx, it.title)}</div>
          ${cleanSnip ? `<div class="search-hit-snip">${_esc(ctx, cleanSnip)}</div>` : ""}
        </button>
      `;
      }).join("");

      host.querySelectorAll("[data-sr-idx]").forEach((btn) => {
        btn.addEventListener("click", () => {
          _activateSearchResult(ctx, items[Number(btn.dataset.srIdx)], callbacks);
        });
      });
    };

    const renderFilters = () => {
      if (!filterHost) return;
      filterHost.innerHTML = types.map((t) => `
        <button type="button" class="btn btn-sm ${searchUiState.typeFilter === t.id ? "btn-primary" : "btn-ghost"}" data-gs-type="${t.id}">${t.label}</button>
      `).join("");
      filterHost.querySelectorAll("[data-gs-type]").forEach((b) => {
        b.addEventListener("click", () => {
          searchUiState.typeFilter = b.dataset.gsType;
          renderFilters();
          runSearch();
        });
      });
    };

    let debounceTimer = null;
    const runSearch = async () => {
      const q = inp.value.trim();
      searchUiState.query = q;
      if (!q && searchUiState.typeFilter === "all") {
        const base = _localSearchFallback(ctx, "", "all").slice(0, 6);
        renderList([...quickCommands, ...base]);
        return;
      }
      try {
        const qs = new URLSearchParams({ q, limit: "35" });
        if (searchUiState.typeFilter !== "all") qs.set("types", searchUiState.typeFilter);
        const res = await fetch(`/api/search?${qs.toString()}`, { cache: "no-store" });
        const data = await res.json();
        if (res.ok && data.ok) {
          renderList(data.results || []);
          return;
        }
      } catch (_) {}
      renderList(_localSearchFallback(ctx, q, searchUiState.typeFilter));
    };

    if (!inp.dataset.escBound) {
      inp.dataset.escBound = "1";
      inp.addEventListener("keydown", (e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          const modal = document.getElementById("globalSearchDialog");
          if (modal?.open) modal.close("escape");
        }
      }, { capture: true });
    }
    inp.oninput = () => {
      clearTimeout(debounceTimer);
      debounceTimer = setTimeout(runSearch, 90);
    };
    inp.onkeydown = (e) => {
      const items = searchUiState.lastResults || [];
      if (e.key === "ArrowDown" && items.length) {
        e.preventDefault();
        searchUiState.activeIndex = (searchUiState.activeIndex + 1) % items.length;
        renderList(items);
      } else if (e.key === "ArrowUp" && items.length) {
        e.preventDefault();
        searchUiState.activeIndex = (searchUiState.activeIndex - 1 + items.length) % items.length;
        renderList(items);
      } else if (e.key === "Enter" && items.length) {
        e.preventDefault();
        _activateSearchResult(ctx, items[searchUiState.activeIndex], callbacks);
      }
    };

    renderFilters();
    if (!dlg.open) dlg.showModal();
    inp.value = "";
    searchUiState.activeIndex = 0;
    runSearch();
    setTimeout(() => inp.focus(), 20);
  }

  return {
    renderThoughtsView,
    renderPatternsView,
    setFocusIdea,
    openGlobalSearchModal,
    openIdeaLinkModal,
    openCompiledPromptModal
  };
});
