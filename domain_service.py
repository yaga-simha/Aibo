#!/usr/bin/env python3
"""
Aibo — Transport-Agnostic Entrepreneurship Decision Domain Service
Encapsulates the 4 linked core entities (Self-Graph, Opportunity Nodes, Evidence Ledger,
Validation Bets), MCDA scoring, Self-Graph constraint filtering, VoI action ranking, and
strict kill invariants without coupling to HTTP or UI layers (MCP-ready boundary).
"""

from __future__ import annotations

import copy
import datetime as dt
import json
import re
import uuid
from typing import Any

import db
import meta_loader

VALID_OPP_STATUSES = ("exploring", "validating", "active", "killed")
VALID_EVIDENCE_CONFIDENCES = ("Verified", "Assumed", "Contradicted", "Unknown")
VALID_EVIDENCE_CATEGORIES = (
    "demand",
    "pricing",
    "buyer_access",
    "feasibility",
    "unit_economics",
    "competition",
    "regulatory",
)
VALID_EVIDENCE_MODES = ("desk", "market")
VALID_BET_STATUSES = ("planned", "running", "passed", "failed")
VALID_THOUGHT_KINDS = ("spark", "observation", "market_note", "interest", "question", "gemini_snippet")
VALID_THOUGHT_STATUSES = ("raw", "incubating", "promoted", "archived")
VALID_LINK_RELATIONS = (
    "synergy",
    "builds_on",
    "variant_of",
    "prerequisite",
    "shared_buyer",
    "shared_tech",
    "conflicts_with",
    "inspired_by",
)


def _norm_opp_status(raw: Any, fallback_review: str = "inbox") -> str:
    st = str(raw or "").strip().lower()
    if st in VALID_OPP_STATUSES:
        return st
    if fallback_review == "dismissed":
        return "killed"
    if fallback_review == "shortlisted":
        return "validating"
    return "exploring"


def _load_cached_anti_goal_verdicts() -> list[dict[str, Any]]:
    """Read cached Gemma semantic anti-goal verdicts from data/hygiene_report.json if present."""
    try:
        report_path = db.DB_PATH.parent / "hygiene_report.json"
        if not report_path.exists():
            return []
        data = json.loads(report_path.read_text(encoding="utf-8"))
        verdicts = ((data.get("antiGoalAudit") or {}).get("verdicts")) or []
        return [v for v in verdicts if isinstance(v, dict)]
    except Exception:
        return []


def _reconcile_anti_goal_advisories(
    constraint_eval: dict[str, Any],
    opp_id: str,
    verdicts: list[dict[str, Any]] | None,
) -> dict[str, Any]:
    """Reconcile deterministic ANTI_GOAL_CONFLICT advisories with Gemma semantic verdicts."""
    if not opp_id or not verdicts:
        return constraint_eval
    opp_verdicts = [
        v for v in verdicts
        if str(v.get("ideaId") or v.get("opportunityId") or "") == opp_id
    ]
    if not opp_verdicts:
        return constraint_eval

    by_ag: dict[str, dict[str, Any]] = {}
    for v in opp_verdicts:
        ag_key = str(v.get("antiGoalName") or v.get("antiGoal") or "").strip().lower()
        if ag_key:
            by_ag[ag_key] = v

    advisories = list(constraint_eval.get("advisories") or [])
    reconciled: list[dict[str, Any]] = []
    seen_ags: set[str] = set()

    for adv in advisories:
        if adv.get("code") != "ANTI_GOAL_CONFLICT":
            reconciled.append(adv)
            continue
        ag_text = str(adv.get("detail") or adv.get("antiGoal") or "").strip()
        ag_key = ag_text.lower()
        seen_ags.add(ag_key)
        v = by_ag.get(ag_key)
        if not v:
            reconciled.append(adv)
            continue
        conf = float(v.get("confidence") or 0.0)
        if v.get("conflicts") is False and conf >= 0.65:
            # Gemma cleared this deterministic false positive
            continue
        enriched = dict(adv)
        if v.get("conflicts") is True:
            enriched["gemmaVerified"] = True
            enriched["gemmaConfidence"] = round(conf, 2)
            if v.get("reason"):
                enriched["gemmaReason"] = str(v["reason"])
        reconciled.append(enriched)

    for ag_key, v in by_ag.items():
        if ag_key in seen_ags:
            continue
        conf = float(v.get("confidence") or 0.0)
        if v.get("conflicts") is True and conf >= 0.65:
            ag_raw = str(v.get("antiGoalName") or v.get("antiGoal") or "").strip()
            reason = str(v.get("reason") or "").strip()
            reconciled.append({
                "code": "ANTI_GOAL_CONFLICT",
                "severity": "advisory",
                "detail": ag_raw,
                "label": f"Anti-Goal: {ag_raw}",
                "message": f"Gemma flagged a semantic conflict with your anti-goal '{ag_raw}': {reason}" if reason else f"Gemma flagged a semantic conflict with your anti-goal '{ag_raw}'.",
                "gemmaVerified": True,
                "gemmaConfidence": round(conf, 2),
                "gemmaReason": reason,
            })

    out = dict(constraint_eval)
    out["advisories"] = reconciled
    return out


