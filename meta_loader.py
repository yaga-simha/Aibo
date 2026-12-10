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
    last_synced_capex = econ.get("lastSyncedCircuitCapex")
    pre_sync_capex = econ.get("lastSyncedPreSyncCapex")
    reconcile_capex = (
        max(0.0, float(pre_sync_capex))
        if (
            _is_finite_number(last_synced_capex)
            and _is_finite_number(pre_sync_capex)
            and float(econ_capex) == float(last_synced_capex)
        )
        else econ_capex
    )
    last_synced_bom = econ.get("lastSyncedCircuitDirectBom")
    pre_sync_bom = econ.get("lastSyncedPreSyncBom")
    reconcile_bom = (
        max(0.0, float(pre_sync_bom))
        if (
            _is_finite_number(last_synced_bom)
            and _is_finite_number(pre_sync_bom)
            and float(econ_bom) == float(last_synced_bom)
        )
        else econ_bom
    )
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
    capex_delta = round(capex_itemized_total - reconcile_capex) if capex_itemized else 0
    capex_salvageable = (
        round(sum((float(it["lineTotal"]) * float(it["salvagePct"])) / 100.0 for it in capex_items))
        if capex_itemized
        else round((econ_capex * liq_pct) / 100.0)
    )

    bom_itemized = len(bom_items) > 0
    itemized_bom_total = round(sum(float(it["lineTotal"]) for it in bom_items))
    raw_material_total = round(sum(float(it["lineTotal"]) for it in bom_items if it["category"] == "raw_material"))
    component_total = round(sum(float(it["lineTotal"]) for it in bom_items if it["category"] != "raw_material"))
    bom_delta = round(itemized_bom_total - reconcile_bom) if bom_itemized else 0
    direct_cost = econ_bom + econ_mfg + econ_pkg
    scrap_warranty = round((direct_cost * scrap_pct) / 100.0, 2)
    monthly_bom_run_rate = round((itemized_bom_total if bom_itemized else econ_bom) * target_units)
    monthly_variable_spend = round(float(ue["variableCost"]) * target_units)

    wc_itemized = len(wc_items) > 0
    wc_itemized_total = round(sum(float(it["lineTotal"]) for it in wc_items))
    wc_delta = round(wc_itemized_total - econ_inv) if wc_itemized else 0

    missing_groups: list[str] = []
    if len(capex_items) == 0 and reconcile_capex > 0:
        missing_groups.append("capexItems")
    if len(bom_items) == 0 and reconcile_bom > 0:
        missing_groups.append("bomItems")
    if len(wc_items) == 0 and econ_inv > 0:
        missing_groups.append("workingCapitalItems")

    has_any = capex_itemized or bom_itemized or wc_itemized
    is_legacy_fallback = not has_any

    warn_ratio = float(policy.get("coherenceWarnDeltaRatio", 0.05))
    warn_min_capex = float(policy.get("coherenceWarnMinTolerance", 50))
    warn_min_bom = float(policy.get("coherenceWarnBomMinTolerance", 25))

    capex_exceeds_warn = capex_itemized and abs(capex_delta) > max(warn_min_capex, warn_ratio * max(1.0, reconcile_capex))
    bom_exceeds_warn = bom_itemized and abs(bom_delta) > max(warn_min_bom, warn_ratio * max(1.0, reconcile_bom))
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


# ---------- COMPOSABLE REVENUE CIRCUITS: STAGES, DAG CYCLES, CONTINUITY & SWAP SIMULATOR ----------

CANONICAL_IDEA_STAGES: tuple[str, ...] = (
    "discovery",
    "sourcing",
    "prototype",
    "build",
    "pilot",
    "fulfillment",
    "distribution",
    "finance",
    "support",
)
CANONICAL_STAGE_ORDER: dict[str, int] = {s: idx + 1 for idx, s in enumerate(CANONICAL_IDEA_STAGES)}
DEFAULT_STAGE_ALIASES: dict[str, str] = {
    "validation": "pilot",
    "sales": "distribution",
}
_CAPEX_RESOURCE_CATEGORIES: frozenset[str] = frozenset({"equipment", "facility", "capital_facility"})
_DEMAND_ENTITY_ROLES: frozenset[str] = frozenset({"Buyer", "Customer", "Client", "Integrator"})
_SUPPLY_ROLE_GROUPS: frozenset[str] = frozenset({"supply", "supply_chain", "enabling"})
_SUPPLY_EQ_DOMAINS: frozenset[str] = frozenset({"provider", "supply_chain", "physical_resource", "capability"})
_DEMAND_EQ_DOMAINS: frozenset[str] = frozenset({"buyer_segment", "procurer"})
_SUPPLY_FLOW_TYPES: frozenset[str] = frozenset({"material", "agency", "data"})


def _num(val: Any, default: float = 0.0) -> float:
    if val is None or isinstance(val, bool):
        return default
    try:
        f = float(val)
        return f if math.isfinite(f) else default
    except (TypeError, ValueError):
        return default


def _fget(d: dict[str, Any] | None, camel: str, snake: str, default: float = 0.0) -> float:
    if not isinstance(d, dict):
        return default
    v = d.get(camel)
    if v is None:
        v = d.get(snake)
    return _num(v, default)


def normalize_idea_stage(
    stage: Any,
    meta: dict[str, Any] | None = None,
    default: str = "build",
) -> str:
    """Normalize any idea stage key or legacy alias into one of the 9 canonical stages."""
    m = meta or load_meta_bundle()
    eco = m.get("ecosystemRules", {}) if isinstance(m, dict) else {}
    raw_stages = eco.get("ideaStages") if isinstance(eco, dict) else None
    valid = {
        str(st.get("key")).strip().lower()
        for st in (raw_stages or [])
        if isinstance(st, dict) and st.get("key")
    } or set(CANONICAL_IDEA_STAGES)
    aliases_raw = eco.get("stageAliases") if isinstance(eco, dict) else None
    aliases = dict(DEFAULT_STAGE_ALIASES)
    if isinstance(aliases_raw, dict):
        for k, v in aliases_raw.items():
            aliases[str(k).strip().lower()] = str(v).strip().lower()

    norm = re.sub(r"[\s\-]+", "_", str(stage or "").strip().lower())
    mapped = aliases.get(norm, norm)
    if mapped in valid:
        return mapped
    def_norm = re.sub(r"[\s\-]+", "_", str(default or "build").strip().lower())
    def_mapped = aliases.get(def_norm, def_norm)
    return def_mapped if def_mapped in valid else "build"


def _extract_edge_pair(edge: Any) -> tuple[str, str] | None:
    if isinstance(edge, (list, tuple)) and len(edge) >= 2:
        u = str(edge[0] or "").strip()
        v = str(edge[1] or "").strip()
        return (u, v) if (u and v) else None
    if isinstance(edge, dict):
        u = str(
            edge.get("from")
            or edge.get("source")
            or edge.get("fromId")
            or edge.get("from_id")
            or edge.get("upstream")
            or ""
        ).strip()
        v = str(
            edge.get("to")
            or edge.get("target")
            or edge.get("toId")
            or edge.get("to_id")
            or edge.get("downstream")
            or ""
        ).strip()
        return (u, v) if (u and v) else None
    return None


def find_idea_cycle_path(
    edges: list[Any] | tuple[Any, ...] | None,
    candidate_edge: Any = None,
) -> list[str]:
    """
    Deterministic directed cycle detector for idea composition DAGs.
    - When `candidate_edge` is provided, returns `[u, ..., u]` if adding `(u -> v)` closes a cycle (or `u == v`).
    - When `candidate_edge` is None, checks the entire graph `edges` and returns the first deterministic cycle path found.
    """
    adj_sets: dict[str, set[str]] = {}
    all_nodes: set[str] = set()
    for raw_e in edges or []:
        pair = _extract_edge_pair(raw_e)
        if not pair:
            continue
        u, v = pair
        all_nodes.add(u)
        all_nodes.add(v)
        adj_sets.setdefault(u, set()).add(v)

    adj: dict[str, list[str]] = {k: sorted(vs) for k, vs in adj_sets.items()}

    if candidate_edge is not None:
        cand_pair = _extract_edge_pair(candidate_edge)
        if not cand_pair:
            return []
        cu, cv = cand_pair
        if cu == cv:
            return [cu, cv]
        # BFS from cv looking for cu
        queue: list[str] = [cv]
        parent: dict[str, str | None] = {cv: None}
        q_idx = 0
        while q_idx < len(queue):
            cur = queue[q_idx]
            q_idx += 1
            if cur == cu:
                rev_path: list[str] = []
                node: str | None = cu
                while node is not None:
                    rev_path.append(node)
                    node = parent.get(node)
                rev_path.reverse()
                return [cu, *rev_path]
            for nxt in adj.get(cur, []):
                if nxt not in parent:
                    parent[nxt] = cur
                    queue.append(nxt)
        return []

    # Full-graph deterministic 3-color DFS
    color: dict[str, int] = {}
    stack: list[str] = []
    pos_in_stack: dict[str, int] = {}

    def _dfs(node: str) -> list[str] | None:
        color[node] = 1
        pos_in_stack[node] = len(stack)
        stack.append(node)
        for nxt in adj.get(node, []):
            st = color.get(nxt, 0)
            if st == 1:
                idx = pos_in_stack[nxt]
                return [*stack[idx:], nxt]
            if st == 0:
                found = _dfs(nxt)
                if found:
                    return found
        stack.pop()
        pos_in_stack.pop(node, None)
        color[node] = 2
        return None

    for start in sorted(all_nodes):
        if color.get(start, 0) == 0:
            found = _dfs(start)
            if found:
                return found
    return []


def would_create_idea_cycle(
    edges: list[Any] | tuple[Any, ...] | None,
    candidate_edge: Any = None,
) -> bool:
    """Return True if adding `candidate_edge` (or the graph `edges` when `candidate_edge` is None) contains a cycle."""
    return len(find_idea_cycle_path(edges, candidate_edge)) > 0


def infer_sequential_fallback_flows(
    idea_id: str,
    stage_assignments: list[dict[str, Any]] | None,
    entities_by_id: dict[str, dict[str, Any]] | None = None,
    resources_by_id: dict[str, dict[str, Any]] | None = None,
    ideas_by_id: dict[str, dict[str, Any]] | None = None,
    meta: dict[str, Any] | None = None,
) -> list[dict[str, Any]]:
    """Infer deterministic sequential circuit flows when an idea has 0 explicit circuit_flows rows."""
    m = meta or load_meta_bundle()
    iid = str(idea_id or "").strip()
    if not iid:
        return []
    ent_map = entities_by_id if isinstance(entities_by_id, dict) else {}
    res_map = resources_by_id if isinstance(resources_by_id, dict) else {}
    idea_map = ideas_by_id if isinstance(ideas_by_id, dict) else {}

    filtered: list[dict[str, Any]] = []
    for sa in stage_assignments or []:
        if not isinstance(sa, dict):
            continue
        sa_iid = str(sa.get("ideaId") or sa.get("idea_id") or "").strip()
        if sa_iid == iid:
            filtered.append(sa)

    def _sa_stage(sa: dict[str, Any]) -> str:
        return normalize_idea_stage(sa.get("stage"), meta=m, default="build")

    def _sa_step(sa: dict[str, Any]) -> int:
        raw_s = sa.get("sequenceStep") if sa.get("sequenceStep") is not None else sa.get("sequence_step")
        try:
            return int(raw_s) if raw_s is not None else 1
        except (TypeError, ValueError):
            return 1

    filtered.sort(
        key=lambda sa: (
            _sa_step(sa),
            CANONICAL_STAGE_ORDER.get(_sa_stage(sa), 99),
            str(sa.get("id") or ""),
        )
    )

    flows: list[dict[str, Any]] = []
    for idx in range(len(filtered) - 1):
        sa_a = filtered[idx]
        sa_b = filtered[idx + 1]
        a_type = str(sa_a.get("assigneeType") or sa_a.get("assignee_type") or "entity").strip().lower()
        a_id = str(sa_a.get("assigneeId") or sa_a.get("assignee_id") or "").strip()
        b_type = str(sa_b.get("assigneeType") or sa_b.get("assignee_type") or "entity").strip().lower()
        b_id = str(sa_b.get("assigneeId") or sa_b.get("assignee_id") or "").strip()
        if not a_id or not b_id or (a_type == b_type and a_id == b_id):
            continue
        a_stage = _sa_stage(sa_a)
        b_stage = _sa_stage(sa_b)

        flow_type = "material"
        latency = 0.0
        if a_type == "entity":
            ent = ent_map.get(a_id)
            if isinstance(ent, dict):
                raw_lt = ent.get("leadTimeDays") if ent.get("leadTimeDays") is not None else ent.get("lead_time_days")
                latency = max(0.0, float(raw_lt or 0))
        if a_stage == "finance":
            flow_type = "capital"
        elif a_type == "entity":
            ent = ent_map.get(a_id)
            rg = classify_entity_role_group(ent.get("role"), meta=m) if isinstance(ent, dict) else "supply"
            if rg in ("enabling", "supply_chain"):
                flow_type = "agency"
        elif a_type == "resource":
            res = res_map.get(a_id)
            rdom = (
                infer_resource_domain(res.get("category"), res.get("resourceDomain") or res.get("resource_domain") or "")
                if isinstance(res, dict)
                else "physical"
            )
            if rdom == "digital":
                flow_type = "data"
        elif a_type == "idea":
            sub = idea_map.get(a_id)
            odom = str((sub or {}).get("outputDomain") or (sub or {}).get("output_domain") or "").strip().lower()
            if odom == "digital":
                flow_type = "data"

        flows.append({
            "id": f"cf-inf-{sa_a.get('id')}-{sa_b.get('id')}",
            "ideaId": iid,
            "fromNodeType": a_type,
            "fromNodeId": a_id,
            "toNodeType": b_type,
            "toNodeId": b_id,
            "flowType": flow_type,
            "stage": b_stage,
            "label": "",
            "unitValueUsd": 0,
            "latencyDays": _clean_num(latency),
            "notes": "",
            "isInferred": True,
        })

    for sa in filtered:
        a_type = str(sa.get("assigneeType") or sa.get("assignee_type") or "entity").strip().lower()
        a_id = str(sa.get("assigneeId") or sa.get("assignee_id") or "").strip()
        if a_type != "entity" or not a_id:
            continue
        ent = ent_map.get(a_id)
        if not isinstance(ent, dict):
            continue
        role = str(ent.get("role") or "").strip()
        rg = classify_entity_role_group(role, meta=m)
        st = _sa_stage(sa)
        if role in _DEMAND_ENTITY_ROLES or rg == "demand":
            flows.append({
                "id": f"cf-inf-rev-{sa.get('id')}",
                "ideaId": iid,
                "fromNodeType": "entity",
                "fromNodeId": a_id,
                "toNodeType": "idea",
                "toNodeId": iid,
                "flowType": "revenue",
                "stage": st,
                "label": "",
                "unitValueUsd": 0,
                "latencyDays": 0,
                "notes": "",
                "isInferred": True,
            })
    return flows


def _cand_opp_status(cand: dict[str, Any]) -> str:
    rev = str(cand.get("reviewStatus") or "inbox").strip().lower()
    raw = cand.get("oppStatus") if cand.get("oppStatus") is not None else cand.get("status")
    if raw is not None and str(raw).strip():
        return str(raw).strip().lower()
    return "killed" if rev == "dismissed" else "exploring"


def _normalize_eq_members(ec: dict[str, Any]) -> list[dict[str, Any]]:
    raw_m = ec.get("members")
    if isinstance(raw_m, list) and raw_m:
        out: list[dict[str, Any]] = []
        for m_item in raw_m:
            if not isinstance(m_item, dict):
                continue
            mt = str(m_item.get("memberType") or m_item.get("member_type") or "entity").strip().lower()
            mid = str(m_item.get("memberId") or m_item.get("member_id") or "").strip()
            if mid:
                out.append({"memberType": mt, "memberId": mid})
        return out
    out_fb: list[dict[str, Any]] = []
    for eid in _as_list(ec.get("memberEntityIds") or ec.get("member_entity_ids")):
        if str(eid or "").strip():
            out_fb.append({"memberType": "entity", "memberId": str(eid).strip()})
    for rid in _as_list(ec.get("memberResourceIds") or ec.get("member_resource_ids")):
        if str(rid or "").strip():
            out_fb.append({"memberType": "resource", "memberId": str(rid).strip()})
    for iid in _as_list(ec.get("memberIdeaIds") or ec.get("member_idea_ids")):
        if str(iid or "").strip():
            out_fb.append({"memberType": "idea", "memberId": str(iid).strip()})
    return out_fb


