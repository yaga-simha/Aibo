#!/usr/bin/env python3
"""
Aibo — Canonical Meta Layer Loader, Limit Classifier & Schema Validator
Single Python loader consuming meta/*.json without hardcoded personal/domain heuristics.
"""

from __future__ import annotations

import copy
import datetime as dt
import difflib
import hashlib
import json
import math
import re
import threading
from collections import Counter
from pathlib import Path
from typing import Any, TypeGuard


def _as_dict(val: Any) -> dict[str, Any]:
    return val if isinstance(val, dict) else {}


def _as_list(val: Any) -> list[Any]:
    return val if isinstance(val, list) else []

APP_DIR = Path(__file__).resolve().parent
META_DIR = APP_DIR / "meta"

META_FILES = {
    "founderConstraints": "founder_constraints.json",
    "knockouts": "knockouts.json",
    "rubric": "rubric.json",
    "coherenceRules": "coherence_rules.json",
    "ecosystemRules": "ecosystem_rules.json",
    "taxonomy": "taxonomy.json",
    "narrativePolicy": "narrative_policy.json",
}

_META_CACHE_LOCK = threading.RLock()
_META_BUNDLE_CACHE: dict[str, tuple[tuple[tuple[str, int, int], ...], dict[str, Any]]] = {}
_CAPABILITIES_CACHE: dict[str, tuple[tuple[int, int], dict[str, Any]]] = {}


def clear_meta_cache() -> None:
    """Clear in-memory mtime-keyed caches for meta/*.json and capabilities.json."""
    with _META_CACHE_LOCK:
        _META_BUNDLE_CACHE.clear()
        _CAPABILITIES_CACHE.clear()


def get_meta_signature(meta_dir: Path | None = None) -> tuple[tuple[str, int, int], ...]:
    """Return a lightweight (filename, mtime_ns, size) signature for all canonical meta/*.json files."""
    base = (meta_dir or META_DIR).resolve()
    sig: list[tuple[str, int, int]] = []
    for filename in META_FILES.values():
        p = base / filename
        try:
            st = p.stat()
            sig.append((filename, int(st.st_mtime_ns), int(st.st_size)))
        except OSError:
            sig.append((filename, 0, 0))
    return tuple(sig)


def utc_now_iso() -> str:
    return dt.datetime.now(dt.UTC).isoformat(timespec="seconds")


def load_meta_bundle(meta_dir: Path | None = None) -> dict[str, Any]:
    """Read all canonical meta/*.json files with mtime-keyed in-memory caching."""
    base = (meta_dir or META_DIR).resolve()
    dir_key = str(base)
    sig = get_meta_signature(base)
    with _META_CACHE_LOCK:
        cached = _META_BUNDLE_CACHE.get(dir_key)
        if cached is not None and cached[0] == sig:
            return cached[1]
    bundle: dict[str, Any] = {}
    for key, filename in META_FILES.items():
        path = base / filename
        bundle[key] = json.loads(path.read_text(encoding="utf-8"))
    with _META_CACHE_LOCK:
        _META_BUNDLE_CACHE[dir_key] = (sig, bundle)
    return bundle


def load_capabilities(meta_dir: Path | None = None) -> dict[str, Any]:
    """Read machine-readable meta/capabilities.json manifest with mtime-keyed caching."""
    base = (meta_dir or META_DIR).resolve()
    path = base / "capabilities.json"
    dir_key = str(base)
    try:
        st = path.stat()
        sig = (int(st.st_mtime_ns), int(st.st_size))
    except OSError:
        sig = (0, 0)
    with _META_CACHE_LOCK:
        cached = _CAPABILITIES_CACHE.get(dir_key)
        if cached is not None and cached[0] == sig:
            return cached[1]
    data = json.loads(path.read_text(encoding="utf-8"))
    with _META_CACHE_LOCK:
        _CAPABILITIES_CACHE[dir_key] = (sig, data)
    return data


def get_currency_config(meta: dict[str, Any] | None = None) -> dict[str, Any]:
    m = meta or load_meta_bundle()
    cur = m.get("founderConstraints", {}).get("currency", {})
    return {
        "code": str(cur.get("code") or "USD"),
        "symbol": str(cur.get("symbol") or "$"),
        "locale": str(cur.get("locale") or "en-US"),
        "atlasUnit": str(cur.get("atlasUnit") or "$k"),
        "atlasDivisor": float(cur.get("atlasDivisor") or 1000.0),
    }


def get_currency_symbol(meta: dict[str, Any] | None = None) -> str:
    return get_currency_config(meta)["symbol"]


def get_default_profile(meta: dict[str, Any] | None = None) -> dict[str, Any]:
    m = meta or load_meta_bundle()
    return copy.deepcopy(m.get("founderConstraints", {}).get("profileDefaults", {}))


def merge_profile(saved_profile: dict[str, Any] | None = None, meta: dict[str, Any] | None = None) -> dict[str, Any]:
    merged = get_default_profile(meta)
    if isinstance(saved_profile, dict):
        for k, v in saved_profile.items():
            if v is not None:
                merged[k] = v
    return merged


def sanitize_candidate_defaults(meta: dict[str, Any] | None = None) -> dict[str, Any]:
    """Return canonical default values for candidate fields derived from meta/*.json."""
    m = meta or load_meta_bundle()
    fc = m.get("founderConstraints", {})
    rubric_cfg = m.get("rubric", {})
    tax = m.get("taxonomy", {})
    ko_cfg = m.get("knockouts", {})

    unit_econ = copy.deepcopy(fc.get("unitEconDefaults", {}))
    rubric_items = rubric_cfg.get("rubric", [])
    rubric_caps = {item["key"]: int(item["max"]) for item in rubric_items}
    default_scores = {
        item["key"]: round(float(item["max"]) * float(item.get("defaultRatio", 0.65)))
        for item in rubric_items
    }
    default_flags = {
        f["key"]: bool(f.get("default", False))
        for f in tax.get("flagDefinitions", [])
    }
    default_knockouts = {
        k["id"]: True for k in ko_cfg.get("knockouts", [])
    } or {"k1": True, "k2": True, "k3": True, "k4": True, "k5": True}

    cal_policy = rubric_cfg.get("calibrationPolicy", {})
    tracks = tax.get("tracks", ["SaaS & Workflow"])

    return {
        "defaultIdeaKind": cal_policy.get("defaultIdeaKind", "product"),
        "validIdeaKinds": list(cal_policy.get("ideaKinds", ["product", "meta"])),
        "defaultTrack": tracks[0] if tracks else "SaaS & Workflow",
        "validTracks": list(tracks),
        "validReviewStatuses": list(tax.get("reviewStatuses", ["inbox", "shortlisted", "dismissed"])),
        "fourRiskLevels": list(tax.get("fourRiskLevels", ["LOW", "MED", "HIGH"])),
        "knockouts": default_knockouts,
        "flags": default_flags,
        "rubricCaps": rubric_caps,
        "scores": default_scores,
        "econ": {
            "sellPrice": unit_econ.get("sellPrice", 1500),
            "landedBom": unit_econ.get("landedBom", 350),
            "outsourcedMfg": unit_econ.get("outsourcedMfg", 100),
            "pkgShip": unit_econ.get("pkgShip", 50),
            "scrapPct": unit_econ.get("scrapPct", 5),
            "capex": unit_econ.get("capex", 2000),
            "initialInventory": unit_econ.get("initialInventory", 1500),
            "liquidationPct": unit_econ.get("liquidationPct", 50),
            "targetMonthlyUnits": unit_econ.get("targetMonthlyUnits", 5),
        },
        "maxIngestableCapex": float(
            ko_cfg.get("limitPolicy", {}).get(
                "maxIngestableCapex",
                fc.get("capitalBreachCurve", {}).get("maxIngestableCapex", 10000000),
            )
        ),
    }


def _profile_rule_matches(rule: dict[str, Any], active_profile: dict[str, Any]) -> bool:
    when = rule.get("whenProfile")
    if when is None:
        return True
    if not isinstance(when, dict):
        return False
    for field, allowed in when.items():
        if isinstance(allowed, list):
            if active_profile.get(field) not in allowed:
                return False
        elif active_profile.get(field) != allowed:
            return False
    return True


def detect_profile_mismatches(
    candidate: dict[str, Any],
    profile: dict[str, Any] | None = None,
    meta: dict[str, Any] | None = None,
) -> list[dict[str, str]]:
    m = meta or load_meta_bundle()
    active_profile = merge_profile(profile, m)
    flags = _as_dict(candidate.get("flags"))
    rules = m.get("founderConstraints", {}).get("profileMismatchRules", [])
    mismatches: list[dict[str, str]] = []
    for rule in rules:
        flag_key = rule.get("flag")
        if not flag_key or not bool(flags.get(flag_key, False)):
            continue
        if _profile_rule_matches(rule, active_profile):
            mismatches.append({"flag": flag_key, "message": str(rule.get("message") or flag_key)})
    return mismatches


def classify_limit_status(
    candidate: dict[str, Any],
    profile: dict[str, Any] | None = None,
    meta: dict[str, Any] | None = None,
) -> tuple[str, list[str]]:
    """
    Dynamically classify IN_LIMITS vs OUT_OF_LIMITS from candidate + active profile.
    """
    m = meta or load_meta_bundle()
    active_profile = merge_profile(profile, m)
    ko_cfg = m.get("knockouts", {})
    fc = m.get("founderConstraints", {})
    limit_policy = ko_cfg.get("limitPolicy", {})
    baseline_cap = float(fc.get("capitalBreachCurve", {}).get("baselineCap", 25000))

    reasons: list[str] = []

    ko = _as_dict(candidate.get("knockouts"))
    ko_ids = [item["id"] for item in ko_cfg.get("knockouts", [])] or ["k1", "k2", "k3", "k4", "k5"]
    if limit_policy.get("requireAllKnockoutsPass", True):
        if any(not bool(ko.get(k, True)) for k in ko_ids):
            reasons.append("KNOCKOUT_FAILED")

    if limit_policy.get("requireZeroProfileMismatches", True):
        if detect_profile_mismatches(candidate, active_profile, m):
            reasons.append("PROFILE_MISMATCH")

    econ = _as_dict(candidate.get("econ"))
    try:
        capex = float(econ.get("capex") or 0)
    except (TypeError, ValueError):
        capex = 0.0
    try:
        initial_inv = float(econ.get("initialInventory") or 0)
    except (TypeError, ValueError):
        initial_inv = 0.0

    max_capex = float(limit_policy.get("maxInLimitCapex", baseline_cap))
    max_car = float(limit_policy.get("maxInLimitCapitalAtRisk", baseline_cap))

    if capex > max_capex:
        reasons.append("CAPEX_ABOVE_CAP")
    if (capex + initial_inv) > max_car:
        reasons.append("CAPITAL_AT_RISK_ABOVE_CAP")

    raw_reasons = _as_list(candidate.get("limitReasons"))
    if candidate.get("outOfLimits") is True or "EXPLICIT_OUT_OF_LIMITS" in raw_reasons:
        reasons.append("EXPLICIT_OUT_OF_LIMITS")

    return ("OUT_OF_LIMITS", reasons) if reasons else ("IN_LIMITS", [])


def infer_links_and_sequence(
    cand: dict[str, Any],
    meta: dict[str, Any] | None = None,
) -> list[tuple[str, str, int, str]]:
    """Infer ecosystem links and integration sequence from meta/ecosystem_rules.json."""
    m = meta or load_meta_bundle()
    eco_rules = m.get("ecosystemRules", {})

    text = " ".join([
        str(cand.get("name") or ""),
        str(cand.get("track") or ""),
        str(cand.get("parametricCell") or ""),
        str(cand.get("whatItIs") or ""),
        str(cand.get("buyer") or ""),
        str(cand.get("blackbox") or ""),
        str(cand.get("moat") or ""),
        str((cand.get("dossier") or {}).get("physicalForm") or ""),
    ]).lower()

    dossier = _as_dict(cand.get("dossier"))
    seq_templates = eco_rules.get("integrationSequenceTemplates", {})
    if not isinstance(dossier.get("integrationSequence"), list) or not dossier.get("integrationSequence"):
        mech_kws = seq_templates.get("mechanicalKeywords", [])
        is_mech = any(w in text for w in mech_kws)
        template_key = "mechanical" if is_mech else "hybrid"
        dossier["integrationSequence"] = copy.deepcopy(seq_templates.get(template_key, []))
        cand["dossier"] = dossier

    links: list[tuple[str, str, int, str]] = []
    seen_pairs: set[tuple[str, str]] = set()

    def _add(entity_id: str, relation: str, step: int, note: str) -> None:
        key = (entity_id, relation)
        if entity_id and key not in seen_pairs:
            seen_pairs.add(key)
            links.append((entity_id, relation, int(step), note))

    for rule in eco_rules.get("linkingRules", []):
        kws = rule.get("keywords", [])
        if any(w in text for w in kws):
            for lk in rule.get("links", []):
                _add(
                    str(lk.get("entityId") or ""),
                    str(lk.get("relation") or "supplier").lower(),
                    int(lk.get("sequenceStep") or 1),
                    str(lk.get("roleNote") or ""),
                )

    supply_rels = {"supplier", "vendor", "distributor"}
    demand_rels = {"buyer", "integrator"}
    if not any(rel in supply_rels for _, rel, _, _ in links):
        for lk in eco_rules.get("fallbackSupplyLinks", []):
            _add(
                str(lk.get("entityId") or ""),
                str(lk.get("relation") or "supplier").lower(),
                int(lk.get("sequenceStep") or 1),
                str(lk.get("roleNote") or ""),
            )
    if not any(rel in demand_rels for _, rel, _, _ in links):
        for lk in eco_rules.get("fallbackDemandLinks", []):
            _add(
                str(lk.get("entityId") or ""),
                str(lk.get("relation") or "integrator").lower(),
                int(lk.get("sequenceStep") or 4),
                str(lk.get("roleNote") or ""),
            )

    return links


def normalize_title(name: str) -> str:
    cleaned = re.sub(r"\[[^\]]*\]", "", str(name or ""))
    return re.sub(r"[^a-z0-9]+", "", cleaned.lower())


def normalize_entity_key(name: str, role: str) -> tuple[str, str]:
    clean_name = re.sub(r"[^a-z0-9]+", " ", str(name or "").lower()).strip()
    clean_role = str(role or "Supplier").strip().lower()
    return (clean_name, clean_role)


def slugify_idea_id(name: str, idea_kind: str = "product") -> str:
    prefix = "meta-" if idea_kind == "meta" else "cand-"
    slug = re.sub(r"[^a-z0-9]+", "-", str(name or "").lower()).strip("-")
    if not slug:
        slug = f"idea-{int(dt.datetime.now(dt.UTC).timestamp())}"
    if not re.match(r"^(cand|meta|ref)-", slug):
        slug = f"{prefix}{slug}"
    return slug[:64].rstrip("-")


def slugify_entity_id(name: str, role: str | None = None) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", str(name or "").lower()).strip("-")
    if not slug:
        slug = f"entity-{int(dt.datetime.now(dt.UTC).timestamp())}"
    if not slug.startswith(("ent-", "b-")):
        slug = f"ent-{slug}"
    return slug[:64].rstrip("-")


DEFAULT_RESOURCE_POLICY: dict[str, Any] = {
    "version": "1.0.0",
    "enforceOnIngest": True,
    "requireCapexItemsWhenCapexPositive": True,
    "requireBomItemsWhenBomPositive": True,
    "allowLegacyWithoutResources": True,
    "reconcileIngestMaxDeltaRatio": 0.20,
    "reconcileIngestMinTolerance": 100,
    "reconcileIngestBomMinTolerance": 50,
    "coherenceWarnDeltaRatio": 0.05,
    "coherenceWarnMinTolerance": 50,
    "coherenceWarnBomMinTolerance": 25,
    "validCategories": ["equipment", "raw_material", "component", "working_capital"],
    "validExpenseGroups": ["capex", "bom", "working_capital"],
}

_RESOURCE_CATEGORY_ALIASES: dict[str, str] = {
    "equipment": "equipment",
    "capex": "equipment",
    "tooling": "equipment",
    "fixture": "equipment",
    "instrument": "equipment",
    "raw_material": "raw_material",
    "raw material": "raw_material",
    "raw-material": "raw_material",
    "material": "raw_material",
    "raw": "raw_material",
    "stock": "raw_material",
    "sheet": "raw_material",
    "billet": "raw_material",
    "component": "component",
    "part": "component",
    "module": "component",
    "ots": "component",
    "electronics": "component",
    "fastener": "component",
    "subscription": "component",
    "service": "component",
    "working_capital": "working_capital",
    "working capital": "working_capital",
    "working-capital": "working_capital",
    "inventory": "working_capital",
    "workingcapital": "working_capital",
    "buffer": "working_capital",
    "facility": "facility",
    "warehouse": "facility",
    "lab": "facility",
    "workshop": "facility",
    "space": "facility",
    "capital_facility": "capital_facility",
    "credit_line": "capital_facility",
    "loan": "capital_facility",
    "lease": "capital_facility",
    "financing": "capital_facility",
    "capital": "capital_facility",
    "grant_credit": "grant_credit",
    "grant": "grant_credit",
    "subsidy": "grant_credit",
    "cloud_credit": "grant_credit",
    "rebate": "grant_credit",
    "payment_rail": "payment_rail",
    "payment": "payment_rail",
    "escrow": "payment_rail",
    "billing": "payment_rail",
    "merchant": "payment_rail",
    "software_api": "software_api",
    "software": "software_api",
    "saas": "software_api",
    "api": "software_api",
    "sdk": "software_api",
    "cloud": "software_api",
    "dataset": "software_api",
    "tool": "software_api",
    "service_capability": "service_capability",
    "logistics": "service_capability",
    "3pl": "service_capability",
    "fulfillment": "service_capability",
    "machining": "service_capability",
    "consulting": "service_capability",
    "certification": "certification",
    "cert": "certification",
    "audit": "certification",
    "compliance": "certification",
    "insurance": "certification",
    "baa": "certification",
    "license": "certification",
}


def get_resource_policy(meta: dict[str, Any] | None = None) -> dict[str, Any]:
    """Return resourcePolicy from meta/founder_constraints.json overlaid on safe defaults."""
    m = meta or load_meta_bundle()
    fc = m.get("founderConstraints", {}) if isinstance(m, dict) else {}
    raw_pol = fc.get("resourcePolicy") if isinstance(fc, dict) else None
    merged = copy.deepcopy(DEFAULT_RESOURCE_POLICY)
    if isinstance(raw_pol, dict):
        for k, v in raw_pol.items():
            if v is not None:
                merged[k] = copy.deepcopy(v)
    return merged


def canonicalize_resource_category(category: Any, default: str = "component") -> str:
    raw = str(category or "").strip().lower()
    if not raw:
        return default
    if raw in _RESOURCE_CATEGORY_ALIASES:
        return _RESOURCE_CATEGORY_ALIASES[raw]
    norm = re.sub(r"[\s\-]+", "_", raw)
    if norm in _RESOURCE_CATEGORY_ALIASES:
        return _RESOURCE_CATEGORY_ALIASES[norm]
    return default


def infer_resource_domain(category: Any, explicit_domain: Any = "") -> str:
    exp = str(explicit_domain or "").strip().lower()
    if exp in ("physical", "financial", "digital", "operational"):
        return exp
    cat = canonicalize_resource_category(category, default="component")
    if cat in ("working_capital", "capital_facility", "grant_credit", "payment_rail"):
        return "financial"
    if cat == "software_api":
        return "digital"
    if cat in ("service_capability", "certification"):
        return "operational"
    return "physical"


def classify_entity_role_group(role: Any, meta: dict[str, Any] | None = None) -> str:
    r = str(role or "").strip()
    m = meta or load_meta_bundle()
    groups = (m.get("ecosystemRules") or {}).get("roleGroups") if isinstance(m, dict) else None
    if isinstance(groups, dict):
        for gkey in ("demand", "finance", "supply_chain", "enabling", "supply"):
            members = groups.get(gkey)
            if isinstance(members, list) and r in members:
                return gkey
    low = r.lower()
    if low in ("buyer", "customer", "client"):
        return "demand"
    if low in ("financial provider", "financial_provider", "lender", "investor"):
        return "finance"
    if low in ("supply chain manager", "supply_chain_manager"):
        return "supply_chain"
    if low in ("partner", "advisor", "auditor"):
        return "enabling"
    return "supply"


def normalize_capability_key(name: Any, direction: Any = "provides") -> str:
    d = str(direction or "provides").strip().lower()
    clean_dir = "needs" if d == "needs" else "provides"
    clean_name = re.sub(r"[^a-z0-9]+", " ", str(name or "").lower()).strip()
    return f"{clean_dir}::{clean_name}"


VALID_DATA_PROVENANCES = ("ai_ballpark", "url_scraped", "vendor_quote", "buyer_confirmed")
PROVENANCE_RANK = {
    "ai_ballpark": 0,
    "url_scraped": 1,
    "vendor_quote": 2,
    "buyer_confirmed": 3,
}


