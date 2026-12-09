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

  function _resolveItemTitle(ctx, type, id) {
    const state = ctx.state || {};
    if (type === "thought") {
      const t = (state.thoughts || []).find((x) => x.id === id);
      return t ? t.title : id;
    }
    const c = (state.candidates || []).find((x) => x.id === id);
    return c ? (c.name || id) : id;
  }

  function _openOppDrawer(ctx, oppId, callbacks) {
    const DecisionUI = root.VentureDecisionUI;
    if (DecisionUI && typeof DecisionUI.openOpportunityDrawer === "function" && oppId) {
      DecisionUI.openOpportunityDrawer(ctx, oppId, callbacks || ctx.decisionCallbacks);
    }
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

    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload || {})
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
          <button type="button" class="btn btn-sm btn-primary" id="thSynthesizeBtn">✦ Synthesize ${selectedCnt ? `${selectedCnt} Selected ` : ""}with Gemini</button>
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
      openCompiledPromptModal(
        ctx,
        "Spark-to-Opportunity Gemini Synthesis Prompt",
        "/api/gemini/prompt/thoughts",
        { thoughtIds: ids },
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
      btn.addEventListener("click", async () => {
        const tid = btn.dataset.thPromote;
        const res = await fetch(`/api/thoughts/${encodeURIComponent(tid)}/promote`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({})
        });
        const out = await res.json();
        if (res.ok && out.ok && callbacks?.onReloadDecisionState) {
          await callbacks.onReloadDecisionState();
          if (out.opportunity?.id) {
            _openOppDrawer(ctx, out.opportunity.id, callbacks);
          }
        }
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
        }
      });
    });
  }

  // ---------- 2. PATTERNS & KNOWLEDGE GRAPH (#/patterns) ----------
  function _renderConstellationSvg(ctx, graph) {
    const nodes = graph?.nodes || [];
    const edges = graph?.edges || [];
    if (!nodes.length) {
      return `<div class="mono-dim" style="padding:28px;text-align:center">Add thoughts or ideas to see your interlinked Constellation Graph.</div>`;
    }
    const W = 820;
    const H = 340;
    const cx = W / 2;
    const cy = H / 2;
    const ideas = nodes.filter((n) => n.type === "idea");
    const thoughts = nodes.filter((n) => n.type === "thought");

    const pos = new Map();
    ideas.forEach((n, i) => {
      const ang = (i / Math.max(1, ideas.length)) * Math.PI * 2 - Math.PI / 2;
      const rx = Math.min(240, 120 + ideas.length * 18);
      const ry = Math.min(108, 72 + ideas.length * 7);
      pos.set(n.nodeKey, { x: cx + Math.cos(ang) * rx, y: cy + Math.sin(ang) * ry, n });
    });
    thoughts.forEach((n, i) => {
      const ang = ((i + 0.5) / Math.max(1, thoughts.length)) * Math.PI * 2 - Math.PI / 2;
      const rx = 340;
      const ry = 136;
      pos.set(n.nodeKey, { x: cx + Math.cos(ang) * rx, y: cy + Math.sin(ang) * ry, n });
    });

    const svgEdges = edges.map((e) => {
      const a = pos.get(e.sourceKey);
      const b = pos.get(e.targetKey);
      if (!a || !b) return "";
      const col = REL_COLORS[e.relation] || "var(--cyan)";
      const mx = (a.x + b.x) / 2;
      const my = (a.y + b.y) / 2;
      return `
        <g class="kg-edge">
          <line x1="${a.x.toFixed(1)}" y1="${a.y.toFixed(1)}" x2="${b.x.toFixed(1)}" y2="${b.y.toFixed(1)}"
            stroke="${col}" stroke-width="${Math.max(1.4, (e.strength || 3) * 0.65)}"
            stroke-opacity="0.72" ${e.relation === "conflicts_with" ? 'stroke-dasharray="5 4"' : ""} />
          <text x="${mx.toFixed(1)}" y="${(my - 4).toFixed(1)}" text-anchor="middle" class="kg-edge-lbl">${_esc(ctx, e.relation)}</text>
        </g>
      `;
    }).join("");

    const svgNodes = [...pos.values()].map(({ x, y, n }) => {
      const isThought = n.type === "thought";
      const isDead = n.status === "killed";
      const fill = isDead ? "var(--crimson)" : isThought ? "var(--amber)" : (n.passesConstraints ? "var(--cyan)" : "var(--muted)");
      const shortLbl = n.label.length > 26 ? `${n.label.slice(0, 24)}…` : n.label;
      const shape = isThought
        ? `<polygon points="${x},${y - 10} ${x + 10},${y} ${x},${y + 10} ${x - 10},${y}" fill="${fill}" stroke="var(--bg)" stroke-width="2" />`
        : `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${isDead ? 9 : 12}" fill="${fill}" fill-opacity="${isDead ? 0.55 : 0.92}" stroke="var(--bg)" stroke-width="2" />`;
      return `
        <g class="kg-node" data-kg-type="${_esc(ctx, n.type)}" data-kg-id="${_esc(ctx, n.id)}">
          <title>${_esc(ctx, n.label)} (${_esc(ctx, n.status)})</title>
          ${shape}
          <text x="${x.toFixed(1)}" y="${(y + 22).toFixed(1)}" text-anchor="middle" class="kg-node-lbl">${_esc(ctx, shortLbl)}</text>
        </g>
      `;
    }).join("");

    return `
      <svg class="kg-svg" viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Cross-Linked Ideas and Thoughts Constellation">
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

      const convergenceSweetSpots = cands
        .filter((c) => (c.oppStatus || "exploring") !== "killed")
        .map((c) => {
          const mcda = Engine?.computeOpportunityMcda ? Engine.computeOpportunityMcda(c, sg, evs, state.validationBets, state.profile, state.buyers, state.experiments) : { personal_edge: 50, market_pull: 50, interest_fit: 50, confidence: 20 };
          const ce = Engine?.evaluateSelfGraphConstraints ? Engine.evaluateSelfGraphConstraints(c, sg, state.profile) : { passes: true, advisories: [] };
          const conv = Math.round((0.35 * mcda.market_pull + 0.35 * mcda.personal_edge + 0.30 * (mcda.interest_fit ?? 50)) * 10) / 10;
          return { id: c.id, title: c.name, status: c.oppStatus || "exploring", convergenceScore: conv, market_pull: mcda.market_pull, personal_edge: mcda.personal_edge, interest_fit: mcda.interest_fit ?? 50, passesConstraints: ce.passes, antiGoalWarnings: (ce.advisories || []).map((a) => a.detail) };
        })
        .sort((a, b) => b.convergenceScore - a.convergenceScore);

      const catMap = new Map();
      evs.filter((e) => e.confidence !== "Verified" && Number(e.riskWeight || 3) >= 4).forEach((e) => {
        if (!catMap.has(e.category)) catMap.set(e.category, { category: e.category, gapCount: 0, contradictions: 0, ideaIds: [] });
        const b = catMap.get(e.category);
        b.gapCount += 1;
        if (e.confidence === "Contradicted") b.contradictions += 1;
        if (e.opportunityId && !b.ideaIds.includes(e.opportunityId)) b.ideaIds.push(e.opportunityId);
      });

      const sharedLeverage = [];
      const activeCands = cands.filter((c) => (c.oppStatus || "exploring") !== "killed");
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

    host.innerHTML = `
      <div class="section-head section-head-compact">
        <div>
          <h1 id="patternsHeading">Patterns &amp; Knowledge Graph</h1>
          <p class="panel-sub">Spot recurring themes across thoughts &amp; ideas, find Interest × Edge × Market sweet spots, and cross-link compounding wedges.</p>
        </div>
        <div class="head-actions">
          <button type="button" class="btn btn-sm btn-ghost" id="patSyncGemmaBtn">↻ Import Gemma Synergies</button>
          <button type="button" class="btn btn-sm btn-ghost" id="patNewLinkBtn">+ Cross-Link</button>
          <button type="button" class="btn btn-sm btn-primary" id="patAskGeminiBtn">✦ Analyze Patterns with Gemini</button>
        </div>
      </div>

      <section class="panel mt-12">
        <div class="panel-head">
          <div>
            <h2>Constellation Graph</h2>
            <p class="panel-sub">Circles = Ideas · Diamonds = Thoughts · Red = Killed/Conflict · Click any node to open it.</p>
          </div>
          <div class="chip-grid">
            <span class="mono-tag tag-cyan">${pat.graph?.nodes?.length || 0} NODES</span>
            <span class="mono-tag tag-emerald">${pat.graph?.edges?.length || 0} CROSS-LINKS</span>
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
            ${(pat.recurringThemes || []).map((th) => `
              <div class="kv-box">
                <span class="kv-k">#${_esc(ctx, th.theme)} · ${th.ideaIds.length} ideas, ${th.thoughtIds.length} thoughts</span>
                <div class="task-sub">${_esc(ctx, (th.titles || []).join(" · ") || [...th.ideaIds, ...th.thoughtIds].join(", "))}</div>
              </div>
            `).join("") || `<div class="mono-dim">Add overlapping tags across thoughts &amp; ideas to reveal themes.</div>`}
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
            ${(pat.blindSpotPatterns || []).map((bs) => `
              <div class="kv-box">
                <span class="kv-k" style="color:var(--crimson)">${_esc(ctx, String(bs.category || "").toUpperCase())} · ${bs.gapCount} HIGH-RISK GAPS (${bs.contradictions} CONFLICTS)</span>
                <div class="task-sub">Affects ${(bs.ideaIds || []).length} idea(s): ${_esc(ctx, (bs.ideaIds || []).join(", "))}</div>
              </div>
            `).join("") || `<div class="mono-dim">No repeated high-risk blind spots detected yet.</div>`}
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
      openCompiledPromptModal(
        ctx,
        "Cross-Idea Pattern & Portfolio Leverage Prompt",
        "/api/gemini/prompt/patterns",
        {},
        callbacks
      );
    });
    document.getElementById("patSyncGemmaBtn")?.addEventListener("click", async () => {
      const res = await fetch("/api/links/sync-gemma", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
      const out = await res.json();
      if (ctx.onStatusNotice) {
        ctx.onStatusNotice(`IMPORTED ${out.importedCount ?? 0} GEMMA SYNERGIES`, "ok");
      }
      if (callbacks?.onReloadDecisionState) await callbacks.onReloadDecisionState();
    });

    host.querySelectorAll("[data-kg-type='idea'], [data-pat-open-idea]").forEach((el) => {
      el.addEventListener("click", () => {
        const oid = el.dataset.kgId || el.dataset.patOpenIdea;
        if (oid) _openOppDrawer(ctx, oid, callbacks);
      });
    });
    host.querySelectorAll("[data-kg-type='thought']").forEach((el) => {
      el.addEventListener("click", () => root.VentureAppHooks?.().switchTab("thoughts"));
    });
    host.querySelectorAll("[data-lk-del]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const res = await fetch(`/api/links/${encodeURIComponent(btn.dataset.lkDel)}`, { method: "DELETE" });
        if (res.ok && callbacks?.onReloadDecisionState) await callbacks.onReloadDecisionState();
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
      { type: "cmd", id: "cmd-thought", title: "Capture a Quick Thought", snippet: "Jump to Thought Inbox to jot down a spark or observation.", badge: "ACTION", run: () => root.VentureAppHooks?.().switchTab("thoughts") },
      { type: "cmd", id: "cmd-patterns", title: "View Patterns & Cross-Link Graph", snippet: "See converging themes, Interest × Edge sweet spots, and links.", badge: "VIEW", run: () => root.VentureAppHooks?.().switchTab("patterns") },
      { type: "cmd", id: "cmd-sg", title: "Edit Ground Realities, Interests & Anti-Goals", snippet: "Configure your budget, hours, skills, passions & dealbreakers.", badge: "SELF-GRAPH", run: () => root.VentureDecisionUI?.openSelfGraphModal(ctx, callbacks) },
      { type: "cmd", id: "cmd-ingest", title: "Paste Gemini Research JSON", snippet: "Extract, check contradictions, and commit structured Gemini output.", badge: "GEMINI", run: () => root.VentureDecisionUI?.openGeminiIngestModal(ctx, "", callbacks) }
    ];

    const renderList = (items) => {
      searchUiState.lastResults = items;
      if (searchUiState.activeIndex >= items.length) searchUiState.activeIndex = 0;
      if (!items.length) {
        host.innerHTML = `<div class="mono-dim" style="padding:18px;text-align:center">No matches found for “${_esc(ctx, searchUiState.query)}”.</div>`;
        return;
      }
      host.innerHTML = items.map((it, idx) => `
        <button type="button" class="search-hit-row ${idx === searchUiState.activeIndex ? "is-active" : ""}" data-sr-idx="${idx}">
          <div class="search-hit-top">
            <span class="mono-tag ${it.type === "graveyard" ? "tag-crimson" : it.type === "thought" ? "tag-amber" : it.type === "idea" ? "tag-emerald" : "tag-cyan"}">${_esc(ctx, it.type.toUpperCase())}</span>
            <span class="mono-tag">${_esc(ctx, it.badge || "")}</span>
          </div>
          <div class="search-hit-title">${_esc(ctx, it.title)}</div>
          ${it.snippet ? `<div class="search-hit-snip">${_esc(ctx, it.snippet)}</div>` : ""}
        </button>
      `).join("");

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
