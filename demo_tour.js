(function (root, factory) {
  const api = factory(root);
  if (root && typeof root === "object") root.VentureDemoTour = api;
  if (typeof window !== "undefined") window.VentureDemoTour = api;
  if (typeof module === "object" && module.exports) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function (root) {
  "use strict";

  const HIDE_WELCOME_KEY = "aibo_hide_welcome_strip";
  const TOUR_DIALOG_IDS = [
    "opportunityDrawerDialog",
    "geminiPromptDialog",
    "geminiIngestDialog",
    "helpGlossaryDialog",
    "globalSearchDialog",
    "selfGraphDialog",
    "gemmaCorrelationDialog"
  ];

  const TRACKS = {
    full: {
      id: "full",
      label: "Full Brain-to-Business Tour",
      badge: "RECOMMENDED · 9 STEPS",
      desc: "Complete walkthrough: Thoughts → Ground Realities & Anti-Goals → 6D Axes & #1 Move → Patterns → ⌘K Search → Kill Tree → Gemini Prompt & Contradiction Preview → Graveyard.",
      steps: ["thoughts", "limits", "overview", "patterns", "search", "kill_tree", "gemini_prompt", "gemini_ingest", "graveyard_finish"]
    },
    brain_dump: {
      id: "brain_dump",
      label: "Overwhelmed Brain Dump → Clarity",
      badge: "FAST CLARITY · 4 STEPS",
      desc: "Turn messy sparks into linked concepts, uncover recurring themes across ideas, search instantly with ⌘K, and compare winners on 6D Parallel Axes.",
      steps: ["thoughts", "patterns", "search", "overview"]
    },
    validate_idea: {
      id: "validate_idea",
      label: "Stress-Test 1 Flagship Idea",
      badge: "RIGOROUS · 4 STEPS",
      desc: "Check budget/hours/anti-goals, audit Green/Yellow/Red facts in the Kill Tree, compile a Gemini gap prompt, and preview contradiction detection.",
      steps: ["limits", "kill_tree", "gemini_prompt", "gemini_ingest"]
    },
    portfolio_offline: {
      id: "portfolio_offline",
      label: "Compare Models & Offline Local AI",
      badge: "PORTFOLIO + PRIVACY · 4 STEPS",
      desc: "Compare business archetypes on 6D Axes, explore Constellation synergies, review Graveyard lessons, and run offline Ollama Gemma correlation.",
      steps: ["overview", "patterns", "graveyard_finish", "local_gemma"]
    }
  };

  const tourState = {
    active: false,
    minimized: false,
    trackId: "full",
    stepIndex: 0, // 0 = chooser/setup, 1..N = active track steps
    limitsExpandedInDemo: false,
    savedFilterBackup: null,
    hooks: null,
    targetOppId: "opp-soc2-drift",
    busy: false
  };

  function _esc(ctx, text) {
    if (ctx && typeof ctx.escapeHtml === "function") return ctx.escapeHtml(text);
    return String(text ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;");
  }

  function _getHooks(passedHooks) {
    if (passedHooks) tourState.hooks = passedHooks;
    if (tourState.hooks) return tourState.hooks;
    if (typeof window !== "undefined" && typeof window.VentureAppHooks === "function") {
      tourState.hooks = window.VentureAppHooks();
    }
    return tourState.hooks;
  }

  function _isExampleDataset(state) {
    const cands = (state && Array.isArray(state.candidates)) ? state.candidates : [];
    return cands.some((c) => c.id === "opp-soc2-drift") || cands.some((c) => c.id === "opp-ecom-returns");
  }

  function _pickPrimaryOppId(state) {
    const cands = (state && Array.isArray(state.candidates)) ? state.candidates : [];
    const ex = cands.find((c) => c.id === "opp-soc2-drift");
    if (ex) return ex.id;
    const active = cands.find((c) => (c.oppStatus || (c.reviewStatus === "dismissed" ? "killed" : "exploring")) !== "killed");
    return active ? active.id : (cands[0] ? cands[0].id : "");
  }

  function _closeTourDialogs(exceptId = "") {
    if (typeof document === "undefined") return;
    for (const id of TOUR_DIALOG_IDS) {
      if (id === exceptId) continue;
      const dlg = document.getElementById(id);
      if (dlg && dlg.open && typeof dlg.close === "function") {
        dlg.close();
      }
    }
  }

  function _clearSpotlight() {
    if (typeof document === "undefined") return;
    document.querySelectorAll(".demo-spotlight").forEach((el) => el.classList.remove("demo-spotlight"));
  }

  function _spotlight(selectorOrEl) {
    if (typeof document === "undefined") return;
    _clearSpotlight();
    const el = typeof selectorOrEl === "string" ? document.querySelector(selectorOrEl) : selectorOrEl;
    if (!el) return;
    el.classList.add("demo-spotlight");
    try {
      el.scrollIntoView({ behavior: "smooth", block: "nearest" });
    } catch (_) {}
  }

  function _ensureCardEl() {
    if (typeof document === "undefined") return null;
    let card = document.getElementById("demoTourCard");
    if (!card) {
      card = document.createElement("aside");
      card.id = "demoTourCard";
      card.className = "demo-tour-card";
      card.setAttribute("role", "dialog");
      card.setAttribute("aria-label", "Aibo Guided Demo Tour");
      document.body.appendChild(card);
    }
    return card;
  }

  function _dockCardInside(hostEl) {
    const card = _ensureCardEl();
    if (!card || typeof document === "undefined") return;
    const targetParent = hostEl || document.body;
    if (card.parentElement !== targetParent) {
      targetParent.appendChild(card);
    }
    card.style.display = "flex";
  }

  function _removeCard() {
    if (typeof document === "undefined") return;
    const card = document.getElementById("demoTourCard");
    if (card) card.remove();
  }

  function _copyTextWithFeedback(text, btnEl, origLabel) {
    if (!text) return;
    const done = () => {
      if (!btnEl) return;
      btnEl.textContent = "✓ COPIED";
      setTimeout(() => { btnEl.textContent = origLabel; }, 1600);
    };
    if (typeof navigator !== "undefined" && navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done).catch(() => {});
    } else if (typeof document !== "undefined") {
      try {
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        ta.remove();
        done();
      } catch (_) {}
    }
  }

  function _buildSampleGeminiPayload(oppId, state) {
    const cands = (state && Array.isArray(state.candidates)) ? state.candidates : [];
    const target = cands.find((c) => c.id === oppId) || cands[0] || {};
    const targetId = target.id || oppId || "opp-soc2-drift";
    const isExample = targetId === "opp-soc2-drift";
    const secondary = cands.find((c) => c.id !== targetId && (c.oppStatus || "exploring") !== "killed");

    const payload = {
      schema_version: "1.1",
      target_opportunity_id: targetId,
      opportunity_updates: {
        kill_criteria_additions: isExample
          ? ["Incumbent compliance suites offer continuous drift alerts free in starter plans"]
          : ["Buyers refuse standalone monthly pricing after live pilot demo"],
        required_weekly_hours: 14
      },
      evidence_atoms: [
        {
          id: `ev-${targetId}-demo-contradict`,
          claim: isExample
            ? "Incumbent compliance suites bundle basic drift alerting at $199/mo add-on, challenging a $650/month standalone price for early Seed teams."
            : "Market benchmark suggests buyers expect workflow automation bundled inside existing suites at lower standalone pricing.",
          category: "pricing",
          confidence: "Verified",
          risk_weight: 5,
          evidence_mode: "desk",
          source_url: "https://example.org/pricing-benchmark-2026",
          stance: "refutes"
        },
        {
          id: `ev-${targetId}-demo-support`,
          claim: isExample
            ? "Engineering leads lose an average of 18 hours before every quarterly readiness audit collecting broken compliance proof."
            : "Target buyers lose multiple billable hours every week repeating manual operational checks.",
          category: "demand",
          confidence: "Verified",
          risk_weight: 4,
          evidence_mode: "desk",
          source_url: "https://example.org/engineering-audit-survey",
          stance: "supports"
        }
      ],
      suggested_links: secondary ? [
        {
          source_type: "idea",
          source_id: targetId,
          target_type: "idea",
          target_id: secondary.id,
          relation: "shared_tech",
          note: "Both reuse the zero-egress PDF + API evidence ingestion parser.",
          strength: 4
        }
      ] : [],
      suggested_validation_bets: [
        {
          linked_claim_index: 0,
          hypothesis: isExample
            ? "Pitch a $350/mo zero-setup drift guard tier to 5 Seed CTOs who paused $15k annual compliance contracts."
            : "Test a lighter $350/mo entry offer with 5 warm prospects this week.",
          success_metric: ">= 2/5 agree to a paid pilot invoice",
          time_box_hours: 3,
          deadline_days: 4,
          budget_usd: 0
        }
      ]
    };

    return [
      "Here is the structured research synthesis based on your constraints, open gaps, and portfolio links:",
      "",
      "```json",
      JSON.stringify(payload, null, 2),
      "```"
    ].join("\n");
  }

  function _restoreSliderDemoStateIfNeeded(hooks) {
    if (!tourState.limitsExpandedInDemo) return;
    tourState.limitsExpandedInDemo = false;
    const snap = tourState.savedFilterBackup;
    tourState.savedFilterBackup = null;
    if (typeof document === "undefined") return;
    const capEl = document.getElementById("cfbCapRange");
    const hrsEl = document.getElementById("cfbHrsRange");
    const payEl = document.getElementById("cfbPayRange");
    const sg = (hooks && hooks.getState && hooks.getState().selfGraph) || {};
    const capVal = snap ? snap.cap : (sg.capitalCeiling ?? 15000);
    const hrsVal = snap ? snap.hrs : (sg.weeklyHoursAvailable ?? 18);
    const payVal = snap ? snap.pay : (sg.paybackHorizonDays ?? 45);
    if (capEl) {
      capEl.value = String(capVal);
      capEl.dispatchEvent(new Event("input", { bubbles: true }));
    }
    if (hrsEl) {
      hrsEl.value = String(hrsVal);
      hrsEl.dispatchEvent(new Event("input", { bubbles: true }));
    }
    if (payEl) {
      payEl.value = String(payVal);
      payEl.dispatchEvent(new Event("input", { bubbles: true }));
    }
  }

  function _toggleDemoSliders(hooks) {
    if (typeof document === "undefined") return;
    const capEl = document.getElementById("cfbCapRange");
    const hrsEl = document.getElementById("cfbHrsRange");
    const payEl = document.getElementById("cfbPayRange");
    if (!capEl || !hrsEl || !payEl) return;

    if (!tourState.limitsExpandedInDemo) {
      tourState.savedFilterBackup = {
        cap: capEl.value,
        hrs: hrsEl.value,
        pay: payEl.value
      };
      tourState.limitsExpandedInDemo = true;
      capEl.value = "25000";
      hrsEl.value = "30";
      payEl.value = "90";
      capEl.dispatchEvent(new Event("input", { bubbles: true }));
      hrsEl.dispatchEvent(new Event("input", { bubbles: true }));
      payEl.dispatchEvent(new Event("input", { bubbles: true }));
    } else {
      _restoreSliderDemoStateIfNeeded(hooks);
    }
    _renderStepCard();
  }

  function _applySampleGeminiReply() {
    if (typeof document === "undefined") return;
    const hooks = _getHooks();
    const ta = document.getElementById("geminiIngestTextarea");
    const prevBtn = document.getElementById("geminiPreviewBtn");
    if (!ta) return;
    const state = hooks?.getState ? hooks.getState() : {};
    ta.value = _buildSampleGeminiPayload(tourState.targetOppId, state);
    if (prevBtn) prevBtn.click();
  }

  function _tryDemoSearch(queryText = "SOC2") {
    if (typeof document === "undefined") return;
    const inp = document.getElementById("globalSearchInput");
    if (!inp) return;
    inp.value = queryText;
    inp.dispatchEvent(new Event("input", { bubbles: true }));
  }

  function _getCurrentTrack() {
    return TRACKS[tourState.trackId] || TRACKS.full;
  }

  function _getCurrentStepKey() {
    if (tourState.stepIndex <= 0) return "chooser";
    const track = _getCurrentTrack();
    return track.steps[tourState.stepIndex - 1] || "overview";
  }

  function _enterStep(idx) {
    const hooks = _getHooks();
    if (!hooks) return;
    const state = hooks.getState ? hooks.getState() : {};
    const DecisionUI = root.VentureDecisionUI;
    const track = _getCurrentTrack();

    const prevKey = _getCurrentStepKey();
    const clampedIdx = idx <= 0 ? 0 : Math.min(track.steps.length, idx);
    const nextKey = clampedIdx === 0 ? "chooser" : (track.steps[clampedIdx - 1] || "overview");

    if (prevKey === "limits" && nextKey !== "limits" && tourState.limitsExpandedInDemo) {
      _restoreSliderDemoStateIfNeeded(hooks);
    }

    tourState.stepIndex = clampedIdx;
    tourState.targetOppId = _pickPrimaryOppId(state) || "opp-soc2-drift";

    if (nextKey === "chooser") {
      _closeTourDialogs();
      _clearSpotlight();
      _dockCardInside(document.body);
      _renderStepCard();
      return;
    }

    if (nextKey === "thoughts") {
      _closeTourDialogs();
      hooks.switchTab("thoughts");
      _spotlight("#thoughtsComposer, #tab-thoughts");
      _dockCardInside(document.body);
      _renderStepCard();
      return;
    }

    if (nextKey === "limits") {
      _closeTourDialogs();
      hooks.switchTab("dashboard");
      _spotlight("#constraintFilterBar");
      _dockCardInside(document.body);
      _renderStepCard();
      return;
    }

    if (nextKey === "overview") {
      _closeTourDialogs();
      hooks.switchTab("dashboard");
      _spotlight("#matrixContainer");
      _dockCardInside(document.body);
      _renderStepCard();
      return;
    }

    if (nextKey === "patterns") {
      _closeTourDialogs();
      hooks.switchTab("patterns");
      _spotlight("#patternsHost, #tab-patterns");
      _dockCardInside(document.body);
      _renderStepCard();
      return;
    }

    if (nextKey === "search") {
      _closeTourDialogs("globalSearchDialog");
      _clearSpotlight();
      if (hooks.openGlobalSearch) hooks.openGlobalSearch();
      const dlg = document.getElementById("globalSearchDialog");
      _dockCardInside(dlg && dlg.open ? dlg : document.body);
      _renderStepCard();
      return;
    }

    if (nextKey === "kill_tree") {
      _closeTourDialogs("opportunityDrawerDialog");
      _clearSpotlight();
      if (DecisionUI && typeof DecisionUI.openOpportunityDrawer === "function" && tourState.targetOppId) {
        DecisionUI.openOpportunityDrawer(hooks.buildUiCtx(), tourState.targetOppId, hooks.getDecisionCallbacks());
      }
      const dlg = document.getElementById("opportunityDrawerDialog");
      _dockCardInside(dlg && dlg.open ? dlg : document.body);
      _renderStepCard();
      return;
    }

    if (nextKey === "gemini_prompt") {
      _closeTourDialogs("geminiPromptDialog");
      _clearSpotlight();
      if (DecisionUI && typeof DecisionUI.openGeminiPromptModal === "function" && tourState.targetOppId) {
        const evList = (state.evidenceLedger || []).filter((e) => (e.opportunityIds || [e.opportunityId]).includes(tourState.targetOppId));
        const focusEv = evList.find((e) => e.confidence === "Unknown" || e.confidence === "Contradicted")
          || evList.find((e) => e.confidence === "Assumed")
          || evList[0];
        DecisionUI.openGeminiPromptModal(
          hooks.buildUiCtx(),
          tourState.targetOppId,
          focusEv ? focusEv.id : "",
          hooks.getDecisionCallbacks()
        );
      }
      const dlg = document.getElementById("geminiPromptDialog");
      _dockCardInside(dlg && dlg.open ? dlg : document.body);
      _renderStepCard();
      return;
    }

    if (nextKey === "gemini_ingest") {
      _closeTourDialogs("geminiIngestDialog");
      _clearSpotlight();
      if (hooks.openGeminiIngest) hooks.openGeminiIngest(tourState.targetOppId);
      const dlg = document.getElementById("geminiIngestDialog");
      _dockCardInside(dlg && dlg.open ? dlg : document.body);
      _renderStepCard();
      return;
    }

    if (nextKey === "graveyard_finish") {
      _closeTourDialogs();
      hooks.switchTab("graveyard");
      _spotlight("#graveyardRoot");
      _dockCardInside(document.body);
      _renderStepCard();
      return;
    }

    if (nextKey === "local_gemma") {
      _closeTourDialogs("gemmaCorrelationDialog");
      _clearSpotlight();
      if (hooks.openGemmaModal) hooks.openGemmaModal();
      const dlg = document.getElementById("gemmaCorrelationDialog");
      _dockCardInside(dlg && dlg.open ? dlg : document.body);
      _renderStepCard();
    }
  }

  function _getStepCopy(stepKey, track, stepPos, hooks) {
    const state = hooks?.getState ? hooks.getState() : {};
    const cands = Array.isArray(state.candidates) ? state.candidates : [];
    const customWorkspace = cands.length > 0 && !_isExampleDataset(state);
    const expanded = tourState.limitsExpandedInDemo;
    const total = track.steps.length;
    const badge = `${track.id.toUpperCase().replaceAll("_", " ")} · ${stepPos} / ${total}`;

    if (stepKey === "chooser") {
      return {
        badge: "DEMO TRACKS · CHOOSE YOUR PATH",
        title: customWorkspace ? "Tour Your Ideas or Try the Example Project" : "Pick the Tour That Fits What You Need",
        body: customWorkspace
          ? "You have custom ideas loaded. Back up and load our 5-thought / 4-idea Example Project for guaranteed step-by-step data, or launch any track directly on your own workspace:"
          : "Choose a full end-to-end Brain-to-Business walkthrough or jump straight to a 4-step mini-track for your exact situation:",
        isChooser: true,
        customWorkspace
      };
    }

    const defs = {
      thoughts: {
        badge,
        title: "Dump Raw Sparks First (Thoughts Inbox)",
        body: "Too many half-formed ideas? Capture rough sparks, buyer observations, or questions here with a 1–5 Energy rating. Select a batch to click ✦ Synthesize with Gemini, or promote any single spark straight into Ideas."
      },
      limits: {
        badge,
        title: "Filter Reality: Budget, Hours & Anti-Goals",
        body: "Drag the 3 sliders above to match your real runway. Right now CNC Spindle ($22k, 26h/wk) is dimmed out. Inside ⚙ Limits you can also set Personal Interests (Interest Fit) and Anti-Goal dealbreakers.",
        actions: [
          {
            id: "demoTrySliders",
            label: expanded ? "↺ RESET LIMITS BACK TO $15k / 18h / 45d" : "✨ TRY IT: RAISE LIMITS TO $25k / 30h / 90d",
            primary: true
          },
          { id: "demoOpenLimitsBtn", label: "⚙ OPEN INTERESTS & ANTI-GOALS", primary: false }
        ]
      },
      overview: {
        badge,
        title: "Read 6D Parallel Axes & Your #1 Next Move",
        body: "On the 6D Parallel Axes (default view across all business models), higher solid strands fit your constraints and score strongest. On the right, Aibo ranks the single highest-impact unknown so you always know what to check today."
      },
      patterns: {
        badge,
        title: "Discover Patterns & Interlink Ideas",
        body: "Open Patterns anytime to see how ideas & thoughts connect via the Constellation Graph (shared tech, shared buyer, synergy, conflicts), Interest × Edge × Pull convergence leaders, recurring #themes, and reused assets.",
        actions: [
          { id: "demoOpenPromptPatterns", label: "✦ VIEW GEMINI PORTFOLIO PROMPT", primary: false }
        ]
      },
      search: {
        badge,
        title: "Instant Universal Search (⌘K or /)",
        body: "Never lose a note, market fact, buyer contact, or dead idea lesson. Press ⌘K (or /) from anywhere to search across Thoughts, Ideas, Evidence, Validation Bets, Graveyard, Buyers, and Resources.",
        actions: [
          { id: "demoTrySearchSoc2", label: "✨ TRY IT: SEARCH 'SOC2'", primary: true },
          { id: "demoTrySearchWarehouse", label: "🔎 SEARCH 'WAREHOUSE' (GRAVEYARD)", primary: false }
        ]
      },
      kill_tree: {
        badge,
        title: "Kill Tree: Green / Yellow / Red Facts & Links",
        body: "Inside every idea drawer: Kill Criteria define clear walk-away rules, Evidence atoms show Green (Verified w/ source), Yellow (Assumed), or Red (Unknown/Contradicted), and Section 3 shows linked Ideas & originating Thoughts."
      },
      gemini_prompt: {
        badge,
        title: "Context-In Gemini Prompt Compiler",
        body: "Instead of writing long prompts by hand, Aibo bundles your My Limits constraints, Skills, Kill Criteria, open Red/Yellow gaps, and exact JSON schema into 1 copyable prompt—for Gap Research, Spark Synthesis, or Portfolio Patterns."
      },
      gemini_ingest: {
        badge,
        title: "Paste Gemini Reply & Catch Contradictions",
        body: "Paste Gemini's structured reply (or raw call notes) here. Preview extracts evidence claims, validation bets, AND cross-links—while automatically flagging claims that contradict existing beliefs before saving.",
        actions: [
          { id: "demoFillGemini", label: "✨ INSERT SAMPLE REPLY & PREVIEW", primary: true }
        ]
      },
      graveyard_finish: {
        badge,
        title: "Run Offline Bets & Keep a Clean Graveyard",
        body: "Track real customer/vendor bets under Tasks. When a Kill Criterion triggers, archive the idea here with a mandatory kill reason so institutional memory sticks (and remains searchable via ⌘K).",
        actions: [
          { id: "demoFinishKeep", label: "KEEP EXPLORING EXAMPLE", primary: true },
          { id: "demoFinishReset", label: "🧹 CLEAR TO BLANK SLATE", primary: false }
        ]
      },
      local_gemma: {
        badge,
        title: "100% Offline Privacy Mode (Local Gemma)",
        body: "No cloud needed: run local Ollama Gemma models privately on your machine (auto-sized for 16GB+ RAM) to cluster buyer wedges, detect near-duplicates, spot synergies, and sync them into Patterns.",
        actions: [
          { id: "demoFinishKeep", label: "DONE · RETURN TO OVERVIEW", primary: true },
          { id: "demoFinishReset", label: "🧹 CLEAR TO BLANK SLATE", primary: false }
        ]
      }
    };

    return defs[stepKey] || defs.overview;
  }

  function _renderStepCard() {
    if (typeof document === "undefined" || !tourState.active) return;
    const card = _ensureCardEl();
    if (!card) return;

    const track = _getCurrentTrack();
    const stepPos = tourState.stepIndex;
    const stepKey = _getCurrentStepKey();
    const hooks = _getHooks();
    const copy = _getStepCopy(stepKey, track, stepPos, hooks);
    const total = track.steps.length || 1;
    const pct = stepPos === 0 ? 5 : Math.round((stepPos / total) * 100);
    const uiCtx = hooks && hooks.buildUiCtx ? hooks.buildUiCtx() : null;

    if (tourState.minimized) {
      card.style.width = "auto";
      card.style.maxWidth = "min(360px, calc(100vw - 24px))";
      card.style.padding = "8px 12px";
      card.innerHTML = `
        <div class="demo-tour-head">
          <span class="mono-tag tag-cyan">${_esc(uiCtx, copy.badge)}</span>
          <span style="font-size:12px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:140px">${_esc(uiCtx, copy.title)}</span>
          <div style="display:flex;gap:4px;align-items:center;flex-shrink:0">
            <button type="button" class="btn btn-sm btn-primary mono" id="demoMinimizeBtn" title="Expand Tour Card">Expand</button>
            <button type="button" class="btn btn-sm btn-ghost mono" id="demoCloseBtn" title="Exit Demo Tour">✕</button>
          </div>
        </div>
      `;
      document.getElementById("demoMinimizeBtn")?.addEventListener("click", () => {
        tourState.minimized = false;
        _renderStepCard();
      });
      document.getElementById("demoCloseBtn")?.addEventListener("click", () => stop());
      return;
    }

    card.style.width = "";
    card.style.maxWidth = "";
    card.style.padding = "";

    if (copy.isChooser) {
      card.innerHTML = `
        <div class="demo-tour-head">
          <span class="mono-tag tag-cyan">${_esc(uiCtx, copy.badge)}</span>
          <div style="display:flex;gap:6px;align-items:center">
            <button type="button" class="btn btn-sm btn-ghost mono" id="demoMinimizeBtn" title="Minimize Tour Card">—</button>
            <button type="button" class="btn btn-sm btn-ghost mono" id="demoCloseBtn" title="Exit Demo Tour">✕ EXIT</button>
          </div>
        </div>
        <h3 class="demo-tour-title">${_esc(uiCtx, copy.title)}</h3>
        <p class="demo-tour-body">${_esc(uiCtx, copy.body)}</p>
        ${copy.customWorkspace ? `
          <div class="demo-tour-try-row">
            <button type="button" class="btn btn-sm btn-primary mono" id="demoChooseExample" ${tourState.busy ? "disabled" : ""}>📦 BACKUP MINE &amp; LOAD EXAMPLE PROJECT</button>
          </div>` : ""}
        <div class="demo-track-list">
          ${Object.values(TRACKS).map((tr) => `
            <button type="button" class="demo-track-btn" data-demo-track="${_esc(uiCtx, tr.id)}" ${tourState.busy ? "disabled" : ""}>
              <div class="demo-track-top">
                <strong>${_esc(uiCtx, tr.label)}</strong>
                <span class="mono-tag ${tr.id === "full" ? "tag-cyan" : ""}">${_esc(uiCtx, tr.badge)}</span>
              </div>
              <div class="demo-track-desc">${_esc(uiCtx, tr.desc)}</div>
            </button>
          `).join("")}
        </div>
      `;

      document.getElementById("demoMinimizeBtn")?.addEventListener("click", () => {
        tourState.minimized = true;
        _renderStepCard();
      });
      document.getElementById("demoCloseBtn")?.addEventListener("click", () => stop());
      document.getElementById("demoChooseExample")?.addEventListener("click", async () => {
        if (!hooks || tourState.busy) return;
        tourState.busy = true;
        _renderStepCard();
        try {
          if (hooks.backupWorkspace) await hooks.backupWorkspace();
          if (hooks.loadExampleProject) await hooks.loadExampleProject();
        } finally {
          tourState.busy = false;
        }
        tourState.trackId = "full";
        _enterStep(1);
      });
      card.querySelectorAll("[data-demo-track]").forEach((btn) => {
        btn.addEventListener("click", () => {
          tourState.trackId = btn.dataset.demoTrack || "full";
          _enterStep(1);
        });
      });
      return;
    }

    card.innerHTML = `
      <div class="demo-tour-head">
        <span class="mono-tag tag-cyan">${_esc(uiCtx, copy.badge)}</span>
        <div style="display:flex;gap:6px;align-items:center">
          <button type="button" class="btn btn-sm btn-ghost mono" id="demoSwitchTrackBtn" title="Choose another tour track">TRACKS</button>
          <button type="button" class="btn btn-sm btn-ghost mono" id="demoMinimizeBtn" title="Minimize Tour Card">—</button>
          <button type="button" class="btn btn-sm btn-ghost mono" id="demoCloseBtn" title="Exit Demo Tour">✕ EXIT</button>
        </div>
      </div>
      <div class="demo-tour-progress" aria-hidden="true">
        <div class="demo-tour-progress-fill" style="width:${pct}%"></div>
      </div>
      <h3 class="demo-tour-title">${_esc(uiCtx, copy.title)}</h3>
      <p class="demo-tour-body">${_esc(uiCtx, copy.body)}</p>
      ${copy.actions && copy.actions.length ? `
        <div class="demo-tour-try-row">
          ${copy.actions.map((a) => `
            <button type="button" class="btn btn-sm ${a.primary ? "btn-primary" : "btn-ghost"} mono" id="${_esc(uiCtx, a.id)}" ${tourState.busy ? "disabled" : ""}>${_esc(uiCtx, a.label)}</button>
          `).join("")}
        </div>` : ""}
      <div class="demo-tour-nav">
        <button type="button" class="btn btn-sm btn-ghost mono" id="demoPrevBtn" ${stepPos <= 1 || tourState.busy ? "disabled" : ""}>← BACK</button>
        <span class="mono-dim" style="font-size:11px">${stepPos} / ${total}</span>
        ${stepPos < total
          ? `<button type="button" class="btn btn-sm btn-primary mono" id="demoNextBtn" ${tourState.busy ? "disabled" : ""}>NEXT STEP →</button>`
          : `<span class="mono-tag tag-emerald">TOUR COMPLETE</span>`}
      </div>
    `;

    document.getElementById("demoMinimizeBtn")?.addEventListener("click", () => {
      tourState.minimized = true;
      _renderStepCard();
    });
    document.getElementById("demoCloseBtn")?.addEventListener("click", () => stop());
    document.getElementById("demoSwitchTrackBtn")?.addEventListener("click", () => _enterStep(0));
    document.getElementById("demoPrevBtn")?.addEventListener("click", () => _enterStep(Math.max(1, stepPos - 1)));
    document.getElementById("demoNextBtn")?.addEventListener("click", () => _enterStep(Math.min(total, stepPos + 1)));

    document.getElementById("demoTrySliders")?.addEventListener("click", () => _toggleDemoSliders(hooks));
    document.getElementById("demoOpenLimitsBtn")?.addEventListener("click", () => hooks?.openSelfGraphModal?.());
    document.getElementById("demoOpenPromptPatterns")?.addEventListener("click", () => {
      (document.getElementById("patAskGeminiBtn") || document.getElementById("patGeminiBtn"))?.click();
    });
    document.getElementById("demoTrySearchSoc2")?.addEventListener("click", () => _tryDemoSearch("SOC2"));
    document.getElementById("demoTrySearchWarehouse")?.addEventListener("click", () => _tryDemoSearch("warehouse"));
    document.getElementById("demoFillGemini")?.addEventListener("click", () => _applySampleGeminiReply());

    document.getElementById("demoFinishKeep")?.addEventListener("click", () => {
      stop();
      if (hooks?.switchTab) hooks.switchTab("dashboard");
    });

    document.getElementById("demoFinishReset")?.addEventListener("click", async () => {
      if (!hooks || tourState.busy) return;
      tourState.busy = true;
      _renderStepCard();
      try {
        if (hooks.resetToBlankSlate) await hooks.resetToBlankSlate();
      } finally {
        tourState.busy = false;
      }
      stop();
      if (hooks?.switchTab) hooks.switchTab("dashboard");
    });
  }

  async function start(passedHooks, preferredTrack = "") {
    const hooks = _getHooks(passedHooks);
    if (!hooks) return;
    _closeTourDialogs();
    tourState.active = true;
    const state = hooks.getState ? hooks.getState() : {};
    const cands = (state && Array.isArray(state.candidates)) ? state.candidates : [];

    if (cands.length === 0 && hooks.loadExampleProject) {
      try {
        await hooks.loadExampleProject();
      } catch (_) {}
    }

    if (preferredTrack && TRACKS[preferredTrack]) {
      tourState.trackId = preferredTrack;
      _enterStep(1);
      return;
    }

    tourState.trackId = "full";
    _enterStep(0);
  }

  function stop() {
    const hooks = _getHooks();
    _restoreSliderDemoStateIfNeeded(hooks);
    tourState.active = false;
    tourState.minimized = false;
    tourState.stepIndex = 0;
    _closeTourDialogs();
    _clearSpotlight();
    _removeCard();
  }

  function renderWelcomeStrip(passedHooks) {
    if (typeof document === "undefined") return;
    const host = document.getElementById("welcomeQuickstartBar");
    if (!host) return;
    const hooks = _getHooks(passedHooks);
    const state = hooks && hooks.getState ? hooks.getState() : {};
    const cands = (state && Array.isArray(state.candidates)) ? state.candidates : [];

    let hidden = false;
    try {
      hidden = sessionStorage.getItem(HIDE_WELCOME_KEY) === "1";
    } catch (_) {}

    if (cands.length === 0) {
      host.innerHTML = `
        <div class="welcome-quickstart-bar tone-empty">
          <div class="welcome-qs-copy">
            <span class="mono-tag tag-cyan">BLANK SLATE</span>
            <span>Ready for your ideas — try a guided Demo track or browse Use-Case Playbooks anytime.</span>
          </div>
          <div class="welcome-qs-actions">
            <button type="button" class="btn btn-sm btn-primary" id="welcomeStartDemoBtn">▶ Pick a Demo Track</button>
            <button type="button" class="btn btn-sm btn-ghost" id="welcomeOpenHelpBtn">How to Use</button>
          </div>
        </div>
      `;
      document.getElementById("welcomeStartDemoBtn")?.addEventListener("click", () => start(hooks));
      document.getElementById("welcomeOpenHelpBtn")?.addEventListener("click", () => hooks?.openHelpQuickstart?.());
      return;
    }

    if (_isExampleDataset(state) && !hidden) {
      const thoughtsList = (state && Array.isArray(state.thoughts)) ? state.thoughts : [];
      const thoughtCount = thoughtsList.length;
      const isKilledCand = (c) => {
        const st = String(c?.oppStatus || c?.status || "").trim().toLowerCase();
        if (st === "killed") return true;
        if (!st && c?.reviewStatus === "dismissed") return true;
        return false;
      };
      const activeIdeaCount = cands.filter((c) => !isKilledCand(c)).length;
      const killedIdeaCount = cands.length - activeIdeaCount;
      const thoughtLabel = thoughtCount === 1 ? "thought" : "thoughts";
      const ideaLabel = activeIdeaCount === 1 ? "idea" : "ideas";
      const graveyardPart = killedIdeaCount > 0 ? ` · ${killedIdeaCount} graveyard` : "";
      const summaryText = `${thoughtCount} ${thoughtLabel} · ${activeIdeaCount} active ${ideaLabel}${graveyardPart} · sample workspace`;
      host.innerHTML = `
        <div class="welcome-quickstart-bar tone-example">
          <div class="welcome-qs-copy">
            <span class="mono-tag tag-emerald">EXAMPLE ACTIVE</span>
            <span>${_esc(null, summaryText)}</span>
          </div>
          <div class="welcome-qs-actions">
            <button type="button" class="btn btn-sm btn-primary" id="welcomeStartDemoBtn">▶ Tour</button>
            <button type="button" class="btn btn-sm btn-ghost" id="welcomeOpenHelpBtn">Guide</button>
            <button type="button" class="btn btn-sm btn-ghost" id="welcomeResetBlankBtn">Clear</button>
            <button type="button" class="btn btn-sm btn-ghost" id="welcomeDismissBtn" title="Hide banner for this session">✕</button>
          </div>
        </div>
      `;
      document.getElementById("welcomeStartDemoBtn")?.addEventListener("click", () => start(hooks));
      document.getElementById("welcomeOpenHelpBtn")?.addEventListener("click", () => hooks?.openHelpQuickstart?.());
      document.getElementById("welcomeResetBlankBtn")?.addEventListener("click", async () => {
        if (hooks?.resetToBlankSlate) await hooks.resetToBlankSlate();
      });
      document.getElementById("welcomeDismissBtn")?.addEventListener("click", () => {
        try {
          sessionStorage.setItem(HIDE_WELCOME_KEY, "1");
        } catch (_) {}
        host.innerHTML = "";
      });
      return;
    }

    host.innerHTML = "";
  }

  function _bindActionButtons(container, hooks) {
    if (!container || !hooks) return;
    container.querySelectorAll("[data-help-nav]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const tab = btn.dataset.helpNav || "dashboard";
        document.getElementById("helpGlossaryDialog")?.close();
        hooks.switchTab(tab);
      });
    });
    container.querySelectorAll("[data-help-modal]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const modal = btn.dataset.helpModal || "";
        document.getElementById("helpGlossaryDialog")?.close();
        if (modal === "search") hooks.openGlobalSearch?.();
        else if (modal === "selfgraph") hooks.openSelfGraphModal?.();
        else if (modal === "gemma") hooks.openGemmaModal?.();
        else if (modal === "ingest") hooks.openGeminiIngest?.();
      });
    });
    container.querySelectorAll("[data-help-track]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const trackId = btn.dataset.helpTrack || "full";
        document.getElementById("helpGlossaryDialog")?.close();
        start(hooks, trackId);
      });
    });
    container.querySelectorAll("[data-help-copy]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const txt = btn.dataset.helpCopy || "";
        _copyTextWithFeedback(txt, btn, btn.dataset.origLabel || "COPY");
      });
    });
  }

  function renderHelpQuickstart(passedHooks) {
    if (typeof document === "undefined") return;
    const host = document.getElementById("helpQuickstartBody");
    if (!host) return;
    const hooks = _getHooks(passedHooks);
    const uiCtx = hooks && hooks.buildUiCtx ? hooks.buildUiCtx() : null;

    const steps = [
      {
        num: "1 · CAPTURE",
        title: "Dump Raw Thoughts",
        desc: "Save half-formed sparks, observations, and questions in Thoughts (energy 1–5). Promote 1 spark or batch-synthesize with Gemini."
      },
      {
        num: "2 · REALITIES",
        title: "Lock Budget, Hours & Anti-Goals",
        desc: "Drag the top sliders and open ⚙ Limits for Interests (Interest Fit), Dealbreakers (Anti-Goals), Skills, Assets & Networks."
      },
      {
        num: "3 · COMPARE",
        title: "Read 6D Axes & #1 Next Move",
        desc: "Solid top lines on Overview's 6D Parallel Axes fit your limits. Next-Best Action ranks the #1 highest-impact unknown to check today."
      },
      {
        num: "4 · CONNECT",
        title: "Spot Patterns & Search (⌘K)",
        desc: "Check Patterns for your Constellation Graph, Interest × Edge × Pull sweet spots & shared leverage. Press ⌘K or / anytime to find anything."
      },
      {
        num: "5 · RESEARCH",
        title: "Gemini Loop + Contradictions",
        desc: "Click Research This Gap → paste Gemini's reply into + Ingest. Preview auto-flags contradictions before saving."
      },
      {
        num: "6 · VALIDATE",
        title: "Offline Bets or Graveyard",
        desc: "Run short customer tests under Tasks. Kill falsified ideas with a mandatory kill reason so Graveyard protects future focus."
      }
    ];

    const examples = [
      { name: "SOC2 Drift Monitor", stage: "Validating (Front-runner)", note: "Fits $15k / 18h / 45d limits, 100% Interest Fit, active pilot test." },
      { name: "Dental Denial Drafter", stage: "Red Conflict + ⚠ Anti-Goal", note: "Shows live EHR pricing contradiction & clearinghouse Anti-Goal warning." },
      { name: "CNC Spindle Vibration", stage: "Over Limits (Dimmed)", note: "Needs $22k / 26h. Raise sliders to $25k & 30h to light it up live." },
      { name: "E-Com Returns Hub", stage: "Killed (Graveyard)", note: "14% margin + $3,400/mo warehouse lease post-mortem preserved." }
    ];

    host.innerHTML = `
      <div class="help-qs-hero">
        <div>
          <div class="eyebrow mono">PLAIN-ENGLISH QUICKSTART · 60-SECOND ORIENTATION</div>
          <h3 class="help-qs-headline">Turn Scattered Thoughts Into Evidence-Backed Ventures</h3>
          <p class="help-qs-lead">Aibo keeps everything local in SQLite, filters ideas against your real money, hours, interests, and dealbreakers, interlinks compounding concepts, and runs a strict Gemini &amp; 16GB Local Gemma loop.</p>
        </div>
        <div class="help-action-bar">
          <button type="button" class="btn btn-sm btn-primary mono" data-help-track="full">▶ FULL 9-STEP DEMO</button>
          <button type="button" class="btn btn-sm btn-ghost mono" data-help-track="brain_dump">💡 BRAIN DUMP DEMO (4)</button>
          <button type="button" class="btn btn-sm btn-ghost mono" data-help-track="validate_idea">🧪 STRESS-TEST IDEA DEMO (4)</button>
          <button type="button" class="btn btn-sm btn-ghost mono" data-help-track="portfolio_offline">🔒 OFFLINE &amp; PORTFOLIO (4)</button>
        </div>
        <div class="help-action-bar" style="margin-top:8px">
          <button type="button" class="btn btn-sm btn-ghost mono" id="helpLoadExampleBtn">📦 LOAD EXAMPLE PROJECT</button>
          <button type="button" class="btn btn-sm btn-ghost mono" id="helpResetBlankBtn">🧹 CLEAR TO BLANK SLATE</button>
          <button type="button" class="btn btn-sm btn-ghost mono" id="helpJumpPlaybooksBtn">🧭 BROWSE ALL 8 USE CASES →</button>
          <span class="mono-dim" id="helpQuickActionStatus" style="font-size:11px"></span>
        </div>
      </div>

      <div class="help-quickstart-grid">
        ${steps.map((s) => `
          <article class="help-step-card">
            <div class="mono-tag tag-cyan">${_esc(uiCtx, s.num)}</div>
            <h4>${_esc(uiCtx, s.title)}</h4>
            <p>${_esc(uiCtx, s.desc)}</p>
          </article>
        `).join("")}
      </div>

      <div class="help-qs-split">
        <div class="help-qs-box">
          <div class="mono-dim" style="font-size:11px;margin-bottom:8px">FACT COLOR CODE &amp; SHORTCUTS</div>
          <div class="help-color-list">
            <div><span class="mono-tag tag-emerald">🟢 VERIFIED</span> Backed by a primary URL, vendor quote, or buyer test.</div>
            <div><span class="mono-tag tag-amber">🟡 ASSUMED</span> Working guess waiting for real proof.</div>
            <div><span class="mono-tag tag-crimson">🔴 UNKNOWN / CONTRADICTED</span> Critical gap or conflicting claims.</div>
            <div><span class="mono-tag">⌘K / /</span> Instant search across Thoughts, Ideas, Claims, Bets &amp; Graveyard.</div>
          </div>
        </div>
        <div class="help-qs-box">
          <div class="mono-dim" style="font-size:11px;margin-bottom:8px">WHAT'S INSIDE THE BUILT-IN EXAMPLE PROJECT</div>
          <div class="help-example-list">
            ${examples.map((ex) => `
              <div class="help-example-row">
                <strong>${_esc(uiCtx, ex.name)}</strong>
                <span class="mono-tag">${_esc(uiCtx, ex.stage)}</span>
                <div class="mono-dim" style="font-size:11.5px">${_esc(uiCtx, ex.note)}</div>
              </div>
            `).join("")}
          </div>
        </div>
      </div>
    `;

    _bindActionButtons(host, hooks);

    const setStatus = (msg) => {
      const el = document.getElementById("helpQuickActionStatus");
      if (el) el.textContent = msg;
    };
    document.getElementById("helpJumpPlaybooksBtn")?.addEventListener("click", () => {
      document.getElementById("helpTabPlaybooksBtn")?.click();
    });
    document.getElementById("helpLoadExampleBtn")?.addEventListener("click", async () => {
      if (!hooks?.loadExampleProject) return;
      setStatus("Loading example project…");
      await hooks.loadExampleProject();
      const loadedState = hooks?.getState?.() || {};
      const thCnt = Array.isArray(loadedState.thoughts) ? loadedState.thoughts.length : 0;
      const cList = Array.isArray(loadedState.candidates) ? loadedState.candidates : [];
      const actCnt = cList.filter((c) => {
        const st = String(c?.oppStatus || c?.status || "").trim().toLowerCase();
        return st !== "killed" && (st || c?.reviewStatus !== "dismissed");
      }).length;
      if (thCnt || actCnt) {
        setStatus(`Loaded ${thCnt} thoughts & ${actCnt} active ideas!`);
      } else {
        setStatus("Loaded example project!");
      }
    });
    document.getElementById("helpResetBlankBtn")?.addEventListener("click", async () => {
      if (!hooks?.resetToBlankSlate) return;
      setStatus("Clearing to blank slate…");
      await hooks.resetToBlankSlate();
      setStatus("Cleared to 0-record blank slate.");
    });
  }

  function renderHelpPlaybooks(passedHooks, filterText = "") {
    if (typeof document === "undefined") return;
    const host = document.getElementById("helpPlaybooksBody");
    if (!host) return;
    const hooks = _getHooks(passedHooks);
    const uiCtx = hooks && hooks.buildUiCtx ? hooks.buildUiCtx() : null;
    const q = String(filterText || "").trim().toLowerCase();

    const playbooks = [
      {
        tag: "SCENARIO 1 · OVERWHELMED BRAIN DUMP",
        title: "Turn 20 Scattered Sparks Into Ranked Wedges",
        forWho: "Too many raw ideas across notes, chats, and bookmarks.",
        steps: [
          "Open Thoughts and capture quick entries with Kind + Tags + Energy (1–5).",
          "Click Synthesize with Gemini on overlapping sparks or Promote strong ones directly.",
          "Inspect the 6D Parallel Axes & Next-Best Action queue on Overview to see which 1–2 ideas win."
        ],
        actions: [
          { label: "Open Thoughts", attr: `data-help-nav="thoughts"`, primary: true },
          { label: "Run Brain-Dump Demo", attr: `data-help-track="brain_dump"` }
        ]
      },
      {
        tag: "SCENARIO 2 · PART-TIME / TIGHT CONSTRAINTS",
        title: "Fit Ventures Around Job Hours, Capital & Dealbreakers",
        forWho: "Side-hustlers, solo builders, or strict capital ceilings.",
        steps: [
          "Set Budget, Weekly Hours, Payback & Risk Tolerance sliders in the top bar (Keep Dim on).",
          "Open ⚙ Limits to record Ground Realities notes, Personal Interests, and Anti-Goal dealbreakers.",
          "Focus strictly on solid glowing strands free of unresolved Anti-Goal warnings."
        ],
        actions: [
          { label: "Open ⚙ Limits", attr: `data-help-modal="selfgraph"`, primary: true }
        ]
      },
      {
        tag: "SCENARIO 3 · 1 FLAGSHIP IDEA DEEP DIVE",
        title: "Stress-Test One Startup Idea Before Writing Code",
        forWho: "Founders committed to testing one hypothesis honestly.",
        steps: [
          "Define explicit Kill Criteria inside the idea drawer so you know what false looks like.",
          "Click Research This Gap on Red Unknowns, then paste Gemini's JSON into + Ingest.",
          "Log 3–5 day buyer/vendor experiments under Tasks and record honest pass/fail outcomes."
        ],
        actions: [
          { label: "Run Stress-Test Demo", attr: `data-help-track="validate_idea"`, primary: true },
          { label: "Open Tasks", attr: `data-help-nav="tasks"` }
        ]
      },
      {
        tag: "SCENARIO 4 · COMPARE BUSINESS MODELS",
        title: "Compare SaaS vs. Service vs. Hardware Side-by-Side",
        forWho: "Evaluating fundamentally different business models cleanly.",
        steps: [
          "Enter unit economics plus CapEx / BoM / Working Capital items inside Ideas & Resources.",
          "Compare Market Pull, Pers. Edge, Confidence, Gross Margin, Risk Cap & Payback on 6D Axes.",
          "Inspect 3-Tier Break-Even (OP / LIVING / SAFE) + Conservative Stress survival."
        ],
        actions: [
          { label: "Open 6D Overview", attr: `data-help-nav="dashboard"`, primary: true },
          { label: "Open Ideas List", attr: `data-help-nav="ideas"` }
        ]
      },
      {
        tag: "SCENARIO 5 · PORTFOLIO & PATTERNS",
        title: "Interlink Ideas, Surface Themes & Compound Assets",
        forWho: "Multi-idea builders, studios, and serial entrepreneurs.",
        steps: [
          "Open Patterns to view the Constellation Graph & Sweet-Spot Convergence (Interest × Edge × Pull).",
          "Add typed Cross-Links (shared_tech, shared_buyer, builds_on, synergy, conflicts_with).",
          "Run Ask Gemini for Portfolio Patterns to discover combinable distribution plays."
        ],
        actions: [
          { label: "Open Patterns", attr: `data-help-nav="patterns"`, primary: true }
        ]
      },
      {
        tag: "SCENARIO 6 · NON-TECH / DOMAIN-FIRST",
        title: "Win Using Industry Access, Network & Owned Assets",
        forWho: "Domain specialists, operators, consultants, and local founders.",
        steps: [
          "List customer networks in Social Agency and playbooks/equipment in Owned Assets (⚙ Limits).",
          "Score warm buyers and suppliers on P·R·S·M·L inside ⋯ → Buyers & Ecosystem.",
          "Use Personal Edge + Interest Fit to spot high-leverage wedges you can launch fast without deep R&D."
        ],
        actions: [
          { label: "Open Buyers & Ecosystem", attr: `data-help-nav="ecosystem"`, primary: true }
        ]
      },
      {
        tag: "SCENARIO 7 · 100% OFFLINE & PRIVATE (16GB MAC)",
        title: "Cluster & Correlate Privately With Local Ollama Gemma",
        forWho: "Confidential IP, local privacy, or zero cloud AI dependencies.",
        steps: [
          "Pull embeddinggemma:300m-qat-q8_0 + gemma4:e4b (or gemma3:4b-it-qat) in Ollama.",
          "Open ⋯ → ✦ Local Gemma and pick compact_16gb (4K context, sequential unload).",
          "Run correlation and click Sync Gemma Synergies in Patterns to populate local links."
        ],
        actions: [
          { label: "Open ✦ Local Gemma", attr: `data-help-modal="gemma"`, primary: true },
          { label: "Offline Portfolio Demo", attr: `data-help-track="portfolio_offline"` }
        ]
      },
      {
        tag: "SCENARIO 8 · KILL & GRAVEYARD MEMORY",
        title: "Bury Failed Bets & Never Repeat Dead Ideas",
        forWho: "Anyone tired of circling back to tempting dead ends.",
        steps: [
          "Open an idea's Kill Tree, tick triggered Kill Criteria, and enter a candid kill reason.",
          "Archive cleanly into Graveyard so active charts stay sharp and distraction-free.",
          "Use ⌘K Search anytime to check if a new pitch collides with archived Graveyard lessons."
        ],
        actions: [
          { label: "Open Graveyard", attr: `data-help-nav="graveyard"`, primary: true },
          { label: "Open ⌘K Search", attr: `data-help-modal="search"` }
        ]
      }
    ];

    const filtered = playbooks.filter((p) => {
      if (!q) return true;
      const hay = `${p.tag} ${p.title} ${p.forWho} ${p.steps.join(" ")}`.toLowerCase();
      return hay.includes(q);
    });

    host.innerHTML = `
      <div class="help-section">
        <h3>8 ENTREPRENEUR USE-CASE PLAYBOOKS · BROAD COVERAGE (DEEP RECIPES IN docs/USE_CASES_AND_RECIPES.md)</h3>
        ${filtered.length ? `
          <div class="help-playbook-grid">
            ${filtered.map((p) => `
              <article class="help-playbook-card">
                <span class="mono-tag tag-cyan">${_esc(uiCtx, p.tag)}</span>
                <h4>${_esc(uiCtx, p.title)}</h4>
                <p class="help-playbook-who">${_esc(uiCtx, p.forWho)}</p>
                <ol class="help-playbook-steps">
                  ${p.steps.map((s) => `<li>${_esc(uiCtx, s)}</li>`).join("")}
                </ol>
                <div class="help-playbook-actions">
                  ${p.actions.map((a) => `
                    <button type="button" class="btn btn-sm ${a.primary ? "btn-primary" : "btn-ghost"} mono" ${a.attr}>${_esc(uiCtx, a.label)}</button>
                  `).join("")}
                </div>
              </article>
            `).join("")}
          </div>
        ` : `<p class="mono-dim">NO_USE_CASE_MATCHES // CLEAR FILTER TO VIEW ALL 8 PLAYBOOKS</p>`}
      </div>
    `;

    _bindActionButtons(host, hooks);
  }

  function renderHelpAgents(passedHooks, filterText = "") {
    if (typeof document === "undefined") return;
    const host = document.getElementById("helpAgentsBody");
    if (!host) return;
    const hooks = _getHooks(passedHooks);
    const uiCtx = hooks && hooks.buildUiCtx ? hooks.buildUiCtx() : null;
    const q = String(filterText || "").trim().toLowerCase();

    const blocks = [
      {
        title: "Bidirectional Gemini Loop (Modes A, B & C · Schema v1.0 & v1.1)",
        badge: "GEMINI_GEM_PROMPT.md",
        desc: "Mode A (Spark Synthesis: POST /api/gemini/prompt/thoughts), Mode B (Gap Research: GET /api/gemini/prompt?opportunityId=...), and Mode C (Portfolio Patterns: POST /api/gemini/prompt/patterns). Preview (POST /api/gemini/preview) extracts fenced JSON, detects stance:'refutes' contradictions, and commits new_opportunities[], evidence_atoms[], suggested_links[], and suggested_validation_bets[].",
        cmd: "curl -s 'http://127.0.0.1:8790/api/gemini/prompt?opportunityId=opp-soc2-drift' | head -c 400",
        actions: [
          { label: "Open + Ingest Modal", attr: `data-help-modal="ingest"`, primary: true }
        ]
      },
      {
        title: "16GB MacBook Pro Local Ollama Gemma Setup",
        badge: "compact_16gb · Zero Cloud",
        desc: "Supports gemma4, gemma4:e4b, gemma4:e2b, gemma3:4b-it-qat, gemma3:4b-it-q4_K_M, gemma3:12b-it-qat, gemma3n:e4b, gemma2:2b-instruct-q4_K_M, plus embeddinggemma:300m-qat-q8_0 / q4_0. Profile compact_16gb auto-sizes to 4K context and unloads models sequentially.",
        cmd: "ollama serve && ollama pull embeddinggemma:300m-qat-q8_0 && ollama pull gemma4:e4b\npython3 scripts/gemma_correlate.py --profile compact_16gb --dry-run",
        actions: [
          { label: "Open ✦ Local Gemma", attr: `data-help-modal="gemma"`, primary: true }
        ]
      },
      {
        title: "Core REST API Endpoints for Coding Agents",
        badge: "http://127.0.0.1:8790/api/*",
        desc: "Pass X-Aibo-Actor: founder | gemini | antigravity | local_gemma. Inspect GET /api/capabilities, query live limits via GET /api/decision/state?capitalCeiling=15000, search via GET /api/search?q=..., patterns via GET /api/patterns, promote via POST /api/thoughts/<id>/promote, cross-link via POST /api/links, and enforce kill_reason via POST /api/decision/opportunities/<id>/kill.",
        cmd: "curl -s http://127.0.0.1:8790/api/capabilities\ncurl -s 'http://127.0.0.1:8790/api/search?q=SOC2'\ncurl -s http://127.0.0.1:8790/api/patterns",
        actions: []
      },
      {
        title: "Stdio MCP Server (scripts/aibo_mcp.py · 6 Tools)",
        badge: "JSON-RPC 2024-11-05",
        desc: "Exposes vos_get_capabilities, vos_query_ideas, vos_get_idea_dossier, vos_log_belief_update, vos_log_buyer_signal, and vos_get_agent_runs with live HTTP bridge + transparent SQLite fallback.",
        cmd: "python3 scripts/aibo_mcp.py --self-test\npython3 scripts/aibo_mcp.py --base-url http://127.0.0.1:8790 --actor gemini",
        actions: []
      },
      {
        title: "Batch Onboarding, Gap Planner & Parity Verification Gates",
        badge: "AGENTS.md & docs/",
        desc: "Always dry-run batch JSONs matching meta/schemas/idea_batch.schema.json, keep data/seed_data.json strictly 0-record empty, and verify maxDiff: 0 Python↔JS parity after edits. Deep reference: docs/AGENT_AND_API_REFERENCE.md.",
        cmd: "python3 research/gap_planner.py --count 20 --shards 4 --format markdown\npython3 research/ingest_ideas.py batch.json --dry-run --actor gemini\nnode tests/test_engine_parity.mjs && python3 -W default -m unittest discover -s tests -v",
        actions: []
      }
    ];

    const filtered = blocks.filter((b) => {
      if (!q) return true;
      return `${b.title} ${b.badge} ${b.desc} ${b.cmd}`.toLowerCase().includes(q);
    });

    host.innerHTML = `
      <div class="help-section">
        <h3>AI AGENTS, GEMINI GEM, 16GB LOCAL GEMMA &amp; REST / MCP REFERENCE</h3>
        ${filtered.length ? `
          <div class="help-agent-list">
            ${filtered.map((b) => `
              <article class="help-agent-card">
                <div class="help-term-head">
                  <strong>${_esc(uiCtx, b.title)}</strong>
                  <span class="mono-tag tag-cyan">${_esc(uiCtx, b.badge)}</span>
                </div>
                <p>${_esc(uiCtx, b.desc)}</p>
                <pre class="help-code-block"><code>${_esc(uiCtx, b.cmd)}</code></pre>
                <div class="help-playbook-actions">
                  <button type="button" class="btn btn-sm btn-ghost mono" data-help-copy="${_esc(uiCtx, b.cmd)}" data-orig-label="COPY COMMANDS">COPY COMMANDS</button>
                  ${(b.actions || []).map((a) => `
                    <button type="button" class="btn btn-sm ${a.primary ? "btn-primary" : "btn-ghost"} mono" ${a.attr}>${_esc(uiCtx, a.label)}</button>
                  `).join("")}
                </div>
              </article>
            `).join("")}
          </div>
        ` : `<p class="mono-dim">NO_AGENT_DOC_MATCHES // CLEAR FILTER TO VIEW ALL SECTIONS</p>`}
      </div>
    `;

    _bindActionButtons(host, hooks);
  }

  return {
    start,
    stop,
    renderWelcomeStrip,
    renderHelpQuickstart,
    renderHelpPlaybooks,
    renderHelpAgents,
    isActive: () => tourState.active,
    getStepIndex: () => tourState.stepIndex,
    getTrackId: () => tourState.trackId
  };
});