def _prepare_circuit_shared_context(context: dict[str, Any] | None) -> dict[str, Any]:
    ctx = context if isinstance(context, dict) else {}
    m = ctx.get("meta") if isinstance(ctx.get("meta"), dict) else load_meta_bundle()
    profile = ctx.get("profile") if isinstance(ctx.get("profile"), dict) else None
    raw_sg = ctx.get("selfGraph") if isinstance(ctx.get("selfGraph"), dict) else ctx.get("self_graph")
    sg: dict[str, Any] = raw_sg if isinstance(raw_sg, dict) else get_default_self_graph(m)

    raw_cands = _as_list(ctx.get("candidates") or ctx.get("opportunities") or ctx.get("ideas"))
    raw_ents = _as_list(ctx.get("entities"))
    raw_ress = _as_list(ctx.get("resources"))
    raw_eqs = _as_list(ctx.get("equivalenceClasses") or ctx.get("equivalence_classes"))
    raw_sas = _as_list(ctx.get("stageAssignments") or ctx.get("stage_assignments"))
    raw_flows = _as_list(ctx.get("circuitFlows") or ctx.get("circuit_flows"))

    cand_by_id: dict[str, dict[str, Any]] = {}
    for c in raw_cands:
        if isinstance(c, dict) and c.get("id"):
            cand_by_id[str(c["id"])] = c

    entities_by_id: dict[str, dict[str, Any]] = {}
    for e in raw_ents:
        if isinstance(e, dict) and e.get("id"):
            entities_by_id[str(e["id"])] = e

    resources_by_id: dict[str, dict[str, Any]] = {}
    resources_by_nkey: dict[str, dict[str, Any]] = {}
    for r in raw_ress:
        if isinstance(r, dict) and r.get("id"):
            rid = str(r["id"])
            resources_by_id[rid] = r
            nkey = str(r.get("normalizedKey") or r.get("normalized_key") or "").strip()
            if not nkey and r.get("name"):
                nkey = normalize_resource_key(r.get("name"), r.get("category", "component"))
            if nkey:
                resources_by_nkey[nkey] = r

    eq_by_id: dict[str, dict[str, Any]] = {}
    eq_members_by_id: dict[str, list[dict[str, Any]]] = {}
    eqs_containing_idea: dict[str, set[str]] = {}
    for ec in raw_eqs:
        if isinstance(ec, dict) and ec.get("id"):
            cid = str(ec["id"])
            eq_by_id[cid] = ec
            mems = _normalize_eq_members(ec)
            eq_members_by_id[cid] = mems
            for mem in mems:
                if mem["memberType"] == "idea":
                    eqs_containing_idea.setdefault(mem["memberId"], set()).add(cid)

    sas_by_idea: dict[str, list[dict[str, Any]]] = {}
    for sa in raw_sas:
        if isinstance(sa, dict):
            iid = str(sa.get("ideaId") or sa.get("idea_id") or "").strip()
            if iid:
                sas_by_idea.setdefault(iid, []).append(sa)

    flows_by_idea: dict[str, list[dict[str, Any]]] = {}
    for cf in raw_flows:
        if isinstance(cf, dict):
            iid = str(cf.get("ideaId") or cf.get("idea_id") or "").strip()
            if iid:
                flows_by_idea.setdefault(iid, []).append(cf)

    non_killed_ids = {cid for cid, c in cand_by_id.items() if _cand_opp_status(c) != "killed"}

    def _canon_res_key_from_id(res_id: str) -> str:
        res = resources_by_id.get(res_id)
        if res is not None:
            nk = str(res.get("normalizedKey") or res.get("normalized_key") or "").strip()
            if nk:
                return nk
            if res.get("name"):
                return normalize_resource_key(res.get("name"), res.get("category", "component"))
        return res_id

    def _canon_res_key_from_item(item: dict[str, Any]) -> str:
        nk = str(item.get("normalizedKey") or "").strip()
        if nk:
            return nk
        rid = str(item.get("resourceId") or "").strip()
        if rid:
            return _canon_res_key_from_id(rid)
        return ""

    # Shared CapEx resource usage map across non-killed ideas
    res_ideas: dict[str, set[str]] = {}
    for cid in non_killed_ids:
        c = cand_by_id[cid]
        norm_res = normalize_idea_resources(c, meta=m)
        for it in norm_res["capexItems"]:
            rk = _canon_res_key_from_item(it)
            if rk:
                res_ideas.setdefault(rk, set()).add(cid)
        for sa in sas_by_idea.get(cid, []):
            atype = str(sa.get("assigneeType") or sa.get("assignee_type") or "").strip().lower()
            aid = str(sa.get("assigneeId") or sa.get("assignee_id") or "").strip()
            if atype != "resource" or not aid:
                continue
            res = resources_by_id.get(aid)
            cat = canonicalize_resource_category(res.get("category"), default="component") if res else "component"
            st = normalize_idea_stage(sa.get("stage"), meta=m, default="build")
            if cat in _CAPEX_RESOURCE_CATEGORIES or st in ("prototype", "finance"):
                rk = _canon_res_key_from_id(aid)
                if rk:
                    res_ideas.setdefault(rk, set()).add(cid)

    resource_usage_count: dict[str, int] = {k: len(v) for k, v in res_ideas.items()}

    # Parent count map for sub-ideas across non-killed ideas
    parents_by_sub: dict[str, set[str]] = {}
    for pid in non_killed_ids:
        for sa in sas_by_idea.get(pid, []):
            atype = str(sa.get("assigneeType") or sa.get("assignee_type") or "").strip().lower()
            aid = str(sa.get("assigneeId") or sa.get("assignee_id") or "").strip()
            eq_id = str(sa.get("equivalenceClassId") or sa.get("equivalence_class_id") or "").strip()
            if atype == "idea" and aid and aid != pid:
                parents_by_sub.setdefault(aid, set()).add(pid)
            pool_ids: list[str] = []
            if atype == "equivalence_class" and aid:
                pool_ids.append(aid)
            if eq_id:
                pool_ids.append(eq_id)
            for p_eq in pool_ids:
                for mem in eq_members_by_id.get(p_eq, []):
                    if mem["memberType"] == "idea" and mem["memberId"] != pid:
                        parents_by_sub.setdefault(mem["memberId"], set()).add(pid)
        for cf in flows_by_idea.get(pid, []):
            ft = str(cf.get("flowType") or cf.get("flow_type") or "material").strip().lower()
            fnt = str(cf.get("fromNodeType") or cf.get("from_node_type") or "").strip().lower()
            fni = str(cf.get("fromNodeId") or cf.get("from_node_id") or "").strip()
            if fnt == "idea" and fni and fni != pid and ft != "revenue":
                parents_by_sub.setdefault(fni, set()).add(pid)

    return {
        "meta": m,
        "profile": profile,
        "selfGraph": sg,
        "candById": cand_by_id,
        "entitiesById": entities_by_id,
        "resourcesById": resources_by_id,
        "resourcesByNkey": resources_by_nkey,
        "eqById": eq_by_id,
        "eqMembersById": eq_members_by_id,
        "sasByIdea": sas_by_idea,
        "flowsByIdea": flows_by_idea,
        "nonKilledIds": non_killed_ids,
        "resourceUsageCount": resource_usage_count,
        "parentsBySub": parents_by_sub,
    }


