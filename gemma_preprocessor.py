#!/usr/bin/env python3
"""
Local Gemma Mom-Test & Bayesian Pre-Processor for Aibo (+ Ingest).
Extracts claims from raw pasted notes, call transcripts, or emails, classifies each
claim's commitment strength (Opinion vs. Time vs. Cash), maps to existing belief IDs,
and computes a Bayesian posterior confidence update + ready-to-commit v1.2 payload.
Uses local Ollama Gemma when reachable; falls back deterministically when offline.
"""

from __future__ import annotations

import math
import re
import sys
from pathlib import Path
from typing import Any

APP_DIR = Path(__file__).resolve().parent
SCRIPTS_DIR = APP_DIR / "scripts"
for p in (str(APP_DIR), str(SCRIPTS_DIR)):
    if p not in sys.path:
        sys.path.insert(0, p)

import domain_service  # noqa: E402
import local_hygiene  # noqa: E402

STRENGTH_LR: dict[str, tuple[float, float]] = {
    "Opinion": (1.25, 0.75),  # (supports LR, refutes LR)
    "Time": (2.5, 0.40),
    "Cash": (6.0, 0.15),
}

PRIOR_BY_CONFIDENCE: dict[str, float] = {
    "Verified": 0.85,
    "Assumed": 0.50,
    "Unknown": 0.35,
    "Contradicted": 0.20,
}

_STOP = {"the", "and", "for", "with", "that", "this", "from", "have", "they", "will", "were", "said", "about", "our", "their", "your"}
_KEEP_TRAILING_S = {"saas", "aws", "ios", "sms", "ops", "gps", "pos", "irs", "cms", "ehr"}


def _stem_token(w: str) -> str:
    if len(w) > 5 and w.endswith("ies"):
        w = w[:-3] + "y"
    elif len(w) > 5 and w.endswith("ing"):
        w = w[:-3]
    elif len(w) > 4 and w.endswith("ed"):
        w = w[:-2]
    elif len(w) > 4 and w.endswith("es"):
        w = w[:-2]
    elif len(w) > 3 and w.endswith("s") and w not in _KEEP_TRAILING_S and not w.endswith(("ss", "us", "is")):
        w = w[:-1]
    if len(w) > 4 and w.endswith("e"):
        w = w[:-1]
    return w


def _tokens(text: str) -> set[str]:
    return {w for w in re.findall(r"[a-z0-9]+", str(text or "").lower()) if len(w) >= 3 and w not in _STOP}


def _stemmed_tokens(text: str) -> set[str]:
    return {_stem_token(w) for w in _tokens(text)}


def compute_bayesian_update(prior_prob: float, strength: str, stance: str) -> dict[str, Any]:
    """Compute exact Bayesian odds update given Mom-Test commitment strength & stance."""
    st_clean = "Cash" if str(strength).strip().lower() == "cash" else ("Time" if str(strength).strip().lower() == "time" else "Opinion")
    pos_lr, neg_lr = STRENGTH_LR[st_clean]
    if stance == "refutes":
        lr = neg_lr
    elif stance == "supports":
        lr = pos_lr
    else:
        lr = 1.0

    p0 = max(0.05, min(0.95, float(prior_prob)))
    num = p0 * lr
    den = num + (1.0 - p0)
    p1 = max(0.02, min(0.98, num / max(1e-9, den)))
    prior_pct = round(p0 * 100.0)
    post_pct = round(p1 * 100.0)
    return {
        "commitmentStrength": st_clean,
        "likelihoodRatio": lr,
        "priorPct": prior_pct,
        "posteriorPct": post_pct,
        "confidenceDelta": post_pct - prior_pct,
    }


_ABBREV_SINGLE_RE = re.compile(
    r"\b(Dr|Mr|Mrs|Ms|Prof|Sr|Jr|vs|etc|Inc|Ltd|Co|No|Fig|Est|Mo|Yr)\.",
    re.IGNORECASE,
)
_ABBREV_MULTI_RE = re.compile(r"\b(e\.g|i\.e|a\.m|p\.m|u\.s)\.", re.IGNORECASE)
_DECIMAL_DOT_RE = re.compile(r"(?<=\d)\.(?=\d)")
_DOT_SENTINEL = "\u0000"