def normalize_data_provenance(value: Any, default: str = "ai_ballpark") -> str:
    raw = str(value or "").strip().lower().replace("-", "_").replace(" ", "_")
    if raw in VALID_DATA_PROVENANCES:
        return raw
    return default


def has_source_urls(sources: Any) -> bool:
    if isinstance(sources, str):
        try:
            sources = json.loads(sources)
        except Exception:
            return ("http://" in sources) or ("https://" in sources)
    if not isinstance(sources, list):
        return False
    for item in sources:
        if isinstance(item, str):
            s = item.strip()
            if "http://" in s or "https://" in s:
                return True
        elif isinstance(item, dict):
            u = str(item.get("url") or "").strip()
            if "http://" in u or "https://" in u:
                return True
    return False


_FAMILY_ACRONYMS: dict[str, str] = {
    "api": "API", "sdk": "SDK", "cli": "CLI", "psu": "PSU", "mcu": "MCU",
    "sbc": "SBC", "usb": "USB", "lan": "LAN", "dc": "DC", "ac": "AC",
    "led": "LED", "pcb": "PCB", "cnc": "CNC", "daq": "DAQ", "gpu": "GPU",
    "cpu": "CPU", "ssd": "SSD", "ram": "RAM", "saas": "SaaS", "llm": "LLM",
    "ai": "AI", "iot": "IoT", "ots": "OTS", "qa": "QA", "sql": "SQL",
    "db": "DB", "cdn": "CDN", "ssl": "SSL", "ip": "IP", "poe": "PoE",
}

_FAMILY_NOISE_TOKENS: set[str] = {
    "commercial", "industrial", "ots", "cots", "linux", "ubuntu", "cloud",
    "sealed", "compact", "desktop", "handheld", "portable", "standard",
    "with", "for", "and", "the", "of", "in", "on", "to", "a", "an",
    "unit", "module", "kit", "box", "set", "type", "grade", "series",
    "class", "high", "low", "smart", "digital", "auto", "automated",
    "local", "native", "dedicated", "programmable", "managed", "basic",
}


def canonicalize_resource_family(name: Any, category: Any = "component") -> tuple[str, str]:
    """
    Collapse noisy resource variants into deterministic canonical families:
    returns (family_key, family_name). Must stay in 100% parity with Engine.canonicalizeResourceFamily().
    """
    raw = str(name or "").strip()
    cat = canonicalize_resource_category(category, default="component")
    low = raw.lower()
    s = re.sub(r"\([^)]*\)", " ", low)
    s = re.sub(r"\bpower\s+suppl(?:y|ies)\b", "psu", s)
    s = re.sub(r"\bmicrocontroller\b", "mcu", s)
    s = re.sub(r"\balumin(?:ium|um)\b|\balum\b", "aluminum", s)
    s = re.sub(r"\bmini[-\s]?pc\b", "mini pc", s)

    g = s
    g = re.sub(r"\bip\d{2}[a-z]?\b", " ", g)
    g = re.sub(r"\b\d+(?:\.\d+)?\s*(?:-?\s*in(?:ch)?|mm|cm|m|ft|kg|g|l|ml|w|va|mah|ah|v|mv|a|ma|gb|tb|mb|mp|bit|ch|pin|hr|mo|yr)\b", " ", g)
    g = re.sub(r"\b\d+\s*[-x×/]\s*\d+[a-z]*\b", " ", g)
    g = re.sub(r"\b\d+(?:\.\d+)?\b", " ", g)
    g = re.sub(r"[^a-z0-9]+", " ", g).strip()
    tokens = [t for t in g.split() if len(t) > 1 and t not in _FAMILY_NOISE_TOKENS]
    if not tokens:
        clean = re.sub(r"[^a-z0-9]+", " ", low).strip()
        return (f"{cat}::{clean or 'item'}", raw or "Unnamed Resource")
    uniq_ordered = list(dict.fromkeys(tokens))[:5]
    sorted_key_tokens = sorted(set(uniq_ordered))
    fkey = f"{cat}::{'-'.join(sorted_key_tokens)}"
    display = " ".join(_FAMILY_ACRONYMS.get(t, t.capitalize()) for t in uniq_ordered)
    return (fkey, display)


def normalize_resource_key(name: Any, category: Any = "component") -> str:
    clean_name = re.sub(r"[^a-z0-9]+", " ", str(name or "").lower()).strip()
    clean_cat = canonicalize_resource_category(category, default="component")
    return f"{clean_cat}::{clean_name}"


def slugify_resource_id(name: Any, category: Any = "component") -> str:
    norm_key = normalize_resource_key(name, category)
    base = re.sub(r"[^a-z0-9]+", "-", str(name or "").lower()).strip("-")
    base = base[:48].rstrip("-") or "item"
    hash6 = hashlib.sha1(norm_key.encode("utf-8")).hexdigest()[:6]
    return f"res-{base}-{hash6}"


def _clean_num(val: float) -> int | float:
    return int(val) if float(val).is_integer() else float(val)


def _normalize_resource_item(item: Any, default_category: str) -> dict[str, Any] | None:
    if not isinstance(item, dict):
        return None
    name = str(item.get("name") or item.get("itemName") or item.get("item_name") or "").strip()
    if not name:
        return None

    cat = canonicalize_resource_category(
        item.get("category") or item.get("resourceType") or item.get("resource_type"),
        default=default_category,
    )
    norm_key = normalize_resource_key(name, cat)
    raw_rid = str(item.get("resourceId") or item.get("resource_id") or "").strip()
    rid = raw_rid if re.match(r"^res-[a-z0-9-]+$", raw_rid) else slugify_resource_id(name, cat)

    raw_qty = item.get("qty")
    qty = float(raw_qty) if (_is_finite_number(raw_qty) and float(raw_qty) > 0) else 1.0

    raw_cost = None
    for k in ("unitCost", "unit_cost"):
        if k in item:
            raw_cost = item.get(k)
            break
    unit_cost = float(raw_cost) if (_is_finite_number(raw_cost) and float(raw_cost) >= 0) else 0.0

    raw_salv = item.get("salvagePct") if "salvagePct" in item else item.get("salvage_pct")
    salvage_pct = float(raw_salv) if (_is_finite_number(raw_salv) and 0.0 <= float(raw_salv) <= 100.0) else 50.0

    raw_total = None
    for k in ("lineTotal", "line_total", "total"):
        if k in item:
            raw_total = item.get(k)
            break
    line_total = round(float(raw_total)) if (_is_finite_number(raw_total) and float(raw_total) >= 0) else round(qty * unit_cost)

    raw_ots = item.get("isOts") if "isOts" in item else item.get("is_ots")
    is_ots = True if raw_ots is None else bool(raw_ots)

    return {
        "resourceId": rid,
        "normalizedKey": norm_key,
        "name": name,
        "category": cat,
        "spec": str(item.get("spec") or "").strip(),
        "qty": _clean_num(qty),
        "unit": str(item.get("unit") or "pcs").strip() or "pcs",
        "unitCost": _clean_num(unit_cost),
        "lineTotal": line_total,
        "isOts": is_ots,
        "salvagePct": _clean_num(salvage_pct),
        "sourceUrl": str(item.get("sourceUrl") or item.get("source_url") or "").strip(),
        "supplierHint": str(item.get("supplierHint") or item.get("supplier_hint") or "").strip(),
        "notes": str(item.get("notes") or "").strip(),
    }


def normalize_idea_resources(
    cand: Any,
    meta: dict[str, Any] | None = None,
) -> dict[str, list[dict[str, Any]]]:
    """Normalize cand.resources (or top-level resource list aliases) into canonical groups."""
    if not isinstance(cand, dict):
        return {"capexItems": [], "bomItems": [], "workingCapitalItems": []}

    raw_res = cand.get("resources")
    container = raw_res if isinstance(raw_res, dict) else cand

    def _pick_list(keys: tuple[str, ...]) -> list[Any]:
        for k in keys:
            val = container.get(k)
            if isinstance(val, list):
                return val
        return []

    capex_raw = _pick_list(("capexItems", "capex_items", "equipment"))
    bom_raw = _pick_list(("bomItems", "bom_items", "materials"))
    wc_raw = _pick_list(("workingCapitalItems", "working_capital_items", "initialInventoryItems"))

    capex_items = [x for x in (_normalize_resource_item(it, "equipment") for it in capex_raw) if x is not None]
    bom_items = [x for x in (_normalize_resource_item(it, "component") for it in bom_raw) if x is not None]
    wc_items = [x for x in (_normalize_resource_item(it, "working_capital") for it in wc_raw) if x is not None]

    return {
        "capexItems": capex_items,
        "bomItems": bom_items,
        "workingCapitalItems": wc_items,
    }