def evaluate_idea_circuit(
    idea: dict[str, Any] | str,
    context: dict[str, Any] | None = None,
    *,
    _visited: set[str] | None = None,
    _memo: dict[str, dict[str, Any]] | None = None,
    _shared: dict[str, Any] | None = None,
    _depth: int = 0,
) -> dict[str, Any]:
    """
    Recursively traverse an idea's directed revenue circuit, compute CapEx amortization,
    sub-idea rollups, lead time, implied P&L, circuit defects, and Continuity Verdict.
    """
    shared = _shared if _shared is not None else _prepare_circuit_shared_context(context)
    m = shared["meta"]
    profile = shared["profile"]
    sg = shared["selfGraph"]
    cand_by_id: dict[str, dict[str, Any]] = shared["candById"]
    entities_by_id: dict[str, dict[str, Any]] = shared["entitiesById"]
    resources_by_id: dict[str, dict[str, Any]] = shared["resourcesById"]
    eq_by_id: dict[str, dict[str, Any]] = shared["eqById"]
    eq_members_by_id: dict[str, list[dict[str, Any]]] = shared["eqMembersById"]
    sas_by_idea: dict[str, list[dict[str, Any]]] = shared["sasByIdea"]
    flows_by_idea: dict[str, list[dict[str, Any]]] = shared["flowsByIdea"]
    resource_usage_count: dict[str, int] = shared["resourceUsageCount"]
    parents_by_sub: dict[str, set[str]] = shared["parentsBySub"]

    if isinstance(idea, str):
        idea_obj = cand_by_id.get(idea) or {"id": idea, "econ": {}}
    elif isinstance(idea, dict):
        idea_obj = idea
    else:
        idea_obj = {"id": "", "econ": {}}

    iid = str(idea_obj.get("id") or "").strip()
    if iid and iid not in cand_by_id:
        cand_by_id = {**cand_by_id, iid: idea_obj}

    visited = _visited if _visited is not None else set()
    memo = _memo if _memo is not None else {}

    if iid and iid in memo:
        return memo[iid]

    fc = m.get("founderConstraints", {}) if isinstance(m, dict) else {}
    ue_def = fc.get("unitEconDefaults", {}) if isinstance(fc, dict) else {}
    default_scrap = float(ue_def.get("scrapPct", 5))

    econ = _as_dict(idea_obj.get("econ"))
    sell_price = max(0.0, float(econ.get("sellPrice") or 0))
    econ_mfg = max(0.0, float(econ.get("outsourcedMfg") or 0))
    econ_pkg = max(0.0, float(econ.get("pkgShip") or 0))
    scrap_pct = _clamp_num(econ.get("scrapPct"), 0.0, 50.0, default_scrap)
    initial_inv = max(0.0, float(econ.get("initialInventory") or 0))

    raw_synced_capex = econ.get("lastSyncedCircuitCapex")
    raw_pre_capex = econ.get("lastSyncedPreSyncCapex")
    raw_econ_capex = max(0.0, float(econ.get("capex") or 0))
    eff_baseline_capex = (
        max(0.0, float(raw_pre_capex))
        if (
            _is_finite_number(raw_synced_capex)
            and _is_finite_number(raw_pre_capex)
            and float(raw_econ_capex) == float(raw_synced_capex)
        )
        else raw_econ_capex
    )

    raw_synced_bom = econ.get("lastSyncedCircuitDirectBom")
    raw_pre_bom = econ.get("lastSyncedPreSyncBom")
    raw_econ_bom = max(0.0, float(econ.get("landedBom") or 0))
    eff_baseline_bom = (
        max(0.0, float(raw_pre_bom))
        if (
            _is_finite_number(raw_synced_bom)
            and _is_finite_number(raw_pre_bom)
            and float(raw_econ_bom) == float(raw_synced_bom)
        )
        else raw_econ_bom
    )

    baseline_econ = {**econ, "capex": eff_baseline_capex, "landedBom": eff_baseline_bom}
    base_ue = compute_unit_economics(baseline_econ, profile=profile, meta=m)
    bd = compute_expense_breakdown(idea_obj, profile=profile, meta=m)
    baseline_lead_time_days = parse_time_to_cash_days(idea_obj.get("timeToCash"))

    if (iid and iid in visited) or _depth >= 16:
        return {
            "ideaId": iid,
            "verdict": "OPEN_NO_SUPPLY",
            "circuitDefects": {"missingHops": [], "spofFuses": [], "highResistanceHops": []},
            "circuitCapex": round(eff_baseline_capex),
            "circuitDirectBom": round(eff_baseline_bom),
            "circuitVariableCost": base_ue["variableCost"],
            "circuitLeadTimeDays": baseline_lead_time_days,
            "amortizedCapexSavings": 0,
            "impliedContributionMargin": base_ue["contributionMargin"],
            "impliedGrossMarginPct": base_ue["grossMarginPct"],
            "impliedBreakEvenUnitsMo": base_ue["breakEvenUnitsMo"],
            "circuitTotalCapitalAtRisk": round(eff_baseline_capex + initial_inv),
            "baselineCapex": round(eff_baseline_capex),
            "baselineVariableCost": base_ue["variableCost"],
            "baselineLeadTimeDays": baseline_lead_time_days,
            "baselineGrossMarginPct": base_ue["grossMarginPct"],
            "baselineBreakEvenUnitsMo": base_ue["breakEvenUnitsMo"],
            "subIdeaIds": [],
            "hasExplicitFlows": False,
            "flowCount": 0,
            "stageAssignmentCount": 0,
        }

    next_visited = set(visited)
    if iid:
        next_visited.add(iid)

    idea_assignments = list(sas_by_idea.get(iid, []))
    explicit_flows = list(flows_by_idea.get(iid, []))
    has_explicit_flows = len(explicit_flows) > 0
    active_flows = (
        explicit_flows
        if has_explicit_flows
        else infer_sequential_fallback_flows(
            iid,
            idea_assignments,
            entities_by_id=entities_by_id,
            resources_by_id=resources_by_id,
            ideas_by_id=cand_by_id,
            meta=m,
        )
    )

    def _canon_res_key_from_id(res_id: str) -> str:
        res = resources_by_id.get(res_id)
        if res is not None:
            nk = str(res.get("normalizedKey") or res.get("normalized_key") or "").strip()
            if nk:
                return nk
            if res.get("name"):
                return normalize_resource_key(res.get("name"), res.get("category", "component"))
        return res_id

    def _canon_res_key_from_item(item: dict[str, Any]) -> str:
        nk = str(item.get("normalizedKey") or "").strip()
        if nk:
            return nk
        rid = str(item.get("resourceId") or "").strip()
        return _canon_res_key_from_id(rid) if rid else ""

    # Referenced nodes across ideaAssignments + activeFlows + linkedEntities fallback
    referenced_nodes: list[tuple[str, str]] = []
    seen_ref: set[tuple[str, str]] = set()
    linked_rel_by_ent: dict[str, str] = {}

    def _add_ref(ntype: str, nid: str) -> None:
        nt = str(ntype or "").strip().lower()
        ni = str(nid or "").strip()
        if nt and ni and (nt, ni) not in seen_ref:
            seen_ref.add((nt, ni))
            referenced_nodes.append((nt, ni))

    for sa in idea_assignments:
        _add_ref(
            str(sa.get("assigneeType") or sa.get("assignee_type") or "entity"),
            str(sa.get("assigneeId") or sa.get("assignee_id") or ""),
        )
    for cf in active_flows:
        _add_ref(
            str(cf.get("fromNodeType") or cf.get("from_node_type") or ""),
            str(cf.get("fromNodeId") or cf.get("from_node_id") or ""),
        )
        _add_ref(
            str(cf.get("toNodeType") or cf.get("to_node_type") or ""),
            str(cf.get("toNodeId") or cf.get("to_node_id") or ""),
        )
    if not idea_assignments:
        for lk in _as_list(idea_obj.get("linkedEntities")):
            if isinstance(lk, dict) and lk.get("entityId"):
                eid = str(lk["entityId"]).strip()
                linked_rel_by_ent[eid] = str(lk.get("relation") or "").strip().lower()
                _add_ref("entity", eid)

    supply_nodes: set[str] = set()
    demand_nodes: set[str] = set()
    composed_sub_ids_set: set[str] = set()

    for nt, ni in referenced_nodes:
        nkey = f"{nt}:{ni}"
        if nt == "entity":
            ent = entities_by_id.get(ni)
            if ent is not None:
                role = str(ent.get("role") or "").strip()
                rg = classify_entity_role_group(role, meta=m)
                if rg in _SUPPLY_ROLE_GROUPS:
                    supply_nodes.add(nkey)
                if role in _DEMAND_ENTITY_ROLES or rg == "demand":
                    demand_nodes.add(nkey)
            else:
                rel = linked_rel_by_ent.get(ni, "")
                if rel in ("buyer", "customer", "client", "integrator"):
                    demand_nodes.add(nkey)
                elif rel in ("supplier", "vendor", "seller", "distributor", "supply_chain_manager", "manufacturer", "service_provider", "partner"):
                    supply_nodes.add(nkey)
        elif nt == "resource":
            res = resources_by_id.get(ni)
            rdom = (
                infer_resource_domain(res.get("category"), res.get("resourceDomain") or res.get("resource_domain") or "")
                if res is not None
                else "physical"
            )
            if rdom != "financial":
                supply_nodes.add(nkey)
        elif nt == "equivalence_class":
            ec = eq_by_id.get(ni)
            dk = str((ec or {}).get("domainKind") or (ec or {}).get("domain_kind") or "").strip().lower()
            if dk in _SUPPLY_EQ_DOMAINS:
                supply_nodes.add(nkey)
            elif dk in _DEMAND_EQ_DOMAINS:
                demand_nodes.add(nkey)
            elif dk != "financial_resource":
                mems = eq_members_by_id.get(ni, [])
                for mem in mems:
                    if mem["memberType"] == "entity":
                        me = entities_by_id.get(mem["memberId"])
                        if me is not None:
                            m_role = str(me.get("role") or "").strip()
                            m_rg = classify_entity_role_group(m_role, meta=m)
                            if m_rg in _SUPPLY_ROLE_GROUPS:
                                supply_nodes.add(nkey)
                            if m_role in _DEMAND_ENTITY_ROLES or m_rg == "demand":
                                demand_nodes.add(nkey)
                    elif mem["memberType"] == "idea":
                        supply_nodes.add(nkey)
                    elif mem["memberType"] == "resource":
                        mr = resources_by_id.get(mem["memberId"])
                        m_dom = infer_resource_domain(mr.get("category"), mr.get("resourceDomain") or "") if mr else "physical"
                        if m_dom != "financial":
                            supply_nodes.add(nkey)
        elif nt == "idea" and ni != iid:
            # Exclude pure revenue targets if any, check composed sub-ideas below
            pass

    for sa in idea_assignments:
        atype = str(sa.get("assigneeType") or sa.get("assignee_type") or "").strip().lower()
        aid = str(sa.get("assigneeId") or sa.get("assignee_id") or "").strip()
        if atype == "idea" and aid and aid != iid:
            composed_sub_ids_set.add(aid)
            supply_nodes.add(f"idea:{aid}")

    idea_self_key = f"idea:{iid}"

    for cf in explicit_flows:
        ft = str(cf.get("flowType") or cf.get("flow_type") or "material").strip().lower()
        fnt = str(cf.get("fromNodeType") or cf.get("from_node_type") or "").strip().lower()
        fni = str(cf.get("fromNodeId") or cf.get("from_node_id") or "").strip()
        tnt = str(cf.get("toNodeType") or cf.get("to_node_type") or "").strip().lower()
        tni = str(cf.get("toNodeId") or cf.get("to_node_id") or "").strip()
        from_key = f"{fnt}:{fni}" if fnt and fni else ""
        to_key = f"{tnt}:{tni}" if tnt and tni else ""
        if fnt == "idea" and fni and fni != iid and ft != "revenue":
            composed_sub_ids_set.add(fni)
            supply_nodes.add(from_key)
        if ft in _SUPPLY_FLOW_TYPES and from_key and to_key == idea_self_key and from_key not in demand_nodes:
            supply_nodes.add(from_key)
        if ft == "revenue":
            if fnt == "idea" and fni == iid and to_key:
                demand_nodes.add(to_key)
            elif tnt == "idea" and tni == iid and from_key:
                demand_nodes.add(from_key)
            elif from_key:
                demand_nodes.add(from_key)

    composed_sub_ids = sorted(composed_sub_ids_set)

    # Directed adjacency graph for supply -> demand path check
    adj: dict[str, set[str]] = {}
    eq_in_circuit: set[str] = set()
    for cf in active_flows:
        fnt = str(cf.get("fromNodeType") or cf.get("from_node_type") or "").strip().lower()
        fni = str(cf.get("fromNodeId") or cf.get("from_node_id") or "").strip()
        tnt = str(cf.get("toNodeType") or cf.get("to_node_type") or "").strip().lower()
        tni = str(cf.get("toNodeId") or cf.get("to_node_id") or "").strip()
        if fnt and fni and tnt and tni:
            fk = f"{fnt}:{fni}"
            tk = f"{tnt}:{tni}"
            adj.setdefault(fk, set()).add(tk)
            if fnt == "equivalence_class":
                eq_in_circuit.add(fni)
            if tnt == "equivalence_class":
                eq_in_circuit.add(tni)
    for sa in idea_assignments:
        atype = str(sa.get("assigneeType") or sa.get("assignee_type") or "").strip().lower()
        aid = str(sa.get("assigneeId") or sa.get("assignee_id") or "").strip()
        if atype == "equivalence_class" and aid:
            eq_in_circuit.add(aid)

    for eq_id in eq_in_circuit:
        eq_key = f"equivalence_class:{eq_id}"
        for mem in eq_members_by_id.get(eq_id, []):
            m_key = f"{mem['memberType']}:{mem['memberId']}"
            adj.setdefault(eq_key, set()).add(m_key)
            adj.setdefault(m_key, set()).add(eq_key)

    reachable: set[str] = set()
    bfs_queue: list[str] = sorted(supply_nodes)
    for sk in bfs_queue:
        reachable.add(sk)
    q_i = 0
    while q_i < len(bfs_queue):
        cur = bfs_queue[q_i]
        q_i += 1
        for nxt in sorted(adj.get(cur, ())):
            if nxt not in reachable:
                reachable.add(nxt)
                bfs_queue.append(nxt)

    idea_reached_by_supply = idea_self_key in reachable
    demand_reached = any(dk in reachable for dk in demand_nodes)
    demand_closes_with_idea = False
    for cf in active_flows:
        fnt = str(cf.get("fromNodeType") or cf.get("from_node_type") or "").strip().lower()
        fni = str(cf.get("fromNodeId") or cf.get("from_node_id") or "").strip()
        tnt = str(cf.get("toNodeType") or cf.get("to_node_type") or "").strip().lower()
        tni = str(cf.get("toNodeId") or cf.get("to_node_id") or "").strip()
        ft = str(cf.get("flowType") or cf.get("flow_type") or "material").strip().lower()
        fk = f"{fnt}:{fni}"
        tk = f"{tnt}:{tni}"
        if (fk in demand_nodes and tk == idea_self_key and ft == "revenue") or (fk == idea_self_key and tk in demand_nodes):
            demand_closes_with_idea = True
            break

    has_directed_supply_to_demand_path = demand_reached or (idea_reached_by_supply and demand_closes_with_idea)

    # Evaluate composed sub-ideas (plus any idea members inside eq classes used in lead time)
    sub_eval_map: dict[str, dict[str, Any]] = {}
    for sub_id in composed_sub_ids:
        sub_obj = cand_by_id.get(sub_id)
        if sub_obj is not None:
            sub_eval_map[sub_id] = evaluate_idea_circuit(
                sub_obj,
                context,
                _visited=next_visited,
                _memo=memo,
                _shared=shared,
                _depth=_depth + 1,
            )

    # Shared CapEx Amortization & Economics Rollup
    matched_res_keys: set[str] = set()
    for it in bd["oneTimeCapex"]["items"]:
        rk = _canon_res_key_from_item(it)
        if rk:
            matched_res_keys.add(rk)

    untracked_capex_sas: list[tuple[dict[str, Any], str, float]] = []
    for sa in idea_assignments:
        atype = str(sa.get("assigneeType") or sa.get("assignee_type") or "").strip().lower()
        aid = str(sa.get("assigneeId") or sa.get("assignee_id") or "").strip()
        if atype != "resource" or not aid:
            continue
        res = resources_by_id.get(aid)
        cat = canonicalize_resource_category(res.get("category"), default="component") if res else "component"
        st = normalize_idea_stage(sa.get("stage"), meta=m, default="build")
        if not (cat in _CAPEX_RESOURCE_CATEGORIES or st in ("prototype", "finance")):
            continue
        rk = _canon_res_key_from_id(aid)
        if rk and rk in matched_res_keys:
            continue
        est = _fget(sa, "costEstimate", "cost_estimate", 0.0)
        unit_c = _fget(res, "unitCost", "unit_cost", 0.0)
        sa_cost = est if est > 0 else unit_c
        untracked_capex_sas.append((sa, rk, max(0.0, sa_cost)))

    base_capex = (
        float(bd["oneTimeCapex"]["itemizedTotal"])
        if bd["oneTimeCapex"]["isItemized"]
        else eff_baseline_capex
    ) + sum(cost for _, _, cost in untracked_capex_sas)

    savings = 0.0
    if bd["oneTimeCapex"]["isItemized"]:
        for it in bd["oneTimeCapex"]["items"]:
            rk = _canon_res_key_from_item(it)
            cnt = resource_usage_count.get(rk, 1)
            if cnt >= 2:
                savings += float(it.get("lineTotal") or 0) * (1.0 - 1.0 / cnt)
    for _, rk, sa_cost in untracked_capex_sas:
        cnt = resource_usage_count.get(rk, 1)
        if cnt >= 2 and sa_cost > 0:
            savings += sa_cost * (1.0 - 1.0 / cnt)
    amortized_capex_savings = round(savings)

    flow_capex = sum(
        max(0.0, _fget(cf, "unitValueUsd", "unit_value_usd", 0.0))
        for cf in explicit_flows
        if str(cf.get("flowType") or cf.get("flow_type") or "").strip().lower() == "capital"
    )
    sub_capex = 0.0
    for sub_id in composed_sub_ids:
        sev = sub_eval_map.get(sub_id)
        if sev is not None:
            p_cnt = max(1, len(parents_by_sub.get(sub_id, set())))
            sub_capex += float(sev["circuitCapex"]) / p_cnt

    circuit_capex = max(0, round(base_capex - amortized_capex_savings + flow_capex + sub_capex))

    base_bom = (
        float(bd["recurringPerUnit"]["itemizedBomTotal"])
        if bd["recurringPerUnit"]["isItemized"]
        else eff_baseline_bom
    )
    flow_var = sum(
        max(0.0, _fget(cf, "unitValueUsd", "unit_value_usd", 0.0))
        for cf in explicit_flows
        if str(cf.get("flowType") or cf.get("flow_type") or "").strip().lower() in _SUPPLY_FLOW_TYPES
    )
    priced_sub_ids = {
        str(cf.get("fromNodeId") or cf.get("from_node_id") or "").strip()
        for cf in explicit_flows
        if str(cf.get("fromNodeType") or cf.get("from_node_type") or "").strip().lower() == "idea"
        and _fget(cf, "unitValueUsd", "unit_value_usd", 0.0) > 0
    }
    sub_var = 0.0
    for sub_id in composed_sub_ids:
        if sub_id in priced_sub_ids:
            continue
        sub_obj = cand_by_id.get(sub_id)
        sev = sub_eval_map.get(sub_id)
        raw_ouc = (sub_obj or {}).get("outputUnitCost") if (sub_obj or {}).get("outputUnitCost") is not None else (sub_obj or {}).get("output_unit_cost")
        if _is_finite_number(raw_ouc):
            sub_var += max(0.0, float(raw_ouc))
        elif sev is not None:
            sub_var += max(0.0, float(sev["circuitVariableCost"]))

    circuit_direct_bom = round(base_bom + flow_var + sub_var)
    circuit_direct = base_bom + flow_var + sub_var + econ_mfg + econ_pkg
    circuit_variable_cost = round(circuit_direct * (1.0 + scrap_pct / 100.0))

    implied_cm = round(sell_price - circuit_variable_cost)
    implied_gm_pct = round((implied_cm / sell_price) * 100.0, 1) if sell_price > 0 else 0.0
    monthly_fixed_burn = float(base_ue["monthlyFixedBurn"])
    implied_be_mo = math.ceil(monthly_fixed_burn / implied_cm) if implied_cm > 0 else None
    circuit_car = round(circuit_capex + initial_inv)

    # circuitLeadTimeDays across stages present in ideaAssignments or explicitFlows
    stage_latencies: dict[str, list[float]] = {}
    for cf in explicit_flows:
        st = normalize_idea_stage(cf.get("stage"), meta=m, default="build")
        lat = max(0.0, _fget(cf, "latencyDays", "latency_days", 0.0))
        fnt = str(cf.get("fromNodeType") or cf.get("from_node_type") or "").strip().lower()
        fni = str(cf.get("fromNodeId") or cf.get("from_node_id") or "").strip()
        if fnt == "idea" and fni and fni != iid and fni in sub_eval_map:
            lat = max(lat, float(sub_eval_map[fni]["circuitLeadTimeDays"]))
        stage_latencies.setdefault(st, []).append(lat)

    for sa in idea_assignments:
        st = normalize_idea_stage(sa.get("stage"), meta=m, default="build")
        atype = str(sa.get("assigneeType") or sa.get("assignee_type") or "entity").strip().lower()
        aid = str(sa.get("assigneeId") or sa.get("assignee_id") or "").strip()
        if atype == "entity":
            ent = entities_by_id.get(aid)
            if ent is not None:
                raw_lt = ent.get("leadTimeDays") if ent.get("leadTimeDays") is not None else ent.get("lead_time_days")
                stage_latencies.setdefault(st, []).append(max(0.0, float(raw_lt or 0)))
        elif atype == "idea" and aid and aid != iid and aid in sub_eval_map:
            stage_latencies.setdefault(st, []).append(float(sub_eval_map[aid]["circuitLeadTimeDays"]))
        elif atype == "equivalence_class":
            mems = eq_members_by_id.get(aid, [])
            mem_lats: list[float] = []
            for mem in mems:
                if mem["memberType"] == "entity":
                    me = entities_by_id.get(mem["memberId"])
                    if me is not None:
                        raw_lt = me.get("leadTimeDays") if me.get("leadTimeDays") is not None else me.get("lead_time_days")
                        mem_lats.append(max(0.0, float(raw_lt or 0)))
                elif mem["memberType"] == "idea":
                    mid = mem["memberId"]
                    if mid in sub_eval_map:
                        mem_lats.append(float(sub_eval_map[mid]["circuitLeadTimeDays"]))
                    elif mid in cand_by_id and mid not in next_visited and _depth + 1 < 16:
                        mev = evaluate_idea_circuit(
                            cand_by_id[mid],
                            context,
                            _visited=next_visited,
                            _memo=memo,
                            _shared=shared,
                            _depth=_depth + 1,
                        )
                        mem_lats.append(float(mev["circuitLeadTimeDays"]))
                else:
                    mem_lats.append(0.0)
            if mem_lats:
                stage_latencies.setdefault(st, []).append(max(mem_lats))

    total_stage_lat = 0.0
    for lats in stage_latencies.values():
        if lats:
            m_lat = max(lats)
            if m_lat > 0:
                total_stage_lat += m_lat
    circuit_lead_time_days: int | float = round(total_stage_lat, 1) if total_stage_lat > 0 else baseline_lead_time_days
    if isinstance(circuit_lead_time_days, float) and circuit_lead_time_days.is_integer():
        circuit_lead_time_days = int(circuit_lead_time_days)

    # circuitDefects
    missing_hops: list[dict[str, Any]] = []
    if len(supply_nodes) == 0:
        missing_hops.append({
            "code": "NO_SUPPLY_NODE",
            "ideaId": iid,
            "message": "No supply, capability, or sub-idea input node wired into circuit.",
        })
    if len(demand_nodes) == 0:
        missing_hops.append({
            "code": "NO_DEMAND_NODE",
            "ideaId": iid,
            "message": "No buyer, client, integrator, or revenue closing node wired into circuit.",
        })
    if has_explicit_flows and len(supply_nodes) > 0 and len(demand_nodes) > 0 and not has_directed_supply_to_demand_path:
        missing_hops.append({
            "code": "DISCONNECTED_FLOW",
            "ideaId": iid,
            "message": "Explicit circuit flows do not connect supply to demand through this idea.",
        })
    for sub_id in composed_sub_ids:
        sev = sub_eval_map.get(sub_id)
        if sev is not None and (sev["verdict"].startswith("OPEN_") or sev["verdict"] == "CASH_STALLED"):
            missing_hops.append({
                "code": "UNBACKED_SUB_IDEA",
                "ideaId": iid,
                "subIdeaId": sub_id,
                "message": f"Composed sub-idea '{sub_id}' has verdict {sev['verdict']}.",
            })

    spof_fuses: list[dict[str, Any]] = []
    seen_spof_pools: set[str] = set()
    for sa in idea_assignments:
        atype = str(sa.get("assigneeType") or sa.get("assignee_type") or "").strip().lower()
        aid = str(sa.get("assigneeId") or sa.get("assignee_id") or "").strip()
        eq_id = str(sa.get("equivalenceClassId") or sa.get("equivalence_class_id") or "").strip()
        check_pool_id = eq_id or (aid if atype == "equivalence_class" else "")
        if not check_pool_id or check_pool_id in seen_spof_pools:
            continue
        ec = eq_by_id.get(check_pool_id)
        if ec is None:
            continue
        m_cnt = len(eq_members_by_id.get(check_pool_id, []))
        if m_cnt <= 1:
            seen_spof_pools.add(check_pool_id)
            spof_fuses.append({
                "poolId": check_pool_id,
                "poolName": str(ec.get("name") or check_pool_id),
                "memberCount": m_cnt,
                "assignmentId": str(sa.get("id") or ""),
                "stage": normalize_idea_stage(sa.get("stage"), meta=m, default="build"),
                "switchingCost": str(ec.get("switchingCost") or ec.get("switching_cost") or "medium").strip().lower(),
                "fromIdeaId": iid,
            })

    for sub_id in composed_sub_ids:
        sev = sub_eval_map.get(sub_id)
        if sev is None:
            continue
        for sf in sev["circuitDefects"]["spofFuses"]:
            pid = str(sf.get("poolId") or "")
            if pid and pid not in seen_spof_pools:
                seen_spof_pools.add(pid)
                spof_fuses.append(dict(sf))

    high_res_hops: list[dict[str, Any]] = []
    seen_hr: set[tuple[str, str]] = set()

    def _add_hr(item: dict[str, Any]) -> None:
        key = (str(item.get("code") or ""), str(item.get("target") or ""))
        if key not in seen_hr:
            seen_hr.add(key)
            high_res_hops.append(item)

    for cf in explicit_flows:
        cf_id = str(cf.get("id") or "")
        ft = str(cf.get("flowType") or cf.get("flow_type") or "material").strip().lower()
        lat = max(0.0, _fget(cf, "latencyDays", "latency_days", 0.0))
        uval = max(0.0, _fget(cf, "unitValueUsd", "unit_value_usd", 0.0))
        if lat > 14:
            lat_disp = _clean_num(lat)
            _add_hr({
                "code": "HIGH_LATENCY_FLOW",
                "target": cf_id,
                "metric": "latencyDays",
                "value": lat_disp,
                "threshold": 14,
                "message": f"Flow '{cf_id}' latency {lat_disp}d exceeds 14d.",
                "fromIdeaId": iid,
            })
        if ft != "revenue" and sell_price > 0 and uval > 0.7 * sell_price:
            uval_disp = _clean_num(uval)
            _add_hr({
                "code": "HIGH_COST_FLOW",
                "target": cf_id,
                "metric": "unitValueUsd",
                "value": uval_disp,
                "threshold": _clean_num(round(0.7 * sell_price, 2)),
                "message": f"Flow '{cf_id}' cost ${uval_disp} exceeds 70% of sell price.",
                "fromIdeaId": iid,
            })

    for nt, ni in referenced_nodes:
        if nt == "entity":
            ent = entities_by_id.get(ni)
            if ent is not None:
                raw_lt = ent.get("leadTimeDays") if ent.get("leadTimeDays") is not None else ent.get("lead_time_days")
                lt = max(0.0, _num(raw_lt, 0.0))
                if lt > 14:
                    lt_disp = _clean_num(lt)
                    _add_hr({
                        "code": "HIGH_LATENCY_ENTITY",
                        "target": ni,
                        "metric": "leadTimeDays",
                        "value": lt_disp,
                        "threshold": 14,
                        "message": f"Participant '{ent.get('name') or ni}' lead time {lt_disp}d exceeds 14d.",
                        "fromIdeaId": iid,
                    })

    for sf in spof_fuses:
        if str(sf.get("switchingCost") or "").lower() == "high" and sf.get("fromIdeaId") == iid:
            _add_hr({
                "code": "HIGH_SWITCHING_COST",
                "target": str(sf.get("poolId") or ""),
                "metric": "switchingCost",
                "value": "high",
                "threshold": "medium",
                "message": f"SPOF pool '{sf.get('poolName')}' has high switching cost.",
                "fromIdeaId": iid,
            })

    for sub_id in composed_sub_ids:
        sev = sub_eval_map.get(sub_id)
        if sev is None:
            continue
        for hr in sev["circuitDefects"]["highResistanceHops"]:
            _add_hr(dict(hr))

    # Strict verdict precedence
    cap_ceiling = max(0.0, float(sg.get("capitalCeiling", sg.get("capital_ceiling", 25000)) or 0))
    pb_horizon = max(0.0, float(sg.get("paybackHorizonDays", sg.get("payback_horizon_days", 60)) or 0))
    sub_verdicts = [sub_eval_map[sid]["verdict"] for sid in composed_sub_ids if sid in sub_eval_map]
    has_disconnected = any(mh["code"] == "DISCONNECTED_FLOW" for mh in missing_hops)

    if len(supply_nodes) == 0 or "OPEN_NO_SUPPLY" in sub_verdicts:
        verdict = "OPEN_NO_SUPPLY"
    elif len(demand_nodes) == 0 or "OPEN_NO_DEMAND" in sub_verdicts:
        verdict = "OPEN_NO_DEMAND"
    elif has_disconnected:
        verdict = "OPEN_NO_DEMAND" if idea_reached_by_supply else "OPEN_NO_SUPPLY"
    elif (
        implied_cm <= 0
        or implied_gm_pct < 15.0
        or (cap_ceiling > 0 and circuit_car > cap_ceiling)
        or (pb_horizon > 0 and float(circuit_lead_time_days) > pb_horizon)
        or "CASH_STALLED" in sub_verdicts
    ):
        verdict = "CASH_STALLED"
    elif len(spof_fuses) > 0 or len(high_res_hops) > 0 or "CLOSED_FRAGILE" in sub_verdicts:
        verdict = "CLOSED_FRAGILE"
    else:
        verdict = "CLOSED_PROFITABLE"

    result = {
        "ideaId": iid,
        "verdict": verdict,
        "circuitDefects": {
            "missingHops": missing_hops,
            "spofFuses": spof_fuses,
            "highResistanceHops": high_res_hops,
        },
        "circuitCapex": circuit_capex,
        "circuitDirectBom": circuit_direct_bom,
        "circuitVariableCost": circuit_variable_cost,
        "circuitLeadTimeDays": circuit_lead_time_days,
        "amortizedCapexSavings": amortized_capex_savings,
        "impliedContributionMargin": implied_cm,
        "impliedGrossMarginPct": implied_gm_pct,
        "impliedBreakEvenUnitsMo": implied_be_mo,
        "circuitTotalCapitalAtRisk": circuit_car,
        "baselineCapex": round(eff_baseline_capex),
        "baselineVariableCost": base_ue["variableCost"],
        "baselineLeadTimeDays": baseline_lead_time_days,
        "baselineGrossMarginPct": base_ue["grossMarginPct"],
        "baselineBreakEvenUnitsMo": base_ue["breakEvenUnitsMo"],
        "subIdeaIds": composed_sub_ids,
        "hasExplicitFlows": has_explicit_flows,
        "flowCount": len(active_flows),
        "stageAssignmentCount": len(idea_assignments),
    }
    if iid:
        memo[iid] = result
    return result