_CASH_RE = re.compile(
    r"\b(paid|invoice|deposit|loi|purchase order|po|contract|signed|retainer|budget approved)\b"
    r"|\bapproved\b.{0,24}\bbudget\b"
    r"|\bbudget\b.{0,12}\bapproved\b"
)
_TIME_RE = re.compile(
    r"\b(scheduled|booked|pilot|walkthrough|introduced|booked\s+(?:a\s+)?demo|meeting|trial|shared sample|forwarded|agreed to meet)\b"
)
_REFUTE_RE = re.compile(
    r"\b("
    r"won't|wont|would not|couldn't|couldnt|can't|cant|cannot|don't|dont|didn't|didnt|"
    r"refus(?:e|ed|es|ing)|declin(?:e|ed|es|ing)|reject(?:ed|s|ing)?|"
    r"pass(?:ed)?\s+on|not interested|changed the subject|ghosted|no response|"
    r"push(?:ed)?\s+back|too expensive|over budget|no budget|already have|"
    r"included free|already bundles|bundles this|for free|free add-on|free tier|"
    r"existing vendor|current vendor|happy with (?:our|their|the) current|"
    r"not a priority|already included|sticking with|good enough for now|"
    r"already covered|no need right now|blocked|cancel(?:ed|led)?|never|unable to|exceed(?:s|ed|ing)?"
    r")\b"
)
_HEDGING_RE = re.compile(r"\b(might|could|may|would consider|maybe|possibly|probably)\b")
_CONDITIONAL_IF_RE = re.compile(r"\bif\b")
_ACTUAL_TX_RE = re.compile(r"\b(paid|invoice|invoiced|signed|budget approved|purchase order|retainer|already\s+booked)\b")


def _is_hypothetical_hedge(sentence: str) -> bool:
    low = str(sentence or "").lower()
    if _ACTUAL_TX_RE.search(low):
        return False
    return bool(_HEDGING_RE.search(low) or _CONDITIONAL_IF_RE.search(low))


def _split_sentences(raw_text: str) -> list[str]:
    text = str(raw_text or "").strip()
    if not text:
        return []
    protected = _ABBREV_MULTI_RE.sub(lambda m: m.group(0).replace(".", _DOT_SENTINEL), text)
    protected = _ABBREV_SINGLE_RE.sub(lambda m: m.group(1) + _DOT_SENTINEL, protected)
    protected = _DECIMAL_DOT_RE.sub(_DOT_SENTINEL, protected)
    chunks: list[str] = []
    for seg in re.split(r"[\n]+|(?<=[.!?])\s+", protected):
        cleaned = seg.replace(_DOT_SENTINEL, ".").strip(" -\t•*")
        if len(cleaned) >= 12:
            chunks.append(cleaned)
    return chunks


def _classify_strength_heuristic(sentence: str) -> str:
    low = sentence.lower()
    if _is_hypothetical_hedge(low):
        return "Opinion"
    if _CASH_RE.search(low):
        return "Cash"
    if _TIME_RE.search(low):
        return "Time"
    return "Opinion"


def _classify_stance_heuristic(sentence: str) -> str:
    low = sentence.lower()
    if _REFUTE_RE.search(low):
        return "refutes"
    if _is_hypothetical_hedge(low):
        return "neutral"
    return "supports"


