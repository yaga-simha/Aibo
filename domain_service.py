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


def project_opportunity(
    cand: dict[str, Any],
    self_graph: dict[str, Any],
    evidence_atoms: list[dict[str, Any]],
    bets: list[dict[str, Any]],
    profile: dict[str, Any] | None = None,
    buyers: list[dict[str, Any]] | None = None,
    experiments: list[dict[str, Any]] | None = None,
    meta: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Project a candidate row + linked evidence/bets into a full OpportunityNode view."""
    m = meta or meta_loader.load_meta_bundle()
    c = copy.deepcopy(cand)
    oid = str(c.get("id") or "")
    opp_status = _norm_opp_status(c.get("oppStatus") or c.get("status"), str(c.get("reviewStatus") or "inbox"))
    mcda = meta_loader.compute_opportunity_mcda(
        c,
        self_graph=self_graph,
        evidence_atoms=evidence_atoms,
        bets=bets,
        profile=profile,
        buyers=buyers,
        experiments=experiments,
        meta=m,
    )
    constraint_eval = meta_loader.evaluate_self_graph_constraints(c, self_graph=self_graph, profile=profile, meta=m)
    econ = c.get("econ") if isinstance(c.get("econ"), dict) else {}

    linked_atoms = [
        a for a in evidence_atoms
        if oid and (str(a.get("opportunityId") or "") == oid or oid in (a.get("opportunityIds") or []))
    ]
    linked_bets = [b for b in bets if str(b.get("opportunityId") or "") == oid]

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
        "required_weekly_hours": float(c.get("requiredWeeklyHours") if c.get("requiredWeeklyHours") is not None else 15.0),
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

    opportunities = [
        project_opportunity(
            c,
            self_graph=effective_sg,
            evidence_atoms=evidence,
            bets=bets,
            profile=profile,
            buyers=buyers,
            experiments=experiments,
            meta=meta,
        )
        for c in candidates
    ]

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


def upsert_opportunity(payload: dict[str, Any], actor: str = "founder") -> dict[str, Any]:
    """Create or update an OpportunityNode. Strictly enforces non-empty kill_reason when status='killed'."""
    if not isinstance(payload, dict):
        raise ValueError("Opportunity payload must be a JSON object.")
    oid = str(payload.get("id") or f"opp-{uuid.uuid4().hex[:8]}").strip()
    existing_state = db.read_state_readonly()
    prev = next((c for c in (existing_state.get("candidates") or []) if c.get("id") == oid), None)

    merged: dict[str, Any] = copy.deepcopy(prev) if prev else {
        "id": oid,
        "track": "SaaS & Workflow",
        "reviewStatus": "inbox",
        "knockouts": {"k1": True, "k2": True, "k3": True, "k4": True, "k5": True},
        "scores": {},
        "econ": {
            "sellPrice": 500,
            "landedBom": 20,
            "outsourcedMfg": 0,
            "pkgShip": 0,
            "scrapPct": 2,
            "capex": 1000,
            "initialInventory": 0,
            "liquidationPct": 50,
            "targetMonthlyUnits": 10,
        },
        "dossier": {},
    }

    if "title" in payload or "name" in payload:
        merged["name"] = str(payload.get("title") or payload.get("name") or merged.get("name") or "Untitled Opportunity").strip()
    if "track" in payload and payload["track"]:
        merged["track"] = str(payload["track"]).strip()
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

    if auto_detect_contradictions and opp_id and conf in ("Verified", "Contradicted", "Assumed"):
        import gemini_bridge  # local lazy import keeps clean layer DAG

        existing_other = [e for e in existing_all if e["id"] != payload.get("id")]
        contradictions_found = gemini_bridge.detect_contradictions([payload], existing_other, target_opportunity_id=opp_id)
        if contradictions_found and not payload.get("contradictsId") and not payload.get("contradicts_id"):
            payload = {**payload, "contradictsId": contradictions_found[0]["existingId"]}

    saved = db.upsert_evidence({**payload, "confidence": conf, "category": cat, "evidenceMode": mode, "actor": act})

    # If caller explicitly created a conflicting Verified/Contradicted fact, mark conflicting Assumed atoms as Contradicted
    flipped_ids: list[str] = []
    if contradictions_found and conf in ("Verified", "Contradicted"):
        for c_item in contradictions_found:
            ex_id = c_item["existingId"]
            ex_atom = next((e for e in existing_all if e["id"] == ex_id), None)
            if ex_atom and ex_atom["confidence"] == "Assumed":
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
        default_dl = (dt.date.today() + dt.timedelta(days=5)).isoformat()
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
            ev_res = upsert_evidence(
                {**target_ev, "confidence": update_evidence_confidence},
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
    title = str(ov.get("title") or th["title"]).strip()
    prob = str(ov.get("problem_statement") or th["body"] or th["title"]).strip()
    buyer = str(ov.get("target_buyer") or "Target B2B Buyers (to be defined)").strip()
    tags = list(dict.fromkeys([*(th.get("tags") or []), *(ov.get("leverage_tags") or [])]))
    kc = ov.get("kill_criteria") or [
        {"id": "kc-1", "criterion": "Fewer than 3 of 8 target buyers confirm acute recurring pain", "triggered": False}
    ]

    opp_res = upsert_opportunity(
        {
            "id": opp_id,
            "title": title,
            "problem_statement": prob,
            "target_buyer": buyer,
            "track": ov.get("track") or "SaaS & Workflow",
            "status": ov.get("status") or "exploring",
            "kill_criteria": kc,
            "leverage_tags": tags,
            "capital_required": ov.get("estimated_capital_usd", 1500),
            "required_weekly_hours": ov.get("required_weekly_hours", 12),
            "payback_days": ov.get("payback_days", 45),
        },
        actor=actor,
    )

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

    return {
        "ok": True,
        "thought": updated_th,
        "opportunity": opp_res["opportunity"],
        "link": link_rec,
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
        snippet = ("..." if start > 0 else "") + hay_body[start:end].strip() + ("..." if end < len(hay_body) else "")
    else:
        snippet = hay_body[:160].strip()
    return score, snippet


def search_workspace(
    query: str,
    types: list[str] | None = None,
    tags: list[str] | None = None,
    limit: int = 40,
) -> dict[str, Any]:
    """Full-text multi-term ranked search across Thoughts, Ideas, Graveyard, Evidence, Bets, Links, Entities & Resources."""
    q_clean = str(query or "").strip().lower()
    terms = [t for t in re.findall(r"[a-z0-9_+.-]{2,}", q_clean)]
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
            body_txt = " | ".join([th.get("body") or "", th.get("kind") or "", th.get("status") or ""])
            if not terms:
                sc, snip = 10 + int(th.get("energyScore") or 3), (th.get("body") or th.get("title") or "")[:150]
            else:
                sc, snip = _score_text_match(terms, th.get("title") or "", body_txt, th_tags)
            if sc > 0:
                results.append({
                    "type": "thought",
                    "id": th["id"],
                    "title": th["title"],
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
        body_txt = " | ".join([
            c.get("whatItIs") or "",
            dos.get("problemSolved") or "",
            dos.get("solutionDetail") or "",
            c.get("buyer") or "",
            c.get("moat") or "",
            c.get("killReason") or "",
            " ".join(str(kc.get("criterion") if isinstance(kc, dict) else kc) for kc in (c.get("killCriteria") or [])),
        ])
        if not terms:
            sc, snip = 15, (dos.get("problemSolved") or c.get("whatItIs") or "")[:150]
        else:
            sc, snip = _score_text_match(terms, c.get("name") or "", body_txt, c_tags)
        if sc > 0:
            results.append({
                "type": ent_type,
                "id": c["id"],
                "title": c.get("name") or c["id"],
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
            parent_names = " ".join(cand_name_map.get(oid, "") for oid in (ev.get("opportunityIds") or [ev.get("opportunityId") or ""]))
            body_txt = " | ".join([ev.get("claim") or "", ev.get("category") or "", ev.get("confidence") or "", ev.get("sourceUrl") or "", ev.get("opportunityId") or "", parent_names])
            if not terms:
                sc, snip = 12, (ev.get("claim") or "")[:150]
            else:
                sc, snip = _score_text_match(terms, ev.get("claim") or "", body_txt, [ev.get("category") or "", ev.get("confidence") or ""])
            if sc > 0:
                results.append({
                    "type": "evidence",
                    "id": ev["id"],
                    "title": (ev.get("claim") or "")[:92],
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
            body_txt = " | ".join([b.get("hypothesis") or "", b.get("successMetric") or "", b.get("outcome") or "", b.get("opportunityId") or "", parent_name])
            title = b.get("title") or b.get("hypothesis") or b["id"]
            if not terms:
                sc, snip = 9, (b.get("hypothesis") or "")[:150]
            else:
                sc, snip = _score_text_match(terms, title, body_txt, [b.get("status") or ""])
            if sc > 0:
                results.append({
                    "type": "bet",
                    "id": b["id"],
                    "title": title[:92],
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
            body_txt = " | ".join([ent.get("productOrReq") or "", ent.get("painQuote") or "", ent.get("notes") or "", ent.get("location") or ""])
            if not terms:
                sc, snip = 8, (ent.get("productOrReq") or ent.get("painQuote") or "")[:150]
            else:
                sc, snip = _score_text_match(terms, ent.get("name") or "", body_txt, [ent.get("role") or ""])
            if sc > 0:
                results.append({
                    "type": "entity",
                    "id": ent["id"],
                    "title": ent.get("name") or ent["id"],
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
            body_txt = " | ".join([r.get("spec") or "", r.get("category") or "", r.get("supplierHint") or ""])
            if not terms:
                sc, snip = 7, f"{r.get('category') or 'item'} · ${r.get('unitCost') or 0}"
            else:
                sc, snip = _score_text_match(terms, r.get("name") or "", body_txt, [r.get("category") or ""])
            if sc > 0:
                results.append({
                    "type": "resource",
                    "id": r["id"],
                    "title": r.get("name") or r["id"],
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
    # 1. Recurring Themes across Thoughts + Opportunities
    theme_map: dict[str, dict[str, Any]] = {}
    def _touch_theme(tag_raw: str, kind: str, item_id: str, item_title: str) -> None:
        tok = str(tag_raw or "").strip().lower()
        if len(tok) < 2:
            return
        bucket = theme_map.setdefault(tok, {"theme": tok, "count": 0, "ideaIds": [], "thoughtIds": [], "titles": []})
        bucket["count"] += 1
        key = "ideaIds" if kind == "idea" else "thoughtIds"
        if item_id not in bucket[key]:
            bucket[key].append(item_id)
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
                shared_leverage.append({"type": label, "label": txt, "ideaIds": matched, "count": len(matched)})
    for r in state.get("resources") or []:
        deps = r.get("dependentIdeaIds") or []
        if len(deps) >= 2:
            shared_leverage.append({"type": "resource", "label": r["name"], "ideaIds": deps, "count": len(deps)})
    shared_leverage.sort(key=lambda x: (-x["count"], x["type"], x["label"]))

    # 4. Blind-Spot Patterns (recurring unknown/contradicted risk categories + constraint breaches)
    cat_risks: dict[str, dict[str, Any]] = {}
    for ev in evidence:
        if ev["confidence"] in ("Unknown", "Contradicted", "Assumed") and int(ev.get("riskWeight") or 3) >= 4:
            cat = ev["category"]
            b = cat_risks.setdefault(cat, {"category": cat, "gapCount": 0, "contradictions": 0, "ideaIds": []})
            b["gapCount"] += 1
            if ev["confidence"] == "Contradicted":
                b["contradictions"] += 1
            for oid in (ev.get("opportunityIds") or [ev.get("opportunityId")]):
                if oid and oid not in b["ideaIds"]:
                    b["ideaIds"].append(oid)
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