def evaluate_all_circuits(context: dict[str, Any] | None = None) -> dict[str, dict[str, Any]]:
    """Evaluate circuits for all candidates in `context` sharing pre-indexed lookups and memo."""
    shared = _prepare_circuit_shared_context(context)
    memo: dict[str, dict[str, Any]] = {}
    out: dict[str, dict[str, Any]] = {}
    for cid, cand in shared["candById"].items():
        out[cid] = evaluate_idea_circuit(cand, context, _memo=memo, _shared=shared)
    return out


def simulate_circuit_swap(
    assignment_id: str,
    new_assignee_id: str,
    new_assignee_type: str = "entity",
    cascade_scope: str = "single",
    context: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Zero-mutation Before/After circuit & economics swap simulator across single | idea | workspace."""
    ctx = context if isinstance(context, dict) else {}
    m = ctx.get("meta") if isinstance(ctx.get("meta"), dict) else load_meta_bundle()
    raw_sg = ctx.get("selfGraph") if isinstance(ctx.get("selfGraph"), dict) else ctx.get("self_graph")
    sg: dict[str, Any] = raw_sg if isinstance(raw_sg, dict) else get_default_self_graph(m)
    fc = m.get("founderConstraints", {}) if isinstance(m, dict) else {}
    default_scrap = float(fc.get("unitEconDefaults", {}).get("scrapPct", 5))

    clean_new_type = str(new_assignee_type or "entity").strip().lower()
    if clean_new_type not in ("entity", "resource", "idea"):
        raise ValueError(f"Unsupported newAssigneeType: {clean_new_type}")
    clean_scope = str(cascade_scope or "single").strip().lower()
    if clean_scope not in ("single", "idea", "workspace"):
        raise ValueError(f"Unsupported cascadeScope: {clean_scope}")

    raw_sas = _as_list(ctx.get("stageAssignments") or ctx.get("stage_assignments"))
    raw_flows = _as_list(ctx.get("circuitFlows") or ctx.get("circuit_flows"))
    raw_eqs = _as_list(ctx.get("equivalenceClasses") or ctx.get("equivalence_classes"))
    raw_cands = _as_list(ctx.get("candidates") or ctx.get("opportunities") or ctx.get("ideas"))
    raw_ents = _as_list(ctx.get("entities"))
    raw_ress = _as_list(ctx.get("resources"))

    target_sa: dict[str, Any] | None = None
    for sa in raw_sas:
        if isinstance(sa, dict) and str(sa.get("id") or "") == str(assignment_id):
            target_sa = sa
            break
    if target_sa is None:
        return {
            "ok": False,
            "error": f"Stage assignment not found: {assignment_id}",
            "assignmentId": str(assignment_id),
            "cascadeScope": clean_scope,
            "oldAssignee": None,
            "newAssignee": {"type": clean_new_type, "id": str(new_assignee_id)},
            "wouldCreateCycle": False,
            "cycleError": "",
            "affectedAssignmentIds": [],
            "affectedIdeaIds": [],
            "before": None,
            "after": None,
            "deltas": None,
        }

    primary_idea_id = str(target_sa.get("ideaId") or target_sa.get("idea_id") or "").strip()
    old_type = str(target_sa.get("assigneeType") or target_sa.get("assignee_type") or "entity").strip().lower()
    old_id = str(target_sa.get("assigneeId") or target_sa.get("assignee_id") or "").strip()
    clean_new_id = str(new_assignee_id or "").strip()

    cand_by_id = {str(c["id"]): c for c in raw_cands if isinstance(c, dict) and c.get("id")}
    entities_by_id = {str(e["id"]): e for e in raw_ents if isinstance(e, dict) and e.get("id")}
    resources_by_id = {str(r["id"]): r for r in raw_ress if isinstance(r, dict) and r.get("id")}

    affected_sas: list[dict[str, Any]] = []
    for sa in raw_sas:
        if not isinstance(sa, dict):
            continue
        sa_id = str(sa.get("id") or "")
        sa_iid = str(sa.get("ideaId") or sa.get("idea_id") or "").strip()
        sa_type = str(sa.get("assigneeType") or sa.get("assignee_type") or "entity").strip().lower()
        sa_aid = str(sa.get("assigneeId") or sa.get("assignee_id") or "").strip()
        if clean_scope == "single":
            if sa_id == str(assignment_id):
                affected_sas.append(sa)
        elif clean_scope == "idea":
            if sa_iid == primary_idea_id and sa_type == old_type and sa_aid == old_id:
                affected_sas.append(sa)
        else:
            if sa_type == old_type and sa_aid == old_id:
                affected_sas.append(sa)

    affected_sa_ids = sorted(str(sa.get("id") or "") for sa in affected_sas if sa.get("id"))
    affected_sa_id_set = set(affected_sa_ids)
    affected_idea_ids = sorted({str(sa.get("ideaId") or sa.get("idea_id") or "").strip() for sa in affected_sas if (sa.get("ideaId") or sa.get("idea_id"))})
    affected_idea_id_set = set(affected_idea_ids)

    primary_idea = cand_by_id.get(primary_idea_id) or {"id": primary_idea_id, "econ": {}}
    before = evaluate_idea_circuit(primary_idea, ctx)

    # Virtualize stageAssignments & mirror circuitFlows endpoints for affected ideas
    sim_sas: list[dict[str, Any]] = []
    for sa in raw_sas:
        if not isinstance(sa, dict):
            continue
        if str(sa.get("id") or "") in affected_sa_id_set:
            sim_sas.append({
                **sa,
                "assigneeType": clean_new_type,
                "assigneeId": clean_new_id,
            })
        else:
            sim_sas.append(sa)

    sim_flows: list[dict[str, Any]] = []
    for cf in raw_flows:
        if not isinstance(cf, dict):
            continue
        cf_iid = str(cf.get("ideaId") or cf.get("idea_id") or "").strip()
        if cf_iid not in affected_idea_id_set:
            sim_flows.append(cf)
            continue
        fnt = str(cf.get("fromNodeType") or cf.get("from_node_type") or "").strip().lower()
        fni = str(cf.get("fromNodeId") or cf.get("from_node_id") or "").strip()
        tnt = str(cf.get("toNodeType") or cf.get("to_node_type") or "").strip().lower()
        tni = str(cf.get("toNodeId") or cf.get("to_node_id") or "").strip()
        nfnt, nfni = (clean_new_type, clean_new_id) if (fnt == old_type and fni == old_id) else (fnt, fni)
        ntnt, ntni = (clean_new_type, clean_new_id) if (tnt == old_type and tni == old_id) else (tnt, tni)
        if nfnt == ntnt and nfni == ntni:
            continue
        sim_flows.append({
            **cf,
            "fromNodeType": nfnt,
            "fromNodeId": nfni,
            "toNodeType": ntnt,
            "toNodeId": ntni,
        })

    # DAG cycle check on simulated graph G_ideas
    eq_members_by_id = {
        str(ec["id"]): _normalize_eq_members(ec)
        for ec in raw_eqs
        if isinstance(ec, dict) and ec.get("id")
    }
    g_edges: list[tuple[str, str]] = []
    for sa in sim_sas:
        sa_iid = str(sa.get("ideaId") or sa.get("idea_id") or "").strip()
        atype = str(sa.get("assigneeType") or sa.get("assignee_type") or "").strip().lower()
        aid = str(sa.get("assigneeId") or sa.get("assignee_id") or "").strip()
        eq_id = str(sa.get("equivalenceClassId") or sa.get("equivalence_class_id") or "").strip()
        if atype == "idea" and aid and sa_iid:
            g_edges.append((aid, sa_iid))
        for p_eq in ([aid] if atype == "equivalence_class" and aid else []) + ([eq_id] if eq_id else []):
            for mem in eq_members_by_id.get(p_eq, []):
                if mem["memberType"] == "idea" and sa_iid:
                    g_edges.append((mem["memberId"], sa_iid))
    for cf in sim_flows:
        cf_iid = str(cf.get("ideaId") or cf.get("idea_id") or "").strip()
        ft = str(cf.get("flowType") or cf.get("flow_type") or "material").strip().lower()
        fnt = str(cf.get("fromNodeType") or cf.get("from_node_type") or "").strip().lower()
        fni = str(cf.get("fromNodeId") or cf.get("from_node_id") or "").strip()
        tnt = str(cf.get("toNodeType") or cf.get("to_node_type") or "").strip().lower()
        tni = str(cf.get("toNodeId") or cf.get("to_node_id") or "").strip()
        if fnt == "idea" and tnt == "idea" and fni and tni:
            g_edges.append((fni, tni))
        elif fnt == "idea" and fni and cf_iid and fni != cf_iid and ft != "revenue":
            g_edges.append((fni, cf_iid))

    cycle_path = find_idea_cycle_path(g_edges, None)
    if cycle_path:
        return {
            "ok": False,
            "assignmentId": str(assignment_id),
            "cascadeScope": clean_scope,
            "oldAssignee": {"type": old_type, "id": old_id},
            "newAssignee": {"type": clean_new_type, "id": clean_new_id},
            "wouldCreateCycle": True,
            "cycleError": f"Circular idea composition rejected: {' -> '.join(cycle_path)}",
            "affectedAssignmentIds": affected_sa_ids,
            "affectedIdeaIds": affected_idea_ids,
            "before": before,
            "after": copy.deepcopy(before),
            "deltas": {
                "capexDelta": 0,
                "directBomDelta": 0,
                "variableCostDelta": 0,
                "leadTimeDelta": 0,
                "grossMarginPctDelta": 0,
                "breakEvenUnitsDelta": 0,
                "verdictChanged": False,
            },
        }

    sim_ctx = {**ctx, "stageAssignments": sim_sas, "circuitFlows": sim_flows}
    after = evaluate_idea_circuit(primary_idea, sim_ctx)

    def _non_sub_unit_cost(ntype: str, nid: str) -> float:
        if ntype == "entity":
            ent = entities_by_id.get(nid)
            if ent is not None:
                raw_p = ent.get("minUnitPrice") if ent.get("minUnitPrice") is not None else ent.get("min_unit_price")
                return max(0.0, float(raw_p or 0))
            return 0.0
        if ntype == "resource":
            res = resources_by_id.get(nid)
            if res is not None:
                cat = canonicalize_resource_category(res.get("category"), default="component")
                if cat in _CAPEX_RESOURCE_CATEGORIES:
                    return 0.0
                raw_uc = res.get("unitCost") if res.get("unitCost") is not None else res.get("unit_cost")
                return max(0.0, float(raw_uc or 0))
            return 0.0
        return 0.0

    primary_explicit_flows = [
        cf for cf in raw_flows
        if isinstance(cf, dict) and str(cf.get("ideaId") or cf.get("idea_id") or "").strip() == primary_idea_id
    ]
    swap_unit_delta = 0.0
    per_slot_delta = _non_sub_unit_cost(clean_new_type, clean_new_id) - _non_sub_unit_cost(old_type, old_id)
    if per_slot_delta != 0.0:
        primary_swapped_count = 0
        for sa in affected_sas:
            if str(sa.get("ideaId") or sa.get("idea_id") or "").strip() == primary_idea_id:
                primary_swapped_count += 1
        has_explicit_priced_flow = any(
            _fget(cf, "unitValueUsd", "unit_value_usd", 0.0) > 0
            and str(cf.get("flowType") or cf.get("flow_type") or "").strip().lower() in _SUPPLY_FLOW_TYPES
            and (
                (
                    str(cf.get("fromNodeType") or cf.get("from_node_type") or "").strip().lower() == old_type
                    and str(cf.get("fromNodeId") or cf.get("from_node_id") or "").strip() == old_id
                )
                or (
                    str(cf.get("toNodeType") or cf.get("to_node_type") or "").strip().lower() == old_type
                    and str(cf.get("toNodeId") or cf.get("to_node_id") or "").strip() == old_id
                )
            )
            for cf in primary_explicit_flows
        )
        if not has_explicit_priced_flow and primary_swapped_count > 0:
            swap_unit_delta = per_slot_delta * primary_swapped_count

    if swap_unit_delta != 0.0:
        econ = _as_dict(primary_idea.get("econ"))
        sell_price = max(0.0, float(econ.get("sellPrice") or 0))
        econ_mfg = max(0.0, float(econ.get("outsourcedMfg") or 0))
        econ_pkg = max(0.0, float(econ.get("pkgShip") or 0))
        scrap_pct = _clamp_num(econ.get("scrapPct"), 0.0, 50.0, default_scrap)
        base_ue = compute_unit_economics(econ, profile=ctx.get("profile") if isinstance(ctx.get("profile"), dict) else None, meta=m)
        monthly_fixed_burn = float(base_ue["monthlyFixedBurn"])

        after["circuitDirectBom"] = max(0, round(float(after["circuitDirectBom"]) + swap_unit_delta))
        circuit_direct = float(after["circuitDirectBom"]) + econ_mfg + econ_pkg
        after["circuitVariableCost"] = round(circuit_direct * (1.0 + scrap_pct / 100.0))
        after["impliedContributionMargin"] = round(sell_price - float(after["circuitVariableCost"]))
        after["impliedGrossMarginPct"] = (
            round((float(after["impliedContributionMargin"]) / sell_price) * 100.0, 1)
            if sell_price > 0
            else 0.0
        )
        after["impliedBreakEvenUnitsMo"] = (
            math.ceil(monthly_fixed_burn / float(after["impliedContributionMargin"]))
            if after["impliedContributionMargin"] > 0
            else None
        )

        if not str(after["verdict"]).startswith("OPEN_"):
            cap_ceiling = max(0.0, float(sg.get("capitalCeiling", sg.get("capital_ceiling", 25000)) or 0))
            pb_horizon = max(0.0, float(sg.get("paybackHorizonDays", sg.get("payback_horizon_days", 60)) or 0))
            sim_shared = _prepare_circuit_shared_context(sim_ctx)
            sub_verdicts = [
                evaluate_idea_circuit(cand_by_id[sid], sim_ctx, _shared=sim_shared)["verdict"]
                for sid in after["subIdeaIds"]
                if sid in cand_by_id
            ]
            is_stalled = (
                after["impliedContributionMargin"] <= 0
                or after["impliedGrossMarginPct"] < 15.0
                or (cap_ceiling > 0 and after["circuitTotalCapitalAtRisk"] > cap_ceiling)
                or (pb_horizon > 0 and float(after["circuitLeadTimeDays"]) > pb_horizon)
                or "CASH_STALLED" in sub_verdicts
            )
            if is_stalled:
                after["verdict"] = "CASH_STALLED"
            elif (
                len(after["circuitDefects"]["spofFuses"]) > 0
                or len(after["circuitDefects"]["highResistanceHops"]) > 0
                or "CLOSED_FRAGILE" in sub_verdicts
            ):
                after["verdict"] = "CLOSED_FRAGILE"
            else:
                after["verdict"] = "CLOSED_PROFITABLE"

    be_delta = (
        int(after["impliedBreakEvenUnitsMo"]) - int(before["impliedBreakEvenUnitsMo"])
        if (after["impliedBreakEvenUnitsMo"] is not None and before["impliedBreakEvenUnitsMo"] is not None)
        else None
    )
    deltas = {
        "capexDelta": round(float(after["circuitCapex"]) - float(before["circuitCapex"])),
        "directBomDelta": round(float(after["circuitDirectBom"]) - float(before["circuitDirectBom"])),
        "variableCostDelta": round(float(after["circuitVariableCost"]) - float(before["circuitVariableCost"])),
        "leadTimeDelta": _clean_num(round(float(after["circuitLeadTimeDays"]) - float(before["circuitLeadTimeDays"]), 1)),
        "grossMarginPctDelta": round(float(after["impliedGrossMarginPct"]) - float(before["impliedGrossMarginPct"]), 1),
        "breakEvenUnitsDelta": be_delta,
        "verdictChanged": after["verdict"] != before["verdict"],
    }

    return {
        "ok": True,
        "assignmentId": str(assignment_id),
        "cascadeScope": clean_scope,
        "oldAssignee": {"type": old_type, "id": old_id},
        "newAssignee": {"type": clean_new_type, "id": clean_new_id},
        "wouldCreateCycle": False,
        "cycleError": "",
        "affectedAssignmentIds": affected_sa_ids,
        "affectedIdeaIds": affected_idea_ids,
        "before": before,
        "after": after,
        "deltas": deltas,
    }


# ---------- PHASE 3: REVERSE-CIRCUIT SYNTHESIZER & CASH-CONVERSION CYCLE ENGINE ----------

_CIRCUIT_STOPWORDS: set[str] = {
    "a", "an", "and", "or", "the", "for", "with", "of", "in", "to",
    "on", "by", "per", "from", "into", "via", "is", "as",
}
_VALID_BILLING_CADENCES: tuple[str, ...] = ("one_time", "monthly", "annual")
_CADENCE_TIE_RANK: dict[str, int] = {"annual": 3, "monthly": 2, "one_time": 1}
_FINANCE_CHANNEL_ROLES: set[str] = {"Financial Provider", "Partner", "Distributor"}
_FINANCE_RESOURCE_CATEGORIES: set[str] = {"capital_facility", "working_capital", "grant_credit", "payment_rail"}
_OUTBOUND_CCC_STAGES: set[str] = {"distribution", "pilot", "discovery"}
_INBOUND_CCC_STAGES: set[str] = {"sourcing", "prototype", "build", "fulfillment", "support"}
_DIO_CCC_STAGES: tuple[str, ...] = ("sourcing", "prototype", "build", "fulfillment")


def _tokenize_circuit_text(text: Any) -> list[str]:
    """Deterministic tokenizer mirrored 1:1 with Engine.tokenizeCircuitText."""
    cleaned = re.sub(r"[^a-z0-9]+", " ", str(text or "").lower())
    tokens = {
        tok
        for tok in cleaned.split()
        if len(tok) >= 2 and tok not in _CIRCUIT_STOPWORDS
    }
    return sorted(tokens)


def _extract_circuit_node_tokens(node: Any) -> list[str]:
    if not isinstance(node, dict):
        return _tokenize_circuit_text(node)
    raw_tokens = node.get("tokens")
    if isinstance(raw_tokens, list) and raw_tokens:
        return sorted({
            str(t).strip().lower()
            for t in raw_tokens
            if len(str(t).strip()) >= 2 and str(t).strip().lower() not in _CIRCUIT_STOPWORDS
        })
    parts: list[str] = []
    for k in (
        "text", "name", "capabilityName", "needName", "outputCapability",
        "title", "specs", "spec", "productOrReq", "painQuote",
        "currentWorkaround", "category", "domain", "resourceDomain",
        "outputDomain", "notes", "whatItIs", "corridor",
    ):
        v = node.get(k)
        if v is not None and str(v).strip():
            parts.append(str(v).strip())
    tags = node.get("tags")
    if isinstance(tags, list) and tags:
        parts.append(" ".join(str(t) for t in tags if t is not None))
    return _tokenize_circuit_text(" ".join(parts))


def _compute_entity_trust_score_pure(ent: dict[str, Any], meta: dict[str, Any] | None = None) -> float:
    for k in ("trustScore", "weightedScore", "weighted_score"):
        v = ent.get(k)
        if _is_finite_number(v) and float(v) > 0:
            return round(max(0.0, min(100.0, float(v))), 1)
    m = meta or load_meta_bundle()
    eco = _as_dict(m.get("ecosystemRules")) if isinstance(m, dict) else {}
    presets = _as_dict(eco.get("weightPresets"))
    balanced = _as_dict(_as_dict(presets.get("balanced")).get("weights"))
    if not balanced:
        balanced = {
            "priceValue": 0.25,
            "reliability": 0.25,
            "responsiveness": 0.15,
            "moqFlex": 0.15,
            "proximitySafety": 0.20,
        }
    scores = _as_dict(ent.get("scores"))
    weighted = 0.0
    for key, w in balanced.items():
        raw_v = scores.get(key)
        val = float(raw_v) if _is_finite_number(raw_v) and float(raw_v) > 0 else 3.0
        weighted += val * float(w)
    return float(max(20, min(100, round(weighted * 20.0))))


def _first_finite_float(obj: dict[str, Any], keys: tuple[str, ...], *, positive_only: bool = False, default: float = 0.0) -> float:
    for k in keys:
        v = obj.get(k)
        if _is_finite_number(v):
            fv = float(v)
            if positive_only:
                if fv > 0.0:
                    return fv
            elif fv >= 0.0:
                return fv
    return default


def score_reverse_circuit_match(
    supply_node: dict[str, Any],
    demand_node: dict[str, Any],
    context: dict[str, Any] | None = None,
    meta: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Deterministic supply-demand compatibility scorer mirrored 1:1 with Engine.scoreReverseCircuitMatch."""
    s_node = supply_node if isinstance(supply_node, dict) else {}
    d_node = demand_node if isinstance(demand_node, dict) else {}
    m = meta or (context.get("meta") if isinstance(context, dict) and isinstance(context.get("meta"), dict) else None) or load_meta_bundle()

    s_toks = set(_extract_circuit_node_tokens(s_node))
    d_toks = set(_extract_circuit_node_tokens(d_node))
    inter = s_toks & d_toks
    union = s_toks | d_toks

    token_overlap_score = round(40.0 * (len(inter) / len(union)), 2) if len(union) > 0 else 0.0

    s_dom = str(
        s_node.get("domain") or s_node.get("resourceDomain") or s_node.get("resource_domain")
        or s_node.get("outputDomain") or s_node.get("output_domain") or ""
    ).strip().lower()
    d_dom = str(
        d_node.get("domain") or d_node.get("resourceDomain") or d_node.get("resource_domain") or ""
    ).strip().lower()
    s_cat = str(s_node.get("category") or "").strip().lower()
    d_cat = str(d_node.get("category") or "").strip().lower()
    s_eq = str(s_node.get("equivalenceClassId") or s_node.get("equivalence_class_id") or "").strip()
    d_eq = str(d_node.get("equivalenceClassId") or d_node.get("equivalence_class_id") or "").strip()

    dom_fit = 0.0
    if s_dom and d_dom and s_dom == d_dom and s_dom != "general":
        dom_fit += 15.0
    if (s_cat and s_cat == d_cat) or (s_eq and s_eq == d_eq):
        dom_fit += 10.0
    domain_category_fit = min(25.0, dom_fit)

    p_val = _first_finite_float(
        d_node,
        ("maxUnitBudgetUsd", "budgetSignal", "budget_signal", "unitPrice", "minUnitPrice", "min_unit_price"),
        positive_only=True,
        default=0.0,
    )
    c_val = _first_finite_float(
        s_node,
        ("unitCost", "unit_cost", "outputUnitCost", "output_unit_cost", "minUnitPrice", "min_unit_price"),
        positive_only=False,
        default=0.0,
    )
    if p_val > 0.0:
        if c_val <= p_val:
            economic_headroom_fit = round(20.0 * min(1.0, max(0.0, (p_val - c_val) / max(p_val, 1.0))), 2)
        else:
            economic_headroom_fit = 0.0
    else:
        economic_headroom_fit = 10.0

    s_tags = [str(t).strip().lower() for t in _as_list(s_node.get("tags"))]
    is_bench = bool(
        s_node.get("isBench")
        or s_node.get("isStandalone")
        or s_node.get("is_standalone")
        or s_node.get("isUnused")
        or str(s_node.get("reuseTier") or "").strip().lower() == "bench"
        or any(t.startswith("salvaged_from:") for t in s_tags)
    )
    trust = _compute_entity_trust_score_pure(s_node, meta=m) if (
        _is_finite_number(s_node.get("trustScore"))
        or _is_finite_number(s_node.get("weightedScore"))
        or isinstance(s_node.get("scores"), dict)
    ) else 0.0
    s_meta = _as_dict(s_node.get("metadata"))
    is_owned = bool(s_node.get("isOwned") or s_meta.get("owned") or (s_node.get("unitType") == "resource" and is_bench))
    raw_lt = s_node.get("leadTimeDays") if "leadTimeDays" in s_node else s_node.get("lead_time_days")
    has_fast_lt = (_is_finite_number(raw_lt) and 0.0 <= float(raw_lt) <= 14.0) or (
        raw_lt is None and s_node.get("unitType") == "resource" and is_bench
    )
    bench_readiness_bonus = (
        (8.0 if is_bench else 0.0)
        + (4.0 if (trust >= 70.0 or is_owned) else 0.0)
        + (3.0 if has_fast_lt else 0.0)
    )

    compatibility_score = round(min(100.0, token_overlap_score + domain_category_fit + economic_headroom_fit + bench_readiness_bonus), 2)
    return {
        "compatibilityScore": compatibility_score,
        "tokenOverlapScore": token_overlap_score,
        "domainCategoryFit": domain_category_fit,
        "economicHeadroomFit": economic_headroom_fit,
        "benchAndReadinessBonus": bench_readiness_bonus,
        "matchedTokens": sorted(inter),
    }


def _parse_cap_unit_cost(cap: dict[str, Any], ent: dict[str, Any]) -> float:
    for k in ("unitCost", "unit_cost", "minUnitPrice", "min_unit_price"):
        v = cap.get(k)
        if _is_finite_number(v) and float(v) >= 0:
            return float(v)
    v_ent = ent.get("minUnitPrice") if ent.get("minUnitPrice") is not None else ent.get("min_unit_price")
    if _is_finite_number(v_ent) and float(v_ent) >= 0:
        return float(v_ent)
    return 0.0


def synthesize_reverse_circuits_pure(
    context: dict[str, Any] | None,
    options: dict[str, Any] | None = None,
    meta: dict[str, Any] | None = None,
) -> list[dict[str, Any]]:
    """
    Pure deterministic Reverse-Circuit Opportunity Synthesizer (mirrored 1:1 with Engine.synthesizeReverseCircuitsPure).
    Intersects unused provides capabilities, standalone bench assets, sub-idea outputCapabilities,
    documented buyer needs, and finance/channel agencies into deduplicated ranked blueprints.
    """
    ctx = context if isinstance(context, dict) else {}
    opts = options if isinstance(options, dict) else {}
    m = meta or (ctx.get("meta") if isinstance(ctx.get("meta"), dict) else None) or load_meta_bundle()

    raw_limit = opts.get("limit")
    limit = max(1, min(50, round(float(raw_limit)))) if _is_finite_number(raw_limit) else 10
    include_bench_only = bool(opts.get("includeBenchOnly") or opts.get("include_bench_only"))
    raw_min = opts.get("minScore") if "minScore" in opts else opts.get("min_score")
    min_score = float(raw_min) if _is_finite_number(raw_min) else 25.0
    domain_filter = str(opts.get("domainFilter") or opts.get("domain_filter") or opts.get("domain") or "").strip().lower()
    category_filter = str(opts.get("categoryFilter") or opts.get("category_filter") or opts.get("category") or "").strip().lower()

    raw_cands = _as_list(ctx.get("candidates") or ctx.get("opportunities") or ctx.get("ideas"))
    raw_ents = _as_list(ctx.get("entities"))
    raw_ress = _as_list(ctx.get("resources"))
    raw_sas = _as_list(ctx.get("stageAssignments") or ctx.get("stage_assignments"))
    raw_flows = _as_list(ctx.get("circuitFlows") or ctx.get("circuit_flows"))
    raw_ecaps = _as_list(ctx.get("entityCapabilities") or ctx.get("entity_capabilities"))

    cand_by_id: dict[str, dict[str, Any]] = {}
    for c in raw_cands:
        if isinstance(c, dict) and c.get("id"):
            cand_by_id[str(c["id"])] = c
    non_killed_ids = {cid for cid, c in cand_by_id.items() if _cand_opp_status(c) != "killed"}

    active_assigned_entities: set[str] = set()
    active_assigned_cap_ids: set[str] = set()
    active_assigned_resources: set[str] = set()
    active_resource_keys: set[str] = set()
    active_units_by_idea: dict[str, set[str]] = {}

    for sa in raw_sas:
        if not isinstance(sa, dict):
            continue
        iid = str(sa.get("ideaId") or sa.get("idea_id") or "").strip()
        st = str(sa.get("status") or "planned").strip().lower()
        if not iid or iid not in non_killed_ids or st in ("salvaged", "replaced"):
            continue
        atype = str(sa.get("assigneeType") or sa.get("assignee_type") or "entity").strip().lower()
        aid = str(sa.get("assigneeId") or sa.get("assignee_id") or "").strip()
        if aid:
            active_units_by_idea.setdefault(iid, set()).add(f"{atype}:{aid}")
            if atype == "entity":
                active_assigned_entities.add(aid)
            elif atype == "resource":
                active_assigned_resources.add(aid)
        cap_id = str(sa.get("capabilityId") or sa.get("capability_id") or "").strip()
        if cap_id:
            active_assigned_cap_ids.add(cap_id)

    for cf in raw_flows:
        if not isinstance(cf, dict):
            continue
        iid = str(cf.get("ideaId") or cf.get("idea_id") or "").strip()
        if not iid or iid not in non_killed_ids:
            continue
        fnt = str(cf.get("fromNodeType") or cf.get("from_node_type") or "").strip().lower()
        fni = str(cf.get("fromNodeId") or cf.get("from_node_id") or "").strip()
        tnt = str(cf.get("toNodeType") or cf.get("to_node_type") or "").strip().lower()
        tni = str(cf.get("toNodeId") or cf.get("to_node_id") or "").strip()
        if fnt and fni:
            active_units_by_idea.setdefault(iid, set()).add(f"{fnt}:{fni}")
        if tnt and tni:
            active_units_by_idea.setdefault(iid, set()).add(f"{tnt}:{tni}")

    for iid in non_killed_ids:
        c = cand_by_id[iid]
        for lk in _as_list(c.get("linkedEntities")):
            if isinstance(lk, dict) and lk.get("entityId"):
                eid = str(lk["entityId"]).strip()
                active_units_by_idea.setdefault(iid, set()).add(f"entity:{eid}")
                active_assigned_entities.add(eid)
        norm_res = normalize_idea_resources(c, meta=m)
        for grp in ("capexItems", "bomItems", "workingCapitalItems"):
            for it in norm_res[grp]:
                if it.get("resourceId"):
                    active_assigned_resources.add(str(it["resourceId"]))
                if it.get("normalizedKey"):
                    active_resource_keys.add(str(it["normalizedKey"]))

    active_unit_pairs_by_pair: set[tuple[str, str]] = set()
    for unit_set in active_units_by_idea.values():
        u_list = sorted(unit_set)
        for u_a in u_list:
            for u_b in u_list:
                if u_a != u_b:
                    active_unit_pairs_by_pair.add((u_a, u_b))

    extra_caps_by_ent: dict[str, list[dict[str, Any]]] = {}
    for ec in raw_ecaps:
        if isinstance(ec, dict) and ec.get("entityId"):
            extra_caps_by_ent.setdefault(str(ec["entityId"]), []).append(ec)

    sorted_ents = sorted(
        (e for e in raw_ents if isinstance(e, dict) and e.get("id")),
        key=lambda e: str(e["id"]),
    )

    provider_pool: list[dict[str, Any]] = []
    demand_pool: list[dict[str, Any]] = []
    agency_pool: list[dict[str, Any]] = []

    for ent in sorted_ents:
        eid = str(ent["id"]).strip()
        ename = str(ent.get("name") or eid).strip()
        role = str(ent.get("role") or "Supplier").strip()
        rg = classify_entity_role_group(role, meta=m)
        trust = _compute_entity_trust_score_pure(ent, meta=m)
        ent_tags = [str(t).strip() for t in _as_list(ent.get("tags")) if str(t).strip()]
        ent_lt = ent.get("leadTimeDays") if "leadTimeDays" in ent else ent.get("lead_time_days")
        corridor = str(ent.get("corridor") or "").strip()

        merged_caps: list[dict[str, Any]] = []
        seen_cap_keys: set[str] = set()
        for raw_c in [
            *_as_list(ent.get("capabilities")),
            *_as_list(ent.get("needs")),
            *extra_caps_by_ent.get(eid, []),
        ]:
            if not isinstance(raw_c, dict) or not str(raw_c.get("name") or "").strip():
                continue
            cdir = "needs" if str(raw_c.get("direction") or "").strip().lower() == "needs" or raw_c in _as_list(ent.get("needs")) else "provides"
            cid = str(raw_c.get("id") or f"{cdir}:{raw_c['name']}").strip()
            dedup_ck = f"{cdir}:{cid}"
            if dedup_ck not in seen_cap_keys:
                seen_cap_keys.add(dedup_ck)
                merged_caps.append({**raw_c, "_dir": cdir, "_cid": cid})

        ent_has_explicit_needs = any(c["_dir"] == "needs" for c in merged_caps)

        for cap in merged_caps:
            cname = str(cap.get("name") or "").strip()
            ccat = canonicalize_resource_category(cap.get("category"), default="service_capability")
            cdom = infer_resource_domain(ccat, cap.get("resourceDomain") or cap.get("resource_domain") or "")
            ceq = str(cap.get("equivalenceClassId") or cap.get("equivalence_class_id") or "").strip()
            ctags = sorted({*ent_tags, *(str(t).strip() for t in _as_list(cap.get("tags")) if str(t).strip())})
            clt = cap.get("leadTimeDays") if cap.get("leadTimeDays") is not None else ent_lt

            if cap["_dir"] == "provides":
                is_salvaged = any(t.lower().startswith("salvaged_from:") for t in ctags)
                is_unused = (cap["_cid"] not in active_assigned_cap_ids and eid not in active_assigned_entities) or is_salvaged
                if include_bench_only and not is_unused:
                    continue
                if cdom == "financial" or rg == "finance":
                    stage = "finance"
                elif ccat in ("equipment", "facility"):
                    stage = "prototype"
                elif rg == "supply_chain":
                    stage = "fulfillment"
                else:
                    stage = "sourcing"
                provider_pool.append({
                    "poolType": "provider",
                    "unitType": "entity",
                    "unitKey": f"entity:{eid}",
                    "unitId": eid,
                    "entityId": eid,
                    "name": ename,
                    "role": role,
                    "roleGroup": rg,
                    "capabilityId": cap["_cid"],
                    "capabilityName": cname,
                    "specs": str(cap.get("specs") or ""),
                    "notes": str(cap.get("notes") or ent.get("productOrReq") or ""),
                    "category": ccat,
                    "domain": cdom,
                    "equivalenceClassId": ceq,
                    "unitCost": _parse_cap_unit_cost(cap, ent),
                    "trustScore": trust,
                    "leadTimeDays": float(clt) if _is_finite_number(clt) else None,
                    "tags": ctags,
                    "isBench": is_unused,
                    "isUnused": is_unused,
                    "corridor": corridor,
                    "stage": stage,
                })
            else:
                bud = _first_finite_float(cap, ("budgetSignal", "budget_signal", "maxUnitBudgetUsd"), positive_only=True, default=0.0)
                if bud <= 0.0:
                    bud = _first_finite_float(ent, ("budgetSignal", "budget_signal", "minUnitPrice"), positive_only=True, default=0.0)
                demand_pool.append({
                    "unitType": "entity",
                    "unitKey": f"entity:{eid}",
                    "unitId": eid,
                    "entityId": eid,
                    "name": ename,
                    "role": role,
                    "needId": cap["_cid"],
                    "needName": cname,
                    "specs": str(cap.get("specs") or ""),
                    "painQuote": str(cap.get("painQuote") or cap.get("pain_quote") or ent.get("painQuote") or ""),
                    "currentWorkaround": str(cap.get("currentWorkaround") or cap.get("current_workaround") or ""),
                    "notes": str(cap.get("notes") or ent.get("productOrReq") or ""),
                    "category": ccat,
                    "domain": cdom,
                    "equivalenceClassId": ceq,
                    "budgetSignal": bud,
                    "trustScore": trust,
                    "tags": ctags,
                    "corridor": corridor,
                    "stage": "distribution",
                })

        if (not ent_has_explicit_needs) and (role in _DEMAND_ENTITY_ROLES or rg == "demand"):
            req_text = str(ent.get("productOrReq") or ent.get("painQuote") or "").strip()
            if req_text:
                bud = _first_finite_float(ent, ("budgetSignal", "budget_signal", "minUnitPrice"), positive_only=True, default=0.0)
                demand_pool.append({
                    "unitType": "entity",
                    "unitKey": f"entity:{eid}",
                    "unitId": eid,
                    "entityId": eid,
                    "name": ename,
                    "role": role,
                    "needId": f"req-{eid}",
                    "needName": req_text,
                    "specs": "",
                    "painQuote": str(ent.get("painQuote") or ""),
                    "currentWorkaround": "",
                    "notes": str(ent.get("notes") or ""),
                    "category": "",
                    "domain": "",
                    "equivalenceClassId": "",
                    "budgetSignal": bud,
                    "trustScore": trust,
                    "tags": ent_tags,
                    "corridor": corridor,
                    "stage": "distribution",
                })

        if role in _FINANCE_CHANNEL_ROLES or rg in ("finance", "enabling"):
            ag_domains = sorted({
                infer_resource_domain(
                    canonicalize_resource_category(c.get("category"), default="service_capability"),
                    c.get("resourceDomain") or c.get("resource_domain") or "",
                )
                for c in merged_caps
                if c["_dir"] == "provides"
            })
            if role == "Financial Provider" and "financial" not in ag_domains:
                ag_domains.append("financial")
            ag_toks = set(_extract_circuit_node_tokens({
                "name": ename,
                "productOrReq": ent.get("productOrReq"),
                "notes": ent.get("notes"),
                "corridor": corridor,
                "tags": ent_tags,
                "text": " ".join(str(c.get("name") or "") for c in merged_caps),
            }))
            agency_pool.append({
                "unitType": "entity",
                "unitKey": f"entity:{eid}",
                "unitId": eid,
                "entityId": eid,
                "name": ename,
                "role": role,
                "roleGroup": rg,
                "stage": "finance" if (role == "Financial Provider" or rg == "finance") else "distribution",
                "trustScore": trust,
                "corridor": corridor,
                "domains": ag_domains,
                "tokens": ag_toks,
            })

    # Pool 2: Standalone Bench Assets
    bench_pool: list[dict[str, Any]] = []
    sorted_ress = sorted(
        (r for r in raw_ress if isinstance(r, dict) and r.get("id")),
        key=lambda r: str(r["id"]),
    )
    for res in sorted_ress:
        rid = str(res["id"]).strip()
        rname = str(res.get("name") or rid).strip()
        cat = canonicalize_resource_category(res.get("category"), default="component")
        rdom = infer_resource_domain(cat, res.get("resourceDomain") or res.get("resource_domain") or "")
        nkey = str(res.get("normalizedKey") or res.get("normalized_key") or "").strip() or normalize_resource_key(rname, cat)
        rtags = [str(t).strip() for t in _as_list(res.get("tags")) if str(t).strip()]
        prov_tag = next((t for t in rtags if t.lower().startswith("salvaged_from:")), "")
        is_standalone = bool(res.get("isStandalone") or res.get("is_standalone"))
        is_bench_tier = str(res.get("reuseTier") or "").strip().lower() == "bench"
        dep_cnt = int(res.get("dependentCount") or 0)
        is_unused_res = (rid not in active_assigned_resources) and (nkey not in active_resource_keys) and (dep_cnt == 0)
        if include_bench_only and not is_unused_res:
            continue
        if not (is_standalone or is_bench_tier or bool(prov_tag) or is_unused_res):
            continue
        rmeta = _as_dict(res.get("metadata"))
        uc = max(0.0, _first_finite_float(res, ("unitCost", "unit_cost"), positive_only=False, default=0.0))
        stage = "finance" if rdom == "financial" else ("prototype" if cat in ("equipment", "facility") else "sourcing")
        bench_pool.append({
            "poolType": "bench",
            "unitType": "resource",
            "unitKey": f"resource:{rid}",
            "unitId": rid,
            "entityId": "",
            "name": rname,
            "category": cat,
            "resourceDomain": rdom,
            "domain": rdom,
            "equivalenceClassId": str(res.get("equivalenceClassId") or res.get("equivalence_class_id") or "").strip(),
            "spec": str(res.get("spec") or ""),
            "notes": str(res.get("notes") or ""),
            "unitCost": uc,
            "dependentCount": dep_cnt,
            "isOwned": bool(rmeta.get("owned")),
            "metadata": rmeta,
            "provenanceTag": prov_tag,
            "tags": rtags,
            "isBench": True,
            "isStandalone": is_standalone or is_bench_tier or is_unused_res,
            "trustScore": 80.0 if (is_standalone or prov_tag or rmeta.get("owned")) else 65.0,
            "stage": stage,
        })

    # Pool 3: Internal Sub-Idea Output Capabilities
    sub_idea_pool: list[dict[str, Any]] = []
    for cid in sorted(non_killed_ids):
        c = cand_by_id[cid]
        out_cap = str(c.get("outputCapability") or c.get("output_capability") or "").strip()
        if not out_cap:
            continue
        out_dom = str(c.get("outputDomain") or c.get("output_domain") or "").strip().lower()
        raw_ouc = c.get("outputUnitCost") if "outputUnitCost" in c else c.get("output_unit_cost")
        out_cost = max(0.0, float(raw_ouc)) if _is_finite_number(raw_ouc) else 0.0
        opp_st = _cand_opp_status(c)
        c_tags = [str(t).strip() for t in _as_list(c.get("tags")) if str(t).strip()]
        sub_idea_pool.append({
            "poolType": "sub_idea",
            "unitType": "idea",
            "unitKey": f"idea:{cid}",
            "unitId": cid,
            "entityId": "",
            "name": str(c.get("name") or cid).strip(),
            "outputCapability": out_cap,
            "outputDomain": out_dom,
            "domain": out_dom,
            "outputUnitCost": out_cost,
            "unitCost": out_cost,
            "category": "software_api" if out_dom == "digital" else "service_capability",
            "whatItIs": str(c.get("whatItIs") or ""),
            "tags": c_tags,
            "isBench": True,
            "trustScore": 75.0 if opp_st in ("validating", "active") else 70.0,
            "stage": "build",
        })

    all_supply_items = [*provider_pool, *bench_pool, *sub_idea_pool]
    if not all_supply_items or not demand_pool:
        return []

    # Score all supply x demand pairs and keep best capability/need match per canonical (supplyUnitKey, buyerUnitKey)
    best_by_pair: dict[tuple[str, str], dict[str, Any]] = {}
    matches_by_demand: dict[str, list[dict[str, Any]]] = {}

    for sup in all_supply_items:
        for dem in demand_pool:
            if sup["unitKey"] == dem["unitKey"]:
                continue
            if (sup["unitKey"], dem["unitKey"]) in active_unit_pairs_by_pair:
                continue
            if domain_filter:
                s_d = str(sup.get("domain") or "").lower()
                d_d = str(dem.get("domain") or "").lower()
                if s_d != domain_filter and d_d != domain_filter:
                    continue
            if category_filter:
                s_c = str(sup.get("category") or "").lower()
                d_c = str(dem.get("category") or "").lower()
                if s_c != category_filter and d_c != category_filter:
                    continue

            sc = score_reverse_circuit_match(sup, dem, ctx, m)
            if sc["compatibilityScore"] < min_score:
                continue
            if len(sc["matchedTokens"]) < 1 and sc["domainCategoryFit"] < 15.0:
                continue

            entry = {"supply": sup, "demand": dem, "score": sc}
            matches_by_demand.setdefault(dem["unitKey"], []).append(entry)

            pair_key = (sup["unitKey"], dem["unitKey"])
            prev = best_by_pair.get(pair_key)
            if prev is None or sc["compatibilityScore"] > prev["score"]["compatibilityScore"]:
                best_by_pair[pair_key] = entry

    for dem_key in matches_by_demand:
        matches_by_demand[dem_key].sort(
            key=lambda x: (-float(x["score"]["compatibilityScore"]), x["supply"]["unitKey"])
        )

    blueprints: list[dict[str, Any]] = []
    for (sup_key, buy_key), entry in sorted(best_by_pair.items()):
        sup = entry["supply"]
        dem = entry["demand"]
        sc = entry["score"]

        matched_providers: list[dict[str, Any]] = []
        matched_bench: list[dict[str, Any]] = []
        matched_subs: list[dict[str, Any]] = []

        if sup["poolType"] == "provider":
            matched_providers.append(sup)
        elif sup["poolType"] == "bench":
            matched_bench.append(sup)
        elif sup["poolType"] == "sub_idea":
            matched_subs.append(sup)

        # Attach top compatible companion from sibling supply pools sharing tokens with supply or demand
        sup_toks = set(_extract_circuit_node_tokens(sup))
        dem_toks = set(_extract_circuit_node_tokens(dem))
        core_toks = sup_toks | dem_toks
        for cand_entry in matches_by_demand.get(buy_key, []):
            comp = cand_entry["supply"]
            if comp["unitKey"] == sup_key:
                continue
            if (comp["unitKey"], sup_key) in active_unit_pairs_by_pair:
                continue
            comp_toks = set(_extract_circuit_node_tokens(comp))
            if not (comp_toks & sup_toks) and not (comp_toks & dem_toks):
                continue
            if comp["poolType"] == "provider" and not matched_providers:
                matched_providers.append(comp)
            elif comp["poolType"] == "bench" and not matched_bench:
                matched_bench.append(comp)
            elif comp["poolType"] == "sub_idea" and not matched_subs:
                matched_subs.append(comp)

        # Match Pool 5 finance / channel agency by domain/token/corridor alignment
        matched_channels: list[dict[str, Any]] = []
        used_ent_ids = {dem["entityId"]} | {p["entityId"] for p in matched_providers if p.get("entityId")}
        sup_dom = str(sup.get("domain") or "").lower()
        dem_dom = str(dem.get("domain") or "").lower()
        sup_corr = str(sup.get("corridor") or "").lower()
        dem_corr = str(dem.get("corridor") or "").lower()
        best_ag: dict[str, Any] | None = None
        best_ag_rank = (-1, 0.0, "")
        for ag in agency_pool:
            if ag["entityId"] in used_ent_ids:
                continue
            tok_hits = len(ag["tokens"] & core_toks)
            dom_hit = bool((sup_dom and sup_dom in ag["domains"]) or (dem_dom and dem_dom in ag["domains"]))
            corr_hit = bool(ag["corridor"] and ag["corridor"].lower() in (sup_corr, dem_corr))
            if not (tok_hits >= 1 or dom_hit or corr_hit):
                continue
            rank = (tok_hits + (2 if dom_hit else 0) + (2 if corr_hit else 0), float(ag["trustScore"]), ag["unitId"])
            if rank[0] > best_ag_rank[0] or (rank[0] == best_ag_rank[0] and rank[1] > best_ag_rank[1]):
                best_ag_rank = rank
                best_ag = ag
        if best_ag is not None:
            matched_channels.append(best_ag)

        # preWiredPct (0.0..100.0, 1 decimal)
        pre_wired = 0.0
        if matched_providers or matched_bench or matched_subs:
            pre_wired += 35.0
        pre_wired += 30.0  # matchedBuyerUnits always covers demand
        if matched_subs or matched_bench:
            pre_wired += 20.0
        if matched_channels:
            pre_wired += 15.0
        pre_wired_pct = round(min(100.0, pre_wired), 1)

        # trustScore (0..100, 1 decimal)
        trust_vals: list[float] = [
            *[float(p["trustScore"]) for p in matched_providers],
            *[float(b["trustScore"]) for b in matched_bench],
            *[float(s["trustScore"]) for s in matched_subs],
            *[float(ch["trustScore"]) for ch in matched_channels],
            float(dem["trustScore"]),
        ]
        trust_score = round(sum(trust_vals) / max(1, len(trust_vals)), 1)

        # estimatedCapexUsd
        est_capex = 0.0
        for b in matched_bench:
            if b.get("isOwned"):
                continue
            if b.get("category") in _CAPEX_RESOURCE_CATEGORIES:
                dep_c = int(b.get("dependentCount") or 0)
                est_capex += float(b["unitCost"]) / max(1, dep_c + 1) if dep_c > 0 else float(b["unitCost"])
        est_capex = round(est_capex, 2)

        # missingHops
        missing_hops: list[dict[str, str]] = []
        if not (matched_providers or matched_bench or matched_subs):
            missing_hops.append({"code": "NO_SUPPLY_NODE", "message": "No supply capability, bench asset, or sub-idea matched."})
        if not (matched_subs or matched_bench):
            missing_hops.append({"code": "NO_CORE_BUILD", "message": "No reusable bench tooling or internal sub-idea covers prototype/build."})
        if not matched_channels:
            missing_hops.append({"code": "NO_FINANCE_CHANNEL", "message": "No Financial Provider, Partner, or Distributor channel aligned."})

        # Format output records
        out_providers = [
            {
                "unitType": "entity",
                "unitId": p["unitId"],
                "name": p["name"],
                "role": p["role"],
                "capabilityId": p["capabilityId"],
                "capabilityName": p["capabilityName"],
                "stage": p["stage"],
                "unitCost": round(float(p["unitCost"]), 2),
                "trustScore": round(float(p["trustScore"]), 1),
            }
            for p in matched_providers
        ]
        out_buyers = [
            {
                "unitType": "entity",
                "unitId": dem["unitId"],
                "name": dem["name"],
                "role": dem["role"],
                "needId": dem["needId"],
                "needName": dem["needName"],
                "stage": "distribution",
                "budgetSignal": round(float(dem["budgetSignal"]), 2),
            }
        ]
        out_subs = [
            {
                "unitType": "idea",
                "unitId": s["unitId"],
                "name": s["name"],
                "outputCapability": s["outputCapability"],
                "outputDomain": s["outputDomain"],
                "outputUnitCost": round(float(s["outputUnitCost"]), 2),
                "stage": "build",
            }
            for s in matched_subs
        ]
        out_bench = [
            {
                "unitType": "resource",
                "unitId": b["unitId"],
                "name": b["name"],
                "category": b["category"],
                "resourceDomain": b["resourceDomain"],
                "unitCost": round(float(b["unitCost"]), 2),
                "provenanceTag": b["provenanceTag"],
                "stage": b["stage"],
            }
            for b in matched_bench
        ]
        out_channels = [
            {
                "unitType": "entity",
                "unitId": ch["unitId"],
                "name": ch["name"],
                "role": ch["role"],
                "stage": ch["stage"],
                "trustScore": round(float(ch["trustScore"]), 1),
            }
            for ch in matched_channels
        ]

        # Canonical nodeKeys & proposedFlows (strictly VALID_IDEA_STAGES & VALID_FLOW_TYPES)
        node_keys: list[str] = []
        seen_nk: set[str] = set()
        for grp_list in (out_providers, out_bench, out_subs, out_channels, out_buyers):
            for item in grp_list:
                nk = f"{item['unitType']}:{item['unitId']}"
                if nk not in seen_nk:
                    seen_nk.add(nk)
                    node_keys.append(nk)

        proposed_flows: list[dict[str, Any]] = []
        for p in matched_providers:
            ft = "capital" if p["stage"] == "finance" else ("data" if p["domain"] == "digital" else ("agency" if p["roleGroup"] in ("supply_chain", "enabling") else "material"))
            proposed_flows.append({
                "fromNodeType": "entity",
                "fromNodeId": p["unitId"],
                "toNodeType": "idea",
                "toNodeId": "__self__",
                "flowType": ft,
                "stage": p["stage"],
                "label": p["capabilityName"][:80],
                "unitValueUsd": round(float(p["unitCost"]), 2),
                "latencyDays": round(float(p["leadTimeDays"]), 1) if p.get("leadTimeDays") is not None else 7,
            })
        for b in matched_bench:
            ft = "capital" if b["stage"] == "finance" else ("data" if b["resourceDomain"] == "digital" else "material")
            proposed_flows.append({
                "fromNodeType": "resource",
                "fromNodeId": b["unitId"],
                "toNodeType": "idea",
                "toNodeId": "__self__",
                "flowType": ft,
                "stage": b["stage"],
                "label": b["name"][:80],
                "unitValueUsd": 0.0 if b["category"] in _CAPEX_RESOURCE_CATEGORIES else round(float(b["unitCost"]), 2),
                "latencyDays": 0,
            })
        for s in matched_subs:
            ft = "data" if s["outputDomain"] == "digital" else "material"
            proposed_flows.append({
                "fromNodeType": "idea",
                "fromNodeId": s["unitId"],
                "toNodeType": "idea",
                "toNodeId": "__self__",
                "flowType": ft,
                "stage": "build",
                "label": s["outputCapability"][:80],
                "unitValueUsd": round(float(s["outputUnitCost"]), 2),
                "latencyDays": 3,
            })
        for ch in matched_channels:
            ft = "capital" if ch["stage"] == "finance" else "agency"
            proposed_flows.append({
                "fromNodeType": "entity",
                "fromNodeId": ch["unitId"],
                "toNodeType": "idea",
                "toNodeId": "__self__",
                "flowType": ft,
                "stage": ch["stage"],
                "label": f"{ch['role']} channel",
                "unitValueUsd": 0.0,
                "latencyDays": 2,
            })
        proposed_flows.append({
            "fromNodeType": "entity",
            "fromNodeId": dem["unitId"],
            "toNodeType": "idea",
            "toNodeId": "__self__",
            "flowType": "revenue",
            "stage": "distribution",
            "label": dem["needName"][:80],
            "unitValueUsd": round(float(dem["budgetSignal"]), 2),
            "latencyDays": 1,
        })

        var_cost = (
            sum(float(p["unitCost"]) for p in matched_providers)
            + sum(float(b["unitCost"]) for b in matched_bench if b["category"] not in _CAPEX_RESOURCE_CATEGORIES)
            + sum(float(s["outputUnitCost"]) for s in matched_subs)
        )
        est_price = float(dem["budgetSignal"]) if float(dem["budgetSignal"]) > 0 else max(var_cost * 2.0, 100.0)
        est_gm = round(((est_price - var_cost) / est_price) * 100.0, 1) if est_price > 0 else 0.0
        est_monthly_rev = round(est_price * 5.0, 2)

        sup_label = (
            sup.get("capabilityName")
            or sup.get("outputCapability")
            or sup.get("name")
            or sup["unitId"]
        )
        dem_label = dem.get("needName") or dem.get("name") or dem["unitId"]
        proposed_title = f"{sup_label} for {dem_label}"[:120]
        bp_id = "bp-" + hashlib.sha1(f"{sup_key}->{buy_key}".encode()).hexdigest()[:12]

        tok_preview = ", ".join(sc["matchedTokens"][:5]) if sc["matchedTokens"] else "domain/category fit"
        hop_codes = ", ".join(h["code"] for h in missing_hops) if missing_hops else "none"
        rationale = (
            f"Matched [{tok_preview}] linking {sup_label} ({sup_key}) to {dem['name']} need '{dem_label}' "
            f"({_clean_num(sc['compatibilityScore'])}% fit, {_clean_num(pre_wired_pct)}% pre-wired; missing hops: {hop_codes})."
        )

        blueprints.append({
            "blueprintId": bp_id,
            "proposedTitle": proposed_title,
            "preWiredPct": pre_wired_pct,
            "trustScore": trust_score,
            "estimatedCapexUsd": est_capex,
            "matchedProviderUnits": out_providers,
            "matchedBuyerUnits": out_buyers,
            "matchedSubIdeas": out_subs,
            "matchedBenchAssets": out_bench,
            "matchedChannelUnits": out_channels,
            "missingHops": missing_hops,
            "rationale": rationale,
            "compatibilityScore": sc["compatibilityScore"],
            "scoreBreakdown": sc,
            "nodeKeys": node_keys,
            "proposedFlows": proposed_flows,
            "projectedEconomics": {
                "estimatedUnitPrice": round(est_price, 2),
                "estimatedUnitCost": round(var_cost, 2),
                "estimatedGrossMarginPct": est_gm,
                "estimatedMonthlyRevenueUsd": est_monthly_rev,
            },
        })

    blueprints.sort(
        key=lambda bp: (
            -float(bp["preWiredPct"]),
            -float(bp["compatibilityScore"]),
            -float(bp["trustScore"]),
            str(bp["blueprintId"]),
        )
    )
    return blueprints[:limit]


def _norm_cadence_str(val: Any) -> str:
    s = str(val or "one_time").strip().lower().replace("-", "_").replace(" ", "_")
    return s if s in _VALID_BILLING_CADENCES else "one_time"


def _clamp_terms_days(val: Any, default: int = 0) -> int:
    if not _is_finite_number(val):
        return default
    return max(0, min(365, round(float(val))))


def _clamp_deposit_pct(val: Any, default: float = 0.0) -> float:
    if not _is_finite_number(val):
        return default
    return max(0.0, min(100.0, float(val)))


def simulate_cash_conversion_cycle(
    idea_obj: dict[str, Any] | str,
    circuit_context: dict[str, Any] | None = None,
    overrides: dict[str, Any] | None = None,
    meta: dict[str, Any] | None = None,
    *,
    _is_baseline_call: bool = False,
) -> dict[str, Any]:
    """
    Deterministic 90-day Cash-Conversion Cycle (CCC) & Working-Capital Buffer Simulator.
    Mirrored 1:1 with Engine.simulateCashConversionCycle() at maxDiff: 0 parity.
    """
    ctx = circuit_context if isinstance(circuit_context, dict) else {}
    ovr = overrides if isinstance(overrides, dict) else {}
    m = meta or (ctx.get("meta") if isinstance(ctx.get("meta"), dict) else None) or load_meta_bundle()

    raw_cands = _as_list(ctx.get("candidates") or ctx.get("opportunities") or ctx.get("ideas"))
    cand_by_id = {str(c["id"]): c for c in raw_cands if isinstance(c, dict) and c.get("id")}
    if isinstance(idea_obj, str):
        idea = cand_by_id.get(idea_obj) or {"id": idea_obj, "econ": {}}
    elif isinstance(idea_obj, dict):
        idea = idea_obj
    else:
        idea = {"id": "", "econ": {}}

    iid = str(idea.get("id") or "").strip()
    econ = _as_dict(idea.get("econ"))

    raw_sg = ctx.get("selfGraph") if isinstance(ctx.get("selfGraph"), dict) else ctx.get("self_graph")
    sg = raw_sg if isinstance(raw_sg, dict) else get_default_self_graph(m)

    raw_eval = ctx.get("circuitEvaluation")
    ev = raw_eval if isinstance(raw_eval, dict) else evaluate_idea_circuit(idea, ctx)

    unit_price = max(0.0, _num(econ.get("sellPrice"), 0.0))
    unit_cost = max(0.0, _num(ev.get("circuitVariableCost"), 0.0))
    capex = max(0.0, _num(ev.get("circuitCapex"), _num(econ.get("capex"), 0.0)))

    raw_units_ovr = ovr.get("monthlyUnitsOverride")
    if _is_finite_number(raw_units_ovr):
        units_per_month = max(0.0, float(raw_units_ovr))
    else:
        units_per_month = max(0.0, _num(econ.get("targetMonthlyUnits"), 0.0))

    raw_cap_ceil = sg.get("capitalCeiling") if sg.get("capitalCeiling") is not None else (
        sg.get("capital_ceiling") if sg.get("capital_ceiling") is not None else idea.get("capitalCeiling")
    )
    capital_ceiling = max(0.0, _num(raw_cap_ceil, 0.0))

    monthly_revenue = round(unit_price * units_per_month, 2)
    monthly_var_cost = round(unit_cost * units_per_month, 2)

    raw_ents = _as_list(ctx.get("entities"))
    entities_by_id = {str(e["id"]): e for e in raw_ents if isinstance(e, dict) and e.get("id")}
    raw_ress = _as_list(ctx.get("resources"))
    resources_by_id = {str(r["id"]): r for r in raw_ress if isinstance(r, dict) and r.get("id")}
    raw_eqs = _as_list(ctx.get("equivalenceClasses") or ctx.get("equivalence_classes"))
    eq_members_by_id = {
        str(ec["id"]): _normalize_eq_members(ec)
        for ec in raw_eqs
        if isinstance(ec, dict) and ec.get("id")
    }

    raw_flows = _as_list(ctx.get("circuitFlows") or ctx.get("circuit_flows"))
    raw_sas = _as_list(ctx.get("stageAssignments") or ctx.get("stage_assignments"))

    idea_flows = [
        cf for cf in raw_flows
        if isinstance(cf, dict) and (not iid or str(cf.get("ideaId") or cf.get("idea_id") or "").strip() == iid)
    ]
    idea_sas = [
        sa for sa in raw_sas
        if isinstance(sa, dict)
        and (not iid or str(sa.get("ideaId") or sa.get("idea_id") or "").strip() == iid)
        and str(sa.get("status") or "planned").strip().lower() not in ("salvaged", "replaced")
    ]

    def _is_demand_entity(eid: str, role_hint: str = "") -> bool:
        ent = entities_by_id.get(eid)
        if ent is not None:
            r = str(ent.get("role") or "").strip()
            return r in _DEMAND_ENTITY_ROLES or classify_entity_role_group(r, meta=m) == "demand"
        return role_hint.strip().lower() in ("buyer", "customer", "client", "integrator")

    # 1. Outbound / Customer Receivable (DSO)
    outbound_items: list[dict[str, Any]] = []
    for cf in idea_flows:
        ft = str(cf.get("flowType") or cf.get("flow_type") or "material").strip().lower()
        st = normalize_idea_stage(cf.get("stage"), meta=m, default="build")
        fnt = str(cf.get("fromNodeType") or cf.get("from_node_type") or "").strip().lower()
        fni = str(cf.get("fromNodeId") or cf.get("from_node_id") or "").strip()
        tnt = str(cf.get("toNodeType") or cf.get("to_node_type") or "").strip().lower()
        tni = str(cf.get("toNodeId") or cf.get("to_node_id") or "").strip()
        is_outbound = (
            ft == "revenue"
            or (st in ("distribution", "pilot") and ft not in ("material", "agency", "data", "capital"))
            or (st in ("distribution", "pilot") and ((tnt == "entity" and _is_demand_entity(tni)) or (fnt == "entity" and _is_demand_entity(fni))))
        )
        if not is_outbound:
            continue
        w = max(1.0, _fget(cf, "unitValueUsd", "unit_value_usd", 0.0))
        pt = _clamp_terms_days(cf.get("paymentTermsDays") if "paymentTermsDays" in cf else cf.get("payment_terms_days"))
        dep = _clamp_deposit_pct(cf.get("upfrontDepositPct") if "upfrontDepositPct" in cf else cf.get("upfront_deposit_pct"))
        cad = _norm_cadence_str(cf.get("billingCadence") if "billingCadence" in cf else cf.get("billing_cadence"))
        outbound_items.append({"weight": w, "terms": pt, "deposit": dep, "cadence": cad})

    for sa in idea_sas:
        st = normalize_idea_stage(sa.get("stage"), meta=m, default="build")
        if st not in _OUTBOUND_CCC_STAGES:
            continue
        atype = str(sa.get("assigneeType") or sa.get("assignee_type") or "entity").strip().lower()
        aid = str(sa.get("assigneeId") or sa.get("assignee_id") or "").strip()
        if atype != "entity" or not _is_demand_entity(aid, str(sa.get("roleInStage") or sa.get("role_in_stage") or "")):
            continue
        w = max(1.0, _fget(sa, "costEstimate", "cost_estimate", 0.0))
        pt = _clamp_terms_days(sa.get("paymentTermsDays") if "paymentTermsDays" in sa else sa.get("payment_terms_days"))
        dep = _clamp_deposit_pct(sa.get("upfrontDepositPct") if "upfrontDepositPct" in sa else sa.get("upfront_deposit_pct"))
        cad = _norm_cadence_str(sa.get("billingCadence") if "billingCadence" in sa else sa.get("billing_cadence"))
        outbound_items.append({"weight": w, "terms": pt, "deposit": dep, "cadence": cad})

    if outbound_items:
        w_sum = sum(it["weight"] for it in outbound_items)
        buyer_terms_days = round(sum(it["terms"] * it["weight"] for it in outbound_items) / w_sum)
        buyer_deposit_pct = round(sum(it["deposit"] * it["weight"] for it in outbound_items) / w_sum, 4)
        cad_weights: dict[str, float] = {"one_time": 0.0, "monthly": 0.0, "annual": 0.0}
        for it in outbound_items:
            cad_weights[it["cadence"]] += it["weight"]
        billing_cadence = max(
            _VALID_BILLING_CADENCES,
            key=lambda c: (cad_weights[c], _CADENCE_TIE_RANK[c]),
        )
    else:
        buyer_terms_days = 0
        buyer_deposit_pct = 0.0
        billing_cadence = "one_time"

    if _is_finite_number(ovr.get("buyerPaymentTermsDays")):
        buyer_terms_days = _clamp_terms_days(ovr["buyerPaymentTermsDays"])
    if _is_finite_number(ovr.get("buyerDepositPct")):
        buyer_deposit_pct = _clamp_deposit_pct(ovr["buyerDepositPct"])
    if ovr.get("billingCadenceOverride") is not None and str(ovr.get("billingCadenceOverride")).strip() != "":
        billing_cadence = _norm_cadence_str(ovr["billingCadenceOverride"])

    days_sales_outstanding = round(buyer_terms_days * (1.0 - buyer_deposit_pct / 100.0), 2)

    # 2. Inbound / Supplier Payable (DPO)
    inbound_items: list[dict[str, Any]] = []
    for cf in idea_flows:
        ft = str(cf.get("flowType") or cf.get("flow_type") or "material").strip().lower()
        if ft not in _SUPPLY_FLOW_TYPES:
            continue
        w = max(1.0, _fget(cf, "unitValueUsd", "unit_value_usd", 0.0))
        pt = _clamp_terms_days(cf.get("paymentTermsDays") if "paymentTermsDays" in cf else cf.get("payment_terms_days"))
        dep = _clamp_deposit_pct(cf.get("upfrontDepositPct") if "upfrontDepositPct" in cf else cf.get("upfront_deposit_pct"))
        inbound_items.append({"weight": w, "terms": pt, "deposit": dep})

    for sa in idea_sas:
        st = normalize_idea_stage(sa.get("stage"), meta=m, default="build")
        if st not in _INBOUND_CCC_STAGES:
            continue
        atype = str(sa.get("assigneeType") or sa.get("assignee_type") or "entity").strip().lower()
        aid = str(sa.get("assigneeId") or sa.get("assignee_id") or "").strip()
        if atype == "entity" and _is_demand_entity(aid, str(sa.get("roleInStage") or sa.get("role_in_stage") or "")):
            continue
        w = max(1.0, _fget(sa, "costEstimate", "cost_estimate", 0.0))
        pt = _clamp_terms_days(sa.get("paymentTermsDays") if "paymentTermsDays" in sa else sa.get("payment_terms_days"))
        dep = _clamp_deposit_pct(sa.get("upfrontDepositPct") if "upfrontDepositPct" in sa else sa.get("upfront_deposit_pct"))
        inbound_items.append({"weight": w, "terms": pt, "deposit": dep})

    if inbound_items:
        w_sum_in = sum(it["weight"] for it in inbound_items)
        supplier_terms_days = round(sum(it["terms"] * it["weight"] for it in inbound_items) / w_sum_in)
        supplier_deposit_pct = round(sum(it["deposit"] * it["weight"] for it in inbound_items) / w_sum_in, 4)
    else:
        supplier_terms_days = 0
        supplier_deposit_pct = 0.0

    has_supplier_terms_ovr = _is_finite_number(ovr.get("supplierTermsDays"))
    if has_supplier_terms_ovr:
        supplier_terms_days = _clamp_terms_days(ovr["supplierTermsDays"])
        supplier_deposit_pct = 0.0

    days_payable_outstanding = round(supplier_terms_days * (1.0 - supplier_deposit_pct / 100.0), 2)

    # 3. Inventory & Build (DIO) across ("sourcing", "prototype", "build", "fulfillment")
    stage_lats: dict[str, list[float]] = {}
    for cf in idea_flows:
        st = normalize_idea_stage(cf.get("stage"), meta=m, default="build")
        if st not in _DIO_CCC_STAGES:
            continue
        lat = max(0.0, _fget(cf, "latencyDays", "latency_days", 0.0))
        stage_lats.setdefault(st, []).append(lat)

    for sa in idea_sas:
        st = normalize_idea_stage(sa.get("stage"), meta=m, default="build")
        if st not in _DIO_CCC_STAGES:
            continue
        atype = str(sa.get("assigneeType") or sa.get("assignee_type") or "entity").strip().lower()
        aid = str(sa.get("assigneeId") or sa.get("assignee_id") or "").strip()
        if atype == "entity":
            ent = entities_by_id.get(aid)
            if ent is not None:
                raw_lt = ent.get("leadTimeDays") if ent.get("leadTimeDays") is not None else ent.get("lead_time_days")
                stage_lats.setdefault(st, []).append(max(0.0, float(raw_lt or 0)))
        elif atype == "equivalence_class":
            mem_lats: list[float] = []
            for mem in eq_members_by_id.get(aid, []):
                if mem["memberType"] == "entity":
                    me = entities_by_id.get(mem["memberId"])
                    if me is not None:
                        raw_lt = me.get("leadTimeDays") if me.get("leadTimeDays") is not None else me.get("lead_time_days")
                        mem_lats.append(max(0.0, float(raw_lt or 0)))
            if mem_lats:
                stage_lats.setdefault(st, []).append(max(mem_lats))

    dio_total = 0.0
    for st in _DIO_CCC_STAGES:
        lats = stage_lats.get(st)
        if lats:
            dio_total += max(lats)
    days_inventory_and_build = round(dio_total, 2)

    cash_conversion_cycle_days = round(
        days_inventory_and_build + days_sales_outstanding - days_payable_outstanding, 2
    )

    # 4. Credit Line Extraction (zero magic default APR)
    fin_credit_sum = 0.0
    fin_apr_vals: list[float] = []
    seen_fin_nodes: set[str] = set()

    def _inspect_fin_node(ntype: str, nid: str) -> None:
        nonlocal fin_credit_sum
        nk = f"{ntype}:{nid}"
        if not nid or nk in seen_fin_nodes:
            return
        seen_fin_nodes.add(nk)
        if ntype == "resource":
            res = resources_by_id.get(nid)
            if res is None:
                return
            cat = canonicalize_resource_category(res.get("category"), default="component")
            rdom = infer_resource_domain(cat, res.get("resourceDomain") or res.get("resource_domain") or "")
            if cat == "capital_facility" or rdom == "financial":
                rmeta = _as_dict(res.get("metadata"))
                cl = _first_finite_float(rmeta, ("creditLimitUsd", "credit_limit_usd"), positive_only=True, default=0.0)
                fin_credit_sum += cl
                apr = _first_finite_float(rmeta, ("aprPct", "apr_pct"), positive_only=False, default=-1.0)
                if apr >= 0.0:
                    fin_apr_vals.append(apr)
        elif ntype == "entity":
            ent = entities_by_id.get(nid)
            if ent is None:
                return
            rg = classify_entity_role_group(ent.get("role"), meta=m)
            if rg == "finance" or str(ent.get("role") or "") == "Financial Provider":
                emeta = _as_dict(ent.get("metadata"))
                cl = _first_finite_float(emeta, ("creditLimitUsd", "credit_limit_usd"), positive_only=True, default=0.0)
                fin_credit_sum += cl
                apr = _first_finite_float(emeta, ("aprPct", "apr_pct"), positive_only=False, default=-1.0)
                if apr >= 0.0:
                    fin_apr_vals.append(apr)

    for sa in idea_sas:
        _inspect_fin_node(
            str(sa.get("assigneeType") or sa.get("assignee_type") or "").strip().lower(),
            str(sa.get("assigneeId") or sa.get("assignee_id") or "").strip(),
        )
    for cf in idea_flows:
        _inspect_fin_node(
            str(cf.get("fromNodeType") or cf.get("from_node_type") or "").strip().lower(),
            str(cf.get("fromNodeId") or cf.get("from_node_id") or "").strip(),
        )
        _inspect_fin_node(
            str(cf.get("toNodeType") or cf.get("to_node_type") or "").strip().lower(),
            str(cf.get("toNodeId") or cf.get("to_node_id") or "").strip(),
        )
    for lk in _as_list(idea.get("linkedEntities")):
        if isinstance(lk, dict) and lk.get("entityId"):
            _inspect_fin_node("entity", str(lk["entityId"]).strip())

    if _is_finite_number(ovr.get("creditLineUsd")):
        credit_line_usd = max(0.0, float(ovr["creditLineUsd"]))
    else:
        credit_line_usd = round(fin_credit_sum, 2)

    if _is_finite_number(ovr.get("creditAprPct")):
        credit_apr_pct = max(0.0, float(ovr["creditAprPct"]))
    elif fin_apr_vals:
        credit_apr_pct = round(sum(fin_apr_vals) / len(fin_apr_vals), 4)
    else:
        credit_apr_pct = 0.0

    # 5. Day 0..90 Cash Curve & Staggered Payments
    inflow = [0.0] * 91
    outflow = [0.0] * 91

    # CapEx outflow
    if capex > 0.0:
        cap_items: list[dict[str, Any]] = []
        for cf in idea_flows:
            if str(cf.get("flowType") or cf.get("flow_type") or "").strip().lower() == "capital":
                w = max(1.0, _fget(cf, "unitValueUsd", "unit_value_usd", 0.0))
                pt = _clamp_terms_days(cf.get("paymentTermsDays") if "paymentTermsDays" in cf else cf.get("payment_terms_days"))
                dep = _clamp_deposit_pct(cf.get("upfrontDepositPct") if "upfrontDepositPct" in cf else cf.get("upfront_deposit_pct"))
                cap_items.append({"weight": w, "terms": pt, "deposit": dep})
        for sa in idea_sas:
            st = normalize_idea_stage(sa.get("stage"), meta=m, default="build")
            if st in ("prototype", "finance"):
                pt = _clamp_terms_days(sa.get("paymentTermsDays") if "paymentTermsDays" in sa else sa.get("payment_terms_days"))
                dep = _clamp_deposit_pct(sa.get("upfrontDepositPct") if "upfrontDepositPct" in sa else sa.get("upfront_deposit_pct"))
                if pt > 0 or dep > 0:
                    w = max(1.0, _fget(sa, "costEstimate", "cost_estimate", 0.0))
                    cap_items.append({"weight": w, "terms": pt, "deposit": dep})
        if cap_items:
            wc_sum = sum(it["weight"] for it in cap_items)
            c_terms = round(sum(it["terms"] * it["weight"] for it in cap_items) / wc_sum)
            c_dep = round(sum(it["deposit"] * it["weight"] for it in cap_items) / wc_sum, 4)
            cap_dep_amt = round(capex * (c_dep / 100.0), 2)
            cap_bal_amt = round(capex - cap_dep_amt, 2)
            outflow[0] += cap_dep_amt
            if 0 <= c_terms <= 90:
                outflow[c_terms] += cap_bal_amt
        else:
            outflow[0] += round(capex, 2)

    # Multi-stage staggered supplier COGS cohorts (Day 0, 30, 60)
    if monthly_var_cost > 0.0:
        distinct_in_terms = {it["terms"] for it in inbound_items}
        if len(inbound_items) >= 2 and len(distinct_in_terms) >= 2 and not has_supplier_terms_ovr:
            total_in_w = sum(it["weight"] for it in inbound_items)
            for c_day in (0, 30, 60):
                allocated = 0.0
                for idx_in, it in enumerate(inbound_items):
                    if idx_in == len(inbound_items) - 1:
                        share = round(monthly_var_cost - allocated, 2)
                    else:
                        share = round(monthly_var_cost * (it["weight"] / total_in_w), 2)
                        allocated = round(allocated + share, 2)
                    s_dep = round(share * (it["deposit"] / 100.0), 2)
                    s_bal = round(share - s_dep, 2)
                    outflow[c_day] += s_dep
                    s_day = c_day + round(it["terms"])
                    if 0 <= s_day <= 90:
                        outflow[s_day] += s_bal
        else:
            for c_day in (0, 30, 60):
                sup_dep = round(monthly_var_cost * (supplier_deposit_pct / 100.0), 2)
                sup_bal = round(monthly_var_cost - sup_dep, 2)
                outflow[c_day] += sup_dep
                s_day = c_day + round(supplier_terms_days)
                if 0 <= s_day <= 90:
                    outflow[s_day] += sup_bal

    # Customer revenue cohorts
    if monthly_revenue > 0.0:
        if billing_cadence == "annual":
            annual_rev = round(monthly_revenue * 12.0, 2)
            cust_dep = round(annual_rev * (buyer_deposit_pct / 100.0), 2)
            cust_bal = round(annual_rev - cust_dep, 2)
            inflow[0] += cust_dep
            recv_day = round(days_inventory_and_build) + round(buyer_terms_days)
            if 0 <= recv_day <= 90:
                inflow[recv_day] += cust_bal
        else:
            for c_day in (0, 30, 60):
                cust_dep = round(monthly_revenue * (buyer_deposit_pct / 100.0), 2)
                cust_bal = round(monthly_revenue - cust_dep, 2)
                inflow[c_day] += cust_dep
                recv_day = c_day + round(days_inventory_and_build) + round(buyer_terms_days)
                if 0 <= recv_day <= 90:
                    inflow[recv_day] += cust_bal

    raw_cumulative = 0.0
    total_interest = 0.0
    peak_draw = 0.0
    peak_draw_day = 0
    first_revenue_receipt_day: int | None = None
    daily_cash_curve: list[dict[str, Any]] = []

    for d in range(91):
        day_in = round(inflow[d], 2)
        day_out = round(outflow[d], 2)
        if day_in > 0.0 and first_revenue_receipt_day is None:
            first_revenue_receipt_day = d
        raw_cumulative = round(raw_cumulative + day_in - day_out, 2)
        credit_drawn = round(min(credit_line_usd, max(0.0, -(raw_cumulative - total_interest))), 2) if credit_line_usd > 0.0 else 0.0
        daily_interest = round(credit_drawn * (credit_apr_pct / 100.0 / 365.0), 4) if (credit_drawn > 0.0 and credit_apr_pct > 0.0) else 0.0
        total_interest = round(total_interest + daily_interest, 4)
        cum_cash = round(raw_cumulative - total_interest, 2)
        draw_now = max(0.0, round(-cum_cash, 2))
        if draw_now > peak_draw:
            peak_draw = draw_now
            peak_draw_day = d
        daily_cash_curve.append({
            "day": d,
            "inflowUsd": day_in,
            "outflowUsd": day_out,
            "netDailyUsd": round(day_in - day_out, 2),
            "cumulativeCashUsd": cum_cash,
            "creditDrawnUsd": credit_drawn,
            "creditInterestUsd": round(total_interest, 2),
        })

    ending_cash_day_90 = float(daily_cash_curve[90]["cumulativeCashUsd"])
    is_negative_wc = bool(monthly_revenue > 0.0 and cash_conversion_cycle_days < 0.0)
    passes_capital_ceiling = bool(peak_draw <= round(capital_ceiling + credit_line_usd, 2))
    cash_stalled = bool(
        (monthly_revenue > 0.0 and first_revenue_receipt_day is None)
        or (not passes_capital_ceiling)
        or (ending_cash_day_90 < 0.0 and days_sales_outstanding >= 90.0)
    )
    total_credit_interest_usd = round(total_interest, 2)

    has_any_override = any(
        ovr.get(k) is not None and str(ovr.get(k)).strip() != ""
        for k in (
            "buyerDepositPct",
            "buyerPaymentTermsDays",
            "supplierTermsDays",
            "creditLineUsd",
            "creditAprPct",
            "billingCadenceOverride",
            "monthlyUnitsOverride",
        )
    )
    if has_any_override and not _is_baseline_call:
        base_sim = simulate_cash_conversion_cycle(
            idea,
            ctx,
            overrides=None,
            meta=m,
            _is_baseline_call=True,
        )
        buffer_delta = {
            "baselinePeakDrawUsd": base_sim["peakWorkingCapitalDrawUsd"],
            "simulatedPeakDrawUsd": peak_draw,
            "peakDrawSavedUsd": round(base_sim["peakWorkingCapitalDrawUsd"] - peak_draw, 2),
            "baselineEndingCashUsd": base_sim["endingCashDay90Usd"],
            "simulatedEndingCashUsd": ending_cash_day_90,
            "endingCashGainUsd": round(ending_cash_day_90 - base_sim["endingCashDay90Usd"], 2),
            "capitalBufferMarginUsd": round((capital_ceiling + credit_line_usd) - peak_draw, 2),
        }
    else:
        buffer_delta = {
            "baselinePeakDrawUsd": peak_draw,
            "simulatedPeakDrawUsd": peak_draw,
            "peakDrawSavedUsd": 0.0,
            "baselineEndingCashUsd": ending_cash_day_90,
            "simulatedEndingCashUsd": ending_cash_day_90,
            "endingCashGainUsd": 0.0,
            "capitalBufferMarginUsd": round((capital_ceiling + credit_line_usd) - peak_draw, 2),
        }

    return {
        "ideaId": iid,
        "daysInventoryAndBuild": days_inventory_and_build,
        "daysPayableOutstanding": days_payable_outstanding,
        "daysSalesOutstanding": days_sales_outstanding,
        "cashConversionCycleDays": cash_conversion_cycle_days,
        "peakWorkingCapitalDrawUsd": peak_draw,
        "peakDrawDay": peak_draw_day,
        "endingCashDay90Usd": ending_cash_day_90,
        "isNegativeWorkingCapital": is_negative_wc,
        "passesCapitalCeiling": passes_capital_ceiling,
        "cashStalled": cash_stalled,
        "totalCreditInterestUsd": total_credit_interest_usd,
        "dailyCashCurve": daily_cash_curve,
        "bufferDelta": buffer_delta,
        "effectiveTerms": {
            "buyerDepositPct": round(buyer_deposit_pct, 2),
            "buyerPaymentTermsDays": buyer_terms_days,
            "supplierDepositPct": round(supplier_deposit_pct, 2),
            "supplierTermsDays": supplier_terms_days,
            "billingCadence": billing_cadence,
            "creditLineUsd": round(credit_line_usd, 2),
            "creditAprPct": round(credit_apr_pct, 2),
            "unitsPerMonth": round(units_per_month, 2),
            "unitPrice": round(unit_price, 2),
            "unitCost": round(unit_cost, 2),
            "capex": round(capex, 2),
            "capitalCeiling": round(capital_ceiling, 2),
        },
    }
