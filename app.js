(function () {
  "use strict";

  const Engine = window.VentureEngine;
  const Spline = window.VentureSpline;
  const CacheStore = window.VentureCache;
  const Atlas = window.VentureAtlas;
  const IdeaDetail = window.VentureIdeaDetail;
  const Resources = window.VentureResources;
  const Ecosystem = window.VentureEcosystem;
  const DecisionUI = window.VentureDecisionUI;
  const KnowledgeUI = window.VentureKnowledgeUI;
  const QueueUI = window.VentureQueueUI;
  const WikiUI = window.VentureWikiUI;
  const DemoTour = window.VentureDemoTour;
  const SEED = window.VENTURE_SEED;
  const LOCAL_STORAGE_KEY = "aibo_v1_state";
  const SCHEME_KEY = "aibo_color_scheme";
  const CACHE_TTL_MS = 30 * 60 * 1000; // 30 minutes

  function createEmptyStateShell() {
    return {
      schemaVersion: 4,
      createdAt: null,
      activeLockCandidateId: null,
      profile: {},
      candidates: [],
      resources: [],
      ecosystemEntities: [],
      entities: [],
      buyers: [],
      experiments: [],
      ledger: [],
      ideaNotes: [],
      beliefUpdates: [],
      selfGraph: Engine && Engine.getDefaultSelfGraph ? Engine.getDefaultSelfGraph() : {},
      evidenceLedger: [],
      validationBets: [],
      thoughts: [],
      ideaLinks: [],
      circuitFlows: [],
      canvasLayouts: {},
      safeguards: [],
      circuitBreakerQuestions: [],
      coherenceAudit: [],
      outreachScripts: [],
      weeklyRetros: [],
      focusLog: {
        knowledgeHrs: 0,
        validationHrs: 0,
        entries: []
      }
    };
  }

  let activeMeta = {};
  let activeCapabilities = null;
  let activeSeed = createEmptyStateShell();
  let state = createEmptyStateShell();
  let hygieneReport = null;
  let resourceGraph = null;
  let decisionState = null;
  let hygieneIndex = {
    available: false,
    generatedAt: null,
    wedges: [],
    wedgeById: new Map(),
    wedgeByIdeaId: new Map(),
    suspectByIdeaId: new Map(),
    correlations: [],
    correlationsByIdeaId: new Map(),
    resourceFamilies: [],
    nearDuplicates: [],
    highSimDuplicates: []
  };
  let storageMode = "local-storage"; // "local-disk" | "local-storage"
  let saveTimer = null;
  let taskFilter = "all";
  let taskShowGraveyard = false;
  let pendingResolveBet = null;
  let selectedTaskKey = "";
  let selectedPrepChannel = "vendor";
  let userSelectedPrepChannel = false;
  let lastPrepTaskKey = "";
  let taskCandFilter = "all";
  let candFilter = "all";
  let candSort = "effective";
  let activeIdeaDetailId = null;
  let activeResourceHighlightId = null;
  let quickViewCandidateId = null;
  let stateRevision = 0;
  let evalCache = { key: "", list: [] };
  let cachedResourceRepo = null;
  let cachedResourceRepoRev = -1;
  let activeTabKey = "dashboard";
  let taskPageLimit = 100;
  let bgHydrateToken = 0;
  let bgPollTimer = null;
  const dirtyTabs = new Set(["dashboard", "thoughts", "patterns", "ideas", "resources", "ecosystem", "tasks", "telemetry", "queue", "idea-detail"]);
  const ovMatrixState = { x: "rawScore", y: "grossMarginPct", color: "track", zoom: 1, panX: 0, panY: 0, controlsBound: false, lastEvaluated: [] };

  // Previous spline point caches for G2 quintic smoothstep morphing
  const prevSplinePoints = {
    focus: null,
    ready: null,
    cash: null,
    signal: null,
    sim: null
  };

  // ---------- UTILITIES ----------
  function cloneDeep(obj) {
    if (obj === undefined || obj === null) return obj;
    return structuredClone(obj);
  }

  function escapeHtml(value) {
    return String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  const _currencySymbolCache = new Map();
  let _supportedCurrenciesCache = null;

  function _resolveCurrencySymbol(code, fallbackSym = "$") {
    const clean = String(code || "USD").trim().toUpperCase();
    if (_currencySymbolCache.has(clean)) return _currencySymbolCache.get(clean);
    let sym = fallbackSym || clean;
    try {
      const parts = new Intl.NumberFormat("en", {
        style: "currency",
        currency: clean,
        currencyDisplay: "narrowSymbol"
      }).formatToParts(0);
      const curPart = parts.find((p) => p.type === "currency");
      if (curPart && curPart.value) sym = curPart.value;
    } catch (_) {
      sym = clean === "USD" ? "$" : clean;
    }
    _currencySymbolCache.set(clean, sym);
    return sym;
  }

  function getSupportedCurrencies() {
    if (_supportedCurrenciesCache) return _supportedCurrenciesCache;
    const rawPresets = Array.isArray(activeMeta?.founderConstraints?.currencyPresets)
      ? activeMeta.founderConstraints.currencyPresets
      : [
          { code: "USD", label: "US Dollar", locale: "en-US", defaultFxToUsd: 1.0 },
          { code: "EUR", label: "Euro", locale: "de-DE", defaultFxToUsd: 0.92 },
          { code: "GBP", label: "British Pound", locale: "en-GB", defaultFxToUsd: 0.79 },
          { code: "CAD", label: "Canadian Dollar", locale: "en-CA", defaultFxToUsd: 1.38 },
          { code: "AUD", label: "Australian Dollar", locale: "en-AU", defaultFxToUsd: 1.54 },
          { code: "SGD", label: "Singapore Dollar", locale: "en-SG", defaultFxToUsd: 1.34 },
          { code: "JPY", label: "Japanese Yen", locale: "ja-JP", defaultFxToUsd: 150.0 },
          { code: "CHF", label: "Swiss Franc", locale: "de-CH", defaultFxToUsd: 0.88 },
          { code: "AED", label: "UAE Dirham", locale: "en-AE", defaultFxToUsd: 3.67 }
        ];
    const presets = [];
    const seen = new Set();
    let displayNames = null;
    try {
      if (typeof Intl !== "undefined" && typeof Intl.DisplayNames === "function") {
        displayNames = new Intl.DisplayNames(["en"], { type: "currency" });
      }
    } catch (_) {}
    for (const p of rawPresets) {
      const code = String(p?.code || "").trim().toUpperCase();
      if (!/^[A-Z]{3}$/.test(code) || seen.has(code)) continue;
      seen.add(code);
      const sym = _resolveCurrencySymbol(code, code === "USD" ? "$" : code);
      const rawDefFx = Number(p?.defaultFxToUsd ?? p?.defaultFx);
      presets.push({
        code,
        symbol: sym,
        label: String(p?.label || displayNames?.of?.(code) || code),
        locale: p?.locale || undefined,
        defaultFxToUsd: Number.isFinite(rawDefFx) && rawDefFx > 0 ? rawDefFx : 1.0,
        isPreset: true
      });
    }
    const others = [];
    try {
      if (typeof Intl !== "undefined" && typeof Intl.supportedValuesOf === "function") {
        for (const rawCode of Intl.supportedValuesOf("currency")) {
          const code = String(rawCode || "").trim().toUpperCase();
          if (!/^[A-Z]{3}$/.test(code) || seen.has(code)) continue;
          seen.add(code);
          const sym = _resolveCurrencySymbol(code, code);
          const name = displayNames?.of?.(code) || code;
          others.push({
            code,
            symbol: sym,
            label: String(name),
            locale: undefined,
            defaultFxToUsd: 1.0,
            isPreset: false
          });
        }
      }
    } catch (_) {}
    others.sort((a, b) => a.code.localeCompare(b.code));
    _supportedCurrenciesCache = { presets, others, all: [...presets, ...others] };
    return _supportedCurrenciesCache;
  }

  function getCurrencyCfg() {
    const base = Engine && typeof Engine.getCurrencyConfig === "function"
      ? Engine.getCurrencyConfig()
      : { code: "USD", symbol: "$", locale: "en-US", atlasUnit: "$k", atlasDivisor: 1000 };
    const rawCode = String(state?.selfGraph?.currencyCode || base.code || "USD").trim().toUpperCase();
    const code = /^[A-Z]{3}$/.test(rawCode) ? rawCode : "USD";
    const rawFx = Number(state?.selfGraph?.fxRateToUsd);
    const fxRateToUsd = code === "USD"
      ? (Number.isFinite(rawFx) && rawFx > 0 ? rawFx : 1.0)
      : (Number.isFinite(rawFx) && rawFx > 0 ? rawFx : 1.0);
    const presetList = Array.isArray(activeMeta?.founderConstraints?.currencyPresets)
      ? activeMeta.founderConstraints.currencyPresets
      : [];
    const preset = presetList.find((p) => String(p?.code || "").toUpperCase() === code) || null;
    const symbol = code === "USD" ? (base.symbol || "$") : _resolveCurrencySymbol(code, code);
    const locale = code === "USD" ? (base.locale || "en-US") : (preset?.locale || undefined);
    return {
      ...base,
      code,
      symbol,
      locale,
      fxRateToUsd,
      atlasUnit: `${symbol}k`
    };
  }

  function toDisplayMoney(usdVal, decimals = 2) {
    const n = Number(usdVal);
    if (!Number.isFinite(n)) return 0;
    const fx = getCurrencyCfg().fxRateToUsd || 1;
    if (Math.abs(fx - 1) < 1e-9) return n;
    const factor = 10 ** Math.max(0, Math.min(4, Number(decimals) || 0));
    return Math.round(n * fx * factor) / factor;
  }

  function fromDisplayMoney(displayVal, decimals = 2) {
    const n = Number(displayVal);
    if (!Number.isFinite(n)) return 0;
    const fx = getCurrencyCfg().fxRateToUsd || 1;
    if (Math.abs(fx - 1) < 1e-9) return n;
    const factor = 10 ** Math.max(0, Math.min(4, Number(decimals) || 0));
    return Math.round((n / fx) * factor) / factor;
  }

  function formatCurrency(num) {
    const cfg = getCurrencyCfg();
    const raw = Number(num) || 0;
    const localVal = Math.round(raw * (cfg.fxRateToUsd || 1));
    if (cfg.code === "USD" && Math.abs((cfg.fxRateToUsd || 1) - 1) < 1e-9) {
      const sign = localVal < 0 ? "-" : "";
      return sign + cfg.symbol + Math.abs(localVal).toLocaleString(cfg.locale || "en-US");
    }
    try {
      return new Intl.NumberFormat(cfg.locale, {
        style: "currency",
        currency: cfg.code,
        currencyDisplay: "narrowSymbol",
        maximumFractionDigits: 0
      }).format(localVal);
    } catch (_) {
      const sign = localVal < 0 ? "-" : "";
      return sign + cfg.symbol + Math.abs(localVal).toLocaleString("en-US");
    }
  }

  function formatCurrencyK(num) {
    const cfg = getCurrencyCfg();
    const raw = Number(num) || 0;
    const localVal = raw * (cfg.fxRateToUsd || 1);
    if (cfg.code === "USD" && Math.abs((cfg.fxRateToUsd || 1) - 1) < 1e-9) {
      const div = Number(cfg.atlasDivisor || 1000) || 1000;
      const sign = localVal < 0 ? "-" : "";
      return sign + cfg.symbol + (Math.abs(localVal) / div).toFixed(1) + "k";
    }
    try {
      return new Intl.NumberFormat(cfg.locale, {
        style: "currency",
        currency: cfg.code,
        currencyDisplay: "narrowSymbol",
        notation: "compact",
        maximumFractionDigits: 1
      }).format(localVal);
    } catch (_) {
      const sign = localVal < 0 ? "-" : "";
      return sign + cfg.symbol + (Math.abs(localVal) / 1000).toFixed(1) + "k";
    }
  }

  function syncCurrencyLabels() {
    if (typeof document === "undefined") return;
    const cfg = getCurrencyCfg();
    document.querySelectorAll("[data-cur-sym]").forEach((el) => {
      el.textContent = cfg.symbol;
    });
  }

  function resolveIdeaTitle(ideaId, fallbackObj = null) {
    if (fallbackObj && typeof fallbackObj === "object") {
      const nm = fallbackObj.name || fallbackObj.title;
      if (nm && String(nm).trim()) return String(nm).trim();
    }
    if (ideaId) {
      const found = (state.candidates || []).find((c) => c.id === ideaId);
      if (found && found.name) return String(found.name);
    }
    return String(ideaId || "Idea");
  }

  function todayISO() {
    return new Date().toISOString().slice(0, 10);
  }

  function timeHHMMSS(iso) {
    const d = iso ? new Date(iso) : new Date();
    return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
  }

  function parseSpeedDays(text) {
    const m = String(text || "").match(/\d+/);
    return m ? Number(m[0]) : 999;
  }

  function safeUrl(url) {
    const s = String(url || "").trim();
    if (!s) return "";
    if (/^(https?:\/\/|\.\.\/|\/)/i.test(s)) return s;
    return "";
  }

  function setSyncPill(mode, text) {
    const pill = document.getElementById("syncPill");
    const label = document.getElementById("syncPillText");
    pill.className = "status-chip " + (mode === "ok" ? "sync-ok" : "sync-warn");
    pill.title = text;
    label.textContent = text;
  }

  const HUMANIZE_LABEL_MAP = {
    LIVING_FLOOR: "Living Floor",
    SAFE_TARGET: "Target Surplus",
    OP_ALIVE_ONLY: "Ops Break-Even",
    BELOW_OP: "Below Break-Even",
    DEFICIT: "Deficit",
    STRONG_CONTENDER: "Strong Contender",
    SOLID_DESK_VERIFIED: "Solid Desk Verified",
    NEEDS_PRICE_PROOF: "Needs Price Proof",
    MARGIN_OR_VOLUME_WATCH: "Margin / Volume Watch",
    KILL_STAGE2_OOL: "Stage-2 Out of Limits",
    KILL_HARD: "Hard Knockout",
    LOCK_READY: "L4 Lock Ready",
    SPEC_CONFIRMED: "L3 Spec Confirmed",
    VALIDATING: "L2 Validating",
    MISMATCH: "Profile Mismatch",
    WIP_CAP_LOCKED: "Shortlist Full",
    DISCOVERY_AND_CALIBRATION: "Discovery & Calibration",
    DISCOVERY_MODE: "Discovery Mode",
    FIELD_VALIDATION: "Field Validation",
    OUT_OF_LIMITS: "Out of Limits",
    META_IDEA: "Meta Idea"
  };

  function humanizeLabel(raw) {
    const s = String(raw || "").trim();
    if (!s) return "";
    if (HUMANIZE_LABEL_MAP[s]) return HUMANIZE_LABEL_MAP[s];
    if (/^[A-Za-z0-9]+(?:_[A-Za-z0-9]+)+$/.test(s) || /^[A-Z0-9_]+$/.test(s)) {
      return s
        .toLowerCase()
        .split("_")
        .filter(Boolean)
        .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
        .join(" ");
    }
    return s;
  }

  const ico = (name, size = 14) =>
    typeof window !== "undefined" && window.AiboIcons && typeof window.AiboIcons.svg === "function"
      ? window.AiboIcons.svg(name, { size })
      : "";

  const CFB_HIDDEN_TABS = new Set(["thoughts", "graveyard", "queue", "wiki", "resources", "ecosystem"]);

  function showVentureToast(msg, tone = "info") {
    if (typeof document === "undefined") return;
    const host = document.getElementById("aiboToastHost");
    if (!host) return;
    const validTone = ["ok", "warn", "error", "info"].includes(tone) ? tone : "info";
    while (host.children.length >= 4) {
      host.firstElementChild?.remove();
    }
    const toast = document.createElement("div");
    toast.className = `aibo-toast tone-${validTone}`;
    toast.setAttribute("role", validTone === "error" ? "alert" : "status");
    const span = document.createElement("span");
    span.textContent = String(msg ?? "");
    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "icon-close mono";
    closeBtn.setAttribute("aria-label", "Dismiss notification");
    closeBtn.innerHTML = ico("x", 12) || "×";
    let timer = null;
    const dismiss = () => {
      if (timer) clearTimeout(timer);
      toast.remove();
    };
    closeBtn.addEventListener("click", dismiss);
    toast.appendChild(span);
    toast.appendChild(closeBtn);
    host.appendChild(toast);
    timer = setTimeout(dismiss, 3000);
  }
  window.VentureToast = showVentureToast;

  function computeRunwayInfo(sg, profile) {
    const rawMonths = Number(sg?.runwayMonths);
    if (Number.isFinite(rawMonths) && rawMonths > 0) {
      const daysLeft = Math.max(0, Math.round(rawMonths * 30));
      const moText = Number.isInteger(rawMonths) ? String(rawMonths) : rawMonths.toFixed(1);
      return {
        months: rawMonths,
        daysLeft,
        pillLabel: `RUNWAY: ${moText} MO (${daysLeft}D)`,
        metaLabel: `${moText} mo (${daysLeft}d) left`
      };
    }
    const now = new Date();
    const endStr = profile?.runwayEnd || "2027-12-04";
    const end = new Date(endStr + "T00:00:00");
    const daysLeft = Math.max(0, Math.round((end.getTime() - now.getTime()) / 86400000));
    return {
      months: Math.max(0, Math.round((daysLeft / 30) * 10) / 10),
      daysLeft,
      pillLabel: `RUNWAY: ${daysLeft}D → ${endStr}`,
      metaLabel: `${daysLeft}d left`
    };
  }

  function getEffectiveSelfGraph() {
    const base = state.selfGraph || (Engine && Engine.getDefaultSelfGraph ? Engine.getDefaultSelfGraph() : {});
    if (!DecisionUI || !DecisionUI.filterState || !DecisionUI.filterState.initialized) return base;
    return {
      ...base,
      capitalCeiling: DecisionUI.filterState.capitalCeiling,
      weeklyHoursAvailable: DecisionUI.filterState.weeklyHoursAvailable,
      paybackHorizonDays: DecisionUI.filterState.paybackHorizonDays,
      riskTolerance: DecisionUI.filterState.riskTolerance
    };
  }

  let antiGoalsChipsExpanded = false;

  function renderActiveLimitsChips(sg) {
    const host = document.getElementById("dashProfileChips");
    if (!host) return;
    const eff = sg || getEffectiveSelfGraph();
    const capTxt = formatCurrency(eff.capitalCeiling ?? 25000);
    const hrsTxt = `${Number(eff.weeklyHoursAvailable ?? 20)}h/wk`;
    const payTxt = `${Number(eff.paybackHorizonDays ?? 60)}d payback`;
    const riskTxt = String(eff.riskTolerance || "balanced").replace(/^./, (c) => c.toUpperCase());
    const antiGoals = (Array.isArray(eff.antiGoals) ? eff.antiGoals : [])
      .map((ag) => (typeof ag === "object" ? (ag.name || ag.label || "") : String(ag || "")).trim())
      .filter(Boolean);
    const levCount =
      (Array.isArray(eff.verifiableSkills) ? eff.verifiableSkills.length : 0) +
      (Array.isArray(eff.ownedAssets) ? eff.ownedAssets.length : 0) +
      (Array.isArray(eff.socialAgency) ? eff.socialAgency.length : 0);

    const tags = [
      `<span class="mono-tag tag-cyan">Budget ≤ ${escapeHtml(capTxt)}</span>`,
      `<span class="mono-tag tag-cyan">Hours ≤ ${escapeHtml(hrsTxt)}</span>`,
      `<span class="mono-tag tag-cyan">Payback ≤ ${escapeHtml(payTxt)}</span>`,
      `<span class="mono-tag">Risk: ${escapeHtml(riskTxt)}</span>`
    ];
    if (levCount > 0) {
      tags.push(`<span class="mono-tag tag-emerald">${levCount} Leverage Assets</span>`);
    }
    const visibleAntiGoals = antiGoalsChipsExpanded ? antiGoals : antiGoals.slice(0, 4);
    visibleAntiGoals.forEach((label) => {
      tags.push(`<span class="mono-tag tag-amber">Avoid: ${escapeHtml(label)}</span>`);
    });
    if (antiGoals.length > 4) {
      const hiddenCount = antiGoals.length - 4;
      tags.push(
        `<button type="button" class="btn btn-xs btn-ghost mono" id="dashAntiGoalsMoreBtn" aria-expanded="${antiGoalsChipsExpanded ? "true" : "false"}">${antiGoalsChipsExpanded ? "Show less" : `+${hiddenCount} more`}</button>`
      );
    }
    if (eff.groundRealitiesNote && String(eff.groundRealitiesNote).trim()) {
      const note = String(eff.groundRealitiesNote).trim();
      tags.push(`<span class="mono-tag" title="${escapeHtml(note)}">Note: ${escapeHtml(note.length > 36 ? note.slice(0, 35) + "…" : note)}</span>`);
    }
    host.innerHTML = tags.join("");
    document.getElementById("dashAntiGoalsMoreBtn")?.addEventListener("click", () => {
      antiGoalsChipsExpanded = !antiGoalsChipsExpanded;
      renderActiveLimitsChips(eff);
    });
  }

  function humanizeProfileChips(profile, meta) {
    const p = profile || {};
    const cal = meta?.founderConstraints?.calibratorOptions || {};
    const lookup = (opts, val, fallbackMap) => {
      const clean = String(val || "").trim();
      if (!clean) return "Not set";
      const match = Array.isArray(opts) ? opts.find((o) => o.value === clean) : null;
      if (match && match.label) {
        return match.label.replace(/\s*\([^)]*\)\s*/g, "").trim();
      }
      return fallbackMap[clean] || clean.replace(/[-_]+/g, " ").replace(/\b\w/g, (ch) => ch.toUpperCase());
    };
    return [
      lookup(cal.salesMotion, p.salesMotion, {
        "direct-and-async": "Direct / Async Sales",
        "self-serve-online": "Self-Serve Online",
        "outbound-b2b": "Outbound B2B",
        "channel-partners": "Channel Partners"
      }),
      lookup(cal.domainScope, p.domainScope, {
        "open-scope": "Open Scope",
        "software-and-ai": "No Hardware (Software & AI)",
        "hardware-and-physical": "Hardware & Physical",
        "services-and-ops": "Services & Marketplaces"
      }),
      lookup(cal.cashBridge, p.cashBridge, {
        "pilot-to-product": "Paid Pilot → Product",
        "standardized-only": "Standardized Product Only",
        "service-bridge-first": "Service Bridge First"
      }),
      lookup(cal.handsOnStyle, p.handsOnStyle, {
        "full-stack-builder": "Full-Stack Builder",
        "software-ai-focus": "Software & AI Focus",
        "systems-and-hardware": "Hardware Prototyping",
        "commercial-and-ops": "Commercial & Ops"
      })
    ];
  }

  // ---------- META & SEED BOOT LOADERS ----------
  async function loadMetaBundle(forceRefresh = false) {
    if (!forceRefresh && CacheStore) {
      try {
        const cachedMeta = await CacheStore.get("meta_snapshot");
        if (cachedMeta && cachedMeta.data && CacheStore.isFresh(cachedMeta, CACHE_TTL_MS)) {
          fetch("/api/meta", { cache: "no-cache" })
            .then((r) => (r.ok ? r.json() : null))
            .then((p) => {
              if (p && p.ok && p.meta) CacheStore.set("meta_snapshot", p.meta, { source: "server" });
            })
            .catch(() => {});
          return cachedMeta.data;
        }
      } catch (_) {}
    }

    try {
      const res = await fetch(forceRefresh ? "/api/meta?refresh=1" : "/api/meta", { cache: forceRefresh ? "no-store" : "no-cache" });
      if (res.ok) {
        const payload = await res.json();
        if (payload && payload.ok && payload.meta && typeof payload.meta === "object") {
          if (CacheStore) CacheStore.set("meta_snapshot", payload.meta, { etag: res.headers.get("ETag"), source: "server" });
          return payload.meta;
        }
      }
    } catch (_) {}

    const metaFiles = {
      founderConstraints: "./meta/founder_constraints.json",
      knockouts: "./meta/knockouts.json",
      rubric: "./meta/rubric.json",
      coherenceRules: "./meta/coherence_rules.json",
      ecosystemRules: "./meta/ecosystem_rules.json",
      taxonomy: "./meta/taxonomy.json",
      narrativePolicy: "./meta/narrative_policy.json",
      circuitTemplates: "./meta/circuit_templates.json"
    };
    const entries = await Promise.all(
      Object.entries(metaFiles).map(async ([key, url]) => {
        try {
          const r = await fetch(url, { cache: "no-store" });
          if (r.ok) return [key, await r.json()];
        } catch (_) {}
        return [key, null];
      })
    );
    const bundle = {};
    for (const [k, v] of entries) {
      if (v && typeof v === "object") bundle[k] = v;
    }
    if (CacheStore && Object.keys(bundle).length) {
      CacheStore.set("meta_snapshot", bundle, { source: "static" });
    }
    return bundle;
  }

  async function loadCapabilitiesManifest(forceRefresh = false) {
    try {
      const url = forceRefresh ? "/api/capabilities?refresh=1" : "/api/capabilities";
      const res = await fetch(url, { cache: forceRefresh ? "no-store" : "no-cache" });
      if (res.ok) {
        const payload = await res.json();
        if (payload && typeof payload === "object") {
          return payload.capabilities || payload;
        }
      }
    } catch (_) {}
    try {
      const res = await fetch("./meta/capabilities.json", { cache: "no-store" });
      if (res.ok) return await res.json();
    } catch (_) {}
    return null;
  }

  async function fetchServerCacheStatus() {
    try {
      const res = await fetch("/api/cache/status", { cache: "no-store" });
      if (res.ok) {
        const out = await res.json();
        if (out && out.ok) return out;
      }
    } catch (_) {}
    return null;
  }

  async function checkServerHealth() {
    try {
      const healthRes = await fetch("/api/health", { cache: "no-store" });
      if (healthRes.ok) {
        const health = await healthRes.json();
        if (health && health.ok) return health;
      }
    } catch (_) {}
    return null;
  }

  async function loadSeedBundle(serverHealth) {
    const shell = SEED && typeof SEED === "object" ? cloneDeep(SEED) : createEmptyStateShell();
    const serverHasData = Boolean(serverHealth?.ok && Number(serverHealth.stats?.ideasCount || 0) > 0);
    const needsFallback = !serverHasData && (!serverHealth?.ok || !Array.isArray(shell.candidates) || shell.candidates.length === 0);
    if (needsFallback) {
      try {
        const res = await fetch("./data/seed_data.json", { cache: "no-store" });
        if (res.ok) {
          const jsonSeed = await res.json();
          if (jsonSeed && typeof jsonSeed === "object") {
            return { ...shell, ...jsonSeed };
          }
        }
      } catch (_) {}
    }
    return shell;
  }

  function hydrateMetaControls(meta) {
    if (!meta || typeof meta !== "object") return;
    const fc = meta.founderConstraints || {};
    const tax = meta.taxonomy || {};
    const eco = meta.ecosystemRules || {};

    const cal = fc.calibratorOptions || {};
    const fillSelect = (id, opts) => {
      const sel = document.getElementById(id);
      if (!sel || !Array.isArray(opts) || !opts.length) return;
      sel.innerHTML = opts
        .map((o) => `<option value="${escapeHtml(o.value)}">${escapeHtml(o.label)}</option>`)
        .join("");
    };
    fillSelect("profSalesMotion", cal.salesMotion);
    fillSelect("profDomainScope", cal.domainScope);
    fillSelect("profCashBridge", cal.cashBridge);
    fillSelect("profHandsOn", cal.handsOnStyle);

    const txGateSel = document.getElementById("txGate");
    if (txGateSel && Array.isArray(fc.budgetTranches) && fc.budgetTranches.length) {
      syncScaledTrancheUi();
    }

    const candTrackSel = document.getElementById("candTrack");
    if (candTrackSel && Array.isArray(tax.tracks) && tax.tracks.length) {
      candTrackSel.innerHTML = tax.tracks
        .map((t) => `<option value="${escapeHtml(t)}">${escapeHtml(t)}</option>`)
        .join("");
    }

    const entRoleSel = document.getElementById("entRole");
    if (entRoleSel && Array.isArray(eco.validRoles) && eco.validRoles.length) {
      const existingLabels = new Map(Array.from(entRoleSel.options).map((o) => [o.value, o.textContent]));
      entRoleSel.innerHTML = eco.validRoles
        .map((r) => `<option value="${escapeHtml(r)}">${escapeHtml(existingLabels.get(r) || r)}</option>`)
        .join("");
    }

    const expStatusSel = document.getElementById("expStatus");
    if (expStatusSel && Array.isArray(tax.experimentStatuses) && tax.experimentStatuses.length) {
      const existingLabels = new Map(Array.from(expStatusSel.options).map((o) => [o.value, o.textContent]));
      expStatusSel.innerHTML = tax.experimentStatuses
        .map((s) => `<option value="${escapeHtml(s)}">${escapeHtml(existingLabels.get(s) || s)}</option>`)
        .join("");
    }

    const defaultLiq = Number(fc.unitEconDefaults?.liquidationPct ?? 50);
    const simLiqEl = document.getElementById("simLiquidation");
    const simLiqLbl = document.getElementById("simLiqLabel");
    const txLiqEl = document.getElementById("txLiq");
    if (simLiqEl) simLiqEl.value = String(defaultLiq);
    if (simLiqLbl) simLiqLbl.textContent = `${defaultLiq}%`;
    if (txLiqEl) txLiqEl.value = String(defaultLiq);
  }

  // ---------- DUAL-MODE PERSISTENCE (SWR SERVER CACHE + INDEXEDDB) ----------
  function markAllTabsDirty() {
    dirtyTabs.add("dashboard");
    dirtyTabs.add("thoughts");
    dirtyTabs.add("patterns");
    dirtyTabs.add("ideas");
    dirtyTabs.add("resources");
    dirtyTabs.add("ecosystem");
    dirtyTabs.add("tasks");
    dirtyTabs.add("telemetry");
    dirtyTabs.add("queue");
    dirtyTabs.add("wiki");
    dirtyTabs.add("idea-detail");
  }

  function bumpStateRevision() {
    stateRevision += 1;
    cachedResourceRepo = null;
    cachedResourceRepoRev = -1;
    evalCache = { key: "", list: [] };
    bgHydrateToken += 1;
    markAllTabsDirty();
  }

  function buildStateLookupMaps() {
    const buyersByCand = new Map();
    for (const b of state.buyers || []) {
      const cid = b?.candidateId;
      if (!cid) continue;
      if (!buyersByCand.has(cid)) buyersByCand.set(cid, []);
      buyersByCand.get(cid).push(b);
    }
    const expsByCand = new Map();
    for (const e of state.experiments || []) {
      const cid = e?.candidateId;
      if (!cid) continue;
      if (!expsByCand.has(cid)) expsByCand.set(cid, []);
      expsByCand.get(cid).push(e);
    }
    state._buyersByCand = buyersByCand;
    state._expsByCand = expsByCand;
  }

  function getCachedResourceRepo() {
    if (cachedResourceRepo && cachedResourceRepoRev === stateRevision) {
      return cachedResourceRepo;
    }
    cachedResourceRepo = typeof Engine.buildResourceRepository === "function"
      ? Engine.buildResourceRepository(state.candidates || [], state.resources || [])
      : [];
    cachedResourceRepoRev = stateRevision;
    return cachedResourceRepo;
  }

  function applyCachedResourcesPayload(resPayload) {
    if (!resPayload || typeof resPayload !== "object") return;
    if (Array.isArray(resPayload.resources)) {
      cachedResourceRepo = resPayload.resources;
      cachedResourceRepoRev = stateRevision;
    }
  }

  async function initStorage(precheckedHealth) {
    const [cachedState, cachedRes, cacheStatus] = await Promise.all([
      CacheStore ? CacheStore.get("state_snapshot") : Promise.resolve(null),
      CacheStore ? CacheStore.get("resources_snapshot") : Promise.resolve(null),
      precheckedHealth?.ok ? fetchServerCacheStatus() : Promise.resolve(null)
    ]);

    const hasBrowserCache = Boolean(
      cachedState && cachedState.data && Array.isArray(cachedState.data.candidates) && cachedState.data.candidates.length > 0
    );

    const health = precheckedHealth !== undefined ? precheckedHealth : await checkServerHealth();
    if (health && health.ok) {
      storageMode = "local-disk";
      if (hasBrowserCache) {
        state = mergeWithSeed(cachedState.data);
        bumpStateRevision();
        if (cachedRes?.data) applyCachedResourcesPayload(cachedRes.data);
        const ageLabel = CacheStore.formatAge(cachedState.savedAtMs);
        setSyncPill("ok", `Cached · ${state.candidates.length} Ideas (${ageLabel})`);

        const serverEtag = cacheStatus?.stateEtag || health?.cache?.stateEtag || null;
        const etagMatches = Boolean(serverEtag && cachedState.etag && serverEtag === cachedState.etag);
        const freshBrowser = CacheStore.isFresh(cachedState, CACHE_TTL_MS);

        if (etagMatches && freshBrowser) {
          return { hydratedEarly: true, needsBgRevalidate: false };
        }
        return {
          hydratedEarly: true,
          needsBgRevalidate: true,
          prevStateEtag: cachedState.etag || null,
          prevResEtag: cachedRes?.etag || null
        };
      }

      try {
        const [stRes, rsRes, rgRes, dsRes] = await Promise.all([
          fetch("/api/state", { cache: "no-cache" }),
          fetch("/api/resources", { cache: "no-cache" }).catch(() => null),
          fetch("/api/resources/graph", { cache: "no-cache" }).catch(() => null),
          fetch("/api/decision/state", { cache: "no-cache" }).catch(() => null)
        ]);
        if (stRes && stRes.ok) {
          const payload = await stRes.json();
          if (payload && payload.exists && payload.state && Array.isArray(payload.state.candidates) && payload.state.candidates.length > 0) {
            state = mergeWithSeed(payload.state);
            bumpStateRevision();
            const stEtag = stRes.headers.get("ETag") || null;
            if (CacheStore) CacheStore.set("state_snapshot", state, { etag: stEtag, source: "local-disk" });
            if (rsRes && rsRes.ok) {
              const rPayload = await rsRes.json().catch(() => null);
              if (rPayload && rPayload.ok) {
                applyCachedResourcesPayload(rPayload);
                if (CacheStore) CacheStore.set("resources_snapshot", rPayload, { etag: rsRes.headers.get("ETag"), source: "local-disk" });
              }
            }
            if (rgRes && rgRes.ok) {
              const rgOut = await rgRes.json().catch(() => null);
              if (rgOut && rgOut.ok && Array.isArray(rgOut.units)) {
                resourceGraph = rgOut;
              }
            }
            if (dsRes && dsRes.ok) {
              const dsOut = await dsRes.json().catch(() => null);
              if (dsOut && dsOut.ok) {
                decisionState = dsOut;
              }
            }
            setSyncPill("ok", `Live · SQLite (${state.candidates.length})`);
            return { hydratedEarly: false, needsBgRevalidate: false };
          }
        }
      } catch (_) {}

      if (Number(health.stats?.ideasCount || 0) === 0) {
        state = mergeWithSeed(activeSeed);
        bumpStateRevision();
        await persistNow();
      } else {
        state = mergeWithSeed(activeSeed);
        bumpStateRevision();
        setSyncPill("warn", "Disk Read Retry");
      }
      return { hydratedEarly: false, needsBgRevalidate: false };
    }

    storageMode = "local-storage";
    if (hasBrowserCache) {
      state = mergeWithSeed(cachedState.data);
      bumpStateRevision();
      if (cachedRes?.data) applyCachedResourcesPayload(cachedRes.data);
      setSyncPill("warn", `Offline Cache · ${state.candidates.length} Ideas`);
      return { hydratedEarly: false, needsBgRevalidate: false };
    }

    let loadedParsed = null;
    try {
      const raw = localStorage.getItem(LOCAL_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && Number(parsed.schemaVersion || 0) >= 3) {
          loadedParsed = parsed;
        }
      }
    } catch (_) {}
    state = mergeWithSeed(loadedParsed || activeSeed);
    bumpStateRevision();
    setSyncPill("warn", "Browser Cache");
    return { hydratedEarly: false, needsBgRevalidate: false };
  }

  function mergeWithSeed(loaded) {
    const src = loaded && typeof loaded === "object" ? loaded : {};
    const seed = activeSeed && typeof activeSeed === "object" ? activeSeed : createEmptyStateShell();
    const seedCandidates = Array.isArray(seed.candidates) ? seed.candidates : [];
    const seedBuyers = Array.isArray(seed.buyers) ? seed.buyers : [];
    const metaCoherence = activeMeta.coherenceRules || {};
    const metaProfileDefaults = activeMeta.founderConstraints?.profileDefaults || {};

    const seedById = new Map(seedCandidates.map((c) => [c.id, c]));
    const hydratedCandidates = Array.isArray(src.candidates) && src.candidates.length
      ? src.candidates.map((c) => {
          const seedMatch = seedById.get(c.id);
          if (!seedMatch) return c;
          const sd = seedMatch.dossier || {};
          const cd = c.dossier || {};
          return {
            ...cloneDeep(seedMatch),
            ...c,
            econ: { ...cloneDeep(seedMatch.econ || {}), ...(c.econ || {}) },
            dossier: {
              ...cloneDeep(sd),
              ...cd,
              ballpark: { ...cloneDeep(sd.ballpark || {}), ...(cd.ballpark || {}) },
              swot: { ...cloneDeep(sd.swot || {}), ...(cd.swot || {}) },
              fourRisks: { ...cloneDeep(sd.fourRisks || {}), ...(cd.fourRisks || {}) }
            }
          };
        })
      : cloneDeep(seedCandidates);

    const rawBuyers = Array.isArray(src.buyers) ? src.buyers : seedBuyers;
    const hydratedBuyers = rawBuyers.map((b) => ({
      ...b,
      momTest: {
        pastBehavior: false,
        spendConfirmed: false,
        concreteCommitment: false,
        ...(b.momTest || {})
      }
    }));

    const loadedAuditById = new Map(
      Array.isArray(src.coherenceAudit) ? src.coherenceAudit.map((a) => [a.id, a]) : []
    );
    const metaAuditDefs = Array.isArray(metaCoherence.coherenceAudit) && metaCoherence.coherenceAudit.length
      ? metaCoherence.coherenceAudit
      : Array.isArray(src.coherenceAudit)
        ? src.coherenceAudit
        : [];
    const hydratedAudit = metaAuditDefs.map((def) => {
      const match = loadedAuditById.get(def.id);
      return {
        ...cloneDeep(def),
        status: match?.status || def.defaultStatus || def.status || "OPEN",
        resolutionNote: match?.resolutionNote ?? def.defaultResolutionNote ?? def.resolutionNote ?? ""
      };
    });

    const safeguards = Array.isArray(metaCoherence.safeguards) && metaCoherence.safeguards.length
      ? cloneDeep(metaCoherence.safeguards)
      : cloneDeep(src.safeguards || []);
    const circuitBreakerQuestions =
      Array.isArray(metaCoherence.circuitBreakerQuestions) && metaCoherence.circuitBreakerQuestions.length
        ? cloneDeep(metaCoherence.circuitBreakerQuestions)
        : cloneDeep(src.circuitBreakerQuestions || []);
    const outreachScripts = Array.isArray(metaCoherence.outreachScripts) && metaCoherence.outreachScripts.length
      ? cloneDeep(metaCoherence.outreachScripts)
      : cloneDeep(src.outreachScripts || []);

    let hydratedEntities = Array.isArray(src.entities) ? src.entities : null;
    if (!hydratedEntities) {
      const seedSupply = Array.isArray(seed.ecosystemEntities) ? cloneDeep(seed.ecosystemEntities) : [];
      hydratedEntities = [
        ...seedSupply.map((e) => ({
          ...e,
          linkedIdeaIds: (hydratedCandidates || [])
            .filter((c) => (c.linkedEntities || []).some((l) => l.entityId === e.id))
            .map((c) => c.id)
        })),
        ...hydratedBuyers.map((b) => ({
          id: b.id,
          name: b.company || b.name || "Buyer",
          role: b.role || "Buyer",
          location: b.location || "Remote / Global",
          corridor: b.corridor || "",
          productOrReq: b.productOrReq || b.whyFit || "",
          moqQty: b.moqQty || "1-2 pilots",
          priceBand: b.priceBand || "$1,000-$5,000",
          minUnitPrice: b.minUnitPrice || 0,
          leadTimeDays: b.leadTimeDays || 14,
          contactInfo: b.channel || "",
          url: b.url || "",
          channel: b.channel || "",
          status: b.status || "Not Sent",
          painQuote: b.painQuote || "",
          budgetSignal: b.budgetSignal || 0,
          momTest: b.momTest,
          scores: b.scores || { priceValue: 4, reliability: 4, responsiveness: 3, moqFlex: 4, proximitySafety: 5 },
          notes: b.notes || "",
          updatedAt: b.updatedAt || todayISO(),
          linkedIdeaIds: b.candidateId ? [b.candidateId] : []
        }))
      ];
    }

    return {
      ...createEmptyStateShell(),
      ...cloneDeep(seed),
      ...src,
      candidates: hydratedCandidates,
      resources: Array.isArray(src.resources) ? src.resources : cloneDeep(seed.resources || []),
      entities: hydratedEntities,
      buyers: hydratedBuyers,
      experiments: Array.isArray(src.experiments) ? src.experiments : cloneDeep(seed.experiments || []),
      ledger: Array.isArray(src.ledger) ? src.ledger : cloneDeep(seed.ledger || []),
      ideaNotes: Array.isArray(src.ideaNotes) ? src.ideaNotes : cloneDeep(seed.ideaNotes || []),
      beliefUpdates: Array.isArray(src.beliefUpdates) ? src.beliefUpdates : [],
      selfGraph: (src.selfGraph && typeof src.selfGraph === "object") ? src.selfGraph : cloneDeep(seed.selfGraph || (Engine && Engine.getDefaultSelfGraph ? Engine.getDefaultSelfGraph() : {})),
      evidenceLedger: Array.isArray(src.evidenceLedger) ? src.evidenceLedger : cloneDeep(seed.evidenceLedger || []),
      validationBets: Array.isArray(src.validationBets) ? src.validationBets : cloneDeep(seed.validationBets || []),
      thoughts: Array.isArray(src.thoughts) ? src.thoughts : cloneDeep(seed.thoughts || []),
      ideaLinks: Array.isArray(src.ideaLinks) ? src.ideaLinks : cloneDeep(seed.ideaLinks || []),
      circuitFlows: Array.isArray(src.circuitFlows) ? src.circuitFlows : cloneDeep(seed.circuitFlows || []),
      canvasLayouts: (src.canvasLayouts && typeof src.canvasLayouts === "object") ? src.canvasLayouts : cloneDeep(seed.canvasLayouts || {}),
      safeguards,
      circuitBreakerQuestions,
      outreachScripts,
      coherenceAudit: hydratedAudit,
      weeklyRetros: Array.isArray(src.weeklyRetros) ? src.weeklyRetros : [],
      profile: { ...cloneDeep(metaProfileDefaults), ...(seed.profile || {}), ...(src.profile || {}) },
      focusLog: {
        knowledgeHrs: 0,
        validationHrs: 0,
        entries: [],
        ...(seed.focusLog || {}),
        ...(src.focusLog || {})
      }
    };
  }

  async function persistNow() {
    if (CacheStore) {
      CacheStore.set("state_snapshot", state, { source: storageMode });
    }
    if (storageMode === "local-disk") {
      try {
        const res = await fetch("/api/state", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(state)
        });
        if (res.ok) {
          const out = await res.json();
          state._lastSavedAt = out.savedAt;
          setSyncPill("ok", `Synced · ${timeHHMMSS(out.savedAt)}`);
          return true;
        }
      } catch (_) {}
      setSyncPill("warn", "Disk Error · Cached");
    }
    // Skip synchronous localStorage above 300 ideas to avoid 5 MB quota errors and main-thread hangs
    if (storageMode !== "local-disk" && (state.candidates || []).length <= 300) {
      try {
        localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(state));
      } catch (_) {}
    }
    if (storageMode !== "local-disk") {
      setSyncPill("warn", `Browser Cache · ${timeHHMMSS()}`);
    }
    return false;
  }

  function scheduleSave() {
    if (storageMode === "local-disk") {
      setSyncPill("warn", "Saving…");
    }
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      persistNow();
    }, 320);
  }

  function mutateState(mutator) {
    mutator();
    bumpStateRevision();
    renderAll();
    scheduleSave();
  }

  // ---------- COLOR SCHEME (DEFAULT DARK MISSION CONTROL) ----------
  function getStoredScheme() {
    try {
      return localStorage.getItem(SCHEME_KEY) || "dark";
    } catch (_) {
      return "dark";
    }
  }

  function applyColorScheme(choice) {
    const meta = document.querySelector('meta[name="color-scheme"]');
    if (choice === "light" || choice === "dark") {
      meta.content = choice;
      try {
        localStorage.setItem(SCHEME_KEY, choice);
      } catch (_) {}
    } else {
      meta.content = "light dark";
      try {
        localStorage.setItem(SCHEME_KEY, "light dark");
      } catch (_) {}
    }
    const effectiveDark =
      choice === "dark" ||
      (choice !== "light" && window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches);
    document.documentElement.dataset.theme = effectiveDark ? "dark" : "light";
    syncThemeButtons();
  }

  function syncThemeButtons() {
    const stored = getStoredScheme();
    const mapped = stored === "light dark" ? "system" : stored;
    const effectiveDark =
      mapped === "dark" ||
      (mapped === "system" && window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches);
    document.documentElement.dataset.theme = effectiveDark ? "dark" : "light";
    document.querySelectorAll("#themeControl [data-scheme]").forEach((btn) => {
      const act = btn.dataset.scheme === mapped;
      btn.classList.toggle("active", act);
      btn.setAttribute("aria-pressed", String(act));
    });
    const headerBtn = document.getElementById("headerThemeBtn");
    if (headerBtn) {
      headerBtn.innerHTML = `${ico(effectiveDark ? "sun" : "moon", 14)} ${effectiveDark ? "Light Mode" : "Dark Mode"}`;
      headerBtn.title = effectiveDark ? "Switch to Light theme" : "Switch to Dark theme";
      headerBtn.setAttribute("aria-pressed", String(!effectiveDark));
    }
    const quickBtn = document.getElementById("headerThemeQuickBtn");
    if (quickBtn) {
      quickBtn.innerHTML = ico(effectiveDark ? "sun" : "moon", 14);
      quickBtn.title = effectiveDark ? "Switch to Light theme" : "Switch to Dark theme";
      quickBtn.setAttribute("aria-label", effectiveDark ? "Switch to Light theme" : "Switch to Dark theme");
      quickBtn.setAttribute("aria-pressed", String(!effectiveDark));
    }
  }

  function setupColorScheme() {
    const toggleLightDark = () => {
      const stored = getStoredScheme();
      const effectiveDark =
        stored === "dark" ||
        (stored === "light dark" && window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches);
      applyColorScheme(effectiveDark ? "light" : "dark");
    };
    document.getElementById("themeControl").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-scheme]");
      if (!btn) return;
      applyColorScheme(btn.dataset.scheme);
    });
    document.getElementById("headerThemeBtn")?.addEventListener("click", toggleLightDark);
    document.getElementById("headerThemeQuickBtn")?.addEventListener("click", toggleLightDark);
    window.addEventListener("storage", (e) => {
      if (e.key === SCHEME_KEY) {
        const val = e.newValue === "light dark" ? "system" : e.newValue || "dark";
        applyColorScheme(val);
      }
    });
    if (window.matchMedia) {
      const mql = window.matchMedia("(prefers-color-scheme: dark)");
      if (typeof mql.addEventListener === "function") {
        mql.addEventListener("change", () => syncThemeButtons());
      }
    }
    syncThemeButtons();
  }

  // ---------- NATIVE DIALOG HANDLERS & ACCESSIBLE VALIDATION ----------
  function setupDialogFallbacks() {
    document.querySelectorAll("[data-close-dialog]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const dlg = document.getElementById(btn.dataset.closeDialog);
        if (dlg && dlg.open) dlg.close("cancel");
      });
    });

    document.querySelectorAll("dialog").forEach((dlg) => {
      dlg.addEventListener("close", () => {
        dlg.returnValue = "";
      });
    });

    if (typeof HTMLDialogElement !== "undefined" && !("closedBy" in HTMLDialogElement.prototype)) {
      const outside = (e, dialog) => {
        const r = dialog.getBoundingClientRect();
        return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
      };
      document.querySelectorAll('dialog[closedby="any"]').forEach((dialog) => {
        let pressedOutside = false;
        dialog.addEventListener("pointerdown", (e) => {
          pressedOutside = outside(e, dialog);
        });
        dialog.addEventListener("pointerup", (e) => {
          if (pressedOutside && outside(e, dialog)) dialog.close("dismiss");
        });
      });
    }
  }

  function setupAccessibleValidation() {
    const announcer = document.createElement("div");
    announcer.setAttribute("aria-live", "polite");
    announcer.className = "visually-hidden";
    document.body.appendChild(announcer);

    const flagged = new WeakSet();
    const linkError = (el, shown) => {
      const errId = el.dataset.error;
      if (!errId) return;
      const ids = (el.getAttribute("aria-describedby") || "").split(/\s+/).filter((id) => id && id !== errId);
      if (shown) ids.push(errId);
      if (ids.length) el.setAttribute("aria-describedby", ids.join(" "));
      else el.removeAttribute("aria-describedby");
    };

    const syncAria = (el, announce) => {
      if (!el || !el.matches || !el.matches("input, select, textarea")) return;
      const invalid = CSS.supports("selector(:user-invalid)")
        ? el.matches(":user-invalid")
        : el.classList.contains("user-invalid-fallback");
      if (invalid) {
        el.setAttribute("aria-invalid", "true");
        linkError(el, true);
        flagged.add(el);
        if (announce && el.dataset.error) {
          const errEl = document.getElementById(el.dataset.error);
          if (errEl) announcer.textContent = errEl.textContent.trim();
        }
      } else if (flagged.has(el) || el.getAttribute("aria-invalid") !== "true") {
        el.setAttribute("aria-invalid", "false");
        linkError(el, false);
        flagged.delete(el);
      }
    };

    document.querySelectorAll("input, select, textarea").forEach((el) => syncAria(el, false));
    document.addEventListener("blur", (e) => syncAria(e.target, true), true);
    document.addEventListener("input", (e) => {
      if (e.target.hasAttribute && e.target.hasAttribute("aria-invalid")) syncAria(e.target, false);
    });
    document.addEventListener("invalid", (e) => syncAria(e.target, false), true);
    document.addEventListener(
      "reset",
      (e) => {
        setTimeout(() => {
          if (e.target && e.target.elements) {
            Array.from(e.target.elements).forEach((el) => {
              el.classList.remove("user-invalid-fallback", "user-valid-fallback");
              syncAria(el, false);
            });
          }
        });
      },
      true
    );
  }

  // ---------- HASH ROUTER & NAVIGATION ----------
  function parseHashRoute() {
    const raw = (window.location.hash || "#/overview").replace(/^#\/?/, "");
    const qIdx = raw.indexOf("?");
    const pathPart = qIdx >= 0 ? raw.slice(0, qIdx) : raw;
    const queryPart = qIdx >= 0 ? raw.slice(qIdx + 1) : "";
    const params = new URLSearchParams(queryPart);
    const parts = pathPart.split("/").filter(Boolean);
    const root = (parts[0] || "overview").toLowerCase();
    if (root === "ideas" || root === "idea" || root === "findings") {
      if (parts[1]) {
        return { panelId: "idea-detail", navTab: "ideas", ideaId: decodeURIComponent(parts.slice(1).join("/")), resourceId: null };
      }
      return { panelId: "ideas", navTab: "ideas", ideaId: null, resourceId: null };
    }
    if (root === "resources") {
      const sub = (parts[1] || "").toLowerCase();
      if (["all", "participants", "assets", "pools", "radar"].includes(sub)) {
        return { panelId: "resources", navTab: "resources", ideaId: null, resourceId: null, resHubTab: sub, resUnitKey: null };
      }
      if ((sub === "entity" || sub === "resource") && parts[2]) {
        const uid = decodeURIComponent(parts.slice(2).join("/"));
        return { panelId: "resources", navTab: "resources", ideaId: null, resourceId: uid, resHubTab: null, resUnitKey: `${sub}:${uid}` };
      }
      const pathResId = parts[1] ? decodeURIComponent(parts.slice(1).join("/")) : null;
      const queryHighlight = params.get("highlight");
      return { panelId: "resources", navTab: "resources", ideaId: null, resourceId: pathResId || queryHighlight || null, resHubTab: null, resUnitKey: null };
    }
    if (root === "thoughts") return { panelId: "thoughts", navTab: "thoughts", ideaId: null, resourceId: null };
    if (root === "patterns") return { panelId: "patterns", navTab: "patterns", ideaId: null, resourceId: null };
    if (root === "ecosystem") return { panelId: "ecosystem", navTab: "ecosystem", ideaId: null, resourceId: null };
    if (root === "tasks") return { panelId: "tasks", navTab: "tasks", ideaId: null, resourceId: null };
    if (root === "telemetry") return { panelId: "telemetry", navTab: "telemetry", ideaId: null, resourceId: null };
    if (root === "queue") return { panelId: "queue", navTab: "queue", ideaId: null, resourceId: null };
    if (root === "wiki") return { panelId: "wiki", navTab: "wiki", ideaId: null, resourceId: null, wikiSlug: parts[1] ? decodeURIComponent(parts[1]) : "wiki" };
    if (root === "graveyard") return { panelId: "graveyard", navTab: "graveyard", ideaId: null, resourceId: null };
    return { panelId: "dashboard", navTab: "dashboard", ideaId: null, resourceId: null };
  }

  function applyRoute(shouldFocusHeading = false) {
    const prevPanelId = activeTabKey;
    const route = parseHashRoute();
    activeTabKey = route.panelId;
    activeIdeaDetailId = route.ideaId;
    activeResourceHighlightId = route.resourceId || null;

    const applyDom = () => {
      document.querySelectorAll("#navList .view-tab").forEach((btn) => {
        const isAct = btn.dataset.tab === route.navTab;
        btn.classList.toggle("active", isAct);
        if (isAct) btn.setAttribute("aria-current", "page");
        else btn.removeAttribute("aria-current");
      });
      document.querySelectorAll(".tab-panel").forEach((panel) => {
        panel.classList.toggle("active", panel.id === "tab-" + route.panelId);
      });
      const cfbShell = document.getElementById("constraintBarShell");
      if (cfbShell) {
        cfbShell.classList.toggle("cfb-context-hidden", CFB_HIDDEN_TABS.has(route.panelId));
      }
      renderActiveView(route);
    };

    const reducedMotion = Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches);
    const canViewTransition =
      Boolean(prevPanelId && prevPanelId !== route.panelId) &&
      typeof document.startViewTransition === "function" &&
      !reducedMotion;

    if (canViewTransition) {
      document.startViewTransition(() => {
        applyDom();
      });
    } else {
      applyDom();
    }
    if ((shouldFocusHeading || prevPanelId !== route.panelId) && typeof window.scrollTo === "function") {
      window.scrollTo(0, 0);
    }
    if (shouldFocusHeading) {
      const activePanel = document.querySelector(".tab-panel.active");
      const h1 = activePanel?.querySelector("h1");
      if (h1) h1.focus();
    }
  }

  function switchTab(tabId) {
    const clean = tabId === "findings" ? "ideas" : tabId;
    const hashMap = {
      dashboard: "#/overview",
      thoughts: "#/thoughts",
      patterns: "#/patterns",
      ideas: "#/ideas",
      resources: "#/resources",
      ecosystem: "#/ecosystem",
      tasks: "#/tasks",
      telemetry: "#/telemetry",
      queue: "#/queue",
      wiki: "#/wiki",
      graveyard: "#/graveyard"
    };
    const nextHash = hashMap[clean] || "#/overview";
    if (window.location.hash !== nextHash) {
      window.location.hash = nextHash;
    } else {
      applyRoute(true);
    }
  }

  function setupNavigation() {
    document.getElementById("navList").addEventListener("click", (e) => {
      const btn = e.target.closest(".view-tab");
      if (!btn) return;
      switchTab(btn.dataset.tab);
    });
    document.getElementById("dashStartActionBtn").addEventListener("click", () => switchTab("tasks"));
    window.addEventListener("hashchange", () => applyRoute(true));
  }

  function computeFastEvalFallback(c) {
    const sc = c.scores || {};
    let raw = 0;
    for (const item of Engine.RUBRIC || []) {
      raw += Math.max(0, Math.min(item.max, Number(sc[item.key] ?? 0)));
    }
    raw = Math.round(raw);
    const ev = Engine.computeEvidenceLevel(c, state._buyersByCand?.get(c.id) || [], state._expsByCand?.get(c.id) || []);
    const lim = c.limitStatus || "IN_LIMITS";
    const ko = c.knockouts || {};
    const allKo = Object.values(ko).every((v) => v !== false);
    const ue = Engine.computeUnitEconomics(c.econ || {}, state.profile);
    const cons = Engine.computeConservativeAlive(c.econ || {}, state.profile);
    const tags = Array.isArray(c.tags) ? c.tags : [];
    const sem = c.semanticCluster || "sem-smb-packaging";
    const tier = !allKo ? (lim === "OUT_OF_LIMITS" ? "KILL_STAGE2_OOL" : "KILL_HARD") : ev.level >= 1 && raw >= 76 ? "STRONG_CONTENDER" : ev.level >= 1 ? "SOLID_DESK_VERIFIED" : "NEEDS_PRICE_PROOF";
    const verdict = { code: tier, tier, label: humanizeLabel(tier), shopAction: "REVIEW", fitScore: raw, tone: allKo ? (ev.level >= 1 ? "success" : "warn") : "danger" };
    return {
      allKnockoutsPass: allKo,
      failedKnockouts: [],
      mismatches: [],
      mismatchDetails: [],
      limitStatus: lim,
      limitReasons: c.limitReasons || [],
      rawScore: raw,
      scoreBreakdown: { total: raw },
      evidence: ev,
      effectiveReadiness: allKo ? Math.min(raw, ev.cap) : 0,
      evidenceGap: 0,
      capitalCeiling: Engine.computeCapitalCeiling(raw, ev.level, getEffectiveCapitalCeiling()),
      timeToCashDays: 45,
      unitEcon: ue,
      conservative: cons,
      coherenceWarnings: [],
      tags,
      semanticCluster: sem,
      verdict,
      _needsFullHydration: true
    };
  }

  function scheduleChunkedHydration(list, revToken) {
    const CHUNK = 500;
    let idx = 0;
    const total = list.length;
    const step = () => {
      if (revToken !== bgHydrateToken) return;
      const end = Math.min(total, idx + CHUNK);
      for (; idx < end; idx++) {
        list[idx] = {
          candidate: list[idx].candidate,
          eval: Engine.evaluateCandidate(list[idx].candidate, state)
        };
      }
      if (idx < total) {
        setTimeout(step, 0);
      } else if (revToken === bgHydrateToken) {
        markAllTabsDirty();
        renderActiveView(parseHashRoute());
      }
    };
    setTimeout(step, 0);
  }

  function getEvaluatedCandidates() {
    const p = state.profile || {};
    const key = `${stateRevision}|${p.salesMotion || ""}|${p.domainScope || ""}|${p.cashBridge || ""}|${p.handsOnStyle || ""}|${p.monthlyDraw ?? ""}|${p.livingFloorMonthly ?? ""}|${p.monthlyBusinessBurn ?? ""}`;
    if (evalCache.key === key && evalCache.list.length === (state.candidates || []).length) {
      return evalCache.list;
    }
    buildStateLookupMaps();
    const cands = state.candidates || [];
    if (cands.length <= 3000) {
      const list = cands.map((c) => ({
        candidate: c,
        eval: Engine.evaluateCandidate(c, state)
      }));
      evalCache = { key, list };
      return list;
    }
    const list = cands.map((c) => ({
      candidate: c,
      eval: computeFastEvalFallback(c)
    }));
    evalCache = { key, list };
    scheduleChunkedHydration(list, bgHydrateToken);
    return list;
  }

  function buildCompactCandidateOptions(selectedId, maxCount = 250) {
    const cands = state.candidates || [];
    if (cands.length <= maxCount) return cands;
    const picked = [];
    const seen = new Set();
    const add = (c) => {
      if (!c || !c.id || seen.has(c.id)) return;
      seen.add(c.id);
      picked.push(c);
    };
    if (selectedId) add(cands.find((c) => c.id === selectedId));
    for (const c of cands) {
      if (c.reviewStatus === "shortlisted") add(c);
    }
    for (const c of cands) {
      if (picked.length >= maxCount) break;
      add(c);
    }
    return picked;
  }

  // ---------- C2 SPARKLINE UPDATER ----------
  function updateSparkline(key, lineId, areaId, series, fixedMin, fixedMax) {
    const lineEl = document.getElementById(lineId);
    const areaEl = document.getElementById(areaId);
    if (!lineEl) return;
    const cleanSeries = (series || []).map((v) => {
      const n = Number(v) || 0;
      if (fixedMin !== undefined && fixedMax !== undefined) return Math.max(fixedMin, Math.min(fixedMax, n));
      return n;
    });
    const pts = Spline.mapSeriesToPoints(cleanSeries, 180, 38, 6, 8, fixedMin, fixedMax).map((p) => ({
      x: p.x,
      y: Math.max(5, Math.min(34, p.y))
    }));
    Spline.animateSplinePath(lineEl, areaEl, prevSplinePoints[key], pts, { baselineY: 38, durationMs: 460 });
    prevSplinePoints[key] = pts;
  }

  // ---------- RENDER: HEADER & OVERVIEW ----------
  function renderOverview() {
    const evaluated = getEvaluatedCandidates();
    const focus = Engine.computeFocusMetrics(state);
    const budget = Engine.computeBudgetHealth(state);
    const runway = computeRunwayInfo(state.selfGraph, state.profile);
    const daysLeft = runway.daysLeft;

    // Top Header counters & phase bar (reuses canonical updateNavCounts)
    updateNavCounts();
    document.getElementById("overviewClockPill").textContent = runway.pillLabel;

    // Telemetry Notice Banner
    const alertEl = document.getElementById("focusAlertBanner");
    const toneClass = focus.statusTone === "success" ? "tone-success" : focus.statusTone === "info" ? "tone-info" : focus.statusTone === "warn" ? "tone-warn" : "tone-danger";
    const bannerTag = focus.operatingMode === "DISCOVERY_AND_CALIBRATION" ? "Discovery Mode" : `${focus.feasibilityRatioPct}% Focus`;
    alertEl.className = `telemetry-notice ${toneClass}`;
    alertEl.innerHTML = `
      <span class="mono-tag ${toneClass}">${bannerTag}</span>
      <span>${escapeHtml(focus.statusMessage)}</span>
    `;

    // KPI Strip values + C2 Spline Sparklines
    const cleanSorted = evaluated
      .filter((x) => x.eval.allKnockoutsPass)
      .sort((a, b) => b.eval.effectiveReadiness - a.eval.effectiveReadiness || b.eval.rawScore - a.eval.rawScore);
    const topCand = cleanSorted[0];

    document.getElementById("kpiFocusTag").textContent = focus.operatingMode === "DISCOVERY_AND_CALIBRATION" ? "Discovery Mode" : focus.feasibilityRatioPct >= 65 ? "Nominal" : focus.feasibilityRatioPct >= 35 ? "Calibrating" : "Field Check";
    document.getElementById("kpiFocusVal").textContent = `${focus.feasibilityRatioPct}%`;
    document.getElementById("kpiFocusMeta").textContent = `${focus.beliefUpdatesCount || 0} beliefs · ${focus.contacted} touches · ${focus.knowledgeHrs}h study`;

    const topReady = topCand ? topCand.eval.effectiveReadiness : 0;
    const topRaw = topCand ? topCand.eval.rawScore : 0;
    const topTier = topCand ? topCand.eval.evidence.code : "L0";
    document.getElementById("kpiReadyTag").textContent = `${topTier} CAP`;
    document.getElementById("kpiReadyVal").textContent = `${topReady}%`;
    document.getElementById("kpiReadyMeta").textContent = `Top raw ${topRaw}/100 · ${topTier === "L0" || topTier === "L1" ? "Sandbox corpus" : "Market grounded"}`;

    document.getElementById("kpiCashTag").textContent = `SPENT ${formatCurrency(budget.totalBusinessOutflow)}`;
    document.getElementById("kpiCashVal").textContent = formatCurrencyK(budget.netBusinessBalance);
    document.getElementById("kpiCashMeta").textContent = `Hard cap ${formatCurrency(budget.hardCap)} · ${runway.metaLabel}`;

    document.getElementById("kpiSignalTag").textContent = `${focus.confirmedSignals}/3 L2`;
    document.getElementById("kpiSignalVal").textContent = `${focus.contacted} / ${state.buyers.length}`;
    document.getElementById("kpiSignalMeta").textContent = `${focus.runningExps} running · ${focus.completedExps} done kill-tests`;

    // Build deterministic C2 spline series for each KPI tile
    const focusSeries = [0, 5, 10, Math.max(8, focus.contacted * 10), Math.max(12, focus.repliedOrFurther * 18), focus.feasibilityRatioPct];
    const readySeries = evaluated.slice(0, 7).map((x) => x.eval.rawScore).reverse();
    const cashSeries = budget.tranches.map((t) => Math.round((t.remaining / Math.max(1, t.cap)) * 100));
    const stageCounts = Engine.BUYER_STAGES.map((st) => state.buyers.filter((b) => b.status === st).length);

    updateSparkline("focus", "sparkFocusLine", "sparkFocusArea", focusSeries, 0, 100);
    updateSparkline("ready", "sparkReadyLine", "sparkReadyArea", readySeries.length >= 2 ? readySeries : [20, 60, 90], 0, 100);
    updateSparkline("cash", "sparkCashLine", "sparkCashArea", cashSeries, 0, 100);
    updateSparkline("signal", "sparkSignalLine", "sparkSignalArea", stageCounts, 0, Math.max(4, ...stageCounts));

    // v4.2 Co-Pilot Telemetry Strip (Sandbox Corpus, Belief Updates, Shortlist WIP, Coherence Audit)
    const wip = Engine.computeWipHealth(state);
    const auditList = state.coherenceAudit || [];
    const auditResolved = auditList.filter((a) => a.status === "RESOLVED").length;
    const auditConfronted = auditList.filter((a) => a.status === "CONFRONTED").length;
    const beliefCount = (state.beliefUpdates || []).length;
    const harnessEl = document.getElementById("overviewHarnessStrip");
    if (harnessEl) {
      harnessEl.style.gridTemplateColumns = "repeat(4, minmax(0, 1fr))";
      harnessEl.innerHTML = `
        <div class="harness-cell">
          <span class="harness-k mono">Portfolio Status</span>
          <span class="harness-v mono">${state.candidates.length} Ideas</span>
        </div>
        <button type="button" class="harness-cell" id="overviewJumpBeliefsBtn" style="text-align:left;cursor:pointer;">
          <span class="harness-k mono">Belief Updates</span>
          <span class="harness-v mono">${beliefCount} Logged ↗</span>
        </button>
        <div class="harness-cell ${wip.overLimit ? "warn" : ""}">
          <span class="harness-k mono">Shortlist WIP</span>
          <span class="harness-v mono">${wip.shortlistedCount} / ${wip.maxWip} ${wip.overLimit ? "· Over Cap" : "· Capped"}</span>
        </div>
        <button type="button" class="harness-cell ${auditResolved === 0 ? "warn" : ""}" id="overviewJumpAuditBtn" style="text-align:left;cursor:pointer;">
          <span class="harness-k mono">Coherence Audit</span>
          <span class="harness-v mono">${auditResolved}/${auditList.length} Resolved · ${auditConfronted} Confronted ↗</span>
        </button>
      `;
      const jumpBtn = document.getElementById("overviewJumpAuditBtn");
      if (jumpBtn) jumpBtn.addEventListener("click", () => {
        switchTab("telemetry");
        const audDrawer = document.getElementById("telemetryAuditDrawer");
        if (audDrawer) audDrawer.open = true;
      });
      const beliefBtn = document.getElementById("overviewJumpBeliefsBtn");
      if (beliefBtn) beliefBtn.addEventListener("click", () => {
        switchTab("telemetry");
        const calDrawer = document.getElementById("telemetryCalibrationDrawer");
        if (calDrawer) calDrawer.open = true;
        const det = document.getElementById("beliefUpdatesDetails");
        if (det) det.open = true;
      });
    }
    renderCoPilotContract();

    // Linear Phase Progression Stepper
    const l2Count = evaluated.filter((x) => x.eval.evidence.level >= 2).length;
    const l3Count = evaluated.filter((x) => x.eval.evidence.level >= 3).length;
    const l4Count = evaluated.filter((x) => x.eval.evidence.level >= 4).length;

    document.getElementById("funnelSummaryPill").textContent = l4Count > 0 ? `Unlocked: ${l4Count} Pilot` : "Lock: None · Converging";

    const phases = [
      { code: "01", name: "Calibrate", state: "done", metric: "4/4 Locked", tab: "telemetry" },
      { code: "02", name: "Gate 0 Kill-Tests", state: focus.completedExps >= 2 ? "done" : "active", metric: `${focus.completedExps}/${state.experiments.length} Done`, tab: "tasks" },
      { code: "03", name: "L2 Pain Proof", state: l2Count >= 1 ? "done" : focus.contacted > 0 ? "active" : "pending", metric: `${focus.confirmedSignals}/3 Signals`, tab: "tasks" },
      { code: "04", name: "L3 Spec & Price", state: l3Count >= 1 ? "done" : "pending", metric: `${l3Count} Contenders`, tab: "findings" },
      { code: "05", name: "L4 Paid Pilot", state: l4Count >= 1 ? "done" : "pending", metric: `${l4Count} Signed`, tab: "findings" },
      { code: "06", name: "Venture Lock", state: state.activeLockCandidateId ? "done" : "pending", metric: state.activeLockCandidateId ? "Locked" : "Standby", tab: "telemetry" }
    ];

    const stepperEl = document.getElementById("phaseStepper");
    stepperEl.innerHTML = phases
      .map(
        (ph) => `
      <button type="button" class="phase-node phase-${ph.state}" data-phase-tab="${ph.tab}">
        <div class="phase-node-top mono">
          <span>PH.${ph.code}</span>
          <span>${ph.state.toUpperCase()}</span>
        </div>
        <div class="phase-node-name">${escapeHtml(ph.name)}</div>
        <div class="phase-node-metric mono">${escapeHtml(ph.metric)}</div>
      </button>`
      )
      .join("");

    stepperEl.querySelectorAll("[data-phase-tab]").forEach((btn) => {
      btn.addEventListener("click", () => switchTab(btn.dataset.phaseTab));
    });

    // 6D Parallel Axes (default) or 2D Cluster View
    const dCallbacks = getDecisionCallbacks();
    const isParallel = !DecisionUI || DecisionUI.filterState.overviewPlotMode !== "cluster2d";
    const parBtn = document.getElementById("ovParallelModeBtn");
    const cl2dBtn = document.getElementById("ovCluster2dModeBtn");
    const titleEl = document.getElementById("matrixTitle");
    const classicCtrl = document.getElementById("ovClassicMatrixControls");
    const classicZoom = document.getElementById("ovClassicZoomGroup");
    if (parBtn && cl2dBtn) {
      parBtn.className = `btn btn-sm ${isParallel ? "btn-primary" : "btn-ghost"} mono`;
      parBtn.setAttribute("aria-pressed", String(isParallel));
      cl2dBtn.className = `btn btn-sm ${!isParallel ? "btn-primary" : "btn-ghost"} mono`;
      cl2dBtn.setAttribute("aria-pressed", String(!isParallel));
    }
    if (titleEl) {
      const tag = document.getElementById("ovMatrixCountTag")?.textContent || "";
      titleEl.innerHTML = `${isParallel ? "6D Parallel Axes" : "2D Cluster View"} <span class="mono-dim" id="ovMatrixCountTag">${escapeHtml(tag)}</span>`;
    }
    if (classicCtrl) classicCtrl.classList.add("hidden");
    if (classicZoom) classicZoom.style.display = "none";

    if (DecisionUI && isParallel) {
      DecisionUI.renderOverviewParallelAxes(buildUiCtx(), dCallbacks);
    } else if (DecisionUI) {
      DecisionUI.renderOpportunityRadar(buildUiCtx(), dCallbacks);
    } else {
      renderOpportunityMatrix(evaluated);
    }

    // Next-Best-Action Queue (VoI Ranked)
    if (DecisionUI) {
      DecisionUI.renderNextBestActionQueue(buildUiCtx(), dCallbacks);
    }

    if (DemoTour && typeof DemoTour.renderWelcomeStrip === "function") {
      DemoTour.renderWelcomeStrip(getDemoHooks());
    }

    // Active Limits Chips (live effective Self-Graph constraints & anti-goals)
    renderActiveLimitsChips(getEffectiveSelfGraph());
  }

  function renderCoPilotContract() {
    const host = document.getElementById("coPilotContractPanel");
    if (!host) return;
    const fc = activeMeta.founderConstraints || {};
    const phil = fc.founderPhilosophy || {};
    const matrix = activeCapabilities?.participantRoleMatrix || {};
    const founder = matrix.founder || matrix.founder_human || {};
    const gemini = matrix.gemini_frontier || {};
    const gemma = matrix.local_gemma || {};
    const server = matrix.aibo_server || matrix.venture_os_server || {};

    const wedgeNote = phil.entryWedgeStrategy ||
      "Stage-1 Proof-First / Value-Add Wedge: enter markets by validating real pain, kitting or productizing high-friction workflows with low upfront capital before committing heavy R&D.";
    const outreachRule = phil.outreachAndCredibilityRule ||
      "Proof-Artifact-First Outreach: share concrete demos, sample specs, or transparent quote requests rather than empty pitches.";
    const opMode = String(fc.operatingMode || "discovery_and_calibration").toUpperCase();

    const renderList = (items, cls) => {
      const arr = Array.isArray(items) && items.length ? items : [];
      if (!arr.length) return "";
      return `<ul class="${cls}">${arr.slice(0, 4).map((x) => `<li>${escapeHtml(x)}</li>`).join("")}</ul>`;
    };

    const founderCan = founder.strengths || [
      "Domain intuition, engineering/product execution & taste",
      "Founder judgment, risk boundaries & customer empathy",
      "Owns final shortlist, capital deployment & buyer/vendor relationships"
    ];
    const founderLimits = founder.honestLimitations || [
      "Solo bandwidth: avoid high-touch custom service traps or premature heavy CapEx",
      "Validate buyer demand and willingness to pay before writing heavy code or tooling"
    ];

    const geminiCan = gemini.strengths || [
      "Deep web research, market synthesis, competitor teardowns & spec drafting",
      "Extending Aibo rules, heuristics & evaluation criteria",
      "Adversarial stress-testing of assumptions and unit economics"
    ];
    const geminiLimits = gemini.honestLimitations || [
      "Desk numbers are initial estimates until backed by real vendor quotes or buyer receipts",
      "Cannot hold physical inventory, make calls, or replace founder judgment"
    ];

    const localCan = [
      ...(Array.isArray(gemma.strengths) ? gemma.strengths.slice(0, 2) : ["Local Gemma offline embeddings, semantic correlation & duplicate checks ($0 API cost)"]),
      ...(Array.isArray(server.strengths) ? server.strengths.slice(0, 2) : ["Local SQLite + IndexedDB SWR cache holding ideas, belief logs & parity checks"])
    ];
    const localLimits = [
      ...(Array.isArray(gemma.honestLimitations) ? gemma.honestLimitations.slice(0, 2) : ["Local Gemma models run offline via Ollama and do not browse live market pricing"]),
      ...(Array.isArray(server.honestLimitations) ? server.honestLimitations.slice(0, 2) : ["Blank-slate workspace requires real research batches & buyer logs to generate insights"])
    ];

    host.innerHTML = `
      <div class="copilot-head">
        <div>
          <div class="eyebrow mono">Co-Pilot Operating Contract // Human + AI Shared Dashboard</div>
          <h2 id="coPilotContractTitle">Mutual Capabilities, Honest Limits &amp; Entry Wedge</h2>
        </div>
        <div class="chip-grid">
          <span class="mono-pill tag-cyan">Mode: ${escapeHtml(humanizeLabel(opMode))}</span>
          <span class="mono-pill tag-emerald">Portfolio: ${state.candidates.length} Ideas</span>
          <span class="mono-pill">Local Gemma Correlation Ready</span>
        </div>
      </div>
      <div class="copilot-wedge-strip">
        <div><strong>Entry Wedge:</strong> ${escapeHtml(wedgeNote)}</div>
        <div class="mt-8"><strong>Outreach &amp; Credibility Rule:</strong> ${escapeHtml(outreachRule)}</div>
      </div>
      <div class="copilot-grid">
        <article class="copilot-card">
          <div class="copilot-card-head">
            <span class="copilot-card-title">Founder</span>
            <span class="copilot-card-role mono">DIRECTION &amp; REALITY</span>
          </div>
          <div class="copilot-subhead can mono">STRENGTHS &amp; OWNERSHIP</div>
          ${renderList(founderCan, "copilot-list")}
          <div class="copilot-subhead limits mono">BOUNDARIES &amp; HONEST LIMITS</div>
          ${renderList(founderLimits, "copilot-limit-list")}
        </article>
        <article class="copilot-card">
          <div class="copilot-card-head">
            <span class="copilot-card-title">Frontier Research Agents</span>
            <span class="copilot-card-role mono">RESEARCH &amp; SYNTHESIS</span>
          </div>
          <div class="copilot-subhead can mono">CAN DO WELL</div>
          ${renderList(geminiCan, "copilot-list")}
          <div class="copilot-subhead limits mono">HONEST LIMITATIONS</div>
          ${renderList(geminiLimits, "copilot-limit-list")}
        </article>
        <article class="copilot-card">
          <div class="copilot-card-head">
            <span class="copilot-card-title">Local Gemma + Aibo Core</span>
            <span class="copilot-card-role mono">OFFLINE CORRELATION &amp; MEMORY</span>
          </div>
          <div class="copilot-subhead can mono">CAN DO WELL</div>
          ${renderList(localCan, "copilot-list")}
          <div class="copilot-subhead limits mono">HONEST LIMITATIONS</div>
          ${renderList(localLimits, "copilot-limit-list")}
        </article>
      </div>
    `;
  }

  function renderOpportunityMatrix(evaluated) {
    ovMatrixState.lastEvaluated = evaluated;
    if (!ovMatrixState.controlsBound) {
      ovMatrixState.controlsBound = true;
      document.getElementById("ovMatrixX")?.addEventListener("change", (e) => {
        ovMatrixState.x = e.target.value;
        renderOpportunityMatrix(ovMatrixState.lastEvaluated);
      });
      document.getElementById("ovMatrixY")?.addEventListener("change", (e) => {
        ovMatrixState.y = e.target.value;
        renderOpportunityMatrix(ovMatrixState.lastEvaluated);
      });
      document.getElementById("ovMatrixColor")?.addEventListener("change", (e) => {
        ovMatrixState.color = e.target.value;
        renderOpportunityMatrix(ovMatrixState.lastEvaluated);
      });
      document.getElementById("ovZoomIn")?.addEventListener("click", () => {
        ovMatrixState.zoom = Math.min(4, Number((ovMatrixState.zoom * 1.35).toFixed(2)));
        renderOpportunityMatrix(ovMatrixState.lastEvaluated);
      });
      document.getElementById("ovZoomOut")?.addEventListener("click", () => {
        ovMatrixState.zoom = Math.max(1, Number((ovMatrixState.zoom / 1.35).toFixed(2)));
        if (ovMatrixState.zoom <= 1.02) {
          ovMatrixState.zoom = 1;
          ovMatrixState.panX = 0;
          ovMatrixState.panY = 0;
        }
        renderOpportunityMatrix(ovMatrixState.lastEvaluated);
      });
      document.getElementById("ovZoomReset")?.addEventListener("click", () => {
        ovMatrixState.zoom = 1;
        ovMatrixState.panX = 0;
        ovMatrixState.panY = 0;
        renderOpportunityMatrix(ovMatrixState.lastEvaluated);
      });
    }

    const xSel = document.getElementById("ovMatrixX");
    const ySel = document.getElementById("ovMatrixY");
    const cSel = document.getElementById("ovMatrixColor");
    const zrBtn = document.getElementById("ovZoomReset");
    if (xSel) xSel.value = ovMatrixState.x;
    if (ySel) ySel.value = ovMatrixState.y;
    if (cSel) cSel.value = ovMatrixState.color;
    if (zrBtn) zrBtn.textContent = ovMatrixState.zoom <= 1.01 ? "1×" : `${ovMatrixState.zoom.toFixed(1)}×`;

    const countTag = document.getElementById("ovMatrixCountTag");
    if (countTag) countTag.textContent = `// ${evaluated.length} IDEAS`;

    const W = 660;
    const H = 364;
    const padL = 74;
    const padR = 24;
    const padT = 26;
    const padB = 56;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;

    const dimMeta = {
      rawScore: {
        title: "RAW FEASIBILITY",
        unit: "pts (0–100)",
        hint: "Higher → stronger constraint & rubric fit",
        min: 0,
        max: 100,
        tick: (v) => `${Math.round(v)}`,
        fn: (item) => item.eval.rawScore
      },
      grossMarginPct: {
        title: "GROSS MARGIN",
        unit: "% of sell price",
        hint: "Higher → stronger per-unit cash buffer",
        min: 0,
        max: 95,
        tick: (v) => `${Math.round(v)}%`,
        fn: (item) => Math.max(0, getCandidateEconSnapshot(item.candidate).calc.grossMarginPct)
      },
      effectiveReadiness: {
        title: "EVIDENCE READINESS",
        unit: "% (L0–L4 cap)",
        hint: "Higher → more buyer-verified proof",
        min: 0,
        max: 100,
        tick: (v) => `${Math.round(v)}%`,
        fn: (item) => item.eval.effectiveReadiness
      },
      timeToCashDays: {
        title: "TIME TO CASH",
        unit: "days to first revenue",
        hint: "Lower ← faster working proof & first sale",
        min: 0,
        max: 180,
        tick: (v) => `${Math.round(v)}d`,
        fn: (item) => Math.max(1, parseSpeedDays(item.candidate.timeToCash))
      },
      capitalAtRiskK: {
        title: "CAPEX + INV RISK",
        unit: `${getCurrencyCfg().atlasUnit || "$k"}`,
        hint: "Lower ← less capital locked at launch",
        min: 0,
        max: 25,
        tick: (v) => `${getCurrencyCfg().symbol}${v.toFixed(1)}k`,
        fn: (item) => Number((getCandidateEconSnapshot(item.candidate).calc.totalCapitalAtRisk / (getCurrencyCfg().atlasDivisor || 1000)).toFixed(2))
      },
      annualSurplusK: {
        title: "12-MO NET SURPLUS",
        unit: `${getCurrencyCfg().atlasUnit || "$k"} / yr`,
        hint: "Higher → larger annual operating surplus",
        min: -10,
        max: 250,
        tick: (v) => `${getCurrencyCfg().symbol}${Math.round(v)}k`,
        fn: (item) => Number((getCandidateEconSnapshot(item.candidate).calc.annualNetSurplus / (getCurrencyCfg().atlasDivisor || 1000)).toFixed(2))
      },
      moat: {
        title: "SW / IP MOAT",
        unit: "pts (0–10)",
        hint: "Higher → stronger technical / workflow lock-in",
        min: 0,
        max: 10,
        tick: (v) => `${Math.round(v)}`,
        fn: (item) => Number(item.candidate.scores?.softwareAiMoat || 0)
      },
      channelReach: {
        title: "CHANNEL REACH",
        unit: "pts (0–15)",
        hint: "Higher → easier direct / EXW buyer reach",
        min: 0,
        max: 15,
        tick: (v) => `${Math.round(v)}`,
        fn: (item) => Number(item.candidate.scores?.channelReach || 0)
      }
    };

    const xm = dimMeta[ovMatrixState.x] || dimMeta.rawScore;
    const ym = dimMeta[ovMatrixState.y] || dimMeta.grossMarginPct;

    const xVals = evaluated.map(xm.fn);
    const yVals = evaluated.map(ym.fn);
    const xMin = Math.min(xm.min, ...(xVals.length ? xVals : [0]));
    const xMax = Math.max(xm.max, ...(xVals.length ? xVals : [100]));
    const yMin = Math.min(ym.min, ...(yVals.length ? yVals : [0]));
    const yMax = Math.max(ym.max, ...(yVals.length ? yVals : [100]));
    const xSpan = Math.max(1e-6, xMax - xMin);
    const ySpan = Math.max(1e-6, yMax - yMin);

    const z = Math.max(1, ovMatrixState.zoom || 1);
    const halfWin = 0.5 / z;
    // Focus zoom around (0.62, 0.58) so the dense high-feasibility/high-margin region stays centered
    const baseCx = z > 1 ? 0.62 : 0.5;
    const baseCy = z > 1 ? 0.58 : 0.5;
    const viewCx = Math.max(halfWin, Math.min(1 - halfWin, baseCx - ovMatrixState.panX));
    const viewCy = Math.max(halfWin, Math.min(1 - halfWin, baseCy - ovMatrixState.panY));
    const uMin = viewCx - halfWin;
    const uSpan = halfWin * 2;
    const vMin = viewCy - halfWin;
    const vSpan = halfWin * 2;

    const MAX_OV_BUBBLES = 300;
    const renderEvalPool = evaluated.length > MAX_OV_BUBBLES
      ? (() => {
          const picked = [];
          const seen = new Set();
          for (const it of evaluated) {
            if (it.candidate.reviewStatus === "shortlisted") {
              picked.push(it);
              seen.add(it.candidate.id);
            }
          }
          const rem = evaluated.filter((it) => !seen.has(it.candidate.id));
          const need = Math.max(0, MAX_OV_BUBBLES - picked.length);
          const step = rem.length / Math.max(1, need);
          for (let i = 0; i < need && Math.floor(i * step) < rem.length; i++) {
            picked.push(rem[Math.floor(i * step)]);
          }
          return picked;
        })()
      : evaluated;

    const nodes = renderEvalPool.map((item, idx) => {
      const c = item.candidate;
      const ev = item.eval;
      const { calc } = getCandidateEconSnapshot(c);
      const xv = xm.fn(item);
      const yv = ym.fn(item);
      const nx = (xv - xMin) / xSpan;
      const ny = (yv - yMin) / ySpan;
      const px = padL + ((nx - uMin) / uSpan) * plotW;
      const py = padT + plotH - ((ny - vMin) / vSpan) * plotH;
      const rad = Math.max(4.5, Math.min(11, 4.5 + Math.max(0, calc.annualNetSurplus / 400000)));
      return { item, c, ev, calc, xv, yv, px, py, rad, idx };
    });

    // Gentle repulsion for 61+ nodes (adaptive iterations for large corpora)
    const repIters = nodes.length > 700 ? 0 : nodes.length > 350 ? 2 : nodes.length > 150 ? 5 : 14;
    for (let iter = 0; iter < repIters; iter++) {
      for (let i = 0; i < nodes.length; i++) {
        for (let j = i + 1; j < nodes.length; j++) {
          const a = nodes[i];
          const b = nodes[j];
          const dx = b.px - a.px;
          const dy = b.py - a.py;
          const dist = Math.hypot(dx, dy);
          const minD = a.rad + b.rad + 2.5;
          if (dist < minD) {
            const ang = dist > 0.01 ? Math.atan2(dy, dx) : ((i * 2.39996) % (Math.PI * 2));
            const push = (minD - dist) * 0.45;
            a.px -= Math.cos(ang) * push;
            a.py -= Math.sin(ang) * push;
            b.px += Math.cos(ang) * push;
            b.py += Math.sin(ang) * push;
          }
        }
      }
    }

    const lensPalette = ["var(--cl-0)", "var(--cl-1)", "var(--cl-2)", "var(--cl-3)", "var(--cl-4)", "var(--cl-5)"];
    const pickColor = (n) => {
      const c = n.c;
      const ev = n.ev;
      if (ovMatrixState.color === "review") {
        if (c.reviewStatus === "shortlisted") return "var(--emerald)";
        if (c.reviewStatus === "dismissed" || !ev.allKnockoutsPass) return "var(--crimson)";
        return "var(--cyan)";
      }
      if (ovMatrixState.color === "evidence") {
        if (ev.evidence.level >= 3) return "var(--emerald)";
        if (ev.evidence.level === 2) return "var(--cyan)";
        return "var(--amber)";
      }
      if (ovMatrixState.color === "lens") {
        const m = String(c.parametricCell || "").match(/L(\d{2})/);
        const idx = m ? Number(m[1]) % lensPalette.length : 0;
        return lensPalette[idx];
      }
      if (!ev.allKnockoutsPass || ev.mismatches.length > 0) return "var(--crimson)";
      if (c.flags?.isHybridSoftwareAppliance) return "var(--cyan)";
      return "var(--emerald)";
    };

    const topIds = new Set(
      [...nodes]
        .filter((n) => n.ev.allKnockoutsPass)
        .sort((a, b) => b.ev.rawScore - a.ev.rawScore)
        .slice(0, 6)
        .map((n) => n.c.id)
    );

    const nodesSvg = nodes
      .map((n) => {
        const fill = pickColor(n);
        const code = n.c.name.includes("·") ? n.c.name.split("·")[0].trim().slice(0, 5) : n.c.name.slice(0, 5).toUpperCase();
        const isShort = n.c.reviewStatus === "shortlisted";
        const showTxt = nodes.length <= 24 || ovMatrixState.zoom >= 1.4 || isShort || topIds.has(n.c.id);
        const flipLeft = n.px > padL + plotW - 48;
        const lblX = flipLeft ? n.px - n.rad - 4 : n.px + n.rad + 3;
        const lblAnchor = flipLeft ? "end" : "start";
        return `
        <g class="matrix-node" tabindex="0" role="button" data-matrix-id="${escapeHtml(n.c.id)}"
           aria-label="${escapeHtml(n.c.name)}">
          ${isShort ? `<circle cx="${n.px.toFixed(1)}" cy="${n.py.toFixed(1)}" r="${(n.rad + 2.5).toFixed(1)}" fill="none" stroke="var(--emerald)" stroke-width="1" stroke-dasharray="2 2" />` : ""}
          <circle cx="${n.px.toFixed(1)}" cy="${n.py.toFixed(1)}" r="${n.rad.toFixed(1)}" fill="${fill}" fill-opacity="0.82" stroke="var(--chart-node-stroke)" stroke-width="1.2" />
          ${showTxt ? `<text x="${lblX.toFixed(1)}" y="${(n.py + 3).toFixed(1)}" text-anchor="${lblAnchor}" class="matrix-dot-label">${escapeHtml(code)}</text>` : ""}
        </g>`;
      })
      .join("");

    const tickFracs = [0, 0.25, 0.5, 0.75, 1];
    const xTicksSvg = tickFracs
      .map((f) => {
        const gx = (padL + f * plotW).toFixed(1);
        const val = xMin + (uMin + f * uSpan) * xSpan;
        const lineStyle = f > 0 && f < 1 ? `stroke="var(--chart-grid)" stroke-dasharray="3 3"` : "";
        return `
          ${lineStyle ? `<line x1="${gx}" y1="${padT}" x2="${gx}" y2="${padT + plotH}" ${lineStyle} />` : ""}
          <text x="${gx}" y="${padT + plotH + 13}" text-anchor="middle" class="matrix-tick">${escapeHtml(xm.tick(val))}</text>
        `;
      })
      .join("");

    const yTicksSvg = tickFracs
      .map((f) => {
        const gy = (padT + plotH - f * plotH).toFixed(1);
        const val = yMin + (vMin + f * vSpan) * ySpan;
        const lineStyle = f > 0 && f < 1 ? `stroke="var(--chart-grid)" stroke-dasharray="3 3"` : "";
        return `
          ${lineStyle ? `<line x1="${padL}" y1="${gy}" x2="${padL + plotW}" y2="${gy}" ${lineStyle} />` : ""}
          <text x="${padL - 7}" y="${(Number(gy) + 3).toFixed(1)}" text-anchor="end" class="matrix-tick">${escapeHtml(ym.tick(val))}</text>
        `;
      })
      .join("");

    const svg = `
      <svg class="matrix-svg" data-zoom="${z.toFixed(2)}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Interactive Multi-Dimensional Idea Matrix">
        <defs>
          <clipPath id="ovPlotClip">
            <rect x="${padL + 1}" y="${padT + 1}" width="${plotW - 2}" height="${plotH - 2}" />
          </clipPath>
        </defs>
        <rect x="${padL}" y="${padT}" width="${plotW}" height="${plotH}" fill="none" stroke="var(--chart-axis)" stroke-width="1" />
        ${xTicksSvg}
        ${yTicksSvg}
        <text x="${padL}" y="16" class="matrix-axis-hint">${escapeHtml(ym.hint)}</text>
        <text x="${W - padR}" y="16" text-anchor="end" class="matrix-axis-hint">${evaluated.length > renderEvalPool.length ? `SAMPLE ${renderEvalPool.length}/${evaluated.length} · ` : ""}SIZE = 12-MO SURPLUS (${getCurrencyCfg().atlasUnit || "$k"}) · RING = SHORTLISTED</text>
        <text x="${padL + plotW / 2}" y="${H - 21}" text-anchor="middle" class="matrix-axis-title">${escapeHtml(xm.title)} [${escapeHtml(xm.unit)}]</text>
        <text x="${padL + plotW / 2}" y="${H - 7}" text-anchor="middle" class="matrix-axis-hint">${escapeHtml(xm.hint)}</text>
        <text x="16" y="${padT + plotH / 2}" text-anchor="middle" transform="rotate(-90 16 ${padT + plotH / 2})" class="matrix-axis-title">${escapeHtml(ym.title)} [${escapeHtml(ym.unit)}]</text>
        <g clip-path="url(#ovPlotClip)">
          ${nodesSvg}
        </g>
      </svg>
    `;

    const container = document.getElementById("matrixContainer");
    container.innerHTML = svg;

    // Wheel zoom + drag-pan on overview matrix
    const svgEl = container.querySelector(".matrix-svg");
    if (svgEl) {
      svgEl.addEventListener("wheel", (e) => {
        e.preventDefault();
        const factor = e.deltaY < 0 ? 1.2 : 1 / 1.2;
        ovMatrixState.zoom = Math.max(1, Math.min(4, Number((ovMatrixState.zoom * factor).toFixed(2))));
        if (ovMatrixState.zoom <= 1.02) {
          ovMatrixState.zoom = 1;
          ovMatrixState.panX = 0;
          ovMatrixState.panY = 0;
        }
        renderOpportunityMatrix(ovMatrixState.lastEvaluated);
      }, { passive: false });

      let dragging = false;
      let moved = false;
      let sx = 0, sy = 0, spx = 0, spy = 0;
      svgEl.addEventListener("mousedown", (e) => {
        if (ovMatrixState.zoom <= 1) return;
        dragging = true;
        moved = false;
        sx = e.clientX;
        sy = e.clientY;
        spx = ovMatrixState.panX;
        spy = ovMatrixState.panY;
      });
      const onMove = (e) => {
        if (!dragging) return;
        const dx = e.clientX - sx;
        const dy = e.clientY - sy;
        if (Math.abs(dx) > 4 || Math.abs(dy) > 4) moved = true;
        const rect = svgEl.getBoundingClientRect();
        const scale = rect.width ? (1 / rect.width) / ovMatrixState.zoom : 0.002;
        ovMatrixState.panX = Math.max(-0.45, Math.min(0.45, spx + dx * scale));
        ovMatrixState.panY = Math.max(-0.45, Math.min(0.45, spy - dy * scale));
      };
      const onUp = () => {
        if (!dragging) return;
        dragging = false;
        window.removeEventListener("mousemove", onMove);
        window.removeEventListener("mouseup", onUp);
        if (moved) renderOpportunityMatrix(ovMatrixState.lastEvaluated);
      };
      svgEl.addEventListener("mousedown", () => {
        if (!dragging) return;
        window.addEventListener("mousemove", onMove);
        window.addEventListener("mouseup", onUp);
      });
    }

    const hoverBar = document.getElementById("ovMatrixHoverBar");
    const byId = new Map(nodes.map((n) => [n.c.id, n]));
    container.querySelectorAll("[data-matrix-id]").forEach((node) => {
      const openQuick = () => openQuickView(node.dataset.matrixId);
      node.addEventListener("mouseenter", () => {
        const info = byId.get(node.dataset.matrixId);
        if (!info || !hoverBar) return;
        hoverBar.innerHTML = `<span><strong style="color:var(--ink)">${escapeHtml(info.c.name)}</strong> · ${escapeHtml(info.c.parametricCell || info.c.track)}</span>
          <span style="color:var(--cyan)">RAW ${info.ev.rawScore} · GM ${info.calc.grossMarginPct}% · LIV BE ${info.calc.livingBreakEvenUnitsMo ?? "—"}u · SURPLUS ${formatCurrencyK(info.calc.annualNetSurplus)}</span>`;
      });
      node.addEventListener("click", openQuick);
      node.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          openQuick();
        }
      });
    });
  }

  function getCandidateEconSnapshot(c) {
    const ued = activeMeta.founderConstraints?.unitEconDefaults || Engine.UNIT_ECON_DEFAULTS || {};
    const e = c.econ || {
      sellPrice: ued.fallbackManualSellPrice ?? 2500,
      landedBom: ued.landedBom ?? 700,
      outsourcedMfg: ued.outsourcedMfg ?? 150,
      pkgShip: ued.pkgShip ?? 50,
      scrapPct: ued.scrapPct ?? 4,
      capex: ued.fallbackManualCapex ?? 1500,
      initialInventory: ued.fallbackManualInventory ?? 1500,
      liquidationPct: ued.liquidationPct ?? 50,
      targetMonthlyUnits: ued.targetMonthlyUnits ?? 4
    };
    return {
      econ: e,
      calc: Engine.computeUnitEconomics({
        personalDraw: state.profile.monthlyDraw ?? 0,
        fixedOverhead: state.profile.monthlyBusinessBurn ?? 500,
        livingFloorMonthly: state.profile.livingFloorMonthly ?? 3000,
        targetIncomeMonthly: state.profile.targetIncomeMonthly ?? 6000,
        ...e
      })
    };
  }

  function openQuickView(candidateId) {
    const c = state.candidates.find((x) => x.id === candidateId);
    if (!c) return;
    quickViewCandidateId = candidateId;
    const ev = Engine.evaluateCandidate(c, state);
    const { econ, calc } = getCandidateEconSnapshot(c);
    const dossier = c.dossier || {};
    const isMeta = c.ideaKind === "meta";
    const isOol = ev.limitStatus === "OUT_OF_LIMITS";

    const problemText = dossier.problemSolved || c.demandSupply || c.whatItIs || "Not specified";
    const demandNote = (c.demandSupply && dossier.problemSolved && !dossier.problemSolved.includes(c.demandSupply))
      ? c.demandSupply
      : "";
    const whatItIs = c.whatItIs || "";
    const solutionDetail = (dossier.solutionDetail && dossier.solutionDetail !== whatItIs) ? dossier.solutionDetail : "";
    const physicalForm = (dossier.physicalForm && dossier.physicalForm !== whatItIs && dossier.physicalForm !== solutionDetail)
      ? dossier.physicalForm
      : "";
    const replacesText = dossier.replaces || c.competitors || "Not specified";

    const bd = typeof Engine.computeExpenseBreakdown === "function"
      ? Engine.computeExpenseBreakdown(c, state.profile)
      : null;
    const capBd = bd?.oneTimeCapex || { isItemized: false, items: [], econCapex: econ.capex || 0, effectiveTotal: econ.capex || 0 };
    const bomBd = bd?.recurringPerUnit || { isItemized: false, items: [], econLandedBom: econ.landedBom || 0, itemizedBomTotal: 0, outsourcedMfg: econ.outsourcedMfg || 0, pkgShip: econ.pkgShip || 0, variableCost: calc.variableCost };
    const wcBd = bd?.workingCapital || { isItemized: false, items: [], econInitialInventory: econ.initialInventory || 0, itemizedTotal: 0, totalCapitalAtRisk: calc.totalCapitalAtRisk, maxUnrecoverableLoss: calc.maxUnrecoverableLoss };
    const qvLines = (items, emptyTxt) =>
      items && items.length
        ? `<ul class="insp-exp-lines mt-8">${items.slice(0, 3).map((it) => `<li><span>${it.qty} × ${escapeHtml(it.name)}</span><strong class="mono">${formatCurrency(it.lineTotal)}</strong></li>`).join("")}${items.length > 3 ? `<li class="mono-dim">+${items.length - 3} more in Workbench</li>` : ""}</ul>`
        : `<div class="mono-dim micro-meta mt-8">${emptyTxt}</div>`;

    document.getElementById("quickViewTitle").textContent = c.name;
    document.getElementById("quickViewBody").innerHTML = `
      <div class="qv-narrative-head">
        <div class="chip-grid">
          <span class="mono-tag tag-cyan">${escapeHtml(c.track || "General")}</span>
          ${isMeta ? `<span class="mono-tag tag-meta">Meta Idea</span>` : ""}
          ${isOol ? `<span class="mono-tag tag-crimson">Out of Limits</span>` : ""}
        </div>
        <h2 class="qv-full-title">${escapeHtml(c.name)}</h2>
      </div>
      <div class="kv-box problem-box">
        <span class="kv-k">The Problem (Plain English)</span>
        <p class="narrative-prose">${escapeHtml(problemText)}</p>
        ${demandNote ? `<p class="narrative-sub-note"><strong>Market Pain Signal:</strong> ${escapeHtml(demandNote)}</p>` : ""}
      </div>
      <div class="kv-box solution-box">
        <span class="kv-k">The Solution &amp; How It Works</span>
        ${whatItIs ? `<p class="narrative-prose">${escapeHtml(whatItIs)}</p>` : ""}
        ${solutionDetail ? `<p class="narrative-prose mt-8">${escapeHtml(solutionDetail)}</p>` : ""}
        ${physicalForm ? `<p class="narrative-sub-note"><strong>Physical Form:</strong> ${escapeHtml(physicalForm)}</p>` : ""}
      </div>
      <div class="form-grid-2">
        <div class="kv-box"><span class="kv-k">Target Buyer</span><div class="narrative-prose">${escapeHtml(c.buyer || "Not specified")}</div></div>
        <div class="kv-box"><span class="kv-k">What It Replaces</span><div class="narrative-prose">${escapeHtml(replacesText)}</div></div>
      </div>
      <div class="chip-grid mt-8">
        <span class="mono-tag tone-${ev.verdict.tone}">${escapeHtml(ev.verdict.label)}</span>
        <span class="mono-tag">Raw: ${ev.rawScore}/100 · Ready: ${ev.effectiveReadiness}% (${escapeHtml(ev.evidence.code)})</span>
        <span class="mono-tag">Gate 0: ${escapeHtml((dossier.ballpark?.gate0Cost || `≤ ${getCurrencyCfg().symbol}1,000`) + " · " + (c.timeToCash || "—"))}</span>
      </div>
      <div class="form-grid-3">
        <div class="kv-box"><span class="kv-k">Ballpark Sell</span><strong class="mono">${formatCurrency(econ.sellPrice)}</strong></div>
        <div class="kv-box"><span class="kv-k">Gross Margin</span><strong class="mono" style="color:var(--emerald)">${calc.grossMarginPct}% (${formatCurrency(calc.contributionMargin)})</strong></div>
        <div class="kv-box"><span class="kv-k">Break-Even / Risk</span><strong class="mono">${calc.breakEvenUnitsMo ?? "—"} u/mo · Loss ${formatCurrency(calc.maxUnrecoverableLoss)}</strong></div>
      </div>
      <div class="qv-expense-section">
        <div class="insp-exp-head mono">
          <span>Expense &amp; BoM Split</span>
          <span class="mono-tag ${bd?.isLegacyFallback === false ? "tag-emerald" : "tag-amber"}">${bd?.isLegacyFallback === false ? `Itemized (${bd.totalItemCount})` : "Aggregate Econ"}</span>
        </div>
        <div class="qv-expense-grid mt-8">
          <div class="kv-box">
            <span class="kv-k">ONE-TIME CAPEX / EQUIPMENT</span>
            <strong class="mono">${formatCurrency(capBd.effectiveTotal ?? econ.capex ?? 0)}</strong>
            ${qvLines(capBd.items, "Aggregate econ.capex fallback")}
          </div>
          <div class="kv-box">
            <span class="kv-k">RECURRING PER-UNIT RAW MATERIALS &amp; BoM</span>
            <strong class="mono">${formatCurrency(bomBd.isItemized ? bomBd.itemizedBomTotal : (bomBd.econLandedBom ?? econ.landedBom ?? 0))}/u <span class="mono-dim">(Var ${formatCurrency(bomBd.variableCost ?? calc.variableCost)}/u)</span></strong>
            ${qvLines(bomBd.items, `Aggregate BoM + Mfg ${formatCurrency(econ.outsourcedMfg)} + Pkg ${formatCurrency(econ.pkgShip)}`)}
          </div>
          <div class="kv-box">
            <span class="kv-k">INITIAL INVENTORY / WORKING CAPITAL</span>
            <strong class="mono">${formatCurrency(wcBd.isItemized ? wcBd.itemizedTotal : (wcBd.econInitialInventory ?? econ.initialInventory ?? 0))}</strong>
            ${qvLines(wcBd.items, `CAR ${formatCurrency(calc.totalCapitalAtRisk)} · Max Loss ${formatCurrency(calc.maxUnrecoverableLoss)}`)}
          </div>
        </div>
      </div>
      <div class="kv-box sra-box">
        <span class="kv-k">Single Riskiest Assumption</span>
        <div class="narrative-prose">${escapeHtml(c.sra || "Not defined")}</div>
      </div>
      ${ev.mismatches.length ? `<div class="mismatch-box"><strong>Profile Clash:</strong> ${escapeHtml(ev.mismatches.join(" "))}</div>` : ""}
    `;
    document.getElementById("candidateQuickViewDialog").showModal();
  }

  // ---------- RENDER: VIEW 2 TASKS EXECUTION MATRIX ----------
  function _isCandidateKilled(cand) {
    if (!cand) return false;
    const raw = String(cand.oppStatus || cand.status || "").trim().toLowerCase();
    if (raw === "killed") return true;
    return !raw && cand.reviewStatus === "dismissed";
  }

  function armOrConfirmDelete(btn, onConfirm, confirmLabel = "Confirm?") {
    if (!btn) {
      onConfirm();
      return;
    }
    if (btn.dataset.armed === "1") {
      if (btn._armTimer) {
        clearTimeout(btn._armTimer);
        btn._armTimer = null;
      }
      btn.dataset.armed = "0";
      btn.classList.remove("is-armed");
      if (btn.dataset.origHtml !== undefined) {
        btn.innerHTML = btn.dataset.origHtml;
      }
      onConfirm();
      return;
    }
    btn.dataset.origHtml = btn.innerHTML;
    btn.dataset.armed = "1";
    btn.classList.add("is-armed");
    btn.textContent = confirmLabel;
    btn._armTimer = setTimeout(() => {
      btn.dataset.armed = "0";
      btn.classList.remove("is-armed");
      if (btn.dataset.origHtml !== undefined) {
        btn.innerHTML = btn.dataset.origHtml;
      }
      btn._armTimer = null;
    }, 3500);
  }
  window.VentureArmConfirm = armOrConfirmDelete;

  function getEffectiveCapitalCeiling() {
    const rawSg = state?.selfGraph?.capitalCeiling ?? state?.selfGraph?.capital_ceiling;
    if (rawSg !== undefined && rawSg !== null && rawSg !== "" && Number.isFinite(Number(rawSg)) && Number(rawSg) > 0) {
      return Number(rawSg);
    }
    const rawProf = state?.profile?.hardCap;
    if (rawProf !== undefined && rawProf !== null && rawProf !== "" && Number.isFinite(Number(rawProf)) && Number(rawProf) > 0) {
      return Number(rawProf);
    }
    return Number(activeMeta?.founderConstraints?.profileDefaults?.hardCap ?? Engine.CAPITAL_BREACH_CURVE?.baselineCap ?? 25000);
  }

  function syncScaledTrancheUi() {
    const fc = activeMeta?.founderConstraints || {};
    const effectiveCap = getEffectiveCapitalCeiling();
    const scaled = typeof Engine.scaleBudgetTranches === "function"
      ? Engine.scaleBudgetTranches(effectiveCap, fc.budgetTranches)
      : (fc.budgetTranches || []);
    const txGateSel = document.getElementById("txGate");
    if (txGateSel && scaled.length) {
      const prevVal = txGateSel.value;
      const trancheOpts = scaled.map((t) => {
        const capTxt = formatCurrency(t.cap);
        const lbl = t.gate === "Working Capital"
          ? `${t.gate} (${capTxt})`
          : `${t.gate} (Cap ${capTxt})`;
        return `<option value="${escapeHtml(t.gate)}">${escapeHtml(lbl)}</option>`;
      });
      const nonTrancheOpts = (fc.nonTrancheLedgerGates || [])
        .filter((g) => g.gate !== "Init")
        .map((g) => `<option value="${escapeHtml(g.gate)}">${escapeHtml(g.selectLabel || g.gate)}</option>`);
      txGateSel.innerHTML = trancheOpts.concat(nonTrancheOpts).join("");
      if (prevVal) txGateSel.value = prevVal;
    }
    const guideEl = document.getElementById("telemetryStageGateGuide");
    if (guideEl && scaled.length >= 4) {
      guideEl.innerHTML = `<strong>2. Stage-Gate Ceiling</strong>Track Gate 0 (<code>≤${escapeHtml(formatCurrency(scaled[0].cap))}</code>), Gate 1 (<code>≤${escapeHtml(formatCurrency(scaled[1].cap))}</code>), Gate 2 (<code>≤${escapeHtml(formatCurrency(scaled[2].cap))}</code>), and Working Capital (<code>${escapeHtml(formatCurrency(scaled[3].cap))}</code>) scaled to your <code>${escapeHtml(formatCurrency(effectiveCap))}</code> ceiling; unlocking higher capital requires Score &gt; 85 + Paid Pilot L4.`;
    }
  }

  function classifyIdeaTrack(cand) {
    if (typeof Engine.classifyIdeaTrack === "function") return Engine.classifyIdeaTrack(cand);
    return "hardware";
  }

  function isSoftwareOrServiceIdea(cand) {
    return classifyIdeaTrack(cand) !== "hardware";
  }

  function buildUnifiedTasks(includeGraveyard = taskShowGraveyard) {
    const rows = [];
    state.experiments.forEach((e, idx) => {
      const cand = state.candidates.find((c) => c.id === e.candidateId);
      const isKilled = _isCandidateKilled(cand);
      if (!includeGraveyard && isKilled) return;
      const isVerified = e.status === "Passed";
      const isActive = e.status === "Running";
      const isOpen = e.status === "Queued";
      rows.push({
        code: `EXP-${String(idx + 1).padStart(2, "0")}`,
        priority: isActive ? "P0" : isOpen ? "P1" : "P2",
        type: "kill-test",
        typeLabel: "Kill-Test",
        id: e.id,
        candidateId: e.candidateId,
        candidateShort: cand ? cand.name.split("·")[0].trim() : "UNLINKED",
        isKilled,
        title: e.title,
        subtitle: `Cap ${e.timeCapHrs}h / ${formatCurrency(e.cashCap)} · Risk: ${e.sra}`,
        url: "",
        updatedAt: e.updatedAt ? String(e.updatedAt).slice(0, 10) : (e.createdAt ? String(e.createdAt).slice(0, 10) : todayISO()),
        deadline: e.deadline || "",
        status: e.status,
        tone: e.status === "Passed" ? "success" : e.status === "Killed" ? "danger" : e.status === "Running" ? "info" : "warn",
        bucket: isVerified ? "verified" : isActive ? "active" : "open"
      });
    });

    (state.validationBets || []).forEach((b, idx) => {
      const cand = state.candidates.find((c) => c.id === b.opportunityId);
      const isKilled = _isCandidateKilled(cand);
      if (!includeGraveyard && isKilled) return;
      const st = String(b.status || "planned").toLowerCase();
      const isVerified = st === "passed";
      const isActive = st === "running";
      const isFailed = st === "failed" || st === "aborted";
      rows.push({
        code: `BET-${String(idx + 1).padStart(2, "0")}`,
        priority: isActive ? "P0" : (!isVerified && !isFailed) ? "P1" : "P2",
        type: "bet",
        typeLabel: "Bet",
        id: b.id,
        candidateId: b.opportunityId || "",
        candidateShort: cand ? cand.name.split("·")[0].trim() : "UNLINKED",
        isKilled,
        title: b.hypothesis || b.title || "Validation Bet",
        subtitle: `${b.timeBoxHours ?? 4}h · ${formatCurrency(b.budgetUsd || 0)} · Metric: ${b.successMetric || "TBD"}${b.outcome ? ` · Outcome: ${b.outcome}` : ""}`,
        url: "",
        updatedAt: b.updatedAt ? String(b.updatedAt).slice(0, 10) : (b.createdAt ? String(b.createdAt).slice(0, 10) : todayISO()),
        deadline: b.deadline || "",
        status: st,
        tone: isVerified ? "success" : isFailed ? "danger" : isActive ? "info" : "warn",
        bucket: isVerified ? "verified" : isActive ? "active" : "open"
      });
    });

    state.buyers.forEach((b, idx) => {
      const cand = state.candidates.find((c) => c.id === b.candidateId);
      const isKilled = _isCandidateKilled(cand);
      if (!includeGraveyard && isKilled) return;
      const outCls = typeof Engine.classifyBuyerOutreach === "function"
        ? Engine.classifyBuyerOutreach(b)
        : { bucket: Engine.isMomTestVerified(b) ? "verified" : "contacted", isVerified: Engine.isMomTestVerified(b), isSoftCompliment: false, badgeLabel: Engine.isMomTestVerified(b) ? "Mom Test Verified" : (b.status || "Not Sent"), status: b.status || "Not Sent" };
      const isVerified = outCls.isVerified;
      const isSoftCompliment = outCls.isSoftCompliment;
      const isActive = !isVerified && (["DM / Demo Sent", "Replied", "Call Done"].includes(b.status) || isSoftCompliment);
      const mtTagClean = outCls.status === "Pilot / LOI"
        ? "[LOI]"
        : outCls.isVerified
          ? "[Mom Test Verified]"
          : isSoftCompliment
            ? "[Unverified Praise]"
            : "";
      const subParts = [
        String(b.location || "").trim(),
        String(b.channel || "").trim(),
        mtTagClean,
        b.painQuote ? `“${b.painQuote}”` : ""
      ].filter(Boolean);
      rows.push({
        code: `BUY-${String(idx + 1).padStart(2, "0")}`,
        priority: cand && cand.flags?.isHybridSoftwareAppliance ? "P0" : "P1",
        type: "outreach",
        typeLabel: "Outreach",
        id: b.id,
        candidateId: b.candidateId,
        candidateShort: cand ? cand.name.split("·")[0].trim() : "GENERAL",
        isKilled,
        title: b.company,
        subtitle: subParts.join(" · "),
        url: safeUrl(b.url),
        updatedAt: b.updatedAt ? String(b.updatedAt).slice(0, 10) : todayISO(),
        deadline: b.deadline || "",
        status: isSoftCompliment ? `${b.status} (UNVERIFIED)` : b.status,
        tone: isSoftCompliment ? "warn" : isVerified ? "success" : isActive ? "info" : "warn",
        bucket: isVerified ? "verified" : isActive ? "active" : "open"
      });
    });

    return rows;
  }

  function closeBetResolvePopover() {
    pendingResolveBet = null;
    const pop = document.getElementById("betResolvePopover");
    if (pop) {
      pop.hidden = true;
      pop.classList.add("hidden");
    }
  }

  function openBetResolvePopover(bet, defaultNextStatus) {
    const pop = document.getElementById("betResolvePopover");
    const form = document.getElementById("betResolveForm");
    if (!pop || !form) {
      return getDecisionCallbacks().onResolveBet(
        bet.id,
        defaultNextStatus,
        bet.outcome || "",
        bet.evidenceId ? (defaultNextStatus === "passed" ? "Verified" : "Contradicted") : null
      );
    }
    pendingResolveBet = { bet, defaultNextStatus };

    const titleEl = document.getElementById("betResolveTitle");
    const statusSel = document.getElementById("betResolveStatusSelect");
    const outcomeInp = document.getElementById("betResolveOutcome");
    const evField = document.getElementById("betResolveEvidenceField");
    const evSel = document.getElementById("betResolveEvidenceSelect");

    if (titleEl) {
      titleEl.textContent = `Resolve Bet → ${String(defaultNextStatus || "passed").toUpperCase()}`;
    }
    if (statusSel) {
      statusSel.value = defaultNextStatus === "failed" ? "failed" : "passed";
    }
    if (outcomeInp) {
      outcomeInp.value = bet.outcome || "";
    }

    const hasEvidence = Boolean(bet.evidenceId && String(bet.evidenceId).trim());
    if (evField) {
      evField.hidden = !hasEvidence;
      evField.classList.toggle("hidden", !hasEvidence);
    }
    if (evSel) {
      evSel.disabled = !hasEvidence;
      evSel.value = hasEvidence ? (defaultNextStatus === "failed" ? "Contradicted" : "Verified") : "";
    }

    pop.hidden = false;
    pop.classList.remove("hidden");
    outcomeInp?.focus();

    const cancelBtn = document.getElementById("betResolveCancelBtn");
    const dismissBtn = document.getElementById("betResolveDismissBtn");
    if (cancelBtn) cancelBtn.onclick = closeBetResolvePopover;
    if (dismissBtn) dismissBtn.onclick = closeBetResolvePopover;
    pop.onkeydown = (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        closeBetResolvePopover();
      }
    };

    form.onsubmit = async (e) => {
      e.preventDefault();
      const target = pendingResolveBet;
      if (!target) return;
      const nextSt = statusSel ? statusSel.value : target.defaultNextStatus;
      const outcomeText = outcomeInp ? outcomeInp.value.trim() : (target.bet.outcome || "");
      const evConf = hasEvidence && evSel && !evSel.disabled ? (evSel.value || null) : null;
      closeBetResolvePopover();
      await getDecisionCallbacks().onResolveBet(target.bet.id, nextSt, outcomeText, evConf);
    };
  }

  async function cycleTaskStatus(type, id) {
    if (type === "bet") {
      const cur = (state.validationBets || []).find((b) => b.id === id);
      if (!cur) return;
      const order = ["planned", "running", "passed", "failed"];
      const curStatus = String(cur.status || "planned").toLowerCase();
      const nextStatus = order[(order.indexOf(curStatus) + 1) % order.length];
      if (nextStatus === "passed" || nextStatus === "failed") {
        openBetResolvePopover(cur, nextStatus);
        return;
      }
      if (storageMode === "local-disk") {
        try {
          const res = await fetch("/api/decision/bets", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ ...cur, status: nextStatus })
          });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          await syncStateFromDisk({ forceRefresh: true });
          renderAll();
          showVentureToast(`Bet updated to ${nextStatus.toUpperCase()}.`, "ok");
          return;
        } catch (err) {
          showVentureToast(`Could not update bet: ${err.message}`, "error");
          return;
        }
      }
      mutateState(() => {
        cur.status = nextStatus;
      });
      showVentureToast(`Bet updated to ${nextStatus.toUpperCase()}.`, "ok");
      return;
    }

    let nextLabel = "";
    mutateState(() => {
      if (type === "kill-test") {
        const exp = state.experiments.find((e) => e.id === id);
        if (!exp) return;
        const order = ["Queued", "Running", "Passed", "Pivoted", "Killed"];
        const nextIdx = (order.indexOf(exp.status) + 1) % order.length;
        exp.status = order[nextIdx];
        exp.updatedAt = todayISO();
        nextLabel = exp.status;
      } else {
        const buyer = state.buyers.find((b) => b.id === id);
        if (!buyer) return;
        const order = Engine.BUYER_STAGES;
        const nextIdx = (order.indexOf(buyer.status) + 1) % order.length;
        buyer.status = order[nextIdx];
        buyer.updatedAt = todayISO();
        nextLabel = buyer.status;
        const ent = (state.entities || []).find((e) => e.id === id);
        if (ent) {
          ent.status = buyer.status;
          ent.updatedAt = buyer.updatedAt;
        }
      }
    });
    if (nextLabel) showVentureToast(`Task updated to ${nextLabel}.`, "info");
  }

  function trimAtWord(str, maxLen) {
    const clean = String(str || "").replace(/\s+/g, " ").trim();
    if (clean.length <= maxLen) return clean;
    const cut = clean.slice(0, maxLen);
    const lastSpace = cut.lastIndexOf(" ");
    return (lastSpace > Math.floor(maxLen * 0.6) ? cut.slice(0, lastSpace) : cut).replace(/[.,;:\-–]+$/, "") + "…";
  }

  function buildTaskPlaybook(row, cand, exp, bet) {
    const isOutreach = row.type === "outreach";
    const trackKind = classifyIdeaTrack(cand);
    const isSaas = trackKind === "saas";
    const isService = trackKind === "service";
    const isSoftwareService = isSaas || isService;
    const buyerSeg = cand && cand.buyer
      ? trimAtWord(cand.buyer.split("·")[0].trim(), 65)
      : (isSaas ? "product & engineering leaders" : isService ? "operations & logistics managers" : "engineering & hardware teams");
    const company = isOutreach ? row.title : buyerSeg;
    const candName = cand ? cand.name : row.title;
    const shortProd = candName.includes("·") ? candName.split("·").slice(1).join("·").trim() : candName;
    const sellPrice = cand && cand.econ?.sellPrice ? formatCurrency(cand.econ.sellPrice) : (isSoftwareService ? "$350–$650/mo" : "$1,500–$5,000");
    const rawReplaces = (cand && (cand.dossier?.replaces || cand.competitors)) || (isSoftwareService ? "bloated enterprise suites or brittle manual spreadsheets" : "legacy enterprise tools or brittle manual scripts");
    const replaces = rawReplaces.replace(/^replaces\s+/i, "").trim();
    const problemSnippet = trimAtWord((cand && cand.dossier?.problemSolved) || (cand && cand.whatItIs) || row.subtitle || "", 260);
    const sra = (bet && bet.hypothesis) || (exp && exp.sra) || (cand && cand.sra) || "Confirm active recurring pain, current spend/workaround, and willingness to commit to a time-boxed pilot.";
    const passCrit = (bet && bet.successMetric) || (exp && exp.passCriteria) || "≥2 buyers confirm active pain + current spend/workaround and agree to a 15-min discovery call or paid pilot.";
    const killCrit = (exp && exp.killCriteria) || "0 of 6 reply with real pain, or buyers refuse standalone budget and rely on free DIY workarounds.";
    const isRecurring = isSoftwareService || String(cand?.parametricCell || "").includes("A6") || String(cand?.parametricCell || "").includes("A7") || /recurring|subscription|refill|swap|annual/i.test(candName);

    let custom = null;
    const notesPool = Array.isArray(state.ideaNotes) ? state.ideaNotes : [];
    if (cand && notesPool.length) {
      const pbNote = notesPool.find((n) => n.ideaId === cand.id && (n.category === "OUTREACH_PLAYBOOK" || String(n.body || "").includes("[OUTREACH_PLAYBOOK]")));
      if (pbNote) {
        try {
          const jsonStart = pbNote.body.indexOf("{");
          if (jsonStart !== -1) custom = JSON.parse(pbNote.body.slice(jsonStart));
        } catch (_) {}
      }
    }

    const reasonLine = isOutreach
      ? `I noticed ${company} is active in ${trimAtWord(row.subtitle.split("·")[0].trim() || buyerSeg, 50)}. Right now I'm talking to 5 ${isSoftwareService ? "teams" : "technical leads"} who are stuck choosing between ${trimAtWord(replaces, 95)} and brittle DIY workarounds.`
      : `I'm talking to 5 ${isSoftwareService ? "operators & engineering leaders" : "technical leads"} across ${buyerSeg} who are stuck choosing between ${trimAtWord(replaces, 95)} and brittle DIY workarounds.`;

    const callScript = custom?.coldCall || (isSoftwareService
      ? `[CUSTOMER DISCOVERY CALL · 15 MIN]
Use after an async reply or warm intro. Focus 80% on past workflow failures and current spend before mentioning your solution.

[0–2m · Grounded Context]
"Hi [Name], thanks for making time. I'm researching how ${buyerSeg} currently handle ${trimAtWord(shortProd, 65)} without getting stuck in ${trimAtWord(replaces, 65)}."

[2–10m · Past Behavior & Cost]
"Walk me through the last time this workflow broke or delayed your team — what did it cost in engineering hours, missed deals, or rework? What tools or manual scripts are you paying for right now?"

[10–15m · Pilot Reality Check]
"We're running a low-lift pilot (~${sellPrice}) to test fixing that exact bottleneck. Before we scope anything, what security, compliance, or workflow requirement would make it a hard NO for your team?"`
      : `[WARM / SCHEDULED CALL ONLY]
Use only after an async reply, a vendor quote exchange, or once you have a working demo / sample spec to show.

[0–15s · Context Reminder]
"Hi [Name], [Your Name] here — following up on our note about ${trimAtWord(shortProd, 65)}. Thanks for taking 5 minutes."

[15–45s · Grounded Question]
"${reasonLine}"

[45s+ · Proof / Reality Check]
"I put together [demo clip / sample kit / spec sheet] around ~${sellPrice}${isRecurring ? " with recurring replenishment" : ""} — before I lock anything, where does your current setup actually break or stall?"`);

    const whatsappScript = custom?.whatsapp || (isSoftwareService
      ? `Hi [Name] — [Your Name] here. Quick question, no pitch.

[Attach a 45-sec Loom / clickable workflow preview.]

${isOutreach ? `Noticed ${company}'s stack and` : "We"} built a lightweight proof-of-concept for ${trimAtWord(shortProd, 80)} (~${sellPrice}) so teams don't have to choose between ${trimAtWord(replaces, 70)} and fragile internal scripts.

Test hypothesis: ${trimAtWord(sra, 120)}

When this broke on your team last quarter, how did you work around it — or is your current setup already fine? A 1-line reply helps hugely.`
      : `Hi [Name] — [Your Name] here. Quick note, no sales pitch.

[Attach a 30–60 sec working demo clip, prototype photo, or spec sheet.]

${isOutreach ? `Saw ${company}'s work and put together a proof-of-concept for` : `Built a quick proof-of-concept for`} ${trimAtWord(shortProd, 80)} (~${sellPrice}${isRecurring ? " + repeat replenishment" : ""}) as a streamlined alternative to ${trimAtWord(replaces, 80)}.

Does this match a real bottleneck on your team, or is your current workflow already sufficient? A quick yes/no helps a lot.`);

    const emailScript = custom?.email || (isSoftwareService
      ? `Subject: Quick workflow question for ${company} — ${trimAtWord(shortProd, 52)}

Hi [Name],

I'm [Your Name], building a lightweight workflow tool for ${shortProd} (target pilot ~${sellPrice}) as a focused alternative to ${trimAtWord(replaces, 95)}.

Rather than guessing in a vacuum, I'm running a short customer discovery sprint:
1. Where does your current setup lose the most team hours or audit/ops reliability?
2. What are you paying today (tools or internal engineering time) to patch around it?
3. If a zero-setup pilot proved measurable ROI in 14 days, what single blocker (security, integration, budget) would stop it?

Happy to keep this 100% async over email, or send a 45-sec walkthrough if useful.

Best,
[Your Name]`
      : `Subject: Working proof / spec check for ${company} — ${trimAtWord(shortProd, 52)}

Hi [Name],

I'm [Your Name], an independent product builder sharing a concrete [60-sec demo clip / sample spec sheet] for ${shortProd} (target band ~${sellPrice}${isRecurring ? " with recurring module/refill support" : ""}), aimed at replacing ${trimAtWord(replaces, 95)}.

Two quick questions if this is relevant to ${company}:
1. Where does your current workflow or supplier setup actually lose time or reliability?
2. If we ran a low-commitment pilot or sample evaluation, what single spec would be a deal-breaker?

Happy to keep this purely async over email.

Best,
[Your Name]`);

    const vendorScript = custom?.vendorRfq || (isSaas
      ? `Subject: Technical Integration / Pilot Partner Check — ${trimAtWord(shortProd, 58)}

Hi [Partner / Infrastructure Team],

I'm [Your Name], building ${trimAtWord(shortProd, 65)} for ${buyerSeg}.

Before committing to our pilot architecture, could you confirm:
1. API rate limits, webhook reliability, and read-only / zero-egress security posture for early-stage B2B pilots.
2. Startup / sandbox pricing tiers and SOC2/data-residency compliance terms.
3. Typical onboarding timeline for an initial 5-customer pilot cohort.

Happy to share our architecture brief and integration checklist right away.

Best,
[Your Name]`
      : isService
      ? `Subject: Partner / 3PL SLA & Pilot Quote Inquiry — ${trimAtWord(shortProd, 54)}

Hi [Partner / Operations Lead],

I'm [Your Name], scoping a lean pilot for ${trimAtWord(shortProd, 65)} serving ${buyerSeg}.

Before locking our pilot SLA, could you share:
1. Guaranteed turnaround / transit SLAs, coverage lanes, and exception-handling process.
2. Minimum monthly volume or retainer thresholds for an initial 5-account pilot cohort.
3. Per-unit / per-shipment pricing tiers, onboarding lead time, and cancellation terms.

Happy to share our pilot volume forecast and service checklist right away.

Best,
[Your Name]`
      : `Subject: Quote + Repeat-Volume Inquiry — ${trimAtWord(shortProd, 58)}

Hi [Vendor Name],

I'm [Your Name], developing a repeatable B2B ${isRecurring ? "consumable / modular kit" : "product / benchtop unit"} (${trimAtWord(shortProd, 65)}).

I'm looking for a reliable manufacturing/supply partner for ongoing production. To compare quotes fairly, could you share:
1. Unit pricing & lead time for Qty 1 (prototype), Qty 5 (pilot), and Qty 20 (quarterly batch).
2. Material/grade specifications & standard tolerance capability.
3. Payment terms and sample dispatch timeline.

Happy to send drawings and BOM specs immediately upon reply.

Regards,
[Your Name]`);

    return {
      company,
      candName,
      shortProd,
      trackKind,
      isSoftwareService,
      isCustom: Boolean(custom),
      scripts: { vendor: vendorScript, whatsapp: whatsappScript, email: emailScript, call: callScript },
      whyCalling: custom?.whyCalling || problemSnippet || "Verify whether the pain is active and funded today rather than theoretical.",
      buyerExcite: custom?.buyerExcite || `Replaces ${trimAtWord(replaces, 115)} at ~${sellPrice} with lower complexity and a concrete working demo before any commitment.`,
      vendorExcite: custom?.vendorExcite || (isSaas
        ? `Clean API/stack integration with predictable pilot cohort usage and zero custom support drag.`
        : isService
        ? `Predictable pilot SLA volume with clear fulfillment/partner handoffs and low ops overhead.`
        : `Predictable repeat batches (Qty 1 → 5 → 20/qtr) with crisp specs and clear tolerances.`),
      sra,
      passCrit,
      killCrit,
      momQuestions: custom?.momQuestions || (isSoftwareService
        ? [
            "Walk me through the last time this workflow broke or blocked a customer/audit — what did it cost in hours or lost revenue?",
            "What are you paying today (existing SaaS tools, contractors, or internal engineering hours) to work around it?",
            "If a lightweight pilot fixed this in 14 days at your current workflow boundaries, what single security or procurement rule would still make it a hard NO?"
          ]
        : [
            "Walk me through the last time this workflow broke or delayed a batch — what did it actually cost in hours or scrap?",
            "What are you paying today (imported gear, external lab fees, or intern scripts) to work around it?",
            "If a working demo or stocked kit solved this on your own parts in 4 weeks, what single missing spec or compliance rule would still make it a hard NO?"
          ])
    };
  }

  function openBetEditModal(betId) {
    const dlg = document.getElementById("validationBetDialog");
    const form = document.getElementById("validationBetForm");
    if (!dlg || !form) return;
    const bet = (state.validationBets || []).find((b) => b.id === betId);
    if (!bet) return;

    form.reset();
    form.querySelectorAll(".bet-edit-extra").forEach((el) => el.remove());

    const oppSel = document.getElementById("betOppSelect");
    const evSel = document.getElementById("betEvSelect");
    const cands = state.candidates || [];
    if (oppSel) {
      oppSel.innerHTML = cands.map((c) => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name)}</option>`).join("");
      oppSel.value = bet.opportunityId || (cands[0]?.id || "");
    }

    const populateEvs = () => {
      if (!evSel || !oppSel) return;
      const targetOid = oppSel.value;
      const evs = (state.evidenceLedger || []).filter((e) => e.opportunityId === targetOid || (e.opportunityIds || []).includes(targetOid));
      evSel.innerHTML = `<option value="">-- Optional Linked Evidence --</option>` + evs.map((e) => `<option value="${escapeHtml(e.id)}">[${escapeHtml(e.confidence)} R${e.riskWeight}] ${escapeHtml(String(e.claim || "").slice(0, 72))}</option>`).join("");
      if (bet.evidenceId) evSel.value = bet.evidenceId;
    };
    if (oppSel) oppSel.onchange = populateEvs;
    populateEvs();

    document.getElementById("betHypothesis").value = bet.hypothesis || "";
    document.getElementById("betMetric").value = bet.successMetric || "";
    document.getElementById("betDeadline").value = bet.deadline || todayISO();
    document.getElementById("betHours").value = bet.timeBoxHours ?? 4;
    document.getElementById("betBudget").value = bet.budgetUsd ?? 0;

    const extra = document.createElement("div");
    extra.className = "bet-edit-extra form-grid-2";
    extra.innerHTML = `
      <div class="field">
        <label for="betEditStatus">Status</label>
        <select id="betEditStatus">
          <option value="planned">planned</option>
          <option value="running">running</option>
          <option value="passed">passed</option>
          <option value="failed">failed</option>
        </select>
      </div>
      <div class="field">
        <label for="betEditOutcome">Outcome / Result Notes</label>
        <input type="text" id="betEditOutcome" placeholder="What happened in the real-world test?" value="${escapeHtml(bet.outcome || "")}" />
      </div>
    `;
    const actionsEl = form.querySelector(".dialog-actions");
    if (actionsEl) form.insertBefore(extra, actionsEl);
    else form.appendChild(extra);
    const statusEl = document.getElementById("betEditStatus");
    if (statusEl) statusEl.value = String(bet.status || "planned").toLowerCase();

    const cleanup = () => {
      form.querySelectorAll(".bet-edit-extra").forEach((el) => el.remove());
    };
    dlg.addEventListener("close", cleanup, { once: true });

    form.onsubmit = async (e) => {
      e.preventDefault();
      if (!form.checkValidity()) {
        form.reportValidity();
        return;
      }
      const nextStatus = document.getElementById("betEditStatus")?.value || bet.status || "planned";
      const nextOutcome = document.getElementById("betEditOutcome")?.value.trim() || "";
      const payload = {
        ...bet,
        id: bet.id,
        opportunityId: oppSel ? oppSel.value : bet.opportunityId,
        evidenceId: evSel ? evSel.value : bet.evidenceId,
        hypothesis: document.getElementById("betHypothesis").value.trim(),
        successMetric: document.getElementById("betMetric").value.trim(),
        deadline: document.getElementById("betDeadline").value || todayISO(),
        timeBoxHours: Number(document.getElementById("betHours").value) || 4,
        budgetUsd: Number(document.getElementById("betBudget").value) || 0,
        status: nextStatus,
        outcome: nextOutcome
      };

      if (storageMode === "local-disk") {
        try {
          const res = await fetch("/api/decision/bets", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload)
          });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          if (nextStatus === "passed" || nextStatus === "failed") {
            await fetch(`/api/decision/bets/${encodeURIComponent(bet.id)}/resolve`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                status: nextStatus,
                outcome: nextOutcome,
                updateEvidenceConfidence: payload.evidenceId ? (nextStatus === "passed" ? "Verified" : "Contradicted") : null
              })
            });
          }
          await syncStateFromDisk({ forceRefresh: true });
          renderAll();
          dlg.close("save");
          showVentureToast("Validation bet updated.", nextStatus === "failed" ? "warn" : "ok");
          return;
        } catch (err) {
          showVentureToast(`Could not save bet: ${err.message}`, "error");
          return;
        }
      }

      mutateState(() => {
        Object.assign(bet, payload);
      });
      dlg.close("save");
      showVentureToast("Validation bet updated.", "ok");
    };

    if (!dlg.open) dlg.showModal();
  }

  function renderTaskOutreachWorkbench(visibleRows) {
    const host = document.getElementById("taskOutreachWorkbench");
    if (!host) return;
    const row = (visibleRows || []).find((r) => `${r.type}:${r.id}` === selectedTaskKey) || (visibleRows && visibleRows[0]);
    if (!row) {
      host.innerHTML = `<div class="mono-dim panel-pad">No tasks match the current filter. Switch to All or launch a Validation Bet to open the Outreach &amp; Discovery Workbench.</div>`;
      return;
    }
    const rKey = `${row.type}:${row.id}`;
    const cand = state.candidates.find((c) => c.id === row.candidateId);
    const exp = row.type === "kill-test"
      ? state.experiments.find((e) => e.id === row.id)
      : state.experiments.find((e) => e.candidateId === row.candidateId);
    const bet = row.type === "bet"
      ? (state.validationBets || []).find((b) => b.id === row.id)
      : null;
    const pb = buildTaskPlaybook(row, cand, exp, bet);

    if (rKey !== lastPrepTaskKey) {
      lastPrepTaskKey = rKey;
      userSelectedPrepChannel = false;
    }
    if (!userSelectedPrepChannel) {
      selectedPrepChannel = pb.trackKind === "saas" ? "whatsapp" : "vendor";
    }
    const activeScript = pb.scripts[selectedPrepChannel] || (pb.trackKind === "saas" ? pb.scripts.whatsapp : pb.scripts.vendor);

    const tabsHtml = pb.trackKind === "saas"
      ? `
        <button type="button" class="filter-btn mono ${selectedPrepChannel === "whatsapp" ? "active" : ""}" data-prep-ch="whatsapp">${ico("message", 13)} SAAS PILOT DM</button>
        <button type="button" class="filter-btn mono ${selectedPrepChannel === "email" ? "active" : ""}" data-prep-ch="email">${ico("mail", 13)} CUSTOMER DISCOVERY</button>
        <button type="button" class="filter-btn mono ${selectedPrepChannel === "call" ? "active" : ""}" data-prep-ch="call">${ico("phone", 13)} DISCOVERY CALL</button>
        <button type="button" class="filter-btn mono ${selectedPrepChannel === "vendor" ? "active" : ""}" data-prep-ch="vendor">${ico("puzzle", 13)} TECH / API PARTNER</button>
      `
      : pb.trackKind === "service"
      ? `
        <button type="button" class="filter-btn mono ${selectedPrepChannel === "vendor" ? "active" : ""}" data-prep-ch="vendor">${ico("truck", 13)} PARTNER / 3PL SLA &amp; PILOT QUOTE</button>
        <button type="button" class="filter-btn mono ${selectedPrepChannel === "whatsapp" ? "active" : ""}" data-prep-ch="whatsapp">${ico("message", 13)} PILOT DM</button>
        <button type="button" class="filter-btn mono ${selectedPrepChannel === "email" ? "active" : ""}" data-prep-ch="email">${ico("mail", 13)} PARTNER / BUYER EMAIL</button>
        <button type="button" class="filter-btn mono ${selectedPrepChannel === "call" ? "active" : ""}" data-prep-ch="call">${ico("phone", 13)} SLA DISCOVERY CALL</button>
      `
      : `
        <button type="button" class="filter-btn mono ${selectedPrepChannel === "vendor" ? "active" : ""}" data-prep-ch="vendor">${ico("wrench", 13)} VENDOR RFQ</button>
        <button type="button" class="filter-btn mono ${selectedPrepChannel === "whatsapp" ? "active" : ""}" data-prep-ch="whatsapp">${ico("message", 13)} PROOF-FIRST DM</button>
        <button type="button" class="filter-btn mono ${selectedPrepChannel === "email" ? "active" : ""}" data-prep-ch="email">${ico("mail", 13)} ASYNC EMAIL</button>
        <button type="button" class="filter-btn mono ${selectedPrepChannel === "call" ? "active" : ""}" data-prep-ch="call">${ico("phone", 13)} WARM / RFQ CALL</button>
      `;

    const modeBadge = pb.isCustom
      ? `${ico("check", 12)} Playbook`
      : pb.trackKind === "saas"
      ? "SaaS / Discovery"
      : pb.trackKind === "service"
      ? "Service / 3PL SLA"
      : "Proof-First Starter";

    host.innerHTML = `
      <div class="prep-head">
        <div>
          <div class="eyebrow mono">${escapeHtml(row.code)} · ${escapeHtml(row.typeLabel)} · ${modeBadge}</div>
          <h3>${escapeHtml(pb.company)}</h3>
          <div class="mono-dim">${cand ? `<a href="#/ideas/${encodeURIComponent(cand.id)}">${escapeHtml(pb.candName)}</a>` : escapeHtml(pb.candName)}</div>
        </div>
        <div class="prep-quick-actions">
          <button type="button" class="btn btn-sm btn-primary mono" id="prepAdvanceBtn" title="Advance task status">${escapeHtml(row.status.toUpperCase())} ↻</button>
          <button type="button" class="btn btn-sm btn-ghost mono" id="prepLogModalBtn">${row.type === "bet" ? "Log / Resolve" : "Log Reply"}</button>
        </div>
      </div>

      <div class="prep-channel-bar">
        <div class="prep-channel-tabs" role="tablist" aria-label="Outreach Channel Scripts">
          ${tabsHtml}
        </div>
        <button type="button" class="btn btn-sm btn-ghost mono" id="prepCopyScriptBtn">Copy Script</button>
      </div>

      <pre class="prep-script-box" id="prepScriptText">${escapeHtml(activeScript)}</pre>

      <div class="prep-card prep-card-emerald">
        <div class="prep-card-title mono">${pb.isSoftwareService ? "Why This Matters &amp; Buyer / Partner Hooks" : "Why This Matters &amp; What Excites Buyers / Vendors"}</div>
        <div class="prep-kv-row"><strong>Core Pain Reason:</strong> ${escapeHtml(pb.whyCalling)}</div>
        <div class="prep-kv-row"><strong>Buyer Excitement Hook:</strong> ${escapeHtml(pb.buyerExcite)}</div>
        <div class="prep-kv-row"><strong>${pb.isSoftwareService ? "Partner / Stack Hook:" : "Vendor Excitement Hook:"}</strong> ${escapeHtml(pb.vendorExcite)}</div>
      </div>

      <div class="prep-card prep-card-amber">
        <div class="prep-card-title mono">PROOF-ARTIFACT-FIRST OUTREACH GUIDELINES</div>
        <ul class="prep-list">
          <li><strong>Lead with Concrete Proof:</strong> ${pb.isSoftwareService ? "Share a 45-sec Loom walkthrough or live workflow sample before asking for buyer time." : "Share a 30–60 sec working demo, prototype photo, or clear spec sheet before asking for buyer time."}</li>
          <li><strong>Start Low-Friction:</strong> ${pb.isSoftwareService ? "Ask about past failures and current tool spend over async DM/email first." : "Begin with supplier quote requests, public-pain mining, or async technical feedback."}</li>
          <li><strong>Key Hypothesis / Risk:</strong> ${escapeHtml(pb.sra)}</li>
          <li><strong>Pass:</strong> ${escapeHtml(pb.passCrit)} · <strong>Kill:</strong> ${escapeHtml(pb.killCrit)}</li>
        </ul>
      </div>

      <div class="prep-card">
        <div class="prep-card-title mono">3 MOM-TEST QUESTIONS TO ASK LIVE (NEVER ASK "WOULD YOU BUY THIS?")</div>
        <ol class="prep-list">
          ${pb.momQuestions.map((q) => `<li>${escapeHtml(q)}</li>`).join("")}
        </ol>
      </div>
    `;

    host.querySelectorAll("[data-prep-ch]").forEach((btn) => {
      btn.addEventListener("click", () => {
        selectedPrepChannel = btn.dataset.prepCh;
        userSelectedPrepChannel = true;
        renderTaskOutreachWorkbench(visibleRows);
      });
    });
    document.getElementById("prepCopyScriptBtn")?.addEventListener("click", (e) => {
      const txt = document.getElementById("prepScriptText")?.textContent || "";
      navigator.clipboard?.writeText(txt).then(() => {
        e.target.innerHTML = `${ico("check", 12)} Copied`;
        showVentureToast("Copied script to clipboard.", "ok");
        setTimeout(() => { e.target.textContent = "Copy Script"; }, 1400);
      }).catch(() => {});
    });
    document.getElementById("prepAdvanceBtn")?.addEventListener("click", () => {
      cycleTaskStatus(row.type, row.id);
    });
    document.getElementById("prepLogModalBtn")?.addEventListener("click", () => {
      if (row.type === "kill-test") openExperimentModal(row.id, null);
      else if (row.type === "bet") openBetEditModal(row.id);
      else openBuyerModal(row.id);
    });
  }

  function renderTasks() {
    const focus = Engine.computeFocusMetrics(state);
    const showGraveyardEl = document.getElementById("taskShowGraveyardToggle");
    if (showGraveyardEl) showGraveyardEl.checked = taskShowGraveyard;
    const allRows = buildUnifiedTasks(taskShowGraveyard);
    const visibleBets = allRows.filter((r) => r.type === "bet");
    const betsCount = visibleBets.length;
    const runningBets = visibleBets.filter((b) => String(b.status || "").toLowerCase() === "running").length;
    const visibleExpCount = allRows.filter((r) => r.type === "kill-test").length;
    const visibleOutreachCount = allRows.filter((r) => r.type === "outreach").length;

    // Compact Task Stat Bar
    document.getElementById("taskStatBar").innerHTML = `
      <span class="mono-pill">Total: ${allRows.length}</span>
      <span class="mono-pill tag-cyan">Bets: ${betsCount} (${runningBets} active)</span>
      <span class="mono-pill tag-cyan">Kill-Tests: ${visibleExpCount} (${focus.runningExps} running · ${focus.completedExps} done)</span>
      <span class="mono-pill tag-amber">Outreach: ${focus.contacted}/${visibleOutreachCount}</span>
      <span class="mono-pill tag-emerald">Verified Signals: ${focus.confirmedSignals}</span>
    `;

    // Candidate track dropdown (capped cleanly for huge corpora)
    const candSel = document.getElementById("taskCandFilter");
    const taskOpts = buildCompactCandidateOptions(taskCandFilter !== "all" ? taskCandFilter : "", 250);
    candSel.innerHTML =
      `<option value="all">All Ideas (${state.candidates.length})</option>` +
      taskOpts.map((c) => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name.split("·")[0].trim())}</option>`).join("");
    candSel.value = taskCandFilter;

    const shortlistSet = new Set(state.candidates.filter((c) => c.reviewStatus === "shortlisted").map((c) => c.id));
    let rows = allRows;
    if (taskFilter === "shortlist") {
      rows = shortlistSet.size ? rows.filter((r) => shortlistSet.has(r.candidateId)) : rows.filter((r) => r.type === "kill-test" || r.type === "bet");
    }
    else if (taskFilter === "kill-test") rows = rows.filter((r) => r.type === "kill-test");
    else if (taskFilter === "bet") rows = rows.filter((r) => r.type === "bet");
    else if (taskFilter === "outreach") rows = rows.filter((r) => r.type === "outreach");
    else if (taskFilter === "open") rows = rows.filter((r) => r.bucket === "open");
    else if (taskFilter === "active") rows = rows.filter((r) => r.bucket === "active");
    else if (taskFilter === "verified") rows = rows.filter((r) => r.bucket === "verified");

    if (taskCandFilter !== "all") {
      rows = rows.filter((r) => r.candidateId === taskCandFilter);
    }

    const tbody = document.getElementById("taskMatrixBody");
    const visibleRows = rows.slice(0, taskPageLimit);
    const hiddenTasks = Math.max(0, rows.length - visibleRows.length);
    if (!rows.length) {
      tbody.innerHTML = `<tr><td colspan="8" class="mono-dim">No tasks match the current filter.</td></tr>`;
    } else {
      if (!selectedTaskKey || !visibleRows.some((r) => `${r.type}:${r.id}` === selectedTaskKey)) {
        selectedTaskKey = `${visibleRows[0].type}:${visibleRows[0].id}`;
      }
      tbody.innerHTML = visibleRows
        .map((r) => {
          const rKey = `${r.type}:${r.id}`;
          const isSel = rKey === selectedTaskKey;
          const titleHtml = r.url
            ? `<a href="${escapeHtml(r.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(r.title)}</a>`
            : `<strong>${escapeHtml(r.title)}</strong>`;
          const dueBadge = r.deadline ? `<span class="mono-tag">DUE ${escapeHtml(r.deadline)}</span>` : "";
          const killedBadge = r.isKilled ? `<span class="mono-tag tag-crimson">ARCHIVED · KILLED</span>` : "";
          return `
          <tr data-task-row-key="${escapeHtml(rKey)}" class="${isSel ? "task-row-selected" : ""}${r.isKilled ? " is-killed" : ""}">
            <td data-label="ID" class="mono">${escapeHtml(r.code)}</td>
            <td data-label="PRI"><span class="mono-tag ${r.priority === "P0" ? "tag-cyan" : ""}">${r.priority}</span></td>
            <td data-label="TYPE"><span class="mono-tag">${r.typeLabel}</span></td>
            <td data-label="TASK" class="task-title-cell">
              ${titleHtml} ${killedBadge}
              <div class="task-sub">${dueBadge ? `${dueBadge} ` : ""}${escapeHtml(r.subtitle)}</div>
            </td>
            <td data-label="IDEA" class="mono" title="${escapeHtml(r.candidateShort)}">${escapeHtml(r.candidateShort)}</td>
            <td data-label="UPDATED" class="mono-dim">${escapeHtml(r.updatedAt)}</td>
            <td data-label="STATUS" title="${escapeHtml(r.status.toUpperCase())}">
              <button type="button" class="status-pill status-toggle-btn tone-${r.tone}"
                      data-toggle-type="${r.type}" data-toggle-id="${escapeHtml(r.id)}"
                      title="Click to cycle status and live-update telemetry">
                ${escapeHtml(r.status.toUpperCase())} ↻
              </button>
            </td>
            <td data-label="Actions">
              <button type="button" class="btn btn-sm btn-ghost mono" data-prep-key="${escapeHtml(rKey)}" title="Open Outreach &amp; Discovery Prep">Prep</button>
              <button type="button" class="btn btn-sm btn-ghost mono" data-edit-type="${r.type}" data-edit-id="${escapeHtml(r.id)}">Log</button>
              <button type="button" class="btn btn-sm btn-row-danger mono" data-del-type="${r.type}" data-del-id="${escapeHtml(r.id)}" title="Click twice to delete task" aria-label="Delete task">${ico("x", 12) || "×"}</button>
            </td>
          </tr>`;
        })
        .join("") +
        (hiddenTasks > 0
          ? `<tr><td colspan="8" style="text-align:center"><button type="button" class="btn btn-sm btn-ghost mono" id="taskShowMoreBtn">SHOW MORE TASKS (+${Math.min(100, hiddenTasks)} OF ${hiddenTasks} REMAINING)</button></td></tr>`
          : "");

      document.getElementById("taskShowMoreBtn")?.addEventListener("click", () => {
        taskPageLimit += 100;
        renderTasks();
      });

      tbody.querySelectorAll("tr[data-task-row-key]").forEach((tr) => {
        tr.addEventListener("click", (e) => {
          if (e.target.closest("button, a")) return;
          selectedTaskKey = tr.dataset.taskRowKey;
          tbody.querySelectorAll("tr[data-task-row-key]").forEach((rowEl) => {
            rowEl.classList.toggle("task-row-selected", rowEl.dataset.taskRowKey === selectedTaskKey);
          });
          renderTaskOutreachWorkbench(visibleRows);
        });
      });
      tbody.querySelectorAll("[data-prep-key]").forEach((btn) => {
        btn.addEventListener("click", (e) => {
          e.stopPropagation();
          selectedTaskKey = btn.dataset.prepKey;
          tbody.querySelectorAll("tr[data-task-row-key]").forEach((rowEl) => {
            rowEl.classList.toggle("task-row-selected", rowEl.dataset.taskRowKey === selectedTaskKey);
          });
          renderTaskOutreachWorkbench(visibleRows);
        });
      });
      tbody.querySelectorAll("[data-toggle-id]").forEach((btn) => {
        btn.addEventListener("click", () => cycleTaskStatus(btn.dataset.toggleType, btn.dataset.toggleId));
      });
      tbody.querySelectorAll("[data-edit-id]").forEach((btn) => {
        btn.addEventListener("click", () => {
          if (btn.dataset.editType === "kill-test") openExperimentModal(btn.dataset.editId, null);
          else if (btn.dataset.editType === "bet") openBetEditModal(btn.dataset.editId);
          else openBuyerModal(btn.dataset.editId);
        });
      });
      tbody.querySelectorAll("[data-del-id]").forEach((btn) => {
        btn.addEventListener("click", () => {
          armOrConfirmDelete(btn, async () => {
            const delType = btn.dataset.delType;
            const delId = btn.dataset.delId;
            if (delType === "bet") {
              if (storageMode === "local-disk") {
                try {
                  const res = await fetch(`/api/decision/bets/${encodeURIComponent(delId)}`, { method: "DELETE" });
                  if (!res.ok) throw new Error(`HTTP ${res.status}`);
                  await syncStateFromDisk({ forceRefresh: true });
                  renderAll();
                  showVentureToast("Deleted validation bet.", "info");
                  return;
                } catch (err) {
                  showVentureToast(`Could not delete bet: ${err.message}`, "error");
                  return;
                }
              }
              mutateState(() => {
                state.validationBets = (state.validationBets || []).filter((x) => x.id !== delId);
              });
              showVentureToast("Deleted validation bet.", "info");
              return;
            }
            mutateState(() => {
              if (delType === "kill-test") {
                state.experiments = state.experiments.filter((x) => x.id !== delId);
              } else {
                state.buyers = state.buyers.filter((x) => x.id !== delId);
              }
            });
            showVentureToast("Deleted task.", "info");
          }, "Confirm?");
        });
      });
    }

    renderTaskOutreachWorkbench(visibleRows);

    // Scripts
    const sc = document.getElementById("scriptsContainer");
    sc.innerHTML = state.outreachScripts
      .map(
        (s) => `
      <div class="script-card">
        <div class="panel-head" style="margin-bottom:0">
          <h3>${escapeHtml(s.title)}</h3>
          <button class="btn btn-sm btn-ghost mono" type="button" data-copy-script="${escapeHtml(s.id)}">Copy</button>
        </div>
        <pre class="script-pre">${escapeHtml(s.body)}</pre>
      </div>`
      )
      .join("");
    sc.querySelectorAll("[data-copy-script]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const item = state.outreachScripts.find((x) => x.id === btn.dataset.copyScript);
        if (item && navigator.clipboard) {
          navigator.clipboard.writeText(item.body);
          btn.textContent = "Copied";
          setTimeout(() => (btn.textContent = "Copy"), 1400);
        }
      });
    });

    // Focus Time Log
    document.getElementById("focusLogSummaryLabel").textContent = `${focus.validationHrs}h Val · ${focus.knowledgeHrs}h Study`;
    document.getElementById("focusSummaryRow").innerHTML = `
      <div class="focus-stat"><strong>${focus.validationHrs}h</strong><span>Validation</span></div>
      <div class="focus-stat"><strong>${focus.knowledgeHrs}h</strong><span>Research Study</span></div>
      <div class="focus-stat"><strong>${focus.feasibilityRatioPct}%</strong><span>Focus Ratio</span></div>
    `;
    const entries = (state.focusLog.entries || []).slice(0, 8);
    document.getElementById("focusLogList").innerHTML = entries.length
      ? entries
          .map(
            (en) => `
          <div class="mini-log-item">
            <span><span class="mono-tag ${en.type === "validation" ? "tag-emerald" : "tag-amber"}">${en.type === "validation" ? "VAL" : "KB"}</span> ${escapeHtml(en.note)}</span>
            <strong class="mono">${en.hours}h · ${escapeHtml(en.date || "")}</strong>
          </div>`
          )
          .join("")
      : `<p class="mono-dim">No focus entries logged yet — use Log Focus Time in the header menu.</p>`;
  }

  function renderCircuitBreaker() {
    const list = document.getElementById("circuitBreakerChecklist");
    list.innerHTML = state.circuitBreakerQuestions
      .map(
        (q, i) => `
      <label class="check-item">
        <input type="checkbox" data-cb="${i}" />
        <span>${escapeHtml(q)}</span>
      </label>`
      )
      .join("");

    const status = document.getElementById("breakerStatus");
    const mini = document.getElementById("breakerMiniPill");
    const update = () => {
      const checks = Array.from(list.querySelectorAll("input"));
      const passed = checks.filter((c) => c.checked).length;
      if (passed === checks.length) {
        status.className = "breaker-status mt-12 mono tag-emerald";
        status.textContent = `CLEARED (${passed}/${checks.length}) // BOUNDED VALIDATION AUTHORIZED`;
        mini.className = "mono-pill tag-emerald";
        mini.textContent = `CLEARED ${passed}/${checks.length}`;
      } else {
        status.className = "breaker-status mt-12 mono tag-crimson";
        status.textContent = `BLOCKED (${passed}/${checks.length}) // FREEZE SLIDES, DOCS & DEEP CAD`;
        mini.className = "mono-pill tag-crimson";
        mini.textContent = `BLOCKED ${passed}/${checks.length}`;
      }
    };
    list.addEventListener("change", update);
    update();
  }

  // ---------- MODULAR UI CONTEXT & SQLITE ENDPOINTS ----------
  async function syncStateFromDisk(opts = {}) {
    if (storageMode !== "local-disk") return;
    const force = Boolean(opts.forceRefresh);
    try {
      if (force) {
        await fetch("/api/cache/refresh", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }).catch(() => {});
      }
      const stHeaders = {};
      if (!force && opts.prevStateEtag) stHeaders["If-None-Match"] = opts.prevStateEtag;
      const rsHeaders = {};
      if (!force && opts.prevResEtag) rsHeaders["If-None-Match"] = opts.prevResEtag;

      const [res, rRes, rgRes, dsRes] = await Promise.all([
        fetch(force ? "/api/state?refresh=1" : "/api/state", { cache: force ? "no-store" : "no-cache", headers: stHeaders }),
        fetch(force ? "/api/resources?refresh=1" : "/api/resources", { cache: force ? "no-store" : "no-cache", headers: rsHeaders }).catch(() => null),
        fetch(force ? "/api/resources/graph?refresh=1" : "/api/resources/graph", { cache: force ? "no-store" : "no-cache" }).catch(() => null),
        fetch(force ? "/api/decision/state?refresh=1" : "/api/decision/state", { cache: force ? "no-store" : "no-cache" }).catch(() => null)
      ]);

      let changed = false;
      if (res && res.status === 304) {
        if (CacheStore && state.candidates?.length) {
          CacheStore.set("state_snapshot", state, { etag: res.headers.get("ETag") || opts.prevStateEtag, source: "local-disk" });
        }
        setSyncPill("ok", `Live · SQLite (${state.candidates.length})`);
      } else if (res && res.ok) {
        const out = await res.json();
        if (out && out.exists && out.state) {
          state = mergeWithSeed(out.state);
          bumpStateRevision();
          changed = true;
          const etag = res.headers.get("ETag") || null;
          if (CacheStore) CacheStore.set("state_snapshot", state, { etag, source: "local-disk" });
          setSyncPill("ok", `Live · SQLite (${state.candidates.length})`);
        }
      }

      if (rRes && rRes.ok) {
        const rOut = await rRes.json().catch(() => null);
        if (rOut && rOut.ok) {
          applyCachedResourcesPayload(rOut);
          if (CacheStore) CacheStore.set("resources_snapshot", rOut, { etag: rRes.headers.get("ETag"), source: "local-disk" });
          if (changed) markAllTabsDirty();
        }
      }
      if (rgRes && rgRes.ok) {
        const rgOut = await rgRes.json().catch(() => null);
        if (rgOut && rgOut.ok && Array.isArray(rgOut.units)) {
          resourceGraph = rgOut;
        }
      }
      if (dsRes && dsRes.ok) {
        const dsOut = await dsRes.json().catch(() => null);
        if (dsOut && dsOut.ok) {
          decisionState = dsOut;
        }
      }
      if (!changed && !opts.background) {
        markAllTabsDirty();
      }
    } catch (_) {}
    renderAll();
  }

  function mountMultiPicker(container, config = {}) {
    if (!container) return null;
    const items = Array.isArray(config.items) ? config.items : [];
    const selected = new Set(Array.isArray(config.selectedKeys) ? config.selectedKeys : (config.selectedKeys instanceof Set ? [...config.selectedKeys] : []));
    const groups = Array.isArray(config.groups) ? config.groups : [];
    const inputName = String(config.inputName || "");
    const searchId = String(config.searchId || "");
    const placeholder = String(config.placeholder || "Search items…");
    const emptyText = String(config.emptyText || "No matching items.");
    const onChange = typeof config.onChange === "function" ? config.onChange : null;

    let query = "";
    let activeGroup = "all";
    const itemByKey = new Map(items.map((it) => [String(it.key), it]));

    container.innerHTML = `
      <div class="aibo-picker">
        <div class="aibo-picker-top">
          <input type="search" class="aibo-picker-search" ${searchId ? `id="${escapeHtml(searchId)}"` : ""} placeholder="${escapeHtml(placeholder)}" aria-label="${escapeHtml(placeholder)}" autocorrect="off" autocapitalize="none" spellcheck="false" />
          ${groups.length ? `
            <div class="aibo-picker-groups" role="group" aria-label="Filter category">
              ${groups.map((g, idx) => `<button type="button" class="btn btn-xs ${idx === 0 ? "btn-primary" : "btn-ghost"} mono" data-picker-group="${escapeHtml(g.key)}">${escapeHtml(g.label)}</button>`).join("")}
            </div>
          ` : ""}
          <span class="aibo-picker-count" data-picker-count aria-live="polite"></span>
        </div>
        <div class="aibo-picker-selected" data-picker-selected></div>
        <div class="aibo-picker-list" data-picker-list role="group" aria-label="Selectable options"></div>
      </div>
    `;

    const searchInput = container.querySelector(".aibo-picker-search");
    const selectedHost = container.querySelector("[data-picker-selected]");
    const listHost = container.querySelector("[data-picker-list]");
    const countEl = container.querySelector("[data-picker-count]");
    const groupBtns = Array.from(container.querySelectorAll("[data-picker-group]"));

    const renderSelected = () => {
      if (!selectedHost) return;
      if (!selected.size) {
        selectedHost.innerHTML = "";
        return;
      }
      selectedHost.innerHTML = Array.from(selected).map((key) => {
        const it = itemByKey.get(key);
        const lbl = it ? it.label : key;
        return `<span class="aibo-picker-pill">${escapeHtml(lbl)}<button type="button" class="aibo-picker-pill-x" data-picker-unselect="${escapeHtml(key)}" aria-label="Remove ${escapeHtml(lbl)}">&times;</button></span>`;
      }).join("");
      selectedHost.querySelectorAll("[data-picker-unselect]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const k = btn.dataset.pickerUnselect;
          if (!k) return;
          selected.delete(k);
          renderSelected();
          renderList();
          if (onChange) onChange(Array.from(selected));
        });
      });
    };

    const renderList = () => {
      if (!listHost) return;
      const q = query.trim().toLowerCase();
      const filtered = items.filter((it) => {
        if (activeGroup !== "all" && it.group !== activeGroup) return false;
        if (!q) return true;
        const hay = String(it.searchText || `${it.label || ""} ${it.sublabel || ""} ${it.key || ""}`).toLowerCase();
        return hay.includes(q);
      });
      if (countEl) {
        countEl.textContent = `${filtered.length}/${items.length} shown · ${selected.size} selected`;
      }
      if (!filtered.length) {
        listHost.innerHTML = `<div class="aibo-picker-empty">${escapeHtml(emptyText)}</div>`;
        return;
      }
      listHost.innerHTML = filtered.map((it) => {
        const k = String(it.key);
        const isChk = selected.has(k);
        return `
          <label class="aibo-picker-opt ${isChk ? "is-checked" : ""}">
            <input type="checkbox" ${inputName ? `name="${escapeHtml(inputName)}"` : ""} value="${escapeHtml(k)}" ${isChk ? "checked" : ""} />
            <span class="aibo-picker-opt-body">
              <span class="aibo-picker-opt-title">${escapeHtml(it.label)}</span>
              ${it.sublabel ? `<span class="aibo-picker-opt-sub">${escapeHtml(it.sublabel)}</span>` : ""}
            </span>
          </label>
        `;
      }).join("");
      listHost.querySelectorAll('input[type="checkbox"]').forEach((chk) => {
        chk.addEventListener("change", () => {
          const k = chk.value;
          if (chk.checked) selected.add(k);
          else selected.delete(k);
          chk.closest(".aibo-picker-opt")?.classList.toggle("is-checked", chk.checked);
          renderSelected();
          if (countEl) countEl.textContent = `${filtered.length}/${items.length} shown · ${selected.size} selected`;
          if (onChange) onChange(Array.from(selected));
        });
      });
    };

    searchInput?.addEventListener("input", () => {
      query = searchInput.value || "";
      renderList();
    });

    groupBtns.forEach((btn) => {
      btn.addEventListener("click", () => {
        activeGroup = btn.dataset.pickerGroup || "all";
        groupBtns.forEach((b) => {
          const isAct = (b.dataset.pickerGroup || "all") === activeGroup;
          b.classList.toggle("btn-primary", isAct);
          b.classList.toggle("btn-ghost", !isAct);
        });
        renderList();
      });
    });

    renderSelected();
    renderList();

    const api = {
      getSelectedKeys: () => Array.from(selected),
      setSelectedKeys: (keys) => {
        selected.clear();
        for (const k of keys || []) selected.add(String(k));
        renderSelected();
        renderList();
      }
    };
    container._aiboPicker = api;
    return api;
  }

  if (typeof window !== "undefined") {
    window.AiboMultiPicker = { mount: mountMultiPicker };
  }

  function _appendEntityCapNeedRow(listEl, direction, existing = null) {
    if (!listEl) return;
    const sym = getCurrencyCfg().symbol || "$";
    const row = document.createElement("div");
    row.className = "cap-builder-row";
    row.dataset.capDirection = direction;
    const domainVal = String(existing?.domain || existing?.category || "physical").toLowerCase();
    const normDomain = ["physical", "digital", "operational", "financial"].includes(domainVal) ? domainVal : "physical";
    const costDisp = existing && existing.unitCost != null && Number(existing.unitCost) > 0
      ? String(toDisplayMoney(Number(existing.unitCost)))
      : "";
    const namePh = direction === "needs" ? "e.g., Cold-Chain Telemetry" : "e.g., 5-Axis CNC Machining";
    row.innerHTML = `
      <input type="text" data-cap-name placeholder="${escapeHtml(namePh)}" value="${escapeHtml(existing?.name || "")}" aria-label="${direction === "needs" ? "Need name" : "Capability name"}" />
      <select data-cap-domain aria-label="Domain">
        <option value="physical" ${normDomain === "physical" ? "selected" : ""}>Physical</option>
        <option value="digital" ${normDomain === "digital" ? "selected" : ""}>Digital</option>
        <option value="operational" ${normDomain === "operational" ? "selected" : ""}>Ops</option>
        <option value="financial" ${normDomain === "financial" ? "selected" : ""}>Finance</option>
      </select>
      <input type="number" data-cap-cost min="0" step="any" placeholder="${escapeHtml(sym)}/u" value="${escapeHtml(costDisp)}" aria-label="Unit cost in active currency" />
      <button type="button" class="icon-close mono" data-cap-remove title="Remove row" aria-label="Remove row">&times;</button>
    `;
    row.querySelector("[data-cap-remove]")?.addEventListener("click", () => {
      row.remove();
    });
    listEl.appendChild(row);
  }

  function _readEntityCapNeedRows(listEl, direction) {
    if (!listEl) return [];
    const out = [];
    listEl.querySelectorAll(".cap-builder-row").forEach((row) => {
      const name = String(row.querySelector("[data-cap-name]")?.value || "").trim();
      if (!name) return;
      const domain = String(row.querySelector("[data-cap-domain]")?.value || "physical").trim() || "physical";
      const rawCost = String(row.querySelector("[data-cap-cost]")?.value ?? "").trim();
      const unitCost = rawCost !== "" && Number.isFinite(Number(rawCost))
        ? Math.max(0, fromDisplayMoney(Number(rawCost)))
        : 0;
      out.push({
        direction,
        name,
        domain,
        category: domain,
        ...(unitCost > 0 ? { unitCost } : {})
      });
    });
    return out;
  }

  function openEntityModal(editId, defaultIdeaId, defaultRole = "Supplier") {
    const dlg = document.getElementById("entityDialog");
    if (!dlg) return;
    document.getElementById("entityForm").reset();
    const existing = editId ? (state.entities || []).find((e) => e.id === editId) : null;

    document.getElementById("entityDialogTitle").textContent = existing ? `Edit Entity · ${existing.name}` : "Add Ecosystem Entity";
    document.getElementById("entId").value = existing ? existing.id : "";
    document.getElementById("entName").value = existing ? existing.name : "";
    document.getElementById("entRole").value = existing ? existing.role : defaultRole;
    const kindEl = document.getElementById("entKind");
    if (kindEl) kindEl.value = existing?.entityKind || "organization";
    const tagsEl = document.getElementById("entTags");
    if (tagsEl) tagsEl.value = Array.isArray(existing?.tags) ? existing.tags.join(", ") : "";

    const capsList = document.getElementById("entCapsList");
    const needsList = document.getElementById("entNeedsList");
    if (capsList) {
      capsList.innerHTML = "";
      const exCaps = Array.isArray(existing?.capabilities) ? existing.capabilities : [];
      if (exCaps.length) exCaps.forEach((c) => _appendEntityCapNeedRow(capsList, "provides", c));
      else _appendEntityCapNeedRow(capsList, "provides", null);
    }
    if (needsList) {
      needsList.innerHTML = "";
      const exNeeds = Array.isArray(existing?.needs) ? existing.needs : [];
      if (exNeeds.length) exNeeds.forEach((n) => _appendEntityCapNeedRow(needsList, "needs", n));
      else _appendEntityCapNeedRow(needsList, "needs", null);
    }
    const addCapBtn = document.getElementById("entAddCapBtn");
    if (addCapBtn) addCapBtn.onclick = () => _appendEntityCapNeedRow(capsList, "provides", null);
    const addNeedBtn = document.getElementById("entAddNeedBtn");
    if (addNeedBtn) addNeedBtn.onclick = () => _appendEntityCapNeedRow(needsList, "needs", null);

    const eqChecks = document.getElementById("entEqClassChecks");
    if (eqChecks) {
      const pools = resourceGraph?.equivalenceClasses || state.equivalenceClasses || [];
      const curEq = new Set(existing?.equivalenceClassIds || []);
      eqChecks.innerHTML = pools.length
        ? pools.map((p) => `<label class="toggle-pill"><input type="checkbox" name="entEqClass" value="${escapeHtml(p.id)}" ${curEq.has(p.id) ? "checked" : ""} /><span>${escapeHtml(p.name)}</span></label>`).join("")
        : `<span class="mono-dim">No swap pools yet — create one in Resources &rarr; Swap Pools.</span>`;
    }
    document.getElementById("entLocation").value = existing ? (existing.location || "") : "";
    document.getElementById("entCorridor").value = existing ? (existing.corridor || "") : "";
    document.getElementById("entProductOrReq").value = existing ? (existing.productOrReq || "") : "";
    document.getElementById("entMoq").value = existing ? (existing.moqQty || "") : "";
    document.getElementById("entPriceBand").value = existing ? (existing.priceBand || "") : "";
    document.getElementById("entMinPrice").value = existing ? String(toDisplayMoney(existing.minUnitPrice || 0)) : "0";
    document.getElementById("entLeadDays").value = existing ? (existing.leadTimeDays ?? 5) : 5;
    document.getElementById("entContact").value = existing ? (existing.contactInfo || "") : "";
    document.getElementById("entChannel").value = existing ? (existing.channel || "") : "";
    document.getElementById("entUrl").value = existing ? (existing.url || "") : "";
    document.getElementById("entStatus").value = existing ? (existing.status || "Active") : "Active";

    const sc = existing?.scores || {};
    document.getElementById("entScorePrice").value = sc.priceValue || 3;
    document.getElementById("entScoreReliability").value = sc.reliability || 3;
    document.getElementById("entScoreSpeed").value = sc.responsiveness || 3;
    document.getElementById("entScoreMoq").value = sc.moqFlex || 3;
    document.getElementById("entScoreSafety").value = sc.proximitySafety || 4;
    document.getElementById("entNotes").value = existing ? (existing.notes || "") : "";

    const advDrawer = document.getElementById("entAdvancedDrawer");
    if (advDrawer) advDrawer.open = false;

    const linkedSet = new Set(existing?.linkedIdeaIds || []);
    if (!existing && defaultIdeaId) linkedSet.add(defaultIdeaId);

    const checkCands = buildCompactCandidateOptions(defaultIdeaId || "", 200);
    for (const c of state.candidates || []) {
      if (linkedSet.has(c.id) && !checkCands.some((x) => x.id === c.id)) checkCands.unshift(c);
    }
    const ideaHost = document.getElementById("entLinkedIdeasChecklist");
    if (ideaHost) {
      mountMultiPicker(ideaHost, {
        items: checkCands.map((c) => ({
          key: c.id,
          label: c.name.split("·")[0].trim(),
          sublabel: c.track || "",
          group: "idea"
        })),
        selectedKeys: linkedSet,
        inputName: "entLinkedIdea",
        placeholder: "Search venture ideas to link…",
        emptyText: "No matching ideas."
      });
    }

    syncCurrencyLabels();
    dlg.showModal();
  }

  function openResourceAssetModal(existingRes) {
    const dlg = document.getElementById("resourceAssetDialog");
    if (!dlg) return;
    document.getElementById("resourceAssetForm")?.reset();
    const res = existingRes && typeof existingRes === "object" ? existingRes : null;
    document.getElementById("resourceAssetDialogTitle").textContent = res ? `Edit Asset · ${res.name}` : "Add Standalone Resource Asset";
    document.getElementById("resAssetId").value = res?.id || "";
    document.getElementById("resAssetName").value = res?.name || "";
    document.getElementById("resAssetDomain").value = res?.resourceDomain || "physical";
    document.getElementById("resAssetCategory").value = res?.category || "equipment";
    document.getElementById("resAssetCost").value = String(toDisplayMoney(res?.unitCost ?? 0));
    document.getElementById("resAssetUnit").value = res?.unit || "unit";
    document.getElementById("resAssetSpec").value = res?.spec || "";
    document.getElementById("resAssetTags").value = Array.isArray(res?.tags) ? res.tags.join(", ") : "";
    const eqSel = document.getElementById("resAssetEqClass");
    if (eqSel) {
      const pools = resourceGraph?.equivalenceClasses || state.equivalenceClasses || [];
      eqSel.innerHTML = `<option value="">None / Unassigned</option>` + pools.map((p) => `<option value="${escapeHtml(p.id)}" ${res?.equivalenceClassId === p.id ? "selected" : ""}>${escapeHtml(p.name)}</option>`).join("");
    }
    const provBox = document.getElementById("resAssetProvidersChecklist");
    if (provBox) {
      const ents = [...(state.entities || [])].reverse();
      if (ents.length) {
        mountMultiPicker(provBox, {
          items: ents.map((e) => ({
            key: e.id,
            label: e.name || e.id,
            sublabel: `${e.role || "Entity"}${e.location ? ` · ${e.location}` : ""}`,
            group: "entity"
          })),
          selectedKeys: Array.isArray(res?.providerEntityIds) ? res.providerEntityIds : [],
          inputName: "resAssetProvider",
          placeholder: "Search participants…",
          emptyText: "No matching participants."
        });
      } else {
        provBox.innerHTML = `<span class="mono-dim">No participants yet.</span>`;
      }
    }
    syncCurrencyLabels();
    dlg.showModal();
  }

  function _collectIdeaDagEdges() {
    const edges = [];
    const seen = new Set();
    const pushEdge = (u, v) => {
      if (!u || !v || u === v) return;
      const key = `${u}->${v}`;
      if (seen.has(key)) return;
      seen.add(key);
      edges.push([u, v]);
    };
    const poolsById = new Map((state.equivalenceClasses || resourceGraph?.equivalenceClasses || []).map((p) => [p.id, p]));
    for (const sa of state.stageAssignments || []) {
      if (!sa || !sa.ideaId) continue;
      if (sa.assigneeType === "idea" && sa.assigneeId) {
        pushEdge(sa.assigneeId, sa.ideaId);
      }
      if (sa.equivalenceClassId && poolsById.has(sa.equivalenceClassId)) {
        const pool = poolsById.get(sa.equivalenceClassId);
        for (const subId of pool?.memberIdeaIds || []) {
          pushEdge(subId, sa.ideaId);
        }
      }
    }
    for (const cf of state.circuitFlows || []) {
      if (!cf) continue;
      if (cf.fromNodeType === "idea" && cf.toNodeType === "idea") {
        pushEdge(cf.fromNodeId, cf.toNodeId);
      } else if (cf.fromNodeType === "idea" && cf.ideaId) {
        pushEdge(cf.fromNodeId, cf.ideaId);
      }
    }
    return edges;
  }

  function openEquivalenceClassModal(existingPool, opts = {}) {
    const dlg = document.getElementById("equivalenceClassDialog");
    if (!dlg) return;
    document.getElementById("equivalenceClassForm")?.reset();
    const pool = existingPool && typeof existingPool === "object" ? existingPool : null;
    document.getElementById("equivalenceClassDialogTitle").textContent = pool ? `Edit Swap Pool · ${pool.name}` : "Create Equivalence Swap Pool";
    document.getElementById("eqClassId").value = pool?.id || "";
    document.getElementById("eqClassName").value = pool?.name || "";
    document.getElementById("eqClassDomain").value = pool?.domainKind || "provider";
    document.getElementById("eqClassDesc").value = pool?.description || "";
    document.getElementById("eqClassCriteria").value = pool?.switchingCriteria || "";
    const memBox = document.getElementById("eqClassMembersChecklist");
    if (memBox) {
      const curSet = new Set([
        ...(pool?.members || []).map((m) => `${m.memberType}:${m.memberId}`),
        ...(pool?.memberIdeaIds || []).map((id) => `idea:${id}`),
        ...(Array.isArray(opts?.preselectedKeys) ? opts.preselectedKeys : [])
      ]);
      const ents = [...(state.entities || [])].reverse().map((e) => ({
        key: `entity:${e.id}`,
        label: e.name || e.id,
        sublabel: `${e.role || "Participant"}${e.location ? ` · ${e.location}` : ""}`,
        group: "entity"
      }));
      const assets = [...(state.resources || [])].filter((r) => r.isStandalone).reverse().map((r) => ({
        key: `resource:${r.id}`,
        label: r.name || r.id,
        sublabel: `Asset · ${r.category || r.resourceDomain || "standalone"}`,
        group: "resource"
      }));
      const ideas = [...(state.candidates || [])].filter((c) => c.oppStatus !== "killed").reverse().map((c) => ({
        key: `idea:${c.id}`,
        label: c.name || c.id,
        sublabel: `Sub-Idea · ${c.track || ""}`,
        group: "idea"
      }));
      const allMems = [...ents, ...assets, ...ideas];
      if (allMems.length) {
        mountMultiPicker(memBox, {
          items: allMems,
          selectedKeys: curSet,
          groups: [
            { key: "all", label: `All (${allMems.length})` },
            { key: "entity", label: `Participants (${ents.length})` },
            { key: "resource", label: `Assets (${assets.length})` },
            { key: "idea", label: `Sub-Ideas (${ideas.length})` }
          ],
          inputName: "eqMemberKey",
          searchId: "eqMemberSearchInput",
          placeholder: "Search participants, assets, or sub-ideas…",
          emptyText: "No members match your search."
        });
      } else {
        memBox.innerHTML = `<span class="mono-dim">Add participants, assets, or sub-ideas first to group them into a swap pool.</span>`;
      }
    }
    dlg.showModal();
  }

  function openStageReuseModal(opts = {}) {
    const dlg = document.getElementById("stageReuseDialog");
    if (!dlg) return;
    document.getElementById("stageReuseForm")?.reset();
    const mode = opts.mode === "swap" ? "swap" : "reuse";
    document.getElementById("srMode").value = mode;
    document.getElementById("srAssignmentId").value = opts.assignmentId || "";
    const initialUnitType = opts.unitType || "entity";
    const initialUnitId = opts.unitId || "";
    document.getElementById("srUnitType").value = initialUnitType;
    document.getElementById("srUnitId").value = initialUnitId;
    document.getElementById("srCapabilityId").value = opts.capabilityId || "";

    const reuseFields = document.getElementById("srReuseFields");
    const swapFieldsWrap = document.getElementById("srSwapFieldsWrap");
    const detailFields = document.getElementById("srDetailFields");
    const eqField = document.getElementById("srEqClassField");
    const unitPickerField = document.getElementById("srUnitPickerField");
    const previewHost = document.getElementById("srSwapPreviewHost");
    if (previewHost) previewHost.innerHTML = "";

    reuseFields?.classList.toggle("hidden", mode === "swap");
    detailFields?.classList.toggle("hidden", mode === "swap");
    eqField?.classList.toggle("hidden", mode === "swap");
    swapFieldsWrap?.classList.toggle("hidden", mode !== "swap");
    if (unitPickerField) unitPickerField.classList.toggle("hidden", mode === "swap" || Boolean(initialUnitId));

    const titleEl = document.getElementById("stageReuseDialogTitle");
    const subBtn = document.getElementById("srSubmitBtn");
    const sumEl = document.getElementById("srContextSummary");
    const dagEdges = _collectIdeaDagEdges();

    if (mode === "swap") {
      if (titleEl) titleEl.textContent = "Swap Equivalent Member";
      if (subBtn) subBtn.textContent = "Execute Atomic Swap";
      const pool = (resourceGraph?.correlations?.equivalenceSwapPools || []).find((p) => p.id === opts.equivalenceClassId)
        || (state.equivalenceClasses || []).find((p) => p.id === opts.equivalenceClassId);
      const saObj = (state.stageAssignments || []).find((sa) => sa.id === opts.assignmentId);
      const targetIdeaId = opts.targetIdeaId || saObj?.ideaId || "";
      const rawPeers = [
        ...(pool?.members || []).map((m) => ({
          memberType: m.memberType || "entity",
          memberId: m.memberId,
          name: m.name || m.memberId,
          roleOrCategory: m.roleOrCategory || m.memberType
        })),
        ...(pool?.memberIdeaIds || []).map((id) => {
          const cand = (state.candidates || []).find((c) => c.id === id);
          return {
            memberType: "idea",
            memberId: id,
            name: cand?.name || id,
            roleOrCategory: "sub-idea"
          };
        })
      ];
      const peers = rawPeers.filter((m) => {
        if (m.memberId === opts.currentAssigneeId) return false;
        if (m.memberType === "idea" && targetIdeaId) {
          if (m.memberId === targetIdeaId) return false;
          if (Engine?.wouldCreateIdeaCycle && Engine.wouldCreateIdeaCycle(dagEdges, [m.memberId, targetIdeaId])) return false;
        }
        return true;
      });
      const swapSel = document.getElementById("srSwapTarget");
      if (swapSel) {
        swapSel.innerHTML = peers.length
          ? peers.map((m) => `<option value="${escapeHtml(`${m.memberType}:${m.memberId}`)}">${escapeHtml(m.name || m.memberId)} (${escapeHtml(m.roleOrCategory || m.memberType)})</option>`).join("")
          : `<option value="">No cycle-safe peers available in pool</option>`;
      }
      if (sumEl) sumEl.textContent = pool ? `Swapping within pool "${pool.name}" (${peers.length} cycle-safe equivalent peer(s)).` : "Select equivalent replacement.";

      const prevBtn = document.getElementById("srPreviewSwapBtn");
      if (prevBtn) {
        prevBtn.onclick = async () => {
          if (!previewHost) return;
          const saId = document.getElementById("srAssignmentId")?.value || "";
          const rawVal = document.getElementById("srSwapTarget")?.value || "";
          const [newType, ...rest] = rawVal.split(":");
          const newId = rest.join(":");
          const scope = document.getElementById("srCascadeScope")?.value || "single";
          if (!saId || !newId) {
            previewHost.innerHTML = `<span class="mono-dim">Pick an equivalent replacement first.</span>`;
            return;
          }
          previewHost.innerHTML = `<span class="mono-dim">Computing circuit swap impact...</span>`;
          const preview = await previewCircuitSwap(saId, newId, newType || "entity", scope);
          if (!preview) {
            previewHost.innerHTML = `<span class="mono-dim">Unable to preview swap right now.</span>`;
            return;
          }
          const d = preview.deltas || {};
          const deltaVar = Number(d.variableCostDelta || 0);
          const deltaCapex = Number(d.capexDelta || 0);
          const deltaLead = Number(d.leadTimeDelta || 0);
          const affectedCount = Array.isArray(preview.affectedAssignmentIds) ? preview.affectedAssignmentIds.length : 1;
          previewHost.innerHTML = `
            <div class="callout-card" style="padding:10px 12px;">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
                <strong>Swap Impact Preview (${affectedCount} assignment${affectedCount === 1 ? "" : "s"})</strong>
                <span class="mono-tag ${preview.wouldCreateCycle ? "tag-red" : "tag-green"}">${preview.wouldCreateCycle ? "Cycle Blocked" : "Circuit Valid"}</span>
              </div>
              <div class="mono-dim" style="margin-top:6px;">
                Variable Delta: ${deltaVar >= 0 ? "+" : ""}${formatCurrency(deltaVar)}/unit ·
                Capex Delta: ${deltaCapex >= 0 ? "+" : ""}${formatCurrency(deltaCapex)} ·
                Lead Delta: ${deltaLead >= 0 ? "+" : ""}${deltaLead.toFixed(1)}d
              </div>
              ${preview.wouldCreateCycle ? `<div class="mono-dim" style="margin-top:4px;color:var(--crimson);">${escapeHtml(preview.cycleError || "Cycle rejected")}</div>` : ""}
            </div>
          `;
        };
      }
    } else {
      if (titleEl) titleEl.textContent = "Pick Up & Reuse Resource in Idea Stage";
      if (subBtn) subBtn.textContent = "Confirm Stage Assignment";

      const renderTargetIdeaOptions = (unitType, unitId) => {
        const ideaSel = document.getElementById("srTargetIdea");
        if (!ideaSel) return;
        const cands = (state.candidates || []).filter((c) => {
          if (c.oppStatus === "killed") return false;
          if (unitType === "idea" && unitId) {
            if (c.id === unitId) return false;
            if (Engine?.wouldCreateIdeaCycle && Engine.wouldCreateIdeaCycle(dagEdges, [unitId, c.id])) return false;
          }
          return true;
        });
        ideaSel.innerHTML = cands.map((c) => `<option value="${escapeHtml(c.id)}" ${opts.targetIdeaId === c.id ? "selected" : ""}>${escapeHtml(c.name)}</option>`).join("");
      };

      const unitSel = document.getElementById("srUnitSelect");
      if (unitSel) {
        const unitOpts = [
          ...(state.entities || []).map((e) => ({ key: `entity:${e.id}`, label: `Participant · ${e.name} (${e.role})` })),
          ...(state.resources || []).filter((r) => r.isStandalone).map((r) => ({ key: `resource:${r.id}`, label: `Asset · ${r.name}` })),
          ...(state.candidates || []).filter((c) => c.oppStatus !== "killed" && c.id !== opts.targetIdeaId).filter((c) => {
            if (!opts.targetIdeaId || !Engine?.wouldCreateIdeaCycle) return true;
            return !Engine.wouldCreateIdeaCycle(dagEdges, [c.id, opts.targetIdeaId]);
          }).map((c) => ({ key: `idea:${c.id}`, label: `Sub-Idea · ${c.name}` }))
        ];
        unitSel.innerHTML = unitOpts.length
          ? unitOpts.map((u) => `<option value="${escapeHtml(u.key)}" ${`${initialUnitType}:${initialUnitId}` === u.key ? "selected" : ""}>${escapeHtml(u.label)}</option>`).join("")
          : `<option value="">No assignable resources or sub-ideas available</option>`;
        if (!initialUnitId && unitOpts.length) {
          const [uType, ...uRest] = unitOpts[0].key.split(":");
          document.getElementById("srUnitType").value = uType;
          document.getElementById("srUnitId").value = uRest.join(":");
        }
        unitSel.onchange = () => {
          const [uType, ...uRest] = (unitSel.value || "entity:").split(":");
          const uId = uRest.join(":");
          document.getElementById("srUnitType").value = uType || "entity";
          document.getElementById("srUnitId").value = uId;
          renderTargetIdeaOptions(uType, uId);
        };
      }

      renderTargetIdeaOptions(
        document.getElementById("srUnitType").value || initialUnitType,
        document.getElementById("srUnitId").value || initialUnitId
      );

      const stageSel = document.getElementById("srStage");
      if (stageSel) {
        const normStage = Engine?.normalizeIdeaStage
          ? Engine.normalizeIdeaStage(opts.stage || "sourcing", "sourcing")
          : (opts.stage || "sourcing");
        stageSel.value = normStage;
      }

      const eqSel = document.getElementById("srEqClass");
      if (eqSel) {
        const pools = resourceGraph?.equivalenceClasses || state.equivalenceClasses || [];
        eqSel.innerHTML = `<option value="">None (Fixed Assignment)</option>` + pools.map((p) => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.name)}</option>`).join("");
      }
      const roleIn = document.getElementById("srRoleInStage");
      if (roleIn && opts.roleInStage) roleIn.value = opts.roleInStage;
      if (sumEl) {
        const curType = document.getElementById("srUnitType").value || initialUnitType;
        const curId = document.getElementById("srUnitId").value || initialUnitId;
        sumEl.textContent = curId
          ? `Assigning ${curType}:${curId} to a specific idea stage.`
          : "Pick a unit, target idea, and canonical stage for this assignment.";
      }
    }
    dlg.showModal();
  }

  async function deleteEquivalenceClass(poolId) {
    if (!poolId) return;
    if (storageMode === "local-disk") {
      await fetch(`/api/equivalence-classes/${encodeURIComponent(poolId)}`, { method: "DELETE" });
      await syncStateFromDisk({ forceRefresh: true });
      showVentureToast("Deleted equivalence swap pool.", "info");
    }
  }

  async function saveEntityCapability(entityId, capPayload) {
    if (!entityId || !capPayload?.name) return;
    if (storageMode === "local-disk") {
      const res = await fetch(`/api/entities/${encodeURIComponent(entityId)}/capabilities`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(capPayload)
      });
      if (res.ok) {
        await syncStateFromDisk({ forceRefresh: true });
        showVentureToast(`Saved ${capPayload.direction === "needs" ? "need" : "capability"} "${capPayload.name}".`, "ok");
      }
    }
  }

  async function deleteEntityCapability(entityId, capId) {
    if (!entityId || !capId) return;
    if (storageMode === "local-disk") {
      await fetch(`/api/entities/${encodeURIComponent(entityId)}/capabilities/${encodeURIComponent(capId)}`, { method: "DELETE" });
      await syncStateFromDisk({ forceRefresh: true });
      showVentureToast("Removed capability atom.", "info");
    }
  }

  async function deriveIdeaFromNodes(opts = {}) {
    const nodeKeys = Array.isArray(opts.nodeKeys) ? opts.nodeKeys.filter(Boolean) : [];
    if (!nodeKeys.length) return null;
    const stage = Engine?.normalizeIdeaStage ? Engine.normalizeIdeaStage(opts.stage || "build", "build") : (opts.stage || "build");
    if (storageMode !== "local-disk") {
      showVentureToast("Circuit idea derivation requires local-disk SQLite mode.", "warn");
      return null;
    }
    const res = await fetch("/api/ideas/derive-from-nodes", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        nodeKeys,
        title: opts.title || "",
        track: opts.track || "Hybrid Appliance",
        targetBuyer: opts.targetBuyer || "",
        problemStatement: opts.problemStatement || "",
        stage,
        flowType: opts.flowType || "material"
      })
    });
    const out = await res.json().catch(() => ({}));
    if (!res.ok) {
      showVentureToast(out.error || "Unable to derive idea circuit.", "error");
      return null;
    }
    await syncStateFromDisk({ forceRefresh: true });
    showVentureToast(`Derived idea circuit "${out.idea?.name || "New Idea"}".`, "ok");
    return { ok: true, ...out };
  }

  async function wireCircuitFlow(payload = {}) {
    const stage = Engine?.normalizeIdeaStage ? Engine.normalizeIdeaStage(payload.stage || "build", "build") : (payload.stage || "build");
    const body = { ...payload, stage };
    if ("paymentTermsDays" in payload && payload.paymentTermsDays !== undefined && payload.paymentTermsDays !== "") {
      body.paymentTermsDays = Math.max(0, Math.min(365, Math.round(Number(payload.paymentTermsDays) || 0)));
    }
    if ("upfrontDepositPct" in payload && payload.upfrontDepositPct !== undefined && payload.upfrontDepositPct !== "") {
      body.upfrontDepositPct = Math.max(0, Math.min(100, Number(payload.upfrontDepositPct) || 0));
    }
    if ("billingCadence" in payload && payload.billingCadence !== undefined) {
      const cad = String(payload.billingCadence || "").trim().toLowerCase();
      body.billingCadence = ["one_time", "monthly", "annual"].includes(cad) ? cad : "one_time";
    }
    if (storageMode !== "local-disk") {
      mutateState(() => {
        state.circuitFlows = state.circuitFlows || [];
        if (body.id) {
          const idx = state.circuitFlows.findIndex((f) => f.id === body.id);
          if (idx >= 0) state.circuitFlows[idx] = { ...state.circuitFlows[idx], ...body };
        } else {
          state.circuitFlows.push({ id: "cf-" + Date.now(), ...body });
        }
      });
      return { ok: true };
    }
    const isEdit = Boolean(body.id);
    const res = await fetch(isEdit ? `/api/circuit-flows/${encodeURIComponent(body.id)}` : "/api/circuit-flows", {
      method: isEdit ? "PUT" : "POST",
      headers: { "Content-Type": "application/json", "X-Aibo-Actor": "founder" },
      body: JSON.stringify(body)
    });
    const out = await res.json().catch(() => ({}));
    if (!res.ok) {
      showVentureToast(out.error || "Unable to save circuit flow.", "error");
      return { ok: false, error: out.error };
    }
    await syncStateFromDisk({ forceRefresh: true });
    showVentureToast(isEdit ? "Updated circuit flow." : "Wired circuit flow.", "ok");
    return { ok: true, ...out };
  }

  async function deleteCircuitFlow(flowId) {
    if (!flowId) return;
    if (storageMode !== "local-disk") {
      mutateState(() => {
        state.circuitFlows = (state.circuitFlows || []).filter((f) => f.id !== flowId);
      });
      return;
    }
    const res = await fetch(`/api/circuit-flows/${encodeURIComponent(flowId)}`, { method: "DELETE" });
    if (res.ok) {
      await syncStateFromDisk({ forceRefresh: true });
      showVentureToast("Deleted circuit flow.", "info");
    }
  }

  async function saveCanvasLayout(viewKey, positions = [], reset = false) {
    const key = viewKey || "circuit";
    state.canvasLayouts = state.canvasLayouts && typeof state.canvasLayouts === "object" ? state.canvasLayouts : {};
    if (reset) {
      delete state.canvasLayouts[key];
    } else if (Array.isArray(positions)) {
      const nextMap = { ...(state.canvasLayouts[key] || {}) };
      for (const p of positions) {
        if (!p || !p.nodeKey) continue;
        nextMap[p.nodeKey] = { x: Number(p.x) || 0, y: Number(p.y) || 0, pinned: p.pinned !== false };
      }
      state.canvasLayouts[key] = nextMap;
    }
    if (storageMode === "local-disk") {
      const res = await fetch("/api/canvas-layout", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ viewKey: key, positions, reset: Boolean(reset) })
      });
      if (reset && res.ok) {
        await syncStateFromDisk({ forceRefresh: true });
        showVentureToast("Reset canvas layout positions.", "info");
      }
    } else if (reset) {
      renderAll();
    }
  }

  async function syncCircuitEcon(ideaId) {
    if (!ideaId) return null;
    if (storageMode !== "local-disk") {
      showVentureToast("Circuit economics sync requires local-disk SQLite mode.", "warn");
      return null;
    }
    const res = await fetch(`/api/ideas/${encodeURIComponent(ideaId)}/sync-circuit-econ`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}"
    });
    const out = await res.json().catch(() => ({}));
    if (!res.ok) {
      showVentureToast(out.error || "Failed to sync circuit economics.", "error");
      return null;
    }
    await syncStateFromDisk({ forceRefresh: true });
    showVentureToast("Synced circuit economics into Idea baseline.", "ok");
    return out;
  }

  async function previewCircuitSwap(assignmentId, newAssigneeId, newAssigneeType = "entity", cascadeScope = "single") {
    if (!assignmentId || !newAssigneeId) return null;
    if (storageMode === "local-disk") {
      const res = await fetch(`/api/stage-assignments/${encodeURIComponent(assignmentId)}/swap/preview`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ newAssigneeType, newAssigneeId, cascadeScope })
      });
      const out = await res.json().catch(() => null);
      if (res.ok && out) return out;
    }
    if (Engine?.simulateCircuitSwap) {
      return Engine.simulateCircuitSwap(assignmentId, newAssigneeId, newAssigneeType, cascadeScope, {
        candidates: state.candidates,
        stageAssignments: state.stageAssignments,
        circuitFlows: state.circuitFlows,
        entities: state.entities,
        resources: state.resources,
        equivalenceClasses: state.equivalenceClasses,
        meta: activeMeta
      });
    }
    return null;
  }

  async function applyCircuitSwap(assignmentId, newAssigneeId, newAssigneeType = "entity", cascadeScope = "single", note = "") {
    if (!assignmentId || !newAssigneeId || storageMode !== "local-disk") return null;
    const res = await fetch(`/api/stage-assignments/${encodeURIComponent(assignmentId)}/swap`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ newAssigneeType, newAssigneeId, cascadeScope, note })
    });
    const out = await res.json().catch(() => ({}));
    if (!res.ok) {
      showVentureToast(out.error || "Swap blocked by circuit constraint.", "error");
      return null;
    }
    await syncStateFromDisk({ forceRefresh: true });
    showVentureToast(`Swapped across ${out.swappedCount || 1} stage assignment(s).`, "ok");
    return out;
  }

  async function investigateSubgraph(opts = {}) {
    const focusNodeKey = opts.focusNodeKey || "";
    const focusSubgraphKeys = Array.isArray(opts.focusSubgraphKeys) ? opts.focusSubgraphKeys : (focusNodeKey ? [focusNodeKey] : []);
    if (!focusSubgraphKeys.length) return null;
    if (storageMode !== "local-disk") {
      showVentureToast("Queueing subgraph investigation requires local-disk SQLite mode.", "warn");
      return null;
    }
    const res = await fetch("/api/research/queue", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        targetRunner: "antigravity",
        jobType: "opportunity_research",
        opportunityId: opts.opportunityId || "",
        focusNodeKey,
        focusSubgraphKeys,
        title: opts.title || `Subgraph Investigation (${focusSubgraphKeys.length} nodes)`,
        prompt: `Investigate circuit subgraph around ${focusNodeKey || focusSubgraphKeys.join(", ")} and identify missing dependencies, buyers, suppliers, or cost benchmarks.`
      })
    });
    const out = await res.json().catch(() => ({}));
    if (!res.ok) {
      showVentureToast(out.error || "Unable to queue subgraph investigation.", "error");
      return null;
    }
    showVentureToast("Queued circuit subgraph investigation job.", "ok");
    return out;
  }

  async function attachThoughtResources(thoughtId, linkedResourceKeys = []) {
    if (!thoughtId) return null;
    const existing = (state.thoughts || []).find((t) => t.id === thoughtId);
    const cleaned = Array.from(new Set((linkedResourceKeys || []).filter(Boolean)));
    if (storageMode !== "local-disk") {
      mutateState(() => {
        if (existing) existing.linkedResourceKeys = cleaned;
      });
      return existing || null;
    }
    const payload = existing
      ? { ...existing, linkedResourceKeys: cleaned }
      : { id: thoughtId, linkedResourceKeys: cleaned };
    const res = await fetch("/api/thoughts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    const out = await res.json().catch(() => ({}));
    if (res.ok) {
      await syncStateFromDisk({ forceRefresh: true });
      showVentureToast("Updated thought resource links.", "ok");
    } else {
      showVentureToast(out.error || "Failed to update thought links.", "error");
    }
    return out;
  }

  async function saveIdeaOutputDecl(ideaId, decl = {}) {
    if (!ideaId) return null;
    const existing = (state.candidates || []).find((c) => c.id === ideaId);
    if (!existing) return null;
    const unitCostRaw = decl.outputUnitCost;
    const outputUnitCost = (unitCostRaw === "" || unitCostRaw === null || unitCostRaw === undefined)
      ? null
      : Number(unitCostRaw);
    const updated = {
      ...existing,
      outputCapability: String(decl.outputCapability || "").trim(),
      outputDomain: String(decl.outputDomain || "").trim(),
      outputUnitCost: Number.isFinite(outputUnitCost) ? outputUnitCost : null
    };
    if (storageMode !== "local-disk") {
      mutateState(() => {
        Object.assign(existing, updated);
      });
      return { ok: true, idea: existing };
    }
    const res = await fetch(`/api/ideas/${encodeURIComponent(ideaId)}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(updated)
    });
    const out = await res.json().catch(() => ({}));
    if (!res.ok) {
      showVentureToast(out.error || "Failed to save output capability.", "error");
      return null;
    }
    await syncStateFromDisk({ forceRefresh: true });
    showVentureToast("Saved idea output declaration.", "ok");
    return out;
  }

  function openIdeaCircuitFocus(ideaId) {
    if (KnowledgeUI && typeof KnowledgeUI.setFocusIdea === "function") {
      KnowledgeUI.setFocusIdea(ideaId || "");
    }
    switchTab("patterns");
  }

  async function synthesizeReverseCircuits(opts = {}) {
    if (storageMode !== "local-disk") {
      if (Engine && typeof Engine.synthesizeReverseCircuitsPure === "function") {
        const bps = Engine.synthesizeReverseCircuitsPure(
          {
            candidates: state.candidates || [],
            entities: state.entities || [],
            resources: state.resources || [],
            stageAssignments: state.stageAssignments || [],
            circuitFlows: state.circuitFlows || [],
            meta: activeMeta
          },
          opts,
          activeMeta
        );
        return { ok: true, count: bps.length, blueprints: bps, summary: {} };
      }
      return { ok: true, count: 0, blueprints: [], summary: {} };
    }
    const qs = new URLSearchParams();
    if (opts.limit !== undefined && opts.limit !== null) qs.set("limit", String(opts.limit));
    if (opts.includeBenchOnly) qs.set("includeBenchOnly", "1");
    if (opts.minScore !== undefined && opts.minScore !== null) qs.set("minScore", String(opts.minScore));
    if (opts.domain) qs.set("domain", String(opts.domain));
    if (opts.category) qs.set("category", String(opts.category));
    const queryStr = qs.toString();
    const res = await fetch(queryStr ? `/api/resources/reverse-circuits?${queryStr}` : "/api/resources/reverse-circuits", {
      cache: "no-store"
    });
    const out = await res.json().catch(() => ({}));
    if (!res.ok) {
      showVentureToast(out.error || "Unable to synthesize reverse circuits.", "error");
      return { ok: false, count: 0, blueprints: [], error: out.error };
    }
    return out;
  }

  async function materializeReverseCircuit(blueprintId, opts = {}) {
    if (!blueprintId && !opts.blueprint) return null;
    if (storageMode !== "local-disk") {
      showVentureToast("Materializing reverse-circuit blueprints requires local-disk SQLite mode.", "warn");
      return null;
    }
    const askGemini = Boolean(opts.enqueueMissingHopsResearch || opts.askGeminiToCloseHops);
    const res = await fetch("/api/resources/reverse-circuits/materialize", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Aibo-Actor": String(opts.actor || "founder") },
      body: JSON.stringify({
        ...(blueprintId ? { blueprintId } : {}),
        ...(opts.blueprint ? { blueprint: opts.blueprint } : {}),
        ...(opts.title ? { title: opts.title } : {}),
        ...(opts.targetBuyer ? { targetBuyer: opts.targetBuyer } : {}),
        ...(opts.problemStatement ? { problemStatement: opts.problemStatement } : {}),
        ...(opts.status ? { status: opts.status } : {}),
        enqueueMissingHopsResearch: askGemini,
        askGeminiToCloseHops: askGemini
      })
    });
    const out = await res.json().catch(() => ({}));
    if (!res.ok) {
      showVentureToast(out.error || "Unable to materialize reverse-circuit blueprint.", "error");
      return null;
    }
    await syncStateFromDisk({ forceRefresh: true });
    const titleLabel = resolveIdeaTitle(out.ideaId, out.opportunity || out.idea);
    setSyncPill("ok", `MATERIALIZED · ${titleLabel.slice(0, 28)}`);
    showVentureToast(
      out.researchJob
        ? `Materialized "${titleLabel}" & queued hop-closing research.`
        : `Materialized reverse-circuit idea "${titleLabel}".`,
      "ok"
    );
    return out;
  }

  async function fetchIdeaCashCycle(ideaId, overrides = null) {
    if (!ideaId) return null;
    if (storageMode !== "local-disk") {
      const cand = (state.candidates || []).find((c) => c.id === ideaId);
      if (!cand || !Engine?.simulateCashConversionCycle) return null;
      return Engine.simulateCashConversionCycle(
        cand,
        {
          candidates: state.candidates,
          entities: state.entities,
          resources: state.resources,
          stageAssignments: state.stageAssignments,
          circuitFlows: state.circuitFlows,
          equivalenceClasses: state.equivalenceClasses,
          selfGraph: getEffectiveSelfGraph()
        },
        overrides || {},
        activeMeta
      );
    }
    const qs = new URLSearchParams();
    if (overrides && typeof overrides === "object") {
      for (const [k, v] of Object.entries(overrides)) {
        if (v !== undefined && v !== null && String(v).trim() !== "") qs.set(k, String(v));
      }
    }
    const queryStr = qs.toString();
    const res = await fetch(
      `/api/ideas/${encodeURIComponent(ideaId)}/cash-cycle${queryStr ? `?${queryStr}` : ""}`,
      { cache: "no-store" }
    );
    if (!res.ok) return null;
    return await res.json().catch(() => null);
  }

  async function simulateIdeaCashCycle(ideaId, overrides = null) {
    if (!ideaId) return null;
    if (storageMode !== "local-disk") {
      const cand = (state.candidates || []).find((c) => c.id === ideaId);
      if (!cand || !Engine?.simulateCashConversionCycle) return null;
      return Engine.simulateCashConversionCycle(
        cand,
        {
          candidates: state.candidates,
          entities: state.entities,
          resources: state.resources,
          stageAssignments: state.stageAssignments,
          circuitFlows: state.circuitFlows,
          equivalenceClasses: state.equivalenceClasses,
          selfGraph: getEffectiveSelfGraph()
        },
        overrides || {},
        activeMeta
      );
    }
    const res = await fetch(`/api/ideas/${encodeURIComponent(ideaId)}/cash-cycle/simulate`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Aibo-Actor": "founder" },
      body: JSON.stringify({ overrides: overrides || {} })
    });
    if (!res.ok) return null;
    return await res.json().catch(() => null);
  }

  async function fetchPortfolioLeverage() {
    if (storageMode !== "local-disk") {
      return null;
    }
    const res = await fetch("/api/resources/portfolio-leverage", { cache: "no-store" });
    if (!res.ok) return null;
    const out = await res.json().catch(() => null);
    if (out && out.ok && resourceGraph && typeof resourceGraph === "object") {
      resourceGraph.portfolioLeverageSummary = {
        agencyCount: out.agencyCount,
        dualSidedCount: out.dualSidedCount,
        moqPoolCount: out.moqPoolCount,
        highConcentrationCount: out.highConcentrationCount,
        agencies: out.agencies,
        dualSidedEntities: out.dualSidedEntities
      };
    }
    return out;
  }

  function _buildLocalGraphInput() {
    return {
      candidates: state.candidates || [],
      entities: state.entities || [],
      resources: state.resources || [],
      stageAssignments: state.stageAssignments || [],
      circuitFlows: state.circuitFlows || [],
      equivalenceClasses: state.equivalenceClasses || [],
      selfGraph: getEffectiveSelfGraph(),
      profile: state.profile || {},
      evidenceLedger: state.evidence || [],
      evidence: state.evidence || [],
      validationBets: state.validationBets || [],
      buyers: state.buyers || [],
      experiments: state.experiments || [],
      meta: activeMeta
    };
  }

  function _normalizeShockRequest(nodeTypeOrPayload, nodeId, shockType = "offline", magnitude = 0, autoFailover = true) {
    let raw = {};
    if (nodeTypeOrPayload && typeof nodeTypeOrPayload === "object") {
      raw = nodeTypeOrPayload;
    } else {
      raw = {
        nodeType: nodeTypeOrPayload,
        nodeId,
        shockType,
        magnitude,
        autoFailover
      };
    }
    const cleanNodeType = String(raw.nodeType ?? raw.node_type ?? "entity").trim().toLowerCase();
    const cleanNodeId = String(raw.nodeId ?? raw.node_id ?? "").trim();
    const rawShock = String(raw.shockType ?? raw.shock_type ?? raw.shockMode ?? "offline").trim().toLowerCase();
    const cleanShockType = rawShock === "lead_delay" ? "latency_shock" : rawShock;
    const rawMag = raw.magnitude ?? raw.shockMagnitude ?? 0;
    const cleanMag = Number.isFinite(Number(rawMag)) ? Number(rawMag) : 0;
    const rawAf = raw.autoFailover ?? raw.auto_failover;
    const cleanAf = rawAf === undefined || rawAf === null ? true : Boolean(rawAf);
    const rawAssignIds = Array.isArray(raw.assignmentIds)
      ? raw.assignmentIds
      : (Array.isArray(raw.assignment_ids) ? raw.assignment_ids : null);
    return {
      nodeType: cleanNodeType,
      nodeId: cleanNodeId,
      shockType: cleanShockType,
      magnitude: cleanShockType === "offline" ? 0 : cleanMag,
      autoFailover: cleanAf,
      ...(rawAssignIds ? { assignmentIds: rawAssignIds } : {})
    };
  }

  async function simulateNodeShock(nodeTypeOrPayload, nodeId, shockType = "offline", magnitude = 0, autoFailover = true) {
    const req = _normalizeShockRequest(nodeTypeOrPayload, nodeId, shockType, magnitude, autoFailover);
    if (!req.nodeId) return { ok: false, error: "nodeId is required" };
    const body = {
      nodeType: req.nodeType,
      nodeId: req.nodeId,
      shockType: req.shockType,
      magnitude: req.magnitude,
      autoFailover: req.autoFailover
    };
    const runEngineFallback = () => {
      if (Engine && typeof Engine.simulateNodeShock === "function") {
        return Engine.simulateNodeShock(
          body.nodeType,
          body.nodeId,
          body.shockType,
          body.magnitude,
          body.autoFailover,
          _buildLocalGraphInput()
        );
      }
      return null;
    };
    if (storageMode !== "local-disk") {
      return runEngineFallback();
    }
    try {
      const res = await fetch("/api/resources/shock-simulate", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Aibo-Actor": "founder" },
        body: JSON.stringify(body)
      });
      const out = await res.json().catch(() => null);
      if (res.ok && out) return out;
      return runEngineFallback() || out || { ok: false, error: `HTTP ${res.status}` };
    } catch (err) {
      return runEngineFallback() || { ok: false, error: err?.message || "Shock simulation failed." };
    }
  }

  async function applyShockFailover(nodeTypeOrPayload, nodeId, shockType = "offline", magnitude = 0, assignmentIds = null) {
    const base = _normalizeShockRequest(nodeTypeOrPayload, nodeId, shockType, magnitude, true);
    const assignFilter = Array.isArray(assignmentIds)
      ? assignmentIds
      : (Array.isArray(base.assignmentIds) ? base.assignmentIds : null);
    if (!base.nodeId) return { ok: false, error: "nodeId is required" };
    const body = {
      nodeType: base.nodeType,
      nodeId: base.nodeId,
      shockType: base.shockType,
      magnitude: base.magnitude,
      ...(assignFilter ? { assignmentIds: assignFilter } : {})
    };
    if (storageMode !== "local-disk") {
      if (!Engine || typeof Engine.simulateNodeShock !== "function") {
        return { ok: false, error: "Engine.simulateNodeShock is unavailable in offline mode." };
      }
      const sim = Engine.simulateNodeShock(
        body.nodeType,
        body.nodeId,
        body.shockType,
        body.magnitude,
        true,
        _buildLocalGraphInput()
      );
      let plan = Array.isArray(sim?.failoverPlan) ? sim.failoverPlan : [];
      if (assignFilter && assignFilter.length) {
        const allow = new Set(assignFilter.map((x) => String(x || "").trim()).filter(Boolean));
        plan = plan.filter((fp) => allow.has(String(fp.assignmentId || "")));
      }
      const swaps = [];
      const swappedIds = [];
      const affectedIdeaIds = new Set();
      const swapByIdeaOld = new Map();
      const noteTag = `Chaos failover from ${body.nodeType}:${body.nodeId}`;
      for (const fp of plan) {
        const sa = (state.stageAssignments || []).find((row) => row.id === fp.assignmentId);
        if (!sa || !fp.newAssigneeId) continue;
        sa.assigneeType = fp.newAssigneeType || "entity";
        sa.assigneeId = fp.newAssigneeId;
        sa.notes = sa.notes ? `${sa.notes} · ${noteTag}` : noteTag;
        swaps.push(fp);
        swappedIds.push(sa.id);
        if (sa.ideaId) affectedIdeaIds.add(sa.ideaId);
        swapByIdeaOld.set(`${fp.ideaId}||${fp.oldAssigneeType}||${fp.oldAssigneeId}`, [
          fp.newAssigneeType || "entity",
          fp.newAssigneeId
        ]);
      }
      if (swapByIdeaOld.size > 0 && Array.isArray(state.circuitFlows)) {
        for (const cf of state.circuitFlows) {
          if (!cf || typeof cf !== "object") continue;
          const fSwap = swapByIdeaOld.get(`${cf.ideaId}||${cf.fromNodeType}||${cf.fromNodeId}`);
          if (fSwap) {
            cf.fromNodeType = fSwap[0];
            cf.fromNodeId = fSwap[1];
          }
          const tSwap = swapByIdeaOld.get(`${cf.ideaId}||${cf.toNodeType}||${cf.toNodeId}`);
          if (tSwap) {
            cf.toNodeType = tSwap[0];
            cf.toNodeId = tSwap[1];
          }
        }
      }
      renderAll();
      showVentureToast(`Applied ${swaps.length} Swap Pool failover(s) in local demo state.`, "ok");
      return {
        ok: true,
        swappedCount: swaps.length,
        swaps,
        swappedIds,
        affectedIdeaIds: Array.from(affectedIdeaIds),
        simulation: sim,
        localDemo: true
      };
    }
    const res = await fetch("/api/resources/shock-apply-failover", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Aibo-Actor": "founder" },
      body: JSON.stringify(body)
    });
    const out = await res.json().catch(() => ({}));
    if (!res.ok) {
      showVentureToast(out.error || "Unable to apply failover.", "error");
      return { ok: false, error: out.error || `HTTP ${res.status}` };
    }
    await syncStateFromDisk({ forceRefresh: true });
    setSyncPill("ok", `FAILOVER · ${body.nodeId}`);
    showVentureToast("Applied circuit failover and refreshed dependency graph.", "ok");
    return out;
  }

  async function planPortfolioSequence(opts = {}) {
    const rawH = opts?.horizonMonths;
    const rawConc = opts?.maxConcurrentIdeas ?? opts?.maxConcurrent;
    const rawReinv = opts?.reinvestSurplus ?? opts?.reinvestCash;
    const rawInc = opts?.includeIdeaIds;
    const req = {
      horizonMonths: Number.isFinite(Number(rawH)) ? Number(rawH) : 12,
      maxConcurrentIdeas: Number.isFinite(Number(rawConc)) ? Number(rawConc) : 2,
      reinvestSurplus: rawReinv === undefined || rawReinv === null ? true : Boolean(rawReinv),
      ...(Array.isArray(rawInc) && rawInc.length ? { includeIdeaIds: rawInc } : {})
    };
    const runEngineFallback = () => {
      if (Engine && typeof Engine.computePortfolioSequencePlan === "function") {
        return Engine.computePortfolioSequencePlan(_buildLocalGraphInput(), req, activeMeta);
      }
      return null;
    };
    if (storageMode !== "local-disk") {
      return runEngineFallback();
    }
    try {
      const res = await fetch("/api/portfolio/sequence-plan", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Aibo-Actor": "founder" },
        body: JSON.stringify(req)
      });
      const out = await res.json().catch(() => null);
      if (res.ok && out) return out;
      return runEngineFallback() || out;
    } catch (_) {
      return runEngineFallback();
    }
  }

  async function recordStageActuals(stageAssignmentId, payload = {}) {
    if (!stageAssignmentId) return { ok: false, error: "stageAssignmentId is required" };
    const body = {
      ...(payload?.actualUnitCost !== undefined && payload?.actualUnitCost !== null && payload?.actualUnitCost !== ""
        ? { actualUnitCost: Number(payload.actualUnitCost) }
        : {}),
      ...(payload?.actualLeadDays !== undefined && payload?.actualLeadDays !== null && payload?.actualLeadDays !== ""
        ? { actualLeadDays: Number(payload.actualLeadDays) }
        : {}),
      ...(payload?.actualSourceNote !== undefined ? { actualSourceNote: String(payload.actualSourceNote || "") } : {}),
      ...(payload?.actualVerifiedAt ? { actualVerifiedAt: String(payload.actualVerifiedAt) } : {})
    };
    if (storageMode !== "local-disk") {
      const row = (state.stageAssignments || []).find((sa) => sa.id === stageAssignmentId);
      if (!row) return { ok: false, error: "Stage assignment not found" };
      if (body.actualUnitCost !== undefined) row.actualUnitCost = body.actualUnitCost;
      if (body.actualLeadDays !== undefined) row.actualLeadDays = body.actualLeadDays;
      if (body.actualSourceNote !== undefined) row.actualSourceNote = body.actualSourceNote;
      row.actualVerifiedAt = body.actualVerifiedAt || new Date().toISOString();
      renderAll();
      showVentureToast("Recorded verified stage actuals.", "ok");
      const variance = window.VentureIdeaDetail?.computeClientCircuitVariance?.(row.ideaId, buildUiCtx()) || null;
      return { ok: true, assignment: row, variance, localDemo: true };
    }
    const res = await fetch(`/api/stage-assignments/${encodeURIComponent(stageAssignmentId)}/actuals`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Aibo-Actor": "founder" },
      body: JSON.stringify(body)
    });
    const out = await res.json().catch(() => ({}));
    if (!res.ok) {
      showVentureToast(out.error || "Unable to record stage actuals.", "error");
      return { ok: false, error: out.error || `HTTP ${res.status}` };
    }
    await syncStateFromDisk({ forceRefresh: true });
    showVentureToast("Recorded verified stage actuals & updated circuit calibration.", "ok");
    return out;
  }

  async function getIdeaVariance(ideaId) {
    if (!ideaId) return null;
    if (storageMode !== "local-disk") {
      return window.VentureIdeaDetail?.computeClientCircuitVariance?.(ideaId, buildUiCtx()) || null;
    }
    try {
      const res = await fetch(`/api/ideas/${encodeURIComponent(ideaId)}/variance`, { cache: "no-store" });
      if (res.ok) return await res.json().catch(() => null);
    } catch (_) {}
    return window.VentureIdeaDetail?.computeClientCircuitVariance?.(ideaId, buildUiCtx()) || null;
  }

  async function listCircuitTemplates() {
    if (storageMode === "local-disk") {
      try {
        const res = await fetch("/api/circuits/templates", { cache: "no-store" });
        if (res.ok) {
          const out = await res.json().catch(() => null);
          if (out && Array.isArray(out.templates)) {
            return {
              ok: true,
              version: String(out.version || "1.0.0"),
              templates: out.templates,
              count: out.templates.length
            };
          }
        }
      } catch (_) {}
    }
    const metaData = activeMeta?.circuitTemplates;
    if (metaData && Array.isArray(metaData.templates) && metaData.templates.length) {
      return {
        ok: true,
        version: String(metaData.version || "1.0.0"),
        templates: metaData.templates,
        count: metaData.templates.length
      };
    }
    try {
      const res = await fetch("./meta/circuit_templates.json", { cache: "no-store" });
      if (res.ok) {
        const data = await res.json().catch(() => null);
        if (data && Array.isArray(data.templates)) {
          return {
            ok: true,
            version: String(data.version || "1.0.0"),
            templates: data.templates,
            count: data.templates.length
          };
        }
      }
    } catch (_) {}
    return { ok: true, version: "1.0.0", templates: [], count: 0 };
  }

  async function instantiateCircuitTemplate(templateIdOrPayload, customTitle = "", overrides = null) {
    let raw = {};
    if (templateIdOrPayload && typeof templateIdOrPayload === "object") {
      raw = templateIdOrPayload;
    } else {
      raw = {
        templateId: templateIdOrPayload,
        customTitle,
        overrides
      };
    }
    const templateId = String(raw.templateId ?? raw.template_id ?? "").trim();
    if (!templateId) return { ok: false, error: "templateId is required" };
    if (storageMode !== "local-disk") {
      showVentureToast("Instantiating circuit templates requires local-disk SQLite mode.", "warn");
      return { ok: false, error: "Requires local-disk mode" };
    }
    const cleanCustomTitle = String(raw.customTitle ?? raw.custom_title ?? raw.title ?? "").trim();
    const cleanOverrides = raw.overrides && typeof raw.overrides === "object" && !Array.isArray(raw.overrides)
      ? raw.overrides
      : null;
    const res = await fetch("/api/circuits/from-template", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Aibo-Actor": "founder" },
      body: JSON.stringify({
        templateId,
        ...(cleanCustomTitle ? { customTitle: cleanCustomTitle } : {}),
        ...(cleanOverrides ? { overrides: cleanOverrides } : {})
      })
    });
    const out = await res.json().catch(() => ({}));
    if (!res.ok) {
      showVentureToast(out.error || "Unable to instantiate circuit template.", "error");
      return { ok: false, error: out.error || `HTTP ${res.status}` };
    }
    await syncStateFromDisk({ forceRefresh: true });
    const label = resolveIdeaTitle(out.ideaId, out.idea || out.opportunity) || templateId;
    setSyncPill("ok", `TEMPLATE · ${label.slice(0, 28)}`);
    showVentureToast(`Instantiated circuit template "${label}".`, "ok");
    return out;
  }

  async function exportCircuitPack(ideaId, opts = {}) {
    if (!ideaId) return null;
    let pack = null;
    if (storageMode === "local-disk") {
      try {
        const res = await fetch(`/api/ideas/${encodeURIComponent(ideaId)}/circuit/export`, { cache: "no-store" });
        if (res.ok) pack = await res.json().catch(() => null);
      } catch (_) {}
    }
    if (!pack) {
      const candById = new Map((state.candidates || []).map((c) => [c.id, c]));
      const eqById = new Map((state.equivalenceClasses || []).map((ec) => [ec.id, ec]));
      const allSas = state.stageAssignments || [];
      const allFlows = state.circuitFlows || [];
      const collectedIdeas = new Set([ideaId]);
      const queue = [ideaId];
      while (queue.length > 0) {
        const cur = queue.shift();
        for (const sa of allSas) {
          if (sa?.ideaId !== cur) continue;
          if (sa.assigneeType === "idea" && candById.has(sa.assigneeId) && !collectedIdeas.has(sa.assigneeId)) {
            collectedIdeas.add(sa.assigneeId);
            queue.push(sa.assigneeId);
          }
          const pools = [sa.assigneeType === "equivalence_class" ? sa.assigneeId : "", sa.equivalenceClassId || ""].filter(Boolean);
          for (const pid of pools) {
            const ec = eqById.get(pid);
            for (const mem of ec?.members || []) {
              if (mem?.memberType === "idea" && candById.has(mem.memberId) && !collectedIdeas.has(mem.memberId)) {
                collectedIdeas.add(mem.memberId);
                queue.push(mem.memberId);
              }
            }
          }
        }
        for (const cf of allFlows) {
          if (cf?.ideaId !== cur || cf.flowType === "revenue") continue;
          for (const [tk, ik] of [["fromNodeType", "fromNodeId"], ["toNodeType", "toNodeId"]]) {
            if (cf[tk] === "idea" && candById.has(cf[ik]) && !collectedIdeas.has(cf[ik])) {
              collectedIdeas.add(cf[ik]);
              queue.push(cf[ik]);
            }
          }
        }
      }
      const orderedIdeaIds = [ideaId, ...Array.from(collectedIdeas).filter((x) => x !== ideaId).sort()];
      const stageAssignments = allSas.filter((sa) => collectedIdeas.has(sa?.ideaId));
      const circuitFlows = allFlows.filter((cf) => collectedIdeas.has(cf?.ideaId));
      const entIds = new Set();
      const resIds = new Set();
      const eqIds = new Set();
      for (const sa of stageAssignments) {
        if (sa.assigneeType === "entity" && sa.assigneeId) entIds.add(sa.assigneeId);
        else if (sa.assigneeType === "resource" && sa.assigneeId) resIds.add(sa.assigneeId);
        else if (sa.assigneeType === "equivalence_class" && sa.assigneeId) eqIds.add(sa.assigneeId);
        if (sa.equivalenceClassId) eqIds.add(sa.equivalenceClassId);
      }
      for (const cf of circuitFlows) {
        for (const [tk, ik] of [["fromNodeType", "fromNodeId"], ["toNodeType", "toNodeId"]]) {
          if (cf[tk] === "entity" && cf[ik]) entIds.add(cf[ik]);
          else if (cf[tk] === "resource" && cf[ik]) resIds.add(cf[ik]);
          else if (cf[tk] === "equivalence_class" && cf[ik]) eqIds.add(cf[ik]);
        }
      }
      pack = {
        ok: true,
        schemaVersion: "circuit_pack_1.0",
        exportedAt: new Date().toISOString(),
        rootIdeaId: ideaId,
        ideas: orderedIdeaIds.map((id) => candById.get(id)).filter(Boolean),
        entities: (state.entities || []).filter((e) => entIds.has(e.id)),
        resources: (state.resources || []).filter((r) => resIds.has(r.id)),
        equivalenceClasses: (state.equivalenceClasses || []).filter((ec) => eqIds.has(ec.id)),
        stageAssignments,
        circuitFlows
      };
    }
    if (opts?.download === true && typeof document !== "undefined" && typeof URL?.createObjectURL === "function") {
      try {
        const blob = new Blob([JSON.stringify(pack, null, 2)], { type: "application/json" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `${String(ideaId).replace(/[^a-z0-9_-]+/gi, "_")}_circuit_pack.json`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        showVentureToast(`Exported circuit pack for "${resolveIdeaTitle(ideaId)}".`, "ok");
      } catch (_) {}
    }
    return pack;
  }

  async function importCircuitPack(pack = {}) {
    if (storageMode !== "local-disk") {
      showVentureToast("Importing circuit packs requires local-disk SQLite mode.", "warn");
      return { ok: false, error: "Requires local-disk mode" };
    }
    const res = await fetch("/api/circuits/import", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Aibo-Actor": "founder" },
      body: JSON.stringify(pack || {})
    });
    const out = await res.json().catch(() => ({}));
    if (!res.ok) {
      showVentureToast(out.error || "Unable to import circuit pack.", "error");
      return { ok: false, error: out.error || `HTTP ${res.status}` };
    }
    await syncStateFromDisk({ forceRefresh: true });
    const importedLabel = resolveIdeaTitle(out.ideaId, out.idea || out.opportunity);
    showVentureToast(`Imported circuit pack "${importedLabel}".`, "ok");
    return out;
  }

  async function setIdeaBomCostMode(ideaId, bomCostMode = "replace") {
    if (!ideaId) return { ok: false, error: "ideaId is required" };
    const cleanMode = String(bomCostMode || "replace").trim().toLowerCase() === "additive" ? "additive" : "replace";
    if (storageMode !== "local-disk") {
      mutateState(() => {
        const c = (state.candidates || []).find((x) => x.id === ideaId);
        if (c) {
          c.econ = { ...(c.econ || {}), bomCostMode: cleanMode };
        }
      });
      showVentureToast(
        cleanMode === "replace" ? "Switched BOM mode: Flows replace baseline BOM." : "Switched BOM mode: Flows add on top of baseline BOM.",
        "ok"
      );
      return { ok: true, ideaId, bomCostMode: cleanMode, localDemo: true };
    }
    const res = await fetch(`/api/ideas/${encodeURIComponent(ideaId)}/bom-mode`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Aibo-Actor": "founder" },
      body: JSON.stringify({ bomCostMode: cleanMode })
    });
    const out = await res.json().catch(() => ({}));
    if (!res.ok) {
      showVentureToast(out.error || "Unable to update BOM cost mode.", "error");
      return { ok: false, error: out.error || `HTTP ${res.status}` };
    }
    await syncStateFromDisk({ forceRefresh: true });
    showVentureToast(
      cleanMode === "replace"
        ? `Updated "${resolveIdeaTitle(ideaId)}" — explicit supply flows now replace baseline BOM.`
        : `Updated "${resolveIdeaTitle(ideaId)}" — supply flows now add on top of baseline BOM.`,
      "ok"
    );
    return out;
  }

  async function linkEvidenceToOpportunities(evidenceId, opportunityIds = []) {
    if (!evidenceId) return { ok: false, error: "evidenceId is required" };
    const cleanIds = Array.isArray(opportunityIds) ? opportunityIds.map((x) => String(x || "").trim()).filter(Boolean) : [];
    if (!cleanIds.length) {
      showVentureToast("Select at least one idea to link.", "warn");
      return { ok: false, error: "Select at least one idea." };
    }
    if (storageMode !== "local-disk") {
      mutateState(() => {
        const ev = (state.evidenceLedger || []).find((x) => x.id === evidenceId);
        if (ev) {
          ev.opportunityId = cleanIds[0];
          ev.opportunityIds = Array.from(new Set(cleanIds));
          ev.scope = "opportunity";
        }
      });
      showVentureToast(`Linked evidence finding to ${cleanIds.length} idea(s).`, "ok");
      return { ok: true, evidenceId, opportunityIds: cleanIds, localDemo: true };
    }
    const res = await fetch(`/api/evidence/${encodeURIComponent(evidenceId)}/link-ideas`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Aibo-Actor": "founder" },
      body: JSON.stringify({ opportunityIds: cleanIds })
    });
    const out = await res.json().catch(() => ({}));
    if (!res.ok) {
      showVentureToast(out.error || "Unable to link evidence finding.", "error");
      return { ok: false, error: out.error || `HTTP ${res.status}` };
    }
    await syncStateFromDisk({ forceRefresh: true });
    const linkedNames = cleanIds.slice(0, 2).map((id) => resolveIdeaTitle(id)).join(", ");
    showVentureToast(`Linked finding to ${linkedNames}${cleanIds.length > 2 ? ` +${cleanIds.length - 2} more` : ""}.`, "ok");
    return out;
  }

  function buildHygieneIndex(report) {
    const idx = {
      available: Boolean(report && report.available !== false && report.ok !== false),
      generatedAt: report?.generatedAt || null,
      wedges: [],
      wedgeById: new Map(),
      wedgeByIdeaId: new Map(),
      suspectByIdeaId: new Map(),
      correlations: [],
      correlationsByIdeaId: new Map(),
      resourceFamilies: [],
      nearDuplicates: [],
      highSimDuplicates: []
    };
    if (!idx.available || !report || typeof report !== "object") return idx;

    const rawWedges = Array.isArray(report.wedgeDiscovery?.wedges) ? report.wedgeDiscovery.wedges : [];
    const ideaIdsByWedge = new Map();
    const exemplarsByWedge = new Map();
    const rawWedgeMetaById = new Map();
    for (const rw of rawWedges) {
      if (!rw || !rw.wedgeId) continue;
      rawWedgeMetaById.set(rw.wedgeId, rw);
      ideaIdsByWedge.set(rw.wedgeId, Array.isArray(rw.ideaIds) ? rw.ideaIds : []);
      exemplarsByWedge.set(rw.wedgeId, Array.isArray(rw.topExemplars) ? rw.topExemplars : []);
    }

    const rawChamps = Array.isArray(report.wedgeChampions) && report.wedgeChampions.length
      ? report.wedgeChampions
      : rawWedges;
    for (const w of rawChamps) {
      if (!w || !w.wedgeId) continue;
      const rw = rawWedgeMetaById.get(w.wedgeId) || {};
      const ideaIds = Array.isArray(w.ideaIds) && w.ideaIds.length
        ? w.ideaIds
        : (ideaIdsByWedge.get(w.wedgeId) || []);
      const champObj = w.champion || (w.championId ? {
        ideaId: w.championId,
        name: w.championName || w.championId,
        rawScore: Number(w.championRawScore || 0),
        effectiveScore: Number(w.championEffectiveScore || 0),
        limitStatus: w.championLimitStatus || "IN_LIMITS"
      } : null);
      const merged = {
        wedgeId: w.wedgeId,
        wedgeName: w.wedgeName || rw.wedgeName || w.wedgeId,
        wedgeThesis: w.wedgeThesis || rw.wedgeThesis || "",
        buyerPersona: w.buyerPersona || rw.buyerProfile || w.buyerProfile || "",
        sharedPain: w.sharedPain || rw.sharedPain || rw.wedgeThesis || w.wedgeThesis || "",
        ideaCount: Number(w.ideaCount ?? ideaIds.length),
        inLimitsCount: Number(w.inLimitsCount ?? 0),
        champion: champObj,
        runnerUp: w.runnerUp || null,
        topExemplars: exemplarsByWedge.get(w.wedgeId) || [],
        ideaIds,
        ideaIdSet: new Set(ideaIds)
      };
      idx.wedges.push(merged);
      idx.wedgeById.set(merged.wedgeId, merged);
      for (const iid of ideaIds) {
        idx.wedgeByIdeaId.set(iid, merged);
      }
    }

    for (const s of Array.isArray(report.knockoutSuspects) ? report.knockoutSuspects : []) {
      if (!s || !s.ideaId) continue;
      idx.suspectByIdeaId.set(s.ideaId, {
        ideaId: s.ideaId,
        name: s.name || "",
        failedKnockouts: Array.isArray(s.failedKnockouts) ? s.failedKnockouts : [],
        confidence: String(s.confidence || "medium").toLowerCase(),
        reason: String(s.reason || "").trim(),
        source: "hygiene_report"
      });
    }

    const rawCorrs = Array.isArray(report.correlatedPairs)
      ? report.correlatedPairs
      : (Array.isArray(report.wedgeDiscovery?.correlatedPairs) ? report.wedgeDiscovery.correlatedPairs : []);
    idx.correlations = rawCorrs
      .filter((p) => p && p.ideaA && p.ideaB)
      .map((p) => ({
        ideaA: String(p.ideaA),
        nameA: String(p.nameA || p.ideaA),
        ideaB: String(p.ideaB),
        nameB: String(p.nameB || p.ideaB),
        cosine: Number(p.cosine || 0),
        relation: String(p.relation || "semantic_synergy"),
        crossTrack: Boolean(p.crossTrack)
      }))
      .sort((a, b) => b.cosine - a.cosine);
    for (const pair of idx.correlations) {
      for (const key of [pair.ideaA, pair.ideaB]) {
        if (!idx.correlationsByIdeaId.has(key)) idx.correlationsByIdeaId.set(key, []);
        idx.correlationsByIdeaId.get(key).push(pair);
      }
    }

    idx.resourceFamilies = Array.isArray(report.resourceCanonicalization?.proposedFamilies)
      ? report.resourceCanonicalization.proposedFamilies
      : [];

    const rawDups = Array.isArray(report.nearDuplicates)
      ? report.nearDuplicates
      : (Array.isArray(report.wedgeDiscovery?.nearDuplicates) ? report.wedgeDiscovery.nearDuplicates : []);
    idx.nearDuplicates = rawDups
      .filter((p) => p && p.ideaA && p.ideaB)
      .map((p) => ({
        ideaA: String(p.ideaA),
        nameA: String(p.nameA || p.ideaA),
        ideaB: String(p.ideaB),
        nameB: String(p.nameB || p.ideaB),
        cosine: Number(p.cosine || 0)
      }))
      .sort((a, b) => b.cosine - a.cosine);
    idx.highSimDuplicates = idx.nearDuplicates.filter((p) => p.cosine > 0.92);
    return idx;
  }

  function updateHygieneBadgesDom() {
    const dupBadge = document.getElementById("dupCountBadge");
    if (dupBadge) dupBadge.textContent = String(hygieneIndex.highSimDuplicates.length);
    const sumBadge = document.getElementById("hygieneSummaryBadge");
    if (sumBadge) {
      sumBadge.textContent = hygieneIndex.available
        ? `${hygieneIndex.wedges.length} WEDGES · ${hygieneIndex.correlations.length} CORRELATIONS · ${hygieneIndex.suspectByIdeaId.size} SUSPECTS · ${hygieneIndex.nearDuplicates.length} DUPS`
        : "Local Gemma correlation not run yet (click Run Correlation)";
    }
  }

  async function loadHygieneReport(forceRefresh = false) {
    try {
      const url = forceRefresh ? "/api/hygiene/report?refresh=1" : "/api/hygiene/report";
      const res = await fetch(url, { cache: "no-cache" });
      if (!res.ok) return hygieneIndex;
      const data = await res.json();
      if (data && data.ok && data.available !== false) {
        hygieneReport = data;
        hygieneIndex = buildHygieneIndex(data);
      } else {
        hygieneReport = null;
        hygieneIndex = buildHygieneIndex(null);
      }
    } catch (_) {
      hygieneReport = null;
      hygieneIndex = buildHygieneIndex(null);
    }
    updateHygieneBadgesDom();
    return hygieneIndex;
  }

  function getHygieneSuspect(candidate) {
    if (!candidate || !candidate.id) return null;
    const direct = hygieneIndex.suspectByIdeaId.get(candidate.id);
    if (direct) return direct;
    const notes = state.ideaNotes || [];
    for (const n of notes) {
      if (n.ideaId !== candidate.id) continue;
      const body = String(n.body || "");
      if (!body.includes("[LOCAL_HYGIENE_PRE_SCREEN]")) continue;
      const kMatches = body.match(/\bK[1-5]\b/g) || [];
      const uniqK = Array.from(new Set(kMatches));
      const cleanReason = body
        .replace(/^\[LOCAL_HYGIENE_PRE_SCREEN\]\s*/i, "")
        .replace(/^Suspect\s*\([^)]*\)\s*:\s*/i, "")
        .trim();
      return {
        ideaId: candidate.id,
        name: candidate.name || "",
        failedKnockouts: uniqK.length ? uniqK : ["K?"],
        confidence: /high/i.test(body) ? "high" : "medium",
        reason: cleanReason || body,
        source: "audit_note"
      };
    }
    return null;
  }

  function resolveTargetBuyer(candidate) {
    if (!candidate) return { text: "Industrial B2B Buyer", inferred: true, source: "fallback" };
    const raw = String(candidate.buyer || "").trim();
    const isEmptyOrTbd = !raw || /^(tbd|n\/a|na|none|not specified|unknown|pending|—+|-+)$/i.test(raw);
    if (!isEmptyOrTbd) {
      return { text: raw, inferred: false, source: "idea" };
    }
    const wedge = hygieneIndex.wedgeByIdeaId.get(candidate.id);
    if (wedge && wedge.buyerPersona && !/^(tbd|n\/a|unknown)$/i.test(wedge.buyerPersona.trim())) {
      return { text: wedge.buyerPersona.trim(), inferred: true, source: "wedge", wedgeName: wedge.wedgeName };
    }
    const entitiesById = new Map((state.entities || []).map((e) => [e.id, e]));
    const links = Array.isArray(candidate.linkedEntities) ? candidate.linkedEntities : [];
    const buyerLink = links.find((l) => {
      const ent = entitiesById.get(l.entityId);
      return ent && (String(ent.role || "").toLowerCase() === "buyer" || String(l.relation || "").toLowerCase() === "buyer");
    });
    if (buyerLink) {
      const ent = entitiesById.get(buyerLink.entityId);
      if (ent && ent.name) {
        return { text: ent.name, inferred: true, source: "entity" };
      }
    }
    const fallbackBuyer = (state.buyers || []).find((b) => b.candidateId === candidate.id && b.company);
    if (fallbackBuyer) {
      return { text: fallbackBuyer.company, inferred: true, source: "buyer" };
    }
    return { text: "Industrial B2B Operations / QA Buyer", inferred: true, source: "fallback" };
  }

  function renderNearDuplicatesModal() {
    const bodyEl = document.getElementById("nearDuplicatesBody");
    const statusEl = document.getElementById("dupModalStatus");
    if (!bodyEl) return;
    if (!hygieneIndex.available) {
      bodyEl.innerHTML = `<div class="panel"><p class="mono-dim">No hygiene report found — run <code>python3 scripts/local_hygiene.py --dry-run</code> to generate near-duplicate pairs.</p></div>`;
      if (statusEl) statusEl.textContent = "Unavailable";
      return;
    }

    const q = String(document.getElementById("dupSearchInput")?.value || "").trim().toLowerCase();
    const highOnly = Boolean(document.getElementById("dupHighOnlyToggle")?.checked);
    const hideDismissed = Boolean(document.getElementById("dupHideDismissedToggle")?.checked);
    const evalById = new Map(getEvaluatedCandidates().map((x) => [x.candidate.id, x]));

    let pairs = highOnly ? hygieneIndex.highSimDuplicates : hygieneIndex.nearDuplicates;
    if (hideDismissed) {
      pairs = pairs.filter((p) => {
        const bStatus = evalById.get(p.ideaB)?.candidate?.reviewStatus || "inbox";
        const aStatus = evalById.get(p.ideaA)?.candidate?.reviewStatus || "inbox";
        return bStatus !== "dismissed" && aStatus !== "dismissed";
      });
    }
    if (q) {
      pairs = pairs.filter((p) => `${p.nameA} ${p.nameB} ${p.ideaA} ${p.ideaB}`.toLowerCase().includes(q));
    }

    if (statusEl) {
      statusEl.textContent = `SHOWING ${Math.min(120, pairs.length)} / ${pairs.length} PAIRS`;
    }
    if (!pairs.length) {
      bodyEl.innerHTML = `<div class="panel"><p class="mono-dim">0 NEAR-DUPLICATE PAIRS MATCH CURRENT FILTER.</p></div>`;
      return;
    }

    const visiblePairs = pairs.slice(0, 120);
    bodyEl.innerHTML = visiblePairs
      .map((p, idx) => {
        const aItem = evalById.get(p.ideaA);
        const bItem = evalById.get(p.ideaB);
        const aCand = aItem?.candidate;
        const bCand = bItem?.candidate;
        const aStatus = aCand?.reviewStatus || "inbox";
        const bStatus = bCand?.reviewStatus || "inbox";
        const bDismissed = bStatus === "dismissed";
        const cosCls = p.cosine >= 0.94 ? "tag-crimson" : "tag-amber";
        const aMeta = aItem
          ? `RAW ${aItem.eval.rawScore} · ${formatCurrency(aCand.econ?.sellPrice || 0)} · ${aStatus.toUpperCase()}`
          : p.ideaA;
        const bMeta = bItem
          ? `RAW ${bItem.eval.rawScore} · ${formatCurrency(bCand.econ?.sellPrice || 0)} · ${bStatus.toUpperCase()}`
          : p.ideaB;
        return `
          <article class="dup-pair-row ${bDismissed ? "is-dismissed" : ""}">
            <div class="dup-pair-score">
              <span class="mono-tag ${cosCls}">Cos ${p.cosine.toFixed(3)}</span>
              <span class="micro-meta">#${idx + 1}</span>
            </div>
            <div class="dup-pair-sides">
              <div class="dup-side">
                <span class="mono-tag tag-cyan">A</span>
                <div class="dup-side-info">
                  <strong>${escapeHtml(aCand?.name || p.nameA)}</strong>
                  <div class="micro-meta">${escapeHtml(aMeta)}</div>
                </div>
              </div>
              <div class="dup-side">
                <span class="mono-tag ${bDismissed ? "tag-crimson" : ""}">B</span>
                <div class="dup-side-info">
                  <strong>${escapeHtml(bCand?.name || p.nameB)}</strong>
                  <div class="micro-meta">${escapeHtml(bMeta)}</div>
                </div>
              </div>
            </div>
            <div class="dup-pair-actions">
              <button type="button" class="btn btn-sm btn-ghost mono" data-dup-open="${escapeHtml(p.ideaA)}">OPEN A</button>
              <button type="button" class="btn btn-sm btn-ghost mono" data-dup-open="${escapeHtml(p.ideaB)}">OPEN B</button>
              <button type="button" class="btn btn-sm ${bDismissed ? "btn-ghost" : "btn-danger"} mono" data-dup-dismiss-idx="${idx}" ${bDismissed ? "disabled" : ""}>${bDismissed ? "DISMISSED" : "DISMISS B"}</button>
            </div>
          </article>
        `;
      })
      .join("");

    bodyEl.querySelectorAll("[data-dup-open]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const cid = btn.dataset.dupOpen;
        const dlg = document.getElementById("nearDuplicatesDialog");
        if (dlg && dlg.open) dlg.close("open");
        window.location.hash = `#/ideas/${encodeURIComponent(cid)}`;
      });
    });

    bodyEl.querySelectorAll("[data-dup-dismiss-idx]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const pair = visiblePairs[Number(btn.dataset.dupDismissIdx)];
        if (!pair) return;
        btn.disabled = true;
        btn.textContent = "SAVING…";
        await dismissDuplicatePair(pair);
        renderNearDuplicatesModal();
      });
    });
  }

  async function dismissDuplicatePair(pair) {
    if (!pair || !pair.ideaB) return;
    const noteBody = `[DUPLICATE_REVIEW] Dismissed as near-duplicate of ${pair.ideaA} (${pair.nameA}) [cosine=${Number(pair.cosine || 0).toFixed(4)}]. Row preserved for provenance.`;
    mutateState(() => {
      const target = state.candidates.find((x) => x.id === pair.ideaB);
      if (target) target.reviewStatus = "dismissed";
    });
    if (storageMode === "local-disk") {
      try {
        const res = await fetch(`/api/ideas/${encodeURIComponent(pair.ideaB)}/notes`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-Venture-Actor": "founder" },
          body: JSON.stringify({
            category: "DECISION",
            body: noteBody,
            recordAgentRun: true,
            action: "duplicate_dismiss",
            runSummary: `Dismissed duplicate ${pair.ideaB} (cos=${Number(pair.cosine || 0).toFixed(3)} vs ${pair.ideaA})`,
            runDetails: {
              keptIdeaId: pair.ideaA,
              dismissedIdeaId: pair.ideaB,
              cosine: Number(pair.cosine || 0)
            }
          })
        });
        if (res.ok) {
          const out = await res.json();
          if (out.note) {
            state.ideaNotes = [out.note, ...(state.ideaNotes || [])];
          }
          setSyncPill("ok", `Duplicate Dismissed · ${pair.ideaB.slice(0, 18)}`);
        }
      } catch (_) {}
    } else {
      mutateState(() => {
        state.ideaNotes = state.ideaNotes || [];
        state.ideaNotes.unshift({
          id: "note-dup-" + Date.now(),
          ideaId: pair.ideaB,
          category: "DECISION",
          body: noteBody,
          createdAt: new Date().toISOString()
        });
      });
    }
    renderAll();
  }

  function openNearDuplicatesModal() {
    const dlg = document.getElementById("nearDuplicatesDialog");
    if (!dlg) return;
    renderNearDuplicatesModal();
    if (!dlg.open) dlg.showModal();
  }

  async function refreshGemmaStatus() {
    const banner = document.getElementById("gemmaStatusBanner");
    const profSel = document.getElementById("gemmaMemoryProfileSelect");
    const embSel = document.getElementById("gemmaEmbedModelSelect");
    const llmSel = document.getElementById("gemmaLlmModelSelect");
    if (!banner) return null;
    if (storageMode !== "local-disk") {
      banner.className = "gemma-status-bar warn mono";
      banner.textContent = "START LOCAL PYTHON SERVER (python3 server.py --port 8790) FOR OLLAMA GEMMA CORRELATION";
      return null;
    }
    const profileVal = profSel ? profSel.value : "auto";
    try {
      const qs = new URLSearchParams();
      if (profileVal) qs.set("profile", profileVal);
      const res = await fetch(`/api/gemma/status?${qs.toString()}`, { cache: "no-store" });
      const st = await res.json();

      const prevEmb = embSel ? embSel.value : "";
      const prevLlm = llmSel ? llmSel.value : "";
      if (embSel && Array.isArray(st.availableEmbedModels)) {
        const opts = [`<option value="">Auto (${escapeHtml(st.embedModel || "recommended")})</option>`].concat(
          st.availableEmbedModels.map((m) => {
            const ram = m.estimatedRamGb != null ? ` · ~${m.estimatedRamGb}GB` : "";
            return `<option value="${escapeHtml(m.name)}">${escapeHtml(m.name)} (${escapeHtml(m.quantization || "DEFAULT")}${ram})</option>`;
          })
        );
        embSel.innerHTML = opts.join("");
        if (prevEmb && st.availableEmbedModels.some((m) => m.name === prevEmb)) embSel.value = prevEmb;
      }
      if (llmSel && Array.isArray(st.availableLlmModels)) {
        const opts = [`<option value="">Auto (${escapeHtml(st.llmModel || "best fit")})</option>`].concat(
          st.availableLlmModels.map((m) => {
            const ram = m.estimatedRamGb != null ? ` · ~${m.estimatedRamGb}GB` : "";
            const badge = m.fits16gb ? " · 16GB OK" : " · >16GB";
            return `<option value="${escapeHtml(m.name)}">${escapeHtml(m.name)} (${escapeHtml(m.parameterSize || "auto")} · ${escapeHtml(m.quantization || "DEFAULT")}${ram}${badge})</option>`;
          })
        );
        llmSel.innerHTML = opts.join("");
        if (prevLlm && st.availableLlmModels.some((m) => m.name === prevLlm)) llmSel.value = prevLlm;
      }

      const profInfo = st.activeProfile || {};
      const ramBadge = st.hostRamGb ? `${st.hostRamGb}GB RAM · ` : "";
      const ctxBadge = profInfo.numCtx ? `CTX ${profInfo.numCtx}` : "";
      if (st && st.ok) {
        banner.className = "gemma-status-bar ok mono";
        banner.innerHTML = `OLLAMA READY · ${ramBadge}${escapeHtml(profInfo.id || "auto")} (${ctxBadge}) · EMBED: <strong>${escapeHtml(st.embedModel)}</strong> · LLM: <strong>${escapeHtml(st.llmModel)}</strong>`;
      } else {
        banner.className = "gemma-status-bar warn mono";
        const cmds = Array.isArray(st?.setupCommands) && st.setupCommands.length
          ? st.setupCommands.join(" && ")
          : "ollama serve && ollama pull embeddinggemma:300m-qat-q8_0 && ollama pull gemma4:e4b";
        banner.innerHTML = `OLLAMA SETUP (${ramBadge}${escapeHtml(profInfo.id || "compact_16gb")}): ${escapeHtml(st?.error || "Daemon unreachable")} · 16GB Quick Pull: <code>${escapeHtml(cmds)}</code>`;
      }
      return st;
    } catch (err) {
      banner.className = "gemma-status-bar warn mono";
      banner.textContent = `OLLAMA STATUS CHECK FAILED: ${err.message}`;
      return null;
    }
  }

  function renderGemmaResults(report) {
    const host = document.getElementById("gemmaResultsHost");
    const applyBtn = document.getElementById("gemmaApplyNotesBtn");
    if (!host) return;
    if (!report || !report.ok || report.available === false) {
      if (applyBtn) applyBtn.disabled = true;
      host.innerHTML = `<div class="panel"><p class="mono-dim">No correlation report generated yet. Add 2+ ideas and click <strong>${ico("sparkle", 13)} Run Correlation</strong> to embed with local Gemma and surface thematic wedges, synergies, and duplicate pairs.</p></div>`;
      return;
    }
    if (applyBtn) applyBtn.disabled = false;

    const wedges = report.wedgeDiscovery?.wedges || [];
    const corrs = report.correlatedPairs || report.wedgeDiscovery?.correlatedPairs || [];
    const dups = report.nearDuplicates || report.wedgeDiscovery?.nearDuplicates || [];
    const fams = report.resourceCanonicalization?.proposedFamilies || [];
    const suspects = report.knockoutSuspects || [];

    host.innerHTML = `
      <div class="harness-strip" style="margin-bottom:12px">
        <div class="harness-cell"><span class="harness-k mono">Ideas Processed</span><span class="harness-v mono">${report.scope?.ideasProcessed ?? 0}</span></div>
        <div class="harness-cell"><span class="harness-k mono">Wedges</span><span class="harness-v mono">${wedges.length}</span></div>
        <div class="harness-cell"><span class="harness-k mono">Synergy Pairs</span><span class="harness-v mono">${corrs.length}</span></div>
        <div class="harness-cell"><span class="harness-k mono">Resource Families</span><span class="harness-v mono">${fams.length}</span></div>
        <div class="harness-cell"><span class="harness-k mono">Near Dups / Suspects</span><span class="harness-v mono">${dups.length} / ${suspects.length}</span></div>
      </div>
      <div class="gemma-results-grid">
        <section class="panel">
          <h3>Buyer-Problem Wedges (${wedges.length})</h3>
          ${wedges.length ? wedges.map((w) => `
            <div class="kv-box mt-8">
              <span class="kv-k">${escapeHtml(w.wedgeId)} · ${w.ideaCount} IDEAS</span>
              <strong>${escapeHtml(w.wedgeName)}</strong>
              <div class="task-sub">${escapeHtml(w.wedgeThesis || w.sharedPain || "")}</div>
            </div>`).join("") : `<div class="mono-dim mt-8">No wedges discovered (need >= 1 idea).</div>`}
        </section>
        <section class="panel">
          <h3>Semantic Correlations (${corrs.length} pairs)</h3>
          ${corrs.length ? corrs.slice(0, 20).map((p) => `
            <div class="kv-box mt-8">
              <span class="kv-k">COS ${Number(p.cosine || 0).toFixed(3)} ${p.crossTrack ? "· CROSS-TRACK SYNERGY" : ""}</span>
              <div><a href="#/ideas/${encodeURIComponent(p.ideaA)}">${escapeHtml(p.nameA)}</a> ↔ <a href="#/ideas/${encodeURIComponent(p.ideaB)}">${escapeHtml(p.nameB)}</a></div>
            </div>`).join("") : `<div class="mono-dim mt-8">No correlated pairs above threshold yet.</div>`}
        </section>
        <section class="panel">
          <h3>Shared Resource Families (${fams.length}) &amp; Suspects (${suspects.length})</h3>
          ${fams.length ? fams.slice(0, 12).map((f) => `
            <div class="kv-box mt-8">
              <span class="kv-k">${escapeHtml(f.canonicalName)} · COS ${Number(f.maxCosine || 0).toFixed(3)}</span>
              <div class="task-sub">${(f.members || []).map((m) => escapeHtml(m.name)).join(" · ")}</div>
            </div>`).join("") : `<div class="mono-dim mt-8">No resource families merged.</div>`}
          ${suspects.map((s) => `
            <div class="kv-box mt-8">
              <span class="kv-k" style="color:var(--amber)">SUSPECT ${(s.failedKnockouts || []).join(", ")} · ${escapeHtml(s.ideaId)}</span>
              <div class="task-sub">${escapeHtml(s.reason)}</div>
            </div>`).join("")}
        </section>
      </div>
    `;
    host.querySelectorAll('a[href^="#/ideas/"]').forEach((a) => {
      a.addEventListener("click", () => {
        const dlg = document.getElementById("gemmaCorrelationDialog");
        if (dlg && dlg.open) dlg.close("nav");
      });
    });
  }

  function openGemmaCorrelationModal() {
    const dlg = document.getElementById("gemmaCorrelationDialog");
    if (!dlg) return;
    renderGemmaResults(hygieneReport);
    dlg.showModal();
    refreshGemmaStatus();
  }

  let _ovFilterRaf = 0;
  function _scheduleOverviewFilterRedraw(fn) {
    if (typeof requestAnimationFrame !== "function") {
      fn();
      return;
    }
    if (_ovFilterRaf) cancelAnimationFrame(_ovFilterRaf);
    _ovFilterRaf = requestAnimationFrame(() => {
      _ovFilterRaf = 0;
      fn();
    });
  }

  function getDecisionCallbacks() {
    return {
      handlesToasts: true,
      onFilterChange: () => {
        _scheduleOverviewFilterRedraw(() => {
          const uiCtx = buildUiCtx();
          const cbs = getDecisionCallbacks();
          if (DecisionUI) {
            if (DecisionUI.filterState.overviewPlotMode !== "cluster2d") {
              DecisionUI.renderOverviewParallelAxes(uiCtx, cbs);
            } else {
              DecisionUI.renderOpportunityRadar(uiCtx, cbs);
            }
            DecisionUI.renderNextBestActionQueue(uiCtx, cbs);
            const all = (state.candidates || []).filter((c) => !_isCandidateKilled(c));
            const sg = getEffectiveSelfGraph();
            renderActiveLimitsChips(sg);
            const passCnt = all.filter((c) => Engine.evaluateSelfGraphConstraints(c, sg, state.profile).passes).length;
            const failCnt = all.length - passCnt;
            const barBrand = document.querySelector("#constraintFilterBar .cfb-brand");
            if (barBrand) {
              barBrand.innerHTML = `
                <span class="cfb-dot ${failCnt > 0 ? "warn" : "ok"}" aria-hidden="true"></span>
                <span class="mono-tag ${passCnt > 0 ? "tag-emerald" : "tag-amber"}">${passCnt} FIT</span>
                ${failCnt > 0 ? `<span class="mono-tag tag-crimson">${failCnt} ${DecisionUI.filterState.violationMode === "hide" ? "HIDDEN" : "DIMMED"}</span>` : ""}
              `;
            }
            // Keep Capital Pool telemetry card live with the active constraint slider
            const liveBudget = Engine.computeBudgetHealth({ ...state, selfGraph: sg });
            const cashValEl = document.getElementById("kpiCashVal");
            const cashMetaEl = document.getElementById("kpiCashMeta");
            if (cashValEl) cashValEl.textContent = formatCurrencyK(liveBudget.netBusinessBalance);
            if (cashMetaEl) {
              const rw = computeRunwayInfo(sg, state.profile);
              cashMetaEl.textContent = `Hard cap ${formatCurrency(liveBudget.hardCap)} · ${rw.metaLabel}`;
            }
          }
        });
      },
      getFreshCtx: () => buildUiCtx(),
      onReloadDecisionState: async () => {
        if (storageMode === "local-disk") {
          const wasDirty = Boolean(DecisionUI && typeof DecisionUI.isFilterDirty === "function" && DecisionUI.isFilterDirty(state.selfGraph));
          await syncStateFromDisk({ forceRefresh: true });
          const stillDirty = Boolean(DecisionUI && typeof DecisionUI.isFilterDirty === "function" && DecisionUI.isFilterDirty(state.selfGraph));
          if (DecisionUI && !wasDirty && !stillDirty) {
            DecisionUI.syncFilterStateFromSelfGraph(state.selfGraph);
          }
          renderAll();
        } else {
          renderAll();
        }
        const dlg = document.getElementById("opportunityDrawerDialog");
        const openOppId = document.querySelector("#opportunityDrawerBody [data-kt-opp]")?.dataset?.ktOpp;
        if (dlg?.open && openOppId && DecisionUI) {
          DecisionUI.openOpportunityDrawer(buildUiCtx(), openOppId, getDecisionCallbacks());
        }
      },
      onSaveSelfGraph: async (sgPayload) => {
        if (storageMode === "local-disk") {
          const res = await fetch("/api/decision/self-graph", {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(sgPayload)
          });
          if (!res.ok) {
            const errBody = await res.json().catch(() => ({}));
            const msg = errBody.error || `Failed to save limits (HTTP ${res.status}).`;
            showVentureToast(msg, "error");
            throw new Error(msg);
          }
          const out = await res.json();
          state.selfGraph = out.selfGraph || sgPayload;
          if (state.profile && state.selfGraph?.capitalCeiling !== undefined) {
            state.profile.hardCap = Number(state.selfGraph.capitalCeiling);
          }
          if (DecisionUI) DecisionUI.syncFilterStateFromSelfGraph(state.selfGraph);
          await syncStateFromDisk({ forceRefresh: true });
          syncCurrencyLabels();
          const curPresetId = document.getElementById("simPresetSelect")?.value;
          if (curPresetId) loadSimulatorPreset(curPresetId);
          setSyncPill("ok", `LIVE · SQLITE (${state.candidates.length} IDEAS)`);
          showVentureToast("Saved limits & constraints.", "ok");
          return;
        }
        mutateState(() => {
          state.selfGraph = sgPayload;
        });
        syncCurrencyLabels();
        showVentureToast("Saved limits & constraints.", "ok");
      },
      onSaveEvidence: async (evPayload) => {
        if (storageMode === "local-disk") {
          const res = await fetch("/api/decision/evidence", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(evPayload)
          });
          if (!res.ok) {
            const errBody = await res.json().catch(() => ({}));
            const msg = errBody.error || `Failed to save evidence (HTTP ${res.status}).`;
            showVentureToast(msg, "error");
            throw new Error(msg);
          }
          await syncStateFromDisk({ forceRefresh: true });
          const dlg = document.getElementById("opportunityDrawerDialog");
          const openOppId = document.querySelector("#opportunityDrawerBody [data-kt-opp]")?.dataset?.ktOpp;
          if (dlg?.open && openOppId && DecisionUI) {
            DecisionUI.openOpportunityDrawer(buildUiCtx(), openOppId, getDecisionCallbacks());
          }
          showVentureToast("Saved evidence claim.", "ok");
          return;
        }
        mutateState(() => {
          state.evidenceLedger = state.evidenceLedger || [];
          const eid = evPayload.id || `ev-${Date.now()}`;
          const rec = { ...evPayload, id: eid, opportunityIds: [evPayload.opportunityId] };
          const idx = state.evidenceLedger.findIndex((x) => x.id === eid);
          if (idx >= 0) state.evidenceLedger[idx] = rec;
          else state.evidenceLedger.unshift(rec);
        });
        showVentureToast("Saved evidence claim.", "ok");
      },
      onSaveValidationBet: async (betPayload) => {
        if (storageMode === "local-disk") {
          const res = await fetch("/api/decision/bets", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(betPayload)
          });
          if (!res.ok) {
            const errBody = await res.json().catch(() => ({}));
            const msg = errBody.error || `Failed to save validation bet (HTTP ${res.status}).`;
            showVentureToast(msg, "error");
            throw new Error(msg);
          }
          await syncStateFromDisk({ forceRefresh: true });
          renderAll();
          const dlg = document.getElementById("opportunityDrawerDialog");
          const openOppId = document.querySelector("#opportunityDrawerBody [data-kt-opp]")?.dataset?.ktOpp;
          if (dlg?.open && openOppId && DecisionUI) {
            DecisionUI.openOpportunityDrawer(buildUiCtx(), openOppId, getDecisionCallbacks());
          }
          showVentureToast("Launched validation bet (added to Tasks).", "ok");
          return;
        }
        mutateState(() => {
          state.validationBets = state.validationBets || [];
          state.validationBets.unshift({ ...betPayload, id: `bet-${Date.now()}` });
        });
        showVentureToast("Launched validation bet.", "ok");
      },
      onResolveBet: async (betId, status, outcome, updateEvidenceConfidence) => {
        if (storageMode === "local-disk") {
          const res = await fetch(`/api/decision/bets/${encodeURIComponent(betId)}/resolve`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ status, outcome, updateEvidenceConfidence })
          });
          if (!res.ok) {
            const errBody = await res.json().catch(() => ({}));
            const msg = errBody.error || `Failed to resolve validation bet (HTTP ${res.status}).`;
            showVentureToast(msg, "error");
            throw new Error(msg);
          }
          await syncStateFromDisk({ forceRefresh: true });
          renderAll();
          const dlg = document.getElementById("opportunityDrawerDialog");
          const openOppId = document.querySelector("#opportunityDrawerBody [data-kt-opp]")?.dataset?.ktOpp;
          if (dlg?.open && openOppId && DecisionUI) {
            DecisionUI.openOpportunityDrawer(buildUiCtx(), openOppId, getDecisionCallbacks());
          }
          showVentureToast(`Validation bet marked ${status}.`, status === "failed" ? "warn" : "ok");
          return;
        }
        mutateState(() => {
          const b = (state.validationBets || []).find((x) => x.id === betId);
          if (b) {
            b.status = status;
            b.outcome = outcome;
            if (b.evidenceId && updateEvidenceConfidence) {
              const ev = (state.evidenceLedger || []).find((e) => e.id === b.evidenceId);
              if (ev) ev.confidence = updateEvidenceConfidence;
            }
          }
        });
        showVentureToast(`Validation bet marked ${status}.`, status === "failed" ? "warn" : "ok");
      },
      onKillOpportunity: async (oppId, killReason, triggeredCriteria) => {
        if (storageMode === "local-disk") {
          const res = await fetch(`/api/decision/opportunities/${encodeURIComponent(oppId)}/kill`, {
            method: "POST",
            headers: { "Content-Type": "application/json", "X-Aibo-Actor": "founder" },
            body: JSON.stringify({ kill_reason: killReason, triggered_criteria: triggeredCriteria })
          });
          if (!res.ok) {
            const errBody = await res.json().catch(() => ({}));
            const msg = errBody.error || `Failed to move idea to Graveyard (HTTP ${res.status}).`;
            showVentureToast(msg, "error");
            throw new Error(msg);
          }
          const out = await res.json().catch(() => ({}));
          await syncStateFromDisk({ forceRefresh: true });
          const salvCnt = out?.salvageManifest?.recycledUnits?.length || 0;
          const killedTitle = resolveIdeaTitle(oppId);
          setSyncPill("warn", `KILLED → GRAVEYARD (${killedTitle.slice(0, 24)})`);
          showVentureToast(
            salvCnt > 0 ? `Moved "${killedTitle}" to Graveyard & salvaged ${salvCnt} unit(s) to Bench.` : `Moved "${killedTitle}" to Graveyard.`,
            "warn"
          );
          return out;
        }
        mutateState(() => {
          const c = (state.candidates || []).find((x) => x.id === oppId);
          if (c) {
            c.oppStatus = "killed";
            c.reviewStatus = "dismissed";
            c.killReason = killReason;
          }
        });
        showVentureToast("Moved idea to Graveyard.", "warn");
        return null;
      },
      onRecycleOpportunity: async (oppId, killReason = "") => {
        if (!oppId) return null;
        if (storageMode === "local-disk") {
          const res = await fetch(`/api/decision/opportunities/${encodeURIComponent(oppId)}/recycle`, {
            method: "POST",
            headers: { "Content-Type": "application/json", "X-Aibo-Actor": "founder" },
            body: JSON.stringify(killReason ? { kill_reason: killReason } : {})
          });
          if (!res.ok) {
            const errBody = await res.json().catch(() => ({}));
            const msg = errBody.error || `Failed to recycle assets (HTTP ${res.status}).`;
            showVentureToast(msg, "error");
            throw new Error(msg);
          }
          const out = await res.json();
          await syncStateFromDisk({ forceRefresh: true });
          const salvCnt = out?.salvageManifest?.recycledUnits?.length || 0;
          const recTitle = resolveIdeaTitle(oppId);
          setSyncPill("ok", `RECYCLED ${salvCnt} UNIT(S) (${recTitle.slice(0, 22)})`);
          showVentureToast(`Recycled ${salvCnt} salvaged asset(s) from "${recTitle}" to Bench.`, "ok");
          return out;
        }
        mutateState(() => {
          for (const sa of state.stageAssignments || []) {
            if (sa && sa.ideaId === oppId && sa.status !== "salvaged") {
              sa.preSalvageStatus = sa.status || "planned";
              sa.status = "salvaged";
            }
          }
        });
        showVentureToast("Recycled idea assignments to Bench.", "ok");
        return null;
      },
      fetchSalvageManifest: async (oppId) => {
        if (!oppId || storageMode !== "local-disk") return null;
        const res = await fetch(`/api/decision/opportunities/${encodeURIComponent(oppId)}/salvage`, { cache: "no-store" });
        if (!res.ok) return null;
        return await res.json().catch(() => null);
      },
      onRestoreOpportunity: async (oppId, targetStatus = "exploring") => {
        if (storageMode === "local-disk") {
          const res = await fetch(`/api/decision/opportunities/${encodeURIComponent(oppId)}/restore`, {
            method: "POST",
            headers: { "Content-Type": "application/json", "X-Aibo-Actor": "founder" },
            body: JSON.stringify({ target_status: targetStatus || "exploring" })
          });
          if (!res.ok) {
            const errBody = await res.json().catch(() => ({}));
            const msg = errBody.error || `Failed to restore idea (HTTP ${res.status}).`;
            showVentureToast(msg, "error");
            throw new Error(msg);
          }
          const out = await res.json().catch(() => ({}));
          await syncStateFromDisk({ forceRefresh: true });
          setSyncPill("ok", `RESTORED ${oppId}`);
          showVentureToast("Restored idea & stage assignments from Graveyard.", "ok");
          return out;
        }
        mutateState(() => {
          const c = (state.candidates || []).find((x) => x.id === oppId);
          if (c) {
            c.oppStatus = targetStatus || "exploring";
            c.reviewStatus = "inbox";
            c.killReason = "";
          }
          for (const sa of state.stageAssignments || []) {
            if (sa && sa.ideaId === oppId && sa.status === "salvaged") {
              sa.status = sa.preSalvageStatus || "planned";
              sa.preSalvageStatus = "";
            }
          }
        });
        showVentureToast("Restored idea from Graveyard.", "ok");
        return null;
      }
    };
  }

  function buildUiCtx() {
    const decisionCallbacks = getDecisionCallbacks();
    return {
      state,
      stateRevision,
      decisionState,
      decisionCallbacks,
      resourceRepo: getCachedResourceRepo(),
      resourceGraph,
      openEntityModal: (ent) => openEntityModal(typeof ent === "string" ? ent : ent?.id || null),
      openResourceAssetModal,
      openEquivalenceClassModal,
      openStageReuseModal,
      deleteEquivalenceClass,
      saveEntityCapability,
      deleteEntityCapability,
      deriveIdeaFromNodes,
      wireCircuitFlow,
      deleteCircuitFlow,
      saveCanvasLayout,
      syncCircuitEcon,
      previewCircuitSwap,
      applyCircuitSwap,
      investigateSubgraph,
      attachThoughtResources,
      saveIdeaOutputDecl,
      openIdeaCircuitFocus,
      synthesizeReverseCircuits,
      materializeReverseCircuit,
      fetchIdeaCashCycle,
      simulateIdeaCashCycle,
      fetchPortfolioLeverage,
      simulateNodeShock,
      applyShockFailover,
      planPortfolioSequence,
      recordStageActuals,
      getIdeaVariance,
      listCircuitTemplates,
      instantiateCircuitTemplate,
      exportCircuitPack,
      importCircuitPack,
      setIdeaBomCostMode,
      linkEvidenceToOpportunities,
      resolveIdeaTitle,
      mountMultiPicker,
      onRecycleOpportunity: decisionCallbacks.onRecycleOpportunity,
      fetchSalvageManifest: decisionCallbacks.fetchSalvageManifest,
      onRestoreOpportunity: decisionCallbacks.onRestoreOpportunity,
      getEffectiveSelfGraph,
      meta: activeMeta,
      hygieneReport,
      mergeAntiGoalAudit: (audit) => {
        if (audit) hygieneReport = { ...(hygieneReport || {}), antiGoalAudit: audit };
      },
      hygieneIndex,
      getHygieneSuspect,
      resolveTargetBuyer,
      onOpenDuplicatesModal: openNearDuplicatesModal,
      openGemmaDialog: openGemmaCorrelationModal,
      onDismissDuplicate: dismissDuplicatePair,
      onStatusNotice: (msg, tone = "ok") => setSyncPill(tone, msg),
      onToast: showVentureToast,
      evaluated: getEvaluatedCandidates(),
      candFilter,
      candSort,
      highlightResourceId: activeResourceHighlightId,
      escapeHtml,
      currencyCode: getCurrencyCfg().code,
      currencySymbol: getCurrencyCfg().symbol,
      fxRateToUsd: getCurrencyCfg().fxRateToUsd,
      getCurrencyCfg,
      getSupportedCurrencies,
      toDisplayMoney,
      fromDisplayMoney,
      formatCurrency,
      formatCurrencyK,
      fmtMoney: formatCurrency,
      fmtCompact: formatCurrencyK,
      safeUrl,
      getCandidateEconSnapshot,
      onTriage: (ideaId, val) => {
        if (val === "shortlisted") {
          const curTarget = state.candidates.find((x) => x.id === ideaId);
          if (curTarget && curTarget.reviewStatus !== "shortlisted") {
            const wip = Engine.computeWipHealth(state);
            if (wip.shortlistedCount >= wip.maxWip) {
              setSyncPill("warn", `Shortlist full (${wip.shortlistedCount}/${wip.maxWip}) · Demote one first`);
              const wipBanner = document.getElementById("findingsWipBanner");
              if (wipBanner) {
                wipBanner.classList.remove("hidden");
                wipBanner.innerHTML = `<span class="mono-tag tag-amber">Shortlist Full</span> Shortlist cap is <strong>${wip.shortlistedCount} / ${wip.maxWip}</strong>. Demote one shortlisted idea before adding <strong>${escapeHtml(curTarget.name)}</strong>.`;
              }
              return false;
            }
          }
        }
        mutateState(() => {
          const target = state.candidates.find((x) => x.id === ideaId);
          if (target) target.reviewStatus = val;
        });
        return true;
      },
      onSimulate: (ideaId) => {
        loadSimulatorPreset(ideaId);
        switchTab("telemetry");
      },
      onKillTest: (ideaId) => openExperimentModal(null, ideaId),
      onEdit: (ideaId) => openCandidateModal(ideaId),
      onRemove: (ideaId) => {
        mutateState(() => {
          state.candidates = state.candidates.filter((x) => x.id !== ideaId);
        });
      },
      onOpenEntityModal: (entityId, defaultIdeaId, defaultRole) => openEntityModal(entityId, defaultIdeaId, defaultRole),
      onDeleteEntity: async (entityId) => {
        if (storageMode === "local-disk") {
          await fetch(`/api/entities/${encodeURIComponent(entityId)}`, { method: "DELETE" });
          await syncStateFromDisk();
          return;
        }
        mutateState(() => {
          state.entities = (state.entities || []).filter((e) => e.id !== entityId);
          state.buyers = (state.buyers || []).filter((b) => b.id !== entityId);
          state.candidates.forEach((c) => {
            if (Array.isArray(c.linkedEntities)) c.linkedEntities = c.linkedEntities.filter((l) => l.entityId !== entityId);
          });
        });
      },
      onLinkEntity: async (ideaId, entityId, relation, sequenceStep) => {
        if (storageMode === "local-disk") {
          await fetch(`/api/ideas/${encodeURIComponent(ideaId)}/links`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ entityId, relation, sequenceStep })
          });
          await syncStateFromDisk();
          return;
        }
        mutateState(() => {
          const c = state.candidates.find((x) => x.id === ideaId);
          if (!c) return;
          c.linkedEntities = c.linkedEntities || [];
          c.linkedEntities.push({ ideaId, entityId, relation, sequenceStep, roleNote: "" });
          const ent = (state.entities || []).find((e) => e.id === entityId);
          if (ent && !ent.linkedIdeaIds.includes(ideaId)) ent.linkedIdeaIds.push(ideaId);
        });
      },
      onUnlinkEntity: async (ideaId, entityId, relation) => {
        if (storageMode === "local-disk") {
          await fetch(
            `/api/ideas/${encodeURIComponent(ideaId)}/links?entityId=${encodeURIComponent(entityId)}&relation=${encodeURIComponent(relation || "")}`,
            { method: "DELETE" }
          );
          await syncStateFromDisk();
          return;
        }
        mutateState(() => {
          const c = state.candidates.find((x) => x.id === ideaId);
          if (c && Array.isArray(c.linkedEntities)) {
            c.linkedEntities = c.linkedEntities.filter((l) => !(l.entityId === entityId && (!relation || l.relation === relation)));
          }
        });
      },
      onAddSequenceStep: (ideaId, stepObj) => {
        mutateState(() => {
          const c = state.candidates.find((x) => x.id === ideaId);
          if (!c) return;
          c.dossier = c.dossier || {};
          c.dossier.integrationSequence = Array.isArray(c.dossier.integrationSequence) ? c.dossier.integrationSequence : [];
          c.dossier.integrationSequence.push({
            step: c.dossier.integrationSequence.length + 1,
            phase: stepObj.phase,
            partyRole: stepObj.partyRole,
            detail: stepObj.detail
          });
        });
      },
      onAddNote: async (ideaId, category, body) => {
        if (storageMode === "local-disk") {
          const res = await fetch(`/api/ideas/${encodeURIComponent(ideaId)}/notes`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ category, body })
          });
          if (res.ok) {
            const out = await res.json();
            state.ideaNotes = [out.note, ...(state.ideaNotes || [])];
            renderAll();
          }
          return;
        }
        mutateState(() => {
          state.ideaNotes = state.ideaNotes || [];
          state.ideaNotes.unshift({
            id: "note-" + Date.now(),
            ideaId,
            category,
            body,
            createdAt: new Date().toISOString()
          });
        });
      },
      onDeleteNote: async (noteId) => {
        if (storageMode === "local-disk") {
          await fetch(`/api/notes/${encodeURIComponent(noteId)}`, { method: "DELETE" });
          state.ideaNotes = (state.ideaNotes || []).filter((n) => n.id !== noteId);
          renderAll();
          return;
        }
        mutateState(() => {
          state.ideaNotes = (state.ideaNotes || []).filter((n) => n.id !== noteId);
        });
      }
    };
  }

  // ---------- RENDER: VIEW 3 IDEAS ATLAS & EMPIRICAL ARCHIVE ----------
  function renderFindings() {
    if (Atlas) {
      Atlas.renderAtlas(buildUiCtx());
    }

    // Verified Buyer Evidence Log Cards
    const quotes = state.buyers.filter((b) => (b.painQuote && b.painQuote.trim()) || b.budgetSignal > 0 || b.status !== "Not Sent");
    const qWrap = document.getElementById("findingsBuyerQuotesList");
    if (!quotes.length) {
      qWrap.innerHTML = `<div class="panel"><p class="mono-dim">No field notes yet — log buyer quotes in Tasks to populate empirical evidence.</p></div>`;
    } else {
      qWrap.innerHTML = quotes
        .map((b) => {
          const cand = state.candidates.find((c) => c.id === b.candidateId);
          const mtOk = Engine.isMomTestVerified(b);
          const claimsPain = b.status === "Pain Confirmed" || b.status === "Spec & Price Confirmed";
          const mtPill =
            b.status === "Pilot / LOI"
              ? `<span class="mono-tag tag-emerald">LOI Signed</span>`
              : mtOk
                ? `<span class="mono-tag tag-emerald">${ico("check", 12)} Mom Test</span>`
                : claimsPain
                  ? `<span class="mono-tag tag-amber">Soft Compliment</span>`
                  : `<span class="mono-tag">Unverified</span>`;
          return `
          <details class="finding-card">
            <summary class="finding-summary">
              <div class="finding-left">
                <span class="mono-tag ${claimsPain && !mtOk ? "tag-amber" : "tag-emerald"}">${escapeHtml(b.status.toUpperCase())}</span>
                ${mtPill}
                <span class="finding-title">${escapeHtml(b.company)}</span>
                <span class="mono-dim">${escapeHtml(cand ? cand.name.split("·")[0].trim() : "")}</span>
              </div>
              <div class="finding-right mono">
                ${b.budgetSignal > 0 ? `<span class="mono-tag tag-cyan">${formatCurrency(b.budgetSignal)}</span>` : ""}
                <span class="mono-dim">${escapeHtml(b.updatedAt || "")}</span>
              </div>
            </summary>
            <div class="finding-body">
              <div class="kv-box"><span class="kv-k">Verbatim Quote</span>${escapeHtml(b.painQuote || "No quote recorded yet.")}</div>
              ${b.notes ? `<p class="panel-sub mt-8">Notes: ${escapeHtml(b.notes)}</p>` : ""}
            </div>
          </details>`;
        })
        .join("");
    }
  }

  // ---------- RENDER: VIEW 4 TELEMETRY (SIMULATOR, SPLINE, LEDGER, CALIBRATOR) ----------
  function populateSimulatorPresets() {
    const sel = document.getElementById("simPresetSelect");
    const prev = sel.value;
    const firstShort = state.candidates.find((c) => c.reviewStatus === "shortlisted");
    const preferredId = prev || (firstShort ? firstShort.id : "");
    const opts = buildCompactCandidateOptions(preferredId, 250);
    sel.innerHTML = opts.map((c) => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name)}</option>`).join("");
    if (preferredId && opts.some((c) => c.id === preferredId)) sel.value = preferredId;
    else if (opts[0]) sel.value = opts[0].id;
  }

  function loadSimulatorPreset(candidateId) {
    populateSimulatorPresets();
    const cand = state.candidates.find((c) => c.id === candidateId) || state.candidates[0];
    if (!cand || !cand.econ) return;
    const defaultLiq = Number(activeMeta.founderConstraints?.unitEconDefaults?.liquidationPct ?? Engine.UNIT_ECON_DEFAULTS?.liquidationPct ?? 50);
    document.getElementById("simPresetSelect").value = cand.id;
    document.getElementById("simDraw").value = String(Math.round(toDisplayMoney(state.profile.monthlyDraw ?? 0)));
    document.getElementById("simLifeline").value = String(Math.round(toDisplayMoney(state.profile.livingFloorMonthly ?? 3000)));
    document.getElementById("simOverhead").value = String(Math.round(toDisplayMoney(state.profile.monthlyBusinessBurn ?? 500)));
    document.getElementById("simSell").value = String(Math.round(toDisplayMoney(cand.econ.sellPrice)));
    document.getElementById("simBom").value = String(Math.round(toDisplayMoney(cand.econ.landedBom)));
    document.getElementById("simMfg").value = String(Math.round(toDisplayMoney(cand.econ.outsourcedMfg)));
    document.getElementById("simPkg").value = String(Math.round(toDisplayMoney(cand.econ.pkgShip)));
    document.getElementById("simScrap").value = cand.econ.scrapPct;
    document.getElementById("simCapex").value = String(Math.round(toDisplayMoney(cand.econ.capex)));
    document.getElementById("simInventory").value = String(Math.round(toDisplayMoney(cand.econ.initialInventory)));
    document.getElementById("simLiquidation").value = cand.econ.liquidationPct ?? defaultLiq;
    document.getElementById("simUnits").value = cand.econ.targetMonthlyUnits;
    renderEconomicsOutput();
  }

  function updateSimulatorTrackLabels(cand) {
    if (typeof Engine.getTrackEconomicsSchema !== "function") return;
    const sc = Engine.getTrackEconomicsSchema(cand);
    const sym = getCurrencyCfg().symbol;
    const setTxt = (id, txt) => {
      const el = document.getElementById(id);
      if (el && txt) el.textContent = String(txt).replace(/\(\$\)/g, `(${sym})`);
    };
    setTxt("simLblSell", sc.sellPriceLabel);
    setTxt("simLblBom", sc.bomInputLabel);
    setTxt("simLblMfg", sc.mfgInputLabel);
    setTxt("simLblPkg", sc.pkgInputLabel);
    setTxt("simLblScrap", sc.scrapLabel);
    setTxt("simLblUnits", sc.unitsInputLabel);
    setTxt("simLblCapex", sc.capexInputLabel);
    setTxt("simLblInventory", sc.inventoryInputLabel);
    setTxt("simLblLiq", sc.liquidationFieldLabel);
    setTxt("simLblLiqUnit", sc.trackKind === "hardware" ? "salvageable" : "recoverable");
  }

  function renderEconomicsOutput() {
    const liq = Number(document.getElementById("simLiquidation").value) || 0;
    document.getElementById("simLiqLabel").textContent = `${liq}%`;

    const params = {
      personalDraw: fromDisplayMoney(document.getElementById("simDraw").value),
      livingFloorMonthly: fromDisplayMoney(document.getElementById("simLifeline").value),
      targetIncomeMonthly: state.profile.targetIncomeMonthly ?? 6000,
      fixedOverhead: fromDisplayMoney(document.getElementById("simOverhead").value),
      sellPrice: fromDisplayMoney(document.getElementById("simSell").value),
      landedBom: fromDisplayMoney(document.getElementById("simBom").value),
      outsourcedMfg: fromDisplayMoney(document.getElementById("simMfg").value),
      pkgShip: fromDisplayMoney(document.getElementById("simPkg").value),
      scrapPct: document.getElementById("simScrap").value,
      capex: fromDisplayMoney(document.getElementById("simCapex").value),
      initialInventory: fromDisplayMoney(document.getElementById("simInventory").value),
      liquidationPct: liq,
      targetMonthlyUnits: document.getElementById("simUnits").value
    };
    const res = Engine.computeUnitEconomics(params);

    const activePresetId = document.getElementById("simPresetSelect")?.value;
    const presetCand = state.candidates.find((c) => c.id === activePresetId);
    updateSimulatorTrackLabels(presetCand);
    const presetEval = presetCand ? Engine.evaluateCandidate(presetCand, state) : null;
    const defaultCap = getEffectiveCapitalCeiling();
    const ceil = presetEval?.capitalCeiling || { unlockedCeiling: defaultCap, theoreticalCeiling: defaultCap };

    const asymBadge = document.getElementById("simAsymBadge");
    const aliveLabel = humanizeLabel(res.defaultAliveStatus);
    asymBadge.textContent = `${aliveLabel} · Asym ${res.asymmetryRatio}× · Cap ${formatCurrencyK(ceil.unlockedCeiling)}`;
    asymBadge.className =
      "mono-pill " +
      (res.defaultAliveStatus === "SAFE_TARGET" || res.defaultAliveStatus === "LIVING_FLOOR"
        ? "tag-emerald"
        : res.defaultAliveStatus === "OP_ALIVE_ONLY"
          ? "tag-amber"
          : "tag-crimson");

    document.getElementById("simBreakEvenReadout").textContent = `Op ${res.breakEvenUnitsMo ?? "—"}u · Living ${res.livingBreakEvenUnitsMo ?? "—"}u · Target ${res.targetIncomeUnitsMo ?? "—"}u`;

    document.getElementById("simOutputGrid").innerHTML = `
      <div class="sim-metric">
        <div class="k">Unit Contribution Margin</div>
        <div class="v"><span class="num-nowrap">${formatCurrency(res.contributionMargin)}</span></div>
        <div class="s">Margin ${res.grossMarginPct}% · Var <span class="num-nowrap">${formatCurrency(res.variableCost)}</span></div>
      </div>
      <div class="sim-metric">
        <div class="k">3-Tier Break-Even (Op / Living / Target)</div>
        <div class="v">${res.breakEvenUnitsMo ?? "—"}u / ${res.livingBreakEvenUnitsMo ?? "—"}u / ${res.targetIncomeUnitsMo ?? "—"}u</div>
        <div class="s">${escapeHtml(aliveLabel)} · 2× Op: ${res.growth2xUnitsMo ?? "—"}u</div>
      </div>
      <div class="sim-metric">
        <div class="k">Max Unrecoverable Loss</div>
        <div class="v" style="color:var(--crimson)"><span class="num-nowrap">${formatCurrency(res.maxUnrecoverableLoss)}</span></div>
        <div class="s">50% Stress: <span class="num-nowrap">${formatCurrency(res.distressLossAt50Pct)}</span> · Risk <span class="num-nowrap">${formatCurrency(res.totalCapitalAtRisk)}</span></div>
      </div>
      <div class="sim-metric">
        <div class="k">12-Mo Operating Surplus · Living Net</div>
        <div class="v" style="color:${res.targetIncomeSurplus >= 0 || res.livingMonthlySurplus >= 0 ? "var(--emerald)" : res.monthlySurplus >= 0 ? "var(--amber)" : "var(--crimson)"}"><span class="num-nowrap">${formatCurrency(res.annualNetSurplus)}</span></div>
        <div class="s">Living Net: <span class="num-nowrap">${formatCurrency(res.livingMonthlySurplus)}/mo</span> · Target Net: <span class="num-nowrap">${formatCurrency(res.targetIncomeSurplus)}/mo</span></div>
      </div>
    `;

    // Build C2 Natural Cubic Spline Sensitivity Curve for 1..10 units/month
    const surpluses = [];
    for (let u = 1; u <= 10; u++) {
      surpluses.push(u * res.contributionMargin - res.monthlyFixedBurn);
    }
    const lifelineThreshold = Math.max(0, res.livingFloorBurn - res.monthlyFixedBurn);
    const minVal = Math.min(-res.monthlyFixedBurn, ...surpluses);
    const maxVal = Math.max(res.monthlyFixedBurn, lifelineThreshold, ...surpluses);
    const span = Math.max(1, maxVal - minVal);
    const yMap = (v) => 122 - ((v - minVal) / span) * 102; // plot Y range [20..122]
    const zeroY = Math.min(124, Math.max(18, yMap(0)));
    const lifeY = Math.min(124, Math.max(18, yMap(lifelineThreshold)));

    document.getElementById("simZeroLine").setAttribute("y1", zeroY.toFixed(1));
    document.getElementById("simZeroLine").setAttribute("y2", zeroY.toFixed(1));
    const lifeLineEl = document.getElementById("simLifelineLine");
    const lifeLabelEl = document.getElementById("simLifelineLabel");
    if (lifeLineEl && lifeLabelEl) {
      lifeLineEl.setAttribute("y1", lifeY.toFixed(1));
      lifeLineEl.setAttribute("y2", lifeY.toFixed(1));
      lifeLabelEl.setAttribute("x", "46");
      lifeLabelEl.setAttribute("text-anchor", "start");
      lifeLabelEl.setAttribute("y", Math.max(14, lifeY - 5).toFixed(1));
      lifeLabelEl.textContent = lifelineThreshold > 0 ? `Living Floor: +${formatCurrency(lifelineThreshold)}/mo` : `Living Floor: ${getCurrencyCfg().symbol}0`;
    }
    document.getElementById("simMaxLabel").textContent = formatCurrencyK(maxVal);

    const pts = surpluses.map((v, idx) => ({
      x: 42 + (idx / 9) * (404 - 42),
      y: yMap(v)
    }));

    const lineEl = document.getElementById("simSplineLine");
    const areaEl = document.getElementById("simSplineArea");
    Spline.animateSplinePath(lineEl, areaEl, prevSplinePoints.sim, pts, { baselineY: zeroY, durationMs: 480 });
    prevSplinePoints.sim = pts;

    const targetU = Math.min(10, Math.max(1, Number(params.targetMonthlyUnits) || 1));
    const activePt = pts[targetU - 1];
    document.getElementById("simSplineDots").innerHTML = activePt
      ? `<circle cx="${activePt.x.toFixed(1)}" cy="${activePt.y.toFixed(1)}" r="4.5" fill="var(--cyan)" stroke="var(--surface)" stroke-width="1.5" />`
      : "";
  }

  function renderCorpusCalibration() {
    const bodyEl = document.getElementById("corpusCalibrationBody");
    const pillEl = document.getElementById("corpusCalibrationPill");
    if (!bodyEl) return;

    const evaluated = getEvaluatedCandidates();
    const total = evaluated.length;
    if (pillEl) pillEl.textContent = `${total} Ideas`;
    if (!total) {
      bodyEl.innerHTML = `<p class="mono-dim">No ideas in portfolio yet.</p>`;
      return;
    }

    const tierCounts = new Map();
    const evCounts = { L0: 0, L1: 0, L2: 0, L3: 0, L4: 0 };
    let cleanErrorCount = 0;
    let cleanAllCount = 0;
    let heurParityCount = 0;
    const warnCodeCounts = new Map();

    const allRaw = [];
    const qltRaw = [];
    const hybAppRaw = [];
    const hwswRaw = [];
    const mechRaw = [];

    for (const { candidate: c, eval: ev } of evaluated) {
      const tier = ev.verdict?.tier || ev.verdict?.code || "MARGIN_OR_VOLUME_WATCH";
      tierCounts.set(tier, (tierCounts.get(tier) || 0) + 1);
      const evCode = ev.evidence?.code || "L0";
      if (evCode in evCounts) evCounts[evCode]++;

      const warns = Array.isArray(ev.coherenceWarnings) ? ev.coherenceWarnings : [];
      if (!warns.some((w) => w.severity === "error")) cleanErrorCount++;
      if (warns.length === 0) cleanAllCount++;
      for (const w of warns) {
        const wc = w.code || "UNKNOWN";
        warnCodeCounts.set(wc, (warnCodeCounts.get(wc) || 0) + 1);
      }

      if (typeof Engine.computeHeuristicScores === "function") {
        const h = Engine.computeHeuristicScores(c, state.profile, state.buyers);
        if (h.rawScore === ev.rawScore) heurParityCount++;
      }

      allRaw.push(ev.rawScore);
      if (c.track === "Quiet Low-Tech" || c.flags?.isQuietLowTech) qltRaw.push(ev.rawScore);
      else if (c.track === "Core Mechatronics") mechRaw.push(ev.rawScore);
      else {
        hwswRaw.push(ev.rawScore);
        if (c.track === "Hybrid Appliance") hybAppRaw.push(ev.rawScore);
      }
    }

    const calcStats = (arr) => {
      if (!arr.length) return { count: 0, mean: 0, median: 0 };
      const sorted = arr.toSorted((a, b) => a - b);
      const mean = arr.reduce((s, v) => s + v, 0) / arr.length;
      const mid = Math.floor(sorted.length / 2);
      const median = sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
      return { count: arr.length, mean: Number(mean.toFixed(1)), median: Number(median.toFixed(1)) };
    };

    const stAll = calcStats(allRaw);
    const stQlt = calcStats(qltRaw);
    const stHyb = calcStats(hybAppRaw);
    const stHwsw = calcStats(hwswRaw);
    const stMech = calcStats(mechRaw);
    const eliteCnt = allRaw.filter((s) => s > 85).length;
    const elitePct = Number(((eliteCnt / total) * 100).toFixed(1));
    const parityDiff = Number((stQlt.mean - stHyb.mean).toFixed(1));

    const tierOrder = [
      { key: "LOCK_READY", label: humanizeLabel("LOCK_READY"), tone: "var(--emerald)" },
      { key: "SPEC_CONFIRMED", label: humanizeLabel("SPEC_CONFIRMED"), tone: "var(--emerald)" },
      { key: "VALIDATING", label: humanizeLabel("VALIDATING"), tone: "var(--cyan)" },
      { key: "STRONG_CONTENDER", label: humanizeLabel("STRONG_CONTENDER"), tone: "var(--emerald)" },
      { key: "SOLID_DESK_VERIFIED", label: humanizeLabel("SOLID_DESK_VERIFIED"), tone: "var(--cyan)" },
      { key: "NEEDS_PRICE_PROOF", label: humanizeLabel("NEEDS_PRICE_PROOF"), tone: "var(--amber)" },
      { key: "MARGIN_OR_VOLUME_WATCH", label: humanizeLabel("MARGIN_OR_VOLUME_WATCH"), tone: "var(--amber)" },
      { key: "MISMATCH", label: humanizeLabel("MISMATCH"), tone: "var(--amber)" },
      { key: "KILL_STAGE2_OOL", label: humanizeLabel("KILL_STAGE2_OOL"), tone: "var(--crimson)" },
      { key: "KILL_HARD", label: humanizeLabel("KILL_HARD"), tone: "var(--crimson)" }
    ];

    const tierBarsHtml = tierOrder
      .map((t) => {
        const cnt = tierCounts.get(t.key) || 0;
        if (cnt === 0 && ["LOCK_READY", "SPEC_CONFIRMED", "VALIDATING"].includes(t.key)) return "";
        const pct = Math.round((cnt / total) * 100);
        return `<div class="dist-bar-row">
          <div class="dist-bar-head"><span>${escapeHtml(t.label)}</span><span>${cnt} (${pct}%)</span></div>
          <div class="dist-bar-track"><div class="dist-bar-fill" style="width:${pct}%;background:${t.tone}"></div></div>
        </div>`;
      })
      .join("");

    const evBarsHtml = ["L4", "L3", "L2", "L1", "L0"]
      .map((code) => {
        const cnt = evCounts[code] || 0;
        const pct = Math.round((cnt / total) * 100);
        const col = code === "L4" || code === "L3" ? "var(--emerald)" : code === "L2" || code === "L1" ? "var(--cyan)" : "var(--amber)";
        return `<div class="dist-bar-row">
          <div class="dist-bar-head"><span>${code} TIER</span><span>${cnt} (${pct}%)</span></div>
          <div class="dist-bar-track"><div class="dist-bar-fill" style="width:${pct}%;background:${col}"></div></div>
        </div>`;
      })
      .join("");

    const warnSummaryHtml = Array.from(warnCodeCounts.entries())
      .map(([wc, cnt]) => `<span class="mono-tag tag-amber">${escapeHtml(humanizeLabel(wc))}: ${cnt}</span>`)
      .join("");

    bodyEl.innerHTML = `
      <div class="calib-grid">
        <div class="calib-card">
          <div class="subhead mono">Verdict Tier Distribution</div>
          <div class="dist-bar-list">${tierBarsHtml}</div>
        </div>
        <div class="calib-card">
          <div class="subhead mono">Evidence Funnel (L0–L4) &amp; Coherence</div>
          <div class="dist-bar-list">${evBarsHtml}</div>
          <div class="insp-cons-box mono mt-8">
            <div>Error-Free Coherence: <strong style="color:${cleanErrorCount === total ? "var(--emerald)" : "var(--amber)"}">${cleanErrorCount}/${total}</strong></div>
            <div>Zero-Warning Ideas: <strong>${cleanAllCount}/${total}</strong></div>
            <div>Heuristic Raw Parity: <strong>${heurParityCount}/${total}</strong></div>
          </div>
          ${warnSummaryHtml ? `<div class="chip-grid">${warnSummaryHtml}</div>` : `<span class="mono-tag tag-emerald">0 Coherence Errors Across Portfolio</span>`}
        </div>
        <div class="calib-card">
          <div class="subhead mono">Track Score Parity (Quiet Low-Tech vs HW/SW)</div>
          <div class="insp-cons-box mono">
            <div>Portfolio Mean / Med: <strong>${stAll.mean} / ${stAll.median}</strong></div>
            <div>Elite (&gt;85 pts): <strong>${eliteCnt}/${total} (${elitePct}%)</strong></div>
          </div>
          <div class="dist-bar-list">
            <div class="dist-bar-row">
              <div class="dist-bar-head"><span>Quiet Low-Tech (n=${stQlt.count})</span><span>Mean ${stQlt.mean} · Med ${stQlt.median}</span></div>
              <div class="dist-bar-track"><div class="dist-bar-fill" style="width:${Math.min(100, stQlt.mean)}%;background:var(--emerald)"></div></div>
            </div>
            <div class="dist-bar-row">
              <div class="dist-bar-head"><span>Hybrid Appliance (n=${stHyb.count})</span><span>Mean ${stHyb.mean} · Med ${stHyb.median}</span></div>
              <div class="dist-bar-track"><div class="dist-bar-fill" style="width:${Math.min(100, stHyb.mean)}%;background:var(--cyan)"></div></div>
            </div>
            <div class="dist-bar-row">
              <div class="dist-bar-head"><span>All HW/SW Tracks (n=${stHwsw.count})</span><span>Mean ${stHwsw.mean} · Med ${stHwsw.median}</span></div>
              <div class="dist-bar-track"><div class="dist-bar-fill" style="width:${Math.min(100, stHwsw.mean)}%;background:var(--cyan)"></div></div>
            </div>
            <div class="dist-bar-row">
              <div class="dist-bar-head"><span>Core Mechatronics (n=${stMech.count})</span><span>Mean ${stMech.mean} · Med ${stMech.median}</span></div>
              <div class="dist-bar-track"><div class="dist-bar-fill" style="width:${Math.min(100, stMech.mean)}%;background:var(--amber)"></div></div>
            </div>
          </div>
          <div class="micro-meta">QLT vs Hybrid Appliance Delta: <strong style="color:${Math.abs(parityDiff) <= 4 ? "var(--emerald)" : "var(--amber)"}">${parityDiff >= 0 ? "+" : ""}${parityDiff} pts</strong></div>
        </div>
      </div>
    `;
    const calSumPill = document.getElementById("telemetryCalibSummaryPill");
    if (calSumPill) calSumPill.textContent = `${total} Ideas · ${total - cleanErrorCount} Errors`;
  }

  function renderAssumptionStressTester() {
    const host = document.getElementById("stressResultsHost");
    if (!host) return;
    const lens = document.getElementById("stressWeightLens")?.value || "current";
    const relaxK1 = Boolean(document.getElementById("stressRelaxK1")?.checked);
    const relaxK2 = Boolean(document.getElementById("stressRelaxK2")?.checked);
    const relaxK3 = Boolean(document.getElementById("stressRelaxK3")?.checked);
    const relaxK5 = Boolean(document.getElementById("stressRelaxK5")?.checked);
    const relaxProfile = Boolean(document.getElementById("stressRelaxProfile")?.checked);

    const evaluated = getEvaluatedCandidates();
    const rubricKeys = (Engine.RUBRIC || []).map((r) => ({ key: r.key, max: r.max || 10 }));

    const scoreWithLens = (c, baseRaw) => {
      if (lens === "current" || !rubricKeys.length) return baseRaw;
      const sc = c.scores || {};
      let num = 0;
      let den = 0;
      for (const r of rubricKeys) {
        const ratio = Math.max(0, Math.min(1, (Number(sc[r.key]) || 0) / r.max));
        let w = 1;
        if (lens === "equal") w = 1;
        else if (lens === "moat") w = (r.key === "softwareAiMoat" || r.key === "blackBoxPurity") ? 2.5 : 1;
        else if (lens === "cash") w = (r.key === "speedToCash" || r.key === "unitEcon" || r.key === "gate0SpeedCost") ? 2.2 : 1;
        num += ratio * w;
        den += w;
      }
      return den > 0 ? Math.round((num / den) * 100) : baseRaw;
    };

    // Baseline in-limits rank
    const baseInLimits = evaluated
      .filter((x) => x.eval.limitStatus !== "OUT_OF_LIMITS")
      .sort((a, b) => b.eval.rawScore - a.eval.rawScore);
    const baseRankMap = new Map(baseInLimits.map((x, idx) => [x.candidate.id, idx + 1]));

    // Stressed in-limits set
    const stressedRows = [];
    const unlockedGems = [];
    for (const x of evaluated) {
      const c = x.candidate;
      const ko = c.knockouts || {};
      const k1Ok = relaxK1 || ko.k1 !== false;
      const k2Ok = relaxK2 || ko.k2 !== false;
      const k3Ok = relaxK3 || ko.k3 !== false;
      const k4Ok = ko.k4 !== false;
      const k5Ok = relaxK5 || ko.k5 !== false;
      const profOk = relaxProfile || !x.eval.profileMismatches?.length;
      const hardCapVal = getEffectiveCapitalCeiling();
      const capOk = relaxK2 || (Number(c.econ?.capex || 0) <= hardCapVal);
      const passesNow = k1Ok && k2Ok && k3Ok && k4Ok && k5Ok && profOk && capOk;
      const altScore = scoreWithLens(c, x.eval.rawScore);
      if (passesNow) {
        stressedRows.push({ c, ev: x.eval, altScore, wasOut: x.eval.limitStatus === "OUT_OF_LIMITS" });
        if (x.eval.limitStatus === "OUT_OF_LIMITS") {
          unlockedGems.push({ c, ev: x.eval, altScore });
        }
      }
    }

    stressedRows.sort((a, b) => b.altScore - a.altScore);
    const risers = [];
    const fallers = [];
    stressedRows.forEach((row, idx) => {
      const newRank = idx + 1;
      const oldRank = baseRankMap.get(row.c.id);
      if (oldRank) {
        const delta = oldRank - newRank;
        if (delta >= 20 && newRank <= 60) risers.push({ ...row, oldRank, newRank, delta });
        if (oldRank <= 25 && delta <= -10) fallers.push({ ...row, oldRank, newRank, delta });
      }
    });
    risers.sort((a, b) => b.delta - a.delta);
    fallers.sort((a, b) => a.delta - b.delta);
    unlockedGems.sort((a, b) => b.altScore - a.altScore);

    // Epistemic reality check across corpus (L0-L4 + data_provenance counts)
    const l0Count = evaluated.filter((x) => (x.eval.evidence?.level ?? 0) === 0).length;
    const l1Count = evaluated.filter((x) => (x.eval.evidence?.level ?? 0) === 1).length;
    const l2PlusCount = evaluated.filter((x) => (x.eval.evidence?.level ?? 0) >= 2).length;
    const provCounts = { ai_ballpark: 0, url_scraped: 0, vendor_quote: 0, buyer_confirmed: 0 };
    for (const x of evaluated) {
      const pk = typeof Engine.normalizeDataProvenance === "function"
        ? Engine.normalizeDataProvenance(x.candidate.dataProvenance, "ai_ballpark")
        : (x.candidate.dataProvenance || "ai_ballpark");
      if (pk in provCounts) provCounts[pk] += 1;
      else provCounts.ai_ballpark += 1;
    }

    const renderList = (items, fmtRight, emptyMsg) => {
      if (!items.length) return `<div class="mono-dim">${escapeHtml(emptyMsg)}</div>`;
      return `<ul class="stress-item-list">` +
        items.slice(0, 6).map((it) => `<li><a href="#/ideas/${encodeURIComponent(it.c.id)}" title="${escapeHtml(it.c.name)}">${escapeHtml(it.c.name)}</a>${fmtRight(it)}</li>`).join("") +
        `</ul>`;
    };

    host.innerHTML = `
      <div class="stress-card">
        <div class="stress-card-title mono">Unlocked by Relaxing Rules (${unlockedGems.length} Ideas)</div>
        ${renderList(
          unlockedGems,
          (it) => `<span class="delta-up mono">${it.altScore} pts</span>`,
          "Tick any Relax K1–K5 / Profile box above to see what your constraints are hiding."
        )}
      </div>
      <div class="stress-card">
        <div class="stress-card-title mono">Rank-Shift Under "${escapeHtml(humanizeLabel(lens))}" Lens</div>
        ${renderList(
          risers.length ? risers : fallers,
          (it) => it.delta >= 0
            ? `<span class="delta-up mono">+${it.delta} (#${it.newRank})</span>`
            : `<span class="delta-down mono">${it.delta} (#${it.newRank})</span>`,
          "Switch Weighting (e.g. Equal Weights or Rust Moat 2×) to expose fragile Top-25 winners."
        )}
      </div>
      <div class="stress-card">
        <div class="stress-card-title mono">Epistemic Reality Check (All ${evaluated.length} Ideas)</div>
        <ul class="stress-item-list">
          <li><span>AI Ballpark Estimate (±35%)</span><span class="mono" style="color:var(--amber)">${provCounts.ai_ballpark}</span></li>
          <li><span>URL Scraped Desk Research</span><span class="mono" style="color:var(--cyan)">${provCounts.url_scraped}</span></li>
          <li><span>Vendor Quote Backed</span><span class="mono ${provCounts.vendor_quote > 0 ? "delta-up" : ""}">${provCounts.vendor_quote}</span></li>
          <li><span>Buyer Confirmed</span><span class="mono ${provCounts.buyer_confirmed > 0 ? "delta-up" : "delta-down"}">${provCounts.buyer_confirmed}</span></li>
          <li><span>Evidence Tiers (L0 / L1 / L2+)</span><span class="mono">${l0Count} / ${l1Count} / <span class="${l2PlusCount > 0 ? "delta-up" : "delta-down"}">${l2PlusCount}</span></span></li>
          <li><span>Fragile Top-25 Fallers (this lens)</span><span class="mono delta-down">${fallers.length}</span></li>
        </ul>
      </div>
    `;
  }

  function renderBeliefUpdatesLog() {
    const body = document.getElementById("beliefUpdatesBody");
    const countPill = document.getElementById("beliefLogCountPill");
    if (!body) return;
    const beliefs = Array.isArray(state.beliefUpdates) ? state.beliefUpdates : [];
    if (countPill) countPill.textContent = `${beliefs.length} Logged`;

    if (!beliefs.length) {
      body.innerHTML = `<div class="mono-dim">No field surprises or belief updates logged yet. Click <strong>+ Log Belief</strong> on Overview, Tasks, or here whenever a real buyer call or vendor quote contradicts your model.</div>`;
      return;
    }

    const candMap = new Map((state.candidates || []).map((c) => [c.id, c]));
    const badgeInfo = (st) => {
      if (st === "buyer_call") return { label: "Buyer Call", cls: "tag-emerald" };
      if (st === "vendor_quote" || st === "vendor_rfq") return { label: "Vendor Quote", cls: "tag-cyan" };
      return { label: "Field Surprise", cls: "tag-amber" };
    };

    body.innerHTML = `<div class="belief-log-list">${beliefs
      .map((b) => {
        const bi = badgeInfo(b.sourceType);
        const linked = b.linkedIdeaId ? candMap.get(b.linkedIdeaId) : null;
        return `
          <article class="belief-log-item">
            <div class="belief-log-item-head">
              <div class="chip-grid">
                <span class="mono-dim">${escapeHtml(b.date || "")}</span>
                <span class="mono-tag ${bi.cls}">${bi.label}</span>
                ${
                  b.linkedIdeaId
                    ? `<a class="mono-tag tag-cyan" href="#/ideas/${encodeURIComponent(b.linkedIdeaId)}" title="${escapeHtml(linked?.name || b.linkedIdeaId)}">${escapeHtml(linked ? linked.name.split("·")[0].trim().slice(0, 32) : b.linkedIdeaId)}</a>`
                    : ""
                }
              </div>
              <button type="button" class="btn btn-sm btn-ghost mono" data-delete-belief="${escapeHtml(b.id)}" title="Remove belief update" aria-label="Remove belief update">${ico("x", 12) || "×"}</button>
            </div>
            <div class="belief-log-obs">${escapeHtml(b.rawObservation || "")}</div>
            ${
              b.challengedAssumption || b.ruleChangeProposed
                ? `<div class="belief-log-meta">
                    ${b.challengedAssumption ? `<div><strong class="mono">CHALLENGED:</strong> ${escapeHtml(b.challengedAssumption)}</div>` : ""}
                    ${b.ruleChangeProposed ? `<div><strong class="mono">RULE CHANGE:</strong> ${escapeHtml(b.ruleChangeProposed)}</div>` : ""}
                  </div>`
                : ""
            }
          </article>`;
      })
      .join("")}</div>`;

    body.querySelectorAll("[data-delete-belief]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const bid = btn.dataset.deleteBelief;
        if (!bid) return;
        if (storageMode === "local-disk") {
          try {
            const res = await fetch(`/api/belief-updates/${encodeURIComponent(bid)}`, { method: "DELETE" });
            if (res.ok) {
              state.beliefUpdates = (state.beliefUpdates || []).filter((x) => x.id !== bid);
              if (CacheStore) CacheStore.set("state_snapshot", state, { source: "mutation" }).catch(() => {});
              renderBeliefUpdatesLog();
              setSyncPill("ok", `Belief Removed · ${timeHHMMSS()}`);
              return;
            }
          } catch (_) {}
        }
        mutateState(() => {
          state.beliefUpdates = (state.beliefUpdates || []).filter((x) => x.id !== bid);
        });
        renderBeliefUpdatesLog();
      });
    });
  }

  function openBeliefUpdateModal(defaultIdeaId = "") {
    const form = document.getElementById("beliefUpdateForm");
    const sel = document.getElementById("beliefLinkedIdea");
    const dateInput = document.getElementById("beliefDate");
    if (!form || !sel) return;
    form.reset();
    if (dateInput) dateInput.value = new Date().toISOString().slice(0, 10);

    const cands = state.candidates || [];
    const prioritized = [
      ...cands.filter((c) => c.id === defaultIdeaId || c.reviewStatus === "shortlisted"),
      ...cands.filter((c) => c.id !== defaultIdeaId && c.reviewStatus !== "shortlisted")
    ];
    const seen = new Set();
    const capped = [];
    for (const c of prioritized) {
      if (seen.has(c.id)) continue;
      seen.add(c.id);
      capped.push(c);
      if (capped.length >= 250) break;
    }
    sel.innerHTML =
      `<option value="">None / General Portfolio Rule</option>` +
      capped.map((c) => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name.slice(0, 72))}</option>`).join("");
    if (defaultIdeaId) sel.value = defaultIdeaId;
    document.getElementById("beliefUpdateDialog")?.showModal();
  }

  function renderTelemetry() {
    syncScaledTrancheUi();
    populateSimulatorPresets();
    renderEconomicsOutput();
    renderCorpusCalibration();
    renderAssumptionStressTester();
    renderBeliefUpdatesLog();

    const budget = Engine.computeBudgetHealth(state);
    document.getElementById("ledgerBalancePill").textContent = formatCurrency(budget.netBusinessBalance);
    document.getElementById("budgetList").innerHTML = budget.tranches
      .map((t) => {
        const pctUsed = t.cap > 0 ? Math.min(100, Math.round((t.spent / t.cap) * 100)) : 0;
        const fillCol = t.overBudget ? "var(--crimson)" : t.ringFenced ? "var(--emerald)" : "var(--cyan)";
        return `
        <div class="budget-item">
          <div class="budget-head mono">
            <span>${escapeHtml(t.label)}</span>
            <span>${formatCurrency(t.spent)} / ${formatCurrency(t.cap)}</span>
          </div>
          <div class="hairline-track" aria-hidden="true">
            <div class="hairline-fill" style="width:${pctUsed}%;background:${fillCol}"></div>
          </div>
        </div>`;
      })
      .join("");

    document.getElementById("ledgerTableBody").innerHTML = state.ledger
      .map(
        (tx) => `
      <tr>
        <td data-label="DATE" class="mono">${escapeHtml(tx.date)}</td>
        <td data-label="GATE"><span class="mono-tag">${escapeHtml(tx.gate.toUpperCase())}</span></td>
        <td data-label="ITEM">${escapeHtml(tx.item)}</td>
        <td data-label="INFLOW" class="mono" style="color:var(--emerald)">${tx.inflow ? formatCurrency(tx.inflow) : "—"}</td>
        <td data-label="OUTFLOW" class="mono" style="color:var(--crimson)">${tx.outflow ? formatCurrency(tx.outflow) : "—"}</td>
        <td data-label="ACT">${tx.id !== "tx-init" ? `<button class="btn btn-sm btn-row-danger mono" type="button" data-tx-del="${escapeHtml(tx.id)}" title="Click twice to delete" aria-label="Delete ledger entry">${ico("x", 12) || "×"}</button>` : `<span class="mono-dim">INIT</span>`}</td>
      </tr>`
      )
      .join("");

    document.querySelectorAll("[data-tx-del]").forEach((btn) => {
      btn.addEventListener("click", () => {
        armOrConfirmDelete(btn, () => {
          mutateState(() => {
            state.ledger = state.ledger.filter((x) => x.id !== btn.dataset.txDel);
          });
        }, "Confirm?");
      });
    });

    // Calibrator & Reference
    const prof = state.profile || {};
    document.getElementById("profSalesMotion").value = prof.salesMotion || "";
    document.getElementById("profDomainScope").value = prof.domainScope || "";
    document.getElementById("profCashBridge").value = prof.cashBridge || "";
    document.getElementById("profHandsOn").value = prof.handsOnStyle || "";

    document.getElementById("knockoutsGrid").innerHTML = Engine.KNOCKOUTS.map(
      (k) => `
      <div class="gate-card">
        <div class="gate-num">${escapeHtml(k.short)}</div>
        <div class="gate-title">${escapeHtml(k.title)}</div>
        <div class="gate-pass"><strong>PASS:</strong> ${escapeHtml(k.pass)}</div>
        <div class="gate-kill"><strong>KILL:</strong> ${escapeHtml(k.kill)}</div>
      </div>`
    ).join("");

    document.getElementById("rubricGrid").innerHTML = Engine.RUBRIC.map(
      (r) => `
      <div class="rubric-item">
        <div class="mono-dim">${escapeHtml(r.group)}</div>
        <strong>${escapeHtml(r.label)}</strong>
        <div class="mono-dim">MAX: ${r.max} PTS</div>
      </div>`
    ).join("");

    document.getElementById("safeguardList").innerHTML = state.safeguards
      .map(
        (s) => `
      <div class="safeguard-card">
        <h3>${escapeHtml(s.title)}</h3>
        <p>${escapeHtml(s.body)}</p>
        <div class="safeguard-trigger">${escapeHtml(s.trigger)}</div>
      </div>`
      )
      .join("");

    // Adversarial Coherence Audit (v3.4)
    const auditItems = state.coherenceAudit || [];
    const resolvedCnt = auditItems.filter((a) => a.status === "RESOLVED").length;
    const summaryPill = document.getElementById("coherenceSummaryPill");
    if (summaryPill) {
      summaryPill.textContent = `${resolvedCnt} / ${auditItems.length} Resolved`;
      summaryPill.className = "mono-pill " + (resolvedCnt === auditItems.length && auditItems.length > 0 ? "tag-emerald" : "tag-amber");
    }
    const auditDrawerPill = document.getElementById("telemetryAuditSummaryPill");
    if (auditDrawerPill) {
      auditDrawerPill.textContent = `${resolvedCnt} / ${auditItems.length} Tensions Resolved`;
    }
    const auditEl = document.getElementById("coherenceAuditList");
    if (auditEl) {
      auditEl.innerHTML = auditItems
        .map((item) => {
          const stTone = item.status === "RESOLVED" ? "tag-emerald" : item.status === "CONFRONTED" ? "tag-cyan" : "tag-amber";
          return `
          <div class="audit-card">
            <div class="audit-top">
              <span class="audit-title">${escapeHtml(item.title)}</span>
              <div class="audit-actions">
                <button type="button" class="mono-tag ${stTone}" style="cursor:pointer" data-audit-cycle="${escapeHtml(item.id)}" title="Click to toggle OPEN -> CONFRONTED -> RESOLVED">${escapeHtml(humanizeLabel(item.status))} ↻</button>
                <button type="button" class="btn btn-sm btn-ghost mono" data-audit-note="${escapeHtml(item.id)}">Note</button>
              </div>
            </div>
            <div class="audit-desc">${escapeHtml(item.tension)}</div>
            <div class="micro-meta"><strong>Proof:</strong> ${escapeHtml(item.requiredProof)}</div>
            ${item.resolutionNote ? `<div class="mono-tag tag-cyan" style="white-space:normal;text-align:left">Log: ${escapeHtml(item.resolutionNote)}</div>` : ""}
          </div>`;
        })
        .join("");
      auditEl.querySelectorAll("[data-audit-cycle]").forEach((btn) => {
        btn.addEventListener("click", () => {
          mutateState(() => {
            const target = (state.coherenceAudit || []).find((a) => a.id === btn.dataset.auditCycle);
            if (!target) return;
            const seq = ["OPEN", "CONFRONTED", "RESOLVED"];
            target.status = seq[(seq.indexOf(target.status) + 1) % seq.length];
          });
        });
      });
      auditEl.querySelectorAll("[data-audit-note]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const target = (state.coherenceAudit || []).find((a) => a.id === btn.dataset.auditNote);
          if (!target) return;
          document.getElementById("coherenceEditId").value = target.id;
          document.getElementById("coherenceEditStatus").value = target.status || "OPEN";
          document.getElementById("coherenceEditNote").value = target.resolutionNote || "";
          document.getElementById("coherenceNoteDialog").showModal();
        });
      });
    }

    // Weekly Founder Retrospection Log (v3.4)
    const retros = state.weeklyRetros || [];
    const retroEl = document.getElementById("weeklyRetrosList");
    if (retroEl) {
      retroEl.innerHTML = retros.length
        ? retros
            .map((r) => {
              const drift = Number(r.buildHrs) > Math.max(2, Number(r.convos) * 4);
              return `
              <div class="retro-card">
                <div class="retro-top">
                  <strong class="mono">${escapeHtml(r.weekEnding)}</strong>
                  <div class="audit-actions">
                    <span class="mono-tag tag-cyan">${r.convos} CONVOS · ${r.buildHrs}H BUILD</span>
                    ${drift ? `<span class="mono-tag tag-crimson">Freeze Harness</span>` : `<span class="mono-tag tag-emerald">Disciplined</span>`}
                    <button type="button" class="btn btn-sm btn-row-danger mono" data-retro-del="${escapeHtml(r.id)}" title="Click twice to delete" aria-label="Delete weekly retro">${ico("x", 12) || "×"}</button>
                  </div>
                </div>
                <div class="audit-desc"><strong>Excuse:</strong> ${escapeHtml(r.excuse)}</div>
                <div class="micro-meta"><strong>Next 7d:</strong> ${escapeHtml(r.nextAction)}</div>
              </div>`;
            })
            .join("")
        : `<p class="mono-dim">No weekly retros logged yet — run a 15-min check every Sunday using + Log Weekly Retro to stay grounded with real buyers.</p>`;
      retroEl.querySelectorAll("[data-retro-del]").forEach((btn) => {
        btn.addEventListener("click", () => {
          armOrConfirmDelete(btn, () => {
            mutateState(() => {
              state.weeklyRetros = (state.weeklyRetros || []).filter((r) => r.id !== btn.dataset.retroDel);
            });
          }, "Confirm?");
        });
      });
    }
  }

  // ---------- MODALS ----------
  function openCandidateModal(editId) {
    const dlg = document.getElementById("candidateDialog");
    const form = document.getElementById("candidateForm");
    form.reset();

    const existing = editId ? state.candidates.find((c) => c.id === editId) : null;
    document.getElementById("candidateDialogTitle").textContent = existing ? "Edit Idea · Kill Tree" : "New Idea · Kill Tree";
    document.getElementById("candId").value = existing ? existing.id : "";
    document.getElementById("candName").value = existing ? existing.name : "";
    document.getElementById("candTrack").value = existing ? existing.track : "Hybrid Appliance";
    document.getElementById("candTimeToCash").value = existing ? existing.timeToCash : "30–60 days";
    document.getElementById("candBuyer").value = existing ? existing.buyer : "";
    document.getElementById("candWhat").value = existing ? existing.whatItIs : "";
    document.getElementById("candProblem").value = existing?.dossier?.problemSolved || "";
    document.getElementById("candSra").value = existing ? existing.sra : "";
    document.getElementById("candCompetitors").value = existing ? existing.competitors : "";
    document.getElementById("candBlackbox").value = existing ? existing.blackbox : "";
    document.getElementById("candMoat").value = existing ? existing.moat : "";
    document.getElementById("candRisk").value = existing ? existing.riskCatch : "";
    const outCapEl = document.getElementById("candOutputCapability");
    const outDomEl = document.getElementById("candOutputDomain");
    const outCostEl = document.getElementById("candOutputUnitCost");
    if (outCapEl) outCapEl.value = existing?.outputCapability || "";
    if (outDomEl) outDomEl.value = existing?.outputDomain || "";
    if (outCostEl) outCostEl.value = (existing?.outputUnitCost !== null && existing?.outputUnitCost !== undefined) ? String(toDisplayMoney(existing.outputUnitCost)) : "";

    document.getElementById("flagColdFactory").checked = Boolean(existing?.flags?.requiresColdFactory);
    document.getElementById("flagCustomAnalog").checked = Boolean(existing?.flags?.requiresCustomAnalog);
    document.getElementById("flagCustomMech").checked = Boolean(existing?.flags?.requiresCustomMechChem);
    document.getElementById("flagMobPolitical").checked = Boolean(existing?.flags?.requiresMobOrPoliticalExposure);
    document.getElementById("flagHybridApp").checked = existing ? Boolean(existing.flags?.isHybridSoftwareAppliance) : true;
    document.getElementById("flagQuietLowTech").checked = Boolean(existing?.flags?.isQuietLowTech);
    document.getElementById("flagDeskVerified").checked = Boolean(existing?.deskPriceVerified);

    document.getElementById("candKnockoutToggles").innerHTML = Engine.KNOCKOUTS.map((k) => {
      const checked = existing ? Boolean(existing.knockouts?.[k.id]) : true;
      return `<label class="toggle-pill"><input type="checkbox" name="ko_${k.id}" ${checked ? "checked" : ""} /><span>${escapeHtml(k.short)}</span></label>`;
    }).join("");

    document.getElementById("candRubricInputs").innerHTML = Engine.RUBRIC.map((r) => {
      const val = existing?.scores?.[r.key] ?? Math.round(r.max * 0.7);
      return `<label class="rubric-input-box"><span>${escapeHtml(r.label)} (0–${r.max})</span><input type="number" name="sc_${r.key}" min="0" max="${r.max}" value="${val}" required /></label>`;
    }).join("");

    dlg.showModal();
  }


  function openExperimentModal(editId, prefillCandidateId) {
    const dlg = document.getElementById("experimentDialog");
    const form = document.getElementById("experimentForm");
    form.reset();

    const sel = document.getElementById("expCandidateId");
    const existing = editId ? state.experiments.find((e) => e.id === editId) : null;
    const targetCid = existing ? existing.candidateId : prefillCandidateId || state.candidates[0]?.id || "";
    const expOpts = buildCompactCandidateOptions(targetCid, 250);
    sel.innerHTML = expOpts.map((c) => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name)}</option>`).join("");

    document.getElementById("experimentDialogTitle").textContent = existing ? "Update 72h Kill-Test" : "New 72h Kill-Test";
    document.getElementById("expId").value = existing ? existing.id : "";
    sel.value = targetCid;
    document.getElementById("expStatus").value = existing ? existing.status : "Queued";
    document.getElementById("expTitle").value = existing ? existing.title : "";
    const linked = state.candidates.find((c) => c.id === sel.value);
    document.getElementById("expSra").value = existing ? existing.sra : linked?.sra || "";
    document.getElementById("expPlan").value = existing ? existing.testPlan : "";
    document.getElementById("expTimeCap").value = existing ? existing.timeCapHrs : 4;
    document.getElementById("expCashCap").value = existing ? String(toDisplayMoney(existing.cashCap)) : "0";
    document.getElementById("expDeadline").value = existing ? existing.deadline : todayISO();
    document.getElementById("expPass").value = existing ? existing.passCriteria : "";
    document.getElementById("expKill").value = existing ? existing.killCriteria : "";
    document.getElementById("expOutcome").value = existing ? existing.outcomeNotes : "";
    dlg.showModal();
  }


  function openBuyerModal(editId) {
    const dlg = document.getElementById("buyerDialog");
    const form = document.getElementById("buyerForm");
    form.reset();

    const candSel = document.getElementById("buyerCandidateId");
    const existing = editId ? state.buyers.find((b) => b.id === editId) : null;
    const targetBuyerCid = existing ? existing.candidateId : state.candidates[0]?.id || "";
    const buyerOpts = buildCompactCandidateOptions(targetBuyerCid, 250);
    candSel.innerHTML = buyerOpts.map((c) => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name)}</option>`).join("");

    const stSel = document.getElementById("buyerStatus");
    stSel.innerHTML = Engine.BUYER_STAGES.map((s) => `<option value="${escapeHtml(s)}">${escapeHtml(s)}</option>`).join("");

    document.getElementById("buyerDialogTitle").textContent = existing ? `Log Evidence · ${existing.company}` : "Add Target Buyer";
    document.getElementById("buyerId").value = existing ? existing.id : "";
    document.getElementById("buyerCompany").value = existing ? existing.company : "";
    candSel.value = targetBuyerCid;
    document.getElementById("buyerLocation").value = existing ? (existing.location || "") : "";
    document.getElementById("buyerChannel").value = existing ? (existing.channel || "") : "";
    stSel.value = existing ? existing.status : "Not Sent";
    document.getElementById("buyerUrl").value = existing ? existing.url : "";
    document.getElementById("buyerBudget").value = existing ? String(toDisplayMoney(existing.budgetSignal)) : "0";
    document.getElementById("buyerWhyFit").value = existing ? existing.whyFit : "";
    document.getElementById("buyerPainQuote").value = existing ? existing.painQuote : "";
    const mt = existing?.momTest || {};
    document.getElementById("mtPastBehavior").checked = Boolean(mt.pastBehavior);
    document.getElementById("mtSpendConfirmed").checked = Boolean(mt.spendConfirmed);
    document.getElementById("mtConcreteCommit").checked = Boolean(mt.concreteCommitment);
    document.getElementById("buyerNotes").value = existing ? existing.notes : "";
    dlg.showModal();
  }


  // ---------- MARKDOWN SNAPSHOT ----------
  function buildMarkdownSnapshot() {
    const evaluated = getEvaluatedCandidates().sort((a, b) => b.eval.effectiveReadiness - a.eval.effectiveReadiness || b.eval.rawScore - a.eval.rawScore);
    const focus = Engine.computeFocusMetrics(state);
    const budget = Engine.computeBudgetHealth(state);
    const lines = [
      "# AIBO // PARTNER #1 — Snapshot Report",
      "",
      `- **Generated:** ${new Date().toISOString()}`,
      `- **Feasibility Focus:** ${focus.feasibilityRatioPct}% (${focus.contacted} contacted, ${focus.confirmedSignals} confirmed, ${focus.knowledgeHrs}h study)`,
      `- **Business Cash Remaining:** ${formatCurrency(budget.netBusinessBalance)} (Hard Cap ${formatCurrency(budget.hardCap)})`,
      "",
      "## Ranked Candidates",
      "",
      "| Candidate | Track | Raw | Evidence | Readiness | Verdict |",
      "| :--- | :--- | ---: | :--- | ---: | :--- |"
    ];
    for (const { candidate: c, eval: ev } of evaluated) {
      lines.push(`| ${c.name} | ${c.track} | ${ev.rawScore}/100 | ${ev.evidence.code} | ${ev.effectiveReadiness}% | ${ev.verdict.label} |`);
    }
    return lines.join("\n") + "\n";
  }

  function downloadFile(filename, content, mime) {
    const blob = new Blob([content], { type: mime });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  // ---------- EVENT BINDINGS ----------
  function bindGlobalEvents() {
    // Task filters
    document.getElementById("taskFilterPills").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-task-filter]");
      if (!btn) return;
      taskFilter = btn.dataset.taskFilter;
      document.querySelectorAll("#taskFilterPills [data-task-filter]").forEach((b) => {
        b.classList.toggle("active", b.dataset.taskFilter === taskFilter);
      });
      renderTasks();
    });
    document.getElementById("taskCandFilter").addEventListener("change", (e) => {
      taskCandFilter = e.target.value;
      renderTasks();
    });
    document.getElementById("taskShowGraveyardToggle")?.addEventListener("change", (e) => {
      taskShowGraveyard = Boolean(e.target.checked);
      renderTasks();
    });
    document.getElementById("addExperimentBtn").addEventListener("click", () => openExperimentModal(null, null));
    document.getElementById("addBuyerBtn").addEventListener("click", () => openBuyerModal(null));

    // Findings filters (delegated across #candFilterPills + #atlasFilterDrawer track pills)
    document.getElementById("tab-ideas")?.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-filter]");
      if (!btn) return;
      candFilter = btn.dataset.filter;
      document.querySelectorAll("#tab-ideas [data-filter]").forEach((b) => {
        b.classList.toggle("active", b.dataset.filter === candFilter);
      });
      renderFindings();
    });
    document.getElementById("candSortSelect").addEventListener("change", (e) => {
      candSort = e.target.value;
      renderFindings();
    });

    document.getElementById("atlasFilterDrawerToggle")?.addEventListener("click", () => {
      const drawer = document.getElementById("atlasFilterDrawer");
      const btn = document.getElementById("atlasFilterDrawerToggle");
      if (!drawer || !btn) return;
      const collapsed = drawer.classList.toggle("collapsed");
      btn.setAttribute("aria-expanded", collapsed ? "false" : "true");
    });

    document.getElementById("openDuplicatesModalBtn")?.addEventListener("click", () => {
      openNearDuplicatesModal();
    });
    document.getElementById("headerGemmaBtn")?.addEventListener("click", () => openGemmaCorrelationModal());
    document.getElementById("runGemmaCorrelateDrawerBtn")?.addEventListener("click", () => openGemmaCorrelationModal());
    document.getElementById("gemmaRefreshStatusBtn")?.addEventListener("click", () => refreshGemmaStatus());
    document.getElementById("gemmaMemoryProfileSelect")?.addEventListener("change", () => refreshGemmaStatus());
    document.getElementById("gemmaRunBtn")?.addEventListener("click", async () => {
      const btn = document.getElementById("gemmaRunBtn");
      const banner = document.getElementById("gemmaStatusBanner");
      const profileVal = document.getElementById("gemmaMemoryProfileSelect")?.value || "auto";
      const embedVal = document.getElementById("gemmaEmbedModelSelect")?.value || "";
      const llmVal = document.getElementById("gemmaLlmModelSelect")?.value || "";
      if (btn) { btn.disabled = true; btn.textContent = "RUNNING GEMMA…"; }
      if (banner) { banner.className = "gemma-status-bar warn mono"; banner.textContent = "EMBEDDING & CLUSTERING LOCALLY VIA OLLAMA…"; }
      try {
        const res = await fetch("/api/gemma/correlate", {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-Venture-Actor": "local_gemma" },
          body: JSON.stringify({
            memoryProfile: profileVal,
            embedModel: embedVal || null,
            llmModel: llmVal || null,
            wedges: Number(document.getElementById("gemmaTargetWedges")?.value || 8),
            corrThreshold: Number(document.getElementById("gemmaCorrThreshold")?.value || 0.72),
            dupThreshold: Number(document.getElementById("gemmaDupThreshold")?.value || 0.88),
            apply: false
          })
        });
        const data = await res.json();
        if (!res.ok || !data.ok) {
          if (banner) {
            const cmds = Array.isArray(data.setupCommands) ? ` · Run: ${data.setupCommands.join(" && ")}` : "";
            banner.textContent = `CORRELATION FAILED: ${data.error || "Unknown error"}${cmds}`;
          }
          return;
        }
        hygieneReport = data;
        hygieneIndex = buildHygieneIndex(data);
        updateHygieneBadgesDom();
        renderGemmaResults(data);
        refreshGemmaStatus();
        renderAll();
        setSyncPill("ok", `GEMMA CORRELATED · ${data.scope?.ideasProcessed ?? 0} IDEAS`);
      } catch (err) {
        if (banner) banner.textContent = `CORRELATION ERR: ${err.message}`;
      } finally {
        if (btn) { btn.disabled = false; btn.innerHTML = `${ico("sparkle", 13)} Run Correlation`; }
      }
    });
    document.getElementById("gemmaApplyNotesBtn")?.addEventListener("click", async () => {
      const btn = document.getElementById("gemmaApplyNotesBtn");
      const includeCorr = Boolean(document.getElementById("gemmaApplyCorrelationsToggle")?.checked);
      if (btn) { btn.disabled = true; btn.textContent = "APPLYING…"; }
      try {
        const res = await fetch("/api/hygiene/apply", {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-Venture-Actor": "local_gemma" },
          body: JSON.stringify({ applyDuplicates: true, applyCorrelations: includeCorr, dryRun: false })
        });
        const out = await res.json();
        if (out && out.ok) {
          await syncStateFromDisk({ forceRefresh: true });
          setSyncPill("ok", `APPLIED ${out.appliedNotesCount ?? 0} AUDIT NOTES`);
        }
      } finally {
        if (btn) { btn.disabled = false; btn.textContent = "APPLY AUDIT NOTES"; }
      }
    });
    document.getElementById("dupSearchInput")?.addEventListener("input", () => renderNearDuplicatesModal());
    document.getElementById("dupHighOnlyToggle")?.addEventListener("change", () => renderNearDuplicatesModal());
    document.getElementById("dupHideDismissedToggle")?.addEventListener("change", () => renderNearDuplicatesModal());

    document.getElementById("stressWeightLens")?.addEventListener("change", () => renderAssumptionStressTester());
    document.getElementById("stressConstraintToggles")?.addEventListener("change", () => renderAssumptionStressTester());

    document.getElementById("overviewLogBeliefBtn")?.addEventListener("click", () => openBeliefUpdateModal());
    document.getElementById("tasksLogBeliefBtn")?.addEventListener("click", () => openBeliefUpdateModal(taskCandFilter !== "all" ? taskCandFilter : ""));
    document.getElementById("telemetryLogBeliefBtn")?.addEventListener("click", (e) => {
      e.stopPropagation();
      e.preventDefault();
      openBeliefUpdateModal();
    });

    document.getElementById("beliefUpdateForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const form = e.target;
      if (!form.checkValidity()) {
        form.reportValidity();
        return;
      }
      const payload = {
        date: document.getElementById("beliefDate").value || new Date().toISOString().slice(0, 10),
        source_type: document.getElementById("beliefSourceType").value || "field_surprise",
        linked_idea_id: document.getElementById("beliefLinkedIdea").value || "",
        raw_observation: document.getElementById("beliefRawObs").value.trim(),
        challenged_assumption: document.getElementById("beliefChallenged").value.trim(),
        rule_change_proposed: document.getElementById("beliefRuleChange").value.trim()
      };
      if (!payload.raw_observation) return;

      if (storageMode === "local-disk") {
        try {
          const res = await fetch("/api/belief-updates", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload)
          });
          const out = await res.json();
          if (!res.ok || !out.ok) {
            setSyncPill("warn", `Belief Error · ${out.error || res.status}`);
            return;
          }
          state.beliefUpdates = [out.beliefUpdate, ...(state.beliefUpdates || [])];
          if (CacheStore) CacheStore.set("state_snapshot", state, { source: "mutation" }).catch(() => {});
          document.getElementById("beliefUpdateDialog").close();
          const det = document.getElementById("beliefUpdatesDetails");
          if (det) det.open = true;
          renderBeliefUpdatesLog();
          setSyncPill("ok", `Belief Logged · ${timeHHMMSS()}`);
          showVentureToast("Saved belief update.", "ok");
          return;
        } catch (err) {
          setSyncPill("warn", `Belief Network Error · ${err.message}`);
          showVentureToast(`Error saving belief: ${err.message}`, "error");
          return;
        }
      }

      const localRec = {
        id: "belief-" + Date.now(),
        date: payload.date,
        sourceType: payload.source_type,
        rawObservation: payload.raw_observation,
        challengedAssumption: payload.challenged_assumption,
        ruleChangeProposed: payload.rule_change_proposed,
        linkedIdeaId: payload.linked_idea_id,
        createdAt: new Date().toISOString()
      };
      mutateState(() => {
        state.beliefUpdates = [localRec, ...(state.beliefUpdates || [])];
      });
      document.getElementById("beliefUpdateDialog").close();
      const det = document.getElementById("beliefUpdatesDetails");
      if (det) det.open = true;
      renderBeliefUpdatesLog();
      setSyncPill("ok", `Belief Logged · ${timeHHMMSS()}`);
      showVentureToast("Saved belief update.", "ok");
    });

    document.getElementById("addCandidateBtn").addEventListener("click", () => openCandidateModal(null));
    document.getElementById("importIdeasBtn").addEventListener("click", () => {
      document.getElementById("importIdeasForm").reset();
      document.getElementById("importBatchResult").textContent = "";
      document.getElementById("importIdeasDialog").showModal();
    });

    document.getElementById("importBatchFileInput").addEventListener("change", (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        document.getElementById("importBatchTextarea").value = String(reader.result || "");
      };
      reader.readAsText(file);
      e.target.value = "";
    });

    document.getElementById("importIdeasForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const form = e.target;
      const resultEl = document.getElementById("importBatchResult");
      if (!form.checkValidity()) {
        form.reportValidity();
        return;
      }
      let parsed;
      try {
        parsed = JSON.parse(document.getElementById("importBatchTextarea").value.trim());
      } catch (err) {
        resultEl.textContent = "Invalid JSON: " + err.message;
        return;
      }
      const advanceCursor = Boolean(document.getElementById("importAdvanceCursor").checked);

      if (storageMode === "local-disk") {
        try {
          await persistNow();
          const res = await fetch("/api/candidates/ingest", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ payload: parsed, advanceCursor })
          });
          const out = await res.json();
          if (!res.ok || !out.ok) {
            resultEl.textContent = "Error: " + (out.error || "Ingest failed");
            return;
          }
          const stRes = await fetch("/api/state", { cache: "no-store" });
          const stJson = await stRes.json();
          if (stJson && stJson.exists && stJson.state) {
            state = mergeWithSeed(stJson.state);
          }
          await refreshResearchCursor();
          candFilter = "inbox";
          document.querySelectorAll("#tab-ideas [data-filter]").forEach((b) => {
            b.classList.toggle("active", b.dataset.filter === "inbox");
          });
          renderAll();
          resultEl.textContent = `Ingested ${out.addedCount} ideas (skipped ${out.skippedDuplicates?.length || 0} duplicates).`;
          return;
        } catch (err) {
          resultEl.textContent = "Error: " + err.message;
          return;
        }
      }

      // Browser cache fallback ingest
      const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.candidates) ? parsed.candidates : null;
      if (!list) {
        resultEl.textContent = "Error: JSON must have a 'candidates' array.";
        return;
      }
      const existingIds = new Set(state.candidates.map((c) => c.id));
      let addedCount = 0;
      let skipped = 0;
      mutateState(() => {
        for (const item of list) {
          if (!item || !item.name || !item.id) continue;
          if (existingIds.has(item.id)) {
            skipped += 1;
            continue;
          }
          existingIds.add(item.id);
          item.reviewStatus = item.reviewStatus || "inbox";
          state.candidates.unshift(item);
          addedCount += 1;
        }
      });
      resultEl.textContent = `Ingested ${addedCount} ideas to browser cache (skipped ${skipped}).`;
    });

    // Candidate submit
    document.getElementById("candidateForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const form = e.target;
      if (!form.checkValidity()) {
        form.reportValidity();
        return;
      }
      const id = document.getElementById("candId").value || "cand-" + Date.now();
      const existing = state.candidates.find((c) => c.id === id);
      const knockouts = {};
      Engine.KNOCKOUTS.forEach((k) => {
        knockouts[k.id] = Boolean(form.querySelector(`input[name="ko_${k.id}"]`).checked);
      });
      const scores = {};
      Engine.RUBRIC.forEach((r) => {
        scores[r.key] = Number(form.querySelector(`input[name="sc_${r.key}"]`).value) || 0;
      });
      const ued = activeMeta.founderConstraints?.unitEconDefaults || Engine.UNIT_ECON_DEFAULTS || {};
      const record = {
        id,
        name: document.getElementById("candName").value.trim(),
        ideaKind: existing?.ideaKind || "product",
        track: document.getElementById("candTrack").value,
        timeToCash: document.getElementById("candTimeToCash").value.trim(),
        buyer: document.getElementById("candBuyer").value.trim(),
        whatItIs: document.getElementById("candWhat").value.trim(),
        sra: document.getElementById("candSra").value.trim(),
        competitors: document.getElementById("candCompetitors").value.trim(),
        demandSupply: existing?.demandSupply || "",
        blackbox: document.getElementById("candBlackbox").value.trim(),
        moat: document.getElementById("candMoat").value.trim(),
        riskCatch: document.getElementById("candRisk").value.trim(),
        outputCapability: (() => {
          const candOutputCapEl = document.getElementById("candOutputCapability");
          return candOutputCapEl ? candOutputCapEl.value.trim() : (existing?.outputCapability || "");
        })(),
        outputDomain: (() => {
          const candOutputDomEl = document.getElementById("candOutputDomain");
          return candOutputDomEl ? candOutputDomEl.value.trim() : (existing?.outputDomain || "");
        })(),
        outputUnitCost: (() => {
          const raw = document.getElementById("candOutputUnitCost")?.value;
          if (raw === "" || raw === undefined || raw === null) return null;
          const n = Number(raw);
          return Number.isFinite(n) ? fromDisplayMoney(n) : null;
        })(),
        deskPriceVerified: document.getElementById("flagDeskVerified").checked,
        dataProvenance: existing?.dataProvenance || (document.getElementById("flagDeskVerified").checked ? "url_scraped" : "ai_ballpark"),
        outOfLimits: Boolean(existing?.outOfLimits),
        knockouts,
        flags: {
          requiresColdFactory: document.getElementById("flagColdFactory").checked,
          requiresInPersonVisits: existing?.flags?.requiresInPersonVisits || false,
          requiresCustomAnalog: document.getElementById("flagCustomAnalog").checked,
          requiresCustomMechChem: document.getElementById("flagCustomMech").checked,
          requiresHeavyBenchHardware: existing?.flags?.requiresHeavyBenchHardware || false,
          requiresMobOrPoliticalExposure: document.getElementById("flagMobPolitical").checked,
          isHybridSoftwareAppliance: document.getElementById("flagHybridApp").checked,
          isQuietLowTech: document.getElementById("flagQuietLowTech").checked,
          requiresBespokeService: existing?.flags?.requiresBespokeService || false
        },
        reviewStatus: existing?.reviewStatus || "inbox",
        parametricCell: existing?.parametricCell || "MANUAL",
        sources: existing?.sources || [],
        scores,
        econ: existing?.econ || {
          sellPrice: ued.fallbackManualSellPrice ?? 150000,
          landedBom: ued.landedBom ?? 45000,
          outsourcedMfg: ued.outsourcedMfg ?? 10000,
          pkgShip: ued.pkgShip ?? 3000,
          scrapPct: ued.scrapPct ?? 5,
          capex: ued.fallbackManualCapex ?? 120000,
          initialInventory: ued.fallbackManualInventory ?? 100000,
          liquidationPct: ued.liquidationPct ?? 50,
          targetMonthlyUnits: ued.targetMonthlyUnits ?? 2
        },
        dossier: {
          ...(existing?.dossier || {}),
          problemSolved: document.getElementById("candProblem").value.trim() || existing?.dossier?.problemSolved || ""
        }
      };
      const limitInfo = Engine.classifyLimitStatus(record, state.profile);
      record.limitStatus = limitInfo.limitStatus;
      record.limitReasons = limitInfo.limitReasons;
      if (typeof Engine.deriveTagsAndCluster === "function") {
        const derived = Engine.deriveTagsAndCluster(record, { limitStatus: limitInfo.limitStatus, profile: state.profile });
        record.tags = derived.tags;
        record.semanticCluster = derived.semanticCluster;
      }
      mutateState(() => {
        if (existing) Object.assign(existing, record);
        else state.candidates.unshift(record);
      });
      document.getElementById("candidateDialog").close("save");
      showVentureToast(existing ? "Updated idea." : "Added new idea.", "ok");
    });

    // Experiment submit
    document.getElementById("experimentForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const form = e.target;
      if (!form.checkValidity()) {
        form.reportValidity();
        return;
      }
      const id = document.getElementById("expId").value || "exp-" + Date.now();
      const existing = state.experiments.find((x) => x.id === id);
      const record = {
        id,
        candidateId: document.getElementById("expCandidateId").value,
        status: document.getElementById("expStatus").value,
        title: document.getElementById("expTitle").value.trim(),
        sra: document.getElementById("expSra").value.trim(),
        testPlan: document.getElementById("expPlan").value.trim(),
        timeCapHrs: Number(document.getElementById("expTimeCap").value) || 4,
        cashCap: fromDisplayMoney(Number(document.getElementById("expCashCap").value) || 0),
        deadline: document.getElementById("expDeadline").value || todayISO(),
        passCriteria: document.getElementById("expPass").value.trim(),
        killCriteria: document.getElementById("expKill").value.trim(),
        outcomeNotes: document.getElementById("expOutcome").value.trim(),
        updatedAt: todayISO()
      };
      mutateState(() => {
        if (existing) Object.assign(existing, record);
        else state.experiments.unshift(record);
      });
      document.getElementById("experimentDialog").close("save");
      showVentureToast(existing ? "Updated kill-test." : "Created kill-test.", "ok");
    });

    // Buyer submit
    document.getElementById("buyerForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const form = e.target;
      if (!form.checkValidity()) {
        form.reportValidity();
        return;
      }
      const id = document.getElementById("buyerId").value || "b-" + Date.now();
      const existing = state.buyers.find((b) => b.id === id);
      const record = {
        id,
        company: document.getElementById("buyerCompany").value.trim(),
        candidateId: document.getElementById("buyerCandidateId").value,
        location: document.getElementById("buyerLocation").value.trim(),
        channel: document.getElementById("buyerChannel").value.trim(),
        status: document.getElementById("buyerStatus").value,
        url: document.getElementById("buyerUrl").value.trim(),
        budgetSignal: fromDisplayMoney(Number(document.getElementById("buyerBudget").value) || 0),
        whyFit: document.getElementById("buyerWhyFit").value.trim(),
        painQuote: document.getElementById("buyerPainQuote").value.trim(),
        momTest: {
          pastBehavior: document.getElementById("mtPastBehavior").checked,
          spendConfirmed: document.getElementById("mtSpendConfirmed").checked,
          concreteCommitment: document.getElementById("mtConcreteCommit").checked
        },
        notes: document.getElementById("buyerNotes").value.trim(),
        updatedAt: todayISO()
      };
      mutateState(() => {
        if (existing) Object.assign(existing, record);
        else state.buyers.unshift(record);
        const ent = (state.entities || []).find((x) => x.id === id);
        if (ent) {
          ent.status = record.status;
          ent.painQuote = record.painQuote;
          ent.budgetSignal = record.budgetSignal;
          ent.momTest = record.momTest;
          ent.notes = record.notes;
          ent.updatedAt = record.updatedAt;
          if (record.candidateId && !(ent.linkedIdeaIds || []).includes(record.candidateId)) {
            ent.linkedIdeaIds = [...(ent.linkedIdeaIds || []), record.candidateId];
          }
        }
      });
      document.getElementById("buyerDialog").close("save");
      showVentureToast("Saved buyer outreach log.", "ok");
    });

    // Entity modal submit (SQLite /api/entities)
    document.getElementById("entityForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const form = e.target;
      if (!form.checkValidity()) {
        form.reportValidity();
        return;
      }
      const eid = document.getElementById("entId").value || "ent-" + Date.now();
      const role = document.getElementById("entRole").value;
      const ideaPickerHost = document.getElementById("entLinkedIdeasChecklist");
      const linkedIdeaIds = ideaPickerHost?._aiboPicker?.getSelectedKeys
        ? ideaPickerHost._aiboPicker.getSelectedKeys()
        : Array.from(document.querySelectorAll('input[name="entLinkedIdea"]:checked')).map((el) => el.value);
      const equivalenceClassIds = Array.from(document.querySelectorAll('input[name="entEqClass"]:checked')).map((el) => el.value);
      const tagsRaw = (document.getElementById("entTags")?.value || "").split(",").map((t) => t.trim()).filter(Boolean);
      const structuredCaps = _readEntityCapNeedRows(document.getElementById("entCapsList"), "provides");
      const structuredNeeds = _readEntityCapNeedRows(document.getElementById("entNeedsList"), "needs");
      const legacyCapLines = (document.getElementById("entInitialCaps")?.value || "").split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
      const legacyNeedLines = (document.getElementById("entInitialNeeds")?.value || "").split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
      const capabilities = structuredCaps.length
        ? structuredCaps
        : legacyCapLines.map((nm) => ({ direction: "provides", name: nm, category: "general" }));
      const needs = structuredNeeds.length
        ? structuredNeeds
        : legacyNeedLines.map((nm) => ({ direction: "needs", name: nm, category: "general" }));
      const payload = {
        id: eid,
        name: document.getElementById("entName").value.trim(),
        role,
        entityKind: document.getElementById("entKind")?.value || "organization",
        tags: tagsRaw,
        equivalenceClassIds,
        capabilities,
        needs,
        location: document.getElementById("entLocation").value.trim(),
        corridor: document.getElementById("entCorridor").value.trim(),
        productOrReq:
          document.getElementById("entProductOrReq").value.trim()
          || [...capabilities, ...needs].map((x) => x.name).filter(Boolean).join("; "),
        moqQty: document.getElementById("entMoq").value.trim(),
        priceBand: document.getElementById("entPriceBand").value.trim(),
        minUnitPrice: fromDisplayMoney(Number(document.getElementById("entMinPrice").value) || 0),
        leadTimeDays: Number(document.getElementById("entLeadDays").value) || 0,
        contactInfo: document.getElementById("entContact").value.trim(),
        channel: document.getElementById("entChannel").value.trim(),
        url: document.getElementById("entUrl").value.trim(),
        status: document.getElementById("entStatus").value.trim() || "Active",
        scores: {
          priceValue: Number(document.getElementById("entScorePrice").value) || 3,
          reliability: Number(document.getElementById("entScoreReliability").value) || 3,
          responsiveness: Number(document.getElementById("entScoreSpeed").value) || 3,
          moqFlex: Number(document.getElementById("entScoreMoq").value) || 3,
          proximitySafety: Number(document.getElementById("entScoreSafety").value) || 4
        },
        linkedIdeaIds,
        notes: document.getElementById("entNotes").value.trim(),
        updatedAt: todayISO()
      };

      if (storageMode === "local-disk") {
        const res = await fetch("/api/entities", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload)
        });
        if (res.ok) {
          await syncStateFromDisk();
        }
      } else {
        mutateState(() => {
          state.entities = state.entities || [];
          const ex = state.entities.find((x) => x.id === eid);
          if (ex) Object.assign(ex, payload);
          else state.entities.unshift(payload);
        });
      }
      document.getElementById("entityDialog").close("save");
      showVentureToast("Saved ecosystem entity.", "ok");
    });

    // Standalone Resource Asset submit
    document.getElementById("resourceAssetForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const form = e.target;
      if (!form.checkValidity()) {
        form.reportValidity();
        return;
      }
      const rid = document.getElementById("resAssetId").value.trim();
      const payload = {
        ...(rid ? { id: rid } : {}),
        name: document.getElementById("resAssetName").value.trim(),
        resourceDomain: document.getElementById("resAssetDomain").value,
        category: document.getElementById("resAssetCategory").value,
        unitCost: fromDisplayMoney(Number(document.getElementById("resAssetCost").value) || 0),
        unit: document.getElementById("resAssetUnit").value.trim() || "unit",
        spec: document.getElementById("resAssetSpec").value.trim(),
        equivalenceClassId: document.getElementById("resAssetEqClass").value || "",
        tags: (document.getElementById("resAssetTags").value || "").split(",").map((s) => s.trim()).filter(Boolean),
        providerEntityIds: (() => {
          const host = document.getElementById("resAssetProvidersChecklist");
          return host?._aiboPicker?.getSelectedKeys
            ? host._aiboPicker.getSelectedKeys()
            : Array.from(document.querySelectorAll('input[name="resAssetProvider"]:checked')).map((el) => el.value);
        })(),
        isStandalone: true
      };
      if (storageMode === "local-disk") {
        const res = await fetch(rid ? `/api/resources/${encodeURIComponent(rid)}` : "/api/resources", {
          method: rid ? "PUT" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload)
        });
        if (res.ok) await syncStateFromDisk({ forceRefresh: true });
      }
      document.getElementById("resourceAssetDialog").close("save");
      showVentureToast("Saved standalone resource asset.", "ok");
    });

    // Equivalence Swap Pool submit
    document.getElementById("equivalenceClassForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const form = e.target;
      if (!form.checkValidity()) {
        form.reportValidity();
        return;
      }
      const ecId = document.getElementById("eqClassId").value.trim();
      const eqHost = document.getElementById("eqClassMembersChecklist");
      const checkedKeys = eqHost?._aiboPicker?.getSelectedKeys
        ? eqHost._aiboPicker.getSelectedKeys()
        : Array.from(document.querySelectorAll('input[name="eqMemberKey"]:checked')).map((el) => el.value);
      const members = [];
      const memberIdeaIds = [];
      checkedKeys.forEach((raw, idx) => {
        const [memberType, ...rest] = raw.split(":");
        const memberId = rest.join(":");
        if (!memberId) return;
        if (memberType === "idea") {
          memberIdeaIds.push(memberId);
        } else {
          members.push({ memberType, memberId, rankOrder: idx + 1 });
        }
      });
      const payload = {
        ...(ecId ? { id: ecId } : {}),
        name: document.getElementById("eqClassName").value.trim(),
        domainKind: document.getElementById("eqClassDomain").value,
        description: document.getElementById("eqClassDesc").value.trim(),
        switchingCriteria: document.getElementById("eqClassCriteria").value.trim(),
        members,
        memberIdeaIds
      };
      if (storageMode === "local-disk") {
        const res = await fetch(ecId ? `/api/equivalence-classes/${encodeURIComponent(ecId)}` : "/api/equivalence-classes", {
          method: ecId ? "PUT" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload)
        });
        const out = await res.json().catch(() => ({}));
        if (!res.ok) {
          showVentureToast(out.error || "Unable to save equivalence swap pool.", "error");
          return;
        }
        await syncStateFromDisk({ forceRefresh: true });
      }
      document.getElementById("equivalenceClassDialog").close("save");
      showVentureToast("Saved equivalence swap pool.", "ok");
    });

    // Pick Up & Reuse / Atomic Swap submit
    document.getElementById("stageReuseForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const mode = document.getElementById("srMode").value;
      if (storageMode === "local-disk") {
        if (mode === "swap") {
          const saId = document.getElementById("srAssignmentId").value;
          const [newType, ...rest] = (document.getElementById("srSwapTarget").value || "entity:").split(":");
          const newId = rest.join(":");
          if (!newId) {
            showVentureToast("Select an equivalent replacement.", "warn");
            return;
          }
          const res = await fetch(`/api/stage-assignments/${encodeURIComponent(saId)}/swap`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              newAssigneeType: newType,
              newAssigneeId: newId,
              cascadeScope: document.getElementById("srCascadeScope").value || "single",
              note: document.getElementById("srNote").value.trim()
            })
          });
          const out = await res.json().catch(() => ({}));
          if (!res.ok) {
            showVentureToast(out.error || "Swap blocked by circuit constraint.", "error");
            return;
          }
          await syncStateFromDisk({ forceRefresh: true });
          showVentureToast(`Swapped across ${out.swappedCount || 1} stage assignment(s).`, "ok");
        } else {
          let unitType = document.getElementById("srUnitType").value || "entity";
          let unitId = document.getElementById("srUnitId").value || "";
          if (!unitId) {
            const picked = document.getElementById("srUnitSelect")?.value || "";
            if (picked.includes(":")) {
              const [pType, ...pRest] = picked.split(":");
              unitType = pType || unitType;
              unitId = pRest.join(":");
            }
          }
          if (!unitId) {
            showVentureToast("Pick a participant, asset, or sub-idea first.", "warn");
            return;
          }
          const rawStage = document.getElementById("srStage").value || "sourcing";
          const stage = Engine?.normalizeIdeaStage ? Engine.normalizeIdeaStage(rawStage, "sourcing") : rawStage;
          const res = await fetch("/api/resources/reuse", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              unitType,
              unitId,
              targetIdeaId: document.getElementById("srTargetIdea").value,
              stage,
              sequenceStep: Number(document.getElementById("srSeqStep").value) || 2,
              roleInStage: document.getElementById("srRoleInStage").value.trim(),
              capabilityId: document.getElementById("srCapabilityId").value || "",
              equivalenceClassId: document.getElementById("srEqClass").value || "",
              costEstimate: fromDisplayMoney(Number(document.getElementById("srCostEstimate").value) || 0),
              notes: document.getElementById("srNote").value.trim()
            })
          });
          const out = await res.json().catch(() => ({}));
          if (!res.ok) {
            showVentureToast(out.error || "Unable to assign resource to idea stage.", "error");
            return;
          }
          await syncStateFromDisk({ forceRefresh: true });
          showVentureToast("Assigned resource to idea stage.", "ok");
        }
      }
      document.getElementById("stageReuseDialog").close("save");
    });

    // Simulator bindings
    document.getElementById("simPresetSelect").addEventListener("change", (e) => loadSimulatorPreset(e.target.value));
    [
      "simDraw",
      "simLifeline",
      "simOverhead",
      "simSell",
      "simBom",
      "simMfg",
      "simPkg",
      "simScrap",
      "simUnits",
      "simCapex",
      "simInventory",
      "simLiquidation"
    ].forEach((id) => {
      document.getElementById(id).addEventListener("input", renderEconomicsOutput);
    });

    // Ledger modal
    document.getElementById("addLedgerBtn").addEventListener("click", () => {
      document.getElementById("ledgerForm").reset();
      document.getElementById("txDate").value = todayISO();
      document.getElementById("ledgerDialog").showModal();
    });
    document.getElementById("ledgerForm").addEventListener("submit", (e) => {
      e.preventDefault();
      if (!e.target.checkValidity()) {
        e.target.reportValidity();
        return;
      }
      mutateState(() => {
        state.ledger.push({
          id: "tx-" + Date.now(),
          date: document.getElementById("txDate").value || todayISO(),
          gate: document.getElementById("txGate").value,
          item: document.getElementById("txItem").value.trim(),
          inflow: fromDisplayMoney(Number(document.getElementById("txInflow").value) || 0),
          outflow: fromDisplayMoney(Number(document.getElementById("txOutflow").value) || 0),
          liquidationPct: Number(document.getElementById("txLiq").value) || 0,
          notes: document.getElementById("txNotes").value.trim()
        });
      });
      document.getElementById("ledgerDialog").close("save");
    });

    // Auto-close top-bar overflow menu + workspace subviews + universal ⌘K search
    const moreMenu = document.getElementById("headerMoreMenu");
    if (moreMenu) {
      moreMenu.querySelectorAll(".more-menu-nav").forEach((btn) => {
        btn.addEventListener("click", () => {
          moreMenu.open = false;
          if (btn.dataset.moreTab) switchTab(btn.dataset.moreTab);
        });
      });
      moreMenu.querySelectorAll(".more-menu-item").forEach((btn) => {
        btn.addEventListener("click", () => {
          moreMenu.open = false;
        });
      });
      document.addEventListener("click", (e) => {
        if (moreMenu.open && e.target instanceof Node && !moreMenu.contains(e.target)) {
          moreMenu.open = false;
        }
      });
      document.addEventListener("keydown", (e) => {
        if (e.key === "Escape" && moreMenu.open) {
          moreMenu.open = false;
          moreMenu.querySelector("summary")?.focus();
        }
      });
    }

    document.getElementById("headerSearchBtn")?.addEventListener("click", () => {
      if (KnowledgeUI) KnowledgeUI.openGlobalSearchModal(buildUiCtx(), getDecisionCallbacks());
    });
    document.addEventListener("keydown", (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        if (KnowledgeUI) KnowledgeUI.openGlobalSearchModal(buildUiCtx(), getDecisionCallbacks());
        return;
      }
      const tag = (e.target && e.target.tagName) ? e.target.tagName.toLowerCase() : "";
      const isTyping = tag === "input" || tag === "textarea" || tag === "select" || e.target?.isContentEditable;
      if (!isTyping && e.key === "/" && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        if (KnowledgeUI) KnowledgeUI.openGlobalSearchModal(buildUiCtx(), getDecisionCallbacks());
      }
    });

    // Focus time modal, Demo Mode & Help Quickstart/Glossary
    document.getElementById("headerLogFocusBtn").addEventListener("click", () => {
      document.getElementById("focusLogForm").reset();
      document.getElementById("focusLogDialog").showModal();
    });
    document.getElementById("headerDemoBtn")?.addEventListener("click", () => {
      const mm = document.getElementById("headerMoreMenu");
      if (mm) mm.open = false;
      if (DemoTour && typeof DemoTour.start === "function") {
        DemoTour.start(getDemoHooks());
      }
    });
    document.getElementById("helpStartDemoBtn")?.addEventListener("click", () => {
      const dlg = document.getElementById("helpGlossaryDialog");
      if (dlg && dlg.open) dlg.close("demo");
      if (DemoTour && typeof DemoTour.start === "function") {
        DemoTour.start(getDemoHooks());
      }
    });
    document.getElementById("headerHelpBtn")?.addEventListener("click", () => {
      openHelpGlossary("");
    });
    document.getElementById("helpTabQuickstartBtn")?.addEventListener("click", () => {
      setHelpTab("quickstart");
    });
    document.getElementById("helpTabPlaybooksBtn")?.addEventListener("click", () => {
      setHelpTab("playbooks");
    });
    document.getElementById("helpTabAgentsBtn")?.addEventListener("click", () => {
      setHelpTab("agents");
    });
    document.getElementById("helpTabGlossaryBtn")?.addEventListener("click", () => {
      setHelpTab("glossary");
    });
    document.getElementById("helpSearchInput")?.addEventListener("input", (e) => {
      const q = e.target.value || "";
      const activeTab = document.querySelector("#helpGlossaryDialog .help-tab-bar [aria-selected='true']")?.dataset?.helpTab || "quickstart";
      if (q.trim() && activeTab === "quickstart") {
        setHelpTab("playbooks");
      }
      if (DemoTour && typeof DemoTour.renderHelpPlaybooks === "function") {
        DemoTour.renderHelpPlaybooks(getDemoHooks(), q);
      }
      if (DemoTour && typeof DemoTour.renderHelpAgents === "function") {
        DemoTour.renderHelpAgents(getDemoHooks(), q);
      }
      renderHelpGlossary(q);
    });
    document.getElementById("focusLogForm").addEventListener("submit", (e) => {
      e.preventDefault();
      if (!e.target.checkValidity()) {
        e.target.reportValidity();
        return;
      }
      const type = document.getElementById("focusType").value;
      const hours = Number(document.getElementById("focusHours").value) || 0;
      const note = document.getElementById("focusNote").value.trim();
      mutateState(() => {
        if (type === "validation") state.focusLog.validationHrs = Number((state.focusLog.validationHrs + hours).toFixed(2));
        else state.focusLog.knowledgeHrs = Number((state.focusLog.knowledgeHrs + hours).toFixed(2));
        state.focusLog.entries.unshift({ date: todayISO(), type, hours, note });
      });
      document.getElementById("focusLogDialog").close("save");
      showVentureToast("Logged focus time.", "ok");
    });

    // Weekly Retrospection & Coherence Audit modals (v3.4)
    document.getElementById("addWeeklyRetroBtn").addEventListener("click", () => {
      const form = document.getElementById("weeklyRetroForm");
      form.reset();
      document.getElementById("retroWeek").value = todayISO();
      const sel = document.getElementById("retroAuditId");
      sel.innerHTML = (state.coherenceAudit || []).map((a) => `<option value="${escapeHtml(a.id)}">${escapeHtml(a.title)}</option>`).join("");
      document.getElementById("weeklyRetroDialog").showModal();
    });
    document.getElementById("weeklyRetroForm").addEventListener("submit", (e) => {
      e.preventDefault();
      if (!e.target.checkValidity()) {
        e.target.reportValidity();
        return;
      }
      const convos = Number(document.getElementById("retroConvos").value) || 0;
      const buildHrs = Number(document.getElementById("retroBuildHrs").value) || 0;
      const auditId = document.getElementById("retroAuditId").value;
      const excuse = document.getElementById("retroExcuse").value.trim();
      const nextAction = document.getElementById("retroNextAction").value.trim();
      const weekEnding = document.getElementById("retroWeek").value || todayISO();
      mutateState(() => {
        state.weeklyRetros = state.weeklyRetros || [];
        state.weeklyRetros.unshift({
          id: "retro-" + Date.now(),
          weekEnding,
          convos,
          buildHrs,
          auditId,
          excuse,
          nextAction
        });
        const target = (state.coherenceAudit || []).find((a) => a.id === auditId);
        if (target && target.status === "OPEN") target.status = "CONFRONTED";
      });
      document.getElementById("weeklyRetroDialog").close("save");
    });

    document.getElementById("coherenceNoteForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const id = document.getElementById("coherenceEditId").value;
      const status = document.getElementById("coherenceEditStatus").value;
      const note = document.getElementById("coherenceEditNote").value.trim();
      mutateState(() => {
        const target = (state.coherenceAudit || []).find((a) => a.id === id);
        if (target) {
          target.status = status;
          target.resolutionNote = note;
        }
      });
      document.getElementById("coherenceNoteDialog").close("save");
    });

    // Quick view buttons
    document.getElementById("quickViewSimBtn").addEventListener("click", () => {
      document.getElementById("candidateQuickViewDialog").close();
      if (quickViewCandidateId) loadSimulatorPreset(quickViewCandidateId);
      switchTab("telemetry");
    });
    document.getElementById("quickViewRadarBtn").addEventListener("click", () => {
      document.getElementById("candidateQuickViewDialog").close();
      if (quickViewCandidateId) {
        window.location.hash = `#/ideas/${encodeURIComponent(quickViewCandidateId)}`;
      } else {
        switchTab("ideas");
      }
    });

    // Profile Calibrator
    ["profSalesMotion", "profDomainScope", "profCashBridge", "profHandsOn"].forEach((id) => {
      document.getElementById(id).addEventListener("change", () => {
        mutateState(() => {
          state.profile.salesMotion = document.getElementById("profSalesMotion").value;
          state.profile.domainScope = document.getElementById("profDomainScope").value;
          state.profile.cashBridge = document.getElementById("profCashBridge").value;
          state.profile.handsOnStyle = document.getElementById("profHandsOn").value;
        });
      });
    });

    // Backup / Export / Import
    const setStatus = (msg) => {
      document.getElementById("dataActionStatus").textContent = msg;
    };
    const doBackup = async () => {
      if (storageMode === "local-disk") {
        await persistNow();
        const res = await fetch("/api/backup", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
        if (res.ok) {
          const out = await res.json();
          setStatus(`Snapshot saved · ${out.path}`);
          return;
        }
      }
      downloadFile("aibo_backup.json", JSON.stringify(state, null, 2), "application/json");
      setStatus("Downloaded JSON backup");
    };
    document.getElementById("headerSyncCacheBtn")?.addEventListener("click", async () => {
      if (storageMode !== "local-disk") {
        setSyncPill("warn", "Offline Cache");
        return;
      }
      setSyncPill("warn", "Syncing…");
      await syncStateFromDisk({ forceRefresh: true });
      const [freshMeta, freshCaps] = await Promise.all([loadMetaBundle(true), loadCapabilitiesManifest(true)]);
      activeMeta = freshMeta || {};
      activeCapabilities = freshCaps || null;
      Engine.configureMeta(activeMeta);
      if (Atlas && Atlas.configureMeta) Atlas.configureMeta(activeMeta);
      if (Ecosystem && Ecosystem.configureMeta) Ecosystem.configureMeta(activeMeta);
      renderAll();
    });
    document.getElementById("headerBackupBtn").addEventListener("click", doBackup);
    document.getElementById("backupDiskBtn").addEventListener("click", doBackup);

    document.getElementById("exportJsonBtn").addEventListener("click", () => {
      downloadFile(`aibo_state_${todayISO()}.json`, JSON.stringify(state, null, 2), "application/json");
      setStatus("Exported JSON snapshot");
    });
    document.getElementById("exportMdBtn").addEventListener("click", async () => {
      const md = buildMarkdownSnapshot();
      if (storageMode === "local-disk") {
        const res = await fetch("/api/export-markdown", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ markdown: md })
        });
        if (res.ok) {
          const out = await res.json();
          setStatus(`Exported Markdown · ${out.path}`);
        }
      }
      downloadFile(`Aibo_Snapshot_${todayISO()}.md`, md, "text/markdown");
    });
    document.getElementById("headerResearchQueueBtn")?.addEventListener("click", () => {
      switchTab("queue");
    });
    document.getElementById("headerWikiBtn")?.addEventListener("click", () => {
      const mm = document.getElementById("headerMoreMenu");
      if (mm) mm.open = false;
      switchTab("wiki");
    });
    document.getElementById("helpOpenWikiBtn")?.addEventListener("click", () => {
      const dlg = document.getElementById("helpGlossaryDialog");
      if (dlg && dlg.open) dlg.close("wiki");
      switchTab("wiki");
    });
    document.getElementById("headerGeminiIngestBtn")?.addEventListener("click", () => {
      if (DecisionUI) DecisionUI.openGeminiIngestModal(buildUiCtx(), null, getDecisionCallbacks());
    });
    document.getElementById("ovParallelModeBtn")?.addEventListener("click", () => {
      if (DecisionUI) DecisionUI.filterState.overviewPlotMode = "parallel";
      renderOverview();
    });
    document.getElementById("ovCluster2dModeBtn")?.addEventListener("click", () => {
      if (DecisionUI) DecisionUI.filterState.overviewPlotMode = "cluster2d";
      renderOverview();
    });
    document.getElementById("loadSampleSeedBtn")?.addEventListener("click", async () => {
      if (storageMode !== "local-disk") return;
      const res = await fetch("/api/decision/seed-sample", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
      if (res.ok) {
        await syncStateFromDisk({ forceRefresh: true });
        if (DecisionUI) DecisionUI.syncFilterStateFromSelfGraph(state.selfGraph);
        renderAll();
        setStatus("Sample seed loaded · 4 entities ready");
      }
    });
    document.getElementById("resetBlankSlateBtn")?.addEventListener("click", async () => {
      if (storageMode !== "local-disk") return;
      const res = await fetch("/api/reset", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
      if (res.ok) {
        await syncStateFromDisk({ forceRefresh: true });
        if (DecisionUI) DecisionUI.syncFilterStateFromSelfGraph(state.selfGraph);
        renderAll();
        setStatus("Blank slate reset · 0 records");
      }
    });
    document.getElementById("importJsonInput").addEventListener("change", (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const parsed = JSON.parse(String(reader.result));
          if (!parsed || !Array.isArray(parsed.candidates)) {
            setStatus("Error: Invalid JSON schema");
            return;
          }
          mutateState(() => {
            state = mergeWithSeed(parsed);
          });
          setStatus("Import complete · persisted");
        } catch (err) {
          setStatus("ERR // " + err.message);
        }
      };
      reader.readAsText(file);
      e.target.value = "";
    });
  }

  function renderHelpGlossary(filterText = "", scrollSection = "") {
    const bodyEl = document.getElementById("helpGlossaryBody");
    if (!bodyEl) return;
    const q = String(filterText || "").trim().toLowerCase();

    const tax = activeMeta.taxonomy || {};
    const rubMeta = activeMeta.rubric || {};
    const koMeta = activeMeta.knockouts || {};
    const ecoMeta = activeMeta.ecosystemRules || {};
    const narMeta = activeMeta.narrativePolicy || {};

    const fieldRules = narMeta.fieldRules || narMeta.fieldMinimums || narMeta.minimums || {};
    const fmtMin = (k, def) => {
      const v = fieldRules[k];
      if (typeof v === "number") return `>= ${v} chars`;
      if (v && typeof v === "object" && (v.minLength !== undefined || v.minChars !== undefined || v.min !== undefined)) {
        const mn = v.minLength ?? v.minChars ?? v.min;
        const mx = v.maxLength ?? v.maxChars ?? v.max;
        const itemsNote = v.minItems ? `, >= ${v.minItems} steps` : "";
        return mx ? `${mn}–${mx} chars${itemsNote}` : `>= ${mn} chars${itemsNote}`;
      }
      return def;
    };
    const principles = Array.isArray(narMeta.plainEnglishPrinciples) && narMeta.plainEnglishPrinciples.length
      ? narMeta.plainEnglishPrinciples.join(" ")
      : "Every idea must be completely understandable on first read without looking up industry jargon on Google—explaining who does the work, why manual/imported incumbents fail, how our product operates step-by-step, and expanding every technical acronym inline on first use.";
    const narCode = narMeta.coherenceRule?.code || "THIN_NARRATIVE";
    const narrativeItems = [
      {
        title: narMeta.standardName || "Zero-Google-Required Plain-English Narrative Standard",
        badge: "Text-First Readability",
        desc: narMeta.description || "Enforces self-contained, plain-English problem, solution, and workflow explanations so an intelligent reader understands the domain, buyer pain, and exact product operation without searching Google."
      },
      {
        title: "Plain-English & Acronym Expansion Principles",
        badge: "Self-Contained Clarity",
        desc: principles
      },
      {
        title: "Required Narrative Field Minimums",
        badge: "meta/narrative_policy.json",
        desc: `Title (${fmtMin("name", "40–120 chars")}), Executive Summary whatItIs (${fmtMin("whatItIs", ">= 200 chars")}), Problem Solved (${fmtMin("dossier.problemSolved", ">= 320 chars")}), Solution & How It Works (${fmtMin("dossier.solutionDetail", ">= 380 chars")}), Physical Form (${fmtMin("dossier.physicalForm", ">= 100 chars")}), Customer Workflow (${fmtMin("dossier.customerWorkflow", ">= 140 chars, >= 2 steps")}), Replaces (${fmtMin("dossier.replaces", ">= 60 chars")}).`
      },
      {
        title: `Text-First UI Hierarchy & ${narCode} Gate`,
        badge: "Coherence Audit",
        desc: `Idea Atlas previews, Cluster Cards, Quick View modals, and Workbench Section 00 display full readable titles and Problem + Solution narratives BEFORE numeric scores, radar SVGs, or economics. Incomplete ideas raise a ${narCode} coherence warning.`
      }
    ];

    const rubricItems = (Engine.RUBRIC && Engine.RUBRIC.length ? Engine.RUBRIC : rubMeta.rubric || []).map((r) => {
      const legacyAbbr = r.key.replace(/[a-z]/g, (ch, i) => (i < 4 ? ch.toUpperCase() : "")).slice(0, 8);
      return {
        title: `${r.shortLabel || r.label} (${r.key})`,
        badge: `0–${r.max} pts · prev "${legacyAbbr}"`,
        desc: `${r.label} [${r.group || ""}]. ${r.help || ""}`.trim()
      };
    });

    const parallelItems = (tax.parallelAxes || []).map((ax) => ({
      title: `${ax.label} (${ax.key})`,
      badge: `${ax.min}..${ax.max} ${ax.unit || ""}`,
      desc: `${ax.hint || ""}${ax.invert ? " (Inverted axis: top of rail is faster/lower risk.)" : ""}`
    }));

    const tierObj = rubMeta.verdictPolicies?.shopperTiers || {};
    const tierItems = Object.entries(tierObj).map(([k, v]) => ({
      title: `${v.label || k} (${k})`,
      badge: `Action: ${v.shopAction || "REVIEW"}`,
      desc: [
        v.minRawScore !== undefined ? `Min Score ${v.minRawScore}` : "",
        v.minEvidenceLevel !== undefined ? `Min L${v.minEvidenceLevel}` : "",
        v.maxTimeToCashDays !== undefined ? `TTC <=${v.maxTimeToCashDays}d` : "",
        Array.isArray(v.allowedConservativeAlive) ? `Conservative Floor: ${v.allowedConservativeAlive.join("/")}` : ""
      ].filter(Boolean).join(" · ") || "Calibrated shopper triage bucket based on knockouts, constraints, evidence tier, and conservative survival."
    }));

    const evObj = rubMeta.evidenceTiers || {};
    const evidenceItems = Object.values(evObj).map((t) => ({
      title: t.label || t.code,
      badge: `Cap ${t.cap}%`,
      desc: `${t.promotionRule || ""} ${t.guidance || "(Evidence tier tracks desk vs. market grounding without locking research.)"}`
    }));

    const koItems = (koMeta.knockouts || []).map((k) => ({
      title: `${k.id?.toUpperCase()}: ${k.label}`,
      badge: "Hard Gate",
      desc: k.question || k.description || k.label
    }));

    const econConceptItems = [
      { title: "OP Break-Even", badge: "Year 1 Lean Burn", desc: "Monthly unit sales required to cover lean business overhead assuming $0 personal draw in Year 1." },
      { title: "LIVING Floor", badge: "Month-13 Living Floor", desc: "Units/mo required to cover personal living floor + monthly business overhead." },
      { title: "SAFE TARGET Income", badge: "Target Comfort Bracket", desc: "Units/mo required to sustain full target income plus monthly business burn." },
      { title: "Conservative Stress-Test", badge: "Solo Volume Stress-Test", desc: "Recomputes monthly survival after capping targetMonthlyUnits to a realistic solo founder pace; >=12 u/mo targets trigger an optimistic-volume warning." },
      { title: "Capital at Risk & Max Unrecoverable Loss", badge: "Downside Floor", desc: "Capital at Risk (CAR = CapEx + initial inventory). Max Unrecoverable Loss deducts 3-month resale liquidation recovery to measure worst-case exit loss." },
      { title: "Pareto Frontier (Spotlight)", badge: "Non-Dominated Winners", desc: "Highlights ideas where no other visible candidate beats them on all plotted dimensions simultaneously." },
      { title: "Asymmetry Ratio", badge: "12M Surplus / Max Loss", desc: "12-month operating net surplus divided by Max Unrecoverable Loss; measures cash upside per unit of capital at risk." },
      { title: "In Limits vs Out of Limits", badge: "Constraint Classifier", desc: "Stage-1 solo boundary (within configured CapEx+inventory limit, <=180d speed, passes K1–K5) vs Stage-2 concepts preserved honestly." }
    ];

    const ecoDims = (ecoMeta.entityScoreDimensions || []).map((d) => ({
      title: `${d.short || d.key}: ${d.label}`,
      badge: `${d.min ?? 1}–${d.max ?? 5} scale`,
      desc: d.description || `Ecosystem vendor/buyer scoring axis (${d.key}).`
    }));

    const sections = [
      { id: "narrative", title: "Zero-Google-Required Narrative Policy (Text-First Standard)", items: narrativeItems },
      { id: "rubric", title: "9 Feasibility Rubric Criteria (Stored vs Heuristic)", items: rubricItems },
      { id: "axes", title: "6D Parallel Atlas Axes", items: parallelItems },
      { id: "verdicts", title: "Verdict Tiers & Recommended Actions", items: tierItems },
      { id: "evidence", title: "Evidence Tiers (L0–L4) & Mom-Test Gate", items: evidenceItems },
      { id: "knockouts", title: "5 Hard Knockout Gates (K1–K5)", items: koItems },
      { id: "economics", title: "Economics, Risk & Pareto Concepts", items: econConceptItems },
      {
        id: "clustering",
        title: "Clustering Modes, Orthogonal Tags & Ecosystem 5-Scale (P·R·S·M·L)",
        items: [
          { title: "10 Semantic Domain Clusters", badge: "Cluster By: Semantic", desc: (tax.semanticClusters || []).map((c) => c.label).join(" · ") },
          { title: "26 Orthogonal Filter Tags", badge: "domain / stack / channel / fit", desc: "Combine multiple #tags across Domain, Stack, Channel, and Fit to isolate matching ideas." },
          { title: "Parametric Cells (Lxx-Ax-Gx)", badge: `${(tax.lenses || []).length}×${(tax.archetypes || []).length}×${(tax.geos || []).length} Matrix`, desc: "Domain Lens × Product Archetype × Go-to-Market Channel (configurable in meta/taxonomy.json)." },
          ...ecoDims
        ]
      },
      {
        id: "resources",
        title: "CapEx, Recurring BoM, Working Capital & Resource Repository",
        items: [
          {
            title: "One-Time CapEx & Equipment (resources.capexItems[])",
            badge: "Category: equipment",
            desc: "Upfront Gate 1–2 benches, fixtures, calibration scopes, and reusable tooling investments. Reconciles with econ.capex and tracks salvage resale recovery."
          },
          {
            title: "Recurring Per-Unit BoM: Raw Materials & Components (resources.bomItems[])",
            badge: "raw_material / component",
            desc: "Per-unit raw materials (sheets, billets, enclosures) and off-the-shelf components (PSUs, SBCs, sensors, actuators). Reconciles with econ.landedBom and adds Outsourced Mfg, Pkg & Ship, and Scrap % to compute Variable Cost / Unit."
          },
          {
            title: "Initial Inventory & Working Capital (resources.workingCapitalItems[])",
            badge: "Category: working_capital",
            desc: "Initial pilot safety stock, long-lead component buffers, and calibration spares reconciling with econ.initialInventory. Combined with CapEx to calculate Total Capital at Risk (CAR) and Max Unrecoverable Loss."
          },
          {
            title: "Economics Reconciliation & Resource Delta Check",
            badge: "meta/founder_constraints.json",
            desc: "Itemized totals reconcile deterministically against econ.capex, econ.landedBom, and econ.initialInventory. Divergences above policy thresholds raise a resource-economics delta warning in Idea Workbench and Atlas."
          },
          {
            title: "Cross-Project Resource Repository & Dependent Project Count (resources / idea_resources)",
            badge: "#/resources",
            desc: "Normalizes resource items deterministically to res-<slug> keys across all ideas so shared equipment, raw materials, and components show exact dependent project counts and allow one-click drill-down to all dependent ideas."
          },
          {
            title: "Legacy Aggregate Fallback & Backfill Gaps (gap_planner.py)",
            badge: "Zero-Wipe Migration",
            desc: "Existing legacy ideas without itemized resources render clean aggregate econ values without errors, while research/gap_planner.py flags them as backfill gaps for future Gemini research batches."
          }
        ]
      },
      {
        id: "cache",
        title: "Performance, 30-Min Caching & 100K-Idea Rendering",
        items: [
          {
            title: "Server In-Memory SWR Cache (cache_store.py)",
            badge: "TTL 30m · ETag + Gzip",
            desc: "Pre-builds compact JSON + gzip bytes in RAM for /api/state, /api/resources, /api/clusters, and /api/meta. Returns stale RAM instantly (STALE-REVALIDATING) while refreshing in background if external 30-min backfills modify SQLite."
          },
          {
            title: "Browser Persistent IndexedDB Cache (cache.js · AiboCacheV1)",
            badge: "Async · Instant Paint",
            desc: "Persists state, resource repository, and meta bundles asynchronously in IndexedDB (bypassing 5 MB synchronous localStorage limits) and compares ETags against /api/cache/status so reloads paint immediately without hanging."
          },
          {
            title: "Lazy Active-Tab Rendering & Stratified SVG Budgeting",
            badge: "100K-Idea Smooth UI",
            desc: "Evaluates candidates once per state revision (with O(1) buyer/experiment maps and chunked background hydration >3,000 ideas), renders only the active tab, uses O(N log N) 2D Pareto, and bounds scatter/parallel SVG nodes cleanly."
          }
        ]
      },
      {
        id: "v2knowledge",
        title: "Aibo V2: Thoughts, Interest Fit, Anti-Goals, VOI, Links & Patterns",
        items: [
          {
            title: "Thought Inbox (thoughts)",
            badge: "#/thoughts · 6 Kinds",
            desc: "Frictionless capture for spark, observation, market_note, interest, question, and gemini_snippet items (status: raw | incubating | promoted | archived, energy 1–5). Promote directly or batch-synthesize with Gemini v1.1."
          },
          {
            title: "Interest Fit & Personal Edge Calibration",
            badge: "interest_fit 0..100",
            desc: "Measures how strongly an opportunity overlaps your selfGraph.interests[] (neutral 50 when none configured) and adjusts personal_edge by +/-8 points so sustainable passion counts alongside skills and access."
          },
          {
            title: "Anti-Goal Conflict Advisory",
            badge: "Specific-Token + Gemma Semantic Audit",
            desc: "Deterministic pre-filter strips customer-pain clauses (e.g. 'customers currently suffer manual ops') and requires >=2 specific non-generic tokens (or an exact 2-word phrase) for multi-word selfGraph.antiGoals[]. Local Ollama Gemma (Verify w/ Gemma in Kill Tree or POST /api/gemma/audit-anti-goals) semantically distinguishes founder operational burdens from customer pain automated away."
          },
          {
            title: "Value-of-Information Priority Queue (VoI)",
            badge: "#/overview Right Panel",
            desc: "VoI = round(max(0.25, (pull + edge)/200) * riskWeight^2 * urgency * constraintFit * 100) / 10, where Contradicted = 1.6x, Unknown = 1.25x, Assumed = 0.85x, and constraintFit = 1.0 (or 0.45 if over limit)."
          },
          {
            title: "Knowledge Graph Cross-Links (idea_links)",
            badge: "8 Typed Relations",
            desc: "Directed edges linking Ideas or Thoughts across synergy, builds_on, variant_of, prerequisite, shared_buyer, shared_tech, conflicts_with, and inspired_by (manual, gemini, or local_gemma origin)."
          },
          {
            title: "Sweet-Spot Convergence & Constellation Patterns",
            badge: "#/patterns · GET /api/patterns",
            desc: "Deterministic portfolio intelligence scoring Interest x Edge x Pull convergence, recurring cross-entity #themes, reused leverage/resources, and blind-spot risk concentrations."
          }
        ]
      }
    ];

    const html = sections
      .map((sec) => {
        const filtered = sec.items.filter((it) => {
          if (!q) return true;
          return `${it.title} ${it.badge} ${it.desc} ${sec.title}`.toLowerCase().includes(q);
        });
        if (!filtered.length) return "";
        return `<section class="help-section" id="help-sec-${escapeHtml(sec.id)}">
          <h3>${escapeHtml(sec.title)}</h3>
          <div class="help-grid">
            ${filtered
              .map(
                (it) => `<div class="help-term">
                  <div class="help-term-head">
                    <strong>${escapeHtml(it.title)}</strong>
                    <span class="help-term-sub">${escapeHtml(it.badge || "")}</span>
                  </div>
                  <p>${escapeHtml(it.desc || "")}</p>
                </div>`
              )
              .join("")}
          </div>
        </section>`;
      })
      .filter(Boolean)
      .join("");

    bodyEl.innerHTML = html || `<p class="mono-dim">No glossary matches — clear the filter to view all sections.</p>`;

    if (scrollSection && !q) {
      const target = document.getElementById(`help-sec-${scrollSection}`);
      if (target) target.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }

  function setHelpTab(tabName = "quickstart") {
    const valid = new Set(["quickstart", "playbooks", "agents", "glossary"]);
    const active = valid.has(tabName) ? tabName : "quickstart";
    const tabs = [
      { key: "quickstart", btnId: "helpTabQuickstartBtn", bodyId: "helpQuickstartBody" },
      { key: "playbooks", btnId: "helpTabPlaybooksBtn", bodyId: "helpPlaybooksBody" },
      { key: "agents", btnId: "helpTabAgentsBtn", bodyId: "helpAgentsBody" },
      { key: "glossary", btnId: "helpTabGlossaryBtn", bodyId: "helpGlossaryBody" }
    ];
    for (const t of tabs) {
      const isAct = t.key === active;
      const btn = document.getElementById(t.btnId);
      const body = document.getElementById(t.bodyId);
      if (btn) {
        btn.classList.toggle("btn-primary", isAct);
        btn.classList.toggle("btn-ghost", !isAct);
        btn.setAttribute("aria-selected", isAct ? "true" : "false");
      }
      if (body) body.style.display = isAct ? "" : "none";
    }
    const q = document.getElementById("helpSearchInput")?.value || "";
    if (DemoTour) {
      if (active === "quickstart" && typeof DemoTour.renderHelpQuickstart === "function") {
        DemoTour.renderHelpQuickstart(getDemoHooks());
      } else if (active === "playbooks" && typeof DemoTour.renderHelpPlaybooks === "function") {
        DemoTour.renderHelpPlaybooks(getDemoHooks(), q);
      } else if (active === "agents" && typeof DemoTour.renderHelpAgents === "function") {
        DemoTour.renderHelpAgents(getDemoHooks(), q);
      }
    }
  }

  function getDemoHooks() {
    return {
      getState: () => state,
      buildUiCtx,
      getDecisionCallbacks,
      switchTab,
      openGlobalSearch: () => {
        if (KnowledgeUI && typeof KnowledgeUI.openGlobalSearchModal === "function") {
          KnowledgeUI.openGlobalSearchModal(buildUiCtx(), getDecisionCallbacks());
        }
      },
      openSelfGraphModal: () => {
        if (DecisionUI && typeof DecisionUI.openSelfGraphModal === "function") {
          DecisionUI.openSelfGraphModal(buildUiCtx(), getDecisionCallbacks());
        }
      },
      openGemmaModal: () => openGemmaCorrelationModal(),
      openGeminiIngest: (oppId = "") => {
        if (DecisionUI && typeof DecisionUI.openGeminiIngestModal === "function") {
          DecisionUI.openGeminiIngestModal(buildUiCtx(), oppId || null, getDecisionCallbacks());
        }
      },
      reloadDecisionState: async () => {
        if (storageMode === "local-disk") {
          await syncStateFromDisk({ forceRefresh: true });
        }
        if (DecisionUI && state.selfGraph) {
          DecisionUI.syncFilterStateFromSelfGraph(state.selfGraph);
        }
        renderAll();
      },
      loadExampleProject: async () => {
        if (storageMode === "local-disk") {
          const res = await fetch("/api/decision/seed-sample", {
            method: "POST",
            headers: { "Content-Type": "application/json", "X-Aibo-Actor": "founder" },
            body: JSON.stringify({ actor: "founder" })
          });
          if (!res.ok) throw new Error(`Seed HTTP ${res.status}`);
          await syncStateFromDisk({ forceRefresh: true });
        } else {
          const resp = await fetch("./data/sample_decision_seed.json", { cache: "no-store" });
          const seedJson = await resp.json();
          state = mergeWithSeed(seedJson);
          bumpStateRevision();
          try {
            if (CacheStore) CacheStore.set("state_snapshot", state, { source: storageMode });
            if ((state.candidates || []).length <= 300) localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(state));
          } catch (_) {}
        }
        if (DecisionUI && state.selfGraph) {
          DecisionUI.syncFilterStateFromSelfGraph(state.selfGraph);
        }
        renderAll();
        setSyncPill("ok", "EXAMPLE PROJECT LOADED");
        showVentureToast("Loaded sample workspace.", "ok");
      },
      backupWorkspace: async () => {
        if (storageMode === "local-disk") {
          await fetch("/api/backup", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
        }
      },
      resetToBlankSlate: async () => {
        if (storageMode === "local-disk") {
          const res = await fetch("/api/reset", {
            method: "POST",
            headers: { "Content-Type": "application/json", "X-Aibo-Actor": "founder" },
            body: JSON.stringify({ actor: "founder" })
          });
          if (!res.ok) throw new Error(`Reset HTTP ${res.status}`);
          await syncStateFromDisk({ forceRefresh: true });
        } else {
          state = createEmptyStateShell();
          bumpStateRevision();
          try {
            if (CacheStore) CacheStore.set("state_snapshot", state, { source: storageMode });
            localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(state));
          } catch (_) {}
        }
        if (DecisionUI && state.selfGraph) {
          DecisionUI.syncFilterStateFromSelfGraph(state.selfGraph);
        }
        renderAll();
        setSyncPill("ok", "BLANK SLATE READY (0 IDEAS)");
        showVentureToast("Cleared workspace to blank slate.", "info");
      },
      openHelpQuickstart: () => openHelpGlossary(""),
      openHelpGlossaryTab: (sec = "") => openHelpGlossary(sec || "rubric")
    };
  }

  function openHelpGlossary(sectionKey = "") {
    const dlg = document.getElementById("helpGlossaryDialog");
    if (!dlg) return;
    const searchEl = document.getElementById("helpSearchInput");
    if (searchEl) searchEl.value = "";
    renderHelpGlossary("", sectionKey);
    if (DemoTour) {
      if (typeof DemoTour.renderHelpQuickstart === "function") DemoTour.renderHelpQuickstart(getDemoHooks());
      if (typeof DemoTour.renderHelpPlaybooks === "function") DemoTour.renderHelpPlaybooks(getDemoHooks(), "");
      if (typeof DemoTour.renderHelpAgents === "function") DemoTour.renderHelpAgents(getDemoHooks(), "");
    }
    const namedTabs = new Set(["quickstart", "playbooks", "agents", "glossary"]);
    if (namedTabs.has(sectionKey)) setHelpTab(sectionKey);
    else setHelpTab(sectionKey ? "glossary" : "quickstart");
    if (!dlg.open) dlg.showModal();
  }

  window.VentureOpenHelp = openHelpGlossary;
  window.VentureAppHooks = getDemoHooks;

  function updateNavCounts() {
    const focus = Engine.computeFocusMetrics(state);
    const runway = computeRunwayInfo(state.selfGraph, state.profile);
    const daysLeft = runway.daysLeft;

    document.getElementById("navTaskCount").textContent = String(
      buildUnifiedTasks(false).length
    );
    document.getElementById("navFindCount").textContent = String((state.candidates || []).length);
    const thCountEl = document.getElementById("navThoughtCount");
    if (thCountEl) thCountEl.textContent = String((state.thoughts || []).filter((t) => t.status !== "archived").length);
    const lkCountEl = document.getElementById("navLinkCount");
    if (lkCountEl) lkCountEl.textContent = String((state.ideaLinks || []).length);
    const resTotalCount = resourceGraph?.summaryKpis?.totalUnits ?? ((state.entities || []).length + getCachedResourceRepo().length);
    const resCountEl = document.getElementById("navResCount");
    if (resCountEl) resCountEl.textContent = String(resTotalCount);
    const resTabCountEl = document.getElementById("navResTabCount");
    if (resTabCountEl) resTabCountEl.textContent = String(resTotalCount);
    const ecoCountEl = document.getElementById("navEcoCount");
    if (ecoCountEl) ecoCountEl.textContent = String((state.entities || []).length);
    const grvCountEl = document.getElementById("navGraveyardCount");
    if (grvCountEl) {
      const grvCnt = (state.candidates || []).filter((c) => (c.oppStatus || (c.reviewStatus === "dismissed" ? "killed" : "exploring")) === "killed").length;
      grvCountEl.textContent = String(grvCnt);
    }
    const qSum = state.researchQueueSummary || {};
    const qActive = Number(qSum.active || 0);
    const qCountEl = document.getElementById("navQueueCount");
    if (qCountEl) qCountEl.textContent = String(qActive);
    const qMoreEl = document.getElementById("navQueueMoreCount");
    if (qMoreEl) qMoreEl.textContent = String(qActive);
    const qAlertDot = document.getElementById("navAlertDot");
    if (qAlertDot) qAlertDot.classList.toggle("hidden", !(Number(qSum.highAlerts || 0) > 0));
    document.getElementById("navDaysCount").textContent = `${daysLeft}D`;

    const gate0Pct = Math.min(100, Math.round(((focus.contacted >= 3 ? 35 : focus.contacted * 12) + Math.min(3, focus.confirmedSignals) * 22)));
    document.getElementById("headerPhaseLabel").textContent = `Gate 0 · ${focus.confirmedSignals}/3 Verified`;
    document.getElementById("headerPhasePct").textContent = `${gate0Pct}%`;
    document.getElementById("headerPhaseBar").style.width = `${gate0Pct}%`;
  }

  function renderActiveView(route = parseHashRoute()) {
    const tab = route.panelId;
    if (DecisionUI) {
      DecisionUI.renderConstraintFilterBar(buildUiCtx(), getDecisionCallbacks());
    }
    if (tab === "dashboard" && dirtyTabs.has("dashboard")) {
      dirtyTabs.delete("dashboard");
      renderOverview();
    } else if (tab === "thoughts" && KnowledgeUI) {
      dirtyTabs.delete("thoughts");
      KnowledgeUI.renderThoughtsView(buildUiCtx(), getDecisionCallbacks());
    } else if (tab === "patterns" && KnowledgeUI) {
      dirtyTabs.delete("patterns");
      KnowledgeUI.renderPatternsView(buildUiCtx(), getDecisionCallbacks());
    } else if (tab === "graveyard" && DecisionUI) {
      dirtyTabs.delete("graveyard");
      DecisionUI.renderGraveyardView(buildUiCtx(), getDecisionCallbacks());
    } else if (tab === "tasks" && dirtyTabs.has("tasks")) {
      dirtyTabs.delete("tasks");
      renderTasks();
    } else if (tab === "ideas" && dirtyTabs.has("ideas")) {
      dirtyTabs.delete("ideas");
      renderFindings();
    } else if (tab === "queue" && QueueUI) {
      dirtyTabs.delete("queue");
      QueueUI.renderQueueView(buildUiCtx(), getDecisionCallbacks());
    } else if (tab === "wiki" && WikiUI) {
      dirtyTabs.delete("wiki");
      WikiUI.renderWikiView(buildUiCtx(), getDecisionCallbacks(), route.wikiSlug || "wiki");
    } else if (tab === "telemetry" && dirtyTabs.has("telemetry")) {
      dirtyTabs.delete("telemetry");
      renderTelemetry();
    } else if (tab === "resources" && Resources) {
      dirtyTabs.delete("resources");
      Resources.renderResources(buildUiCtx(), {
        hubTab: route.resHubTab || undefined,
        selectedUnitKey: route.resUnitKey || undefined,
        highlightResourceId: route.resourceId || undefined
      });
    } else if (tab === "ecosystem" && Ecosystem && dirtyTabs.has("ecosystem")) {
      dirtyTabs.delete("ecosystem");
      Ecosystem.renderEcosystem(buildUiCtx());
    } else if (tab === "idea-detail" && IdeaDetail && activeIdeaDetailId) {
      dirtyTabs.delete("idea-detail");
      IdeaDetail.renderIdeaDetail(buildUiCtx(), activeIdeaDetailId);
    }
  }

  function renderAll() {
    syncCurrencyLabels();
    updateNavCounts();
    markAllTabsDirty();
    renderActiveView(parseHashRoute());
  }

  async function refreshResearchCursor() {
    const pill = document.getElementById("researchCursorPill");
    if (!pill) return;
    if (storageMode !== "local-disk") {
      pill.textContent = "CURSOR: START LOCAL SERVER FOR LIVE TRACKING";
      return;
    }
    try {
      const res = await fetch("/api/research-cursor", { cache: "no-store" });
      if (!res.ok) return;
      const out = await res.json();
      if (out && out.exists && out.cursor) {
        const cur = out.cursor;
        const tax = activeMeta.taxonomy || {};
        const lenses = cur.lenses || tax.lenses || [];
        const archetypes = cur.archetypes || tax.archetypes || [];
        const geos = cur.geos || tax.geos || [];
        const l = lenses[cur.nextLensIndex || 0]?.code || "L01";
        const a = archetypes[cur.nextArchetypeIndex || 0]?.code || "A1";
        const g = geos[cur.nextGeoIndex || 0]?.code || "G1";
        const done = (cur.completedCells || []).length;
        const totalCells = lenses.length && archetypes.length && geos.length ? lenses.length * archetypes.length * geos.length : 180;
        pill.textContent = `CURSOR: RUN ${cur.runCount || 0} · NEXT ${l}-${a}-${g} · ${done}/${totalCells} CELLS`;
      }
    } catch (_) {}
  }

  let sseSource = null;
  let sseSyncTimer = null;

  function connectLiveEvents() {
    if (storageMode !== "local-disk" || typeof window === "undefined" || typeof window.EventSource !== "function") return;
    if (sseSource) {
      try {
        sseSource.close();
      } catch (_) {}
      sseSource = null;
    }
    try {
      const es = new window.EventSource("/api/events");
      sseSource = es;
      es.addEventListener("connected", () => {
        setSyncPill("ok", `LIVE · SQLITE (${state.candidates.length} IDEAS)`);
      });
      es.addEventListener("db_changed", () => {
        if (sseSyncTimer) clearTimeout(sseSyncTimer);
        sseSyncTimer = setTimeout(async () => {
          const wasDirty = Boolean(DecisionUI && typeof DecisionUI.isFilterDirty === "function" && DecisionUI.isFilterDirty(state.selfGraph));
          if (CacheStore && typeof CacheStore.del === "function") {
            await CacheStore.del("state_snapshot").catch(() => {});
            await CacheStore.del("resources_snapshot").catch(() => {});
          }
          await syncStateFromDisk({ forceRefresh: true });
          const stillDirty = Boolean(DecisionUI && typeof DecisionUI.isFilterDirty === "function" && DecisionUI.isFilterDirty(state.selfGraph));
          if (DecisionUI && state.selfGraph && !wasDirty && !stillDirty) {
            DecisionUI.syncFilterStateFromSelfGraph(state.selfGraph);
          }
          renderAll();
          setSyncPill("ok", `LIVE · SQLITE (${state.candidates.length} IDEAS)`);
        }, 160);
      });
      es.onerror = () => {
        setSyncPill("warn", `RECONNECTING SSE… (${state.candidates.length} CACHED)`);
      };
    } catch (_) {}
  }

  async function boot() {
    setupColorScheme();
    setupDialogFallbacks();
    setupAccessibleValidation();
    setupNavigation();
    bindGlobalEvents();

    const [meta, serverHealth, , caps] = await Promise.all([loadMetaBundle(), checkServerHealth(), loadHygieneReport(), loadCapabilitiesManifest()]);
    activeMeta = meta || {};
    activeCapabilities = caps || null;
    Engine.configureMeta(activeMeta);
    if (Atlas && Atlas.configureMeta) Atlas.configureMeta(activeMeta);
    if (Ecosystem && Ecosystem.configureMeta) Ecosystem.configureMeta(activeMeta);
    hydrateMetaControls(activeMeta);

    activeSeed = await loadSeedBundle(serverHealth);
    const initMeta = await initStorage(serverHealth);
    if (DecisionUI && state.selfGraph) {
      DecisionUI.syncFilterStateFromSelfGraph(state.selfGraph);
    }
    renderCircuitBreaker();
    if (!window.location.hash) window.location.hash = "#/overview";
    applyRoute(false);
    syncCurrencyLabels();
    updateNavCounts();
    renderActiveView(parseHashRoute());
    document.getElementById("simDraw").value = String(Math.round(toDisplayMoney(state.profile.monthlyDraw ?? 0)));
    document.getElementById("simLifeline").value = String(Math.round(toDisplayMoney(state.profile.livingFloorMonthly ?? 3000)));
    document.getElementById("simOverhead").value = String(Math.round(toDisplayMoney(state.profile.monthlyBusinessBurn ?? 500)));
    if (state.candidates[0]) {
      loadSimulatorPreset(state.candidates[0].id);
    }

    // Background Stale-While-Revalidate sync + 30-min periodic poll for external backfills
    if (initMeta && initMeta.needsBgRevalidate && storageMode === "local-disk") {
      setSyncPill("warn", `Syncing… (${state.candidates.length} Cached)`);
      syncStateFromDisk({
        background: true,
        prevStateEtag: initMeta.prevStateEtag,
        prevResEtag: initMeta.prevResEtag
      });
    } else if (storageMode === "local-disk" && (!resourceGraph || !decisionState)) {
      Promise.all([
        !resourceGraph ? fetch("/api/resources/graph", { cache: "no-cache" }).then((r) => (r.ok ? r.json() : null)).catch(() => null) : Promise.resolve(null),
        !decisionState ? fetch("/api/decision/state", { cache: "no-cache" }).then((r) => (r.ok ? r.json() : null)).catch(() => null) : Promise.resolve(null)
      ]).then(([rgOut, dsOut]) => {
        let updated = false;
        if (rgOut && rgOut.ok && Array.isArray(rgOut.units)) {
          resourceGraph = rgOut;
          updated = true;
        }
        if (dsOut && dsOut.ok) {
          decisionState = dsOut;
          updated = true;
        }
        if (updated) {
          updateNavCounts();
          markAllTabsDirty();
          renderActiveView(parseHashRoute());
        }
      }).catch(() => {});
    }
    refreshResearchCursor();
    connectLiveEvents();
    if (bgPollTimer) clearInterval(bgPollTimer);
    let hiddenSinceMs = 0;
    const pollIfChanged = async () => {
      if (storageMode !== "local-disk") return;
      if (typeof document !== "undefined" && document.hidden) return;
      const st = await fetchServerCacheStatus();
      const cached = CacheStore ? await CacheStore.get("state_snapshot") : null;
      if (st?.stateEtag && cached?.etag !== st.stateEtag) {
        syncStateFromDisk({ background: true, prevStateEtag: cached?.etag });
      }
    };
    bgPollTimer = setInterval(pollIfChanged, CACHE_TTL_MS);
    if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
      document.addEventListener("visibilitychange", () => {
        if (document.hidden) {
          hiddenSinceMs = Date.now();
        } else if (hiddenSinceMs && Date.now() - hiddenSinceMs >= 60000) {
          hiddenSinceMs = 0;
          pollIfChanged();
        }
      });
    }
  }

  boot();
})();
