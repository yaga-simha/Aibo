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
    selectedIds: new Set()
  };

  const searchUiState = {
    query: "",
    typeFilter: "all",
    activeIndex: 0,
    lastResults: []
  };

  const patternUiState = {
    constellationShowAll: false
  };

  const REL_COLORS = {
    synergy: "var(--cyan)",
    builds_on: "var(--emerald)",
    variant_of: "var(--violet)",
    prerequisite: "var(--amber)",
    shared_buyer: "var(--cyan)",
    shared_tech: "var(--emerald)",
    conflicts_with: "var(--crimson)",
    inspired_by: "var(--amber)"
  };

  function _esc(ctx, txt) {
    if (ctx && typeof ctx.escapeHtml === "function") return ctx.escapeHtml(txt);
    return String(txt ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;");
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
      if (status) status.textContent = `Ready · Schema v${data.schemaVersion || "1.1"} — Copy into Gemini, then click PASTE GEMINI RESPONSE.`;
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
          if (status) status.textContent = "Prompt text selected for copy.";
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
          <button type="button" class="btn btn-sm btn-primary" id="thSynthesizeBtn" title="1-click enqueue into Research Queue">✦ Synthesize ${selectedCnt ? `${selectedCnt} Selected ` : ""}with Gemini</button>
          <button type="button" class="btn btn-sm btn-ghost" id="thInspectPromptBtn" title="Inspect or copy prompt manually">👁 Prompt</button>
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
              <option value="5">⚡ 5/5</option>
              <option value="4" selected>⚡ 4/5</option>
              <option value="3">⚡ 3/5</option>
              <option value="2">⚡ 2/5</option>
              <option value="1">⚡ 1/5</option>
            </select>
            <button type="submit" class="btn btn-sm btn-primary">+ Save Thought</button>
          </div>
          <div class="thought-composer-sub">
            <textarea id="thBodyInput" rows="2" placeholder="Details, why it matters, quote, or link context (optional)…"></textarea>
            <div class="thought-composer-meta">
              <input type="text" id="thTagsInput" placeholder="Tags (comma-separated, e.g., ai, compliance, healthcare)" aria-label="Thought tags" />
              <select id="thLinkIdeaSelect" aria-label="Optional linked idea">
                <option value="">Link to existing Idea (optional)</option>
                ${cands.map((c) => `<option value="${_esc(ctx, c.id)}">${_esc(ctx, c.name)}</option>`).join("")}
              </select>
            </div>
          </div>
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
          ${["spark", "observation", "market_note", "interest", "question", "gemini_snippet"].map((k) => `<option value="${k}" ${thoughtUiState.kindFilter === k ? "selected" : ""}>${k}</option>`).join("")}
        </select>
      </div>

      <div class="thought-grid mt-12">
        ${filtered.length ? filtered.map((th) => {
          const isSel = thoughtUiState.selectedIds.has(th.id);
          const linksForTh = allLinks.filter((l) => (l.sourceType === "thought" && l.sourceId === th.id) || (l.targetType === "thought" && l.targetId === th.id));
          const linkedIdeaIds = Array.from(new Set([...(th.linkedIdeaIds || []), ...(th.promotedIdeaId ? [th.promotedIdeaId] : [])]));
          const stTone = th.status === "promoted" ? "tag-emerald" : th.status === "incubating" ? "tag-cyan" : th.status === "archived" ? "" : "tag-amber";
          return `
            <article class="panel thought-card ${isSel ? "is-selected" : ""}">
              <div class="thought-card-top">
                <label class="thought-select-check">
                  <input type="checkbox" data-th-check="${_esc(ctx, th.id)}" ${isSel ? "checked" : ""} />
                  <span class="mono-tag ${stTone}">${_esc(ctx, th.status.toUpperCase())}</span>
                  <span class="mono-tag">${_esc(ctx, th.kind)}</span>
                  <span class="mono-tag tag-cyan">⚡ ${th.energyScore}/5</span>
                </label>
                <div class="head-actions">
                  ${th.status !== "promoted" ? `<button type="button" class="btn btn-sm btn-primary" data-th-promote="${_esc(ctx, th.id)}">↗ Promote</button>` : ""}
                  <button type="button" class="btn btn-sm btn-ghost" data-th-link="${_esc(ctx, th.id)}">🔗 Link</button>
                  <button type="button" class="btn btn-sm btn-ghost" data-th-del="${_esc(ctx, th.id)}" title="Delete thought">✕</button>
                </div>
              </div>
              <h3 class="thought-title">${_esc(ctx, th.title)}</h3>
              ${th.body ? `<p class="thought-body">${_esc(ctx, th.body)}</p>` : ""}
              <div class="chip-grid mt-8">
                ${(th.tags || []).map((tg) => `<span class="mono-tag">#${_esc(ctx, tg)}</span>`).join("")}
                ${linkedIdeaIds.map((iid) => `
                  <button type="button" class="btn btn-sm btn-ghost mono" data-th-open-idea="${_esc(ctx, iid)}">
                    💡 ${_esc(ctx, _resolveItemTitle(ctx, "idea", iid))}
                  </button>`).join("")}
                ${linksForTh.map((lk) => {
                  const otherIsSrc = !(lk.sourceType === "thought" && lk.sourceId === th.id);
                  const oType = otherIsSrc ? lk.sourceType : lk.targetType;
                  const oId = otherIsSrc ? lk.sourceId : lk.targetId;
                  return `<span class="mono-tag tag-cyan">${_esc(ctx, lk.relation)} → ${_esc(ctx, _resolveItemTitle(ctx, oType, oId))}</span>`;
                }).join("")}
              </div>
            </article>
          `;
        }).join("") : `
          <div class="panel"><div class="mono-dim">No thoughts match this filter. Capture a raw thought above!</div></div>
        `}
      </div>
    `;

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

  function _renderConstellationSvg(ctx, graph) {
    const { nodes, edges } = _filterConstellationGraph(graph);
    if (!nodes.length) {
      return `<div class="mono-dim" style="padding:28px;text-align:center">Add thoughts or ideas to see your interlinked Constellation Graph.</div>`;
    }
    const thoughts = nodes.filter((n) => n.type === "thought");
    const ideas = nodes.filter((n) => n.type === "idea");
    const maxCol = Math.max(thoughts.length, ideas.length, 1);
    const W = 860;
    const padTop = 44;
    const padBot = 28;
    const H = Math.max(300, Math.min(540, padTop + padBot + maxCol * 42));
    const plotH = H - padTop - padBot;
    const leftX = 236;
    const rightX = W - 236;

    const pos = new Map();
    const layoutColumn = (list, xPos, side) => {
      const nCount = list.length;
      if (!nCount) return;
      const step = plotH / nCount;
      list.forEach((n, i) => {
        const y = nCount === 1 ? padTop + plotH / 2 : padTop + (i + 0.5) * step;
        pos.set(n.nodeKey, { x: xPos, y, side, n });
      });
    };
    layoutColumn(thoughts, leftX, "left");
    layoutColumn(ideas, rightX, "right");

    let sameColIdx = 0;
    const svgEdges = edges.map((e) => {
      const a = pos.get(e.sourceKey);
      const b = pos.get(e.targetKey);
      if (!a || !b) return "";
      const col = REL_COLORS[e.relation] || "var(--cyan)";
      const tip = `${e.relation}${e.note ? `: ${e.note}` : ""}`;
      const dash = e.relation === "conflicts_with" ? 'stroke-dasharray="5 4"' : "";
      const sw = Math.max(1.4, (e.strength || 3) * 0.65);

      let pathD = "";
      let mx = (a.x + b.x) / 2;
      let my = (a.y + b.y) / 2;
      if (Math.abs(a.x - b.x) > 1) {
        const dx = (b.x - a.x) * 0.44;
        pathD = `M ${a.x.toFixed(1)} ${a.y.toFixed(1)} C ${(a.x + dx).toFixed(1)} ${a.y.toFixed(1)}, ${(b.x - dx).toFixed(1)} ${b.y.toFixed(1)}, ${b.x.toFixed(1)} ${b.y.toFixed(1)}`;
      } else {
        const arcDir = a.side === "left" ? 1 : -1;
        const arcOffset = (62 + (sameColIdx % 3) * 24) * arcDir;
        sameColIdx += 1;
        const ctrlX = a.x + arcOffset;
        pathD = `M ${a.x.toFixed(1)} ${a.y.toFixed(1)} Q ${ctrlX.toFixed(1)} ${my.toFixed(1)}, ${b.x.toFixed(1)} ${b.y.toFixed(1)}`;
        mx = 0.25 * a.x + 0.5 * ctrlX + 0.25 * b.x;
      }

      return `
        <g class="kg-edge">
          <title>${_esc(ctx, tip)}</title>
          <path d="${pathD}" fill="none" stroke="transparent" stroke-width="12" />
          <path d="${pathD}" fill="none" stroke="${col}" stroke-width="${sw}" stroke-opacity="0.72" ${dash} />
          <text x="${mx.toFixed(1)}" y="${(my - 4).toFixed(1)}" text-anchor="middle" class="kg-edge-lbl">${_esc(ctx, e.relation)}</text>
        </g>
      `;
    }).join("");

    const svgNodes = [...pos.values()].map(({ x, y, side, n }) => {
      const isThought = n.type === "thought";
      const isDead = n.status === "killed";
      const fill = isDead ? "var(--crimson)" : isThought ? "var(--amber)" : (n.passesConstraints ? "var(--cyan)" : "var(--muted)");
      const shortLbl = n.label.length > 30 ? `${n.label.slice(0, 28)}…` : n.label;
      const lblX = side === "left" ? x - 16 : x + 18;
      const lblAnchor = side === "left" ? "end" : "start";
      const shape = isThought
        ? `<polygon points="${x},${y - 9} ${x + 9},${y} ${x},${y + 9} ${x - 9},${y}" fill="${fill}" stroke="var(--bg)" stroke-width="2" />`
        : `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${isDead ? 8 : 10.5}" fill="${fill}" fill-opacity="${isDead ? 0.55 : 0.92}" stroke="var(--bg)" stroke-width="2" />`;
      return `
        <g class="kg-node" data-kg-type="${_esc(ctx, n.type)}" data-kg-id="${_esc(ctx, n.id)}">
          <title>${_esc(ctx, n.label)} (${_esc(ctx, n.status)})</title>
          ${shape}
          <text x="${lblX.toFixed(1)}" y="${(y + 3.5).toFixed(1)}" text-anchor="${lblAnchor}" class="kg-node-lbl">${_esc(ctx, shortLbl)}</text>
        </g>
      `;
    }).join("");

    const headersSvg = `
      <text x="${leftX}" y="22" text-anchor="middle" class="matrix-axis-hint">THOUGHTS (${thoughts.length})</text>
      <text x="${rightX}" y="22" text-anchor="middle" class="matrix-axis-hint">IDEAS (${ideas.length})</text>
      <line x1="${W / 2}" y1="${padTop - 10}" x2="${W / 2}" y2="${H - padBot + 8}" stroke="var(--border)" stroke-dasharray="3 4" opacity="0.45" />
    `;

    return `
      <svg class="kg-svg" viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Cross-Linked Ideas and Thoughts Constellation">
        ${headersSvg}
        ${svgEdges}
        ${svgNodes}
      </svg>
    `;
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

      const nodes = [
        ...cands.map((c) => ({ nodeKey: `idea:${c.id}`, type: "idea", id: c.id, label: c.name, status: c.oppStatus || (c.reviewStatus === "dismissed" ? "killed" : "exploring"), passesConstraints: true })),
        ...thoughts.filter((t) => t.status !== "archived").map((t) => ({ nodeKey: `thought:${t.id}`, type: "thought", id: t.id, label: t.title, status: t.status, passesConstraints: true }))
      ];
      const edges = links.map((l) => ({ id: l.id, sourceKey: `${l.sourceType}:${l.sourceId}`, targetKey: `${l.targetType}:${l.targetId}`, relation: l.relation, note: l.note, strength: l.strength }));
      return { recurringThemes, convergenceSweetSpots, sharedLeverage, blindSpotPatterns: [...catMap.values()], graph: { nodes, edges } };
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
      const prefix = type === "thought" ? "⚡ " : "💡 ";
      return `<button type="button" class="btn btn-sm btn-ghost" style="padding:2px 7px;font-size:11px;text-align:left" ${attr}>${prefix}${_esc(ctx, lbl)}</button>`;
    };

    host.innerHTML = `
      <div class="section-head section-head-compact">
        <div>
          <h1 id="patternsHeading">Patterns &amp; Knowledge Graph</h1>
          <p class="panel-sub">Spot recurring themes across thoughts &amp; ideas, find Interest × Edge × Market sweet spots, and cross-link compounding wedges.</p>
        </div>
        <div class="head-actions">
          <button type="button" class="btn btn-sm btn-ghost" id="patSyncGemmaBtn">↻ Import Gemma Synergies</button>
          <button type="button" class="btn btn-sm btn-ghost" id="patNewLinkBtn">+ Cross-Link</button>
          <button type="button" class="btn btn-sm btn-primary" id="patAskGeminiBtn" title="1-click enqueue into Research Queue">✦ Analyze Patterns with Gemini</button>
          <button type="button" class="btn btn-sm btn-ghost" id="patInspectPromptBtn" title="Inspect or copy prompt manually">👁 Prompt</button>
        </div>
      </div>

      <section class="panel mt-12">
        <div class="panel-head">
          <div>
            <h2>Constellation Graph</h2>
            <p class="panel-sub">Circles = Ideas · Diamonds = Thoughts · Red = Killed/Conflict · Click any node to open it.</p>
          </div>
          <div class="chip-grid">
            ${totalGraphNodes > 14 ? `<button type="button" class="btn btn-sm ${patternUiState.constellationShowAll ? "btn-primary" : "btn-ghost"} mono" id="patConstellationToggleBtn">${patternUiState.constellationShowAll ? `ALL (${totalGraphNodes})` : `LINKED & TOP (${graphPreview.nodes.length}/${totalGraphNodes})`}</button>` : ""}
            <span class="mono-tag tag-cyan">${totalGraphNodes} NODES</span>
            <span class="mono-tag tag-emerald">${totalGraphEdges} CROSS-LINKS</span>
          </div>
        </div>
        ${_renderConstellationSvg(ctx, pat.graph)}
      </section>

      <div class="patterns-4-grid mt-16">
        <section class="panel">
          <h3>Sweet-Spot Convergence (Interest × Edge × Pull)</h3>
          <div class="mt-8" style="display:flex;flex-direction:column;gap:8px">
            ${(pat.convergenceSweetSpots || []).slice(0, 6).map((s, idx) => `
              <button type="button" class="kv-box pat-row-btn" data-pat-open-idea="${_esc(ctx, s.id)}">
                <div class="chip-grid">
                  <span class="mono-tag tag-cyan">#${idx + 1} SCORE ${s.convergenceScore}</span>
                  <span class="mono-tag ${s.passesConstraints ? "tag-emerald" : "tag-crimson"}">${s.passesConstraints ? "FITS LIMITS" : "OVER LIMIT"}</span>
                  ${(s.antiGoalWarnings || []).length ? `<span class="mono-tag tag-amber">⚠ ANTI-GOAL</span>` : ""}
                </div>
                <strong>${_esc(ctx, s.title)}</strong>
                <div class="mono-dim" style="font-size:11px">Pull ${s.market_pull} · Edge ${s.personal_edge} · Interest Fit ${s.interest_fit}%</div>
              </button>
            `).join("") || `<div class="mono-dim">Add active opportunities to rank convergence.</div>`}
          </div>
        </section>

        <section class="panel">
          <h3>Recurring Themes Across Thoughts &amp; Ideas</h3>
          <div class="mt-8" style="display:flex;flex-direction:column;gap:8px">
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
        </section>

        <section class="panel">
          <h3>Shared Leverage &amp; Reusable Assets</h3>
          <div class="mt-8" style="display:flex;flex-direction:column;gap:8px">
            ${(pat.sharedLeverage || []).map((lv) => `
              <div class="kv-box">
                <span class="kv-k">${_esc(ctx, String(lv.type || "").toUpperCase())} · REUSED BY ${lv.count} IDEAS</span>
                <strong>${_esc(ctx, lv.label)}</strong>
              </div>
            `).join("") || `<div class="mono-dim">Populate skills, interests &amp; itemized resources to spot shared leverage.</div>`}
          </div>
        </section>

        <section class="panel">
          <h3>Blind Spots &amp; Bottleneck Patterns</h3>
          <div class="mt-8" style="display:flex;flex-direction:column;gap:8px">
            ${(pat.blindSpotPatterns || []).map((bs) => {
              const bsLinks = (bs.ideaIds || []).map((oid) => formatRefLink("idea", oid)).join("");
              return `
              <div class="kv-box">
                <span class="kv-k" style="color:var(--crimson)">${_esc(ctx, String(bs.category || "").toUpperCase())} · ${bs.gapCount} HIGH-RISK GAPS (${bs.contradictions} CONFLICTS)</span>
                <div class="task-sub">Affects ${(bs.ideaIds || []).length} idea(s):</div>
                ${bsLinks ? `<div class="chip-grid mt-8">${bsLinks}</div>` : ""}
              </div>`;
            }).join("") || `<div class="mono-dim">No repeated high-risk blind spots detected yet.</div>`}
          </div>
        </section>
      </div>

      <section class="panel mt-16">
        <div class="panel-head">
          <div>
            <h2>Cross-Reference Links Ledger (${links.length})</h2>
            <p class="panel-sub">Explicit relationships connecting ideas and thoughts.</p>
          </div>
        </div>
        <div class="mt-8" style="display:flex;flex-direction:column;gap:8px">
          ${links.length ? links.map((lk) => `
            <div class="kv-box link-ledger-row">
              <div>
                <div class="chip-grid">
                  <span class="mono-tag tag-cyan">${_esc(ctx, lk.relation)}</span>
                  <span class="mono-tag">STRENGTH ${lk.strength}/5</span>
                  <span class="mono-tag">${_esc(ctx, lk.origin)}</span>
                </div>
                <div class="mt-8">
                  <strong>${_esc(ctx, _resolveItemTitle(ctx, lk.sourceType, lk.sourceId))}</strong>
                  <span class="mono-dim"> → </span>
                  <strong>${_esc(ctx, _resolveItemTitle(ctx, lk.targetType, lk.targetId))}</strong>
                </div>
                ${lk.note ? `<div class="mono-dim" style="font-size:11.5px;margin-top:4px">${_esc(ctx, lk.note)}</div>` : ""}
              </div>
              <button type="button" class="btn btn-sm btn-ghost" data-lk-del="${_esc(ctx, lk.id)}" title="Delete cross-link">✕</button>
            </div>
          `).join("") : `<div class="mono-dim">No cross-links yet. Click <strong>+ Cross-Link</strong> above.</div>`}
        </div>
      </section>
    `;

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
    document.getElementById("patSyncGemmaBtn")?.addEventListener("click", async () => {
      const res = await fetch("/api/links/sync-gemma", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
      const out = await res.json();
      if (ctx.onStatusNotice) {
        ctx.onStatusNotice(`IMPORTED ${out.importedCount ?? 0} GEMMA SYNERGIES`, "ok");
      }
      root.VentureToast?.(`Imported ${out.importedCount ?? 0} Gemma synergies.`, "ok");
      if (callbacks?.onReloadDecisionState) await callbacks.onReloadDecisionState();
    });

    host.querySelectorAll("[data-kg-type='idea'], [data-pat-open-idea]").forEach((el) => {
      el.addEventListener("click", () => {
        const oid = el.dataset.kgId || el.dataset.patOpenIdea;
        if (oid) _openOppDrawer(ctx, oid, callbacks);
      });
    });
    host.querySelectorAll("[data-kg-type='thought'], [data-pat-open-thought]").forEach((el) => {
      el.addEventListener("click", () => root.VentureAppHooks?.().switchTab("thoughts"));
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
      ...(state.candidates || []).map((c) => ({ key: `idea:${c.id}`, label: `💡 Idea: ${c.name}` })),
      ...(state.thoughts || []).map((t) => ({ key: `thought:${t.id}`, label: `⚡ Thought: ${t.title}` }))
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
        out.push({ type: tp, id: c.id, title: c.name, snippet: c.whatItIs || c.buyer, badge: dead ? "KILLED" : (c.track || "Idea"), opportunityId: c.id });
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
      hooks?.switchTab("resources");
      return;
    }
    if (item.type === "entity") {
      hooks?.switchTab("ecosystem");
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
      { type: "cmd", id: "cmd-queue", title: "Open Research Queue & Auto-Pilot", snippet: "Manage Gemini App outbox jobs, Antigravity MCP lane, alerts & Auto-Pilot.", badge: "QUEUE", run: () => root.VentureAppHooks?.().switchTab("queue") },
      { type: "cmd", id: "cmd-gemini-batch", title: "Copy Gemini Mac App Batch Prompt", snippet: "Copy instructions for Gemini Mac App to process outbox/pending/ into inbox/.", badge: "GEMINI APP", run: async () => {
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
      { type: "cmd", id: "cmd-thought", title: "Capture a Quick Thought", snippet: "Jump to Thought Inbox to jot down a spark or observation.", badge: "ACTION", run: () => root.VentureAppHooks?.().switchTab("thoughts") },
      { type: "cmd", id: "cmd-patterns", title: "View Patterns & Cross-Link Graph", snippet: "See converging themes, Interest × Edge sweet spots, and links.", badge: "VIEW", run: () => root.VentureAppHooks?.().switchTab("patterns") },
      { type: "cmd", id: "cmd-sg", title: "Edit Ground Realities, Interests & Anti-Goals", snippet: "Configure your budget, hours, skills, passions & dealbreakers.", badge: "LIMITS", run: () => root.VentureDecisionUI?.openSelfGraphModal(ctx, callbacks) },
      { type: "cmd", id: "cmd-ingest", title: "Paste Gemini Research JSON", snippet: "Extract, check contradictions, and commit structured Gemini output.", badge: "GEMINI", run: () => root.VentureDecisionUI?.openGeminiIngestModal(ctx, "", callbacks) }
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
            <span class="mono-tag ${it.type === "graveyard" ? "tag-crimson" : it.type === "thought" ? "tag-amber" : it.type === "idea" ? "tag-emerald" : "tag-cyan"}">${_esc(ctx, it.type.toUpperCase())}</span>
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
