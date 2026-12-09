/**
 * Aibo — Research Queue, Dual-Lane Outbox/MCP Orchestrator & Auto-Pilot UI
 * UMD Browser Module (`window.VentureQueueUI`).
 *
 * Supports:
 *  - Dual-lane routing: Primary Gemini Mac App (`gemini_app` -> outbox/ + inbox/)
 *    vs Secondary Antigravity MCP (`antigravity` / `any`, quota-protected)
 *  - 1-click Copy Gemini Mac App Batch Prompt
 *  - 1-click Run with Antigravity (on-demand agy -p)
 *  - Unread High-Severity Alert Triage (VERIFIED_CONTRADICTION, RECOMMEND_KILL)
 *  - Live MCP Consultation Trace Inspector (#researchJobTraceDialog)
 *  - Toggleable Auto-Pilot + Daily & Antigravity Credit Cap Rules
 */
(function (root, factory) {
  const api = factory(root);
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  root.VentureQueueUI = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function (root) {
  "use strict";

  const queueUiState = {
    filter: "all", // all | active | gemini_app | antigravity | completed | failed_all
    showAutopilotPanel: false,
    lastData: null,
    lastWorkers: null,
    lastPlanPreview: null,
  };

  function _esc(ctx, v) {
    if (ctx && typeof ctx.escapeHtml === "function") return ctx.escapeHtml(v);
    return String(v ?? "").replace(/[&<>"']/g, (m) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[m]));
  }

  function _toast(msg, tone = "ok") {
    if (typeof root.VentureToast === "function") root.VentureToast(msg, tone);
  }

  async function _copyText(text) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(String(text || ""));
        return true;
      }
    } catch (_) {}
    return false;
  }

  function _shortTime(iso) {
    if (!iso) return "—";
    try {
      const d = new Date(iso);
      if (Number.isNaN(d.getTime())) return String(iso).slice(0, 16);
      return d.toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
    } catch (_) {
      return String(iso).slice(0, 16);
    }
  }

  function _statusTone(st) {
    const s = String(st || "").toLowerCase();
    if (s === "completed") return "tag-emerald";
    if (s === "running" || s === "leased") return "tag-cyan rq-pulse";
    if (s === "queued") return "tag-amber";
    if (s === "failed" || s === "dead_letter") return "tag-crimson";
    return "";
  }

  function _laneLabel(lane) {
    if (lane === "antigravity") return "ANTIGRAVITY (MCP)";
    if (lane === "any") return "ANY RUNNER";
    return "GEMINI APP (OUTBOX)";
  }

  async function enqueueResearchJob(ctx, payload, callbacks, opts = {}) {
    const body = {
      ...(payload || {}),
      runNow: Boolean(opts.runNow),
    };
    try {
      const res = await fetch("/api/research/queue", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Aibo-Actor": "founder" },
        body: JSON.stringify(body),
      });
      const out = await res.json();
      if (!res.ok || !out.ok) {
        _toast(out.error || "Failed to enqueue research job.", "err");
        return out;
      }
      const job = out.job || {};
      const lane = job.targetRunner || "gemini_app";
      if (out.deduplicated) {
        _toast(`Already queued (${job.id}) in ${lane === "antigravity" ? "Antigravity" : "Gemini App outbox"}.`, "info");
      } else if (opts.runNow) {
        _toast(`Queued ${job.id} & launched Antigravity runner.`, "ok");
      } else if (lane === "gemini_app") {
        _toast(`Queued ${job.id} -> outbox/pending/ (ready for Gemini App).`, "ok");
      } else {
        _toast(`Queued ${job.id} for Antigravity MCP.`, "ok");
      }
      if (callbacks && typeof callbacks.onReloadDecisionState === "function") {
        await callbacks.onReloadDecisionState();
      }
      return out;
    } catch (err) {
      _toast(`Enqueue error: ${err.message}`, "err");
      return { ok: false, error: err.message };
    }
  }

  async function openCustomResearchModal(ctx, callbacks, defaultOppId = "") {
    const dlg = document.getElementById("customResearchJobDialog");
    const form = document.getElementById("customResearchJobForm");
    const oppSel = document.getElementById("crjOppSelect");
    const laneSel = document.getElementById("crjLaneSelect");
    const briefIn = document.getElementById("crjBriefInput");
    const runNowChk = document.getElementById("crjRunNowCheck");
    if (!dlg || !form) return;

    const cands = (ctx?.state?.candidates || []).filter(
      (c) => (c.oppStatus || (c.reviewStatus === "dismissed" ? "killed" : "exploring")) !== "killed"
    );
    if (oppSel) {
      oppSel.innerHTML =
        `<option value="">Workspace-wide (no specific idea)</option>` +
        cands.map((c) => `<option value="${_esc(ctx, c.id)}">${_esc(ctx, c.name)}</option>`).join("");
      if (defaultOppId) oppSel.value = defaultOppId;
    }
    const defLane = ctx?.state?.autopilotConfig?.defaultTargetRunner || "gemini_app";
    if (laneSel) laneSel.value = defLane;
    if (briefIn) briefIn.value = "";
    if (runNowChk) runNowChk.checked = false;

    form.onsubmit = async (e) => {
      e.preventDefault();
      const brief = String(briefIn?.value || "").trim();
      if (brief.length < 6) return;
      const runNow = Boolean(runNowChk?.checked);
      const targetRunner = runNow ? "antigravity" : (laneSel?.value || defLane);
      const out = await enqueueResearchJob(
        ctx,
        {
          jobType: "custom",
          opportunityId: oppSel?.value || "",
          customBrief: brief,
          targetRunner,
        },
        callbacks,
        { runNow }
      );
      if (out && out.ok) {
        dlg.close("save");
        renderQueueView(ctx, callbacks);
      }
    };

    if (!dlg.open) dlg.showModal();
  }

  async function openJobTraceModal(ctx, jobId, callbacks) {
    const dlg = document.getElementById("researchJobTraceDialog");
    const titleEl = document.getElementById("rjtTitle");
    const metaEl = document.getElementById("rjtMeta");
    const bodyEl = document.getElementById("rjtBody");
    if (!dlg || !bodyEl) return;

    if (titleEl) titleEl.textContent = `Job Trace · ${jobId}`;
    if (metaEl) metaEl.textContent = "Loading live trace from SQLite…";
    bodyEl.innerHTML = `<div class="mono-dim">Loading…</div>`;
    if (!dlg.open) dlg.showModal();

    try {
      const res = await fetch(`/api/research/queue/${encodeURIComponent(jobId)}`, { cache: "no-store" });
      const data = await res.json();
      if (!res.ok || !data.ok || !data.job) {
        bodyEl.innerHTML = `<div class="kt-conflict-box mono">${_esc(ctx, data.error || "Job not found.")}</div>`;
        return;
      }
      const j = data.job;
      const cs = j.commitSummary || {};
      const events = j.events || [];
      const alerts = j.alerts || [];
      if (titleEl) titleEl.textContent = `${j.title || j.id}`;
      if (metaEl) {
        metaEl.textContent = `${j.id} · ${j.jobType} · ${_laneLabel(j.targetRunner)} · ${j.status.toUpperCase()} · Attempts ${j.attempts}/${j.maxAttempts}`;
      }

      const beforeSc = cs.beforeScores || {};
      const afterSc = cs.afterScores || {};
      const hasScoreDelta = Object.keys(afterSc).length > 0;

      bodyEl.innerHTML = `
        <div class="chip-grid">
          <span class="mono-tag ${_statusTone(j.status)}">${_esc(ctx, j.status.toUpperCase())}</span>
          <span class="mono-tag">${_esc(ctx, _laneLabel(j.targetRunner))}</span>
          <span class="mono-tag">SOURCE: ${_esc(ctx, (j.source || "manual").toUpperCase())}${j.chainDepth ? ` ↳ d${j.chainDepth}` : ""}</span>
          ${j.outboxRelPath ? `<span class="mono-tag tag-cyan">${_esc(ctx, j.outboxRelPath)}</span>` : ""}
          ${j.claimedBy ? `<span class="mono-tag">WORKER: ${_esc(ctx, j.claimedBy)}</span>` : ""}
        </div>

        ${j.errorMessage ? `<div class="kt-conflict-box mono mt-12">✕ ${_esc(ctx, j.errorMessage)}</div>` : ""}

        ${alerts.length ? `
          <div class="mt-12">
            <div class="subhead mono">ALERTS (${alerts.length})</div>
            ${alerts.map((al) => `
              <div class="${al.severity === "high" ? "kt-conflict-box" : "alert-banner alert-amber"} mt-8">
                <div><strong>${_esc(ctx, al.title || al.code)}</strong> ${al.acknowledged ? `<span class="mono-tag">ACK</span>` : `<span class="mono-tag tag-crimson">UNREAD</span>`}</div>
                <div class="mt-4">${_esc(ctx, al.message || "")}</div>
              </div>
            `).join("")}
          </div>` : ""}

        ${hasScoreDelta ? `
          <div class="kt-score-strip mt-12">
            <div class="kt-score-box"><span class="mono-dim">PULL</span><strong class="mono">${beforeSc.market_pull ?? "—"} &rarr; ${afterSc.market_pull ?? "—"}</strong></div>
            <div class="kt-score-box"><span class="mono-dim">EDGE</span><strong class="mono">${beforeSc.personal_edge ?? "—"} &rarr; ${afterSc.personal_edge ?? "—"}</strong></div>
            <div class="kt-score-box"><span class="mono-dim">CONFIDENCE</span><strong class="mono">${beforeSc.confidence ?? "—"}% &rarr; ${afterSc.confidence ?? "—"}%</strong></div>
            <div class="kt-score-box"><span class="mono-dim">COMMITTED</span><strong class="mono">${cs.committedEvidenceCount ?? 0} atoms · ${cs.createdOpportunitiesCount ?? 0} ideas</strong></div>
          </div>` : ""}

        <div class="mt-16">
          <div class="subhead mono">EXECUTION &amp; MCP CONSULTATION TIMELINE (${events.length})</div>
          <div class="rq-trace-list mt-8">
            ${events.length ? events.map((ev) => `
              <div class="rq-trace-row ${ev.eventType === "mcp_consult" ? "is-consult" : ""}">
                <span class="mono-tag ${ev.eventType === "mcp_consult" ? "tag-cyan" : (ev.eventType === "committed" ? "tag-emerald" : (ev.eventType === "failed" ? "tag-crimson" : ""))}">${_esc(ctx, ev.eventType.toUpperCase())}</span>
                <span class="mono-dim" style="font-size:10.5px">${_esc(ctx, _shortTime(ev.createdAt))} · ${_esc(ctx, ev.actor)}</span>
                <div class="rq-trace-msg">${_esc(ctx, ev.message)}</div>
              </div>
            `).join("") : `<div class="mono-dim">No events logged yet.</div>`}
          </div>
        </div>

        ${j.resultRaw ? `
          <details class="mt-12" open>
            <summary class="mono-dim" style="cursor:pointer;font-size:11px">Research Summary &amp; Output</summary>
            <pre class="help-code-block mt-8" style="max-height:240px;overflow:auto">${_esc(ctx, j.resultRaw)}</pre>
          </details>` : ""}

        ${j.promptText ? `
          <details class="mt-12">
            <summary class="mono-dim" style="cursor:pointer;font-size:11px">Compiled Prompt Sent</summary>
            <pre class="help-code-block mt-8" style="max-height:240px;overflow:auto">${_esc(ctx, j.promptText)}</pre>
          </details>` : ""}
      `;
    } catch (err) {
      bodyEl.innerHTML = `<div class="kt-conflict-box mono">Failed to load job trace: ${_esc(ctx, err.message)}</div>`;
    }
  }

  async function renderQueueView(ctx, callbacks) {
    const host = document.getElementById("queueViewHost");
    if (!host) return;

    let qData = queueUiState.lastData;
    let wData = queueUiState.lastWorkers;
    try {
      const [qRes, wRes] = await Promise.all([
        fetch("/api/research/queue?limit=120", { cache: "no-store" }),
        fetch("/api/research/workers", { cache: "no-store" }),
      ]);
      if (qRes.ok) qData = await qRes.json();
      if (wRes.ok) wData = await wRes.json();
      queueUiState.lastData = qData;
      queueUiState.lastWorkers = wData;
    } catch (_) {}

    const jobs = (qData && qData.jobs) || [];
    const summary = (qData && qData.summary) || (ctx?.state?.researchQueueSummary) || {
      queued: 0, leased: 0, running: 0, completed: 0, failed: 0, deadLetter: 0, active: 0,
      unreadAlerts: 0, highAlerts: 0, byRunner: { gemini_app: 0, antigravity: 0, any: 0 },
      todayTotal: 0, todayAntigravity: 0,
    };
    const alerts = (qData && qData.unreadAlerts) || (ctx?.state?.unreadResearchAlerts) || [];
    const cfg = (qData && qData.autopilotConfig) || (ctx?.state?.autopilotConfig) || {
      enabled: false, defaultTargetRunner: "gemini_app", maxJobsPerDay: 12, maxAntigravityJobsPerDay: 3, maxChainDepth: 2,
    };
    const auto = (wData && wData.automation) || {};
    const batchPrompt = (qData && qData.geminiAppBatchPrompt) || "";

    const filtered = jobs.filter((j) => {
      if (queueUiState.filter === "active") return ["queued", "leased", "running"].includes(j.status);
      if (queueUiState.filter === "gemini_app") return j.targetRunner === "gemini_app";
      if (queueUiState.filter === "antigravity") return j.targetRunner === "antigravity" || j.targetRunner === "any";
      if (queueUiState.filter === "completed") return j.status === "completed";
      if (queueUiState.filter === "failed_all") return ["failed", "dead_letter", "cancelled"].includes(j.status);
      return true;
    });

    const mcpReady = Boolean(auto.mcpRegistered);
    const sidecarReady = Boolean(auto.sidecar?.installed);
    const agyReady = Boolean(auto.binaries?.agy);

    host.innerHTML = `
      <div class="section-head section-head-compact">
        <div>
          <h1 id="queueViewHeading" tabindex="-1">Research Queue &amp; Auto-Pilot</h1>
          <p class="panel-sub">Dual-lane autonomous loop — <strong>Gemini Mac App (Outbox/Inbox)</strong> is primary to conserve Antigravity credits; <strong>Antigravity MCP</strong> handles high-leverage deep runs.</p>
        </div>
        <div class="head-actions">
          <button type="button" class="btn btn-sm btn-primary mono" id="rqCopyGeminiBatchBtn" title="Copy prompt for Gemini Mac App with outbox/ + inbox/ Connected Folders">📋 Copy Gemini App Prompt</button>
          <button type="button" class="btn btn-sm btn-ghost mono" id="rqRunAntigravityNowBtn" title="Run eligible Antigravity lane jobs now via agy -p">▶ Run Antigravity Now</button>
          <button type="button" class="btn btn-sm btn-ghost mono" id="rqCustomJobBtn">+ Custom Job</button>
          <button type="button" class="btn btn-sm ${cfg.enabled ? "btn-primary" : "btn-ghost"} mono" id="rqAutopilotToggleBtn">✦ Autopilot: ${cfg.enabled ? "ON" : "OFF"}</button>
          <button type="button" class="btn btn-sm btn-ghost mono" id="rqAutopilotSettingsBtn">⚙ Rules</button>
        </div>
      </div>

      <div class="rq-status-strip mt-12">
        <div class="rq-stat-pill">
          <span class="mono-dim">GEMINI APP OUTBOX</span>
          <strong class="mono">${summary.byRunner?.gemini_app ?? 0} pending</strong>
        </div>
        <div class="rq-stat-pill">
          <span class="mono-dim">ANTIGRAVITY MCP LANE</span>
          <strong class="mono">${(summary.byRunner?.antigravity ?? 0) + (summary.byRunner?.any ?? 0)} pending · ${summary.todayAntigravity ?? 0}/${cfg.maxAntigravityJobsPerDay ?? 3} today</strong>
        </div>
        <div class="rq-stat-pill">
          <span class="mono-dim">DAILY BUDGET</span>
          <strong class="mono">${summary.todayTotal ?? 0}/${cfg.maxJobsPerDay ?? 12} jobs</strong>
        </div>
        <div class="rq-stat-pill">
          <span class="mono-dim">RUNTIME READINESS</span>
          <div class="chip-grid" style="margin-top:2px">
            <span class="mono-tag ${mcpReady ? "tag-emerald" : "tag-amber"}">MCP ${mcpReady ? "OK" : "SETUP"}</span>
            <span class="mono-tag ${sidecarReady ? "tag-emerald" : "tag-amber"}">SIDECAR ${sidecarReady ? "INSTALLED" : "SETUP"}</span>
            <span class="mono-tag ${agyReady ? "tag-emerald" : "tag-amber"}">AGY CLI ${agyReady ? "OK" : "N/A"}</span>
          </div>
        </div>
      </div>

      ${queueUiState.showAutopilotPanel ? `
        <section class="panel mt-12" id="rqAutopilotPanel">
          <div class="panel-head">
            <div>
              <h2>Auto-Pilot &amp; Credit-Conservation Rules</h2>
              <p class="panel-sub">Controls automatic enqueueing, default runner lane, Antigravity daily quota cap, and bounded follow-up chaining.</p>
            </div>
            <div class="head-actions">
              <button type="button" class="btn btn-sm btn-ghost mono" id="rqPreviewAutopilotBtn">Preview Next Picks</button>
              <button type="button" class="btn btn-sm btn-primary mono" id="rqEnqueueAutopilotBtn">Enqueue Picks Now</button>
            </div>
          </div>
          <form id="rqAutopilotForm" class="mt-12">
            <div class="form-grid-3">
              <div class="field">
                <label for="apDefaultRunner">Default Queue Lane</label>
                <select id="apDefaultRunner">
                  <option value="gemini_app" ${cfg.defaultTargetRunner === "gemini_app" ? "selected" : ""}>Gemini App (Outbox — Saves AGY Credits)</option>
                  <option value="antigravity" ${cfg.defaultTargetRunner === "antigravity" ? "selected" : ""}>Antigravity (MCP)</option>
                  <option value="any" ${cfg.defaultTargetRunner === "any" ? "selected" : ""}>Any Runner</option>
                </select>
              </div>
              <div class="field"><label for="apMaxDay">Max Total Jobs / Day</label><input type="number" id="apMaxDay" min="1" max="200" value="${cfg.maxJobsPerDay ?? 12}" /></div>
              <div class="field"><label for="apMaxAgyDay">Max Antigravity Jobs / Day</label><input type="number" id="apMaxAgyDay" min="0" max="100" value="${cfg.maxAntigravityJobsPerDay ?? 3}" /></div>
            </div>
            <div class="form-grid-3 mt-8">
              <div class="field"><label for="apMaxChain">Max Follow-Up Chain Depth</label><input type="number" id="apMaxChain" min="0" max="5" value="${cfg.maxChainDepth ?? 2}" /></div>
              <div class="field"><label for="apVoiMin">Min VoI Score (Top Gaps)</label><input type="number" id="apVoiMin" min="0" step="1" value="${cfg.topVoiMinScore ?? 15}" /></div>
              <div class="field"><label for="apModel">Optional Model Override</label><input type="text" id="apModel" placeholder="Leave blank for default" value="${_esc(ctx, cfg.model || "")}" /></div>
            </div>
            <div class="chip-grid mt-12">
              <label class="toggle-pill mono"><input type="checkbox" id="apRuleVoi" ${cfg.autoEnqueueTopVoiGaps !== false ? "checked" : ""} /><span>Auto-queue top VoI desk gaps</span></label>
              <label class="toggle-pill mono"><input type="checkbox" id="apRuleThoughts" ${cfg.autoEnqueueRawThoughts !== false ? "checked" : ""} /><span>Auto-synthesize raw thoughts (3+)</span></label>
              <label class="toggle-pill mono"><input type="checkbox" id="apRulePatterns" ${cfg.autoEnqueuePatternScan !== false ? "checked" : ""} /><span>Periodic portfolio pattern scan</span></label>
              <label class="toggle-pill mono"><input type="checkbox" id="apRuleChain" ${cfg.autoChainRecommendedGaps !== false ? "checked" : ""} /><span>Chain recommended desk gaps</span></label>
              <label class="toggle-pill mono"><input type="checkbox" id="apRuleOutbox" ${cfg.syncOutboxMarkdown !== false ? "checked" : ""} /><span>Mirror prompts to outbox/</span></label>
            </div>
            <div class="dialog-actions mt-12">
              <button type="submit" class="btn btn-sm btn-primary mono">Save Auto-Pilot Rules</button>
            </div>
          </form>
          ${queueUiState.lastPlanPreview ? `
            <div class="mt-12 kv-box">
              <div class="mono-dim" style="font-size:11px">AUTOPILOT DRY-RUN PREVIEW (${queueUiState.lastPlanPreview.plannedCount} picks · ${queueUiState.lastPlanPreview.headroom} daily headroom)</div>
              <ul class="copilot-list mt-8">
                ${(queueUiState.lastPlanPreview.planned || []).map((p) => `<li><span class="mono-tag">${_esc(ctx, p.jobType)}</span> <strong>${_esc(ctx, p.title)}</strong> — <span class="mono-dim">${_esc(ctx, p.reason || "")}</span></li>`).join("") || `<li class="mono-dim">No new autopilot jobs needed right now.</li>`}
              </ul>
            </div>` : ""}
        </section>` : ""}

      ${alerts.length ? `
        <section class="panel mt-12 rq-alerts-panel">
          <div class="panel-head">
            <div>
              <h2>⚠ Unread Autonomous Research Alerts (${alerts.length})</h2>
              <p class="panel-sub">Results auto-committed to SQLite. Review Verified collisions and kill recommendations below.</p>
            </div>
            <button type="button" class="btn btn-sm btn-ghost mono" id="rqAckAllAlertsBtn">Acknowledge All</button>
          </div>
          <div class="mt-8" style="display:flex;flex-direction:column;gap:8px">
            ${alerts.map((al) => `
              <div class="${al.severity === "high" ? "kt-conflict-box" : "alert-banner alert-amber"} rq-alert-row">
                <div style="flex:1">
                  <div class="chip-grid">
                    <span class="mono-tag ${al.severity === "high" ? "tag-crimson" : "tag-amber"}">${_esc(ctx, al.code || "ALERT")}</span>
                    <strong style="font-size:12.5px">${_esc(ctx, al.title || "")}</strong>
                  </div>
                  <div class="mt-4" style="font-size:12px">${_esc(ctx, al.message || "")}</div>
                </div>
                <div class="head-actions">
                  ${al.opportunityId ? `<button type="button" class="btn btn-sm btn-ghost mono" data-rq-open-opp="${_esc(ctx, al.opportunityId)}">Open Idea</button>` : ""}
                  ${al.code === "RECOMMEND_KILL" && al.opportunityId ? `<button type="button" class="btn btn-sm btn-danger mono" data-rq-kill-opp="${_esc(ctx, al.opportunityId)}">Review &amp; Kill</button>` : ""}
                  <button type="button" class="btn btn-sm btn-ghost mono" data-rq-ack-job="${_esc(ctx, al.jobId)}" data-rq-ack-id="${_esc(ctx, al.id || "")}">Ack</button>
                </div>
              </div>
            `).join("")}
          </div>
        </section>` : ""}

      <div class="toolbar mt-12">
        <div class="filter-group" role="group" aria-label="Filter Research Jobs">
          ${[
            ["all", `All (${jobs.length})`],
            ["active", `Active (${summary.active ?? 0})`],
            ["gemini_app", `Gemini App (${summary.byRunner?.gemini_app ?? 0})`],
            ["antigravity", `Antigravity (${(summary.byRunner?.antigravity ?? 0) + (summary.byRunner?.any ?? 0)})`],
            ["completed", `Completed (${summary.completed ?? 0})`],
            ["failed_all", `Failed (${(summary.failed ?? 0) + (summary.deadLetter ?? 0)})`],
          ].map(([fk, lbl]) => `
            <button type="button" class="btn btn-sm ${queueUiState.filter === fk ? "btn-primary" : "btn-ghost"}" data-rq-filter="${fk}">${lbl}</button>
          `).join("")}
        </div>
      </div>

      <div class="rq-job-list mt-12">
        ${filtered.length ? filtered.map((j) => {
          const cs = j.commitSummary || {};
          const isActive = ["queued", "leased", "running"].includes(j.status);
          const isFailed = ["failed", "dead_letter", "cancelled"].includes(j.status);
          return `
            <article class="panel rq-job-card">
              <div class="rq-job-head">
                <div class="chip-grid" style="align-items:center">
                  <span class="mono-tag ${_statusTone(j.status)}">${_esc(ctx, j.status.toUpperCase())}</span>
                  <span class="mono-tag">${_esc(ctx, j.jobType)}</span>
                  <span class="mono-tag ${j.targetRunner === "antigravity" ? "tag-cyan" : "tag-emerald"}">${_esc(ctx, _laneLabel(j.targetRunner))}</span>
                  <span class="mono-tag">PRIO ${Number(j.priority || 0).toFixed(0)}</span>
                  <span class="mono-tag">${_esc(ctx, (j.source || "manual").toUpperCase())}${j.chainDepth ? ` ↳ d${j.chainDepth}` : ""}</span>
                  ${j.unreadAlertsCount ? `<span class="mono-tag tag-crimson">⚠ ${j.unreadAlertsCount} ALERT</span>` : ""}
                </div>
                <div class="head-actions">
                  ${j.status === "queued" ? `
                    <button type="button" class="btn btn-sm btn-ghost mono" data-rq-toggle-lane="${_esc(ctx, j.id)}" data-rq-next-lane="${j.targetRunner === "gemini_app" ? "antigravity" : "gemini_app"}">
                      ⇄ ${j.targetRunner === "gemini_app" ? "Move to Antigravity" : "Move to Gemini App"}
                    </button>
                    <button type="button" class="btn btn-sm btn-primary mono" data-rq-run-job="${_esc(ctx, j.id)}" title="Run this job immediately with Antigravity (agy)">▶ Run w/ AGY</button>
                  ` : ""}
                  ${isActive ? `<button type="button" class="btn btn-sm btn-ghost mono" data-rq-cancel="${_esc(ctx, j.id)}">Cancel</button>` : ""}
                  ${isFailed ? `<button type="button" class="btn btn-sm btn-primary mono" data-rq-retry="${_esc(ctx, j.id)}">↻ Retry</button>` : ""}
                  <button type="button" class="btn btn-sm btn-ghost mono" data-rq-trace="${_esc(ctx, j.id)}">Trace</button>
                </div>
              </div>
              <div class="mt-8">
                <strong class="rq-job-title">${_esc(ctx, j.title || j.id)}</strong>
                ${j.opportunityId ? `<button type="button" class="btn-link mono" style="margin-left:8px" data-rq-open-opp="${_esc(ctx, j.opportunityId)}">${_esc(ctx, j.opportunityId)} ↗</button>` : ""}
              </div>
              <div class="mono-dim mt-4" style="font-size:11px">
                <code>${_esc(ctx, j.id)}</code> · Created ${_esc(ctx, _shortTime(j.createdAt))}
                ${j.outboxRelPath ? ` · Outbox: <code>${_esc(ctx, j.outboxRelPath)}</code>` : ""}
                ${j.status === "completed" ? ` · Committed: ${cs.committedEvidenceCount ?? 0} atoms, ${cs.createdOpportunitiesCount ?? 0} ideas, ${cs.contradictionsFlagged ?? 0} contradictions` : ""}
                ${j.errorMessage ? ` · <span style="color:var(--crimson)">${_esc(ctx, j.errorMessage.slice(0, 120))}</span>` : ""}
              </div>
            </article>
          `;
        }).join("") : `
          <div class="panel"><div class="mono-dim">No research jobs in this view yet. Click <strong>✦ RESEARCH THIS GAP</strong> on any idea or <strong>+ Custom Job</strong> above to queue work into <code>outbox/pending/</code> or Antigravity MCP.</div></div>
        `}
      </div>
    `;

    // Bind events
    document.getElementById("rqCopyGeminiBatchBtn")?.addEventListener("click", async () => {
      const ok = await _copyText(batchPrompt);
      _toast(ok ? "Copied Gemini Mac App batch prompt (mount outbox/ + inbox/)." : "Could not copy — open Trace or outbox/QUEUE_INDEX.md.", ok ? "ok" : "warn");
    });
    document.getElementById("rqRunAntigravityNowBtn")?.addEventListener("click", async () => {
      const res = await fetch("/api/research/queue/run-now", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ runner: "agy" }),
      });
      const out = await res.json();
      _toast(out.alreadyRunning ? "Antigravity worker is already running." : "Launched Antigravity worker on eligible MCP lane jobs.", "info");
    });
    document.getElementById("rqCustomJobBtn")?.addEventListener("click", () => openCustomResearchModal(ctx, callbacks));
    document.getElementById("rqAutopilotToggleBtn")?.addEventListener("click", async () => {
      const res = await fetch("/api/research/autopilot", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled: !cfg.enabled }),
      });
      if (res.ok) {
        _toast(`Auto-Pilot ${!cfg.enabled ? "enabled" : "paused"}.`, "ok");
        if (callbacks?.onReloadDecisionState) await callbacks.onReloadDecisionState();
        renderQueueView(ctx, callbacks);
      }
    });
    document.getElementById("rqAutopilotSettingsBtn")?.addEventListener("click", () => {
      queueUiState.showAutopilotPanel = !queueUiState.showAutopilotPanel;
      renderQueueView(ctx, callbacks);
    });
    document.getElementById("rqPreviewAutopilotBtn")?.addEventListener("click", async () => {
      const res = await fetch("/api/research/autopilot/plan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dryRun: true }),
      });
      if (res.ok) {
        queueUiState.lastPlanPreview = await res.json();
        renderQueueView(ctx, callbacks);
      }
    });
    document.getElementById("rqEnqueueAutopilotBtn")?.addEventListener("click", async () => {
      const res = await fetch("/api/research/autopilot/plan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dryRun: false }),
      });
      const out = await res.json();
      if (res.ok && out.ok) {
        _toast(`Auto-Pilot queued ${out.enqueuedCount} job(s).`, "ok");
        if (callbacks?.onReloadDecisionState) await callbacks.onReloadDecisionState();
        renderQueueView(ctx, callbacks);
      }
    });
    document.getElementById("rqAutopilotForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const patch = {
        defaultTargetRunner: document.getElementById("apDefaultRunner")?.value || "gemini_app",
        maxJobsPerDay: Number(document.getElementById("apMaxDay")?.value || 12),
        maxAntigravityJobsPerDay: Number(document.getElementById("apMaxAgyDay")?.value || 3),
        maxChainDepth: Number(document.getElementById("apMaxChain")?.value || 2),
        topVoiMinScore: Number(document.getElementById("apVoiMin")?.value || 15),
        model: document.getElementById("apModel")?.value?.trim() || "",
        autoEnqueueTopVoiGaps: Boolean(document.getElementById("apRuleVoi")?.checked),
        autoEnqueueRawThoughts: Boolean(document.getElementById("apRuleThoughts")?.checked),
        autoEnqueuePatternScan: Boolean(document.getElementById("apRulePatterns")?.checked),
        autoChainRecommendedGaps: Boolean(document.getElementById("apRuleChain")?.checked),
        syncOutboxMarkdown: Boolean(document.getElementById("apRuleOutbox")?.checked),
      };
      const res = await fetch("/api/research/autopilot", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      if (res.ok) {
        _toast("Saved Auto-Pilot & quota rules.", "ok");
        if (callbacks?.onReloadDecisionState) await callbacks.onReloadDecisionState();
        renderQueueView(ctx, callbacks);
      }
    });
    document.getElementById("rqAckAllAlertsBtn")?.addEventListener("click", async () => {
      await fetch("/api/research/alerts/ack-all", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
      if (callbacks?.onReloadDecisionState) await callbacks.onReloadDecisionState();
      renderQueueView(ctx, callbacks);
    });

    host.querySelectorAll("[data-rq-filter]").forEach((btn) => {
      btn.addEventListener("click", () => {
        queueUiState.filter = btn.dataset.rqFilter;
        renderQueueView(ctx, callbacks);
      });
    });
    host.querySelectorAll("[data-rq-trace]").forEach((btn) => {
      btn.addEventListener("click", () => openJobTraceModal(ctx, btn.dataset.rqTrace, callbacks));
    });
    host.querySelectorAll("[data-rq-cancel]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        await fetch(`/api/research/queue/${encodeURIComponent(btn.dataset.rqCancel)}/cancel`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
        if (callbacks?.onReloadDecisionState) await callbacks.onReloadDecisionState();
        renderQueueView(ctx, callbacks);
      });
    });
    host.querySelectorAll("[data-rq-retry]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        await fetch(`/api/research/queue/${encodeURIComponent(btn.dataset.rqRetry)}/retry`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
        if (callbacks?.onReloadDecisionState) await callbacks.onReloadDecisionState();
        renderQueueView(ctx, callbacks);
      });
    });
    host.querySelectorAll("[data-rq-toggle-lane]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        await fetch(`/api/research/queue/${encodeURIComponent(btn.dataset.rqToggleLane)}/lane`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ targetRunner: btn.dataset.rqNextLane }),
        });
        if (callbacks?.onReloadDecisionState) await callbacks.onReloadDecisionState();
        renderQueueView(ctx, callbacks);
      });
    });
    host.querySelectorAll("[data-rq-run-job]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const res = await fetch("/api/research/queue/run-now", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ jobId: btn.dataset.rqRunJob, runner: "agy" }),
        });
        const out = await res.json();
        _toast(out.alreadyRunning ? "Worker already running." : `Started Antigravity run for ${btn.dataset.rqRunJob}.`, "info");
      });
    });
    host.querySelectorAll("[data-rq-open-opp]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (root.VentureDecisionUI) root.VentureDecisionUI.openOpportunityDrawer(ctx, btn.dataset.rqOpenOpp, callbacks);
      });
    });
    host.querySelectorAll("[data-rq-kill-opp]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (root.VentureDecisionUI) root.VentureDecisionUI.openKillOpportunityModal(ctx, btn.dataset.rqKillOpp, callbacks);
      });
    });
    host.querySelectorAll("[data-rq-ack-job]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        await fetch(`/api/research/queue/${encodeURIComponent(btn.dataset.rqAckJob)}/ack-alerts`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ alertId: btn.dataset.rqAckId || undefined }),
        });
        if (callbacks?.onReloadDecisionState) await callbacks.onReloadDecisionState();
        renderQueueView(ctx, callbacks);
      });
    });
  }

  return {
    enqueueResearchJob,
    renderQueueView,
    openCustomResearchModal,
    openJobTraceModal,
    queueUiState,
  };
});
