(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory(true);
  } else {
    root.VentureEngine = factory(false);
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function (isNode) {
  "use strict";

  const KNOCKOUTS = [];
  const RUBRIC = [];
  const EVIDENCE_TIERS = {};
  const BUYER_STAGES = [];
  const PROFILE_DEFAULTS = {};
  const PROFILE_MISMATCH_RULES = [];
  const LIMIT_POLICY = {};
  const CAPITAL_BREACH_CURVE = {};
  const BUDGET_TRANCHES = [];
  const NON_TRANCHE_GATES = [];
  const UNIT_ECON_DEFAULTS = {};
  const VOLUME_SANITY_POLICY = {};
  const FOCUS_METRICS_POLICY = {};
  const MOM_TEST_GATE = {};
  const SCORING_HEURISTICS = {};
  const VERDICT_POLICIES = {};
  const TAXONOMY = {};
  const ECOSYSTEM_RULES = {};
  const NARRATIVE_POLICY = {};
  const CURRENCY_CONFIG = {
    symbol: "$",
    code: "USD",
    locale: "en-US",
    scaleDivisor: 1000,
    scaleSuffix: "k"
  };
  const DEFAULT_RESOURCE_POLICY = {
    version: "1.0.0",
    enforceOnIngest: true,
    requireCapexItemsWhenCapexPositive: true,
    requireBomItemsWhenBomPositive: true,
    allowLegacyWithoutResources: true,
    reconcileIngestMaxDeltaRatio: 0.20,
    reconcileIngestMinTolerance: 100,
    reconcileIngestBomMinTolerance: 50,
    coherenceWarnDeltaRatio: 0.05,
    coherenceWarnMinTolerance: 50,
    coherenceWarnBomMinTolerance: 25,
    validCategories: ["equipment", "raw_material", "component", "working_capital"],
    validExpenseGroups: ["capex", "bom", "working_capital"]
  };
  const RESOURCE_POLICY = { ...DEFAULT_RESOURCE_POLICY };

  let loadedMeta = null;

  function replaceArrayInPlace(target, next) {
    target.splice(0, target.length, ...(Array.isArray(next) ? next : []));
  }

  function replaceObjectInPlace(target, next) {
    for (const key of Object.keys(target)) {
      delete target[key];
    }
    if (next && typeof next === "object") {
      Object.assign(target, next);
    }
  }

  function configureMeta(meta) {
    if (!meta || typeof meta !== "object") return;
    loadedMeta = meta;

    const fc = meta.founderConstraints || {};
    const ko = meta.knockouts || {};
    const rb = meta.rubric || {};
    const tax = meta.taxonomy || {};

    replaceObjectInPlace(CURRENCY_CONFIG, {
      symbol: "$",
      code: "USD",
      locale: "en-US",
      scaleDivisor: 1000,
      scaleSuffix: "k",
      ...(fc.currency && typeof fc.currency === "object" ? fc.currency : {})
    });

    replaceArrayInPlace(KNOCKOUTS, ko.knockouts || []);
    replaceObjectInPlace(LIMIT_POLICY, ko.limitPolicy || {});

    replaceArrayInPlace(RUBRIC, rb.rubric || []);
    replaceObjectInPlace(EVIDENCE_TIERS, rb.evidenceTiers || {});
    replaceArrayInPlace(BUYER_STAGES, rb.buyerStages || []);
    replaceObjectInPlace(FOCUS_METRICS_POLICY, rb.focusMetricsPolicy || {});
    replaceObjectInPlace(MOM_TEST_GATE, rb.momTestGate || {});
    replaceObjectInPlace(SCORING_HEURISTICS, rb.scoringHeuristics || {});
    replaceObjectInPlace(VERDICT_POLICIES, rb.verdictPolicies || {});

    replaceObjectInPlace(PROFILE_DEFAULTS, fc.profileDefaults || {});
    replaceArrayInPlace(PROFILE_MISMATCH_RULES, fc.profileMismatchRules || []);
    replaceObjectInPlace(CAPITAL_BREACH_CURVE, fc.capitalBreachCurve || {});
    replaceArrayInPlace(BUDGET_TRANCHES, fc.budgetTranches || []);
    replaceArrayInPlace(NON_TRANCHE_GATES, fc.nonTrancheLedgerGates || []);
    replaceObjectInPlace(UNIT_ECON_DEFAULTS, fc.unitEconDefaults || {});
    replaceObjectInPlace(VOLUME_SANITY_POLICY, fc.volumeSanityPolicy || {});
    replaceObjectInPlace(RESOURCE_POLICY, {
      ...DEFAULT_RESOURCE_POLICY,
      ...(fc.resourcePolicy && typeof fc.resourcePolicy === "object" ? fc.resourcePolicy : {})
    });
    replaceObjectInPlace(TAXONOMY, tax || {});
    replaceObjectInPlace(ECOSYSTEM_RULES, meta.ecosystemRules || {});
    replaceObjectInPlace(NARRATIVE_POLICY, meta.narrativePolicy || {});
  }

  if (isNode) {
    const fs = require("fs");
    const path = require("path");
    const metaDir = path.join(__dirname, "meta");
    const readMetaJson = (filename) => JSON.parse(fs.readFileSync(path.join(metaDir, filename), "utf8"));
    const tplPath = path.join(metaDir, "circuit_templates.json");
    const circuitTemplates = fs.existsSync(tplPath)
      ? readMetaJson("circuit_templates.json")
      : { version: "1.0.0", templates: [] };
    configureMeta({
      founderConstraints: readMetaJson("founder_constraints.json"),
      knockouts: readMetaJson("knockouts.json"),
      rubric: readMetaJson("rubric.json"),
      coherenceRules: readMetaJson("coherence_rules.json"),
      ecosystemRules: readMetaJson("ecosystem_rules.json"),
      taxonomy: readMetaJson("taxonomy.json"),
      narrativePolicy: readMetaJson("narrative_policy.json"),
      circuitTemplates
    });
  }

  function getMeta() {
    return loadedMeta;
  }

  function getCurrencyConfig() {
    return { ...CURRENCY_CONFIG };
  }

  function clamp(num, min, max) {
    const n = Number(num);
    if (!Number.isFinite(n)) return min;
    return Math.min(max, Math.max(min, n));
  }

  function pyRound(value, decimals = 0) {
    const n = Number(value);
    if (!Number.isFinite(n)) return 0;
    const d = Math.trunc(Number(decimals) || 0);
    if (n === 0) return 0;
    const neg = n < 0;
    const abs = neg ? -n : n;

    let e = Math.floor(Math.log2(abs)) - 52;
    if (e < -1074) e = -1074;
    const pow2 = (exp) => {
      if (exp >= -1022 && exp <= 1023) return Math.pow(2, exp);
      if (exp < -1022) return Math.pow(2, -1022) * Math.pow(2, exp + 1022);
      return Math.pow(2, 1023) * Math.pow(2, exp - 1023);
    };
    while (e < 971 && abs >= pow2(e + 53)) e++;
    while (e > -1074 && abs < pow2(e + 52)) e--;
    if (e >= 0 && d >= 0) return n;

    const m = e < -1022
      ? Math.round((abs * Math.pow(2, 53)) * pow2(-(e + 53)))
      : Math.round(abs * pow2(-e));

    let num = BigInt(m);
    let den = 1n;
    if (e >= 0) num <<= BigInt(e);
    else den <<= BigInt(-e);

    if (d >= 0) num *= 10n ** BigInt(d);
    else den *= 10n ** BigInt(-d);

    let q = num / den;
    const rem = num % den;
    const cmp = rem * 2n;
    if (cmp > den || (cmp === den && (q & 1n) === 1n)) {
      q += 1n;
    }
    if (q === 0n) return 0;
    let out;
    if (d === 0) out = Number(q);
    else if (d > 0) out = Number(`${q}e-${d}`);
    else out = Number(`${q}e${-d}`);
    return neg ? -out : out;
  }

  function resolveProfile(profile) {
    return { ...PROFILE_DEFAULTS, ...(profile && typeof profile === "object" ? profile : {}) };
  }

  function detectProfileMismatchDetails(candidate, profile) {
    const details = [];
    const p = resolveProfile(profile);
    const flags = (candidate && candidate.flags) || {};

    for (const rule of PROFILE_MISMATCH_RULES) {
      if (!rule || !rule.flag || !flags[rule.flag]) continue;
      if (rule.whenProfile === null || rule.whenProfile === undefined) {
        details.push({ flag: rule.flag, message: String(rule.message || rule.flag) });
        continue;
      }
      const cond = rule.whenProfile;
      const matches = Object.keys(cond).every((field) => {
        const allowed = cond[field];
        return Array.isArray(allowed) ? allowed.includes(p[field]) : p[field] === allowed;
      });
      if (matches) {
        details.push({ flag: rule.flag, message: String(rule.message || rule.flag) });
      }
    }
    return details;
  }

  function detectProfileMismatches(candidate, profile) {
    return detectProfileMismatchDetails(candidate, profile).map((d) => d.message);
  }

  function classifyLimitStatus(candidate, profile) {
    const reasons = [];
    const c = candidate || {};
    const knockouts = c.knockouts || {};
    const econ = c.econ || {};

    const requireAllKnockouts = LIMIT_POLICY.requireAllKnockoutsPass !== false;
    if (requireAllKnockouts) {
      const failed = KNOCKOUTS.length
        ? KNOCKOUTS.some((k) => knockouts[k.id] === false)
        : Object.values(knockouts).some((v) => v === false);
      if (failed) reasons.push("KNOCKOUT_FAILED");
    }

    const requireZeroMismatches = LIMIT_POLICY.requireZeroProfileMismatches !== false;
    if (requireZeroMismatches) {
      const mismatches = detectProfileMismatches(c, profile);
      if (mismatches.length > 0) reasons.push("PROFILE_MISMATCH");
    }

    const maxCapex = Number(LIMIT_POLICY.maxInLimitCapex ?? CAPITAL_BREACH_CURVE.baselineCap ?? 25000);
    const maxCapitalAtRisk = Number(
      LIMIT_POLICY.maxInLimitCapitalAtRisk ?? CAPITAL_BREACH_CURVE.baselineCap ?? 25000
    );

    const capex = Math.max(0, Number(econ.capex || 0));
    const initialInventory = Math.max(0, Number(econ.initialInventory || 0));
    if (capex > maxCapex) {
      reasons.push("CAPEX_ABOVE_CAP");
    }
    if (capex + initialInventory > maxCapitalAtRisk) {
      reasons.push("CAPITAL_AT_RISK_ABOVE_CAP");
    }

    const explicitFlag =
      c.outOfLimits === true ||
      (Array.isArray(c.limitReasons) && c.limitReasons.includes("EXPLICIT_OUT_OF_LIMITS"));
    if (explicitFlag) {
      reasons.push("EXPLICIT_OUT_OF_LIMITS");
    }

    return {
      limitStatus: reasons.length > 0 ? "OUT_OF_LIMITS" : "IN_LIMITS",
      limitReasons: reasons
    };
  }

  function computeCapitalCeiling(rawScore, evidenceLevel, baselineCapOverride) {
    const ovr =
      baselineCapOverride !== undefined &&
      baselineCapOverride !== null &&
      baselineCapOverride !== "" &&
      Number.isFinite(Number(baselineCapOverride)) &&
      Number(baselineCapOverride) > 0
        ? Number(baselineCapOverride)
        : null;
    const baselineCap = ovr !== null ? ovr : Number(CAPITAL_BREACH_CURVE.baselineCap ?? 25000);
    const threshold = Number(CAPITAL_BREACH_CURVE.rawScoreThreshold ?? 85);
    const maxScore = Number(CAPITAL_BREACH_CURVE.maxScore ?? 100);
    const mult = Number(CAPITAL_BREACH_CURVE.multiplier ?? 1.5);
    const exp = Number(CAPITAL_BREACH_CURVE.exponent ?? 2.2);
    const reqLevel = Number(CAPITAL_BREACH_CURVE.requiredEvidenceLevel ?? 4);
    const reqCode = CAPITAL_BREACH_CURVE.requiredEvidenceCode || "L4";

    const s = Math.min(maxScore, Math.max(0, Number(rawScore) || 0));
    let theoreticalCeiling = baselineCap;
    if (s > threshold && maxScore > threshold) {
      const ratio = (s - threshold) / (maxScore - threshold);
      theoreticalCeiling = pyRound(baselineCap * (1 + mult * Math.pow(ratio, exp)));
    }
    const unlockedCeiling = Number(evidenceLevel) >= reqLevel ? theoreticalCeiling : baselineCap;
    return {
      baselineCap,
      theoreticalCeiling,
      unlockedCeiling,
      breachAllowed: unlockedCeiling > baselineCap,
      requiresLevel: reqCode
    };
  }

  function getCapitalStepSize(totalCap, scaleDivisorOverride) {
    const div = Number(scaleDivisorOverride || CURRENCY_CONFIG.scaleDivisor || 1000);
    const configuredMin = Number(CURRENCY_CONFIG.minCapitalStep || 0);
    const minStep = scaleDivisorOverride
      ? Math.max(500, Math.round(div / 2))
      : (configuredMin > 0 ? configuredMin : Math.max(500, Math.round(div / 2)));
    const cap = Math.max(0, Number(totalCap) || 0);
    const propStep = Math.round((cap / 50) / minStep) * minStep;
    return Math.max(minStep, propStep);
  }

  function scaleBudgetTranches(totalCap, trancheDefs, scaleDivisorOverride) {
    const defs = Array.isArray(trancheDefs) && trancheDefs.length ? trancheDefs : BUDGET_TRANCHES;
    if (!defs.length) return [];
    const cap = Math.max(0, Number(totalCap) || 0);
    const baseSum = defs.reduce((acc, tr) => acc + Math.max(0, Number(tr.cap) || 0), 0);
    if (baseSum <= 0 || Math.round(cap) === Math.round(baseSum)) {
      return defs.map((tr) => ({ ...tr, cap: Math.max(0, Number(tr.cap) || 0) }));
    }
    const step = getCapitalStepSize(cap, scaleDivisorOverride);
    let remaining = cap;
    return defs.map((tr, idx) => {
      if (idx === defs.length - 1) {
        return { ...tr, cap: Math.max(0, Math.round(remaining)) };
      }
      const raw = cap * (Math.max(0, Number(tr.cap) || 0) / baseSum);
      let scaled = Math.round(raw / step) * step;
      if (raw > 0 && scaled < step && cap >= step * defs.length) {
        scaled = step;
      }
      scaled = Math.min(remaining, Math.max(0, scaled));
      remaining -= scaled;
      return { ...tr, cap: scaled };
    });
  }

  function computeRawScore(candidate) {
    const scores = (candidate && candidate.scores) || {};
    let commercial = 0;
    let execution = 0;
    let defensibility = 0;

    for (const item of RUBRIC) {
      const v = clamp(scores[item.key] ?? 0, 0, item.max);
      if (String(item.group || "").startsWith("Commercial")) commercial += v;
      else if (String(item.group || "").startsWith("Execution")) execution += v;
      else defensibility += v;
    }

    const total = Math.round(commercial + execution + defensibility);
    return { total, commercial, execution, defensibility };
  }

  function isMomTestVerified(buyer) {
    if (!buyer) return false;
    const bypassStages = Array.isArray(MOM_TEST_GATE.bypassStages) ? MOM_TEST_GATE.bypassStages : ["Pilot / LOI"];
    if (bypassStages.includes(buyer.status)) return true;
    const proofKeys = Array.isArray(MOM_TEST_GATE.proofKeys)
      ? MOM_TEST_GATE.proofKeys
      : ["pastBehavior", "spendConfirmed", "concreteCommitment"];
    const requiredProofs = Number(MOM_TEST_GATE.requiredProofs ?? 2);
    const mt = buyer.momTest || {};
    const passCount = proofKeys.reduce((acc, k) => acc + (mt[k] ? 1 : 0), 0);
    return passCount >= requiredProofs;
  }

  function computeEvidenceLevel(candidate, buyers, experiments) {
    const linkedBuyers = (buyers || []).filter((b) => b.candidateId === candidate.id);
    const linkedExps = (experiments || []).filter((e) => e.candidateId === candidate.id);

    const contactedCount = linkedBuyers.filter((b) => b.status && b.status !== "Not Sent").length;
    const claimedPainOrSpec = linkedBuyers.filter(
      (b) => b.status === "Pain Confirmed" || b.status === "Spec & Price Confirmed"
    );
    const softCompliments = claimedPainOrSpec.filter((b) => !isMomTestVerified(b)).length;

    const painConfirmedCount = linkedBuyers.filter(
      (b) =>
        (b.status === "Pain Confirmed" || b.status === "Spec & Price Confirmed" || b.status === "Pilot / LOI") &&
        isMomTestVerified(b)
    ).length;
    const specConfirmedCount = linkedBuyers.filter(
      (b) => (b.status === "Spec & Price Confirmed" || b.status === "Pilot / LOI") && isMomTestVerified(b)
    ).length;
    const pilotSignedCount = linkedBuyers.filter((b) => b.status === "Pilot / LOI").length;

    const passedExps = linkedExps.filter((e) => e.status === "Passed").length;
    const killedExps = linkedExps.filter((e) => e.status === "Killed").length;

    const fallbackTier = (code, level, cap) =>
      EVIDENCE_TIERS[code] || { level, code, cap, label: code, short: code, kbLocked: level < 2 };

    let tier = fallbackTier("L0", 0, 25);
    if (pilotSignedCount >= 1) {
      tier = fallbackTier("L4", 4, 100);
    } else if (specConfirmedCount >= 3 || (specConfirmedCount >= 2 && passedExps >= 1)) {
      tier = fallbackTier("L3", 3, 85);
    } else if (painConfirmedCount >= 2 || (painConfirmedCount >= 1 && passedExps >= 1)) {
      tier = fallbackTier("L2", 2, 65);
    } else if (candidate.deskPriceVerified === true || passedExps >= 1) {
      tier = fallbackTier("L1", 1, 45);
    }

    return {
      ...tier,
      counts: {
        linkedBuyers: linkedBuyers.length,
        contacted: contactedCount,
        painConfirmed: painConfirmedCount,
        specConfirmed: specConfirmedCount,
        pilotSigned: pilotSignedCount,
        softCompliments,
        passedExps,
        killedExps
      }
    };
  }

  function parseTimeToCashDays(timeToCash, defaultDays = 90) {
    const m = String(timeToCash || "").match(/\d+/);
    if (m) return Math.max(1, parseInt(m[0], 10));
    return Number(defaultDays);
  }

  function parseCellParts(parametricCell) {
    const s = String(parametricCell || "").trim().toUpperCase();
    const m = s.match(/^(L\d{2})-(A\d)-(G\d)$/);
    if (m) return [m[1], m[2], m[3]];
    const parts = s.split("-");
    const lens = parts.length >= 1 && parts[0].startsWith("L") ? parts[0] : "";
    const arch = parts.length >= 2 && parts[1].startsWith("A") ? parts[1] : "";
    const geo = parts.length >= 3 && parts[2].startsWith("G") ? parts[2] : "";
    return [lens, arch, geo];
  }

  function parseMaxCurrencyToken(text, secondaryRate = 1.0) {
    let best = 0.0;
    const re = /(\$|€|£|USD|EUR|GBP)\s*([\d,]+(?:\.\d+)?)\s*([KkMm])?/gi;
    const str = String(text || "");
    let m;
    while ((m = re.exec(str)) !== null) {
      const cur = m[1];
      const numS = m[2];
      const suf = (m[3] || "").toLowerCase();
      let v = parseFloat(numS.replace(/,/g, ""));
      if (!Number.isFinite(v)) continue;
      if (suf === "k") v *= 1000.0;
      else if (suf === "m") v *= 1000000.0;
      if (cur !== "$" && cur.toUpperCase() !== "USD") {
        v *= Number(secondaryRate);
      }
      if (v > best) best = v;
    }
    return best;
  }

  function parseGate0Cost(gate0Str, capex = 0.0, k5 = true, parsingCfg = {}) {
    const cfg = parsingCfg || {};
    const defaultG0 = Number(cfg.defaultGate0Cost ?? 1000);
    const secRate = Number(cfg.secondaryCurrencyRate ?? 1.0);
    const copyRatio = Number(cfg.gate0CapexCopyThresholdRatio ?? 0.90);
    const minCapex = Number(cfg.gate0CapexCopyMinCapex ?? 1000);
    const fallbackFrac = Number(cfg.gate0CapexCopyFallbackFraction ?? 0.25);
    const fallbackCap = Number(cfg.gate0CapexCopyFallbackCap ?? 1000);

    const lead = String(gate0Str || "").split("(")[0].trim();
    const isSecondary = /€|£|\bEUR\b|\bGBP\b/i.test(lead);
    const pat = /(?:\$|€|£|USD|EUR|GBP)?\s*([\d,]+(?:\.\d+)?)\s*([KkMm])?(?:\s*[-–—to]+\s*(?:\$|€|£|USD|EUR|GBP)?\s*([\d,]+(?:\.\d+)?)\s*([KkMm])?)?/;
    const m = lead.match(pat);

    const scale = (numS, suf) => {
      let v = parseFloat(String(numS).replace(/,/g, ""));
      const sl = String(suf || "").toLowerCase();
      if (sl === "k") v *= 1000.0;
      else if (sl === "m") v *= 1000000.0;
      if (isSecondary) v *= secRate;
      return v;
    };

    let parsed;
    if (m && m[1]) {
      const v1 = scale(m[1], m[2]);
      if (m[3]) {
        const v2 = scale(m[3], m[4]);
        parsed = (v1 + v2) / 2.0;
      } else {
        parsed = v1;
      }
    } else {
      parsed = defaultG0;
    }

    let isCopyWarn = false;
    let eff = parsed;
    if (capex > minCapex && parsed >= capex * copyRatio) {
      isCopyWarn = true;
      const rawFb = capex * fallbackFrac;
      eff = k5 !== false ? Math.min(rawFb, fallbackCap) : rawFb;
    }

    return [pyRound(parsed), pyRound(eff), isCopyWarn];
  }

  function computeUnitEconomics(paramsOrEcon, profileArg, unitsOverride) {
    const p = paramsOrEcon || {};
    const hasExplicitLegacyBurn =
      arguments.length === 1 &&
      p &&
      typeof p === "object" &&
      ("personalDraw" in p || "fixedOverhead" in p);

    const prof = resolveProfile(profileArg);
    const defaultLiq = Number(UNIT_ECON_DEFAULTS.liquidationPct ?? 50);
    const defaultScrap = Number(UNIT_ECON_DEFAULTS.scrapPct ?? 5);
    const defaultLiving = Number(prof.livingFloorMonthly ?? PROFILE_DEFAULTS.livingFloorMonthly ?? 3000);
    const defaultTarget = Number(prof.targetIncomeMonthly ?? PROFILE_DEFAULTS.targetIncomeMonthly ?? 6000);
    const workingDays = Number(UNIT_ECON_DEFAULTS.workingDaysPerMonth ?? 22);
    const distressLossFrac = Number(UNIT_ECON_DEFAULTS.distressLossPct ?? 50) / 100;

    let personalDraw;
    let fixedOverhead;
    let livingFloorMonthly;
    let targetIncomeMonthly;

    if (hasExplicitLegacyBurn) {
      personalDraw = Math.max(0, Number(p.personalDraw) || 0);
      fixedOverhead = Math.max(0, Number(p.fixedOverhead) || 0);
      livingFloorMonthly = Math.max(0, Number(p.livingFloorMonthly ?? defaultLiving) || 0);
      targetIncomeMonthly = Math.max(0, Number(p.targetIncomeMonthly ?? defaultTarget) || 0);
    } else {
      personalDraw = Math.max(0, Number(prof.monthlyDraw ?? prof.personalDraw ?? p.personalDraw ?? 0) || 0);
      fixedOverhead = Math.max(0, Number(prof.monthlyBusinessBurn ?? prof.fixedOverhead ?? p.fixedOverhead ?? 500) || 0);
      livingFloorMonthly = Math.max(0, Number(prof.livingFloorMonthly ?? p.livingFloorMonthly ?? defaultLiving) || 0);
      targetIncomeMonthly = Math.max(0, Number(prof.targetIncomeMonthly ?? p.targetIncomeMonthly ?? defaultTarget) || 0);
    }

    const sellPrice = Math.max(0, Number(p.sellPrice) || 0);
    const landedBom = Math.max(0, Number(p.landedBom) || 0);
    const outsourcedMfg = Math.max(0, Number(p.outsourcedMfg) || 0);
    const pkgShip = Math.max(0, Number(p.pkgShip) || 0);
    const scrapPct = clamp(p.scrapPct ?? defaultScrap, 0, 50);
    const capex = Math.max(0, Number(p.capex) || 0);
    const initialInventory = Math.max(0, Number(p.initialInventory) || 0);
    const liquidationPct = clamp(p.liquidationPct ?? defaultLiq, 0, 100);
    const targetMonthlyUnits = Math.max(
      0,
      Number(unitsOverride !== undefined && unitsOverride !== null ? unitsOverride : (p.targetMonthlyUnits || 0))
    );

    const monthlyFixedBurn = personalDraw + fixedOverhead;
    const livingFloorBurn = Math.max(monthlyFixedBurn, fixedOverhead + livingFloorMonthly);
    const targetIncomeBurn = Math.max(livingFloorBurn, fixedOverhead + targetIncomeMonthly);
    const directCost = landedBom + outsourcedMfg + pkgShip;
    const scrapWarranty = directCost * (scrapPct / 100);
    const variableCost = pyRound(directCost + scrapWarranty);
    const contributionMargin = pyRound(sellPrice - variableCost);
    const grossMarginPct = sellPrice > 0 ? pyRound((contributionMargin / sellPrice) * 100, 1) : 0;

    const breakEvenUnitsMo = contributionMargin > 0 ? Math.ceil(monthlyFixedBurn / contributionMargin) : null;
    const livingBreakEvenUnitsMo = contributionMargin > 0 ? Math.ceil(livingFloorBurn / contributionMargin) : null;
    const targetIncomeUnitsMo = contributionMargin > 0 ? Math.ceil(targetIncomeBurn / contributionMargin) : null;
    const breakEvenUnitsDay = breakEvenUnitsMo !== null ? pyRound(breakEvenUnitsMo / workingDays, 2) : null;
    const growth2xUnitsMo = contributionMargin > 0 ? Math.ceil((2 * monthlyFixedBurn) / contributionMargin) : null;

    const monthlySurplus = targetMonthlyUnits * contributionMargin - monthlyFixedBurn;
    const livingMonthlySurplus = targetMonthlyUnits * contributionMargin - livingFloorBurn;
    const targetIncomeSurplus = targetMonthlyUnits * contributionMargin - targetIncomeBurn;
    const defaultAliveStatus =
      contributionMargin <= 0
        ? "BURNING"
        : targetIncomeSurplus >= 0
          ? "SAFE_TARGET"
          : livingMonthlySurplus >= 0
            ? "LIVING_FLOOR"
            : monthlySurplus >= 0
              ? "OP_ALIVE_ONLY"
              : "BURNING";
    const capexPaybackMonths =
      capex === 0 ? 0 : monthlySurplus > 0 ? pyRound(capex / monthlySurplus, 1) : null;

    const totalCapitalAtRisk = capex + initialInventory;
    const recoverableAmount = pyRound(totalCapitalAtRisk * (liquidationPct / 100));
    const maxUnrecoverableLoss = pyRound(totalCapitalAtRisk - recoverableAmount);
    const distressLossAt50Pct = pyRound(totalCapitalAtRisk * distressLossFrac);
    const annualNetSurplus = pyRound(monthlySurplus * 12);
    const annualRecurring = pyRound(Math.max(0, Number(p.annualRecurring || 0)));
    const year1TotalSurplus = annualNetSurplus + annualRecurring;
    const highTicketThresh = Number(VOLUME_SANITY_POLICY.highTicketThreshold ?? 2000);
    const isLowTicketHardware = Boolean(sellPrice > 0 && sellPrice < highTicketThresh && landedBom > 0);
    const asymmetryRatio =
      maxUnrecoverableLoss > 0
        ? pyRound(annualNetSurplus / maxUnrecoverableLoss, 2)
        : annualNetSurplus > 0
          ? 99
          : 0;

    return {
      monthlyFixedBurn,
      livingFloorMonthly,
      livingFloorBurn,
      targetIncomeMonthly,
      targetIncomeBurn,
      variableCost,
      contributionMargin,
      grossMarginPct,
      breakEvenUnitsMo,
      livingBreakEvenUnitsMo,
      targetIncomeUnitsMo,
      breakEvenUnitsDay,
      growth2xUnitsMo,
      monthlySurplus: pyRound(monthlySurplus),
      livingMonthlySurplus: pyRound(livingMonthlySurplus),
      targetIncomeSurplus: pyRound(targetIncomeSurplus),
      defaultAliveStatus,
      capexPaybackMonths,
      totalCapitalAtRisk,
      recoverableAmount,
      maxUnrecoverableLoss,
      distressLossAt50Pct,
      annualNetSurplus,
      annualRecurring,
      year1TotalSurplus,
      isLowTicketHardware,
      asymmetryRatio
    };
  }

  const RESOURCE_CATEGORY_ALIASES = {
    equipment: "equipment",
    capex: "equipment",
    tooling: "equipment",
    fixture: "equipment",
    instrument: "equipment",
    raw_material: "raw_material",
    "raw material": "raw_material",
    "raw-material": "raw_material",
    material: "raw_material",
    raw: "raw_material",
    stock: "raw_material",
    sheet: "raw_material",
    billet: "raw_material",
    component: "component",
    part: "component",
    module: "component",
    ots: "component",
    electronics: "component",
    fastener: "component",
    subscription: "component",
    service: "component",
    working_capital: "working_capital",
    "working capital": "working_capital",
    "working-capital": "working_capital",
    inventory: "working_capital",
    workingcapital: "working_capital",
    buffer: "working_capital",
    facility: "facility",
    warehouse: "facility",
    lab: "facility",
    workshop: "facility",
    space: "facility",
    capital_facility: "capital_facility",
    credit_line: "capital_facility",
    loan: "capital_facility",
    lease: "capital_facility",
    financing: "capital_facility",
    capital: "capital_facility",
    grant_credit: "grant_credit",
    grant: "grant_credit",
    subsidy: "grant_credit",
    cloud_credit: "grant_credit",
    rebate: "grant_credit",
    payment_rail: "payment_rail",
    payment: "payment_rail",
    escrow: "payment_rail",
    billing: "payment_rail",
    merchant: "payment_rail",
    software_api: "software_api",
    software: "software_api",
    saas: "software_api",
    api: "software_api",
    sdk: "software_api",
    cloud: "software_api",
    dataset: "software_api",
    tool: "software_api",
    service_capability: "service_capability",
    logistics: "service_capability",
    "3pl": "service_capability",
    fulfillment: "service_capability",
    machining: "service_capability",
    consulting: "service_capability",
    certification: "certification",
    cert: "certification",
    audit: "certification",
    compliance: "certification",
    insurance: "certification",
    baa: "certification",
    license: "certification"
  };

  function sha1Hex(str) {
    const s = String(str || "");
    const bytes = [];
    for (let i = 0; i < s.length; i++) {
      let cp = s.codePointAt(i);
      if (cp > 0xffff) i++;
      if (cp < 0x80) {
        bytes.push(cp);
      } else if (cp < 0x800) {
        bytes.push(0xc0 | (cp >> 6), 0x80 | (cp & 0x3f));
      } else if (cp < 0x10000) {
        bytes.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
      } else {
        bytes.push(
          0xf0 | (cp >> 18),
          0x80 | ((cp >> 12) & 0x3f),
          0x80 | ((cp >> 6) & 0x3f),
          0x80 | (cp & 0x3f)
        );
      }
    }
    const bitLen = bytes.length * 8;
    bytes.push(0x80);
    while ((bytes.length % 64) !== 56) bytes.push(0);
    const hiLen = Math.floor(bitLen / 0x100000000);
    const loLen = bitLen >>> 0;
    bytes.push(
      (hiLen >>> 24) & 0xff, (hiLen >>> 16) & 0xff, (hiLen >>> 8) & 0xff, hiLen & 0xff,
      (loLen >>> 24) & 0xff, (loLen >>> 16) & 0xff, (loLen >>> 8) & 0xff, loLen & 0xff
    );

    const rotl = (n, bits) => ((n << bits) | (n >>> (32 - bits))) >>> 0;
    let h0 = 0x67452301;
    let h1 = 0xefcdab89;
    let h2 = 0x98badcfe;
    let h3 = 0x10325476;
    let h4 = 0xc3d2e1f0;
    const w = new Array(80);

    for (let offset = 0; offset < bytes.length; offset += 64) {
      for (let t = 0; t < 16; t++) {
        const j = offset + t * 4;
        w[t] = ((bytes[j] << 24) | (bytes[j + 1] << 16) | (bytes[j + 2] << 8) | bytes[j + 3]) >>> 0;
      }
      for (let t = 16; t < 80; t++) {
        w[t] = rotl(w[t - 3] ^ w[t - 8] ^ w[t - 14] ^ w[t - 16], 1);
      }
      let a = h0;
      let b = h1;
      let c = h2;
      let d = h3;
      let e = h4;
      for (let t = 0; t < 80; t++) {
        let f, k;
        if (t < 20) {
          f = (b & c) | ((~b) & d);
          k = 0x5a827999;
        } else if (t < 40) {
          f = b ^ c ^ d;
          k = 0x6ed9eba1;
        } else if (t < 60) {
          f = (b & c) | (b & d) | (c & d);
          k = 0x8f1bbcdc;
        } else {
          f = b ^ c ^ d;
          k = 0xca62c1d6;
        }
        const temp = (rotl(a, 5) + f + e + k + w[t]) >>> 0;
        e = d;
        d = c;
        c = rotl(b, 30);
        b = a;
        a = temp;
      }
      h0 = (h0 + a) >>> 0;
      h1 = (h1 + b) >>> 0;
      h2 = (h2 + c) >>> 0;
      h3 = (h3 + d) >>> 0;
      h4 = (h4 + e) >>> 0;
    }
    return [h0, h1, h2, h3, h4].map((x) => x.toString(16).padStart(8, "0")).join("");
  }

  function canonicalizeResourceCategory(category, defaultCat = "component") {
    const raw = String(category || "").trim().toLowerCase();
    if (!raw) return defaultCat;
    if (RESOURCE_CATEGORY_ALIASES[raw]) return RESOURCE_CATEGORY_ALIASES[raw];
    const norm = raw.replace(/[\s-]+/g, "_");
    if (RESOURCE_CATEGORY_ALIASES[norm]) return RESOURCE_CATEGORY_ALIASES[norm];
    return defaultCat;
  }

  function inferResourceDomain(category, explicitDomain = "") {
    const exp = String(explicitDomain || "").trim().toLowerCase();
    if (["physical", "financial", "digital", "operational"].includes(exp)) return exp;
    const cat = canonicalizeResourceCategory(category, "component");
    if (["working_capital", "capital_facility", "grant_credit", "payment_rail"].includes(cat)) return "financial";
    if (cat === "software_api") return "digital";
    if (["service_capability", "certification"].includes(cat)) return "operational";
    return "physical";
  }

  function classifyEntityRoleGroup(role, metaArg = null) {
    const r = String(role || "").trim();
    const m = metaArg || (typeof getMeta === "function" ? getMeta() : null);
    const groups = m && m.ecosystemRules && m.ecosystemRules.roleGroups;
    if (groups && typeof groups === "object") {
      for (const gkey of ["demand", "finance", "supply_chain", "enabling", "supply"]) {
        if (Array.isArray(groups[gkey]) && groups[gkey].includes(r)) return gkey;
      }
    }
    const low = r.toLowerCase();
    if (["buyer", "customer", "client"].includes(low)) return "demand";
    if (["financial provider", "financial_provider", "lender", "investor"].includes(low)) return "finance";
    if (["supply chain manager", "supply_chain_manager"].includes(low)) return "supply_chain";
    if (["partner", "advisor", "auditor"].includes(low)) return "enabling";
    return "supply";
  }

  function normalizeCapabilityKey(name, direction = "provides") {
    const d = String(direction || "provides").trim().toLowerCase();
    const cleanDir = d === "needs" ? "needs" : "provides";
    const cleanName = String(name || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    return `${cleanDir}::${cleanName}`;
  }

  function normalizeResourceKey(name, category = "component") {
    const cleanName = String(name || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    const cleanCat = canonicalizeResourceCategory(category, "component");
    return `${cleanCat}::${cleanName}`;
  }

  function slugifyResourceId(name, category = "component") {
    const normKey = normalizeResourceKey(name, category);
    let base = String(name || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
    base = base.slice(0, 48).replace(/-+$/g, "") || "item";
    const hash6 = sha1Hex(normKey).slice(0, 6);
    return `res-${base}-${hash6}`;
  }

  const VALID_DATA_PROVENANCES = ["ai_ballpark", "url_scraped", "vendor_quote", "buyer_confirmed"];

  function normalizeDataProvenance(value, defaultVal = "ai_ballpark") {
    const raw = String(value || "").trim().toLowerCase().replace(/[\s-]+/g, "_");
    return VALID_DATA_PROVENANCES.includes(raw) ? raw : defaultVal;
  }

  function getProvenanceBadge(candidate) {
    const c = candidate || {};
    const key = normalizeDataProvenance(c.dataProvenance || c.data_provenance, "ai_ballpark");
    if (key === "buyer_confirmed") {
      return {
        key,
        label: "BUYER CONFIRMED",
        tone: "tag-emerald",
        tooltip: "Economics and willingness-to-pay verified directly with a real buyer."
      };
    }
    if (key === "vendor_quote") {
      return {
        key,
        label: "VENDOR QUOTE",
        tone: "tag-emerald",
        tooltip: "Cost structure backed by a recorded supplier or vendor quote."
      };
    }
    if (key === "url_scraped") {
      return {
        key,
        label: "URL SCRAPED",
        tone: "tag-cyan",
        tooltip: "Desk prices checked against public listings; not yet confirmed via live quote."
      };
    }
    return {
      key: "ai_ballpark",
      label: "AI BALLPARK ±35%",
      tone: "tag-amber",
      tooltip: "Unverified LLM ballpark estimate — treat cost and pricing figures as directional until verified."
    };
  }

  const FAMILY_ACRONYMS = {
    api: "API", sdk: "SDK", cli: "CLI", psu: "PSU", mcu: "MCU",
    sbc: "SBC", usb: "USB", lan: "LAN", dc: "DC", ac: "AC",
    led: "LED", pcb: "PCB", cnc: "CNC", daq: "DAQ", gpu: "GPU",
    cpu: "CPU", ssd: "SSD", ram: "RAM", saas: "SaaS", llm: "LLM",
    ai: "AI", iot: "IoT", ots: "OTS", qa: "QA", sql: "SQL",
    db: "DB", cdn: "CDN", ssl: "SSL", ip: "IP", poe: "PoE"
  };

  const FAMILY_NOISE_TOKENS = new Set([
    "commercial", "industrial", "ots", "cots", "linux", "ubuntu", "cloud",
    "sealed", "compact", "desktop", "handheld", "portable", "standard",
    "with", "for", "and", "the", "of", "in", "on", "to", "a", "an",
    "unit", "module", "kit", "box", "set", "type", "grade", "series",
    "class", "high", "low", "smart", "digital", "auto", "automated",
    "local", "native", "dedicated", "programmable", "managed", "basic"
  ]);

  function canonicalizeResourceFamily(name, category = "component") {
    const raw = String(name || "").trim();
    const cat = canonicalizeResourceCategory(category, "component");
    const low = raw.toLowerCase();
    let s = low.replace(/\([^)]*\)/g, " ");
    s = s.replace(/\bpower\s+suppl(?:y|ies)\b/g, "psu");
    s = s.replace(/\bmicrocontroller\b/g, "mcu");
    s = s.replace(/\balumin(?:ium|um)\b|\balum\b/g, "aluminum");
    s = s.replace(/\bmini[-\s]?pc\b/g, "mini pc");

    let g = s;
    g = g.replace(/\bip\d{2}[a-z]?\b/g, " ");
    g = g.replace(/\b\d+(?:\.\d+)?\s*(?:-?\s*in(?:ch)?|mm|cm|m|ft|kg|g|l|ml|w|va|mah|ah|v|mv|a|ma|gb|tb|mb|mp|bit|ch|pin|hr|mo|yr)\b/g, " ");
    g = g.replace(/\b\d+\s*[-x×/]\s*\d+[a-z]*\b/g, " ");
    g = g.replace(/\b\d+(?:\.\d+)?\b/g, " ");
    g = g.replace(/[^a-z0-9]+/g, " ").trim();
    const tokens = g.split(/\s+/).filter((t) => t.length > 1 && !FAMILY_NOISE_TOKENS.has(t));
    if (!tokens.length) {
      const clean = low.replace(/[^a-z0-9]+/g, " ").trim();
      return { familyKey: `${cat}::${clean || "item"}`, familyName: raw || "Unnamed Resource" };
    }
    const uniqOrdered = [];
    const seen = new Set();
    for (const t of tokens) {
      if (!seen.has(t)) {
        seen.add(t);
        uniqOrdered.push(t);
        if (uniqOrdered.length >= 5) break;
      }
    }
    const sortedKeyTokens = [...new Set(uniqOrdered)].sort();
    const familyKey = `${cat}::${sortedKeyTokens.join("-")}`;
    const familyName = uniqOrdered
      .map((t) => FAMILY_ACRONYMS[t] || (t.charAt(0).toUpperCase() + t.slice(1)))
      .join(" ");
    return { familyKey, familyName };
  }

  function isFiniteNum(val) {
    if (typeof val === "boolean" || val === null || val === undefined) return false;
    if (typeof val === "string" && val.trim() === "") return false;
    const n = Number(val);
    return Number.isFinite(n);
  }

  function normalizeResourceItem(item, defaultCategory) {
    if (!item || typeof item !== "object") return null;
    const name = String(item.name || item.itemName || item.item_name || "").trim();
    if (!name) return null;

    const cat = canonicalizeResourceCategory(
      item.category || item.resourceType || item.resource_type,
      defaultCategory
    );
    const normKey = normalizeResourceKey(name, cat);
    const rawRid = String(item.resourceId || item.resource_id || "").trim();
    const rid = /^res-[a-z0-9-]+$/.test(rawRid) ? rawRid : slugifyResourceId(name, cat);

    const rawQty = item.qty;
    const qty = isFiniteNum(rawQty) && Number(rawQty) > 0 ? Number(rawQty) : 1;

    const rawCost = "unitCost" in item ? item.unitCost : item.unit_cost;
    const unitCost = isFiniteNum(rawCost) && Number(rawCost) >= 0 ? Number(rawCost) : 0;

    const rawSalv = "salvagePct" in item ? item.salvagePct : item.salvage_pct;
    const salvagePct = isFiniteNum(rawSalv) && Number(rawSalv) >= 0 && Number(rawSalv) <= 100 ? Number(rawSalv) : 50;

    const rawTotal = "lineTotal" in item ? item.lineTotal : ("line_total" in item ? item.line_total : item.total);
    const lineTotal = isFiniteNum(rawTotal) && Number(rawTotal) >= 0 ? pyRound(Number(rawTotal)) : pyRound(qty * unitCost);

    const rawOts = "isOts" in item ? item.isOts : item.is_ots;
    const isOts = rawOts === undefined || rawOts === null ? true : Boolean(rawOts);

    return {
      resourceId: rid,
      normalizedKey: normKey,
      name,
      category: cat,
      spec: String(item.spec || "").trim(),
      qty,
      unit: String(item.unit || "pcs").trim() || "pcs",
      unitCost,
      lineTotal,
      isOts,
      salvagePct,
      sourceUrl: String(item.sourceUrl || item.source_url || "").trim(),
      supplierHint: String(item.supplierHint || item.supplier_hint || "").trim(),
      notes: String(item.notes || "").trim()
    };
  }

  function normalizeIdeaResources(cand) {
    if (!cand || typeof cand !== "object") {
      return { capexItems: [], bomItems: [], workingCapitalItems: [] };
    }
    const rawRes = cand.resources;
    const container = rawRes && typeof rawRes === "object" && !Array.isArray(rawRes) ? rawRes : cand;
    const pickList = (keys) => {
      for (const k of keys) {
        if (Array.isArray(container[k])) return container[k];
      }
      return [];
    };

    const capexItems = pickList(["capexItems", "capex_items", "equipment"])
      .map((it) => normalizeResourceItem(it, "equipment"))
      .filter(Boolean);
    const bomItems = pickList(["bomItems", "bom_items", "materials"])
      .map((it) => normalizeResourceItem(it, "component"))
      .filter(Boolean);
    const workingCapitalItems = pickList(["workingCapitalItems", "working_capital_items", "initialInventoryItems"])
      .map((it) => normalizeResourceItem(it, "working_capital"))
      .filter(Boolean);

    return { capexItems, bomItems, workingCapitalItems };
  }

  function computeExpenseBreakdown(cand, profile) {
    const policy = RESOURCE_POLICY || DEFAULT_RESOURCE_POLICY;
    const defaultScrap = Number(UNIT_ECON_DEFAULTS.scrapPct ?? 5);
    const defaultLiq = Number(UNIT_ECON_DEFAULTS.liquidationPct ?? 50);

    const c = cand && typeof cand === "object" ? cand : {};
    const econ = c.econ && typeof c.econ === "object" ? c.econ : {};
    const resources = normalizeIdeaResources(c);
    const ue = computeUnitEconomics(econ, profile);

    const econCapex = Math.max(0, Number(econ.capex || 0));
    const econBom = Math.max(0, Number(econ.landedBom || 0));
    const lastSyncedCapex = econ.lastSyncedCircuitCapex;
    const preSyncCapex = econ.lastSyncedPreSyncCapex;
    const reconcileCapex = (
      isFiniteNum(lastSyncedCapex) &&
      isFiniteNum(preSyncCapex) &&
      Number(econCapex) === Number(lastSyncedCapex)
    )
      ? Math.max(0, Number(preSyncCapex))
      : econCapex;
    const lastSyncedBom = econ.lastSyncedCircuitDirectBom;
    const preSyncBom = econ.lastSyncedPreSyncBom;
    const reconcileBom = (
      isFiniteNum(lastSyncedBom) &&
      isFiniteNum(preSyncBom) &&
      Number(econBom) === Number(lastSyncedBom)
    )
      ? Math.max(0, Number(preSyncBom))
      : econBom;
    const econMfg = Math.max(0, Number(econ.outsourcedMfg || 0));
    const econPkg = Math.max(0, Number(econ.pkgShip || 0));
    const scrapPct = clamp(econ.scrapPct ?? defaultScrap, 0, 50);
    const econInv = Math.max(0, Number(econ.initialInventory || 0));
    const liqPct = clamp(econ.liquidationPct ?? defaultLiq, 0, 100);
    const targetUnits = Math.max(0, Number(econ.targetMonthlyUnits || 0));
    const sellPrice = Math.max(0, Number(econ.sellPrice || 0));

    const capexItems = resources.capexItems;
    const bomItems = resources.bomItems;
    const wcItems = resources.workingCapitalItems;

    const capexItemized = capexItems.length > 0;
    const capexItemizedTotal = pyRound(capexItems.reduce((acc, it) => acc + Number(it.lineTotal || 0), 0));
    const capexEffectiveTotal = capexItemized ? capexItemizedTotal : pyRound(econCapex);
    const capexDelta = capexItemized ? pyRound(capexItemizedTotal - reconcileCapex) : 0;
    const capexSalvageable = capexItemized
      ? pyRound(capexItems.reduce((acc, it) => acc + (Number(it.lineTotal || 0) * Number(it.salvagePct || 0)) / 100.0, 0))
      : pyRound((econCapex * liqPct) / 100.0);

    const bomItemized = bomItems.length > 0;
    const itemizedBomTotal = pyRound(bomItems.reduce((acc, it) => acc + Number(it.lineTotal || 0), 0));
    const rawMaterialTotal = pyRound(
      bomItems.filter((it) => it.category === "raw_material").reduce((acc, it) => acc + Number(it.lineTotal || 0), 0)
    );
    const componentTotal = pyRound(
      bomItems.filter((it) => it.category !== "raw_material").reduce((acc, it) => acc + Number(it.lineTotal || 0), 0)
    );
    const bomDelta = bomItemized ? pyRound(itemizedBomTotal - reconcileBom) : 0;
    const directCost = econBom + econMfg + econPkg;
    const scrapWarranty = pyRound((directCost * scrapPct) / 100.0, 2);
    const monthlyBomRunRate = pyRound((bomItemized ? itemizedBomTotal : econBom) * targetUnits);
    const monthlyVariableSpend = pyRound(Number(ue.variableCost || 0) * targetUnits);

    const wcItemized = wcItems.length > 0;
    const wcItemizedTotal = pyRound(wcItems.reduce((acc, it) => acc + Number(it.lineTotal || 0), 0));
    const wcDelta = wcItemized ? pyRound(wcItemizedTotal - econInv) : 0;

    const missingGroups = [];
    if (capexItems.length === 0 && reconcileCapex > 0) missingGroups.push("capexItems");
    if (bomItems.length === 0 && reconcileBom > 0) missingGroups.push("bomItems");
    if (wcItems.length === 0 && econInv > 0) missingGroups.push("workingCapitalItems");

    const hasAny = capexItemized || bomItemized || wcItemized;
    const isLegacyFallback = !hasAny;

    const warnRatio = Number(policy.coherenceWarnDeltaRatio ?? 0.05);
    const warnMinCapex = Number(policy.coherenceWarnMinTolerance ?? 50);
    const warnMinBom = Number(policy.coherenceWarnBomMinTolerance ?? 25);

    const capexExceedsWarn = capexItemized && Math.abs(capexDelta) > Math.max(warnMinCapex, warnRatio * Math.max(1, reconcileCapex));
    const bomExceedsWarn = bomItemized && Math.abs(bomDelta) > Math.max(warnMinBom, warnRatio * Math.max(1, reconcileBom));
    const wcExceedsWarn = wcItemized && Math.abs(wcDelta) > Math.max(warnMinCapex, warnRatio * Math.max(1, econInv));
    const hasDeltaWarn = capexExceedsWarn || bomExceedsWarn || wcExceedsWarn;

    let recStatus;
    if (isLegacyFallback) recStatus = "LEGACY_FALLBACK";
    else if (hasDeltaWarn) recStatus = "DELTA_WARN";
    else if (missingGroups.length > 0) recStatus = "PARTIAL_ITEMIZED";
    else recStatus = "RECONCILED";

    return {
      resources,
      oneTimeCapex: {
        items: capexItems,
        itemCount: capexItems.length,
        isItemized: capexItemized,
        itemizedTotal: capexItemizedTotal,
        econCapex: pyRound(econCapex),
        effectiveTotal: capexEffectiveTotal,
        delta: capexDelta,
        salvageable: capexSalvageable,
        paybackMonths: ue.capexPaybackMonths
      },
      recurringPerUnit: {
        items: bomItems,
        itemCount: bomItems.length,
        isItemized: bomItemized,
        itemizedBomTotal,
        rawMaterialTotal,
        componentTotal,
        econLandedBom: pyRound(econBom),
        bomDelta,
        outsourcedMfg: pyRound(econMfg),
        pkgShip: pyRound(econPkg),
        scrapPct,
        scrapWarranty,
        variableCost: ue.variableCost,
        sellPrice: pyRound(sellPrice),
        contributionMargin: ue.contributionMargin,
        grossMarginPct: ue.grossMarginPct,
        targetMonthlyUnits: targetUnits,
        monthlyBomRunRate,
        monthlyVariableSpend
      },
      workingCapital: {
        items: wcItems,
        itemCount: wcItems.length,
        isItemized: wcItemized,
        itemizedTotal: wcItemizedTotal,
        econInitialInventory: pyRound(econInv),
        delta: wcDelta,
        liquidationPct: liqPct,
        totalCapitalAtRisk: pyRound(econCapex + econInv),
        recoverable: ue.recoverableAmount,
        maxUnrecoverableLoss: ue.maxUnrecoverableLoss
      },
      reconciliation: {
        status: recStatus,
        isLegacyFallback,
        capexDelta,
        bomDelta,
        workingCapitalDelta: wcDelta,
        capexExceedsWarn,
        bomExceedsWarn,
        workingCapitalExceedsWarn: wcExceedsWarn,
        missingGroups
      },
      isLegacyFallback,
      missingGroups,
      totalItemCount: capexItems.length + bomItems.length + wcItems.length
    };
  }

  function buildResourceRepository(candidates, resourcesCatalog) {
    const catalogByNkey = new Map();
    const catalogById = new Map();
    for (const entry of resourcesCatalog || []) {
      if (!entry || typeof entry !== "object") continue;
      const eid = String(entry.id || "").trim();
      let nkey = String(entry.normalizedKey || "").trim();
      if (!nkey && entry.name) {
        nkey = normalizeResourceKey(entry.name, entry.category || "component");
      }
      if (nkey) catalogByNkey.set(nkey, entry);
      if (eid) catalogById.set(eid, entry);
    }

    const repo = new Map();
    for (const cand of candidates || []) {
      if (!cand || typeof cand !== "object") continue;
      const cid = String(cand.id || "").trim();
      if (!cid) continue;
      const normRes = normalizeIdeaResources(cand);
      /** @type {Array<[string, Array<Record<string, any>>]>} */
      const groups = [
        ["capex", normRes.capexItems],
        ["bom", normRes.bomItems],
        ["working_capital", normRes.workingCapitalItems]
      ];
      for (const [groupKey, items] of groups) {
        for (const item of items) {
          const nkey = item.normalizedKey;
          const catEntry = catalogByNkey.get(nkey) || catalogById.get(item.resourceId);
          const rid = catEntry && catEntry.id ? String(catEntry.id) : item.resourceId;
          if (!repo.has(nkey)) {
            if (catEntry) {
              repo.set(nkey, {
                id: rid,
                name: String(catEntry.name || item.name),
                normalizedKey: nkey,
                category: canonicalizeResourceCategory(catEntry.category, item.category),
                spec: String(catEntry.spec || item.spec),
                unit: String(catEntry.unit || item.unit || "pcs"),
                unitCost: Number(catEntry.unitCost ?? item.unitCost ?? 0),
                sourceUrl: String(catEntry.sourceUrl || item.sourceUrl),
                supplierHint: String(catEntry.supplierHint || item.supplierHint),
                salvageable: catEntry.salvageable !== undefined ? Boolean(catEntry.salvageable) : Number(item.salvagePct) > 0,
                notes: String(catEntry.notes || item.notes),
                _ideaIds: new Set(),
                _groupIdeaIds: { capex: new Set(), bom: new Set(), working_capital: new Set() },
                updatedAt: String(catEntry.updatedAt || "")
              });
            } else {
              repo.set(nkey, {
                id: rid,
                name: item.name,
                normalizedKey: nkey,
                category: item.category,
                spec: item.spec,
                unit: item.unit,
                unitCost: item.unitCost,
                sourceUrl: item.sourceUrl,
                supplierHint: item.supplierHint,
                salvageable: Number(item.salvagePct) > 0,
                notes: item.notes,
                _ideaIds: new Set(),
                _groupIdeaIds: { capex: new Set(), bom: new Set(), working_capital: new Set() },
                updatedAt: String(cand.ingestedAt || "")
              });
            }
          }
          const rec = repo.get(nkey);
          rec._ideaIds.add(cid);
          rec._groupIdeaIds[groupKey].add(cid);
          if (!rec.spec && item.spec) rec.spec = item.spec;
          if (!rec.sourceUrl && item.sourceUrl) rec.sourceUrl = item.sourceUrl;
          if (!rec.supplierHint && item.supplierHint) rec.supplierHint = item.supplierHint;
          if (!rec.notes && item.notes) rec.notes = item.notes;
          if (Number(rec.unitCost || 0) <= 0 && Number(item.unitCost || 0) > 0) {
            rec.unitCost = item.unitCost;
          }
        }
      }
    }

    for (const entry of resourcesCatalog || []) {
      if (!entry || typeof entry !== "object") continue;
      const isStandalone = Boolean(entry.isStandalone || entry.is_standalone);
      if (!isStandalone) continue;
      const cat = canonicalizeResourceCategory(entry.category, "component");
      const nkey = String(entry.normalizedKey || "").trim() || normalizeResourceKey(entry.name, cat);
      if (repo.has(nkey)) {
        const rec = repo.get(nkey);
        rec.isStandalone = true;
        if (entry.resourceDomain || entry.resource_domain) {
          rec.resourceDomain = inferResourceDomain(cat, entry.resourceDomain || entry.resource_domain);
        }
        if (entry.equivalenceClassId || entry.equivalence_class_id) {
          rec.equivalenceClassId = String(entry.equivalenceClassId || entry.equivalence_class_id || "");
        }
        if (Array.isArray(entry.tags) && entry.tags.length) rec.tags = [...entry.tags];
        if (Array.isArray(entry.providerEntityIds) && entry.providerEntityIds.length) {
          rec.providerEntityIds = [...entry.providerEntityIds];
        }
        continue;
      }
      const eid = String(entry.id || "").trim() || slugifyResourceId(entry.name || "Resource", cat);
      repo.set(nkey, {
        id: eid,
        name: String(entry.name || "Unnamed Resource"),
        normalizedKey: nkey,
        category: cat,
        resourceDomain: inferResourceDomain(cat, entry.resourceDomain || entry.resource_domain),
        equivalenceClassId: String(entry.equivalenceClassId || entry.equivalence_class_id || ""),
        isStandalone: true,
        tags: Array.isArray(entry.tags) ? [...entry.tags] : [],
        providerEntityIds: Array.isArray(entry.providerEntityIds) ? [...entry.providerEntityIds] : [],
        spec: String(entry.spec || ""),
        unit: String(entry.unit || "pcs"),
        unitCost: Number(entry.unitCost ?? 0),
        sourceUrl: String(entry.sourceUrl || ""),
        supplierHint: String(entry.supplierHint || ""),
        salvageable: entry.salvageable !== undefined ? Boolean(entry.salvageable) : true,
        notes: String(entry.notes || ""),
        _ideaIds: new Set(),
        _groupIdeaIds: { capex: new Set(), bom: new Set(), working_capital: new Set() },
        updatedAt: String(entry.updatedAt || "")
      });
    }

    const out = [];
    for (const rec of repo.values()) {
      const depIds = Array.from(rec._ideaIds).sort();
      if (!depIds.length && !rec.isStandalone) continue;
      const grp = rec._groupIdeaIds;
      const fam = canonicalizeResourceFamily(rec.name, rec.category);
      out.push({
        id: rec.id,
        name: rec.name,
        normalizedKey: rec.normalizedKey,
        familyKey: fam.familyKey,
        familyName: fam.familyName,
        category: rec.category,
        resourceDomain: rec.resourceDomain || inferResourceDomain(rec.category),
        equivalenceClassId: rec.equivalenceClassId || "",
        isStandalone: Boolean(rec.isStandalone),
        tags: Array.isArray(rec.tags) ? rec.tags : [],
        providerEntityIds: Array.isArray(rec.providerEntityIds) ? rec.providerEntityIds : [],
        spec: rec.spec,
        unit: rec.unit,
        unitCost: rec.unitCost,
        sourceUrl: rec.sourceUrl,
        supplierHint: rec.supplierHint,
        salvageable: rec.salvageable,
        notes: rec.notes,
        dependentCount: depIds.length,
        dependentIdeaIds: depIds,
        usageBreakdown: {
          capexCount: grp.capex.size,
          bomCount: grp.bom.size,
          workingCapitalCount: grp.working_capital.size
        },
        updatedAt: rec.updatedAt
      });
    }

    out.sort((a, b) => {
      if (b.dependentCount !== a.dependentCount) return b.dependentCount - a.dependentCount;
      const an = String(a.name || "").toLowerCase();
      const bn = String(b.name || "").toLowerCase();
      if (an < bn) return -1;
      if (an > bn) return 1;
      if (a.id < b.id) return -1;
      if (a.id > b.id) return 1;
      return 0;
    });
    return out;
  }

  function computeConservativeAlive(econ, profile) {
    const policy = VOLUME_SANITY_POLICY || {};
    const highThresh = Number(policy.highTicketThreshold ?? 2000);
    const capHi = Number(policy.maxConservativeUnitsHighTicket ?? 3);
    const capLo = Number(policy.maxConservativeUnitsLowTicket ?? 8);
    const optUnits = Number(policy.optimismFlagUnits ?? 15);

    const e = econ || {};
    const sellPrice = Math.max(0, Number(e.sellPrice || 0));
    const targetUnits = Math.max(0, Number(e.targetMonthlyUnits || 0));
    const capUnits = sellPrice >= highThresh ? capHi : capLo;
    const consUnits = Math.min(targetUnits, capUnits);
    const consUe = computeUnitEconomics(e, profile, consUnits);
    return {
      conservativeUnits: consUnits,
      conservativeAlive: consUe.defaultAliveStatus,
      conservativeMonthlySurplus: consUe.monthlySurplus,
      conservativeLivingSurplus: consUe.livingMonthlySurplus,
      conservativeTargetSurplus: consUe.targetIncomeSurplus,
      isOptimisticVolume: targetUnits >= optUnits
    };
  }

  function _tierLookup(val, tiers, fallback) {
    for (const pair of tiers) {
      if (val >= Number(pair[0])) return Number(pair[1]);
    }
    return Number(fallback);
  }

  function _upperTierLookup(val, tiers, fallback) {
    for (const pair of tiers) {
      if (val <= Number(pair[0])) return Number(pair[1]);
    }
    return Number(fallback);
  }

  function extractNarrativeText(candidate, fieldPath) {
    const parts = String(fieldPath || "").split(".");
    let cur = candidate;
    for (const part of parts) {
      if (!cur || typeof cur !== "object" || !(part in cur)) return "";
      cur = cur[part];
    }
    if (Array.isArray(cur)) {
      return cur
        .map((x) => (x === null || x === undefined ? "" : String(x)).trim())
        .filter(Boolean)
        .join(" ");
    }
    if (cur === null || cur === undefined) return "";
    return String(cur).trim();
  }

  function evaluateNarrativePolicy(candidate) {
    const fieldRules = (NARRATIVE_POLICY && NARRATIVE_POLICY.fieldRules) || {};
    const issues = [];
    const violations = [];
    for (const [fieldKey, rule] of Object.entries(fieldRules)) {
      if (!rule || typeof rule !== "object") continue;
      const fieldPath = String(rule.path || fieldKey);
      const text = extractNarrativeText(candidate, fieldPath);
      const len = Array.from(text).length;
      const minLen = rule.minLength !== undefined && rule.minLength !== null ? Number(rule.minLength) : null;
      const maxLen = rule.maxLength !== undefined && rule.maxLength !== null ? Number(rule.maxLength) : null;
      if (minLen !== null && len < minLen) {
        issues.push(`${fieldPath} (${len} < min ${minLen} chars)`);
        violations.push({ field: fieldPath, length: len, minLength: minLen });
      }
      if (maxLen !== null && len > maxLen) {
        issues.push(`${fieldPath} (${len} > max ${maxLen} chars)`);
        violations.push({ field: fieldPath, length: len, maxLength: maxLen });
      }
    }
    return { ok: issues.length === 0, issues, violations };
  }

  function auditScoreCoherence(candidate, profile, buyers, precomputed) {
    const sym = CURRENCY_CONFIG.symbol || "$";
    const c = candidate || {};
    const ko = (c.knockouts && typeof c.knockouts === "object") ? c.knockouts : {};
    const sc = (c.scores && typeof c.scores === "object") ? c.scores : {};
    const econ = (c.econ && typeof c.econ === "object") ? c.econ : {};
    const dos = (c.dossier && typeof c.dossier === "object") ? c.dossier : {};
    const bp = (dos.ballpark && typeof dos.ballpark === "object") ? dos.ballpark : {};
    const sources = (c.sources || []).filter((s) => String(s || "").trim());
    const dpv = Boolean(c.deskPriceVerified);

    let ue, cons, g0CopyWarn;
    if (precomputed) {
      ue = precomputed.ue;
      cons = precomputed.cons;
      g0CopyWarn = precomputed.g0CopyWarn;
    } else {
      ue = computeUnitEconomics(econ, profile);
      cons = computeConservativeAlive(econ, profile);
      const parsingCfg = SCORING_HEURISTICS.parsing || {};
      const parsed = parseGate0Cost(bp.gate0Cost, Number(econ.capex || 0), ko.k5 !== false, parsingCfg);
      g0CopyWarn = parsed[2];
    }

    const warnings = [];
    const prov = normalizeDataProvenance(c.dataProvenance || c.data_provenance, "ai_ballpark");
    if (dpv && !sources.length) {
      warnings.push({
        code: "COHERENCE_DPV_EMPTY_SOURCES",
        severity: "error",
        message: "deskPriceVerified is true but sources[] is empty."
      });
    }
    if (!dpv && sources.length && prov !== "ai_ballpark") {
      warnings.push({
        code: "COHERENCE_SOURCES_UNVERIFIED",
        severity: "error",
        message: "sources[] is non-empty but deskPriceVerified is false."
      });
    }
    if (ko.k1 === false && Math.round(Number(sc.blackBoxPurity || 0)) > 3) {
      warnings.push({
        code: "COHERENCE_K1_MODULARITY_HIGH",
        severity: "warn",
        message: `k1 is false but blackBoxPurity=${sc.blackBoxPurity} (>3).`
      });
    }
    if (g0CopyWarn) {
      warnings.push({
        code: "COHERENCE_GATE0_CAPEX_COPY",
        severity: "info",
        message: "ballpark.gate0Cost mirrors Gate 1-2 econ.capex; heuristic normalized effective Gate 0 cost."
      });
    }
    if (cons.isOptimisticVolume && (cons.conservativeAlive === "OP_ALIVE_ONLY" || cons.conservativeAlive === "BURNING")) {
      warnings.push({
        code: "COHERENCE_OPTIMISTIC_VOLUME",
        severity: "warn",
        message: `targetMonthlyUnits=${econ.targetMonthlyUnits} masks ${cons.conservativeAlive} under conservative volume (${cons.conservativeUnits} u/mo).`
      });
    }
    if (Math.round(Number(sc.unitEcon || 0)) >= 8 && (ue.grossMarginPct < 45.0 || ue.livingMonthlySurplus < 0)) {
      warnings.push({
        code: "COHERENCE_UNITECON_MISMATCH",
        severity: "warn",
        message: `unitEcon=${sc.unitEcon} despite GM=${ue.grossMarginPct}% / livingSurplus=${sym}${ue.livingMonthlySurplus}.`
      });
    }
    const narPolicy = NARRATIVE_POLICY || {};
    const cohRule = (narPolicy.coherenceRule && typeof narPolicy.coherenceRule === "object") ? narPolicy.coherenceRule : {};
    if (narPolicy.fieldRules && cohRule.enabled !== false) {
      const narRes = evaluateNarrativePolicy(c);
      if (!narRes.ok) {
        warnings.push({
          code: String(cohRule.code || "THIN_NARRATIVE"),
          severity: String(cohRule.severity || "warn"),
          message: `Narrative below plain-English standard: ${narRes.issues.join("; ")}.`
        });
      }
    }

    const breakdown = computeExpenseBreakdown(c, profile);
    if (!breakdown.isLegacyFallback) {
      const rec = breakdown.reconciliation;
      const deltaParts = [];
      const fmtSigned = (n) => (n >= 0 ? `+${n}` : `${n}`);
      if (rec.capexExceedsWarn) {
        const capInfo = breakdown.oneTimeCapex;
        deltaParts.push(
          `capexItems ${sym}${capInfo.itemizedTotal} vs econ.capex ${sym}${capInfo.econCapex} (delta ${fmtSigned(rec.capexDelta)})`
        );
      }
      if (rec.bomExceedsWarn) {
        const bomInfo = breakdown.recurringPerUnit;
        deltaParts.push(
          `bomItems ${sym}${bomInfo.itemizedBomTotal} vs econ.landedBom ${sym}${bomInfo.econLandedBom} (delta ${fmtSigned(rec.bomDelta)})`
        );
      }
      if (rec.workingCapitalExceedsWarn) {
        const wcInfo = breakdown.workingCapital;
        deltaParts.push(
          `workingCapitalItems ${sym}${wcInfo.itemizedTotal} vs econ.initialInventory ${sym}${wcInfo.econInitialInventory} (delta ${fmtSigned(rec.workingCapitalDelta)})`
        );
      }
      if (deltaParts.length > 0) {
        warnings.push({
          code: "COHERENCE_RESOURCE_ECON_DELTA",
          severity: "warn",
          message: `Itemized resource totals diverge from econ metrics: ${deltaParts.join("; ")}.`
        });
      }
    }
    return warnings;
  }

  function computeHeuristicDetails(candidate, stateOrProfile, buyersArg, entityRoles) {
    const isStateObj =
      stateOrProfile &&
      typeof stateOrProfile === "object" &&
      ("profile" in stateOrProfile || "buyers" in stateOrProfile || "experiments" in stateOrProfile);
    const profile = isStateObj ? stateOrProfile.profile : stateOrProfile;
    const buyers = buyersArg !== undefined ? buyersArg : (isStateObj ? stateOrProfile.buyers : null);

    const heur = SCORING_HEURISTICS || {};
    const parsingCfg = heur.parsing || {};
    const kws = heur.keywords || {};
    const rules = heur.rules || {};

    const c = candidate || {};
    const ko = (c.knockouts && typeof c.knockouts === "object") ? c.knockouts : {};
    const fl = (c.flags && typeof c.flags === "object") ? c.flags : {};
    const econ = (c.econ && typeof c.econ === "object") ? c.econ : {};
    const dos = (c.dossier && typeof c.dossier === "object") ? c.dossier : {};
    const fr = (dos.fourRisks && typeof dos.fourRisks === "object") ? dos.fourRisks : {};
    const bp = (dos.ballpark && typeof dos.ballpark === "object") ? dos.ballpark : {};
    const sources = (c.sources || []).filter((s) => String(s || "").trim());
    const dpv = Boolean(c.deskPriceVerified);
    const links = Array.isArray(c.linkedEntities) ? c.linkedEntities : [];
    const ideaKind = String(c.ideaKind || "product").trim().toLowerCase();

    const ttcDays = parseTimeToCashDays(c.timeToCash, Number(parsingCfg.defaultTimeToCashDays ?? 90));
    const [, arch, geo] = parseCellParts(c.parametricCell);

    const ue = computeUnitEconomics(econ, profile);
    const cons = computeConservativeAlive(econ, profile);
    const [parsedG0, effG0, g0CopyWarn] = parseGate0Cost(
      bp.gate0Cost,
      Number(econ.capex || 0),
      ko.k5 !== undefined ? ko.k5 : true,
      parsingCfg
    );

    const anyKw = (text, kwKey) => {
      const words = kws[kwKey] || [];
      return words.some((w) => text.includes(String(w).toLowerCase()));
    };

    // 1. unitEcon (0-10)
    const rUe = rules.unitEcon || {};
    const gm = ue.grossMarginPct;
    const ptsGm = _tierLookup(gm, rUe.gmTiers || [[72, 4], [58, 3], [42, 2], [25, 1]], 0);
    const sellPrice = Number(econ.sellPrice || 0);
    const beThresh = Number(
      sellPrice < Number(rUe.lowAspThreshold ?? 500)
        ? (rUe.safeBeLowAspMaxUnits ?? 12)
        : (rUe.safeBeHighAspMaxUnits ?? 5)
    );
    const safeBe = ue.targetIncomeUnitsMo;
    let ptsBe;
    if (ue.defaultAliveStatus === "SAFE_TARGET" && safeBe !== null && safeBe <= beThresh) {
      ptsBe = 3;
    } else if (ue.defaultAliveStatus === "SAFE_TARGET" || ue.defaultAliveStatus === "LIVING_FLOOR") {
      ptsBe = 2;
    } else if (ue.defaultAliveStatus === "OP_ALIVE_ONLY") {
      ptsBe = 1;
    } else {
      ptsBe = 0;
    }

    const car = ue.totalCapitalAtRisk;
    const liq = clamp(econ.liquidationPct ?? 50, 0, 100);
    let ptsCap = 0;
    if (car <= Number(rUe.maxCarForSafetyPt ?? 5000)) ptsCap += 1;
    if (ue.asymmetryRatio >= Number(rUe.minAsymmetryForPt ?? 4.0) && car <= Number(rUe.maxCarForAsymmetryPt ?? 15000)) ptsCap += 1;
    if (liq >= Number(rUe.minLiquidationForPt ?? 50) && ue.maxUnrecoverableLoss <= Number(rUe.maxUnrecoverableForPt ?? 5000)) ptsCap += 1;
    if (car > Number(rUe.hardCapZeroCar ?? 25000)) ptsCap = 0;
    const unitEcon = Math.max(0, Math.min(10, ptsGm + ptsBe + ptsCap));

    // 2. speedToCash (0-15)
    const rSpd = rules.speedToCash || {};
    let spd = _upperTierLookup(
      ttcDays,
      rSpd.dayTiers || [[14, 14], [21, 12], [30, 10], [45, 8], [60, 6], [90, 4]],
      Number(rSpd.fallbackPts ?? 2)
    );
    if (arch === "A1" || arch === "A3" || fl.isSoftwareOrDigital) spd += 1;
    if (dpv && sources.length >= 2 && ttcDays <= 28) spd += 1;
    if (fl.requiresEnterpriseFieldSales || fl.requiresDeepCustomRAndD) spd -= 1;
    if (ko.k5 === false) spd = Math.min(spd, Number(rSpd.k5FailCap ?? 5));
    const speedToCash = Math.max(0, Math.min(15, spd));

    // 3. gate0SpeedCost (0-10)
    const rG0 = rules.gate0SpeedCost || {};
    const g0C = _upperTierLookup(effG0, rG0.costTiers || [[250, 5], [500, 4], [1000, 3], [2500, 1]], 0);
    const g0S = ko.k5 === false
      ? 0
      : _upperTierLookup(ttcDays, rG0.dayTiers || [[14, 4], [30, 3], [60, 2]], Number(rG0.dayFallbackPts ?? 1));
    const g0B = fl.isSoftwareOrDigital || ideaKind === "meta" || (dpv && sources.length >= 2) ? 1 : 0;
    let g0 = g0C + g0S + g0B;
    if (ko.k5 === false) g0 = Math.min(g0, Number(rG0.k5FailCap ?? 4));
    const gate0SpeedCost = Math.max(0, Math.min(10, g0));

    // 4. blackBoxPurity (0-10)
    const rBb = rules.blackBoxPurity || {};
    const bbTxt = String(c.blackbox || "").toLowerCase();
    const capex = Math.max(0, Number(econ.capex || 0));
    let bb;
    if (ko.k1 === false || fl.requiresDeepCustomRAndD) {
      bb = fl.requiresHighRegulatoryApproval ? 1 : fl.requiresPhysicalHardwareOps ? 2 : 3;
    } else if (fl.requiresPhysicalHardwareOps) {
      bb = Number(rBb.physicalBase ?? 8);
      if (anyKw(bbTxt, "otsModuleKeywords") && capex <= Number(rBb.physicalMaxCapexForBonus ?? 3000)) {
        bb += 1;
      }
      if (anyKw(bbTxt, "customComplexBuildKeywords")) bb -= 2;
    } else {
      bb = Number(rBb.digitalBase ?? 7);
      if (anyKw(bbTxt, "otsModuleKeywords")) bb += 1;
      if (capex <= Number(rBb.digitalMaxCapexForBonus ?? 4000)) bb += 1;
      if (anyKw(bbTxt, "customComplexBuildKeywords")) bb -= 1;
      if (capex > Number(rBb.digitalHighCapexPenaltyAbove ?? 12000)) bb -= 1;
    }
    const blackBoxPurity = Math.max(0, Math.min(10, bb));

    // 5. ipPilotFit (0-5)
    const rIp = rules.ipPilotFit || {};
    const salvTxt = `${String(c.blackbox || "")} ${String(c.moat || "")}`.toLowerCase();
    const inv = Math.max(0, Number(econ.initialInventory || 0));
    let ip = 0;
    if (liq >= Number(rIp.minLiquidationPct ?? 50) && capex <= Number(rIp.maxCapex ?? 5000)) ip += 1;
    if (!fl.requiresBespokeServiceLabor && (["A1", "A2", "A3", "A4", "A6", "A7", "A8"].includes(arch) || salvTxt.includes("reusable") || salvTxt.includes("product"))) ip += 1;
    if (ideaKind === "meta" || links.length >= Number(rIp.minLinkedEntities ?? 3)) ip += 1;
    if (
      sellPrice >= Number(rIp.minSellPrice ?? 500) ||
      (inv <= Number(rIp.maxInvFallback ?? 2500) && capex <= Number(rIp.maxCapexFallback ?? 3000))
    ) {
      ip += 1;
    }
    if (anyKw(salvTxt, "salvagePivotKeywords")) ip += 1;
    const recTxt = `${String(c.name || "")} ${String(c.whatItIs || "")} ${String(c.moat || "")}`.toLowerCase();
    if (["A1", "A2", "A3", "A6", "A7", "A8"].includes(arch) || anyKw(recTxt, "recurringRevenueKeywords")) ip += 1;
    if (ko.k2 === false) ip = Math.min(ip, Number(rIp.k2FailCap ?? 2));
    const ipPilotFit = Math.max(0, Math.min(5, ip));

    // 6. volumeSafety (0-5)
    const rVs = rules.volumeSafety || {};
    let biLinks = 0;
    for (const lk of links) {
      const rel = String(lk.relation || "").toLowerCase();
      const eid = String(lk.entityId || "");
      const role = (entityRoles && entityRoles[eid]) || "";
      if (rel === "buyer" || rel === "integrator" || role === "Buyer" || role === "Integrator") {
        biLinks += 1;
      }
    }
    let vs = 0;
    if (ko.k3 !== false && String(fr.channelSafety || "LOW").toUpperCase() === "LOW") vs += 1;
    if (!fl.requiresHighRegulatoryApproval && !fl.requiresEnterpriseFieldSales) vs += 1;
    if (
      geo === "G1" ||
      (geo === "G2" && sellPrice >= Number(rVs.g2MinSellPrice ?? 500) && sources.length >= Number(rVs.g2MinSources ?? 2))
    ) {
      vs += 1;
    }
    if (
      (biLinks >= Number(rVs.minBuyerIntegratorLinks ?? 2) ||
        (ideaKind === "meta" && links.length >= Number(rVs.minMetaLinks ?? 2))) &&
      !fl.requiresBespokeServiceLabor
    ) {
      vs += 1;
    }
    if (
      (cons.conservativeAlive === "SAFE_TARGET" || cons.conservativeAlive === "LIVING_FLOOR") &&
      Number(econ.targetMonthlyUnits || 0) <= Number(rVs.maxReasonableMonthlyUnits ?? 15)
    ) {
      vs += 1;
    }
    if (fl.requiresHighRegulatoryApproval || ko.k3 === false) {
      vs = Math.min(vs, Number(rVs.k3OrRegFailCap ?? 1));
    }
    const volumeSafety = Math.max(0, Math.min(5, vs));

    // 7. softwareAiMoat (0-10)
    const rSm = rules.softwareAiMoat || {};
    const moatTxt = [String(c.moat || ""), String(c.whatItIs || ""), String(c.blackbox || "")].join(" ").toLowerCase();
    let swMoat;
    if (!fl.requiresPhysicalHardwareOps) {
      let sm = Number(rSm.digitalBase ?? 3);
      if (anyKw(moatTxt, "engineeringMoatStackKeywords")) sm += 2;
      if (anyKw(moatTxt, "calibrationSigningTraceKeywords")) sm += 2;
      if (anyKw(moatTxt, "workflowCouplingKeywords")) sm += 1;
      if (sources.length >= 2 && ko.k4 !== false) sm += 1;
      if (ideaKind === "meta" || (["A1", "A2", "A3", "A6", "A7", "A8"].includes(arch) && sources.length >= 2)) sm += 1;
      if (["A1", "A2", "A3", "A6", "A7", "A8"].includes(arch) || anyKw(moatTxt, "recurringRevenueKeywords")) sm += 1;
      if (anyKw(moatTxt, "commodityPenaltyKeywords") || ko.k4 === false) {
        sm = Math.min(sm, Number(rSm.k4FailCap ?? 4));
      }
      swMoat = Math.max(0, Math.min(10, sm));
    } else {
      let sm = Number(rSm.physicalBase ?? 3);
      if (anyKw(moatTxt, "physicalToolingKeywords")) sm += 2;
      if (anyKw(moatTxt, "consumableEcosystemLockKeywords")) sm += 2;
      if (anyKw(moatTxt, "switchingCostFixtureKeywords")) sm += 1;
      if (sources.length >= 2 && ko.k4 !== false) sm += 1;
      if (anyKw(moatTxt, "commodityPenaltyKeywords") || ko.k4 === false) {
        sm = Math.min(sm, Number(rSm.penaltyCap ?? 3));
      }
      swMoat = Math.max(0, Math.min(10, sm));
    }

    // 8. bleedingBudget (0-20)
    const rBld = rules.bleedingBudget || {};
    const desMap = rBld.desirabilityBaseline || { LOW: 5, MED: 2, HIGH: 1 };
    const des = String(fr.desirability || "MED").toUpperCase();
    let bbPts = Number(desMap[des] ?? 2);
    const incRaw = `${String(c.competitors || "")} ${String(dos.replaces || "")}`;
    const incTxt = incRaw.toLowerCase();
    const incHits = (kws.incumbentPriceKeywords || []).filter((k) => incTxt.includes(String(k).toLowerCase())).length;
    const incPrice = parseMaxCurrencyToken(incRaw, Number(parsingCfg.secondaryCurrencyRate ?? 1.0));
    const ratio = sellPrice > 0 ? incPrice / sellPrice : 0.0;
    if (ratio >= 5.0 || incHits >= 3) bbPts += 5;
    else if (ratio >= 2.5 || incHits >= 2) bbPts += 3;
    else if (ratio >= 1.5 || incHits >= 1) bbPts += 2;

    const painTxt = [String(dos.problemSolved || ""), String(c.demandSupply || ""), String(c.whatItIs || "")].join(" ").toLowerCase();
    for (const grp of kws.bleedingPainGroups || []) {
      if (grp.some((w) => painTxt.includes(String(w).toLowerCase()))) bbPts += 1;
    }

    if (dpv && sources.length >= 2) bbPts += 4;
    else if (dpv && sources.length >= 1) bbPts += 1;

    if (Array.isArray(buyers) && buyers.length) {
      const cid = String(c.id || "");
      const momCount = buyers.filter(
        (b) =>
          String(b.candidateId || "") === cid &&
          (b.status === "Pilot / LOI" ||
            ((b.status === "Pain Confirmed" || b.status === "Spec & Price Confirmed") && isMomTestVerified(b)))
      ).length;
      if (momCount >= 2) bbPts += 3;
      else if (momCount === 1) bbPts += 2;
    }

    if (ko.k4 === false) bbPts -= Number(rBld.k4FailPenalty ?? 3);
    const bleedingBudget = Math.max(Number(rBld.minScore ?? 2), Math.min(Number(rBld.maxScore ?? 20), bbPts));

    // 9. channelReach (0-15)
    const rCr = rules.channelReach || {};
    const geoBase = rCr.geoBaseline || { G1: 10, G2: 8, G3: 7, DEFAULT: 7 };
    let cr = Number(geoBase[geo] ?? geoBase.DEFAULT ?? 7);
    if (biLinks >= 2) cr += 1;
    if (dpv && sources.length >= 2) cr += 1;
    const distTxt = String(dos.distributionEngine || "").toLowerCase();
    if (anyKw(distTxt, "directDemoChannelKeywords")) cr += 1;
    if (fl.isSoftwareOrDigital || arch === "A1" || arch === "A3") cr += 1;
    if (dpv && sources.length >= 2 && geo === "G1") cr += 1;
    if (fl.requiresEnterpriseFieldSales) cr -= Number(rCr.fieldSalesPenalty ?? 3);
    if (fl.requiresDeepCustomRAndD) cr -= Number(rCr.customRdPenalty ?? 2);
    if (fl.requiresHighRegulatoryApproval) cr -= Number(rCr.regulatoryPenalty ?? 2);
    const channelReach = Math.max(Number(rCr.minScore ?? 2), Math.min(Number(rCr.maxScore ?? 15), cr));

    const scores = {
      bleedingBudget,
      speedToCash,
      channelReach,
      unitEcon,
      blackBoxPurity,
      gate0SpeedCost,
      ipPilotFit,
      softwareAiMoat: swMoat,
      volumeSafety
    };
    const rawScore = Object.values(scores).reduce((acc, v) => acc + v, 0);

    const candWithScores = { ...c, scores };
    const coherenceWarnings = auditScoreCoherence(candWithScores, profile, buyers, { ue, cons, g0CopyWarn });

    const storedScores = (c.scores && typeof c.scores === "object") ? c.scores : {};
    const storedRawScore = RUBRIC.reduce(
      (acc, item) => acc + Math.round(clamp(storedScores[item.key] ?? 0, 0, item.max)),
      0
    );

    return {
      scores,
      rawScore,
      storedRawScore,
      unitEcon: ue,
      conservative: cons,
      timeToCashDays: ttcDays,
      parsedGate0Cost: parsedG0,
      effectiveGate0Cost: effG0,
      coherenceWarnings
    };
  }

  function computeHeuristicScores(candidate, stateOrProfile, buyersArg) {
    return computeHeuristicDetails(candidate, stateOrProfile, buyersArg).scores;
  }

  function deriveTagsAndCluster(candidate, evalInfo = {}) {
    const tax = TAXONOMY || {};
    const tagDefs = tax.tagDefinitions || {};
    const semanticClusters = (tax.semanticClusters || []).toSorted(
      (a, b) => Number(a.priority ?? 999) - Number(b.priority ?? 999)
    );

    const c = candidate || {};
    const cid = String(c.id || "");
    const ideaKind = String(c.ideaKind || (cid.startsWith("meta-") ? "meta" : "product")).trim().toLowerCase();
    const track = String(c.track || "");
    const [lens, , geo] = parseCellParts(c.parametricCell);
    const ko = (c.knockouts && typeof c.knockouts === "object") ? c.knockouts : {};
    const fl = (c.flags && typeof c.flags === "object") ? c.flags : {};
    const econ = (c.econ && typeof c.econ === "object") ? c.econ : {};
    const dos = (c.dossier && typeof c.dossier === "object") ? c.dossier : {};
    const sources = (c.sources || []).filter((s) => String(s || "").trim());

    const ev = evalInfo || {};
    const limitStatus = ev.limitStatus || classifyLimitStatus(c, ev.profile).limitStatus;
    const consAlive = ev.conservativeAlive || (ev.conservative && ev.conservative.conservativeAlive) || computeConservativeAlive(econ, ev.profile).conservativeAlive;
    const ttcDays = parseTimeToCashDays(c.timeToCash);
    const capex = Math.max(0, Number(econ.capex || 0));

    const coreTxt = [String(c.name || ""), String(c.whatItIs || ""), String(c.buyer || "")].join(" ").toLowerCase();
    const fullTxt = [
      coreTxt,
      String(c.blackbox || ""),
      String(c.moat || ""),
      String(dos.physicalForm || ""),
      String(dos.distributionEngine || "")
    ].join(" ").toLowerCase();

    const tags = [];
    const seenTags = new Set();
    const addTag = (t) => {
      if (t && !seenTags.has(t)) {
        seenTags.add(t);
        tags.push(t);
      }
    };

    for (const cat of ["domain", "stack", "channel", "fit"]) {
      for (const item of tagDefs[cat] || []) {
        const tName = String(item.tag || "").trim();
        if (!tName) continue;
        let matched = false;
        if ("cellGeo" in item && geo === item.cellGeo) matched = true;
        if ("requireKnockoutTrue" in item) {
          const kReq = item.requireKnockoutTrue;
          const exFlag = item.excludeFlag;
          if (ko[kReq] !== false && (!exFlag || !fl[exFlag])) matched = true;
        }
        if ("maxTimeToCashDays" in item && ttcDays <= Number(item.maxTimeToCashDays)) matched = true;
        const maxCapVal = "maxCapex" in item ? item.maxCapex : null;
        if (maxCapVal !== null && capex <= Number(maxCapVal)) matched = true;
        if ("requireConservativeAliveIn" in item && Array.isArray(item.requireConservativeAliveIn) && item.requireConservativeAliveIn.includes(consAlive)) {
          matched = true;
        }
        if ("requireIdeaKind" in item && ideaKind === item.requireIdeaKind) matched = true;
        if ("requireLimitStatus" in item && limitStatus === item.requireLimitStatus) matched = true;
        if (item.requireMissingSources && sources.length === 0) matched = true;
        if (!matched && Array.isArray(item.keywords) && item.keywords.length) {
          const hay = cat === "domain" ? coreTxt : fullTxt;
          if (item.keywords.some((kw) => hay.includes(String(kw).toLowerCase()))) matched = true;
        }
        if (matched) addTag(tName);
      }
    }

    let cluster = "";
    let defaultCluster = "";
    for (const sc of semanticClusters) {
      const key = String(sc.key || "").trim();
      if (!key) continue;
      if (sc.isDefault && !defaultCluster) defaultCluster = key;
      if (sc.matchIdeaKind && ideaKind === sc.matchIdeaKind) {
        cluster = key;
        break;
      }
      if (sc.matchLimitStatus && limitStatus === sc.matchLimitStatus) {
        cluster = key;
        break;
      }
      if (Array.isArray(sc.matchTracks) && sc.matchTracks.includes(track)) {
        cluster = key;
        break;
      }
      if (Array.isArray(sc.matchLenses) && sc.matchLenses.includes(lens)) {
        cluster = key;
        break;
      }
      if (Array.isArray(sc.keywords) && sc.keywords.some((w) => coreTxt.includes(String(w).toLowerCase()))) {
        cluster = key;
        break;
      }
    }

    if (!cluster) {
      cluster = defaultCluster || (semanticClusters.length ? semanticClusters[semanticClusters.length - 1].key : "sem-saas-workflow");
    }

    return {
      tags: tags.sort(),
      semanticCluster: cluster
    };
  }

  function resolveEffectiveScores(candidate, profile, buyers) {
    const c = candidate || {};
    const stored = (c.scores && typeof c.scores === "object") ? c.scores : {};
    const allZeroOrMissing = !Object.keys(stored).length || RUBRIC.every((item) => Number(stored[item.key] || 0) <= 0);
    if (allZeroOrMissing) {
      const heur = computeHeuristicDetails(c, profile, buyers);
      const base = { ...(heur.scores || {}) };
      for (const item of RUBRIC) {
        const k = item.key;
        const val = stored[k];
        if (val !== undefined && val !== null && Number(val || 0) > 0) {
          base[k] = pyRound(clamp(val, 0, item.max));
        }
      }
      return base;
    }
    const out = {};
    for (const item of RUBRIC) {
      const k = item.key;
      const val = stored[k];
      out[k] = pyRound(clamp(val ?? 0, 0, item.max));
    }
    return out;
  }

  function evaluateCandidate(candidate, stateOrProfile, buyersArg, experimentsArg) {
    const isStateObj =
      stateOrProfile &&
      typeof stateOrProfile === "object" &&
      ("profile" in stateOrProfile || "buyers" in stateOrProfile || "experiments" in stateOrProfile);
    const state = isStateObj ? stateOrProfile : { profile: stateOrProfile };
    const profile = state.profile;
    const c = candidate || {};
    const cid = c.id;
    const buyers =
      buyersArg !== undefined
        ? buyersArg
        : state._buyersByCand && typeof state._buyersByCand.get === "function" && cid
          ? state._buyersByCand.get(cid) || []
          : state.buyers;
    const experiments =
      experimentsArg !== undefined
        ? experimentsArg
        : state._expsByCand && typeof state._expsByCand.get === "function" && cid
          ? state._expsByCand.get(cid) || []
          : state.experiments;

    const knockouts = c.knockouts || {};
    const failedKnockouts = KNOCKOUTS.filter((k) => knockouts[k.id] === false);
    const allKnockoutsPass = failedKnockouts.length === 0;

    const mismatchDetails = detectProfileMismatchDetails(c, profile);
    const mismatches = mismatchDetails.map((d) => d.message);
    const limitInfo = classifyLimitStatus(c, profile);
    const effectiveScores = resolveEffectiveScores(c, profile, buyers);
    const scoreBreakdown = computeRawScore({ ...c, scores: effectiveScores });
    const evidence = computeEvidenceLevel(c, buyers, experiments);

    const rawScore = scoreBreakdown.total;
    const effectiveReadiness = allKnockoutsPass ? Math.min(rawScore, evidence.cap) : 0;
    const evidenceGap = allKnockoutsPass ? Math.max(0, rawScore - effectiveReadiness) : 0;
    const effectiveCap = state?.selfGraph?.capitalCeiling ?? state?.selfGraph?.capital_ceiling ?? state?.profile?.hardCap;
    const capitalCeiling = computeCapitalCeiling(rawScore, evidence.level, effectiveCap);

    const econ = (c.econ && typeof c.econ === "object") ? c.econ : {};
    const ue = computeUnitEconomics(econ, profile);
    const cons = computeConservativeAlive(econ, profile);
    const ttcDays = parseTimeToCashDays(c.timeToCash);
    const warnings = auditScoreCoherence(c, profile, buyers);
    const blockingWarnings = warnings.filter((w) => w.severity === "error");

    const { tags, semanticCluster } = deriveTagsAndCluster(c, {
      limitStatus: limitInfo.limitStatus,
      conservativeAlive: cons.conservativeAlive,
      profile
    });

    const totalK = KNOCKOUTS.length || 5;
    const evLevel = Number(evidence.level ?? 0);
    const evCode = String(evidence.code || "L0");
    const evCap = Number(evidence.cap ?? 25);
    const maxInLimitCapex = Number(LIMIT_POLICY.maxInLimitCapex ?? 25000);

    let verdict;
    if (!allKnockoutsPass) {
      const isStretch = (knockouts.k2 === false || Number(econ.capex || 0) > maxInLimitCapex) && knockouts.k1 !== false && knockouts.k3 !== false;
      const tier = isStretch ? "KILL_STAGE2_OOL" : "KILL_HARD";
      verdict = {
        code: "KILL",
        tier,
        shopAction: isStretch ? "PARK_OR_REFRAME" : "DROP_OR_REFRAME",
        fitScore: 0,
        label: `AUTO-KILL (${totalK - failedKnockouts.length}/${totalK} K)`,
        tone: "danger",
        reasons: limitInfo.limitReasons.length ? limitInfo.limitReasons : ["KNOCKOUT_FAILED"],
        coherenceWarnings: warnings
      };
    } else if (mismatches.length > 0) {
      verdict = {
        code: "MISMATCH",
        tier: "MISMATCH",
        shopAction: "REFRAME_OR_SKIP",
        fitScore: Math.max(0, rawScore - 25),
        label: `PROFILE CAUTION (${mismatches.length})`,
        tone: "warn",
        reasons: mismatchDetails.map((mm) => mm.flag),
        coherenceWarnings: warnings
      };
    } else if (evCode === "L4") {
      verdict = {
        code: "LOCK_READY",
        tier: "LOCK_READY",
        shopAction: "LOCK_PILOT",
        fitScore: rawScore,
        label: "PILOT VERIFIED — READY TO LOCK",
        tone: "success",
        reasons: [],
        coherenceWarnings: warnings
      };
    } else if (evCode === "L3") {
      verdict = {
        code: "SPEC_CONFIRMED",
        tier: "SPEC_CONFIRMED",
        shopAction: "CLOSE_PAID_PILOT",
        fitScore: rawScore,
        label: "SPEC CONFIRMED — CLOSE PILOT",
        tone: "success",
        reasons: [],
        coherenceWarnings: warnings
      };
    } else if (evCode === "L2") {
      verdict = {
        code: "VALIDATING",
        tier: "VALIDATING",
        shopAction: "PUSH_TO_SPEC_LOCK",
        fitScore: rawScore,
        label: "PAIN CONFIRMED — PUSH TO SPEC",
        tone: "info",
        reasons: [],
        coherenceWarnings: warnings
      };
    } else {
      const hasSources = (c.sources || []).filter((s) => String(s || "").trim()).length > 0;
      let tier, shopAction, label, tone;
      if (
        evLevel >= 1 &&
        rawScore >= 76 &&
        (cons.conservativeAlive === "SAFE_TARGET" || cons.conservativeAlive === "LIVING_FLOOR") &&
        ttcDays <= 45 &&
        limitInfo.limitStatus === "IN_LIMITS" &&
        blockingWarnings.length === 0
      ) {
        tier = "STRONG_CONTENDER";
        shopAction = "SHORTLIST_CANDIDATE";
        label = `STRONG CONTENDER (${evCode} · FIT ${rawScore})`;
        tone = "success";
      } else if (evLevel >= 1 && rawScore >= 64 && limitInfo.limitStatus === "IN_LIMITS") {
        tier = "SOLID_DESK_VERIFIED";
        shopAction = "RUN_48H_OUTREACH";
        label = `DESK VERIFIED (${evCode} · CAP ${evCap}%)`;
        tone = "info";
      } else if (evLevel === 0 && !hasSources && rawScore >= 64 && limitInfo.limitStatus === "IN_LIMITS") {
        tier = "NEEDS_PRICE_PROOF";
        shopAction = "VERIFY_SOURCES_L1";
        label = `NEEDS L1 SOURCES (${evCode} · CAP ${evCap}%)`;
        tone = "warn";
      } else {
        tier = "MARGIN_OR_VOLUME_WATCH";
        shopAction = "STRESS_TEST_ECON";
        label = `ECON / SCORE WATCH (${evCode} · CAP ${evCap}%)`;
        tone = "warn";
      }
      const fitBonus = tier === "STRONG_CONTENDER" ? 6 : tier === "SOLID_DESK_VERIFIED" ? 2 : 0;
      verdict = {
        code: "HYPOTHESIS",
        tier,
        shopAction,
        fitScore: Math.min(100, rawScore + fitBonus),
        label,
        tone,
        reasons: limitInfo.limitReasons,
        coherenceWarnings: warnings
      };
    }

    return {
      allKnockoutsPass,
      failedKnockouts,
      mismatches,
      mismatchDetails,
      limitStatus: limitInfo.limitStatus,
      limitReasons: limitInfo.limitReasons,
      rawScore,
      effectiveScores,
      scoreBreakdown,
      evidence,
      effectiveReadiness,
      evidenceGap,
      capitalCeiling,
      unitEcon: ue,
      conservative: cons,
      conservativeAlive: cons.conservativeAlive,
      timeToCashDays: ttcDays,
      coherenceWarnings: warnings,
      tags,
      semanticCluster,
      verdict
    };
  }

  function computeFocusMetrics(state) {
    const buyers = (state && state.buyers) || [];
    const experiments = (state && state.experiments) || [];
    const beliefUpdates = (state && state.beliefUpdates) || [];
    const focusLog = (state && state.focusLog) || { knowledgeHrs: 0, validationHrs: 0 };

    const weights = FOCUS_METRICS_POLICY.weights || {};
    const thresholds = FOCUS_METRICS_POLICY.thresholds || {};
    const messages = FOCUS_METRICS_POLICY.messages || {};

    const wContacted = Number(weights.contacted ?? 1.5);
    const wReplied = Number(weights.repliedOrFurther ?? 2.5);
    const wConfirmed = Number(weights.confirmedSignals ?? 4.0);
    const wExps = Number(weights.completedExps ?? 5.0);
    const wBelief = Number(weights.beliefUpdates ?? 2.0);
    const dangerBelow = Number(thresholds.dangerBelow ?? 35);
    const warnBelow = Number(thresholds.warnBelow ?? 65);

    const ACTIVE_OUTREACH_STAGES = ["DM / Demo Sent", "Replied", "Call Done", "Pain Confirmed", "Spec & Price Confirmed", "Pilot / LOI"];
    const contacted = buyers.filter((b) => ACTIVE_OUTREACH_STAGES.includes(b.status)).length;
    const repliedOrFurther = buyers.filter((b) =>
      ["Replied", "Call Done", "Pain Confirmed", "Spec & Price Confirmed", "Pilot / LOI"].includes(b.status)
    ).length;
    const confirmedSignals = buyers.filter(
      (b) => ["Pain Confirmed", "Spec & Price Confirmed", "Pilot / LOI"].includes(b.status) && isMomTestVerified(b)
    ).length;
    const completedExps = experiments.filter((e) => ["Passed", "Killed", "Pivoted"].includes(e.status)).length;
    const runningExps = experiments.filter((e) => e.status === "Running").length;
    const beliefUpdatesCount = beliefUpdates.length;

    const validationHrs = Math.max(0, Number(focusLog.validationHrs) || 0);
    const knowledgeHrs = Math.max(0, Number(focusLog.knowledgeHrs) || 0);

    const validationPoints =
      contacted * wContacted +
      repliedOrFurther * wReplied +
      confirmedSignals * wConfirmed +
      completedExps * wExps +
      beliefUpdatesCount * wBelief +
      validationHrs;
    const knowledgePoints = knowledgeHrs;
    const totalPoints = validationPoints + knowledgePoints;

    const feasibilityRatioPct = totalPoints <= 0 ? 0 : Math.round((validationPoints / totalPoints) * 100);
    const operatingMode = (confirmedSignals >= 1 || contacted >= 3) ? "ACTIVE_VALIDATION" : "DISCOVERY_AND_VALIDATION";

    let statusTone = "info";
    let statusMessage = messages.zero || "Discovery Mode — Add ideas, run local Gemma correlation, or log initial market tests.";
    if (totalPoints > 0 && feasibilityRatioPct < dangerBelow) {
      statusTone = "info";
      statusMessage = messages.danger || statusMessage;
    } else if (feasibilityRatioPct >= dangerBelow && feasibilityRatioPct < warnBelow) {
      statusTone = "warn";
      statusMessage = messages.warn || "Validation Underway.";
    } else if (feasibilityRatioPct >= warnBelow) {
      statusTone = "success";
      statusMessage = messages.success || "Evidence-Backed Momentum.";
    }

    return {
      contacted,
      repliedOrFurther,
      confirmedSignals,
      completedExps,
      runningExps,
      beliefUpdatesCount,
      operatingMode,
      validationHrs,
      knowledgeHrs,
      validationPoints: Number(validationPoints.toFixed(1)),
      feasibilityRatioPct,
      statusTone,
      statusMessage
    };
  }

  function computeWipHealth(state) {
    const candidates = (state && state.candidates) || [];
    const profile = (state && state.profile) || {};
    const shortlistedCount = candidates.filter((c) => c.reviewStatus === "shortlisted").length;
    const maxWip = Math.max(1, Number(profile.maxShortlistWip ?? PROFILE_DEFAULTS.maxShortlistWip ?? 3));
    const freezeDate = profile.shoppingFreezeDate || PROFILE_DEFAULTS.shoppingFreezeDate || "2026-12-31";
    const freezeMs = Date.parse(`${freezeDate}T23:59:59Z`);
    const nowMs = Date.now();
    const daysUntilFreeze = Number.isFinite(freezeMs) ? Math.ceil((freezeMs - nowMs) / 86400000) : null;
    return {
      shortlistedCount,
      maxWip,
      overLimit: shortlistedCount > maxWip,
      freezeDate,
      daysUntilFreeze,
      freezeReached: daysUntilFreeze !== null && daysUntilFreeze <= 0
    };
  }

  function computeBudgetHealth(state) {
    const ledger = (state && state.ledger) || [];
    const trancheDefs = BUDGET_TRANCHES;
    const spentByGate = {};
    for (const tr of trancheDefs) {
      spentByGate[tr.gate] = 0;
    }

    const nonOutflowGates = new Set(
      NON_TRANCHE_GATES.filter((g) => g.countsAsOutflow === false).map((g) => g.gate)
    );

    let totalBusinessInflow = 0;
    let totalBusinessOutflow = 0;
    let pilotRevenue = 0;

    for (const tx of ledger) {
      const inflow = Math.max(0, Number(tx.inflow) || 0);
      const outflow = Math.max(0, Number(tx.outflow) || 0);
      if (tx.gate === "Init") {
        totalBusinessInflow += inflow;
        continue;
      }
      if (tx.gate === "Pilot Revenue") {
        pilotRevenue += inflow;
        totalBusinessInflow += inflow;
        continue;
      }
      if (tx.gate in spentByGate) {
        spentByGate[tx.gate] += outflow;
      }
      if (!nonOutflowGates.has(tx.gate) && tx.gate !== "Personal Reserve") {
        totalBusinessOutflow += outflow;
        totalBusinessInflow += inflow;
      }
    }

    const rawSgCap = state?.selfGraph?.capitalCeiling ?? state?.selfGraph?.capital_ceiling;
    const rawProfCap = state?.profile?.hardCap;
    const resolvedCap = Number(
      rawSgCap !== undefined && rawSgCap !== null && rawSgCap !== ""
        ? rawSgCap
        : (rawProfCap !== undefined && rawProfCap !== null && rawProfCap !== ""
          ? rawProfCap
          : (CAPITAL_BREACH_CURVE.baselineCap ?? PROFILE_DEFAULTS.hardCap ?? 25000))
    );
    const totalPhase1Cap = Number.isFinite(resolvedCap) && resolvedCap >= 0 ? resolvedCap : 25000;
    const businessCap = totalPhase1Cap;
    const netBusinessBalance = Math.max(0, businessCap + pilotRevenue - totalBusinessOutflow);

    const scaledTranches = scaleBudgetTranches(totalPhase1Cap, trancheDefs);
    const tranches = scaledTranches.map((tr) => {
      const cap = Number(tr.cap || 0);
      const spent = spentByGate[tr.gate] || 0;
      return {
        gate: tr.gate,
        label: tr.label,
        cap,
        spent,
        remaining: Math.max(0, cap - spent),
        overBudget: spent > cap
      };
    });

    return {
      hardCap: businessCap,
      totalPhase1Cap,
      businessCap,
      stepSize: getCapitalStepSize(totalPhase1Cap),
      survivalReserve: Number(PROFILE_DEFAULTS.survivalReserve ?? 0),
      totalBusinessOutflow,
      pilotRevenue,
      netBusinessBalance,
      tranches
    };
  }

  function classifyBuyerOutreach(buyer) {
    const status = String((buyer && buyer.status) || "Not Sent").trim();
    const mtVerified = isMomTestVerified(buyer);
    const claimsHighStage = status === "Pain Confirmed" || status === "Spec & Price Confirmed";
    const isSoftCompliment = claimsHighStage && !mtVerified;
    if (!status || status === "Not Sent") {
      return { bucket: "not_sent", isVerified: false, mtVerified: false, isSoftCompliment: false, badgeLabel: "Not Sent", status: "Not Sent" };
    }
    if (status === "Pilot / LOI" || mtVerified) {
      return {
        bucket: "verified",
        isVerified: true,
        mtVerified,
        isSoftCompliment: false,
        badgeLabel: status === "Pilot / LOI" ? "LOI" : "Mom Test Verified",
        status
      };
    }
    return {
      bucket: "contacted",
      isVerified: false,
      mtVerified: false,
      isSoftCompliment,
      badgeLabel: isSoftCompliment ? "Unverified Praise" : status,
      status
    };
  }

  function classifyIdeaTrack(cand) {
    if (!cand) return "hardware";
    if (typeof cand === "string") {
      const s = cand.trim().toLowerCase();
      if (s === "saas" || s === "service" || s === "hardware") return s;
    }
    const track = String(cand.track || "").toLowerCase();
    const text = `${cand.name || ""} ${cand.whatItIs || ""}`.toLowerCase();
    const flags = cand.flags || {};
    const hasHardwareFlags = Boolean(
      flags.requiresColdFactory ||
      flags.requiresCustomAnalog ||
      flags.requiresCustomMechChem ||
      flags.requiresHeavyBenchHardware ||
      flags.requiresPhysicalHardwareOps
    );
    const hasExplicitHardwareCue = /\b(pcb|iot|sensor|enclosure|firmware|benchtop|hardware|mechatronics|cnc|spindle|machining|appliance)\b/i.test(`${track} ${text}`);
    if (hasHardwareFlags || hasExplicitHardwareCue || /hardware|iot|device|manufacturing|sensor|robotics|mechatronics|physical|appliance|cnc|spindle|machining/i.test(track)) {
      return "hardware";
    }
    if (flags.isSoftwareOrDigital) return "saas";
    if (
      /\b(saas|software|ai|automation|developer|data|cloud|api|compliance|workflow|copilot|webhook|clinic)\b/i.test(track) ||
      /\b(saas|software|api|cloud|workflow|dashboard|compliance|ai agent|copilot|webhook)\b/i.test(text)
    ) {
      return "saas";
    }
    if (!hasExplicitHardwareCue && /\b(3pl|logistics|fulfillment|restock|supply|courier|freight|delivery|distribution|cold-chain|agency|service|marketplace|e-commerce)\b/i.test(`${track} ${text}`)) {
      return "service";
    }
    if (/service|marketplace|distribution/i.test(track)) return "service";
    return "hardware";
  }

  function getTrackEconomicsSchema(candOrTrack) {
    const kind = classifyIdeaTrack(candOrTrack);
    const sym = CURRENCY_CONFIG.symbol || "$";
    if (kind === "saas") {
      return {
        trackKind: "saas",
        unitNoun: "account",
        unitPlural: "accounts",
        unitShort: "acct",
        formLabel: "Product Form & Architecture",
        varCostLabel: "Variable Cost / Acct",
        bomShort: "Infra/API",
        mfgShort: "Onboarding",
        pkgShort: "Payment/Delivery",
        scrapLabel: "Churn / Refund (%)",
        capexLabel: "Build & Launch CapEx",
        inventoryLabel: "Working Reserve / Cloud Buffer",
        recoveryLabel: "recoverable",
        liquidationFieldLabel: "Capital Recovery",
        costDrawerTitle: "Cost Breakdown (Build CapEx, Infra/API COGS & Reserve)",
        capexCardTitle: "One-Time Build & Setup CapEx",
        bomCardTitle: "Recurring Infra / API Cost per Account",
        wcCardTitle: "Cloud & Runway Reserve",
        sellPriceLabel: `Target Price / Acct (${sym})`,
        bomInputLabel: `Infra / API Cost per Acct (${sym})`,
        mfgInputLabel: `Onboarding / Support (${sym})`,
        pkgInputLabel: `Payment / Delivery Fee (${sym})`,
        unitsInputLabel: "Target Volume (Accts/mo)",
        capexInputLabel: `Build & Launch CapEx (${sym})`,
        inventoryInputLabel: `Working / Cloud Reserve (${sym})`,
        moqLabel: "Scope / Seats",
        leadLabel: "Cycle (d)"
      };
    }
    if (kind === "service") {
      return {
        trackKind: "service",
        unitNoun: "client",
        unitPlural: "clients",
        unitShort: "cli",
        formLabel: "Delivery Model & Scope",
        varCostLabel: "Delivery Cost / Client",
        bomShort: "Direct Tools",
        mfgShort: "Fulfillment",
        pkgShort: "Ops/Travel",
        scrapLabel: "Rework / Scope Creep (%)",
        capexLabel: "Setup & Tooling CapEx",
        inventoryLabel: "Working Capital Reserve",
        recoveryLabel: "recoverable",
        liquidationFieldLabel: "Capital Recovery",
        costDrawerTitle: "Cost Breakdown (Setup CapEx, Delivery Cost & Reserve)",
        capexCardTitle: "One-Time Setup & Tooling",
        bomCardTitle: "Recurring Direct Delivery Cost",
        wcCardTitle: "Working Capital Reserve",
        sellPriceLabel: `Target Retainer / Deal (${sym})`,
        bomInputLabel: `Direct Tools / Subs (${sym})`,
        mfgInputLabel: `Fulfillment / Contractor (${sym})`,
        pkgInputLabel: `Logistics / Ops (${sym})`,
        unitsInputLabel: "Target Volume (Clients/mo)",
        capexInputLabel: `Setup & Tooling CapEx (${sym})`,
        inventoryInputLabel: `Working Capital Reserve (${sym})`,
        moqLabel: "Scope / Commitment",
        leadLabel: "Cycle (d)"
      };
    }
    return {
      trackKind: "hardware",
      unitNoun: "unit",
      unitPlural: "units",
      unitShort: "unit",
      formLabel: "Physical Form",
      varCostLabel: "Variable Cost",
      bomShort: "BoM",
      mfgShort: "Mfg",
      pkgShort: "Pkg",
      scrapLabel: "Scrap / Warranty (%)",
      capexLabel: "Gate 1–2 CapEx",
      inventoryLabel: "Initial Inventory",
      recoveryLabel: "3-mo resale",
      liquidationFieldLabel: "Liquidation Recovery",
      costDrawerTitle: "Cost Breakdown (CapEx, Unit BoM & Working Capital)",
      capexCardTitle: "One-Time CapEx / Equipment",
      bomCardTitle: "Recurring Unit Cost & Monthly BoM",
      wcCardTitle: "Initial Inventory / Working Capital",
      sellPriceLabel: `Target Sell Price (${sym})`,
      bomInputLabel: `Landed OTS BOM (${sym})`,
      mfgInputLabel: `Outsourced Mfg (${sym})`,
      pkgInputLabel: `Packaging & Ship (${sym})`,
      unitsInputLabel: "Target Volume (Units/mo)",
      capexInputLabel: `Gate 1–2 CapEx (${sym})`,
      inventoryInputLabel: `Initial Inventory (${sym})`,
      moqLabel: "Ballpark MOQ",
      leadLabel: "Lead (d)"
    };
  }

  function describeParametricCell(code, metaArg) {
    const raw = String(code || "").trim();
    if (!raw) return { code: "", shortLabel: "", tooltip: "", parts: {} };
    const tax = (metaArg && metaArg.taxonomy) || (loadedMeta && loadedMeta.taxonomy) || TAXONOMY || {};
    const lenses = Array.isArray(tax.lenses) ? tax.lenses : [];
    const archetypes = Array.isArray(tax.archetypes) ? tax.archetypes : [];
    const geos = Array.isArray(tax.geos) ? tax.geos : [];

    const lMatch = raw.match(/\b(L\d{1,2})\b/i);
    const aMatch = raw.match(/\b(A\d{1,2})\b/i);
    const gMatch = raw.match(/\b(G\d{1,2})\b/i);
    const lCode = lMatch ? lMatch[1].toUpperCase() : "";
    const aCode = aMatch ? aMatch[1].toUpperCase() : "";
    const gCode = gMatch ? gMatch[1].toUpperCase() : "";

    const lens = lenses.find((x) => String(x.code || "").toUpperCase() === lCode);
    const arch = archetypes.find((x) => String(x.code || "").toUpperCase() === aCode);
    const geo = geos.find((x) => String(x.code || "").toUpperCase() === gCode);

    const cleanLensShort = lens
      ? String(lens.shortName || lens.name || lCode).replace(/^L\d+\s*·\s*/i, "").trim()
      : lCode;
    const cleanArchShort = arch
      ? String(arch.name || aCode).replace(/\s*\([^)]*\)/g, "").split("/")[0].trim()
      : aCode;
    const cleanGeoShort = geo
      ? String(geo.name || gCode).split("/")[0].trim()
      : gCode;

    const shortParts = [cleanLensShort, cleanArchShort, cleanGeoShort].filter(Boolean);
    const shortLabel = shortParts.length ? shortParts.join(" · ") : raw;
    const tipParts = [
      lens ? `${lCode}: ${lens.name}` : (lCode || ""),
      arch ? `${aCode}: ${arch.name}` : (aCode || ""),
      geo ? `${gCode}: ${geo.name}` : (gCode || "")
    ].filter(Boolean);
    const tooltip = tipParts.length ? `${raw} — ${tipParts.join(" | ")}` : raw;
    return {
      code: raw,
      shortLabel,
      tooltip,
      parts: { lens: lens || null, archetype: arch || null, geo: geo || null }
    };
  }

  function getDefaultSelfGraph() {
    return {
      id: "default",
      capitalCeiling: Number(PROFILE_DEFAULTS.hardCap ?? 25000),
      runwayMonths: 12,
      weeklyHoursAvailable: 20,
      paybackHorizonDays: 60,
      riskTolerance: "balanced",
      verifiableSkills: [],
      ownedAssets: [],
      socialAgency: [],
      interests: [],
      antiGoals: [],
      groundRealitiesNote: ""
    };
  }

  function evaluateSelfGraphConstraints(opp, selfGraph, profile) {
    const sg = selfGraph && typeof selfGraph === "object" ? selfGraph : getDefaultSelfGraph();
    const econ = (opp && typeof opp.econ === "object" && opp.econ) || {};
    const ue = computeUnitEconomics(econ, profile);

    const capReq = Math.round(Math.max(0, Number(econ.capex || 0)) + Math.max(0, Number(econ.initialInventory || 0)));
    const rawHrs = opp?.requiredWeeklyHours !== undefined ? opp.requiredWeeklyHours : (opp?.required_weekly_hours ?? 15);
    const weeklyHrs = Number.isFinite(Number(rawHrs)) ? Math.max(0, Number(rawHrs)) : 15;
    const rawPb = opp?.paybackDays !== undefined ? opp.paybackDays : opp?.payback_days;
    const paybackDays = (rawPb !== undefined && rawPb !== null && Number.isFinite(Number(rawPb)))
      ? Math.max(1, Math.round(Number(rawPb)))
      : parseTimeToCashDays(opp?.timeToCash);

    const capLimit = Math.max(0, Number(sg.capitalCeiling ?? sg.capital_ceiling ?? 25000));
    const hrsLimit = Math.max(1, Number(sg.weeklyHoursAvailable ?? sg.weekly_hours_available ?? 20));
    const pbLimit = Math.max(1, Math.round(Number(sg.paybackHorizonDays ?? sg.payback_horizon_days ?? 60)));
    const runwayMonths = Math.max(0.5, Number(sg.runwayMonths ?? sg.runway_months ?? 12));
    const runwayDays = Math.max(15, Math.round(runwayMonths * 30));
    const riskTol = String(sg.riskTolerance || sg.risk_tolerance || "balanced").trim().toLowerCase();

    const violations = [];
    if (capReq > capLimit) {
      violations.push({
        code: "CAPITAL_EXCEEDED",
        label: "Capital > Ceiling",
        actual: capReq,
        limit: Math.round(capLimit)
      });
    }
    if (weeklyHrs > hrsLimit) {
      violations.push({
        code: "HOURS_EXCEEDED",
        label: "Weekly Hours > Limit",
        actual: Number(weeklyHrs.toFixed(1)),
        limit: Number(hrsLimit.toFixed(1))
      });
    }
    if (paybackDays > pbLimit) {
      violations.push({
        code: "PAYBACK_EXCEEDED",
        label: "Payback > Horizon",
        actual: paybackDays,
        limit: pbLimit
      });
    }
    if (paybackDays > runwayDays) {
      violations.push({
        code: "RUNWAY_EXCEEDED",
        label: "Payback > Runway",
        actual: paybackDays,
        limit: runwayDays
      });
    }
    if (riskTol === "conservative" && (capReq > capLimit * 0.5 || Number(ue.maxUnrecoverableLoss || 0) > capLimit * 0.25)) {
      violations.push({
        code: "RISK_EXCEEDED",
        label: "Downside Exceeds Conservative Tolerance",
        actual: Math.round(Number(ue.maxUnrecoverableLoss || 0)),
        limit: Math.round(capLimit * 0.25)
      });
    }

    const levRaw = Array.isArray(opp?.leverageTags) ? opp.leverageTags : (Array.isArray(opp?.leverage_tags) ? opp.leverage_tags : []);
    const dossier = (opp && typeof opp.dossier === "object" && opp.dossier) || {};
    const rawWhat = String(opp?.whatItIs || opp?.problem_statement || "");
    const strippedWhat = _stripCustomerPainClauses(rawWhat);
    const oppHay = [
      String(opp?.name || opp?.title || ""),
      String(opp?.track || ""),
      strippedWhat,
      String(dossier.solutionDetail || ""),
      String(dossier.physicalForm || ""),
      String(opp?.riskCatch || ""),
      String(opp?.blackbox || ""),
      String(opp?.moat || ""),
      levRaw.map((x) => String(x)).join(" "),
      (opp?.tags || []).map((x) => String(x)).join(" ")
    ].join(" ").toLowerCase();
    const oppHayNorm = oppHay.replace(/[^a-z0-9]+/g, " ");
    const oppWords = new Set(oppHay.match(/[a-z0-9]{4,}/g) || []);
    const advisories = [];
    const antiGoals = sg.antiGoals || sg.anti_goals || [];
    for (const ag of antiGoals) {
      const agLabel = (ag && typeof ag === "object") ? String(ag.name || ag.label || ag) : String(ag);
      const allToks = _extractLeverageTokens(ag).filter((t) => t.length >= 4);
      const specToks = allToks.filter((t) => !_ANTI_GOAL_GENERIC_TOKENS.has(t));
      const specSet = new Set(specToks);
      const agNormWords = (agLabel.toLowerCase().match(/[a-z0-9]{3,}/g) || []).filter((w) => !_STOP_LEV.has(w));
      const bigrams = [];
      for (let bi = 0; bi < agNormWords.length - 1; bi += 1) {
        const w1 = agNormWords[bi];
        const w2 = agNormWords[bi + 1];
        if (specSet.has(w1) || specSet.has(w2)) {
          bigrams.push(`${w1} ${w2}`);
        }
      }
      let matched = false;
      if (specToks.length === 1 && allToks.length <= 2) {
        matched = oppWords.has(specToks[0]);
      } else if (specToks.length >= 2) {
        const specHits = specToks.filter((t) => oppWords.has(t)).length;
        const phraseHit = bigrams.some((bg) => oppHayNorm.includes(` ${bg} `) || oppHayNorm.startsWith(`${bg} `) || oppHayNorm.endsWith(` ${bg}`) || oppHayNorm === bg);
        matched = specHits >= 2 || phraseHit;
      } else if (specToks.length === 1 && allToks.length > 2) {
        const phraseHit = bigrams.some((bg) => oppHayNorm.includes(` ${bg} `) || oppHayNorm.startsWith(`${bg} `) || oppHayNorm.endsWith(` ${bg}`) || oppHayNorm === bg);
        matched = phraseHit;
      } else if (agNormWords.length >= 2) {
        const rawBg = `${agNormWords[0]} ${agNormWords[1]}`;
        matched = oppHayNorm.includes(rawBg);
      }
      if (matched) {
        advisories.push({
          code: "ANTI_GOAL_CONFLICT",
          label: "Conflicts with Anti-Goal",
          detail: agLabel
        });
      }
    }

    return {
      passes: violations.length === 0,
      violations,
      advisories,
      metrics: {
        capitalRequired: capReq,
        weeklyHours: Number(weeklyHrs.toFixed(1)),
        paybackDays,
        maxUnrecoverableLoss: Math.round(Number(ue.maxUnrecoverableLoss || 0))
      }
    };
  }

  const _STOP_LEV = new Set(["and", "the", "for", "with"]);
  const _ANTI_GOAL_GENERIC_TOKENS = new Set([
    "margin", "margins", "manual", "manually", "multi", "month", "months", "commercial",
    "high", "low", "cost", "costs", "heavy", "long", "slow", "small", "large", "scale",
    "team", "teams", "work", "ops", "operations", "process", "data", "tool", "tools",
    "system", "systems", "model", "service", "services", "business", "customer", "customers",
    "client", "clients", "product", "products"
  ]);
  const _PAIN_CLAUSE_RE = /\b(?:replaces?|eliminates?|automates?|removes?|ends?|solves?|stops?|catches?|prevents?|avoids?|without|instead\s+of|tired\s+of|pain\s+of|customers?\s+(?:currently\s+)?(?:suffer|face|do|waste|spend|struggle|handle|endure))\b[^.;,\n]{0,75}/gi;
  function _stripCustomerPainClauses(text) {
    return String(text || "").replace(_PAIN_CLAUSE_RE, " ");
  }
  const _COMMITMENT_TIER_WEIGHTS = {
    opinion: 0.25,
    desk: 0.45,
    time: 0.75,
    cash: 1.0
  };

  function _tokenizeWithSingulars(raw, filterStop = true) {
    const parts = String(raw || "").toLowerCase().match(/[a-z0-9]{3,}/g) || [];
    const out = [];
    const seen = new Set();
    for (const p of parts) {
      if (filterStop && _STOP_LEV.has(p)) continue;
      if (!seen.has(p)) {
        seen.add(p);
        out.push(p);
      }
      if (p.length >= 4 && p.endsWith("s")) {
        const sing = p.slice(0, -1);
        if (sing.length >= 3 && (!filterStop || !_STOP_LEV.has(sing)) && !seen.has(sing)) {
          seen.add(sing);
          out.push(sing);
        }
      }
    }
    return out;
  }

  function _extractLeverageTokens(item) {
    if (typeof item === "string") {
      return _tokenizeWithSingulars(item, true);
    }
    if (item && typeof item === "object") {
      const keys = ["name", "domain", "category", "network", "distribution_reach", "distributionReach", "notes"];
      let raw = keys.map((k) => String(item[k] || "")).join(" ");
      if (Array.isArray(item.keywords)) raw += " " + item.keywords.map((x) => String(x)).join(" ");
      return _tokenizeWithSingulars(raw, true);
    }
    return [];
  }

  function _indexByOpportunity(evidenceAtoms, bets) {
    const evByOpp = new Map();
    for (const a of evidenceAtoms || []) {
      if (!a || typeof a !== "object") continue;
      const aIds = Array.isArray(a.opportunityIds) ? a.opportunityIds : (Array.isArray(a.opportunity_ids) ? a.opportunity_ids : []);
      const aPrim = String(a.opportunityId || a.opportunity_id || "");
      const seen = new Set();
      if (aPrim) {
        seen.add(aPrim);
        if (!evByOpp.has(aPrim)) evByOpp.set(aPrim, []);
        evByOpp.get(aPrim).push(a);
      }
      for (const rawOid of aIds) {
        const oid = String(rawOid || "");
        if (oid && !seen.has(oid)) {
          seen.add(oid);
          if (!evByOpp.has(oid)) evByOpp.set(oid, []);
          evByOpp.get(oid).push(a);
        }
      }
    }
    const betsByOpp = new Map();
    for (const b of bets || []) {
      if (!b || typeof b !== "object") continue;
      const oid = String(b.opportunityId || b.opportunity_id || "");
      if (oid) {
        if (!betsByOpp.has(oid)) betsByOpp.set(oid, []);
        betsByOpp.get(oid).push(b);
      }
    }
    return { evByOpp, betsByOpp };
  }

  function computeOpportunityMcda(opp, selfGraph, evidenceAtoms, bets, profile, buyers, experiments, opts) {
    const sg = selfGraph && typeof selfGraph === "object" ? selfGraph : getDefaultSelfGraph();
    const oid = String(opp?.id || "");
    const ev = evaluateCandidate(opp, { profile, buyers: buyers || [], experiments: experiments || [] });
    const scores = (ev.effectiveScores && typeof ev.effectiveScores === "object")
      ? ev.effectiveScores
      : ((opp && typeof opp.scores === "object" && opp.scores) || {});
    const ue = ev.unitEcon || {};

    let linkedAtoms;
    if (opts && Array.isArray(opts.linkedAtoms)) {
      linkedAtoms = opts.linkedAtoms;
    } else {
      linkedAtoms = [];
      for (const a of evidenceAtoms || []) {
        if (!a || typeof a !== "object") continue;
        const aIds = Array.isArray(a.opportunityIds) ? a.opportunityIds : (Array.isArray(a.opportunity_ids) ? a.opportunity_ids : []);
        const aPrim = String(a.opportunityId || a.opportunity_id || "");
        if (oid && (aPrim === oid || aIds.includes(oid))) {
          linkedAtoms.push(a);
        }
      }
    }
    const linkedBets = (opts && Array.isArray(opts.linkedBets))
      ? opts.linkedBets
      : (bets || []).filter(
          (b) => b && typeof b === "object" && String(b.opportunityId || b.opportunity_id || "") === oid
        );

    const execPts =
      Math.max(0, Math.min(10, Number(scores.blackBoxPurity || 0))) +
      Math.max(0, Math.min(10, Number(scores.gate0SpeedCost || 0))) +
      Math.max(0, Math.min(5, Number(scores.ipPilotFit || 0)));
    const execScore = (execPts / 25) * 45;

    const levRaw = Array.isArray(opp?.leverageTags) ? opp.leverageTags : (Array.isArray(opp?.leverage_tags) ? opp.leverage_tags : []);
    const oppHay = [
      String(opp?.name || opp?.title || ""),
      String(opp?.track || ""),
      String(opp?.whatItIs || opp?.problem_statement || ""),
      String(opp?.buyer || opp?.target_buyer || ""),
      String(opp?.blackbox || ""),
      String(opp?.moat || ""),
      levRaw.map((x) => String(x)).join(" "),
      (opp?.tags || []).map((x) => String(x)).join(" ")
    ].join(" ").toLowerCase();
    const oppTokens = new Set(_tokenizeWithSingulars(oppHay, false));

    const skills = sg.verifiableSkills || sg.verifiable_skills || [];
    const assets = sg.ownedAssets || sg.owned_assets || [];
    const agency = sg.socialAgency || sg.social_agency || [];
    const interests = sg.interests || [];

    let levScore = 24.75;
    if (skills.length || assets.length || agency.length) {
      const skillHits = skills.filter((it) => _extractLeverageTokens(it).some((t) => oppTokens.has(t))).length;
      const assetHits = assets.filter((it) => _extractLeverageTokens(it).some((t) => oppTokens.has(t))).length;
      const agencyHits = agency.filter((it) => _extractLeverageTokens(it).some((t) => oppTokens.has(t))).length;
      const sPart = skills.length ? 20 * Math.min(1, skillHits / Math.max(1, Math.min(2, skills.length))) : 10;
      const agPart = agency.length ? 15 * Math.min(1, agencyHits / Math.max(1, Math.min(2, agency.length))) : 7.5;
      const asPart = assets.length ? 10 * Math.min(1, assetHits / Math.max(1, Math.min(2, assets.length))) : 5;
      levScore = sPart + agPart + asPart;
    }

    let interestFit = 50;
    let interestDelta = 0;
    if (interests.length) {
      const intHits = interests.filter((it) => _extractLeverageTokens(it).some((t) => oppTokens.has(t))).length;
      interestFit = pyRound(Math.max(0, Math.min(100, (intHits / Math.max(1, Math.min(3, interests.length))) * 100)));
      interestDelta = (interestFit - 50) * 0.16;
    }

    const mismatches = ev.mismatches || [];
    const edgeFitBonus = mismatches.length === 0 ? 10 : -15 * mismatches.length;
    const personalEdge = pyRound(Math.max(0, Math.min(100, execScore + levScore + edgeFitBonus + interestDelta)));

    const commPts =
      Math.max(0, Math.min(20, Number(scores.bleedingBudget || 0))) +
      Math.max(0, Math.min(15, Number(scores.speedToCash || 0))) +
      Math.max(0, Math.min(15, Number(scores.channelReach || 0))) +
      Math.max(0, Math.min(10, Number(scores.unitEcon || 0))) +
      Math.max(0, Math.min(5, Number(scores.volumeSafety || 0)));
    const commScore = (commPts / 65) * 78;
    const gm = Number(/** @type {any} */ (ue).grossMarginPct || 0);
    const gmBonus = gm >= 55 ? 12 : (gm >= 35 ? 6 : 0);
    const mktCats = new Set(["demand", "pricing", "buyer_access", "competition"]);
    const verMkt = linkedAtoms.filter((a) => mktCats.has(String(a.category || "").toLowerCase()) && a.confidence === "Verified").length;
    const conMkt = linkedAtoms.filter((a) => mktCats.has(String(a.category || "").toLowerCase()) && a.confidence === "Contradicted").length;
    const mktEvDelta = Math.min(18, 6 * verMkt) - Math.min(30, 12 * conMkt);
    const marketPull = pyRound(Math.max(0, Math.min(100, commScore + gmBonus + mktEvDelta)));

    const contradictedIds = new Set(
      linkedAtoms
        .filter((a) => String(a.confidence || "") === "Contradicted" && a.id)
        .map((a) => String(a.id))
    );
    const contradictedCnt = linkedAtoms.filter((a) => String(a.confidence || "") === "Contradicted").length;
    let activeRefuteOnlyCnt = 0;
    let resolvedW = 0;
    let totalW = 0;
    let confRaw = 0;
    let researchCoverage = 0;
    if (linkedAtoms.length) {
      let weightedSum = 0;
      for (const a of linkedAtoms) {
        const w = Math.max(1, Math.min(5, Number(a.riskWeight ?? a.risk_weight ?? 3)));
        const confS = String(a.confidence || "Unknown");
        const stance = String(a.stance || "neutral").trim().toLowerCase();
        let coef = 0;
        if (confS === "Contradicted" || stance === "refutes") {
          coef = 0;
        } else if (confS === "Verified") {
          const mode = String(a.evidenceMode || a.evidence_mode || "desk").trim().toLowerCase();
          let tier = String(a.commitmentTier || a.commitment_tier || "").trim().toLowerCase();
          if (!(tier in _COMMITMENT_TIER_WEIGHTS)) {
            tier = mode === "market" ? "time" : "desk";
          }
          coef = _COMMITMENT_TIER_WEIGHTS[tier];
        } else if (confS === "Assumed") {
          coef = 0.05;
        }
        if (confS === "Verified" || confS === "Contradicted") {
          resolvedW += w;
        }
        if (stance === "refutes" && confS !== "Contradicted") {
          const cTarget = String(a.contradictsId || a.contradicts_id || "").trim();
          if (!cTarget || !contradictedIds.has(cTarget)) {
            activeRefuteOnlyCnt += 1;
          }
        }
        totalW += w;
        weightedSum += w * coef;
      }
      const penalty = 15 * contradictedCnt + 10 * activeRefuteOnlyCnt;
      confRaw = (weightedSum / Math.max(5, totalW)) * 100 - penalty;
      researchCoverage = pyRound(Math.max(0, Math.min(100, (resolvedW / Math.max(5, totalW)) * 100)));
    } else {
      const passedBets = linkedBets.filter((b) => String(b.status || "").toLowerCase() === "passed").length;
      const evLvl = Number(ev.evidence?.level || 0);
      confRaw = Math.min(40, evLvl * 10 + passedBets * 15);
      researchCoverage = 0;
    }
    const confidence = pyRound(Math.max(0, Math.min(100, confRaw)));

    const cEval = (opts && opts.constraintEval) ? opts.constraintEval : evaluateSelfGraphConstraints(opp, sg, profile);
    const met = cEval.metrics;
    const capLim = Math.max(1, Number(sg.capitalCeiling ?? sg.capital_ceiling ?? 25000));
    const hrsLim = Math.max(1, Number(sg.weeklyHoursAvailable ?? sg.weekly_hours_available ?? 20));
    const pbLim = Math.max(1, Number(sg.paybackHorizonDays ?? sg.payback_horizon_days ?? 60));
    const capRatio = Math.min(1.5, Number(met.capitalRequired) / capLim);
    const hrsRatio = Math.min(1.5, Number(met.weeklyHours) / hrsLim);
    const pbRatio = Math.min(1.5, Number(met.paybackDays) / pbLim);
    const effort = pyRound(Math.max(0, Math.min(100, (0.4 * capRatio + 0.35 * hrsRatio + 0.25 * pbRatio) * 66.6667)));

    let quadrant = "ELIMINATE_OR_DEFER";
    if (marketPull >= 50 && personalEdge >= 50) quadrant = "PRIME_WEDGE";
    else if (marketPull < 50 && personalEdge >= 50) quadrant = "UNFAIR_EDGE";
    else if (marketPull >= 50 && personalEdge < 50) quadrant = "MARKET_TRAP";

    const unresolved = linkedAtoms.filter((a) => a.confidence !== "Verified");
    unresolved.sort((a, b) => {
      const ra = a.confidence === "Contradicted" ? 2 : (a.confidence === "Unknown" ? 1 : 0);
      const rb = b.confidence === "Contradicted" ? 2 : (b.confidence === "Unknown" ? 1 : 0);
      if (rb !== ra) return rb - ra;
      const wa = Number(a.riskWeight ?? a.risk_weight ?? 3);
      const wb = Number(b.riskWeight ?? b.risk_weight ?? 3);
      if (wb !== wa) return wb - wa;
      return String(a.id || "").localeCompare(String(b.id || ""));
    });

    return {
      personal_edge: personalEdge,
      market_pull: marketPull,
      confidence,
      research_coverage: researchCoverage,
      effort,
      interest_fit: interestFit,
      quadrant,
      unresolvedContradictions: contradictedCnt,
      highestRiskAtomId: unresolved.length ? unresolved[0].id : null,
      evidenceCount: linkedAtoms.length
    };
  }

  function rankNextBestActions(opportunities, selfGraph, evidenceAtoms, bets, profile, buyers, experiments, opts) {
    const sg = selfGraph && typeof selfGraph === "object" ? selfGraph : getDefaultSelfGraph();
    const oppById = new Map();
    const mcdaById = new Map();
    const cById = new Map();

    const preMcda =
      opts && opts.mcdaById && typeof opts.mcdaById.has === "function" && typeof opts.mcdaById.get === "function"
        ? opts.mcdaById
        : null;
    const preConstraints =
      opts && opts.constraintsById && typeof opts.constraintsById.has === "function" && typeof opts.constraintsById.get === "function"
        ? opts.constraintsById
        : null;
    const indexed = preMcda ? null : _indexByOpportunity(evidenceAtoms, bets);

    for (const o of opportunities || []) {
      if (!o || typeof o !== "object" || !o.id) continue;
      const oid = String(o.id);
      const st = String(o.oppStatus || o.status || (o.reviewStatus === "dismissed" ? "killed" : "exploring")).toLowerCase();
      if (st === "killed") continue;
      oppById.set(oid, o);
      const cEval = (preConstraints && preConstraints.has(oid))
        ? preConstraints.get(oid)
        : evaluateSelfGraphConstraints(o, sg, profile);
      cById.set(oid, cEval);
      const mcda = (preMcda && preMcda.has(oid))
        ? preMcda.get(oid)
        : computeOpportunityMcda(o, sg, evidenceAtoms, bets, profile, buyers, experiments, {
            linkedAtoms: indexed.evByOpp.get(oid) || [],
            linkedBets: indexed.betsByOpp.get(oid) || [],
            constraintEval: cEval
          });
      mcdaById.set(oid, mcda);
    }

    const betByEv = new Map();
    for (const b of bets || []) {
      if (!b || typeof b !== "object") continue;
      const eid = String(b.evidenceId || b.evidence_id || "").trim();
      if (!eid) continue;
      const bStatus = String(b.status || "").trim().toLowerCase();
      const prevB = betByEv.get(eid);
      if (!prevB || (bStatus === "running" && String(prevB.status || "").trim().toLowerCase() !== "running")) {
        betByEv.set(eid, b);
      }
    }

    const ranked = [];
    for (const a of evidenceAtoms || []) {
      if (!a || typeof a !== "object" || String(a.confidence || "") === "Verified") continue;
      const rawIds = Array.isArray(a.opportunityIds) ? a.opportunityIds : (Array.isArray(a.opportunity_ids) ? a.opportunity_ids : []);
      const prim = String(a.opportunityId || a.opportunity_id || "");
      const candIds = rawIds.map((x) => String(x)).filter((x) => oppById.has(x));
      if (prim && oppById.has(prim) && !candIds.includes(prim)) candIds.unshift(prim);
      if (!candIds.length) continue;

      let bestOid = candIds[0];
      let bestSum = -1;
      for (const cid of candIds) {
        const sc = mcdaById.get(cid).market_pull + mcdaById.get(cid).personal_edge;
        if (sc > bestSum) {
          bestSum = sc;
          bestOid = cid;
        }
      }
      const opp = oppById.get(bestOid);
      const mcda = mcdaById.get(bestOid);
      const cChk = cById.get(bestOid);

      const rw = Math.max(1, Math.min(5, Math.round(Number(a.riskWeight ?? a.risk_weight ?? 3))));
      const conf = String(a.confidence || "Unknown");
      const u = conf === "Contradicted" ? 1.6 : (conf === "Unknown" ? 1.25 : 0.85);
      const viability = Math.max(0.25, (0.5 * mcda.market_pull + 0.5 * mcda.personal_edge) / 100);
      const cFit = cChk.passes ? 1 : 0.45;

      const mode = String(a.evidenceMode || a.evidence_mode || "desk").trim().toLowerCase();
      const actionType = mode === "desk" ? "gemini_research" : "validation_bet";
      const exBet = betByEv.get(String(a.id || ""));
      const hasRunningBet = Boolean(exBet && String(exBet.status || "").trim().toLowerCase() === "running");
      const rawTbh = exBet ? (exBet.timeBoxHours ?? exBet.time_box_hours) : null;
      const tbhNum = rawTbh !== null && rawTbh !== undefined && Number.isFinite(Number(rawTbh)) ? Number(rawTbh) : 0;
      const effortHours = tbhNum > 0 ? tbhNum : (mode === "desk" ? 2.0 : 4.0);
      const effortDivisor = Math.sqrt(Math.max(0.5, effortHours));
      const betMultiplier = hasRunningBet ? 0.4 : 1.0;
      const voiScore = pyRound((viability * (rw * rw) * u * cFit * betMultiplier / effortDivisor) * 100) / 10;

      ranked.push({
        id: `nba-${a.id}`,
        opportunityId: bestOid,
        opportunityTitle: String(opp.name || opp.title || bestOid),
        evidenceId: String(a.id || ""),
        claim: String(a.claim || ""),
        category: String(a.category || "demand"),
        confidence: conf,
        riskWeight: rw,
        evidenceMode: mode,
        voiScore,
        effortHours: pyRound(effortHours, 1),
        hasRunningBet,
        actionType,
        constraintPasses: Boolean(cChk.passes),
        existingBetId: exBet ? String(exBet.id || "") : null
      });
    }

    ranked.sort((a, b) => {
      if (b.voiScore !== a.voiScore) return b.voiScore - a.voiScore;
      if (b.riskWeight !== a.riskWeight) return b.riskWeight - a.riskWeight;
      const tc = a.opportunityTitle.localeCompare(b.opportunityTitle);
      if (tc !== 0) return tc;
      return a.evidenceId.localeCompare(b.evidenceId);
    });
    return ranked;
  }

  // ---------- COMPOSABLE REVENUE CIRCUITS: STAGES, DAG CYCLES, CONTINUITY & SWAP SIMULATOR ----------

  const CANONICAL_IDEA_STAGES = [
    "discovery",
    "sourcing",
    "prototype",
    "build",
    "pilot",
    "fulfillment",
    "distribution",
    "finance",
    "support"
  ];
  const CANONICAL_STAGE_ORDER = Object.fromEntries(CANONICAL_IDEA_STAGES.map((s, idx) => [s, idx + 1]));
  const DEFAULT_STAGE_ALIASES = {
    validation: "pilot",
    sales: "distribution"
  };
  const CAPEX_RESOURCE_CATEGORIES = new Set(["equipment", "facility", "capital_facility"]);
  const DEMAND_ENTITY_ROLES = new Set(["Buyer", "Customer", "Client", "Integrator"]);
  const SUPPLY_ROLE_GROUPS = new Set(["supply", "supply_chain", "enabling"]);
  const SUPPLY_EQ_DOMAINS = new Set(["provider", "supply_chain", "physical_resource", "capability"]);
  const DEMAND_EQ_DOMAINS = new Set(["buyer_segment", "procurer"]);
  const SUPPLY_FLOW_TYPES = new Set(["material", "agency", "data"]);

  function _cmpStr(a, b) {
    return a < b ? -1 : (a > b ? 1 : 0);
  }

  function _mapLookup(mapOrObj, key) {
    if (!mapOrObj || !key) return undefined;
    if (typeof mapOrObj.get === "function") return mapOrObj.get(key);
    if (typeof mapOrObj === "object") return mapOrObj[key];
    return undefined;
  }

  function normalizeIdeaStage(stage, defaultStage = "build") {
    const eco = ECOSYSTEM_RULES || {};
    const rawStages = Array.isArray(eco.ideaStages) ? eco.ideaStages : [];
    const valid = new Set(
      rawStages
        .map((st) => (st && typeof st === "object" && st.key ? String(st.key).trim().toLowerCase() : ""))
        .filter(Boolean)
    );
    if (valid.size === 0) {
      for (const s of CANONICAL_IDEA_STAGES) valid.add(s);
    }
    const aliases = { ...DEFAULT_STAGE_ALIASES };
    if (eco.stageAliases && typeof eco.stageAliases === "object") {
      for (const [k, v] of Object.entries(eco.stageAliases)) {
        aliases[String(k).trim().toLowerCase()] = String(v).trim().toLowerCase();
      }
    }
    const norm = String(stage || "").trim().toLowerCase().replace(/[\s-]+/g, "_");
    const mapped = aliases[norm] || norm;
    if (valid.has(mapped)) return mapped;
    const defNorm = String(defaultStage || "build").trim().toLowerCase().replace(/[\s-]+/g, "_");
    const defMapped = aliases[defNorm] || defNorm;
    return valid.has(defMapped) ? defMapped : "build";
  }

  function _extractEdgePair(edge) {
    if (Array.isArray(edge) && edge.length >= 2) {
      const u = String(edge[0] || "").trim();
      const v = String(edge[1] || "").trim();
      return (u && v) ? [u, v] : null;
    }
    if (edge && typeof edge === "object") {
      const u = String(edge.from || edge.source || edge.fromId || edge.from_id || edge.upstream || "").trim();
      const v = String(edge.to || edge.target || edge.toId || edge.to_id || edge.downstream || "").trim();
      return (u && v) ? [u, v] : null;
    }
    return null;
  }

  function findIdeaCyclePath(edges, candidateEdge = null) {
    const adjSets = new Map();
    const allNodes = new Set();
    for (const rawE of edges || []) {
      const pair = _extractEdgePair(rawE);
      if (!pair) continue;
      const [u, v] = pair;
      allNodes.add(u);
      allNodes.add(v);
      if (!adjSets.has(u)) adjSets.set(u, new Set());
      adjSets.get(u).add(v);
    }
    const adj = new Map();
    for (const [k, vs] of adjSets.entries()) {
      adj.set(k, Array.from(vs).sort(_cmpStr));
    }

    if (candidateEdge !== null && candidateEdge !== undefined) {
      const candPair = _extractEdgePair(candidateEdge);
      if (!candPair) return [];
      const [cu, cv] = candPair;
      if (cu === cv) return [cu, cv];
      const queue = [cv];
      const parent = new Map([[cv, null]]);
      let qIdx = 0;
      while (qIdx < queue.length) {
        const cur = queue[qIdx++];
        if (cur === cu) {
          const revPath = [];
          let node = cu;
          while (node !== null && node !== undefined) {
            revPath.push(node);
            node = parent.get(node);
          }
          revPath.reverse();
          return [cu, ...revPath];
        }
        for (const nxt of adj.get(cur) || []) {
          if (!parent.has(nxt)) {
            parent.set(nxt, cur);
            queue.push(nxt);
          }
        }
      }
      return [];
    }

    const color = new Map();
    const stack = [];
    const posInStack = new Map();

    const dfs = (node) => {
      color.set(node, 1);
      posInStack.set(node, stack.length);
      stack.push(node);
      for (const nxt of adj.get(node) || []) {
        const st = color.get(nxt) || 0;
        if (st === 1) {
          const idx = posInStack.get(nxt);
          return [...stack.slice(idx), nxt];
        }
        if (st === 0) {
          const found = dfs(nxt);
          if (found) return found;
        }
      }
      stack.pop();
      posInStack.delete(node);
      color.set(node, 2);
      return null;
    };

    for (const start of Array.from(allNodes).sort(_cmpStr)) {
      if ((color.get(start) || 0) === 0) {
        const found = dfs(start);
        if (found) return found;
      }
    }
    return [];
  }

  function wouldCreateIdeaCycle(edges, candidateEdge = null) {
    return findIdeaCyclePath(edges, candidateEdge).length > 0;
  }

  function inferSequentialFallbackFlows(ideaId, stageAssignments, entitiesById = null, resourcesById = null, ideasById = null) {
    const iid = String(ideaId || "").trim();
    if (!iid) return [];

    const filtered = (stageAssignments || []).filter((sa) => {
      if (!sa || typeof sa !== "object") return false;
      return String(sa.ideaId || sa.idea_id || "").trim() === iid;
    });

    const saStage = (sa) => normalizeIdeaStage(sa.stage, "build");
    const saStep = (sa) => {
      const raw = sa.sequenceStep !== undefined && sa.sequenceStep !== null ? sa.sequenceStep : sa.sequence_step;
      const n = Number(raw);
      return Number.isFinite(n) && raw !== null && raw !== "" ? Math.trunc(n) : 1;
    };

    filtered.sort((a, b) => {
      const sd = saStep(a) - saStep(b);
      if (sd !== 0) return sd;
      const od = (CANONICAL_STAGE_ORDER[saStage(a)] || 99) - (CANONICAL_STAGE_ORDER[saStage(b)] || 99);
      if (od !== 0) return od;
      return _cmpStr(String(a.id || ""), String(b.id || ""));
    });

    const flows = [];
    for (let i = 0; i < filtered.length - 1; i++) {
      const saA = filtered[i];
      const saB = filtered[i + 1];
      const aType = String(saA.assigneeType || saA.assignee_type || "entity").trim().toLowerCase();
      const aId = String(saA.assigneeId || saA.assignee_id || "").trim();
      const bType = String(saB.assigneeType || saB.assignee_type || "entity").trim().toLowerCase();
      const bId = String(saB.assigneeId || saB.assignee_id || "").trim();
      if (!aId || !bId || (aType === bType && aId === bId)) continue;
      const aStage = saStage(saA);
      const bStage = saStage(saB);

      let flowType = "material";
      let latency = 0;
      if (aType === "entity") {
        const ent = _mapLookup(entitiesById, aId);
        if (ent && typeof ent === "object") {
          const rawLt = ent.leadTimeDays !== undefined && ent.leadTimeDays !== null ? ent.leadTimeDays : ent.lead_time_days;
          latency = Math.max(0, Number(rawLt || 0));
        }
      }
      if (aStage === "finance") {
        flowType = "capital";
      } else if (aType === "entity") {
        const ent = _mapLookup(entitiesById, aId);
        const rg = ent && typeof ent === "object" ? classifyEntityRoleGroup(ent.role) : "supply";
        if (rg === "enabling" || rg === "supply_chain") flowType = "agency";
      } else if (aType === "resource") {
        const res = _mapLookup(resourcesById, aId);
        const rdom = res && typeof res === "object"
          ? inferResourceDomain(res.category, res.resourceDomain || res.resource_domain || "")
          : "physical";
        if (rdom === "digital") flowType = "data";
      } else if (aType === "idea") {
        const sub = _mapLookup(ideasById, aId);
        const odom = String((sub && (sub.outputDomain || sub.output_domain)) || "").trim().toLowerCase();
        if (odom === "digital") flowType = "data";
      }

      flows.push({
        id: `cf-inf-${saA.id}-${saB.id}`,
        ideaId: iid,
        fromNodeType: aType,
        fromNodeId: aId,
        toNodeType: bType,
        toNodeId: bId,
        flowType,
        stage: bStage,
        label: "",
        unitValueUsd: 0,
        latencyDays: latency,
        notes: "",
        isInferred: true
      });
    }

    for (const sa of filtered) {
      const aType = String(sa.assigneeType || sa.assignee_type || "entity").trim().toLowerCase();
      const aId = String(sa.assigneeId || sa.assignee_id || "").trim();
      if (aType !== "entity" || !aId) continue;
      const ent = _mapLookup(entitiesById, aId);
      if (!ent || typeof ent !== "object") continue;
      const role = String(ent.role || "").trim();
      const rg = classifyEntityRoleGroup(role);
      const st = saStage(sa);
      if (DEMAND_ENTITY_ROLES.has(role) || rg === "demand") {
        flows.push({
          id: `cf-inf-rev-${sa.id}`,
          ideaId: iid,
          fromNodeType: "entity",
          fromNodeId: aId,
          toNodeType: "idea",
          toNodeId: iid,
          flowType: "revenue",
          stage: st,
          label: "",
          unitValueUsd: 0,
          latencyDays: 0,
          notes: "",
          isInferred: true
        });
      }
    }
    return flows;
  }

  function _candOppStatus(cand) {
    const rev = String(cand?.reviewStatus || "inbox").trim().toLowerCase();
    const raw = cand?.oppStatus !== undefined && cand?.oppStatus !== null ? cand.oppStatus : cand?.status;
    if (raw !== undefined && raw !== null && String(raw).trim()) {
      return String(raw).trim().toLowerCase();
    }
    return rev === "dismissed" ? "killed" : "exploring";
  }

  function _normalizeEqMembers(ec) {
    if (Array.isArray(ec?.members) && ec.members.length) {
      const out = [];
      for (const mItem of ec.members) {
        if (!mItem || typeof mItem !== "object") continue;
        const mt = String(mItem.memberType || mItem.member_type || "entity").trim().toLowerCase();
        const mid = String(mItem.memberId || mItem.member_id || "").trim();
        if (mid) out.push({ memberType: mt, memberId: mid });
      }
      return out;
    }
    const outFb = [];
    for (const eid of ec?.memberEntityIds || ec?.member_entity_ids || []) {
      if (String(eid || "").trim()) outFb.push({ memberType: "entity", memberId: String(eid).trim() });
    }
    for (const rid of ec?.memberResourceIds || ec?.member_resource_ids || []) {
      if (String(rid || "").trim()) outFb.push({ memberType: "resource", memberId: String(rid).trim() });
    }
    for (const iid of ec?.memberIdeaIds || ec?.member_idea_ids || []) {
      if (String(iid || "").trim()) outFb.push({ memberType: "idea", memberId: String(iid).trim() });
    }
    return outFb;
  }

  function _prepareCircuitSharedContext(context) {
    const ctx = context && typeof context === "object" ? context : {};
    const profile = ctx.profile && typeof ctx.profile === "object" ? ctx.profile : null;
    const sg = (ctx.selfGraph && typeof ctx.selfGraph === "object")
      ? ctx.selfGraph
      : ((ctx.self_graph && typeof ctx.self_graph === "object") ? ctx.self_graph : getDefaultSelfGraph());

    const rawCands = Array.isArray(ctx.candidates) ? ctx.candidates : (Array.isArray(ctx.opportunities) ? ctx.opportunities : (Array.isArray(ctx.ideas) ? ctx.ideas : []));
    const rawEnts = Array.isArray(ctx.entities) ? ctx.entities : [];
    const rawRess = Array.isArray(ctx.resources) ? ctx.resources : [];
    const rawEqs = Array.isArray(ctx.equivalenceClasses) ? ctx.equivalenceClasses : (Array.isArray(ctx.equivalence_classes) ? ctx.equivalence_classes : []);
    const rawSas = Array.isArray(ctx.stageAssignments) ? ctx.stageAssignments : (Array.isArray(ctx.stage_assignments) ? ctx.stage_assignments : []);
    const rawFlows = Array.isArray(ctx.circuitFlows) ? ctx.circuitFlows : (Array.isArray(ctx.circuit_flows) ? ctx.circuit_flows : []);

    const candById = new Map();
    for (const c of rawCands) {
      if (c && typeof c === "object" && c.id) candById.set(String(c.id), c);
    }

    const entitiesById = new Map();
    for (const e of rawEnts) {
      if (e && typeof e === "object" && e.id) entitiesById.set(String(e.id), e);
    }

    const resourcesById = new Map();
    const resourcesByNkey = new Map();
    for (const r of rawRess) {
      if (r && typeof r === "object" && r.id) {
        const rid = String(r.id);
        resourcesById.set(rid, r);
        let nkey = String(r.normalizedKey || r.normalized_key || "").trim();
        if (!nkey && r.name) nkey = normalizeResourceKey(r.name, r.category || "component");
        if (nkey) resourcesByNkey.set(nkey, r);
      }
    }

    const eqById = new Map();
    const eqMembersById = new Map();
    for (const ec of rawEqs) {
      if (ec && typeof ec === "object" && ec.id) {
        const cid = String(ec.id);
        eqById.set(cid, ec);
        eqMembersById.set(cid, _normalizeEqMembers(ec));
      }
    }

    const sasByIdea = new Map();
    for (const sa of rawSas) {
      if (!sa || typeof sa !== "object") continue;
      const iid = String(sa.ideaId || sa.idea_id || "").trim();
      if (!iid) continue;
      if (!sasByIdea.has(iid)) sasByIdea.set(iid, []);
      sasByIdea.get(iid).push(sa);
    }

    const flowsByIdea = new Map();
    for (const cf of rawFlows) {
      if (!cf || typeof cf !== "object") continue;
      const iid = String(cf.ideaId || cf.idea_id || "").trim();
      if (!iid) continue;
      if (!flowsByIdea.has(iid)) flowsByIdea.set(iid, []);
      flowsByIdea.get(iid).push(cf);
    }

    const nonKilledIds = new Set();
    for (const [cid, c] of candById.entries()) {
      if (_candOppStatus(c) !== "killed") nonKilledIds.add(cid);
    }

    const canonResKeyFromId = (resId) => {
      const res = resourcesById.get(resId);
      if (res) {
        const nk = String(res.normalizedKey || res.normalized_key || "").trim();
        if (nk) return nk;
        if (res.name) return normalizeResourceKey(res.name, res.category || "component");
      }
      return resId;
    };

    const canonResKeyFromItem = (item) => {
      const nk = String(item.normalizedKey || "").trim();
      if (nk) return nk;
      const rid = String(item.resourceId || "").trim();
      return rid ? canonResKeyFromId(rid) : "";
    };

    const resIdeas = new Map();
    for (const cid of nonKilledIds) {
      const c = candById.get(cid);
      const normRes = normalizeIdeaResources(c);
      for (const it of normRes.capexItems) {
        const rk = canonResKeyFromItem(it);
        if (rk) {
          if (!resIdeas.has(rk)) resIdeas.set(rk, new Set());
          resIdeas.get(rk).add(cid);
        }
      }
      for (const sa of sasByIdea.get(cid) || []) {
        const atype = String(sa.assigneeType || sa.assignee_type || "").trim().toLowerCase();
        const aid = String(sa.assigneeId || sa.assignee_id || "").trim();
        if (atype !== "resource" || !aid) continue;
        const res = resourcesById.get(aid);
        const cat = res ? canonicalizeResourceCategory(res.category, "component") : "component";
        const st = normalizeIdeaStage(sa.stage, "build");
        if (CAPEX_RESOURCE_CATEGORIES.has(cat) || st === "prototype" || st === "finance") {
          const rk = canonResKeyFromId(aid);
          if (rk) {
            if (!resIdeas.has(rk)) resIdeas.set(rk, new Set());
            resIdeas.get(rk).add(cid);
          }
        }
      }
    }
    const resourceUsageCount = new Map();
    for (const [rk, s] of resIdeas.entries()) {
      resourceUsageCount.set(rk, s.size);
    }

    const parentsBySub = new Map();
    const addParent = (subId, pid) => {
      if (!parentsBySub.has(subId)) parentsBySub.set(subId, new Set());
      parentsBySub.get(subId).add(pid);
    };
    for (const pid of nonKilledIds) {
      for (const sa of sasByIdea.get(pid) || []) {
        const atype = String(sa.assigneeType || sa.assignee_type || "").trim().toLowerCase();
        const aid = String(sa.assigneeId || sa.assignee_id || "").trim();
        const eqId = String(sa.equivalenceClassId || sa.equivalence_class_id || "").trim();
        if (atype === "idea" && aid && aid !== pid) addParent(aid, pid);
        const poolIds = [];
        if (atype === "equivalence_class" && aid) poolIds.push(aid);
        if (eqId) poolIds.push(eqId);
        for (const pEq of poolIds) {
          for (const mem of eqMembersById.get(pEq) || []) {
            if (mem.memberType === "idea" && mem.memberId !== pid) addParent(mem.memberId, pid);
          }
        }
      }
      for (const cf of flowsByIdea.get(pid) || []) {
        const ft = String(cf.flowType || cf.flow_type || "material").trim().toLowerCase();
        const fnt = String(cf.fromNodeType || cf.from_node_type || "").trim().toLowerCase();
        const fni = String(cf.fromNodeId || cf.from_node_id || "").trim();
        if (fnt === "idea" && fni && fni !== pid && ft !== "revenue") addParent(fni, pid);
      }
    }

    const directDemandIds = new Set();
    for (const cid of nonKilledIds) {
      const cObj = candById.get(cid);
      let hasDirDem = false;
      for (const sa of sasByIdea.get(cid) || []) {
        const atype = String(sa.assigneeType || sa.assignee_type || "entity").trim().toLowerCase();
        const aid = String(sa.assigneeId || sa.assignee_id || "").trim();
        if (atype === "entity" && aid) {
          const ent = entitiesById.get(aid);
          if (ent) {
            const r = String(ent.role || "").trim();
            if (DEMAND_ENTITY_ROLES.has(r) || classifyEntityRoleGroup(r) === "demand") {
              hasDirDem = true;
              break;
            }
          }
        } else if (atype === "equivalence_class" && aid) {
          const ec = eqById.get(aid);
          const dk = String(ec?.domainKind || ec?.domain_kind || "").trim().toLowerCase();
          if (DEMAND_EQ_DOMAINS.has(dk)) {
            hasDirDem = true;
            break;
          }
          for (const mem of eqMembersById.get(aid) || []) {
            if (mem.memberType === "entity") {
              const me = entitiesById.get(mem.memberId);
              if (me) {
                const mr = String(me.role || "").trim();
                if (DEMAND_ENTITY_ROLES.has(mr) || classifyEntityRoleGroup(mr) === "demand") {
                  hasDirDem = true;
                  break;
                }
              }
            }
          }
          if (hasDirDem) break;
        }
      }
      if (!hasDirDem) {
        for (const cf of flowsByIdea.get(cid) || []) {
          const ft = String(cf.flowType || cf.flow_type || "material").trim().toLowerCase();
          if (ft === "revenue") {
            hasDirDem = true;
            break;
          }
          const pairs = [
            [cf.fromNodeType || cf.from_node_type, cf.fromNodeId || cf.from_node_id],
            [cf.toNodeType || cf.to_node_type, cf.toNodeId || cf.to_node_id]
          ];
          for (const [ntRaw, niRaw] of pairs) {
            const nt = String(ntRaw || "").trim().toLowerCase();
            const ni = String(niRaw || "").trim();
            if (nt === "entity" && ni) {
              const ent = entitiesById.get(ni);
              if (ent) {
                const r = String(ent.role || "").trim();
                if (DEMAND_ENTITY_ROLES.has(r) || classifyEntityRoleGroup(r) === "demand") {
                  hasDirDem = true;
                  break;
                }
              }
            }
          }
          if (hasDirDem) break;
        }
      }
      if (!hasDirDem && !(sasByIdea.get(cid) || []).length) {
        for (const lk of Array.isArray(cObj?.linkedEntities) ? cObj.linkedEntities : []) {
          if (lk && typeof lk === "object" && lk.entityId) {
            const eid = String(lk.entityId).trim();
            const ent = entitiesById.get(eid);
            const rel = String(lk.relation || "").trim().toLowerCase();
            if (ent) {
              const r = String(ent.role || "").trim();
              if (DEMAND_ENTITY_ROLES.has(r) || classifyEntityRoleGroup(r) === "demand") {
                hasDirDem = true;
                break;
              }
            } else if (["buyer", "customer", "client", "integrator"].includes(rel)) {
              hasDirDem = true;
              break;
            }
          }
        }
      }
      if (hasDirDem) directDemandIds.add(cid);
    }

    const downstreamConsumersBySub = new Map();
    for (const sid of nonKilledIds) {
      if (!parentsBySub.has(sid)) continue;
      const seenUp = new Set([sid]);
      const queueUp = Array.from(parentsBySub.get(sid) || []).sort(_cmpStr);
      const consumers = new Set();
      let qi = 0;
      while (qi < queueUp.length) {
        const curP = queueUp[qi++];
        if (seenUp.has(curP) || !nonKilledIds.has(curP)) continue;
        seenUp.add(curP);
        if (directDemandIds.has(curP)) consumers.add(curP);
        for (const nxtP of Array.from(parentsBySub.get(curP) || []).sort(_cmpStr)) {
          if (!seenUp.has(nxtP)) queueUp.push(nxtP);
        }
      }
      if (consumers.size > 0) {
        downstreamConsumersBySub.set(sid, Array.from(consumers).sort(_cmpStr));
      }
    }

    return {
      profile,
      selfGraph: sg,
      candById,
      entitiesById,
      resourcesById,
      resourcesByNkey,
      eqById,
      eqMembersById,
      sasByIdea,
      flowsByIdea,
      nonKilledIds,
      resourceUsageCount,
      parentsBySub,
      directDemandIds,
      downstreamConsumersBySub
    };
  }

  function classifySwapPoolHealth(memberCount, dependentIdeaCount) {
    const m = Math.max(0, Math.round(Number(memberCount || 0)));
    const d = Math.max(0, Math.round(Number(dependentIdeaCount || 0)));
    if (m === 0) return { poolHealth: "empty", label: "Empty Pool", isSpof: false, tone: "slate" };
    if (m <= 1 && d >= 1) return { poolHealth: "spof", label: "SPOF Risk", isSpof: true, tone: "crimson" };
    if (m <= 1) return { poolHealth: "single_unused", label: "Single-Source (0 Ideas)", isSpof: false, tone: "amber" };
    return { poolHealth: "redundant", label: "Redundant", isSpof: false, tone: "emerald" };
  }

  function evaluateIdeaCircuit(idea, context, _opts = null) {
    const opts = _opts && typeof _opts === "object" ? _opts : {};
    const shared = opts.shared || _prepareCircuitSharedContext(context);
    const profile = shared.profile;
    const sg = shared.selfGraph;
    let candById = shared.candById;
    const entitiesById = shared.entitiesById;
    const resourcesById = shared.resourcesById;
    const eqById = shared.eqById;
    const eqMembersById = shared.eqMembersById;
    const sasByIdea = shared.sasByIdea;
    const flowsByIdea = shared.flowsByIdea;
    const resourceUsageCount = shared.resourceUsageCount;
    const parentsBySub = shared.parentsBySub;
    const downstreamConsumersBySub = shared.downstreamConsumersBySub || new Map();

    let ideaObj;
    if (typeof idea === "string") {
      ideaObj = candById.get(idea) || { id: idea, econ: {} };
    } else if (idea && typeof idea === "object") {
      ideaObj = idea;
    } else {
      ideaObj = { id: "", econ: {} };
    }

    const iid = String(ideaObj.id || "").trim();
    if (iid && !candById.has(iid)) {
      candById = new Map(candById);
      candById.set(iid, ideaObj);
    }

    const visited = opts.visited || new Set();
    const memo = opts.memo || new Map();
    const depth = Number(opts.depth || 0);

    if (iid && memo.has(iid)) return memo.get(iid);

    const defaultScrap = Number(UNIT_ECON_DEFAULTS.scrapPct ?? 5);
    const econ = (ideaObj.econ && typeof ideaObj.econ === "object") ? ideaObj.econ : {};
    const sellPrice = Math.max(0, Number(econ.sellPrice || 0));
    const econMfg = Math.max(0, Number(econ.outsourcedMfg || 0));
    const econPkg = Math.max(0, Number(econ.pkgShip || 0));
    const scrapPct = clamp(econ.scrapPct ?? defaultScrap, 0, 50);
    const initialInv = Math.max(0, Number(econ.initialInventory || 0));

    const rawSyncedCapex = econ.lastSyncedCircuitCapex;
    const rawPreCapex = econ.lastSyncedPreSyncCapex;
    const rawEconCapex = Math.max(0, Number(econ.capex || 0));
    const effBaselineCapex = (
      isFiniteNum(rawSyncedCapex) &&
      isFiniteNum(rawPreCapex) &&
      Number(rawEconCapex) === Number(rawSyncedCapex)
    )
      ? Math.max(0, Number(rawPreCapex))
      : rawEconCapex;

    const rawSyncedBom = econ.lastSyncedCircuitDirectBom;
    const rawPreBom = econ.lastSyncedPreSyncBom;
    const rawEconBom = Math.max(0, Number(econ.landedBom || 0));
    const effBaselineBom = (
      isFiniteNum(rawSyncedBom) &&
      isFiniteNum(rawPreBom) &&
      Number(rawEconBom) === Number(rawSyncedBom)
    )
      ? Math.max(0, Number(rawPreBom))
      : rawEconBom;

    const baselineEcon = { ...econ, capex: effBaselineCapex, landedBom: effBaselineBom };
    const baseUe = computeUnitEconomics(baselineEcon, profile);
    const bd = computeExpenseBreakdown(ideaObj, profile);
    const baselineLeadTimeDays = parseTimeToCashDays(ideaObj.timeToCash);

    if ((iid && visited.has(iid)) || depth >= 16) {
      return {
        ideaId: iid,
        verdict: "OPEN_NO_SUPPLY",
        circuitDefects: { missingHops: [], spofFuses: [], highResistanceHops: [] },
        circuitCapex: pyRound(effBaselineCapex),
        circuitDirectBom: pyRound(effBaselineBom),
        circuitVariableCost: baseUe.variableCost,
        circuitLeadTimeDays: baselineLeadTimeDays,
        amortizedCapexSavings: 0,
        impliedContributionMargin: baseUe.contributionMargin,
        impliedGrossMarginPct: baseUe.grossMarginPct,
        impliedBreakEvenUnitsMo: baseUe.breakEvenUnitsMo,
        circuitTotalCapitalAtRisk: pyRound(effBaselineCapex + initialInv),
        baselineCapex: pyRound(effBaselineCapex),
        baselineVariableCost: baseUe.variableCost,
        baselineLeadTimeDays,
        baselineGrossMarginPct: baseUe.grossMarginPct,
        baselineBreakEvenUnitsMo: baseUe.breakEvenUnitsMo,
        subIdeaIds: [],
        hasExplicitFlows: false,
        flowCount: 0,
        stageAssignmentCount: 0,
        demandSatisfaction: "none",
        downstreamConsumerIds: [],
        bomCostMode: "replace",
        bomDoubleCountWarning: null,
        equipmentPerUnitFlows: []
      };
    }

    const nextVisited = new Set(visited);
    if (iid) nextVisited.add(iid);

    const ideaAssignments = [...(sasByIdea.get(iid) || [])];
    const explicitFlows = [...(flowsByIdea.get(iid) || [])];
    const hasExplicitFlows = explicitFlows.length > 0;
    const activeFlows = hasExplicitFlows
      ? explicitFlows
      : inferSequentialFallbackFlows(iid, ideaAssignments, entitiesById, resourcesById, candById);

    const canonResKeyFromId = (resId) => {
      const res = resourcesById.get(resId);
      if (res) {
        const nk = String(res.normalizedKey || res.normalized_key || "").trim();
        if (nk) return nk;
        if (res.name) return normalizeResourceKey(res.name, res.category || "component");
      }
      return resId;
    };

    const canonResKeyFromItem = (item) => {
      const nk = String(item.normalizedKey || "").trim();
      if (nk) return nk;
      const rid = String(item.resourceId || "").trim();
      return rid ? canonResKeyFromId(rid) : "";
    };

    const referencedNodes = [];
    const seenRef = new Set();
    const linkedRelByEnt = new Map();
    const addRef = (ntype, nid) => {
      const nt = String(ntype || "").trim().toLowerCase();
      const ni = String(nid || "").trim();
      const k = `${nt}:${ni}`;
      if (nt && ni && !seenRef.has(k)) {
        seenRef.add(k);
        referencedNodes.push([nt, ni]);
      }
    };

    for (const sa of ideaAssignments) {
      addRef(sa.assigneeType || sa.assignee_type || "entity", sa.assigneeId || sa.assignee_id || "");
    }
    for (const cf of activeFlows) {
      addRef(cf.fromNodeType || cf.from_node_type || "", cf.fromNodeId || cf.from_node_id || "");
      addRef(cf.toNodeType || cf.to_node_type || "", cf.toNodeId || cf.to_node_id || "");
    }
    if (ideaAssignments.length === 0) {
      for (const lk of Array.isArray(ideaObj.linkedEntities) ? ideaObj.linkedEntities : []) {
        if (lk && typeof lk === "object" && lk.entityId) {
          const eid = String(lk.entityId).trim();
          linkedRelByEnt.set(eid, String(lk.relation || "").trim().toLowerCase());
          addRef("entity", eid);
        }
      }
    }

    const supplyNodes = new Set();
    const demandNodes = new Set();
    const composedSubIdsSet = new Set();

    for (const [nt, ni] of referencedNodes) {
      const nkey = `${nt}:${ni}`;
      if (nt === "entity") {
        const ent = entitiesById.get(ni);
        if (ent) {
          const role = String(ent.role || "").trim();
          const rg = classifyEntityRoleGroup(role);
          if (SUPPLY_ROLE_GROUPS.has(rg)) supplyNodes.add(nkey);
          if (DEMAND_ENTITY_ROLES.has(role) || rg === "demand") demandNodes.add(nkey);
        } else {
          const rel = linkedRelByEnt.get(ni) || "";
          if (["buyer", "customer", "client", "integrator"].includes(rel)) {
            demandNodes.add(nkey);
          } else if (["supplier", "vendor", "seller", "distributor", "supply_chain_manager", "manufacturer", "service_provider", "partner"].includes(rel)) {
            supplyNodes.add(nkey);
          }
        }
      } else if (nt === "resource") {
        const res = resourcesById.get(ni);
        const rdom = res ? inferResourceDomain(res.category, res.resourceDomain || res.resource_domain || "") : "physical";
        if (rdom !== "financial") supplyNodes.add(nkey);
      } else if (nt === "equivalence_class") {
        const ec = eqById.get(ni);
        const dk = String((ec && (ec.domainKind || ec.domain_kind)) || "").trim().toLowerCase();
        if (SUPPLY_EQ_DOMAINS.has(dk)) {
          supplyNodes.add(nkey);
        } else if (DEMAND_EQ_DOMAINS.has(dk)) {
          demandNodes.add(nkey);
        } else if (dk !== "financial_resource") {
          for (const mem of eqMembersById.get(ni) || []) {
            if (mem.memberType === "entity") {
              const me = entitiesById.get(mem.memberId);
              if (me) {
                const mRole = String(me.role || "").trim();
                const mRg = classifyEntityRoleGroup(mRole);
                if (SUPPLY_ROLE_GROUPS.has(mRg)) supplyNodes.add(nkey);
                if (DEMAND_ENTITY_ROLES.has(mRole) || mRg === "demand") demandNodes.add(nkey);
              }
            } else if (mem.memberType === "idea") {
              supplyNodes.add(nkey);
            } else if (mem.memberType === "resource") {
              const mr = resourcesById.get(mem.memberId);
              const mDom = mr ? inferResourceDomain(mr.category, mr.resourceDomain || "") : "physical";
              if (mDom !== "financial") supplyNodes.add(nkey);
            }
          }
        }
      }
    }

    for (const sa of ideaAssignments) {
      const atype = String(sa.assigneeType || sa.assignee_type || "").trim().toLowerCase();
      const aid = String(sa.assigneeId || sa.assignee_id || "").trim();
      if (atype === "idea" && aid && aid !== iid) {
        composedSubIdsSet.add(aid);
        supplyNodes.add(`idea:${aid}`);
      }
    }

    const ideaSelfKey = `idea:${iid}`;

    for (const cf of explicitFlows) {
      const ft = String(cf.flowType || cf.flow_type || "material").trim().toLowerCase();
      const fnt = String(cf.fromNodeType || cf.from_node_type || "").trim().toLowerCase();
      const fni = String(cf.fromNodeId || cf.from_node_id || "").trim();
      const tnt = String(cf.toNodeType || cf.to_node_type || "").trim().toLowerCase();
      const tni = String(cf.toNodeId || cf.to_node_id || "").trim();
      const fromKey = fnt && fni ? `${fnt}:${fni}` : "";
      const toKey = tnt && tni ? `${tnt}:${tni}` : "";
      if (fnt === "idea" && fni && fni !== iid && ft !== "revenue") {
        composedSubIdsSet.add(fni);
        supplyNodes.add(fromKey);
      }
      if (SUPPLY_FLOW_TYPES.has(ft) && fromKey && toKey === ideaSelfKey && !demandNodes.has(fromKey)) {
        supplyNodes.add(fromKey);
      }
      if (ft === "revenue") {
        if (fnt === "idea" && fni === iid && toKey) demandNodes.add(toKey);
        else if (tnt === "idea" && tni === iid && fromKey) demandNodes.add(fromKey);
        else if (fromKey) demandNodes.add(fromKey);
      }
    }

    const composedSubIds = Array.from(composedSubIdsSet).sort(_cmpStr);

    const adj = new Map();
    const addAdj = (u, v) => {
      if (!adj.has(u)) adj.set(u, new Set());
      adj.get(u).add(v);
    };
    const eqInCircuit = new Set();
    for (const cf of activeFlows) {
      const fnt = String(cf.fromNodeType || cf.from_node_type || "").trim().toLowerCase();
      const fni = String(cf.fromNodeId || cf.from_node_id || "").trim();
      const tnt = String(cf.toNodeType || cf.to_node_type || "").trim().toLowerCase();
      const tni = String(cf.toNodeId || cf.to_node_id || "").trim();
      if (fnt && fni && tnt && tni) {
        addAdj(`${fnt}:${fni}`, `${tnt}:${tni}`);
        if (fnt === "equivalence_class") eqInCircuit.add(fni);
        if (tnt === "equivalence_class") eqInCircuit.add(tni);
      }
    }
    for (const sa of ideaAssignments) {
      const atype = String(sa.assigneeType || sa.assignee_type || "").trim().toLowerCase();
      const aid = String(sa.assigneeId || sa.assignee_id || "").trim();
      if (atype === "equivalence_class" && aid) eqInCircuit.add(aid);
    }
    for (const eqId of eqInCircuit) {
      const eqKey = `equivalence_class:${eqId}`;
      for (const mem of eqMembersById.get(eqId) || []) {
        const mKey = `${mem.memberType}:${mem.memberId}`;
        addAdj(eqKey, mKey);
        addAdj(mKey, eqKey);
      }
    }

    const reachable = new Set();
    const bfsQueue = Array.from(supplyNodes).sort(_cmpStr);
    for (const sk of bfsQueue) reachable.add(sk);
    let qI = 0;
    while (qI < bfsQueue.length) {
      const cur = bfsQueue[qI++];
      const nbrs = adj.get(cur) ? Array.from(adj.get(cur)).sort(_cmpStr) : [];
      for (const nxt of nbrs) {
        if (!reachable.has(nxt)) {
          reachable.add(nxt);
          bfsQueue.push(nxt);
        }
      }
    }

    const ideaReachedBySupply = reachable.has(ideaSelfKey);
    let demandReached = false;
    for (const dk of demandNodes) {
      if (reachable.has(dk)) {
        demandReached = true;
        break;
      }
    }
    let demandClosesWithIdea = false;
    for (const cf of activeFlows) {
      const fnt = String(cf.fromNodeType || cf.from_node_type || "").trim().toLowerCase();
      const fni = String(cf.fromNodeId || cf.from_node_id || "").trim();
      const tnt = String(cf.toNodeType || cf.to_node_type || "").trim().toLowerCase();
      const tni = String(cf.toNodeId || cf.to_node_id || "").trim();
      const ft = String(cf.flowType || cf.flow_type || "material").trim().toLowerCase();
      const fk = `${fnt}:${fni}`;
      const tk = `${tnt}:${tni}`;
      if ((demandNodes.has(fk) && tk === ideaSelfKey && ft === "revenue") || (fk === ideaSelfKey && demandNodes.has(tk))) {
        demandClosesWithIdea = true;
        break;
      }
    }
    const hasDirectedSupplyToDemandPath = demandReached || (ideaReachedBySupply && demandClosesWithIdea);

    const subEvalMap = new Map();
    for (const subId of composedSubIds) {
      const subObj = candById.get(subId);
      if (subObj) {
        subEvalMap.set(
          subId,
          evaluateIdeaCircuit(subObj, context, { visited: nextVisited, memo, shared, depth: depth + 1 })
        );
      }
    }

    const matchedResKeys = new Set();
    for (const it of bd.oneTimeCapex.items) {
      const rk = canonResKeyFromItem(it);
      if (rk) matchedResKeys.add(rk);
    }

    const untrackedCapexSas = [];
    for (const sa of ideaAssignments) {
      const atype = String(sa.assigneeType || sa.assignee_type || "").trim().toLowerCase();
      const aid = String(sa.assigneeId || sa.assignee_id || "").trim();
      if (atype !== "resource" || !aid) continue;
      const res = resourcesById.get(aid);
      const cat = res ? canonicalizeResourceCategory(res.category, "component") : "component";
      const st = normalizeIdeaStage(sa.stage, "build");
      if (!(CAPEX_RESOURCE_CATEGORIES.has(cat) || st === "prototype" || st === "finance")) continue;
      const rk = canonResKeyFromId(aid);
      if (rk && matchedResKeys.has(rk)) continue;
      const rawEst = sa.costEstimate !== undefined && sa.costEstimate !== null ? sa.costEstimate : sa.cost_estimate;
      const est = Number(rawEst || 0);
      const rawUc = res ? (res.unitCost !== undefined && res.unitCost !== null ? res.unitCost : res.unit_cost) : 0;
      const unitC = Number(rawUc || 0);
      const saCost = est > 0 ? est : unitC;
      untrackedCapexSas.push({ sa, rk, saCost: Math.max(0, saCost) });
    }

    const baseCapex = (bd.oneTimeCapex.isItemized ? Number(bd.oneTimeCapex.itemizedTotal) : effBaselineCapex) +
      untrackedCapexSas.reduce((acc, row) => acc + row.saCost, 0);

    let savings = 0;
    if (bd.oneTimeCapex.isItemized) {
      for (const it of bd.oneTimeCapex.items) {
        const rk = canonResKeyFromItem(it);
        const cnt = resourceUsageCount.get(rk) || 1;
        if (cnt >= 2) savings += Number(it.lineTotal || 0) * (1 - 1 / cnt);
      }
    }
    for (const row of untrackedCapexSas) {
      const cnt = resourceUsageCount.get(row.rk) || 1;
      if (cnt >= 2 && row.saCost > 0) savings += row.saCost * (1 - 1 / cnt);
    }
    const amortizedCapexSavings = pyRound(savings);

    const equipPerUnitFlows = [];
    const equipFlowIds = new Set();
    for (const cf of explicitFlows) {
      const cfId = String(cf.id || "");
      const ft = String(cf.flowType || cf.flow_type || "material").trim().toLowerCase();
      const uval = Math.max(0, Number((cf.unitValueUsd !== undefined && cf.unitValueUsd !== null ? cf.unitValueUsd : cf.unit_value_usd) || 0));
      if (!SUPPLY_FLOW_TYPES.has(ft) || uval <= 0) continue;
      const fnt = String(cf.fromNodeType || cf.from_node_type || "").trim().toLowerCase();
      const fni = String(cf.fromNodeId || cf.from_node_id || "").trim();
      const tnt = String(cf.toNodeType || cf.to_node_type || "").trim().toLowerCase();
      const tni = String(cf.toNodeId || cf.to_node_id || "").trim();
      const resId = fnt === "resource" ? fni : (tnt === "resource" ? tni : "");
      if (!resId) continue;
      const resObj = resourcesById.get(resId);
      if (!resObj) continue;
      const resCat = canonicalizeResourceCategory(resObj.category, "component");
      if (CAPEX_RESOURCE_CATEGORIES.has(resCat)) {
        equipFlowIds.add(cfId);
        equipPerUnitFlows.push({
          flowId: cfId,
          resourceId: resId,
          resourceName: String(resObj.name || resId),
          flowType: ft,
          unitValueUsd: Number.isInteger(uval) ? Math.trunc(uval) : uval
        });
      }
    }

    const countedCapexResKeys = new Set(matchedResKeys);
    for (const row of untrackedCapexSas) {
      if (row.rk) countedCapexResKeys.add(row.rk);
    }

    let flowCapex = 0;
    for (const cf of explicitFlows) {
      const cfId = String(cf.id || "");
      const ft = String(cf.flowType || cf.flow_type || "").trim().toLowerCase();
      if (ft !== "capital" && !equipFlowIds.has(cfId)) continue;
      const fnt = String(cf.fromNodeType || cf.from_node_type || "").trim().toLowerCase();
      const fni = String(cf.fromNodeId || cf.from_node_id || "").trim();
      const tnt = String(cf.toNodeType || cf.to_node_type || "").trim().toLowerCase();
      const tni = String(cf.toNodeId || cf.to_node_id || "").trim();
      const resId = fnt === "resource" ? fni : (tnt === "resource" ? tni : "");
      if (resId) {
        const rk = canonResKeyFromId(resId);
        if (rk && countedCapexResKeys.has(rk)) continue;
        if (rk) countedCapexResKeys.add(rk);
      }
      const uv = cf.unitValueUsd !== undefined && cf.unitValueUsd !== null ? cf.unitValueUsd : cf.unit_value_usd;
      flowCapex += Math.max(0, Number(uv || 0));
    }
    let subCapex = 0;
    for (const subId of composedSubIds) {
      const sev = subEvalMap.get(subId);
      if (sev) {
        const pCnt = Math.max(1, (parentsBySub.get(subId)?.size) || 0);
        subCapex += Number(sev.circuitCapex) / pCnt;
      }
    }
    const circuitCapex = Math.max(0, pyRound(baseCapex - amortizedCapexSavings + flowCapex + subCapex));

    const baseBom = bd.recurringPerUnit.isItemized ? Number(bd.recurringPerUnit.itemizedBomTotal) : effBaselineBom;
    const rawBomMode = String(econ.bomCostMode || econ.bom_cost_mode || "").trim().toLowerCase();
    const effBomMode = (rawBomMode === "replace" || rawBomMode === "additive") ? rawBomMode : "replace";
    let nonSubFlowVar = 0;
    let subFlowVar = 0;
    const pricedSubIds = new Set();
    for (const cf of explicitFlows) {
      const cfId = String(cf.id || "");
      const ft = String(cf.flowType || cf.flow_type || "").trim().toLowerCase();
      const uv = Math.max(0, Number((cf.unitValueUsd !== undefined && cf.unitValueUsd !== null ? cf.unitValueUsd : cf.unit_value_usd) || 0));
      const fnt = String(cf.fromNodeType || cf.from_node_type || "").trim().toLowerCase();
      const fni = String(cf.fromNodeId || cf.from_node_id || "").trim();
      if (SUPPLY_FLOW_TYPES.has(ft) && !equipFlowIds.has(cfId)) {
        if (fnt === "idea") subFlowVar += uv;
        else nonSubFlowVar += uv;
      }
      if (fnt === "idea" && uv > 0 && fni) pricedSubIds.add(fni);
    }

    let subVar = 0;
    for (const subId of composedSubIds) {
      if (pricedSubIds.has(subId)) continue;
      const subObj = candById.get(subId);
      const sev = subEvalMap.get(subId);
      const rawOuc = subObj
        ? (subObj.outputUnitCost !== undefined && subObj.outputUnitCost !== null ? subObj.outputUnitCost : subObj.output_unit_cost)
        : null;
      if (isFiniteNum(rawOuc)) {
        subVar += Math.max(0, Number(rawOuc));
      } else if (sev) {
        subVar += Math.max(0, Number(sev.circuitVariableCost));
      }
    }

    const effBaseBomForCircuit = (effBomMode === "replace" && nonSubFlowVar > 0) ? 0 : baseBom;
    const circuitDirectBom = pyRound(effBaseBomForCircuit + nonSubFlowVar + subFlowVar + subVar);
    const circuitDirect = effBaseBomForCircuit + nonSubFlowVar + subFlowVar + subVar + econMfg + econPkg;
    const circuitVariableCost = pyRound(circuitDirect * (1 + scrapPct / 100));

    let bomDoubleCountWarning = null;
    if (effBomMode === "additive" && baseBom > 0 && nonSubFlowVar > 0) {
      bomDoubleCountWarning = {
        detected: true,
        baselineBom: pyRound(baseBom),
        explicitFlowVar: pyRound(nonSubFlowVar),
        combinedDirectBom: circuitDirectBom,
        exceedsSellPrice: Boolean(sellPrice > 0 && circuitVariableCost > sellPrice)
      };
    }

    const impliedContributionMargin = pyRound(sellPrice - circuitVariableCost);
    const impliedGrossMarginPct = sellPrice > 0 ? pyRound((impliedContributionMargin / sellPrice) * 100, 1) : 0;
    const monthlyFixedBurn = Number(baseUe.monthlyFixedBurn);
    const impliedBreakEvenUnitsMo = impliedContributionMargin > 0 ? Math.ceil(monthlyFixedBurn / impliedContributionMargin) : null;
    const circuitTotalCapitalAtRisk = pyRound(circuitCapex + initialInv);

    const stageLatencies = new Map();
    const addStageLat = (st, lat) => {
      if (!stageLatencies.has(st)) stageLatencies.set(st, []);
      stageLatencies.get(st).push(lat);
    };
    for (const cf of explicitFlows) {
      const st = normalizeIdeaStage(cf.stage, "build");
      const rawLat = cf.latencyDays !== undefined && cf.latencyDays !== null ? cf.latencyDays : cf.latency_days;
      let lat = Math.max(0, Number(rawLat || 0));
      const fnt = String(cf.fromNodeType || cf.from_node_type || "").trim().toLowerCase();
      const fni = String(cf.fromNodeId || cf.from_node_id || "").trim();
      if (fnt === "idea" && fni && fni !== iid && subEvalMap.has(fni)) {
        lat = Math.max(lat, Number(subEvalMap.get(fni).circuitLeadTimeDays));
      }
      addStageLat(st, lat);
    }
    for (const sa of ideaAssignments) {
      const st = normalizeIdeaStage(sa.stage, "build");
      const atype = String(sa.assigneeType || sa.assignee_type || "entity").trim().toLowerCase();
      const aid = String(sa.assigneeId || sa.assignee_id || "").trim();
      if (atype === "entity") {
        const ent = entitiesById.get(aid);
        if (ent) {
          const rawLt = ent.leadTimeDays !== undefined && ent.leadTimeDays !== null ? ent.leadTimeDays : ent.lead_time_days;
          addStageLat(st, Math.max(0, Number(rawLt || 0)));
        }
      } else if (atype === "idea" && aid && aid !== iid && subEvalMap.has(aid)) {
        addStageLat(st, Number(subEvalMap.get(aid).circuitLeadTimeDays));
      } else if (atype === "equivalence_class") {
        const mems = eqMembersById.get(aid) || [];
        const memLats = [];
        for (const mem of mems) {
          if (mem.memberType === "entity") {
            const me = entitiesById.get(mem.memberId);
            if (me) {
              const rawLt = me.leadTimeDays !== undefined && me.leadTimeDays !== null ? me.leadTimeDays : me.lead_time_days;
              memLats.push(Math.max(0, Number(rawLt || 0)));
            }
          } else if (mem.memberType === "idea") {
            const mid = mem.memberId;
            if (subEvalMap.has(mid)) {
              memLats.push(Number(subEvalMap.get(mid).circuitLeadTimeDays));
            } else if (candById.has(mid) && !nextVisited.has(mid) && depth + 1 < 16) {
              const mev = evaluateIdeaCircuit(candById.get(mid), context, {
                visited: nextVisited,
                memo,
                shared,
                depth: depth + 1
              });
              memLats.push(Number(mev.circuitLeadTimeDays));
            }
          } else {
            memLats.push(0);
          }
        }
        if (memLats.length) addStageLat(st, Math.max(...memLats));
      }
    }

    let totalStageLat = 0;
    for (const lats of stageLatencies.values()) {
      if (lats.length) {
        const mLat = Math.max(...lats);
        if (mLat > 0) totalStageLat += mLat;
      }
    }
    const circuitLeadTimeDays = totalStageLat > 0 ? pyRound(totalStageLat, 1) : baselineLeadTimeDays;

    const hasOutputCapability = Boolean(String(ideaObj?.outputCapability || ideaObj?.output_capability || "").trim());
    const downstreamConsumers = [...(downstreamConsumersBySub.get(iid) || [])];
    const isInternalEnablerSatisfied = demandNodes.size === 0 && hasOutputCapability && downstreamConsumers.length > 0;
    const isInternalTransferOnly = isInternalEnablerSatisfied && sellPrice <= 0;

    const missingHops = [];
    if (supplyNodes.size === 0) {
      missingHops.push({
        code: "NO_SUPPLY_NODE",
        ideaId: iid,
        message: "No supply, capability, or sub-idea input node wired into circuit."
      });
    }
    if (demandNodes.size === 0 && !isInternalEnablerSatisfied) {
      missingHops.push({
        code: "NO_DEMAND_NODE",
        ideaId: iid,
        message: "No buyer, client, integrator, or revenue closing node wired into circuit."
      });
    }
    if (hasExplicitFlows && supplyNodes.size > 0) {
      if (demandNodes.size > 0 && !hasDirectedSupplyToDemandPath) {
        missingHops.push({
          code: "DISCONNECTED_FLOW",
          ideaId: iid,
          message: "Explicit circuit flows do not connect supply to demand through this idea."
        });
      } else if (isInternalEnablerSatisfied && !ideaReachedBySupply) {
        missingHops.push({
          code: "DISCONNECTED_FLOW",
          ideaId: iid,
          message: "Explicit supply flows do not reach this internal sub-idea."
        });
      }
    }
    for (const subId of composedSubIds) {
      const sev = subEvalMap.get(subId);
      if (sev && (sev.verdict.startsWith("OPEN_") || sev.verdict === "CASH_STALLED")) {
        missingHops.push({
          code: "UNBACKED_SUB_IDEA",
          ideaId: iid,
          subIdeaId: subId,
          message: `Composed sub-idea '${subId}' has verdict ${sev.verdict}.`
        });
      }
    }

    const spofFuses = [];
    const seenSpofPools = new Set();
    for (const sa of ideaAssignments) {
      const atype = String(sa.assigneeType || sa.assignee_type || "").trim().toLowerCase();
      const aid = String(sa.assigneeId || sa.assignee_id || "").trim();
      const eqId = String(sa.equivalenceClassId || sa.equivalence_class_id || "").trim();
      const checkPoolId = eqId || (atype === "equivalence_class" ? aid : "");
      if (!checkPoolId || seenSpofPools.has(checkPoolId)) continue;
      const ec = eqById.get(checkPoolId);
      if (!ec) continue;
      const mCnt = (eqMembersById.get(checkPoolId) || []).length;
      if (mCnt <= 1) {
        seenSpofPools.add(checkPoolId);
        spofFuses.push({
          poolId: checkPoolId,
          poolName: String(ec.name || checkPoolId),
          memberCount: mCnt,
          assignmentId: String(sa.id || ""),
          stage: normalizeIdeaStage(sa.stage, "build"),
          switchingCost: String(ec.switchingCost || ec.switching_cost || "medium").trim().toLowerCase(),
          fromIdeaId: iid
        });
      }
    }
    for (const subId of composedSubIds) {
      const sev = subEvalMap.get(subId);
      if (!sev) continue;
      for (const sf of sev.circuitDefects.spofFuses) {
        const pid = String(sf.poolId || "");
        if (pid && !seenSpofPools.has(pid)) {
          seenSpofPools.add(pid);
          spofFuses.push({ ...sf });
        }
      }
    }

    const highResistanceHops = [];
    const seenHr = new Set();
    const addHr = (item) => {
      const k = `${item.code || ""}||${item.target || ""}`;
      if (!seenHr.has(k)) {
        seenHr.add(k);
        highResistanceHops.push(item);
      }
    };

    for (const ef of equipPerUnitFlows) {
      addHr({
        code: "EQUIPMENT_AS_PER_UNIT_FLOW",
        target: ef.flowId,
        flowId: ef.flowId,
        resourceId: ef.resourceId,
        resourceName: ef.resourceName,
        metric: "unitValueUsd",
        value: ef.unitValueUsd,
        threshold: 0,
        message: `One-time equipment '${ef.resourceName}' is wired as a per-unit ${ef.flowType} flow ($${ef.unitValueUsd}); routed to one-time CapEx — convert to 'capital' flow.`,
        fromIdeaId: iid
      });
    }

    for (const cf of explicitFlows) {
      const cfId = String(cf.id || "");
      const ft = String(cf.flowType || cf.flow_type || "material").trim().toLowerCase();
      const lat = Math.max(0, Number((cf.latencyDays !== undefined && cf.latencyDays !== null ? cf.latencyDays : cf.latency_days) || 0));
      const uval = Math.max(0, Number((cf.unitValueUsd !== undefined && cf.unitValueUsd !== null ? cf.unitValueUsd : cf.unit_value_usd) || 0));
      if (lat > 14) {
        addHr({
          code: "HIGH_LATENCY_FLOW",
          target: cfId,
          metric: "latencyDays",
          value: lat,
          threshold: 14,
          message: `Flow '${cfId}' latency ${lat}d exceeds 14d.`,
          fromIdeaId: iid
        });
      }
      if (ft !== "revenue" && ft !== "capital" && !equipFlowIds.has(cfId) && sellPrice > 0 && uval > 0.7 * sellPrice) {
        addHr({
          code: "HIGH_COST_FLOW",
          target: cfId,
          metric: "unitValueUsd",
          value: uval,
          threshold: pyRound(0.7 * sellPrice, 2),
          message: `Flow '${cfId}' cost $${uval} exceeds 70% of sell price.`,
          fromIdeaId: iid
        });
      }
    }

    for (const [nt, ni] of referencedNodes) {
      if (nt === "entity") {
        const ent = entitiesById.get(ni);
        if (ent) {
          const lt = Math.max(0, Number((ent.leadTimeDays !== undefined && ent.leadTimeDays !== null ? ent.leadTimeDays : ent.lead_time_days) || 0));
          if (lt > 14) {
            addHr({
              code: "HIGH_LATENCY_ENTITY",
              target: ni,
              metric: "leadTimeDays",
              value: lt,
              threshold: 14,
              message: `Participant '${ent.name || ni}' lead time ${lt}d exceeds 14d.`,
              fromIdeaId: iid
            });
          }
        }
      }
    }

    for (const sf of spofFuses) {
      if (String(sf.switchingCost || "").toLowerCase() === "high" && sf.fromIdeaId === iid) {
        addHr({
          code: "HIGH_SWITCHING_COST",
          target: String(sf.poolId || ""),
          metric: "switchingCost",
          value: "high",
          threshold: "medium",
          message: `SPOF pool '${sf.poolName}' has high switching cost.`,
          fromIdeaId: iid
        });
      }
    }

    for (const subId of composedSubIds) {
      const sev = subEvalMap.get(subId);
      if (!sev) continue;
      for (const hr of sev.circuitDefects.highResistanceHops) {
        addHr({ ...hr });
      }
    }

    const capCeiling = Math.max(0, Number(sg.capitalCeiling ?? sg.capital_ceiling ?? 25000) || 0);
    const pbHorizon = Math.max(0, Number(sg.paybackHorizonDays ?? sg.payback_horizon_days ?? 60) || 0);
    const subVerdicts = composedSubIds.map((sid) => subEvalMap.get(sid)?.verdict).filter(Boolean);
    const hasDisconnected = missingHops.some((mh) => mh.code === "DISCONNECTED_FLOW");

    let verdict;
    if (supplyNodes.size === 0 || subVerdicts.includes("OPEN_NO_SUPPLY")) {
      verdict = "OPEN_NO_SUPPLY";
    } else if ((demandNodes.size === 0 && !isInternalEnablerSatisfied) || subVerdicts.includes("OPEN_NO_DEMAND")) {
      verdict = "OPEN_NO_DEMAND";
    } else if (hasDisconnected) {
      verdict = ideaReachedBySupply ? "OPEN_NO_DEMAND" : "OPEN_NO_SUPPLY";
    } else if (
      (!isInternalTransferOnly && (impliedContributionMargin <= 0 || impliedGrossMarginPct < 15.0)) ||
      (capCeiling > 0 && circuitTotalCapitalAtRisk > capCeiling) ||
      (pbHorizon > 0 && Number(circuitLeadTimeDays) > pbHorizon) ||
      subVerdicts.includes("CASH_STALLED")
    ) {
      verdict = "CASH_STALLED";
    } else if (spofFuses.length > 0 || highResistanceHops.length > 0 || subVerdicts.includes("CLOSED_FRAGILE")) {
      verdict = "CLOSED_FRAGILE";
    } else if (isInternalEnablerSatisfied) {
      verdict = "INTERNAL_DEMAND_SATISFIED";
    } else {
      verdict = "CLOSED_PROFITABLE";
    }

    const result = {
      ideaId: iid,
      verdict,
      circuitDefects: {
        missingHops,
        spofFuses,
        highResistanceHops
      },
      circuitCapex,
      circuitDirectBom,
      circuitVariableCost,
      circuitLeadTimeDays,
      amortizedCapexSavings,
      impliedContributionMargin,
      impliedGrossMarginPct,
      impliedBreakEvenUnitsMo,
      circuitTotalCapitalAtRisk,
      baselineCapex: pyRound(effBaselineCapex),
      baselineVariableCost: baseUe.variableCost,
      baselineLeadTimeDays,
      baselineGrossMarginPct: baseUe.grossMarginPct,
      baselineBreakEvenUnitsMo: baseUe.breakEvenUnitsMo,
      subIdeaIds: composedSubIds,
      hasExplicitFlows,
      flowCount: activeFlows.length,
      stageAssignmentCount: ideaAssignments.length,
      demandSatisfaction: isInternalEnablerSatisfied ? "internal_enabler" : (demandNodes.size > 0 ? "external" : "none"),
      downstreamConsumerIds: downstreamConsumers,
      bomCostMode: effBomMode,
      bomDoubleCountWarning,
      equipmentPerUnitFlows: equipPerUnitFlows
    };
    if (iid) memo.set(iid, result);
    return result;
  }

  function evaluateAllCircuits(context) {
    const shared = _prepareCircuitSharedContext(context);
    const memo = new Map();
    const out = {};
    for (const [cid, cand] of shared.candById.entries()) {
      out[cid] = evaluateIdeaCircuit(cand, context, { memo, shared });
    }
    return out;
  }

  function simulateCircuitSwap(assignmentId, newAssigneeId, newAssigneeType = "entity", cascadeScope = "single", context = null) {
    /** @type {Record<string, any>} */
    const ctx = context && typeof context === "object" ? context : {};
    const sg = (ctx.selfGraph && typeof ctx.selfGraph === "object")
      ? ctx.selfGraph
      : ((ctx.self_graph && typeof ctx.self_graph === "object") ? ctx.self_graph : getDefaultSelfGraph());
    const defaultScrap = Number(UNIT_ECON_DEFAULTS.scrapPct ?? 5);

    const cleanNewType = String(newAssigneeType || "entity").trim().toLowerCase();
    if (!["entity", "resource", "idea"].includes(cleanNewType)) {
      throw new Error(`Unsupported newAssigneeType: ${cleanNewType}`);
    }
    const cleanScope = String(cascadeScope || "single").trim().toLowerCase();
    if (!["single", "idea", "workspace"].includes(cleanScope)) {
      throw new Error(`Unsupported cascadeScope: ${cleanScope}`);
    }

    const rawSas = Array.isArray(ctx.stageAssignments) ? ctx.stageAssignments : (Array.isArray(ctx.stage_assignments) ? ctx.stage_assignments : []);
    const rawFlows = Array.isArray(ctx.circuitFlows) ? ctx.circuitFlows : (Array.isArray(ctx.circuit_flows) ? ctx.circuit_flows : []);
    const rawEqs = Array.isArray(ctx.equivalenceClasses) ? ctx.equivalenceClasses : (Array.isArray(ctx.equivalence_classes) ? ctx.equivalence_classes : []);
    const rawCands = Array.isArray(ctx.candidates) ? ctx.candidates : (Array.isArray(ctx.opportunities) ? ctx.opportunities : (Array.isArray(ctx.ideas) ? ctx.ideas : []));
    const rawEnts = Array.isArray(ctx.entities) ? ctx.entities : [];
    const rawRess = Array.isArray(ctx.resources) ? ctx.resources : [];

    const targetSa = rawSas.find((sa) => sa && typeof sa === "object" && String(sa.id || "") === String(assignmentId));
    if (!targetSa) {
      return {
        ok: false,
        error: `Stage assignment not found: ${assignmentId}`,
        assignmentId: String(assignmentId),
        cascadeScope: cleanScope,
        oldAssignee: null,
        newAssignee: { type: cleanNewType, id: String(newAssigneeId) },
        wouldCreateCycle: false,
        cycleError: "",
        affectedAssignmentIds: [],
        affectedIdeaIds: [],
        before: null,
        after: null,
        deltas: null
      };
    }

    const primaryIdeaId = String(targetSa.ideaId || targetSa.idea_id || "").trim();
    const oldType = String(targetSa.assigneeType || targetSa.assignee_type || "entity").trim().toLowerCase();
    const oldId = String(targetSa.assigneeId || targetSa.assignee_id || "").trim();
    const cleanNewId = String(newAssigneeId || "").trim();

    const candById = new Map(rawCands.filter((c) => c && c.id).map((c) => [String(c.id), c]));
    const entitiesById = new Map(rawEnts.filter((e) => e && e.id).map((e) => [String(e.id), e]));
    const resourcesById = new Map(rawRess.filter((r) => r && r.id).map((r) => [String(r.id), r]));

    const affectedSas = [];
    for (const sa of rawSas) {
      if (!sa || typeof sa !== "object") continue;
      const saId = String(sa.id || "");
      const saIid = String(sa.ideaId || sa.idea_id || "").trim();
      const saType = String(sa.assigneeType || sa.assignee_type || "entity").trim().toLowerCase();
      const saAid = String(sa.assigneeId || sa.assignee_id || "").trim();
      if (cleanScope === "single") {
        if (saId === String(assignmentId)) affectedSas.push(sa);
      } else if (cleanScope === "idea") {
        if (saIid === primaryIdeaId && saType === oldType && saAid === oldId) affectedSas.push(sa);
      } else if (saType === oldType && saAid === oldId) {
        affectedSas.push(sa);
      }
    }

    const affectedAssignmentIds = affectedSas.map((sa) => String(sa.id || "")).filter(Boolean).sort(_cmpStr);
    const affectedSaIdSet = new Set(affectedAssignmentIds);
    const affectedIdeaIds = Array.from(
      new Set(affectedSas.map((sa) => String(sa.ideaId || sa.idea_id || "").trim()).filter(Boolean))
    ).sort(_cmpStr);
    const affectedIdeaIdSet = new Set(affectedIdeaIds);

    const primaryIdea = candById.get(primaryIdeaId) || { id: primaryIdeaId, econ: {} };
    const before = evaluateIdeaCircuit(primaryIdea, ctx);

    const simSas = rawSas
      .filter((sa) => sa && typeof sa === "object")
      .map((sa) => (affectedSaIdSet.has(String(sa.id || ""))
        ? { ...sa, assigneeType: cleanNewType, assigneeId: cleanNewId }
        : sa));

    const simFlows = [];
    for (const cf of rawFlows) {
      if (!cf || typeof cf !== "object") continue;
      const cfIid = String(cf.ideaId || cf.idea_id || "").trim();
      if (!affectedIdeaIdSet.has(cfIid)) {
        simFlows.push(cf);
        continue;
      }
      const fnt = String(cf.fromNodeType || cf.from_node_type || "").trim().toLowerCase();
      const fni = String(cf.fromNodeId || cf.from_node_id || "").trim();
      const tnt = String(cf.toNodeType || cf.to_node_type || "").trim().toLowerCase();
      const tni = String(cf.toNodeId || cf.to_node_id || "").trim();
      const [nfnt, nfni] = (fnt === oldType && fni === oldId) ? [cleanNewType, cleanNewId] : [fnt, fni];
      const [ntnt, ntni] = (tnt === oldType && tni === oldId) ? [cleanNewType, cleanNewId] : [tnt, tni];
      if (nfnt === ntnt && nfni === ntni) continue;
      simFlows.push({
        ...cf,
        fromNodeType: nfnt,
        fromNodeId: nfni,
        toNodeType: ntnt,
        toNodeId: ntni
      });
    }

    const eqMembersById = new Map();
    for (const ec of rawEqs) {
      if (ec && typeof ec === "object" && ec.id) eqMembersById.set(String(ec.id), _normalizeEqMembers(ec));
    }

    const gEdges = [];
    for (const sa of simSas) {
      const saIid = String(sa.ideaId || sa.idea_id || "").trim();
      const atype = String(sa.assigneeType || sa.assignee_type || "").trim().toLowerCase();
      const aid = String(sa.assigneeId || sa.assignee_id || "").trim();
      const eqId = String(sa.equivalenceClassId || sa.equivalence_class_id || "").trim();
      if (atype === "idea" && aid && saIid) gEdges.push([aid, saIid]);
      const poolIds = [];
      if (atype === "equivalence_class" && aid) poolIds.push(aid);
      if (eqId) poolIds.push(eqId);
      for (const pEq of poolIds) {
        for (const mem of eqMembersById.get(pEq) || []) {
          if (mem.memberType === "idea" && saIid) gEdges.push([mem.memberId, saIid]);
        }
      }
    }
    for (const cf of simFlows) {
      const cfIid = String(cf.ideaId || cf.idea_id || "").trim();
      const ft = String(cf.flowType || cf.flow_type || "material").trim().toLowerCase();
      const fnt = String(cf.fromNodeType || cf.from_node_type || "").trim().toLowerCase();
      const fni = String(cf.fromNodeId || cf.from_node_id || "").trim();
      const tnt = String(cf.toNodeType || cf.to_node_type || "").trim().toLowerCase();
      const tni = String(cf.toNodeId || cf.to_node_id || "").trim();
      if (fnt === "idea" && tnt === "idea" && fni && tni) gEdges.push([fni, tni]);
      else if (fnt === "idea" && fni && cfIid && fni !== cfIid && ft !== "revenue") gEdges.push([fni, cfIid]);
    }

    const cyclePath = findIdeaCyclePath(gEdges, null);
    if (cyclePath.length > 0) {
      return {
        ok: false,
        assignmentId: String(assignmentId),
        cascadeScope: cleanScope,
        oldAssignee: { type: oldType, id: oldId },
        newAssignee: { type: cleanNewType, id: cleanNewId },
        wouldCreateCycle: true,
        cycleError: `Circular idea composition rejected: ${cyclePath.join(" -> ")}`,
        affectedAssignmentIds,
        affectedIdeaIds,
        before,
        after: JSON.parse(JSON.stringify(before)),
        deltas: {
          capexDelta: 0,
          directBomDelta: 0,
          variableCostDelta: 0,
          leadTimeDelta: 0,
          grossMarginPctDelta: 0,
          breakEvenUnitsDelta: 0,
          verdictChanged: false
        }
      };
    }

    const simCtx = { ...ctx, stageAssignments: simSas, circuitFlows: simFlows };
    const after = evaluateIdeaCircuit(primaryIdea, simCtx);

    const nonSubUnitCost = (ntype, nid) => {
      if (ntype === "entity") {
        const ent = entitiesById.get(nid);
        if (!ent) return 0;
        const rawP = ent.minUnitPrice !== undefined && ent.minUnitPrice !== null ? ent.minUnitPrice : ent.min_unit_price;
        return Math.max(0, Number(rawP || 0));
      }
      if (ntype === "resource") {
        const res = resourcesById.get(nid);
        if (!res) return 0;
        const cat = canonicalizeResourceCategory(res.category, "component");
        if (CAPEX_RESOURCE_CATEGORIES.has(cat)) return 0;
        const rawUc = res.unitCost !== undefined && res.unitCost !== null ? res.unitCost : res.unit_cost;
        return Math.max(0, Number(rawUc || 0));
      }
      return 0;
    };

    const primaryExplicitFlows = rawFlows.filter(
      (cf) => cf && typeof cf === "object" && String(cf.ideaId || cf.idea_id || "").trim() === primaryIdeaId
    );
    let swapUnitDelta = 0;
    const perSlotDelta = nonSubUnitCost(cleanNewType, cleanNewId) - nonSubUnitCost(oldType, oldId);
    if (perSlotDelta !== 0) {
      const primarySwappedCount = affectedSas.filter(
        (sa) => String(sa.ideaId || sa.idea_id || "").trim() === primaryIdeaId
      ).length;
      const hasExplicitPricedFlow = primaryExplicitFlows.some((cf) => {
        const uv = Number((cf.unitValueUsd !== undefined && cf.unitValueUsd !== null ? cf.unitValueUsd : cf.unit_value_usd) || 0);
        const ft = String(cf.flowType || cf.flow_type || "").trim().toLowerCase();
        const fnt = String(cf.fromNodeType || cf.from_node_type || "").trim().toLowerCase();
        const fni = String(cf.fromNodeId || cf.from_node_id || "").trim();
        const tnt = String(cf.toNodeType || cf.to_node_type || "").trim().toLowerCase();
        const tni = String(cf.toNodeId || cf.to_node_id || "").trim();
        return uv > 0 && SUPPLY_FLOW_TYPES.has(ft) && ((fnt === oldType && fni === oldId) || (tnt === oldType && tni === oldId));
      });
      if (!hasExplicitPricedFlow && primarySwappedCount > 0) {
        swapUnitDelta = perSlotDelta * primarySwappedCount;
      }
    }

    if (swapUnitDelta !== 0) {
      const econ = (primaryIdea.econ && typeof primaryIdea.econ === "object") ? primaryIdea.econ : {};
      const sellPrice = Math.max(0, Number(econ.sellPrice || 0));
      const econMfg = Math.max(0, Number(econ.outsourcedMfg || 0));
      const econPkg = Math.max(0, Number(econ.pkgShip || 0));
      const scrapPct = clamp(econ.scrapPct ?? defaultScrap, 0, 50);
      const baseUe = computeUnitEconomics(econ, ctx.profile && typeof ctx.profile === "object" ? ctx.profile : null);
      const monthlyFixedBurn = Number(baseUe.monthlyFixedBurn);

      after.circuitDirectBom = Math.max(0, pyRound(Number(after.circuitDirectBom) + swapUnitDelta));
      const circuitDirect = Number(after.circuitDirectBom) + econMfg + econPkg;
      after.circuitVariableCost = pyRound(circuitDirect * (1 + scrapPct / 100));
      after.impliedContributionMargin = pyRound(sellPrice - Number(after.circuitVariableCost));
      after.impliedGrossMarginPct = sellPrice > 0 ? pyRound((Number(after.impliedContributionMargin) / sellPrice) * 100, 1) : 0;
      after.impliedBreakEvenUnitsMo = after.impliedContributionMargin > 0
        ? Math.ceil(monthlyFixedBurn / Number(after.impliedContributionMargin))
        : null;

      if (!String(after.verdict).startsWith("OPEN_")) {
        const capCeiling = Math.max(0, Number(sg.capitalCeiling ?? sg.capital_ceiling ?? 25000) || 0);
        const pbHorizon = Math.max(0, Number(sg.paybackHorizonDays ?? sg.payback_horizon_days ?? 60) || 0);
        const simShared = _prepareCircuitSharedContext(simCtx);
        const subVerdicts = after.subIdeaIds
          .filter((sid) => candById.has(sid))
          .map((sid) => evaluateIdeaCircuit(candById.get(sid), simCtx, { shared: simShared }).verdict);
        const isStalled = (
          after.impliedContributionMargin <= 0 ||
          after.impliedGrossMarginPct < 15.0 ||
          (capCeiling > 0 && after.circuitTotalCapitalAtRisk > capCeiling) ||
          (pbHorizon > 0 && Number(after.circuitLeadTimeDays) > pbHorizon) ||
          subVerdicts.includes("CASH_STALLED")
        );
        if (isStalled) {
          after.verdict = "CASH_STALLED";
        } else if (
          after.circuitDefects.spofFuses.length > 0 ||
          after.circuitDefects.highResistanceHops.length > 0 ||
          subVerdicts.includes("CLOSED_FRAGILE")
        ) {
          after.verdict = "CLOSED_FRAGILE";
        } else {
          after.verdict = "CLOSED_PROFITABLE";
        }
      }
    }

    const beDelta = (after.impliedBreakEvenUnitsMo !== null && before.impliedBreakEvenUnitsMo !== null)
      ? (Number(after.impliedBreakEvenUnitsMo) - Number(before.impliedBreakEvenUnitsMo))
      : null;

    const deltas = {
      capexDelta: pyRound(Number(after.circuitCapex) - Number(before.circuitCapex)),
      directBomDelta: pyRound(Number(after.circuitDirectBom) - Number(before.circuitDirectBom)),
      variableCostDelta: pyRound(Number(after.circuitVariableCost) - Number(before.circuitVariableCost)),
      leadTimeDelta: pyRound(Number(after.circuitLeadTimeDays) - Number(before.circuitLeadTimeDays), 1),
      grossMarginPctDelta: pyRound(Number(after.impliedGrossMarginPct) - Number(before.impliedGrossMarginPct), 1),
      breakEvenUnitsDelta: beDelta,
      verdictChanged: after.verdict !== before.verdict
    };

    return {
      ok: true,
      assignmentId: String(assignmentId),
      cascadeScope: cleanScope,
      oldAssignee: { type: oldType, id: oldId },
      newAssignee: { type: cleanNewType, id: cleanNewId },
      wouldCreateCycle: false,
      cycleError: "",
      affectedAssignmentIds,
      affectedIdeaIds,
      before,
      after,
      deltas
    };
  }

  // ---------- PHASE 3: REVERSE-CIRCUIT SYNTHESIZER & CASH-CONVERSION CYCLE ENGINE ----------

  const CIRCUIT_SHORT_TECH_ALLOWLIST = new Set([
    "cnc", "pcb", "smt", "edi", "iot", "api", "bom", "gdp", "plc", "ble",
    "lte", "gsm", "cpa", "3pl", "ehr", "bis", "wpc", "eta", "sim", "m2m",
    "led", "cad", "cam", "cmm", "rfid", "ip65", "dg", "iso"
  ]);
  const CIRCUIT_STOPWORDS = new Set([
    "a", "an", "and", "or", "the", "for", "with", "of", "in", "to",
    "on", "by", "per", "from", "into", "via", "is", "as",
    "capability", "capabilities", "service", "services", "digital", "physical",
    "operational", "financial", "general", "system", "systems", "platform",
    "solution", "solutions", "automated", "automation", "export", "exports",
    "management", "provider", "providers", "vendor", "vendors", "supplier",
    "suppliers", "buyer", "buyers", "client", "clients", "partner", "partners",
    "need", "needs", "unit", "units", "process", "workflow", "workflows",
    "data", "tool", "tools", "kit", "module", "portal", "equipment", "facility",
    "component", "components", "custom", "standard", "support",
    "type", "ii", "iii", "iv", "before", "after", "direct", "multi", "site",
    "high", "low", "full", "core", "base", "tier", "grade", "level",
    "only", "monthly", "annual", "yearly", "weekly", "daily", "hour", "hours",
    "price", "pricing", "cost", "costs", "bundle", "continuous", "ready", "signed",
    "placeholder", "template", "subscription", "commercial", "operations",
    "group", "chain", "plug", "play", "using", "based", "built", "real", "time",
    "auto", "smart", "local", "global", "remote", "small", "medium", "large",
    "enterprise", "startup", "seed", "series", "company", "business", "market",
    "industry", "industrial", "regional", "b2b"
  ]);
  const CIRCUIT_BROAD_TECH_TOKENS = new Set([
    "telemetry", "compliance", "audit", "cloud", "evidence", "monitoring",
    "monitor", "alerts", "alert", "reports", "report", "software", "hardware",
    "device", "devices", "network", "security", "access"
  ]);
  const PHYSICAL_IOT_MARKERS = new Set([
    "cnc", "machining", "anodizing", "enclosure", "pcba", "pcb", "smt",
    "sensor", "sensors", "probe", "probes", "fridge", "fridges", "freezer",
    "freezers", "refrigerator", "cold", "coldchain", "compressor", "diesel",
    "generator", "spindle", "vibration", "calibration", "ip65", "sim", "m2m",
    "lorawan", "lte", "gsm", "kitting", "3pl", "fixture", "billet", "aluminum",
    "thermal", "accelerometer", "pt100", "esp32", "sim7600", "pharma",
    "reagent", "dg", "sheet", "metal", "hardware", "cryo", "cdsco", "iso17025"
  ]);
  const DIGITAL_GRC_MARKERS = new Set([
    "soc2", "iso27001", "iam", "hipaa", "edi", "835", "clearinghouse", "dental",
    "appeal", "denial", "cpa", "attestation", "saas", "devops", "aws", "gcp",
    "azure", "cloudtrail", "okta", "github", "firewall", "posture", "grc",
    "remittance", "ehr"
  ]);
  const GENERIC_LOCATION_WORDS = new Set([
    "", "remote", "global", "direct", "regional", "hub", "worldwide", "online",
    "local", "domestic", "international", "nationwide", "metro", "city", "area",
    "region", "corridor", "market", "channel", "general", "any", "all"
  ]);
  const GENERIC_CIRCUIT_CATEGORIES = new Set(["", "general", "service_capability", "component", "other"]);
  const OPPOSING_DOMAIN_PAIRS = new Set([
    "physical|digital", "digital|physical",
    "financial|physical", "physical|financial",
    "financial|digital", "digital|financial"
  ]);
  const MISSING_HOP_LABELS = {
    NO_SUPPLY_NODE: "Supply Node",
    NO_CORE_BUILD: "Core Build",
    NO_FINANCE_CHANNEL: "Finance / Channel"
  };
  const VALID_BILLING_CADENCES = ["one_time", "monthly", "annual"];
  const CADENCE_TIE_RANK = { annual: 3, monthly: 2, one_time: 1 };
  const FINANCE_CHANNEL_ROLES = new Set(["Financial Provider", "Partner", "Distributor"]);
  const OUTBOUND_CCC_STAGES = new Set(["distribution", "pilot", "discovery"]);
  const INBOUND_CCC_STAGES = new Set(["sourcing", "prototype", "build", "fulfillment", "support"]);
  const DIO_CCC_STAGES = ["sourcing", "prototype", "build", "fulfillment"];

  function _utf8Bytes(str) {
    const s = String(str || "");
    const out = [];
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      if (c < 0x80) {
        out.push(c);
      } else if (c < 0x800) {
        out.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
      } else if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) {
        const c2 = s.charCodeAt(++i);
        const cp = 0x10000 + (((c & 0x3ff) << 10) | (c2 & 0x3ff));
        out.push(
          0xf0 | (cp >> 18),
          0x80 | ((cp >> 12) & 0x3f),
          0x80 | ((cp >> 6) & 0x3f),
          0x80 | (cp & 0x3f)
        );
      } else {
        out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
      }
    }
    return out;
  }

  function _sha1Hex(str) {
    const bytes = _utf8Bytes(str);
    const ml = bytes.length * 8;
    bytes.push(0x80);
    while ((bytes.length % 64) !== 56) bytes.push(0);
    const hiLen = Math.floor(ml / 0x100000000);
    const loLen = ml >>> 0;
    bytes.push((hiLen >>> 24) & 0xff, (hiLen >>> 16) & 0xff, (hiLen >>> 8) & 0xff, hiLen & 0xff);
    bytes.push((loLen >>> 24) & 0xff, (loLen >>> 16) & 0xff, (loLen >>> 8) & 0xff, loLen & 0xff);

    let h0 = 0x67452301;
    let h1 = 0xefcdab89;
    let h2 = 0x98badcfe;
    let h3 = 0x10325476;
    let h4 = 0xc3d2e1f0;
    const w = new Array(80);
    const rotl = (n, s) => ((n << s) | (n >>> (32 - s))) >>> 0;

    for (let i = 0; i < bytes.length; i += 64) {
      for (let j = 0; j < 16; j++) {
        const off = i + j * 4;
        w[j] = ((bytes[off] << 24) | (bytes[off + 1] << 16) | (bytes[off + 2] << 8) | bytes[off + 3]) >>> 0;
      }
      for (let j = 16; j < 80; j++) {
        w[j] = rotl(w[j - 3] ^ w[j - 8] ^ w[j - 14] ^ w[j - 16], 1);
      }
      let a = h0;
      let b = h1;
      let c = h2;
      let d = h3;
      let e = h4;
      for (let j = 0; j < 80; j++) {
        let f;
        let k;
        if (j < 20) {
          f = (b & c) | ((~b) & d);
          k = 0x5a827999;
        } else if (j < 40) {
          f = b ^ c ^ d;
          k = 0x6ed9eba1;
        } else if (j < 60) {
          f = (b & c) | (b & d) | (c & d);
          k = 0x8f1bbcdc;
        } else {
          f = b ^ c ^ d;
          k = 0xca62c1d6;
        }
        const temp = (rotl(a, 5) + f + e + k + w[j]) >>> 0;
        e = d;
        d = c;
        c = rotl(b, 30);
        b = a;
        a = temp;
      }
      h0 = (h0 + a) >>> 0;
      h1 = (h1 + b) >>> 0;
      h2 = (h2 + c) >>> 0;
      h3 = (h3 + d) >>> 0;
      h4 = (h4 + e) >>> 0;
    }
    return [h0, h1, h2, h3, h4].map((x) => x.toString(16).padStart(8, "0")).join("");
  }

  function tokenizeCircuitText(text) {
    const cleaned = String(text || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    if (!cleaned) return [];
    const tokens = new Set();
    for (const tok of cleaned.split(/\s+/)) {
      if ((tok.length >= 4 || CIRCUIT_SHORT_TECH_ALLOWLIST.has(tok)) && !CIRCUIT_STOPWORDS.has(tok)) {
        tokens.add(tok);
      }
    }
    return Array.from(tokens).sort(_cmpStr);
  }

  function _extractCircuitNodeTokens(node) {
    if (!node || typeof node !== "object") return tokenizeCircuitText(node);
    if (Array.isArray(node.tokens) && node.tokens.length) {
      const set = new Set();
      for (const t of node.tokens) {
        const s = String(t || "").trim().toLowerCase();
        if ((s.length >= 4 || CIRCUIT_SHORT_TECH_ALLOWLIST.has(s)) && !CIRCUIT_STOPWORDS.has(s)) set.add(s);
      }
      return Array.from(set).sort(_cmpStr);
    }
    const parts = [];
    const hasExplicitCapOrNeed = ["capabilityName", "needName", "outputCapability"].some(
      (k) => node[k] !== undefined && node[k] !== null && String(node[k]).trim() !== ""
    );
    const fieldKeys = hasExplicitCapOrNeed
      ? [
        "text", "capabilityName", "needName", "outputCapability",
        "title", "specs", "spec", "productOrReq", "painQuote",
        "currentWorkaround", "notes", "whatItIs"
      ]
      : [
        "text", "name", "capabilityName", "needName", "outputCapability",
        "title", "specs", "spec", "productOrReq", "painQuote",
        "currentWorkaround", "notes", "whatItIs"
      ];
    for (const k of fieldKeys) {
      const v = node[k];
      if (v !== undefined && v !== null && String(v).trim()) {
        parts.push(String(v).trim());
      }
    }
    const rawCat = String(node.rawCategory || "").trim().toLowerCase();
    if (rawCat && !GENERIC_CIRCUIT_CATEGORIES.has(rawCat)) {
      parts.push(rawCat);
    }
    if (Array.isArray(node.tags) && node.tags.length) {
      parts.push(node.tags.filter((t) => t !== null && t !== undefined).map((t) => String(t)).join(" "));
    }
    return tokenizeCircuitText(parts.join(" "));
  }

  function _isTemplatePlaceholderUnit(obj) {
    const tags = Array.isArray(obj?.tags) ? obj.tags.map((t) => String(t || "").trim().toLowerCase()) : [];
    return tags.includes("template_placeholder");
  }

  function _inferCircuitVerticalBucket(node) {
    const raw = ["name", "capabilityName", "needName", "outputCapability", "specs", "spec", "productOrReq", "whatItIs", "notes"]
      .map((k) => String(node?.[k] || ""))
      .join(" ");
    const tags = (Array.isArray(node?.tags) ? node.tags : []).map((t) => String(t || "")).join(" ");
    const words = new Set(`${raw} ${tags}`.toLowerCase().match(/[a-z0-9]+/g) || []);
    let phys = 0;
    let grc = 0;
    for (const w of words) {
      if (PHYSICAL_IOT_MARKERS.has(w)) phys += 1;
      if (DIGITAL_GRC_MARKERS.has(w)) grc += 1;
    }
    if (phys > 0 && grc === 0) return "physical_iot_hw";
    if (grc > 0 && phys === 0) return "digital_grc_saas";
    const dom = String(node?.domain || node?.resourceDomain || node?.outputDomain || "").trim().toLowerCase();
    if (dom === "physical" && grc === 0) return "physical_iot_hw";
    return "general";
  }

  function _extractLocationTokens(node) {
    const loc = String(node?.location || "").trim().toLowerCase();
    const corr = String(node?.corridor || "").trim().toLowerCase();
    const words = `${loc} ${corr}`.match(/[a-z0-9]+/g) || [];
    const out = new Set();
    for (const w of words) {
      if (w.length >= 2 && !GENERIC_LOCATION_WORDS.has(w) && !CIRCUIT_STOPWORDS.has(w)) out.add(w);
    }
    return out;
  }

  const GEO_EXTRA_IGNORE = new Set([
    "national", "regional", "domestic", "statewide", "city", "town", "metro",
    "industrial", "estate", "phase", "plot", "park", "complex", "shipping", "pan",
    "to", "of", "in", "at", "by", "on", "or", "and", "the", "ii", "iii", "iv"
  ]);

  function _inferCircuitGeoSignature(node) {
    const loc = String(node?.location || "").trim().toLowerCase();
    if (!loc) return new Set();
    if (["remote", "global", "worldwide", "international", "national"].some((g) => loc.includes(g))) return new Set();
    const out = new Set();
    for (const w of loc.match(/[a-z0-9]+/g) || []) {
      if (w.length >= 2 && !/^\d+$/.test(w) && !GENERIC_LOCATION_WORDS.has(w) && !GEO_EXTRA_IGNORE.has(w)) {
        out.add(w);
      }
    }
    return out;
  }

  function _areCircuitGeosCompatible(sigA, sigB) {
    if (!sigA.size || !sigB.size) return true;
    for (const w of sigA) {
      if (sigB.has(w)) return true;
    }
    return false;
  }

  function _areCircuitNodesCompatible(sup, dem, matchedTokens, hasEqMatch) {
    if (hasEqMatch) return true;
    const sGeo = _inferCircuitGeoSignature(sup);
    const dGeo = _inferCircuitGeoSignature(dem);
    if (!_areCircuitGeosCompatible(sGeo, dGeo)) return false;
    const sVert = _inferCircuitVerticalBucket(sup);
    const dVert = _inferCircuitVerticalBucket(dem);
    if (sVert !== "general" && dVert !== "general" && sVert !== dVert) return false;
    const locOnly = new Set([..._extractLocationTokens(sup), ..._extractLocationTokens(dem)]);
    const specificToks = matchedTokens.filter((t) => !CIRCUIT_BROAD_TECH_TOKENS.has(t) && !locOnly.has(t));
    if (specificToks.length === 0) {
      const nonLoc = matchedTokens.filter((t) => !locOnly.has(t));
      if (nonLoc.length < 2) return false;
      if (sVert === "general" || dVert === "general" || sVert !== dVert) return false;
    }
    const isOpposingDom = OPPOSING_DOMAIN_PAIRS.has(`${String(sup?.domain || "").toLowerCase()}|${String(dem?.domain || "").toLowerCase()}`);
    if (isOpposingDom && specificToks.length < 2) return false;
    return matchedTokens.length >= 1;
  }

  function _computeEntityTrustScorePure(ent, meta = null) {
    for (const k of ["trustScore", "weightedScore", "weighted_score"]) {
      const v = ent[k];
      if (isFiniteNum(v) && Number(v) > 0) {
        return pyRound(Math.max(0, Math.min(100, Number(v))), 1);
      }
    }
    const eco = (meta && meta.ecosystemRules) ? meta.ecosystemRules : (ECOSYSTEM_RULES || {});
    const presets = (eco && eco.weightPresets && typeof eco.weightPresets === "object") ? eco.weightPresets : {};
    const balObj = (presets.balanced && typeof presets.balanced === "object") ? presets.balanced : {};
    const balanced = (balObj.weights && typeof balObj.weights === "object")
      ? balObj.weights
      : { priceValue: 0.25, reliability: 0.25, responsiveness: 0.15, moqFlex: 0.15, proximitySafety: 0.20 };
    const scores = (ent.scores && typeof ent.scores === "object") ? ent.scores : {};
    let weighted = 0;
    for (const [key, w] of Object.entries(balanced)) {
      const rawV = scores[key];
      const val = (isFiniteNum(rawV) && Number(rawV) > 0) ? Number(rawV) : 3.0;
      weighted += val * Number(w);
    }
    return Math.max(20, Math.min(100, pyRound(weighted * 20.0)));
  }

  function _firstFiniteFloat(obj, keys, positiveOnly = false, defVal = 0) {
    for (const k of keys) {
      const v = obj[k];
      if (isFiniteNum(v)) {
        const fv = Number(v);
        if (positiveOnly) {
          if (fv > 0) return fv;
        } else if (fv >= 0) {
          return fv;
        }
      }
    }
    return defVal;
  }

  function scoreReverseCircuitMatch(supplyNode, demandNode, context = null, meta = null) {
    const sNode = supplyNode && typeof supplyNode === "object" ? supplyNode : {};
    const dNode = demandNode && typeof demandNode === "object" ? demandNode : {};
    const m = meta || (context && context.meta) || loadedMeta || null;

    const sToks = new Set(_extractCircuitNodeTokens(sNode));
    const dToks = new Set(_extractCircuitNodeTokens(dNode));
    const inter = [];
    for (const t of sToks) {
      if (dToks.has(t)) inter.push(t);
    }
    inter.sort(_cmpStr);
    const union = new Set([...sToks, ...dToks]);

    const tokenOverlapScore = union.size > 0 ? pyRound(40.0 * (inter.length / union.size), 2) : 0;

    const sDom = String(
      sNode.domain || sNode.resourceDomain || sNode.resource_domain ||
      sNode.outputDomain || sNode.output_domain || ""
    ).trim().toLowerCase();
    const dDom = String(
      dNode.domain || dNode.resourceDomain || dNode.resource_domain || ""
    ).trim().toLowerCase();
    const sCat = String(sNode.category || "").trim().toLowerCase();
    const dCat = String(dNode.category || "").trim().toLowerCase();
    const sRawCat = String(sNode.rawCategory || "").trim().toLowerCase();
    const dRawCat = String(dNode.rawCategory || "").trim().toLowerCase();
    const sEq = String(sNode.equivalenceClassId || sNode.equivalence_class_id || "").trim();
    const dEq = String(dNode.equivalenceClassId || dNode.equivalence_class_id || "").trim();

    const isOpposingDom = OPPOSING_DOMAIN_PAIRS.has(`${sDom}|${dDom}`);
    let domFit = 0;
    if (!isOpposingDom) {
      if (sDom && dDom && sDom === dDom && sDom !== "general") domFit += 15;
      const specificCatMatch =
        (Boolean(sRawCat) && sRawCat === dRawCat && !GENERIC_CIRCUIT_CATEGORIES.has(sRawCat)) ||
        (Boolean(sCat) && sCat === dCat && !GENERIC_CIRCUIT_CATEGORIES.has(sCat));
      if (specificCatMatch || (sEq && sEq === dEq)) domFit += 10;
    } else if (sEq && sEq === dEq) {
      domFit += 10;
    }
    const domainCategoryFit = Math.min(25, domFit);

    const pVal = _firstFiniteFloat(
      dNode,
      ["maxUnitBudgetUsd", "budgetSignal", "budget_signal", "unitPrice", "minUnitPrice", "min_unit_price"],
      true,
      0
    );
    const cVal = _firstFiniteFloat(
      sNode,
      ["unitCost", "unit_cost", "outputUnitCost", "output_unit_cost", "minUnitPrice", "min_unit_price"],
      false,
      0
    );
    let economicHeadroomFit = 10;
    if (pVal > 0) {
      economicHeadroomFit = cVal <= pVal
        ? pyRound(20.0 * Math.min(1.0, Math.max(0.0, (pVal - cVal) / Math.max(pVal, 1.0))), 2)
        : 0;
    }

    const sTags = Array.isArray(sNode.tags) ? sNode.tags.map((t) => String(t || "").trim().toLowerCase()) : [];
    const isBench = Boolean(
      sNode.isBench ||
      sNode.isStandalone ||
      sNode.is_standalone ||
      sNode.isUnused ||
      String(sNode.reuseTier || "").trim().toLowerCase() === "bench" ||
      sTags.some((t) => t.startsWith("salvaged_from:"))
    );
    const trust = (
      isFiniteNum(sNode.trustScore) ||
      isFiniteNum(sNode.weightedScore) ||
      (sNode.scores && typeof sNode.scores === "object")
    )
      ? _computeEntityTrustScorePure(sNode, m)
      : 0;
    const sMeta = (sNode.metadata && typeof sNode.metadata === "object") ? sNode.metadata : {};
    const isOwned = Boolean(sNode.isOwned || sMeta.owned || (sNode.unitType === "resource" && isBench));
    const rawLt = sNode.leadTimeDays !== undefined ? sNode.leadTimeDays : sNode.lead_time_days;
    const hasFastLt = (isFiniteNum(rawLt) && Number(rawLt) >= 0 && Number(rawLt) <= 14) ||
      ((rawLt === null || rawLt === undefined) && sNode.unitType === "resource" && isBench);
    const benchAndReadinessBonus =
      (isBench ? 8 : 0) +
      ((trust >= 70 || isOwned) ? 4 : 0) +
      (hasFastLt ? 3 : 0);

    const compatibilityScore = pyRound(
      Math.min(100, tokenOverlapScore + domainCategoryFit + economicHeadroomFit + benchAndReadinessBonus),
      2
    );
    return {
      compatibilityScore,
      tokenOverlapScore,
      domainCategoryFit,
      economicHeadroomFit,
      benchAndReadinessBonus,
      matchedTokens: inter
    };
  }

  function _parseCapUnitCost(cap, ent) {
    for (const k of ["unitCost", "unit_cost", "minUnitPrice", "min_unit_price"]) {
      const v = cap[k];
      if (isFiniteNum(v) && Number(v) >= 0) return Number(v);
    }
    const vEnt = ent.minUnitPrice !== undefined && ent.minUnitPrice !== null ? ent.minUnitPrice : ent.min_unit_price;
    if (isFiniteNum(vEnt) && Number(vEnt) >= 0) return Number(vEnt);
    return 0;
  }

  function synthesizeReverseCircuitsPure(context, options = null, meta = null) {
    const ctx = context && typeof context === "object" ? context : {};
    const opts = options && typeof options === "object" ? options : {};
    const m = meta || ctx.meta || loadedMeta || null;

    const rawLimit = opts.limit;
    const limit = isFiniteNum(rawLimit) ? Math.max(1, Math.min(50, pyRound(Number(rawLimit)))) : 10;
    const includeBenchOnly = Boolean(opts.includeBenchOnly || opts.include_bench_only);
    const rawMin = opts.minScore !== undefined ? opts.minScore : opts.min_score;
    const minScore = isFiniteNum(rawMin) ? Number(rawMin) : 25.0;
    const domainFilter = String(opts.domainFilter || opts.domain_filter || opts.domain || "").trim().toLowerCase();
    const categoryFilter = String(opts.categoryFilter || opts.category_filter || opts.category || "").trim().toLowerCase();

    const rawCands = Array.isArray(ctx.candidates) ? ctx.candidates : (Array.isArray(ctx.opportunities) ? ctx.opportunities : (Array.isArray(ctx.ideas) ? ctx.ideas : []));
    const rawEnts = Array.isArray(ctx.entities) ? ctx.entities : [];
    const rawRess = Array.isArray(ctx.resources) ? ctx.resources : [];
    const rawSas = Array.isArray(ctx.stageAssignments) ? ctx.stageAssignments : (Array.isArray(ctx.stage_assignments) ? ctx.stage_assignments : []);
    const rawFlows = Array.isArray(ctx.circuitFlows) ? ctx.circuitFlows : (Array.isArray(ctx.circuit_flows) ? ctx.circuit_flows : []);
    const rawEcaps = Array.isArray(ctx.entityCapabilities) ? ctx.entityCapabilities : (Array.isArray(ctx.entity_capabilities) ? ctx.entity_capabilities : []);

    const candById = new Map();
    for (const c of rawCands) {
      if (c && typeof c === "object" && c.id) candById.set(String(c.id), c);
    }
    const nonKilledIds = new Set();
    for (const [cid, c] of candById.entries()) {
      if (_candOppStatus(c) !== "killed") nonKilledIds.add(cid);
    }

    const activeAssignedEntities = new Set();
    const activeAssignedCapIds = new Set();
    const activeAssignedResources = new Set();
    const activeResourceKeys = new Set();
    const activeUnitsByIdea = new Map();
    const addActiveUnit = (iid, uk) => {
      if (!activeUnitsByIdea.has(iid)) activeUnitsByIdea.set(iid, new Set());
      activeUnitsByIdea.get(iid).add(uk);
    };

    for (const sa of rawSas) {
      if (!sa || typeof sa !== "object") continue;
      const iid = String(sa.ideaId || sa.idea_id || "").trim();
      const st = String(sa.status || "planned").trim().toLowerCase();
      if (!iid || !nonKilledIds.has(iid) || st === "salvaged" || st === "replaced") continue;
      const atype = String(sa.assigneeType || sa.assignee_type || "entity").trim().toLowerCase();
      const aid = String(sa.assigneeId || sa.assignee_id || "").trim();
      if (aid) {
        addActiveUnit(iid, `${atype}:${aid}`);
        if (atype === "entity") activeAssignedEntities.add(aid);
        else if (atype === "resource") activeAssignedResources.add(aid);
      }
      const capId = String(sa.capabilityId || sa.capability_id || "").trim();
      if (capId) activeAssignedCapIds.add(capId);
    }

    for (const cf of rawFlows) {
      if (!cf || typeof cf !== "object") continue;
      const iid = String(cf.ideaId || cf.idea_id || "").trim();
      if (!iid || !nonKilledIds.has(iid)) continue;
      const fnt = String(cf.fromNodeType || cf.from_node_type || "").trim().toLowerCase();
      const fni = String(cf.fromNodeId || cf.from_node_id || "").trim();
      const tnt = String(cf.toNodeType || cf.to_node_type || "").trim().toLowerCase();
      const tni = String(cf.toNodeId || cf.to_node_id || "").trim();
      if (fnt && fni) addActiveUnit(iid, `${fnt}:${fni}`);
      if (tnt && tni) addActiveUnit(iid, `${tnt}:${tni}`);
    }

    for (const iid of nonKilledIds) {
      const c = candById.get(iid);
      for (const lk of Array.isArray(c.linkedEntities) ? c.linkedEntities : []) {
        if (lk && typeof lk === "object" && lk.entityId) {
          const eid = String(lk.entityId).trim();
          addActiveUnit(iid, `entity:${eid}`);
          activeAssignedEntities.add(eid);
        }
      }
      const normRes = normalizeIdeaResources(c);
      for (const grp of ["capexItems", "bomItems", "workingCapitalItems"]) {
        for (const it of normRes[grp]) {
          if (it.resourceId) activeAssignedResources.add(String(it.resourceId));
          if (it.normalizedKey) activeResourceKeys.add(String(it.normalizedKey));
        }
      }
    }

    const activeUnitPairs = new Set();
    for (const uSet of activeUnitsByIdea.values()) {
      const uList = Array.from(uSet).sort(_cmpStr);
      for (const ua of uList) {
        for (const ub of uList) {
          if (ua !== ub) activeUnitPairs.add(`${ua}||${ub}`);
        }
      }
    }

    const extraCapsByEnt = new Map();
    for (const ec of rawEcaps) {
      if (ec && typeof ec === "object" && ec.entityId) {
        const eid = String(ec.entityId);
        if (!extraCapsByEnt.has(eid)) extraCapsByEnt.set(eid, []);
        extraCapsByEnt.get(eid).push(ec);
      }
    }

    const sortedEnts = rawEnts
      .filter((e) => e && typeof e === "object" && e.id)
      .slice()
      .sort((a, b) => _cmpStr(String(a.id), String(b.id)));

    const providerPool = [];
    const demandPool = [];
    const agencyPool = [];

    for (const ent of sortedEnts) {
      if (_isTemplatePlaceholderUnit(ent)) continue;
      const eid = String(ent.id).trim();
      const ename = String(ent.name || eid).trim();
      const role = String(ent.role || "Supplier").trim();
      const rg = classifyEntityRoleGroup(role);
      const trust = _computeEntityTrustScorePure(ent, m);
      const entTags = (Array.isArray(ent.tags) ? ent.tags : []).map((t) => String(t || "").trim()).filter(Boolean);
      const entLt = ent.leadTimeDays !== undefined ? ent.leadTimeDays : ent.lead_time_days;
      const corridor = String(ent.corridor || "").trim();
      const location = String(ent.location || "").trim();

      const entCaps = Array.isArray(ent.capabilities) ? ent.capabilities : [];
      const entNeeds = Array.isArray(ent.needs) ? ent.needs : [];
      const entNeedsSet = new Set(entNeeds);
      const mergedCaps = [];
      const seenCapKeys = new Set();
      for (const rawC of [...entCaps, ...entNeeds, ...(extraCapsByEnt.get(eid) || [])]) {
        if (!rawC || typeof rawC !== "object" || !String(rawC.name || "").trim()) continue;
        const cdir = (String(rawC.direction || "").trim().toLowerCase() === "needs" || entNeedsSet.has(rawC))
          ? "needs"
          : "provides";
        const cid = String(rawC.id || `${cdir}:${rawC.name}`).trim();
        const dedupCk = `${cdir}:${cid}`;
        if (!seenCapKeys.has(dedupCk)) {
          seenCapKeys.add(dedupCk);
          mergedCaps.push({ ...rawC, _dir: cdir, _cid: cid });
        }
      }

      const entHasExplicitNeeds = mergedCaps.some((c) => c._dir === "needs");

      for (const cap of mergedCaps) {
        const cname = String(cap.name || "").trim();
        const rawCcat = String(cap.category || "").trim().toLowerCase();
        const ccat = canonicalizeResourceCategory(cap.category, "service_capability");
        const cdom = inferResourceDomain(ccat, cap.resourceDomain || cap.resource_domain || "");
        const ceq = String(cap.equivalenceClassId || cap.equivalence_class_id || "").trim();
        const ctags = Array.from(new Set([
          ...entTags,
          ...(Array.isArray(cap.tags) ? cap.tags : []).map((t) => String(t || "").trim()).filter(Boolean)
        ])).sort(_cmpStr);
        const clt = (cap.leadTimeDays !== undefined && cap.leadTimeDays !== null) ? cap.leadTimeDays : entLt;

        if (cap._dir === "provides") {
          const isSalvaged = ctags.some((t) => t.toLowerCase().startsWith("salvaged_from:"));
          const isUnused = (!activeAssignedCapIds.has(cap._cid) && !activeAssignedEntities.has(eid)) || isSalvaged;
          if (includeBenchOnly && !isUnused) continue;
          let stage = "sourcing";
          if (cdom === "financial" || rg === "finance") stage = "finance";
          else if (ccat === "equipment" || ccat === "facility") stage = "prototype";
          else if (rg === "supply_chain") stage = "fulfillment";
          providerPool.push({
            poolType: "provider",
            unitType: "entity",
            unitKey: `entity:${eid}`,
            unitId: eid,
            entityId: eid,
            name: ename,
            role,
            roleGroup: rg,
            capabilityId: cap._cid,
            capabilityName: cname,
            specs: String(cap.specs || ""),
            notes: String(cap.notes || ent.productOrReq || ""),
            category: ccat,
            rawCategory: rawCcat,
            domain: cdom,
            equivalenceClassId: ceq,
            unitCost: _parseCapUnitCost(cap, ent),
            trustScore: trust,
            leadTimeDays: isFiniteNum(clt) ? Number(clt) : null,
            tags: ctags,
            isBench: isUnused,
            isUnused,
            corridor,
            location,
            stage
          });
        } else {
          let bud = _firstFiniteFloat(cap, ["budgetSignal", "budget_signal", "maxUnitBudgetUsd"], true, 0);
          if (bud <= 0) bud = _firstFiniteFloat(ent, ["budgetSignal", "budget_signal", "minUnitPrice"], true, 0);
          demandPool.push({
            unitType: "entity",
            unitKey: `entity:${eid}`,
            unitId: eid,
            entityId: eid,
            name: ename,
            role,
            needId: cap._cid,
            needName: cname,
            specs: String(cap.specs || ""),
            painQuote: String(cap.painQuote || cap.pain_quote || ent.painQuote || ""),
            currentWorkaround: String(cap.currentWorkaround || cap.current_workaround || ""),
            notes: String(cap.notes || ent.productOrReq || ""),
            category: ccat,
            rawCategory: rawCcat,
            domain: cdom,
            equivalenceClassId: ceq,
            budgetSignal: bud,
            trustScore: trust,
            tags: ctags,
            corridor,
            location,
            stage: "distribution"
          });
        }
      }

      if (!entHasExplicitNeeds && (DEMAND_ENTITY_ROLES.has(role) || rg === "demand")) {
        const reqText = String(ent.productOrReq || ent.painQuote || "").trim();
        if (reqText) {
          const bud = _firstFiniteFloat(ent, ["budgetSignal", "budget_signal", "minUnitPrice"], true, 0);
          demandPool.push({
            unitType: "entity",
            unitKey: `entity:${eid}`,
            unitId: eid,
            entityId: eid,
            name: ename,
            role,
            needId: `req-${eid}`,
            needName: reqText,
            specs: "",
            painQuote: String(ent.painQuote || ""),
            currentWorkaround: "",
            notes: String(ent.notes || ""),
            category: "",
            domain: "",
            equivalenceClassId: "",
            budgetSignal: bud,
            trustScore: trust,
            tags: entTags,
            corridor,
            location,
            stage: "distribution"
          });
        }
      }

      if (FINANCE_CHANNEL_ROLES.has(role) || rg === "finance" || rg === "enabling") {
        const agDomainsSet = new Set();
        for (const c of mergedCaps) {
          if (c._dir === "provides") {
            agDomainsSet.add(inferResourceDomain(canonicalizeResourceCategory(c.category, "service_capability"), c.resourceDomain || c.resource_domain || ""));
          }
        }
        if (role === "Financial Provider") agDomainsSet.add("financial");
        const agToks = new Set(_extractCircuitNodeTokens({
          name: ename,
          productOrReq: ent.productOrReq,
          notes: ent.notes,
          corridor,
          tags: entTags,
          text: mergedCaps.map((c) => String(c.name || "")).join(" ")
        }));
        agencyPool.push({
          unitType: "entity",
          unitKey: `entity:${eid}`,
          unitId: eid,
          entityId: eid,
          name: ename,
          role,
          roleGroup: rg,
          stage: (role === "Financial Provider" || rg === "finance") ? "finance" : "distribution",
          trustScore: trust,
          corridor,
          location,
          notes: String(ent.notes || ""),
          tags: entTags,
          domains: Array.from(agDomainsSet).sort(_cmpStr),
          tokens: agToks
        });
      }
    }

    const benchPool = [];
    const sortedRess = rawRess
      .filter((r) => r && typeof r === "object" && r.id)
      .slice()
      .sort((a, b) => _cmpStr(String(a.id), String(b.id)));
    for (const res of sortedRess) {
      if (_isTemplatePlaceholderUnit(res)) continue;
      const rid = String(res.id).trim();
      const rname = String(res.name || rid).trim();
      const cat = canonicalizeResourceCategory(res.category, "component");
      const rdom = inferResourceDomain(cat, res.resourceDomain || res.resource_domain || "");
      const nkey = String(res.normalizedKey || res.normalized_key || "").trim() || normalizeResourceKey(rname, cat);
      const rtags = (Array.isArray(res.tags) ? res.tags : []).map((t) => String(t || "").trim()).filter(Boolean);
      const provTag = rtags.find((t) => t.toLowerCase().startsWith("salvaged_from:")) || "";
      const isStandalone = Boolean(res.isStandalone || res.is_standalone);
      const isBenchTier = String(res.reuseTier || "").trim().toLowerCase() === "bench";
      const depCnt = Number(res.dependentCount || 0);
      const isUnusedRes = !activeAssignedResources.has(rid) && !activeResourceKeys.has(nkey) && depCnt === 0;
      if (includeBenchOnly && !isUnusedRes) continue;
      if (!(isStandalone || isBenchTier || Boolean(provTag) || isUnusedRes)) continue;
      const rmeta = (res.metadata && typeof res.metadata === "object") ? res.metadata : {};
      const uc = Math.max(0, _firstFiniteFloat(res, ["unitCost", "unit_cost"], false, 0));
      const stage = rdom === "financial" ? "finance" : ((cat === "equipment" || cat === "facility") ? "prototype" : "sourcing");
      benchPool.push({
        poolType: "bench",
        unitType: "resource",
        unitKey: `resource:${rid}`,
        unitId: rid,
        entityId: "",
        name: rname,
        category: cat,
        resourceDomain: rdom,
        domain: rdom,
        equivalenceClassId: String(res.equivalenceClassId || res.equivalence_class_id || "").trim(),
        spec: String(res.spec || ""),
        notes: String(res.notes || ""),
        unitCost: uc,
        dependentCount: depCnt,
        isOwned: Boolean(rmeta.owned),
        metadata: rmeta,
        provenanceTag: provTag,
        tags: rtags,
        isBench: true,
        isStandalone: isStandalone || isBenchTier || isUnusedRes,
        trustScore: (isStandalone || provTag || rmeta.owned) ? 80.0 : 65.0,
        stage
      });
    }

    const subIdeaPool = [];
    for (const cid of Array.from(nonKilledIds).sort(_cmpStr)) {
      const c = candById.get(cid);
      const outCap = String(c.outputCapability || c.output_capability || "").trim();
      if (!outCap) continue;
      const outDom = String(c.outputDomain || c.output_domain || "").trim().toLowerCase();
      const rawOuc = c.outputUnitCost !== undefined && c.outputUnitCost !== null ? c.outputUnitCost : c.output_unit_cost;
      const outCost = isFiniteNum(rawOuc) ? Math.max(0, Number(rawOuc)) : 0;
      const oppSt = _candOppStatus(c);
      const cTags = (Array.isArray(c.tags) ? c.tags : []).map((t) => String(t || "").trim()).filter(Boolean);
      subIdeaPool.push({
        poolType: "sub_idea",
        unitType: "idea",
        unitKey: `idea:${cid}`,
        unitId: cid,
        entityId: "",
        name: String(c.name || cid).trim(),
        outputCapability: outCap,
        outputDomain: outDom,
        domain: outDom,
        outputUnitCost: outCost,
        unitCost: outCost,
        category: outDom === "digital" ? "software_api" : "service_capability",
        whatItIs: String(c.whatItIs || ""),
        tags: cTags,
        isBench: true,
        trustScore: (oppSt === "validating" || oppSt === "active") ? 75.0 : 70.0,
        stage: "build"
      });
    }

    const allSupplyItems = [...providerPool, ...benchPool, ...subIdeaPool];
    if (!allSupplyItems.length || !demandPool.length) return [];

    const bestByPair = new Map();
    const matchesByDemand = new Map();

    for (const sup of allSupplyItems) {
      for (const dem of demandPool) {
        if (sup.unitKey === dem.unitKey) continue;
        if (activeUnitPairs.has(`${sup.unitKey}||${dem.unitKey}`)) continue;
        if (domainFilter) {
          const sd = String(sup.domain || "").toLowerCase();
          const dd = String(dem.domain || "").toLowerCase();
          if (sd !== domainFilter && dd !== domainFilter) continue;
        }
        if (categoryFilter) {
          const sc = String(sup.category || "").toLowerCase();
          const dc = String(dem.category || "").toLowerCase();
          if (sc !== categoryFilter && dc !== categoryFilter) continue;
        }

        const sc = scoreReverseCircuitMatch(sup, dem, ctx, m);
        if (sc.compatibilityScore < minScore) continue;
        const hasEqMatch = Boolean(sup.equivalenceClassId && sup.equivalenceClassId === dem.equivalenceClassId);
        if (!_areCircuitNodesCompatible(sup, dem, sc.matchedTokens, hasEqMatch)) continue;

        const entry = { supply: sup, demand: dem, score: sc };
        if (!matchesByDemand.has(dem.unitKey)) matchesByDemand.set(dem.unitKey, []);
        matchesByDemand.get(dem.unitKey).push(entry);

        const pairKey = `${sup.unitKey}||${dem.unitKey}`;
        const prev = bestByPair.get(pairKey);
        if (!prev || sc.compatibilityScore > prev.score.compatibilityScore) {
          bestByPair.set(pairKey, { supKey: sup.unitKey, buyKey: dem.unitKey, ...entry });
        }
      }
    }

    for (const list of matchesByDemand.values()) {
      list.sort((a, b) => {
        if (b.score.compatibilityScore !== a.score.compatibilityScore) {
          return b.score.compatibilityScore - a.score.compatibilityScore;
        }
        return _cmpStr(a.supply.unitKey, b.supply.unitKey);
      });
    }

    const sortedPairEntries = Array.from(bestByPair.values()).sort((a, b) => {
      const cmpS = _cmpStr(a.supKey, b.supKey);
      return cmpS !== 0 ? cmpS : _cmpStr(a.buyKey, b.buyKey);
    });

    const blueprints = [];
    for (const entry of sortedPairEntries) {
      const { supKey, buyKey, supply: sup, demand: dem, score: sc } = entry;
      const matchedProviders = [];
      const matchedBench = [];
      const matchedSubs = [];

      if (sup.poolType === "provider") matchedProviders.push(sup);
      else if (sup.poolType === "bench") matchedBench.push(sup);
      else if (sup.poolType === "sub_idea") matchedSubs.push(sup);

      const supToks = new Set(_extractCircuitNodeTokens(sup));
      const demToks = new Set(_extractCircuitNodeTokens(dem));
      const coreToks = new Set([...supToks, ...demToks]);

      for (const candEntry of matchesByDemand.get(buyKey) || []) {
        const comp = candEntry.supply;
        if (comp.unitKey === supKey) continue;
        if (activeUnitPairs.has(`${comp.unitKey}||${supKey}`)) continue;
        const compToks = _extractCircuitNodeTokens(comp);
        const sharedComp = compToks.filter((t) => coreToks.has(t)).sort(_cmpStr);
        const sharedDem = compToks.filter((t) => demToks.has(t)).sort(_cmpStr);
        const compEq = Boolean(comp.equivalenceClassId && (comp.equivalenceClassId === sup.equivalenceClassId || comp.equivalenceClassId === dem.equivalenceClassId));
        if (!_areCircuitNodesCompatible(comp, sup, sharedComp, compEq)) continue;
        if (!_areCircuitNodesCompatible(comp, dem, sharedDem, compEq)) continue;
        if (comp.poolType === "provider" && !matchedProviders.length) matchedProviders.push(comp);
        else if (comp.poolType === "bench" && !matchedBench.length) matchedBench.push(comp);
        else if (comp.poolType === "sub_idea" && !matchedSubs.length) matchedSubs.push(comp);
      }

      const matchedChannels = [];
      const usedEntIds = new Set([dem.entityId, ...matchedProviders.map((p) => p.entityId).filter(Boolean)]);
      const supDom = String(sup.domain || "").toLowerCase();
      const demDom = String(dem.domain || "").toLowerCase();
      const supCorr = String(sup.corridor || "").toLowerCase();
      const demCorr = String(dem.corridor || "").toLowerCase();
      const supGeo = _inferCircuitGeoSignature(sup);
      const demGeo = _inferCircuitGeoSignature(dem);
      const bpGeo = new Set([...supGeo, ...demGeo]);
      let bestAg = null;
      let bestAgR0 = -1;
      let bestAgR1 = 0;

      for (const ag of agencyPool) {
        if (usedEntIds.has(ag.entityId)) continue;
        const agGeo = _inferCircuitGeoSignature(ag);
        if (!_areCircuitGeosCompatible(bpGeo, agGeo)) continue;
        let tokHits = 0;
        for (const t of ag.tokens) {
          if (coreToks.has(t)) tokHits++;
        }
        const domHit = Boolean((supDom && ag.domains.includes(supDom)) || (demDom && ag.domains.includes(demDom)));
        const corrHit = Boolean(ag.corridor && (ag.corridor.toLowerCase() === supCorr || ag.corridor.toLowerCase() === demCorr));
        if (!(tokHits >= 1 || domHit || corrHit)) continue;
        const r0 = tokHits + (domHit ? 2 : 0) + (corrHit ? 2 : 0);
        const r1 = Number(ag.trustScore);
        if (r0 > bestAgR0 || (r0 === bestAgR0 && r1 > bestAgR1)) {
          bestAgR0 = r0;
          bestAgR1 = r1;
          bestAg = ag;
        }
      }
      if (bestAg) matchedChannels.push(bestAg);

      let preWired = 0;
      if (matchedProviders.length || matchedBench.length || matchedSubs.length) preWired += 35;
      preWired += 30;
      if (matchedSubs.length || matchedBench.length) preWired += 20;
      if (matchedChannels.length) preWired += 15;
      const preWiredPct = pyRound(Math.min(100, preWired), 1);

      const trustVals = [
        ...matchedProviders.map((p) => Number(p.trustScore)),
        ...matchedBench.map((b) => Number(b.trustScore)),
        ...matchedSubs.map((s) => Number(s.trustScore)),
        ...matchedChannels.map((ch) => Number(ch.trustScore)),
        Number(dem.trustScore)
      ];
      const trustScore = pyRound(trustVals.reduce((a, b) => a + b, 0) / Math.max(1, trustVals.length), 1);

      let estCapex = 0;
      for (const b of matchedBench) {
        if (b.isOwned) continue;
        if (CAPEX_RESOURCE_CATEGORIES.has(b.category)) {
          const depC = Number(b.dependentCount || 0);
          estCapex += depC > 0 ? Number(b.unitCost) / Math.max(1, depC + 1) : Number(b.unitCost);
        }
      }
      estCapex = pyRound(estCapex, 2);

      const missingHops = [];
      if (!(matchedProviders.length || matchedBench.length || matchedSubs.length)) {
        missingHops.push({ code: "NO_SUPPLY_NODE", message: "No supply capability, bench asset, or sub-idea matched." });
      }
      if (!(matchedSubs.length || matchedBench.length)) {
        missingHops.push({ code: "NO_CORE_BUILD", message: "No reusable bench tooling or internal sub-idea covers prototype/build." });
      }
      if (!matchedChannels.length) {
        missingHops.push({ code: "NO_FINANCE_CHANNEL", message: "No Financial Provider, Partner, or Distributor channel aligned." });
      }

      const outProviders = matchedProviders.map((p) => ({
        unitType: "entity",
        unitId: p.unitId,
        name: p.name,
        role: p.role,
        capabilityId: p.capabilityId,
        capabilityName: p.capabilityName,
        stage: p.stage,
        unitCost: pyRound(Number(p.unitCost), 2),
        trustScore: pyRound(Number(p.trustScore), 1)
      }));
      const outBuyers = [{
        unitType: "entity",
        unitId: dem.unitId,
        name: dem.name,
        role: dem.role,
        needId: dem.needId,
        needName: dem.needName,
        stage: "distribution",
        budgetSignal: pyRound(Number(dem.budgetSignal), 2)
      }];
      const outSubs = matchedSubs.map((s) => ({
        unitType: "idea",
        unitId: s.unitId,
        name: s.name,
        outputCapability: s.outputCapability,
        outputDomain: s.outputDomain,
        outputUnitCost: pyRound(Number(s.outputUnitCost), 2),
        stage: "build"
      }));
      const outBench = matchedBench.map((b) => ({
        unitType: "resource",
        unitId: b.unitId,
        name: b.name,
        category: b.category,
        resourceDomain: b.resourceDomain,
        unitCost: pyRound(Number(b.unitCost), 2),
        provenanceTag: b.provenanceTag,
        stage: b.stage
      }));
      const outChannels = matchedChannels.map((ch) => ({
        unitType: "entity",
        unitId: ch.unitId,
        name: ch.name,
        role: ch.role,
        stage: ch.stage,
        trustScore: pyRound(Number(ch.trustScore), 1)
      }));

      const nodeKeys = [];
      const seenNk = new Set();
      for (const grpList of [outProviders, outBench, outSubs, outChannels, outBuyers]) {
        for (const item of grpList) {
          const nk = `${item.unitType}:${item.unitId}`;
          if (!seenNk.has(nk)) {
            seenNk.add(nk);
            nodeKeys.push(nk);
          }
        }
      }

      const proposedFlows = [];
      for (const p of matchedProviders) {
        const ft = p.stage === "finance"
          ? "capital"
          : (p.domain === "digital" ? "data" : ((p.roleGroup === "supply_chain" || p.roleGroup === "enabling") ? "agency" : "material"));
        proposedFlows.push({
          fromNodeType: "entity",
          fromNodeId: p.unitId,
          toNodeType: "idea",
          toNodeId: "__self__",
          flowType: ft,
          stage: p.stage,
          label: p.capabilityName.slice(0, 80),
          unitValueUsd: pyRound(Number(p.unitCost), 2),
          latencyDays: (p.leadTimeDays !== null && p.leadTimeDays !== undefined) ? pyRound(Number(p.leadTimeDays), 1) : 7
        });
      }
      for (const b of matchedBench) {
        const ft = b.stage === "finance" ? "capital" : (b.resourceDomain === "digital" ? "data" : "material");
        proposedFlows.push({
          fromNodeType: "resource",
          fromNodeId: b.unitId,
          toNodeType: "idea",
          toNodeId: "__self__",
          flowType: ft,
          stage: b.stage,
          label: b.name.slice(0, 80),
          unitValueUsd: CAPEX_RESOURCE_CATEGORIES.has(b.category) ? 0 : pyRound(Number(b.unitCost), 2),
          latencyDays: 0
        });
      }
      for (const s of matchedSubs) {
        proposedFlows.push({
          fromNodeType: "idea",
          fromNodeId: s.unitId,
          toNodeType: "idea",
          toNodeId: "__self__",
          flowType: s.outputDomain === "digital" ? "data" : "material",
          stage: "build",
          label: s.outputCapability.slice(0, 80),
          unitValueUsd: pyRound(Number(s.outputUnitCost), 2),
          latencyDays: 3
        });
      }
      for (const ch of matchedChannels) {
        proposedFlows.push({
          fromNodeType: "entity",
          fromNodeId: ch.unitId,
          toNodeType: "idea",
          toNodeId: "__self__",
          flowType: ch.stage === "finance" ? "capital" : "agency",
          stage: ch.stage,
          label: `${ch.role} channel`,
          unitValueUsd: 0,
          latencyDays: 2
        });
      }
      proposedFlows.push({
        fromNodeType: "entity",
        fromNodeId: dem.unitId,
        toNodeType: "idea",
        toNodeId: "__self__",
        flowType: "revenue",
        stage: "distribution",
        label: dem.needName.slice(0, 80),
        unitValueUsd: pyRound(Number(dem.budgetSignal), 2),
        latencyDays: 1
      });

      const varCost =
        matchedProviders.reduce((acc, p) => acc + Number(p.unitCost), 0) +
        matchedBench.filter((b) => !CAPEX_RESOURCE_CATEGORIES.has(b.category)).reduce((acc, b) => acc + Number(b.unitCost), 0) +
        matchedSubs.reduce((acc, s) => acc + Number(s.outputUnitCost), 0);
      const estPrice = Number(dem.budgetSignal) > 0 ? Number(dem.budgetSignal) : Math.max(varCost * 2, 100);
      const estGm = estPrice > 0 ? pyRound(((estPrice - varCost) / estPrice) * 100, 1) : 0;
      const estMonthlyRev = pyRound(estPrice * 5, 2);

      const supLabel = sup.capabilityName || sup.outputCapability || sup.name || sup.unitId;
      const demLabel = dem.needName || dem.name || dem.unitId;
      const proposedTitle = `${supLabel} for ${demLabel}`.slice(0, 120);
      const bpId = "bp-" + _sha1Hex(`${supKey}->${buyKey}`).slice(0, 12);

      const tokPreview = sc.matchedTokens.length ? sc.matchedTokens.slice(0, 5).join(", ") : "equivalence pool fit";
      const supOwner = String(sup.name || supLabel).trim();
      const supDisplay = supOwner.toLowerCase() !== String(supLabel).toLowerCase() ? `${supOwner} — ${supLabel}` : supOwner;
      const hopLabels = missingHops.length
        ? missingHops.map((h) => MISSING_HOP_LABELS[h.code] || String(h.code || "").replace(/_/g, " ").replace(/\b\w/g, (ch) => ch.toUpperCase())).join(", ")
        : "none";
      const rationale =
        `Matched [${tokPreview}] linking ${supDisplay} to ${dem.name} need '${demLabel}' ` +
        `(${sc.compatibilityScore}% fit, ${preWiredPct}% pre-wired; missing: ${hopLabels}).`;

      blueprints.push({
        blueprintId: bpId,
        proposedTitle,
        preWiredPct,
        trustScore,
        estimatedCapexUsd: estCapex,
        matchedProviderUnits: outProviders,
        matchedBuyerUnits: outBuyers,
        matchedSubIdeas: outSubs,
        matchedBenchAssets: outBench,
        matchedChannelUnits: outChannels,
        missingHops,
        rationale,
        compatibilityScore: sc.compatibilityScore,
        scoreBreakdown: sc,
        nodeKeys,
        proposedFlows,
        projectedEconomics: {
          estimatedUnitPrice: pyRound(estPrice, 2),
          estimatedUnitCost: pyRound(varCost, 2),
          estimatedGrossMarginPct: estGm,
          estimatedMonthlyRevenueUsd: estMonthlyRev
        }
      });
    }

    blueprints.sort((a, b) => {
      if (b.preWiredPct !== a.preWiredPct) return b.preWiredPct - a.preWiredPct;
      if (b.compatibilityScore !== a.compatibilityScore) return b.compatibilityScore - a.compatibilityScore;
      if (b.trustScore !== a.trustScore) return b.trustScore - a.trustScore;
      return _cmpStr(String(a.blueprintId), String(b.blueprintId));
    });
    return blueprints.slice(0, limit);
  }

  function _normCadenceStr(val) {
    const s = String(val || "one_time").trim().toLowerCase().replace(/[\s-]+/g, "_");
    return VALID_BILLING_CADENCES.includes(s) ? s : "one_time";
  }

  function _clampTermsDays(val, defVal = 0) {
    if (!isFiniteNum(val)) return defVal;
    return Math.max(0, Math.min(365, pyRound(Number(val))));
  }

  function _clampDepositPct(val, defVal = 0) {
    if (!isFiniteNum(val)) return defVal;
    return Math.max(0, Math.min(100, Number(val)));
  }

  function simulateCashConversionCycle(ideaObj, circuitContext = null, overrides = null, meta = null, _isBaselineCall = false) {
    const ctx = circuitContext && typeof circuitContext === "object" ? circuitContext : {};
    const ovr = overrides && typeof overrides === "object" ? overrides : {};
    const m = meta || ctx.meta || loadedMeta || null;

    const rawCands = Array.isArray(ctx.candidates) ? ctx.candidates : (Array.isArray(ctx.opportunities) ? ctx.opportunities : (Array.isArray(ctx.ideas) ? ctx.ideas : []));
    const candById = new Map(rawCands.filter((c) => c && c.id).map((c) => [String(c.id), c]));
    let idea;
    if (typeof ideaObj === "string") {
      idea = candById.get(ideaObj) || { id: ideaObj, econ: {} };
    } else if (ideaObj && typeof ideaObj === "object") {
      idea = ideaObj;
    } else {
      idea = { id: "", econ: {} };
    }

    const iid = String(idea.id || "").trim();
    const econ = (idea.econ && typeof idea.econ === "object") ? idea.econ : {};
    const sg = (ctx.selfGraph && typeof ctx.selfGraph === "object")
      ? ctx.selfGraph
      : ((ctx.self_graph && typeof ctx.self_graph === "object") ? ctx.self_graph : getDefaultSelfGraph());

    const ev = (ctx.circuitEvaluation && typeof ctx.circuitEvaluation === "object")
      ? ctx.circuitEvaluation
      : evaluateIdeaCircuit(idea, ctx);

    const unitPrice = Math.max(0, Number(econ.sellPrice || 0));
    const unitCost = Math.max(0, Number(ev.circuitVariableCost || 0));
    const capex = Math.max(0, Number(ev.circuitCapex !== undefined ? ev.circuitCapex : (econ.capex || 0)));

    const rawUnitsOvr = ovr.monthlyUnitsOverride;
    const unitsPerMonth = isFiniteNum(rawUnitsOvr)
      ? Math.max(0, Number(rawUnitsOvr))
      : Math.max(0, Number(econ.targetMonthlyUnits || 0));

    const rawCapCeil = sg.capitalCeiling !== undefined && sg.capitalCeiling !== null
      ? sg.capitalCeiling
      : (sg.capital_ceiling !== undefined && sg.capital_ceiling !== null ? sg.capital_ceiling : idea.capitalCeiling);
    const capitalCeiling = Math.max(0, Number(rawCapCeil || 0));

    const monthlyRevenue = pyRound(unitPrice * unitsPerMonth, 2);
    const monthlyVarCost = pyRound(unitCost * unitsPerMonth, 2);

    const rawEnts = Array.isArray(ctx.entities) ? ctx.entities : [];
    const entitiesById = new Map(rawEnts.filter((e) => e && e.id).map((e) => [String(e.id), e]));
    const rawRess = Array.isArray(ctx.resources) ? ctx.resources : [];
    const resourcesById = new Map(rawRess.filter((r) => r && r.id).map((r) => [String(r.id), r]));
    const rawEqs = Array.isArray(ctx.equivalenceClasses) ? ctx.equivalenceClasses : (Array.isArray(ctx.equivalence_classes) ? ctx.equivalence_classes : []);
    const eqMembersById = new Map();
    for (const ec of rawEqs) {
      if (ec && typeof ec === "object" && ec.id) eqMembersById.set(String(ec.id), _normalizeEqMembers(ec));
    }

    const rawFlows = Array.isArray(ctx.circuitFlows) ? ctx.circuitFlows : (Array.isArray(ctx.circuit_flows) ? ctx.circuit_flows : []);
    const rawSas = Array.isArray(ctx.stageAssignments) ? ctx.stageAssignments : (Array.isArray(ctx.stage_assignments) ? ctx.stage_assignments : []);

    const ideaFlows = rawFlows.filter((cf) => cf && typeof cf === "object" && (!iid || String(cf.ideaId || cf.idea_id || "").trim() === iid));
    const ideaSas = rawSas.filter((sa) => {
      if (!sa || typeof sa !== "object") return false;
      if (iid && String(sa.ideaId || sa.idea_id || "").trim() !== iid) return false;
      const st = String(sa.status || "planned").trim().toLowerCase();
      return st !== "salvaged" && st !== "replaced";
    });

    const isDemandEntity = (eid, roleHint = "") => {
      const ent = entitiesById.get(eid);
      if (ent) {
        const r = String(ent.role || "").trim();
        return DEMAND_ENTITY_ROLES.has(r) || classifyEntityRoleGroup(r) === "demand";
      }
      return ["buyer", "customer", "client", "integrator"].includes(String(roleHint || "").trim().toLowerCase());
    };

    const outboundItems = [];
    for (const cf of ideaFlows) {
      const ft = String(cf.flowType || cf.flow_type || "material").trim().toLowerCase();
      const st = normalizeIdeaStage(cf.stage, "build");
      const fnt = String(cf.fromNodeType || cf.from_node_type || "").trim().toLowerCase();
      const fni = String(cf.fromNodeId || cf.from_node_id || "").trim();
      const tnt = String(cf.toNodeType || cf.to_node_type || "").trim().toLowerCase();
      const tni = String(cf.toNodeId || cf.to_node_id || "").trim();
      const isOut = (
        ft === "revenue" ||
        ((st === "distribution" || st === "pilot") && !["material", "agency", "data", "capital"].includes(ft)) ||
        ((st === "distribution" || st === "pilot") && ((tnt === "entity" && isDemandEntity(tni)) || (fnt === "entity" && isDemandEntity(fni))))
      );
      if (!isOut) continue;
      const w = Math.max(1, Number((cf.unitValueUsd !== undefined && cf.unitValueUsd !== null ? cf.unitValueUsd : cf.unit_value_usd) || 0));
      const pt = _clampTermsDays(cf.paymentTermsDays !== undefined ? cf.paymentTermsDays : cf.payment_terms_days);
      const dep = _clampDepositPct(cf.upfrontDepositPct !== undefined ? cf.upfrontDepositPct : cf.upfront_deposit_pct);
      const cad = _normCadenceStr(cf.billingCadence !== undefined ? cf.billingCadence : cf.billing_cadence);
      outboundItems.push({ weight: w, terms: pt, deposit: dep, cadence: cad });
    }

    for (const sa of ideaSas) {
      const st = normalizeIdeaStage(sa.stage, "build");
      if (!OUTBOUND_CCC_STAGES.has(st)) continue;
      const atype = String(sa.assigneeType || sa.assignee_type || "entity").trim().toLowerCase();
      const aid = String(sa.assigneeId || sa.assignee_id || "").trim();
      if (atype !== "entity" || !isDemandEntity(aid, sa.roleInStage || sa.role_in_stage || "")) continue;
      const w = Math.max(1, Number((sa.costEstimate !== undefined && sa.costEstimate !== null ? sa.costEstimate : sa.cost_estimate) || 0));
      const pt = _clampTermsDays(sa.paymentTermsDays !== undefined ? sa.paymentTermsDays : sa.payment_terms_days);
      const dep = _clampDepositPct(sa.upfrontDepositPct !== undefined ? sa.upfrontDepositPct : sa.upfront_deposit_pct);
      const cad = _normCadenceStr(sa.billingCadence !== undefined ? sa.billingCadence : sa.billing_cadence);
      outboundItems.push({ weight: w, terms: pt, deposit: dep, cadence: cad });
    }

    let buyerTermsDays = 0;
    let buyerDepositPct = 0;
    let billingCadence = "one_time";
    if (outboundItems.length) {
      const wSum = outboundItems.reduce((acc, it) => acc + it.weight, 0);
      buyerTermsDays = pyRound(outboundItems.reduce((acc, it) => acc + it.terms * it.weight, 0) / wSum);
      buyerDepositPct = pyRound(outboundItems.reduce((acc, it) => acc + it.deposit * it.weight, 0) / wSum, 4);
      const cadWeights = { one_time: 0, monthly: 0, annual: 0 };
      for (const it of outboundItems) cadWeights[it.cadence] += it.weight;
      billingCadence = VALID_BILLING_CADENCES.reduce((best, cand) => {
        if (cadWeights[cand] > cadWeights[best]) return cand;
        if (cadWeights[cand] === cadWeights[best] && CADENCE_TIE_RANK[cand] > CADENCE_TIE_RANK[best]) return cand;
        return best;
      }, VALID_BILLING_CADENCES[0]);
    }

    if (isFiniteNum(ovr.buyerPaymentTermsDays)) buyerTermsDays = _clampTermsDays(ovr.buyerPaymentTermsDays);
    if (isFiniteNum(ovr.buyerDepositPct)) buyerDepositPct = _clampDepositPct(ovr.buyerDepositPct);
    if (ovr.billingCadenceOverride !== undefined && ovr.billingCadenceOverride !== null && String(ovr.billingCadenceOverride).trim() !== "") {
      billingCadence = _normCadenceStr(ovr.billingCadenceOverride);
    }

    const daysSalesOutstanding = pyRound(buyerTermsDays * (1.0 - buyerDepositPct / 100.0), 2);

    const equipFlowIdsCcc = new Set(
      (Array.isArray(ev?.equipmentPerUnitFlows) ? ev.equipmentPerUnitFlows : []).map((ef) => String(ef?.flowId || ""))
    );
    const inboundItems = [];
    for (const cf of ideaFlows) {
      const ft = String(cf.flowType || cf.flow_type || "material").trim().toLowerCase();
      if (!SUPPLY_FLOW_TYPES.has(ft) || equipFlowIdsCcc.has(String(cf.id || ""))) continue;
      const w = Math.max(1, Number((cf.unitValueUsd !== undefined && cf.unitValueUsd !== null ? cf.unitValueUsd : cf.unit_value_usd) || 0));
      const pt = _clampTermsDays(cf.paymentTermsDays !== undefined ? cf.paymentTermsDays : cf.payment_terms_days);
      const dep = _clampDepositPct(cf.upfrontDepositPct !== undefined ? cf.upfrontDepositPct : cf.upfront_deposit_pct);
      inboundItems.push({ weight: w, terms: pt, deposit: dep });
    }

    for (const sa of ideaSas) {
      const st = normalizeIdeaStage(sa.stage, "build");
      if (!INBOUND_CCC_STAGES.has(st)) continue;
      const atype = String(sa.assigneeType || sa.assignee_type || "entity").trim().toLowerCase();
      const aid = String(sa.assigneeId || sa.assignee_id || "").trim();
      if (atype === "entity" && isDemandEntity(aid, sa.roleInStage || sa.role_in_stage || "")) continue;
      const w = Math.max(1, Number((sa.costEstimate !== undefined && sa.costEstimate !== null ? sa.costEstimate : sa.cost_estimate) || 0));
      const pt = _clampTermsDays(sa.paymentTermsDays !== undefined ? sa.paymentTermsDays : sa.payment_terms_days);
      const dep = _clampDepositPct(sa.upfrontDepositPct !== undefined ? sa.upfrontDepositPct : sa.upfront_deposit_pct);
      inboundItems.push({ weight: w, terms: pt, deposit: dep });
    }

    let supplierTermsDays = 0;
    let supplierDepositPct = 0;
    if (inboundItems.length) {
      const wSumIn = inboundItems.reduce((acc, it) => acc + it.weight, 0);
      supplierTermsDays = pyRound(inboundItems.reduce((acc, it) => acc + it.terms * it.weight, 0) / wSumIn);
      supplierDepositPct = pyRound(inboundItems.reduce((acc, it) => acc + it.deposit * it.weight, 0) / wSumIn, 4);
    }

    const hasSupplierTermsOvr = isFiniteNum(ovr.supplierTermsDays);
    if (hasSupplierTermsOvr) {
      supplierTermsDays = _clampTermsDays(ovr.supplierTermsDays);
      supplierDepositPct = 0.0;
    }

    const daysPayableOutstanding = pyRound(supplierTermsDays * (1.0 - supplierDepositPct / 100.0), 2);

    const stageLats = new Map();
    const addStageLat = (st, lat) => {
      if (!stageLats.has(st)) stageLats.set(st, []);
      stageLats.get(st).push(lat);
    };
    for (const cf of ideaFlows) {
      const st = normalizeIdeaStage(cf.stage, "build");
      if (!DIO_CCC_STAGES.includes(st)) continue;
      const rawLat = cf.latencyDays !== undefined && cf.latencyDays !== null ? cf.latencyDays : cf.latency_days;
      addStageLat(st, Math.max(0, Number(rawLat || 0)));
    }
    for (const sa of ideaSas) {
      const st = normalizeIdeaStage(sa.stage, "build");
      if (!DIO_CCC_STAGES.includes(st)) continue;
      const atype = String(sa.assigneeType || sa.assignee_type || "entity").trim().toLowerCase();
      const aid = String(sa.assigneeId || sa.assignee_id || "").trim();
      if (atype === "entity") {
        const ent = entitiesById.get(aid);
        if (ent) {
          const rawLt = ent.leadTimeDays !== undefined && ent.leadTimeDays !== null ? ent.leadTimeDays : ent.lead_time_days;
          addStageLat(st, Math.max(0, Number(rawLt || 0)));
        }
      } else if (atype === "equivalence_class") {
        const memLats = [];
        for (const mem of eqMembersById.get(aid) || []) {
          if (mem.memberType === "entity") {
            const me = entitiesById.get(mem.memberId);
            if (me) {
              const rawLt = me.leadTimeDays !== undefined && me.leadTimeDays !== null ? me.leadTimeDays : me.lead_time_days;
              memLats.push(Math.max(0, Number(rawLt || 0)));
            }
          }
        }
        if (memLats.length) addStageLat(st, Math.max(...memLats));
      }
    }
    let dioTotal = 0;
    for (const st of DIO_CCC_STAGES) {
      const lats = stageLats.get(st);
      if (lats && lats.length) dioTotal += Math.max(...lats);
    }
    const daysInventoryAndBuild = pyRound(dioTotal, 2);
    const cashConversionCycleDays = pyRound(daysInventoryAndBuild + daysSalesOutstanding - daysPayableOutstanding, 2);

    let finCreditSum = 0;
    const finAprVals = [];
    const seenFinNodes = new Set();
    const inspectFinNode = (ntype, nid) => {
      const nk = `${ntype}:${nid}`;
      if (!nid || seenFinNodes.has(nk)) return;
      seenFinNodes.add(nk);
      if (ntype === "resource") {
        const res = resourcesById.get(nid);
        if (!res) return;
        const cat = canonicalizeResourceCategory(res.category, "component");
        const rdom = inferResourceDomain(cat, res.resourceDomain || res.resource_domain || "");
        if (cat === "capital_facility" || rdom === "financial") {
          const rmeta = (res.metadata && typeof res.metadata === "object") ? res.metadata : {};
          finCreditSum += _firstFiniteFloat(rmeta, ["creditLimitUsd", "credit_limit_usd"], true, 0);
          const apr = _firstFiniteFloat(rmeta, ["aprPct", "apr_pct"], false, -1);
          if (apr >= 0) finAprVals.push(apr);
        }
      } else if (ntype === "entity") {
        const ent = entitiesById.get(nid);
        if (!ent) return;
        const rg = classifyEntityRoleGroup(ent.role);
        if (rg === "finance" || String(ent.role || "") === "Financial Provider") {
          const emeta = (ent.metadata && typeof ent.metadata === "object") ? ent.metadata : {};
          finCreditSum += _firstFiniteFloat(emeta, ["creditLimitUsd", "credit_limit_usd"], true, 0);
          const apr = _firstFiniteFloat(emeta, ["aprPct", "apr_pct"], false, -1);
          if (apr >= 0) finAprVals.push(apr);
        }
      }
    };

    for (const sa of ideaSas) {
      inspectFinNode(String(sa.assigneeType || sa.assignee_type || "").trim().toLowerCase(), String(sa.assigneeId || sa.assignee_id || "").trim());
    }
    for (const cf of ideaFlows) {
      inspectFinNode(String(cf.fromNodeType || cf.from_node_type || "").trim().toLowerCase(), String(cf.fromNodeId || cf.from_node_id || "").trim());
      inspectFinNode(String(cf.toNodeType || cf.to_node_type || "").trim().toLowerCase(), String(cf.toNodeId || cf.to_node_id || "").trim());
    }
    for (const lk of Array.isArray(idea.linkedEntities) ? idea.linkedEntities : []) {
      if (lk && typeof lk === "object" && lk.entityId) inspectFinNode("entity", String(lk.entityId).trim());
    }

    const creditLineUsd = isFiniteNum(ovr.creditLineUsd)
      ? Math.max(0, Number(ovr.creditLineUsd))
      : pyRound(finCreditSum, 2);
    const creditAprPct = isFiniteNum(ovr.creditAprPct)
      ? Math.max(0, Number(ovr.creditAprPct))
      : (finAprVals.length ? pyRound(finAprVals.reduce((a, b) => a + b, 0) / finAprVals.length, 4) : 0.0);

    const inflow = new Array(91).fill(0);
    const outflow = new Array(91).fill(0);

    if (capex > 0) {
      const capItems = [];
      for (const cf of ideaFlows) {
        if (String(cf.flowType || cf.flow_type || "").trim().toLowerCase() === "capital") {
          const w = Math.max(1, Number((cf.unitValueUsd !== undefined && cf.unitValueUsd !== null ? cf.unitValueUsd : cf.unit_value_usd) || 0));
          const pt = _clampTermsDays(cf.paymentTermsDays !== undefined ? cf.paymentTermsDays : cf.payment_terms_days);
          const dep = _clampDepositPct(cf.upfrontDepositPct !== undefined ? cf.upfrontDepositPct : cf.upfront_deposit_pct);
          capItems.push({ weight: w, terms: pt, deposit: dep });
        }
      }
      for (const sa of ideaSas) {
        const st = normalizeIdeaStage(sa.stage, "build");
        if (st === "prototype" || st === "finance") {
          const pt = _clampTermsDays(sa.paymentTermsDays !== undefined ? sa.paymentTermsDays : sa.payment_terms_days);
          const dep = _clampDepositPct(sa.upfrontDepositPct !== undefined ? sa.upfrontDepositPct : sa.upfront_deposit_pct);
          if (pt > 0 || dep > 0) {
            const w = Math.max(1, Number((sa.costEstimate !== undefined && sa.costEstimate !== null ? sa.costEstimate : sa.cost_estimate) || 0));
            capItems.push({ weight: w, terms: pt, deposit: dep });
          }
        }
      }
      if (capItems.length) {
        const wcSum = capItems.reduce((acc, it) => acc + it.weight, 0);
        const cTerms = pyRound(capItems.reduce((acc, it) => acc + it.terms * it.weight, 0) / wcSum);
        const cDep = pyRound(capItems.reduce((acc, it) => acc + it.deposit * it.weight, 0) / wcSum, 4);
        const capDepAmt = pyRound(capex * (cDep / 100), 2);
        const capBalAmt = pyRound(capex - capDepAmt, 2);
        outflow[0] += capDepAmt;
        if (cTerms >= 0 && cTerms <= 90) outflow[cTerms] += capBalAmt;
      } else {
        outflow[0] += pyRound(capex, 2);
      }
    }

    if (monthlyVarCost > 0) {
      const distinctInTerms = new Set(inboundItems.map((it) => it.terms));
      if (inboundItems.length >= 2 && distinctInTerms.size >= 2 && !hasSupplierTermsOvr) {
        const totalInW = inboundItems.reduce((acc, it) => acc + it.weight, 0);
        for (const cDay of [0, 30, 60]) {
          let allocated = 0;
          for (let idxIn = 0; idxIn < inboundItems.length; idxIn++) {
            const it = inboundItems[idxIn];
            let share;
            if (idxIn === inboundItems.length - 1) {
              share = pyRound(monthlyVarCost - allocated, 2);
            } else {
              share = pyRound(monthlyVarCost * (it.weight / totalInW), 2);
              allocated = pyRound(allocated + share, 2);
            }
            const sDep = pyRound(share * (it.deposit / 100), 2);
            const sBal = pyRound(share - sDep, 2);
            outflow[cDay] += sDep;
            const sDay = cDay + pyRound(it.terms);
            if (sDay >= 0 && sDay <= 90) outflow[sDay] += sBal;
          }
        }
      } else {
        for (const cDay of [0, 30, 60]) {
          const supDep = pyRound(monthlyVarCost * (supplierDepositPct / 100), 2);
          const supBal = pyRound(monthlyVarCost - supDep, 2);
          outflow[cDay] += supDep;
          const sDay = cDay + pyRound(supplierTermsDays);
          if (sDay >= 0 && sDay <= 90) outflow[sDay] += supBal;
        }
      }
    }

    if (monthlyRevenue > 0) {
      if (billingCadence === "annual") {
        const annualRev = pyRound(monthlyRevenue * 12, 2);
        const custDep = pyRound(annualRev * (buyerDepositPct / 100), 2);
        const custBal = pyRound(annualRev - custDep, 2);
        inflow[0] += custDep;
        const recvDay = pyRound(daysInventoryAndBuild) + pyRound(buyerTermsDays);
        if (recvDay >= 0 && recvDay <= 90) inflow[recvDay] += custBal;
      } else {
        for (const cDay of [0, 30, 60]) {
          const custDep = pyRound(monthlyRevenue * (buyerDepositPct / 100), 2);
          const custBal = pyRound(monthlyRevenue - custDep, 2);
          inflow[cDay] += custDep;
          const recvDay = cDay + pyRound(daysInventoryAndBuild) + pyRound(buyerTermsDays);
          if (recvDay >= 0 && recvDay <= 90) inflow[recvDay] += custBal;
        }
      }
    }

    let rawCumulative = 0;
    let totalInterest = 0;
    let peakDraw = 0;
    let peakDrawDay = 0;
    let firstRevenueReceiptDay = null;
    const dailyCashCurve = [];

    for (let d = 0; d <= 90; d++) {
      const dayIn = pyRound(inflow[d], 2);
      const dayOut = pyRound(outflow[d], 2);
      if (dayIn > 0 && firstRevenueReceiptDay === null) firstRevenueReceiptDay = d;
      rawCumulative = pyRound(rawCumulative + dayIn - dayOut, 2);
      const creditDrawn = creditLineUsd > 0
        ? pyRound(Math.min(creditLineUsd, Math.max(0, -(rawCumulative - totalInterest))), 2)
        : 0;
      const dailyInterest = (creditDrawn > 0 && creditAprPct > 0)
        ? pyRound(creditDrawn * (creditAprPct / 100 / 365), 4)
        : 0;
      totalInterest = pyRound(totalInterest + dailyInterest, 4);
      const cumCash = pyRound(rawCumulative - totalInterest, 2);
      const drawNow = Math.max(0, pyRound(-cumCash, 2));
      if (drawNow > peakDraw) {
        peakDraw = drawNow;
        peakDrawDay = d;
      }
      dailyCashCurve.push({
        day: d,
        inflowUsd: dayIn,
        outflowUsd: dayOut,
        netDailyUsd: pyRound(dayIn - dayOut, 2),
        cumulativeCashUsd: cumCash,
        creditDrawnUsd: creditDrawn,
        creditInterestUsd: pyRound(totalInterest, 2)
      });
    }

    const endingCashDay90Usd = Number(dailyCashCurve[90].cumulativeCashUsd);
    const isNegativeWorkingCapital = Boolean(monthlyRevenue > 0 && cashConversionCycleDays < 0);
    const passesCapitalCeiling = Boolean(peakDraw <= pyRound(capitalCeiling + creditLineUsd, 2));
    const cashStalled = Boolean(
      (monthlyRevenue > 0 && firstRevenueReceiptDay === null) ||
      (!passesCapitalCeiling) ||
      (endingCashDay90Usd < 0 && daysSalesOutstanding >= 90)
    );
    const totalCreditInterestUsd = pyRound(totalInterest, 2);

    const hasAnyOverride = [
      "buyerDepositPct",
      "buyerPaymentTermsDays",
      "supplierTermsDays",
      "creditLineUsd",
      "creditAprPct",
      "billingCadenceOverride",
      "monthlyUnitsOverride"
    ].some((k) => ovr[k] !== undefined && ovr[k] !== null && String(ovr[k]).trim() !== "");

    let bufferDelta;
    if (hasAnyOverride && !_isBaselineCall) {
      const baseSim = simulateCashConversionCycle(idea, ctx, null, m, true);
      bufferDelta = {
        baselinePeakDrawUsd: baseSim.peakWorkingCapitalDrawUsd,
        simulatedPeakDrawUsd: peakDraw,
        peakDrawSavedUsd: pyRound(baseSim.peakWorkingCapitalDrawUsd - peakDraw, 2),
        baselineEndingCashUsd: baseSim.endingCashDay90Usd,
        simulatedEndingCashUsd: endingCashDay90Usd,
        endingCashGainUsd: pyRound(endingCashDay90Usd - baseSim.endingCashDay90Usd, 2),
        capitalBufferMarginUsd: pyRound((capitalCeiling + creditLineUsd) - peakDraw, 2)
      };
    } else {
      bufferDelta = {
        baselinePeakDrawUsd: peakDraw,
        simulatedPeakDrawUsd: peakDraw,
        peakDrawSavedUsd: 0.0,
        baselineEndingCashUsd: endingCashDay90Usd,
        simulatedEndingCashUsd: endingCashDay90Usd,
        endingCashGainUsd: 0.0,
        capitalBufferMarginUsd: pyRound((capitalCeiling + creditLineUsd) - peakDraw, 2)
      };
    }

    return {
      ideaId: iid,
      daysInventoryAndBuild,
      daysPayableOutstanding,
      daysSalesOutstanding,
      cashConversionCycleDays,
      peakWorkingCapitalDrawUsd: peakDraw,
      peakDrawDay,
      endingCashDay90Usd,
      isNegativeWorkingCapital,
      passesCapitalCeiling,
      cashStalled,
      totalCreditInterestUsd,
      dailyCashCurve,
      bufferDelta,
      effectiveTerms: {
        buyerDepositPct: pyRound(buyerDepositPct, 2),
        buyerPaymentTermsDays: buyerTermsDays,
        supplierDepositPct: pyRound(supplierDepositPct, 2),
        supplierTermsDays,
        billingCadence,
        creditLineUsd: pyRound(creditLineUsd, 2),
        creditAprPct: pyRound(creditAprPct, 2),
        unitsPerMonth: pyRound(unitsPerMonth, 2),
        unitPrice: pyRound(unitPrice, 2),
        unitCost: pyRound(unitCost, 2),
        capex: pyRound(capex, 2),
        capitalCeiling: pyRound(capitalCeiling, 2)
      }
    };
  }

  // ---------- PHASE 4: NODE SHOCK SIMULATOR & PORTFOLIO LAUNCH SEQUENCER ----------

  function _p4Num(val, defVal = 0) {
    return isFiniteNum(val) ? Number(val) : defVal;
  }

  function _p4Fget(obj, camel, snake, defVal = 0) {
    if (!obj || typeof obj !== "object") return defVal;
    const v = obj[camel] !== undefined && obj[camel] !== null ? obj[camel] : obj[snake];
    return _p4Num(v, defVal);
  }

  function _normalizeEqMembersRanked(ec) {
    if (Array.isArray(ec?.members) && ec.members.length) {
      const out = [];
      for (let idx = 0; idx < ec.members.length; idx++) {
        const mItem = ec.members[idx];
        if (!mItem || typeof mItem !== "object") continue;
        const mt = String(mItem.memberType || mItem.member_type || "entity").trim().toLowerCase();
        const mid = String(mItem.memberId || mItem.member_id || "").trim();
        const rawRo = mItem.rankOrder !== undefined && mItem.rankOrder !== null ? mItem.rankOrder : mItem.rank_order;
        const ro = isFiniteNum(rawRo) ? Math.trunc(Number(rawRo)) : idx;
        if (mid) out.push({ memberType: mt, memberId: mid, rankOrder: ro });
      }
      return out;
    }
    const outFb = [];
    let idxFb = 0;
    for (const eid of ec?.memberEntityIds || ec?.member_entity_ids || []) {
      if (String(eid || "").trim()) outFb.push({ memberType: "entity", memberId: String(eid).trim(), rankOrder: idxFb++ });
    }
    for (const rid of ec?.memberResourceIds || ec?.member_resource_ids || []) {
      if (String(rid || "").trim()) outFb.push({ memberType: "resource", memberId: String(rid).trim(), rankOrder: idxFb++ });
    }
    for (const iid of ec?.memberIdeaIds || ec?.member_idea_ids || []) {
      if (String(iid || "").trim()) outFb.push({ memberType: "idea", memberId: String(iid).trim(), rankOrder: idxFb++ });
    }
    return outFb;
  }

  function _recomputeShockIdeaEval(
    ev,
    cand,
    sg,
    profile,
    subVerdicts,
    { capexDelta = 0, bomDelta = 0, leadDelta = 0 } = {}
  ) {
    const out = JSON.parse(JSON.stringify(ev));
    const defaultScrap = Number(UNIT_ECON_DEFAULTS.scrapPct ?? 5);
    const econ = (cand && typeof cand.econ === "object" && cand.econ) || {};
    const sellPrice = Math.max(0, Number(econ.sellPrice || 0));
    const econMfg = Math.max(0, Number(econ.outsourcedMfg || 0));
    const econPkg = Math.max(0, Number(econ.pkgShip || 0));
    const scrapPct = clamp(econ.scrapPct ?? defaultScrap, 0, 50);
    const initialInv = Math.max(0, Number(econ.initialInventory || 0));
    const baseUe = computeUnitEconomics(econ, profile);
    const monthlyFixedBurn = Number(baseUe.monthlyFixedBurn);

    if (capexDelta !== 0) {
      out.circuitCapex = Math.max(0, pyRound(Number(out.circuitCapex) + capexDelta));
      out.circuitTotalCapitalAtRisk = pyRound(Number(out.circuitCapex) + initialInv);
    }

    if (bomDelta !== 0) {
      out.circuitDirectBom = Math.max(0, pyRound(Number(out.circuitDirectBom) + bomDelta));
      const circuitDirect = Number(out.circuitDirectBom) + econMfg + econPkg;
      out.circuitVariableCost = pyRound(circuitDirect * (1 + scrapPct / 100));
      out.impliedContributionMargin = pyRound(sellPrice - Number(out.circuitVariableCost));
      out.impliedGrossMarginPct = sellPrice > 0 ? pyRound((Number(out.impliedContributionMargin) / sellPrice) * 100, 1) : 0;
      out.impliedBreakEvenUnitsMo = out.impliedContributionMargin > 0
        ? Math.ceil(monthlyFixedBurn / Number(out.impliedContributionMargin))
        : null;
    }

    if (leadDelta !== 0) {
      const newLt = Math.max(0, Number(out.circuitLeadTimeDays) + leadDelta);
      out.circuitLeadTimeDays = pyRound(newLt, 1);
    }

    if (!String(out.verdict).startsWith("OPEN_")) {
      const capCeiling = Math.max(0, _p4Fget(sg, "capitalCeiling", "capital_ceiling", 25000));
      const pbHorizon = Math.max(0, _p4Fget(sg, "paybackHorizonDays", "payback_horizon_days", 60));
      const isStalled = (
        Number(out.impliedContributionMargin) <= 0 ||
        Number(out.impliedGrossMarginPct) < 15.0 ||
        (capCeiling > 0 && Number(out.circuitTotalCapitalAtRisk) > capCeiling) ||
        (pbHorizon > 0 && Number(out.circuitLeadTimeDays) > pbHorizon) ||
        subVerdicts.includes("CASH_STALLED")
      );
      if (isStalled) {
        out.verdict = "CASH_STALLED";
      } else if (
        out.circuitDefects.spofFuses.length > 0 ||
        out.circuitDefects.highResistanceHops.length > 0 ||
        subVerdicts.includes("CLOSED_FRAGILE")
      ) {
        out.verdict = "CLOSED_FRAGILE";
      } else {
        out.verdict = "CLOSED_PROFITABLE";
      }
    }
    return out;
  }

  function simulateNodeShock(
    nodeType,
    nodeId,
    shockType = "offline",
    magnitude = 0,
    autoFailover = true,
    context = null
  ) {
    const cleanNodeType = String(nodeType || "").trim().toLowerCase();
    if (!["entity", "resource", "idea"].includes(cleanNodeType)) {
      throw new Error(`Unsupported nodeType '${nodeType}' (expected entity|resource|idea).`);
    }
    const cleanNodeId = String(nodeId || "").trim();
    if (!cleanNodeId) {
      throw new Error("nodeId must be a non-empty string.");
    }
    const cleanShockType = shockType === null || shockType === undefined
      ? "offline"
      : String(shockType).trim().toLowerCase();
    if (!["offline", "cost_spike", "latency_shock"].includes(cleanShockType)) {
      throw new Error(`Unsupported shockType '${shockType}' (expected offline|cost_spike|latency_shock).`);
    }

    let mag = 0;
    if (cleanShockType === "offline") {
      mag = 0;
    } else if (magnitude === null || magnitude === undefined) {
      mag = 0;
    } else if (!isFiniteNum(magnitude)) {
      throw new Error("magnitude must be a finite number.");
    } else {
      mag = Math.min(1000, Math.max(0, Number(magnitude)));
    }
    const magClean = pyRound(mag, 2);
    const useAutoFailover = Boolean(autoFailover);

    /** @type {Record<string, any>} */
    const ctx = context && typeof context === "object" ? context : {};
    const shared = _prepareCircuitSharedContext(ctx);
    const profile = shared.profile;
    const sg = shared.selfGraph;
    const candById = shared.candById;
    const entitiesById = shared.entitiesById;
    const resourcesById = shared.resourcesById;
    const eqById = shared.eqById;
    const sasByIdea = shared.sasByIdea;
    const flowsByIdea = shared.flowsByIdea;
    const nonKilledIds = shared.nonKilledIds;
    const parentsBySub = shared.parentsBySub;

    const nodeName = (ntype, nid) => {
      if (ntype === "entity") return String(entitiesById.get(nid)?.name || nid);
      if (ntype === "resource") return String(resourcesById.get(nid)?.name || nid);
      if (ntype === "idea") return String(candById.get(nid)?.name || candById.get(nid)?.title || nid);
      return nid;
    };

    const targetInfo = {
      nodeType: cleanNodeType,
      nodeId: cleanNodeId,
      nodeName: nodeName(cleanNodeType, cleanNodeId),
      nodeKey: `${cleanNodeType}:${cleanNodeId}`
    };

    const beforeEvalById = evaluateAllCircuits(ctx);

    const isActiveSa = (sa) => !["salvaged", "replaced"].includes(String(sa?.status || "").trim().toLowerCase());

    const eqRankedById = new Map();
    for (const [eid, ec] of eqById.entries()) {
      eqRankedById.set(eid, _normalizeEqMembersRanked(ec));
    }

    const eqPrimaryMember = (poolId) => {
      const mems = eqRankedById.get(poolId) || [];
      if (!mems.length) return null;
      const ordered = [...mems].sort((a, b) => {
        if (a.rankOrder !== b.rankOrder) return a.rankOrder - b.rankOrder;
        const tc = _cmpStr(a.memberType, b.memberType);
        return tc !== 0 ? tc : _cmpStr(a.memberId, b.memberId);
      });
      return [ordered[0].memberType, ordered[0].memberId];
    };

    const saTouchesTarget = (sa) => {
      if (!isActiveSa(sa)) return false;
      const atype = String(sa.assigneeType || sa.assignee_type || "entity").trim().toLowerCase();
      const aid = String(sa.assigneeId || sa.assignee_id || "").trim();
      if (atype === cleanNodeType && aid === cleanNodeId) return true;
      if (atype === "equivalence_class" && aid) {
        const mems = eqRankedById.get(aid) || [];
        const hasTarget = mems.some((mm) => mm.memberType === cleanNodeType && mm.memberId === cleanNodeId);
        if (hasTarget) {
          if (mems.length === 1) return true;
          if (!useAutoFailover) {
            const prim = eqPrimaryMember(aid);
            if (prim && prim[0] === cleanNodeType && prim[1] === cleanNodeId) return true;
          }
        }
      }
      return false;
    };

    const directHitIds = new Set();
    for (const iid of Array.from(nonKilledIds).sort(_cmpStr)) {
      if (cleanNodeType === "idea" && iid === cleanNodeId) {
        directHitIds.add(iid);
        continue;
      }
      const ideaSas = sasByIdea.get(iid) || [];
      if (ideaSas.some((sa) => saTouchesTarget(sa))) {
        directHitIds.add(iid);
        continue;
      }
      const explicitFlows = flowsByIdea.get(iid) || [];
      const activeSasOnly = ideaSas.filter((sa) => isActiveSa(sa));
      const checkFlows = explicitFlows.length
        ? explicitFlows
        : inferSequentialFallbackFlows(iid, activeSasOnly, entitiesById, resourcesById, candById);
      let flowHit = false;
      for (const cf of checkFlows) {
        const fnt = String(cf.fromNodeType || cf.from_node_type || "").trim().toLowerCase();
        const fni = String(cf.fromNodeId || cf.from_node_id || "").trim();
        const tnt = String(cf.toNodeType || cf.to_node_type || "").trim().toLowerCase();
        const tni = String(cf.toNodeId || cf.to_node_id || "").trim();
        if ((fnt === cleanNodeType && fni === cleanNodeId) || (tnt === cleanNodeType && tni === cleanNodeId)) {
          flowHit = true;
          break;
        }
      }
      if (flowHit) {
        directHitIds.add(iid);
        continue;
      }
      if (ideaSas.length === 0 && cleanNodeType === "entity") {
        const cand = candById.get(iid);
        for (const lk of Array.isArray(cand?.linkedEntities) ? cand.linkedEntities : []) {
          if (lk && typeof lk === "object" && String(lk.entityId || "").trim() === cleanNodeId) {
            directHitIds.add(iid);
            break;
          }
        }
      }
    }

    const hopDepthById = new Map();
    const bfsQ = Array.from(directHitIds).sort(_cmpStr);
    for (const iid of bfsQ) hopDepthById.set(iid, 0);
    let qIdx = 0;
    while (qIdx < bfsQ.length) {
      const cur = bfsQ[qIdx++];
      const curDepth = hopDepthById.get(cur);
      const parents = parentsBySub.get(cur) ? Array.from(parentsBySub.get(cur)).sort(_cmpStr) : [];
      for (const pid of parents) {
        if (nonKilledIds.has(pid) && !hopDepthById.has(pid)) {
          hopDepthById.set(pid, curDepth + 1);
          bfsQ.push(pid);
        }
      }
    }

    const affectedIdeaIds = Array.from(hopDepthById.keys()).sort(_cmpStr);
    const affectedIdeaSet = new Set(affectedIdeaIds);

    const affectedTopo = [];
    const visitedTopo = new Set();
    const visitTopo = (nid) => {
      if (visitedTopo.has(nid) || !affectedIdeaSet.has(nid)) return;
      visitedTopo.add(nid);
      const subs = [...(beforeEvalById[nid]?.subIdeaIds || [])].sort(_cmpStr);
      for (const sid of subs) {
        if (affectedIdeaSet.has(sid)) visitTopo(sid);
      }
      affectedTopo.push(nid);
    };
    for (const aid of affectedIdeaIds) visitTopo(aid);

    const baseIdeaEdges = [];
    for (const iid of Array.from(nonKilledIds).sort(_cmpStr)) {
      for (const sa of sasByIdea.get(iid) || []) {
        if (!isActiveSa(sa)) continue;
        const atype = String(sa.assigneeType || sa.assignee_type || "").trim().toLowerCase();
        const aid = String(sa.assigneeId || sa.assignee_id || "").trim();
        const eqId = String(sa.equivalenceClassId || sa.equivalence_class_id || "").trim();
        if (atype === "idea" && aid && aid !== iid) baseIdeaEdges.push([aid, iid]);
        const pEqs = [];
        if (atype === "equivalence_class" && aid) pEqs.push(aid);
        if (eqId) pEqs.push(eqId);
        for (const pEq of pEqs) {
          for (const mem of eqRankedById.get(pEq) || []) {
            if (mem.memberType === "idea" && mem.memberId !== iid) baseIdeaEdges.push([mem.memberId, iid]);
          }
        }
      }
      for (const cf of flowsByIdea.get(iid) || []) {
        const ft = String(cf.flowType || cf.flow_type || "material").trim().toLowerCase();
        const fnt = String(cf.fromNodeType || cf.from_node_type || "").trim().toLowerCase();
        const fni = String(cf.fromNodeId || cf.from_node_id || "").trim();
        const tnt = String(cf.toNodeType || cf.to_node_type || "").trim().toLowerCase();
        const tni = String(cf.toNodeId || cf.to_node_id || "").trim();
        if (fnt === "idea" && tnt === "idea" && fni && tni) baseIdeaEdges.push([fni, tni]);
        else if (fnt === "idea" && fni && fni !== iid && ft !== "revenue") baseIdeaEdges.push([fni, iid]);
      }
    }

    const nodeUnitCost = (ntype, nid) => {
      if (ntype === "entity") return Math.max(0, _p4Fget(entitiesById.get(nid), "minUnitPrice", "min_unit_price", 0));
      if (ntype === "resource") return Math.max(0, _p4Fget(resourcesById.get(nid), "unitCost", "unit_cost", 0));
      if (ntype === "idea") {
        const c = candById.get(nid);
        if (c) {
          const rawOuc = c.outputUnitCost !== undefined && c.outputUnitCost !== null ? c.outputUnitCost : c.output_unit_cost;
          if (isFiniteNum(rawOuc)) return Math.max(0, Number(rawOuc));
        }
        return Math.max(0, Number(beforeEvalById[nid]?.circuitVariableCost || 0));
      }
      return 0;
    };

    const nodeLeadDays = (ntype, nid) => {
      if (ntype === "entity") return Math.max(0, _p4Fget(entitiesById.get(nid), "leadTimeDays", "lead_time_days", 0));
      if (ntype === "idea") return Math.max(0, Number(beforeEvalById[nid]?.circuitLeadTimeDays || 0));
      return 0;
    };

    const nonSubUnitCost = (ntype, nid) => {
      if (ntype === "entity") return Math.max(0, _p4Fget(entitiesById.get(nid), "minUnitPrice", "min_unit_price", 0));
      if (ntype === "resource") {
        const res = resourcesById.get(nid);
        if (res) {
          const cat = canonicalizeResourceCategory(res.category, "component");
          if (CAPEX_RESOURCE_CATEGORIES.has(cat)) return 0;
          return Math.max(0, _p4Fget(res, "unitCost", "unit_cost", 0));
        }
      }
      return 0;
    };

    const qualifiedPeers = (poolId, ideaId) => {
      if (!poolId || !eqRankedById.has(poolId)) return [];
      const peers = [];
      for (const mem of eqRankedById.get(poolId)) {
        const mt = mem.memberType;
        const mid = mem.memberId;
        if (mt === cleanNodeType && mid === cleanNodeId) continue;
        if (mt === "entity") {
          if (!entitiesById.has(mid)) continue;
        } else if (mt === "resource") {
          if (!resourcesById.has(mid)) continue;
        } else if (mt === "idea") {
          if (!candById.has(mid) || !nonKilledIds.has(mid) || affectedIdeaSet.has(mid)) continue;
          if (wouldCreateIdeaCycle(baseIdeaEdges, [mid, ideaId])) continue;
        } else {
          continue;
        }
        peers.push({
          memberType: mt,
          memberId: mid,
          rankOrder: Math.trunc(mem.rankOrder),
          unitCost: nodeUnitCost(mt, mid),
          leadDays: nodeLeadDays(mt, mid)
        });
      }
      peers.sort((a, b) => {
        if (a.unitCost !== b.unitCost) return a.unitCost - b.unitCost;
        if (a.leadDays !== b.leadDays) return a.leadDays - b.leadDays;
        if (a.rankOrder !== b.rankOrder) return a.rankOrder - b.rankOrder;
        const tc = _cmpStr(a.memberType, b.memberType);
        return tc !== 0 ? tc : _cmpStr(a.memberId, b.memberId);
      });
      return peers;
    };

    const touchingSlots = [];
    const impactedPoolIds = new Set();
    const oldCost = nodeUnitCost(cleanNodeType, cleanNodeId);
    const oldLead = nodeLeadDays(cleanNodeType, cleanNodeId);

    for (const iid of affectedIdeaIds) {
      for (const sa of sasByIdea.get(iid) || []) {
        if (!saTouchesTarget(sa)) continue;
        const atype = String(sa.assigneeType || sa.assignee_type || "entity").trim().toLowerCase();
        const aid = String(sa.assigneeId || sa.assignee_id || "").trim();
        const eqId = String(sa.equivalenceClassId || sa.equivalence_class_id || "").trim();
        let poolId = eqId || (atype === "equivalence_class" ? aid : "");
        if (!poolId) {
          const matchingPools = Array.from(eqRankedById.keys())
            .filter((pid) => eqRankedById.get(pid).some((mm) => mm.memberType === cleanNodeType && mm.memberId === cleanNodeId))
            .sort(_cmpStr);
          for (const candPid of matchingPools) {
            if (qualifiedPeers(candPid, iid).length > 0) {
              poolId = candPid;
              break;
            }
          }
          if (!poolId && matchingPools.length > 0) poolId = matchingPools[0];
        }

        if (poolId) impactedPoolIds.add(poolId);

        const peers = qualifiedPeers(poolId, iid);
        let failoverAvail = false;
        let recType = null;
        let recId = null;
        let recName = null;
        let costDelta = 0;
        let leadDelta = 0;
        if (peers.length > 0) {
          const best = peers[0];
          failoverAvail = true;
          recType = best.memberType;
          recId = best.memberId;
          recName = nodeName(best.memberType, best.memberId);
          costDelta = pyRound(best.unitCost - oldCost, 2);
          leadDelta = pyRound(best.leadDays - oldLead, 1);
        }

        touchingSlots.push({
          assignmentId: String(sa.id || ""),
          ideaId: iid,
          stage: normalizeIdeaStage(sa.stage, "build"),
          poolId,
          oldAssigneeType: atype,
          oldAssigneeId: aid,
          failoverAvailable: failoverAvail,
          recommendedBackupType: recType,
          recommendedBackupId: recId,
          recommendedBackupName: recName,
          failoverCostDeltaUsd: costDelta,
          failoverLeadDaysDelta: leadDelta
        });
      }
    }

    touchingSlots.sort((a, b) => {
      const c1 = _cmpStr(a.ideaId, b.ideaId);
      if (c1 !== 0) return c1;
      const c2 = _cmpStr(a.stage, b.stage);
      return c2 !== 0 ? c2 : _cmpStr(a.assignmentId, b.assignmentId);
    });

    const rawCands = Array.isArray(ctx.candidates) ? ctx.candidates : (Array.isArray(ctx.opportunities) ? ctx.opportunities : (Array.isArray(ctx.ideas) ? ctx.ideas : []));
    const rawEnts = Array.isArray(ctx.entities) ? ctx.entities : [];
    const rawRess = Array.isArray(ctx.resources) ? ctx.resources : [];
    const rawEqs = Array.isArray(ctx.equivalenceClasses) ? ctx.equivalenceClasses : (Array.isArray(ctx.equivalence_classes) ? ctx.equivalence_classes : []);
    const rawSas = Array.isArray(ctx.stageAssignments) ? ctx.stageAssignments : (Array.isArray(ctx.stage_assignments) ? ctx.stage_assignments : []);
    const rawFlows = Array.isArray(ctx.circuitFlows) ? ctx.circuitFlows : (Array.isArray(ctx.circuit_flows) ? ctx.circuit_flows : []);

    const buildUnmitigatedEvals = () => {
      if (cleanShockType === "offline") {
        const directEqHitPools = new Set(
          touchingSlots.filter((s) => s.oldAssigneeType === "equivalence_class" && s.poolId).map((s) => s.poolId)
        );
        const simSas = [];
        for (const sa of rawSas) {
          if (!sa || typeof sa !== "object") continue;
          const saIid = String(sa.ideaId || sa.idea_id || "").trim();
          const atype = String(sa.assigneeType || sa.assignee_type || "entity").trim().toLowerCase();
          const aid = String(sa.assigneeId || sa.assignee_id || "").trim();
          if (cleanNodeType === "idea") {
            if (saIid === cleanNodeId) continue;
            simSas.push(sa);
          } else {
            if (atype === cleanNodeType && aid === cleanNodeId) continue;
            if (atype === "equivalence_class" && directEqHitPools.has(aid)) continue;
            simSas.push(sa);
          }
        }

        const simFlows = [];
        for (const cf of rawFlows) {
          if (!cf || typeof cf !== "object") continue;
          const cfIid = String(cf.ideaId || cf.idea_id || "").trim();
          const ft = String(cf.flowType || cf.flow_type || "material").trim().toLowerCase();
          const fnt = String(cf.fromNodeType || cf.from_node_type || "").trim().toLowerCase();
          const fni = String(cf.fromNodeId || cf.from_node_id || "").trim();
          const tnt = String(cf.toNodeType || cf.to_node_type || "").trim().toLowerCase();
          const tni = String(cf.toNodeId || cf.to_node_id || "").trim();
          if (cleanNodeType === "idea") {
            if (cfIid === cleanNodeId) continue;
            if (fnt === "idea" && fni === cleanNodeId && cfIid !== cleanNodeId && ft !== "revenue") {
              simFlows.push(cf);
              continue;
            }
            if ((fnt === "idea" && fni === cleanNodeId) || (tnt === "idea" && tni === cleanNodeId)) continue;
            simFlows.push(cf);
          } else {
            if ((fnt === cleanNodeType && fni === cleanNodeId) || (tnt === cleanNodeType && tni === cleanNodeId)) continue;
            simFlows.push(cf);
          }
        }

        const simEqs = [];
        for (const ec of rawEqs) {
          if (!ec || typeof ec !== "object") continue;
          const ecId = String(ec.id || "");
          if (directEqHitPools.has(ecId)) {
            simEqs.push({
              ...ec,
              members: [],
              memberEntityIds: [],
              memberResourceIds: [],
              memberIdeaIds: []
            });
          } else {
            const newMems = _normalizeEqMembersRanked(ec).filter(
              (mm) => !(mm.memberType === cleanNodeType && mm.memberId === cleanNodeId)
            );
            simEqs.push({
              ...ec,
              members: newMems,
              memberEntityIds: newMems.filter((mm) => mm.memberType === "entity").map((mm) => mm.memberId),
              memberResourceIds: newMems.filter((mm) => mm.memberType === "resource").map((mm) => mm.memberId),
              memberIdeaIds: newMems.filter((mm) => mm.memberType === "idea").map((mm) => mm.memberId)
            });
          }
        }

        const simCands = [];
        for (const c of rawCands) {
          if (!c || typeof c !== "object") continue;
          const cid = String(c.id || "");
          if (cleanNodeType === "idea" && cid === cleanNodeId) {
            simCands.push({ ...c, linkedEntities: [] });
          } else if (cleanNodeType === "entity" && nonKilledIds.has(cid)) {
            const filteredLks = (Array.isArray(c.linkedEntities) ? c.linkedEntities : []).filter(
              (lk) => !(lk && typeof lk === "object" && String(lk.entityId || "").trim() === cleanNodeId)
            );
            simCands.push({ ...c, linkedEntities: filteredLks });
          } else {
            simCands.push(c);
          }
        }

        const unmitCtx = {
          ...ctx,
          candidates: simCands,
          equivalenceClasses: simEqs,
          stageAssignments: simSas,
          circuitFlows: simFlows
        };
        const evals = evaluateAllCircuits(unmitCtx);
        if (cleanNodeType === "idea" && evals[cleanNodeId]) {
          evals[cleanNodeId] = { ...evals[cleanNodeId], verdict: "OPEN_NO_SUPPLY" };
        }
        return evals;
      }

      if (cleanShockType === "cost_spike") {
        const mult = 1 + mag / 100;
        const simEnts = rawEnts.map((e) => {
          if (e && typeof e === "object" && cleanNodeType === "entity" && String(e.id || "") === cleanNodeId) {
            const bp = Math.max(0, _p4Fget(e, "minUnitPrice", "min_unit_price", 0));
            const np = bp > 0 ? pyRound(bp * mult, 2) : pyRound(mag, 2);
            return { ...e, minUnitPrice: np, min_unit_price: np };
          }
          return e;
        });

        const simRess = rawRess.map((r) => {
          if (r && typeof r === "object" && cleanNodeType === "resource" && String(r.id || "") === cleanNodeId) {
            const buc = Math.max(0, _p4Fget(r, "unitCost", "unit_cost", 0));
            const nuc = buc > 0 ? pyRound(buc * mult, 2) : pyRound(mag, 2);
            return { ...r, unitCost: nuc, unit_cost: nuc };
          }
          return r;
        });

        const simCandsCs = rawCands.map((c) => {
          if (c && typeof c === "object" && cleanNodeType === "idea" && String(c.id || "") === cleanNodeId) {
            const rawOuc = c.outputUnitCost !== undefined && c.outputUnitCost !== null ? c.outputUnitCost : c.output_unit_cost;
            if (isFiniteNum(rawOuc)) {
              const bouc = Math.max(0, Number(rawOuc));
              const nouc = bouc > 0 ? pyRound(bouc * mult, 2) : pyRound(mag, 2);
              return { ...c, outputUnitCost: nouc, output_unit_cost: nouc };
            }
          }
          return c;
        });

        const simSasCs = rawSas.filter((sa) => sa && typeof sa === "object").map((sa) => {
          const atype = String(sa.assigneeType || sa.assignee_type || "entity").trim().toLowerCase();
          const aid = String(sa.assigneeId || sa.assignee_id || "").trim();
          if (atype === cleanNodeType && aid === cleanNodeId && mag > 0) {
            const ce = Math.max(0, _p4Fget(sa, "costEstimate", "cost_estimate", 0));
            if (ce > 0) {
              const nce = pyRound(ce * mult, 2);
              return { ...sa, costEstimate: nce, cost_estimate: nce };
            }
          }
          return sa;
        });

        const simFlowsCs = rawFlows.filter((cf) => cf && typeof cf === "object").map((cf) => {
          const ft = String(cf.flowType || cf.flow_type || "material").trim().toLowerCase();
          const fnt = String(cf.fromNodeType || cf.from_node_type || "").trim().toLowerCase();
          const fni = String(cf.fromNodeId || cf.from_node_id || "").trim();
          const tnt = String(cf.toNodeType || cf.to_node_type || "").trim().toLowerCase();
          const tni = String(cf.toNodeId || cf.to_node_id || "").trim();
          const touches = (fnt === cleanNodeType && fni === cleanNodeId) || (tnt === cleanNodeType && tni === cleanNodeId);
          if (touches && ft !== "revenue" && mag > 0) {
            const uv = Math.max(0, _p4Fget(cf, "unitValueUsd", "unit_value_usd", 0));
            if (uv > 0) {
              const nuv = pyRound(uv * mult, 2);
              return { ...cf, unitValueUsd: nuv, unit_value_usd: nuv };
            }
          }
          return cf;
        });

        const unmitCtx = {
          ...ctx,
          candidates: simCandsCs,
          entities: simEnts,
          resources: simRess,
          stageAssignments: simSasCs,
          circuitFlows: simFlowsCs
        };
        const evals = evaluateAllCircuits(unmitCtx);
        if (mag > 0) {
          const simShared = _prepareCircuitSharedContext(unmitCtx);
          for (const iid of affectedTopo) {
            const cand = candById.get(iid);
            if (!cand || !evals[iid]) continue;
            const explicitFlows = flowsByIdea.get(iid) || [];
            const hasPricedFlow = explicitFlows.some((cf) => {
              const ft = String(cf.flowType || cf.flow_type || "material").trim().toLowerCase();
              if (!SUPPLY_FLOW_TYPES.has(ft) && ft !== "capital") return false;
              if (_p4Fget(cf, "unitValueUsd", "unit_value_usd", 0) <= 0) return false;
              const fnt = String(cf.fromNodeType || cf.from_node_type || "").trim().toLowerCase();
              const fni = String(cf.fromNodeId || cf.from_node_id || "").trim();
              const tnt = String(cf.toNodeType || cf.to_node_type || "").trim().toLowerCase();
              const tni = String(cf.toNodeId || cf.to_node_id || "").trim();
              return (fnt === cleanNodeType && fni === cleanNodeId) || (tnt === cleanNodeType && tni === cleanNodeId);
            });

            let bomDelta = 0;
            let capexDelta = 0;
            if (!hasPricedFlow) {
              const touchingSasIid = (sasByIdea.get(iid) || []).filter((sa) => saTouchesTarget(sa));
              if (cleanNodeType === "idea" && iid === cleanNodeId) {
                const bVar = Math.max(0, Number(beforeEvalById[iid].circuitVariableCost || 0));
                bomDelta += bVar > 0 ? pyRound(bVar * (mag / 100), 2) : pyRound(mag, 2);
              } else if (cleanNodeType === "idea" && iid !== cleanNodeId) {
                const subC = candById.get(cleanNodeId) || {};
                const rawOuc = subC.outputUnitCost !== undefined && subC.outputUnitCost !== null ? subC.outputUnitCost : subC.output_unit_cost;
                if (!isFiniteNum(rawOuc) && evals[cleanNodeId] && beforeEvalById[cleanNodeId]) {
                  const subVarDiff = Math.max(
                    0,
                    Number(evals[cleanNodeId].circuitVariableCost) - Number(beforeEvalById[cleanNodeId].circuitVariableCost)
                  );
                  if (Number(evals[iid].circuitDirectBom) === Number(beforeEvalById[iid].circuitDirectBom)) {
                    bomDelta += subVarDiff;
                  }
                }
              } else if (touchingSasIid.length > 0) {
                for (const sa of touchingSasIid) {
                  const st = normalizeIdeaStage(sa.stage, "build");
                  const resObj = cleanNodeType === "resource" ? resourcesById.get(cleanNodeId) : null;
                  const rcat = resObj ? canonicalizeResourceCategory(resObj.category, "component") : "component";
                  const isCapexSlot = st === "prototype" || st === "finance" || (cleanNodeType === "resource" && CAPEX_RESOURCE_CATEGORIES.has(rcat));
                  const saEst = Math.max(0, _p4Fget(sa, "costEstimate", "cost_estimate", 0));
                  if (isCapexSlot) {
                    const alreadyCapexInc = Number(evals[iid].circuitCapex) - Number(beforeEvalById[iid].circuitCapex);
                    if (alreadyCapexInc <= 0) {
                      const baseC = saEst > 0 ? saEst : nodeUnitCost(cleanNodeType, cleanNodeId);
                      capexDelta += baseC > 0 ? pyRound(baseC * (mag / 100), 2) : pyRound(mag, 2);
                    }
                  } else {
                    const nodeUc = nonSubUnitCost(cleanNodeType, cleanNodeId);
                    const baseU = nodeUc > 0 ? nodeUc : saEst;
                    bomDelta += baseU > 0 ? pyRound(baseU * (mag / 100), 2) : pyRound(mag, 2);
                  }
                }
              } else if (cleanNodeType === "entity" && (sasByIdea.get(iid) || []).length === 0) {
                const baseU = nonSubUnitCost("entity", cleanNodeId);
                bomDelta += baseU > 0 ? pyRound(baseU * (mag / 100), 2) : pyRound(mag, 2);
              }
            }

            if (!directHitIds.has(iid)) {
              for (const sid of evals[iid].subIdeaIds || []) {
                if (affectedIdeaSet.has(sid) && evals[sid] && beforeEvalById[sid]) {
                  const subC = candById.get(sid) || {};
                  const rawOuc = subC.outputUnitCost !== undefined && subC.outputUnitCost !== null ? subC.outputUnitCost : subC.output_unit_cost;
                  const hasSubPricedFlow = explicitFlows.some((cf) =>
                    String(cf.fromNodeType || cf.from_node_type || "").trim().toLowerCase() === "idea" &&
                    String(cf.fromNodeId || cf.from_node_id || "").trim() === sid &&
                    _p4Fget(cf, "unitValueUsd", "unit_value_usd", 0) > 0
                  );
                  if (!isFiniteNum(rawOuc) && !hasSubPricedFlow) {
                    const subVarDiff = Math.max(
                      0,
                      Number(evals[sid].circuitVariableCost) - Number(beforeEvalById[sid].circuitVariableCost)
                    );
                    if (Number(evals[iid].circuitDirectBom) === Number(beforeEvalById[iid].circuitDirectBom)) {
                      bomDelta += subVarDiff;
                    }
                  }
                  const subCapDiff = Math.max(0, Number(evals[sid].circuitCapex) - Number(beforeEvalById[sid].circuitCapex));
                  if (subCapDiff > 0 && Number(evals[iid].circuitCapex) === Number(beforeEvalById[iid].circuitCapex)) {
                    const pCnt = Math.max(1, (simShared.parentsBySub.get(sid)?.size) || 0);
                    capexDelta += subCapDiff / pCnt;
                  }
                }
              }
            }

            if (bomDelta !== 0 || capexDelta !== 0) {
              const subVs = (evals[iid].subIdeaIds || []).filter((sid) => Boolean(evals[sid])).map((sid) => evals[sid].verdict);
              evals[iid] = _recomputeShockIdeaEval(evals[iid], cand, sg, profile, subVs, { capexDelta, bomDelta });
            }
          }
        }
        return evals;
      }

      // latency_shock
      const simEntsLs = rawEnts.map((e) => {
        if (e && typeof e === "object" && cleanNodeType === "entity" && String(e.id || "") === cleanNodeId) {
          const blt = Math.max(0, _p4Fget(e, "leadTimeDays", "lead_time_days", 0));
          const nlt = pyRound(blt + mag, 1);
          return { ...e, leadTimeDays: nlt, lead_time_days: nlt };
        }
        return e;
      });

      const simFlowsLs = rawFlows.filter((cf) => cf && typeof cf === "object").map((cf) => {
        const ft = String(cf.flowType || cf.flow_type || "material").trim().toLowerCase();
        const fnt = String(cf.fromNodeType || cf.from_node_type || "").trim().toLowerCase();
        const fni = String(cf.fromNodeId || cf.from_node_id || "").trim();
        const tnt = String(cf.toNodeType || cf.to_node_type || "").trim().toLowerCase();
        const tni = String(cf.toNodeId || cf.to_node_id || "").trim();
        const touches = (fnt === cleanNodeType && fni === cleanNodeId) || (tnt === cleanNodeType && tni === cleanNodeId);
        if (touches && ft !== "revenue" && mag > 0) {
          const lat = Math.max(0, _p4Fget(cf, "latencyDays", "latency_days", 0));
          const nlat = pyRound(lat + mag, 1);
          return { ...cf, latencyDays: nlat, latency_days: nlat };
        }
        return cf;
      });

      const unmitCtx = {
        ...ctx,
        entities: simEntsLs,
        circuitFlows: simFlowsLs
      };
      const evals = evaluateAllCircuits(unmitCtx);
      if (mag > 0) {
        for (const iid of affectedTopo) {
          const cand = candById.get(iid);
          if (!cand || !evals[iid]) continue;
          const explicitFlows = flowsByIdea.get(iid) || [];
          const hasTouchingFlow = explicitFlows.some((cf) => {
            const ft = String(cf.flowType || cf.flow_type || "material").trim().toLowerCase();
            if (ft === "revenue") return false;
            const fnt = String(cf.fromNodeType || cf.from_node_type || "").trim().toLowerCase();
            const fni = String(cf.fromNodeId || cf.from_node_id || "").trim();
            const tnt = String(cf.toNodeType || cf.to_node_type || "").trim().toLowerCase();
            const tni = String(cf.toNodeId || cf.to_node_id || "").trim();
            return (fnt === cleanNodeType && fni === cleanNodeId) || (tnt === cleanNodeType && tni === cleanNodeId);
          });
          let leadDelta = 0;
          if (cleanNodeType === "resource" && !hasTouchingFlow && (sasByIdea.get(iid) || []).some((sa) => saTouchesTarget(sa))) {
            leadDelta = mag;
          } else if (cleanNodeType === "idea" && iid === cleanNodeId) {
            leadDelta = mag;
          } else {
            for (const sid of evals[iid].subIdeaIds || []) {
              if (affectedIdeaSet.has(sid) && evals[sid] && beforeEvalById[sid]) {
                const subLtInc = Math.max(0, Number(evals[sid].circuitLeadTimeDays) - Number(beforeEvalById[sid].circuitLeadTimeDays));
                const alreadyInc = Math.max(0, Number(evals[iid].circuitLeadTimeDays) - Number(beforeEvalById[iid].circuitLeadTimeDays));
                if (subLtInc > alreadyInc) leadDelta = Math.max(leadDelta, subLtInc - alreadyInc);
              }
            }
          }
          if (leadDelta > 0) {
            const subVs = (evals[iid].subIdeaIds || []).filter((sid) => Boolean(evals[sid])).map((sid) => evals[sid].verdict);
            evals[iid] = _recomputeShockIdeaEval(evals[iid], cand, sg, profile, subVs, { leadDelta });
          }
        }
      }
      return evals;
    };

    const unmitigatedEvalById = buildUnmitigatedEvals();

    const failoverPlan = [];
    if (useAutoFailover) {
      for (const slot of touchingSlots) {
        if (slot.failoverAvailable && slot.recommendedBackupId) {
          failoverPlan.push({
            assignmentId: slot.assignmentId,
            ideaId: slot.ideaId,
            stage: slot.stage,
            poolId: slot.poolId,
            oldAssigneeType: slot.oldAssigneeType,
            oldAssigneeId: slot.oldAssigneeId,
            newAssigneeType: slot.recommendedBackupType,
            newAssigneeId: slot.recommendedBackupId,
            newAssigneeName: slot.recommendedBackupName,
            failoverCostDeltaUsd: slot.failoverCostDeltaUsd,
            failoverLeadDaysDelta: slot.failoverLeadDaysDelta
          });
        }
      }
    }

    let mitigatedEvalById;
    if (!useAutoFailover || failoverPlan.length === 0) {
      mitigatedEvalById = unmitigatedEvalById;
    } else {
      const planBySaId = new Map(failoverPlan.filter((fp) => fp.assignmentId).map((fp) => [fp.assignmentId, fp]));
      const swappedIdeaIds = new Set(failoverPlan.filter((fp) => fp.ideaId).map((fp) => fp.ideaId));
      const hasUnswappedSlotForTarget = touchingSlots.some((s) => !s.failoverAvailable);

      const mitSas = [];
      for (const sa of rawSas) {
        if (!sa || typeof sa !== "object") continue;
        const saId = String(sa.id || "");
        if (planBySaId.has(saId)) {
          const fp = planBySaId.get(saId);
          mitSas.push({ ...sa, assigneeType: fp.newAssigneeType, assigneeId: fp.newAssigneeId });
        } else {
          const saIid = String(sa.ideaId || sa.idea_id || "").trim();
          const atype = String(sa.assigneeType || sa.assignee_type || "entity").trim().toLowerCase();
          const aid = String(sa.assigneeId || sa.assignee_id || "").trim();
          if (cleanShockType === "offline") {
            if (cleanNodeType === "idea" && saIid === cleanNodeId) continue;
            if (cleanNodeType !== "idea" && atype === cleanNodeType && aid === cleanNodeId) continue;
          }
          mitSas.push(sa);
        }
      }

      const swapByIdeaOld = new Map();
      for (const fp of failoverPlan) {
        swapByIdeaOld.set(`${fp.ideaId}||${fp.oldAssigneeType}||${fp.oldAssigneeId}`, [fp.newAssigneeType, fp.newAssigneeId]);
      }

      const mitFlows = [];
      for (const cf of rawFlows) {
        if (!cf || typeof cf !== "object") continue;
        const cfIid = String(cf.ideaId || cf.idea_id || "").trim();
        const ft = String(cf.flowType || cf.flow_type || "material").trim().toLowerCase();
        const fnt = String(cf.fromNodeType || cf.from_node_type || "").trim().toLowerCase();
        const fni = String(cf.fromNodeId || cf.from_node_id || "").trim();
        const tnt = String(cf.toNodeType || cf.to_node_type || "").trim().toLowerCase();
        const tni = String(cf.toNodeId || cf.to_node_id || "").trim();
        if (swappedIdeaIds.has(cfIid)) {
          const [nfnt, nfni] = swapByIdeaOld.get(`${cfIid}||${fnt}||${fni}`) || [fnt, fni];
          const [ntnt, ntni] = swapByIdeaOld.get(`${cfIid}||${tnt}||${tni}`) || [tnt, tni];
          if (nfnt === ntnt && nfni === ntni) continue;
          if (
            cleanShockType === "offline" &&
            ((nfnt === cleanNodeType && nfni === cleanNodeId) || (ntnt === cleanNodeType && ntni === cleanNodeId))
          ) {
            if (!(cleanNodeType === "idea" && fnt === "idea" && fni === cleanNodeId && cfIid !== cleanNodeId && ft !== "revenue")) {
              continue;
            }
          }
          mitFlows.push({ ...cf, fromNodeType: nfnt, fromNodeId: nfni, toNodeType: ntnt, toNodeId: ntni });
        } else {
          if (cleanShockType === "offline") {
            if (cleanNodeType === "idea" && cfIid === cleanNodeId) continue;
            if (
              ((fnt === cleanNodeType && fni === cleanNodeId) || (tnt === cleanNodeType && tni === cleanNodeId)) &&
              !(cleanNodeType === "idea" && fnt === "idea" && fni === cleanNodeId && cfIid !== cleanNodeId && ft !== "revenue")
            ) {
              continue;
            }
          }
          mitFlows.push(cf);
        }
      }

      let mitCands = rawCands;
      if (cleanShockType === "offline") {
        mitCands = [];
        for (const c of rawCands) {
          if (!c || typeof c !== "object") continue;
          const cid = String(c.id || "");
          if (cleanNodeType === "idea" && cid === cleanNodeId) {
            mitCands.push({ ...c, linkedEntities: [] });
          } else if (cleanNodeType === "entity" && nonKilledIds.has(cid) && !swappedIdeaIds.has(cid)) {
            const filteredLks = (Array.isArray(c.linkedEntities) ? c.linkedEntities : []).filter(
              (lk) => !(lk && typeof lk === "object" && String(lk.entityId || "").trim() === cleanNodeId)
            );
            mitCands.push({ ...c, linkedEntities: filteredLks });
          } else {
            mitCands.push(c);
          }
        }
      }

      const mitCtx = {
        ...ctx,
        candidates: mitCands,
        stageAssignments: mitSas,
        circuitFlows: mitFlows
      };
      mitigatedEvalById = evaluateAllCircuits(mitCtx);
      if (cleanShockType === "offline" && cleanNodeType === "idea" && mitigatedEvalById[cleanNodeId]) {
        mitigatedEvalById[cleanNodeId] = { ...mitigatedEvalById[cleanNodeId], verdict: "OPEN_NO_SUPPLY" };
      }

      for (const iid of Array.from(swappedIdeaIds).sort(_cmpStr)) {
        const cand = candById.get(iid);
        if (!cand || !mitigatedEvalById[iid]) continue;
        const explicitFlows = flowsByIdea.get(iid) || [];
        const ideaFps = failoverPlan.filter((fp) => fp.ideaId === iid);
        let swapUnitDelta = 0;
        for (const fp of ideaFps) {
          const hasExplicitPricedFlow = explicitFlows.some((cf) => {
            if (_p4Fget(cf, "unitValueUsd", "unit_value_usd", 0) <= 0) return false;
            const ft = String(cf.flowType || cf.flow_type || "").trim().toLowerCase();
            if (!SUPPLY_FLOW_TYPES.has(ft)) return false;
            const fnt = String(cf.fromNodeType || cf.from_node_type || "").trim().toLowerCase();
            const fni = String(cf.fromNodeId || cf.from_node_id || "").trim();
            const tnt = String(cf.toNodeType || cf.to_node_type || "").trim().toLowerCase();
            const tni = String(cf.toNodeId || cf.to_node_id || "").trim();
            return (
              (fnt === fp.oldAssigneeType && fni === fp.oldAssigneeId) ||
              (tnt === fp.oldAssigneeType && tni === fp.oldAssigneeId)
            );
          });
          if (!hasExplicitPricedFlow) {
            swapUnitDelta += nonSubUnitCost(fp.newAssigneeType, fp.newAssigneeId) - nonSubUnitCost(fp.oldAssigneeType, fp.oldAssigneeId);
          }
        }
        if (swapUnitDelta !== 0) {
          const subVs = (mitigatedEvalById[iid].subIdeaIds || [])
            .filter((sid) => Boolean(mitigatedEvalById[sid]))
            .map((sid) => mitigatedEvalById[sid].verdict);
          mitigatedEvalById[iid] = _recomputeShockIdeaEval(mitigatedEvalById[iid], cand, sg, profile, subVs, { bomDelta: swapUnitDelta });
        }
      }

      if (hasUnswappedSlotForTarget && (cleanShockType === "cost_spike" || cleanShockType === "latency_shock")) {
        for (const iid of affectedTopo) {
          if (!swappedIdeaIds.has(iid) && unmitigatedEvalById[iid]) {
            mitigatedEvalById[iid] = JSON.parse(JSON.stringify(unmitigatedEvalById[iid]));
          }
        }
      }
    }

    const upstreamSubsById = new Map();
    for (const iid of affectedIdeaIds) {
      const ups = new Set();
      const stackU = [...(beforeEvalById[iid]?.subIdeaIds || [])];
      while (stackU.length > 0) {
        const sid = stackU.pop();
        if (!ups.has(sid)) {
          ups.add(sid);
          for (const nxtSid of beforeEvalById[sid]?.subIdeaIds || []) {
            if (!ups.has(nxtSid)) stackU.push(nxtSid);
          }
        }
      }
      upstreamSubsById.set(iid, ups);
    }

    const failoverIdeaIds = new Set(failoverPlan.map((fp) => fp.ideaId));
    const isBroken = (v) => v === "OPEN_NO_SUPPLY" || v === "OPEN_NO_DEMAND" || v === "CASH_STALLED";
    const revAtRisk = (evAfter, evBefore, failoverUsed, monthlyGrossRev, monthlyUnits) => {
      const va = String(evAfter?.verdict || "");
      const vb = String(evBefore?.verdict || "");
      if (failoverUsed && va === vb && isBroken(va)) return 0;
      if (isBroken(va)) return monthlyGrossRev;
      if (va === "CLOSED_FRAGILE" && (vb === "CLOSED_PROFITABLE" || vb === "INTERNAL_DEMAND_SATISFIED")) return 0.25 * monthlyGrossRev;
      if (cleanShockType === "cost_spike") {
        return Math.max(0, (Number(evAfter.circuitVariableCost) - Number(evBefore.circuitVariableCost)) * monthlyUnits);
      }
      return 0;
    };

    const affectedIdeasOut = [];
    let totalUnmitRev = 0;
    let totalMitRev = 0;
    let totalMarginDelta = 0;
    let trippedCount = 0;
    let degradedCount = 0;

    for (const iid of affectedIdeaIds) {
      const cand = candById.get(iid) || {};
      const econ = (cand.econ && typeof cand.econ === "object") ? cand.econ : {};
      const monthlyUnits = Math.max(0, Number(econ.targetMonthlyUnits || 0));
      const sellPrice = Math.max(0, Number(econ.sellPrice || 0));
      const monthlyGrossRev = monthlyUnits * sellPrice;

      const evBefore = beforeEvalById[iid];
      const evUnmit = unmitigatedEvalById[iid];
      const evMit = mitigatedEvalById[iid];
      const evActive = useAutoFailover ? evMit : evUnmit;

      const beforeV = String(evBefore.verdict);
      const unmitV = String(evUnmit.verdict);
      const mitV = String(evMit.verdict);
      const afterV = useAutoFailover ? mitV : unmitV;

      let upHit = false;
      for (const sid of upstreamSubsById.get(iid) || []) {
        if (failoverIdeaIds.has(sid)) {
          upHit = true;
          break;
        }
      }
      const failoverUsed = Boolean(useAutoFailover && (failoverIdeaIds.has(iid) || upHit));

      const unmitRar = revAtRisk(evUnmit, evBefore, false, monthlyGrossRev, monthlyUnits);
      const mitRar = revAtRisk(evMit, evBefore, failoverUsed, monthlyGrossRev, monthlyUnits);
      const rawMarginDelta = (Number(evActive.impliedContributionMargin) - Number(evBefore.impliedContributionMargin)) * monthlyUnits;

      let mitStatus;
      if (isBroken(afterV) && (!failoverUsed || afterV !== beforeV)) {
        mitStatus = "tripped";
        trippedCount += 1;
      } else if ((afterV === "CLOSED_FRAGILE" && beforeV === "CLOSED_PROFITABLE") || rawMarginDelta < 0) {
        mitStatus = "degraded";
        if (afterV === "CLOSED_FRAGILE" && beforeV === "CLOSED_PROFITABLE") degradedCount += 1;
      } else if (failoverUsed) {
        mitStatus = "mitigated";
      } else {
        mitStatus = "unaffected";
      }

      const ideaMarginDelta = mitStatus === "tripped"
        ? -Math.max(0, Number(evBefore.impliedContributionMargin) * monthlyUnits)
        : rawMarginDelta;

      totalUnmitRev += unmitRar;
      totalMitRev += mitRar;
      totalMarginDelta += ideaMarginDelta;

      affectedIdeasOut.push({
        ideaId: iid,
        ideaTitle: String(cand.name || cand.title || iid),
        isDirectHit: directHitIds.has(iid),
        hopDepth: Math.trunc(hopDepthById.get(iid)),
        beforeVerdict: beforeV,
        afterVerdict: afterV,
        afterUnmitigatedVerdict: unmitV,
        afterMitigatedVerdict: mitV,
        mitigationStatus: mitStatus,
        unmitigatedRevenueAtRiskUsd: pyRound(unmitRar, 2),
        mitigatedRevenueAtRiskUsd: pyRound(mitRar, 2),
        monthlyMarginDeltaUsd: pyRound(ideaMarginDelta, 2)
      });
    }

    const evalByIid = new Map(affectedIdeasOut.map((r) => [r.ideaId, r]));
    const affectedSlotsOut = touchingSlots.map((slot) => {
      const ir = evalByIid.get(slot.ideaId);
      return {
        assignmentId: slot.assignmentId,
        ideaId: slot.ideaId,
        stage: slot.stage,
        poolId: slot.poolId,
        beforeVerdict: ir ? ir.beforeVerdict : String(beforeEvalById[slot.ideaId]?.verdict || ""),
        afterVerdict: ir ? ir.afterVerdict : String(unmitigatedEvalById[slot.ideaId]?.verdict || ""),
        failoverAvailable: slot.failoverAvailable,
        recommendedBackupType: slot.recommendedBackupType,
        recommendedBackupId: slot.recommendedBackupId,
        recommendedBackupName: slot.recommendedBackupName,
        failoverCostDeltaUsd: slot.failoverCostDeltaUsd,
        failoverLeadDaysDelta: slot.failoverLeadDaysDelta
      };
    });

    const unmitTotalClean = pyRound(totalUnmitRev, 2);
    const mitTotalClean = pyRound(totalMitRev, 2);
    const activeRevAtRisk = useAutoFailover ? mitTotalClean : unmitTotalClean;
    const marginDeltaClean = pyRound(totalMarginDelta, 2);

    let totalActivePortfolioRev = 0;
    for (const cid of nonKilledIds) {
      const ce = (candById.get(cid)?.econ && typeof candById.get(cid).econ === "object") ? candById.get(cid).econ : {};
      totalActivePortfolioRev += Math.max(0, Number(ce.sellPrice || 0)) * Math.max(0, Number(ce.targetMonthlyUnits || 0));
    }
    const activeCount = Math.max(1, nonKilledIds.size);
    const revShare = activeRevAtRisk > 0 ? Math.min(1, activeRevAtRisk / Math.max(1, totalActivePortfolioRev)) : 0;
    const ideaShare = Math.min(1, affectedIdeaIds.length / activeCount);
    const trippedShare = Math.min(1, trippedCount / activeCount);
    const degradedShare = Math.min(1, degradedCount / activeCount);
    const blastRadiusScore = pyRound(
      Math.min(100, Math.max(0, (0.45 * revShare + 0.30 * trippedShare + 0.15 * ideaShare + 0.10 * degradedShare) * 100)),
      1
    );

    const affectedNodeKeySet = new Set([targetInfo.nodeKey]);
    for (const iid of affectedIdeaIds) affectedNodeKeySet.add(`idea:${iid}`);
    for (const pid of impactedPoolIds) {
      if (pid) affectedNodeKeySet.add(`equivalence_class:${pid}`);
    }
    const affectedNodeKeys = Array.from(affectedNodeKeySet).sort(_cmpStr);

    return {
      ok: true,
      target: targetInfo,
      shockType: cleanShockType,
      magnitude: magClean,
      autoFailover: useAutoFailover,
      blastRadiusScore,
      affectedIdeaIds,
      affectedNodeKeys,
      monthlyRevenueAtRiskUsd: activeRevAtRisk,
      unmitigatedMonthlyRevenueAtRiskUsd: unmitTotalClean,
      mitigatedMonthlyRevenueAtRiskUsd: mitTotalClean,
      monthlyMarginDeltaUsd: marginDeltaClean,
      affectedIdeas: affectedIdeasOut,
      affectedSlots: affectedSlotsOut,
      failoverPlan
    };
  }

  function computePortfolioSequencePlan(context = null, options = null, meta = null) {
    /** @type {Record<string, any>} */
    const ctx = context && typeof context === "object" ? context : {};
    /** @type {Record<string, any>} */
    const opts = options && typeof options === "object" ? options : {};
    const m = (meta && typeof meta === "object") ? meta : ((ctx.meta && typeof ctx.meta === "object") ? ctx.meta : loadedMeta);
    const ctxWithMeta = (ctx.meta && typeof ctx.meta === "object") ? ctx : { ...ctx, meta: m };

    const rawHorizon = opts.horizonMonths !== undefined && opts.horizonMonths !== null ? opts.horizonMonths : opts.horizon_months;
    const horizonMonths = Math.max(1, Math.min(36, Math.trunc(_p4Num(rawHorizon, 12))));
    const rawConc = opts.maxConcurrentIdeas !== undefined && opts.maxConcurrentIdeas !== null ? opts.maxConcurrentIdeas : opts.max_concurrent_ideas;
    const maxConcurrent = Math.max(1, Math.min(10, Math.trunc(_p4Num(rawConc, 2))));
    const rawReinvest = opts.reinvestSurplus !== undefined && opts.reinvestSurplus !== null ? opts.reinvestSurplus : opts.reinvest_surplus;
    const reinvestSurplus = (rawReinvest === undefined || rawReinvest === null) ? true : Boolean(rawReinvest);

    const rawInc = opts.includeIdeaIds !== undefined && opts.includeIdeaIds !== null ? opts.includeIdeaIds : opts.include_idea_ids;
    let includeSet = null;
    if (Array.isArray(rawInc) && rawInc.length > 0) {
      const cleanedInc = new Set(rawInc.map((x) => String(x || "").trim()).filter(Boolean));
      if (cleanedInc.size > 0) includeSet = cleanedInc;
    }

    const shared = _prepareCircuitSharedContext(ctxWithMeta);
    const sg = shared.selfGraph;
    const profile = shared.profile;
    const candById = shared.candById;
    const resourcesById = shared.resourcesById;
    const sasByIdea = shared.sasByIdea;
    const nonKilledIds = shared.nonKilledIds;

    const capitalCeiling = Math.max(0, _p4Fget(sg, "capitalCeiling", "capital_ceiling", 25000));
    const weeklyHoursAvail = Math.max(1, _p4Fget(sg, "weeklyHoursAvailable", "weekly_hours_available", 20));

    const evalById = evaluateAllCircuits(ctxWithMeta);

    const allPrereqs = new Map();
    const adjSubToParent = new Map();
    for (const iid of Array.from(nonKilledIds).sort(_cmpStr)) {
      const subs = new Set((evalById[iid]?.subIdeaIds || []).filter((sid) => nonKilledIds.has(sid)));
      allPrereqs.set(iid, subs);
      for (const sid of subs) {
        if (!adjSubToParent.has(sid)) adjSubToParent.set(sid, new Set());
        adjSubToParent.get(sid).add(iid);
      }
    }

    const cycleBlockedSet = new Set();
    for (const start of Array.from(nonKilledIds).sort(_cmpStr)) {
      const seenC = new Set();
      const qC = adjSubToParent.get(start) ? Array.from(adjSubToParent.get(start)).sort(_cmpStr) : [];
      for (const x of qC) seenC.add(x);
      let qi = 0;
      while (qi < qC.length) {
        const cur = qC[qi++];
        if (cur === start) {
          cycleBlockedSet.add(start);
          break;
        }
        const nxts = adjSubToParent.get(cur) ? Array.from(adjSubToParent.get(cur)).sort(_cmpStr) : [];
        for (const nxt of nxts) {
          if (!seenC.has(nxt)) {
            seenC.add(nxt);
            qC.push(nxt);
          }
        }
      }
    }

    const propQ = Array.from(cycleBlockedSet).sort(_cmpStr);
    let pi = 0;
    while (pi < propQ.length) {
      const cur = propQ[pi++];
      const pids = adjSubToParent.get(cur) ? Array.from(adjSubToParent.get(cur)).sort(_cmpStr) : [];
      for (const pid of pids) {
        if (!cycleBlockedSet.has(pid)) {
          cycleBlockedSet.add(pid);
          propQ.push(pid);
        }
      }
    }

    const poolIds = Array.from(nonKilledIds).filter((iid) => includeSet === null || includeSet.has(iid)).sort(_cmpStr);
    const poolSet = new Set(poolIds);

    const staticExcluded = new Map();
    for (const iid of poolIds) {
      const ev = evalById[iid];
      if (cycleBlockedSet.has(iid)) {
        staticExcluded.set(iid, ["cycle_blocked", "Idea participates in or depends on a circular sub-idea dependency."]);
        continue;
      }
      let extBlocked = null;
      for (const sid of Array.from(allPrereqs.get(iid) || []).sort(_cmpStr)) {
        if (!poolSet.has(sid)) {
          const sev = evalById[sid];
          if (cycleBlockedSet.has(sid)) {
            extBlocked = ["cycle_blocked", `External sub-idea '${sid}' is blocked by a dependency cycle.`];
            break;
          }
          if (sev.verdict === "OPEN_NO_SUPPLY" || sev.verdict === "OPEN_NO_DEMAND") {
            extBlocked = ["unclosed_circuit", `External sub-idea '${sid}' has verdict ${sev.verdict}; close missing hops before sequencing.`];
          }
        }
      }
      if (extBlocked) {
        staticExcluded.set(iid, extBlocked);
      } else if (ev.verdict === "OPEN_NO_SUPPLY" || ev.verdict === "OPEN_NO_DEMAND") {
        staticExcluded.set(iid, ["unclosed_circuit", `Circuit verdict is ${ev.verdict}; close missing hops before sequencing.`]);
      }
    }

    let changed = true;
    while (changed) {
      changed = false;
      for (const iid of poolIds) {
        if (staticExcluded.has(iid)) continue;
        for (const sid of Array.from(allPrereqs.get(iid) || []).sort(_cmpStr)) {
          if (poolSet.has(sid) && staticExcluded.has(sid)) {
            const [sReason] = staticExcluded.get(sid);
            staticExcluded.set(iid, [sReason, `Prerequisite sub-idea '${sid}' excluded (${sReason}).`]);
            changed = true;
            break;
          }
        }
      }
    }

    const eligibleIds = poolIds.filter((iid) => !staticExcluded.has(iid));
    const eligibleSet = new Set(eligibleIds);

    const ownedRkeys = new Set();
    const ownedNamesNorm = new Set();
    const ownedIds = new Set();
    for (const oa of Array.isArray(sg.ownedAssets) ? sg.ownedAssets : (Array.isArray(sg.owned_assets) ? sg.owned_assets : [])) {
      let oaName = "";
      let oaCat = "equipment";
      if (oa && typeof oa === "object") {
        oaName = String(oa.name || oa.label || "").trim();
        oaCat = String(oa.category || "equipment").trim();
        const oaId = String(oa.resourceId || oa.id || "").trim();
        if (oaId) ownedIds.add(oaId);
      } else {
        oaName = String(oa || "").trim();
      }
      if (oaName) {
        const normN = oaName.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
        if (normN) ownedNamesNorm.add(normN);
        ownedRkeys.add(normalizeResourceKey(oaName, oaCat));
        ownedRkeys.add(normalizeResourceKey(oaName, "equipment"));
      }
    }

    const isOwnedAsset = (rk, rid = "") => {
      if (rid && ownedIds.has(rid)) return true;
      if (ownedRkeys.has(rk)) return true;
      const idx = rk.indexOf("::");
      if (idx >= 0 && ownedNamesNorm.has(rk.slice(idx + 2))) return true;
      return false;
    };

    const canonResKeyFromId = (resId) => {
      const res = resourcesById.get(resId);
      if (res) {
        const nk = String(res.normalizedKey || res.normalized_key || "").trim();
        if (nk) return nk;
        if (res.name) return normalizeResourceKey(res.name, res.category || "component");
      }
      return resId;
    };

    const canonResKeyFromItem = (item) => {
      const nk = String(item.normalizedKey || "").trim();
      if (nk) return nk;
      const rid = String(item.resourceId || "").trim();
      return rid ? canonResKeyFromId(rid) : "";
    };

    const evAtoms = Array.isArray(ctx.evidenceLedger) ? ctx.evidenceLedger : (Array.isArray(ctx.evidence) ? ctx.evidence : []);
    const bets = Array.isArray(ctx.validationBets) ? ctx.validationBets : [];
    const buyers = Array.isArray(ctx.buyers) ? ctx.buyers : [];
    const experiments = Array.isArray(ctx.experiments) ? ctx.experiments : [];
    const { evByOpp, betsByOpp } = _indexByOpportunity(evAtoms, bets);

    const itemMap = new Map();
    const prereqs = new Map();
    const subCostMap = new Map();
    for (const iid of eligibleIds) {
      subCostMap.set(iid, Number(evalById[iid].circuitCapex));
      const pSet = new Set();
      for (const sid of allPrereqs.get(iid) || []) {
        if (eligibleSet.has(sid)) pSet.add(sid);
      }
      prereqs.set(iid, pSet);
    }

    for (const iid of eligibleIds) {
      const cand = candById.get(iid);
      const ev = evalById[iid];
      const econ = (cand.econ && typeof cand.econ === "object") ? cand.econ : {};
      const bd = computeExpenseBreakdown(cand, profile);
      const initialInv = Math.max(0, Number(econ.initialInventory || 0));

      let rawHrs = cand.requiredWeeklyHours;
      if (rawHrs === undefined || rawHrs === null) rawHrs = cand.weeklyHours;
      if (rawHrs === undefined || rawHrs === null) rawHrs = cand.weekly_hours;
      const weeklyHrs = isFiniteNum(rawHrs) ? Math.max(0, Number(rawHrs)) : 10;

      const benchItems = new Map();
      let ownedCapex = 0;
      const matchedRks = new Set();
      if (bd.oneTimeCapex.isItemized) {
        for (const it of bd.oneTimeCapex.items) {
          const rk = canonResKeyFromItem(it);
          const rid = String(it.resourceId || "").trim();
          const cost = Math.max(0, Number(it.lineTotal || 0));
          if (rk) matchedRks.add(rk);
          if (isOwnedAsset(rk, rid)) {
            ownedCapex += cost;
          } else if (rk && cost > 0) {
            benchItems.set(rk, (benchItems.get(rk) || 0) + cost);
          }
        }
      }

      for (const sa of sasByIdea.get(iid) || []) {
        const atype = String(sa.assigneeType || sa.assignee_type || "").trim().toLowerCase();
        const aid = String(sa.assigneeId || sa.assignee_id || "").trim();
        if (atype !== "resource" || !aid) continue;
        const res = resourcesById.get(aid);
        const cat = res ? canonicalizeResourceCategory(res.category, "component") : "component";
        const st = normalizeIdeaStage(sa.stage, "build");
        if (!(CAPEX_RESOURCE_CATEGORIES.has(cat) || st === "prototype" || st === "finance")) continue;
        const rk = canonResKeyFromId(aid);
        if (rk && matchedRks.has(rk)) continue;
        const est = _p4Fget(sa, "costEstimate", "cost_estimate", 0);
        const unitC = _p4Fget(res, "unitCost", "unit_cost", 0);
        const saCost = Math.max(0, est > 0 ? est : unitC);
        if (isOwnedAsset(rk, aid)) {
          ownedCapex += saCost;
        } else if (rk && saCost > 0) {
          benchItems.set(rk, (benchItems.get(rk) || 0) + saCost);
        }
      }

      let unamortSubDelta = 0;
      const eligibleSubsForIid = [];
      for (const sid of ev.subIdeaIds || []) {
        if (!nonKilledIds.has(sid)) continue;
        const fullSubCap = Number(evalById[sid].circuitCapex);
        const pCnt = Math.max(1, (shared.parentsBySub.get(sid)?.size) || 0);
        const includedSubCap = fullSubCap / pCnt;
        if (eligibleSet.has(sid)) {
          unamortSubDelta += fullSubCap - includedSubCap;
          eligibleSubsForIid.push(sid);
        } else {
          unamortSubDelta -= includedSubCap;
        }
      }

      const rawCapex = Math.max(
        0,
        Number(ev.circuitCapex) + Number(ev.amortizedCapexSavings) - ownedCapex + unamortSubDelta + initialInv
      );

      const monthlyUnits = Math.max(0, Number(econ.targetMonthlyUnits || 0));
      const monthlyNetContrib = pyRound(Number(ev.impliedContributionMargin) * monthlyUnits, 2);
      const rampMonths = Math.max(0, Math.min(horizonMonths - 1, Math.floor(Number(ev.circuitLeadTimeDays) / 30)));

      const mcda = computeOpportunityMcda(cand, sg, null, null, profile, buyers, experiments, {
        linkedAtoms: evByOpp.get(iid) || [],
        linkedBets: betsByOpp.get(iid) || []
      });
      const composite = pyRound(
        0.45 * Number(mcda.market_pull) + 0.35 * Number(mcda.personal_edge) + 0.20 * Number(mcda.confidence),
        2
      );
      const unlocksDownstream = eligibleIds.filter((pid) => prereqs.get(pid).has(iid));

      itemMap.set(iid, {
        ideaId: iid,
        ideaTitle: String(cand.name || cand.title || iid),
        weeklyHours: weeklyHrs,
        rawCapex,
        benchItems,
        subIds: eligibleSubsForIid,
        monthlyNetContributionUsd: monthlyNetContrib,
        rampMonths,
        compositeScore: composite,
        unlocksDownstreamIds: unlocksDownstream,
        unlocksCount: unlocksDownstream.length
      });
    }

    let availableCash = capitalCeiling;
    let cumulativeCash = 0;
    let peakCapitalDraw = 0;
    let peakWeeklyHours = 0;
    let sharedCapexAvoided = 0;
    const activatedBenchAssets = new Set();
    const activatedSubIdeas = new Set();
    const scheduled = new Map();
    let waveCounter = 0;
    const timeline = [];
    let maxCashSeen = availableCash;
    let minHoursUsedSeen = 0;
    const sawHoursBlock = new Set();

    const effectiveCapex = (iid) => {
      const it = itemMap.get(iid);
      let alreadyPaid = 0;
      for (const [rk, cost] of it.benchItems.entries()) {
        if (activatedBenchAssets.has(rk)) alreadyPaid += cost;
      }
      for (const sid of it.subIds) {
        if (activatedSubIdeas.has(sid)) alreadyPaid += subCostMap.get(sid);
      }
      const eff = Math.max(0, pyRound(it.rawCapex - alreadyPaid, 2));
      const sav = pyRound(it.rawCapex - eff, 2);
      return [eff, sav];
    };

    for (let month = 1; month <= horizonMonths; month++) {
      const activeBefore = Array.from(scheduled.values());
      let hoursUsed = activeBefore.reduce((acc, rec) => acc + rec.weeklyHours, 0);
      let inRampCount = activeBefore.filter((rec) => month < rec.startMonth + Math.max(1, rec.rampMonths)).length;
      if (month === 1) minHoursUsedSeen = hoursUsed;
      else minHoursUsedSeen = Math.min(minHoursUsedSeen, hoursUsed);
      maxCashSeen = Math.max(maxCashSeen, availableCash);

      const launchedThisMonth = [];
      while (inRampCount < maxConcurrent) {
        const qualifying = [];
        for (const iid of eligibleIds) {
          if (scheduled.has(iid)) continue;
          let prereqsMet = true;
          for (const sid of prereqs.get(iid)) {
            if (!scheduled.has(sid)) {
              prereqsMet = false;
              break;
            }
          }
          if (!prereqsMet) continue;
          const it = itemMap.get(iid);
          const [effCap, amortSav] = effectiveCapex(iid);
          if (effCap <= availableCash + 1e-9 && hoursUsed + it.weeklyHours > weeklyHoursAvail + 1e-9) {
            sawHoursBlock.add(iid);
          }
          if (hoursUsed + it.weeklyHours > weeklyHoursAvail + 1e-9) continue;
          if (effCap > availableCash + 1e-9) continue;
          qualifying.push([iid, effCap, amortSav]);
        }

        if (qualifying.length === 0) break;

        qualifying.sort((a, b) => {
          const itA = itemMap.get(a[0]);
          const itB = itemMap.get(b[0]);
          if (itB.unlocksCount !== itA.unlocksCount) return itB.unlocksCount - itA.unlocksCount;
          if (itB.compositeScore !== itA.compositeScore) return itB.compositeScore - itA.compositeScore;
          if (itB.monthlyNetContributionUsd !== itA.monthlyNetContributionUsd) {
            return itB.monthlyNetContributionUsd - itA.monthlyNetContributionUsd;
          }
          if (a[1] !== b[1]) return a[1] - b[1];
          return _cmpStr(a[0], b[0]);
        });

        const [bestId, effCap, amortSav] = qualifying[0];
        const bestIt = itemMap.get(bestId);
        if (launchedThisMonth.length === 0) waveCounter += 1;
        let liveMonth = month + bestIt.rampMonths;
        for (const sid of prereqs.get(bestId)) {
          liveMonth = Math.max(liveMonth, scheduled.get(sid).liveMonth);
        }

        scheduled.set(bestId, {
          waveIndex: waveCounter,
          startMonth: month,
          liveMonth,
          ideaId: bestId,
          ideaTitle: bestIt.ideaTitle,
          effectiveCapexUsd: pyRound(effCap, 2),
          amortizedSavingsUsd: pyRound(amortSav, 2),
          weeklyHours: pyRound(bestIt.weeklyHours, 1),
          monthlyNetContributionUsd: bestIt.monthlyNetContributionUsd,
          unlocksDownstreamIds: bestIt.unlocksDownstreamIds,
          rampMonths: bestIt.rampMonths
        });
        availableCash = Math.max(0, availableCash - effCap);
        hoursUsed += bestIt.weeklyHours;
        inRampCount += 1;
        for (const rk of bestIt.benchItems.keys()) activatedBenchAssets.add(rk);
        activatedSubIdeas.add(bestId);
        sharedCapexAvoided += amortSav;
        launchedThisMonth.push(bestId);
      }

      const activeNowIds = Array.from(scheduled.entries())
        .filter(([, rec]) => rec.startMonth <= month)
        .map(([iid]) => iid)
        .sort(_cmpStr);
      const launchingNowIds = [...launchedThisMonth].sort(_cmpStr);
      const capexOutflow = launchingNowIds.reduce((acc, iid) => acc + Number(scheduled.get(iid).effectiveCapexUsd), 0);
      const operatingInflow = activeNowIds.reduce(
        (acc, iid) => acc + (month >= scheduled.get(iid).liveMonth ? Number(scheduled.get(iid).monthlyNetContributionUsd) : 0),
        0
      );
      const netCashflow = pyRound(operatingInflow - capexOutflow, 2);
      const drawAtLaunch = Math.max(0, -(cumulativeCash - capexOutflow));
      cumulativeCash = pyRound(cumulativeCash + netCashflow, 2);
      peakCapitalDraw = Math.max(peakCapitalDraw, drawAtLaunch, Math.max(0, -cumulativeCash));
      peakWeeklyHours = Math.max(peakWeeklyHours, hoursUsed);
      if (reinvestSurplus) {
        availableCash = Math.max(0, availableCash + operatingInflow);
        maxCashSeen = Math.max(maxCashSeen, availableCash);
      }

      timeline.push({
        month,
        activeIdeaIds: activeNowIds,
        launchingIdeaIds: launchingNowIds,
        hoursUsed: pyRound(hoursUsed, 1),
        capexOutflowUsd: pyRound(capexOutflow, 2),
        operatingInflowUsd: pyRound(operatingInflow, 2),
        netCashflowUsd: netCashflow,
        cumulativeCashUsd: cumulativeCash
      });
    }

    const selectedSequence = Array.from(scheduled.values()).map((rec) => ({
      waveIndex: rec.waveIndex,
      startMonth: rec.startMonth,
      liveMonth: rec.liveMonth,
      ideaId: rec.ideaId,
      ideaTitle: rec.ideaTitle,
      effectiveCapexUsd: rec.effectiveCapexUsd,
      amortizedSavingsUsd: rec.amortizedSavingsUsd,
      weeklyHours: rec.weeklyHours,
      monthlyNetContributionUsd: rec.monthlyNetContributionUsd,
      unlocksDownstreamIds: rec.unlocksDownstreamIds
    }));
    selectedSequence.sort((a, b) => {
      if (a.waveIndex !== b.waveIndex) return a.waveIndex - b.waveIndex;
      if (a.startMonth !== b.startMonth) return a.startMonth - b.startMonth;
      return _cmpStr(a.ideaId, b.ideaId);
    });

    const dynamicReason = new Map();
    for (const iid of eligibleIds) {
      if (scheduled.has(iid)) continue;
      const it = itemMap.get(iid);
      const [effEnd] = effectiveCapex(iid);
      const hrsDisp = pyRound(it.weeklyHours, 1);
      const hrsCapDisp = pyRound(weeklyHoursAvail, 1);
      const capDisp = pyRound(effEnd, 2);
      if (
        it.weeklyHours > weeklyHoursAvail + 1e-9 ||
        sawHoursBlock.has(iid) ||
        (effEnd <= maxCashSeen + 1e-9 && minHoursUsedSeen + it.weeklyHours > weeklyHoursAvail + 1e-9)
      ) {
        dynamicReason.set(iid, [
          "hours_cap",
          `Requires ${hrsDisp}h/wk, exceeding remaining founder bandwidth (${hrsCapDisp}h/wk cap).`
        ]);
      } else {
        dynamicReason.set(iid, [
          "capital_cap",
          `Effective CapEx ($${capDisp}) exceeds available capital within ${horizonMonths}-month horizon.`
        ]);
      }
    }

    for (const iid of eligibleIds) {
      if (scheduled.has(iid) || sawHoursBlock.has(iid) || itemMap.get(iid).weeklyHours > weeklyHoursAvail + 1e-9) continue;
      for (const sid of Array.from(prereqs.get(iid)).sort(_cmpStr)) {
        if (dynamicReason.has(sid)) {
          const [sReason] = dynamicReason.get(sid);
          if (sReason === "hours_cap") {
            dynamicReason.set(iid, [
              "hours_cap",
              `Blocked by prerequisite '${sid}' hitting founder weekly hours cap.`
            ]);
            break;
          }
        }
      }
    }

    const excludedIdeas = [];
    for (const iid of poolIds) {
      if (scheduled.has(iid)) continue;
      const cand = candById.get(iid);
      const title = String(cand.name || cand.title || iid);
      const [reason, detail] = staticExcluded.has(iid) ? staticExcluded.get(iid) : dynamicReason.get(iid);
      excludedIdeas.push({
        ideaId: iid,
        ideaTitle: title,
        reason,
        detail
      });
    }
    excludedIdeas.sort((a, b) => _cmpStr(a.ideaId, b.ideaId));

    return {
      ok: true,
      horizonMonths,
      maxConcurrentIdeas: maxConcurrent,
      reinvestSurplus,
      constraints: {
        capitalCeilingUsd: pyRound(capitalCeiling, 2),
        weeklyHoursAvailable: pyRound(weeklyHoursAvail, 1)
      },
      selectedSequence,
      excludedIdeas,
      monthByMonthTimeline: timeline,
      totalHorizonNetProfitUsd: pyRound(cumulativeCash, 2),
      peakCapitalDrawUsd: pyRound(peakCapitalDraw, 2),
      peakWeeklyHours: pyRound(peakWeeklyHours, 1),
      sharedCapexAvoidedUsd: pyRound(sharedCapexAvoided, 2)
    };
  }

  return {
    KNOCKOUTS,
    RUBRIC,
    EVIDENCE_TIERS,
    BUYER_STAGES,
    PROFILE_DEFAULTS,
    PROFILE_MISMATCH_RULES,
    LIMIT_POLICY,
    CAPITAL_BREACH_CURVE,
    BUDGET_TRANCHES,
    NON_TRANCHE_GATES,
    UNIT_ECON_DEFAULTS,
    FOCUS_METRICS_POLICY,
    MOM_TEST_GATE,
    SCORING_HEURISTICS,
    VERDICT_POLICIES,
    VOLUME_SANITY_POLICY,
    TAXONOMY,
    ECOSYSTEM_RULES,
    NARRATIVE_POLICY,
    RESOURCE_POLICY,
    CURRENCY_CONFIG,
    CANONICAL_IDEA_STAGES,
    CANONICAL_STAGE_ORDER,
    DEFAULT_STAGE_ALIASES,
    configureMeta,
    getMeta,
    getCurrencyConfig,
    normalizeIdeaStage,
    findIdeaCyclePath,
    wouldCreateIdeaCycle,
    inferSequentialFallbackFlows,
    evaluateIdeaCircuit,
    evaluateAllCircuits,
    classifySwapPoolHealth,
    simulateCircuitSwap,
    simulateNodeShock,
    computePortfolioSequencePlan,
    tokenizeCircuitText,
    scoreReverseCircuitMatch,
    synthesizeReverseCircuitsPure,
    simulateCashConversionCycle,
    canonicalizeResourceCategory,
    inferResourceDomain,
    classifyEntityRoleGroup,
    normalizeCapabilityKey,
    canonicalizeResourceFamily,
    normalizeResourceKey,
    slugifyResourceId,
    normalizeIdeaResources,
    computeExpenseBreakdown,
    buildResourceRepository,
    VALID_DATA_PROVENANCES,
    normalizeDataProvenance,
    getProvenanceBadge,
    classifyLimitStatus,
    detectProfileMismatches,
    detectProfileMismatchDetails,
    computeRawScore,
    resolveEffectiveScores,
    computeEvidenceLevel,
    computeCapitalCeiling,
    getCapitalStepSize,
    scaleBudgetTranches,
    computeConservativeAlive,
    computeHeuristicDetails,
    computeHeuristicScores,
    evaluateNarrativePolicy,
    auditScoreCoherence,
    deriveTagsAndCluster,
    parseTimeToCashDays,
    parseCellParts,
    parseGate0Cost,
    evaluateCandidate,
    isMomTestVerified,
    classifyBuyerOutreach,
    classifyIdeaTrack,
    getTrackEconomicsSchema,
    describeParametricCell,
    computeFocusMetrics,
    computeUnitEconomics,
    computeWipHealth,
    computeBudgetHealth,
    getDefaultSelfGraph,
    evaluateSelfGraphConstraints,
    computeOpportunityMcda,
    rankNextBestActions
  };
});
