#!/usr/bin/env python3
"""
Aibo — Live 6D Parallel Atlas Gap Analyzer & Sharded Prompt Planner

Reads SQLite + meta/taxonomy.json + research/research_cursor.json, inspects live
candidate distribution across the 6 parallel axes, and partitions empty/sparse bands
into non-overlapping exploration shards.
"""

from __future__ import annotations

import argparse
import datetime as dt
import json
import math
import re
import sys
from pathlib import Path
from typing import Any

RESEARCH_DIR = Path(__file__).resolve().parent
APP_DIR = RESEARCH_DIR.parent
CURSOR_FILE = RESEARCH_DIR / "research_cursor.json"

sys.path.insert(0, str(APP_DIR))
import db  # noqa: E402
import meta_loader  # noqa: E402


def utc_now_iso() -> str:
    return dt.datetime.now(dt.UTC).isoformat(timespec="seconds")


def _clamp(val: float, lo: float, hi: float) -> float:
    return max(lo, min(hi, val))


def _round_num(val: float, digits: int = 2) -> float:
    r = round(val, digits)
    return 0.0 if abs(r) < 1e-9 else r


def _safe_nonneg_float(val: Any) -> float:
    try:
        num = float(val or 0.0)
        return num if math.isfinite(num) and num > 0 else 0.0
    except (TypeError, ValueError):
        return 0.0


def _pick_resource_list(source: dict[str, Any], keys: tuple[str, ...]) -> tuple[bool, list[dict[str, Any]]]:
    for key in keys:
        if key in source:
            raw = source.get(key)
            if isinstance(raw, list):
                items = [
                    item
                    for item in raw
                    if isinstance(item, dict) and str(item.get("name") or item.get("itemName") or "").strip()
                ]
                return True, items
            return True, []
    return False, []


def _inspect_candidate_resources(cand: dict[str, Any]) -> dict[str, Any]:
    if not isinstance(cand, dict):
        return {"isItemized": False, "missingCapex": False, "missingBom": False, "needsBackfill": True}

    raw_res = cand.get("resources")
    res_obj: dict[str, Any] = raw_res if isinstance(raw_res, dict) else {}
    has_capex_key, capex_items = _pick_resource_list(res_obj, ("capexItems", "capex_items", "equipment"))
    if not has_capex_key:
        has_capex_key, capex_items = _pick_resource_list(cand, ("capexItems", "capex_items", "equipment"))

    has_bom_key, bom_items = _pick_resource_list(res_obj, ("bomItems", "bom_items", "materials"))
    if not has_bom_key:
        has_bom_key, bom_items = _pick_resource_list(cand, ("bomItems", "bom_items", "materials"))

    has_wc_key, _ = _pick_resource_list(
        res_obj, ("workingCapitalItems", "working_capital_items", "initialInventoryItems")
    )

    raw_econ = cand.get("econ")
    raw_ue = cand.get("unitEcon")
    ue: dict[str, Any] = raw_econ if isinstance(raw_econ, dict) else (raw_ue if isinstance(raw_ue, dict) else {})
    econ_capex = _safe_nonneg_float(ue.get("capex"))
    econ_bom = _safe_nonneg_float(ue.get("landedBom"))

    missing_capex = len(capex_items) == 0 and econ_capex > 0
    missing_bom = len(bom_items) == 0 and econ_bom > 0
    has_any_items = (len(capex_items) + len(bom_items)) > 0
    has_container = isinstance(cand.get("resources"), dict) and (has_capex_key or has_bom_key or has_wc_key)

    is_itemized = (has_any_items or has_container) and not missing_capex and not missing_bom
    return {
        "isItemized": is_itemized,
        "missingCapex": missing_capex,
        "missingBom": missing_bom,
        "needsBackfill": not is_itemized,
    }


