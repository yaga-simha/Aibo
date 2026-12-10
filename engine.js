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
    replaceObjectInPlace(NARRATIVE_POLICY, meta.narrativePolicy || {});
  }

  if (isNode) {
    const fs = require("fs");
    const path = require("path");
    const metaDir = path.join(__dirname, "meta");
    const readMetaJson = (filename) => JSON.parse(fs.readFileSync(path.join(metaDir, filename), "utf8"));
    configureMeta({
      founderConstraints: readMetaJson("founder_constraints.json"),
      knockouts: readMetaJson("knockouts.json"),
      rubric: readMetaJson("rubric.json"),
      coherenceRules: readMetaJson("coherence_rules.json"),
      ecosystemRules: readMetaJson("ecosystem_rules.json"),
      taxonomy: readMetaJson("taxonomy.json"),
      narrativePolicy: readMetaJson("narrative_policy.json")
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
    const capexDelta = capexItemized ? pyRound(capexItemizedTotal - econCapex) : 0;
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
    const bomDelta = bomItemized ? pyRound(itemizedBomTotal - econBom) : 0;
    const directCost = econBom + econMfg + econPkg;
    const scrapWarranty = pyRound((directCost * scrapPct) / 100.0, 2);
    const monthlyBomRunRate = pyRound((bomItemized ? itemizedBomTotal : econBom) * targetUnits);
    const monthlyVariableSpend = pyRound(Number(ue.variableCost || 0) * targetUnits);

    const wcItemized = wcItems.length > 0;
    const wcItemizedTotal = pyRound(wcItems.reduce((acc, it) => acc + Number(it.lineTotal || 0), 0));
    const wcDelta = wcItemized ? pyRound(wcItemizedTotal - econInv) : 0;

    const missingGroups = [];
    if (capexItems.length === 0 && econCapex > 0) missingGroups.push("capexItems");
    if (bomItems.length === 0 && econBom > 0) missingGroups.push("bomItems");
    if (wcItems.length === 0 && econInv > 0) missingGroups.push("workingCapitalItems");

    const hasAny = capexItemized || bomItemized || wcItemized;
    const isLegacyFallback = !hasAny;

    const warnRatio = Number(policy.coherenceWarnDeltaRatio ?? 0.05);
    const warnMinCapex = Number(policy.coherenceWarnMinTolerance ?? 50);
    const warnMinBom = Number(policy.coherenceWarnBomMinTolerance ?? 25);

    const capexExceedsWarn = capexItemized && Math.abs(capexDelta) > Math.max(warnMinCapex, warnRatio * Math.max(1, econCapex));
    const bomExceedsWarn = bomItemized && Math.abs(bomDelta) > Math.max(warnMinBom, warnRatio * Math.max(1, econBom));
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
        : state._buyersByCand instanceof Map && cid
          ? state._buyersByCand.get(cid) || []
          : state.buyers;
    const experiments =
      experimentsArg !== undefined
        ? experimentsArg
        : state._expsByCand instanceof Map && cid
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

    const preMcda = opts && opts.mcdaById instanceof Map ? opts.mcdaById : null;
    const preConstraints = opts && opts.constraintsById instanceof Map ? opts.constraintsById : null;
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
    NARRATIVE_POLICY,
    RESOURCE_POLICY,
    CURRENCY_CONFIG,
    configureMeta,
    getMeta,
    getCurrencyConfig,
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