def compute_expense_breakdown(
    cand: Any,
    profile: dict[str, Any] | None = None,
    meta: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Compute CapEx vs recurring per-unit BoM vs working capital breakdown and econ reconciliation."""
    m = meta or load_meta_bundle()
    policy = get_resource_policy(m)
    fc = m.get("founderConstraints", {}) if isinstance(m, dict) else {}
    ue_def = fc.get("unitEconDefaults", {}) if isinstance(fc, dict) else {}
    default_scrap = float(ue_def.get("scrapPct", 5))
    default_liq = float(ue_def.get("liquidationPct", 50))

    c = cand if isinstance(cand, dict) else {}
    econ = _as_dict(c.get("econ"))
    resources = normalize_idea_resources(c, meta=m)
    ue = compute_unit_economics(econ, profile=profile, meta=m)

    econ_capex = max(0.0, float(econ.get("capex") or 0))
    econ_bom = max(0.0, float(econ.get("landedBom") or 0))
    econ_mfg = max(0.0, float(econ.get("outsourcedMfg") or 0))
    econ_pkg = max(0.0, float(econ.get("pkgShip") or 0))
    scrap_pct = _clamp_num(econ.get("scrapPct"), 0.0, 50.0, default_scrap)
    econ_inv = max(0.0, float(econ.get("initialInventory") or 0))
    liq_pct = _clamp_num(econ.get("liquidationPct"), 0.0, 100.0, default_liq)
    target_units = max(0.0, float(econ.get("targetMonthlyUnits") or 0))
    sell_price = max(0.0, float(econ.get("sellPrice") or 0))

    capex_items = resources["capexItems"]
    bom_items = resources["bomItems"]
    wc_items = resources["workingCapitalItems"]

    capex_itemized = len(capex_items) > 0
    capex_itemized_total = round(sum(float(it["lineTotal"]) for it in capex_items))
    capex_effective_total = capex_itemized_total if capex_itemized else round(econ_capex)
    capex_delta = round(capex_itemized_total - econ_capex) if capex_itemized else 0
    capex_salvageable = (
        round(sum((float(it["lineTotal"]) * float(it["salvagePct"])) / 100.0 for it in capex_items))
        if capex_itemized
        else round((econ_capex * liq_pct) / 100.0)
    )

    bom_itemized = len(bom_items) > 0
    itemized_bom_total = round(sum(float(it["lineTotal"]) for it in bom_items))
    raw_material_total = round(sum(float(it["lineTotal"]) for it in bom_items if it["category"] == "raw_material"))
    component_total = round(sum(float(it["lineTotal"]) for it in bom_items if it["category"] != "raw_material"))
    bom_delta = round(itemized_bom_total - econ_bom) if bom_itemized else 0
    direct_cost = econ_bom + econ_mfg + econ_pkg
    scrap_warranty = round((direct_cost * scrap_pct) / 100.0, 2)
    monthly_bom_run_rate = round((itemized_bom_total if bom_itemized else econ_bom) * target_units)
    monthly_variable_spend = round(float(ue["variableCost"]) * target_units)

    wc_itemized = len(wc_items) > 0
    wc_itemized_total = round(sum(float(it["lineTotal"]) for it in wc_items))
    wc_delta = round(wc_itemized_total - econ_inv) if wc_itemized else 0

    missing_groups: list[str] = []
    if len(capex_items) == 0 and econ_capex > 0:
        missing_groups.append("capexItems")
    if len(bom_items) == 0 and econ_bom > 0:
        missing_groups.append("bomItems")
    if len(wc_items) == 0 and econ_inv > 0:
        missing_groups.append("workingCapitalItems")

    has_any = capex_itemized or bom_itemized or wc_itemized
    is_legacy_fallback = not has_any

    warn_ratio = float(policy.get("coherenceWarnDeltaRatio", 0.05))
    warn_min_capex = float(policy.get("coherenceWarnMinTolerance", 50))
    warn_min_bom = float(policy.get("coherenceWarnBomMinTolerance", 25))

    capex_exceeds_warn = capex_itemized and abs(capex_delta) > max(warn_min_capex, warn_ratio * max(1.0, econ_capex))
    bom_exceeds_warn = bom_itemized and abs(bom_delta) > max(warn_min_bom, warn_ratio * max(1.0, econ_bom))
    wc_exceeds_warn = wc_itemized and abs(wc_delta) > max(warn_min_capex, warn_ratio * max(1.0, econ_inv))
    has_delta_warn = capex_exceeds_warn or bom_exceeds_warn or wc_exceeds_warn

    if is_legacy_fallback:
        rec_status = "LEGACY_FALLBACK"
    elif has_delta_warn:
        rec_status = "DELTA_WARN"
    elif missing_groups:
        rec_status = "PARTIAL_ITEMIZED"
    else:
        rec_status = "RECONCILED"

    return {
        "resources": resources,
        "oneTimeCapex": {
            "items": capex_items,
            "itemCount": len(capex_items),
            "isItemized": capex_itemized,
            "itemizedTotal": capex_itemized_total,
            "econCapex": round(econ_capex),
            "effectiveTotal": capex_effective_total,
            "delta": capex_delta,
            "salvageable": capex_salvageable,
            "paybackMonths": ue["capexPaybackMonths"],
        },
        "recurringPerUnit": {
            "items": bom_items,
            "itemCount": len(bom_items),
            "isItemized": bom_itemized,
            "itemizedBomTotal": itemized_bom_total,
            "rawMaterialTotal": raw_material_total,
            "componentTotal": component_total,
            "econLandedBom": round(econ_bom),
            "bomDelta": bom_delta,
            "outsourcedMfg": round(econ_mfg),
            "pkgShip": round(econ_pkg),
            "scrapPct": _clean_num(scrap_pct),
            "scrapWarranty": scrap_warranty,
            "variableCost": ue["variableCost"],
            "sellPrice": round(sell_price),
            "contributionMargin": ue["contributionMargin"],
            "grossMarginPct": ue["grossMarginPct"],
            "targetMonthlyUnits": _clean_num(target_units),
            "monthlyBomRunRate": monthly_bom_run_rate,
            "monthlyVariableSpend": monthly_variable_spend,
        },
        "workingCapital": {
            "items": wc_items,
            "itemCount": len(wc_items),
            "isItemized": wc_itemized,
            "itemizedTotal": wc_itemized_total,
            "econInitialInventory": round(econ_inv),
            "delta": wc_delta,
            "liquidationPct": _clean_num(liq_pct),
            "totalCapitalAtRisk": round(econ_capex + econ_inv),
            "recoverable": ue["recoverableAmount"],
            "maxUnrecoverableLoss": ue["maxUnrecoverableLoss"],
        },
        "reconciliation": {
            "status": rec_status,
            "isLegacyFallback": is_legacy_fallback,
            "capexDelta": capex_delta,
            "bomDelta": bom_delta,
            "workingCapitalDelta": wc_delta,
            "capexExceedsWarn": capex_exceeds_warn,
            "bomExceedsWarn": bom_exceeds_warn,
            "workingCapitalExceedsWarn": wc_exceeds_warn,
            "missingGroups": missing_groups,
        },
        "isLegacyFallback": is_legacy_fallback,
        "missingGroups": missing_groups,
        "totalItemCount": len(capex_items) + len(bom_items) + len(wc_items),
    }


def build_resource_repository(
    candidates: list[dict[str, Any]] | None,
    resources_catalog: list[dict[str, Any]] | None = None,
    meta: dict[str, Any] | None = None,
) -> list[dict[str, Any]]:
    """Aggregate normalized cross-project resources and distinct dependent idea counts."""
    m = meta or load_meta_bundle()
    catalog_by_nkey: dict[str, dict[str, Any]] = {}
    catalog_by_id: dict[str, dict[str, Any]] = {}
    for entry in resources_catalog or []:
        if not isinstance(entry, dict):
            continue
        eid = str(entry.get("id") or "").strip()
        nkey = str(entry.get("normalizedKey") or "").strip()
        if not nkey and entry.get("name"):
            nkey = normalize_resource_key(entry.get("name"), entry.get("category", "component"))
        if nkey:
            catalog_by_nkey[nkey] = entry
        if eid:
            catalog_by_id[eid] = entry

    repo: dict[str, dict[str, Any]] = {}
    for cand in candidates or []:
        if not isinstance(cand, dict):
            continue
        cid = str(cand.get("id") or "").strip()
        if not cid:
            continue
        norm_res = normalize_idea_resources(cand, meta=m)
        groups = (
            ("capex", norm_res["capexItems"]),
            ("bom", norm_res["bomItems"]),
            ("working_capital", norm_res["workingCapitalItems"]),
        )
        for group_key, items in groups:
            for item in items:
                nkey = item["normalizedKey"]
                cat_entry = catalog_by_nkey.get(nkey) or catalog_by_id.get(item["resourceId"])
                rid = str(cat_entry["id"]) if (cat_entry and cat_entry.get("id")) else item["resourceId"]
                if nkey not in repo:
                    if cat_entry:
                        cat_uc = cat_entry.get("unitCost")
                        repo[nkey] = {
                            "id": rid,
                            "name": str(cat_entry.get("name") or item["name"]),
                            "normalizedKey": nkey,
                            "category": canonicalize_resource_category(cat_entry.get("category"), default=item["category"]),
                            "spec": str(cat_entry.get("spec") or item["spec"]),
                            "unit": str(cat_entry.get("unit") or item["unit"] or "pcs"),
                            "unitCost": _clean_num(float(cat_uc or item["unitCost"] or 0)),
                            "sourceUrl": str(cat_entry.get("sourceUrl") or item["sourceUrl"]),
                            "supplierHint": str(cat_entry.get("supplierHint") or item["supplierHint"]),
                            "salvageable": bool(cat_entry.get("salvageable", float(item["salvagePct"]) > 0)),
                            "notes": str(cat_entry.get("notes") or item["notes"]),
                            "_ideaIds": set(),
                            "_groupIdeaIds": {"capex": set(), "bom": set(), "working_capital": set()},
                            "updatedAt": str(cat_entry.get("updatedAt") or ""),
                        }
                    else:
                        repo[nkey] = {
                            "id": rid,
                            "name": item["name"],
                            "normalizedKey": nkey,
                            "category": item["category"],
                            "spec": item["spec"],
                            "unit": item["unit"],
                            "unitCost": item["unitCost"],
                            "sourceUrl": item["sourceUrl"],
                            "supplierHint": item["supplierHint"],
                            "salvageable": bool(float(item["salvagePct"]) > 0),
                            "notes": item["notes"],
                            "_ideaIds": set(),
                            "_groupIdeaIds": {"capex": set(), "bom": set(), "working_capital": set()},
                            "updatedAt": str(cand.get("ingestedAt") or ""),
                        }
                rec = repo[nkey]
                rec["_ideaIds"].add(cid)
                rec["_groupIdeaIds"][group_key].add(cid)
                if not rec["spec"] and item["spec"]:
                    rec["spec"] = item["spec"]
                if not rec["sourceUrl"] and item["sourceUrl"]:
                    rec["sourceUrl"] = item["sourceUrl"]
                if not rec["supplierHint"] and item["supplierHint"]:
                    rec["supplierHint"] = item["supplierHint"]
                if not rec["notes"] and item["notes"]:
                    rec["notes"] = item["notes"]
                if float(rec["unitCost"] or 0) <= 0 and float(item["unitCost"] or 0) > 0:
                    rec["unitCost"] = item["unitCost"]

    for entry in resources_catalog or []:
        if not isinstance(entry, dict):
            continue
        is_standalone = bool(entry.get("isStandalone") or entry.get("is_standalone"))
        if not is_standalone:
            continue
        cat = canonicalize_resource_category(entry.get("category"), default="component")
        nkey = str(entry.get("normalizedKey") or "").strip() or normalize_resource_key(entry.get("name"), cat)
        if nkey in repo:
            repo[nkey]["isStandalone"] = True
            if entry.get("resourceDomain"):
                repo[nkey]["resourceDomain"] = infer_resource_domain(cat, entry.get("resourceDomain"))
            if entry.get("equivalenceClassId"):
                repo[nkey]["equivalenceClassId"] = str(entry.get("equivalenceClassId") or "")
            if isinstance(entry.get("tags"), list) and entry["tags"]:
                repo[nkey]["tags"] = list(entry["tags"])
            if isinstance(entry.get("providerEntityIds"), list) and entry["providerEntityIds"]:
                repo[nkey]["providerEntityIds"] = list(entry["providerEntityIds"])
            continue
        eid = str(entry.get("id") or "").strip() or slugify_resource_id(entry.get("name") or "Resource", cat)
        repo[nkey] = {
            "id": eid,
            "name": str(entry.get("name") or "Unnamed Resource"),
            "normalizedKey": nkey,
            "category": cat,
            "resourceDomain": infer_resource_domain(cat, entry.get("resourceDomain") or entry.get("resource_domain")),
            "equivalenceClassId": str(entry.get("equivalenceClassId") or entry.get("equivalence_class_id") or ""),
            "isStandalone": True,
            "tags": list(entry.get("tags") or []),
            "providerEntityIds": list(entry.get("providerEntityIds") or []),
            "spec": str(entry.get("spec") or ""),
            "unit": str(entry.get("unit") or "pcs"),
            "unitCost": _clean_num(float(entry.get("unitCost") or 0)),
            "sourceUrl": str(entry.get("sourceUrl") or ""),
            "supplierHint": str(entry.get("supplierHint") or ""),
            "salvageable": bool(entry.get("salvageable", True)),
            "notes": str(entry.get("notes") or ""),
            "_ideaIds": set(),
            "_groupIdeaIds": {"capex": set(), "bom": set(), "working_capital": set()},
            "updatedAt": str(entry.get("updatedAt") or ""),
        }

    out: list[dict[str, Any]] = []
    for rec in repo.values():
        dep_ids = sorted(rec.pop("_ideaIds"))
        grp = rec.pop("_groupIdeaIds")
        if not dep_ids and not rec.get("isStandalone"):
            continue
        fam_key, fam_name = canonicalize_resource_family(rec["name"], rec["category"])
        rec["familyKey"] = fam_key
        rec["familyName"] = fam_name
        rec.setdefault("resourceDomain", infer_resource_domain(rec["category"]))
        rec.setdefault("equivalenceClassId", "")
        rec.setdefault("isStandalone", False)
        rec.setdefault("tags", [])
        rec.setdefault("providerEntityIds", [])
        rec["dependentCount"] = len(dep_ids)
        rec["dependentIdeaIds"] = dep_ids
        rec["usageBreakdown"] = {
            "capexCount": len(grp["capex"]),
            "bomCount": len(grp["bom"]),
            "workingCapitalCount": len(grp["working_capital"]),
        }
        out.append(rec)

    out.sort(key=lambda r: (-int(r["dependentCount"]), str(r["name"]).lower(), str(r["id"])))
    return out


def _is_finite_number(val: Any) -> TypeGuard[int | float | str]:
    if isinstance(val, bool) or val is None:
        return False
    try:
        f = float(val)
        return math.isfinite(f)
    except (TypeError, ValueError):
        return False


def _clamp_num(val: Any, lo: float, hi: float, default: float) -> float:
    if not _is_finite_number(val):
        return default
    return max(lo, min(hi, float(val)))


def _extract_narrative_text(candidate: dict[str, Any], field_path: str) -> str:
    """Extract and normalize a string or string-list field via dotted path."""
    cur: Any = candidate
    for part in str(field_path or "").split("."):
        if not isinstance(cur, dict) or part not in cur:
            return ""
        cur = cur[part]
    if isinstance(cur, list):
        return " ".join(s for s in (("" if x is None else str(x)).strip() for x in cur) if s)
    if cur is None:
        return ""
    return str(cur).strip()


def evaluate_narrative_policy(
    candidate: dict[str, Any],
    meta: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Check candidate against meta/narrative_policy.json plain-English length thresholds."""
    m = meta or load_meta_bundle()
    policy = m.get("narrativePolicy", {}) if isinstance(m, dict) else {}
    field_rules = policy.get("fieldRules", {}) if isinstance(policy, dict) else {}

    issues: list[str] = []
    violations: list[dict[str, Any]] = []
    for field_key, rule in field_rules.items():
        if not isinstance(rule, dict):
            continue
        field_path = str(rule.get("path") or field_key)
        text = _extract_narrative_text(candidate, field_path)
        length = len(text)
        min_len = rule.get("minLength")
        max_len = rule.get("maxLength")
        if min_len is not None and length < int(min_len):
            issues.append(f"{field_path} ({length} < min {int(min_len)} chars)")
            violations.append({"field": field_path, "length": length, "minLength": int(min_len)})
        if max_len is not None and length > int(max_len):
            issues.append(f"{field_path} ({length} > max {int(max_len)} chars)")
            violations.append({"field": field_path, "length": length, "maxLength": int(max_len)})

    return {"ok": len(issues) == 0, "issues": issues, "violations": violations}


def sanitize_candidate(
    raw: Any,
    batch_meta: dict[str, Any] | None = None,
    meta: dict[str, Any] | None = None,
    profile: dict[str, Any] | None = None,
    human_verified: bool = False,
) -> tuple[dict[str, Any] | None, str | None]:
    """Validate and normalize a single candidate idea against meta/*.json."""
    if not isinstance(raw, dict):
        return None, "Candidate entry must be a JSON object."

    m = meta or load_meta_bundle()
    sym = get_currency_symbol(m)
    defaults = sanitize_candidate_defaults(m)
    eco_rules = m.get("ecosystemRules", {})
    valid_relations = set(eco_rules.get("validRelations", ["supplier", "vendor", "distributor", "buyer", "integrator"]))
    bm = batch_meta if isinstance(batch_meta, dict) else {}

    name = str(raw.get("name") or "").strip()
    if len(name) < 4:
        return None, "Candidate missing valid 'name' (min 4 chars)."

    idea_kind_raw = raw.get("ideaKind", defaults["defaultIdeaKind"])
    if not isinstance(idea_kind_raw, str) or idea_kind_raw.strip().lower() not in defaults["validIdeaKinds"]:
        return None, f"Candidate '{name}' has invalid ideaKind '{idea_kind_raw}' (expected one of {defaults['validIdeaKinds']})."
    idea_kind = idea_kind_raw.strip().lower()

    raw_id = raw.get("id")
    if raw_id is not None and str(raw_id).strip():
        cid = str(raw_id).strip()
        if not re.match(r"^[a-z0-9-]+$", cid):
            return None, f"Candidate '{name}' has invalid id '{cid}' (must match ^[a-z0-9-]+$)."
    else:
        cid = slugify_idea_id(name, idea_kind)

    what = str(raw.get("whatItIs") or "").strip()
    if not what:
        return None, f"Candidate '{name}' missing 'whatItIs'."

    track_raw = raw.get("track")
    if track_raw is not None:
        track = str(track_raw).strip()
        if track not in defaults["validTracks"]:
            return None, f"Candidate '{name}' has invalid track '{track}' (expected one of {defaults['validTracks']})."
    else:
        track = defaults["defaultTrack"]

    review_status = str(raw.get("reviewStatus") or "inbox").strip().lower()
    if review_status not in defaults["validReviewStatuses"]:
        return None, f"Candidate '{name}' has invalid reviewStatus '{review_status}'."

    if "outOfLimits" in raw and not isinstance(raw["outOfLimits"], bool):
        return None, f"Candidate '{name}' field 'outOfLimits' must be a boolean."
    explicit_ool = bool(raw.get("outOfLimits", False))

    raw_ko = raw.get("knockouts")
    if raw_ko is not None and not isinstance(raw_ko, dict):
        return None, f"Candidate '{name}' field 'knockouts' must be an object."
    raw_ko = raw_ko or {}
    knockouts: dict[str, bool] = {}
    for k in defaults["knockouts"]:
        val = raw_ko.get(k, True)
        if not isinstance(val, bool):
            return None, f"Candidate '{name}' knockout '{k}' must be a boolean."
        knockouts[k] = val

    raw_flags = raw.get("flags")
    if raw_flags is not None and not isinstance(raw_flags, dict):
        return None, f"Candidate '{name}' field 'flags' must be an object."
    raw_flags = raw_flags or {}
    flags = {
        k: bool(raw_flags.get(k, default_val))
        for k, default_val in defaults["flags"].items()
    }

    raw_scores = raw.get("scores")
    if raw_scores is not None and not isinstance(raw_scores, dict):
        return None, f"Candidate '{name}' field 'scores' must be an object."
    raw_scores = raw_scores or {}
    scores: dict[str, int] = {}
    for key, max_v in defaults["rubricCaps"].items():
        if key in raw_scores:
            val = raw_scores[key]
            if not _is_finite_number(val) or float(val) < 0 or float(val) > max_v:
                return None, f"Candidate '{name}' score '{key}'={val!r} out of range [0, {max_v}]."
            scores[key] = round(float(val))
        else:
            scores[key] = defaults["scores"][key]

    raw_econ = raw.get("econ")
    if raw_econ is not None and not isinstance(raw_econ, dict):
        return None, f"Candidate '{name}' field 'econ' must be an object."
    raw_econ = raw_econ or {}
    max_capex = defaults["maxIngestableCapex"]
    econ_bounds = {
        "sellPrice": (1.0, max_capex),
        "landedBom": (0.0, max_capex),
        "outsourcedMfg": (0.0, max_capex),
        "pkgShip": (0.0, max_capex),
        "scrapPct": (0.0, 50.0),
        "capex": (0.0, max_capex),
        "initialInventory": (0.0, max_capex),
        "liquidationPct": (0.0, 100.0),
        "targetMonthlyUnits": (1.0, 100000.0),
    }
    econ: dict[str, Any] = {}
    for key, (lo, hi) in econ_bounds.items():
        if key in raw_econ:
            val = raw_econ[key]
            if not _is_finite_number(val) or float(val) < lo or float(val) > hi:
                return None, f"Candidate '{name}' econ.{key}={val!r} out of range [{lo}, {hi}]."
            fval = float(val)
            econ[key] = fval if key in ("scrapPct", "liquidationPct") else round(fval)
        else:
            econ[key] = defaults["econ"][key]

    raw_dossier = _as_dict(raw.get("dossier"))
    raw_bp = _as_dict(raw_dossier.get("ballpark"))
    raw_swot = _as_dict(raw_dossier.get("swot"))
    raw_risks = _as_dict(raw_dossier.get("fourRisks"))

    def _str_list(v: Any, fallback: list[str]) -> list[str]:
        if isinstance(v, list):
            items = [str(x).strip() for x in v if str(x).strip()]
            if items:
                return items
        return fallback

    valid_risks = set(defaults["fourRiskLevels"])

    def _risk_band(val: Any, default: str = "MED") -> str:
        s = str(val or default).strip().upper()
        return s if s in valid_risks else default

    raw_seq = raw_dossier.get("integrationSequence")
    integration_seq = []
    if isinstance(raw_seq, list) and raw_seq:
        for idx, item in enumerate(raw_seq, 1):
            if isinstance(item, dict):
                integration_seq.append({
                    "step": int(item.get("step") or idx),
                    "phase": str(item.get("phase") or f"Step {idx}").strip(),
                    "partyRole": str(item.get("partyRole") or "Supplier / Founder").strip(),
                    "detail": str(item.get("detail") or "").strip(),
                })
            elif str(item).strip():
                integration_seq.append({"step": idx, "phase": f"Step {idx}", "partyRole": "Pipeline", "detail": str(item).strip()})

    dossier: dict[str, Any] = {
        "problemSolved": str(raw_dossier.get("problemSolved") or raw.get("demandSupply") or what).strip(),
        "solutionDetail": str(raw_dossier.get("solutionDetail") or "").strip(),
        "physicalForm": str(raw_dossier.get("physicalForm") or what).strip(),
        "customerWorkflow": _str_list(raw_dossier.get("customerWorkflow"), [f"1. {what}"]),
        "replaces": str(raw_dossier.get("replaces") or raw.get("competitors") or "Legacy manual workflow").strip(),
        "ballpark": {
            "gate0Cost": str(raw_bp.get("gate0Cost") or f"<= {sym}1,000").strip(),
            "gate0Time": str(raw_bp.get("gate0Time") or "14-21 days").strip(),
            "pilotPrice": str(raw_bp.get("pilotPrice") or f"{sym}{int(econ['sellPrice']):,}").strip(),
            "marginBand": str(raw_bp.get("marginBand") or "50%-70% GM").strip(),
            "minBreakEven": str(raw_bp.get("minBreakEven") or "See Telemetry").strip(),
        },
        "swot": {
            "strengths": _str_list(raw_swot.get("strengths"), ["Modular build with clear ROI."]),
            "weaknesses": _str_list(raw_swot.get("weaknesses"), ["Requires real buyer validation."]),
            "opportunities": _str_list(raw_swot.get("opportunities"), ["Adjacent customer segment expansion."]),
            "threats": _str_list(raw_swot.get("threats"), ["Low-price competition if undifferentiated."]),
        },
        "launchRoadmap": _str_list(
            raw_dossier.get("launchRoadmap"),
            [
                f"Step 1 (Days 1-7 · {sym}0): Validate riskiest assumption with 3 target buyers.",
                f"Step 2 (Days 8-21 · <= {sym}1,000 Gate 0): Build testable prototype or proof artifact.",
                "Step 3 (Days 22-60): Close first paid pilot or initial customer cohort.",
            ],
        ),
        "preMortem": str(raw_dossier.get("preMortem") or raw.get("riskCatch") or "6-month failure mode: polite buyer discovery without paid pilot conversion.").strip(),
        "distributionEngine": str(raw_dossier.get("distributionEngine") or f"Direct outreach to {raw.get('buyer') or 'target buyers'} via reproducible proof.").strip(),
        "fourRisks": {
            "desirability": _risk_band(raw_risks.get("desirability"), "MED"),
            "viability": _risk_band(raw_risks.get("viability"), "LOW" if econ["sellPrice"] >= econ["landedBom"] * 2 else "MED"),
            "feasibility": _risk_band(raw_risks.get("feasibility"), "LOW" if knockouts.get("k1", True) and not flags.get("requiresDeepCustomRAndD", False) else "HIGH"),
            "channelSafety": _risk_band(raw_risks.get("channelSafety"), "LOW" if knockouts.get("k3", True) and not flags.get("requiresHighRegulatoryApproval", False) else "HIGH"),
        },
    }
    if integration_seq:
        dossier["integrationSequence"] = integration_seq
    if isinstance(raw_dossier.get("mergedProvenance"), list) and raw_dossier["mergedProvenance"]:
        dossier["mergedProvenance"] = copy.deepcopy(raw_dossier["mergedProvenance"])

    cell = str(raw.get("parametricCell") or bm.get("parametricCell") or "MANUAL").strip()
    sources = [str(s).strip() for s in (raw.get("sources") or []) if str(s).strip()]

    linked_entities_clean: list[dict[str, Any]] = []
    if "linkedEntities" in raw and raw["linkedEntities"] is not None:
        if not isinstance(raw["linkedEntities"], list):
            return None, f"Candidate '{name}' field 'linkedEntities' must be an array."
        for idx, lk in enumerate(raw["linkedEntities"]):
            if not isinstance(lk, dict):
                return None, f"Candidate '{name}' linkedEntities[{idx}] must be an object."
            eid = str(lk.get("entityId") or "").strip()
            rel = str(lk.get("relation") or "supplier").strip().lower()
            if not eid:
                return None, f"Candidate '{name}' linkedEntities[{idx}] missing 'entityId'."
            if rel not in valid_relations:
                return None, f"Candidate '{name}' linkedEntities[{idx}] has invalid relation '{rel}'."
            step = int(_clamp_num(lk.get("sequenceStep"), 1, 20, 1))
            linked_entities_clean.append({
                "entityId": eid,
                "relation": rel,
                "sequenceStep": step,
                "roleNote": str(lk.get("roleNote") or "").strip(),
            })

    is_human_verified = bool(
        human_verified
        or raw.get("humanVerified") is True
        or bm.get("humanVerified") is True
    )
    if is_human_verified:
        default_prov = "url_scraped" if has_source_urls(sources) else "ai_ballpark"
        data_provenance = normalize_data_provenance(raw.get("dataProvenance"), default=default_prov)
        desk_verified = bool(raw.get("deskPriceVerified", len(sources) > 0))
    else:
        data_provenance = "ai_ballpark"
        desk_verified = False

    candidate: dict[str, Any] = {
        "id": cid,
        "name": name,
        "ideaKind": idea_kind,
        "track": track,
        "timeToCash": str(raw.get("timeToCash") or "30-60 days").strip(),
        "parametricCell": cell,
        "reviewStatus": review_status,
        "outOfLimits": explicit_ool,
        "ingestedAt": str(raw.get("ingestedAt") or utc_now_iso()),
        "whatItIs": what,
        "buyer": str(raw.get("buyer") or "TBD").strip(),
        "competitors": str(raw.get("competitors") or "TBD").strip(),
        "demandSupply": str(raw.get("demandSupply") or "").strip(),
        "blackbox": str(raw.get("blackbox") or "Standard off-the-shelf stack / modules").strip(),
        "moat": str(raw.get("moat") or "Workflow integration & switching cost").strip(),
        "sra": str(raw.get("sra") or "Validate buyer willingness to pay.").strip(),
        "riskCatch": str(raw.get("riskCatch") or "Validate demand before scaling spend.").strip(),
        "deskPriceVerified": desk_verified,
        "dataProvenance": data_provenance,
        "sources": sources,
        "knockouts": knockouts,
        "flags": flags,
        "scores": scores,
        "econ": econ,
        "dossier": dossier,
        "resources": normalize_idea_resources(raw, meta=m),
    }
    if linked_entities_clean:
        candidate["linkedEntities"] = linked_entities_clean

    infer_links_and_sequence(candidate, m)

    if isinstance(raw.get("limitReasons"), list) and "EXPLICIT_OUT_OF_LIMITS" in raw["limitReasons"]:
        candidate["outOfLimits"] = True
        candidate["limitReasons"] = ["EXPLICIT_OUT_OF_LIMITS"]

    limit_status, limit_reasons = classify_limit_status(candidate, profile=profile, meta=m)
    candidate["limitStatus"] = limit_status
    candidate["limitReasons"] = limit_reasons

    derived_tags, derived_cluster = derive_tags_and_cluster(
        candidate,
        eval_info={"limitStatus": limit_status, "limitReasons": limit_reasons},
        meta=m,
    )
    raw_tags = raw.get("tags")
    if isinstance(raw_tags, list) and raw_tags:
        merged_tags = sorted({str(t).strip() for t in raw_tags if str(t).strip()} | set(derived_tags))
        candidate["tags"] = merged_tags
    else:
        candidate["tags"] = derived_tags

    raw_sc = str(raw.get("semanticCluster") or "").strip()
    valid_sc_keys = {sc.get("key") for sc in m.get("taxonomy", {}).get("semanticClusters", []) if sc.get("key")}
    candidate["semanticCluster"] = raw_sc if (raw_sc and raw_sc in valid_sc_keys) else derived_cluster
    return candidate, None


def sanitize_entity(
    raw: Any,
    meta: dict[str, Any] | None = None,
) -> tuple[dict[str, Any] | None, str | None]:
    """Validate and normalize an ecosystem entity entry."""
    if not isinstance(raw, dict):
        return None, "Entity entry must be a JSON object."

    m = meta or load_meta_bundle()
    eco_rules = m.get("ecosystemRules", {})
    valid_roles = list(eco_rules.get("validRoles", ["Supplier", "Vendor", "Distributor", "Buyer", "Integrator"]))
    score_dims = eco_rules.get("entityScoreDimensions", [])

    name = str(raw.get("name") or raw.get("company") or "").strip()
    if len(name) < 2:
        return None, "Entity missing valid 'name' (min 2 chars)."

    role_raw = raw.get("role")
    if not isinstance(role_raw, str) or role_raw.strip() not in valid_roles:
        return None, f"Entity '{name}' has invalid role '{role_raw}' (expected one of {valid_roles})."
    role = role_raw.strip()

    raw_id = raw.get("id")
    id_explicit = False
    if raw_id is not None and str(raw_id).strip():
        eid = str(raw_id).strip()
        if not re.match(r"^[a-z0-9-]+$", eid):
            return None, f"Entity '{name}' has invalid id '{eid}' (must match ^[a-z0-9-]+$)."
        id_explicit = True
    else:
        eid = slugify_entity_id(name, role)

    raw_scores = raw.get("scores")
    if raw_scores is not None and not isinstance(raw_scores, dict):
        return None, f"Entity '{name}' field 'scores' must be an object."
    raw_scores = raw_scores or {}
    scores: dict[str, int] = {}
    for dim in score_dims or [
        {"key": "priceValue", "min": 1, "max": 5, "default": 3},
        {"key": "reliability", "min": 1, "max": 5, "default": 3},
        {"key": "responsiveness", "min": 1, "max": 5, "default": 3},
        {"key": "moqFlex", "min": 1, "max": 5, "default": 3},
        {"key": "proximitySafety", "min": 1, "max": 5, "default": 3},
    ]:
        k = dim["key"]
        lo = int(dim.get("min", 1))
        hi = int(dim.get("max", 5))
        default_v = int(dim.get("default", 3))
        if k in raw_scores:
            v = raw_scores[k]
            if not _is_finite_number(v) or float(v) < lo or float(v) > hi:
                return None, f"Entity '{name}' scores.{k}={v!r} out of range [{lo}, {hi}]."
            scores[k] = round(float(v))
        else:
            scores[k] = default_v

    for num_field in ("minUnitPrice", "leadTimeDays", "budgetSignal"):
        if num_field in raw and raw[num_field] is not None:
            if not _is_finite_number(raw[num_field]) or float(raw[num_field]) < 0:
                return None, f"Entity '{name}' {num_field} must be a non-negative number."

    raw_mom = raw.get("momTest")
    if raw_mom is not None and not isinstance(raw_mom, dict):
        return None, f"Entity '{name}' field 'momTest' must be an object."
    raw_mom = raw_mom or {}
    mom_test = {
        "pastBehavior": bool(raw_mom.get("pastBehavior", False)),
        "spendConfirmed": bool(raw_mom.get("spendConfirmed", False)),
        "concreteCommitment": bool(raw_mom.get("concreteCommitment", False)),
    }

    linked_idea_ids: list[str] | None = None
    if "linkedIdeaIds" in raw and raw["linkedIdeaIds"] is not None:
        if not isinstance(raw["linkedIdeaIds"], list):
            return None, f"Entity '{name}' field 'linkedIdeaIds' must be an array."
        linked_idea_ids = []
        for idx, iid in enumerate(raw["linkedIdeaIds"]):
            s = str(iid or "").strip()
            if not s:
                return None, f"Entity '{name}' linkedIdeaIds[{idx}] cannot be empty."
            linked_idea_ids.append(s)

    min_up = raw.get("minUnitPrice")
    bud_sig = raw.get("budgetSignal")
    p_band = raw.get("priceBand")

    ent: dict[str, Any] = {
        "id": eid,
        "_idExplicit": id_explicit,
        "name": name,
        "role": role,
        "location": str(raw.get("location") or "Remote / Global").strip(),
        "corridor": str(raw.get("corridor") or "").strip(),
        "productOrReq": str(raw.get("productOrReq") or raw.get("whyFit") or "").strip(),
        "moqQty": str(raw.get("moqQty") or "1-5 pcs").strip(),
        "priceBand": str(p_band or "TBD").strip(),
        "minUnitPrice": float(min_up or 0),
        "leadTimeDays": float(raw.get("leadTimeDays") or 7),
        "contactInfo": str(raw.get("contactInfo") or "").strip(),
        "url": str(raw.get("url") or "").strip(),
        "channel": str(raw.get("channel") or "").strip(),
        "status": str(raw.get("status") or ("Not Sent" if role in ("Buyer", "Integrator") else "Active")).strip(),
        "painQuote": str(raw.get("painQuote") or "").strip(),
        "budgetSignal": float(bud_sig or 0),
        "momTest": mom_test,
        "scores": scores,
        "notes": str(raw.get("notes") or "").strip(),
        "updatedAt": str(raw.get("updatedAt") or utc_now_iso()[:10]).strip(),
    }
    if linked_idea_ids is not None:
        ent["linkedIdeaIds"] = linked_idea_ids

    return ent, None


def sanitize_link(
    raw: Any,
    meta: dict[str, Any] | None = None,
) -> tuple[dict[str, Any] | None, str | None]:
    """Validate and normalize an explicit idea-entity link."""
    if not isinstance(raw, dict):
        return None, "Link entry must be a JSON object."

    m = meta or load_meta_bundle()
    eco_rules = m.get("ecosystemRules", {})
    valid_relations = set(eco_rules.get("validRelations", ["supplier", "vendor", "distributor", "buyer", "integrator"]))

    idea_id = str(raw.get("ideaId") or "").strip()
    entity_id = str(raw.get("entityId") or "").strip()
    if not idea_id:
        return None, "Link missing non-empty 'ideaId'."
    if not entity_id:
        return None, "Link missing non-empty 'entityId'."

    rel_raw = raw.get("relation")
    rel = str(rel_raw).strip().lower() if rel_raw is not None and str(rel_raw).strip() else ""
    if rel and rel not in valid_relations:
        return None, f"Link ({idea_id} -> {entity_id}) has invalid relation '{rel}' (expected one of {sorted(valid_relations)})."

    step_raw = raw.get("sequenceStep", 1)
    if not _is_finite_number(step_raw) or round(float(step_raw)) < 1 or round(float(step_raw)) > 20:
        return None, f"Link ({idea_id} -> {entity_id}) sequenceStep={step_raw!r} must be in [1, 20]."

    return {
        "ideaId": idea_id,
        "entityId": entity_id,
        "relation": rel,
        "sequenceStep": round(float(step_raw)),
        "roleNote": str(raw.get("roleNote") or "").strip(),
    }, None


def validate_entity_payload(
    payload: Any,
    meta: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Validate an entity/link payload against meta/ecosystem_rules.json."""
    m = meta or load_meta_bundle()
    if not isinstance(payload, dict):
        return {"ok": False, "entities": [], "links": [], "errors": ["Entity payload must be a JSON object."]}

    raw_entities = payload.get("entities")
    raw_links = payload.get("links")
    if raw_entities is None and raw_links is None:
        return {"ok": False, "entities": [], "links": [], "errors": ["Payload must contain 'entities' and/or 'links' array."]}
    if raw_entities is not None and not isinstance(raw_entities, list):
        return {"ok": False, "entities": [], "links": [], "errors": ["Field 'entities' must be an array."]}
    if raw_links is not None and not isinstance(raw_links, list):
        return {"ok": False, "entities": [], "links": [], "errors": ["Field 'links' must be an array."]}

    entities: list[dict[str, Any]] = []
    links: list[dict[str, Any]] = []
    errors: list[str] = []

    for idx, raw_ent in enumerate(raw_entities or []):
        ent, err = sanitize_entity(raw_ent, meta=m)
        if err:
            errors.append(f"entities[{idx}]: {err}")
        elif ent is not None:
            entities.append(ent)

    for idx, raw_lk in enumerate(raw_links or []):
        lk, err = sanitize_link(raw_lk, meta=m)
        if err:
            errors.append(f"links[{idx}]: {err}")
        elif lk is not None:
            links.append(lk)

    return {"ok": len(errors) == 0, "entities": entities, "links": links, "errors": errors}


def _validate_candidate_resources(
    raw_cand: dict[str, Any],
    cand: dict[str, Any],
    res_policy: dict[str, Any],
    currency_symbol: str = "$",
) -> list[str]:
    errs: list[str] = []
    cid_label = str(cand.get("name") or cand.get("id") or "candidate")
    raw_res = raw_cand.get("resources")
    if not isinstance(raw_res, dict):
        return [f"Missing required 'resources' object with capexItems[] and bomItems[] on '{cid_label}'."]

    valid_cats = set(res_policy.get("validCategories") or ["equipment", "raw_material", "component", "working_capital"])
    capex_list = raw_res.get("capexItems")
    bom_list = raw_res.get("bomItems")
    wc_list = raw_res.get("workingCapitalItems")

    if not isinstance(capex_list, list):
        errs.append("resources.capexItems must be an array.")
        capex_list = []
    if not isinstance(bom_list, list):
        errs.append("resources.bomItems must be an array.")
        bom_list = []
    if wc_list is not None and not isinstance(wc_list, list):
        errs.append("resources.workingCapitalItems must be an array when provided.")
        wc_list = []

    def _check_items(items: list[Any], grp_name: str, default_cat: str) -> tuple[bool, float]:
        grp_ok = True
        total_amt = 0.0
        for i, item in enumerate(items):
            if not isinstance(item, dict):
                errs.append(f"resources.{grp_name}[{i}] must be an object.")
                grp_ok = False
                continue
            nm = str(item.get("name") or item.get("itemName") or "").strip()
            if not nm:
                errs.append(f"resources.{grp_name}[{i}] missing non-empty 'name'.")
                grp_ok = False
            raw_cat = item.get("category") if "category" in item else item.get("resourceType")
            if raw_cat is not None and str(raw_cat).strip():
                raw_cat_str = str(raw_cat).strip().lower()
                norm_cat_str = re.sub(r"[\s\-]+", "_", raw_cat_str)
                if raw_cat_str not in _RESOURCE_CATEGORY_ALIASES and norm_cat_str not in _RESOURCE_CATEGORY_ALIASES:
                    errs.append(f"resources.{grp_name}[{i}] invalid category '{raw_cat}'.")
                    grp_ok = False
                elif canonicalize_resource_category(raw_cat, default=default_cat) not in valid_cats:
                    errs.append(f"resources.{grp_name}[{i}] category '{raw_cat}' not in validCategories.")
                    grp_ok = False
            else:
                errs.append(f"resources.{grp_name}[{i}] missing 'category'.")
                grp_ok = False

            raw_qty = item.get("qty")
            if not _is_finite_number(raw_qty) or float(raw_qty) <= 0:
                errs.append(f"resources.{grp_name}[{i}] qty={raw_qty!r} must be a finite number > 0.")
                grp_ok = False
                q_val = 1.0
            else:
                q_val = float(raw_qty)

            raw_cost = None
            for k in ("unitCost", "unit_cost"):
                if k in item:
                    raw_cost = item.get(k)
                    break
            if not _is_finite_number(raw_cost) or float(raw_cost) < 0:
                errs.append(f"resources.{grp_name}[{i}] unitCost={raw_cost!r} must be a finite number >= 0.")
                grp_ok = False
                c_val = 0.0
            else:
                c_val = float(raw_cost)

            raw_salv = item.get("salvagePct") if "salvagePct" in item else item.get("salvage_pct")
            if raw_salv is not None and (not _is_finite_number(raw_salv) or float(raw_salv) < 0 or float(raw_salv) > 100):
                errs.append(f"resources.{grp_name}[{i}] salvagePct={raw_salv!r} must be in [0, 100].")
                grp_ok = False

            raw_tot = None
            for k in ("lineTotal", "line_total", "total"):
                if k in item:
                    raw_tot = item.get(k)
                    break
            if raw_tot is not None:
                if not _is_finite_number(raw_tot) or float(raw_tot) < 0:
                    errs.append(f"resources.{grp_name}[{i}] lineTotal={raw_tot!r} must be a finite number >= 0.")
                    grp_ok = False
                else:
                    total_amt += float(round(float(raw_tot)))
            else:
                total_amt += float(round(q_val * c_val))
        return grp_ok, total_amt

    capex_ok, capex_sum = _check_items(capex_list, "capexItems", "equipment")
    bom_ok, bom_sum = _check_items(bom_list, "bomItems", "component")
    _check_items(wc_list or [], "workingCapitalItems", "working_capital")

    econ = _as_dict(cand.get("econ"))
    econ_capex = max(0.0, float(econ.get("capex") or 0))
    econ_bom = max(0.0, float(econ.get("landedBom") or 0))

    if res_policy.get("requireCapexItemsWhenCapexPositive", True) and econ_capex > 0 and len(capex_list) == 0:
        errs.append(f"resources.capexItems cannot be empty when econ.capex ({econ_capex}) > 0.")
    if res_policy.get("requireBomItemsWhenBomPositive", True) and econ_bom > 0 and len(bom_list) == 0:
        errs.append(f"resources.bomItems cannot be empty when econ.landedBom ({econ_bom}) > 0.")

    max_ratio = float(res_policy.get("reconcileIngestMaxDeltaRatio", 0.20))
    min_capex_tol = float(res_policy.get("reconcileIngestMinTolerance", 100))
    min_bom_tol = float(res_policy.get("reconcileIngestBomMinTolerance", 50))

    if capex_ok and len(capex_list) > 0:
        tol_capex = max(min_capex_tol, max_ratio * max(1.0, econ_capex))
        if abs(capex_sum - econ_capex) > tol_capex:
            errs.append(
                f"resources.capexItems total {currency_symbol}{round(capex_sum)} diverges from econ.capex {currency_symbol}{round(econ_capex)} "
                f"by {currency_symbol}{round(abs(capex_sum - econ_capex))} (> tolerance {currency_symbol}{round(tol_capex)})."
            )
    if bom_ok and len(bom_list) > 0:
        tol_bom = max(min_bom_tol, max_ratio * max(1.0, econ_bom))
        if abs(bom_sum - econ_bom) > tol_bom:
            errs.append(
                f"resources.bomItems total {currency_symbol}{round(bom_sum)} diverges from econ.landedBom {currency_symbol}{round(econ_bom)} "
                f"by {currency_symbol}{round(abs(bom_sum - econ_bom))} (> tolerance {currency_symbol}{round(tol_bom)})."
            )
    return errs


def validate_idea_payload(
    payload: Any,
    meta: dict[str, Any] | None = None,
    profile: dict[str, Any] | None = None,
    allow_empty_candidates: bool = False,
    enforce_narrative: bool | None = None,
    enforce_resources: bool | None = None,
    human_verified: bool = False,
) -> dict[str, Any]:
    """Validate an idea batch or unified onboarding payload (entities[] + candidates[] + links[])."""
    m = meta or load_meta_bundle()
    sym = get_currency_symbol(m)
    errors: list[str] = []

    if isinstance(payload, list):
        batch_meta: dict[str, Any] = {"parametricCell": "MANUAL"}
        raw_candidates: Any = payload
        raw_entities: Any = []
        raw_links: Any = []
    elif isinstance(payload, dict):
        batch_meta = _as_dict(payload.get("batchMeta"))
        raw_candidates = payload.get("candidates")
        raw_entities = payload.get("entities")
        raw_links = payload.get("links")
        has_entities_or_links = isinstance(raw_entities, list) or isinstance(raw_links, list)
        if raw_candidates is None:
            if allow_empty_candidates or has_entities_or_links:
                raw_candidates = []
            else:
                return {
                    "ok": False,
                    "batchMeta": batch_meta,
                    "entities": [],
                    "candidates": [],
                    "links": [],
                    "errors": ["JSON object must contain a 'candidates' array (or 'entities'/'links')."],
                }
        elif not isinstance(raw_candidates, list):
            return {
                "ok": False,
                "batchMeta": batch_meta,
                "entities": [],
                "candidates": [],
                "links": [],
                "errors": ["Field 'candidates' must be an array."],
            }
        if raw_entities is not None and not isinstance(raw_entities, list):
            errors.append("Field 'entities' must be an array.")
            raw_entities = []
        if raw_links is not None and not isinstance(raw_links, list):
            errors.append("Field 'links' must be an array.")
            raw_links = []
    else:
        return {
            "ok": False,
            "batchMeta": {},
            "entities": [],
            "candidates": [],
            "links": [],
            "errors": ["Batch payload must be a JSON object or array."],
        }

    entities: list[dict[str, Any]] = []
    candidates: list[dict[str, Any]] = []
    links: list[dict[str, Any]] = []

    for idx, raw_ent in enumerate(raw_entities or []):
        ent, err = sanitize_entity(raw_ent, meta=m)
        if err:
            errors.append(f"entities[{idx}]: {err}")
        elif ent is not None:
            entities.append(ent)

    nar_policy = m.get("narrativePolicy", {}) if isinstance(m, dict) else {}
    should_enforce_narrative = (
        bool(nar_policy.get("enforceOnIngest", True))
        if enforce_narrative is None
        else bool(enforce_narrative)
    )
    res_policy = get_resource_policy(m)
    should_enforce_resources = (
        bool(res_policy.get("enforceOnIngest", True))
        if enforce_resources is None
        else bool(enforce_resources)
    )

    payload_human_verified = bool(
        human_verified
        or (isinstance(payload, dict) and payload.get("humanVerified") is True)
        or (isinstance(batch_meta, dict) and batch_meta.get("humanVerified") is True)
    )
    for idx, raw_cand in enumerate(raw_candidates or []):
        cand, err = sanitize_candidate(
            raw_cand,
            batch_meta=batch_meta,
            meta=m,
            profile=profile,
            human_verified=payload_human_verified,
        )
        if err:
            errors.append(f"candidates[{idx}]: {err}")
        elif cand is not None:
            candidates.append(cand)
            if should_enforce_narrative and isinstance(raw_cand, dict):
                nar_res = evaluate_narrative_policy(raw_cand, meta=m)
                if not nar_res["ok"]:
                    errors.append(
                        f"candidates[{idx}] ('{cand['name']}'): Narrative policy violation — "
                        f"{'; '.join(nar_res['issues'])}. Expand plain-English explanations per meta/narrative_policy.json."
                    )
            if should_enforce_resources and isinstance(raw_cand, dict):
                res_errs = _validate_candidate_resources(raw_cand, cand, res_policy, currency_symbol=sym)
                if res_errs:
                    errors.append(
                        f"candidates[{idx}] ('{cand['name']}'): Resource/BoM policy violation — "
                        f"{'; '.join(res_errs)}"
                    )

    for idx, raw_lk in enumerate(raw_links or []):
        lk, err = sanitize_link(raw_lk, meta=m)
        if err:
            errors.append(f"links[{idx}]: {err}")
        elif lk is not None:
            links.append(lk)

    return {
        "ok": len(errors) == 0,
        "batchMeta": batch_meta,
        "entities": entities,
        "candidates": candidates,
        "links": links,
        "errors": errors,
    }


# ---------- SEMANTIC UNIQUENESS & DEDUPLICATION GATE ----------

_SEMANTIC_STOP_WORDS = frozenset({
    "a", "an", "the", "and", "or", "for", "of", "with", "to", "in", "on", "at",
    "by", "from", "as", "is", "are", "was", "be", "that", "this", "it", "its",
    "into", "via", "per", "zero", "auto", "using", "based",
})


def _semantic_tokens(cand: dict[str, Any]) -> list[str]:
    dos = _as_dict(cand.get("dossier"))
    raw = " ".join([
        str(cand.get("name") or ""),
        str(cand.get("whatItIs") or ""),
        str(dos.get("problemSolved") or ""),
    ]).lower()
    raw = re.sub(r"^[a-z]\d+\s*[·\-]\s*", " ", raw)
    toks = re.findall(r"[a-z0-9]+", raw)
    return [t for t in toks if len(t) > 1 and t not in _SEMANTIC_STOP_WORDS]


def _build_tfidf_vectors(docs_tokens: list[list[str]]) -> list[dict[str, float]]:
    n_docs = max(1, len(docs_tokens))
    df: Counter[str] = Counter()
    for toks in docs_tokens:
        for t in set(toks):
            df[t] += 1
    vecs: list[dict[str, float]] = []
    for toks in docs_tokens:
        tf = Counter(toks)
        vec: dict[str, float] = {}
        norm_sq = 0.0
        for term, cnt in tf.items():
            idf = math.log((n_docs + 1.0) / (df[term] + 1.0)) + 1.0
            w = (1.0 + math.log(cnt)) * idf
            vec[term] = w
            norm_sq += w * w
        norm = math.sqrt(norm_sq) or 1.0
        vecs.append({k: v / norm for k, v in vec.items()})
    return vecs


def _cosine_sim(v1: dict[str, float], v2: dict[str, float]) -> float:
    if len(v1) > len(v2):
        v1, v2 = v2, v1
    return sum(val * v2.get(term, 0.0) for term, val in v1.items())


def compute_corpus_similarity_pairs(
    candidates: list[dict[str, Any]],
    min_cosine: float = 0.25,
) -> list[dict[str, Any]]:
    """Compute pairwise TF-IDF cosine + token Jaccard + title similarity across candidates."""
    docs_tokens = [_semantic_tokens(c) for c in candidates]
    vecs = _build_tfidf_vectors(docs_tokens)
    token_sets = [set(toks) for toks in docs_tokens]
    clean_titles = [normalize_title(str(c.get("name") or "")) for c in candidates]

    pairs: list[dict[str, Any]] = []
    n = len(candidates)
    for i in range(n):
        for j in range(i + 1, n):
            cos = _cosine_sim(vecs[i], vecs[j])
            if cos < min_cosine:
                continue
            union_len = len(token_sets[i] | token_sets[j]) or 1
            jacc = len(token_sets[i] & token_sets[j]) / union_len
            t_ratio = difflib.SequenceMatcher(None, clean_titles[i], clean_titles[j]).ratio()
            pairs.append({
                "idA": candidates[i].get("id"),
                "nameA": candidates[i].get("name"),
                "idB": candidates[j].get("id"),
                "nameB": candidates[j].get("name"),
                "cosine": round(cos, 4),
                "jaccard": round(jacc, 4),
                "titleRatio": round(t_ratio, 4),
            })
    pairs.sort(key=lambda p: (-p["cosine"], -p["titleRatio"]))
    return pairs


def check_semantic_uniqueness(
    new_candidates: list[dict[str, Any]],
    existing_candidates: list[dict[str, Any]],
    threshold_cos: float = 0.45,
    threshold_title: float = 0.72,
) -> dict[str, Any]:
    """Check candidate batch against existing corpus (and intra-batch) using TF-IDF cosine & title ratio."""
    if not new_candidates:
        return {"ok": True, "warnings": [], "nearDuplicates": [], "maxCosine": 0.0}

    all_cands = list(existing_candidates) + list(new_candidates)
    docs_tokens = [_semantic_tokens(c) for c in all_cands]
    vecs = _build_tfidf_vectors(docs_tokens)
    token_sets = [set(toks) for toks in docs_tokens]
    titles = [normalize_title(str(c.get("name") or "")) for c in all_cands]

    n_exist = len(existing_candidates)
    near_dups: list[dict[str, Any]] = []
    warnings: list[str] = []
    max_cos = 0.0

    for offset, cand in enumerate(new_candidates):
        idx_new = n_exist + offset
        cid = str(cand.get("id") or "")
        for idx_other in range(idx_new):
            other = all_cands[idx_other]
            oid = str(other.get("id") or "")
            if cid and oid and cid == oid:
                continue
            cos = _cosine_sim(vecs[idx_new], vecs[idx_other])
            if cos > max_cos:
                max_cos = cos
            t_ratio = difflib.SequenceMatcher(None, titles[idx_new], titles[idx_other]).ratio()
            if cos >= threshold_cos or t_ratio >= threshold_title:
                union_len = len(token_sets[idx_new] | token_sets[idx_other]) or 1
                jacc = len(token_sets[idx_new] & token_sets[idx_other]) / union_len
                entry = {
                    "newId": cid,
                    "newName": cand.get("name"),
                    "matchId": oid,
                    "matchName": other.get("name"),
                    "cosine": round(cos, 4),
                    "jaccard": round(jacc, 4),
                    "titleRatio": round(t_ratio, 4),
                }
                near_dups.append(entry)
                warnings.append(
                    f"Near semantic duplicate: '{cand.get('name')}' ({cid}) vs '{other.get('name')}' ({oid}) "
                    f"[cos={cos:.3f}, titleRatio={t_ratio:.3f}]"
                )

    return {
        "ok": len(near_dups) == 0,
        "warnings": warnings,
        "nearDuplicates": near_dups,
        "maxCosine": round(max_cos, 4),
    }


# ---------- DETERMINISTIC HEURISTICS, COHERENCE & VERDICT EVALUATION ----------

def parse_time_to_cash_days(time_to_cash: Any, default_days: int = 90) -> int:
    m = re.search(r"\d+", str(time_to_cash or ""))
    if m:
        return max(1, int(m.group(0)))
    return int(default_days)


def parse_cell_parts(parametric_cell: Any) -> tuple[str, str, str]:
    s = str(parametric_cell or "").strip().upper()
    m = re.match(r"^(L\d{2})-(A\d)-(G\d)$", s)
    if m:
        return m.group(1), m.group(2), m.group(3)
    parts = s.split("-")
    lens = parts[0] if len(parts) >= 1 and parts[0].startswith("L") else ""
    arch = parts[1] if len(parts) >= 2 and parts[1].startswith("A") else ""
    geo = parts[2] if len(parts) >= 3 and parts[2].startswith("G") else ""
    return lens, arch, geo


def parse_max_currency_token(text: Any, secondary_rate: float = 1.0) -> float:
    best = 0.0
    for m in re.finditer(r"(\$|€|£|USD|EUR|GBP)\s*([\d,]+(?:\.\d+)?)\s*([KkMm])?", str(text or ""), re.IGNORECASE):
        cur, num_s, suf = m.group(1), m.group(2), (m.group(3) or "").lower()
        try:
            v = float(num_s.replace(",", ""))
        except ValueError:
            continue
        if suf == "k":
            v *= 1000.0
        elif suf == "m":
            v *= 1000000.0
        if cur.upper() not in ("$", "USD"):
            v *= float(secondary_rate)
        if v > best:
            best = v
    return best


def parse_gate0_cost(
    gate0_str: Any,
    capex: float = 0.0,
    k5: bool = True,
    parsing_cfg: dict[str, Any] | None = None,
) -> tuple[float, float, bool]:
    cfg = parsing_cfg or {}
    default_g0 = float(cfg.get("defaultGate0Cost", 1000))
    sec_rate = float(cfg.get("secondaryCurrencyRate", 1.0))
    copy_ratio = float(cfg.get("gate0CapexCopyThresholdRatio", 0.90))
    min_capex = float(cfg.get("gate0CapexCopyMinCapex", 1000))
    fallback_frac = float(cfg.get("gate0CapexCopyFallbackFraction", 0.25))
    fallback_cap = float(cfg.get("gate0CapexCopyFallbackCap", 1000))

    lead = str(gate0_str or "").split("(")[0].strip()
    is_secondary = any(tok in lead.upper() for tok in ("€", "£", "EUR", "GBP"))
    pat = (
        r"(?:\$|€|£|USD|EUR|GBP)?\s*([\d,]+(?:\.\d+)?)\s*([KkMm])?"
        r"(?:\s*[-–—to]+\s*(?:\$|€|£|USD|EUR|GBP)?\s*([\d,]+(?:\.\d+)?)\s*([KkMm])?)?"
    )
    m = re.search(pat, lead)

    def _scale(num_s: str, suf: str | None) -> float:
        v = float(num_s.replace(",", ""))
        sl = (suf or "").lower()
        if sl == "k":
            v *= 1000.0
        elif sl == "m":
            v *= 1000000.0
        if is_secondary:
            v *= sec_rate
        return v

    if m:
        v1 = _scale(m.group(1), m.group(2))
        if m.group(3):
            v2 = _scale(m.group(3), m.group(4))
            parsed = (v1 + v2) / 2.0
        else:
            parsed = v1
    else:
        parsed = default_g0

    is_copy_warn = False
    eff = parsed
    if capex > min_capex and parsed >= capex * copy_ratio:
        is_copy_warn = True
        raw_fb = capex * fallback_frac
        eff = min(raw_fb, fallback_cap) if (k5 is not False) else raw_fb

    return float(round(parsed)), float(round(eff)), is_copy_warn


def compute_unit_economics(
    econ: dict[str, Any] | None,
    profile: dict[str, Any] | None = None,
    meta: dict[str, Any] | None = None,
    units_override: float | None = None,
) -> dict[str, Any]:
    """Python mirror of engine.js computeUnitEconomics()."""
    m = meta or load_meta_bundle()
    fc = m.get("founderConstraints", {})
    ue_def = fc.get("unitEconDefaults", {})
    prof = merge_profile(profile, m)
    prof_def = fc.get("profileDefaults", {})

    default_liq = float(ue_def.get("liquidationPct", 50))
    default_scrap = float(ue_def.get("scrapPct", 5))
    living_floor = max(0.0, float(prof.get("livingFloorMonthly", prof_def.get("livingFloorMonthly", 3000)) or 0))
    target_income = max(0.0, float(prof.get("targetIncomeMonthly", prof_def.get("targetIncomeMonthly", 6000)) or 0))
    working_days = float(ue_def.get("workingDaysPerMonth", 22))
    distress_loss_frac = float(ue_def.get("distressLossPct", 50)) / 100.0

    personal_draw = max(0.0, float(prof.get("monthlyDraw", prof.get("personalDraw", 0)) or 0))
    fixed_overhead = max(0.0, float(prof.get("monthlyBusinessBurn", prof.get("fixedOverhead", 500)) or 0))

    e = econ or {}
    sell_price = max(0.0, float(e.get("sellPrice") or 0))
    landed_bom = max(0.0, float(e.get("landedBom") or 0))
    outsourced_mfg = max(0.0, float(e.get("outsourcedMfg") or 0))
    pkg_ship = max(0.0, float(e.get("pkgShip") or 0))
    scrap_pct = _clamp_num(e.get("scrapPct"), 0.0, 50.0, default_scrap)
    capex = max(0.0, float(e.get("capex") or 0))
    initial_inv = max(0.0, float(e.get("initialInventory") or 0))
    liq_pct = _clamp_num(e.get("liquidationPct"), 0.0, 100.0, default_liq)
    target_units = max(0.0, float(units_override if units_override is not None else (e.get("targetMonthlyUnits") or 0)))

    monthly_fixed_burn = personal_draw + fixed_overhead
    living_floor_burn = max(monthly_fixed_burn, fixed_overhead + living_floor)
    target_income_burn = max(living_floor_burn, fixed_overhead + target_income)

    direct_cost = landed_bom + outsourced_mfg + pkg_ship
    scrap_warranty = direct_cost * (scrap_pct / 100.0)
    variable_cost = round(direct_cost + scrap_warranty)
    contribution_margin = round(sell_price - variable_cost)
    gross_margin_pct = round((contribution_margin / sell_price) * 100.0, 1) if sell_price > 0 else 0.0

    break_even_mo = math.ceil(monthly_fixed_burn / contribution_margin) if contribution_margin > 0 else None
    living_be_mo = math.ceil(living_floor_burn / contribution_margin) if contribution_margin > 0 else None
    target_be_mo = math.ceil(target_income_burn / contribution_margin) if contribution_margin > 0 else None
    break_even_day = round(break_even_mo / working_days, 2) if break_even_mo is not None else None
    growth_2x_mo = math.ceil((2.0 * monthly_fixed_burn) / contribution_margin) if contribution_margin > 0 else None

    monthly_surplus = target_units * contribution_margin - monthly_fixed_burn
    living_surplus = target_units * contribution_margin - living_floor_burn
    target_surplus = target_units * contribution_margin - target_income_burn

    if contribution_margin <= 0:
        alive_status = "BURNING"
    elif target_surplus >= 0:
        alive_status = "SAFE_TARGET"
    elif living_surplus >= 0:
        alive_status = "LIVING_FLOOR"
    elif monthly_surplus >= 0:
        alive_status = "OP_ALIVE_ONLY"
    else:
        alive_status = "BURNING"

    capex_payback_mo = 0.0 if capex == 0 else (round(capex / monthly_surplus, 1) if monthly_surplus > 0 else None)
    total_car = capex + initial_inv
    recoverable = round(total_car * (liq_pct / 100.0))
    max_unrecoverable = round(total_car - recoverable)
    distress_loss_50 = round(total_car * distress_loss_frac)
    annual_net_surplus = round(monthly_surplus * 12.0)
    annual_recurring = round(max(0.0, float(e.get("annualRecurring") or 0)))
    year1_total_surplus = annual_net_surplus + annual_recurring
    high_ticket_thresh = float(fc.get("volumeSanityPolicy", {}).get("highTicketThreshold", 2000))
    is_low_ticket_hw = bool(sell_price > 0 and sell_price < high_ticket_thresh and landed_bom > 0)
    asymmetry_ratio = (
        round(annual_net_surplus / max_unrecoverable, 2)
        if max_unrecoverable > 0
        else (99.0 if annual_net_surplus > 0 else 0.0)
    )

    return {
        "monthlyFixedBurn": monthly_fixed_burn,
        "livingFloorMonthly": living_floor,
        "livingFloorBurn": living_floor_burn,
        "targetIncomeMonthly": target_income,
        "targetIncomeBurn": target_income_burn,
        "variableCost": variable_cost,
        "contributionMargin": contribution_margin,
        "grossMarginPct": gross_margin_pct,
        "breakEvenUnitsMo": break_even_mo,
        "livingBreakEvenUnitsMo": living_be_mo,
        "targetIncomeUnitsMo": target_be_mo,
        "breakEvenUnitsDay": break_even_day,
        "growth2xUnitsMo": growth_2x_mo,
        "monthlySurplus": round(monthly_surplus),
        "livingMonthlySurplus": round(living_surplus),
        "targetIncomeSurplus": round(target_surplus),
        "defaultAliveStatus": alive_status,
        "capexPaybackMonths": capex_payback_mo,
        "totalCapitalAtRisk": total_car,
        "recoverableAmount": recoverable,
        "maxUnrecoverableLoss": max_unrecoverable,
        "distressLossAt50Pct": distress_loss_50,
        "annualNetSurplus": annual_net_surplus,
        "annualRecurring": annual_recurring,
        "year1TotalSurplus": year1_total_surplus,
        "isLowTicketHardware": is_low_ticket_hw,
        "asymmetryRatio": asymmetry_ratio,
    }


def compute_conservative_alive(
    econ: dict[str, Any] | None,
    profile: dict[str, Any] | None = None,
    meta: dict[str, Any] | None = None,
) -> dict[str, Any]:
    m = meta or load_meta_bundle()
    policy = m.get("founderConstraints", {}).get("volumeSanityPolicy", {})
    high_thresh = float(policy.get("highTicketThreshold", 2000))
    cap_hi = float(policy.get("maxConservativeUnitsHighTicket", 3))
    cap_lo = float(policy.get("maxConservativeUnitsLowTicket", 8))
    opt_units = float(policy.get("optimismFlagUnits", 15))

    e = econ or {}
    sell_price = max(0.0, float(e.get("sellPrice") or 0))
    target_units = max(0.0, float(e.get("targetMonthlyUnits") or 0))
    cap_units = cap_hi if sell_price >= high_thresh else cap_lo
    cons_units = min(target_units, cap_units)
    cons_ue = compute_unit_economics(e, profile=profile, meta=m, units_override=cons_units)
    return {
        "conservativeUnits": cons_units,
        "conservativeAlive": cons_ue["defaultAliveStatus"],
        "conservativeMonthlySurplus": cons_ue["monthlySurplus"],
        "conservativeLivingSurplus": cons_ue["livingMonthlySurplus"],
        "conservativeTargetSurplus": cons_ue["targetIncomeSurplus"],
        "isOptimisticVolume": target_units >= opt_units,
    }


def is_mom_test_verified(buyer: dict[str, Any] | None, meta: dict[str, Any] | None = None) -> bool:
    if not isinstance(buyer, dict):
        return False
    m = meta or load_meta_bundle()
    gate = m.get("rubric", {}).get("momTestGate", {})
    bypass = gate.get("bypassStages", ["Pilot / LOI"])
    if buyer.get("status") in bypass:
        return True
    proof_keys = gate.get("proofKeys", ["pastBehavior", "spendConfirmed", "concreteCommitment"])
    req = int(gate.get("requiredProofs", 2))
    mt = _as_dict(buyer.get("momTest"))
    return sum(1 for k in proof_keys if bool(mt.get(k))) >= req


def classify_buyer_outreach(buyer: dict[str, Any] | None, meta: dict[str, Any] | None = None) -> dict[str, Any]:
    status = str((buyer or {}).get("status") or "Not Sent").strip()
    mt_ok = is_mom_test_verified(buyer, meta)
    claims_high = status in ("Pain Confirmed", "Spec & Price Confirmed")
    is_soft = claims_high and not mt_ok
    if not status or status == "Not Sent":
        return {
            "bucket": "not_sent",
            "isVerified": False,
            "mtVerified": False,
            "isSoftCompliment": False,
            "badgeLabel": "Not Sent",
            "status": "Not Sent",
        }
    if status == "Pilot / LOI" or mt_ok:
        return {
            "bucket": "verified",
            "isVerified": True,
            "mtVerified": mt_ok,
            "isSoftCompliment": False,
            "badgeLabel": "LOI" if status == "Pilot / LOI" else "Mom Test Verified",
            "status": status,
        }
    return {
        "bucket": "contacted",
        "isVerified": False,
        "mtVerified": False,
        "isSoftCompliment": is_soft,
        "badgeLabel": "Unverified Praise" if is_soft else status,
        "status": status,
    }


def compute_capital_ceiling(
    raw_score: float,
    evidence_level: int,
    baseline_cap_override: float | None = None,
    meta: dict[str, Any] | None = None,
) -> dict[str, Any]:
    m = meta or load_meta_bundle()
    curve = m.get("founderConstraints", {}).get("capitalBreachCurve", {})
    if baseline_cap_override is not None and float(baseline_cap_override) > 0:
        baseline_cap = float(baseline_cap_override)
    else:
        baseline_cap = float(curve.get("baselineCap", 25000))
    threshold = float(curve.get("rawScoreThreshold", 85))
    max_score = float(curve.get("maxScore", 100))
    mult = float(curve.get("multiplier", 1.5))
    exp = float(curve.get("exponent", 2.2))
    req_level = int(curve.get("requiredEvidenceLevel", 4))
    req_code = str(curve.get("requiredEvidenceCode") or "L4")

    s = min(max_score, max(0.0, float(raw_score or 0)))
    theoretical = baseline_cap
    if s > threshold and max_score > threshold:
        ratio = (s - threshold) / (max_score - threshold)
        theoretical = float(round(baseline_cap * (1.0 + mult * (ratio ** exp))))
    unlocked = theoretical if int(evidence_level or 0) >= req_level else baseline_cap
    return {
        "baselineCap": int(baseline_cap) if baseline_cap.is_integer() else baseline_cap,
        "theoreticalCeiling": int(theoretical) if theoretical.is_integer() else theoretical,
        "unlockedCeiling": int(unlocked) if unlocked.is_integer() else unlocked,
        "breachAllowed": unlocked > baseline_cap,
        "requiresLevel": req_code,
    }


def get_capital_step_size(
    total_cap: float,
    scale_divisor: float | None = None,
    meta: dict[str, Any] | None = None,
) -> int:
    m = meta or load_meta_bundle()
    cur = m.get("founderConstraints", {}).get("currency", {})
    div = float(scale_divisor if scale_divisor is not None else cur.get("scaleDivisor", 1000))
    cfg_min = int(cur.get("minCapitalStep") or 0)
    if scale_divisor is not None:
        min_step = max(500, round(div / 2.0))
    else:
        min_step = cfg_min if cfg_min > 0 else max(500, round(div / 2.0))
    cap = max(0.0, float(total_cap or 0))
    prop_step = math.floor((cap / 50.0) / min_step + 0.5) * min_step
    return max(min_step, prop_step)


def scale_budget_tranches(
    total_cap: float,
    tranche_defs: list[dict[str, Any]] | None = None,
    scale_divisor: float | None = None,
    meta: dict[str, Any] | None = None,
) -> list[dict[str, Any]]:
    m = meta or load_meta_bundle()
    defs = tranche_defs if tranche_defs else m.get("founderConstraints", {}).get("budgetTranches", [])
    if not defs:
        return []
    cap = max(0.0, float(total_cap or 0))
    base_sum = sum(max(0.0, float(tr.get("cap") or 0)) for tr in defs)
    if base_sum <= 0 or round(cap) == round(base_sum):
        return [{**tr, "cap": int(max(0, round(float(tr.get("cap") or 0))))} for tr in defs]
    step = get_capital_step_size(cap, scale_divisor=scale_divisor, meta=m)
    remaining = cap
    out: list[dict[str, Any]] = []
    for idx, tr in enumerate(defs):
        if idx == len(defs) - 1:
            out.append({**tr, "cap": max(0, round(remaining))})
        else:
            raw = cap * (max(0.0, float(tr.get("cap") or 0)) / base_sum)
            scaled = math.floor(raw / step + 0.5) * step
            if raw > 0 and scaled < step and cap >= step * len(defs):
                scaled = step
            scaled = int(min(remaining, max(0, scaled)))
            remaining -= scaled
            out.append({**tr, "cap": scaled})
    return out


def _tier_lookup(val: float, tiers: list[list[float]], fallback: int) -> int:
    for thresh, pts in tiers:
        if val >= float(thresh):
            return int(pts)
    return int(fallback)


def _upper_tier_lookup(val: float, tiers: list[list[float]], fallback: int) -> int:
    for thresh, pts in tiers:
        if val <= float(thresh):
            return int(pts)
    return int(fallback)


def compute_heuristic_details(
    candidate: dict[str, Any],
    profile: dict[str, Any] | None = None,
    meta: dict[str, Any] | None = None,
    buyers: list[dict[str, Any]] | None = None,
    entity_roles: dict[str, str] | None = None,
) -> dict[str, Any]:
    """
    100% deterministic and idempotent rubric scoring derived from declarative
    meta/rubric.json -> scoringHeuristics (never reading candidate.scores).
    """
    m = meta or load_meta_bundle()
    heur = m.get("rubric", {}).get("scoringHeuristics", {})
    parsing_cfg = heur.get("parsing", {})
    kws = heur.get("keywords", {})
    rules = heur.get("rules", {})

    c = candidate or {}
    ko = _as_dict(c.get("knockouts"))
    fl = _as_dict(c.get("flags"))
    econ = _as_dict(c.get("econ"))
    dos = _as_dict(c.get("dossier"))
    fr = _as_dict(dos.get("fourRisks"))
    bp = _as_dict(dos.get("ballpark"))
    sources = [s for s in (c.get("sources") or []) if str(s).strip()]
    dpv = bool(c.get("deskPriceVerified"))
    links = _as_list(c.get("linkedEntities"))
    idea_kind = str(c.get("ideaKind") or "product").strip().lower()

    ttc_days = parse_time_to_cash_days(c.get("timeToCash"), int(parsing_cfg.get("defaultTimeToCashDays", 90)))
    _, arch, geo = parse_cell_parts(c.get("parametricCell"))

    ue = compute_unit_economics(econ, profile=profile, meta=m)
    cons = compute_conservative_alive(econ, profile=profile, meta=m)
    parsed_g0, eff_g0, g0_copy_warn = parse_gate0_cost(
        bp.get("gate0Cost"),
        float(econ.get("capex") or 0),
        ko.get("k5", True),
        parsing_cfg=parsing_cfg,
    )

    def _any_kw(text: str, kw_key: str) -> bool:
        words = kws.get(kw_key, [])
        return any(str(w).lower() in text for w in words)

    # 1. unitEcon (0-10)
    r_ue = rules.get("unitEcon", {})
    gm = ue["grossMarginPct"]
    pts_gm = _tier_lookup(gm, r_ue.get("gmTiers", [[72, 4], [58, 3], [42, 2], [25, 1]]), 0)
    sell_price = float(econ.get("sellPrice") or 0)
    be_thresh = int(r_ue.get("safeBeLowAspMaxUnits", 12) if sell_price < float(r_ue.get("lowAspThreshold", 500)) else r_ue.get("safeBeHighAspMaxUnits", 5))
    safe_be = ue["targetIncomeUnitsMo"]
    if ue["defaultAliveStatus"] == "SAFE_TARGET" and safe_be is not None and safe_be <= be_thresh:
        pts_be = 3
    elif ue["defaultAliveStatus"] in ("SAFE_TARGET", "LIVING_FLOOR"):
        pts_be = 2
    elif ue["defaultAliveStatus"] == "OP_ALIVE_ONLY":
        pts_be = 1
    else:
        pts_be = 0

    car = ue["totalCapitalAtRisk"]
    liq = _clamp_num(econ.get("liquidationPct"), 0.0, 100.0, 50.0)
    pts_cap = 0
    if car <= float(r_ue.get("maxCarForSafetyPt", 5000)):
        pts_cap += 1
    if ue["asymmetryRatio"] >= float(r_ue.get("minAsymmetryForPt", 4.0)) and car <= float(r_ue.get("maxCarForAsymmetryPt", 15000)):
        pts_cap += 1
    if liq >= float(r_ue.get("minLiquidationForPt", 50)) and ue["maxUnrecoverableLoss"] <= float(r_ue.get("maxUnrecoverableForPt", 5000)):
        pts_cap += 1
    if car > float(r_ue.get("hardCapZeroCar", 25000)):
        pts_cap = 0
    unit_econ = int(max(0, min(10, pts_gm + pts_be + pts_cap)))

    # 2. speedToCash (0-15)
    r_spd = rules.get("speedToCash", {})
    spd = _upper_tier_lookup(
        ttc_days,
        r_spd.get("dayTiers", [[14, 14], [21, 12], [30, 10], [45, 8], [60, 6], [90, 4]]),
        int(r_spd.get("fallbackPts", 2)),
    )
    if arch in ("A1", "A3") or fl.get("isSoftwareOrDigital"):
        spd += 1
    if dpv and len(sources) >= 2 and ttc_days <= 28:
        spd += 1
    if fl.get("requiresEnterpriseFieldSales") or fl.get("requiresDeepCustomRAndD"):
        spd -= 1
    if ko.get("k5") is False:
        spd = min(spd, int(r_spd.get("k5FailCap", 5)))
    speed_to_cash = int(max(0, min(15, spd)))

    # 3. gate0SpeedCost (0-10)
    r_g0 = rules.get("gate0SpeedCost", {})
    g0_c = _upper_tier_lookup(eff_g0, r_g0.get("costTiers", [[250, 5], [500, 4], [1000, 3], [2500, 1]]), 0)
    if ko.get("k5") is False:
        g0_s = 0
    else:
        g0_s = _upper_tier_lookup(ttc_days, r_g0.get("dayTiers", [[14, 4], [30, 3], [60, 2]]), int(r_g0.get("dayFallbackPts", 1)))
    g0_b = 1 if (fl.get("isSoftwareOrDigital") or idea_kind == "meta" or (dpv and len(sources) >= 2)) else 0
    g0 = g0_c + g0_s + g0_b
    if ko.get("k5") is False:
        g0 = min(g0, int(r_g0.get("k5FailCap", 4)))
    gate0_sc = int(max(0, min(10, g0)))

    # 4. blackBoxPurity (0-10) — Modular / Off-the-Shelf Build Leverage
    r_bb = rules.get("blackBoxPurity", {})
    bb_txt = str(c.get("blackbox") or "").lower()
    capex = max(0.0, float(econ.get("capex") or 0))
    if ko.get("k1") is False or fl.get("requiresDeepCustomRAndD"):
        bb = 1 if fl.get("requiresHighRegulatoryApproval") else 2 if fl.get("requiresPhysicalHardwareOps") else 3
    elif fl.get("requiresPhysicalHardwareOps"):
        bb = int(r_bb.get("physicalBase", 8))
        if _any_kw(bb_txt, "otsModuleKeywords") and capex <= float(r_bb.get("physicalMaxCapexForBonus", 3000)):
            bb += 1
        if _any_kw(bb_txt, "customComplexBuildKeywords"):
            bb -= 2
    else:
        bb = int(r_bb.get("digitalBase", 7))
        if _any_kw(bb_txt, "otsModuleKeywords"):
            bb += 1
        if capex <= float(r_bb.get("digitalMaxCapexForBonus", 4000)):
            bb += 1
        if _any_kw(bb_txt, "customComplexBuildKeywords"):
            bb -= 1
        if capex > float(r_bb.get("digitalHighCapexPenaltyAbove", 12000)):
            bb -= 1
    blackbox_p = int(max(0, min(10, bb)))

    # 5. ipPilotFit (0-5)
    r_ip = rules.get("ipPilotFit", {})
    salv_txt = (str(c.get("blackbox") or "") + " " + str(c.get("moat") or "")).lower()
    inv = max(0.0, float(econ.get("initialInventory") or 0))
    ip = 0
    if liq >= float(r_ip.get("minLiquidationPct", 50)) and capex <= float(r_ip.get("maxCapex", 5000)):
        ip += 1
    if not fl.get("requiresBespokeServiceLabor") and (arch in ("A1", "A2", "A3", "A4", "A6", "A7", "A8") or "reusable" in salv_txt or "product" in salv_txt):
        ip += 1
    if idea_kind == "meta" or len(links) >= int(r_ip.get("minLinkedEntities", 3)):
        ip += 1
    if sell_price >= float(r_ip.get("minSellPrice", 500)) or (
        inv <= float(r_ip.get("maxInvFallback", 2500)) and capex <= float(r_ip.get("maxCapexFallback", 3000))
    ):
        ip += 1
    if _any_kw(salv_txt, "salvagePivotKeywords"):
        ip += 1
    rec_txt = (str(c.get("name") or "") + " " + str(c.get("whatItIs") or "") + " " + str(c.get("moat") or "")).lower()
    if arch in ("A1", "A2", "A3", "A6", "A7", "A8") or _any_kw(rec_txt, "recurringRevenueKeywords"):
        ip += 1
    if ko.get("k2") is False:
        ip = min(ip, int(r_ip.get("k2FailCap", 2)))
    ip_pilot = int(max(0, min(5, ip)))

    # 6. volumeSafety (0-5)
    r_vs = rules.get("volumeSafety", {})
    bi_links = 0
    for lk in links:
        rel = str(lk.get("relation") or "").lower()
        eid = str(lk.get("entityId") or "")
        role = (entity_roles or {}).get(eid, "")
        if rel in ("buyer", "integrator") or role in ("Buyer", "Integrator"):
            bi_links += 1
    vs = 0
    if ko.get("k3") is not False and str(fr.get("channelSafety") or "LOW").upper() == "LOW":
        vs += 1
    if not fl.get("requiresHighRegulatoryApproval") and not fl.get("requiresEnterpriseFieldSales"):
        vs += 1
    if geo == "G1" or (
        geo == "G2"
        and sell_price >= float(r_vs.get("g2MinSellPrice", 500))
        and len(sources) >= int(r_vs.get("g2MinSources", 2))
    ):
        vs += 1
    if (
        bi_links >= int(r_vs.get("minBuyerIntegratorLinks", 2))
        or (idea_kind == "meta" and len(links) >= int(r_vs.get("minMetaLinks", 2)))
    ) and not fl.get("requiresBespokeServiceLabor"):
        vs += 1
    if (
        cons["conservativeAlive"] in ("SAFE_TARGET", "LIVING_FLOOR")
        and float(econ.get("targetMonthlyUnits") or 0) <= float(r_vs.get("maxReasonableMonthlyUnits", 15))
    ):
        vs += 1
    if fl.get("requiresHighRegulatoryApproval") or ko.get("k3") is False:
        vs = min(vs, int(r_vs.get("k3OrRegFailCap", 1)))
    vol_safe = int(max(0, min(5, vs)))

    # 7. softwareAiMoat (0-10)
    r_sm = rules.get("softwareAiMoat", {})
    moat_txt = " ".join([str(c.get("moat") or ""), str(c.get("whatItIs") or ""), str(c.get("blackbox") or "")]).lower()
    if not fl.get("requiresPhysicalHardwareOps"):
        sm = int(r_sm.get("digitalBase", 3))
        if _any_kw(moat_txt, "engineeringMoatStackKeywords"):
            sm += 2
        if _any_kw(moat_txt, "calibrationSigningTraceKeywords"):
            sm += 2
        if _any_kw(moat_txt, "workflowCouplingKeywords"):
            sm += 1
        if len(sources) >= 2 and ko.get("k4") is not False:
            sm += 1
        if idea_kind == "meta" or (arch in ("A1", "A2", "A3", "A6", "A7", "A8") and len(sources) >= 2):
            sm += 1
        if arch in ("A1", "A2", "A3", "A6", "A7", "A8") or _any_kw(moat_txt, "recurringRevenueKeywords"):
            sm += 1
        if _any_kw(moat_txt, "commodityPenaltyKeywords") or ko.get("k4") is False:
            sm = min(sm, int(r_sm.get("k4FailCap", 4)))
        sw_moat = int(max(0, min(10, sm)))
    else:
        sm = int(r_sm.get("physicalBase", 3))
        if _any_kw(moat_txt, "physicalToolingKeywords"):
            sm += 2
        if _any_kw(moat_txt, "consumableEcosystemLockKeywords"):
            sm += 2
        if _any_kw(moat_txt, "switchingCostFixtureKeywords"):
            sm += 1
        if len(sources) >= 2 and ko.get("k4") is not False:
            sm += 1
        if _any_kw(moat_txt, "commodityPenaltyKeywords") or ko.get("k4") is False:
            sm = min(sm, int(r_sm.get("penaltyCap", 3)))
        sw_moat = int(max(0, min(10, sm)))

    # 8. bleedingBudget (0-20)
    r_bld = rules.get("bleedingBudget", {})
    des_map = r_bld.get("desirabilityBaseline", {"LOW": 5, "MED": 2, "HIGH": 1})
    des = str(fr.get("desirability") or "MED").upper()
    bb_pts = int(des_map.get(des, 2))
    inc_raw = str(c.get("competitors") or "") + " " + str(dos.get("replaces") or "")
    inc_txt = inc_raw.lower()
    inc_hits = sum(1 for k in kws.get("incumbentPriceKeywords", []) if str(k).lower() in inc_txt)
    inc_price = parse_max_currency_token(inc_raw, float(parsing_cfg.get("secondaryCurrencyRate", 1.0)))
    ratio = (inc_price / sell_price) if sell_price > 0 else 0.0
    if ratio >= 5.0 or inc_hits >= 3:
        bb_pts += 5
    elif ratio >= 2.5 or inc_hits >= 2:
        bb_pts += 3
    elif ratio >= 1.5 or inc_hits >= 1:
        bb_pts += 2

    pain_txt = " ".join([
        str(dos.get("problemSolved") or ""),
        str(c.get("demandSupply") or ""),
        str(c.get("whatItIs") or ""),
    ]).lower()
    for grp in kws.get("bleedingPainGroups", []):
        if any(str(w).lower() in pain_txt for w in grp):
            bb_pts += 1

    if dpv and len(sources) >= 2:
        bb_pts += 4
    elif dpv and len(sources) >= 1:
        bb_pts += 1

    if buyers:
        cid = str(c.get("id") or "")
        mom_count = sum(
            1 for b in buyers
            if str(b.get("candidateId") or "") == cid
            and (
                b.get("status") == "Pilot / LOI"
                or (b.get("status") in ("Pain Confirmed", "Spec & Price Confirmed") and is_mom_test_verified(b, m))
            )
        )
        if mom_count >= 2:
            bb_pts += 3
        elif mom_count == 1:
            bb_pts += 2

    if ko.get("k4") is False:
        bb_pts -= int(r_bld.get("k4FailPenalty", 3))
    bleeding = int(max(int(r_bld.get("minScore", 2)), min(int(r_bld.get("maxScore", 20)), bb_pts)))

    # 9. channelReach (0-15)
    r_cr = rules.get("channelReach", {})
    geo_base = r_cr.get("geoBaseline", {"G1": 10, "G2": 8, "G3": 7, "DEFAULT": 7})
    cr = int(geo_base.get(geo, geo_base.get("DEFAULT", 7)))
    if bi_links >= 2:
        cr += 1
    if dpv and len(sources) >= 2:
        cr += 1
    dist_txt = str(dos.get("distributionEngine") or "").lower()
    if _any_kw(dist_txt, "directDemoChannelKeywords"):
        cr += 1
    if fl.get("isSoftwareOrDigital") or arch in ("A1", "A3"):
        cr += 1
    if dpv and len(sources) >= 2 and geo == "G1":
        cr += 1
    if fl.get("requiresEnterpriseFieldSales"):
        cr -= int(r_cr.get("fieldSalesPenalty", 3))
    if fl.get("requiresDeepCustomRAndD"):
        cr -= int(r_cr.get("customRdPenalty", 2))
    if fl.get("requiresHighRegulatoryApproval"):
        cr -= int(r_cr.get("regulatoryPenalty", 2))
    chan_reach = int(max(int(r_cr.get("minScore", 2)), min(int(r_cr.get("maxScore", 15)), cr)))

    scores = {
        "bleedingBudget": bleeding,
        "speedToCash": speed_to_cash,
        "channelReach": chan_reach,
        "unitEcon": unit_econ,
        "blackBoxPurity": blackbox_p,
        "gate0SpeedCost": gate0_sc,
        "ipPilotFit": ip_pilot,
        "softwareAiMoat": sw_moat,
        "volumeSafety": vol_safe,
    }
    raw_score = sum(scores.values())

    cand_with_scores = dict(c)
    cand_with_scores["scores"] = scores
    coherence_warnings = audit_score_coherence(
        cand_with_scores,
        profile=profile,
        meta=m,
        buyers=buyers,
        _precomputed=(ue, cons, g0_copy_warn),
    )

    return {
        "scores": scores,
        "rawScore": raw_score,
        "unitEcon": ue,
        "conservative": cons,
        "timeToCashDays": ttc_days,
        "parsedGate0Cost": parsed_g0,
        "effectiveGate0Cost": eff_g0,
        "coherenceWarnings": coherence_warnings,
    }


def compute_heuristic_scores(
    candidate: dict[str, Any],
    profile: dict[str, Any] | None = None,
    meta: dict[str, Any] | None = None,
    buyers: list[dict[str, Any]] | None = None,
) -> dict[str, int]:
    """Compute canonical 9-criterion heuristic scores for a candidate."""
    return compute_heuristic_details(candidate, profile=profile, meta=meta, buyers=buyers)["scores"]


def audit_score_coherence(
    candidate: dict[str, Any],
    profile: dict[str, Any] | None = None,
    meta: dict[str, Any] | None = None,
    buyers: list[dict[str, Any]] | None = None,
    _precomputed: tuple[dict[str, Any], dict[str, Any], bool] | None = None,
) -> list[dict[str, str]]:
    """Detect record-level and score-level coherence warnings."""
    m = meta or load_meta_bundle()
    sym = get_currency_symbol(m)
    c = candidate or {}
    ko = _as_dict(c.get("knockouts"))
    sc = _as_dict(c.get("scores"))
    econ = _as_dict(c.get("econ"))
    dos = _as_dict(c.get("dossier"))
    bp = _as_dict(dos.get("ballpark"))
    sources = [s for s in (c.get("sources") or []) if str(s).strip()]
    dpv = bool(c.get("deskPriceVerified"))

    if _precomputed is not None:
        ue, cons, g0_copy_warn = _precomputed
    else:
        ue = compute_unit_economics(econ, profile=profile, meta=m)
        cons = compute_conservative_alive(econ, profile=profile, meta=m)
        parsing_cfg = m.get("rubric", {}).get("scoringHeuristics", {}).get("parsing", {})
        _, _, g0_copy_warn = parse_gate0_cost(bp.get("gate0Cost"), float(econ.get("capex") or 0), ko.get("k5", True), parsing_cfg=parsing_cfg)

    warnings: list[dict[str, str]] = []
    prov = normalize_data_provenance(c.get("dataProvenance"), default="ai_ballpark")
    if dpv and not sources:
        warnings.append({
            "code": "COHERENCE_DPV_EMPTY_SOURCES",
            "severity": "error",
            "message": "deskPriceVerified is true but sources[] is empty.",
        })
    if (not dpv) and sources and prov != "ai_ballpark":
        warnings.append({
            "code": "COHERENCE_SOURCES_UNVERIFIED",
            "severity": "error",
            "message": "sources[] is non-empty but deskPriceVerified is false.",
        })
    if ko.get("k1") is False and int(sc.get("blackBoxPurity") or 0) > 3:
        warnings.append({
            "code": "COHERENCE_K1_MODULARITY_HIGH",
            "severity": "warn",
            "message": f"k1 is false but blackBoxPurity={sc.get('blackBoxPurity')} (>3).",
        })
    if g0_copy_warn:
        warnings.append({
            "code": "COHERENCE_GATE0_CAPEX_COPY",
            "severity": "info",
            "message": "ballpark.gate0Cost mirrors Gate 1-2 econ.capex; heuristic normalized effective Gate 0 cost.",
        })
    if cons["isOptimisticVolume"] and cons["conservativeAlive"] in ("OP_ALIVE_ONLY", "BURNING"):
        warnings.append({
            "code": "COHERENCE_OPTIMISTIC_VOLUME",
            "severity": "warn",
            "message": f"targetMonthlyUnits={econ.get('targetMonthlyUnits')} masks {cons['conservativeAlive']} under conservative volume ({cons['conservativeUnits']} u/mo).",
        })
    if int(sc.get("unitEcon") or 0) >= 8 and (ue["grossMarginPct"] < 45.0 or ue["livingMonthlySurplus"] < 0):
        warnings.append({
            "code": "COHERENCE_UNITECON_MISMATCH",
            "severity": "warn",
            "message": f"unitEcon={sc.get('unitEcon')} despite GM={ue['grossMarginPct']}% / livingSurplus={sym}{ue['livingMonthlySurplus']}.",
        })
    nar_policy = m.get("narrativePolicy", {}) if isinstance(m, dict) else {}
    coh_rule = nar_policy.get("coherenceRule", {}) if isinstance(nar_policy, dict) else {}
    if nar_policy and coh_rule.get("enabled", True):
        nar_res = evaluate_narrative_policy(c, meta=m)
        if not nar_res["ok"]:
            warnings.append({
                "code": str(coh_rule.get("code") or "THIN_NARRATIVE"),
                "severity": str(coh_rule.get("severity") or "warn"),
                "message": f"Narrative below plain-English standard: {'; '.join(nar_res['issues'])}.",
            })

    breakdown = compute_expense_breakdown(c, profile=profile, meta=m)
    if not breakdown["isLegacyFallback"]:
        rec = breakdown["reconciliation"]
        delta_parts: list[str] = []
        if rec["capexExceedsWarn"]:
            cap_info = breakdown["oneTimeCapex"]
            delta_parts.append(
                f"capexItems {sym}{cap_info['itemizedTotal']} vs econ.capex {sym}{cap_info['econCapex']} (delta {rec['capexDelta']:+d})"
            )
        if rec["bomExceedsWarn"]:
            bom_info = breakdown["recurringPerUnit"]
            delta_parts.append(
                f"bomItems {sym}{bom_info['itemizedBomTotal']} vs econ.landedBom {sym}{bom_info['econLandedBom']} (delta {rec['bomDelta']:+d})"
            )
        if rec["workingCapitalExceedsWarn"]:
            wc_info = breakdown["workingCapital"]
            delta_parts.append(
                f"workingCapitalItems {sym}{wc_info['itemizedTotal']} vs econ.initialInventory {sym}{wc_info['econInitialInventory']} (delta {rec['workingCapitalDelta']:+d})"
            )
        if delta_parts:
            warnings.append({
                "code": "COHERENCE_RESOURCE_ECON_DELTA",
                "severity": "warn",
                "message": f"Itemized resource totals diverge from econ metrics: {'; '.join(delta_parts)}.",
            })
    return warnings


def compute_evidence_level(
    candidate: dict[str, Any],
    buyers: list[dict[str, Any]] | None = None,
    experiments: list[dict[str, Any]] | None = None,
    meta: dict[str, Any] | None = None,
) -> dict[str, Any]:
    m = meta or load_meta_bundle()
    tiers = m.get("rubric", {}).get("evidenceTiers", {})
    cid = str(candidate.get("id") or "")
    linked_buyers = [b for b in (buyers or []) if str(b.get("candidateId") or "") == cid]
    linked_exps = [e for e in (experiments or []) if str(e.get("candidateId") or "") == cid]

    pain_confirmed = sum(
        1 for b in linked_buyers
        if b.get("status") in ("Pain Confirmed", "Spec & Price Confirmed", "Pilot / LOI") and is_mom_test_verified(b, m)
    )
    spec_confirmed = sum(
        1 for b in linked_buyers
        if b.get("status") in ("Spec & Price Confirmed", "Pilot / LOI") and is_mom_test_verified(b, m)
    )
    pilot_signed = sum(1 for b in linked_buyers if b.get("status") == "Pilot / LOI")
    passed_exps = sum(1 for e in linked_exps if e.get("status") == "Passed")

    code = "L0"
    if pilot_signed >= 1:
        code = "L4"
    elif spec_confirmed >= 3 or (spec_confirmed >= 2 and passed_exps >= 1):
        code = "L3"
    elif pain_confirmed >= 2 or (pain_confirmed >= 1 and passed_exps >= 1):
        code = "L2"
    elif bool(candidate.get("deskPriceVerified")) or passed_exps >= 1:
        code = "L1"

    tier_obj = dict(tiers.get(code) or {"code": code, "level": int(code[1]), "cap": 25})
    return tier_obj


def _resolve_effective_scores(
    candidate: dict[str, Any],
    profile: dict[str, Any] | None = None,
    meta: dict[str, Any] | None = None,
    buyers: list[dict[str, Any]] | None = None,
) -> dict[str, int]:
    """Resolve effective 9-key rubric scores, falling back to heuristic scores when empty or all-zero."""
    m = meta or load_meta_bundle()
    rubric_items = m.get("rubric", {}).get("rubric", [])
    stored = _as_dict(candidate.get("scores"))
    all_zero_or_missing = not stored or all(float(stored.get(item["key"]) or 0) <= 0 for item in rubric_items)
    if all_zero_or_missing:
        heur = compute_heuristic_details(candidate, profile=profile, meta=m, buyers=buyers)
        base = dict(heur.get("scores") or {})
        for item in rubric_items:
            k = str(item["key"])
            val = stored.get(k)
            if val is not None and float(val or 0) > 0:
                base[k] = int(max(0, min(int(item["max"]), round(float(val)))))
        return base
    out: dict[str, int] = {}
    for item in rubric_items:
        k = str(item["key"])
        raw_v = stored.get(k, 0)
        out[k] = int(max(0, min(int(item["max"]), round(float(0 if raw_v is None else raw_v)))))
    return out


def evaluate_candidate(
    candidate: dict[str, Any],
    profile: dict[str, Any] | None = None,
    meta: dict[str, Any] | None = None,
    buyers: list[dict[str, Any]] | None = None,
    experiments: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    """Full backend evaluation returning scores, limitStatus, conservativeAlive, coherenceWarnings, and verdict."""
    m = meta or load_meta_bundle()
    active_profile = merge_profile(profile, m)
    ko_list = m.get("knockouts", {}).get("knockouts", [])
    ko = _as_dict(candidate.get("knockouts"))
    failed_ko = [k["id"] for k in ko_list if ko.get(k["id"]) is False]
    all_ko_pass = len(failed_ko) == 0

    mismatches = detect_profile_mismatches(candidate, active_profile, m)
    limit_status, limit_reasons = classify_limit_status(candidate, active_profile, m)
    evidence = compute_evidence_level(candidate, buyers=buyers, experiments=experiments, meta=m)

    rubric_items = m.get("rubric", {}).get("rubric", [])
    effective_scores = _resolve_effective_scores(candidate, profile=active_profile, meta=m, buyers=buyers)
    raw_score = sum(
        int(max(0, min(int(item["max"]), round(float(effective_scores.get(item["key"], 0))))))
        for item in rubric_items
    )
    effective_readiness = min(raw_score, int(evidence.get("cap", 25))) if all_ko_pass else 0
    econ = _as_dict(candidate.get("econ"))
    ue = compute_unit_economics(econ, profile=active_profile, meta=m)
    cons = compute_conservative_alive(econ, profile=active_profile, meta=m)
    ttc_days = parse_time_to_cash_days(candidate.get("timeToCash"))
    warnings = audit_score_coherence(candidate, profile=active_profile, meta=m, buyers=buyers)
    blocking_warnings = [w for w in warnings if w.get("severity") == "error"]

    total_k = len(ko_list) or 5
    ev_level = int(evidence.get("level", 0))
    ev_code = str(evidence.get("code", "L0"))
    ev_cap = int(evidence.get("cap", 25))
    max_in_limit_capex = float(m.get("knockouts", {}).get("limitPolicy", {}).get("maxInLimitCapex", 25000))

    if not all_ko_pass:
        is_ool_stretch = (ko.get("k2") is False or float(econ.get("capex") or 0) > max_in_limit_capex) and ko.get("k1") is not False and ko.get("k3") is not False
        tier = "KILL_STAGE2_OOL" if is_ool_stretch else "KILL_HARD"
        verdict = {
            "code": "KILL",
            "tier": tier,
            "shopAction": "PARK_OR_REFRAME" if is_ool_stretch else "DROP_OR_REFRAME",
            "fitScore": 0,
            "label": f"AUTO-KILL ({total_k - len(failed_ko)}/{total_k} K)",
            "tone": "danger",
            "reasons": limit_reasons or ["KNOCKOUT_FAILED"],
        }
    elif mismatches:
        verdict = {
            "code": "MISMATCH",
            "tier": "MISMATCH",
            "shopAction": "REFRAME_OR_SKIP",
            "fitScore": max(0, raw_score - 25),
            "label": f"PROFILE CAUTION ({len(mismatches)})",
            "tone": "warn",
            "reasons": [mm["flag"] for mm in mismatches],
        }
    elif ev_code == "L4":
        verdict = {
            "code": "LOCK_READY",
            "tier": "LOCK_READY",
            "shopAction": "LOCK_PILOT",
            "fitScore": raw_score,
            "label": "PILOT VERIFIED — READY TO LOCK",
            "tone": "success",
            "reasons": [],
        }
    elif ev_code == "L3":
        verdict = {
            "code": "SPEC_CONFIRMED",
            "tier": "SPEC_CONFIRMED",
            "shopAction": "CLOSE_PAID_PILOT",
            "fitScore": raw_score,
            "label": "SPEC CONFIRMED — CLOSE PILOT",
            "tone": "success",
            "reasons": [],
        }
    elif ev_code == "L2":
        verdict = {
            "code": "VALIDATING",
            "tier": "VALIDATING",
            "shopAction": "PUSH_TO_SPEC_LOCK",
            "fitScore": raw_score,
            "label": "PAIN CONFIRMED — PUSH TO SPEC",
            "tone": "info",
            "reasons": [],
        }
    else:
        has_sources = len([s for s in (candidate.get("sources") or []) if str(s).strip()]) > 0
        if (
            ev_level >= 1
            and raw_score >= 76
            and cons["conservativeAlive"] in ("SAFE_TARGET", "LIVING_FLOOR")
            and ttc_days <= 45
            and limit_status == "IN_LIMITS"
            and len(blocking_warnings) == 0
        ):
            tier = "STRONG_CONTENDER"
            shop_action = "SHORTLIST_CANDIDATE"
            label = f"STRONG CONTENDER ({ev_code} · FIT {raw_score})"
            tone = "success"
        elif ev_level >= 1 and raw_score >= 64 and limit_status == "IN_LIMITS":
            tier = "SOLID_DESK_VERIFIED"
            shop_action = "RUN_48H_OUTREACH"
            label = f"DESK VERIFIED ({ev_code} · CAP {ev_cap}%)"
            tone = "info"
        elif ev_level == 0 and not has_sources and raw_score >= 64 and limit_status == "IN_LIMITS":
            tier = "NEEDS_PRICE_PROOF"
            shop_action = "VERIFY_SOURCES_L1"
            label = f"NEEDS L1 SOURCES ({ev_code} · CAP {ev_cap}%)"
            tone = "warn"
        else:
            tier = "MARGIN_OR_VOLUME_WATCH"
            shop_action = "STRESS_TEST_ECON"
            label = f"ECON / SCORE WATCH ({ev_code} · CAP {ev_cap}%)"
            tone = "warn"

        fit_bonus = 6 if tier == "STRONG_CONTENDER" else 2 if tier == "SOLID_DESK_VERIFIED" else 0
        verdict = {
            "code": "HYPOTHESIS",
            "tier": tier,
            "shopAction": shop_action,
            "fitScore": min(100, raw_score + fit_bonus),
            "label": label,
            "tone": tone,
            "reasons": limit_reasons,
        }

    return {
        "allKnockoutsPass": all_ko_pass,
        "failedKnockouts": failed_ko,
        "mismatches": mismatches,
        "limitStatus": limit_status,
        "limitReasons": limit_reasons,
        "rawScore": raw_score,
        "effectiveScores": effective_scores,
        "evidence": evidence,
        "effectiveReadiness": effective_readiness,
        "unitEcon": ue,
        "conservative": cons,
        "timeToCashDays": ttc_days,
        "coherenceWarnings": warnings,
        "verdict": verdict,
    }


def derive_tags_and_cluster(
    candidate: dict[str, Any],
    eval_info: dict[str, Any] | None = None,
    meta: dict[str, Any] | None = None,
) -> tuple[list[str], str]:
    """Deterministically derive multi-label tags and primary semanticCluster purely from meta/taxonomy.json."""
    m = meta or load_meta_bundle()
    tax = m.get("taxonomy", {})
    tag_defs = tax.get("tagDefinitions", {})
    semantic_clusters = sorted(
        tax.get("semanticClusters", []),
        key=lambda sc: int(sc.get("priority", 999)),
    )

    c = candidate or {}
    cid = str(c.get("id") or "")
    idea_kind = str(c.get("ideaKind") or ("meta" if cid.startswith("meta-") else "product")).strip().lower()
    track = str(c.get("track") or "")
    lens, _, geo = parse_cell_parts(c.get("parametricCell"))
    ko = _as_dict(c.get("knockouts"))
    fl = _as_dict(c.get("flags"))
    econ = _as_dict(c.get("econ"))
    dos = _as_dict(c.get("dossier"))
    sources = [s for s in (c.get("sources") or []) if str(s).strip()]

    ev = eval_info or {}
    limit_status = ev.get("limitStatus")
    if not limit_status:
        limit_status, _ = classify_limit_status(c, meta=m)
    cons_alive = ev.get("conservativeAlive") or (ev.get("conservative") or {}).get("conservativeAlive")
    if not cons_alive:
        cons_alive = compute_conservative_alive(econ, meta=m)["conservativeAlive"]
    ttc_days = parse_time_to_cash_days(c.get("timeToCash"))
    capex = max(0.0, float(econ.get("capex") or 0))

    core_txt = " ".join([
        str(c.get("name") or ""),
        str(c.get("whatItIs") or ""),
        str(c.get("buyer") or ""),
    ]).lower()
    full_txt = " ".join([
        core_txt,
        str(c.get("blackbox") or ""),
        str(c.get("moat") or ""),
        str(dos.get("physicalForm") or ""),
        str(dos.get("distributionEngine") or ""),
    ]).lower()

    tags: list[str] = []
    seen_tags: set[str] = set()

    def _add_tag(t: str) -> None:
        if t and t not in seen_tags:
            seen_tags.add(t)
            tags.append(t)

    for cat in ("domain", "stack", "channel", "fit"):
        for item in tag_defs.get(cat, []):
            t_name = str(item.get("tag") or "").strip()
            if not t_name:
                continue
            matched = False
            if "cellGeo" in item and geo == item["cellGeo"]:
                matched = True
            if "requireKnockoutTrue" in item:
                k_req = item["requireKnockoutTrue"]
                ex_flag = item.get("excludeFlag")
                if ko.get(k_req, True) is not False and (not ex_flag or not fl.get(ex_flag)):
                    matched = True
            if "maxTimeToCashDays" in item and ttc_days <= float(item["maxTimeToCashDays"]):
                matched = True
            if "maxCapex" in item and capex <= float(item["maxCapex"]):
                matched = True
            if "requireConservativeAliveIn" in item and cons_alive in item["requireConservativeAliveIn"]:
                matched = True
            if "requireIdeaKind" in item and idea_kind == item["requireIdeaKind"]:
                matched = True
            if "requireLimitStatus" in item and limit_status == item["requireLimitStatus"]:
                matched = True
            if item.get("requireMissingSources") and len(sources) == 0:
                matched = True
            if not matched and item.get("keywords"):
                hay = core_txt if cat == "domain" else full_txt
                if any(str(kw).lower() in hay for kw in item["keywords"]):
                    matched = True
            if matched:
                _add_tag(t_name)

    cluster = ""
    default_cluster = ""
    for sc in semantic_clusters:
        key = str(sc.get("key") or "").strip()
        if not key:
            continue
        if sc.get("isDefault") and not default_cluster:
            default_cluster = key
        if sc.get("matchIdeaKind") and idea_kind == sc["matchIdeaKind"]:
            cluster = key
            break
        if sc.get("matchLimitStatus") and limit_status == sc["matchLimitStatus"]:
            cluster = key
            break
        if sc.get("matchTracks") and track in sc["matchTracks"]:
            cluster = key
            break
        if sc.get("matchLenses") and lens in sc["matchLenses"]:
            cluster = key
            break
        if sc.get("keywords") and any(str(w).lower() in core_txt for w in sc["keywords"]):
            cluster = key
            break

    if not cluster:
        cluster = default_cluster or (semantic_clusters[-1]["key"] if semantic_clusters else "sem-saas-workflow")

    return sorted(tags), cluster


def get_default_self_graph(meta: dict[str, Any] | None = None) -> dict[str, Any]:
    m = meta or load_meta_bundle()
    pd = get_default_profile(m)
    return {
        "id": "default",
        "capitalCeiling": float(pd.get("hardCap", 25000)),
        "runwayMonths": 12.0,
        "weeklyHoursAvailable": 20.0,
        "paybackHorizonDays": 60,
        "riskTolerance": "balanced",
        "verifiableSkills": [],
        "ownedAssets": [],
        "socialAgency": [],
        "interests": [],
        "antiGoals": [],
        "groundRealitiesNote": "",
    }


def evaluate_self_graph_constraints(
    opp: dict[str, Any],
    self_graph: dict[str, Any] | None = None,
    profile: dict[str, Any] | None = None,
    meta: dict[str, Any] | None = None,
) -> dict[str, Any]:
    m = meta or load_meta_bundle()
    sg = self_graph if isinstance(self_graph, dict) else get_default_self_graph(m)
    econ = _as_dict(opp.get("econ"))
    ue = compute_unit_economics(econ, profile=profile, meta=m)

    cap_req = round(max(0.0, float(econ.get("capex") or 0)) + max(0.0, float(econ.get("initialInventory") or 0)))
    raw_hrs = opp.get("requiredWeeklyHours") if opp.get("requiredWeeklyHours") is not None else opp.get("required_weekly_hours", 15)
    try:
        weekly_hrs = max(0.0, float(raw_hrs) if raw_hrs is not None else 15.0)
    except (TypeError, ValueError):
        weekly_hrs = 15.0
    raw_pb = opp.get("paybackDays") if opp.get("paybackDays") is not None else opp.get("payback_days")
    if raw_pb is not None:
        try:
            payback_days = max(1, round(float(raw_pb)))
        except (TypeError, ValueError):
            payback_days = parse_time_to_cash_days(opp.get("timeToCash"))
    else:
        payback_days = parse_time_to_cash_days(opp.get("timeToCash"))

    cap_limit = max(0.0, float(sg.get("capitalCeiling", sg.get("capital_ceiling", 25000))))
    hrs_limit = max(1.0, float(sg.get("weeklyHoursAvailable", sg.get("weekly_hours_available", 20))))
    pb_limit = max(1, round(float(sg.get("paybackHorizonDays", sg.get("payback_horizon_days", 60)))))
    runway_months = max(0.5, float(sg.get("runwayMonths", sg.get("runway_months", 12))))
    runway_days = max(15, round(runway_months * 30.0))
    risk_tol = str(sg.get("riskTolerance") or sg.get("risk_tolerance") or "balanced").strip().lower()

    violations: list[dict[str, Any]] = []
    if cap_req > cap_limit:
        violations.append({
            "code": "CAPITAL_EXCEEDED",
            "label": "Capital > Ceiling",
            "actual": cap_req,
            "limit": round(cap_limit),
        })
    if weekly_hrs > hrs_limit:
        violations.append({
            "code": "HOURS_EXCEEDED",
            "label": "Weekly Hours > Limit",
            "actual": round(weekly_hrs, 1),
            "limit": round(hrs_limit, 1),
        })
    if payback_days > pb_limit:
        violations.append({
            "code": "PAYBACK_EXCEEDED",
            "label": "Payback > Horizon",
            "actual": payback_days,
            "limit": pb_limit,
        })
    if payback_days > runway_days:
        violations.append({
            "code": "RUNWAY_EXCEEDED",
            "label": "Payback > Runway",
            "actual": payback_days,
            "limit": runway_days,
        })
    if risk_tol == "conservative" and (cap_req > cap_limit * 0.5 or float(ue.get("maxUnrecoverableLoss") or 0) > cap_limit * 0.25):
        violations.append({
            "code": "RISK_EXCEEDED",
            "label": "Downside Exceeds Conservative Tolerance",
            "actual": round(float(ue.get("maxUnrecoverableLoss") or 0)),
            "limit": round(cap_limit * 0.25),
        })

    lev_raw = _as_list(opp.get("leverageTags")) or _as_list(opp.get("leverage_tags"))
    dossier = _as_dict(opp.get("dossier"))
    raw_what = str(opp.get("whatItIs") or opp.get("problem_statement") or "")
    stripped_what = _strip_customer_pain_clauses(raw_what)
    opp_hay = " ".join([
        str(opp.get("name") or opp.get("title") or ""),
        str(opp.get("track") or ""),
        stripped_what,
        str(dossier.get("solutionDetail") or ""),
        str(dossier.get("physicalForm") or ""),
        str(opp.get("riskCatch") or ""),
        str(opp.get("blackbox") or ""),
        str(opp.get("moat") or ""),
        " ".join(str(x) for x in lev_raw),
        " ".join(str(x) for x in (opp.get("tags") or [])),
    ]).lower()
    opp_hay_norm = re.sub(r"[^a-z0-9]+", " ", opp_hay)
    opp_words = set(re.findall(r"[a-z0-9]{4,}", opp_hay))
    advisories: list[dict[str, Any]] = []
    anti_goals = sg.get("antiGoals") or sg.get("anti_goals") or []
    for ag in anti_goals:
        ag_label = str(ag.get("name") or ag.get("label") or ag) if isinstance(ag, dict) else str(ag)
        all_toks = [tok for tok in _extract_leverage_tokens(ag) if len(tok) >= 4]
        spec_toks = [tok for tok in all_toks if tok not in _ANTI_GOAL_GENERIC_TOKENS]
        spec_set = set(spec_toks)
        ag_norm_words = [w for w in re.findall(r"[a-z0-9]{3,}", ag_label.lower()) if w not in _STOP_LEV]
        bigrams = [
            f"{ag_norm_words[i]} {ag_norm_words[i + 1]}"
            for i in range(len(ag_norm_words) - 1)
            if ag_norm_words[i] in spec_set or ag_norm_words[i + 1] in spec_set
        ]

        def _has_bg(bg: str) -> bool:
            return (
                f" {bg} " in opp_hay_norm
                or opp_hay_norm.startswith(f"{bg} ")
                or opp_hay_norm.endswith(f" {bg}")
                or opp_hay_norm == bg
            )

        matched = False
        if len(spec_toks) == 1 and len(all_toks) <= 2:
            matched = spec_toks[0] in opp_words
        elif len(spec_toks) >= 2:
            spec_hits = sum(1 for tok in spec_toks if tok in opp_words)
            matched = spec_hits >= 2 or any(_has_bg(bg) for bg in bigrams)
        elif len(spec_toks) == 1 and len(all_toks) > 2:
            matched = any(_has_bg(bg) for bg in bigrams)
        elif len(ag_norm_words) >= 2:
            matched = f"{ag_norm_words[0]} {ag_norm_words[1]}" in opp_hay_norm

        if matched:
            advisories.append({
                "code": "ANTI_GOAL_CONFLICT",
                "label": "Conflicts with Anti-Goal",
                "detail": ag_label,
            })

    return {
        "passes": len(violations) == 0,
        "violations": violations,
        "advisories": advisories,
        "metrics": {
            "capitalRequired": cap_req,
            "weeklyHours": round(weekly_hrs, 1),
            "paybackDays": payback_days,
            "maxUnrecoverableLoss": round(float(ue.get("maxUnrecoverableLoss") or 0)),
        },
    }


_STOP_LEV = {"and", "the", "for", "with"}
_ANTI_GOAL_GENERIC_TOKENS = {
    "margin", "margins", "manual", "manually", "multi", "month", "months", "commercial",
    "high", "low", "cost", "costs", "heavy", "long", "slow", "small", "large", "scale",
    "team", "teams", "work", "ops", "operations", "process", "data", "tool", "tools",
    "system", "systems", "model", "service", "services", "business", "customer", "customers",
    "client", "clients", "product", "products",
}
_PAIN_CLAUSE_RE = re.compile(
    r"\b(?:replaces?|eliminates?|automates?|removes?|ends?|solves?|stops?|catches?|prevents?|avoids?|without|instead\s+of|tired\s+of|pain\s+of|customers?\s+(?:currently\s+)?(?:suffer|face|do|waste|spend|struggle|handle|endure))\b[^.;,\n]{0,75}",
    re.IGNORECASE,
)


def _strip_customer_pain_clauses(text: str) -> str:
    return _PAIN_CLAUSE_RE.sub(" ", str(text or ""))
_COMMITMENT_TIER_WEIGHTS = {
    "opinion": 0.25,
    "desk": 0.45,
    "time": 0.75,
    "cash": 1.0,
}


def _tokenize_with_singulars(raw: str, filter_stop: bool = True) -> list[str]:
    parts = re.findall(r"[a-z0-9]{3,}", str(raw or "").lower())
    out: list[str] = []
    seen: set[str] = set()
    for p in parts:
        if filter_stop and p in _STOP_LEV:
            continue
        if p not in seen:
            seen.add(p)
            out.append(p)
        if len(p) >= 4 and p.endswith("s"):
            sing = p[:-1]
            if len(sing) >= 3 and (not filter_stop or sing not in _STOP_LEV) and sing not in seen:
                seen.add(sing)
                out.append(sing)
    return out


def _extract_leverage_tokens(item: Any) -> list[str]:
    if isinstance(item, str):
        return _tokenize_with_singulars(item, filter_stop=True)
    if isinstance(item, dict):
        raw = " ".join(
            str(item.get(k) or "")
            for k in ("name", "domain", "category", "network", "distribution_reach", "distributionReach", "notes")
        )
        kws = _as_list(item.get("keywords"))
        raw = f"{raw} {' '.join(str(x) for x in kws)}"
        return _tokenize_with_singulars(raw, filter_stop=True)
    return []


def _index_by_opportunity(
    evidence_atoms: list[dict[str, Any]] | None,
    bets: list[dict[str, Any]] | None,
) -> tuple[dict[str, list[dict[str, Any]]], dict[str, list[dict[str, Any]]]]:
    """Pre-index evidence atoms and validation bets by opportunity ID in O(M + B)."""
    ev_by_opp: dict[str, list[dict[str, Any]]] = {}
    for a in evidence_atoms or []:
        if not isinstance(a, dict):
            continue
        a_ids = _as_list(a.get("opportunityIds")) or _as_list(a.get("opportunity_ids"))
        a_prim = str(a.get("opportunityId") or a.get("opportunity_id") or "")
        seen: set[str] = set()
        if a_prim:
            seen.add(a_prim)
            ev_by_opp.setdefault(a_prim, []).append(a)
        for raw_oid in a_ids:
            oid = str(raw_oid or "")
            if oid and oid not in seen:
                seen.add(oid)
                ev_by_opp.setdefault(oid, []).append(a)

    bets_by_opp: dict[str, list[dict[str, Any]]] = {}
    for b in bets or []:
        if not isinstance(b, dict):
            continue
        oid = str(b.get("opportunityId") or b.get("opportunity_id") or "")
        if oid:
            bets_by_opp.setdefault(oid, []).append(b)

    return ev_by_opp, bets_by_opp


def compute_opportunity_mcda(
    opp: dict[str, Any],
    self_graph: dict[str, Any] | None = None,
    evidence_atoms: list[dict[str, Any]] | None = None,
    bets: list[dict[str, Any]] | None = None,
    profile: dict[str, Any] | None = None,
    buyers: list[dict[str, Any]] | None = None,
    experiments: list[dict[str, Any]] | None = None,
    meta: dict[str, Any] | None = None,
    *,
    _linked_atoms: list[dict[str, Any]] | None = None,
    _linked_bets: list[dict[str, Any]] | None = None,
    _constraint_eval: dict[str, Any] | None = None,
) -> dict[str, Any]:
    m = meta or load_meta_bundle()
    sg = self_graph if isinstance(self_graph, dict) else get_default_self_graph(m)
    oid = str(opp.get("id") or "")
    ev = evaluate_candidate(opp, profile=profile, meta=m, buyers=buyers, experiments=experiments)
    scores = _as_dict(ev.get("effectiveScores")) or _as_dict(opp.get("scores"))
    ue = ev.get("unitEcon") or {}

    if _linked_atoms is not None:
        linked_atoms = _linked_atoms
    else:
        linked_atoms = []
        for a in evidence_atoms or []:
            if not isinstance(a, dict):
                continue
            a_ids = _as_list(a.get("opportunityIds")) or _as_list(a.get("opportunity_ids"))
            a_prim = str(a.get("opportunityId") or a.get("opportunity_id") or "")
            if oid and (a_prim == oid or oid in a_ids):
                linked_atoms.append(a)
    if _linked_bets is not None:
        linked_bets = _linked_bets
    else:
        linked_bets = [
            b for b in (bets or [])
            if isinstance(b, dict) and str(b.get("opportunityId") or b.get("opportunity_id") or "") == oid
        ]

    # 1. Personal Edge (0..100)
    exec_pts = (
        max(0.0, min(10.0, float(scores.get("blackBoxPurity") or 0)))
        + max(0.0, min(10.0, float(scores.get("gate0SpeedCost") or 0)))
        + max(0.0, min(5.0, float(scores.get("ipPilotFit") or 0)))
    )
    exec_score = (exec_pts / 25.0) * 45.0

    lev_raw = _as_list(opp.get("leverageTags")) or _as_list(opp.get("leverage_tags"))
    opp_hay = " ".join([
        str(opp.get("name") or opp.get("title") or ""),
        str(opp.get("track") or ""),
        str(opp.get("whatItIs") or opp.get("problem_statement") or ""),
        str(opp.get("buyer") or opp.get("target_buyer") or ""),
        str(opp.get("blackbox") or ""),
        str(opp.get("moat") or ""),
        " ".join(str(x) for x in lev_raw),
        " ".join(str(x) for x in (opp.get("tags") or [])),
    ]).lower()
    opp_tokens = set(_tokenize_with_singulars(opp_hay, filter_stop=False))

    skills = sg.get("verifiableSkills") or sg.get("verifiable_skills") or []
    assets = sg.get("ownedAssets") or sg.get("owned_assets") or []
    agency = sg.get("socialAgency") or sg.get("social_agency") or []
    interests = sg.get("interests") or []

    if not skills and not assets and not agency:
        lev_score = 24.75
    else:
        skill_hits = sum(1 for it in skills if any(tok in opp_tokens for tok in _extract_leverage_tokens(it)))
        asset_hits = sum(1 for it in assets if any(tok in opp_tokens for tok in _extract_leverage_tokens(it)))
        agency_hits = sum(1 for it in agency if any(tok in opp_tokens for tok in _extract_leverage_tokens(it)))
        s_part = 20.0 * min(1.0, skill_hits / max(1, min(2, len(skills)))) if skills else 10.0
        ag_part = 15.0 * min(1.0, agency_hits / max(1, min(2, len(agency)))) if agency else 7.5
        as_part = 10.0 * min(1.0, asset_hits / max(1, min(2, len(assets)))) if assets else 5.0
        lev_score = s_part + ag_part + as_part

    if interests:
        int_hits = sum(1 for it in interests if any(tok in opp_tokens for tok in _extract_leverage_tokens(it)))
        interest_fit = round(max(0.0, min(100.0, (int_hits / max(1, min(3, len(interests)))) * 100.0)))
        interest_delta = (interest_fit - 50.0) * 0.16
    else:
        interest_fit = 50
        interest_delta = 0.0

    mismatches = ev.get("mismatches") or []
    edge_fit_bonus = 10.0 if len(mismatches) == 0 else (-15.0 * len(mismatches))
    personal_edge = round(max(0.0, min(100.0, exec_score + lev_score + edge_fit_bonus + interest_delta)))

    # 2. Market Pull (0..100)
    comm_pts = (
        max(0.0, min(20.0, float(scores.get("bleedingBudget") or 0)))
        + max(0.0, min(15.0, float(scores.get("speedToCash") or 0)))
        + max(0.0, min(15.0, float(scores.get("channelReach") or 0)))
        + max(0.0, min(10.0, float(scores.get("unitEcon") or 0)))
        + max(0.0, min(5.0, float(scores.get("volumeSafety") or 0)))
    )
    comm_score = (comm_pts / 65.0) * 78.0
    gm = float(ue.get("grossMarginPct") or 0)
    gm_bonus = 12.0 if gm >= 55.0 else (6.0 if gm >= 35.0 else 0.0)
    mkt_cats = {"demand", "pricing", "buyer_access", "competition"}
    ver_mkt = sum(1 for a in linked_atoms if str(a.get("category") or "").lower() in mkt_cats and a.get("confidence") == "Verified")
    con_mkt = sum(1 for a in linked_atoms if str(a.get("category") or "").lower() in mkt_cats and a.get("confidence") == "Contradicted")
    mkt_ev_delta = min(18.0, 6.0 * ver_mkt) - min(30.0, 12.0 * con_mkt)
    market_pull = round(max(0.0, min(100.0, comm_score + gm_bonus + mkt_ev_delta)))

    # 3. Confidence (0..100) & Research Coverage (0..100)
    contradicted_ids = {
        str(a.get("id") or "")
        for a in linked_atoms
        if str(a.get("confidence") or "") == "Contradicted" and a.get("id")
    }
    contradicted_cnt = sum(1 for a in linked_atoms if str(a.get("confidence") or "") == "Contradicted")
    active_refute_only_cnt = 0
    resolved_w = 0.0
    total_w = 0.0
    if linked_atoms:
        weighted_sum = 0.0
        for a in linked_atoms:
            rw_raw = a.get("riskWeight") if a.get("riskWeight") is not None else a.get("risk_weight")
            w = max(1.0, min(5.0, float(3 if rw_raw is None else rw_raw)))
            conf_s = str(a.get("confidence") or "Unknown")
            stance = str(a.get("stance") or "neutral").strip().lower()
            if conf_s == "Contradicted" or stance == "refutes":
                coef = 0.0
            elif conf_s == "Verified":
                mode = str(a.get("evidenceMode") or a.get("evidence_mode") or "desk").strip().lower()
                tier = str(a.get("commitmentTier") or a.get("commitment_tier") or "").strip().lower()
                if tier not in _COMMITMENT_TIER_WEIGHTS:
                    tier = "time" if mode == "market" else "desk"
                coef = _COMMITMENT_TIER_WEIGHTS[tier]
            elif conf_s == "Assumed":
                coef = 0.05
            else:
                coef = 0.0
            if conf_s in ("Verified", "Contradicted"):
                resolved_w += w
            if stance == "refutes" and conf_s != "Contradicted":
                c_target = str(a.get("contradictsId") or a.get("contradicts_id") or "").strip()
                if not c_target or c_target not in contradicted_ids:
                    active_refute_only_cnt += 1
            total_w += w
            weighted_sum += w * coef
        penalty = 15.0 * contradicted_cnt + 10.0 * active_refute_only_cnt
        conf_raw = (weighted_sum / max(5.0, total_w)) * 100.0 - penalty
        research_coverage = round(max(0.0, min(100.0, (resolved_w / max(5.0, total_w)) * 100.0)))
    else:
        passed_bets = sum(1 for b in linked_bets if str(b.get("status") or "").lower() == "passed")
        ev_lvl = int((ev.get("evidence") or {}).get("level") or 0)
        conf_raw = min(40.0, ev_lvl * 10.0 + passed_bets * 15.0)
        research_coverage = 0
    confidence = round(max(0.0, min(100.0, conf_raw)))

    # 4. Effort (0..100)
    c_eval = _constraint_eval if _constraint_eval is not None else evaluate_self_graph_constraints(opp, sg, profile=profile, meta=m)
    met = c_eval["metrics"]
    cap_lim = max(1.0, float(sg.get("capitalCeiling", sg.get("capital_ceiling", 25000))))
    hrs_lim = max(1.0, float(sg.get("weeklyHoursAvailable", sg.get("weekly_hours_available", 20))))
    pb_lim = max(1.0, float(sg.get("paybackHorizonDays", sg.get("payback_horizon_days", 60))))
    cap_ratio = min(1.5, float(met["capitalRequired"]) / cap_lim)
    hrs_ratio = min(1.5, float(met["weeklyHours"]) / hrs_lim)
    pb_ratio = min(1.5, float(met["paybackDays"]) / pb_lim)
    effort = round(max(0.0, min(100.0, (0.4 * cap_ratio + 0.35 * hrs_ratio + 0.25 * pb_ratio) * 66.6667)))

    if market_pull >= 50 and personal_edge >= 50:
        quadrant = "PRIME_WEDGE"
    elif market_pull < 50 and personal_edge >= 50:
        quadrant = "UNFAIR_EDGE"
    elif market_pull >= 50 and personal_edge < 50:
        quadrant = "MARKET_TRAP"
    else:
        quadrant = "ELIMINATE_OR_DEFER"

    def _atom_risk_weight(atom: dict[str, Any]) -> int:
        raw_rw = atom.get("riskWeight") if atom.get("riskWeight") is not None else atom.get("risk_weight")
        return int(raw_rw) if raw_rw is not None else 3

    unresolved = [a for a in linked_atoms if a.get("confidence") != "Verified"]
    unresolved.sort(
        key=lambda a: (
            -(2 if a.get("confidence") == "Contradicted" else (1 if a.get("confidence") == "Unknown" else 0)),
            -_atom_risk_weight(a),
            str(a.get("id") or ""),
        )
    )

    return {
        "personal_edge": personal_edge,
        "market_pull": market_pull,
        "confidence": confidence,
        "research_coverage": research_coverage,
        "effort": effort,
        "interest_fit": interest_fit,
        "quadrant": quadrant,
        "unresolvedContradictions": contradicted_cnt,
        "highestRiskAtomId": unresolved[0]["id"] if unresolved else None,
        "evidenceCount": len(linked_atoms),
    }


def rank_next_best_actions(
    opportunities: list[dict[str, Any]],
    self_graph: dict[str, Any] | None = None,
    evidence_atoms: list[dict[str, Any]] | None = None,
    bets: list[dict[str, Any]] | None = None,
    profile: dict[str, Any] | None = None,
    buyers: list[dict[str, Any]] | None = None,
    experiments: list[dict[str, Any]] | None = None,
    meta: dict[str, Any] | None = None,
    *,
    _precomputed_mcda: dict[str, dict[str, Any]] | None = None,
    _precomputed_constraints: dict[str, dict[str, Any]] | None = None,
) -> list[dict[str, Any]]:
    m = meta or load_meta_bundle()
    sg = self_graph if isinstance(self_graph, dict) else get_default_self_graph(m)
    opp_by_id: dict[str, dict[str, Any]] = {}
    mcda_by_id: dict[str, dict[str, Any]] = {}
    c_by_id: dict[str, dict[str, Any]] = {}

    need_index = _precomputed_mcda is None
    ev_by_opp, bets_by_opp = _index_by_opportunity(evidence_atoms, bets) if need_index else ({}, {})

    for o in opportunities or []:
        if not isinstance(o, dict) or not o.get("id"):
            continue
        oid = str(o["id"])
        st = str(o.get("oppStatus") or o.get("status") or ("killed" if o.get("reviewStatus") == "dismissed" else "exploring")).lower()
        if st == "killed":
            continue
        opp_by_id[oid] = o
        c_eval = (
            _precomputed_constraints[oid]
            if (_precomputed_constraints is not None and oid in _precomputed_constraints)
            else evaluate_self_graph_constraints(o, sg, profile=profile, meta=m)
        )
        c_by_id[oid] = c_eval
        mcda_by_id[oid] = (
            _precomputed_mcda[oid]
            if (_precomputed_mcda is not None and oid in _precomputed_mcda)
            else compute_opportunity_mcda(
                o,
                sg,
                evidence_atoms=evidence_atoms,
                bets=bets,
                profile=profile,
                buyers=buyers,
                experiments=experiments,
                meta=m,
                _linked_atoms=ev_by_opp.get(oid, []),
                _linked_bets=bets_by_opp.get(oid, []),
                _constraint_eval=c_eval,
            )
        )

    bet_by_ev: dict[str, dict[str, Any]] = {}
    for b in bets or []:
        if not isinstance(b, dict):
            continue
        eid = str(b.get("evidenceId") or b.get("evidence_id") or "").strip()
        if not eid:
            continue
        b_status = str(b.get("status") or "").strip().lower()
        prev_b = bet_by_ev.get(eid)
        if prev_b is None or (b_status == "running" and str(prev_b.get("status") or "").strip().lower() != "running"):
            bet_by_ev[eid] = b

    ranked: list[dict[str, Any]] = []
    for a in evidence_atoms or []:
        if not isinstance(a, dict) or str(a.get("confidence") or "") == "Verified":
            continue
        raw_ids = _as_list(a.get("opportunityIds")) or _as_list(a.get("opportunity_ids"))
        prim = str(a.get("opportunityId") or a.get("opportunity_id") or "")
        cand_ids = [str(x) for x in raw_ids if str(x) in opp_by_id]
        if prim in opp_by_id and prim not in cand_ids:
            cand_ids.insert(0, prim)
        if not cand_ids:
            continue

        # Pick active linked opportunity with highest viability score
        best_oid = max(cand_ids, key=lambda x: mcda_by_id[x]["market_pull"] + mcda_by_id[x]["personal_edge"])
        opp = opp_by_id[best_oid]
        mcda = mcda_by_id[best_oid]
        c_chk = c_by_id[best_oid]

        rw_raw = a.get("riskWeight") if a.get("riskWeight") is not None else a.get("risk_weight")
        rw = max(1, min(5, int(3 if rw_raw is None else rw_raw)))
        conf = str(a.get("confidence") or "Unknown")
        u = 1.6 if conf == "Contradicted" else (1.25 if conf == "Unknown" else 0.85)
        viability = max(0.25, (0.5 * mcda["market_pull"] + 0.5 * mcda["personal_edge"]) / 100.0)
        c_fit = 1.0 if c_chk["passes"] else 0.45

        mode = str(a.get("evidenceMode") or a.get("evidence_mode") or "desk").strip().lower()
        action_type = "gemini_research" if mode == "desk" else "validation_bet"
        ex_bet = bet_by_ev.get(str(a.get("id") or ""))
        has_running_bet = bool(ex_bet and str(ex_bet.get("status") or "").strip().lower() == "running")

        raw_tbh = None
        if ex_bet is not None:
            raw_tbh = ex_bet.get("timeBoxHours") if ex_bet.get("timeBoxHours") is not None else ex_bet.get("time_box_hours")
        try:
            tbh_val = float(raw_tbh) if raw_tbh is not None else 0.0
        except (TypeError, ValueError):
            tbh_val = 0.0
        effort_hours = tbh_val if tbh_val > 0.0 else (2.0 if mode == "desk" else 4.0)
        effort_divisor = math.sqrt(max(0.5, effort_hours))
        bet_multiplier = 0.4 if has_running_bet else 1.0
        voi_score = round((viability * float(rw * rw) * u * c_fit * bet_multiplier / effort_divisor) * 100.0) / 10.0

        ranked.append({
            "id": f"nba-{a.get('id')}",
            "opportunityId": best_oid,
            "opportunityTitle": str(opp.get("name") or opp.get("title") or best_oid),
            "evidenceId": str(a.get("id") or ""),
            "claim": str(a.get("claim") or ""),
            "category": str(a.get("category") or "demand"),
            "confidence": conf,
            "riskWeight": rw,
            "evidenceMode": mode,
            "voiScore": voi_score,
            "effortHours": round(effort_hours, 1),
            "hasRunningBet": has_running_bet,
            "actionType": action_type,
            "constraintPasses": bool(c_chk["passes"]),
            "existingBetId": str(ex_bet.get("id") or "") if ex_bet else None,
        })

    ranked.sort(key=lambda x: (-float(x["voiScore"]), -int(x["riskWeight"]), str(x["opportunityTitle"]), str(x["evidenceId"])))
    return ranked
