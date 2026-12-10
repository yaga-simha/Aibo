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
    layoutMode: "cluster",       // "cluster" | "quadrants"
    clusterBy: "connectedness",  // "connectedness" | "theme" | "thought" | "track" | "feasibility"
    nodeFilter: "all",           // "all" | "ideas" | "thoughts" | "ideas_thoughts"
    xAxis: "personal_edge",      // "personal_edge" | "market_pull" | "interest_fit" | "confidence" | "feasibility" | "convergence"
    yAxis: "market_pull",        // "market_pull" | "personal_edge" | "interest_fit" | "confidence" | "feasibility" | "convergence"
    colorBy: "type",             // "type" | "feasibility" | "confidence" | "interest_fit"
    sizeBy: "degree",            // "degree" | "convergence" | "confidence" | "market_pull"
    minStrength: 1,              // 1 | 3 | 4
    showThemes: true,
    showResources: true,
    showKilled: true,
    resourceClusterCat: "role_group",
    optionsOpen: false,
    legendOpen: false,
    openSections: {
      sweetSpots: false,
      themes: false,
      leverage: false,
      blindSpots: false,
      resourceClusters: true,
      linksLedger: false
    },
    zoom: 1,
    panX: 0,
    panY: 0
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
    entity: "Buyer",
    resource: "Resource"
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
    const c = (state.candidates || []).find((x) => x.id === id);
    if (c && (c.name || c.title)) return c.name || c.title;
    if (extraTitles && extraTitles[id]) return extraTitles[id];
    return id;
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
    if (capEl) capEl.value = String(defaults.capital);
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
      const capitalRequired = Math.max(0, Number(capEl ? capEl.value : defaults.capital) || 0);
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
            <summary class="mono">+ Add Details, Tags &amp; Link</summary>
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
              </div>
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
          linkedIdeaIds: linkedIdea ? [linkedIdea] : []
        })
      });
      if (res.ok && callbacks?.onReloadDecisionState) {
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

  // ---------- 2. PATTERNS & KNOWLEDGE GRAPH (#/patterns) ----------
  function _filterConstellationGraph(graph) {
    const allNodes = graph?.nodes || [];
    const allEdges = graph?.edges || [];
    if (patternUiState.constellationShowAll || allNodes.length <= 14) {
      return { nodes: allNodes, edges: allEdges, totalNodes: allNodes.length, totalEdges: allEdges.length, capped: false };
    }
    const linkedKeys = new Set();
    allEdges.forEach((e) => {
      linkedKeys.add(e.sourceKey);
      linkedKeys.add(e.targetKey);
    });
    const picked = [];
    const seen = new Set();
    allNodes.forEach((n) => {
      if (linkedKeys.has(n.nodeKey) && !seen.has(n.nodeKey)) {
        seen.add(n.nodeKey);
        picked.push(n);
      }
    });
    const remaining = allNodes
      .filter((n) => !seen.has(n.nodeKey))
      .sort((a, b) => (b.score || 0) - (a.score || 0));
    const cap = Math.max(14, picked.length);
    for (const n of remaining) {
      if (picked.length >= cap) break;
      seen.add(n.nodeKey);
      picked.push(n);
    }
    const visibleEdges = allEdges.filter((e) => seen.has(e.sourceKey) && seen.has(e.targetKey));
    return {
      nodes: picked,
      edges: visibleEdges,
      totalNodes: allNodes.length,
      totalEdges: allEdges.length,
      capped: picked.length < allNodes.length
    };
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

  function _constellationRestLength(edge) {
    if (edge.relation === "conflicts_with") return 188;
    const s = Math.max(1, Math.min(5, Number(edge.strength || 3)));
    if (edge.implicit) {
      return Math.round(146 - (s - 1) * 14);
    }
    // Shorter edge = stronger closeness (5 -> 68px, 4 -> 100px, 3 -> 132px, 2 -> 164px, 1 -> 196px)
    return Math.round(196 - (s - 1) * 32);
  }

  function _enrichConstellationMetrics(ctx, layoutNodes, layoutEdges) {
    const state = ctx?.state || {};
    const Engine = root.VentureEngine;
    const candMap = new Map((state.candidates || []).map((c) => [c.id, c]));
    const thMap = new Map((state.thoughts || []).map((t) => [t.id, t]));
    const dsOppMap = new Map((ctx?.decisionState?.opportunities || []).map((o) => [o.id, o]));
    const sg = state.selfGraph || {};
    const evs = state.evidenceLedger || [];

    const clamp = (v, lo = 4, hi = 96) => Math.max(lo, Math.min(hi, Math.round(Number(v) || 0)));

    layoutNodes.forEach((n) => {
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
        const feas = isDead
          ? 8
          : clamp((passes ? 62 : 24) + edge * 0.22 + conf * 0.16 - advCount * 6, 8, 96);
        n.passesConstraints = passes;
        n.advisoriesCount = advCount;
        n.track = String(c?.track || dsO?.track || "Unassigned Track").trim() || "Unassigned Track";
        n.tags = Array.isArray(c?.leverageTags)
          ? c.leverageTags.map((t) => String(t || "").trim().toLowerCase()).filter(Boolean)
          : [];
        n.metrics = {
          market_pull: pull,
          personal_edge: edge,
          interest_fit: interest,
          confidence: conf,
          convergence: conv,
          feasibility: feas
        };
      } else if (n.type === "thought") {
        const th = thMap.get(n.id);
        const energy = clamp((Number(th?.energyScore || 4)) * 20, 20, 96);
        n.tags = Array.isArray(th?.tags)
          ? th.tags.map((t) => String(t || "").trim().toLowerCase()).filter(Boolean)
          : [];
        n.linkedIdeaIds = Array.from(new Set([
          ...(Array.isArray(th?.linkedIdeaIds) ? th.linkedIdeaIds : []),
          ...(th?.promotedIdeaId ? [th.promotedIdeaId] : [])
        ]));
        n.metrics = {
          market_pull: 50,
          personal_edge: 50,
          interest_fit: energy,
          confidence: 35,
          convergence: Math.round(energy * 0.65 + 18),
          feasibility: 56
        };
      } else {
        n.tags = [String(n.id || "").trim().toLowerCase()].filter(Boolean);
        n.metrics = {
          market_pull: 50,
          personal_edge: 50,
          interest_fit: 60,
          confidence: 50,
          convergence: 55,
          feasibility: 60
        };
      }
    });

    // Propagate linked Idea metrics to connected Thoughts & Theme stars so they sit naturally in Quadrants
    const byKey = new Map(layoutNodes.map((n) => [n.nodeKey, n]));
    const adjIdeas = new Map();
    layoutEdges.forEach((e) => {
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
    layoutNodes.forEach((n) => {
      if (n.type === "idea") return;
      const peers = adjIdeas.get(n.nodeKey) || [];
      if (!peers.length) return;
      const avg = (k) => Math.round(peers.reduce((s, p) => s + (p.metrics?.[k] ?? 50), 0) / peers.length);
      n.metrics.market_pull = avg("market_pull");
      n.metrics.personal_edge = avg("personal_edge");
      n.metrics.confidence = avg("confidence");
      n.metrics.feasibility = avg("feasibility");
      n.metrics.convergence = avg("convergence");
      if (n.type === "theme") {
        n.metrics.interest_fit = avg("interest_fit");
      }
    });
  }

  function _kgNodeColor(n) {
    const isDead = n.status === "killed";
    const m = n.metrics || {};
    if (patternUiState.colorBy === "feasibility") {
      if (isDead || n.passesConstraints === false) return "var(--crimson)";
      if (n.type === "theme") return "var(--cyan)";
      if (n.type === "thought") return "var(--amber)";
      if ((n.advisoriesCount || 0) > 0 || (m.feasibility ?? 50) < 55) return "var(--amber)";
      return "var(--emerald)";
    }
    if (patternUiState.colorBy === "confidence") {
      if (isDead) return "var(--crimson)";
      const c = m.confidence ?? 35;
      if (c >= 65) return "var(--emerald)";
      if (c >= 40) return "var(--cyan)";
      if (c >= 20) return "var(--amber)";
      return "var(--crimson)";
    }
    if (patternUiState.colorBy === "interest_fit") {
      if (isDead) return "var(--crimson)";
      const v = m.interest_fit ?? 50;
      if (v >= 72) return "var(--emerald)";
      if (v >= 48) return "var(--amber)";
      return "var(--muted)";
    }
    // Default: type & status
    if (isDead) return "var(--crimson)";
    if (n.type === "entity") {
      if (n.roleGroup === "demand") return "var(--emerald)";
      if (n.roleGroup === "finance") return "var(--amber)";
      return "var(--violet)";
    }
    if (n.type === "resource") {
      return n.resourceDomain === "financial" ? "var(--amber)" : "var(--cyan)";
    }
    if (n.type === "theme") return "var(--emerald)";
    if (n.type === "thought") return "var(--amber)";
    return n.passesConstraints ? "var(--cyan)" : "var(--muted)";
  }

  function _kgNodeRadius(n) {
    const isDead = n.status === "killed";
    if (isDead) return 8;
    const m = n.metrics || {};
    if (patternUiState.sizeBy === "convergence") {
      return Math.max(7.5, Math.min(15, 7 + ((m.convergence ?? 50) / 100) * 7.5));
    }
    if (patternUiState.sizeBy === "confidence") {
      return Math.max(7.5, Math.min(15, 7 + ((m.confidence ?? 35) / 100) * 7.5));
    }
    if (patternUiState.sizeBy === "market_pull") {
      return Math.max(7.5, Math.min(15, 7 + ((m.market_pull ?? 50) / 100) * 7.5));
    }
    const deg = n.degree || 0;
    return n.type === "thought"
      ? Math.min(11.5, 8 + deg * 0.65)
      : Math.min(14, 9 + deg * 0.9);
  }

  function _buildConstellationLayout(ctx, nodes, rawEdges, pat, W, H) {
    const isQuadrants = patternUiState.layoutMode === "quadrants";
    const padX = isQuadrants ? 76 : 92;
    const padY = isQuadrants ? 70 : 76;
    const plotLeft = 74;
    const plotRight = W - 46;
    const plotTop = 66;
    const plotBot = H - 78;
    const plotW = plotRight - plotLeft;
    const plotH = plotBot - plotTop;

    const nodeFilter = patternUiState.nodeFilter || "all";
    const filteredNodes = nodes.filter((n) => {
      if (!patternUiState.showKilled && n.status === "killed") return false;
      if (patternUiState.showResources === false && (n.type === "entity" || n.type === "resource")) return false;
      if (nodeFilter === "ideas" && n.type !== "idea") return false;
      if (nodeFilter === "thoughts" && n.type !== "thought") return false;
      if (nodeFilter === "ideas_thoughts" && n.type !== "idea" && n.type !== "thought") return false;
      if (nodeFilter === "resources" && n.type !== "entity" && n.type !== "resource") return false;
      return true;
    });

    const nodeMap = new Map();
    const layoutNodes = filteredNodes.map((n) => {
      const item = { ...n, degree: 0 };
      nodeMap.set(n.nodeKey, item);
      return item;
    });

    const layoutEdges = [];
    const pairKey = (a, b) => (a < b ? `${a}|${b}` : `${b}|${a}`);
    const seenPairs = new Map();

    rawEdges.forEach((e) => {
      const strength = Math.max(1, Math.min(5, Number(e.strength || 3)));
      if (strength < (patternUiState.minStrength || 1)) return;
      if (!nodeMap.has(e.sourceKey) || !nodeMap.has(e.targetKey) || e.sourceKey === e.targetKey) return;
      const pk = pairKey(e.sourceKey, e.targetKey);
      const count = seenPairs.get(pk) || 0;
      seenPairs.set(pk, count + 1);
      layoutEdges.push({
        ...e,
        strength,
        implicit: false,
        parallelIdx: count
      });
      nodeMap.get(e.sourceKey).degree += 1;
      nodeMap.get(e.targetKey).degree += 1;
    });

    // Add recurring theme stars ("everything else in between") when enabled, showing all node types, and bridging >= 2 visible nodes
    if (patternUiState.showThemes !== false && nodeFilter === "all") {
      const themes = (pat?.recurringThemes || []).slice(0, 6);
      themes.forEach((th) => {
        const memberKeys = [
          ...(th.ideaIds || []).map((id) => `idea:${id}`),
          ...(th.thoughtIds || []).map((id) => `thought:${id}`)
        ].filter((k) => nodeMap.has(k));
        const uniqueMembers = [...new Set(memberKeys)];
        if (uniqueMembers.length < 2) return;
        const tKey = `theme:${th.theme}`;
        if (nodeMap.has(tKey)) return;
        const themeNode = {
          nodeKey: tKey,
          type: "theme",
          id: th.theme,
          label: `#${th.theme}`,
          status: "theme",
          passesConstraints: true,
          degree: uniqueMembers.length
        };
        nodeMap.set(tKey, themeNode);
        layoutNodes.push(themeNode);
        uniqueMembers.forEach((mk) => {
          layoutEdges.push({
            id: `th-edge-${th.theme}-${mk}`,
            sourceKey: tKey,
            targetKey: mk,
            relation: "shared_theme",
            note: `Shared theme #${th.theme}`,
            strength: Math.min(4, Math.max(2, Math.round(uniqueMembers.length / 2) + 1)),
            implicit: true,
            parallelIdx: 0
          });
          nodeMap.get(mk).degree += 1;
        });
      });
    }

    _enrichConstellationMetrics(ctx, layoutNodes, layoutEdges);

    // Discover connected components (constellations)
    const adj = new Map();
    layoutNodes.forEach((n) => adj.set(n.nodeKey, []));
    layoutEdges.forEach((e) => {
      adj.get(e.sourceKey)?.push(e.targetKey);
      adj.get(e.targetKey)?.push(e.sourceKey);
    });
    const compOf = new Map();
    const components = [];
    layoutNodes.forEach((n) => {
      if (compOf.has(n.nodeKey)) return;
      const compIdx = components.length;
      const members = [];
      const queue = [n.nodeKey];
      compOf.set(n.nodeKey, compIdx);
      while (queue.length) {
        const cur = queue.shift();
        members.push(cur);
        for (const nxt of adj.get(cur) || []) {
          if (!compOf.has(nxt)) {
            compOf.set(nxt, compIdx);
            queue.push(nxt);
          }
        }
      }
      components.push(members);
    });

    const cx = W / 2;
    const cy = H / 2;
    const multiComps = components
      .map((members, idx) => ({ idx, members }))
      .filter((c) => c.members.length >= 2)
      .sort((a, b) => b.members.length - a.members.length);
    const singleComps = components
      .map((members, idx) => ({ idx, members }))
      .filter((c) => c.members.length === 1);

    const pos = new Map();

    if (isQuadrants) {
      const xKey = patternUiState.xAxis || "personal_edge";
      const yKey = patternUiState.yAxis || "market_pull";
      const toX = (v) => plotLeft + (Math.max(4, Math.min(96, Number(v) || 50)) / 100) * plotW;
      const toY = (v) => plotBot - (Math.max(4, Math.min(96, Number(v) || 50)) / 100) * plotH;

      layoutNodes.forEach((n) => {
        const ax = toX(n.metrics?.[xKey] ?? 50);
        const ay = toY(n.metrics?.[yKey] ?? 50);
        const jitterX = (_hashUnit(`${n.nodeKey}:jx`) - 0.5) * 14;
        const jitterY = (_hashUnit(`${n.nodeKey}:jy`) - 0.5) * 14;
        pos.set(n.nodeKey, {
          x: ax + jitterX,
          y: ay + jitterY,
          ax,
          ay,
          vx: 0,
          vy: 0,
          comp: compOf.get(n.nodeKey) ?? 0,
          isolated: (adj.get(n.nodeKey)?.length || 0) === 0,
          n
        });
      });

      // Guided force-field: Ideas anchor tightly to (X, Y) quadrant coords; Thoughts/Themes tether via springs
      const pts = [...pos.values()];
      for (let iter = 0; iter < 110; iter += 1) {
        const t = 1 - iter / 110;
        const step = 0.08 + 0.25 * t;
        pts.forEach((p) => { p.fx = 0; p.fy = 0; });

        // Anchor pull to quadrant metric coordinates
        pts.forEach((p) => {
          const kAnchor = p.n.type === "idea" ? 0.28 : 0.07;
          p.fx += (p.ax - p.x) * kAnchor;
          p.fy += (p.ay - p.y) * kAnchor;
        });

        // Soft spring tether for connected thoughts/themes/ideas
        layoutEdges.forEach((e) => {
          const a = pos.get(e.sourceKey);
          const b = pos.get(e.targetKey);
          if (!a || !b) return;
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const dist = Math.max(1, Math.hypot(dx, dy));
          const target = Math.min(110, _constellationRestLength(e) * 0.72);
          const kSpring = (a.n.type !== "idea" || b.n.type !== "idea") ? 0.065 : 0.012;
          const force = (dist - target) * kSpring;
          const ux = dx / dist;
          const uy = dy / dist;
          a.fx += ux * force;
          a.fy += uy * force;
          b.fx -= ux * force;
          b.fy -= uy * force;
        });

        // Collision avoidance so overlapping scores separate cleanly
        for (let i = 0; i < pts.length; i += 1) {
          for (let j = i + 1; j < pts.length; j += 1) {
            const a = pts[i];
            const b = pts[j];
            let dx = b.x - a.x;
            let dy = b.y - a.y;
            let d = Math.hypot(dx, dy);
            if (d < 1) { dx = 1; dy = 0.3; d = 1.04; }
            const minSep = 36;
            if (d < minSep) {
              const push = (minSep - d) * 0.34;
              const ux = dx / d;
              const uy = dy / d;
              a.fx -= ux * push;
              a.fy -= uy * push;
              b.fx += ux * push;
              b.fy += uy * push;
            }
          }
        }

        pts.forEach((p) => {
          p.vx = (p.vx + p.fx * step) * 0.70;
          p.vy = (p.vy + p.fy * step) * 0.70;
          p.x = Math.max(plotLeft + 14, Math.min(plotRight - 14, p.x + p.vx));
          p.y = Math.max(plotTop + 14, Math.min(plotBot - 14, p.y + p.vy));
        });
      }
    } else {
      const clusterBy = patternUiState.clusterBy || "connectedness";
      const isSemanticCluster = clusterBy !== "connectedness";
      let semanticGroups = [];

      if (isSemanticCluster) {
        // Assign ergonomic semantic cluster groups (theme / thought / track / feasibility)
        const tagFreq = new Map();
        layoutNodes.forEach((n) => {
          (n.tags || []).forEach((tg) => tagFreq.set(tg, (tagFreq.get(tg) || 0) + 1));
        });

        const thoughtsList = layoutNodes.filter((n) => n.type === "thought");
        const ideaToThought = new Map();
        // 1) Explicit edge links between thought and idea
        layoutEdges.forEach((e) => {
          const a = nodeMap.get(e.sourceKey);
          const b = nodeMap.get(e.targetKey);
          if (!a || !b) return;
          if (a.type === "thought" && b.type === "idea") {
            const prev = ideaToThought.get(b.nodeKey);
            if (!prev || e.strength > prev.strength) ideaToThought.set(b.nodeKey, { thKey: a.nodeKey, strength: e.strength });
          } else if (b.type === "thought" && a.type === "idea") {
            const prev = ideaToThought.get(a.nodeKey);
            if (!prev || e.strength > prev.strength) ideaToThought.set(a.nodeKey, { thKey: b.nodeKey, strength: e.strength });
          }
        });
        // 2) Fallback: thought.linkedIdeaIds / promotedIdeaId
        thoughtsList.forEach((th) => {
          (th.linkedIdeaIds || []).forEach((iid) => {
            const ik = `idea:${iid}`;
            if (nodeMap.has(ik) && !ideaToThought.has(ik)) {
              ideaToThought.set(ik, { thKey: th.nodeKey, strength: 3 });
            }
          });
        });

        const groupMap = new Map();
        const addToGroup = (gKey, gLabel, node, isHub = false) => {
          if (!groupMap.has(gKey)) groupMap.set(gKey, { key: gKey, label: gLabel, members: [], hubKey: null });
          const g = groupMap.get(gKey);
          g.members.push(node.nodeKey);
          if (isHub) g.hubKey = node.nodeKey;
        };

        layoutNodes.forEach((n) => {
          if (clusterBy === "theme") {
            const tags = n.tags || [];
            if (tags.length) {
              // Prefer the tag shared by the most visible nodes
              const best = tags.toSorted((a, b) => (tagFreq.get(b) || 0) - (tagFreq.get(a) || 0) || a.localeCompare(b))[0];
              addToGroup(`theme:${best}`, `#${best}`, n, n.type === "theme");
            } else {
              addToGroup("theme:__untagged", "Untagged", n);
            }
          } else if (clusterBy === "thought") {
            if (n.type === "thought") {
              const shortTh = n.label.length > 22 ? `${n.label.slice(0, 20)}…` : n.label;
              addToGroup(n.nodeKey, `Spark: ${shortTh}`, n, true);
            } else if (n.type === "idea") {
              const match = ideaToThought.get(n.nodeKey);
              if (match && nodeMap.has(match.thKey)) {
                const th = nodeMap.get(match.thKey);
                const shortTh = th.label.length > 22 ? `${th.label.slice(0, 20)}…` : th.label;
                addToGroup(th.nodeKey, `Spark: ${shortTh}`, n);
              } else {
                addToGroup("thought:__independent", "Independent Ideas", n);
              }
            } else {
              addToGroup("thought:__themes", "Shared Themes", n);
            }
          } else if (clusterBy === "track") {
            if (n.type === "idea") {
              const trk = n.track || "Unassigned Track";
              addToGroup(`track:${trk}`, trk, n);
            } else {
              // Inherit track from strongest linked idea if any
              const linked = (adj.get(n.nodeKey) || []).map((k) => nodeMap.get(k)).find((p) => p?.type === "idea");
              const trk = linked?.track || "Unassigned / Sparks";
              addToGroup(`track:${trk}`, trk, n);
            }
          } else if (clusterBy === "feasibility") {
            if (n.status === "killed") {
              addToGroup("feas:killed", "Graveyard", n);
            } else if (n.type === "idea") {
              if (n.passesConstraints === false) addToGroup("feas:over", "Over Limit", n);
              else addToGroup("feas:ok", "Feasible", n);
            } else {
              const linked = (adj.get(n.nodeKey) || []).map((k) => nodeMap.get(k)).find((p) => p?.type === "idea");
              if (linked && linked.status === "killed") addToGroup("feas:killed", "Graveyard", n);
              else if (linked && linked.passesConstraints === false) addToGroup("feas:over", "Over Limit", n);
              else if (linked) addToGroup("feas:ok", "Feasible", n);
              else addToGroup("feas:sparks", "Unlinked Sparks", n);
            }
          } else if (clusterBy === "resource_role") {
            if (n.type === "entity" || n.type === "resource") {
              const rg = n.roleGroup || (n.type === "resource" ? n.resourceDomain || "physical" : "supply");
              const lblMap = { supply: "Supply & Fulfillment", demand: "Demand & Buyers", finance: "Finance & Capital", ops: "Ops & Partners", physical: "Physical Assets", digital: "Digital Assets" };
              addToGroup(`rr:${rg}`, lblMap[rg] || _humanizeLabel(rg), n, n.type === "entity");
            } else {
              const linkedRes = (adj.get(n.nodeKey) || []).map((k) => nodeMap.get(k)).find((p) => p?.type === "entity" || p?.type === "resource");
              const rg = linkedRes?.roleGroup || "ideas";
              addToGroup(`rr:${rg}`, linkedRes ? _humanizeLabel(rg) : "Ideas & Sparks", n);
            }
          } else if (clusterBy === "equivalence_class") {
            const ecs = n.equivalenceClassIds || [];
            if (ecs.length) {
              const firstEq = ecs[0];
              const pool = (pat?.resourceIntelligence?.correlations?.equivalenceSwapPools || []).find((p) => p.id === firstEq);
              addToGroup(`eq:${firstEq}`, pool ? pool.name : firstEq, n, n.type === "entity");
            } else {
              addToGroup("eq:__unassigned", "No Swap Pool", n);
            }
          } else if (clusterBy === "capability_need") {
            const caps = n.capabilityCategories || [];
            if (caps.length) addToGroup(`cap:${caps[0]}`, _humanizeLabel(caps[0]), n, n.type === "entity");
            else if (n.type === "resource") addToGroup(`cap:${n.roleOrCategory || "asset"}`, _humanizeLabel(n.roleOrCategory || "Asset"), n);
            else addToGroup("cap:__general", "General Ideas & Sparks", n);
          } else if (clusterBy === "idea_stage") {
            const st = (n.stages && n.stages[0]) || (n.type === "idea" ? "validation" : "discovery");
            addToGroup(`st:${st}`, _humanizeLabel(st), n);
          } else if (clusterBy === "reuse_tier") {
            const rt = n.reuseTier || (n.degree >= 3 ? "hub" : (n.degree >= 2 ? "shared" : "single"));
            const rtLabels = { hub: "Core Hub (3+)", shared: "Shared (2)", single: "Single-Idea", bench: "Ready on Bench" };
            addToGroup(`rt:${rt}`, rtLabels[rt] || _humanizeLabel(rt), n);
          }
        });

        semanticGroups = [...groupMap.values()].sort((a, b) => b.members.length - a.members.length);
        const gCount = Math.max(1, semanticGroups.length);
        const cols = gCount <= 2 ? gCount : (gCount <= 4 ? 2 : 3);
        const rows = Math.ceil(gCount / cols);
        const cellW = (W - padX * 2) / cols;
        const cellH = (H - padY * 2) / rows;

        semanticGroups.forEach((grp, gi) => {
          const col = gi % cols;
          const row = Math.floor(gi / cols);
          grp.ax = padX + (col + 0.5) * cellW;
          grp.ay = padY + (row + 0.5) * cellH;
          grp.members.forEach((k, mi) => {
            const isHub = grp.hubKey === k;
            const a = (mi / Math.max(1, grp.members.length)) * Math.PI * 2 + _hashUnit(k) * 0.5;
            const r = isHub ? 0 : (32 + (mi % 3) * 16);
            pos.set(k, {
              x: grp.ax + Math.cos(a) * r,
              y: grp.ay + Math.sin(a) * r,
              ax: grp.ax,
              ay: grp.ay,
              isHub,
              vx: 0,
              vy: 0,
              comp: gi,
              isolated: false,
              n: nodeMap.get(k)
            });
          });
        });

        // Semantic force-directed physics: group attractors + weighted edge closeness + separation
        const pts = [...pos.values()];
        const iterations = 150;
        for (let iter = 0; iter < iterations; iter += 1) {
          const t = 1 - iter / iterations;
          const step = 0.06 + 0.30 * t;
          pts.forEach((p) => { p.fx = 0; p.fy = 0; });

          // Pull toward semantic cluster centroid (hubs anchor strongly at center)
          pts.forEach((p) => {
            const kPull = p.isHub ? 0.24 : 0.095;
            p.fx += (p.ax - p.x) * kPull;
            p.fy += (p.ay - p.y) * kPull;
          });

          // Pairwise repulsion (keeps cluster members readable and separates groups)
          for (let i = 0; i < pts.length; i += 1) {
            const a = pts[i];
            for (let j = i + 1; j < pts.length; j += 1) {
              const b = pts[j];
              let dx = b.x - a.x;
              let dy = b.y - a.y;
              let distSq = dx * dx + dy * dy;
              if (distSq < 1) {
                dx = Math.cos(i + j + 0.5);
                dy = Math.sin(i + j + 0.5);
                distSq = 1;
              }
              const dist = Math.sqrt(distSq);
              const sameComp = a.comp === b.comp;
              const kRep = sameComp ? 1600 : 3200;
              let force = kRep / (distSq + (sameComp ? 320 : 500));
              const minSep = sameComp ? 58 : 86;
              if (dist < minSep) force += (minSep - dist) * 0.28;
              const ux = dx / dist;
              const uy = dy / dist;
              a.fx -= ux * force;
              a.fy -= uy * force;
              b.fx += ux * force;
              b.fy += uy * force;
            }
          }

          // Weighted edge springs still express closeness inside & across clusters
          layoutEdges.forEach((e) => {
            const a = pos.get(e.sourceKey);
            const b = pos.get(e.targetKey);
            if (!a || !b) return;
            const dx = b.x - a.x;
            const dy = b.y - a.y;
            const dist = Math.max(1, Math.hypot(dx, dy));
            const target = _constellationRestLength(e);
            const sameCluster = a.comp === b.comp;
            const stiffness = sameCluster
              ? (e.implicit ? 0.06 : 0.075 + (e.strength - 1) * 0.025)
              : 0.018;
            const force = (dist - target) * stiffness;
            const ux = dx / dist;
            const uy = dy / dist;
            a.fx += ux * force;
            a.fy += uy * force;
            b.fx -= ux * force;
            b.fy -= uy * force;
          });

          pts.forEach((p) => {
            p.vx = (p.vx + p.fx * step) * 0.72;
            p.vy = (p.vy + p.fy * step) * 0.72;
            const mag = Math.hypot(p.vx, p.vy);
            const maxMove = 16 * t + 2;
            if (mag > maxMove) {
              p.vx = (p.vx / mag) * maxMove;
              p.vy = (p.vy / mag) * maxMove;
            }
            p.x += p.vx;
            p.y += p.vy;
          });
        }
      } else {
        // Default: Connectedness clustering (seed by connected component sector + balanced outer orbital arcs)
        multiComps.forEach((comp, ci) => {
          const sectorAngle = multiComps.length === 1 ? 0 : (ci / multiComps.length) * Math.PI * 2 - Math.PI / 6;
          const sectorDist = multiComps.length === 1 ? 0 : Math.min(W, H) * 0.22;
          const scx = cx + Math.cos(sectorAngle) * sectorDist * 1.25;
          const scy = cy + Math.sin(sectorAngle) * sectorDist * 0.78;
          comp.members.forEach((k, mi) => {
            const a = (mi / comp.members.length) * Math.PI * 2 + _hashUnit(k) * 0.55;
            const r = 44 + (mi % 3) * 20;
            pos.set(k, {
              x: scx + Math.cos(a) * r,
              y: scy + Math.sin(a) * r,
              vx: 0,
              vy: 0,
              comp: comp.idx,
              isolated: false,
              n: nodeMap.get(k)
            });
          });
        });

        const orbitRx = multiComps.length ? W * 0.34 : W * 0.28;
        const orbitRy = multiComps.length ? H * 0.26 : H * 0.24;
        singleComps.forEach((comp, si) => {
          const k = comp.members[0];
          const count = singleComps.length;
          // Distribute singletons along balanced outer orbital arcs so a lone outlier never crushes clusters
          const a = count === 1
            ? -Math.PI / 5
            : -Math.PI * 0.75 + (si / count) * Math.PI * 2;
          const rx = count === 1 && multiComps.length ? W * 0.30 : orbitRx;
          const ry = count === 1 && multiComps.length ? H * 0.22 : orbitRy;
          pos.set(k, {
            x: cx + Math.cos(a) * rx,
            y: cy + Math.sin(a) * ry,
            orbitAngle: a,
            orbitRx: rx,
            orbitRy: ry,
            vx: 0,
            vy: 0,
            comp: comp.idx,
            isolated: true,
            n: nodeMap.get(k)
          });
        });

        // Weighted force-directed physics solver (edge rest length = closeness, minSep >= 56px)
        const pts = [...pos.values()];
        const iterations = 200;
        for (let iter = 0; iter < iterations; iter += 1) {
          const t = 1 - iter / iterations;
          const step = 0.06 + 0.34 * t;

          for (let i = 0; i < pts.length; i += 1) {
            pts[i].fx = 0;
            pts[i].fy = 0;
          }

          // 1. Pairwise repulsion (minSep >= 56px; moderated between isolated and connected nodes)
          for (let i = 0; i < pts.length; i += 1) {
            const a = pts[i];
            for (let j = i + 1; j < pts.length; j += 1) {
              const b = pts[j];
              let dx = b.x - a.x;
              let dy = b.y - a.y;
              let distSq = dx * dx + dy * dy;
              if (distSq < 1) {
                const ang = (_hashUnit(a.n.nodeKey) - _hashUnit(b.n.nodeKey)) * Math.PI * 2 + 0.37;
                dx = Math.cos(ang);
                dy = Math.sin(ang);
                distSq = 1;
              }
              const dist = Math.sqrt(distSq);
              const sameComp = a.comp === b.comp;
              const mixedIso = a.isolated !== b.isolated;
              const kRep = sameComp ? 2400 : (mixedIso ? 1800 : 3800);
              let force = kRep / (distSq + (sameComp ? 360 : 540));
              const minSep = sameComp ? 60 : (mixedIso ? 74 : 88);
              if (dist < minSep) {
                force += (minSep - dist) * 0.30;
              }
              const ux = dx / dist;
              const uy = dy / dist;
              a.fx -= ux * force;
              a.fy -= uy * force;
              b.fx += ux * force;
              b.fy += uy * force;
            }
          }

          // 2. Weighted spring attraction/push toward closeness rest length (preserves strongDist < weakDist)
          for (let ei = 0; ei < layoutEdges.length; ei += 1) {
            const e = layoutEdges[ei];
            const a = pos.get(e.sourceKey);
            const b = pos.get(e.targetKey);
            if (!a || !b) continue;
            const dx = b.x - a.x;
            const dy = b.y - a.y;
            const dist = Math.max(1, Math.hypot(dx, dy));
            const target = _constellationRestLength(e);
            const stiffness = e.implicit
              ? 0.08
              : (0.11 + (e.strength - 1) * 0.048);
            const disp = dist - target;
            const force = disp * stiffness;
            const ux = dx / dist;
            const uy = dy / dist;
            a.fx += ux * force;
            a.fy += uy * force;
            b.fx -= ux * force;
            b.fy -= uy * force;
          }

          // 3. Centering gravity (landscape-aware for clusters; balanced elliptical orbit tether for singletons)
          for (let i = 0; i < pts.length; i += 1) {
            const p = pts[i];
            if (p.isolated && multiComps.length > 0) {
              const targetX = cx + Math.cos(p.orbitAngle || 0) * (p.orbitRx || orbitRx);
              const targetY = cy + Math.sin(p.orbitAngle || 0) * (p.orbitRy || orbitRy);
              p.fx += (targetX - p.x) * 0.075;
              p.fy += (targetY - p.y) * 0.075;
            } else {
              p.fx += (cx - p.x) * 0.015;
              p.fy += (cy - p.y) * 0.024;
            }
          }

          // 4. Integrate with damping
          for (let i = 0; i < pts.length; i += 1) {
            const p = pts[i];
            p.vx = (p.vx + p.fx * step) * 0.72;
            p.vy = (p.vy + p.fy * step) * 0.72;
            const mag = Math.hypot(p.vx, p.vy);
            const maxMove = 18 * t + 2;
            if (mag > maxMove) {
              p.vx = (p.vx / mag) * maxMove;
              p.vy = (p.vy / mag) * maxMove;
            }
            p.x += p.vx;
            p.y += p.vy;
          }
        }
      }

      // Post-simulation bounding-box normalization into [10%..88%] W and [14%..82%] H
      // Uniform scaling strictly preserves relative edge distance ordering (strongDist < weakDist)
      const ptsFit = [...pos.values()];
      if (ptsFit.length > 0) {
        const minTargetX = W * 0.10;
        const maxTargetX = W * 0.88;
        const minTargetY = H * 0.14;
        const maxTargetY = H * 0.82;
        const availW = maxTargetX - minTargetX;
        const availH = maxTargetY - minTargetY;
        const targetCx = (minTargetX + maxTargetX) / 2;
        const targetCy = (minTargetY + maxTargetY) / 2;

        if (ptsFit.length === 1) {
          ptsFit[0].x = targetCx;
          ptsFit[0].y = targetCy;
        } else {
          let minX = Infinity;
          let maxX = -Infinity;
          let minY = Infinity;
          let maxY = -Infinity;
          ptsFit.forEach((p) => {
            if (p.x < minX) minX = p.x;
            if (p.x > maxX) maxX = p.x;
            if (p.y < minY) minY = p.y;
            if (p.y > maxY) maxY = p.y;
          });
          const spanX = Math.max(1, maxX - minX);
          const spanY = Math.max(1, maxY - minY);
          const maxExpand = ptsFit.length <= 4 ? 1.25 : 1.55;
          const scale = Math.min(maxExpand, availW / spanX, availH / spanY);
          const midX = (minX + maxX) / 2;
          const midY = (minY + maxY) / 2;
          ptsFit.forEach((p) => {
            p.x = Math.max(minTargetX, Math.min(maxTargetX, targetCx + (p.x - midX) * scale));
            p.y = Math.max(minTargetY, Math.min(maxTargetY, targetCy + (p.y - midY) * scale));
          });
        }
      }

      // Build cluster halo metadata
      if (isSemanticCluster) {
        semanticGroups.forEach((grp, idx) => {
          const members = grp.members.map((k) => pos.get(k)).filter(Boolean);
          if (!members.length) return;
          const meanX = members.reduce((s, p) => s + p.x, 0) / members.length;
          const meanY = members.reduce((s, p) => s + p.y, 0) / members.length;
          let maxRx = 48;
          let maxRy = 40;
          members.forEach((p) => {
            maxRx = Math.max(maxRx, Math.abs(p.x - meanX) + 38);
            maxRy = Math.max(maxRy, Math.abs(p.y - meanY) + 32);
          });
          grp._halo = { idx, cx: meanX, cy: meanY, rx: maxRx, ry: maxRy, label: `${grp.label} (${members.length})` };
        });
      }
      pos._semanticHalos = isSemanticCluster
        ? semanticGroups.map((g) => g._halo).filter(Boolean)
        : null;
    }

    // Build cluster halo metadata for connected components of size >= 2 (cluster mode)
    const clusters = isQuadrants
      ? []
      : (pos._semanticHalos || multiComps.map((comp, idx) => {
        const members = comp.members.map((k) => pos.get(k)).filter(Boolean);
        const meanX = members.reduce((s, p) => s + p.x, 0) / members.length;
        const meanY = members.reduce((s, p) => s + p.y, 0) / members.length;
        let maxRx = 42;
        let maxRy = 36;
        members.forEach((p) => {
          maxRx = Math.max(maxRx, Math.abs(p.x - meanX) + 34);
          maxRy = Math.max(maxRy, Math.abs(p.y - meanY) + 30);
        });
        const themeNode = members.find((p) => p.n.type === "theme");
        return {
          idx,
          cx: meanX,
          cy: meanY,
          rx: maxRx,
          ry: maxRy,
          label: themeNode ? themeNode.n.label : "",
          themeNodeKey: themeNode ? themeNode.n.nodeKey : ""
        };
      }));

    // Track cluster halo theme keys so cluster halos never duplicate an inner visible theme label
    const haloThemeKeys = new Set(clusters.map((cl) => cl.themeNodeKey).filter(Boolean));

    // Precompute edge segments for edge-crossing penalty in greedy label placement
    const edgeSegs = layoutEdges
      .map((e) => {
        const a = pos.get(e.sourceKey);
        const b = pos.get(e.targetKey);
        return a && b ? { x1: a.x, y1: a.y, x2: b.x, y2: b.y } : null;
      })
      .filter(Boolean);

    const segCrossesBox = (seg, box) => {
      const minX = Math.min(seg.x1, seg.x2);
      const maxX = Math.max(seg.x1, seg.x2);
      const minY = Math.min(seg.y1, seg.y2);
      const maxY = Math.max(seg.y1, seg.y2);
      if (maxX < box.left || minX > box.right || maxY < box.top || minY > box.bottom) return false;
      for (let t = 0.15; t <= 0.85; t += 0.175) {
        const sx = seg.x1 + (seg.x2 - seg.x1) * t;
        const sy = seg.y1 + (seg.y2 - seg.y1) * t;
        if (sx >= box.left && sx <= box.right && sy >= box.top && sy <= box.bottom) return true;
      }
      return false;
    };

    const countEdgeCrossings = (box) => {
      let hits = 0;
      for (let i = 0; i < edgeSegs.length; i += 1) {
        if (segCrossesBox(edgeSegs[i], box)) hits += 1;
      }
      return hits;
    };

    // Greedy 2D Label Collision Solver for visible node & #theme labels
    const ptsAll = [...pos.values()];
    const nodePriority = (p) => (p.n.type === "idea" ? 0 : (p.n.type === "thought" ? 1 : 2));
    const orderedPts = ptsAll.toSorted(
      (a, b) => nodePriority(a) - nodePriority(b)
        || (b.n.degree || 0) - (a.n.degree || 0)
        || String(a.n.nodeKey).localeCompare(String(b.n.nodeKey))
    );
    const nodeDots = ptsAll.map((p) => ({
      key: p.n.nodeKey,
      x: p.x,
      y: p.y,
      r: (p.n.type === "theme" ? 8 : _kgNodeRadius(p.n)) + 3
    }));

    const boxesOverlap = (a, b, pad = 3) => !(
      a.right + pad <= b.left ||
      a.left - pad >= b.right ||
      a.bottom + pad <= b.top ||
      a.top - pad >= b.bottom
    );

    const makeLabelBox = (x, y, w, h, anchor) => {
      const left = anchor === "start" ? x : (anchor === "end" ? x - w : x - w / 2);
      const right = left + w;
      const top = y - 12;
      const bottom = top + h;
      return { left, right, top, bottom };
    };

    const clampCandidate = (cand, w, h) => {
      let { x, y, anchor } = cand;
      const minX = 8;
      const maxX = W - 8;
      const minY = 18;
      const maxY = H - 10;
      if (anchor === "start") {
        x = Math.max(minX, Math.min(maxX - w, x));
      } else if (anchor === "end") {
        x = Math.max(minX + w, Math.min(maxX, x));
      } else {
        x = Math.max(minX + w / 2, Math.min(maxX - w / 2, x));
      }
      y = Math.max(minY, Math.min(maxY, y));
      return { x, y, anchor, box: _makeKgLabelBox(x, y, w, h, anchor) };
    };

    const countDotOverlaps = (box, selfKey) => {
      let hits = 0;
      for (let i = 0; i < nodeDots.length; i += 1) {
        const d = nodeDots[i];
        if (d.key === selfKey) continue;
        const dBox = { left: d.x - d.r, right: d.x + d.r, top: d.y - d.r, bottom: d.y + d.r };
        if (boxesOverlap(box, dBox, 1)) hits += 1;
      }
      return hits;
    };

    const placedBoxes = [];
    const labelMap = new Map();

    orderedPts.forEach((p) => {
      const isTheme = p.n.type === "theme";
      const maxChars = isTheme ? 20 : 24;
      const shortLbl = p.n.label.length > maxChars ? `${p.n.label.slice(0, maxChars - 1)}…` : p.n.label;
      const w = Math.max(48, shortLbl.length * 6.4 + 12);
      const h = 16;
      const r = (isTheme ? 9 : _kgNodeRadius(p.n)) + 4;

      const rawCandidates = [
        { x: p.x, y: p.y + r + 11, anchor: "middle" },               // below
        { x: p.x, y: p.y - r - 4, anchor: "middle" },                // above
        { x: p.x + r + 4, y: p.y + 4, anchor: "start" },             // right
        { x: p.x - r - 4, y: p.y + 4, anchor: "end" },               // left
        { x: p.x + r + 2, y: p.y + r + 10, anchor: "start" },        // bottom-right
        { x: p.x - r - 2, y: p.y + r + 10, anchor: "end" },          // bottom-left
        { x: p.x + r + 2, y: p.y - r - 3, anchor: "start" },         // top-right
        { x: p.x - r - 2, y: p.y - r - 3, anchor: "end" },           // top-left
        { x: p.x, y: p.y + r + 27, anchor: "middle" },               // far below
        { x: p.x, y: p.y - r - 20, anchor: "middle" },               // far above
        { x: p.x + r + 18, y: p.y + 4, anchor: "start" },            // far right
        { x: p.x - r - 18, y: p.y + 4, anchor: "end" }               // far left
      ];

      if (isTheme) {
        // Defer #theme labels until hover/focus or zoom-in (matches Guided Tour Step 4 & prevents #saas halo duplication)
        const themeCand = clampCandidate(rawCandidates[0], w, h);
        labelMap.set(p.n.nodeKey, {
          key: p.n.nodeKey,
          shortLbl,
          w,
          h,
          x: themeCand.x,
          y: themeCand.y,
          anchor: themeCand.anchor,
          box: themeCand.box,
          deferred: true,
          ownedByHalo: haloThemeKeys.has(p.n.nodeKey)
        });
        return;
      }

      let best = null;
      let bestScore = Infinity;
      for (let ci = 0; ci < rawCandidates.length; ci += 1) {
        const cand = clampCandidate(rawCandidates[ci], w, h);
        let collides = false;
        for (let bi = 0; bi < placedBoxes.length; bi += 1) {
          if (boxesOverlap(cand.box, placedBoxes[bi], 3)) {
            collides = true;
            break;
          }
        }
        if (collides) continue;
        const dotHits = countDotOverlaps(cand.box, p.n.nodeKey);
        const edgeHits = countEdgeCrossings(cand.box);
        const score = dotHits * 10 + edgeHits * 2 + ci * 0.25;
        if (score < bestScore) {
          best = cand;
          bestScore = score;
          if (dotHits === 0 && edgeHits === 0) break;
        }
      }

      if (best) {
        placedBoxes.push(best.box);
        labelMap.set(p.n.nodeKey, {
          key: p.n.nodeKey,
          shortLbl,
          w,
          h,
          x: best.x,
          y: best.y,
          anchor: best.anchor,
          box: best.box,
          deferred: false
        });
      } else {
        const fallback = clampCandidate(rawCandidates[0], w, h);
        labelMap.set(p.n.nodeKey, {
          key: p.n.nodeKey,
          shortLbl,
          w,
          h,
          x: fallback.x,
          y: fallback.y,
          anchor: fallback.anchor,
          box: fallback.box,
          deferred: true
        });
      }
    });

    // Place cluster halo labels without colliding against visible node labels
    clusters.forEach((cl) => {
      if (!cl.label) return;
      const w = Math.max(48, cl.label.length * 6.4 + 12);
      const h = 16;
      const haloCandidates = [
        { x: cl.cx, y: cl.cy - cl.ry + 13, anchor: "middle" },
        { x: cl.cx, y: cl.cy - cl.ry - 4, anchor: "middle" },
        { x: cl.cx, y: cl.cy + cl.ry + 14, anchor: "middle" }
      ];
      let placed = null;
      for (let i = 0; i < haloCandidates.length; i += 1) {
        const cand = clampCandidate(haloCandidates[i], w, h);
        let collides = false;
        for (let bi = 0; bi < placedBoxes.length; bi += 1) {
          if (boxesOverlap(cand.box, placedBoxes[bi], 3)) {
            collides = true;
            break;
          }
        }
        if (!collides) {
          placed = cand;
          break;
        }
      }
      if (placed) {
        placedBoxes.push(placed.box);
        cl.lblX = placed.x;
        cl.lblY = placed.y;
        cl.labelDeferred = false;
      } else {
        const fb = clampCandidate(haloCandidates[0], w, h);
        cl.lblX = fb.x;
        cl.lblY = fb.y;
        cl.labelDeferred = true;
      }
    });

    return { pos, layoutEdges, clusters, labelMap, plotBounds: { plotLeft, plotRight, plotTop, plotBot, plotW, plotH } };
  }

  function _renderConstellationLegendHtml() {
    const colorScales = {
      type: [
        { col: "var(--cyan)", lbl: "Idea (Fits)" },
        { col: "var(--muted)", lbl: "Idea (Over Limit)" },
        { col: "var(--amber)", lbl: "Thought" },
        { col: "var(--emerald)", lbl: "Theme" },
        { col: "var(--crimson)", lbl: "Killed" }
      ],
      feasibility: [
        { col: "var(--emerald)", lbl: "Feasible" },
        { col: "var(--amber)", lbl: "Advisory / Thought" },
        { col: "var(--crimson)", lbl: "Over Limit / Killed" },
        { col: "var(--cyan)", lbl: "Theme" }
      ],
      confidence: [
        { col: "var(--emerald)", lbl: "≥65% Verified" },
        { col: "var(--cyan)", lbl: "40–64%" },
        { col: "var(--amber)", lbl: "20–39%" },
        { col: "var(--crimson)", lbl: "<20% Unknown" }
      ],
      interest_fit: [
        { col: "var(--emerald)", lbl: "≥72% High" },
        { col: "var(--amber)", lbl: "48–71% Mid" },
        { col: "var(--muted)", lbl: "<48% Low" }
      ]
    };
    const scaleItems = colorScales[patternUiState.colorBy] || colorScales.type;
    const scaleTitle = {
      type: "Color: Type",
      feasibility: "Color: Feasibility",
      confidence: "Color: Confidence",
      interest_fit: "Color: Interest"
    }[patternUiState.colorBy] || "Color";

    return `
      <div class="kg-hud-legend" aria-label="Graph legend">
        <div class="kg-legend-row">
          <span class="kg-legend-title">Shapes</span>
          <span class="kg-leg-item"><svg width="12" height="12" viewBox="0 0 12 12"><circle cx="6" cy="6" r="4.5" fill="var(--cyan)" /></svg>Idea</span>
          <span class="kg-leg-item"><svg width="12" height="12" viewBox="0 0 12 12"><polygon points="6,1 11,6 6,11 1,6" fill="var(--amber)" /></svg>Thought</span>
          <span class="kg-leg-item"><svg width="12" height="12" viewBox="0 0 12 12"><polygon points="6,1 7.6,4.4 11,6 7.6,7.6 6,11 4.4,7.6 1,6 4.4,4.4" fill="var(--emerald)" /></svg>Theme</span>
          <span class="kg-leg-item"><svg width="12" height="12" viewBox="0 0 12 12"><circle cx="6" cy="6" r="4.5" fill="none" stroke="var(--crimson)" stroke-width="1.4" stroke-dasharray="2 1.5" /></svg>Over Limit</span>
        </div>
        <div class="kg-legend-row">
          <span class="kg-legend-title">${scaleTitle}</span>
          ${scaleItems.map((it) => `<span class="kg-leg-item"><span class="kg-leg-swatch" style="background:${it.col}"></span>${it.lbl}</span>`).join("")}
        </div>
        <div class="kg-legend-row">
          <span class="kg-legend-title">Edges</span>
          <span class="kg-leg-item"><svg width="18" height="8" viewBox="0 0 18 8"><line x1="1" y1="4" x2="17" y2="4" stroke="var(--cyan)" stroke-width="2" /></svg>Shorter = Closer</span>
          <span class="kg-leg-item"><svg width="18" height="8" viewBox="0 0 18 8"><line x1="1" y1="4" x2="17" y2="4" stroke="var(--emerald)" stroke-width="1.3" stroke-dasharray="2 3" /></svg>Shared Theme</span>
          <span class="kg-leg-item"><svg width="18" height="8" viewBox="0 0 18 8"><line x1="1" y1="4" x2="17" y2="4" stroke="var(--crimson)" stroke-width="1.6" stroke-dasharray="4 3" /></svg>Conflict</span>
        </div>
      </div>
    `;
  }

  function _renderConstellationSvg(ctx, graph, pat) {
    const { nodes, edges } = _filterConstellationGraph(graph);
    if (!nodes.length) {
      return `<div class="mono-dim" style="padding:28px;text-align:center">Add thoughts or ideas to see your interlinked Constellation Graph.</div>`;
    }
    const isQuadrants = patternUiState.layoutMode === "quadrants";
    const W = 960;
    const H = 560;
    const { pos, layoutEdges, clusters, labelMap, plotBounds } = _buildConstellationLayout(ctx, nodes, edges, pat, W, H);

    // Subtle deterministic background starfield
    const starDots = Array.from({ length: 38 }, (_, i) => {
      const sx = Math.round((_hashUnit(`sx-${i}`) * (W - 24) + 12) * 10) / 10;
      const sy = Math.round((_hashUnit(`sy-${i}`) * (H - 24) + 12) * 10) / 10;
      const sr = (0.7 + _hashUnit(`sr-${i}`) * 0.9).toFixed(1);
      const op = (0.09 + _hashUnit(`so-${i}`) * 0.20).toFixed(2);
      return `<circle cx="${sx}" cy="${sy}" r="${sr}" fill="var(--ink)" opacity="${op}" class="kg-star-dot" />`;
    }).join("");

    // Spatial reference grid (pans & zooms with the viewport)
    const spatialGridSvg = isQuadrants ? "" : `
      <g class="kg-spatial-grid" aria-hidden="true">
        <rect x="-1200" y="-1200" width="3400" height="3000" fill="url(#kgSpatialGrid)" />
        <line x1="${W / 2}" y1="-1200" x2="${W / 2}" y2="1800" stroke="var(--border)" stroke-opacity="0.45" stroke-dasharray="4 6" />
        <line x1="-1200" y1="${H / 2}" x2="2200" y2="${H / 2}" stroke="var(--border)" stroke-opacity="0.45" stroke-dasharray="4 6" />
      </g>
    `;

    // Feasibility Quadrants backdrop + coordinate grid (when in Quadrants mode)
    let quadrantsSvg = "";
    if (isQuadrants) {
      const { plotLeft, plotRight, plotTop, plotBot, plotW, plotH } = plotBounds;
      const midX = plotLeft + plotW / 2;
      const midY = plotTop + plotH / 2;
      const xMeta = KG_METRICS[patternUiState.xAxis] || KG_METRICS.personal_edge;
      const yMeta = KG_METRICS[patternUiState.yAxis] || KG_METRICS.market_pull;
      const majorTicks = [0, 25, 50, 75, 100];
      const minorTicks = [12.5, 37.5, 62.5, 87.5];
      const gridLinesSvg = [
        ...minorTicks.map((tk) => {
          const tx = (plotLeft + (tk / 100) * plotW).toFixed(1);
          const ty = (plotBot - (tk / 100) * plotH).toFixed(1);
          return `
            <line x1="${tx}" y1="${plotTop}" x2="${tx}" y2="${plotBot}" stroke="var(--border)" stroke-opacity="0.32" stroke-width="0.75" />
            <line x1="${plotLeft}" y1="${ty}" x2="${plotRight}" y2="${ty}" stroke="var(--border)" stroke-opacity="0.32" stroke-width="0.75" />
          `;
        }),
        ...majorTicks.filter((tk) => tk > 0 && tk < 100 && tk !== 50).map((tk) => {
          const tx = (plotLeft + (tk / 100) * plotW).toFixed(1);
          const ty = (plotBot - (tk / 100) * plotH).toFixed(1);
          return `
            <line x1="${tx}" y1="${plotTop}" x2="${tx}" y2="${plotBot}" stroke="var(--border)" stroke-opacity="0.65" stroke-width="1" />
            <line x1="${plotLeft}" y1="${ty}" x2="${plotRight}" y2="${ty}" stroke="var(--border)" stroke-opacity="0.65" stroke-width="1" />
          `;
        })
      ].join("");

      quadrantsSvg = `
        <g class="kg-quadrants" aria-hidden="true">
          <rect x="${midX}" y="${plotTop}" width="${plotW / 2}" height="${plotH / 2}" fill="var(--emerald)" fill-opacity="0.065" />
          <rect x="${plotLeft}" y="${plotTop}" width="${plotW / 2}" height="${plotH / 2}" fill="var(--amber)" fill-opacity="0.045" />
          <rect x="${midX}" y="${midY}" width="${plotW / 2}" height="${plotH / 2}" fill="var(--cyan)" fill-opacity="0.045" />
          <rect x="${plotLeft}" y="${midY}" width="${plotW / 2}" height="${plotH / 2}" fill="var(--crimson)" fill-opacity="0.04" />

          ${gridLinesSvg}
          <rect x="${plotLeft}" y="${plotTop}" width="${plotW}" height="${plotH}" fill="none" stroke="var(--border-strong)" stroke-width="1" />
          <line x1="${midX}" y1="${plotTop}" x2="${midX}" y2="${plotBot}" stroke="var(--border-strong)" stroke-width="1.2" stroke-dasharray="4 4" />
          <line x1="${plotLeft}" y1="${midY}" x2="${plotRight}" y2="${midY}" stroke="var(--border-strong)" stroke-width="1.2" stroke-dasharray="4 4" />

          <text x="${plotRight - 10}" y="${plotTop + 18}" text-anchor="end" class="kg-quad-lbl kg-quad-sweet">FEASIBLE SWEET SPOT</text>
          <text x="${plotLeft + 10}" y="${plotTop + 18}" text-anchor="start" class="kg-quad-lbl kg-quad-amber">HIGH ${yMeta.short.toUpperCase()} · BUILD ${xMeta.short.toUpperCase()}</text>
          <text x="${plotRight - 10}" y="${plotBot - 10}" text-anchor="end" class="kg-quad-lbl kg-quad-cyan">HIGH ${xMeta.short.toUpperCase()} · VALIDATE ${yMeta.short.toUpperCase()}</text>
          <text x="${plotLeft + 10}" y="${plotBot - 10}" text-anchor="start" class="kg-quad-lbl kg-quad-low">LOW FEASIBILITY / DEFER</text>

          ${majorTicks.map((tk) => {
            const tx = plotLeft + (tk / 100) * plotW;
            const ty = plotBot - (tk / 100) * plotH;
            return `
              <text x="${tx.toFixed(1)}" y="${(plotBot + 15).toFixed(1)}" text-anchor="middle" class="kg-axis-tick">${tk}</text>
              <text x="${(plotLeft - 8).toFixed(1)}" y="${(ty + 3.5).toFixed(1)}" text-anchor="end" class="kg-axis-tick">${tk}</text>
            `;
          }).join("")}

          <text x="${midX}" y="${(plotBot + 31).toFixed(1)}" text-anchor="middle" class="kg-axis-title">${_esc(ctx, xMeta.label.toUpperCase())} →</text>
          <text x="18" y="${midY}" text-anchor="middle" transform="rotate(-90 18 ${midY})" class="kg-axis-title">${_esc(ctx, yMeta.label.toUpperCase())} →</text>
        </g>
      `;
    }

    // Soft cluster nebula halos (cluster mode)
    const haloPalette = ["var(--cyan)", "var(--emerald)", "var(--amber)", "var(--violet)"];
    const clusterHalosSvg = clusters.map((cl, i) => {
      const col = haloPalette[i % haloPalette.length];
      const clX = (cl.lblX ?? cl.cx).toFixed(1);
      const clY = (cl.lblY ?? (cl.cy - cl.ry + 13)).toFixed(1);
      return `
        <g class="kg-cluster-halo">
          <ellipse cx="${cl.cx.toFixed(1)}" cy="${cl.cy.toFixed(1)}" rx="${cl.rx.toFixed(1)}" ry="${cl.ry.toFixed(1)}"
            fill="${col}" fill-opacity="0.05" stroke="${col}" stroke-opacity="0.16" stroke-width="1" stroke-dasharray="3 5" />
          ${cl.label ? `<text x="${clX}" y="${clY}" text-anchor="middle" class="kg-cluster-lbl ${cl.labelDeferred ? "kg-lbl-deferred" : ""}">${_esc(ctx, cl.label)}</text>` : ""}
        </g>
      `;
    }).join("");

    // Edges: length encodes closeness, width & opacity reinforce strength
    const svgEdges = layoutEdges.map((e, ei) => {
      const a = pos.get(e.sourceKey);
      const b = pos.get(e.targetKey);
      if (!a || !b) return "";
      const col = e.implicit ? "var(--emerald)" : (REL_COLORS[e.relation] || "var(--cyan)");
      const tip = e.implicit
        ? `${e.note || "Shared theme"} (affinity ${e.strength}/5)`
        : `${_humanizeLabel(e.relation)} · closeness ${e.strength}/5${e.note ? ` — ${e.note}` : ""}`;
      const dash = e.relation === "conflicts_with"
        ? 'stroke-dasharray="5 4"'
        : (e.implicit ? 'stroke-dasharray="2 4"' : "");
      const sw = e.implicit ? 1.15 : Math.max(1.2, 0.8 + e.strength * 0.55);
      const op = e.implicit ? 0.30 : (0.36 + e.strength * 0.11).toFixed(2);

      let pathD = "";
      let mx = (a.x + b.x) / 2;
      let my = (a.y + b.y) / 2;
      if (e.parallelIdx > 0 || e.relation === "conflicts_with") {
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const len = Math.max(1, Math.hypot(dx, dy));
        const bend = (e.parallelIdx > 0 ? 22 * e.parallelIdx : 18) * (ei % 2 === 0 ? 1 : -1);
        const cxCtrl = mx - (dy / len) * bend;
        const cyCtrl = my + (dx / len) * bend;
        pathD = `M ${a.x.toFixed(1)} ${a.y.toFixed(1)} Q ${cxCtrl.toFixed(1)} ${cyCtrl.toFixed(1)}, ${b.x.toFixed(1)} ${b.y.toFixed(1)}`;
        mx = 0.25 * a.x + 0.5 * cxCtrl + 0.25 * b.x;
        my = 0.25 * a.y + 0.5 * cyCtrl + 0.25 * b.y;
      } else {
        pathD = `M ${a.x.toFixed(1)} ${a.y.toFixed(1)} L ${b.x.toFixed(1)} ${b.y.toFixed(1)}`;
      }
      const lblText = e.implicit ? (e.note || "Shared theme") : `${_humanizeLabel(e.relation)} (${e.strength}/5)`;

      return `
        <g class="kg-edge ${e.implicit ? "is-implicit" : ""}" data-kg-src="${_esc(ctx, e.sourceKey)}" data-kg-tgt="${_esc(ctx, e.targetKey)}" data-kg-strength="${e.strength}">
          <title>${_esc(ctx, tip)}</title>
          <path class="kg-edge-hit" d="${pathD}" fill="none" stroke="transparent" stroke-width="12" />
          <path class="kg-edge-line" d="${pathD}" fill="none" stroke="${col}" stroke-width="${sw}" stroke-opacity="${op}" ${dash} />
          <text x="${mx.toFixed(1)}" y="${(my - 5).toFixed(1)}" text-anchor="middle" class="kg-edge-lbl">${_esc(ctx, lblText)}</text>
        </g>
      `;
    }).join("");

    // Nodes: Ideas (circles), Thoughts (diamonds), Shared Themes (4-point stars)
    const svgNodes = [...pos.values()].map(({ x, y, n }) => {
      const isThought = n.type === "thought";
      const isTheme = n.type === "theme";
      const isDead = n.status === "killed";
      const deg = n.degree || 0;
      const m = n.metrics || {};
      const fill = _kgNodeColor(n);
      const rNode = _kgNodeRadius(n);
      const lbl = labelMap.get(n.nodeKey) || { shortLbl: n.label, x, y: y + 20 };

      const feasRing = (n.type === "idea" && !isDead && n.passesConstraints === false)
        ? `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${(rNode + 4.5).toFixed(1)}" fill="none" stroke="var(--crimson)" stroke-opacity="0.72" stroke-width="1.3" stroke-dasharray="3 2" class="kg-node-halo" />`
        : ((!isDead && deg >= 2)
          ? `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${(isTheme ? 12 : rNode + 5.5).toFixed(1)}" fill="${fill}" fill-opacity="0.14" stroke="${fill}" stroke-opacity="0.32" stroke-width="1" class="kg-node-halo" />`
          : "");

      let shape = "";
      if (isTheme) {
        const R = 7.5;
        const rIn = 3;
        const ptsStar = [
          [x, y - R], [x + rIn, y - rIn], [x + R, y], [x + rIn, y + rIn],
          [x, y + R], [x - rIn, y + rIn], [x - R, y], [x - rIn, y - rIn]
        ].map(([px, py]) => `${px.toFixed(1)},${py.toFixed(1)}`).join(" ");
        shape = `<polygon points="${ptsStar}" fill="${fill}" fill-opacity="0.88" stroke="var(--bg)" stroke-width="1.5" />`;
      } else if (n.type === "entity") {
        // First-party Participant node: Hexagon
        const R = Math.max(7.5, rNode * 0.96);
        const hexPts = Array.from({ length: 6 }, (_, idx) => {
          const ang = (Math.PI / 3) * idx - Math.PI / 6;
          return `${(x + R * Math.cos(ang)).toFixed(1)},${(y + R * Math.sin(ang)).toFixed(1)}`;
        }).join(" ");
        shape = `<polygon points="${hexPts}" fill="${fill}" fill-opacity="0.92" stroke="var(--bg)" stroke-width="1.8" />`;
      } else if (n.type === "resource") {
        // First-party Physical/Financial/Digital Asset node: Rounded Square
        const sz = Math.max(12, rNode * 1.55);
        shape = `<rect x="${(x - sz / 2).toFixed(1)}" y="${(y - sz / 2).toFixed(1)}" width="${sz.toFixed(1)}" height="${sz.toFixed(1)}" rx="3.2" fill="${fill}" fill-opacity="0.90" stroke="var(--bg)" stroke-width="1.8" />`;
      } else if (isThought) {
        shape = `<polygon points="${x.toFixed(1)},${(y - rNode).toFixed(1)} ${(x + rNode).toFixed(1)},${y.toFixed(1)} ${x.toFixed(1)},${(y + rNode).toFixed(1)} ${(x - rNode).toFixed(1)},${y.toFixed(1)}" fill="${fill}" stroke="var(--bg)" stroke-width="2" />`;
      } else {
        shape = `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${rNode.toFixed(1)}" fill="${fill}" fill-opacity="${isDead ? 0.55 : 0.92}" stroke="var(--bg)" stroke-width="2" />`;
      }

      const feasLabel = isDead ? "Killed" : (n.passesConstraints === false ? "Over Limit" : "Feasible");
      const metaSummary = n.type === "idea"
        ? `${feasLabel} · Pull ${m.market_pull ?? 50} · Edge ${m.personal_edge ?? 50} · Interest ${m.interest_fit ?? 50} · Conf ${m.confidence ?? 25}% · ${deg} links`
        : `${_humanizeLabel(n.type)} (${_humanizeLabel(n.status)}) · Interest ${m.interest_fit ?? 50} · ${deg} links`;

      const pillBox = lbl.box || _makeKgLabelBox(lbl.x, lbl.y, lbl.w || Math.max(48, String(lbl.shortLbl || "").length * 6.4 + 12), lbl.h || 16, lbl.anchor || "middle");
      const showNodeLbl = !(isTheme && lbl.ownedByHalo && patternUiState.layout === "cluster");
      const lblPillSvg = showNodeLbl
        ? `<rect x="${(pillBox.left - 2).toFixed(1)}" y="${(pillBox.top + 1).toFixed(1)}" width="${(pillBox.right - pillBox.left + 4).toFixed(1)}" height="${(pillBox.bottom - pillBox.top).toFixed(1)}" rx="4" class="kg-lbl-pill ${lbl.deferred ? "kg-lbl-deferred" : ""}" />`
        : "";

      return `
        <g class="kg-node ${isTheme ? "is-theme-node" : ""}" tabindex="0" data-kg-key="${_esc(ctx, n.nodeKey)}" data-kg-type="${_esc(ctx, n.type)}" data-kg-id="${_esc(ctx, n.id)}" data-kg-x="${x.toFixed(1)}" data-kg-y="${y.toFixed(1)}" data-kg-label="${_esc(ctx, n.label)}" data-kg-meta="${_esc(ctx, metaSummary)}">
          <title>${_esc(ctx, n.label)} — ${_esc(ctx, metaSummary)}</title>
          ${feasRing}
          ${shape}
          ${lblPillSvg}
          ${showNodeLbl ? `<text x="${lbl.x.toFixed(1)}" y="${lbl.y.toFixed(1)}" text-anchor="${lbl.anchor || "middle"}" class="kg-node-lbl ${isTheme ? "kg-theme-lbl" : ""} ${lbl.deferred ? "kg-lbl-deferred" : ""}">${_esc(ctx, lbl.shortLbl)}</text>` : ""}
        </g>
      `;
    }).join("");

    const vpTransform = `translate(${patternUiState.panX.toFixed(1)}, ${patternUiState.panY.toFixed(1)}) scale(${patternUiState.zoom.toFixed(3)})`;
    return `
      <svg class="kg-svg ${patternUiState.zoom >= 1.35 ? "is-zoomed-in" : ""}" viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Cross-Linked Ideas and Thoughts Constellation">
        <defs>
          <pattern id="kgSpatialGrid" width="44" height="44" patternUnits="userSpaceOnUse">
            <path d="M 44 0 L 0 0 0 44" fill="none" stroke="var(--border)" stroke-opacity="0.38" stroke-width="0.75" />
          </pattern>
        </defs>
        <g class="kg-starfield" aria-hidden="true">${starDots}</g>
        <g class="kg-viewport" transform="${vpTransform}">
          ${spatialGridSvg}
          ${quadrantsSvg}
          <g class="kg-clusters" aria-hidden="true">${clusterHalosSvg}</g>
          <g class="kg-edges">${svgEdges}</g>
          <g class="kg-nodes">${svgNodes}</g>
        </g>
      </svg>
    `;
  }

  function _bindConstellationInteractions(host, ctx, callbacks) {
    const svg = host.querySelector("svg.kg-svg");
    if (!svg) return;
    const viewport = svg.querySelector("g.kg-viewport");
    const zoomLbl = host.querySelector("#kgZoomLabel");
    const inspectorBar = host.querySelector("#kgInspectorBar");
    const defaultInspectorHtml = inspectorBar ? inspectorBar.innerHTML : "";
    const nodeEls = [...svg.querySelectorAll(".kg-node")];
    const edgeEls = [...svg.querySelectorAll(".kg-edge")];

    const applyViewport = () => {
      if (viewport) {
        viewport.setAttribute(
          "transform",
          `translate(${patternUiState.panX.toFixed(1)}, ${patternUiState.panY.toFixed(1)}) scale(${patternUiState.zoom.toFixed(3)})`
        );
      }
      if (zoomLbl) {
        zoomLbl.textContent = `${Math.round(patternUiState.zoom * 100)}%`;
      }
      svg.classList.toggle("is-zoomed-in", patternUiState.zoom >= 1.35);
    };

    const zoomAround = (newZoom, pivotX, pivotY) => {
      const clamped = Math.max(0.45, Math.min(3.2, newZoom));
      const ratio = clamped / patternUiState.zoom;
      patternUiState.panX = pivotX - (pivotX - patternUiState.panX) * ratio;
      patternUiState.panY = pivotY - (pivotY - patternUiState.panY) * ratio;
      patternUiState.zoom = clamped;
      applyViewport();
    };

    const getSvgPoint = (ev) => {
      if (!svg.getScreenCTM) return { x: 450, y: 230 };
      const ctm = svg.getScreenCTM();
      if (!ctm) return { x: 450, y: 230 };
      return {
        x: (ev.clientX - ctm.e) / ctm.a,
        y: (ev.clientY - ctm.f) / ctm.d
      };
    };

    // Live node search / focus filter inside the chart HUD
    const searchInput = host.querySelector("#kgSearchInput");
    searchInput?.addEventListener("input", () => {
      const q = String(searchInput.value || "").trim().toLowerCase();
      if (!q) {
        nodeEls.forEach((el) => el.classList.remove("is-dimmed", "is-highlighted"));
        edgeEls.forEach((el) => el.classList.remove("is-dimmed", "is-highlighted"));
        return;
      }
      const matched = new Set();
      nodeEls.forEach((el) => {
        const hay = `${el.dataset.kgLabel || ""} ${el.dataset.kgMeta || ""}`.toLowerCase();
        if (hay.includes(q)) matched.add(el.dataset.kgKey);
      });
      edgeEls.forEach((el) => {
        const hit = matched.has(el.dataset.kgSrc) || matched.has(el.dataset.kgTgt);
        el.classList.toggle("is-highlighted", hit);
        el.classList.toggle("is-dimmed", !hit);
      });
      nodeEls.forEach((el) => {
        const hit = matched.has(el.dataset.kgKey);
        el.classList.toggle("is-highlighted", hit);
        el.classList.toggle("is-dimmed", !hit);
      });
    });

    // Zoom toolbar buttons
    host.querySelector("#kgZoomInBtn")?.addEventListener("click", () => {
      zoomAround(patternUiState.zoom * 1.22, 480, 280);
    });
    host.querySelector("#kgZoomOutBtn")?.addEventListener("click", () => {
      zoomAround(patternUiState.zoom / 1.22, 480, 280);
    });
    host.querySelector("#kgZoomResetBtn")?.addEventListener("click", () => {
      patternUiState.zoom = 1;
      patternUiState.panX = 0;
      patternUiState.panY = 0;
      applyViewport();
    });

    // Wheel zoom centered on cursor
    svg.addEventListener("wheel", (ev) => {
      ev.preventDefault();
      const pt = getSvgPoint(ev);
      const factor = ev.deltaY < 0 ? 1.12 : 0.89;
      zoomAround(patternUiState.zoom * factor, pt.x, pt.y);
    }, { passive: false });

    // Double-click empty canvas resets pan & zoom
    svg.addEventListener("dblclick", (ev) => {
      if (ev.target?.closest?.(".kg-node")) return;
      patternUiState.zoom = 1;
      patternUiState.panX = 0;
      patternUiState.panY = 0;
      applyViewport();
    });

    // Canvas pan on empty background drag
    let panning = false;
    let panStart = null;
    let panOrigX = 0;
    let panOrigY = 0;
    svg.addEventListener("pointerdown", (ev) => {
      if (ev.button !== 0 || ev.target?.closest?.(".kg-node")) return;
      panning = true;
      panStart = getSvgPoint(ev);
      panOrigX = patternUiState.panX;
      panOrigY = patternUiState.panY;
      svg.classList.add("is-panning");
      svg.setPointerCapture?.(ev.pointerId);
    });
    svg.addEventListener("pointermove", (ev) => {
      if (!panning || !panStart) return;
      const cur = getSvgPoint(ev);
      patternUiState.panX = panOrigX + (cur.x - panStart.x);
      patternUiState.panY = panOrigY + (cur.y - panStart.y);
      applyViewport();
    });
    const endPan = () => {
      if (!panning) return;
      panning = false;
      svg.classList.remove("is-panning");
    };
    svg.addEventListener("pointerup", endPan);
    svg.addEventListener("pointercancel", endPan);

    const setHighlight = (activeKey, nodeEl) => {
      if (!activeKey) {
        nodeEls.forEach((el) => el.classList.remove("is-dimmed", "is-highlighted"));
        edgeEls.forEach((el) => el.classList.remove("is-dimmed", "is-highlighted"));
        if (inspectorBar) inspectorBar.innerHTML = defaultInspectorHtml;
        return;
      }
      if (inspectorBar && nodeEl) {
        const lbl = nodeEl.dataset.kgLabel || activeKey;
        const meta = nodeEl.dataset.kgMeta || "";
        inspectorBar.innerHTML = `<strong>${_esc(ctx, lbl)}</strong> <span class="mono-dim">· ${_esc(ctx, meta)}</span>`;
      }
      const neighbors = new Set([activeKey]);
      edgeEls.forEach((el) => {
        const s = el.dataset.kgSrc;
        const t = el.dataset.kgTgt;
        if (s === activeKey || t === activeKey) {
          neighbors.add(s);
          neighbors.add(t);
          el.classList.add("is-highlighted");
          el.classList.remove("is-dimmed");
        } else {
          el.classList.add("is-dimmed");
          el.classList.remove("is-highlighted");
        }
      });
      nodeEls.forEach((el) => {
        if (neighbors.has(el.dataset.kgKey)) {
          el.classList.add("is-highlighted");
          el.classList.remove("is-dimmed");
        } else {
          el.classList.add("is-dimmed");
          el.classList.remove("is-highlighted");
        }
      });
    };

    const nodeCoords = new Map();
    nodeEls.forEach((el) => {
      nodeCoords.set(el.dataset.kgKey, {
        x: Number(el.dataset.kgX || 0),
        y: Number(el.dataset.kgY || 0),
        dx: 0,
        dy: 0
      });
    });

    const updateEdgesForNode = (movedKey) => {
      edgeEls.forEach((edgeEl) => {
        if (edgeEl.dataset.kgSrc !== movedKey && edgeEl.dataset.kgTgt !== movedKey) return;
        const a = nodeCoords.get(edgeEl.dataset.kgSrc);
        const b = nodeCoords.get(edgeEl.dataset.kgTgt);
        if (!a || !b) return;
        const ax = a.x + a.dx;
        const ay = a.y + a.dy;
        const bx = b.x + b.dx;
        const by = b.y + b.dy;
        const d = `M ${ax.toFixed(1)} ${ay.toFixed(1)} L ${bx.toFixed(1)} ${by.toFixed(1)}`;
        edgeEl.querySelectorAll("path").forEach((p) => p.setAttribute("d", d));
        const lbl = edgeEl.querySelector(".kg-edge-lbl");
        if (lbl) {
          lbl.setAttribute("x", ((ax + bx) / 2).toFixed(1));
          lbl.setAttribute("y", ((ay + by) / 2 - 5).toFixed(1));
        }
      });
    };

    nodeEls.forEach((el) => {
      const key = el.dataset.kgKey;
      el.addEventListener("mouseenter", () => setHighlight(key, el));
      el.addEventListener("mouseleave", () => setHighlight(null, null));

      let dragging = false;
      let moved = false;
      let startPt = null;
      let startDx = 0;
      let startDy = 0;

      el.addEventListener("pointerdown", (ev) => {
        if (ev.button !== 0) return;
        dragging = true;
        moved = false;
        startPt = getSvgPoint(ev);
        const rec = nodeCoords.get(key) || { x: 0, y: 0, dx: 0, dy: 0 };
        startDx = rec.dx;
        startDy = rec.dy;
        el.setPointerCapture?.(ev.pointerId);
        ev.stopPropagation();
        ev.preventDefault();
      });

      el.addEventListener("pointermove", (ev) => {
        if (!dragging || !startPt) return;
        const cur = getSvgPoint(ev);
        const ddx = (cur.x - startPt.x) / (patternUiState.zoom || 1);
        const ddy = (cur.y - startPt.y) / (patternUiState.zoom || 1);
        if (Math.hypot(ddx, ddy) > 4) moved = true;
        const rec = nodeCoords.get(key);
        if (!rec) return;
        rec.dx = startDx + ddx;
        rec.dy = startDy + ddy;
        el.setAttribute("transform", `translate(${rec.dx.toFixed(1)}, ${rec.dy.toFixed(1)})`);
        updateEdgesForNode(key);
      });

      const endDrag = () => {
        if (!dragging) return;
        dragging = false;
        if (moved) {
          el.dataset.kgJustDragged = "1";
          setTimeout(() => { delete el.dataset.kgJustDragged; }, 80);
        }
      };
      el.addEventListener("pointerup", endDrag);
      el.addEventListener("pointercancel", endDrag);
    });
  }

  function renderPatternsView(ctx, callbacks) {
    const host = document.getElementById("patternsViewHost");
    if (!host) return;
    const state = ctx.state || {};
    const Engine = root.VentureEngine;
    const ds = ctx.decisionState || {};
    const pat = ds.patternSummary || (() => {
      // Client-side lightweight computation from state if backend summary isn't hydrated yet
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
      const entNodes = (resGraph?.units || []).filter((u) => u.unitType === "entity").slice(0, 12).map((u) => ({
        nodeKey: `entity:${u.id}`,
        type: "entity",
        id: u.id,
        label: u.name,
        status: u.status || "Active",
        roleGroup: u.roleGroup,
        roleOrCategory: u.roleOrCategory,
        resourceDomain: u.resourceDomain,
        reuseTier: u.reuseTier,
        equivalenceClassIds: (u.equivalenceClasses || []).map((ec) => ec.id),
        capabilityCategories: [...(u.capabilities || []).map((c) => c.category), ...(u.needs || []).map((n) => n.category)],
        stages: [...new Set((u.associatedIdeas || []).flatMap((ai) => (ai.stages || []).map((s) => s.stage)))],
        passesConstraints: true
      }));
      const resNodes = (resGraph?.units || []).filter((u) => u.unitType === "resource" && (u.isStandalone || u.ideaCount >= 2)).slice(0, 8).map((u) => ({
        nodeKey: `resource:${u.id}`,
        type: "resource",
        id: u.id,
        label: u.name,
        status: u.status || "Standalone",
        roleGroup: u.roleGroup,
        roleOrCategory: u.roleOrCategory,
        resourceDomain: u.resourceDomain,
        reuseTier: u.reuseTier,
        equivalenceClassIds: (u.equivalenceClasses || []).map((ec) => ec.id),
        passesConstraints: true
      }));
      const nodes = [
        ...cands.map((c) => ({ nodeKey: `idea:${c.id}`, type: "idea", id: c.id, label: c.name, status: c.oppStatus || (c.reviewStatus === "dismissed" ? "killed" : "exploring"), passesConstraints: true })),
        ...thoughts.filter((t) => t.status !== "archived").map((t) => ({ nodeKey: `thought:${t.id}`, type: "thought", id: t.id, label: t.title, status: t.status, passesConstraints: true })),
        ...entNodes,
        ...resNodes
      ];
      const edges = links.map((l) => ({ id: l.id, sourceKey: `${l.sourceType}:${l.sourceId}`, targetKey: `${l.targetType}:${l.targetId}`, relation: l.relation, note: l.note, strength: l.strength }));
      (resGraph?.units || []).forEach((u) => {
        (u.associatedIdeas || []).forEach((ai) => {
          edges.push({
            id: `res-edge-${u.unitKey}-${ai.ideaId}`,
            sourceKey: u.unitKey,
            targetKey: `idea:${ai.ideaId}`,
            relation: ai.repeatCount >= 2 ? "repeats_in_stage" : (u.roleGroup === "demand" ? "needs_from" : "provides_to"),
            note: ai.repeatCount >= 2 ? `${ai.repeatCount} stages` : u.roleOrCategory,
            strength: Math.min(5, 2 + ai.repeatCount)
          });
        });
      });
      return { recurringThemes, convergenceSweetSpots, sharedLeverage, blindSpotPatterns: [...catMap.values()], resourceIntelligence: resGraph, graph: { nodes, edges } };
    })();

    const links = state.ideaLinks || [];
    const totalGraphNodes = pat.graph?.nodes?.length || 0;
    const totalGraphEdges = pat.graph?.edges?.length || 0;
    const graphPreview = _filterConstellationGraph(pat.graph);
    const extraTitles = pat.ideaTitles || {};
    const formatRefLink = (type, id) => {
      const lbl = _resolveItemTitle(ctx, type, id, extraTitles);
      const attr = type === "thought"
        ? `data-pat-open-thought="${_esc(ctx, id)}"`
        : `data-pat-open-idea="${_esc(ctx, id)}"`;
      const prefix = type === "thought" ? `${_ico("bolt", 12)} ` : `${_ico("lightbulb", 12)} `;
      return `<button type="button" class="btn btn-sm btn-ghost pat-ref-chip" ${attr}>${prefix}${_esc(ctx, lbl)}</button>`;
    };

    host.innerHTML = `
      <div class="section-head section-head-compact">
        <div>
          <h1 id="patternsHeading">Patterns &amp; Knowledge Graph</h1>
          <p class="panel-sub">Spot recurring themes across thoughts &amp; ideas, find Interest × Edge × Market sweet spots, and cross-link compounding wedges.</p>
        </div>
        <div class="head-actions">
          <button type="button" class="btn btn-sm btn-ghost" id="patSyncGemmaBtn">${_ico("refresh", 13)} Import Gemma Synergies</button>
          <button type="button" class="btn btn-sm btn-ghost" id="patNewLinkBtn">+ Cross-Link</button>
          <button type="button" class="btn btn-sm btn-ai" id="patAskGeminiBtn" title="1-click enqueue into Research Queue">${_ico("sparkle", 14)} Analyze Patterns with Gemini</button>
          <button type="button" class="btn btn-sm btn-ghost" id="patInspectPromptBtn" title="Inspect or copy prompt manually">${_ico("eye", 14)} Prompt</button>
        </div>
      </div>

      <section class="panel mt-12">
        <div class="panel-head">
          <div>
            <h2>Constellation Graph</h2>
            <p class="panel-sub">Explore idea &amp; thought clusters or project them onto Feasibility Quadrants. Scroll to zoom, drag background to pan, drag nodes to rearrange, click to open.</p>
          </div>
          <div class="chip-grid">
            ${totalGraphNodes > 14 ? `<button type="button" class="btn btn-sm ${patternUiState.constellationShowAll ? "btn-primary" : "btn-ghost"} mono" id="patConstellationToggleBtn">${patternUiState.constellationShowAll ? `All (${totalGraphNodes})` : `Linked &amp; Top (${graphPreview.nodes.length}/${totalGraphNodes})`}</button>` : ""}
            <span class="mono-tag tag-cyan">${totalGraphNodes} Nodes</span>
            <span class="mono-tag tag-emerald">${totalGraphEdges} Cross-Links</span>
          </div>
        </div>

        <div class="kg-bar-top" role="toolbar" aria-label="Constellation multi-dimensional controls">
          <div class="kg-ctrl-group">
            <button type="button" class="btn btn-sm ${patternUiState.layoutMode === "cluster" ? "btn-primary" : "btn-ghost"} mono" id="kgModeClusterBtn" title="Force-directed clusters">${_ico("sparkle", 13)} Clusters</button>
            <button type="button" class="btn btn-sm ${patternUiState.layoutMode === "quadrants" ? "btn-primary" : "btn-ghost"} mono" id="kgModeQuadBtn" title="4-quadrant feasibility coordinate map">${_ico("target", 13)} Quadrants</button>
          </div>

          ${patternUiState.layoutMode === "quadrants" ? `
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
          ` : `
            <div class="kg-ctrl-group">
              <label class="kg-ctrl-select"><span>Cluster By</span>
                <select id="kgClusterBySelect" aria-label="Cluster nodes by dimension">
                  <option value="connectedness" ${patternUiState.clusterBy === "connectedness" ? "selected" : ""}>Connectedness</option>
                  <option value="theme" ${patternUiState.clusterBy === "theme" ? "selected" : ""}>Theme (#tags)</option>
                  <option value="thought" ${patternUiState.clusterBy === "thought" ? "selected" : ""}>Thought (sparks)</option>
                  <option value="track" ${patternUiState.clusterBy === "track" ? "selected" : ""}>Track</option>
                  <option value="feasibility" ${patternUiState.clusterBy === "feasibility" ? "selected" : ""}>Feasibility</option>
                  <option value="resource_role" ${patternUiState.clusterBy === "resource_role" ? "selected" : ""}>Resource Role Group</option>
                  <option value="equivalence_class" ${patternUiState.clusterBy === "equivalence_class" ? "selected" : ""}>Equivalence Swap Pool</option>
                  <option value="capability_need" ${patternUiState.clusterBy === "capability_need" ? "selected" : ""}>Capability &amp; Need</option>
                  <option value="idea_stage" ${patternUiState.clusterBy === "idea_stage" ? "selected" : ""}>Idea Stage</option>
                  <option value="reuse_tier" ${patternUiState.clusterBy === "reuse_tier" ? "selected" : ""}>Reuse Tier</option>
                </select>
              </label>
            </div>
          `}

          <div class="kg-ctrl-group">
            <input type="search" id="kgSearchInput" class="kg-hud-search" placeholder="Find node…" aria-label="Highlight node in graph" />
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

        <div class="kg-canvas-stage">
          ${_renderConstellationSvg(ctx, pat.graph, pat)}

          <details class="kg-legend-chip" id="kgLegendDrawer"${patternUiState.legendOpen ? " open" : ""}>
            <summary class="mono" aria-label="Toggle graph legend">
              <span class="kg-leg-item"><svg width="10" height="10" viewBox="0 0 12 12"><circle cx="6" cy="6" r="4.5" fill="var(--cyan)" /></svg>Idea</span>
              <span class="kg-leg-item"><svg width="10" height="10" viewBox="0 0 12 12"><polygon points="6,1 11,6 6,11 1,6" fill="var(--amber)" /></svg>Thought</span>
              <span class="kg-leg-item"><svg width="10" height="10" viewBox="0 0 12 12"><polygon points="6,1 7.6,4.4 11,6 7.6,7.6 6,11 4.4,7.6 1,6 4.4,4.4" fill="var(--emerald)" /></svg>Theme</span>
              <span class="kg-leg-item"><svg width="10" height="10" viewBox="0 0 12 12"><polygon points="6,1 10.5,3.5 10.5,8.5 6,11 1.5,8.5 1.5,3.5" fill="var(--violet)" /></svg>Participant</span>
              <span class="kg-leg-item"><svg width="10" height="10" viewBox="0 0 12 12"><rect x="2" y="2" width="8" height="8" rx="2" fill="var(--cyan)" /></svg>Asset</span>
              <span class="mono-tag">Legend</span>
            </summary>
            ${_renderConstellationLegendHtml()}
          </details>

          <div class="kg-hud-inspector" id="kgInspectorBar">
            <span class="mono-dim">Hover a node to inspect feasibility &amp; metrics</span>
          </div>

          <div class="kg-hud-zoom" aria-label="Zoom controls">
            <button type="button" class="btn btn-sm btn-ghost mono" id="kgZoomOutBtn" title="Zoom out">−</button>
            <span class="mono-dim kg-zoom-readout" id="kgZoomLabel">${Math.round(patternUiState.zoom * 100)}%</span>
            <button type="button" class="btn btn-sm btn-ghost mono" id="kgZoomInBtn" title="Zoom in">+</button>
            <button type="button" class="btn btn-sm btn-ghost mono" id="kgZoomResetBtn" title="Reset zoom & pan (or double-click canvas)" aria-label="Reset zoom">${_ico("refresh", 13)}</button>
          </div>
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
        const ri = pat.resourceIntelligence || ctx.resourceGraph || null;
        const clustersByCat = ri?.clustersByCategory || {};
        const activeCat = patternUiState.resourceClusterCat || "role_group";
        const buckets = clustersByCat[activeCat] || [];
        const unitMap = new Map(((ri?.units || []).map((u) => [u.unitKey, u])));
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
            <span class="mono-tag tag-cyan">${(ri?.units || []).length} Units</span>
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
    document.getElementById("kgModeClusterBtn")?.addEventListener("click", () => {
      if (patternUiState.layoutMode === "cluster") return;
      patternUiState.layoutMode = "cluster";
      patternUiState.zoom = 1;
      patternUiState.panX = 0;
      patternUiState.panY = 0;
      renderPatternsView(ctx, callbacks);
    });
    document.getElementById("kgModeQuadBtn")?.addEventListener("click", () => {
      if (patternUiState.layoutMode === "quadrants") return;
      patternUiState.layoutMode = "quadrants";
      patternUiState.zoom = 1;
      patternUiState.panX = 0;
      patternUiState.panY = 0;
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

    _bindConstellationInteractions(host, ctx, callbacks);

    host.querySelectorAll("[data-kg-type='idea'], [data-pat-open-idea]").forEach((el) => {
      el.addEventListener("click", () => {
        if (el.dataset.kgJustDragged) return;
        const oid = el.dataset.kgId || el.dataset.patOpenIdea;
        if (oid) _openOppDrawer(ctx, oid, callbacks);
      });
    });
    host.querySelectorAll("[data-kg-type='thought'], [data-pat-open-thought]").forEach((el) => {
      el.addEventListener("click", () => {
        if (el.dataset.kgJustDragged) return;
        root.VentureAppHooks?.().switchTab("thoughts");
      });
    });
    host.querySelectorAll("[data-kg-type='entity'], [data-kg-type='resource']").forEach((el) => {
      el.addEventListener("click", () => {
        if (el.dataset.kgJustDragged) return;
        const tp = el.dataset.kgType;
        const id = el.dataset.kgId;
        if (tp && id && typeof window !== "undefined") {
          window.location.hash = `#/resources/${tp}/${encodeURIComponent(id)}`;
        }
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
      { type: "cmd", id: "cmd-wiki", title: "Open In-App Documentation Wiki", snippet: "Browse the complete 12-chapter Reference Manual, API, 20 MCP tools & playbooks.", badge: "Wiki", run: () => root.VentureAppHooks?.().switchTab("wiki") },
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
    openGlobalSearchModal,
    openIdeaLinkModal,
    openCompiledPromptModal
  };
});