def project_opportunity(
    cand: dict[str, Any],
    self_graph: dict[str, Any],
    evidence_atoms: list[dict[str, Any]],
    bets: list[dict[str, Any]],
    profile: dict[str, Any] | None = None,
    buyers: list[dict[str, Any]] | None = None,
    experiments: list[dict[str, Any]] | None = None,
    meta: dict[str, Any] | None = None,
    anti_goal_verdicts: list[dict[str, Any]] | None = None,
    *,
    _linked_atoms: list[dict[str, Any]] | None = None,
    _linked_bets: list[dict[str, Any]] | None = None,
    _constraint_eval: dict[str, Any] | None = None,
    _mcda: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Project a candidate row + linked evidence/bets into a full OpportunityNode view."""
    m = meta or meta_loader.load_meta_bundle()
    c = copy.deepcopy(cand)
    oid = str(c.get("id") or "")
    opp_status = _norm_opp_status(c.get("oppStatus") or c.get("status"), str(c.get("reviewStatus") or "inbox"))
    linked_atoms = (
        _linked_atoms
        if _linked_atoms is not None
        else [
            a for a in evidence_atoms
            if oid and (str(a.get("opportunityId") or "") == oid or oid in (a.get("opportunityIds") or []))
        ]
    )
    linked_bets = (
        _linked_bets
        if _linked_bets is not None
        else [b for b in bets if str(b.get("opportunityId") or "") == oid]
    )
    raw_constraint_eval = (
        _constraint_eval
        if _constraint_eval is not None
        else meta_loader.evaluate_self_graph_constraints(c, self_graph=self_graph, profile=profile, meta=m)
    )
    mcda = (
        _mcda
        if _mcda is not None
        else meta_loader.compute_opportunity_mcda(
            c,
            self_graph=self_graph,
            evidence_atoms=evidence_atoms,
            bets=bets,
            profile=profile,
            buyers=buyers,
            experiments=experiments,
            meta=m,
            _linked_atoms=linked_atoms,
            _linked_bets=linked_bets,
            _constraint_eval=raw_constraint_eval,
        )
    )
    constraint_eval = _reconcile_anti_goal_advisories(raw_constraint_eval, oid, anti_goal_verdicts)
    econ = c.get("econ") if isinstance(c.get("econ"), dict) else {}

    return {
        "id": oid,
        "title": str(c.get("name") or c.get("title") or "Untitled Opportunity"),
        "problem_statement": str((c.get("dossier") or {}).get("problemSolved") or c.get("whatItIs") or c.get("demandSupply") or ""),
        "whatItIs": str(c.get("whatItIs") or ""),
        "target_buyer": str(c.get("buyer") or ""),
        "track": str(c.get("track") or "SaaS & Workflow"),
        "status": opp_status,
        "reviewStatus": str(c.get("reviewStatus") or "inbox"),
        "kill_criteria": list(c.get("killCriteria") or []),
        "kill_reason": str(c.get("killReason") or ""),
        "required_weekly_hours": float(req_hrs) if (req_hrs := c.get("requiredWeeklyHours")) is not None else 15.0,
        "capital_required": constraint_eval["metrics"]["capitalRequired"],
        "payback_days": constraint_eval["metrics"]["paybackDays"],
        "econ": econ,
        "scores": {
            "personal_edge": mcda["personal_edge"],
            "market_pull": mcda["market_pull"],
            "confidence": mcda["confidence"],
            "effort": mcda["effort"],
            "interest_fit": mcda.get("interest_fit", 50),
        },
        "mcda": mcda,
        "constraints": constraint_eval,
        "evidenceIds": [a["id"] for a in linked_atoms],
        "betIds": [b["id"] for b in linked_bets],
        "leverageTags": list(c.get("leverageTags") or []),
    }


def get_decision_state(constraint_overrides: dict[str, Any] | None = None) -> dict[str, Any]:
    """Return all 4 linked entities + computed MCDA scores, constraint checks, VoI queue, and Graveyard."""
    meta = meta_loader.load_meta_bundle()
    state = db.read_state_readonly()
    stored_sg = state.get("selfGraph") or meta_loader.get_default_self_graph(meta)
    effective_sg = copy.deepcopy(stored_sg)
    if isinstance(constraint_overrides, dict):
        for k in (
            "capitalCeiling",
            "runwayMonths",
            "weeklyHoursAvailable",
            "paybackHorizonDays",
            "riskTolerance",
        ):
            if k in constraint_overrides and constraint_overrides[k] is not None:
                effective_sg[k] = constraint_overrides[k]

    candidates = state.get("candidates") or []
    evidence = state.get("evidenceLedger") or []
    bets = state.get("validationBets") or []
    buyers = state.get("buyers") or []
    experiments = state.get("experiments") or []
    profile = state.get("profile")

    anti_goal_verdicts = _load_cached_anti_goal_verdicts()
    ev_by_opp, bets_by_opp = meta_loader._index_by_opportunity(evidence, bets)

    precomputed_mcda: dict[str, dict[str, Any]] = {}
    precomputed_constraints: dict[str, dict[str, Any]] = {}
    opportunities: list[dict[str, Any]] = []
    for c in candidates:
        oid = str(c.get("id") or "")
        linked_atoms = ev_by_opp.get(oid, [])
        linked_bets = bets_by_opp.get(oid, [])
        c_eval = meta_loader.evaluate_self_graph_constraints(c, self_graph=effective_sg, profile=profile, meta=meta)
        mcda = meta_loader.compute_opportunity_mcda(
            c,
            self_graph=effective_sg,
            evidence_atoms=evidence,
            bets=bets,
            profile=profile,
            buyers=buyers,
            experiments=experiments,
            meta=meta,
            _linked_atoms=linked_atoms,
            _linked_bets=linked_bets,
            _constraint_eval=c_eval,
        )
        if oid:
            precomputed_mcda[oid] = mcda
            precomputed_constraints[oid] = c_eval
        opportunities.append(
            project_opportunity(
                c,
                self_graph=effective_sg,
                evidence_atoms=evidence,
                bets=bets,
                profile=profile,
                buyers=buyers,
                experiments=experiments,
                meta=meta,
                anti_goal_verdicts=anti_goal_verdicts,
                _linked_atoms=linked_atoms,
                _linked_bets=linked_bets,
                _constraint_eval=c_eval,
                _mcda=mcda,
            )
        )

    active_opps = [o for o in opportunities if o["status"] != "killed"]
    graveyard = [o for o in opportunities if o["status"] == "killed"]
    nba = meta_loader.rank_next_best_actions(
        candidates,
        self_graph=effective_sg,
        evidence_atoms=evidence,
        bets=bets,
        profile=profile,
        buyers=buyers,
        experiments=experiments,
        meta=meta,
        _precomputed_mcda=precomputed_mcda,
        _precomputed_constraints=precomputed_constraints,
    )

    thoughts = state.get("thoughts") or []
    idea_links = state.get("ideaLinks") or []

    return {
        "ok": True,
        "selfGraph": stored_sg,
        "effectiveConstraints": effective_sg,
        "opportunities": opportunities,
        "activeOpportunities": active_opps,
        "graveyard": graveyard,
        "evidenceLedger": evidence,
        "validationBets": bets,
        "thoughts": thoughts,
        "ideaLinks": idea_links,
        "patternSummary": _build_pattern_summary(
            opportunities=opportunities,
            self_graph=effective_sg,
            evidence=evidence,
            thoughts=thoughts,
            idea_links=idea_links,
            state=state,
        ),
        "nextBestActions": nba,
        "stats": db.get_stats(),
    }


def update_self_graph(patch: dict[str, Any], actor: str = "founder") -> dict[str, Any]:
    if not isinstance(patch, dict):
        raise ValueError("Self-Graph payload must be a JSON object.")
    cur = db.get_self_graph()
    merged = {**cur, **patch, "id": "default"}
    saved = db.save_self_graph(merged)
    act = db.normalize_actor(actor, default="founder")
    db.record_agent_run(
        actor=act,
        action="update_self_graph",
        dry_run=False,
        affected_count=1,
        summary=(
            f"Updated Self-Graph (Cap <= ${int(saved['capitalCeiling']):,}, "
            f"{saved['weeklyHoursAvailable']}h/wk, payback <= {saved['paybackHorizonDays']}d, "
            f"risk={saved['riskTolerance']})."
        ),
        details={"capitalCeiling": saved["capitalCeiling"], "weeklyHoursAvailable": saved["weeklyHoursAvailable"]},
    )
    return saved


def _default_econ_and_payback_for_track(track: str | None) -> tuple[dict[str, Any], int]:
    t = str(track or "SaaS & Workflow").strip().lower()
    if any(k in t for k in ("hardware", "iot", "hybrid", "physical", "supply")):
        return (
            {
                "sellPrice": 600,
                "landedBom": 220,
                "outsourcedMfg": 45,
                "pkgShip": 21,
                "scrapPct": 5,
                "capex": 2500,
                "initialInventory": 1000,
                "liquidationPct": 50,
                "targetMonthlyUnits": 8,
            },
            60,
        )
    if any(k in t for k in ("service", "marketplace", "distribution")):
        return (
            {
                "sellPrice": 600,
                "landedBom": 100,
                "outsourcedMfg": 100,
                "pkgShip": 0,
                "scrapPct": 5,
                "capex": 1000,
                "initialInventory": 0,
                "liquidationPct": 50,
                "targetMonthlyUnits": 8,
            },
            30,
        )
    return (
        {
            "sellPrice": 500,
            "landedBom": 88,
            "outsourcedMfg": 0,
            "pkgShip": 0,
            "scrapPct": 2,
            "capex": 1000,
            "initialInventory": 0,
            "liquidationPct": 50,
            "targetMonthlyUnits": 10,
        },
        30,
    )


def _default_flags_and_cell_for_track(track: str | None) -> tuple[dict[str, bool], str]:
    t = str(track or "SaaS & Workflow").strip().lower()
    if any(k in t for k in ("hardware", "iot", "hybrid", "physical", "supply")):
        return ({"requiresPhysicalHardwareOps": True, "isSoftwareOrDigital": False}, "L06-A5-G2")
    if any(k in t for k in ("service", "marketplace", "distribution")):
        return ({"requiresPhysicalHardwareOps": False, "isSoftwareOrDigital": False}, "L07-A8-G2")
    return ({"requiresPhysicalHardwareOps": False, "isSoftwareOrDigital": True}, "L01-A2-G1")


def _default_buyer_for_track(track: str | None) -> str:
    t = str(track or "SaaS & Workflow").strip().lower()
    if any(k in t for k in ("hardware", "iot", "hybrid", "physical", "supply")):
        return "Operations & engineering team leads (pilot price TBD)"
    if any(k in t for k in ("service", "marketplace", "distribution")):
        return "B2B operations & procurement leads (pilot price TBD)"
    if "developer" in t or "data" in t:
        return "Engineering & platform team leads (pilot price TBD)"
    if "ai" in t or "automation" in t:
        return "Domain workflow & operations managers (pilot price TBD)"
    return "Target B2B decision-makers (pilot price TBD)"


def build_merged_candidate(payload: dict[str, Any], prev: dict[str, Any] | None = None) -> tuple[str, dict[str, Any], str]:
    """Build normalized candidate dictionary from OpportunityNode payload without committing."""
    oid = str(payload.get("id") or (prev.get("id") if prev else "") or f"opp-{uuid.uuid4().hex[:8]}").strip()
    init_track = str(payload.get("track") or (prev.get("track") if prev else "") or "SaaS & Workflow").strip()
    default_econ, default_payback = _default_econ_and_payback_for_track(init_track)
    default_flags, default_cell = _default_flags_and_cell_for_track(init_track)
    merged: dict[str, Any] = copy.deepcopy(prev) if prev else {
        "id": oid,
        "track": init_track,
        "reviewStatus": "inbox",
        "parametricCell": default_cell,
        "flags": default_flags,
        "knockouts": {"k1": True, "k2": True, "k3": True, "k4": True, "k5": True},
        "scores": {},
        "econ": default_econ,
        "paybackDays": default_payback,
        "timeToCash": f"{default_payback} days",
        "dossier": {},
    }

    if "title" in payload or "name" in payload:
        merged["name"] = str(payload.get("title") or payload.get("name") or merged.get("name") or "Untitled Opportunity").strip()
    if payload.get("track"):
        merged["track"] = str(payload["track"]).strip()
    if isinstance(payload.get("flags"), dict):
        merged["flags"] = {**(merged.get("flags") or {}), **payload["flags"]}
    elif not isinstance(merged.get("flags"), dict) or not merged.get("flags"):
        merged["flags"], _ = _default_flags_and_cell_for_track(merged.get("track"))
    if "parametricCell" in payload or "parametric_cell" in payload:
        cell_val = str(payload.get("parametricCell") or payload.get("parametric_cell") or "").strip()
        if cell_val:
            merged["parametricCell"] = cell_val
    elif not str(merged.get("parametricCell") or "").strip():
        _, merged["parametricCell"] = _default_flags_and_cell_for_track(merged.get("track"))
    if "problem_statement" in payload or "problemSolved" in payload or "whatItIs" in payload:
        prob = str(payload.get("problem_statement") or payload.get("problemSolved") or payload.get("whatItIs") or "").strip()
        if prob:
            merged["whatItIs"] = str(payload.get("whatItIs") or prob).strip()
            merged.setdefault("dossier", {})["problemSolved"] = prob
            merged["demandSupply"] = prob
    if "target_buyer" in payload or "buyer" in payload:
        merged["buyer"] = str(payload.get("target_buyer") or payload.get("buyer") or "").strip()
    if "required_weekly_hours" in payload or "requiredWeeklyHours" in payload:
        merged["requiredWeeklyHours"] = float(payload.get("required_weekly_hours", payload.get("requiredWeeklyHours", 15)))
    if "payback_days" in payload or "paybackDays" in payload:
        merged["paybackDays"] = int(payload.get("payback_days", payload.get("paybackDays", 45)))
        merged["timeToCash"] = f"{merged['paybackDays']} days"
    if "capital_required" in payload:
        cap_req = max(0.0, float(payload["capital_required"]))
        merged.setdefault("econ", {})["capex"] = cap_req
        merged["econ"]["initialInventory"] = 0
    if isinstance(payload.get("econ"), dict):
        merged["econ"] = {**(merged.get("econ") or {}), **payload["econ"]}
    if isinstance(payload.get("scores"), dict):
        merged["scores"] = {**(merged.get("scores") or {}), **payload["scores"]}
    if "kill_criteria" in payload or "killCriteria" in payload:
        merged["killCriteria"] = payload.get("kill_criteria", payload.get("killCriteria")) or []
    if "leverage_tags" in payload or "leverageTags" in payload:
        merged["leverageTags"] = payload.get("leverage_tags", payload.get("leverageTags")) or []

    status = _norm_opp_status(payload.get("status") or payload.get("oppStatus") or merged.get("oppStatus"), str(merged.get("reviewStatus") or "inbox"))
    kill_reason = str(payload.get("kill_reason") if "kill_reason" in payload else (payload.get("killReason") if "killReason" in payload else merged.get("killReason", ""))).strip()
    if status == "killed" and not kill_reason:
        raise ValueError("kill_reason is strictly required when status is 'killed'.")
    if status != "killed" and "status" in payload and payload["status"] in ("exploring", "validating", "active"):
        if "kill_reason" not in payload and "killReason" not in payload:
            kill_reason = ""

    merged["oppStatus"] = status
    merged["killReason"] = kill_reason
    if status == "killed":
        merged["reviewStatus"] = "dismissed"
    elif status in ("validating", "active"):
        merged["reviewStatus"] = "shortlisted"
    else:
        merged["reviewStatus"] = "inbox"

    cur_scores = merged.get("scores")
    if not isinstance(cur_scores, dict) or len(cur_scores) == 0 or not any(float(v or 0) > 0 for v in cur_scores.values()):
        merged["scores"] = meta_loader.compute_heuristic_scores(merged)

    return oid, merged, status


def upsert_opportunity(payload: dict[str, Any], actor: str = "founder") -> dict[str, Any]:
    """Create or update an OpportunityNode. Strictly enforces non-empty kill_reason when status='killed'."""
    if not isinstance(payload, dict):
        raise ValueError("Opportunity payload must be a JSON object.")
    oid = str(payload.get("id") or f"opp-{uuid.uuid4().hex[:8]}").strip()
    existing_state = db.read_state_readonly()
    prev = next((c for c in (existing_state.get("candidates") or []) if c.get("id") == oid), None)
    oid, merged, status = build_merged_candidate({**payload, "id": oid}, prev=prev)

    saved_cand = db.upsert_idea(merged, prepend=(prev is None))
    act = db.normalize_actor(actor, default="founder")
    db.record_agent_run(
        actor=act,
        action="kill_opportunity" if status == "killed" else "upsert_opportunity",
        dry_run=False,
        affected_count=1,
        summary=f"{'Killed' if status == 'killed' else 'Saved'} opportunity '{saved_cand['name']}' ({status}).",
        details={"opportunityId": oid, "status": status},
    )
    ds = get_decision_state()
    opp_view = next((o for o in ds["opportunities"] if o["id"] == oid), None)
    return {"ok": True, "opportunity": opp_view, "candidate": saved_cand}


def kill_opportunity(
    opp_id: str,
    kill_reason: str,
    triggered_criteria: list[str] | None = None,
    actor: str = "founder",
) -> dict[str, Any]:
    """Explicitly move an OpportunityNode to 'killed' (Graveyard) with mandatory kill_reason & triggered criteria."""
    reason = str(kill_reason or "").strip()
    if not reason:
        raise ValueError("kill_reason is strictly required to move an Opportunity into the Graveyard.")
    state = db.read_state_readonly()
    cand = next((c for c in (state.get("candidates") or []) if c.get("id") == opp_id), None)
    if cand is None:
        raise KeyError(f"Opportunity '{opp_id}' not found.")

    trig_set = {str(x).strip() for x in (triggered_criteria or []) if str(x).strip()}
    updated_kc: list[dict[str, Any]] = []
    for idx, kc in enumerate(cand.get("killCriteria") or []):
        if isinstance(kc, dict):
            crit_txt = str(kc.get("criterion") or "").strip()
            kid = str(kc.get("id") or f"kc-{idx + 1}")
            is_trig = bool(kc.get("triggered")) or (kid in trig_set) or (crit_txt in trig_set)
            updated_kc.append({"id": kid, "criterion": crit_txt, "triggered": is_trig})
        elif str(kc).strip():
            txt = str(kc).strip()
            updated_kc.append({"id": f"kc-{idx + 1}", "criterion": txt, "triggered": txt in trig_set})

    res = upsert_opportunity(
        {
            "id": opp_id,
            "status": "killed",
            "kill_reason": reason,
            "kill_criteria": updated_kc,
        },
        actor=actor,
    )
    db.add_note(
        idea_id=opp_id,
        category="DECISION",
        body=f"[KILLED -> GRAVEYARD] {reason}",
    )
    return res


def upsert_evidence(
    payload: dict[str, Any],
    actor: str = "founder",
    auto_detect_contradictions: bool = True,
) -> dict[str, Any]:
    """Create or update an EvidenceAtom and optionally run automatic contradiction detection."""
    if not isinstance(payload, dict):
        raise ValueError("Evidence payload must be a JSON object.")
    act = db.normalize_actor(payload.get("actor") or actor, default="founder")
    conf = str(payload.get("confidence") or "Unknown").strip().title()
    if conf not in VALID_EVIDENCE_CONFIDENCES:
        raise ValueError(f"Invalid confidence '{conf}'. Expected one of {VALID_EVIDENCE_CONFIDENCES}.")
    cat = str(payload.get("category") or "demand").strip().lower()
    if cat not in VALID_EVIDENCE_CATEGORIES:
        raise ValueError(f"Invalid category '{cat}'. Expected one of {VALID_EVIDENCE_CATEGORIES}.")
    mode = str(payload.get("evidenceMode") or payload.get("evidence_mode") or "desk").strip().lower()
    if mode not in VALID_EVIDENCE_MODES:
        mode = "desk"

    contradictions_found: list[dict[str, Any]] = []
    opp_id = str(payload.get("opportunityId") or payload.get("opportunity_id") or "").strip()
    existing_all = db.list_evidence(opp_id) if opp_id else []
    existing_self = next((e for e in existing_all if e["id"] == payload.get("id")), None) if payload.get("id") else None

    if auto_detect_contradictions and opp_id and conf in ("Verified", "Contradicted", "Assumed"):
        import gemini_bridge  # local lazy import keeps clean layer DAG

        existing_other = [e for e in existing_all if e["id"] != payload.get("id")]
        contradictions_found = gemini_bridge.detect_contradictions([payload], existing_other, target_opportunity_id=opp_id)
        if contradictions_found and not payload.get("contradictsId") and not payload.get("contradicts_id"):
            payload = {**payload, "contradictsId": contradictions_found[0]["existingId"]}

    if "commitmentTier" in payload or "commitment_tier" in payload:
        raw_tier = payload.get("commitmentTier") if payload.get("commitmentTier") is not None else payload.get("commitment_tier")
        tier_norm = str(raw_tier or "").strip().lower()
        commitment_tier = tier_norm if tier_norm in ("desk", "opinion", "time", "cash") else ""
    else:
        commitment_tier = str((existing_self or {}).get("commitmentTier") or "").strip().lower()

    if "bayesianPriorPct" in payload or "bayesian_prior_pct" in payload:
        bay_prior = payload.get("bayesianPriorPct") if "bayesianPriorPct" in payload else payload.get("bayesian_prior_pct")
    else:
        bay_prior = (existing_self or {}).get("bayesianPriorPct")

    if "bayesianPosteriorPct" in payload or "bayesian_posterior_pct" in payload:
        bay_post = payload.get("bayesianPosteriorPct") if "bayesianPosteriorPct" in payload else payload.get("bayesian_posterior_pct")
    else:
        bay_post = (existing_self or {}).get("bayesianPosteriorPct")

    saved = db.upsert_evidence({
        **payload,
        "confidence": conf,
        "category": cat,
        "evidenceMode": mode,
        "commitmentTier": commitment_tier,
        "bayesianPriorPct": bay_prior,
        "bayesianPosteriorPct": bay_post,
        "actor": act,
    })

    # If caller explicitly created a conflicting Verified/Contradicted/refuting fact, mark conflicting Assumed/Unknown atoms as Contradicted
    flipped_ids: list[str] = []
    if contradictions_found and (conf in ("Verified", "Contradicted") or str(payload.get("stance") or "").strip().lower() == "refutes"):
        for c_item in contradictions_found:
            ex_id = c_item["existingId"]
            ex_atom = next((e for e in existing_all if e["id"] == ex_id), None)
            if ex_atom and ex_atom["confidence"] in ("Assumed", "Unknown"):
                db.upsert_evidence({**ex_atom, "confidence": "Contradicted", "contradictsId": saved["id"], "actor": act})
                flipped_ids.append(ex_id)

    db.record_agent_run(
        actor=act,
        action="upsert_evidence",
        dry_run=False,
        affected_count=1 + len(flipped_ids),
        summary=f"[{conf} · R{saved['riskWeight']}] {saved['claim'][:110]}",
        details={"evidenceId": saved["id"], "opportunityId": saved["opportunityId"], "contradictions": [c["existingId"] for c in contradictions_found]},
    )
    return {
        "ok": True,
        "evidence": saved,
        "contradictionsDetected": contradictions_found,
        "flippedAtomIds": flipped_ids,
    }


def upsert_validation_bet(payload: dict[str, Any], actor: str = "founder") -> dict[str, Any]:
    if not isinstance(payload, dict):
        raise ValueError("Validation Bet payload must be a JSON object.")
    act = db.normalize_actor(actor, default="founder")
    if not payload.get("deadline"):
        default_dl = (dt.datetime.now(dt.UTC).date() + dt.timedelta(days=5)).isoformat()
        payload = {**payload, "deadline": default_dl}
    saved = db.upsert_validation_bet(payload)
    db.record_agent_run(
        actor=act,
        action="upsert_validation_bet",
        dry_run=False,
        affected_count=1,
        summary=f"Bet [{saved['status']}]: {saved['hypothesis'][:110]}",
        details={"betId": saved["id"], "opportunityId": saved["opportunityId"], "evidenceId": saved["evidenceId"]},
    )
    return {"ok": True, "bet": saved}


def resolve_validation_bet(
    bet_id: str,
    status: str,
    outcome: str,
    update_evidence_confidence: str | None = None,
    commitment_tier: str | None = None,
    actor: str = "founder",
) -> dict[str, Any]:
    bets = db.list_validation_bets()
    cur = next((b for b in bets if b["id"] == bet_id), None)
    if cur is None:
        raise KeyError(f"Validation Bet '{bet_id}' not found.")
    norm_status = str(status or "").strip().lower()
    if norm_status not in VALID_BET_STATUSES:
        raise ValueError(f"Invalid bet status '{status}'. Expected one of {VALID_BET_STATUSES}.")
    saved_bet = db.upsert_validation_bet({**cur, "status": norm_status, "outcome": str(outcome or "").strip()})

    updated_ev = None
    if cur.get("evidenceId") and update_evidence_confidence:
        ev_list = db.list_evidence()
        target_ev = next((e for e in ev_list if e["id"] == cur["evidenceId"]), None)
        if target_ev:
            ev_patch: dict[str, Any] = {
                **target_ev,
                "confidence": update_evidence_confidence,
                "commitmentTier": (
                    str(commitment_tier).strip().lower()
                    if commitment_tier is not None and str(commitment_tier).strip()
                    else target_ev.get("commitmentTier", "")
                ),
                "bayesianPriorPct": target_ev.get("bayesianPriorPct"),
                "bayesianPosteriorPct": target_ev.get("bayesianPosteriorPct"),
            }
            ev_res = upsert_evidence(
                ev_patch,
                actor=actor,
                auto_detect_contradictions=True,
            )
            updated_ev = ev_res["evidence"]

    act = db.normalize_actor(actor, default="founder")
    db.record_agent_run(
        actor=act,
        action="resolve_validation_bet",
        dry_run=False,
        affected_count=1,
        summary=f"Resolved bet {bet_id} -> {norm_status}: {saved_bet['outcome'][:90]}",
        details={"betId": bet_id, "status": norm_status, "evidenceUpdated": updated_ev["id"] if updated_ev else None},
    )
    return {"ok": True, "bet": saved_bet, "updatedEvidence": updated_ev}


def seed_sample_dataset(seed_path: str | None = None, actor: str = "founder") -> dict[str, Any]:
    """Load the generic 4-entity sample dataset (including 1 killed opportunity and 1 contradiction)."""
    import json
    from pathlib import Path

    target = Path(seed_path) if seed_path else (db.APP_DIR / "data" / "sample_decision_seed.json")
    if not target.is_file():
        raise FileNotFoundError(f"Sample seed file not found: {target}")
    raw = json.loads(target.read_text(encoding="utf-8"))
    if not isinstance(raw, dict):
        raise ValueError("Sample seed must be a JSON object.")

    payload = dict(raw)
    payload["_allowBulkDelete"] = True
    db.save_full_state(payload)
    act = db.normalize_actor(actor, default="founder")
    db.record_agent_run(
        actor=act,
        action="seed_sample_decision_data",
        dry_run=False,
        affected_count=len(raw.get("candidates") or []) + len(raw.get("evidenceLedger") or []),
        summary="Seeded generic 4-entity Entrepreneurship Decision sample dataset.",
        details={"seedFile": target.name},
    )
    return get_decision_state()


def list_thoughts(status: str | None = None, kind: str | None = None) -> list[dict[str, Any]]:
    return db.list_thoughts(status=status, kind=kind)


def upsert_thought(payload: dict[str, Any], actor: str = "founder") -> dict[str, Any]:
    if not isinstance(payload, dict):
        raise ValueError("Thought payload must be a JSON object.")
    act = db.normalize_actor(actor, default="founder")
    saved = db.upsert_thought(payload)
    db.record_agent_run(
        actor=act,
        action="upsert_thought",
        dry_run=False,
        affected_count=1,
        summary=f"Saved thought [{saved['kind']} · {saved['status']}]: {saved['title'][:90]}",
        details={"thoughtId": saved["id"], "kind": saved["kind"], "status": saved["status"]},
    )
    return {"ok": True, "thought": saved}


def delete_thought(thought_id: str, actor: str = "founder") -> bool:
    ok = db.delete_thought(thought_id)
    if ok:
        db.record_agent_run(
            actor=db.normalize_actor(actor, default="founder"),
            action="delete_thought",
            dry_run=False,
            affected_count=1,
            summary=f"Deleted thought {thought_id}",
            details={"thoughtId": thought_id},
        )
    return ok


def promote_thought_to_opportunity(
    thought_id: str,
    overrides: dict[str, Any] | None = None,
    actor: str = "founder",
) -> dict[str, Any]:
    """Promote a raw Thought into a structured OpportunityNode and create an automatic inspired_by link."""
    th = next((t for t in db.list_thoughts() if t["id"] == thought_id), None)
    if th is None:
        raise KeyError(f"Thought '{thought_id}' not found.")

    ov = overrides if isinstance(overrides, dict) else {}
    opp_id = str(ov.get("id") or f"opp-{uuid.uuid4().hex[:8]}").strip()
    track = str(ov.get("track") or "SaaS & Workflow").strip()
    title = str(ov.get("title") or th["title"]).strip()
    prob = str(ov.get("problem_statement") or th["body"] or th["title"]).strip()
    raw_buyer = str(ov.get("target_buyer") or ov.get("coreBuyer") or ov.get("buyer") or "").strip()
    buyer = raw_buyer or _default_buyer_for_track(track)
    tags = list(dict.fromkeys([*(th.get("tags") or []), *(ov.get("leverage_tags") or [])]))
    kc = ov.get("kill_criteria") or [
        {"id": "kc-1", "criterion": "Fewer than 3 of 8 target buyers confirm acute recurring pain", "triggered": False}
    ]

    opp_payload: dict[str, Any] = {
        "id": opp_id,
        "title": title,
        "problem_statement": prob,
        "target_buyer": buyer,
        "track": track,
        "status": ov.get("status") or "exploring",
        "kill_criteria": kc,
        "leverage_tags": tags,
        "required_weekly_hours": ov.get("required_weekly_hours", 12),
    }
    if "estimated_capital_usd" in ov and ov["estimated_capital_usd"] is not None:
        opp_payload["capital_required"] = ov["estimated_capital_usd"]
    elif "capital_required" in ov and ov["capital_required"] is not None:
        opp_payload["capital_required"] = ov["capital_required"]
    if "payback_days" in ov and ov["payback_days"] is not None:
        opp_payload["payback_days"] = ov["payback_days"]
    elif "paybackDays" in ov and ov["paybackDays"] is not None:
        opp_payload["payback_days"] = ov["paybackDays"]
    if isinstance(ov.get("econ"), dict):
        opp_payload["econ"] = ov["econ"]

    opp_res = upsert_opportunity(opp_payload, actor=actor)

    linked_ids = list(dict.fromkeys([*(th.get("linkedIdeaIds") or []), opp_id]))
    updated_th = db.upsert_thought({
        **th,
        "status": "promoted",
        "promotedIdeaId": opp_id,
        "linkedIdeaIds": linked_ids,
    })

    link_rec = db.upsert_idea_link({
        "sourceType": "thought",
        "sourceId": thought_id,
        "targetType": "idea",
        "targetId": opp_id,
        "relation": "inspired_by",
        "note": f"Promoted thought '{th['title']}' into Opportunity '{title}'",
        "strength": max(3, int(th.get("energyScore") or 4)),
        "origin": "manual",
    })

    seeded_evidence: list[dict[str, Any]] = []
    if len(db.list_evidence(opp_id)) == 0:
        for cat, rw, claim in (
            (
                "demand",
                5,
                "Target buyers experience recurring acute pain with this workflow and actively seek a better alternative.",
            ),
            (
                "pricing",
                4,
                "Target buyers will pay the proposed pilot price standalone without requiring free bundling.",
            ),
        ):
            ev_res = upsert_evidence(
                {
                    "opportunityId": opp_id,
                    "opportunityIds": [opp_id],
                    "claim": claim,
                    "category": cat,
                    "confidence": "Unknown",
                    "riskWeight": rw,
                    "evidenceMode": "market",
                    "stance": "neutral",
                },
                actor=actor,
                auto_detect_contradictions=False,
            )
            seeded_evidence.append(ev_res["evidence"])

    ds = get_decision_state()
    opp_view = next((o for o in ds["opportunities"] if o["id"] == opp_id), opp_res["opportunity"])

    return {
        "ok": True,
        "thought": updated_th,
        "opportunity": opp_view,
        "link": link_rec,
        "seededEvidence": seeded_evidence,
    }


def list_idea_links(item_id: str | None = None) -> list[dict[str, Any]]:
    return db.list_idea_links(item_id=item_id)


def upsert_idea_link(payload: dict[str, Any], actor: str = "founder") -> dict[str, Any]:
    if not isinstance(payload, dict):
        raise ValueError("Link payload must be a JSON object.")
    act = db.normalize_actor(payload.get("origin") or actor, default="founder")
    origin = payload.get("origin") or ("gemini" if act == "gemini" else ("local_gemma" if act == "local_gemma" else "manual"))
    saved = db.upsert_idea_link({**payload, "origin": origin})
    db.record_agent_run(
        actor=db.normalize_actor(actor, default="founder"),
        action="upsert_idea_link",
        dry_run=False,
        affected_count=1,
        summary=f"Linked {saved['sourceType']}:{saved['sourceId']} --[{saved['relation']}]--> {saved['targetType']}:{saved['targetId']}",
        details={"linkId": saved["id"], "relation": saved["relation"]},
    )
    return {"ok": True, "link": saved}


def delete_idea_link(link_id: str, actor: str = "founder") -> bool:
    ok = db.delete_idea_link(link_id)
    if ok:
        db.record_agent_run(
            actor=db.normalize_actor(actor, default="founder"),
            action="delete_idea_link",
            dry_run=False,
            affected_count=1,
            summary=f"Removed cross-link {link_id}",
            details={"linkId": link_id},
        )
    return ok


def sync_gemma_synergies_to_links(actor: str = "local_gemma") -> dict[str, Any]:
    """Import high-cosine local Gemma correlatedPairs from data/hygiene_report.json into idea_links."""
    rep_path = db.DATA_DIR / "hygiene_report.json"
    if not rep_path.is_file():
        return {"ok": True, "importedCount": 0, "links": [], "note": "No hygiene_report.json found yet."}
    report = json.loads(rep_path.read_text(encoding="utf-8"))
    pairs = report.get("correlatedPairs") or (report.get("wedgeDiscovery") or {}).get("correlatedPairs") or []
    created: list[dict[str, Any]] = []
    for p in pairs[:40]:
        a_id = str(p.get("ideaA") or "").strip()
        b_id = str(p.get("ideaB") or "").strip()
        cos_v = float(p.get("cosine") or 0.72)
        if not a_id or not b_id or a_id == b_id:
            continue
        strength = 5 if cos_v >= 0.85 else (4 if cos_v >= 0.78 else 3)
        lk = db.upsert_idea_link({
            "sourceType": "idea",
            "sourceId": a_id,
            "targetType": "idea",
            "targetId": b_id,
            "relation": "synergy",
            "note": f"Local Gemma semantic similarity cos={cos_v:.3f}",
            "strength": strength,
            "origin": "local_gemma",
        })
        created.append(lk)
    return {"ok": True, "importedCount": len(created), "links": created}


def _join_parts(parts: list[Any], *, exclude: str = "", sep: str = " · ") -> str:
    ex_low = str(exclude or "").strip().lower()
    out: list[str] = []
    seen: set[str] = set()
    for raw in parts:
        s = str(raw or "").strip()
        if not s:
            continue
        low = s.lower()
        if ex_low and low == ex_low:
            continue
        if low in seen:
            continue
        seen.add(low)
        out.append(s)
    return sep.join(out)


def _score_text_match(terms: list[str], hay_title: str, hay_body: str, tags: list[str] | None = None) -> tuple[int, str]:
    title_low = hay_title.lower()
    body_low = hay_body.lower()
    tag_low = " ".join(str(t).lower() for t in (tags or []))
    score = 0
    matched_all = True
    for term in terms:
        if term in title_low:
            score += 45
        elif term in tag_low:
            score += 30
        elif term in body_low:
            score += 18
        else:
            matched_all = False
            break
    if not matched_all or score == 0:
        return 0, ""
    first_term = terms[0]
    idx = body_low.find(first_term)
    if idx >= 0:
        start = max(0, idx - 55)
        end = min(len(hay_body), idx + 125)
        core = hay_body[start:end].strip(" \t\n\r·|")
        snippet = (("..." if start > 0 and core else "") + core + ("..." if end < len(hay_body) and core else "")).strip()
    else:
        snippet = hay_body[:160].strip(" \t\n\r·|")
    return score, snippet


def search_workspace(
    query: str,
    types: list[str] | None = None,
    tags: list[str] | None = None,
    limit: int = 40,
) -> dict[str, Any]:
    """Full-text multi-term ranked search across Thoughts, Ideas, Graveyard, Evidence, Bets, Links, Entities & Resources."""
    q_clean = str(query or "").strip().lower()
    terms = list(re.findall(r"[a-z0-9_+.-]{2,}", q_clean))
    type_filter = {str(t).strip().lower() for t in (types or []) if str(t).strip()}
    tag_filter = {str(t).strip().lower() for t in (tags or []) if str(t).strip()}

    state = db.read_state_readonly()
    results: list[dict[str, Any]] = []

    def _want(tname: str) -> bool:
        return not type_filter or tname in type_filter

    # 1. Thoughts
    if _want("thought"):
        for th in state.get("thoughts") or []:
            th_tags = [str(x).lower() for x in (th.get("tags") or [])]
            if tag_filter and not (tag_filter & set(th_tags)):
                continue
            th_title = str(th.get("title") or "").strip()
            body_txt = _join_parts([th.get("body"), th.get("kind"), th.get("status")], exclude=th_title)
            if not terms:
                sc = 10 + int(th.get("energyScore") or 3)
                snip = (_join_parts([th.get("body")], exclude=th_title) or _join_parts([th.get("kind"), th.get("status")]))[:150]
            else:
                sc, snip = _score_text_match(terms, th_title, body_txt, th_tags)
            if sc > 0:
                results.append({
                    "type": "thought",
                    "id": th["id"],
                    "title": th_title or th["id"],
                    "snippet": snip,
                    "badge": f"{th['kind']} · {th['status']}",
                    "status": th["status"],
                    "opportunityId": th.get("promotedIdeaId") or (th.get("linkedIdeaIds") or [""])[0],
                    "tags": th.get("tags") or [],
                    "score": sc,
                })

    # 2. Opportunities (active & graveyard)
    for c in state.get("candidates") or []:
        st = _norm_opp_status(c.get("oppStatus"), str(c.get("reviewStatus") or "inbox"))
        is_dead = st == "killed"
        ent_type = "graveyard" if is_dead else "idea"
        if not _want(ent_type) and not (ent_type == "graveyard" and _want("idea") and not type_filter):
            if type_filter and ent_type not in type_filter:
                continue
        c_tags = [str(x).lower() for x in ([*(c.get("tags") or []), *(c.get("leverageTags") or []), c.get("track") or ""]) if x]
        if tag_filter and not (tag_filter & set(c_tags)):
            continue
        dos = c.get("dossier") if isinstance(c.get("dossier"), dict) else {}
        opp_title = str(c.get("name") or c["id"]).strip()
        kc_txt = " ".join(str(kc.get("criterion") if isinstance(kc, dict) else kc) for kc in (c.get("killCriteria") or []))
        body_txt = _join_parts([
            c.get("whatItIs"),
            dos.get("problemSolved"),
            dos.get("solutionDetail"),
            c.get("buyer"),
            c.get("moat"),
            c.get("killReason"),
            kc_txt,
        ], exclude=opp_title)
        if not terms:
            sc = 15
            snip = _join_parts([dos.get("problemSolved"), c.get("whatItIs"), c.get("buyer")], exclude=opp_title)[:150]
        else:
            sc, snip = _score_text_match(terms, opp_title, body_txt, c_tags)
        if sc > 0:
            results.append({
                "type": ent_type,
                "id": c["id"],
                "title": opp_title,
                "snippet": snip,
                "badge": f"{'KILLED' if is_dead else st.upper()} · {c.get('track') or ''}",
                "status": st,
                "opportunityId": c["id"],
                "tags": c.get("leverageTags") or [],
                "score": sc + (6 if not is_dead else 0),
            })

    # 3. Evidence Ledger
    cand_name_map = {str(c.get("id") or ""): str(c.get("name") or "") for c in (state.get("candidates") or [])}
    if _want("evidence"):
        for ev in state.get("evidenceLedger") or []:
            claim_full = str(ev.get("claim") or "").strip()
            ev_title = claim_full[:92]
            parent_names = _join_parts(
                [cand_name_map.get(oid, "") for oid in (ev.get("opportunityIds") or [ev.get("opportunityId") or ""])],
                sep=", ",
            )
            body_txt = _join_parts([
                claim_full if len(claim_full) > 92 else "",
                parent_names,
                ev.get("sourceUrl"),
                ev.get("category"),
                ev.get("confidence"),
            ], exclude=ev_title)
            if not terms:
                sc = 12
                snip = (_join_parts([claim_full if len(claim_full) > 92 else "", parent_names, ev.get("sourceUrl")], exclude=ev_title) or _join_parts([ev.get("category"), ev.get("confidence")]))[:150]
            else:
                sc, snip = _score_text_match(terms, ev_title, body_txt, [ev.get("category") or "", ev.get("confidence") or ""])
            if sc > 0:
                results.append({
                    "type": "evidence",
                    "id": ev["id"],
                    "title": ev_title,
                    "snippet": snip,
                    "badge": f"{ev.get('confidence')} · R{ev.get('riskWeight')}/5 · {ev.get('category')}",
                    "status": ev.get("confidence"),
                    "opportunityId": ev.get("opportunityId") or "",
                    "tags": [ev.get("category") or ""],
                    "score": sc,
                })

    # 4. Validation Bets
    if _want("bet"):
        for b in state.get("validationBets") or []:
            parent_name = cand_name_map.get(str(b.get("opportunityId") or ""), "")
            title_full = str(b.get("title") or b.get("hypothesis") or b["id"]).strip()
            b_title = title_full[:92]
            body_txt = _join_parts([
                b.get("hypothesis"),
                b.get("successMetric"),
                b.get("outcome"),
                parent_name,
            ], exclude=title_full)
            if not terms:
                sc = 9
                snip = (_join_parts([b.get("hypothesis"), b.get("successMetric"), parent_name], exclude=title_full))[:150]
            else:
                sc, snip = _score_text_match(terms, b_title, body_txt, [b.get("status") or ""])
            if sc > 0:
                results.append({
                    "type": "bet",
                    "id": b["id"],
                    "title": b_title,
                    "snippet": snip,
                    "badge": f"BET · {str(b.get('status') or 'planned').upper()}",
                    "status": b.get("status"),
                    "opportunityId": b.get("opportunityId") or "",
                    "tags": [],
                    "score": sc,
                })

    # 5. Buyers & Entities
    if _want("entity"):
        for ent in state.get("entities") or []:
            ent_title = str(ent.get("name") or ent["id"]).strip()
            body_txt = _join_parts([ent.get("productOrReq"), ent.get("painQuote"), ent.get("notes"), ent.get("location")], exclude=ent_title)
            if not terms:
                sc = 8
                snip = _join_parts([ent.get("productOrReq"), ent.get("painQuote"), ent.get("location")], exclude=ent_title)[:150]
            else:
                sc, snip = _score_text_match(terms, ent_title, body_txt, [ent.get("role") or ""])
            if sc > 0:
                results.append({
                    "type": "entity",
                    "id": ent["id"],
                    "title": ent_title,
                    "snippet": snip,
                    "badge": f"{ent.get('role') or 'Entity'} · {ent.get('status') or ''}",
                    "status": ent.get("status") or "",
                    "opportunityId": (ent.get("linkedIdeaIds") or [""])[0],
                    "tags": [],
                    "score": sc,
                })

    # 6. Resources
    if _want("resource"):
        for r in state.get("resources") or []:
            r_title = str(r.get("name") or r["id"]).strip()
            body_txt = _join_parts([r.get("spec"), r.get("category"), r.get("supplierHint")], exclude=r_title)
            if not terms:
                sc, snip = 7, f"{r.get('category') or 'item'} · ${r.get('unitCost') or 0}"
            else:
                sc, snip = _score_text_match(terms, r_title, body_txt, [r.get("category") or ""])
            if sc > 0:
                results.append({
                    "type": "resource",
                    "id": r["id"],
                    "title": r_title,
                    "snippet": snip,
                    "badge": f"RESOURCE · ${r.get('unitCost') or 0}",
                    "status": r.get("category") or "",
                    "opportunityId": (r.get("dependentIdeaIds") or [""])[0],
                    "tags": [],
                    "score": sc,
                })

    results.sort(key=lambda r: (-r["score"], r["type"], r["title"]))
    capped = results[: max(1, min(100, int(limit or 40)))]
    return {"ok": True, "query": query, "total": len(results), "results": capped}


def _build_pattern_summary(
    *,
    opportunities: list[dict[str, Any]],
    self_graph: dict[str, Any],
    evidence: list[dict[str, Any]],
    thoughts: list[dict[str, Any]],
    idea_links: list[dict[str, Any]],
    state: dict[str, Any],
) -> dict[str, Any]:
    opp_title_map = {str(o["id"]): str(o.get("title") or o["id"]) for o in opportunities}

    # 1. Recurring Themes across Thoughts + Opportunities
    theme_map: dict[str, dict[str, Any]] = {}
    def _touch_theme(tag_raw: str, kind: str, item_id: str, item_title: str) -> None:
        tok = str(tag_raw or "").strip().lower()
        if len(tok) < 2:
            return
        bucket = theme_map.setdefault(tok, {"theme": tok, "count": 0, "ideaIds": [], "thoughtIds": [], "ideaTitles": [], "thoughtTitles": [], "titles": []})
        bucket["count"] += 1
        key = "ideaIds" if kind == "idea" else "thoughtIds"
        tkey = "ideaTitles" if kind == "idea" else "thoughtTitles"
        if item_id not in bucket[key]:
            bucket[key].append(item_id)
            bucket[tkey].append(item_title or item_id)
        if item_title and item_title not in bucket["titles"] and len(bucket["titles"]) < 5:
            bucket["titles"].append(item_title)

    for opp in opportunities:
        for tg in opp.get("leverageTags") or []:
            _touch_theme(tg, "idea", opp["id"], opp["title"])
    for th in thoughts:
        for tg in th.get("tags") or []:
            _touch_theme(tg, "thought", th["id"], th["title"])

    recurring_themes = sorted(
        [v for v in theme_map.values() if (len(v["ideaIds"]) + len(v["thoughtIds"])) >= 2],
        key=lambda x: (-(len(x["ideaIds"]) + len(x["thoughtIds"])), -x["count"], x["theme"]),
    )[:12]

    # 2. Sweet-Spot Convergence (Interest x Edge x Pull)
    active = [o for o in opportunities if o["status"] != "killed"]
    convergence: list[dict[str, Any]] = []
    for o in active:
        sc = o["scores"]
        conv = round(0.35 * sc["market_pull"] + 0.35 * sc["personal_edge"] + 0.30 * sc.get("interest_fit", 50), 1)
        convergence.append({
            "id": o["id"],
            "title": o["title"],
            "status": o["status"],
            "convergenceScore": conv,
            "market_pull": sc["market_pull"],
            "personal_edge": sc["personal_edge"],
            "interest_fit": sc.get("interest_fit", 50),
            "confidence": sc["confidence"],
            "passesConstraints": o["constraints"]["passes"],
            "antiGoalWarnings": [a["detail"] for a in (o["constraints"].get("advisories") or [])],
        })
    convergence.sort(key=lambda x: (0 if x["passesConstraints"] else 1, -x["convergenceScore"], -x["confidence"]))

    # 3. Shared Leverage (Interests, Skills & Resources spanning >= 2 ideas)
    shared_leverage: list[dict[str, Any]] = []
    for label, pool in (
        ("interest", self_graph.get("interests") or []),
        ("skill", self_graph.get("verifiableSkills") or []),
        ("asset", self_graph.get("ownedAssets") or []),
        ("network", self_graph.get("socialAgency") or []),
    ):
        for item in pool:
            txt = str(item.get("name") or item.get("network") or item) if isinstance(item, dict) else str(item)
            toks = [w for w in re.findall(r"[a-z0-9]{3,}", txt.lower()) if w not in {"and", "the", "for", "with"}]
            if not toks:
                continue
            matched = [
                o["id"]
                for o in active
                if any(t in (f"{o['title']} {o['problem_statement']} {' '.join(o.get('leverageTags') or [])}".lower()) for t in toks)
            ]
            if len(matched) >= 2:
                shared_leverage.append({
                    "type": label,
                    "label": txt,
                    "ideaIds": matched,
                    "ideaTitles": [opp_title_map.get(oid, oid) for oid in matched],
                    "count": len(matched),
                })
    for r in state.get("resources") or []:
        deps = r.get("dependentIdeaIds") or []
        if len(deps) >= 2:
            shared_leverage.append({
                "type": "resource",
                "label": r["name"],
                "ideaIds": deps,
                "ideaTitles": [opp_title_map.get(oid, oid) for oid in deps],
                "count": len(deps),
            })
    shared_leverage.sort(key=lambda x: (-x["count"], x["type"], x["label"]))

    # 4. Blind-Spot Patterns (recurring unknown/contradicted risk categories for active ideas only)
    active_opp_ids = {str(o["id"]) for o in active}
    cat_risks: dict[str, dict[str, Any]] = {}
    for ev in evidence:
        if ev["confidence"] in ("Unknown", "Contradicted", "Assumed") and int(ev.get("riskWeight") or 3) >= 4:
            raw_oids = ev.get("opportunityIds") or [ev.get("opportunityId")]
            active_ev_oids = [str(oid) for oid in raw_oids if oid and str(oid) in active_opp_ids]
            if not active_ev_oids:
                continue
            cat = ev["category"]
            b = cat_risks.setdefault(cat, {"category": cat, "gapCount": 0, "contradictions": 0, "ideaIds": [], "ideaTitles": []})
            b["gapCount"] += 1
            if ev["confidence"] == "Contradicted":
                b["contradictions"] += 1
            for oid in active_ev_oids:
                if oid not in b["ideaIds"]:
                    b["ideaIds"].append(oid)
                    b["ideaTitles"].append(opp_title_map.get(oid, oid))
    blind_spots = sorted(cat_risks.values(), key=lambda x: (-x["contradictions"], -x["gapCount"], x["category"]))

    # 5. Constellation Graph Nodes & Edges
    nodes: list[dict[str, Any]] = []
    for o in opportunities:
        nodes.append({
            "nodeKey": f"idea:{o['id']}",
            "type": "idea",
            "id": o["id"],
            "label": o["title"],
            "status": o["status"],
            "passesConstraints": o["constraints"]["passes"],
            "score": round(0.4 * o["scores"]["market_pull"] + 0.4 * o["scores"]["personal_edge"] + 0.2 * o["scores"].get("interest_fit", 50)),
        })
    for th in thoughts:
        if th["status"] == "archived":
            continue
        nodes.append({
            "nodeKey": f"thought:{th['id']}",
            "type": "thought",
            "id": th["id"],
            "label": th["title"],
            "status": th["status"],
            "passesConstraints": True,
            "score": int(th.get("energyScore") or 3) * 20,
        })

    edges = [
        {
            "id": lk["id"],
            "sourceKey": f"{lk['sourceType']}:{lk['sourceId']}",
            "targetKey": f"{lk['targetType']}:{lk['targetId']}",
            "relation": lk["relation"],
            "note": lk["note"],
            "strength": lk["strength"],
            "origin": lk["origin"],
        }
        for lk in idea_links
    ]

    return {
        "recurringThemes": recurring_themes,
        "convergenceSweetSpots": convergence[:8],
        "sharedLeverage": shared_leverage[:12],
        "blindSpotPatterns": blind_spots[:8],
        "graph": {"nodes": nodes, "edges": edges},
    }


def analyze_patterns() -> dict[str, Any]:
    ds = get_decision_state()
    return {
        "ok": True,
        "patterns": ds["patternSummary"],
        "ideaLinks": ds["ideaLinks"],
        "thoughts": ds["thoughts"],
        "stats": ds["stats"],
    }