def _detect_numeric_upper_bound_clash(claim_text: str, matched_claim: str) -> bool:
    bounds: list[float] = []
    for m in re.finditer(
        r"(?:under|below|less than|at most|<=|<|max(?:imum)?(?:\s+of)?)\s*(?:\$|€|£|\busd\b)\s*([0-9]+(?:,[0-9]{3})*(?:\.[0-9]+)?)\s*([km])?",
        str(matched_claim or "").lower(),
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

    amounts: list[float] = []
    for m in re.finditer(
        r"(?:\$|€|£|\busd\b)\s*([0-9]+(?:,[0-9]{3})*(?:\.[0-9]+)?)\s*([km])?",
        str(claim_text or "").lower(),
    ):
        try:
            v = float(m.group(1).replace(",", ""))
            if m.group(2) == "k":
                v *= 1000.0
            elif m.group(2) == "m":
                v *= 1000000.0
            amounts.append(v)
        except ValueError:
            continue
    if not amounts:
        return False
    return any(v > b for b in bounds for v in amounts)


def _infer_claim_category(text: str) -> str:
    low = str(text or "").lower()
    if any(k in low for k in ("hipaa", "baa", "soc2", "gdpr", "compliance", "regulatory", "fda")):
        return "regulatory"
    if "$" in low or any(k in low for k in (
        "price", "pricing", "cost", "budget", "free", "bundle", "bundled", "bundles",
        "add-on", "addon", "pay", "paying", "fee", "subscription", "tier", "discount",
        "invoice", "deposit", "retainer",
    )):
        return "pricing"
    if any(k in low for k in ("intro", "introduced", "meeting", "walkthrough", "pilot", "staging", "vpc", "onboarding", "demo")):
        return "buyer_access"
    if any(k in low for k in ("vendor", "incumbent", "competitor", "existing tool", "current tool")):
        return "competition"
    return "demand"


_PRICING_SYN_TOKENS = {
    "tier", "plan", "pric", "pricing", "cost", "fee", "bundl", "bundle",
    "free", "discount", "budget", "addon", "standalon", "standalone",
    "cover", "covered", "includ", "included",
}
_MONTHLY_SYN_TOKENS = {"mo", "month", "monthly"}
_WTP_SYN_TOKENS = {
    "pay", "paid", "paying", "purchas", "purchase", "spend", "spent",
    "subscrib", "subscribe", "willing", "willingly", "buy", "buying",
    "charg", "charge",
}


def _expand_domain_tokens(text: str, base_toks: set[str]) -> set[str]:
    expanded = set(base_toks)
    low = str(text or "").lower()
    raw_words = set(re.findall(r"[a-z0-9]+", low))
    stemmed_all = {_stem_token(w) for w in raw_words}
    if (
        re.search(r"\$\s*[0-9]|/\s*(?:mo|month|yr|year|wk)\b", low)
        or (stemmed_all & _PRICING_SYN_TOKENS)
        or (raw_words & _PRICING_SYN_TOKENS)
    ):
        expanded.add("__syn_pricing__")
    if (
        re.search(r"/\s*(?:mo|month)\b", low)
        or (stemmed_all & _MONTHLY_SYN_TOKENS)
        or (raw_words & _MONTHLY_SYN_TOKENS)
    ):
        expanded.add("__syn_monthly__")
    if (stemmed_all & _WTP_SYN_TOKENS) or (raw_words & _WTP_SYN_TOKENS):
        expanded.add("__syn_wtp__")
    return expanded


def _match_best_belief(claim_text: str, evidence_rows: list[dict[str, Any]]) -> dict[str, Any] | None:
    base_toks = _stemmed_tokens(claim_text)
    if not base_toks or not evidence_rows:
        return None
    toks = _expand_domain_tokens(claim_text, base_toks)
    claim_cat = _infer_claim_category(claim_text)
    best_row = None
    best_score = 0.0
    for ev in evidence_rows:
        ev_base_toks = _stemmed_tokens(ev.get("claim") or "")
        if not ev_base_toks:
            continue
        ev_toks = _expand_domain_tokens(ev.get("claim") or "", ev_base_toks)
        inter = len(toks & ev_toks)
        if inter == 0:
            continue
        score = inter / math.sqrt(len(toks) * len(ev_toks))
        if claim_cat and str(ev.get("category") or "").strip().lower() == claim_cat:
            score += 0.15
        if str(ev.get("confidence") or "") in ("Assumed", "Unknown"):
            score += 0.03
        if score > best_score:
            best_score = score
            best_row = ev
    return best_row if best_score >= 0.14 else None


def _heuristic_extract_claims(raw_text: str) -> list[dict[str, Any]]:
    chunks = _split_sentences(raw_text)
    out: list[dict[str, Any]] = []
    for ch in chunks[:8]:
        strength = _classify_strength_heuristic(ch)
        stance = _classify_stance_heuristic(ch)
        cat = _infer_claim_category(ch)
        out.append({
            "claim": ch[:260],
            "commitment_strength": strength,
            "stance": stance,
            "category": cat,
            "rationale": f"Heuristic Mom-Test classification: {strength} signal ({stance}).",
        })
    return out


def preprocess_raw_notes(
    raw_text: str,
    opportunity_id: str | None = None,
    ollama_url: str = local_hygiene.DEFAULT_OLLAMA_URL,
    memory_profile: str = "auto",
    llm_model: str | None = None,
) -> dict[str, Any]:
    """Analyze raw field notes/transcripts with Local Gemma (or offline heuristic) & compute Bayesian updates."""
    text = str(raw_text or "").strip()
    if len(text) < 8:
        raise ValueError("Please paste raw notes, call transcript lines, or an email (>= 8 chars) to pre-process.")

    ds = domain_service.get_decision_state()
    opps = ds.get("activeOpportunities") or ds.get("opportunities") or []
    target_opp = next((o for o in opps if o["id"] == opportunity_id), None) if opportunity_id else (opps[0] if opps else None)
    target_opp_id = target_opp["id"] if target_opp else (opportunity_id or "")

    evidence_pool = [
        e for e in (ds.get("evidenceLedger") or [])
        if not target_opp_id or e["opportunityId"] == target_opp_id or target_opp_id in (e.get("opportunityIds") or [])
    ]
    if not evidence_pool:
        evidence_pool = list(ds.get("evidenceLedger") or [])

    belief_menu = "\n".join(
        f"- {e['id']} [{e['confidence']}, cat={e['category']}]: {e['claim'][:140]}"
        for e in evidence_pool[:12]
    ) or "- (No prior beliefs logged; emit belief_id='new_belief')"

    engine_used = "heuristic_fallback"
    model_used = "deterministic-momtest-v1"
    extracted_rows: list[dict[str, Any]] = []

    st = local_hygiene.check_ollama_status(ollama_url=ollama_url, llm_model=llm_model, memory_profile=memory_profile)
    if st.get("reachable") and st.get("llmReady") and st.get("llmModel"):
        try:
            prompt = "\n".join([
                "You are an adversarial Mom-Test research analyst.",
                "Extract up to 5 factual claims from the raw notes/transcript/email below.",
                "Classify each claim's commitment_strength STRICTLY as one of:",
                "- Opinion (compliment, wish, hypothetical)",
                "- Time (meeting booked, workflow shared, pilot scheduled, intro given)",
                "- Cash (invoice paid, deposit, signed LOI, binding quote)",
                "Map belief_id to one of the Existing Beliefs below (or 'new_belief'), and set stance ('supports' | 'refutes' | 'neutral').",
                "",
                "Existing Beliefs:",
                belief_menu,
                "",
                "Raw Notes:",
                text[:4000],
                "",
                'Return ONLY JSON object: {"claims": [{"claim": "...", "belief_id": "...", "commitment_strength": "Opinion|Time|Cash", "stance": "supports|refutes|neutral", "category": "demand|pricing|buyer_access|feasibility|unit_economics|competition|regulatory", "rationale": "..."}]}',
            ])
            raw_prof = st.get("activeProfile")
            prof: dict[str, Any] = raw_prof if isinstance(raw_prof, dict) else {}
            resp_obj = local_hygiene.chat_json(
                prompt,
                ollama_url,
                str(st["llmModel"]),
                num_ctx=int(st.get("recommendedNumCtx") or prof.get("numCtx") or 4096),
                keep_alive=prof.get("keepAlive"),
            )
            if isinstance(resp_obj.get("claims"), list) and resp_obj["claims"]:
                extracted_rows = [c for c in resp_obj["claims"] if isinstance(c, dict) and str(c.get("claim") or "").strip()]
                if extracted_rows:
                    engine_used = "local_gemma"
                    model_used = str(st["llmModel"])
        except Exception:
            extracted_rows = []

    if not extracted_rows:
        extracted_rows = _heuristic_extract_claims(text)

    if not extracted_rows:
        extracted_rows = [{
            "claim": text[:240],
            "commitment_strength": _classify_strength_heuristic(text),
            "stance": _classify_stance_heuristic(text),
            "category": "demand",
            "rationale": "Single-block extraction.",
        }]

    ev_by_id = {e["id"]: e for e in evidence_pool}
    enriched_items: list[dict[str, Any]] = []
    evidence_atoms: list[dict[str, Any]] = []

    for row in extracted_rows[:6]:
        claim_txt = str(row.get("claim") or "").strip()
        if len(claim_txt) < 8:
            continue
        raw_bid = str(row.get("belief_id") or "").strip()
        matched_ev = ev_by_id.get(raw_bid) if raw_bid and raw_bid in ev_by_id else _match_best_belief(claim_txt, evidence_pool)
        mapped_bid = matched_ev["id"] if matched_ev else "new_belief"
        prior_conf_str = str(matched_ev["confidence"]) if matched_ev else "Unknown"
        prior_prob = PRIOR_BY_CONFIDENCE.get(prior_conf_str, 0.35)

        strength = str(row.get("commitment_strength") or _classify_strength_heuristic(claim_txt))
        if strength not in ("Opinion", "Time", "Cash"):
            strength = _classify_strength_heuristic(claim_txt)
        stance = str(row.get("stance") or _classify_stance_heuristic(claim_txt)).strip().lower()
        if stance not in ("supports", "refutes", "neutral"):
            stance = "neutral"
        numeric_clash = bool(matched_ev and _detect_numeric_upper_bound_clash(claim_txt, str(matched_ev.get("claim") or "")))
        if numeric_clash:
            stance = "refutes"
        bayes = compute_bayesian_update(prior_prob, strength, stance)

        if engine_used == "heuristic_fallback" and matched_ev and matched_ev.get("category"):
            cat = str(matched_ev["category"]).strip().lower()
        else:
            cat = str(row.get("category") or (matched_ev["category"] if matched_ev else "demand")).strip().lower()
        if cat not in ("demand", "pricing", "buyer_access", "feasibility", "unit_economics", "competition", "regulatory"):
            cat = "demand"

        # Determine resulting Evidence confidence proposal
        if stance == "refutes" and strength in ("Time", "Cash"):
            next_conf = "Contradicted"
            risk_w = 5
        elif strength == "Cash" and stance == "supports":
            next_conf = "Verified"
            risk_w = 4
        elif strength == "Time" and stance == "supports":
            next_conf = "Verified" if bayes["posteriorPct"] >= 70 else "Assumed"
            risk_w = 4
        elif stance == "refutes":
            next_conf = "Contradicted"
            risk_w = 4
        else:
            next_conf = "Assumed"
            risk_w = 3

        rationale_txt = str(row.get("rationale") or f"Mom-Test {bayes['commitmentStrength']} signal ({stance}).")
        if numeric_clash and "exceeds" not in rationale_txt.lower():
            rationale_txt = f"{rationale_txt} Exceeds upper-bound threshold in matched belief."

        item = {
            "claim": claim_txt,
            "belief_id": mapped_bid,
            "mappedClaim": matched_ev["claim"] if matched_ev else None,
            "commitment_strength": bayes["commitmentStrength"],
            "stance": stance,
            "category": cat,
            "priorConfidence": prior_conf_str,
            "priorPct": bayes["priorPct"],
            "posteriorPct": bayes["posteriorPct"],
            "confidenceDelta": bayes["confidenceDelta"],
            "likelihoodRatio": bayes["likelihoodRatio"],
            "proposedConfidence": next_conf,
            "rationale": rationale_txt,
        }
        enriched_items.append(item)

        atom: dict[str, Any] = {
            "claim": claim_txt,
            "category": cat,
            "confidence": next_conf,
            "risk_weight": risk_w,
            "evidence_mode": "market",
            "stance": stance,
            "commitment_tier": bayes["commitmentStrength"].lower(),
            "bayesian_prior_pct": bayes["priorPct"],
            "bayesian_posterior_pct": bayes["posteriorPct"],
        }
        if matched_ev and stance == "refutes":
            atom["contradicts_id"] = matched_ev["id"]
        evidence_atoms.append(atom)

    primary_item = enriched_items[0] if enriched_items else None
    gemini_payload: dict[str, Any] = {
        "schema_version": "1.2",
        "target_opportunity_id": target_opp_id or None,
        "evidence_atoms": evidence_atoms,
    }
    if primary_item and primary_item["belief_id"] != "new_belief":
        gemini_payload["belief_id"] = primary_item["belief_id"]
        gemini_payload["verdict"] = "refuted" if primary_item["stance"] == "refutes" else ("supported" if primary_item["stance"] == "supports" else "inconclusive")
        gemini_payload["confidence_delta"] = primary_item["confidenceDelta"]
        gemini_payload["evidence_quotes"] = [it["claim"] for it in enriched_items[:3]]

    return {
        "ok": True,
        "engine": engine_used,
        "model": model_used,
        "opportunityId": target_opp_id,
        "items": enriched_items,
        "availableBeliefs": [
            {
                "id": e["id"],
                "claim": e["claim"],
                "confidence": e["confidence"],
                "category": e["category"],
            }
            for e in evidence_pool
        ],
        "geminiPayload": gemini_payload,
    }