def extract_6d_metrics(
    candidate: dict[str, Any],
    meta: dict[str, Any],
    profile: dict[str, Any] | None = None,
) -> dict[str, float]:
    """Compute the 6 Parallel Atlas metrics using currency-neutral $k units."""
    rubric = meta.get("rubric", {}).get("rubric", [])
    scores = candidate.get("scores") or {}

    raw_total = 0.0
    for item in rubric:
        key = str(item.get("key") or "")
        max_pts = float(item.get("max") or 0.0)
        raw_total += _clamp(float(scores.get(key) or 0.0), 0.0, max_pts)
    raw_score = float(round(raw_total))

    moat = float(_clamp(float(scores.get("softwareAiMoat") or 0.0), 0.0, 10.0))
    ue_calc = meta_loader.compute_unit_economics(candidate.get("econ") or {}, profile=profile, meta=meta)

    ttc_num = candidate.get("timeToCashDays")
    if ttc_num is not None:
        time_to_cash_days = max(1.0, float(ttc_num))
    else:
        ttc_str = str(candidate.get("timeToCash") or "90")
        m = re.search(r"\d+", ttc_str)
        time_to_cash_days = max(1.0, float(m.group(0)) if m else 90.0)

    fc = meta.get("founderConstraints", {}) or {}
    cur = fc.get("currency", {}) if isinstance(fc.get("currency"), dict) else {}
    divisor = float(cur.get("atlasDivisor") or 1000.0)

    return {
        "rawScore": raw_score,
        "grossMarginPct": float(ue_calc.get("grossMarginPct") or 0.0),
        "timeToCashDays": float(time_to_cash_days),
        "capitalAtRiskK": round(float(ue_calc.get("totalCapitalAtRisk") or 0.0) / divisor, 2),
        "moat": float(moat),
        "annualSurplusK": round(float(ue_calc.get("annualNetSurplus") or 0.0) / divisor, 2),
    }


def _load_completed_cells() -> list[str]:
    if not CURSOR_FILE.exists():
        return []
    try:
        raw = json.loads(CURSOR_FILE.read_text(encoding="utf-8"))
        cells = raw.get("completedCells") or []
        return [str(c) for c in cells if c]
    except Exception:
        return []


def _format_bound(val: float, fmt_type: str, sym: str = "$") -> str:
    if fmt_type in ("int", "days"):
        return str(round(val))
    if fmt_type in ("pct0", "pct1"):
        return f"{val:.0f}%" if abs(val - round(val)) < 0.05 else f"{val:.1f}%"
    if fmt_type in ("k0", "k1", "k2"):
        return f"{sym}{val:.1f}k" if abs(val - round(val)) >= 0.05 else f"{sym}{round(val)}k"
    return f"{val:.1f}".rstrip("0").rstrip(".")


def _analyze_axis_bins(
    axis_spec: dict[str, Any],
    values: list[float],
    bins_count: int,
    sym: str = "$",
) -> dict[str, Any]:
    key = str(axis_spec["key"])
    lo = float(axis_spec.get("min", 0.0))
    hi = float(axis_spec.get("max", 100.0))
    fmt_type = str(axis_spec.get("fmtType", ""))
    span = max(1e-6, hi - lo)
    width = span / float(bins_count)
    total = len(values)
    ideal_per_bin = (total / float(bins_count)) if bins_count > 0 else 0.0

    counts = [0] * bins_count
    below_min = 0
    above_max = 0
    for raw_v in values:
        v = float(raw_v)
        if v < lo:
            below_min += 1
        elif v > hi:
            above_max += 1
        clamped = _clamp(v, lo, hi)
        idx = math.floor(((clamped - lo) / span) * bins_count)
        idx = max(0, min(bins_count - 1, idx))
        counts[idx] += 1

    bins_out: list[dict[str, Any]] = []
    for i in range(bins_count):
        b_lo = _round_num(lo + i * width, 2)
        b_hi = _round_num(lo + (i + 1) * width, 2)
        cnt = counts[i]
        pct = round((cnt / total) * 100.0, 1) if total > 0 else 0.0

        if cnt == 0:
            status = "EMPTY"
        elif ideal_per_bin > 0 and cnt < ideal_per_bin * 0.45:
            status = "SPARSE"
        elif ideal_per_bin > 0 and cnt >= ideal_per_bin * 1.80:
            status = "OVERCROWDED"
        else:
            status = "BALANCED"

        deficit = round(max(0.0, ideal_per_bin - cnt), 2)
        bins_out.append({
            "binIndex": i,
            "min": b_lo,
            "max": b_hi,
            "rangeText": f"{_format_bound(b_lo, fmt_type, sym)}..{_format_bound(b_hi, fmt_type, sym)}",
            "count": cnt,
            "pct": pct,
            "idealCount": round(ideal_per_bin, 2),
            "deficit": deficit,
            "status": status,
        })

    return {
        "key": key,
        "label": str(axis_spec.get("label") or key),
        "unit": str(axis_spec.get("unit") or ""),
        "hint": str(axis_spec.get("hint") or ""),
        "min": lo,
        "max": hi,
        "invert": bool(axis_spec.get("invert", False)),
        "totalIdeas": total,
        "belowMinCount": below_min,
        "aboveMaxCount": above_max,
        "bins": bins_out,
    }


