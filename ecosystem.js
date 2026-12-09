(function (root) {
  "use strict";

  const VALID_ROLES = [];
  const ENTITY_SCORE_DIMS = [];
  const WEIGHT_PRESETS = {};

  const localState = {
    roleFilter: "all",
    outreachFilter: "all",
    ideaFilter: "all",
    searchQuery: "",
    weightPreset: "balanced",
    compareIds: new Set()
  };

  const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
  let controlsBound = false;
  let tableSortBound = false;
  let latestCtx = null;

  function replaceArrayInPlace(target, next) {
    target.splice(0, target.length, ...(Array.isArray(next) ? next : []));
  }

  function replaceObjectInPlace(target, next) {
    for (const k of Object.keys(target)) delete target[k];
    if (next && typeof next === "object") Object.assign(target, next);
  }

  function configureMeta(meta) {
    if (!meta || typeof meta !== "object") return;
    const eco = meta.ecosystemRules || {};

    replaceArrayInPlace(VALID_ROLES, eco.validRoles || []);
    replaceArrayInPlace(ENTITY_SCORE_DIMS, eco.entityScoreDimensions || []);
    replaceObjectInPlace(WEIGHT_PRESETS, eco.weightPresets || {});

    if (!WEIGHT_PRESETS[localState.weightPreset]) {
      const firstKey = Object.keys(WEIGHT_PRESETS)[0];
      if (firstKey) localState.weightPreset = firstKey;
    }

    if (typeof document !== "undefined") {
      const escape = (v) =>
        String(v ?? "")
          .replace(/&/g, "&amp;")
          .replace(/</g, "&lt;")
          .replace(/>/g, "&gt;")
          .replace(/"/g, "&quot;");

      const weightSel = document.getElementById("ecoWeightPreset");
      if (weightSel && Object.keys(WEIGHT_PRESETS).length) {
        weightSel.innerHTML = Object.entries(WEIGHT_PRESETS)
          .map(([k, v]) => `<option value="${escape(k)}">${escape(v.label)}</option>`)
          .join("");
        weightSel.value = localState.weightPreset;
      }

      const rolePills = document.getElementById("ecoRolePills");
      if (rolePills && VALID_ROLES.length) {
        rolePills.innerHTML =
          `<button type="button" class="filter-btn ${localState.roleFilter === "all" ? "active" : ""} mono" data-eco-role="all">ALL</button>` +
          VALID_ROLES.map(
            (r) =>
              `<button type="button" class="filter-btn ${localState.roleFilter === r ? "active" : ""} mono" data-eco-role="${escape(r)}">${escape(r.toUpperCase())}</button>`
          ).join("");
      }
    }
  }

  function getActiveWeights(presetKey = localState.weightPreset) {
    const firstPreset = Object.values(WEIGHT_PRESETS)[0];
    const preset = WEIGHT_PRESETS[presetKey] || WEIGHT_PRESETS.balanced || firstPreset;
    return (preset && preset.weights) || {
      priceValue: 0.25,
      reliability: 0.25,
      responsiveness: 0.15,
      moqFlex: 0.15,
      proximitySafety: 0.20
    };
  }

  function getActiveDims() {
    if (ENTITY_SCORE_DIMS.length) return ENTITY_SCORE_DIMS;
    return [
      { key: "priceValue", short: "P", label: "Price Value (1–5)", min: 1, max: 5, default: 3 },
      { key: "reliability", short: "R", label: "Reliability / SLA (1–5)", min: 1, max: 5, default: 3 },
      { key: "responsiveness", short: "S", label: "Responsiveness (1–5)", min: 1, max: 5, default: 3 },
      { key: "moqFlex", short: "M", label: "Low-MoQ Flex (1–5)", min: 1, max: 5, default: 3 },
      { key: "proximitySafety", short: "L", label: "Proximity & Safety (1–5)", min: 1, max: 5, default: 3 }
    ];
  }

  function computeEntityScore(ent, presetKey = localState.weightPreset) {
    const w = getActiveWeights(presetKey);
    const dims = getActiveDims();
    const s = (ent && ent.scores) || {};
    let weighted = 0;
    for (const d of dims) {
      const def = Number(d.default ?? 3);
      const val = Number(s[d.key] ?? def);
      weighted += val * Number(w[d.key] ?? 0);
    }
    return Math.round(Math.max(20, Math.min(100, weighted * 20)));
  }

  function renderScaleBars(scores) {
    const s = scores || {};
    const dims = getActiveDims();
    return `<div class="scale-mini-strip" title="${dims.map((d) => d.label).join(" · ")}">
      ${dims
        .map((d) => {
          const minV = Number(d.min ?? 1);
          const maxV = Number(d.max ?? 5);
          const v = Math.max(minV, Math.min(maxV, Number(s[d.key] ?? d.default ?? 3)));
          const cls = v >= 4 ? "high" : v === 3 ? "mid" : "low";
          return `<div class="scale-mini-col"><span>${d.short || d.key.slice(0, 1).toUpperCase()}</span><div class="scale-bar"><i class="${cls}" style="height:${v * 20}%"></i></div></div>`;
        })
        .join("")}
    </div>`;
  }

  function bindTableSort(table) {
    if (!table || tableSortBound) return;
    tableSortBound = true;
    const tbody = table.tBodies[0];
    const status = document.getElementById("ecosystemSortStatus");

    const sortBy = (button) => {
      const th = button.closest("th");
      if (!th) return;
      const direction = th.getAttribute("aria-sort") === "ascending" ? "descending" : "ascending";
      for (const header of table.tHead.rows[0].cells) header.removeAttribute("aria-sort");
      th.setAttribute("aria-sort", direction);

      const type = th.dataset.type || "text";
      const idx = th.cellIndex;
      const factor = direction === "ascending" ? 1 : -1;
      const val = (row) => row.cells[idx]?.dataset?.value ?? row.cells[idx]?.textContent?.trim() ?? "";

      const rows = Array.from(tbody.rows).sort((a, b) => {
        if (type === "number") return factor * (Number(val(a) || 0) - Number(val(b) || 0));
        return factor * collator.compare(val(a), val(b));
      });

      const reorder = () => {
        for (const r of rows) {
          if (typeof tbody.moveBefore === "function") tbody.moveBefore(r, null);
          else tbody.appendChild(r);
        }
      };

      if (typeof table.startViewTransition === "function") {
        table.startViewTransition(reorder);
      } else {
        reorder();
      }
      if (status) status.textContent = `Sorted by ${button.textContent.trim()}, ${direction}, ${rows.length} rows`;
    };

    table.addEventListener("command", (event) => {
      if (event.command === "--sort" && event.source) sortBy(event.source);
    });

    if (!("commandForElement" in HTMLButtonElement.prototype)) {
      table.tHead.querySelectorAll('button[command="--sort"]').forEach((btn) => {
        btn.addEventListener("click", () => sortBy(btn));
      });
    }
  }

  function renderComparisonPanel(ctx, entities) {
    const panel = document.getElementById("ecosystemComparePanel");
    if (!panel) return;
    const picked = entities.filter((e) => localState.compareIds.has(e.id));
    if (picked.length < 2) {
      panel.classList.add("hidden");
      panel.innerHTML = "";
      return;
    }

    panel.classList.remove("hidden");
    const scales = getActiveDims();
    const activePreset = WEIGHT_PRESETS[localState.weightPreset] || Object.values(WEIGHT_PRESETS)[0] || { label: "BALANCED" };
    const colWidth =
      picked.length === 2 ? "repeat(2, minmax(0,1fr))" : picked.length === 3 ? "repeat(3, minmax(0,1fr))" : "repeat(4, minmax(0,1fr))";

    panel.innerHTML = `
      <div class="panel-head">
        <div>
          <h2>Multi-Scale Head-to-Head Comparator (${picked.length} Selected)</h2>
          <p class="panel-sub">Active Rubric: <strong>${ctx.escapeHtml(activePreset.label)}</strong></p>
        </div>
        <button type="button" class="btn btn-sm btn-ghost mono" id="ecoClearCmpBtn">CLEAR_COMPARE</button>
      </div>
      <div class="compare-grid" style="grid-template-columns:${colWidth}">
        ${picked
          .map((e) => {
            const total = computeEntityScore(e);
            const bars = scales
              .map((sc) => {
                const v = Math.max(Number(sc.min ?? 1), Math.min(Number(sc.max ?? 5), Number(e.scores?.[sc.key] ?? sc.default ?? 3)));
                return `
                  <div class="cmp-bar-row">
                    <div class="cmp-bar-head mono"><span>${ctx.escapeHtml(sc.label)}</span><span>${v}/5</span></div>
                    <div class="hairline-track"><div class="hairline-fill" style="width:${v * 20}%;background:${v >= 4 ? "var(--emerald)" : v === 3 ? "var(--cyan)" : "var(--amber)"}"></div></div>
                  </div>`;
              })
              .join("");

            return `
              <div class="compare-card">
                <div class="audit-top">
                  <span class="mono-tag tag-cyan">${ctx.escapeHtml((e.role || "Entity").toUpperCase())}</span>
                  <span class="mono-pill ${total >= 80 ? "tag-emerald" : "tag-amber"}">${total}/100</span>
                </div>
                <h3 style="margin:6px 0 4px">${ctx.escapeHtml(e.name)}</h3>
                <div class="mono-dim" style="font-size:11px">${ctx.escapeHtml(e.location || "")} · ${ctx.escapeHtml(e.corridor || "Direct")}</div>
                <div class="kv-box mt-8"><span class="kv-k">PRODUCT / REQUIREMENT</span>${ctx.escapeHtml(e.productOrReq || "—")}</div>
                <div class="cmp-metrics mono mt-8">
                  <span>MOQ: ${ctx.escapeHtml(e.moqQty || "—")}</span>
                  <span>BAND: ${ctx.escapeHtml(e.priceBand || "—")}</span>
                  <span>LEAD: ${e.leadTimeDays || "—"}d</span>
                </div>
                <div class="mt-8" style="display:flex;flex-direction:column;gap:6px">${bars}</div>
                ${e.notes ? `<div class="mono-dim mt-8" style="font-size:11px">Note: ${ctx.escapeHtml(e.notes)}</div>` : ""}
              </div>`;
          })
          .join("")}
      </div>
    `;

    document.getElementById("ecoClearCmpBtn")?.addEventListener("click", () => {
      localState.compareIds.clear();
      renderEcosystem(ctx);
    });
  }

  function renderEcosystem(ctx) {
    latestCtx = ctx;
    const entities = ctx.state.entities || [];
    const ideaMap = new Map((ctx.state.candidates || []).map((c) => [c.id, c]));

    if (!controlsBound) {
      controlsBound = true;
      document.getElementById("ecoRolePills")?.addEventListener("click", (e) => {
        const btn = e.target.closest("[data-eco-role]");
        if (!btn) return;
        localState.roleFilter = btn.dataset.ecoRole;
        document.querySelectorAll("#ecoRolePills [data-eco-role]").forEach((b) => {
          const act = b.dataset.ecoRole === localState.roleFilter;
          b.classList.toggle("active", act);
          b.setAttribute("aria-pressed", String(act));
        });
        renderEcosystem(latestCtx);
      });

      document.getElementById("ecoOutreachPills")?.addEventListener("click", (e) => {
        const btn = e.target.closest("[data-eco-outreach]");
        if (!btn) return;
        localState.outreachFilter = btn.dataset.ecoOutreach;
        document.querySelectorAll("#ecoOutreachPills [data-eco-outreach]").forEach((b) => {
          const act = b.dataset.ecoOutreach === localState.outreachFilter;
          b.classList.toggle("active", act);
          b.setAttribute("aria-pressed", String(act));
        });
        renderEcosystem(latestCtx);
      });

      document.getElementById("ecoSearchInput")?.addEventListener("input", (e) => {
        localState.searchQuery = e.target.value.trim().toLowerCase();
        renderEcosystem(latestCtx);
      });

      document.getElementById("ecoIdeaFilter")?.addEventListener("change", (e) => {
        localState.ideaFilter = e.target.value;
        renderEcosystem(latestCtx);
      });

      document.getElementById("ecoWeightPreset")?.addEventListener("change", (e) => {
        localState.weightPreset = e.target.value;
        renderEcosystem(latestCtx);
      });

      document.getElementById("addEntityBtn")?.addEventListener("click", () => {
        latestCtx.onOpenEntityModal(
          null,
          localState.ideaFilter !== "all" ? localState.ideaFilter : null,
          localState.roleFilter !== "all" ? localState.roleFilter : VALID_ROLES[0] || "Supplier"
        );
      });
    }

    const ideaSel = document.getElementById("ecoIdeaFilter");
    if (ideaSel) {
      const cands = ctx.state.candidates || [];
      const capped = cands.length <= 250
        ? cands
        : (() => {
            const pick = [];
            const seen = new Set();
            for (const c of cands) {
              if (c.id === localState.ideaFilter || c.reviewStatus === "shortlisted") {
                pick.push(c);
                seen.add(c.id);
              }
            }
            for (const c of cands) {
              if (pick.length >= 250) break;
              if (!seen.has(c.id)) {
                pick.push(c);
                seen.add(c.id);
              }
            }
            return pick;
          })();
      ideaSel.innerHTML =
        `<option value="all">ALL_IDEAS (${cands.length})</option>` +
        capped
          .map(
            (c) =>
              `<option value="${ctx.escapeHtml(c.id)}">${ctx.escapeHtml(
                c.name.split("·")[0].trim() + " — " + c.name.split("·").slice(1).join("·").trim().slice(0, 34)
              )}</option>`
          )
          .join("");
      ideaSel.value = localState.ideaFilter;
    }

    const weightSel = document.getElementById("ecoWeightPreset");
    if (weightSel && !weightSel.options.length && Object.keys(WEIGHT_PRESETS).length) {
      weightSel.innerHTML = Object.entries(WEIGHT_PRESETS)
        .map(([k, v]) => `<option value="${ctx.escapeHtml(k)}">${ctx.escapeHtml(v.label)}</option>`)
        .join("");
    }
    if (weightSel && WEIGHT_PRESETS[localState.weightPreset]) {
      weightSel.value = localState.weightPreset;
    }

    const w = getActiveWeights(localState.weightPreset);
    const legendEl = document.getElementById("ecoWeightReadout");
    if (legendEl) {
      legendEl.textContent = `WEIGHTS: PRICE ${Math.round((w.priceValue || 0) * 100)}% · RELIAB ${Math.round(
        (w.reliability || 0) * 100
      )}% · SPEED ${Math.round((w.responsiveness || 0) * 100)}% · MOQ ${Math.round(
        (w.moqFlex || 0) * 100
      )}% · HYD_SAFE ${Math.round((w.proximitySafety || 0) * 100)}%`;
    }

    const isBuyerRole = (e) => ["Buyer", "Integrator"].includes(e.role);
    const getOutreachBucket = (e) => {
      if (!isBuyerRole(e)) return "supply";
      const st = String(e.status || "Not Sent").trim();
      if (!st || st === "Not Sent") return "not_sent";
      const mtOk = root.VentureEngine && typeof root.VentureEngine.isMomTestVerified === "function"
        ? root.VentureEngine.isMomTestVerified(e)
        : false;
      if (st === "Pilot / LOI" || ((st === "Pain Confirmed" || st === "Spec & Price Confirmed") && mtOk)) {
        return "verified";
      }
      return "contacted";
    };

    let filtered = entities.filter((e) => {
      if (localState.roleFilter !== "all" && e.role !== localState.roleFilter) return false;
      if (localState.outreachFilter !== "all") {
        if (!isBuyerRole(e) || getOutreachBucket(e) !== localState.outreachFilter) return false;
      }
      if (localState.ideaFilter !== "all" && !(e.linkedIdeaIds || []).includes(localState.ideaFilter)) return false;
      if (localState.searchQuery) {
        const hay = `${e.name || ""} ${e.role || ""} ${e.location || ""} ${e.corridor || ""} ${e.productOrReq || ""} ${e.notes || ""} ${e.status || ""}`.toLowerCase();
        if (!hay.includes(localState.searchQuery)) return false;
      }
      return true;
    });

    filtered = [...filtered].sort((a, b) => computeEntityScore(b) - computeEntityScore(a));

    const supplyCnt = entities.filter((e) => ["Supplier", "Vendor", "Distributor"].includes(e.role)).length;
    const buyerEntities = entities.filter(isBuyerRole);
    const buyerCnt = buyerEntities.length;
    const notSentCnt = buyerEntities.filter((e) => getOutreachBucket(e) === "not_sent").length;
    const contactedCnt = buyerEntities.filter((e) => getOutreachBucket(e) === "contacted").length;
    const verifiedCnt = buyerEntities.filter((e) => getOutreachBucket(e) === "verified").length;
    const avgScore = filtered.length
      ? Math.round(filtered.reduce((acc, e) => acc + computeEntityScore(e), 0) / filtered.length)
      : 0;
    const topHubs = [...entities]
      .filter((e) => (e.linkedIdeaIds || []).length > 0)
      .sort((a, b) => (b.linkedIdeaIds || []).length - (a.linkedIdeaIds || []).length || computeEntityScore(b) - computeEntityScore(a))
      .slice(0, 2);

    const stripEl = document.getElementById("ecoKpiStrip");
    if (stripEl) {
      stripEl.className = "harness-strip eco-harness-strip";
      stripEl.innerHTML = `
        <div class="harness-cell"><span class="harness-k mono">SUPPLY_CHAIN</span><span class="harness-v mono">${supplyCnt} SUP/VEN/DIST</span></div>
        <div class="harness-cell ${notSentCnt > contactedCnt + verifiedCnt ? "warn" : ""}">
          <span class="harness-k mono">BUYER_FUNNEL (${buyerCnt})</span>
          <span class="harness-v mono">${notSentCnt} NOT_SENT · ${contactedCnt} ACTIVE · ${verifiedCnt} MOM✓</span>
        </div>
        <div class="harness-cell"><span class="harness-k mono">AVG_WEIGHTED_SCORE</span><span class="harness-v mono">${avgScore}/100 (${filtered.length} SHOWN)</span></div>
        <div class="harness-cell">
          <span class="harness-k mono">TOP_HUB_ENTITIES</span>
          <span class="harness-v mono">${
            topHubs.length
              ? topHubs.map((h) => `${ctx.escapeHtml(h.name.split("(")[0].trim().slice(0, 18))} (${(h.linkedIdeaIds || []).length})`).join(" · ")
              : "—"
          }</span>
        </div>
      `;
    }

    const tbody = document.getElementById("ecosystemTableBody");
    const table = document.getElementById("ecosystemTable");
    bindTableSort(table);

    if (tbody) {
      if (!filtered.length) {
        tbody.innerHTML = `<tr><td colspan="11" class="mono-dim">NO_MATCHING_ENTITIES // ADJUST FILTERS OR CLICK + ADD_ENTITY</td></tr>`;
      } else {
        tbody.innerHTML = filtered
          .map((e) => {
            const score = computeEntityScore(e);
            const checked = localState.compareIds.has(e.id) ? "checked" : "";
            const roleStr = e.role || "Supplier";
            const roleTone =
              roleStr === "Supplier"
                ? "tag-cyan"
                : roleStr === "Buyer"
                  ? "tag-emerald"
                  : roleStr === "Integrator"
                    ? "tag-amber"
                    : "";
            const linkedIds = e.linkedIdeaIds || [];
            const linkedCount = linkedIds.length;
            const leverageBadge = linkedCount >= 2
              ? `<span class="mono-tag ${linkedCount >= 10 ? "tag-emerald" : "tag-cyan"} eco-leverage-badge">UNLOCKS ${linkedCount} IDEAS</span>`
              : linkedCount === 1
                ? `<span class="mono-tag eco-leverage-badge">1 IDEA</span>`
                : "";
            const outreachBadge = isBuyerRole(e)
              ? (() => {
                  const bkt = getOutreachBucket(e);
                  const stLbl = String(e.status || "Not Sent").toUpperCase();
                  if (bkt === "verified") return `<span class="mono-tag tag-emerald">MOM✓ · ${ctx.escapeHtml(stLbl)}</span>`;
                  if (bkt === "contacted") return `<span class="mono-tag tag-cyan">${ctx.escapeHtml(stLbl)}</span>`;
                  return `<span class="mono-tag tag-amber">NOT_SENT</span>`;
                })()
              : "";
            const ideaLinks = linkedIds
              .slice(0, 2)
              .map((iid) => {
                const c = ideaMap.get(iid);
                const fullName = c ? c.name.split("·")[0].trim() : iid;
                const shortCode = fullName.length > 28 ? `${fullName.slice(0, 26)}…` : fullName;
                return `<a class="mono-tag tag-cyan eco-idea-chip" href="#/ideas/${encodeURIComponent(iid)}" title="${ctx.escapeHtml(c ? c.name : iid)}">${ctx.escapeHtml(shortCode)}</a>`;
              })
              .join(" ");
            const overflowNote = linkedCount > 2 ? `<span class="mono-dim eco-overflow-note">+${linkedCount - 2} more</span>` : "";
            const safeHref = ctx.safeUrl(e.url);

            return `
              <tr>
                <td data-label="CMP"><input type="checkbox" data-eco-cmp="${ctx.escapeHtml(e.id)}" ${checked} aria-label="Select ${ctx.escapeHtml(e.name)} for comparison" /></td>
                <td data-label="ENTITY" data-value="${ctx.escapeHtml(e.name)}">
                  <strong>${ctx.escapeHtml(e.name)}</strong>
                  <div class="task-sub">${ctx.escapeHtml(e.location || "")}${e.corridor ? ` · ${ctx.escapeHtml(e.corridor)}` : ""}</div>
                </td>
                <td data-label="ROLE" data-value="${ctx.escapeHtml(roleStr)}">
                  <div class="chip-grid">
                    <span class="mono-tag ${roleTone}">${ctx.escapeHtml(roleStr.toUpperCase())}</span>
                    ${outreachBadge}
                  </div>
                </td>
                <td data-label="SPEC" class="task-title-cell">
                  ${ctx.escapeHtml(e.productOrReq || "—")}
                  ${safeHref ? `<div class="task-sub"><a href="${ctx.escapeHtml(safeHref)}" target="_blank" rel="noopener noreferrer">REFERENCE_URL ↗</a></div>` : ""}
                </td>
                <td data-label="MOQ" class="mono">${ctx.escapeHtml(e.moqQty || "—")}</td>
                <td data-label="PRICE" class="mono" data-value="${Number(e.minUnitPrice || 0)}">
                  ${ctx.escapeHtml(e.priceBand || "TBD")}
                  <div class="task-sub">Min ${ctx.formatCurrency(e.minUnitPrice || 0)}</div>
                </td>
                <td data-label="LEAD" class="mono" data-value="${Number(e.leadTimeDays || 999)}">${e.leadTimeDays || "—"}d</td>
                <td data-label="SCALES">${renderScaleBars(e.scores)}</td>
                <td data-label="SCORE" class="mono" data-value="${score}">
                  <span class="mono-pill ${score >= 80 ? "tag-emerald" : score >= 65 ? "tag-cyan" : "tag-amber"}">${score}</span>
                </td>
                <td data-label="IDEAS" data-value="${linkedCount}">
                  <div class="chip-grid">${leverageBadge} ${ideaLinks || `<span class="mono-dim">—</span>`} ${overflowNote}</div>
                </td>
                <td data-label="ACT">
                  <button type="button" class="btn btn-sm btn-ghost mono" data-eco-edit="${ctx.escapeHtml(e.id)}">EDIT</button>
                  <button type="button" class="btn btn-sm btn-danger mono" data-eco-del="${ctx.escapeHtml(e.id)}">✕</button>
                </td>
              </tr>`;
          })
          .join("");

        tbody.querySelectorAll("[data-eco-cmp]").forEach((cb) => {
          cb.addEventListener("change", () => {
            if (cb.checked) {
              if (localState.compareIds.size >= 4) {
                cb.checked = false;
                return;
              }
              localState.compareIds.add(cb.dataset.ecoCmp);
            } else {
              localState.compareIds.delete(cb.dataset.ecoCmp);
            }
            renderComparisonPanel(ctx, entities);
          });
        });

        tbody.querySelectorAll("[data-eco-edit]").forEach((btn) => {
          btn.addEventListener("click", () => ctx.onOpenEntityModal(btn.dataset.ecoEdit, null));
        });

        tbody.querySelectorAll("[data-eco-del]").forEach((btn) => {
          btn.addEventListener("click", () => {
            localState.compareIds.delete(btn.dataset.ecoDel);
            ctx.onDeleteEntity(btn.dataset.ecoDel);
          });
        });
      }
    }

    renderComparisonPanel(ctx, entities);
  }

  root.VentureEcosystem = {
    renderEcosystem,
    computeEntityScore,
    configureMeta,
    VALID_ROLES,
    ENTITY_SCORE_DIMS,
    WEIGHT_PRESETS
  };
})(typeof globalThis !== "undefined" ? globalThis : this);
