#!/usr/bin/env python3
"""
Aibo — Bidirectional Gemini Research Bridge (Context-In / Schema-Out)
1. Gap-Driven Prompt Compiler (Tool -> Gemini)
2. Fenced JSON Extractor, Schema Validator & Contradiction Detector (Gemini -> Tool)
3. Read-Only Diff Preview & Atomic Commit to SQLite
"""

from __future__ import annotations

import copy
import datetime as dt
import json
import re
import uuid
from pathlib import Path
from typing import Any

import db
import domain_service
import meta_loader
import prompt_templates

APP_DIR = Path(__file__).resolve().parent
RESPONSE_SCHEMA_PATH = APP_DIR / "meta" / "schemas" / "gemini_research_response.schema.json"

VALID_CATEGORIES = set(domain_service.VALID_EVIDENCE_CATEGORIES)
VALID_CONFIDENCES = set(domain_service.VALID_EVIDENCE_CONFIDENCES)
VALID_MODES = set(domain_service.VALID_EVIDENCE_MODES)
VALID_STANCES = {"supports", "refutes", "neutral"}
VALID_VERDICTS = {"supported", "refuted", "inconclusive", "verified", "contradicted"}
VALID_COMMITMENT_TIERS = {"desk", "opinion", "time", "cash"}

_STOPWORDS = {
    "a", "an", "and", "are", "as", "at", "be", "by", "can", "do", "does", "for", "from",
    "has", "have", "in", "into", "is", "it", "its", "of", "on", "or", "our", "out", "per",
    "that", "the", "their", "them", "there", "these", "they", "this", "to", "use", "using",
    "via", "was", "we", "will", "with", "would", "you", "your",
}

_NEGATIVE_MARKERS = {
    "no", "not", "never", "cannot", "cant", "wont", "dont", "doesnt", "isnt", "arent",
    "zero", "none", "free", "fails", "fail", "failed", "blocked", "block", "saturated",
    "low", "refuse", "refused", "rejected", "unwilling", "impossible", "requires", "mandatory",
    "prohibited", "illegal", "contradict", "contradicts", "disproved", "false",
}

_POSITIVE_MARKERS = {
    "yes", "verified", "confirmed", "willing", "pay", "paid", "open", "high", "urgent",
    "fast", "available", "permitted", "approved", "works", "viable", "true", "supports",
}


def load_response_schema() -> dict[str, Any]:
    if RESPONSE_SCHEMA_PATH.is_file():
        return json.loads(RESPONSE_SCHEMA_PATH.read_text(encoding="utf-8"))
    return {}


def _format_amount_no_symbol(val: Any, currency_symbol: str = "$") -> str:
    if isinstance(val, (int, float)) and not isinstance(val, bool):
        return f"{float(val):,.0f}"
    txt = str(val or "0").strip()
    if currency_symbol and txt.startswith(currency_symbol):
        txt = txt[len(currency_symbol) :].strip()
    cleaned = re.sub(r"^[^\d-]+", "", txt).strip()
    return cleaned or "0"


def _format_known_resources_block() -> str:
    """Summarize existing workspace participants, capabilities/needs, and swap pools for prompt reuse."""
    try:
        state = db.read_state_readonly()
    except Exception:
        return "- (No workspace resources cataloged yet.)"
    lines: list[str] = []
    for ent in (state.get("entities") or [])[:12]:
        caps = [str(c.get("name") or "") for c in (ent.get("capabilities") or [])[:3] if c.get("name")]
        needs = [str(n.get("name") or "") for n in (ent.get("needs") or [])[:3] if n.get("name")]
        detail_parts: list[str] = []
        if caps:
            detail_parts.append("Provides: " + ", ".join(caps))
        if needs:
            detail_parts.append("Needs: " + ", ".join(needs))
        if not detail_parts and ent.get("productOrReq"):
            detail_parts.append(str(ent["productOrReq"])[:80])
        lines.append(f"  - [{ent['id']}] ({ent.get('role') or 'Entity'}): {ent.get('name')} — {' | '.join(detail_parts) or 'Cataloged'}")
    for eq in (state.get("equivalenceClasses") or [])[:8]:
        m_cnt = len(eq.get("members") or [])
        lines.append(f"  - [SWAP POOL {eq['id']}] ({eq.get('domainKind') or 'provider'} · {m_cnt} member(s)): {eq.get('name')}")
    if not lines:
        return "  - (None cataloged yet — emit discovered_entities[], discovered_resources[], and equivalence_classes[] in schema_version 1.5 JSON.)"
    return "\n".join(lines)


def _format_circuit_continuity_block(
    opportunity_ids: list[str] | None = None,
    state: dict[str, Any] | None = None,
) -> str:
    """Summarize Circuit Continuity Verdicts, CapEx amortization, and open wires for prompt injection."""
    try:
        st = state if state is not None else db.read_state_readonly()
        ctx = domain_service._build_circuit_context(state=st)
        all_evals = meta_loader.evaluate_all_circuits(ctx)
    except Exception:
        return "  - (No active circuits evaluated yet — wire stage assignments or circuit_flows[] in schema 1.5.)"

    cands = st.get("candidates") or []
    cand_by_id = {str(c.get("id") or ""): c for c in cands if isinstance(c, dict) and c.get("id")}
    target_ids = (
        [str(oid).strip() for oid in opportunity_ids if str(oid).strip() in all_evals]
        if opportunity_ids
        else [
            str(c.get("id") or "")
            for c in cands
            if c.get("id") and str(c.get("oppStatus") or "").lower() != "killed" and str(c.get("reviewStatus") or "").lower() != "dismissed"
        ][:10]
    )
    if not target_ids:
        return "  - (No active circuits evaluated yet — wire stage assignments or circuit_flows[] in schema 1.5.)"

    lines: list[str] = []
    for iid in target_ids:
        ev = all_evals.get(iid)
        if not ev:
            continue
        title = str((cand_by_id.get(iid) or {}).get("name") or iid)
        defs = ev.get("circuitDefects") or {}
        missing = [str(m.get("code") or "") for m in (defs.get("missingHops") or []) if m.get("code")]
        spofs = [str(s.get("poolName") or s.get("poolId") or "") for s in (defs.get("spofFuses") or [])]
        hr = [str(h.get("code") or "") for h in (defs.get("highResistanceHops") or []) if h.get("code")]
        defect_bits: list[str] = []
        if missing:
            defect_bits.append("OpenWires=" + ",".join(missing))
        if spofs:
            defect_bits.append("SPOFs=" + ",".join(spofs[:3]))
        if hr:
            defect_bits.append("HighResistance=" + ",".join(hr[:3]))
        subs = ev.get("subIdeaIds") or []
        if subs:
            defect_bits.append("SubIdeas=" + ",".join(subs[:3]))
        defect_txt = " | ".join(defect_bits) if defect_bits else "All hops closed & redundant"
        lines.append(
            f"  - [{iid}] {title}: Verdict=`{ev['verdict']}` · CircuitCapEx=${ev['circuitCapex']:,} · "
            f"VarCost=${ev['circuitVariableCost']:,} · Lead={ev['circuitLeadTimeDays']}d · "
            f"ImpliedGM={ev['impliedGrossMarginPct']}% · {defect_txt}"
        )
    return "\n".join(lines) if lines else "  - (No active circuits evaluated yet — wire stage assignments or circuit_flows[] in schema 1.5.)"


def _format_focus_subgraph_block(
    focus_node_key: str | None = None,
    focus_subgraph_keys: list[str] | None = None,
    state: dict[str, Any] | None = None,
) -> str:
    """Summarize focused canvas node / selected multi-node subgraph for custom investigation prompts."""
    fnk = str(focus_node_key or "").strip()
    sub_keys = [str(x).strip() for x in (focus_subgraph_keys or []) if str(x).strip()]
    keys = list(dict.fromkeys(([fnk] if fnk else []) + sub_keys))
    if not keys:
        return "  - (Workspace-wide scope — no specific canvas node or subgraph focused.)"

    try:
        st = state if state is not None else db.read_state_readonly()
    except Exception:
        st = {}

    cand_map = {str(c.get("id")): c for c in (st.get("candidates") or []) if isinstance(c, dict) and c.get("id")}
    ent_map = {str(e.get("id")): e for e in (st.get("entities") or []) if isinstance(e, dict) and e.get("id")}
    res_map = {str(r.get("id")): r for r in (st.get("resources") or []) if isinstance(r, dict) and r.get("id")}
    eq_map = {str(ec.get("id")): ec for ec in (st.get("equivalenceClasses") or []) if isinstance(ec, dict) and ec.get("id")}
    th_map = {str(t.get("id")): t for t in (st.get("thoughts") or []) if isinstance(t, dict) and t.get("id")}

    lines: list[str] = []
    if fnk:
        lines.append(f"  - **Primary Focus Node:** `{fnk}`")
    for nk in keys[:16]:
        if ":" not in nk:
            lines.append(f"  - `{nk}`")
            continue
        ntype, nid = nk.split(":", 1)
        nt = ntype.strip().lower()
        ni = nid.strip()
        if nt == "idea" and ni in cand_map:
            c = cand_map[ni]
            lines.append(f"  - `[idea:{ni}]` {c.get('name')} (status={c.get('oppStatus')}, cap={c.get('outputCapability') or 'n/a'})")
        elif nt == "entity" and ni in ent_map:
            e = ent_map[ni]
            lines.append(f"  - `[entity:{ni}]` {e.get('name')} ({e.get('role')}, lead={e.get('leadTimeDays')}d)")
        elif nt == "resource" and ni in res_map:
            r = res_map[ni]
            lines.append(f"  - `[resource:{ni}]` {r.get('name')} ({r.get('resourceDomain')}/{r.get('category')}, ${r.get('unitCost') or 0})")
        elif nt == "equivalence_class" and ni in eq_map:
            ec = eq_map[ni]
            lines.append(f"  - `[equivalence_class:{ni}]` {ec.get('name')} ({len(ec.get('members') or [])} members)")
        elif nt == "thought" and ni in th_map:
            th = th_map[ni]
            lines.append(f"  - `[thought:{ni}]` {th.get('title')} ({th.get('kind')})")
        else:
            lines.append(f"  - `{nk}`")
    return "\n".join(lines)