def _find_best_bin_for_range(
    axis_report: dict[str, Any],
    preferred_lo: float,
    preferred_hi: float,
    allow_balanced_fallback: bool = True,
    projected_adds: dict[tuple[str, int], int] | None = None,
) -> dict[str, Any]:
    axis_key = str(axis_report["key"])
    proj = projected_adds or {}
    bins = axis_report["bins"]
    overlapping = [
        b for b in bins
        if float(b["max"]) > preferred_lo + 1e-6 and float(b["min"]) < preferred_hi - 1e-6
    ]
    if not overlapping:
        overlapping = list(bins)

    priority_pool = [b for b in overlapping if b["status"] in ("EMPTY", "SPARSE")]
    pool = priority_pool if priority_pool else (overlapping if allow_balanced_fallback else [])
    if not pool:
        pool = overlapping

    def _eff_count(b: dict[str, Any]) -> int:
        return int(b["count"]) + int(proj.get((axis_key, int(b["binIndex"])), 0))

    return min(pool, key=lambda b: (_eff_count(b), b["count"], -b["deficit"], b["binIndex"]))


_SHARD_REGIMES: list[dict[str, Any]] = [
    {
        "code": "BREAKOUT_SURPLUS",
        "title": "High-Ticket Breakout Surplus & Mid-Cycle Automation",
        "rationale": "Targets high annual net cash surplus ($120k–$250k/yr) with realistic 40–110d delivery cycles.",
        "targets": [
            ("annualSurplusK", 120.0, 250.0),
            ("timeToCashDays", 40.0, 110.0),
            ("grossMarginPct", 55.0, 95.0),
        ],
        "limitPreference": "IN_LIMITS",
        "preferredArchetypes": ["A1", "A5"],
    },
    {
        "code": "HIGH_MARGIN_CORE",
        "title": "High-Margin Software / Edge Instrumentation",
        "rationale": "Targets 75–95% gross margin driven by software IP, calibration, or recurring workflows with low upfront capital.",
        "targets": [
            ("grossMarginPct", 75.0, 95.0),
            ("annualSurplusK", 60.0, 250.0),
            ("capitalAtRiskK", 0.0, 10.0),
        ],
        "limitPreference": "IN_LIMITS",
        "preferredArchetypes": ["A3", "A1"],
    },
    {
        "code": "MID_CAPEX_FIXTURE",
        "title": "Recoverable Tooling / Salvageable Hardware Play",
        "rationale": "Explores $12k–$25k CapEx + inventory bands using COTS sub-assemblies or portable fixtures with strong salvage value.",
        "targets": [
            ("capitalAtRiskK", 12.0, 25.0),
            ("timeToCashDays", 40.0, 115.0),
            ("rawScore", 60.0, 82.0),
        ],
        "limitPreference": "IN_LIMITS_OR_STAGE2",
        "preferredArchetypes": ["A1", "A5", "A2"],
    },
    {
        "code": "LOW_SW_MOAT_PHYSICAL",
        "title": "Practical Mechanical & Low-Software-Complexity B2B",
        "rationale": "Explores low software-moat jigs, fixtures, consumables, and workflow organizers.",
        "targets": [
            ("moat", 0.0, 6.0),
            ("grossMarginPct", 20.0, 60.0),
            ("timeToCashDays", 14.0, 77.0),
        ],
        "limitPreference": "IN_LIMITS",
        "preferredArchetypes": ["A4", "A2"],
    },
    {
        "code": "PATIENT_PILOT_MOAT",
        "title": "Longer-Gestation B2B Co-Funded Pilot / Compliance System",
        "rationale": "Covers 75–145 day time-to-cash B2B pilots and specialized workflows funded via milestone POs.",
        "targets": [
            ("timeToCashDays", 75.0, 146.0),
            ("rawScore", 55.0, 80.0),
            ("moat", 4.0, 8.0),
        ],
        "limitPreference": "IN_LIMITS_OR_STAGE2",
        "preferredArchetypes": ["A5", "A1"],
    },
    {
        "code": "GRITTY_REALISM",
        "title": "Realistic Mid-Score / Commoditized-Margin Stress-Test",
        "rationale": "Tests harder 40–79 feasibility concepts and lower 0–38% gross margin opportunities.",
        "targets": [
            ("rawScore", 40.0, 79.0),
            ("grossMarginPct", 0.0, 38.0),
            ("moat", 2.0, 6.0),
        ],
        "limitPreference": "ANY",
        "preferredArchetypes": ["A2", "A4", "A1"],
    },
    {
        "code": "STAGE2_STRETCH",
        "title": "Stage-2 Stretch / Out-of-Limits Frontier",
        "rationale": "Catalogs strong concepts outside solo bootstrapped capital/time limits (tagged OUT_OF_LIMITS with partner/funding rationale).",
        "targets": [
            ("capitalAtRiskK", 20.0, 25.0),
            ("timeToCashDays", 110.0, 180.0),
            ("annualSurplusK", 120.0, 250.0),
        ],
        "limitPreference": "OUT_OF_LIMITS",
        "preferredArchetypes": ["A5", "A1"],
    },
    {
        "code": "SPARSE_LENS_BALANCER",
        "title": "Under-Explored Lens + High-Surplus Hybrid Expander",
        "rationale": "Targets the scarcest taxonomy lenses across underserved surplus and cycle-time bands.",
        "targets": [
            ("annualSurplusK", 80.0, 250.0),
            ("timeToCashDays", 40.0, 145.0),
            ("moat", 2.0, 8.0),
        ],
        "limitPreference": "IN_LIMITS",
        "preferredArchetypes": ["A2", "A3", "A4"],
    },
]


