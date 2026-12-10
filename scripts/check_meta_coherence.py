#!/usr/bin/env python3
"""
Aibo — Meta-Governance & Schema Coherence Checker
Verifies that meta/*.json, meta/schemas/*.json, specs/03_IDEA_OUTPUT_JSON_SCHEMA.json,
taxonomy axes/clusters, currency defaults, and valid actor contracts are mutually consistent.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path
from typing import Any

SCRIPT_DIR = Path(__file__).resolve().parent
APP_DIR = SCRIPT_DIR.parent
for _p in (str(APP_DIR), str(SCRIPT_DIR)):
    if _p not in sys.path:
        sys.path.insert(0, _p)

import aibo_mcp  # noqa: E402
import db  # noqa: E402
import meta_loader  # noqa: E402


def check_meta_coherence() -> dict[str, Any]:
    errors: list[str] = []
    warnings: list[str] = []

    meta = meta_loader.load_meta_bundle()
    caps = meta_loader.load_capabilities()

    required_keys = (
        "founderConstraints",
        "knockouts",
        "rubric",
        "coherenceRules",
        "ecosystemRules",
        "taxonomy",
        "narrativePolicy",
    )
    for k in required_keys:
        if not isinstance(meta.get(k), dict) or not meta[k]:
            errors.append(f"Missing or empty meta bundle section: {k}")

    # 1. Schema sync check
    schema_a = APP_DIR / "meta" / "schemas" / "idea_batch.schema.json"
    schema_b = APP_DIR / "specs" / "03_IDEA_OUTPUT_JSON_SCHEMA.json"
    if not schema_a.is_file() or not schema_b.is_file():
        errors.append("Missing idea_batch.schema.json or specs/03_IDEA_OUTPUT_JSON_SCHEMA.json")
    else:
        obj_a = json.loads(schema_a.read_text(encoding="utf-8"))
        obj_b = json.loads(schema_b.read_text(encoding="utf-8"))
        if obj_a != obj_b:
            errors.append("specs/03_IDEA_OUTPUT_JSON_SCHEMA.json is out of sync with meta/schemas/idea_batch.schema.json")

    # 2. Actor contract parity
    cap_actors = tuple((caps.get("safetyContract") or {}).get("validActors") or ())
    if tuple(db.VALID_AGENT_ACTORS) != cap_actors:
        errors.append(f"Actor contract mismatch: db={db.VALID_AGENT_ACTORS} vs capabilities={cap_actors}")

    # 3. Taxonomy Atlas axis key checks
    tax = meta.get("taxonomy") or {}
    parallel_keys = {str(ax.get("key") or "") for ax in (tax.get("parallelAxes") or [])}
    atlas_keys = {str(ax.get("key") or "") for ax in (tax.get("atlasDimensions") or [])}
    for req_axis in ("rawScore", "grossMarginPct", "timeToCashDays", "capitalAtRiskK", "moat", "annualSurplusK"):
        if req_axis not in parallel_keys:
            errors.append(f"taxonomy.parallelAxes missing currency-neutral axis '{req_axis}'")
    if "livingBe" not in atlas_keys:
        errors.append("taxonomy.atlasDimensions missing 'livingBe'")

    # 4. Semantic clusters declarative validity
    clusters = tax.get("semanticClusters") or []
    if not isinstance(clusters, list) or not clusters:
        errors.append("taxonomy.semanticClusters must be a non-empty array")
    else:
        if not any(bool(c.get("isDefault")) for c in clusters if isinstance(c, dict)):
            warnings.append("taxonomy.semanticClusters has no fallback cluster with isDefault=true")

    # 5. Verdict policies parity
    vp = (meta.get("rubric") or {}).get("verdictPolicies") or {}
    for req_vp in ("KILL", "MISMATCH", "LOCK_READY", "SPEC_CONFIRMED", "VALIDATING", "HYPOTHESIS"):
        if req_vp not in vp:
            errors.append(f"rubric.verdictPolicies missing '{req_vp}'")
    allowed_alive = ((vp.get("shopperTiers") or {}).get("STRONG_CONTENDER") or {}).get("allowedConservativeAlive") or []
    if "SAFE_TARGET" not in allowed_alive or "LIVING_FLOOR" not in allowed_alive:
        errors.append(f"STRONG_CONTENDER.allowedConservativeAlive expected SAFE_TARGET/LIVING_FLOOR, got {allowed_alive}")

    # 6. Ecosystem stage & stageAliases coherence
    eco = meta.get("ecosystemRules") or {}
    raw_stages = eco.get("ideaStages") or []
    stage_keys = [str(st.get("key") or "").strip() for st in raw_stages if isinstance(st, dict) and str(st.get("key") or "").strip()]
    stage_key_set = set(stage_keys)
    if tuple(stage_keys) != tuple(db.VALID_IDEA_STAGES):
        errors.append(
            f"ecosystemRules.ideaStages keys {stage_keys} do not match db.VALID_IDEA_STAGES {list(db.VALID_IDEA_STAGES)}"
        )
    stage_aliases = eco.get("stageAliases")
    if stage_aliases is not None:
        if not isinstance(stage_aliases, dict):
            errors.append("ecosystemRules.stageAliases must be an object mapping alias -> canonical stage key")
        else:
            for alias_k, target_v in stage_aliases.items():
                ak = str(alias_k or "").strip()
                tv = str(target_v or "").strip()
                if not ak:
                    errors.append("ecosystemRules.stageAliases contains an empty alias key")
                    continue
                if ak in stage_key_set:
                    errors.append(f"ecosystemRules.stageAliases['{ak}'] shadows canonical ideaStages key")
                if tv not in stage_key_set:
                    errors.append(f"ecosystemRules.stageAliases['{ak}'] target '{tv}' is not in ideaStages[].key")

    # 7. Gemini Research Response Schema v1.5 check
    gem_schema_path = APP_DIR / "meta" / "schemas" / "gemini_research_response.schema.json"
    if not gem_schema_path.is_file():
        errors.append("Missing meta/schemas/gemini_research_response.schema.json")
    else:
        gem_schema = json.loads(gem_schema_path.read_text(encoding="utf-8"))
        gem_props = gem_schema.get("properties") or {}
        sv_enum = (gem_props.get("schema_version") or {}).get("enum") or []
        if "1.5" not in sv_enum:
            errors.append(f"gemini_research_response.schema.json schema_version.enum missing '1.5': {sv_enum}")
        for req_prop in ("circuit_flows", "idea_as_resource_assignments"):
            if req_prop not in gem_props:
                errors.append(f"gemini_research_response.schema.json missing property '{req_prop}'")

    # 8. MCP tools count & capabilities.json parity (26 tools)
    cap_mcp_tools = caps.get("mcpTools") or []
    cap_mcp_names = [str(t.get("name") or "") for t in cap_mcp_tools if isinstance(t, dict)]
    srv_mcp_names = [str(t.get("name") or "") for t in aibo_mcp.TOOLS]
    if len(cap_mcp_names) != 26:
        errors.append(f"capabilities.json mcpTools count expected 26, got {len(cap_mcp_names)}")
    if len(srv_mcp_names) != 26:
        errors.append(f"aibo_mcp.TOOLS count expected 26, got {len(srv_mcp_names)}")
    if cap_mcp_names != srv_mcp_names:
        errors.append(f"capabilities.json mcpTools mismatch vs aibo_mcp.TOOLS: cap={cap_mcp_names} vs srv={srv_mcp_names}")

    return {
        "ok": len(errors) == 0,
        "errors": errors,
        "warnings": warnings,
        "tracksCount": len(tax.get("tracks") or []),
        "lensesCount": len(tax.get("lenses") or []),
        "archetypesCount": len(tax.get("archetypes") or []),
        "geosCount": len(tax.get("geos") or []),
        "mcpToolsCount": len(srv_mcp_names),
        "currency": meta_loader.get_currency_config(meta),
        "validActors": list(db.VALID_AGENT_ACTORS),
    }


def main() -> int:
    res = check_meta_coherence()
    print(json.dumps(res, ensure_ascii=False, indent=2))
    return 0 if res["ok"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