def compile_research_prompt(
    opportunity_id: str,
    focus_evidence_id: str | None = None,
    mode: str = "research_gap",
    constraint_overrides: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Compile a self-contained Context-In / Schema-Out prompt from ./prompts/*.md templates."""
    ds = domain_service.get_decision_state(constraint_overrides=constraint_overrides or None)
    opp = next((o for o in ds["opportunities"] if o["id"] == opportunity_id), None)
    if opp is None:
        raise KeyError(f"Opportunity '{opportunity_id}' not found.")

    sg = ds.get("effectiveConstraints") or ds["selfGraph"]
    currency_symbol = meta_loader.get_currency_symbol()
    all_ev = [
        e for e in ds["evidenceLedger"]
        if e["opportunityId"] == opportunity_id or opportunity_id in (e.get("opportunityIds") or [])
    ]
    verified = [e for e in all_ev if e["confidence"] == "Verified"]
    gaps = [e for e in all_ev if e["confidence"] != "Verified"]
    gaps.sort(
        key=lambda e: (
            -(1 if focus_evidence_id and e["id"] == focus_evidence_id else 0),
            -(2 if e["confidence"] == "Contradicted" else (1 if e["confidence"] == "Unknown" else 0)),
            -int(e.get("riskWeight") or 3),
        )
    )

    focus_ev = next((e for e in all_ev if focus_evidence_id and e["id"] == focus_evidence_id), None)
    if focus_ev is None and gaps:
        focus_ev = gaps[0]
    focus_belief_id = focus_ev["id"] if focus_ev else f"belief-{opportunity_id}-1"
    focus_claim = focus_ev["claim"] if focus_ev else (opp.get("problem_statement") or opp.get("title") or "")

    skills_str = ", ".join(str(x.get("name") or x) for x in (sg.get("verifiableSkills") or [])) or "None logged yet"
    assets_str = ", ".join(str(x.get("name") or x) for x in (sg.get("ownedAssets") or [])) or "None logged yet"
    agency_str = ", ".join(str(x.get("network") or x.get("name") or x) for x in (sg.get("socialAgency") or [])) or "None logged yet"
    interests_str = ", ".join(str(x.get("name") or x) for x in (sg.get("interests") or [])) or "None specified yet"
    anti_goals_str = ", ".join(str(x.get("name") or x) for x in (sg.get("antiGoals") or [])) or "None specified"
    ground_note = str(sg.get("groundRealitiesNote") or "").strip() or "None"

    opp_links = [
        lk for lk in (ds.get("ideaLinks") or [])
        if lk.get("sourceId") == opportunity_id or lk.get("targetId") == opportunity_id
    ]
    link_lines = [
        f"  - [{lk['relation']}] {lk['sourceType']}:{lk['sourceId']} -> {lk['targetType']}:{lk['targetId']}"
        + (f" ({lk['note']})" if lk.get("note") else "")
        for lk in opp_links[:6]
    ] or ["  - (No cross-links recorded yet.)"]

    kc_lines = []
    for idx, kc in enumerate(opp.get("kill_criteria") or []):
        crit = kc.get("criterion") if isinstance(kc, dict) else str(kc)
        trig = " [TRIGGERED]" if isinstance(kc, dict) and kc.get("triggered") else ""
        kc_lines.append(f"  - KC{idx + 1}: {crit}{trig}")
    if not kc_lines:
        kc_lines.append("  - (No explicit kill criteria defined yet — propose 2 sharp falsification criteria.)")

    verified_lines = [
        f"  - [{e['id']}] ({e['category']} · Risk {e['riskWeight']}/5): {e['claim']}"
        + (f" (src: {e['sourceUrl']})" if e.get("sourceUrl") else "")
        for e in verified[:8]
    ] or ["  - (None verified yet.)"]

    gap_lines = []
    for e in gaps[:8]:
        marker = " <<< PRIMARY FOCUS GAP" if (focus_ev and e["id"] == focus_ev["id"]) else ""
        gap_lines.append(
            f"  - [{e['id']}] [{e['confidence']} · Risk {e['riskWeight']}/5 · Mode={e['evidenceMode']} · Cat={e['category']}]: {e['claim']}{marker}"
        )
    if not gap_lines:
        gap_lines.append("  - No logged gaps yet — audit the riskiest demand, pricing, and regulatory kill conditions.")

    belief_rows: list[str] = []
    if all_ev:
        belief_rows.append("| belief_id | Confidence | Risk | Mode | Claim |")
        belief_rows.append("| :--- | :--- | :--- | :--- | :--- |")
        sorted_ev = sorted(
            all_ev,
            key=lambda e: (
                -(1 if focus_evidence_id and e["id"] == focus_evidence_id else 0),
                -(2 if e["confidence"] == "Contradicted" else (1 if e["confidence"] == "Unknown" else (0 if e["confidence"] == "Assumed" else -1))),
                -int(e.get("riskWeight") or 3),
                str(e.get("id") or ""),
            ),
        )
        for e in sorted_ev:
            claim_clean = " ".join(str(e.get("claim") or "").split()).replace("|", "/")
            if len(claim_clean) > 180:
                claim_clean = claim_clean[:177] + "..."
            belief_rows.append(
                f"| `{e['id']}` | {e['confidence']} | {int(e.get('riskWeight') or 3)}/5 | {e.get('evidenceMode') or 'desk'} | {claim_clean} |"
            )
    else:
        belief_rows.append("- (No existing beliefs logged yet for this opportunity.)")

    schema_obj = load_response_schema()
    schema_str = json.dumps(schema_obj, ensure_ascii=False, indent=2)

    tpl_mode = str(mode or "research_gap").strip().lower()
    if tpl_mode not in ("research_gap", "ask_gemini", "log_validation_bet"):
        tpl_mode = "research_gap"

    rendered_tpl = prompt_templates.render_template(
        tpl_mode,
        {
            "currency_symbol": currency_symbol,
            "capital_ceiling": _format_amount_no_symbol(sg["capitalCeiling"], currency_symbol),
            "runway_months": sg["runwayMonths"],
            "weekly_hours": sg["weeklyHoursAvailable"],
            "payback_horizon_days": sg["paybackHorizonDays"],
            "risk_tolerance": sg["riskTolerance"],
            "skills": skills_str,
            "assets": assets_str,
            "social_agency": agency_str,
            "interests": interests_str,
            "anti_goals": anti_goals_str,
            "ground_realities_note": ground_note,
            "opportunity_id": opp["id"],
            "opportunity_title": opp["title"],
            "opportunity_status": opp["status"],
            "market_pull": opp["scores"]["market_pull"],
            "personal_edge": opp["scores"]["personal_edge"],
            "interest_fit": opp["scores"].get("interest_fit", 50),
            "confidence": opp["scores"]["confidence"],
            "target_buyer": opp["target_buyer"] or "Unspecified",
            "problem_statement": opp["problem_statement"] or opp.get("whatItIs") or "Unspecified",
            "opp_capital_required": _format_amount_no_symbol(opp["capital_required"], currency_symbol),
            "opp_weekly_hours": opp["required_weekly_hours"],
            "opp_payback_days": opp["payback_days"],
            "focus_belief_id": focus_belief_id,
            "focus_claim": focus_claim,
            "kill_criteria_block": "\n".join(kc_lines),
            "links_block": "\n".join(link_lines),
            "verified_block": "\n".join(verified_lines),
            "gaps_block": "\n".join(gap_lines),
            "existing_beliefs_block": "\n".join(belief_rows),
            "known_resources_block": _format_known_resources_block(),
            "circuit_continuity_block": _format_circuit_continuity_block(opportunity_ids=[opportunity_id]),
            "focus_subgraph_block": _format_focus_subgraph_block(),
            "schema_block": schema_str,
        },
    )

    return {
        "ok": True,
        "mode": tpl_mode,
        "templatePath": rendered_tpl["path"],
        "templateMeta": rendered_tpl["meta"],
        "opportunityId": opportunity_id,
        "focusEvidenceId": focus_belief_id,
        "beliefId": focus_belief_id,
        "gapCount": len(gaps),
        "schemaVersion": "1.5",
        "promptText": rendered_tpl["rendered"],
    }


def compile_validation_bet_prompt(
    opportunity_id: str,
    focus_evidence_id: str | None = None,
    constraint_overrides: dict[str, Any] | None = None,
) -> dict[str, Any]:
    return compile_research_prompt(
        opportunity_id,
        focus_evidence_id=focus_evidence_id,
        mode="log_validation_bet",
        constraint_overrides=constraint_overrides,
    )


def extract_json_block(raw_text: str) -> tuple[dict[str, Any], list[str]]:
    """Extract the most likely structured JSON object from raw Gemini prose or pure JSON."""
    text = str(raw_text or "").strip()
    if not text:
        raise ValueError("Input text is empty. Paste Gemini's markdown response containing a fenced ```json block.")

    warnings: list[str] = []
    candidates: list[str] = []

    for m in re.finditer(r"```json\s*\n(.*?)```", text, flags=re.IGNORECASE | re.DOTALL):
        candidates.append(m.group(1).strip())
    if not candidates:
        for m in re.finditer(r"```\s*\n(.*?)```", text, flags=re.DOTALL):
            candidates.append(m.group(1).strip())

    for raw_block in reversed(candidates):
        try:
            obj = json.loads(raw_block)
            if isinstance(obj, dict):
                return obj, warnings
        except json.JSONDecodeError:
            continue

    # Fallback: try raw JSON or outermost { ... }
    try:
        obj = json.loads(text)
        if isinstance(obj, dict):
            return obj, warnings
    except json.JSONDecodeError:
        first_brace = text.find("{")
        last_brace = text.rfind("}")
        if first_brace != -1 and last_brace > first_brace:
            snippet = text[first_brace : last_brace + 1]
            try:
                obj = json.loads(snippet)
                if isinstance(obj, dict):
                    warnings.append("Parsed JSON via fallback brace extraction (no fenced ```json block found).")
                    return obj, warnings
            except json.JSONDecodeError as exc:
                raise ValueError(f"Found JSON-like block but failed to parse JSON: {exc}") from None

    raise ValueError("Could not find a valid fenced ```json { ... } ``` object in the pasted response.")


def _normalize_url_values(raw_val: Any, field_label: str, errors: list[str]) -> list[str]:
    if raw_val is None or raw_val == "":
        return []
    if isinstance(raw_val, str):
        items = [raw_val]
    elif isinstance(raw_val, list):
        items = raw_val
    else:
        errors.append(f"'{field_label}' must be a URL string or array of URL strings.")
        return []
    urls: list[str] = []
    for item in items:
        if not isinstance(item, str):
            errors.append(f"'{field_label}' entries must be strings.")
            continue
        s = item.strip()
        if s:
            urls.append(s)
    return urls


def validate_gemini_response(payload: dict[str, Any]) -> dict[str, Any]:
    """Validate an extracted Gemini payload against the research response schema."""
    errors: list[str] = []
    warnings: list[str] = []

    if not isinstance(payload, dict):
        return {"ok": False, "errors": ["Root payload must be a JSON object."], "warnings": [], "normalized": None}

    sv = str(payload.get("schema_version") or "").strip()
    if sv and sv not in ("1.0", "1.1", "1.2", "1.3", "1.4", "1.5"):
        errors.append(f"Unsupported schema_version '{sv}' (expected '1.0', '1.1', '1.2', '1.3', '1.4', or '1.5').")
    elif not sv:
        warnings.append("Missing schema_version; defaulting to '1.2'.")

    # Optional compact Belief Verdict fields (v1.2)
    belief_id = str(payload.get("belief_id") or "").strip() or None
    verdict = str(payload.get("verdict") or "").strip().lower() or None
    if verdict and verdict not in VALID_VERDICTS:
        errors.append(f"Invalid verdict '{verdict}' (expected one of {sorted(VALID_VERDICTS)}).")
        verdict = None
    conf_delta = payload.get("confidence_delta")
    if conf_delta is not None:
        if isinstance(conf_delta, bool) or not isinstance(conf_delta, (int, float)) or float(conf_delta) < -100 or float(conf_delta) > 100:
            errors.append("'confidence_delta' must be numeric between -100 and 100.")
            conf_delta = 0.0
        else:
            conf_delta = float(conf_delta)
    ev_quotes_raw = payload.get("evidence_quotes") or []
    if ev_quotes_raw and not isinstance(ev_quotes_raw, list):
        errors.append("'evidence_quotes' must be an array of strings.")
        ev_quotes_raw = []
    evidence_quotes = [str(q).strip() for q in ev_quotes_raw if str(q).strip()]
    src_urls_a = _normalize_url_values(payload.get("source_urls"), "source_urls", errors)
    src_urls_b = _normalize_url_values(payload.get("source_url"), "source_url", errors)
    source_urls = list(dict.fromkeys([*src_urls_a, *src_urls_b]))
    for u_idx, u in enumerate(source_urls):
        if not re.match(r"^https?://", u, flags=re.IGNORECASE):
            errors.append(f"source_urls[{u_idx}] must start with http:// or https://.")
    rec_next_gap = str(payload.get("recommended_next_gap") or "").strip()

    has_verdict_payload = bool(belief_id or verdict or evidence_quotes)

    norm_triggered_kc: list[str] = []
    for kc_field in ("triggered_kill_criteria", "recommended_kill_criteria_triggered"):
        raw_trig = payload.get(kc_field)
        if raw_trig is None:
            continue
        if not isinstance(raw_trig, list):
            errors.append(f"'{kc_field}' must be an array of strings when provided.")
            continue
        for tidx, item in enumerate(raw_trig):
            if not isinstance(item, str):
                errors.append(f"{kc_field}[{tidx}] must be a string.")
                continue
            s = item.strip()
            if s and s not in norm_triggered_kc:
                norm_triggered_kc.append(s)

    new_opps_raw = payload.get("new_opportunities") or []
    if new_opps_raw and not isinstance(new_opps_raw, list):
        errors.append("'new_opportunities' must be an array when provided.")
        new_opps_raw = []

    norm_new_opps: list[dict[str, Any]] = []
    for idx, no in enumerate(new_opps_raw):
        if not isinstance(no, dict):
            errors.append(f"new_opportunities[{idx}] must be an object.")
            continue
        title = str(no.get("title") or "").strip()
        prob = str(no.get("problem_statement") or "").strip()
        buyer = str(no.get("target_buyer") or "").strip()
        if len(title) < 4:
            errors.append(f"new_opportunities[{idx}].title must be >= 4 chars.")
        if len(prob) < 10:
            errors.append(f"new_opportunities[{idx}].problem_statement must be >= 10 chars.")
        if len(buyer) < 3:
            errors.append(f"new_opportunities[{idx}].target_buyer must be >= 3 chars.")
        raw_out_dom = str(no.get("output_domain") if "output_domain" in no else (no.get("outputDomain") or "")).strip().lower()
        if raw_out_dom and raw_out_dom not in ("physical", "financial", "digital", "operational"):
            errors.append(f"new_opportunities[{idx}].output_domain '{raw_out_dom}' invalid.")
            raw_out_dom = ""
        raw_ouc = no.get("output_unit_cost") if "output_unit_cost" in no else no.get("outputUnitCost")
        out_unit_cost: float | None = None
        if raw_ouc is not None and raw_ouc != "":
            if isinstance(raw_ouc, bool) or not isinstance(raw_ouc, (int, float)) or float(raw_ouc) < 0:
                errors.append(f"new_opportunities[{idx}].output_unit_cost must be >= 0.")
            else:
                out_unit_cost = float(raw_ouc)
        norm_new_opps.append({
            "id": str(no.get("id") or f"opp-gem-{uuid.uuid4().hex[:6]}").strip(),
            "title": title,
            "problem_statement": prob,
            "target_buyer": buyer,
            "track": str(no.get("track") or "SaaS & Workflow").strip(),
            "estimated_capital_usd": max(0.0, float(no.get("estimated_capital_usd") or 1500)),
            "required_weekly_hours": max(0.5, float(no.get("required_weekly_hours") or 12)),
            "payback_days": max(1, int(no.get("payback_days") or 45)),
            "kill_criteria": [str(x).strip() for x in (no.get("kill_criteria") or []) if str(x).strip()],
            "leverage_tags": [str(x).strip().lower() for x in (no.get("leverage_tags") or []) if str(x).strip()],
            "source_thought_ids": [str(x).strip() for x in (no.get("source_thought_ids") or []) if str(x).strip()],
            "outputCapability": str(no.get("output_capability") if "output_capability" in no else (no.get("outputCapability") or "")).strip(),
            "outputDomain": raw_out_dom,
            "outputUnitCost": out_unit_cost,
        })

    links_raw = payload.get("suggested_links") or []
    if links_raw and not isinstance(links_raw, list):
        errors.append("'suggested_links' must be an array when provided.")
        links_raw = []
    norm_links: list[dict[str, Any]] = []
    for idx, lk in enumerate(links_raw):
        if not isinstance(lk, dict):
            errors.append(f"suggested_links[{idx}] must be an object.")
            continue
        src_id = str(lk.get("source_id") or "").strip()
        tgt_id = str(lk.get("target_id") or "").strip()
        rel = str(lk.get("relation") or "synergy").strip().lower()
        if not src_id or not tgt_id:
            errors.append(f"suggested_links[{idx}] requires source_id and target_id.")
            continue
        if rel not in domain_service.VALID_LINK_RELATIONS:
            errors.append(f"suggested_links[{idx}].relation '{rel}' invalid.")
            rel = "synergy"
        src_t = str(lk.get("source_type") or "idea").strip().lower()
        tgt_t = str(lk.get("target_type") or "idea").strip().lower()
        if src_t not in domain_service.VALID_LINK_NODE_TYPES:
            errors.append(f"suggested_links[{idx}].source_type '{src_t}' invalid.")
            src_t = "idea"
        if tgt_t not in domain_service.VALID_LINK_NODE_TYPES:
            errors.append(f"suggested_links[{idx}].target_type '{tgt_t}' invalid.")
            tgt_t = "idea"
        norm_links.append({
            "sourceType": src_t,
            "sourceId": src_id,
            "targetType": tgt_t,
            "targetId": tgt_id,
            "relation": rel,
            "note": str(lk.get("note") or "").strip(),
            "strength": max(1, min(5, int(lk.get("strength") or 3))),
        })

    # Optional v1.4 discovered_entities, discovered_resources, equivalence_classes
    meta_bundle = meta_loader.load_meta_bundle()
    valid_roles = set((meta_bundle.get("ecosystemRules") or {}).get("validRoles") or [])
    raw_disc_eqs = payload.get("equivalence_classes") or []
    if raw_disc_eqs and not isinstance(raw_disc_eqs, list):
        errors.append("'equivalence_classes' must be an array when provided.")
        raw_disc_eqs = []
    norm_eq_classes: list[dict[str, Any]] = []
    for idx, eq in enumerate(raw_disc_eqs):
        if not isinstance(eq, dict):
            errors.append(f"equivalence_classes[{idx}] must be an object.")
            continue
        eq_name = str(eq.get("name") or "").strip()
        if len(eq_name) < 2:
            errors.append(f"equivalence_classes[{idx}].name must be >= 2 characters.")
            continue
        norm_eq_members: list[dict[str, Any]] = []
        raw_eq_mems = eq.get("members")
        if raw_eq_mems is not None:
            if not isinstance(raw_eq_mems, list):
                errors.append(f"equivalence_classes[{idx}].members must be an array.")
            else:
                for midx, mem in enumerate(raw_eq_mems):
                    if not isinstance(mem, dict):
                        errors.append(f"equivalence_classes[{idx}].members[{midx}] must be an object.")
                        continue
                    mtype = str(mem.get("member_type") or mem.get("memberType") or "entity").strip().lower()
                    mid_v = str(mem.get("member_id") or mem.get("memberId") or "").strip()
                    if mtype not in ("entity", "resource", "idea"):
                        errors.append(f"equivalence_classes[{idx}].members[{midx}].member_type '{mtype}' invalid (expected entity|resource|idea).")
                        continue
                    if not mid_v:
                        errors.append(f"equivalence_classes[{idx}].members[{midx}].member_id is required.")
                        continue
                    raw_rank = mem.get("rank_order") if mem.get("rank_order") is not None else (mem.get("rankOrder") if mem.get("rankOrder") is not None else mem.get("priorityRank"))
                    rank_val = int(raw_rank) if isinstance(raw_rank, (int, float)) and not isinstance(raw_rank, bool) else midx
                    norm_eq_members.append({
                        "memberType": mtype,
                        "memberId": mid_v,
                        "rankOrder": rank_val,
                        "fitNote": str(mem.get("fit_note") or mem.get("fitNote") or "").strip(),
                    })
        norm_eq_classes.append({
            "id": str(eq.get("id") or "").strip(),
            "name": eq_name,
            "domainKind": str(eq.get("domain_kind") or eq.get("domainKind") or "provider").strip().lower(),
            "description": str(eq.get("description") or "").strip(),
            "substitutionCriteria": str(eq.get("substitution_criteria") or eq.get("substitutionCriteria") or "").strip(),
            "switchingCost": str(eq.get("switching_cost") or eq.get("switchingCost") or "medium").strip().lower(),
            "tags": [str(t).strip().lower() for t in (eq.get("tags") or []) if str(t).strip()],
            "memberEntityIds": [str(x).strip() for x in (eq.get("member_entity_ids") or eq.get("memberEntityIds") or []) if str(x).strip()],
            "memberResourceIds": [str(x).strip() for x in (eq.get("member_resource_ids") or eq.get("memberResourceIds") or []) if str(x).strip()],
            "memberIdeaIds": [str(x).strip() for x in (eq.get("member_idea_ids") or eq.get("memberIdeaIds") or []) if str(x).strip()],
            "members": norm_eq_members,
        })

    raw_disc_ents = payload.get("discovered_entities") or []
    if raw_disc_ents and not isinstance(raw_disc_ents, list):
        errors.append("'discovered_entities' must be an array when provided.")
        raw_disc_ents = []
    norm_disc_ents: list[dict[str, Any]] = []
    for idx, de in enumerate(raw_disc_ents):
        if not isinstance(de, dict):
            errors.append(f"discovered_entities[{idx}] must be an object.")
            continue
        de_name = str(de.get("name") or "").strip()
        de_role = str(de.get("role") or "Supplier").strip()
        if len(de_name) < 2:
            errors.append(f"discovered_entities[{idx}].name must be >= 2 characters.")
            continue
        if valid_roles and de_role not in valid_roles:
            warnings.append(f"discovered_entities[{idx}].role '{de_role}' normalized to 'Supplier'.")
            de_role = "Supplier"
        norm_caps: list[dict[str, Any]] = []
        for c_item in de.get("capabilities") or []:
            if isinstance(c_item, dict) and str(c_item.get("name") or "").strip():
                norm_caps.append({
                    "id": str(c_item.get("id") or "").strip(),
                    "name": str(c_item["name"]).strip(),
                    "category": str(c_item.get("category") or "service_capability").strip(),
                    "resourceDomain": str(c_item.get("resource_domain") or c_item.get("resourceDomain") or "").strip(),
                    "equivalenceClassId": str(c_item.get("equivalence_class_id") or c_item.get("equivalenceClassId") or "").strip(),
                    "resourceId": str(c_item.get("resource_id") or c_item.get("resourceId") or "").strip(),
                    "resourceName": str(c_item.get("resource_name") or c_item.get("resourceName") or "").strip(),
                    "specs": str(c_item.get("specs") or "").strip(),
                    "moq": str(c_item.get("moq") or "").strip(),
                    "priceBand": str(c_item.get("price_band") or c_item.get("priceBand") or "").strip(),
                    "leadTimeDays": c_item.get("lead_time_days") if "lead_time_days" in c_item else c_item.get("leadTimeDays"),
                    "verified": bool(c_item.get("verified", False)),
                    "sourceUrl": str(c_item.get("source_url") or c_item.get("sourceUrl") or "").strip(),
                    "tags": [str(t).strip().lower() for t in (c_item.get("tags") or []) if str(t).strip()],
                    "notes": str(c_item.get("notes") or "").strip(),
                })
        norm_needs: list[dict[str, Any]] = []
        for n_item in de.get("needs") or []:
            if isinstance(n_item, dict) and str(n_item.get("name") or "").strip():
                norm_needs.append({
                    "id": str(n_item.get("id") or "").strip(),
                    "name": str(n_item["name"]).strip(),
                    "category": str(n_item.get("category") or "service_capability").strip(),
                    "resourceDomain": str(n_item.get("resource_domain") or n_item.get("resourceDomain") or "").strip(),
                    "equivalenceClassId": str(n_item.get("equivalence_class_id") or n_item.get("equivalenceClassId") or "").strip(),
                    "urgency": str(n_item.get("urgency") or "medium").strip().lower(),
                    "budgetSignal": float(n_item.get("budget_signal") or n_item.get("budgetSignal") or 0),
                    "painQuote": str(n_item.get("pain_quote") or n_item.get("painQuote") or "").strip(),
                    "currentWorkaround": str(n_item.get("current_workaround") or n_item.get("currentWorkaround") or "").strip(),
                    "verified": bool(n_item.get("verified", False)),
                    "sourceUrl": str(n_item.get("source_url") or n_item.get("sourceUrl") or "").strip(),
                    "tags": [str(t).strip().lower() for t in (n_item.get("tags") or []) if str(t).strip()],
                    "notes": str(n_item.get("notes") or "").strip(),
                })
        norm_stage_usages: list[dict[str, Any]] = []
        for su in de.get("stage_usages") or de.get("stageUsages") or []:
            if isinstance(su, dict) and str(su.get("stage") or "").strip():
                norm_stage_usages.append({
                    "opportunityId": str(su.get("opportunity_id") or su.get("opportunityId") or "").strip(),
                    "stage": str(su.get("stage") or "build").strip().lower(),
                    "roleInStage": str(su.get("role_in_stage") or su.get("roleInStage") or "").strip(),
                    "relation": str(su.get("relation") or "").strip().lower(),
                    "sequenceStep": int(su.get("sequence_step") or su.get("sequenceStep") or 2),
                    "capabilityName": str(su.get("capability_name") or su.get("capabilityName") or "").strip(),
                    "equivalenceClassId": str(su.get("equivalence_class_id") or su.get("equivalenceClassId") or "").strip(),
                    "isSwappable": bool(su.get("is_swappable", su.get("isSwappable", True))),
                    "quantityOrScope": str(su.get("quantity_or_scope") or su.get("quantityOrScope") or "").strip(),
                    "costEstimate": float(su.get("cost_estimate") or su.get("costEstimate") or 0),
                    "notes": str(su.get("notes") or "").strip(),
                })
        norm_disc_ents.append({
            "id": str(de.get("id") or "").strip(),
            "name": de_name,
            "role": de_role,
            "entityKind": str(de.get("entity_kind") or de.get("entityKind") or "organization").strip().lower(),
            "location": str(de.get("location") or "Remote / Global").strip(),
            "corridor": str(de.get("corridor") or "").strip(),
            "productOrReq": str(de.get("product_or_req") or de.get("productOrReq") or "").strip(),
            "moqQty": str(de.get("moq_qty") or de.get("moqQty") or "1-5 pcs").strip(),
            "priceBand": str(de.get("price_band") or de.get("priceBand") or "TBD").strip(),
            "minUnitPrice": float(de.get("min_unit_price") or de.get("minUnitPrice") or 0),
            "leadTimeDays": float(de.get("lead_time_days") or de.get("leadTimeDays") or 7),
            "contactInfo": str(de.get("contact_info") or de.get("contactInfo") or "").strip(),
            "url": str(de.get("url") or "").strip(),
            "channel": str(de.get("channel") or "").strip(),
            "status": str(de.get("status") or "").strip(),
            "painQuote": str(de.get("pain_quote") or de.get("painQuote") or "").strip(),
            "budgetSignal": float(de.get("budget_signal") or de.get("budgetSignal") or 0),
            "scores": de.get("scores") if isinstance(de.get("scores"), dict) else {},
            "tags": [str(t).strip().lower() for t in (de.get("tags") or []) if str(t).strip()],
            "equivalenceClassIds": list(dict.fromkeys([
                *[str(x).strip() for x in (de.get("equivalence_class_ids") or de.get("equivalenceClassIds") or []) if str(x).strip()],
                *[
                    str(v).strip()
                    for v in (de.get("equivalence_class_name"), de.get("equivalenceClassName"), de.get("equivalence_class"))
                    if isinstance(v, str) and v.strip()
                ],
            ])),
            "capabilities": norm_caps,
            "needs": norm_needs,
            "stageUsages": norm_stage_usages,
            "notes": str(de.get("notes") or "").strip(),
        })

    raw_disc_res = payload.get("discovered_resources") or []
    if raw_disc_res and not isinstance(raw_disc_res, list):
        errors.append("'discovered_resources' must be an array when provided.")
        raw_disc_res = []
    norm_disc_res: list[dict[str, Any]] = []
    for idx, dr in enumerate(raw_disc_res):
        if not isinstance(dr, dict):
            errors.append(f"discovered_resources[{idx}] must be an object.")
            continue
        dr_name = str(dr.get("name") or "").strip()
        if len(dr_name) < 2:
            errors.append(f"discovered_resources[{idx}].name must be >= 2 characters.")
            continue
        dr_cat = meta_loader.canonicalize_resource_category(dr.get("category"), default="component")
        dr_dom = meta_loader.infer_resource_domain(dr_cat, dr.get("resource_domain") or dr.get("resourceDomain") or "")
        dr_usages: list[dict[str, Any]] = []
        for su in dr.get("stage_usages") or dr.get("stageUsages") or []:
            if isinstance(su, dict) and str(su.get("stage") or "").strip():
                dr_usages.append({
                    "opportunityId": str(su.get("opportunity_id") or su.get("opportunityId") or "").strip(),
                    "stage": str(su.get("stage") or "build").strip().lower(),
                    "expenseGroup": str(su.get("expense_group") or su.get("expenseGroup") or "").strip(),
                    "qty": float(su.get("qty") or 1),
                    "unitCost": float(su.get("unit_cost") or su.get("unitCost") or dr.get("unit_cost") or 0),
                    "isSwappable": bool(su.get("is_swappable", su.get("isSwappable", True))),
                    "notes": str(su.get("notes") or "").strip(),
                })
        norm_disc_res.append({
            "id": str(dr.get("id") or "").strip(),
            "name": dr_name,
            "category": dr_cat,
            "resourceDomain": dr_dom,
            "spec": str(dr.get("spec") or "").strip(),
            "unit": str(dr.get("unit") or "pcs").strip(),
            "unitCost": max(0.0, float(dr.get("unit_cost") or dr.get("unitCost") or 0)),
            "sourceUrl": str(dr.get("source_url") or dr.get("sourceUrl") or "").strip(),
            "supplierHint": str(dr.get("supplier_hint") or dr.get("supplierHint") or "").strip(),
            "providerEntityIds": [str(x).strip() for x in (dr.get("provider_entity_ids") or dr.get("providerEntityIds") or []) if str(x).strip()],
            "equivalenceClassId": str(dr.get("equivalence_class_id") or dr.get("equivalenceClassId") or "").strip(),
            "salvageable": bool(dr.get("salvageable", True)),
            "isStandalone": bool(dr.get("is_standalone", dr.get("isStandalone", True))),
            "tags": [str(t).strip().lower() for t in (dr.get("tags") or []) if str(t).strip()],
            "stageUsages": dr_usages,
            "notes": str(dr.get("notes") or "").strip(),
        })

    # Optional v1.5 circuit_flows & idea_as_resource_assignments
    raw_cfs = payload.get("circuit_flows") or []
    if raw_cfs and not isinstance(raw_cfs, list):
        errors.append("'circuit_flows' must be an array when provided.")
        raw_cfs = []
    norm_circuit_flows: list[dict[str, Any]] = []
    for idx, cf in enumerate(raw_cfs):
        if not isinstance(cf, dict):
            errors.append(f"circuit_flows[{idx}] must be an object.")
            continue
        fnt = str(cf.get("from_node_type") or cf.get("fromNodeType") or "").strip().lower()
        tnt = str(cf.get("to_node_type") or cf.get("toNodeType") or "").strip().lower()
        fni = str(cf.get("from_node_id") or cf.get("fromNodeId") or "").strip()
        tni = str(cf.get("to_node_id") or cf.get("toNodeId") or "").strip()
        if fnt not in db.VALID_CIRCUIT_NODE_TYPES:
            errors.append(f"circuit_flows[{idx}].from_node_type '{fnt}' invalid (expected one of {db.VALID_CIRCUIT_NODE_TYPES}).")
        if tnt not in db.VALID_CIRCUIT_NODE_TYPES:
            errors.append(f"circuit_flows[{idx}].to_node_type '{tnt}' invalid (expected one of {db.VALID_CIRCUIT_NODE_TYPES}).")
        if not fni or not tni:
            errors.append(f"circuit_flows[{idx}] requires non-empty from_node_id and to_node_id.")
        if fnt == tnt and fni and fni == tni:
            errors.append(f"circuit_flows[{idx}] cannot be a self-loop.")
        ft = str(cf.get("flow_type") or cf.get("flowType") or "material").strip().lower()
        if ft not in db.VALID_FLOW_TYPES:
            errors.append(f"circuit_flows[{idx}].flow_type '{ft}' invalid (expected one of {db.VALID_FLOW_TYPES}).")
            ft = "material"
        cf_stage = meta_loader.normalize_idea_stage(cf.get("stage"), meta=meta_bundle, default="build")
        raw_uv = cf.get("unit_value_usd") if "unit_value_usd" in cf else cf.get("unitValueUsd", 0)
        raw_lat = cf.get("latency_days") if "latency_days" in cf else cf.get("latencyDays", 0)
        norm_circuit_flows.append({
            "id": str(cf.get("id") or "").strip(),
            "ideaId": str(cf.get("idea_id") or cf.get("ideaId") or "").strip(),
            "fromNodeType": fnt,
            "fromNodeId": fni,
            "toNodeType": tnt,
            "toNodeId": tni,
            "flowType": ft,
            "stage": cf_stage,
            "label": str(cf.get("label") or "").strip(),
            "unitValueUsd": max(0.0, float(raw_uv or 0)),
            "latencyDays": max(0.0, float(raw_lat or 0)),
            "notes": str(cf.get("notes") or "").strip(),
        })

    raw_iars = payload.get("idea_as_resource_assignments") or []
    if raw_iars and not isinstance(raw_iars, list):
        errors.append("'idea_as_resource_assignments' must be an array when provided.")
        raw_iars = []
    norm_idea_as_res: list[dict[str, Any]] = []
    for idx, iar in enumerate(raw_iars):
        if not isinstance(iar, dict):
            errors.append(f"idea_as_resource_assignments[{idx}] must be an object.")
            continue
        sub_id = str(iar.get("sub_idea_id") or iar.get("subIdeaId") or iar.get("assignee_id") or iar.get("assigneeId") or "").strip()
        if not sub_id:
            errors.append(f"idea_as_resource_assignments[{idx}].sub_idea_id is required.")
            continue
        target_iid = str(iar.get("idea_id") or iar.get("ideaId") or iar.get("target_idea_id") or "").strip()
        iar_stage = meta_loader.normalize_idea_stage(iar.get("stage"), meta=meta_bundle, default="build")
        norm_idea_as_res.append({
            "id": str(iar.get("id") or "").strip(),
            "ideaId": target_iid,
            "subIdeaId": sub_id,
            "stage": iar_stage,
            "sequenceStep": max(1, min(10, int(iar.get("sequence_step") or iar.get("sequenceStep") or 2))),
            "roleInStage": str(iar.get("role_in_stage") or iar.get("roleInStage") or "").strip(),
            "equivalenceClassId": str(iar.get("equivalence_class_id") or iar.get("equivalenceClassId") or "").strip(),
            "isSwappable": bool(iar.get("is_swappable", iar.get("isSwappable", True))),
            "costEstimate": max(0.0, float(iar.get("cost_estimate") or iar.get("costEstimate") or 0)),
            "notes": str(iar.get("notes") or "").strip(),
        })

    has_resource_payload = bool(norm_disc_ents or norm_disc_res or norm_eq_classes or norm_circuit_flows or norm_idea_as_res)
    raw_atoms_present = isinstance(payload.get("evidence_atoms"), list) and len(payload.get("evidence_atoms") or []) > 0

    opp_id = str(payload.get("target_opportunity_id") or "").strip()
    if not opp_id and belief_id:
        ex_belief = next((e for e in db.list_evidence() if e["id"] == belief_id), None)
        if ex_belief and ex_belief.get("opportunityId"):
            opp_id = str(ex_belief["opportunityId"])
    if not opp_id and not norm_new_opps and not norm_links and not has_resource_payload and not raw_atoms_present:
        errors.append("Missing required 'target_opportunity_id' (unless providing evidence_atoms, new_opportunities, suggested_links, discovered_entities/resources, circuit_flows, or a known belief_id).")

    # Intra-payload DAG cycle check across idea_as_resource_assignments & circuit_flows
    fallback_opp = opp_id or (norm_new_opps[0]["id"] if norm_new_opps else "")
    intra_edges: list[tuple[str, str]] = []
    for iar in norm_idea_as_res:
        tgt_i = iar["ideaId"] or fallback_opp
        if tgt_i and iar["subIdeaId"] == tgt_i:
            errors.append(f"Circular idea composition rejected: {tgt_i} -> {tgt_i}")
        elif tgt_i:
            intra_edges.append((iar["subIdeaId"], tgt_i))
    for cf in norm_circuit_flows:
        cf_i = cf["ideaId"] or fallback_opp
        if cf["fromNodeType"] == "idea" and cf["toNodeType"] == "idea" and cf["fromNodeId"] and cf["toNodeId"]:
            intra_edges.append((cf["fromNodeId"], cf["toNodeId"]))
        elif cf["fromNodeType"] == "idea" and cf_i and cf["fromNodeId"] != cf_i and cf["flowType"] != "revenue":
            intra_edges.append((cf["fromNodeId"], cf_i))
    if intra_edges:
        cyc = meta_loader.find_idea_cycle_path(intra_edges, None)
        if cyc:
            errors.append(f"Circular idea composition rejected: {' -> '.join(cyc)}")

    atoms = payload.get("evidence_atoms")
    if atoms is None:
        atoms = []
    if not isinstance(atoms, list) or (
        len(atoms) == 0
        and not norm_new_opps
        and not norm_links
        and not has_verdict_payload
        and not norm_triggered_kc
        and not has_resource_payload
    ):
        errors.append("'evidence_atoms' must be a non-empty array (or provide a belief verdict or discovered resource payload).")
        atoms = []

    if len(atoms) == 0 and has_verdict_payload and verdict:
        mapped_conf = "Verified" if verdict in ("supported", "verified") else ("Contradicted" if verdict in ("refuted", "contradicted") else "Assumed")
        mapped_stance = "refutes" if verdict in ("refuted", "contradicted") else ("supports" if verdict in ("supported", "verified") else "neutral")
        quote_claim = "; ".join(evidence_quotes[:2]) if evidence_quotes else f"Belief {belief_id or opp_id} verdict: {verdict}"
        if len(quote_claim) < 8:
            quote_claim = f"Research verdict ({verdict}) on belief {belief_id or opp_id}"
        synth_atom: dict[str, Any] = {
            "claim": quote_claim,
            "category": "demand",
            "confidence": mapped_conf if (source_urls or mapped_conf != "Verified") else "Assumed",
            "risk_weight": 5 if mapped_conf == "Contradicted" else 4,
            "evidence_mode": "desk",
            "source_url": source_urls[0] if source_urls else "",
            "stance": mapped_stance,
        }
        if belief_id and mapped_stance == "refutes":
            synth_atom["contradicts_id"] = belief_id
        atoms = [synth_atom]

    if rec_next_gap and len(rec_next_gap) >= 8:
        atoms = [
            *atoms,
            {
                "claim": rec_next_gap,
                "category": "demand",
                "confidence": "Unknown",
                "risk_weight": 4,
                "evidence_mode": "market" if any(k in rec_next_gap.lower() for k in ("buyer", "interview", "call", "pilot", "customer")) else "desk",
                "stance": "neutral",
                "_is_synthetic_gap": True,
            },
        ]

    norm_atoms: list[dict[str, Any]] = []
    for idx, a in enumerate(atoms):
        if not isinstance(a, dict):
            errors.append(f"evidence_atoms[{idx}] must be an object.")
            continue
        claim = str(a.get("claim") or "").strip()
        if len(claim) < 8:
            errors.append(f"evidence_atoms[{idx}].claim must be at least 8 characters.")
        cat = str(a.get("category") or "").strip().lower()
        if cat not in VALID_CATEGORIES:
            errors.append(f"evidence_atoms[{idx}].category '{a.get('category')}' invalid (expected one of {sorted(VALID_CATEGORIES)}).")
            cat = "demand"
        conf = str(a.get("confidence") or "").strip().title()
        if conf not in VALID_CONFIDENCES:
            errors.append(f"evidence_atoms[{idx}].confidence '{a.get('confidence')}' invalid (expected Verified|Assumed|Contradicted|Unknown).")
            conf = "Unknown"
        if "risk_weight" in a and a.get("risk_weight") is not None:
            rw_raw = a.get("risk_weight")
            rw_field = "risk_weight"
        elif "risk_score" in a and a.get("risk_score") is not None:
            rw_raw = a.get("risk_score")
            rw_field = "risk_score"
        else:
            rw_raw = 3
            rw_field = "risk_weight"
        if isinstance(rw_raw, bool) or not isinstance(rw_raw, (int, float)) or float(rw_raw) < 1 or float(rw_raw) > 5 or not float(rw_raw).is_integer():
            errors.append(f"evidence_atoms[{idx}].{rw_field} '{rw_raw}' must be integer 1..5.")
            rw = 3
        else:
            rw = int(rw_raw)
        mode = str(a.get("evidence_mode") or "desk").strip().lower()
        if mode not in VALID_MODES:
            errors.append(f"evidence_atoms[{idx}].evidence_mode '{mode}' invalid (expected desk|market).")
            mode = "desk"
        stance = str(a.get("stance") or "neutral").strip().lower()
        if stance not in VALID_STANCES:
            errors.append(f"evidence_atoms[{idx}].stance '{stance}' invalid (expected supports|refutes|neutral).")
            stance = "neutral"
        atom_urls_a = _normalize_url_values(a.get("source_url"), f"evidence_atoms[{idx}].source_url", errors)
        atom_urls_b = _normalize_url_values(a.get("source_urls"), f"evidence_atoms[{idx}].source_urls", errors)
        atom_urls = list(dict.fromkeys([*atom_urls_a, *atom_urls_b]))
        for u in atom_urls:
            if not re.match(r"^https?://", u, flags=re.IGNORECASE):
                errors.append(f"evidence_atoms[{idx}].source_url must start with http:// or https://.")
        inherited_url = "" if a.get("_is_synthetic_gap") else (source_urls[0] if source_urls else "")
        src_url = atom_urls[0] if atom_urls else inherited_url
        if conf == "Verified" and not src_url:
            warnings.append(f"evidence_atoms[{idx}] marked Verified without source_url — downgraded recommendation to Assumed unless sourced.")

        raw_tier = a.get("commitment_tier") if "commitment_tier" in a else a.get("commitmentTier")
        tier_str = str(raw_tier or "").strip().lower()
        if tier_str and tier_str not in VALID_COMMITMENT_TIERS:
            errors.append(f"evidence_atoms[{idx}].commitment_tier '{raw_tier}' invalid (expected desk|opinion|time|cash).")
            tier_str = ""

        def _opt_pct(raw_val: Any, label: str) -> int | None:
            if raw_val is None or raw_val == "":
                return None
            if isinstance(raw_val, bool) or not isinstance(raw_val, (int, float)) or float(raw_val) < 0 or float(raw_val) > 100:
                errors.append(f"{label} must be numeric between 0 and 100.")
                return None
            return round(float(raw_val))

        prior_raw = a.get("bayesian_prior_pct") if "bayesian_prior_pct" in a else a.get("bayesianPriorPct")
        post_raw = a.get("bayesian_posterior_pct") if "bayesian_posterior_pct" in a else a.get("bayesianPosteriorPct")
        prior_pct = _opt_pct(prior_raw, f"evidence_atoms[{idx}].bayesian_prior_pct")
        post_pct = _opt_pct(post_raw, f"evidence_atoms[{idx}].bayesian_posterior_pct")

        atom_explicit_oids = [str(x).strip() for x in (a.get("opportunity_ids") or []) if str(x).strip()]
        resolved_atom_opp = (
            str(a.get("opportunity_id") or "").strip()
            or (atom_explicit_oids[0] if atom_explicit_oids else "")
            or opp_id
            or (norm_new_opps[0]["id"] if norm_new_opps else "")
            or db.WORKSPACE_EVIDENCE_OPP_ID
        )
        resolved_atom_oids = (
            atom_explicit_oids
            or ([resolved_atom_opp] if resolved_atom_opp != db.WORKSPACE_EVIDENCE_OPP_ID else [])
        )
        norm_atoms.append({
            "id": str(a.get("id") or f"ev-gem-{uuid.uuid4().hex[:8]}").strip(),
            "opportunityId": resolved_atom_opp,
            "opportunityIds": resolved_atom_oids,
            "scope": "workspace" if resolved_atom_opp == db.WORKSPACE_EVIDENCE_OPP_ID else "opportunity",
            "claim": claim,
            "category": cat,
            "confidence": conf,
            "riskWeight": rw,
            "evidenceMode": mode,
            "commitmentTier": tier_str,
            "bayesianPriorPct": prior_pct,
            "bayesianPosteriorPct": post_pct,
            "sourceUrl": src_url,
            "contradictsId": str(a.get("contradicts_id")).strip() if a.get("contradicts_id") else None,
            "stance": stance,
            "killCriterionIndex": int(kci) if (kci := a.get("kill_criterion_index")) is not None else -1,
            "_isSyntheticGap": bool(a.get("_is_synthetic_gap")),
        })

    updates = payload.get("opportunity_updates")
    if updates is not None and not isinstance(updates, dict):
        errors.append("'opportunity_updates' must be an object when provided.")
        updates = {}

    bets = payload.get("suggested_validation_bets") or []
    if not isinstance(bets, list):
        errors.append("'suggested_validation_bets' must be an array when provided.")
        bets = []
    norm_bets: list[dict[str, Any]] = []
    for idx, b in enumerate(bets):
        if not isinstance(b, dict):
            errors.append(f"suggested_validation_bets[{idx}] must be an object.")
            continue
        hyp = str(b.get("hypothesis") or "").strip()
        metric = str(b.get("success_metric") or "").strip()
        if len(hyp) < 8:
            errors.append(f"suggested_validation_bets[{idx}].hypothesis must be >= 8 characters.")
        if len(metric) < 5:
            errors.append(f"suggested_validation_bets[{idx}].success_metric must be >= 5 characters.")
        norm_bets.append({
            "linked_claim_index": b.get("linked_claim_index"),
            "hypothesis": hyp,
            "successMetric": metric,
            "timeBoxHours": max(0.5, float(b.get("time_box_hours") or 4)),
            "deadlineDays": max(1, int(b.get("deadline_days") or 5)),
            "budgetUsd": max(0.0, float(b.get("budget_usd") or 0)),
        })

    job_id_val = str(payload.get("job_id") or "").strip() or None
    normalized = {
        "schema_version": sv or "1.2",
        "job_id": job_id_val,
        "target_opportunity_id": opp_id,
        "belief_verdict": {
            "belief_id": belief_id,
            "verdict": verdict,
            "confidence_delta": conf_delta,
            "evidence_quotes": evidence_quotes,
            "source_urls": source_urls,
            "recommended_next_gap": rec_next_gap,
        } if has_verdict_payload else None,
        "opportunity_updates": updates or {},
        "new_opportunities": norm_new_opps,
        "suggested_links": norm_links,
        "evidence_atoms": norm_atoms,
        "suggested_validation_bets": norm_bets,
        "triggered_kill_criteria": norm_triggered_kc,
        "discovered_entities": norm_disc_ents,
        "discovered_resources": norm_disc_res,
        "equivalence_classes": norm_eq_classes,
        "circuit_flows": norm_circuit_flows,
        "idea_as_resource_assignments": norm_idea_as_res,
    }
    return {"ok": len(errors) == 0, "errors": errors, "warnings": warnings, "normalized": normalized}


def _claim_tokens(text: str) -> set[str]:
    words = re.findall(r"[a-z0-9]+", str(text or "").lower())
    return {w for w in words if len(w) >= 3 and w not in _STOPWORDS}


def _claim_polarity(text: str) -> int:
    words = set(re.findall(r"[a-z0-9]+", str(text or "").lower()))
    neg = len(words & _NEGATIVE_MARKERS)
    pos = len(words & _POSITIVE_MARKERS)
    if neg > pos:
        return -1
    if pos > neg:
        return 1
    return 0


def _extract_numbers(text: str) -> list[float]:
    nums: list[float] = []
    for m in re.finditer(r"(?<![a-z])\$?\s*([0-9]+(?:,[0-9]{3})*(?:\.[0-9]+)?)\s*(k|m|%)?", text.lower()):
        try:
            v = float(m.group(1).replace(",", ""))
            if m.group(2) == "k":
                v *= 1000.0
            elif m.group(2) == "m":
                v *= 1000000.0
            nums.append(v)
        except ValueError:
            continue
    return nums


def _has_upper_bound_clash(inc_claim: str, ex_claim: str) -> bool:
    bounds: list[float] = []
    for m in re.finditer(
        r"(?:under|below|less than|at most|<=|<|max(?:imum)?(?:\s+of)?)\s*(?:\$|€|£|\busd\b)\s*([0-9]+(?:,[0-9]{3})*(?:\.[0-9]+)?)\s*([km])?",
        str(ex_claim or "").lower(),
    ):
        try:
            b = float(m.group(1).replace(",", ""))
            if m.group(2) == "k":
                b *= 1000.0
            elif m.group(2) == "m":
                b *= 1000000.0
            bounds.append(b)
        except ValueError:
            continue
    if not bounds:
        return False
    inc_amounts: list[float] = []
    for m in re.finditer(
        r"(?:\$|€|£|\busd\b)\s*([0-9]+(?:,[0-9]{3})*(?:\.[0-9]+)?)\s*([km])?",
        str(inc_claim or "").lower(),
    ):
        try:
            v = float(m.group(1).replace(",", ""))
            if m.group(2) == "k":
                v *= 1000.0
            elif m.group(2) == "m":
                v *= 1000000.0
            inc_amounts.append(v)
        except ValueError:
            continue
    if not inc_amounts:
        return False
    return any(v > b for b in bounds for v in inc_amounts)


def detect_contradictions(
    incoming_atoms: list[dict[str, Any]],
    existing_atoms: list[dict[str, Any]],
    target_opportunity_id: str | None = None,
) -> list[dict[str, Any]]:
    """
    Detect explicit and implicit contradictions between incoming research claims
    and existing Verified/Assumed Evidence atoms.
    """
    existing_by_id = {str(e.get("id") or ""): e for e in existing_atoms if e.get("id")}
    findings: list[dict[str, Any]] = []
    seen_pairs: set[tuple[int, str]] = set()

    for idx, inc in enumerate(incoming_atoms):
        inc_claim = str(inc.get("claim") or "").strip()
        inc_cat = str(inc.get("category") or "demand").strip().lower()
        inc_stance = str(inc.get("stance") or "neutral").strip().lower()
        explicit_id = str(inc.get("contradictsId") or inc.get("contradicts_id") or "").strip()

        # 1. Explicit contradicts_id
        if explicit_id and explicit_id in existing_by_id:
            ex = existing_by_id[explicit_id]
            pair_key = (idx, ex["id"])
            if pair_key not in seen_pairs:
                seen_pairs.add(pair_key)
                findings.append({
                    "incomingIndex": idx,
                    "incomingClaim": inc_claim,
                    "existingId": ex["id"],
                    "existingClaim": ex["claim"],
                    "existingConfidence": ex["confidence"],
                    "severity": "HIGH" if ex["confidence"] == "Verified" else "WARN",
                    "reason": "Explicitly flagged via contradicts_id.",
                    "suggestedAction": "Review Verified collision" if ex["confidence"] == "Verified" else f"Flip existing {ex['confidence']} -> Contradicted",
                })

        # Filter relevant existing Verified/Assumed/Unknown atoms for implicit checks
        inc_toks = _claim_tokens(inc_claim)
        inc_pol = _claim_polarity(inc_claim)
        inc_nums = _extract_numbers(inc_claim)

        for ex in existing_atoms:
            ex_id = str(ex.get("id") or "")
            if not ex_id or ex.get("confidence") not in ("Verified", "Assumed", "Unknown"):
                continue
            if ex_id == str(inc.get("id") or ""):
                continue
            if target_opportunity_id:
                ex_opps = set(ex.get("opportunityIds") or []) | {str(ex.get("opportunityId") or "")}
                if target_opportunity_id not in ex_opps:
                    continue
            if str(ex.get("category") or "").lower() != inc_cat:
                continue

            pair_key = (idx, ex_id)
            if pair_key in seen_pairs:
                continue

            ex_toks = _claim_tokens(ex.get("claim") or "")
            overlap = inc_toks & ex_toks
            union = inc_toks | ex_toks
            jaccard = len(overlap) / max(1, len(union))
            enough_topic_overlap = len(overlap) >= 2 and jaccard >= 0.16

            if inc_stance == "refutes" and (enough_topic_overlap or len(overlap) >= 1):
                seen_pairs.add(pair_key)
                findings.append({
                    "incomingIndex": idx,
                    "incomingClaim": inc_claim,
                    "existingId": ex_id,
                    "existingClaim": ex["claim"],
                    "existingConfidence": ex["confidence"],
                    "severity": "HIGH" if ex["confidence"] == "Verified" else "WARN",
                    "reason": f"Incoming claim has stance='refutes' on overlapping '{inc_cat}' topic ({', '.join(sorted(overlap)[:4])}).",
                    "suggestedAction": "Review Verified collision" if ex["confidence"] == "Verified" else f"Flip existing {ex['confidence']} -> Contradicted",
                })
                continue

            if not enough_topic_overlap:
                continue

            ex_pol = _claim_polarity(ex.get("claim") or "")
            polarity_clash = (inc_pol != 0 and ex_pol != 0 and inc_pol != ex_pol) or (inc_pol == -1 and ex_pol == 0)

            ex_nums = _extract_numbers(ex.get("claim") or "")
            num_clash = False
            if inc_nums and ex_nums:
                hi = max(max(inc_nums), max(ex_nums))
                lo = min(min(inc_nums), min(ex_nums))
                if lo >= 0 and hi > max(1.0, lo) * 2.0:
                    num_clash = True
            upper_bound_clash = _has_upper_bound_clash(inc_claim, str(ex.get("claim") or ""))

            if polarity_clash or num_clash or upper_bound_clash:
                seen_pairs.add(pair_key)
                reason_bits = []
                if polarity_clash:
                    reason_bits.append("opposing polarity/negation")
                if num_clash:
                    reason_bits.append("divergent quantitative thresholds (>2x delta)")
                if upper_bound_clash:
                    reason_bits.append("exceeds upper-bound threshold")
                findings.append({
                    "incomingIndex": idx,
                    "incomingClaim": inc_claim,
                    "existingId": ex_id,
                    "existingClaim": ex["claim"],
                    "existingConfidence": ex["confidence"],
                    "severity": "HIGH" if ex["confidence"] == "Verified" else "WARN",
                    "reason": f"Same category '{inc_cat}' ({', '.join(sorted(overlap)[:4])}) with {' & '.join(reason_bits)}.",
                    "suggestedAction": "Review Verified collision" if ex["confidence"] == "Verified" else f"Flip existing {ex['confidence']} -> Contradicted",
                })

    return findings


def preview_gemini_ingestion(raw_text: str) -> dict[str, Any]:
    """Read-only parse, schema validation, contradiction detection, and MCDA delta preview."""
    extracted, ext_warnings = extract_json_block(raw_text)
    val = validate_gemini_response(extracted)
    warnings = list(ext_warnings) + list(val["warnings"])
    if not val["ok"]:
        return {
            "ok": False,
            "errors": val["errors"],
            "warnings": warnings,
            "preview": None,
        }

    norm = val["normalized"]
    opp_id = norm["target_opportunity_id"]
    new_opps = norm.get("new_opportunities") or []
    sugg_links = norm.get("suggested_links") or []
    ds = domain_service.get_decision_state()
    opp = next((o for o in ds["opportunities"] if o["id"] == opp_id), None) if opp_id else None
    if opp_id and opp is None and not any(no["id"] == opp_id for no in new_opps):
        return {
            "ok": False,
            "errors": [f"target_opportunity_id '{opp_id}' does not exist in workspace."],
            "warnings": warnings,
            "preview": None,
        }

    existing_ev = [
        e for e in ds["evidenceLedger"]
        if opp_id and (e["opportunityId"] == opp_id or opp_id in (e.get("opportunityIds") or []))
    ]
    contradictions = detect_contradictions(norm["evidence_atoms"], existing_ev, target_opportunity_id=opp_id or None)

    updates = norm["opportunity_updates"]
    before_scores = opp["scores"] if opp else {"personal_edge": 50, "market_pull": 50, "confidence": 0, "effort": 50}
    after_scores = dict(before_scores)
    flipped_ids = {c["existingId"] for c in contradictions if c["existingConfidence"] in ("Assumed", "Unknown")}
    if opp:
        state = db.read_state_readonly()
        cand = copy.deepcopy(next((c for c in state["candidates"] if c["id"] == opp_id), {}))
        sim_ev = copy.deepcopy(existing_ev)
        for e in sim_ev:
            if e["id"] in flipped_ids:
                e["confidence"] = "Contradicted"
        contradict_map = {c["incomingIndex"]: c["existingId"] for c in contradictions}
        for i, a in enumerate(norm["evidence_atoms"]):
            sim_a = copy.deepcopy(a)
            if i in contradict_map and not sim_a.get("contradictsId"):
                sim_a["contradictsId"] = contradict_map[i]
            idx_ex = next((k for k, x in enumerate(sim_ev) if x["id"] == sim_a["id"]), None)
            if idx_ex is not None:
                sim_ev[idx_ex] = sim_a
            else:
                sim_ev.append(sim_a)

        if "estimated_capital_usd" in updates:
            cand.setdefault("econ", {})["capex"] = float(updates["estimated_capital_usd"])
            cand["econ"]["initialInventory"] = 0
        if "required_weekly_hours" in updates:
            cand["requiredWeeklyHours"] = float(updates["required_weekly_hours"])
        if "payback_days" in updates:
            cand["paybackDays"] = int(updates["payback_days"])

        after_mcda = meta_loader.compute_opportunity_mcda(
            cand,
            self_graph=ds["selfGraph"],
            evidence_atoms=sim_ev,
            bets=[b for b in ds["validationBets"] if b["opportunityId"] == opp_id],
            profile=state.get("profile"),
            buyers=state.get("buyers"),
            experiments=state.get("experiments"),
        )
        after_scores = {
            "personal_edge": after_mcda["personal_edge"],
            "market_pull": after_mcda["market_pull"],
            "confidence": after_mcda["confidence"],
            "effort": after_mcda["effort"],
        }

    opp_title = opp["title"] if opp else (new_opps[0]["title"] if new_opps else "Cross-Portfolio Links & Patterns")
    triggered_kc_preview: list[dict[str, Any]] = []
    raw_trig_refs = norm.get("triggered_kill_criteria") or []
    if raw_trig_refs:
        opp_kcs = (opp.get("kill_criteria") or []) if opp else (
            [{"id": f"kc-{i + 1}", "criterion": c, "triggered": False} for i, c in enumerate(new_opps[0].get("kill_criteria") or [])]
            if new_opps else []
        )
        matched_indices: set[int] = set()
        for ref in raw_trig_refs:
            ref_s = str(ref or "").strip()
            ref_low = ref_s.lower()
            if not ref_low:
                continue
            matched_idx = None
            for kidx, kc in enumerate(opp_kcs):
                kid = str(kc.get("id") if isinstance(kc, dict) else f"kc-{kidx + 1}").strip()
                if kid.lower() == ref_low:
                    matched_idx = kidx
                    break
            if matched_idx is None:
                for kidx, kc in enumerate(opp_kcs):
                    crit = str(kc.get("criterion") if isinstance(kc, dict) else kc).strip()
                    if crit.lower() == ref_low:
                        matched_idx = kidx
                        break
            if matched_idx is None:
                m_idx = re.match(r"^(?:kc[-_\s]*)?(\d+)$", ref_low)
                if m_idx:
                    cand_idx = int(m_idx.group(1)) - 1
                    if 0 <= cand_idx < len(opp_kcs):
                        matched_idx = cand_idx
            if matched_idx is None and len(ref_low) >= 4:
                for kidx, kc in enumerate(opp_kcs):
                    crit = str(kc.get("criterion") if isinstance(kc, dict) else kc).strip()
                    if ref_low in crit.lower() or crit.lower() in ref_low:
                        matched_idx = kidx
                        break
            if matched_idx is not None and matched_idx not in matched_indices:
                matched_indices.add(matched_idx)
                kc_obj = opp_kcs[matched_idx]
                kid = str(kc_obj.get("id") if isinstance(kc_obj, dict) else f"kc-{matched_idx + 1}").strip()
                crit = str(kc_obj.get("criterion") if isinstance(kc_obj, dict) else kc_obj).strip()
                triggered_kc_preview.append({
                    "id": kid,
                    "criterion": crit,
                    "index": matched_idx,
                    "matchedRef": ref_s,
                })

    state_now = db.read_state_readonly()
    ex_ent_by_id = {str(e.get("id")): e for e in (state_now.get("entities") or []) if e.get("id")}
    ex_ent_by_key = {
        meta_loader.normalize_entity_key(str(e.get("name") or ""), str(e.get("role") or "Supplier")): str(e.get("id"))
        for e in (state_now.get("entities") or [])
        if e.get("id") and e.get("name")
    }
    ex_res_by_nkey = {
        str(r.get("normalizedKey") or ""): str(r.get("id"))
        for r in (state_now.get("resources") or [])
        if r.get("id")
    }
    ex_eq_by_nkey = {
        str(ec.get("normalizedKey") or ""): str(ec.get("id"))
        for ec in (state_now.get("equivalenceClasses") or [])
        if ec.get("id")
    }

    # Full workspace + incoming DAG cycle validation
    g_edges: list[tuple[str, str]] = []
    eq_members_map: dict[str, list[tuple[str, str]]] = {}
    eq_key_to_id: dict[str, str] = {}
    for ec in state_now.get("equivalenceClasses") or []:
        ecid = str(ec.get("id") or "").strip()
        if not ecid:
            continue
        eq_key_to_id[ecid] = ecid
        if ec.get("name"):
            eq_key_to_id[str(ec["name"]).strip().lower()] = ecid
        mems = [(str(m.get("memberType") or "entity"), str(m.get("memberId") or "")) for m in (ec.get("members") or []) if m.get("memberId")]
        eq_members_map[ecid] = mems
    for eq in norm.get("equivalence_classes") or []:
        eq_id_raw = str(eq.get("id") or "").strip()
        eq_nm_low = str(eq.get("name") or "").strip().lower()
        eq_resolved = eq_id_raw or eq_key_to_id.get(eq_nm_low) or f"__new_eq__:{eq_nm_low}"
        if eq_id_raw:
            eq_key_to_id[eq_id_raw] = eq_resolved
        if eq_nm_low:
            eq_key_to_id[eq_nm_low] = eq_resolved
        mems = list(eq_members_map.get(eq_resolved, []))
        for mid in eq.get("memberIdeaIds") or []:
            mems.append(("idea", str(mid)))
        for m in eq.get("members") or []:
            mems.append((str(m.get("memberType") or "entity"), str(m.get("memberId") or "")))
        eq_members_map[eq_resolved] = mems

    for sa in state_now.get("stageAssignments") or []:
        sa_iid = str(sa.get("ideaId") or "").strip()
        atype = str(sa.get("assigneeType") or "").strip().lower()
        aid = str(sa.get("assigneeId") or "").strip()
        eq_id = str(sa.get("equivalenceClassId") or "").strip()
        if atype == "idea" and aid and sa_iid:
            g_edges.append((aid, sa_iid))
        for peq in ([aid] if atype == "equivalence_class" and aid else []) + ([eq_id] if eq_id else []):
            resolved_peq = eq_key_to_id.get(peq, eq_key_to_id.get(peq.lower(), peq))
            for mt, mid in eq_members_map.get(resolved_peq, []):
                if mt == "idea" and mid and sa_iid:
                    g_edges.append((mid, sa_iid))

    fallback_target_opp = opp_id or (new_opps[0]["id"] if new_opps else "")
    for iar in norm.get("idea_as_resource_assignments") or []:
        tgt_i = iar.get("ideaId") or fallback_target_opp
        sub_i = iar.get("subIdeaId") or ""
        if tgt_i and sub_i:
            g_edges.append((sub_i, tgt_i))
        peq = str(iar.get("equivalenceClassId") or "").strip()
        if peq and tgt_i:
            resolved_peq = eq_key_to_id.get(peq, eq_key_to_id.get(peq.lower(), peq))
            for mt, mid in eq_members_map.get(resolved_peq, []):
                if mt == "idea" and mid:
                    g_edges.append((mid, tgt_i))

    for cf in [*(state_now.get("circuitFlows") or []), *(norm.get("circuit_flows") or [])]:
        cf_iid = str(cf.get("ideaId") or "").strip() or fallback_target_opp
        ft = str(cf.get("flowType") or "material").strip().lower()
        fnt = str(cf.get("fromNodeType") or "").strip().lower()
        fni = str(cf.get("fromNodeId") or "").strip()
        tnt = str(cf.get("toNodeType") or "").strip().lower()
        tni = str(cf.get("toNodeId") or "").strip()
        if fnt == "idea" and tnt == "idea" and fni and tni:
            g_edges.append((fni, tni))
        elif fnt == "idea" and fni and cf_iid and fni != cf_iid and ft != "revenue":
            g_edges.append((fni, cf_iid))

    cycle_path = meta_loader.find_idea_cycle_path(g_edges, None)
    if cycle_path:
        return {
            "ok": False,
            "errors": [f"Circular idea composition rejected: {' -> '.join(cycle_path)}"],
            "warnings": warnings,
            "preview": None,
        }

    resource_preview = {
        "entities": [
            {
                "name": de["name"],
                "role": de["role"],
                "matchAction": (
                    "UPDATE_EXISTING"
                    if (
                        (de.get("id") and de["id"] in ex_ent_by_id)
                        or meta_loader.normalize_entity_key(de["name"], de["role"]) in ex_ent_by_key
                    )
                    else "NEW"
                ),
                "existingId": (
                    de["id"]
                    if (de.get("id") and de["id"] in ex_ent_by_id)
                    else ex_ent_by_key.get(meta_loader.normalize_entity_key(de["name"], de["role"]), "")
                ),
                "capabilitiesCount": len(de.get("capabilities") or []),
                "needsCount": len(de.get("needs") or []),
                "stageUsagesCount": len(de.get("stageUsages") or []),
            }
            for de in (norm.get("discovered_entities") or [])
        ],
        "resources": [
            {
                "name": dr["name"],
                "category": dr["category"],
                "resourceDomain": dr["resourceDomain"],
                "unitCost": dr["unitCost"],
                "matchAction": (
                    "UPDATE_EXISTING"
                    if meta_loader.normalize_resource_key(dr["name"], dr["category"]) in ex_res_by_nkey
                    else "NEW"
                ),
            }
            for dr in (norm.get("discovered_resources") or [])
        ],
        "equivalenceClasses": [
            {
                "name": eq["name"],
                "domainKind": eq["domainKind"],
                "matchAction": (
                    "UPDATE_EXISTING"
                    if f"{eq['domainKind']}::{re.sub(r'[^a-z0-9]+', '-', eq['name'].lower()).strip('-')[:48] or 'pool'}" in ex_eq_by_nkey
                    else "NEW"
                ),
            }
            for eq in (norm.get("equivalence_classes") or [])
        ],
        "circuitFlows": [
            {
                "ideaId": cf.get("ideaId") or fallback_target_opp,
                "from": f"{cf['fromNodeType']}:{cf['fromNodeId']}",
                "to": f"{cf['toNodeType']}:{cf['toNodeId']}",
                "flowType": cf["flowType"],
                "stage": cf["stage"],
                "unitValueUsd": cf["unitValueUsd"],
                "latencyDays": cf["latencyDays"],
            }
            for cf in (norm.get("circuit_flows") or [])
        ],
        "ideaAsResourceAssignments": [
            {
                "ideaId": iar.get("ideaId") or fallback_target_opp,
                "subIdeaId": iar["subIdeaId"],
                "stage": iar["stage"],
            }
            for iar in (norm.get("idea_as_resource_assignments") or [])
        ],
    }

    return {
        "ok": True,
        "errors": [],
        "warnings": warnings,
        "preview": {
            "opportunityId": opp_id,
            "opportunityTitle": opp_title,
            "beforeScores": before_scores,
            "afterScores": after_scores,
            "incomingAtoms": norm["evidence_atoms"],
            "newOpportunities": new_opps,
            "suggestedLinks": sugg_links,
            "opportunityUpdates": updates,
            "suggestedBets": norm["suggested_validation_bets"],
            "contradictions": contradictions,
            "flippedAssumedIds": sorted(flipped_ids),
            "triggeredKillCriteria": triggered_kc_preview,
            "resourcePreview": resource_preview,
            "recommendKill": bool(updates.get("recommend_kill")),
            "recommendedKillReason": str(updates.get("recommended_kill_reason") or ""),
        },
        "normalizedPayload": norm,
    }


def commit_gemini_ingestion(
    raw_text_or_payload: str | dict[str, Any],
    apply_contradiction_flips: bool = True,
    create_bets: bool = True,
    actor: str = "gemini",
) -> dict[str, Any]:
    """Validate and atomically commit Gemini research output in a single SQLite transaction (rollback on error)."""
    if isinstance(raw_text_or_payload, str):
        prev_res = preview_gemini_ingestion(raw_text_or_payload)
    elif isinstance(raw_text_or_payload, dict):
        prev_res = preview_gemini_ingestion(json.dumps(raw_text_or_payload))
    else:
        raise ValueError("Payload must be raw string or JSON dict.")

    if not prev_res["ok"]:
        raise ValueError("; ".join(prev_res["errors"]))

    norm = prev_res["normalizedPayload"]
    preview = prev_res["preview"]
    opp_id = norm["target_opportunity_id"]
    act = db.normalize_actor(actor, default="gemini")
    verdict_obj = norm.get("belief_verdict")

    created_opps: list[str] = []
    created_links: list[dict[str, Any]] = []
    committed_atoms: list[dict[str, Any]] = []
    flipped_ids: list[str] = []
    created_bets: list[dict[str, Any]] = []
    updated_belief_id: str | None = None

    with db._DB_LOCK:
        db.init_db()
        state_before = db.read_state_readonly()
        profile_before = state_before.get("profile") or meta_loader.get_default_profile()
        meta_bundle = meta_loader.load_meta_bundle()
        cand_map = {str(c.get("id")): copy.deepcopy(c) for c in (state_before.get("candidates") or []) if c.get("id")}
        existing_thoughts = {str(t.get("id")): copy.deepcopy(t) for t in db.list_thoughts()}
        now = db.utc_now_iso()

        with db.get_connection() as conn:
            conn.execute("BEGIN IMMEDIATE;")
            try:
                opp_alias_map: dict[str, str] = {cid: cid for cid in cand_map}
                for idx, no in enumerate(norm.get("new_opportunities") or []):
                    kc_list = [{"id": f"kc-{i + 1}", "criterion": c, "triggered": False} for i, c in enumerate(no.get("kill_criteria") or [])]
                    oid_new, merged_cand, _ = domain_service.build_merged_candidate(
                        {
                            "id": no["id"],
                            "title": no["title"],
                            "problem_statement": no["problem_statement"],
                            "target_buyer": no["target_buyer"],
                            "track": no["track"],
                            "status": "exploring",
                            "capital_required": no["estimated_capital_usd"],
                            "required_weekly_hours": no["required_weekly_hours"],
                            "payback_days": no["payback_days"],
                            "kill_criteria": kc_list,
                            "leverage_tags": no.get("leverage_tags") or [],
                            "outputCapability": no.get("outputCapability") or "",
                            "outputDomain": no.get("outputDomain") or "",
                            "outputUnitCost": no.get("outputUnitCost"),
                        },
                        prev=cand_map.get(no["id"]),
                    )
                    db._upsert_idea_row(conn, merged_cand, sort_order=idx, now=now, profile=profile_before, meta=meta_bundle)
                    cand_map[oid_new] = merged_cand
                    opp_alias_map[no["id"]] = oid_new
                    created_opps.append(oid_new)
                    for src_tid in no.get("source_thought_ids") or []:
                        th_match = existing_thoughts.get(src_tid)
                        if th_match:
                            updated_th = {
                                **th_match,
                                "status": "promoted",
                                "promotedIdeaId": oid_new,
                                "linkedIdeaIds": list(dict.fromkeys([*(th_match.get("linkedIdeaIds") or []), oid_new])),
                            }
                            db._upsert_thought_row(conn, updated_th, now=now)
                            lk_id = db._upsert_idea_link_row(conn, {
                                "sourceType": "thought",
                                "sourceId": src_tid,
                                "targetType": "idea",
                                "targetId": oid_new,
                                "relation": "inspired_by",
                                "note": f"Synthesized by Gemini into '{no['title']}'",
                                "strength": 4,
                                "origin": "gemini",
                            }, now=now)
                            created_links.append({"id": lk_id})

                if not opp_id and created_opps:
                    opp_id = created_opps[0]

                contradict_map = {c["incomingIndex"]: c["existingId"] for c in preview["contradictions"]}
                synthetic_next_gap_ev_id = ""
                synthetic_next_gap_mode = ""
                workspace_ev_count = 0
                for i, atom in enumerate(norm["evidence_atoms"]):
                    is_synth_gap = bool(atom.get("_isSyntheticGap"))
                    to_save = {k: v for k, v in copy.deepcopy(atom).items() if not k.startswith("_")}
                    if (not to_save.get("opportunityId") or to_save.get("opportunityId") == db.WORKSPACE_EVIDENCE_OPP_ID) and opp_id:
                        to_save["opportunityId"] = opp_id
                        if not to_save.get("opportunityIds"):
                            to_save["opportunityIds"] = [opp_id]
                    if not to_save.get("opportunityId"):
                        to_save["opportunityId"] = db.WORKSPACE_EVIDENCE_OPP_ID
                        to_save["scope"] = "workspace"
                    if i in contradict_map and not to_save.get("contradictsId"):
                        to_save["contradictsId"] = contradict_map[i]
                    to_save["actor"] = act
                    saved_ev_id = db._upsert_evidence_row(conn, to_save, now=now, allow_workspace_scope=True)
                    to_save["id"] = saved_ev_id
                    if to_save.get("opportunityId") == db.WORKSPACE_EVIDENCE_OPP_ID:
                        workspace_ev_count += 1
                    committed_atoms.append(to_save)
                    if is_synth_gap and not synthetic_next_gap_ev_id:
                        synthetic_next_gap_ev_id = saved_ev_id
                        synthetic_next_gap_mode = str(to_save.get("evidenceMode") or "desk")

                # Apply direct belief verdict update when belief_id targets an existing Evidence atom
                if verdict_obj and verdict_obj.get("belief_id") and verdict_obj.get("verdict"):
                    bid = verdict_obj["belief_id"]
                    existing_b = next((e for e in db._list_evidence_from_conn(conn) if e["id"] == bid), None)
                    if existing_b:
                        v_str = verdict_obj["verdict"]
                        next_b_conf = "Verified" if v_str in ("supported", "verified") else ("Contradicted" if v_str in ("refuted", "contradicted") else existing_b["confidence"])
                        if next_b_conf == "Verified" and not (existing_b.get("sourceUrl") or verdict_obj.get("source_urls")):
                            next_b_conf = "Assumed"
                        b_patch = {
                            **existing_b,
                            "confidence": next_b_conf,
                            "sourceUrl": (verdict_obj.get("source_urls") or [existing_b.get("sourceUrl") or ""])[0],
                            "actor": act,
                        }
                        if next_b_conf == "Contradicted" and committed_atoms:
                            b_patch["contradictsId"] = committed_atoms[0]["id"]
                        db._upsert_evidence_row(conn, b_patch, now=now)
                        updated_belief_id = bid

                if apply_contradiction_flips and preview["flippedAssumedIds"]:
                    existing_all = db._list_evidence_from_conn(conn, opportunity_id=opp_id or None)
                    for ex_id in preview["flippedAssumedIds"]:
                        ex_atom = next((e for e in existing_all if e["id"] == ex_id), None)
                        if ex_atom and ex_atom["confidence"] in ("Assumed", "Unknown"):
                            matching_inc = next((c["incomingIndex"] for c in preview["contradictions"] if c["existingId"] == ex_id), None)
                            link_inc_id = committed_atoms[matching_inc]["id"] if matching_inc is not None and matching_inc < len(committed_atoms) else None
                            db._upsert_evidence_row(conn, {**ex_atom, "confidence": "Contradicted", "contradictsId": link_inc_id, "actor": act}, now=now)
                            flipped_ids.append(ex_id)

                updates = norm.get("opportunity_updates") or {}
                triggered_kc_ids: list[str] = []
                trig_preview = preview.get("triggeredKillCriteria") or []
                if opp_id and (
                    any(k in updates for k in ("problem_statement", "target_buyer", "kill_criteria_additions", "estimated_capital_usd", "required_weekly_hours", "payback_days"))
                    or trig_preview
                ):
                    cur_cand = cand_map.get(opp_id)
                    cur_kc_raw = list((cur_cand or {}).get("killCriteria") or [])
                    cur_kc: list[dict[str, Any]] = []
                    for kidx, x in enumerate(cur_kc_raw):
                        if isinstance(x, dict):
                            cur_kc.append({
                                "id": str(x.get("id") or f"kc-{kidx + 1}"),
                                "criterion": str(x.get("criterion") or "").strip(),
                                "triggered": bool(x.get("triggered")),
                            })
                        elif str(x).strip():
                            cur_kc.append({"id": f"kc-{kidx + 1}", "criterion": str(x).strip(), "triggered": False})

                    existing_kc_texts = {x["criterion"].lower() for x in cur_kc if x["criterion"]}
                    for add_kc in updates.get("kill_criteria_additions") or []:
                        txt = str(add_kc).strip()
                        if txt and txt.lower() not in existing_kc_texts:
                            cur_kc.append({"id": f"kc-{len(cur_kc) + 1}", "criterion": txt, "triggered": False})
                            existing_kc_texts.add(txt.lower())

                    trig_id_set = {str(t.get("id") or "").strip().lower() for t in trig_preview if t.get("id")}
                    trig_idx_set = {int(t["index"]) for t in trig_preview if isinstance(t.get("index"), int) and t["index"] >= 0}
                    for kidx, kc_item in enumerate(cur_kc):
                        if kidx in trig_idx_set or kc_item["id"].lower() in trig_id_set:
                            kc_item["triggered"] = True
                            if kc_item["id"] not in triggered_kc_ids:
                                triggered_kc_ids.append(kc_item["id"])

                    patch: dict[str, Any] = {"id": opp_id, "kill_criteria": cur_kc}
                    for k in ("problem_statement", "target_buyer", "estimated_capital_usd", "required_weekly_hours", "payback_days"):
                        if k in updates and updates[k] is not None:
                            if k == "estimated_capital_usd":
                                patch["capital_required"] = float(updates[k])
                            else:
                                patch[k] = updates[k]
                    _, merged_upd, _ = domain_service.build_merged_candidate(patch, prev=cur_cand)
                    db._upsert_idea_row(conn, merged_upd, sort_order=0, now=now, profile=profile_before, meta=meta_bundle)
                    cand_map[opp_id] = merged_upd

                # Commit v1.4 discovered equivalence classes, entities (+ capabilities/needs/stage usages), and standalone resources
                committed_eq_ids: list[str] = []
                committed_ent_ids: list[str] = []
                committed_res_ids: list[str] = []
                committed_cf_ids: list[str] = []
                committed_cap_count = 0
                committed_need_count = 0
                committed_sa_count = 0
                eq_alias_map: dict[str, str] = {}
                for ex_eq in state_before.get("equivalenceClasses") or []:
                    ex_id = str(ex_eq.get("id") or "").strip()
                    ex_nm = str(ex_eq.get("name") or "").strip().lower()
                    if ex_id:
                        eq_alias_map[ex_id] = ex_id
                    if ex_id and ex_nm:
                        eq_alias_map[ex_nm] = ex_id
                ent_alias_map: dict[str, str] = {}
                res_alias_map: dict[str, str] = {}
                valid_roles_set = set((meta_bundle.get("ecosystemRules") or {}).get("validRoles") or [])
                ex_ent_ids = {str(e.get("id")) for e in (state_before.get("entities") or []) if e.get("id")}
                ex_ent_by_nr = {
                    meta_loader.normalize_entity_key(str(e.get("name") or ""), str(e.get("role") or "Supplier")): str(e.get("id"))
                    for e in (state_before.get("entities") or [])
                    if e.get("id") and e.get("name")
                }

                pending_eq_members: list[tuple[str, dict[str, Any]]] = []
                for eq_obj in norm.get("equivalence_classes") or []:
                    orig_eq_id = str(eq_obj.get("id") or "").strip()
                    eq_nm_low = str(eq_obj.get("name") or "").strip().lower()
                    resolved_eq_payload = {
                        k: v
                        for k, v in eq_obj.items()
                        if k not in ("memberEntityIds", "memberResourceIds", "memberIdeaIds", "members")
                    }
                    if not orig_eq_id and eq_nm_low in eq_alias_map:
                        resolved_eq_payload["id"] = eq_alias_map[eq_nm_low]
                    saved_eq_id = db._upsert_equivalence_class_row(conn, resolved_eq_payload, now=now)
                    committed_eq_ids.append(saved_eq_id)
                    if orig_eq_id:
                        eq_alias_map[orig_eq_id] = saved_eq_id
                    if eq_nm_low:
                        eq_alias_map[eq_nm_low] = saved_eq_id
                    pending_eq_members.append((saved_eq_id, eq_obj))

                for de in norm.get("discovered_entities") or []:
                    orig_eid = str(de.get("id") or "").strip()
                    nr_key = meta_loader.normalize_entity_key(de["name"], de["role"])
                    if orig_eid and orig_eid in ex_ent_ids:
                        resolved_eid = orig_eid
                    elif nr_key in ex_ent_by_nr:
                        resolved_eid = ex_ent_by_nr[nr_key]
                    else:
                        resolved_eid = orig_eid or f"ent-{re.sub(r'[^a-z0-9]+', '-', de['name'].lower()).strip('-')[:36] or uuid.uuid4().hex[:8]}"
                    db._upsert_entity_row(conn, {**de, "id": resolved_eid}, now=now, valid_roles=valid_roles_set)
                    ex_ent_ids.add(resolved_eid)
                    ex_ent_by_nr[nr_key] = resolved_eid
                    committed_ent_ids.append(resolved_eid)
                    if orig_eid:
                        ent_alias_map[orig_eid] = resolved_eid
                    for raw_eq in de.get("equivalenceClassIds") or []:
                        mapped_eq = str(eq_alias_map.get(raw_eq) or eq_alias_map.get(raw_eq.lower()) or raw_eq or "").strip()
                        if mapped_eq:
                            db._upsert_equivalence_member_row(conn, mapped_eq, "entity", resolved_eid, now=now)
                    cap_id_by_name: dict[str, str] = {}
                    for cap in de.get("capabilities") or []:
                        mapped_eq = eq_alias_map.get(cap.get("equivalenceClassId") or "", cap.get("equivalenceClassId") or "")
                        cap_rid = str(cap.get("resourceId") or "").strip()
                        if not cap_rid and cap.get("resourceName"):
                            cap_rid = db._upsert_resource_row(
                                conn,
                                {
                                    "name": cap["resourceName"],
                                    "category": cap.get("category") or "component",
                                    "resourceDomain": cap.get("resourceDomain") or "",
                                    "equivalenceClassId": mapped_eq,
                                    "isStandalone": True,
                                },
                                now=now,
                            )
                        saved_cid = db._upsert_entity_capability_row(
                            conn,
                            {**cap, "entityId": resolved_eid, "direction": "provides", "resourceId": cap_rid, "equivalenceClassId": mapped_eq},
                            now=now,
                        )
                        cap_id_by_name[cap["name"].lower()] = saved_cid
                        committed_cap_count += 1
                    for nd in de.get("needs") or []:
                        mapped_eq = eq_alias_map.get(nd.get("equivalenceClassId") or "", nd.get("equivalenceClassId") or "")
                        db._upsert_entity_capability_row(
                            conn,
                            {**nd, "entityId": resolved_eid, "direction": "needs", "equivalenceClassId": mapped_eq},
                            now=now,
                        )
                        committed_need_count += 1
                    for su in de.get("stageUsages") or []:
                        su_opp = su.get("opportunityId") or opp_id
                        if su_opp and su_opp in cand_map:
                            mapped_eq = eq_alias_map.get(su.get("equivalenceClassId") or "", su.get("equivalenceClassId") or "")
                            cap_ref = cap_id_by_name.get(str(su.get("capabilityName") or "").lower(), "")
                            db._upsert_stage_assignment_row(
                                conn,
                                {
                                    "ideaId": su_opp,
                                    "stage": su["stage"],
                                    "sequenceStep": su.get("sequenceStep", 2),
                                    "assigneeType": "entity",
                                    "assigneeId": resolved_eid,
                                    "roleInStage": su.get("roleInStage") or de["role"],
                                    "relation": su.get("relation") or "",
                                    "capabilityId": cap_ref,
                                    "equivalenceClassId": mapped_eq,
                                    "isSwappable": su.get("isSwappable", True),
                                    "quantityOrScope": su.get("quantityOrScope") or "",
                                    "costEstimate": su.get("costEstimate") or 0,
                                    "notes": su.get("notes") or "",
                                },
                                now=now,
                            )
                            committed_sa_count += 1

                for dr in norm.get("discovered_resources") or []:
                    orig_rid = str(dr.get("id") or "").strip()
                    mapped_eq = eq_alias_map.get(dr.get("equivalenceClassId") or "", dr.get("equivalenceClassId") or "")
                    saved_rid = db._upsert_resource_row(
                        conn,
                        {**dr, "equivalenceClassId": mapped_eq, "isStandalone": True},
                        now=now,
                    )
                    committed_res_ids.append(saved_rid)
                    if orig_rid:
                        res_alias_map[orig_rid] = saved_rid
                    if mapped_eq:
                        db._upsert_equivalence_member_row(conn, mapped_eq, "resource", saved_rid, now=now)
                    for peid in dr.get("providerEntityIds") or []:
                        mapped_peid = ent_alias_map.get(peid, peid)
                        if mapped_peid in ex_ent_ids:
                            db._upsert_entity_capability_row(
                                conn,
                                {
                                    "entityId": mapped_peid,
                                    "direction": "provides",
                                    "name": dr["name"],
                                    "category": dr["category"],
                                    "resourceDomain": dr["resourceDomain"],
                                    "resourceId": saved_rid,
                                    "equivalenceClassId": mapped_eq,
                                    "specs": dr.get("spec") or "",
                                },
                                now=now,
                            )
                    for su in dr.get("stageUsages") or []:
                        su_opp = opp_alias_map.get(str(su.get("opportunityId") or ""), str(su.get("opportunityId") or "")) or opp_id
                        if su_opp and su_opp in cand_map:
                            db._upsert_stage_assignment_row(
                                conn,
                                {
                                    "ideaId": su_opp,
                                    "stage": su["stage"],
                                    "sequenceStep": 2,
                                    "assigneeType": "resource",
                                    "assigneeId": saved_rid,
                                    "roleInStage": su.get("expenseGroup") or dr["category"],
                                    "equivalenceClassId": mapped_eq,
                                    "isSwappable": su.get("isSwappable", True),
                                    "costEstimate": su.get("unitCost") or dr["unitCost"],
                                    "notes": su.get("notes") or "",
                                },
                                now=now,
                            )
                            committed_sa_count += 1

                def _resolve_node_id(ntype: str, nid: str) -> str:
                    if ntype == "idea":
                        return opp_alias_map.get(nid, nid)
                    if ntype == "entity":
                        return ent_alias_map.get(nid, nid)
                    if ntype == "resource":
                        return res_alias_map.get(nid, nid)
                    if ntype == "equivalence_class":
                        return eq_alias_map.get(nid, eq_alias_map.get(nid.lower(), nid))
                    return nid

                for saved_eq_id, eq_obj in pending_eq_members:
                    for idx_m, eid_m in enumerate(eq_obj.get("memberEntityIds") or []):
                        db._upsert_equivalence_member_row(conn, saved_eq_id, "entity", str(ent_alias_map.get(eid_m) or eid_m), rank_order=idx_m, now=now)
                    for idx_m, rid_m in enumerate(eq_obj.get("memberResourceIds") or []):
                        db._upsert_equivalence_member_row(conn, saved_eq_id, "resource", str(res_alias_map.get(rid_m) or rid_m), rank_order=idx_m, now=now)
                    for idx_m, iid_m in enumerate(eq_obj.get("memberIdeaIds") or []):
                        db._upsert_equivalence_member_row(conn, saved_eq_id, "idea", str(opp_alias_map.get(iid_m) or iid_m), rank_order=idx_m, now=now)
                    for idx_m, mem in enumerate(eq_obj.get("members") or []):
                        mtype = str(mem.get("memberType") or "entity")
                        mid_resolved = _resolve_node_id(mtype, str(mem.get("memberId") or ""))
                        db._upsert_equivalence_member_row(
                            conn,
                            saved_eq_id,
                            mtype,
                            mid_resolved,
                            rank_order=int(mem.get("rankOrder", idx_m)),
                            fit_note=str(mem.get("fitNote") or ""),
                            now=now,
                        )

                for iar in norm.get("idea_as_resource_assignments") or []:
                    target_iid = opp_alias_map.get(iar["ideaId"], iar["ideaId"]) or opp_id
                    sub_iid = opp_alias_map.get(iar["subIdeaId"], iar["subIdeaId"])
                    mapped_eq = eq_alias_map.get(iar.get("equivalenceClassId") or "", eq_alias_map.get(str(iar.get("equivalenceClassId") or "").lower(), iar.get("equivalenceClassId") or ""))
                    if target_iid and target_iid in cand_map:
                        db._upsert_stage_assignment_row(
                            conn,
                            {
                                "id": iar.get("id") or "",
                                "ideaId": target_iid,
                                "stage": iar["stage"],
                                "sequenceStep": iar.get("sequenceStep", 2),
                                "assigneeType": "idea",
                                "assigneeId": sub_iid,
                                "roleInStage": iar.get("roleInStage") or "",
                                "equivalenceClassId": mapped_eq,
                                "isSwappable": iar.get("isSwappable", True),
                                "costEstimate": iar.get("costEstimate", 0),
                                "notes": iar.get("notes") or "",
                            },
                            now=now,
                        )
                        committed_sa_count += 1

                for cf in norm.get("circuit_flows") or []:
                    cf_iid = opp_alias_map.get(cf["ideaId"], cf["ideaId"]) or opp_id
                    if cf_iid and cf_iid in cand_map:
                        saved_cf_id = db._upsert_circuit_flow_row(
                            conn,
                            {
                                **cf,
                                "ideaId": cf_iid,
                                "fromNodeId": _resolve_node_id(cf["fromNodeType"], cf["fromNodeId"]),
                                "toNodeId": _resolve_node_id(cf["toNodeType"], cf["toNodeId"]),
                            },
                            now=now,
                        )
                        committed_cf_ids.append(saved_cf_id)

                for lk in norm.get("suggested_links") or []:
                    src_id_m = _resolve_node_id(lk["sourceType"], lk["sourceId"])
                    tgt_id_m = _resolve_node_id(lk["targetType"], lk["targetId"])
                    lk_id = db._upsert_idea_link_row(
                        conn,
                        {**lk, "sourceId": src_id_m, "targetId": tgt_id_m, "origin": "gemini"},
                        now=now,
                    )
                    created_links.append({"id": lk_id})

                db.detect_idea_dag_cycle(conn)

                if create_bets and opp_id:
                    for b in norm.get("suggested_validation_bets") or []:
                        l_idx = b.get("linked_claim_index")
                        ev_id = ""
                        if isinstance(l_idx, int) and 0 <= l_idx < len(committed_atoms):
                            ev_id = committed_atoms[l_idx]["id"]
                        elif updated_belief_id:
                            ev_id = updated_belief_id
                        elif committed_atoms:
                            ev_id = committed_atoms[0]["id"]
                        dl = (dt.datetime.now(dt.UTC).date() + dt.timedelta(days=int(b.get("deadlineDays") or 5))).isoformat()
                        bet_id = db._upsert_validation_bet_row(
                            conn,
                            {
                                "opportunityId": opp_id,
                                "evidenceId": ev_id,
                                "hypothesis": b["hypothesis"],
                                "successMetric": b["successMetric"],
                                "timeBoxHours": b["timeBoxHours"],
                                "budgetUsd": b["budgetUsd"],
                                "deadline": dl,
                                "status": "planned",
                            },
                            now=now,
                        )
                        created_bets.append({"id": bet_id})

                db._record_agent_run_in_conn(
                    conn,
                    actor=act,
                    action="gemini_ingest",
                    dry_run=False,
                    affected_count=(
                        len(committed_atoms)
                        + len(flipped_ids)
                        + len(created_bets)
                        + len(created_opps)
                        + len(created_links)
                        + len(triggered_kc_ids)
                        + len(committed_ent_ids)
                        + len(committed_res_ids)
                        + len(committed_eq_ids)
                        + len(committed_cf_ids)
                    ),
                    summary=(
                        f"Ingested {len(committed_atoms)} Evidence atom(s), {len(created_opps)} new idea(s), {len(created_links)} link(s), "
                        f"{len(committed_ent_ids)} participant(s), {len(committed_res_ids)} resource(s), {len(committed_eq_ids)} swap pool(s), "
                        f"{len(committed_cf_ids)} circuit flow(s); flagged {len(preview['contradictions'])} contradiction(s)."
                    ),
                    details={
                        "opportunityId": opp_id,
                        "beliefId": updated_belief_id,
                        "evidenceIds": [a["id"] for a in committed_atoms],
                        "createdOpportunityIds": created_opps,
                        "createdLinkIds": [lnk["id"] for lnk in created_links],
                        "discoveredEntityIds": committed_ent_ids,
                        "discoveredResourceIds": committed_res_ids,
                        "equivalenceClassIds": committed_eq_ids,
                        "createdCircuitFlowIds": committed_cf_ids,
                        "contradictions": preview["contradictions"],
                        "flippedAssumedIds": flipped_ids,
                        "triggeredKillCriteria": triggered_kc_ids,
                    },
                    now=now,
                )
                conn.commit()
                db.export_snapshot(conn)
            except Exception:
                conn.rollback()
                raise

    ds = domain_service.get_decision_state()
    return {
        "ok": True,
        "commitSummary": {
            "opportunityId": opp_id,
            "updatedBeliefId": updated_belief_id,
            "committedEvidenceCount": len(committed_atoms),
            "workspaceEvidenceCount": workspace_ev_count,
            "createdEvidenceIds": [a["id"] for a in committed_atoms],
            "createdOpportunitiesCount": len(created_opps),
            "createdOpportunityIds": created_opps,
            "createdLinksCount": len(created_links),
            "createdLinkIds": [lnk["id"] for lnk in created_links],
            "contradictionsFlagged": len(preview["contradictions"]),
            "contradictions": preview["contradictions"],
            "flippedAssumedIds": flipped_ids,
            "triggeredKillCriteria": triggered_kc_ids,
            "createdBetsCount": len(created_bets),
            "createdBetIds": [b["id"] for b in created_bets],
            "discoveredEntitiesCount": len(committed_ent_ids),
            "discoveredEntityIds": committed_ent_ids,
            "discoveredResourcesCount": len(committed_res_ids),
            "discoveredResourceIds": committed_res_ids,
            "discoveredCapabilitiesCount": committed_cap_count,
            "discoveredNeedsCount": committed_need_count,
            "equivalenceClassesCount": len(committed_eq_ids),
            "equivalenceClassIds": committed_eq_ids,
            "stageAssignmentsCount": committed_sa_count,
            "circuitFlowsCount": len(committed_cf_ids),
            "createdCircuitFlowIds": committed_cf_ids,
            "syntheticNextGapEvidenceId": synthetic_next_gap_ev_id,
            "syntheticNextGapMode": synthetic_next_gap_mode,
            "recommendKill": preview["recommendKill"],
            "recommendedKillReason": preview["recommendedKillReason"],
            "beforeScores": preview["beforeScores"],
            "afterScores": next((o["scores"] for o in ds["opportunities"] if o["id"] == opp_id), preview["afterScores"]),
        },
        "decisionState": ds,
    }


def ingest_research_payload(
    raw_text_or_payload: str | dict[str, Any],
    dry_run: bool = False,
    apply_contradiction_flips: bool = True,
    create_bets: bool = True,
    actor: str = "gemini",
) -> dict[str, Any]:
    """Validate and optionally commit research output cleanly (used by POST /api/ingest/research & ./inbox/ watcher)."""
    raw_str = raw_text_or_payload if isinstance(raw_text_or_payload, str) else json.dumps(raw_text_or_payload)
    if dry_run:
        prev = preview_gemini_ingestion(raw_str)
        if not prev["ok"]:
            raise ValueError("; ".join(prev["errors"]))
        return {"ok": True, "dryRun": True, "preview": prev["preview"], "warnings": prev["warnings"]}
    return commit_gemini_ingestion(
        raw_str,
        apply_contradiction_flips=apply_contradiction_flips,
        create_bets=create_bets,
        actor=actor,
    )


def compile_thought_synthesis_prompt(
    thought_ids: list[str] | None = None,
    constraint_overrides: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Compile raw Thoughts + Founder Ground Realities, Interests & Anti-Goals into a Spark-to-Opportunity Gemini prompt."""
    ds = domain_service.get_decision_state(constraint_overrides=constraint_overrides or None)
    sg = ds.get("effectiveConstraints") or ds["selfGraph"]
    currency_symbol = meta_loader.get_currency_symbol()
    all_thoughts = ds.get("thoughts") or []
    sel_set = {str(x).strip() for x in (thought_ids or []) if str(x).strip()}
    chosen = [t for t in all_thoughts if (not sel_set or t["id"] in sel_set) and t["status"] != "archived"][:10]
    if not chosen:
        chosen = all_thoughts[:6]

    skills_str = ", ".join(str(x.get("name") or x) for x in (sg.get("verifiableSkills") or [])) or "None logged"
    interests_str = ", ".join(str(x.get("name") or x) for x in (sg.get("interests") or [])) or "None logged"
    anti_goals_str = ", ".join(str(x.get("name") or x) for x in (sg.get("antiGoals") or [])) or "None"
    ground_note = str(sg.get("groundRealitiesNote") or "").strip() or "None"

    th_lines = [
        f"  - [{t['id']}] ({t['kind']} · Energy {t['energyScore']}/5 · tags={','.join(t.get('tags') or [])}): {t['title']} — {t['body']}"
        for t in chosen
    ] or ["  - (No thoughts selected yet — generate 2 tailored opportunities aligned with the Founder Self-Graph.)"]

    existing_opps = [
        f"  - [{o['id']}] ({o['status']}): {o['title']}"
        for o in ds["opportunities"][:12]
    ] or ["  - (None yet)"]

    schema_obj = load_response_schema()
    first_tid = chosen[0]["id"] if chosen else "thought-1"
    rendered_tpl = prompt_templates.render_template(
        "synthesize_thoughts",
        {
            "currency_symbol": currency_symbol,
            "capital_ceiling": _format_amount_no_symbol(sg["capitalCeiling"], currency_symbol),
            "runway_months": sg["runwayMonths"],
            "weekly_hours": sg["weeklyHoursAvailable"],
            "payback_horizon_days": sg["paybackHorizonDays"],
            "risk_tolerance": sg["riskTolerance"],
            "skills": skills_str,
            "assets": ", ".join(str(x.get("name") or x) for x in (sg.get("ownedAssets") or [])) or "None logged",
            "social_agency": ", ".join(str(x.get("network") or x.get("name") or x) for x in (sg.get("socialAgency") or [])) or "None logged",
            "interests": interests_str,
            "anti_goals": anti_goals_str,
            "ground_realities_note": ground_note,
            "thought_count": len(chosen),
            "thoughts_block": "\n".join(th_lines),
            "existing_opps_block": "\n".join(existing_opps),
            "known_resources_block": _format_known_resources_block(),
            "circuit_continuity_block": _format_circuit_continuity_block(),
            "focus_subgraph_block": _format_focus_subgraph_block(),
            "first_thought_id": first_tid,
            "schema_block": json.dumps(schema_obj, ensure_ascii=False, indent=2),
        },
    )
    return {
        "ok": True,
        "mode": "thought_synthesis",
        "templatePath": rendered_tpl["path"],
        "thoughtCount": len(chosen),
        "schemaVersion": "1.5",
        "promptText": rendered_tpl["rendered"],
    }


def compile_pattern_synthesis_prompt(
    opportunity_ids: list[str] | None = None,
    constraint_overrides: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Compile multi-idea portfolio + existing cross-links + Graveyard lessons for Cross-Idea Pattern Discovery."""
    ds = domain_service.get_decision_state(constraint_overrides=constraint_overrides or None)
    sg = ds.get("effectiveConstraints") or ds["selfGraph"]
    currency_symbol = meta_loader.get_currency_symbol()
    sel_set = {str(x).strip() for x in (opportunity_ids or []) if str(x).strip()}
    opps = [o for o in ds["activeOpportunities"] if not sel_set or o["id"] in sel_set][:12]
    dead = ds["graveyard"][:6]
    links = ds.get("ideaLinks") or []

    opp_lines = [
        f"  - [{o['id']}] ({o['status']} · Fit={o['constraints']['passes']} · Edge={o['scores']['personal_edge']} · Pull={o['scores']['market_pull']} · Int={o['scores'].get('interest_fit', 50)}%): {o['title']} | Buyer: {o['target_buyer']}"
        for o in opps
    ] or ["  - (No active opportunities yet)"]
    dead_lines = [f"  - [KILLED {d['id']}]: {d['title']} -> Reason: {d['kill_reason']}" for d in dead] or ["  - (None)"]
    link_lines = [f"  - {lnk['sourceId']} --[{lnk['relation']}]--> {lnk['targetId']} ({lnk['note']})" for lnk in links[:12]] or ["  - (None)"]

    schema_obj = load_response_schema()
    rendered_tpl = prompt_templates.render_template(
        "analyze_patterns",
        {
            "currency_symbol": currency_symbol,
            "capital_ceiling": _format_amount_no_symbol(sg["capitalCeiling"], currency_symbol),
            "weekly_hours": sg["weeklyHoursAvailable"],
            "payback_horizon_days": sg["paybackHorizonDays"],
            "risk_tolerance": sg["riskTolerance"],
            "interests": ", ".join(str(x.get("name") or x) for x in (sg.get("interests") or [])) or "None",
            "anti_goals": ", ".join(str(x.get("name") or x) for x in (sg.get("antiGoals") or [])) or "None",
            "skills": ", ".join(str(x.get("name") or x) for x in (sg.get("verifiableSkills") or [])) or "None",
            "assets": ", ".join(str(x.get("name") or x) for x in (sg.get("ownedAssets") or [])) or "None",
            "social_agency": ", ".join(str(x.get("network") or x.get("name") or x) for x in (sg.get("socialAgency") or [])) or "None",
            "opportunity_count": len(opps),
            "portfolio_block": "\n".join(opp_lines),
            "existing_links_block": "\n".join(link_lines),
            "graveyard_block": "\n".join(dead_lines),
            "known_resources_block": _format_known_resources_block(),
            "circuit_continuity_block": _format_circuit_continuity_block(opportunity_ids=[o["id"] for o in opps] if opps else None),
            "focus_subgraph_block": _format_focus_subgraph_block(),
            "schema_block": json.dumps(schema_obj, ensure_ascii=False, indent=2),
        },
    )
    return {
        "ok": True,
        "mode": "pattern_synthesis",
        "templatePath": rendered_tpl["path"],
        "opportunityCount": len(opps),
        "schemaVersion": "1.5",
        "promptText": rendered_tpl["rendered"],
    }


def compile_custom_research_prompt(
    brief: str,
    opportunity_id: str | None = None,
    constraint_overrides: dict[str, Any] | None = None,
    focus_node_key: str | None = None,
    focus_subgraph_keys: list[str] | None = None,
) -> dict[str, Any]:
    """Compile a founder-authored custom research brief with active Self-Graph and optional Opportunity context."""
    clean_brief = str(brief or "").strip()
    if len(clean_brief) < 6:
        raise ValueError("Custom research brief must be at least 6 characters.")

    ds = domain_service.get_decision_state(constraint_overrides=constraint_overrides or None)
    sg = ds.get("effectiveConstraints") or ds["selfGraph"]
    currency_symbol = meta_loader.get_currency_symbol()

    cur_code = str(sg.get("currencyCode") or "USD").strip().upper()
    fx_rate = float(sg.get("fxRateToUsd") or 1.0)
    fx_note = (
        f"\n- **Display Currency:** `{cur_code}` (FX `{fx_rate:g} {cur_code} = 1 USD` — cite real local `{cur_code}` figures alongside USD equivalents in schema `*_usd` fields.)"
        if cur_code != "USD" and fx_rate > 0
        else ""
    )
    opp_block = (
        "- (Workspace-wide brief — no specific Opportunity ID locked. Standalone `evidence_atoms` without `target_opportunity_id` commit cleanly into Workspace Research Evidence, or you may link them to existing opportunity IDs / create `new_opportunities` if warranted.)"
        + fx_note
    )
    oid = str(opportunity_id or "").strip()
    if oid:
        opp = next((o for o in ds["opportunities"] if o["id"] == oid), None)
        if opp is None:
            raise KeyError(f"Opportunity '{oid}' not found.")
        opp_block = (
            f"- **Opportunity ID:** `{opp['id']}` — {opp['title']} (`{opp['status']}`)\n"
            f"- **Target Buyer:** {opp['target_buyer'] or 'Unspecified'}\n"
            f"- **Problem Statement:** {opp['problem_statement'] or opp.get('whatItIs') or 'Unspecified'}\n"
            f"- **Scores:** Pull={opp['scores']['market_pull']}, Edge={opp['scores']['personal_edge']}, Confidence={opp['scores']['confidence']}%"
        )

    schema_obj = load_response_schema()
    rendered_tpl = prompt_templates.render_template(
        "custom_research",
        {
            "currency_symbol": currency_symbol,
            "capital_ceiling": _format_amount_no_symbol(sg["capitalCeiling"], currency_symbol),
            "runway_months": sg["runwayMonths"],
            "weekly_hours": sg["weeklyHoursAvailable"],
            "payback_horizon_days": sg["paybackHorizonDays"],
            "risk_tolerance": sg["riskTolerance"],
            "skills": ", ".join(str(x.get("name") or x) if isinstance(x, dict) else str(x) for x in (sg.get("verifiableSkills") or [])) or "None logged",
            "assets": ", ".join(str(x.get("name") or x) if isinstance(x, dict) else str(x) for x in (sg.get("ownedAssets") or [])) or "None logged",
            "social_agency": ", ".join(str(x.get("network") or x.get("name") or x) if isinstance(x, dict) else str(x) for x in (sg.get("socialAgency") or [])) or "None logged",
            "interests": ", ".join(str(x.get("name") or x) if isinstance(x, dict) else str(x) for x in (sg.get("interests") or [])) or "None logged",
            "anti_goals": ", ".join(str(x.get("name") or x) if isinstance(x, dict) else str(x) for x in (sg.get("antiGoals") or [])) or "None",
            "ground_realities_note": str(sg.get("groundRealitiesNote") or "").strip() or "None",
            "target_opportunity_block": opp_block,
            "known_resources_block": _format_known_resources_block(),
            "circuit_continuity_block": _format_circuit_continuity_block(opportunity_ids=[oid] if oid else None),
            "focus_subgraph_block": _format_focus_subgraph_block(
                focus_node_key=focus_node_key,
                focus_subgraph_keys=focus_subgraph_keys,
            ),
            "research_brief": clean_brief,
            "schema_block": json.dumps(schema_obj, ensure_ascii=False, indent=2),
        },
    )
    return {
        "ok": True,
        "mode": "custom",
        "templatePath": rendered_tpl["path"],
        "opportunityId": oid,
        "schemaVersion": "1.5",
        "promptText": rendered_tpl["rendered"],
    }


def compile_autonomous_job_prompt(job: dict[str, Any]) -> str:
    """Freshly compile a job's inner prompt from live SQLite state and wrap it with autonomous_worker_preamble.md."""
    jtype = str(job.get("jobType") or job.get("job_type") or "research_gap").strip().lower()
    opp_id = str(job.get("opportunityId") or job.get("opportunity_id") or "").strip()
    ev_id = str(job.get("evidenceId") or job.get("evidence_id") or "").strip() or None
    th_ids = job.get("thoughtIds") or job.get("thought_ids") or []
    opp_ids = job.get("opportunityIds") or job.get("opportunity_ids") or []
    raw_params = job.get("params")
    params: dict[str, Any] = raw_params if isinstance(raw_params, dict) else {}

    inner_prompt = str(job.get("promptText") or job.get("prompt_text") or "").strip()
    try:
        if jtype in ("research_gap", "ask_gemini", "log_validation_bet") and opp_id:
            inner_prompt = compile_research_prompt(opp_id, focus_evidence_id=ev_id, mode=jtype)["promptText"]
        elif jtype == "synthesize_thoughts":
            inner_prompt = compile_thought_synthesis_prompt(thought_ids=th_ids or None)["promptText"]
        elif jtype == "analyze_patterns":
            inner_prompt = compile_pattern_synthesis_prompt(opportunity_ids=opp_ids or None)["promptText"]
        elif jtype == "custom":
            brief = str(params.get("customBrief") or params.get("brief") or job.get("title") or "").strip()
            if brief:
                focus_node_k = str(params.get("focusNodeKey") or params.get("focus_node_key") or "").strip() or None
                raw_sub_k = params.get("focusSubgraphKeys") or params.get("focus_subgraph_keys")
                focus_sub_k = [str(x).strip() for x in raw_sub_k if str(x).strip()] if isinstance(raw_sub_k, list) else None
                inner_prompt = compile_custom_research_prompt(
                    brief,
                    opportunity_id=opp_id or None,
                    focus_node_key=focus_node_k,
                    focus_subgraph_keys=focus_sub_k,
                )["promptText"]
        elif jtype == "gap_6d_shard":
            inner_prompt = str(params.get("workerPrompt") or inner_prompt or "").strip()
    except Exception:
        if not inner_prompt:
            raise

    jid = str(job.get("id") or "job-unknown")
    wrapped = prompt_templates.render_template(
        "autonomous_worker_preamble",
        {
            "job_id": jid,
            "lease_token": str(job.get("leaseToken") or job.get("lease_token") or "(none — use Connected Folders Path B)"),
            "job_type": jtype,
            "chain_depth": int(cd_raw) if (cd_raw := job.get("chainDepth") if job.get("chainDepth") is not None else job.get("chain_depth", 0)) is not None else 0,
            "target_runner": str(job.get("targetRunner") or job.get("target_runner") or "gemini_app"),
            "output_filename": f"{jid}_result.md",
            "inner_prompt": inner_prompt,
        },
        fallback_body=inner_prompt,
    )
    return wrapped["rendered"]
