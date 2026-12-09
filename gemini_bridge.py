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

APP_DIR = Path(__file__).resolve().parent
RESPONSE_SCHEMA_PATH = APP_DIR / "meta" / "schemas" / "gemini_research_response.schema.json"

VALID_CATEGORIES = set(domain_service.VALID_EVIDENCE_CATEGORIES)
VALID_CONFIDENCES = set(domain_service.VALID_EVIDENCE_CONFIDENCES)
VALID_MODES = set(domain_service.VALID_EVIDENCE_MODES)
VALID_STANCES = {"supports", "refutes", "neutral"}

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


def compile_research_prompt(opportunity_id: str, focus_evidence_id: str | None = None) -> dict[str, Any]:
    """Compile a structured Context-In / Schema-Out research prompt for Gemini."""
    ds = domain_service.get_decision_state()
    opp = next((o for o in ds["opportunities"] if o["id"] == opportunity_id), None)
    if opp is None:
        raise KeyError(f"Opportunity '{opportunity_id}' not found.")

    sg = ds["selfGraph"]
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
        marker = " <<< PRIMARY FOCUS GAP" if (focus_evidence_id and e["id"] == focus_evidence_id) else ""
        gap_lines.append(
            f"  - [{e['id']}] [{e['confidence']} · Risk {e['riskWeight']}/5 · Mode={e['evidenceMode']} · Cat={e['category']}]: {e['claim']}{marker}"
        )
    if not gap_lines:
        gap_lines.append("  - No logged gaps yet — audit the riskiest demand, pricing, and regulatory kill conditions.")

    schema_obj = load_response_schema()
    schema_str = json.dumps(schema_obj, ensure_ascii=False, indent=2)

    prompt = "\n".join([
        "# Aibo (Partner #1) — Adversarial Gap-Driven Research Request",
        "",
        "## Your Mission",
        "Investigate the target gap(s) below using grounded web research and first-principles economics. ",
        "Seek **disconfirming evidence first** before confirming optimism. Every factual claim you mark as `Verified` MUST include a real, verifiable `source_url`. ",
        "If your findings contradict any existing `Verified` or `Assumed` claim listed below, explicitly set `contradicts_id` and `stance: \"refutes\"`.",
        "",
        "## 1. Founder Self-Graph (Hard Constraints & Leverage)",
        f"- **Capital Ceiling:** ${sg['capitalCeiling']:,.0f}",
        f"- **Runway:** {sg['runwayMonths']} months",
        f"- **Weekly Hours Available:** {sg['weeklyHoursAvailable']} hrs/wk",
        f"- **Max Payback Horizon:** {sg['paybackHorizonDays']} days",
        f"- **Risk Tolerance:** {sg['riskTolerance']}",
        f"- **Verifiable Skills:** {skills_str}",
        f"- **Owned Assets:** {assets_str}",
        f"- **Social Agency / Distribution Access:** {agency_str}",
        f"- **Personal Interests & Curiosity Domains:** {interests_str}",
        f"- **Anti-Goals / Non-Negotiables (AVOID):** {anti_goals_str}",
        f"- **Ground Realities Note:** {ground_note}",
        "",
        "## 2. Target Opportunity Node",
        f"- **ID:** `{opp['id']}`",
        f"- **Title:** {opp['title']}",
        f"- **Status:** `{opp['status']}` | **Pull:** `{opp['scores']['market_pull']}` | **Edge:** `{opp['scores']['personal_edge']}` | **Interest Fit:** `{opp['scores'].get('interest_fit', 50)}%` | **Confidence:** `{opp['scores']['confidence']}%`",
        f"- **Target Buyer:** {opp['target_buyer'] or 'Unspecified'}",
        f"- **Problem Statement:** {opp['problem_statement'] or opp.get('whatItIs') or 'Unspecified'}",
        f"- **Estimated Capital / Weekly Hours / Payback:** ${opp['capital_required']:,.0f} / {opp['required_weekly_hours']}h/wk / {opp['payback_days']}d",
        "- **Explicit Kill Criteria (Falsification Thresholds):**",
        *kc_lines,
        "",
        "## 3. Existing Evidence & Cross-Links Context",
        "### Linked Opportunities & Thoughts:",
        *link_lines,
        "",
        "### Already Verified Facts (Do Not Rediscover):",
        *verified_lines,
        "",
        "### Target Unknown / Assumed / Contradicted Gaps to Resolve:",
        *gap_lines,
        "",
        "## 4. Required Output Contract (Strict Fenced JSON)",
        "Brief markdown rationale is fine above the block, and **at the end emit exactly ONE fenced ```json code block** conforming strictly to this schema:",
        "```json",
        schema_str,
        "```",
    ])

    return {
        "ok": True,
        "opportunityId": opportunity_id,
        "focusEvidenceId": focus_evidence_id,
        "gapCount": len(gaps),
        "schemaVersion": str(schema_obj.get("properties", {}).get("schema_version", {}).get("const") or "1.0"),
        "promptText": prompt,
    }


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


