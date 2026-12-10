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
    _renderSeq: 0,
  };

  function _esc(ctx, v) {
    if (ctx && typeof ctx.escapeHtml === "function") return ctx.escapeHtml(v);
    return String(v ?? "").replace(/[&<>"']/g, (m) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[m]));
  }

  function _ico(name, size = 13) {
    return root.AiboIcons && typeof root.AiboIcons.svg === "function"
      ? root.AiboIcons.svg(name, { size })
      : "";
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
    if (lane === "antigravity") return "Antigravity (MCP)";
    if (lane === "any") return "Any Runner";
    return "GEMINI APP (OUTBOX)";
  }

  const _QUEUE_TOKEN_MAP = {
    research_gap: "Research Gap",
    synthesize_thoughts: "Synthesize Thoughts",
    analyze_patterns: "Analyze Patterns",
    custom: "Custom Research",
    verified_contradiction: "Verified Contradiction",
    recommend_kill: "Recommend Kill",
    mcp_consult: "MCP Consult",
    dead_letter: "Dead Letter",
    gemini_app: "Gemini App",
    antigravity: "Antigravity",
    autopilot: "Autopilot",
    manual: "Manual",
    queued: "Queued",
    leased: "Leased",
    running: "Running",
    completed: "Completed",
    failed: "Failed",
    cancelled: "Cancelled",
    committed: "Committed"
  };

  function _humanizeToken(raw) {
    const str = String(raw || "").trim();
    if (!str) return "";
    const low = str.toLowerCase();
    if (_QUEUE_TOKEN_MAP[low]) return _QUEUE_TOKEN_MAP[low];
    return str
      .replace(/[_-]+/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .split(" ")
      .map((w) => (/^(AI|API|MCP|SLA|OK|AGY)$/i.test(w) ? w.toUpperCase() : w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()))
      .join(" ");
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
      if (!res.ok || !out.ok || !out.job || !out.job.id) {
        _toast(out.error || "Failed to enqueue research job (server returned no job ID).", "err");
        return { ok: false, error: out.error || "Missing job ID in enqueue response." };
      }
      const job = out.job;
      const lane = job.targetRunner || "gemini_app";
      if (out.deduplicated) {
        _toast(`Already queued (${job.id}) in ${lane === "antigravity" ? "Antigravity" : "Gemini App outbox"}.`, "info");
      } else if (opts.runNow) {
        const already = out.workerTrigger && out.workerTrigger.alreadyRunning;
        _toast(
          already
            ? `Queued ${job.id} (Antigravity worker already running — will drain next).`
            : `Queued ${job.id} & launched Antigravity runner.`,
          "ok"
        );
      } else if (lane === "gemini_app") {
        _toast(`Queued ${job.id} -> research_bridge/outbox/pending/ (ready for Gemini App).`, "ok");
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

  async function openTweakJobModal(ctx, jobId, callbacks) {
    const dlg = document.getElementById("tweakResearchJobDialog");
    const form = document.getElementById("tweakResearchJobForm");
    if (!dlg || !form) return;

    const jobs = (queueUiState.lastData && queueUiState.lastData.jobs) || [];
    let job = jobs.find((x) => x.id === jobId) || null;
    if (!job) {
      try {
        const res = await fetch(`/api/research/queue/${encodeURIComponent(jobId)}`, { cache: "no-store" });
        const out = await res.json();
        if (res.ok && out.ok) job = out.job;
      } catch (_) {}
    }
    if (!job) {
      _toast(`Could not load job ${jobId}.`, "err");
      return;
    }

    const cfg = (queueUiState.lastData && queueUiState.lastData.autopilotConfig) || ctx?.state?.autopilotConfig || {};
    const wData = queueUiState.lastWorkers || {};
    const recModel = String(wData.recommendedAgyModel || "").trim();
    const p = (job.params && typeof job.params === "object") ? job.params : {};
    const isFailed = ["failed", "dead_letter", "cancelled"].includes(job.status);

    const sumEl = document.getElementById("trjJobSummary");
    if (sumEl) {
      sumEl.textContent = `${job.id} · ${_humanizeToken(job.status)} · ${job.title || _humanizeToken(job.jobType)}`;
    }
    const errEl = document.getElementById("trjErrorBanner");
    if (errEl) {
      if (job.errorMessage) {
        errEl.textContent = `Last error: ${job.errorMessage}`;
        errEl.classList.remove("hidden");
      } else {
        errEl.textContent = "";
        errEl.classList.add("hidden");
      }
    }

    const laneSel = document.getElementById("trjLaneSelect");
    const cliSel = document.getElementById("trjCliRunnerSelect");
    const modelIn = document.getElementById("trjModelInput");
    const modelHint = document.getElementById("trjModelHint");
    const effortSel = document.getElementById("trjEffortSelect");
    const modeSel = document.getElementById("trjModeSelect");
    const timeoutIn = document.getElementById("trjTimeoutInput");
    const slashChk = document.getElementById("trjDisableSlashCheck");
    const briefField = document.getElementById("trjBriefField");
    const briefIn = document.getElementById("trjBriefInput");
    const saveOnlyBtn = document.getElementById("trjSaveOnlyBtn");

    if (laneSel) laneSel.value = job.targetRunner || "antigravity";
    if (cliSel) cliSel.value = p.cliRunner || cfg.cliRunner || "agy";
    if (modelIn) {
      modelIn.value = p.model !== undefined ? String(p.model) : String(cfg.model || "");
      modelIn.placeholder = recModel ? `Auto (${recModel})` : "Auto (auto-detect via agy models)";
    }
    if (modelHint) {
      modelHint.textContent = recModel
        ? `Leave blank to auto-resolve (${recModel}), or pick any valid model from agy models.`
        : "Leave blank to auto-detect from `agy models`, or enter an explicit model ID.";
    }
    if (effortSel) effortSel.value = p.effort !== undefined ? String(p.effort) : String(cfg.effort || "");
    if (modeSel) modeSel.value = p.mode !== undefined ? String(p.mode) : String(cfg.mode || "");
    if (timeoutIn) timeoutIn.value = String(p.timeoutSec || cfg.timeoutSec || 420);
    if (slashChk) slashChk.checked = p.disableSlashCommands !== false;

    if (briefField && briefIn) {
      if (job.jobType === "custom") {
        briefField.classList.remove("hidden");
        briefIn.value = String(p.customBrief || "");
      } else {
        briefField.classList.add("hidden");
        briefIn.value = "";
      }
    }
    if (saveOnlyBtn) {
      saveOnlyBtn.textContent = isFailed ? "Save & Requeue" : "Save Params";
    }

    const submitTweaks = async (runNow) => {
      const paramsPatch = {
        cliRunner: cliSel?.value || "agy",
        model: (modelIn?.value || "").trim(),
        effort: effortSel?.value || "",
        mode: modeSel?.value || "",
        timeoutSec: Number(timeoutIn?.value || 420),
        disableSlashCommands: Boolean(slashChk?.checked),
      };
      const payload = {
        targetRunner: runNow ? "antigravity" : (laneSel?.value || job.targetRunner || "antigravity"),
        params: paramsPatch,
        runNow: Boolean(runNow),
      };
      if (job.jobType === "custom" && briefIn && briefIn.value.trim()) {
        payload.customBrief = briefIn.value.trim();
      }
      const endpoint = isFailed || runNow
        ? `/api/research/queue/${encodeURIComponent(job.id)}/retry`
        : `/api/research/queue/${encodeURIComponent(job.id)}/params`;
      try {
        const res = await fetch(endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-Aibo-Actor": "founder" },
          body: JSON.stringify(payload),
        });
        const out = await res.json();
        if (!res.ok || !out.ok) {
          _toast(out.error || "Failed to update job parameters.", "err");
          return;
        }
        dlg.close();
        _toast(
          runNow
            ? `Updated ${job.id} (${paramsPatch.model || recModel || "auto"}) & launched Antigravity runner.`
            : `Saved updated CLI parameters for ${job.id}.`,
          "ok"
        );
        if (callbacks?.onReloadDecisionState) await callbacks.onReloadDecisionState();
        renderQueueView(ctx, callbacks);
      } catch (err) {
        _toast(`Update failed: ${err.message}`, "err");
      }
    };

    form.onsubmit = async (e) => {
      e.preventDefault();
      await submitTweaks(true);
    };
    if (saveOnlyBtn) {
      saveOnlyBtn.onclick = async () => {
        await submitTweaks(false);
      };
    }

    if (typeof dlg.showModal === "function") dlg.showModal();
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
        metaEl.textContent = `${j.id} · ${_humanizeToken(j.jobType)} · ${_laneLabel(j.targetRunner)} · ${_humanizeToken(j.status)} · Attempts ${j.attempts}/${j.maxAttempts}`;
      }

      const beforeSc = cs.beforeScores || {};
      const afterSc = cs.afterScores || {};
      const hasScoreDelta = Object.keys(afterSc).length > 0;

      bodyEl.innerHTML = `
        <div class="chip-grid">
          <span class="mono-tag ${_statusTone(j.status)}">${_esc(ctx, _humanizeToken(j.status))}</span>
          <span class="mono-tag">${_esc(ctx, _laneLabel(j.targetRunner))}</span>
          <span class="mono-tag">Source: ${_esc(ctx, _humanizeToken(j.source || "manual"))}${j.chainDepth ? ` ↳ d${j.chainDepth}` : ""}</span>
          ${j.outboxRelPath ? `<span class="mono-tag tag-cyan">${_esc(ctx, j.outboxRelPath)}</span>` : ""}
          ${j.claimedBy ? `<span class="mono-tag">Worker: ${_esc(ctx, j.claimedBy)}</span>` : ""}
        </div>

        ${j.errorMessage ? `
          <div class="kt-conflict-box mono mt-12">
            <div>${_ico("x", 12)} ${_esc(ctx, j.errorMessage)}</div>
            <div class="mt-8"><button type="button" class="btn btn-sm btn-ai mono" id="rjtTweakRetryBtn">${_ico("sliders", 12)} Tweak CLI Params &amp; Retry</button></div>
          </div>` : ""}

        ${alerts.length ? `
          <div class="mt-12">
            <div class="subhead mono">Alerts (${alerts.length})</div>
            ${alerts.map((al) => `
              <div class="${al.severity === "high" ? "kt-conflict-box" : "alert-banner alert-amber"} mt-8">
                <div><strong>${_esc(ctx, al.title || _humanizeToken(al.code))}</strong> ${al.acknowledged ? `<span class="mono-tag">Acknowledged</span>` : `<span class="mono-tag tag-crimson">Unread</span>`}</div>
                <div class="mt-4">${_esc(ctx, al.message || "")}</div>
              </div>
            `).join("")}
          </div>` : ""}

        ${hasScoreDelta ? `
          <div class="kt-score-strip mt-12">
            <div class="kt-score-box"><span class="mono-dim">Market Pull</span><strong class="mono">${beforeSc.market_pull ?? "—"} &rarr; ${afterSc.market_pull ?? "—"}</strong></div>
            <div class="kt-score-box"><span class="mono-dim">Personal Edge</span><strong class="mono">${beforeSc.personal_edge ?? "—"} &rarr; ${afterSc.personal_edge ?? "—"}</strong></div>
            <div class="kt-score-box"><span class="mono-dim">Confidence</span><strong class="mono">${beforeSc.confidence ?? "—"}% &rarr; ${afterSc.confidence ?? "—"}%</strong></div>
            <div class="kt-score-box"><span class="mono-dim">Committed</span><strong class="mono">${cs.committedEvidenceCount ?? 0} atoms · ${cs.createdOpportunitiesCount ?? 0} ideas</strong></div>
          </div>` : ""}

        <div class="mt-16">
          <div class="subhead mono">Execution &amp; MCP Consultation Timeline (${events.length})</div>
          <div class="rq-trace-list mt-8">
            ${events.length ? events.map((ev) => `
              <div class="rq-trace-row ${ev.eventType === "mcp_consult" ? "is-consult" : ""}">
                <span class="mono-tag ${ev.eventType === "mcp_consult" ? "tag-cyan" : (ev.eventType === "committed" ? "tag-emerald" : (ev.eventType === "failed" ? "tag-crimson" : ""))}">${_esc(ctx, _humanizeToken(ev.eventType))}</span>
                <span class="micro-meta">${_esc(ctx, _shortTime(ev.createdAt))} · ${_esc(ctx, ev.actor)}</span>
                <div class="rq-trace-msg">${_esc(ctx, ev.message)}</div>
              </div>
            `).join("") : `<div class="mono-dim">No events logged yet.</div>`}
          </div>
        </div>

        ${j.resultRaw ? `
          <details class="mt-12" open>
            <summary class="micro-meta" style="cursor:pointer">Research Summary &amp; Output</summary>
            <pre class="help-code-block mt-8" style="max-height:240px;overflow:auto">${_esc(ctx, j.resultRaw)}</pre>
          </details>` : ""}

        ${j.promptText ? `
          <details class="mt-12">
            <summary class="micro-meta" style="cursor:pointer">Compiled Prompt Sent</summary>
            <pre class="help-code-block mt-8" style="max-height:240px;overflow:auto">${_esc(ctx, j.promptText)}</pre>
          </details>` : ""}
      `;
      document.getElementById("rjtTweakRetryBtn")?.addEventListener("click", () => {
        dlg.close();
        openTweakJobModal(ctx, j.id, callbacks);
      });
    } catch (err) {
      bodyEl.innerHTML = `<div class="kt-conflict-box mono">Failed to load job trace: ${_esc(ctx, err.message)}</div>`;
    }
  }

  async function renderQueueView(ctx, callbacks) {
    const host = document.getElementById("queueViewHost");
    if (!host) return;
    const seq = ++queueUiState._renderSeq;

    // Instant first paint from cached/workspace state so #/queue never flashes blank while /api/research/workers resolves
    _paintQueueView(host, ctx, callbacks, queueUiState.lastData, queueUiState.lastWorkers);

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

    if (seq !== queueUiState._renderSeq) return;
    _paintQueueView(host, ctx, callbacks, qData, wData);
  }

  function _paintQueueView(host, ctx, callbacks, qData, wData) {

    const jobs = (qData && qData.jobs) || [];
    const oppMap = new Map((ctx?.state?.candidates || []).map((c) => [c.id, c.name || c.title || c.id]));
    const humanizeOppText = (rawText) => {
      let s = String(rawText || "");
      for (const [oid, title] of oppMap.entries()) {
        if (oid && title && oid !== title && s.includes(oid)) {
          s = s.split(oid).join(title);
        }
      }
      return s;
    };
    const workspaceEvidence = (ctx?.state?.evidenceLedger || []).filter(
      (ev) => ev && (ev.scope === "workspace" || ev.opportunityId === "__workspace__")
    );
    const activeIdeasForLink = (ctx?.state?.candidates || []).filter(
      (c) => c && String(c.oppStatus || "").toLowerCase() !== "killed" && c.reviewStatus !== "dismissed"
    );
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
    const agyModels = Array.isArray(wData?.agyModels) ? wData.agyModels : [];
    const recAgyModel = String(wData?.recommendedAgyModel || "").trim();
    const agyDatalistHtml = `
      <datalist id="agyModelsDatalist">
        ${agyModels.map((m) => `<option value="${_esc(ctx, m.id)}">${_esc(ctx, m.label || m.id)}</option>`).join("")}
      </datalist>
    `;

    const launchpadHtml = `
      <section class="rq-launchpad ${filtered.length ? "mt-16" : ""}" aria-label="Dual-Lane Research Launchpad">
        <div class="rq-launchpad-grid">
          <article class="panel rq-lane-card rq-lane-gemini">
            <div class="rq-lane-head">
              <div class="chip-grid">
                <span class="mono-tag tag-emerald">GEMINI APP (OUTBOX)</span>
                <span class="mono-tag">Primary · Conserves Credits</span>
              </div>
            </div>
            <h2 class="rq-lane-title">${_ico("copy", 15)} Gemini Mac App (Outbox)</h2>
            <p class="panel-sub">Zero-credit batch research using your connected local bridge folder.</p>
            <ol class="rq-lane-steps">
              <li>Queue high-VoI gaps from any Idea card or add a custom research brief.</li>
              <li>Copy the compiled batch prompt below and paste it into Gemini Mac App.</li>
              <li>Drop the output file into Inbox — Aibo auto-ingests evidence and scores to SQLite.</li>
            </ol>
            <div class="rq-lane-actions">
              <button type="button" class="btn btn-sm btn-primary mono" data-rq-copy-batch="1">${_ico("copy", 13)} Copy Gemini App Prompt</button>
            </div>
          </article>

          <article class="panel rq-lane-card rq-lane-agy">
            <div class="rq-lane-head">
              <div class="chip-grid">
                <span class="mono-tag tag-cyan">Antigravity (MCP)</span>
                <span class="mono-tag">${summary.todayAntigravity ?? 0}/${cfg.maxAntigravityJobsPerDay ?? 3} Daily Cap</span>
              </div>
            </div>
            <h2 class="rq-lane-title">${_ico("sparkle", 15)} Antigravity MCP Autopilot</h2>
            <p class="panel-sub">High-leverage deep synthesis, contradiction checks, and live MCP tool execution.</p>
            <ol class="rq-lane-steps">
              <li>Use this lane for complex multi-idea synthesis and verification runs.</li>
              <li>Trigger eligible queued jobs on demand via <code>agy -p</code> with full MCP trace logging.</li>
              <li>Enforce daily quota caps in <strong>Rules</strong> to protect credits.</li>
            </ol>
            <div class="rq-lane-actions">
              <button type="button" class="btn btn-sm btn-ai mono" data-rq-run-agy="1">${_ico("play", 12)} Run Antigravity Now</button>
              <button type="button" class="btn btn-sm btn-ghost mono" data-rq-open-rules="1">${_ico("sliders", 12)} Quota Rules</button>
            </div>
          </article>
        </div>

        <details class="rq-tech-paths mt-12">
          <summary class="mono">Technical Bridge Paths</summary>
          <div class="rq-tech-paths-body mono">
            <div><span class="mono-dim">Pending Outbox:</span> <code>research_bridge/outbox/pending/</code></div>
            <div><span class="mono-dim">Auto-Ingest Inbox:</span> <code>research_bridge/inbox/</code></div>
            <div><span class="mono-dim">Batch Queue Index:</span> <code>research_bridge/outbox/QUEUE_INDEX.md</code></div>
          </div>
        </details>
      </section>
    `;

    host.innerHTML = `
      ${agyDatalistHtml}
      <div class="section-head section-head-compact">
        <div>
          <h1 id="queueViewHeading" tabindex="-1">Research Queue &amp; Auto-Pilot</h1>
          <p class="panel-sub">Dual-lane autonomous loop — <strong>Gemini Mac App (Outbox/Inbox)</strong> is primary to conserve Antigravity credits; <strong>Antigravity MCP</strong> handles high-leverage deep runs.</p>
        </div>
        <div class="head-actions">
          <button type="button" class="btn btn-sm btn-ghost mono" id="rqCustomJobBtn">${_ico("plus", 12)} Custom Job</button>
          <button type="button" class="btn btn-sm ${cfg.enabled ? "btn-primary" : "btn-ghost"} mono" id="rqAutopilotToggleBtn">${_ico("sparkle", 13)} Autopilot: ${cfg.enabled ? "On" : "Off"}</button>
          <button type="button" class="btn btn-sm btn-ghost mono" id="rqAutopilotSettingsBtn">${_ico("sliders", 13)} Rules</button>
        </div>
      </div>

      <div class="rq-status-strip mt-12">
        <div class="rq-stat-pill">
          <span class="mono-dim">Gemini App Outbox</span>
          <strong class="mono">${summary.byRunner?.gemini_app ?? 0} pending</strong>
        </div>
        <div class="rq-stat-pill">
          <span class="mono-dim">Antigravity MCP Lane</span>
          <strong class="mono">${(summary.byRunner?.antigravity ?? 0) + (summary.byRunner?.any ?? 0)} pending · ${summary.todayAntigravity ?? 0}/${cfg.maxAntigravityJobsPerDay ?? 3} today</strong>
        </div>
        <div class="rq-stat-pill">
          <span class="mono-dim">Daily Budget</span>
          <strong class="mono">${summary.todayTotal ?? 0}/${cfg.maxJobsPerDay ?? 12} jobs</strong>
        </div>
        <div class="rq-stat-pill">
          <span class="mono-dim">Runtime Readiness</span>
          <div class="chip-grid" style="margin-top:2px">
            <span class="mono-tag ${mcpReady ? "tag-emerald" : "tag-amber"}">MCP ${mcpReady ? "OK" : "Setup"}</span>
            <span class="mono-tag ${sidecarReady ? "tag-emerald" : "tag-amber"}">Sidecar ${sidecarReady ? "Installed" : "Setup"}</span>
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
              <div class="field">
                <label for="apModel">AGY Model Override</label>
                <input type="text" id="apModel" list="agyModelsDatalist" placeholder="${_esc(ctx, recAgyModel ? `Auto (${recAgyModel})` : "Auto (auto-detect via agy models)")}" value="${_esc(ctx, cfg.model || "")}" />
                <div class="micro-meta mt-4">${recAgyModel ? `Auto-resolves to <code>${_esc(ctx, recAgyModel)}</code> when blank.` : "Auto-detects from <code>agy models</code> when blank."}</div>
              </div>
            </div>
            <div class="chip-grid mt-12">
              <label class="toggle-pill mono"><input type="checkbox" id="apRuleVoi" ${cfg.autoEnqueueTopVoiGaps !== false ? "checked" : ""} /><span>Auto-queue top VoI desk gaps</span></label>
              <label class="toggle-pill mono"><input type="checkbox" id="apRuleThoughts" ${cfg.autoEnqueueRawThoughts !== false ? "checked" : ""} /><span>Auto-synthesize raw thoughts (3+)</span></label>
              <label class="toggle-pill mono"><input type="checkbox" id="apRulePatterns" ${cfg.autoEnqueuePatternScan !== false ? "checked" : ""} /><span>Periodic portfolio pattern scan</span></label>
              <label class="toggle-pill mono"><input type="checkbox" id="apRuleChain" ${cfg.autoChainRecommendedGaps !== false ? "checked" : ""} /><span>Chain recommended desk gaps</span></label>
              <label class="toggle-pill mono"><input type="checkbox" id="apRuleOutbox" ${cfg.syncOutboxMarkdown !== false ? "checked" : ""} /><span>Mirror prompts to outbox/</span></label>
              <label class="toggle-pill mono"><input type="checkbox" id="apRuleCircuitDefects" name="autoEnqueueCircuitDefects" ${cfg.autoEnqueueCircuitDefects !== false ? "checked" : ""} /><span>Rule 4: Auto-Enqueue Circuit Defects</span></label>
              <label class="toggle-pill mono rq-rule4-limit" for="apCircuitDefectLimit">
                <span>Rule 4 Defect Limit</span>
                <input type="number" id="apCircuitDefectLimit" name="circuitDefectLimit" min="0" max="20" step="1" value="${Math.max(0, Math.min(20, Number(cfg.circuitDefectLimit ?? 3)))}" />
              </label>
            </div>
            <div class="dialog-actions mt-12">
              <button type="submit" class="btn btn-sm btn-primary mono">Save Auto-Pilot Rules</button>
            </div>
          </form>
          ${queueUiState.lastPlanPreview ? `
            <div class="mt-12 kv-box" id="rqAutopilotPlanPreview">
              <div class="micro-meta rq-plan-head">
                <span>Autopilot Dry-Run Preview (${queueUiState.lastPlanPreview.plannedCount} picks · ${queueUiState.lastPlanPreview.headroom} daily headroom)</span>
                <span class="mono-tag ${cfg.autoEnqueueCircuitDefects !== false ? "tag-cyan" : ""}" id="rqRule4StatusBadge">Rule 4: ${cfg.autoEnqueueCircuitDefects !== false ? `Active (${Math.max(0, Math.min(20, Number(cfg.circuitDefectLimit ?? 3)))} max)` : "Paused"}</span>
              </div>
              <ul class="copilot-list mt-8">
                ${(queueUiState.lastPlanPreview.planned || []).map((p) => {
                  const defectKind = p.defectType || p.defectCode || (p.rule === "circuit_defect" ? "Circuit Defect" : "") || (/SPOF|OPEN_NO_DEMAND|CASH_STALLED|circuit defect/i.test(`${p.title || ""} ${p.reason || ""}`) ? "Circuit Defect" : "");
                  const defectTag = defectKind ? ` <span class="mono-tag tag-amber">Rule 4 · ${_esc(ctx, _humanizeToken(defectKind))}</span>` : "";
                  return `<li><span class="mono-tag">${_esc(ctx, _humanizeToken(p.jobType))}</span>${defectTag} <strong>${_esc(ctx, p.title)}</strong> — <span class="mono-dim">${_esc(ctx, p.reason || "")}</span></li>`;
                }).join("") || `<li class="mono-dim">No new autopilot jobs needed right now.</li>`}
              </ul>
            </div>` : ""}
        </section>` : ""}

      ${alerts.length ? `
        <section class="panel mt-12 rq-alerts-panel">
          <div class="panel-head">
            <div>
              <h2>${_ico("alert", 15)} Unread Autonomous Research Alerts (${alerts.length})</h2>
              <p class="panel-sub">Results auto-committed to SQLite. Review Verified collisions and kill recommendations below.</p>
            </div>
            <button type="button" class="btn btn-sm btn-ghost mono" id="rqAckAllAlertsBtn">Acknowledge All</button>
          </div>
          <div class="mt-8" style="display:flex;flex-direction:column;gap:8px">
            ${alerts.map((al) => {
              const alOppName = al.opportunityId ? (oppMap.get(al.opportunityId) || "") : "";
              const cleanTitle = humanizeOppText(al.title || "");
              const cleanMsg = humanizeOppText(al.message || "");
              return `
              <div class="${al.severity === "high" ? "kt-conflict-box" : "alert-banner alert-amber"} rq-alert-row">
                <div style="flex:1">
                  <div class="chip-grid">
                    <span class="mono-tag ${al.severity === "high" ? "tag-crimson" : "tag-amber"}">${_esc(ctx, _humanizeToken(al.code || "Alert"))}</span>
                    <strong>${_esc(ctx, cleanTitle)}</strong>
                  </div>
                  <div class="mt-4">${_esc(ctx, cleanMsg)}</div>
                </div>
                <div class="head-actions">
                  ${al.opportunityId ? `<button type="button" class="btn btn-sm btn-ghost mono" data-rq-open-opp="${_esc(ctx, al.opportunityId)}" title="Open ${_esc(ctx, alOppName || al.opportunityId)}">Open ${alOppName ? _esc(ctx, alOppName.slice(0, 26)) : "Idea"}</button>` : ""}
                  ${al.code === "RECOMMEND_KILL" && al.opportunityId ? `<button type="button" class="btn btn-sm btn-danger mono" data-rq-kill-opp="${_esc(ctx, al.opportunityId)}">Review &amp; Kill</button>` : ""}
                  <button type="button" class="btn btn-sm btn-ghost mono" data-rq-ack-job="${_esc(ctx, al.jobId)}" data-rq-ack-id="${_esc(ctx, al.id || "")}">Ack</button>
                </div>
              </div>`;
            }).join("")}
          </div>
        </section>` : ""}

      ${workspaceEvidence.length ? `
        <section class="panel mt-12" id="rqWorkspaceEvidencePanel" aria-labelledby="rqWorkspaceEvHeading">
          <div class="panel-head">
            <div>
              <h2 id="rqWorkspaceEvHeading">${_ico("book", 15)} Workspace Research Findings (Unlinked · ${workspaceEvidence.length})</h2>
              <p class="panel-sub">Standalone regulatory, pricing, and ecosystem findings ingested without a specific idea. Link them to one or more ideas to boost confidence &amp; VoI scoring.</p>
            </div>
          </div>
          <div class="mt-8" style="display:flex;flex-direction:column;gap:8px">
            ${workspaceEvidence.map((ev) => {
              const confTone = ev.confidence === "Verified" ? "tag-emerald" : (ev.confidence === "Contradicted" ? "tag-crimson" : "tag-amber");
              return `
                <article class="kv-box rq-ws-ev-card" data-ws-ev-id="${_esc(ctx, ev.id)}">
                  <div class="rq-job-head">
                    <div class="chip-grid">
                      <span class="mono-tag ${confTone}">${_esc(ctx, ev.confidence || "Assumed")}</span>
                      <span class="mono-tag">${_esc(ctx, _humanizeToken(ev.category || "regulatory"))}</span>
                      <span class="mono-tag tag-cyan">Risk ${Number(ev.riskWeight || 3)}/5</span>
                      ${ev.sourceUrl ? `<a class="mono-tag" href="${_esc(ctx, ev.sourceUrl)}" target="_blank" rel="noopener noreferrer">Source ↗</a>` : ""}
                    </div>
                    <button type="button" class="btn btn-xs btn-primary mono" data-rq-ev-link-toggle="${_esc(ctx, ev.id)}">Link to Idea(s)</button>
                  </div>
                  <div class="mt-4">${_esc(ctx, ev.claim || "")}</div>
                  <div class="mt-8 hidden" data-rq-ev-link-box="${_esc(ctx, ev.id)}">
                    <div data-rq-ev-picker="${_esc(ctx, ev.id)}"></div>
                    <div class="head-actions mt-8">
                      <button type="button" class="btn btn-xs btn-primary mono" data-rq-ev-link-save="${_esc(ctx, ev.id)}">Save Idea Links</button>
                      <button type="button" class="btn btn-xs btn-ghost mono" data-rq-ev-link-cancel="${_esc(ctx, ev.id)}">Cancel</button>
                    </div>
                  </div>
                </article>
              `;
            }).join("")}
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
          const oppLabel = j.opportunityId ? (oppMap.get(j.opportunityId) || j.opportunityId) : "";
          const cs = j.commitSummary || {};
          const jp = (j.params && typeof j.params === "object") ? j.params : {};
          const isActive = ["queued", "leased", "running"].includes(j.status);
          const isFailed = ["failed", "dead_letter", "cancelled"].includes(j.status);
          const cliParamChips = [
            jp.model ? `<span class="mono-tag">model: ${_esc(ctx, jp.model)}</span>` : "",
            jp.effort ? `<span class="mono-tag">effort: ${_esc(ctx, jp.effort)}</span>` : "",
            jp.mode ? `<span class="mono-tag">mode: ${_esc(ctx, jp.mode)}</span>` : "",
            jp.timeoutSec && Number(jp.timeoutSec) !== 420 ? `<span class="mono-tag">${Number(jp.timeoutSec)}s</span>` : "",
          ].filter(Boolean).join("");
          return `
            <article class="panel rq-job-card">
              <div class="rq-job-head">
                <div class="chip-grid" style="align-items:center">
                  <span class="mono-tag ${_statusTone(j.status)}">${_esc(ctx, _humanizeToken(j.status))}</span>
                  <span class="mono-tag">${_esc(ctx, _humanizeToken(j.jobType))}</span>
                  <span class="mono-tag ${j.targetRunner === "antigravity" ? "tag-cyan" : "tag-emerald"}">${_esc(ctx, _laneLabel(j.targetRunner))}</span>
                  <span class="mono-tag">Priority ${Number(j.priority || 0).toFixed(0)}</span>
                  <span class="mono-tag">${_esc(ctx, _humanizeToken(j.source || "manual"))}${j.chainDepth ? ` ↳ d${j.chainDepth}` : ""}</span>
                  ${cliParamChips}
                  ${j.unreadAlertsCount ? `<span class="mono-tag tag-crimson">${_ico("alert", 12)} ${j.unreadAlertsCount} Alert${j.unreadAlertsCount === 1 ? "" : "s"}</span>` : ""}
                </div>
                <div class="head-actions">
                  ${j.status === "queued" ? `
                    <button type="button" class="btn btn-sm btn-ghost mono" data-rq-toggle-lane="${_esc(ctx, j.id)}" data-rq-next-lane="${j.targetRunner === "gemini_app" ? "antigravity" : "gemini_app"}">
                      ${_ico("refresh", 12)} ${j.targetRunner === "gemini_app" ? "Move to Antigravity" : "Move to Gemini App"}
                    </button>
                    <button type="button" class="btn btn-sm btn-ghost mono" data-rq-tweak="${_esc(ctx, j.id)}" title="Edit CLI model, effort, mode &amp; timeout">${_ico("sliders", 12)} Params</button>
                    <button type="button" class="btn btn-sm btn-ai mono" data-rq-run-job="${_esc(ctx, j.id)}" title="Run this job immediately with Antigravity (agy)">${_ico("play", 12)} Run w/ AGY</button>
                  ` : ""}
                  ${isActive ? `<button type="button" class="btn btn-sm btn-ghost mono" data-rq-cancel="${_esc(ctx, j.id)}">Cancel</button>` : ""}
                  ${isFailed ? `
                    <button type="button" class="btn btn-sm btn-ai mono" data-rq-tweak="${_esc(ctx, j.id)}" title="Adjust AGY model, effort, mode or timeout before retrying">${_ico("sliders", 12)} Tweak &amp; Retry</button>
                    <button type="button" class="btn btn-sm btn-primary mono" data-rq-retry="${_esc(ctx, j.id)}">${_ico("refresh", 12)} Retry</button>
                  ` : ""}
                  <button type="button" class="btn btn-sm btn-ghost mono" data-rq-trace="${_esc(ctx, j.id)}">Trace</button>
                </div>
              </div>
              <div class="mt-8">
                <strong class="rq-job-title">${_esc(ctx, j.title || j.id)}</strong>
                ${j.opportunityId ? `<button type="button" class="btn-link mono" style="margin-left:8px" data-rq-open-opp="${_esc(ctx, j.opportunityId)}" title="Open ${_esc(ctx, oppLabel)} (${_esc(ctx, j.opportunityId)})">${_esc(ctx, oppLabel)} ↗</button>` : ""}
              </div>
              <div class="micro-meta mt-4">
                <code>${_esc(ctx, j.id)}</code> · Created ${_esc(ctx, _shortTime(j.createdAt))}
                ${j.outboxRelPath ? ` · Outbox: <code>${_esc(ctx, j.outboxRelPath)}</code>` : ""}
                ${j.status === "completed" ? ` · Committed: ${cs.committedEvidenceCount ?? 0} atoms, ${cs.createdOpportunitiesCount ?? 0} ideas, ${cs.contradictionsFlagged ?? 0} contradictions` : ""}
                ${j.errorMessage ? ` · <span style="color:var(--crimson)">${_esc(ctx, j.errorMessage.slice(0, 120))}</span>` : ""}
              </div>
            </article>
          `;
        }).join("") : ""}
      </div>
      ${launchpadHtml}
    `;

    // Bind events
    const handleCopyGeminiBatch = async () => {
      const ok = await _copyText(batchPrompt);
      _toast(ok ? "Copied Gemini Mac App batch prompt (mount research_bridge/)." : "Could not copy — open Trace or research_bridge/outbox/QUEUE_INDEX.md.", ok ? "ok" : "warn");
    };
    const handleRunAntigravityNow = async () => {
      const res = await fetch("/api/research/queue/run-now", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ runner: "agy" }),
      });
      const out = await res.json();
      _toast(out.alreadyRunning ? "Antigravity worker is already running." : "Launched Antigravity worker on eligible MCP lane jobs.", "info");
    };

    document.getElementById("rqCustomJobBtn")?.addEventListener("click", () => openCustomResearchModal(ctx, callbacks));
    host.querySelectorAll("[data-rq-copy-batch]").forEach((btn) => btn.addEventListener("click", handleCopyGeminiBatch));
    host.querySelectorAll("[data-rq-run-agy]").forEach((btn) => btn.addEventListener("click", handleRunAntigravityNow));
    host.querySelectorAll("[data-rq-custom-job]").forEach((btn) => btn.addEventListener("click", () => openCustomResearchModal(ctx, callbacks)));
    host.querySelectorAll("[data-rq-open-rules]").forEach((btn) => btn.addEventListener("click", () => {
      queueUiState.showAutopilotPanel = true;
      _paintQueueView(host, ctx, callbacks, queueUiState.lastData, queueUiState.lastWorkers);
    }));
    document.getElementById("rqAutopilotToggleBtn")?.addEventListener("click", async () => {
      const nextEnabled = !cfg.enabled;
      const res = await fetch("/api/research/autopilot", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled: nextEnabled }),
      });
      if (res.ok) {
        const out = await res.json().catch(() => ({}));
        const savedCfg = out?.autopilotConfig || { ...cfg, enabled: nextEnabled };
        queueUiState.lastData = { ...(queueUiState.lastData || {}), autopilotConfig: savedCfg };
        if (ctx?.state) ctx.state.autopilotConfig = savedCfg;
        _paintQueueView(host, ctx, callbacks, queueUiState.lastData, queueUiState.lastWorkers);
        _toast(`Auto-Pilot ${savedCfg.enabled ? "enabled" : "paused"}.`, "ok");
        if (callbacks?.onReloadDecisionState) await callbacks.onReloadDecisionState();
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
      const rawDefectLimit = Number(document.getElementById("apCircuitDefectLimit")?.value ?? 3);
      const circuitDefectLimit = Number.isFinite(rawDefectLimit) ? Math.max(0, Math.min(20, Math.round(rawDefectLimit))) : 3;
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
        autoEnqueueCircuitDefects: Boolean(document.getElementById("apRuleCircuitDefects")?.checked),
        circuitDefectLimit,
      };
      const res = await fetch("/api/research/autopilot", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      if (res.ok) {
        const out = await res.json().catch(() => ({}));
        const savedCfg = out?.autopilotConfig || { ...cfg, ...patch };
        queueUiState.lastData = { ...(queueUiState.lastData || {}), autopilotConfig: savedCfg };
        if (ctx?.state) ctx.state.autopilotConfig = savedCfg;
        _paintQueueView(host, ctx, callbacks, queueUiState.lastData, queueUiState.lastWorkers);
        _toast("Saved Auto-Pilot & quota rules.", "ok");
        if (callbacks?.onReloadDecisionState) await callbacks.onReloadDecisionState();
      }
    });

    const mountPickerFn = ctx?.mountMultiPicker || root.AiboMultiPicker?.mount;
    host.querySelectorAll("[data-rq-ev-link-toggle]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const evId = btn.dataset.rqEvLinkToggle;
        const box = host.querySelector(`[data-rq-ev-link-box="${evId}"]`);
        const pickerHost = host.querySelector(`[data-rq-ev-picker="${evId}"]`);
        if (!box) return;
        const opening = box.classList.contains("hidden");
        box.classList.toggle("hidden", !opening);
        if (opening && pickerHost && !pickerHost._aiboPicker && typeof mountPickerFn === "function") {
          mountPickerFn(pickerHost, {
            items: activeIdeasForLink.map((c) => ({
              key: c.id,
              label: c.name || c.id,
              sublabel: c.track || "",
              group: "idea"
            })),
            selectedKeys: [],
            placeholder: "Search ideas to link this finding…",
            emptyText: "No active ideas found."
          });
        }
      });
    });
    host.querySelectorAll("[data-rq-ev-link-cancel]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const box = host.querySelector(`[data-rq-ev-link-box="${btn.dataset.rqEvLinkCancel}"]`);
        if (box) box.classList.add("hidden");
      });
    });
    host.querySelectorAll("[data-rq-ev-link-save]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const evId = btn.dataset.rqEvLinkSave;
        const pickerHost = host.querySelector(`[data-rq-ev-picker="${evId}"]`);
        const selectedIds = pickerHost?._aiboPicker?.getSelectedKeys ? pickerHost._aiboPicker.getSelectedKeys() : [];
        if (!selectedIds.length) {
          _toast("Select at least one idea to link.", "warn");
          return;
        }
        if (typeof ctx?.linkEvidenceToOpportunities === "function") {
          const out = await ctx.linkEvidenceToOpportunities(evId, selectedIds);
          if (out && out.ok) {
            renderQueueView(callbacks?.getFreshCtx?.() || ctx, callbacks);
          }
        }
      });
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
    host.querySelectorAll("[data-rq-tweak]").forEach((btn) => {
      btn.addEventListener("click", () => openTweakJobModal(ctx, btn.dataset.rqTweak, callbacks));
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