def compute_6d_gap_plan(
    count: int = 40,
    shards: int = 8,
    bins: int = 5,
    include_dedup: bool = True,
    meta: dict[str, Any] | None = None,
    state: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Analyze live 6D coverage gaps and synthesize a sharded gap-filling plan."""
    meta = meta or meta_loader.load_meta_bundle()
    state = state or db.get_full_state()
    sym = meta_loader.get_currency_symbol(meta)

    count = max(1, min(400, int(count)))
    shards = max(1, min(32, int(shards)))
    bins = max(3, min(10, int(bins)))

    taxonomy = meta.get("taxonomy", {}) or {}
    parallel_axes = taxonomy.get("parallelAxes", []) or []
    lenses = taxonomy.get("lenses", []) or []
    archetypes = taxonomy.get("archetypes", []) or []
    geos = taxonomy.get("geos", []) or []
    rejected_themes = taxonomy.get("rejectedThemes", []) or []

    candidates = state.get("candidates", []) or []
    entities = state.get("entities", []) or []
    profile = state.get("profile") or meta_loader.get_default_profile(meta)

    axis_values: dict[str, list[float]] = {str(a["key"]): [] for a in parallel_axes}
    in_limits_count = 0
    out_limits_count = 0

    lens_counts: dict[str, int] = {str(lens["code"]): 0 for lens in lenses}
    arch_counts: dict[str, int] = {str(a["code"]): 0 for a in archetypes}
    geo_counts: dict[str, int] = {str(g["code"]): 0 for g in geos}
    observed_cells: dict[str, int] = {}

    itemized_ideas_count = 0
    legacy_backfill_count = 0
    missing_capex_count = 0
    missing_bom_count = 0
    backfill_candidates: list[tuple[bool, float, str]] = []

    for cand in candidates:
        vec = extract_6d_metrics(cand, meta, profile)
        for k, v in vec.items():
            if k in axis_values:
                axis_values[k].append(v)

        res_status = _inspect_candidate_resources(cand)
        if res_status["missingCapex"]:
            missing_capex_count += 1
        if res_status["missingBom"]:
            missing_bom_count += 1
        if res_status["isItemized"]:
            itemized_ideas_count += 1
        else:
            legacy_backfill_count += 1
            cid = str(cand.get("id") or "")
            if cid:
                is_shortlisted = str(cand.get("reviewStatus") or "").strip().lower() == "shortlisted"
                backfill_candidates.append((is_shortlisted, float(vec.get("rawScore") or 0.0), cid))

        lim = str(cand.get("limitStatus") or meta_loader.classify_limit_status(cand, profile, meta)[0])
        if lim == "OUT_OF_LIMITS":
            out_limits_count += 1
        else:
            in_limits_count += 1

        cell = str(cand.get("parametricCell") or "").strip()
        if cell:
            observed_cells[cell] = observed_cells.get(cell, 0) + 1
            parts = cell.split("-")
            if len(parts) == 3:
                lc, ac, gc = parts
                if lc in lens_counts:
                    lens_counts[lc] += 1
                if ac in arch_counts:
                    arch_counts[ac] += 1
                if gc in geo_counts:
                    geo_counts[gc] += 1

    axes_report: list[dict[str, Any]] = []
    axes_by_key: dict[str, dict[str, Any]] = {}
    priority_gap_bands: list[dict[str, Any]] = []
    overcrowded_avoid_bands: list[dict[str, Any]] = []

    for ax in parallel_axes:
        key = str(ax["key"])
        rep = _analyze_axis_bins(ax, axis_values.get(key, []), bins, sym=sym)
        axes_report.append(rep)
        axes_by_key[key] = rep
        for b in rep["bins"]:
            entry = {
                "axisKey": key,
                "axisLabel": rep["label"],
                "unit": rep["unit"],
                "invert": rep["invert"],
                "binIndex": b["binIndex"],
                "min": b["min"],
                "max": b["max"],
                "rangeText": b["rangeText"],
                "count": b["count"],
                "pct": b["pct"],
                "deficit": b["deficit"],
                "status": b["status"],
            }
            if b["status"] in ("EMPTY", "SPARSE"):
                priority_gap_bands.append(entry)
            elif b["status"] == "OVERCROWDED":
                overcrowded_avoid_bands.append(entry)

    priority_gap_bands.sort(key=lambda g: (0 if g["status"] == "EMPTY" else 1, g["count"], -g["deficit"]))
    overcrowded_avoid_bands.sort(key=lambda g: (-g["pct"], -g["count"]))

    completed_cells = set(_load_completed_cells()) | set(observed_cells.keys())
    all_cells: list[tuple[int, str, str, str, str]] = []
    for lens in lenses:
        lc = str(lens["code"])
        for a in archetypes:
            ac = str(a["code"])
            for g in geos:
                gc = str(g["code"])
                code = f"{lc}-{ac}-{gc}"
                explored_flag = 1 if code in completed_cells else 0
                obs_cnt = observed_cells.get(code, 0)
                score_val = explored_flag * 10000 + obs_cnt * 1000 + lens_counts.get(lc, 0) * 10 + arch_counts.get(ac, 0)
                all_cells.append((score_val, code, lc, ac, gc))

    all_cells.sort(key=lambda item: (item[0], item[1]))
    total_cells = len(all_cells)
    unexplored_count = sum(1 for item in all_cells if item[1] not in completed_cells)

    sparse_lenses = sorted(
        [
            {
                "code": str(lens["code"]),
                "shortName": str(lens.get("shortName") or lens["code"]),
                "huntFor": str(lens.get("huntFor") or ""),
                "ideaCount": lens_counts.get(str(lens["code"]), 0),
            }
            for lens in lenses
        ],
        key=lambda x: (x["ideaCount"], x["code"]),
    )
    sparse_archetypes = sorted(
        [
            {
                "code": str(a["code"]),
                "name": str(a.get("name") or a["code"]),
                "ideaCount": arch_counts.get(str(a["code"]), 0),
            }
            for a in archetypes
        ],
        key=lambda x: (x["ideaCount"], x["code"]),
    )

    base_q = count // shards
    rem_q = count % shards
    quotas = [base_q + (1 if i < rem_q else 0) for i in range(shards)]

    used_cells: set[str] = set()
    used_lenses: dict[str, int] = {}

    def _pick_cells_for_shard(preferred_archetypes: list[str], want: int = 2) -> list[dict[str, Any]]:
        chosen: list[dict[str, Any]] = []
        candidates_pool = sorted(
            all_cells,
            key=lambda item: (
                0 if item[1] not in completed_cells else 1,
                0 if item[3] in preferred_archetypes else 1,
                used_lenses.get(item[2], 0),
                item[0],
            ),
        )
        for _, code, lc, ac, gc in candidates_pool:
            if code in used_cells:
                continue
            used_cells.add(code)
            used_lenses[lc] = used_lenses.get(lc, 0) + 1
            lens_obj = next((lens for lens in lenses if lens["code"] == lc), {})
            chosen.append({
                "cell": code,
                "lensCode": lc,
                "lensShortName": str(lens_obj.get("shortName") or lc),
                "huntFor": str(lens_obj.get("huntFor") or ""),
                "archetypeCode": ac,
                "geoCode": gc,
                "alreadyVisited": code in completed_cells,
            })
            if len(chosen) >= want:
                break
        if not chosen and all_cells:
            _, code, lc, ac, gc = all_cells[0]
            chosen.append({
                "cell": code,
                "lensCode": lc,
                "lensShortName": lc,
                "huntFor": "",
                "archetypeCode": ac,
                "geoCode": gc,
                "alreadyVisited": code in completed_cells,
            })
        return chosen

    regime_scores: list[tuple[float, int, dict[str, Any]]] = []
    for idx, reg in enumerate(_SHARD_REGIMES):
        deficit_sum = 0.0
        for axis_key, lo, hi in reg["targets"]:
            ax_rep = axes_by_key.get(axis_key)
            if ax_rep:
                best_bin = _find_best_bin_for_range(ax_rep, lo, hi)
                deficit_sum += best_bin["deficit"] + (3.0 if best_bin["status"] == "EMPTY" else 1.5 if best_bin["status"] == "SPARSE" else 0.0)
        regime_scores.append((deficit_sum, idx, reg))
    regime_scores.sort(key=lambda t: (-t[0], t[1]))
    ordered_regimes = [t[2] for t in regime_scores]

    avoid_summary = [
        f"{g['axisLabel']} {g['rangeText']} ({g['count']}/{len(candidates)} = {g['pct']}%)"
        for g in overcrowded_avoid_bands[:4]
    ]

    nar_policy = meta.get("narrativePolicy", {}) or {}
    nar_rules = nar_policy.get("fieldRules", {}) if isinstance(nar_policy, dict) else {}
    nar_summary = (
        f"name {nar_rules.get('name', {}).get('minLength', 40)}-{nar_rules.get('name', {}).get('maxLength', 120)} chars, "
        f"whatItIs >={nar_rules.get('whatItIs', {}).get('minLength', 200)}, "
        f"dossier.problemSolved >={nar_rules.get('dossier.problemSolved', {}).get('minLength', 320)} (expand acronyms inline), "
        f"dossier.solutionDetail >={nar_rules.get('dossier.solutionDetail', {}).get('minLength', 380)}, "
        f"dossier.physicalForm >={nar_rules.get('dossier.physicalForm', {}).get('minLength', 100)}, "
        f"dossier.customerWorkflow >={nar_rules.get('dossier.customerWorkflow', {}).get('minLength', 140)} (3-4 steps), "
        f"dossier.replaces >={nar_rules.get('dossier.replaces', {}).get('minLength', 60)}"
    )

    fc = meta.get("founderConstraints", {}) or {}
    res_policy = fc.get("resourcePolicy", {}) if isinstance(fc.get("resourcePolicy"), dict) else {}
    max_delta_ratio = float(res_policy.get("reconcileIngestMaxDeltaRatio", 0.20))
    capex_min_tol = round(float(res_policy.get("reconcileIngestMinTolerance", 100)))
    bom_min_tol = round(float(res_policy.get("reconcileIngestBomMinTolerance", 50)))
    warn_delta_ratio = float(res_policy.get("coherenceWarnDeltaRatio", 0.05))
    resource_summary = (
        f"resources.capexItems[] (when econ.capex>0) and resources.bomItems[] (when econ.landedBom>0) "
        f"required plus optional workingCapitalItems[]; reconcile within "
        f"{round(max_delta_ratio * 100)}% (min {sym}{capex_min_tol} CapEx / {sym}{bom_min_tol} BoM; "
        f"coherence warn >{round(warn_delta_ratio * 100)}%)"
    )

    backfill_candidates.sort(key=lambda item: (0 if item[0] else 1, -item[1], item[2]))
    backfill_idea_ids = [item[2] for item in backfill_candidates[:50]]
    resource_backfill_gaps = {
        "totalIdeas": len(candidates),
        "itemizedIdeasCount": itemized_ideas_count,
        "legacyBackfillCount": legacy_backfill_count,
        "missingCapexCount": missing_capex_count,
        "missingBomCount": missing_bom_count,
        "backfillIdeaIds": backfill_idea_ids,
    }

    projected_adds: dict[tuple[str, int], int] = {}
    worker_shards: list[dict[str, Any]] = []
    for idx in range(shards):
        q = quotas[idx]
        if q <= 0:
            continue
        reg = ordered_regimes[idx % len(ordered_regimes)]
        cell_picks = _pick_cells_for_shard(reg["preferredArchetypes"], want=min(2, q))

        target_thresholds: list[dict[str, Any]] = []
        for axis_key, pref_lo, pref_hi in reg["targets"]:
            ax_rep = axes_by_key.get(axis_key)
            if not ax_rep:
                continue
            b = _find_best_bin_for_range(ax_rep, pref_lo, pref_hi, projected_adds=projected_adds)
            projected_adds[(axis_key, int(b["binIndex"]))] = projected_adds.get((axis_key, int(b["binIndex"])), 0) + q
            target_thresholds.append({
                "axisKey": axis_key,
                "axisLabel": ax_rep["label"],
                "unit": ax_rep["unit"],
                "targetMin": b["min"],
                "targetMax": b["max"],
                "rangeText": b["rangeText"],
                "currentCount": b["count"],
                "currentPct": b["pct"],
                "binStatus": b["status"],
            })

        shard_id = f"{idx + 1:02d}"
        out_path = f"/tmp/vos_gap_shard_{shard_id}.json"
        threshold_lines = ", ".join(
            f"{t['axisLabel']} in [{t['rangeText']}] (currently {t['currentCount']} ideas / {t['binStatus']})"
            for t in target_thresholds
        )
        cell_lines = ", ".join(f"{c['cell']} ({c['lensShortName']})" for c in cell_picks)
        avoid_lines = "; ".join(avoid_summary) if avoid_summary else "None"

        prompt = (
            f"[Shard {shard_id}] Generate {q} verified, non-duplicate venture ideas + real vendors/buyers/links. "
            f"Regime: {reg['title']}. "
            f"Target 6D gaps: {threshold_lines}. "
            f"Assigned taxonomy cells: {cell_lines}. "
            f"limitPreference={reg['limitPreference']}. "
            f"Avoid cloning crowded bands ({avoid_lines}) and avoid rejected themes. "
            f"Enforce plain-English narrative standard (meta/narrative_policy.json): {nar_summary}. "
            f"Include itemized resources.capexItems[] and resources.bomItems[] reconciling with econ ({resource_summary}). "
            f"Write valid JSON matching meta/schemas/idea_batch.schema.json to {out_path} with batchMeta.parametricCell={cell_picks[0]['cell'] if cell_picks else 'MANUAL'}."
        )

        worker_shards.append({
            "shardId": shard_id,
            "quota": q,
            "regimeCode": reg["code"],
            "regimeTitle": reg["title"],
            "rationale": reg["rationale"],
            "limitPreference": reg["limitPreference"],
            "targetAxisThresholds": target_thresholds,
            "assignedCells": cell_picks,
            "avoidBands": avoid_summary,
            "outputFile": out_path,
            "workerPrompt": prompt,
        })

    result: dict[str, Any] = {
        "ok": True,
        "generatedAt": utc_now_iso(),
        "totalIdeas": len(candidates),
        "totalEntities": len(entities),
        "limitBreakdown": {
            "inLimits": in_limits_count,
            "outOfLimits": out_limits_count,
        },
        "requestedCount": count,
        "requestedShards": shards,
        "binsPerAxis": bins,
        "cursorProgress": {
            "totalCells": total_cells,
            "visitedCells": len(completed_cells),
            "unexploredCells": unexplored_count,
        },
        "axes": axes_report,
        "priorityGapBands": priority_gap_bands,
        "overcrowdedAvoidBands": overcrowded_avoid_bands,
        "sparseLenses": sparse_lenses[:6],
        "sparseArchetypes": sparse_archetypes[:3],
        "narrativePolicy": {
            "standardName": str(nar_policy.get("standardName") or "Zero-Google-Required Plain-English Narrative Standard"),
            "enforceOnIngest": bool(nar_policy.get("enforceOnIngest", True)),
            "summary": nar_summary,
            "fieldRules": nar_rules,
        },
        "resourcePolicy": {
            "version": str(res_policy.get("version") or "1.0.0"),
            "enforceOnIngest": bool(res_policy.get("enforceOnIngest", True)),
            "requireCapexItemsWhenCapexPositive": bool(res_policy.get("requireCapexItemsWhenCapexPositive", True)),
            "requireBomItemsWhenBomPositive": bool(res_policy.get("requireBomItemsWhenBomPositive", True)),
            "allowLegacyWithoutResources": bool(res_policy.get("allowLegacyWithoutResources", True)),
            "reconcileIngestMaxDeltaRatio": max_delta_ratio,
            "reconcileIngestMinTolerance": capex_min_tol,
            "reconcileIngestBomMinTolerance": bom_min_tol,
            "coherenceWarnDeltaRatio": warn_delta_ratio,
            "validCategories": list(res_policy.get("validCategories") or ["equipment", "raw_material", "component", "working_capital"]),
            "validExpenseGroups": list(res_policy.get("validExpenseGroups") or ["capex", "bom", "working_capital"]),
            "summary": resource_summary,
        },
        "resourceBackfillGaps": resource_backfill_gaps,
        "workerShards": worker_shards,
    }

    if include_dedup:
        result["dedupIndex"] = {
            "existingIds": sorted(str(c.get("id") or "") for c in candidates if c.get("id")),
            "existingNames": sorted(str(c.get("name") or "") for c in candidates if c.get("name")),
            "existingEntities": sorted(
                f"{e.get('name', '')} ({e.get('role', '')})"
                for e in entities
                if e.get("name")
            ),
            "rejectedThemes": [str(t) for t in rejected_themes],
        }

    return result


def render_markdown_brief(plan: dict[str, Any]) -> str:
    lines: list[str] = []
    lim = plan.get("limitBreakdown", {})
    cp = plan.get("cursorProgress", {})
    lines.append("# Aibo — Live 6D Parallel Atlas Gap Brief")
    lines.append(
        f"- **Generated:** `{plan['generatedAt']}` | **Corpus:** `{plan['totalIdeas']}` ideas "
        f"(`{lim.get('inLimits', 0)}` IN_LIMITS, `{lim.get('outOfLimits', 0)}` OUT_OF_LIMITS) & `{plan['totalEntities']}` entities"
    )
    lines.append(
        f"- **Parametric Matrix:** `{cp.get('visitedCells', 0)}/{cp.get('totalCells', 0)}` visited cells "
        f"(`{cp.get('unexploredCells', 0)}` unexplored remaining)"
    )
    lines.append(
        f"- **Dispatch Plan:** `{plan['requestedCount']}` new ideas split across `{len(plan['workerShards'])}` non-overlapping shards"
    )
    lines.append("")
    lines.append("## 1. 6D Axis Histogram Snapshot")
    lines.append("| Axis | Range | Empty/Sparse Gap Bins | Overcrowded Cluster |")
    lines.append("|---|---|---|---|")
    for ax in plan.get("axes", []):
        gaps = [f"{b['rangeText']} (`{b['count']}`)" for b in ax["bins"] if b["status"] in ("EMPTY", "SPARSE")]
        crowd = [f"{b['rangeText']} (`{b['count']}`, {b['pct']}%)" for b in ax["bins"] if b["status"] == "OVERCROWDED"]
        lines.append(
            f"| **{ax['label']}** ({ax['unit']}) | `{ax['min']}..{ax['max']}` | "
            f"{', '.join(gaps) if gaps else '_None_'} | {', '.join(crowd) if crowd else '_Balanced_'} |"
        )
    lines.append("")
    return "\n".join(lines).rstrip() + "\n"


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Analyze Aibo 6D Atlas gaps and build sharded briefs.")
    parser.add_argument("--count", type=int, default=40, help="Total new ideas to request (default: 40)")
    parser.add_argument("--shards", type=int, default=8, help="Number of parallel shards (default: 8)")
    parser.add_argument("--bins", type=int, default=5, help="Histogram bins per axis (default: 5)")
    parser.add_argument("--format", choices=("json", "markdown"), default="json", help="Output format")
    parser.add_argument("--no-dedup", action="store_true", help="Omit full dedupIndex lists")
    parser.add_argument("--out", default="", help="Optional output file path")
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    plan = compute_6d_gap_plan(
        count=args.count,
        shards=args.shards,
        bins=args.bins,
        include_dedup=not args.no_dedup,
    )
    output = (
        render_markdown_brief(plan)
        if args.format == "markdown"
        else json.dumps(plan, ensure_ascii=False, indent=2) + "\n"
    )
    if args.out:
        out_path = Path(args.out).resolve()
        out_path.write_text(output, encoding="utf-8")
    else:
        sys.stdout.write(output)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