def validate_gemini_response(payload: dict[str, Any]) -> dict[str, Any]:
    """Validate an extracted Gemini payload against the research response schema."""
    errors: list[str] = []
    warnings: list[str] = []

    if not isinstance(payload, dict):
        return {"ok": False, "errors": ["Root payload must be a JSON object."], "warnings": [], "normalized": None}

    sv = str(payload.get("schema_version") or "").strip()
    if sv and sv not in ("1.0", "1.1"):
        errors.append(f"Unsupported schema_version '{sv}' (expected '1.0' or '1.1').")
    elif not sv:
        warnings.append("Missing schema_version; defaulting to '1.1'.")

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
        norm_links.append({
            "sourceType": str(lk.get("source_type") or "idea").strip().lower(),
            "sourceId": src_id,
            "targetType": str(lk.get("target_type") or "idea").strip().lower(),
            "targetId": tgt_id,
            "relation": rel,
            "note": str(lk.get("note") or "").strip(),
            "strength": max(1, min(5, int(lk.get("strength") or 3))),
        })

    opp_id = str(payload.get("target_opportunity_id") or "").strip()
    if not opp_id and not norm_new_opps and not norm_links:
        errors.append("Missing required 'target_opportunity_id' (unless providing new_opportunities or suggested_links).")

    atoms = payload.get("evidence_atoms")
    if atoms is None:
        atoms = []
    if not isinstance(atoms, list) or (len(atoms) == 0 and not norm_new_opps and not norm_links):
        errors.append("'evidence_atoms' must be a non-empty array.")
        atoms = []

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
        rw_raw = a.get("risk_weight")
        if isinstance(rw_raw, bool) or not isinstance(rw_raw, (int, float)) or int(rw_raw) < 1 or int(rw_raw) > 5:
            errors.append(f"evidence_atoms[{idx}].risk_weight '{rw_raw}' must be integer 1..5.")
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
        src_url = str(a.get("source_url") or "").strip()
        if conf == "Verified" and not src_url:
            warnings.append(f"evidence_atoms[{idx}] marked Verified without source_url — downgraded recommendation to Assumed unless sourced.")
        if src_url and not re.match(r"^https?://", src_url, flags=re.IGNORECASE):
            errors.append(f"evidence_atoms[{idx}].source_url must start with http:// or https://.")

        norm_atoms.append({
            "id": str(a.get("id") or f"ev-gem-{uuid.uuid4().hex[:8]}").strip(),
            "opportunityId": opp_id or (norm_new_opps[0]["id"] if norm_new_opps else ""),
            "opportunityIds": [str(x).strip() for x in (a.get("opportunity_ids") or []) if str(x).strip()] or ([opp_id] if opp_id else ([norm_new_opps[0]["id"]] if norm_new_opps else [])),
            "claim": claim,
            "category": cat,
            "confidence": conf,
            "riskWeight": rw,
            "evidenceMode": mode,
            "sourceUrl": src_url,
            "contradictsId": str(a.get("contradicts_id")).strip() if a.get("contradicts_id") else None,
            "stance": stance,
            "killCriterionIndex": int(a.get("kill_criterion_index") if a.get("kill_criterion_index") is not None else -1),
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

    normalized = {
        "schema_version": sv or "1.1",
        "target_opportunity_id": opp_id,
        "opportunity_updates": updates or {},
        "new_opportunities": norm_new_opps,
        "suggested_links": norm_links,
        "evidence_atoms": norm_atoms,
        "suggested_validation_bets": norm_bets,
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
    for m in re.finditer(r"(?<![a-z])\$?\s*([0-9]+(?:\.[0-9]+)?)\s*(k|%)?", text.lower()):
        try:
            v = float(m.group(1))
            if m.group(2) == "k":
                v *= 1000.0
            nums.append(v)
        except ValueError:
            continue
    return nums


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
                    "suggestedAction": "Review Verified collision" if ex["confidence"] == "Verified" else "Flip existing Assumed -> Contradicted",
                })

        # Filter relevant existing Verified/Assumed atoms for implicit checks
        inc_toks = _claim_tokens(inc_claim)
        inc_pol = _claim_polarity(inc_claim)
        inc_nums = _extract_numbers(inc_claim)

        for ex in existing_atoms:
            ex_id = str(ex.get("id") or "")
            if not ex_id or ex.get("confidence") not in ("Verified", "Assumed"):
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
                    "suggestedAction": "Review Verified collision" if ex["confidence"] == "Verified" else "Flip existing Assumed -> Contradicted",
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

            if polarity_clash or num_clash:
                seen_pairs.add(pair_key)
                reason_bits = []
                if polarity_clash:
                    reason_bits.append("opposing polarity/negation")
                if num_clash:
                    reason_bits.append("divergent quantitative thresholds (>2x delta)")
                findings.append({
                    "incomingIndex": idx,
                    "incomingClaim": inc_claim,
                    "existingId": ex_id,
                    "existingClaim": ex["claim"],
                    "existingConfidence": ex["confidence"],
                    "severity": "HIGH" if ex["confidence"] == "Verified" else "WARN",
                    "reason": f"Same category '{inc_cat}' ({', '.join(sorted(overlap)[:4])}) with {' & '.join(reason_bits)}.",
                    "suggestedAction": "Review Verified collision" if ex["confidence"] == "Verified" else "Flip existing Assumed -> Contradicted",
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
    flipped_ids = {c["existingId"] for c in contradictions if c["existingConfidence"] == "Assumed"}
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
    """Validate and atomically commit Gemini research output + flagged contradictions into SQLite."""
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

    created_opps: list[dict[str, Any]] = []
    created_links: list[dict[str, Any]] = []
    for no in norm.get("new_opportunities") or []:
        kc_list = [{"id": f"kc-{i + 1}", "criterion": c, "triggered": False} for i, c in enumerate(no.get("kill_criteria") or [])]
        saved_new = domain_service.upsert_opportunity(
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
            },
            actor=act,
        )
        created_opps.append(saved_new["opportunity"])
        for src_tid in no.get("source_thought_ids") or []:
            th_match = next((t for t in db.list_thoughts() if t["id"] == src_tid), None)
            if th_match:
                db.upsert_thought({
                    **th_match,
                    "status": "promoted",
                    "promotedIdeaId": no["id"],
                    "linkedIdeaIds": list(dict.fromkeys([*(th_match.get("linkedIdeaIds") or []), no["id"]])),
                })
                lk_res = domain_service.upsert_idea_link({
                    "sourceType": "thought",
                    "sourceId": src_tid,
                    "targetType": "idea",
                    "targetId": no["id"],
                    "relation": "inspired_by",
                    "note": f"Synthesized by Gemini into '{no['title']}'",
                    "strength": 4,
                    "origin": "gemini",
                }, actor=act)
                created_links.append(lk_res["link"])

    if not opp_id and created_opps:
        opp_id = created_opps[0]["id"]

    contradict_map = {c["incomingIndex"]: c["existingId"] for c in preview["contradictions"]}
    committed_atoms: list[dict[str, Any]] = []
    for i, atom in enumerate(norm["evidence_atoms"]):
        to_save = copy.deepcopy(atom)
        if not to_save.get("opportunityId") and opp_id:
            to_save["opportunityId"] = opp_id
            if not to_save.get("opportunityIds"):
                to_save["opportunityIds"] = [opp_id]
        if i in contradict_map and not to_save.get("contradictsId"):
            to_save["contradictsId"] = contradict_map[i]
        res = domain_service.upsert_evidence(to_save, actor=act, auto_detect_contradictions=False)
        committed_atoms.append(res["evidence"])

    flipped_ids: list[str] = []
    if apply_contradiction_flips and preview["flippedAssumedIds"] and opp_id:
        existing_all = db.list_evidence(opp_id)
        for ex_id in preview["flippedAssumedIds"]:
            ex_atom = next((e for e in existing_all if e["id"] == ex_id), None)
            if ex_atom and ex_atom["confidence"] == "Assumed":
                matching_inc = next((c["incomingIndex"] for c in preview["contradictions"] if c["existingId"] == ex_id), None)
                link_inc_id = committed_atoms[matching_inc]["id"] if matching_inc is not None and matching_inc < len(committed_atoms) else None
                db.upsert_evidence({**ex_atom, "confidence": "Contradicted", "contradictsId": link_inc_id, "actor": act})
                flipped_ids.append(ex_id)

    updates = norm.get("opportunity_updates") or {}
    if opp_id and any(k in updates for k in ("problem_statement", "target_buyer", "kill_criteria_additions", "estimated_capital_usd", "required_weekly_hours", "payback_days")):
        state = db.read_state_readonly()
        cur_cand = next((c for c in state["candidates"] if c["id"] == opp_id), None)
        cur_kc = list((cur_cand or {}).get("killCriteria") or [])
        existing_kc_texts = {
            str(x.get("criterion") if isinstance(x, dict) else x).strip().lower()
            for x in cur_kc
        }
        for add_kc in updates.get("kill_criteria_additions") or []:
            txt = str(add_kc).strip()
            if txt and txt.lower() not in existing_kc_texts:
                cur_kc.append({"id": f"kc-{len(cur_kc) + 1}", "criterion": txt, "triggered": False})
                existing_kc_texts.add(txt.lower())
        patch: dict[str, Any] = {"id": opp_id, "kill_criteria": cur_kc}
        for k in ("problem_statement", "target_buyer", "estimated_capital_usd", "required_weekly_hours", "payback_days"):
            if k in updates and updates[k] is not None:
                if k == "estimated_capital_usd":
                    patch["capital_required"] = float(updates[k])
                else:
                    patch[k] = updates[k]
        domain_service.upsert_opportunity(patch, actor=act)

    for lk in norm.get("suggested_links") or []:
        try:
            lk_res = domain_service.upsert_idea_link({**lk, "origin": "gemini"}, actor=act)
            created_links.append(lk_res["link"])
        except ValueError:
            continue

    created_bets: list[dict[str, Any]] = []
    if create_bets and opp_id:
        for b in norm.get("suggested_validation_bets") or []:
            l_idx = b.get("linked_claim_index")
            ev_id = ""
            if isinstance(l_idx, int) and 0 <= l_idx < len(committed_atoms):
                ev_id = committed_atoms[l_idx]["id"]
            elif committed_atoms:
                ev_id = committed_atoms[0]["id"]
            dl = (dt.date.today() + dt.timedelta(days=int(b.get("deadlineDays") or 5))).isoformat()
            bet_res = domain_service.upsert_validation_bet(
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
                actor=act,
            )
            created_bets.append(bet_res["bet"])

    db.record_agent_run(
        actor=act,
        action="gemini_ingest",
        dry_run=False,
        affected_count=len(committed_atoms) + len(flipped_ids) + len(created_bets) + len(created_opps) + len(created_links),
        summary=(
            f"Ingested {len(committed_atoms)} Evidence atom(s), {len(created_opps)} new idea(s), {len(created_links)} link(s); "
            f"flagged {len(preview['contradictions'])} contradiction(s)."
        ),
        details={
            "opportunityId": opp_id,
            "evidenceIds": [a["id"] for a in committed_atoms],
            "createdOpportunityIds": [o["id"] for o in created_opps if o],
            "createdLinkIds": [l["id"] for l in created_links],
            "contradictions": preview["contradictions"],
            "flippedAssumedIds": flipped_ids,
        },
    )

    ds = domain_service.get_decision_state()
    return {
        "ok": True,
        "commitSummary": {
            "opportunityId": opp_id,
            "committedEvidenceCount": len(committed_atoms),
            "createdOpportunitiesCount": len(created_opps),
            "createdLinksCount": len(created_links),
            "contradictionsFlagged": len(preview["contradictions"]),
            "flippedAssumedIds": flipped_ids,
            "createdBetsCount": len(created_bets),
            "recommendKill": preview["recommendKill"],
            "recommendedKillReason": preview["recommendedKillReason"],
            "afterScores": next((o["scores"] for o in ds["opportunities"] if o["id"] == opp_id), preview["afterScores"]),
        },
        "decisionState": ds,
    }


def compile_thought_synthesis_prompt(thought_ids: list[str] | None = None) -> dict[str, Any]:
    """Compile raw Thoughts + Founder Ground Realities, Interests & Anti-Goals into a Spark-to-Opportunity Gemini prompt."""
    ds = domain_service.get_decision_state()
    sg = ds["selfGraph"]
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
    prompt = "\n".join([
        "# Aibo — Spark-to-Opportunity Synthesis & Pattern Structuring Request",
        "",
        "## Your Mission",
        "Turn the founder's raw thoughts below into **1–2 realistic, testable Opportunity Nodes** (`new_opportunities`) grounded in their real budget, hours, skills, and personal interests—while strictly avoiding all Anti-Goals.",
        "Also connect each synthesized idea back to its inspiration thought (`suggested_links`) and surface the biggest initial `evidence_atoms` to test first.",
        "",
        "## 1. Founder Self-Graph (Ground Realities, Interests & Anti-Goals)",
        f"- **Capital Ceiling:** ${sg['capitalCeiling']:,.0f} | **Runway:** {sg['runwayMonths']}m | **Hours:** {sg['weeklyHoursAvailable']}h/wk | **Payback:** <= {sg['paybackHorizonDays']}d",
        f"- **Skills:** {skills_str}",
        f"- **Personal Interests:** {interests_str}",
        f"- **Anti-Goals (DO NOT PROPOSE):** {anti_goals_str}",
        f"- **Ground Realities Note:** {ground_note}",
        "",
        "## 2. Raw Thoughts / Sparks to Synthesize",
        *th_lines,
        "",
        "## 3. Existing Ideas in Workspace (Cross-Link if Related / Do Not Duplicate)",
        *existing_opps,
        "",
        "## 4. Required Output (Strict Fenced JSON v1.1)",
        "End with **exactly ONE fenced ```json block** populating `new_opportunities`, `evidence_atoms`, `suggested_links`, and `suggested_validation_bets` conforming to:",
        "```json",
        json.dumps(schema_obj, ensure_ascii=False, indent=2),
        "```",
    ])
    return {
        "ok": True,
        "mode": "thought_synthesis",
        "thoughtCount": len(chosen),
        "schemaVersion": "1.1",
        "promptText": prompt,
    }


def compile_pattern_synthesis_prompt(opportunity_ids: list[str] | None = None) -> dict[str, Any]:
    """Compile multi-idea portfolio + existing cross-links + Graveyard lessons for Cross-Idea Pattern Discovery."""
    ds = domain_service.get_decision_state()
    sg = ds["selfGraph"]
    sel_set = {str(x).strip() for x in (opportunity_ids or []) if str(x).strip()}
    opps = [o for o in ds["activeOpportunities"] if not sel_set or o["id"] in sel_set][:12]
    dead = ds["graveyard"][:6]
    links = ds.get("ideaLinks") or []
    pat = ds.get("patternSummary") or {}

    opp_lines = [
        f"  - [{o['id']}] ({o['status']} · Fit={o['constraints']['passes']} · Edge={o['scores']['personal_edge']} · Pull={o['scores']['market_pull']} · Int={o['scores'].get('interest_fit', 50)}%): {o['title']} | Buyer: {o['target_buyer']}"
        for o in opps
    ] or ["  - (No active opportunities yet)"]
    dead_lines = [f"  - [KILLED {d['id']}]: {d['title']} -> Reason: {d['kill_reason']}" for d in dead] or ["  - (None)"]
    link_lines = [f"  - {l['sourceId']} --[{l['relation']}]--> {l['targetId']} ({l['note']})" for l in links[:12]] or ["  - (None)"]
    themes_str = ", ".join(f"{t['theme']} ({t['count']})" for t in (pat.get("recurringThemes") or [])[:8]) or "None"

    schema_obj = load_response_schema()
    prompt = "\n".join([
        "# Aibo — Cross-Idea Pattern & Portfolio Leverage Analysis",
        "",
        "## Your Mission",
        "Analyze the founder's active opportunities, buried Graveyard lessons, recurring themes, Interests, and Ground Realities below.",
        "1. Spot hidden **synergies, shared buyer channels, shared technical engines, or sequential stepping stones** (`suggested_links`).",
        "2. Recommend whether combining two ideas creates a stronger wedge (`new_opportunities` optional) and output sharp portfolio-level `evidence_atoms` / `suggested_validation_bets`.",
        "",
        "## 1. Self-Graph Snapshot",
        f"- **Limits:** ${sg['capitalCeiling']:,.0f} | {sg['weeklyHoursAvailable']}h/wk | <= {sg['paybackHorizonDays']}d payback",
        f"- **Interests:** {', '.join(str(x.get('name') or x) for x in (sg.get('interests') or [])) or 'None'}",
        f"- **Anti-Goals:** {', '.join(str(x.get('name') or x) for x in (sg.get('antiGoals') or [])) or 'None'}",
        f"- **Detected Themes:** {themes_str}",
        "",
        "## 2. Active Opportunities",
        *opp_lines,
        "",
        "## 3. Existing Cross-Links",
        *link_lines,
        "",
        "## 4. Graveyard Lessons (Never Repeat)",
        *dead_lines,
        "",
        "## 5. Required Output (Strict Fenced JSON v1.1)",
        "End with **exactly ONE fenced ```json block** populating `suggested_links`, `evidence_atoms`, and optional `new_opportunities` conforming to:",
        "```json",
        json.dumps(schema_obj, ensure_ascii=False, indent=2),
        "```",
    ])
    return {
        "ok": True,
        "mode": "pattern_synthesis",
        "opportunityCount": len(opps),
        "schemaVersion": "1.1",
        "promptText": prompt,
    }
