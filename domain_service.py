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
import hashlib
import json
import math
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
VALID_LINK_NODE_TYPES = ("idea", "thought", "entity", "resource", "equivalence_class")
VALID_LINK_RELATIONS = (
    "synergy",
    "builds_on",
    "variant_of",
    "prerequisite",
    "shared_buyer",
    "shared_tech",
    "conflicts_with",
    "inspired_by",
    "provides",
    "needs",
    "supplies_stage",
    "buys_from",
    "equivalent_to",
    "substitutes_for",
    "funds",
    "manages_supply_for",
    "reusable_for",
    "about_resource",
    "composes_idea",
    "flows_into",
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
        "outputCapability": str(c.get("outputCapability") or ""),
        "outputDomain": str(c.get("outputDomain") or ""),
        "outputUnitCost": c.get("outputUnitCost"),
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
    if "outputCapability" in payload or "output_capability" in payload:
        raw_oc = payload.get("outputCapability") if "outputCapability" in payload else payload.get("output_capability")
        merged["outputCapability"] = str(raw_oc or "").strip()
    if "outputDomain" in payload or "output_domain" in payload:
        raw_od = str(
            (payload.get("outputDomain") if "outputDomain" in payload else payload.get("output_domain")) or ""
        ).strip().lower()
        merged["outputDomain"] = raw_od if raw_od in ("", "physical", "financial", "digital", "operational") else ""
    if "outputUnitCost" in payload or "output_unit_cost" in payload:
        raw_ouc = payload.get("outputUnitCost") if "outputUnitCost" in payload else payload.get("output_unit_cost")
        if raw_ouc is None or str(raw_ouc).strip() == "":
            merged["outputUnitCost"] = None
        else:
            try:
                ouc_val = float(raw_ouc)
                merged["outputUnitCost"] = max(0.0, ouc_val) if math.isfinite(ouc_val) else None
            except (TypeError, ValueError):
                merged["outputUnitCost"] = None

    status = _norm_opp_status(payload.get("status") or payload.get("oppStatus") or merged.get("oppStatus"), str(merged.get("reviewStatus") or "inbox"))
    kill_reason = str(payload.get("kill_reason") if "kill_reason" in payload else (payload.get("killReason") if "killReason" in payload else merged.get("killReason", ""))).strip()
    if status == "killed" and not kill_reason:
        raise ValueError("kill_reason is strictly required when status is 'killed'.")
    explicit_non_kill = payload.get("status") or payload.get("oppStatus")
    if status != "killed" and explicit_non_kill in ("exploring", "validating", "active"):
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


def _compute_salvage_freed_capital_and_units(
    opp_id: str,
    state: dict[str, Any],
    *,
    conn: Any | None = None,
    meta: dict[str, Any] | None = None,
) -> tuple[float, list[dict[str, Any]], int]:
    """Compute freedCapitalUsd and collect salvaged assignment count & tagged recycled units for opp_id."""
    m = meta or meta_loader.load_meta_bundle()
    cands = state.get("candidates") or []
    cand_by_id = {str(c["id"]): c for c in cands if isinstance(c, dict) and c.get("id")}
    res_by_id = {str(r["id"]): r for r in (state.get("resources") or []) if isinstance(r, dict) and r.get("id")}
    ent_by_id = {str(e["id"]): e for e in (state.get("entities") or []) if isinstance(e, dict) and e.get("id")}
    stage_assignments = [
        sa for sa in (state.get("stageAssignments") or [])
        if str(sa.get("ideaId") or "") == opp_id
    ]
    salvaged_sas = [sa for sa in stage_assignments if str(sa.get("status") or "").lower() == "salvaged"]

    prov_tag = f"salvaged_from:{opp_id}"
    prov_low = prov_tag.lower()

    freed_from_res = 0.0
    counted_ir_res_ids: set[str] = set()
    if conn is not None:
        ir_rows = conn.execute(
            """SELECT ir.resource_id, ir.expense_group, ir.resource_type, ir.line_total, ir.salvage_pct,
                      r.salvageable
               FROM idea_resources ir
               LEFT JOIN resources r ON r.id = ir.resource_id
               WHERE ir.idea_id = ?""",
            (opp_id,),
        ).fetchall()
        for ir in ir_rows:
            exp_grp = str(ir["expense_group"] or "").strip().lower()
            rtype = str(ir["resource_type"] or "").strip().lower()
            lt = max(0.0, float(ir["line_total"] or 0.0))
            sp = max(0.0, min(100.0, float(ir["salvage_pct"] if ir["salvage_pct"] is not None else 50.0)))
            is_salvg = bool(ir["salvageable"]) if ir["salvageable"] is not None else True
            if lt > 0.0 and sp > 0.0 and (
                exp_grp == "capex"
                or (is_salvg and (exp_grp == "working_capital" or rtype in ("equipment", "facility", "capital_facility", "working_capital")))
            ):
                freed_from_res += lt * (sp / 100.0)
                counted_ir_res_ids.add(str(ir["resource_id"]))
    else:
        cand = cand_by_id.get(opp_id) or {}
        cand_res = cand.get("resources")
        raw_res: dict[str, Any] = cand_res if isinstance(cand_res, dict) else {}
        for grp_key in ("capexItems", "workingCapitalItems"):
            for it in raw_res.get(grp_key) or []:
                if not isinstance(it, dict):
                    continue
                rid = str(it.get("resourceId") or "")
                res_obj = res_by_id.get(rid) or {}
                is_salvg = bool(res_obj.get("salvageable", True))
                lt = max(0.0, float(it.get("lineTotal") or 0.0))
                raw_sp = it.get("salvagePct")
                sp = max(0.0, min(100.0, float(raw_sp) if raw_sp is not None else 50.0))
                if grp_key == "capexItems" or is_salvg:
                    if lt > 0.0 and sp > 0.0:
                        freed_from_res += lt * (sp / 100.0)
                        if rid:
                            counted_ir_res_ids.add(rid)

    freed_from_sas = 0.0
    for sa in salvaged_sas:
        atype = str(sa.get("assigneeType") or "").strip().lower()
        aid = str(sa.get("assigneeId") or "").strip()
        cost = max(0.0, float(sa.get("costEstimate") or 0.0))
        if cost <= 0.0:
            continue
        if atype == "resource" and aid in counted_ir_res_ids:
            continue
        freed_from_sas += cost

    freed_capital_usd = round(freed_from_res + freed_from_sas, 2)

    recycled_units: list[dict[str, Any]] = []
    seen_unit_keys: set[str] = set()

    for res in res_by_id.values():
        rtags = [str(t).strip() for t in (res.get("tags") or []) if str(t).strip()]
        if any(t.lower() == prov_low for t in rtags):
            uk = f"resource:{res['id']}"
            if uk not in seen_unit_keys:
                seen_unit_keys.add(uk)
                recycled_units.append({
                    "unitType": "resource",
                    "unitId": res["id"],
                    "unitKey": uk,
                    "name": res["name"],
                    "category": res.get("category") or "component",
                    "resourceDomain": res.get("resourceDomain") or "physical",
                    "unitCost": float(res.get("unitCost") or 0.0),
                    "provenanceTag": prov_tag,
                })

    for ent in ent_by_id.values():
        etags = [str(t).strip() for t in (ent.get("tags") or []) if str(t).strip()]
        tagged_caps = [
            cap for cap in (ent.get("capabilities") or [])
            if any(str(t).strip().lower() == prov_low for t in (cap.get("tags") or []))
        ]
        if any(t.lower() == prov_low for t in etags) or tagged_caps:
            uk = f"entity:{ent['id']}"
            if uk not in seen_unit_keys:
                seen_unit_keys.add(uk)
                recycled_units.append({
                    "unitType": "entity",
                    "unitId": ent["id"],
                    "unitKey": uk,
                    "name": ent["name"],
                    "role": ent.get("role") or "Supplier",
                    "weightedScore": _compute_entity_weighted_score(ent, m),
                    "capabilityIds": [c["id"] for c in tagged_caps],
                    "provenanceTag": prov_tag,
                })

    for c in cand_by_id.values():
        ctags = [str(t).strip() for t in (c.get("tags") or []) if str(t).strip()]
        if any(t.lower() == prov_low for t in ctags):
            uk = f"idea:{c['id']}"
            if uk not in seen_unit_keys:
                seen_unit_keys.add(uk)
                recycled_units.append({
                    "unitType": "idea",
                    "unitId": c["id"],
                    "unitKey": uk,
                    "name": str(c.get("name") or c["id"]),
                    "outputCapability": str(c.get("outputCapability") or ""),
                    "outputDomain": str(c.get("outputDomain") or ""),
                    "provenanceTag": prov_tag,
                })

    recycled_units.sort(key=lambda u: (str(u["unitType"]), str(u["unitId"])))
    return freed_capital_usd, recycled_units, len(salvaged_sas)


def _find_reuse_matches_for_unit_keys(unit_keys: set[str], limit: int = 5) -> list[dict[str, Any]]:
    if not unit_keys:
        return []
    synth = synthesize_reverse_circuits(limit=30, min_score=15.0)
    matches: list[dict[str, Any]] = []
    for bp in synth.get("blueprints") or []:
        bp_keys = set(bp.get("nodeKeys") or [])
        if bp_keys & unit_keys:
            matches.append(bp)
            if len(matches) >= limit:
                break
    return matches


def _salvage_opportunity_assets(opp_id: str, actor: str = "founder") -> dict[str, Any]:
    """
    Transition opp_id stage assignments to 'salvaged' (preserving pre_salvage_status),
    tag linked resources, verified entities/capabilities, and reusable sub-ideas with
    'salvaged_from:<opp_id>', recalculate bench & fresh reuse matches, and log audit run.
    """
    act = db.normalize_actor(actor, default="founder")
    meta = meta_loader.load_meta_bundle()
    prov_tag = f"salvaged_from:{opp_id}"
    prov_low = prov_tag.lower()
    now = db.utc_now_iso()

    newly_salvaged_sas = 0
    newly_tagged = 0

    with db._DB_LOCK:
        db.init_db()
        with db.get_connection() as conn:
            conn.execute("BEGIN IMMEDIATE")
            try:
                state_now = db._read_state_from_conn(conn)
                cand_by_id = {str(c["id"]): c for c in (state_now.get("candidates") or []) if isinstance(c, dict) and c.get("id")}
                cand = cand_by_id.get(opp_id)
                if cand is None:
                    raise KeyError(f"Opportunity '{opp_id}' not found.")

                ent_by_id = {str(e["id"]): e for e in (state_now.get("entities") or []) if isinstance(e, dict) and e.get("id")}
                res_by_id = {str(r["id"]): r for r in (state_now.get("resources") or []) if isinstance(r, dict) and r.get("id")}

                # 1. Mark stage assignments as 'salvaged', saving pre_salvage_status
                sa_rows = conn.execute(
                    "SELECT id, status, pre_salvage_status, assignee_type, assignee_id, capability_id FROM idea_stage_assignments WHERE idea_id = ?",
                    (opp_id,),
                ).fetchall()

                linked_res_ids: set[str] = set()
                linked_ent_caps: dict[str, set[str]] = {}
                linked_sub_idea_ids: set[str] = set()

                for sr in sa_rows:
                    cur_st = str(sr["status"] or "planned").strip().lower()
                    if cur_st != "salvaged":
                        pre_st = db._norm_pre_salvage_status(cur_st) or "planned"
                        conn.execute(
                            "UPDATE idea_stage_assignments SET status = 'salvaged', pre_salvage_status = ?, updated_at = ? WHERE id = ?",
                            (pre_st, now, str(sr["id"])),
                        )
                        newly_salvaged_sas += 1
                    atype = str(sr["assignee_type"] or "").strip().lower()
                    aid = str(sr["assignee_id"] or "").strip()
                    cid = str(sr["capability_id"] or "").strip()
                    if atype == "resource" and aid:
                        linked_res_ids.add(aid)
                    elif atype == "entity" and aid:
                        caps_set = linked_ent_caps.setdefault(aid, set())
                        if cid:
                            caps_set.add(cid)
                    elif atype == "idea" and aid and aid != opp_id:
                        linked_sub_idea_ids.add(aid)

                # Also gather linked resources, entities, and sub-ideas from idea_resources, circuit_flows, and linkedEntities
                for ir in conn.execute(
                    "SELECT DISTINCT resource_id FROM idea_resources WHERE idea_id = ?",
                    (opp_id,),
                ).fetchall():
                    if ir["resource_id"]:
                        linked_res_ids.add(str(ir["resource_id"]))

                for cf in conn.execute(
                    "SELECT from_node_type, from_node_id, to_node_type, to_node_id, flow_type FROM circuit_flows WHERE idea_id = ?",
                    (opp_id,),
                ).fetchall():
                    fnt = str(cf["from_node_type"] or "").strip().lower()
                    fni = str(cf["from_node_id"] or "").strip()
                    tnt = str(cf["to_node_type"] or "").strip().lower()
                    tni = str(cf["to_node_id"] or "").strip()
                    ft = str(cf["flow_type"] or "").strip().lower()
                    if fnt == "resource" and fni:
                        linked_res_ids.add(fni)
                    if tnt == "resource" and tni:
                        linked_res_ids.add(tni)
                    if fnt == "entity" and fni:
                        linked_ent_caps.setdefault(fni, set())
                    if tnt == "entity" and tni:
                        linked_ent_caps.setdefault(tni, set())
                    if fnt == "idea" and fni and fni != opp_id and ft != "revenue":
                        linked_sub_idea_ids.add(fni)

                for lk in cand.get("linkedEntities") or []:
                    if isinstance(lk, dict) and lk.get("entityId"):
                        linked_ent_caps.setdefault(str(lk["entityId"]).strip(), set())

                # 2a. Tag owned/salvageable resources and promote is_standalone = 1
                for rid in sorted(linked_res_ids):
                    res = res_by_id.get(rid)
                    if res is None:
                        continue
                    raw_rmeta = res.get("metadata")
                    rmeta: dict[str, Any] = raw_rmeta if isinstance(raw_rmeta, dict) else {}
                    is_owned_or_salvageable = bool(
                        res.get("salvageable", True)
                        or res.get("isStandalone")
                        or rmeta.get("owned")
                        or str(res.get("category") or "") in ("equipment", "facility", "capital_facility", "working_capital")
                    )
                    if not is_owned_or_salvageable:
                        continue
                    if not res.get("isStandalone"):
                        conn.execute(
                            "UPDATE resources SET is_standalone = 1, updated_at = ? WHERE id = ?",
                            (now, rid),
                        )
                        newly_tagged += 1
                    cur_tags = [str(t).strip() for t in (res.get("tags") or []) if str(t).strip()]
                    if not any(t.lower() == prov_low for t in cur_tags):
                        db.update_record_tags(conn, "resources", rid, [*cur_tags, prov_tag])
                        newly_tagged += 1

                # 2b. Tag verified entities & capabilities
                for eid, cap_ids in sorted(linked_ent_caps.items()):
                    ent = ent_by_id.get(eid)
                    if ent is None:
                        continue
                    w_score = _compute_entity_weighted_score(ent, meta)
                    ent_st = str(ent.get("status") or "").strip().lower()
                    ent_qualified = (ent_st in ("active", "verified")) or (w_score >= 60)
                    if ent_qualified:
                        cur_etags = [str(t).strip() for t in (ent.get("tags") or []) if str(t).strip()]
                        if not any(t.lower() == prov_low for t in cur_etags):
                            db.update_record_tags(conn, "entities", eid, [*cur_etags, prov_tag])
                            newly_tagged += 1
                    for cap in ent.get("capabilities") or []:
                        cid = str(cap.get("id") or "")
                        if not cid:
                            continue
                        cap_qualified = bool(cap.get("verified")) or (cid in cap_ids) or ent_qualified
                        if not cap_qualified:
                            continue
                        cur_ctags = [str(t).strip() for t in (cap.get("tags") or []) if str(t).strip()]
                        if not any(t.lower() == prov_low for t in cur_ctags):
                            db.update_record_tags(conn, "entity_capabilities", cid, [*cur_ctags, prov_tag])
                            newly_tagged += 1

                # 2c. Tag reusable sub-ideas (opp_id itself if outputCapability != '' AND composed sub-ideas with outputCapability != '')
                for idea_chk_id in sorted({opp_id, *linked_sub_idea_ids}):
                    ic = cand_by_id.get(idea_chk_id)
                    if ic is None:
                        continue
                    if not str(ic.get("outputCapability") or "").strip():
                        continue
                    cur_itags = [str(t).strip() for t in (ic.get("tags") or []) if str(t).strip()]
                    if not any(t.lower() == prov_low for t in cur_itags):
                        db.update_record_tags(conn, "ideas", idea_chk_id, [*cur_itags, prov_tag])
                        newly_tagged += 1

                conn.commit()
                fresh_state = db._read_state_from_conn(conn)
                freed_capital_usd, recycled_units, salvaged_sa_cnt = _compute_salvage_freed_capital_and_units(
                    opp_id,
                    fresh_state,
                    conn=conn,
                    meta=meta,
                )
                db.export_snapshot(conn)
            except Exception:
                conn.rollback()
                raise

    # 3. Recalculate Bench status & fresh Reuse Radar matches outside lock
    build_resource_graph_intelligence(state=fresh_state, meta=meta)
    recycled_keys = {str(u["unitKey"]) for u in recycled_units}
    new_reuse_matches = _find_reuse_matches_for_unit_keys(recycled_keys, limit=5)

    salvage_manifest: dict[str, Any] = {
        "killedIdeaId": opp_id,
        "salvagedAssignmentCount": salvaged_sa_cnt,
        "recycledUnits": recycled_units,
        "newReuseMatches": new_reuse_matches,
        "freedCapitalUsd": freed_capital_usd,
    }

    # 4. Append-only audit log with idempotency guard
    prior_runs = [
        r for r in db.list_agent_runs(limit=30, action="graveyard_salvage")
        if (r.get("details") or {}).get("killedIdeaId") == opp_id
    ]
    already_logged_identical = False
    if newly_salvaged_sas == 0 and newly_tagged == 0 and prior_runs:
        last_det = prior_runs[0].get("details") or {}
        last_keys = sorted(str(u.get("unitKey") or "") for u in (last_det.get("recycledUnits") or []))
        cur_keys = sorted(str(u.get("unitKey") or "") for u in recycled_units)
        if (
            int(last_det.get("salvagedAssignmentCount") or 0) == salvaged_sa_cnt
            and last_keys == cur_keys
            and float(last_det.get("freedCapitalUsd") or 0.0) == float(freed_capital_usd)
        ):
            already_logged_identical = True

    if not already_logged_identical:
        db.record_agent_run(
            actor=act,
            action="graveyard_salvage",
            dry_run=False,
            affected_count=len(recycled_units),
            summary=f"Salvaged {len(recycled_units)} unit(s) from killed idea {opp_id}",
            details=salvage_manifest,
            export_snap=True,
        )

    return salvage_manifest


def _restore_salvaged_assets(opp_id: str) -> tuple[int, int]:
    """Restore salvaged stage assignments and clear 'salvaged_from:<opp_id>' from all 4 tag tables."""
    prov_low = f"salvaged_from:{opp_id}".lower()
    now = db.utc_now_iso()
    restored_cnt = 0
    cleared_tags_cnt = 0

    with db._DB_LOCK:
        db.init_db()
        with db.get_connection() as conn:
            conn.execute("BEGIN IMMEDIATE")
            try:
                sa_rows = conn.execute(
                    "SELECT id, pre_salvage_status FROM idea_stage_assignments WHERE idea_id = ? AND LOWER(status) = 'salvaged'",
                    (opp_id,),
                ).fetchall()
                for sr in sa_rows:
                    restored_status = db._norm_pre_salvage_status(sr["pre_salvage_status"]) or "planned"
                    conn.execute(
                        "UPDATE idea_stage_assignments SET status = ?, pre_salvage_status = '', updated_at = ? WHERE id = ?",
                        (restored_status, now, str(sr["id"])),
                    )
                    restored_cnt += 1

                for tbl in db.VALID_TAG_TABLES:
                    rows = conn.execute(f"SELECT id, tags_json FROM {tbl}").fetchall()
                    for row in rows:
                        try:
                            cur_tags = json.loads(row["tags_json"] or "[]")
                        except json.JSONDecodeError:
                            cur_tags = []
                        if not isinstance(cur_tags, list) or not cur_tags:
                            continue
                        cleaned = [str(t).strip() for t in cur_tags if str(t).strip() and str(t).strip().lower() != prov_low]
                        if len(cleaned) != len(cur_tags):
                            db.update_record_tags(conn, tbl, str(row["id"]), cleaned)
                            cleared_tags_cnt += 1

                conn.commit()
                db.export_snapshot(conn)
            except Exception:
                conn.rollback()
                raise

    return restored_cnt, cleared_tags_cnt


def upsert_opportunity(payload: dict[str, Any], actor: str = "founder") -> dict[str, Any]:
    """Create or update an OpportunityNode. Strictly enforces non-empty kill_reason when status='killed'."""
    if not isinstance(payload, dict):
        raise ValueError("Opportunity payload must be a JSON object.")
    oid = str(payload.get("id") or f"opp-{uuid.uuid4().hex[:8]}").strip()
    existing_state = db.read_state_readonly()
    prev = next((c for c in (existing_state.get("candidates") or []) if c.get("id") == oid), None)
    prev_status = _norm_opp_status(prev.get("oppStatus"), str(prev.get("reviewStatus") or "inbox")) if prev else ""
    oid, merged, status = build_merged_candidate({**payload, "id": oid}, prev=prev)

    is_unkill = prev_status == "killed" and status != "killed"
    if is_unkill:
        prov_low = f"salvaged_from:{oid}".lower()
        if isinstance(merged.get("tags"), list):
            merged["tags"] = [t for t in merged["tags"] if str(t).strip().lower() != prov_low]
        if "kill_reason" not in payload and "killReason" not in payload:
            merged["killReason"] = ""

    saved_cand = db.upsert_idea(merged, prepend=(prev is None))
    act = db.normalize_actor(actor, default="founder")

    restored_cnt = 0
    cleared_cnt = 0
    if is_unkill:
        restored_cnt, cleared_cnt = _restore_salvaged_assets(oid)
        build_resource_graph_intelligence(state=db.read_state_readonly())
        db.record_agent_run(
            actor=act,
            action="graveyard_restore",
            dry_run=False,
            affected_count=restored_cnt,
            summary=f"Restored '{saved_cand['name']}' ({oid}) to '{status}' ({restored_cnt} assignment(s), {cleared_cnt} tag record(s)).",
            details={
                "ideaId": oid,
                "targetStatus": status,
                "restoredAssignments": restored_cnt,
                "clearedTagsCount": cleared_cnt,
            },
            export_snap=True,
        )
        db.add_note(
            idea_id=oid,
            category="DECISION",
            body=f"[RESTORED -> {status.upper()}] Restored {restored_cnt} salvaged assignment(s) and cleared {cleared_cnt} provenance tag record(s).",
        )
    else:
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
    out: dict[str, Any] = {"ok": True, "opportunity": opp_view, "candidate": saved_cand}
    if is_unkill:
        out["restoredAssignmentCount"] = restored_cnt
        out["clearedTagsCount"] = cleared_cnt
    return out


def kill_opportunity(
    opp_id: str,
    kill_reason: str,
    triggered_criteria: list[str] | None = None,
    actor: str = "founder",
) -> dict[str, Any]:
    """Explicitly move an OpportunityNode to 'killed' (Graveyard) with mandatory kill_reason & triggered criteria, and salvage assets."""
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
    manifest = _salvage_opportunity_assets(opp_id, actor=actor)
    res["salvageManifest"] = manifest
    return res


def recycle_opportunity(
    opp_id: str,
    kill_reason: str = "",
    actor: str = "founder",
) -> dict[str, Any]:
    """Idempotently harvest/salvage assets from a killed Graveyard opportunity (or kill + salvage if kill_reason supplied)."""
    state = db.read_state_readonly()
    cand = next((c for c in (state.get("candidates") or []) if c.get("id") == opp_id), None)
    if cand is None:
        raise KeyError(f"Opportunity '{opp_id}' not found.")
    cur_status = _norm_opp_status(cand.get("oppStatus"), str(cand.get("reviewStatus") or "inbox"))
    if cur_status != "killed":
        reason = str(kill_reason or "").strip()
        if not reason:
            raise ValueError("kill_reason is strictly required to recycle a non-killed Opportunity into the Graveyard.")
        killed_res = kill_opportunity(opp_id, kill_reason=reason, actor=actor)
        return {
            "ok": True,
            "ideaId": opp_id,
            "status": "killed",
            "salvageManifest": killed_res["salvageManifest"],
            "opportunity": killed_res.get("opportunity"),
        }
    manifest = _salvage_opportunity_assets(opp_id, actor=actor)
    return {
        "ok": True,
        "ideaId": opp_id,
        "status": "killed",
        "salvageManifest": manifest,
    }


def get_opportunity_salvage_manifest(opp_id: str) -> dict[str, Any]:
    """Read-only salvage manifest for a killed/restored opportunity."""
    state = db.read_state_readonly()
    cand = next((c for c in (state.get("candidates") or []) if c.get("id") == opp_id), None)
    if cand is None:
        raise KeyError(f"Opportunity '{opp_id}' not found.")
    opp_status = _norm_opp_status(cand.get("oppStatus"), str(cand.get("reviewStatus") or "inbox"))
    meta = meta_loader.load_meta_bundle()
    with db._DB_LOCK:
        db.init_db()
        with db.get_connection() as conn:
            freed_capital_usd, recycled_units, salvaged_sa_cnt = _compute_salvage_freed_capital_and_units(
                opp_id,
                state,
                conn=conn,
                meta=meta,
            )
    recycled_keys = {str(u["unitKey"]) for u in recycled_units}
    new_reuse_matches = _find_reuse_matches_for_unit_keys(recycled_keys, limit=5)
    audit_runs = [
        r for r in db.list_agent_runs(limit=50, action="graveyard_salvage")
        if (r.get("details") or {}).get("killedIdeaId") == opp_id
    ]
    return {
        "ok": True,
        "killedIdeaId": opp_id,
        "status": opp_status,
        "salvagedAssignmentCount": salvaged_sa_cnt,
        "recycledUnits": recycled_units,
        "newReuseMatches": new_reuse_matches,
        "freedCapitalUsd": freed_capital_usd,
        "auditRuns": audit_runs,
    }


def restore_opportunity(
    opp_id: str,
    target_status: str = "exploring",
    actor: str = "founder",
) -> dict[str, Any]:
    """Restore a killed Graveyard opportunity back to active pipeline, recovering pre_salvage_status & clearing provenance tags."""
    norm_target = str(target_status or "exploring").strip().lower()
    if norm_target not in ("exploring", "validating", "active"):
        raise ValueError(f"Invalid target_status '{target_status}' (expected exploring|validating|active).")
    state = db.read_state_readonly()
    cand = next((c for c in (state.get("candidates") or []) if c.get("id") == opp_id), None)
    if cand is None:
        raise KeyError(f"Opportunity '{opp_id}' not found.")

    cur_status = _norm_opp_status(cand.get("oppStatus"), str(cand.get("reviewStatus") or "inbox"))
    res = upsert_opportunity(
        {
            "id": opp_id,
            "status": norm_target,
            "kill_reason": "",
        },
        actor=actor,
    )
    restored_cnt = int(res.get("restoredAssignmentCount") or 0)
    cleared_cnt = int(res.get("clearedTagsCount") or 0)
    if cur_status != "killed":
        # Clean up any leftover salvaged state idempotently
        r_extra, c_extra = _restore_salvaged_assets(opp_id)
        restored_cnt += r_extra
        cleared_cnt += c_extra
        if r_extra or c_extra:
            build_resource_graph_intelligence(state=db.read_state_readonly())
    return {
        "ok": True,
        "ideaId": opp_id,
        "status": norm_target,
        "restoredAssignmentCount": restored_cnt,
        "clearedTagsCount": cleared_cnt,
        "opportunity": res.get("opportunity"),
    }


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
    for src_k, dst_k in (
        ("outputCapability", "outputCapability"),
        ("output_capability", "outputCapability"),
        ("outputDomain", "outputDomain"),
        ("output_domain", "outputDomain"),
        ("outputUnitCost", "outputUnitCost"),
        ("output_unit_cost", "outputUnitCost"),
    ):
        if src_k in ov:
            opp_payload[dst_k] = ov[src_k]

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

    inherited_links: list[dict[str, Any]] = []
    inherited_assignments: list[dict[str, Any]] = []
    raw_lrk = th.get("linkedResourceKeys") or []
    if raw_lrk:
        state_now = db.read_state_readonly()
        ent_map = {str(e["id"]): e for e in (state_now.get("entities") or []) if isinstance(e, dict) and e.get("id")}
        res_map = {str(r["id"]): r for r in (state_now.get("resources") or []) if isinstance(r, dict) and r.get("id")}
        meta_b = meta_loader.load_meta_bundle()
        for rk in raw_lrk:
            if ":" not in str(rk):
                continue
            t_type, t_id = str(rk).split(":", 1)
            t_type = t_type.strip().lower()
            t_id = t_id.strip()
            if not t_id or t_type not in ("entity", "resource", "equivalence_class", "idea"):
                continue
            if t_type == "idea" and t_id == opp_id:
                continue
            inh_lk = db.upsert_idea_link({
                "sourceType": t_type,
                "sourceId": t_id,
                "targetType": "idea",
                "targetId": opp_id,
                "relation": "reusable_for",
                "note": f"Inherited from promoted thought '{th['title']}'",
                "strength": max(3, int(th.get("energyScore") or 4)),
                "origin": "manual",
            })
            inherited_links.append(inh_lk)
            if t_type == "entity" and t_id in ent_map:
                ent = ent_map[t_id]
                rg = meta_loader.classify_entity_role_group(ent.get("role"), meta=meta_b)
                is_demand = ent.get("role") in ("Buyer", "Customer", "Client", "Integrator") or rg == "demand"
                stage = "distribution" if is_demand else ("finance" if rg == "finance" else ("fulfillment" if rg == "supply_chain" else "sourcing"))
                step = 4 if is_demand else (3 if rg in ("finance", "supply_chain") else 1)
                sa = db.upsert_stage_assignment({
                    "ideaId": opp_id,
                    "stage": stage,
                    "sequenceStep": step,
                    "assigneeType": "entity",
                    "assigneeId": t_id,
                    "roleInStage": str(ent.get("role") or "Inherited participant"),
                    "notes": f"Inherited from promoted thought {thought_id}",
                })
                inherited_assignments.append(sa)
            elif t_type == "resource" and t_id in res_map:
                res = res_map[t_id]
                cat = meta_loader.canonicalize_resource_category(res.get("category"), default="component")
                rdom = meta_loader.infer_resource_domain(cat, res.get("resourceDomain") or "")
                stage = "finance" if rdom == "financial" else ("prototype" if cat in ("equipment", "facility", "capital_facility") else "build")
                sa = db.upsert_stage_assignment({
                    "ideaId": opp_id,
                    "stage": stage,
                    "sequenceStep": 2,
                    "assigneeType": "resource",
                    "assigneeId": t_id,
                    "roleInStage": cat,
                    "costEstimate": float(res.get("unitCost") or 0),
                    "notes": f"Inherited from promoted thought {thought_id}",
                })
                inherited_assignments.append(sa)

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
        "inheritedLinks": inherited_links,
        "inheritedStageAssignments": inherited_assignments,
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

    # 5. Buyers & Entities (including exhaustive capabilities & needs)
    if _want("entity"):
        for ent in state.get("entities") or []:
            ent_title = str(ent.get("name") or ent["id"]).strip()
            cap_txt = " ".join(str(c.get("name") or "") + " " + str(c.get("specs") or "") for c in (ent.get("capabilities") or []))
            need_txt = " ".join(str(n.get("name") or "") + " " + str(n.get("painQuote") or "") for n in (ent.get("needs") or []))
            ent_tags = [str(ent.get("role") or ""), *[str(t) for t in (ent.get("tags") or [])]]
            body_txt = _join_parts(
                [ent.get("productOrReq"), cap_txt, need_txt, ent.get("painQuote"), ent.get("notes"), ent.get("location")],
                exclude=ent_title,
            )
            if not terms:
                sc = 8
                snip = _join_parts([ent.get("productOrReq"), cap_txt[:80], need_txt[:80], ent.get("location")], exclude=ent_title)[:150]
            else:
                sc, snip = _score_text_match(terms, ent_title, body_txt, ent_tags)
            if sc > 0:
                results.append({
                    "type": "entity",
                    "id": ent["id"],
                    "title": ent_title,
                    "snippet": snip,
                    "badge": f"{ent.get('role') or 'Entity'} · {ent.get('status') or ''}",
                    "status": ent.get("status") or "",
                    "opportunityId": (ent.get("linkedIdeaIds") or [""])[0],
                    "tags": ent.get("tags") or [],
                    "score": sc,
                })

    # 6. Resources (itemized & standalone physical/financial/digital)
    if _want("resource"):
        for r in state.get("resources") or []:
            r_title = str(r.get("name") or r["id"]).strip()
            r_tags = [str(r.get("category") or ""), str(r.get("resourceDomain") or ""), *[str(t) for t in (r.get("tags") or [])]]
            body_txt = _join_parts([r.get("spec"), r.get("category"), r.get("resourceDomain"), r.get("supplierHint"), r.get("notes")], exclude=r_title)
            if not terms:
                sc, snip = 7, f"{r.get('resourceDomain') or 'physical'} · {r.get('category') or 'item'} · ${r.get('unitCost') or 0}"
            else:
                sc, snip = _score_text_match(terms, r_title, body_txt, r_tags)
            if sc > 0:
                results.append({
                    "type": "resource",
                    "id": r["id"],
                    "title": r_title,
                    "snippet": snip,
                    "badge": f"RESOURCE · ${r.get('unitCost') or 0}",
                    "status": r.get("category") or "",
                    "opportunityId": (r.get("dependentIdeaIds") or [""])[0],
                    "tags": r.get("tags") or [],
                    "score": sc,
                })

    # 7. Equivalence Swap Pools
    if _want("equivalence_class"):
        for eqc in state.get("equivalenceClasses") or []:
            eq_title = str(eqc.get("name") or eqc["id"]).strip()
            eq_tags = [str(eqc.get("domainKind") or ""), *[str(t) for t in (eqc.get("tags") or [])]]
            body_txt = _join_parts([eqc.get("description"), eqc.get("substitutionCriteria"), eqc.get("domainKind")], exclude=eq_title)
            if not terms:
                sc, snip = 7, _join_parts([eqc.get("domainKind"), eqc.get("substitutionCriteria")], exclude=eq_title)[:150]
            else:
                sc, snip = _score_text_match(terms, eq_title, body_txt, eq_tags)
            if sc > 0:
                m_cnt = len(eqc.get("members") or [])
                results.append({
                    "type": "equivalence_class",
                    "id": eqc["id"],
                    "title": eq_title,
                    "snippet": snip,
                    "badge": f"SWAP POOL · {m_cnt} member{'s' if m_cnt != 1 else ''}",
                    "status": eqc.get("switchingCost") or "medium",
                    "opportunityId": "",
                    "tags": eqc.get("tags") or [],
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
    res_intel = build_resource_graph_intelligence(
        state=state,
        opportunities=opportunities,
        meta=meta_loader.load_meta_bundle(),
    )

    for unit in res_intel["units"]:
        if unit["unitType"] == "entity" and unit["ideaCount"] >= 2:
            active_u_ideas = [ai["ideaId"] for ai in unit["associatedIdeas"] if ai["ideaStatus"] != "killed"]
            if len(active_u_ideas) >= 2:
                shared_leverage.append({
                    "type": f"participant ({unit['roleOrCategory']})",
                    "label": unit["name"],
                    "unitKey": unit["unitKey"],
                    "ideaIds": active_u_ideas,
                    "ideaTitles": [opp_title_map.get(oid, oid) for oid in active_u_ideas],
                    "count": len(active_u_ideas),
                })
    active_opp_ids = {str(o["id"]) for o in active}
    for pool in res_intel["correlations"]["equivalenceSwapPools"]:
        active_p_ideas = [oid for oid in pool["dependentIdeaIds"] if oid in active_opp_ids]
        if len(active_p_ideas) >= 2:
            shared_leverage.append({
                "type": "swap_pool",
                "label": f"{pool['name']} ({pool['memberCount']} members)",
                "equivalenceClassId": pool["id"],
                "ideaIds": active_p_ideas,
                "ideaTitles": [opp_title_map.get(oid, oid) for oid in active_p_ideas],
                "count": len(active_p_ideas),
            })
    shared_leverage.sort(key=lambda x: (-x["count"], x["type"], x["label"]))

    # 4. Blind-Spot Patterns (recurring unknown/contradicted risk categories + SPOF swap pools)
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
    for spof in res_intel["spofAlerts"]:
        spof_active = [oid for oid in spof["dependentIdeaIds"] if oid in active_opp_ids]
        if spof_active:
            b = cat_risks.setdefault("resource_spof", {"category": "resource_spof", "gapCount": 0, "contradictions": 0, "ideaIds": [], "ideaTitles": [], "pools": []})
            b["gapCount"] += 1
            b["pools"].append(spof["name"])
            for oid in spof_active:
                if oid not in b["ideaIds"]:
                    b["ideaIds"].append(oid)
                    b["ideaTitles"].append(opp_title_map.get(oid, oid))
    blind_spots = sorted(cat_risks.values(), key=lambda x: (-x["contradictions"], -x["gapCount"], x["category"]))

    # 5. Constellation Graph Nodes & Edges (Ideas, Thoughts, and First-Party Entities & Resources)
    nodes: list[dict[str, Any]] = []
    node_keys: set[str] = set()
    for o in opportunities:
        nk = f"idea:{o['id']}"
        node_keys.add(nk)
        nodes.append({
            "nodeKey": nk,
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
        nk = f"thought:{th['id']}"
        node_keys.add(nk)
        nodes.append({
            "nodeKey": nk,
            "type": "thought",
            "id": th["id"],
            "label": th["title"],
            "status": th["status"],
            "passesConstraints": True,
            "score": int(th.get("energyScore") or 3) * 20,
        })
    for u in res_intel["units"]:
        nk = u["unitKey"]
        if nk in node_keys:
            continue
        node_keys.add(nk)
        nodes.append({
            "nodeKey": nk,
            "type": u["unitType"],
            "id": u["id"],
            "label": u["name"],
            "status": u["status"] or "active",
            "role": u["roleOrCategory"],
            "roleGroup": u["roleGroup"],
            "resourceDomain": u["resourceDomain"],
            "equivalenceClassIds": [ec["id"] for ec in u["equivalenceClasses"]],
            "capabilityTags": [c["name"] for c in u["capabilities"][:6]],
            "needTags": [n["name"] for n in u["needs"][:6]],
            "stages": sorted({st["stage"] for ai in u["associatedIdeas"] for st in ai["stages"]}),
            "reuseTier": u["reuseTier"],
            "ideaCount": u["ideaCount"],
            "unitCost": u.get("unitCost", 0),
            "passesConstraints": True,
            "score": int(u.get("weightedScore") or min(95, 45 + u["ideaCount"] * 15)),
        })

    edges: list[dict[str, Any]] = [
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
    seen_res_edges: set[tuple[str, str, str]] = {
        (e["sourceKey"], e["targetKey"], e["relation"]) for e in edges
    }
    for u in res_intel["units"]:
        uk = u["unitKey"]
        for ai in u["associatedIdeas"]:
            ik = f"idea:{ai['ideaId']}"
            if ik not in node_keys:
                continue
            stage_names = ", ".join(sorted({st["stage"] for st in ai["stages"]})) or "linked"
            rel = "needs" if u["roleGroup"] == "demand" else ("funds" if u["roleGroup"] == "finance" else "supplies_stage")
            ek = (uk, ik, rel)
            if ek not in seen_res_edges:
                seen_res_edges.add(ek)
                edges.append({
                    "id": f"re-{hashlib.sha1(f'{uk}|{ik}|{rel}'.encode()).hexdigest()[:10]}",
                    "sourceKey": uk,
                    "targetKey": ik,
                    "relation": rel,
                    "note": f"Stages: {stage_names}" + (f" ({ai['repeatCount']}x)" if ai["repeatCount"] > 1 else ""),
                    "strength": min(5, 2 + ai["repeatCount"]),
                    "origin": "resource_graph",
                })
        if u["unitType"] == "entity":
            for cap in u["capabilities"]:
                rid = str(cap.get("resourceId") or "")
                if rid and f"resource:{rid}" in node_keys:
                    ek = (uk, f"resource:{rid}", "provides")
                    if ek not in seen_res_edges:
                        seen_res_edges.add(ek)
                        edges.append({
                            "id": f"rp-{hashlib.sha1(f'{uk}|resource:{rid}'.encode()).hexdigest()[:10]}",
                            "sourceKey": uk,
                            "targetKey": f"resource:{rid}",
                            "relation": "provides",
                            "note": cap["name"],
                            "strength": 4,
                            "origin": "resource_graph",
                        })

    return {
        "recurringThemes": recurring_themes,
        "convergenceSweetSpots": convergence[:8],
        "sharedLeverage": shared_leverage[:14],
        "blindSpotPatterns": blind_spots[:8],
        "resourceIntelligence": {
            "summaryKpis": res_intel["summaryKpis"],
            "units": res_intel["units"],
            "clustersByCategory": res_intel["clustersByCategory"],
            "correlations": res_intel["correlations"],
            "swapPools": res_intel["correlations"]["equivalenceSwapPools"],
            "spofAlerts": res_intel["spofAlerts"],
        },
        "graph": {"nodes": nodes, "edges": edges},
    }


def build_patterns_payload() -> dict[str, Any]:
    ds = get_decision_state()
    state = db.read_state_readonly()
    ctx = _build_circuit_context(state=state)
    circuit_evals = meta_loader.evaluate_all_circuits(ctx)
    return {
        "ok": True,
        "patterns": ds["patternSummary"],
        "ideaLinks": ds["ideaLinks"],
        "thoughts": ds["thoughts"],
        "circuitEvaluations": circuit_evals,
        "circuitFlows": state.get("circuitFlows") or [],
        "canvasLayouts": state.get("canvasLayouts") or {},
        "stats": ds["stats"],
    }


def analyze_patterns() -> dict[str, Any]:
    return build_patterns_payload()


# ---------------------------------------------------------------------------
# Unified Resource, Participant, Equivalence & Correlation Intelligence Engine
# ---------------------------------------------------------------------------

_RES_STOPWORDS: set[str] = {
    "and", "the", "for", "with", "from", "that", "this", "into", "your", "our",
    "using", "used", "need", "needs", "want", "wants", "have", "has", "will",
    "can", "are", "was", "were", "not", "all", "per", "via", "unit", "units",
    "item", "items", "type", "system", "tool", "tools", "service", "services",
    "solution", "solutions", "team", "teams", "based", "local", "small", "custom",
}


def _extract_semantic_tokens(text: Any) -> set[str]:
    raw = str(text or "").lower()
    toks = re.findall(r"[a-z0-9]{3,}", raw)
    out: set[str] = set()
    for t in toks:
        if t in _RES_STOPWORDS:
            continue
        out.add(t)
        if len(t) > 4 and t.endswith("s") and not t.endswith("ss"):
            out.add(t[:-1])
    return out


def _compute_entity_weighted_score(ent: dict[str, Any], meta: dict[str, Any]) -> int:
    eco_raw = meta.get("ecosystemRules") if isinstance(meta, dict) else None
    eco: dict[str, Any] = eco_raw if isinstance(eco_raw, dict) else {}
    presets_raw = eco.get("weightPresets")
    presets: dict[str, Any] = presets_raw if isinstance(presets_raw, dict) else {}
    bal_raw = presets.get("balanced")
    bal_dict: dict[str, Any] = bal_raw if isinstance(bal_raw, dict) else {}
    balanced_raw = bal_dict.get("weights")
    balanced: dict[str, Any] = balanced_raw if isinstance(balanced_raw, dict) else {
        "priceValue": 0.25,
        "reliability": 0.25,
        "responsiveness": 0.15,
        "moqFlex": 0.15,
        "proximitySafety": 0.20,
    }
    s_raw = ent.get("scores")
    s: dict[str, Any] = s_raw if isinstance(s_raw, dict) else {}
    weighted = 0.0
    for k, w in balanced.items():
        val = float(s.get(k, 3) or 3)
        weighted += val * float(w)
    return max(20, min(100, round(weighted * 20)))


def _load_cached_gemma_entity_correlations() -> dict[str, Any]:
    try:
        rep_path = db.DATA_DIR / "hygiene_report.json"
        if not rep_path.is_file():
            return {}
        data = json.loads(rep_path.read_text(encoding="utf-8"))
        ec = data.get("entityCorrelations")
        return ec if isinstance(ec, dict) else {}
    except Exception:
        return {}


def build_resource_graph_intelligence(
    *,
    state: dict[str, Any],
    opportunities: list[dict[str, Any]] | None = None,
    meta: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Build unified standalone Resource & Participant units, encoded correlations, and 6-axis clusters."""
    m = meta or meta_loader.load_meta_bundle()
    candidates = state.get("candidates") or []
    entities = state.get("entities") or []
    resources = state.get("resources") or []
    eq_classes = state.get("equivalenceClasses") or []
    stage_assignments = state.get("stageAssignments") or []
    idea_links = state.get("ideaLinks") or []

    opp_by_id: dict[str, dict[str, Any]] = {}
    for o in opportunities or []:
        opp_by_id[str(o["id"])] = o
    cand_by_id: dict[str, dict[str, Any]] = {str(c.get("id") or ""): c for c in candidates if c.get("id")}

    def _idea_title(iid: str) -> str:
        if iid in opp_by_id:
            return str(opp_by_id[iid].get("title") or iid)
        if iid in cand_by_id:
            return str(cand_by_id[iid].get("name") or iid)
        return iid

    def _idea_status(iid: str) -> str:
        if iid in opp_by_id:
            return str(opp_by_id[iid].get("status") or "exploring")
        c = cand_by_id.get(iid) or {}
        return _norm_opp_status(c.get("oppStatus"), str(c.get("reviewStatus") or "inbox"))

    active_idea_ids = [
        cid for cid in cand_by_id if _idea_status(cid) != "killed"
    ]

    # Index equivalence classes and members
    eq_by_id: dict[str, dict[str, Any]] = {str(ec["id"]): ec for ec in eq_classes if ec.get("id")}
    eq_ids_by_unit: dict[str, list[str]] = {}
    for ec in eq_classes:
        cid = str(ec["id"])
        for eid in ec.get("memberEntityIds") or []:
            eq_ids_by_unit.setdefault(f"entity:{eid}", []).append(cid)
        for rid in ec.get("memberResourceIds") or []:
            eq_ids_by_unit.setdefault(f"resource:{rid}", []).append(cid)

    # Index stage assignments by unit and by idea
    sa_by_unit: dict[str, list[dict[str, Any]]] = {}
    sa_by_eq: dict[str, list[dict[str, Any]]] = {}
    sa_by_idea: dict[str, list[dict[str, Any]]] = {}
    for sa in stage_assignments:
        uk = f"{sa['assigneeType']}:{sa['assigneeId']}"
        sa_by_unit.setdefault(uk, []).append(sa)
        sa_by_idea.setdefault(str(sa["ideaId"]), []).append(sa)
        if sa.get("equivalenceClassId"):
            sa_by_eq.setdefault(str(sa["equivalenceClassId"]), []).append(sa)

    entity_by_id = {str(e["id"]): e for e in entities if e.get("id")}

    # Build canonical standalone units (Entities + Resources)
    units: list[dict[str, Any]] = []
    unit_by_key: dict[str, dict[str, Any]] = {}

    for ent in entities:
        eid = str(ent.get("id") or "")
        if not eid:
            continue
        uk = f"entity:{eid}"
        role = str(ent.get("role") or "Supplier")
        rgroup = meta_loader.classify_entity_role_group(role, meta=m)
        rdom = "financial" if rgroup == "finance" else "operational"
        caps = list(ent.get("capabilities") or [])
        needs = list(ent.get("needs") or [])
        w_score = _compute_entity_weighted_score(ent, m)

        # Collect per-idea stage occurrences
        idea_stages: dict[str, list[dict[str, Any]]] = {}
        for sa in sa_by_unit.get(uk, []):
            iid = str(sa["ideaId"])
            idea_stages.setdefault(iid, []).append({
                "assignmentId": sa["id"],
                "stage": sa["stage"],
                "sequenceStep": sa["sequenceStep"],
                "roleInStage": sa["roleInStage"] or role,
                "capabilityId": sa["capabilityId"],
                "equivalenceClassId": sa["equivalenceClassId"],
                "isSwappable": sa["isSwappable"],
                "costEstimate": sa["costEstimate"],
                "status": sa["status"],
                "notes": sa["notes"],
            })
        for iid in ent.get("linkedIdeaIds") or []:
            if iid and iid not in idea_stages and iid in cand_by_id:
                idea_stages[iid] = [{
                    "assignmentId": "",
                    "stage": db._infer_stage_from_relation_and_step(role.lower().replace(" ", "_"), 2),
                    "sequenceStep": 2,
                    "roleInStage": role,
                    "capabilityId": "",
                    "equivalenceClassId": "",
                    "isSwappable": True,
                    "costEstimate": 0.0,
                    "status": "active",
                    "notes": "",
                }]
        for lk in idea_links:
            if lk["sourceType"] == "entity" and lk["sourceId"] == eid and lk["targetType"] == "idea":
                iid = str(lk["targetId"])
                if iid in cand_by_id and iid not in idea_stages:
                    idea_stages[iid] = [{"assignmentId": "", "stage": "discovery", "sequenceStep": 1, "roleInStage": lk["relation"], "capabilityId": "", "equivalenceClassId": "", "isSwappable": True, "costEstimate": 0.0, "status": "linked", "notes": lk["note"]}]
            elif lk["targetType"] == "entity" and lk["targetId"] == eid and lk["sourceType"] == "idea":
                iid = str(lk["sourceId"])
                if iid in cand_by_id and iid not in idea_stages:
                    idea_stages[iid] = [{"assignmentId": "", "stage": "discovery", "sequenceStep": 1, "roleInStage": lk["relation"], "capabilityId": "", "equivalenceClassId": "", "isSwappable": True, "costEstimate": 0.0, "status": "linked", "notes": lk["note"]}]

        assoc_ideas = []
        for iid, st_list in sorted(idea_stages.items(), key=lambda kv: (-len(kv[1]), kv[0])):
            i_status = _idea_status(iid)
            is_active_usage = bool(
                i_status != "killed"
                and any(str(s.get("status") or "").lower() not in ("salvaged", "replaced") for s in st_list)
            )
            assoc_ideas.append({
                "ideaId": iid,
                "ideaTitle": _idea_title(iid),
                "ideaStatus": i_status,
                "isActiveUsage": is_active_usage,
                "stages": st_list,
                "repeatCount": len(st_list),
            })
        active_idea_cnt = sum(1 for ai in assoc_ideas if ai["isActiveUsage"])
        idea_cnt = active_idea_cnt
        total_stage_usages = sum(
            len([s for s in ai["stages"] if str(s.get("status") or "").lower() not in ("salvaged", "replaced")])
            for ai in assoc_ideas
            if ai["ideaStatus"] != "killed"
        )
        multi_stage_cnt = sum(1 for ai in assoc_ideas if ai["isActiveUsage"] and ai["repeatCount"] >= 2)
        reuse_tier = "hub" if active_idea_cnt >= 3 else ("shared" if active_idea_cnt == 2 else ("single" if active_idea_cnt == 1 else "bench"))

        ec_ids: list[str] = list(dict.fromkeys([
            *[str(x) for x in (ent.get("equivalenceClassIds") or []) if str(x)],
            *eq_ids_by_unit.get(uk, []),
        ]))
        unit_ecs = []
        for ec_id in ec_ids:
            ec_obj = eq_by_id.get(ec_id)
            if not ec_obj:
                continue
            m_cnt = len(ec_obj.get("members") or [])
            unit_ecs.append({
                "id": ec_id,
                "name": ec_obj["name"],
                "domainKind": ec_obj["domainKind"],
                "memberCount": m_cnt,
                "swappablePeerCount": max(0, m_cnt - 1),
                "isSpof": m_cnt <= 1,
            })

        unit_rec: dict[str, Any] = {
            "unitKey": uk,
            "unitType": "entity",
            "id": eid,
            "name": str(ent.get("name") or eid),
            "roleOrCategory": role,
            "roleGroup": rgroup,
            "resourceDomain": rdom,
            "entityKind": str(ent.get("entityKind") or "organization"),
            "location": str(ent.get("location") or ""),
            "corridor": str(ent.get("corridor") or ""),
            "summary": str(ent.get("productOrReq") or ""),
            "status": str(ent.get("status") or "Active"),
            "priceBand": str(ent.get("priceBand") or ""),
            "moqQty": str(ent.get("moqQty") or ""),
            "leadTimeDays": float(ent.get("leadTimeDays") or 0),
            "budgetSignal": float(ent.get("budgetSignal") or 0),
            "painQuote": str(ent.get("painQuote") or ""),
            "weightedScore": w_score,
            "scores": ent.get("scores") or {},
            "momTest": ent.get("momTest") or {},
            "url": str(ent.get("url") or ""),
            "contactInfo": str(ent.get("contactInfo") or ""),
            "notes": str(ent.get("notes") or ""),
            "tags": list(ent.get("tags") or []),
            "capabilities": caps,
            "needs": needs,
            "providedByEntities": [],
            "equivalenceClasses": unit_ecs,
            "associatedIdeas": assoc_ideas,
            "ideaCount": idea_cnt,
            "activeIdeaCount": active_idea_cnt,
            "historicalIdeaCount": len(assoc_ideas),
            "totalStageUsages": total_stage_usages,
            "multiStageIdeaCount": multi_stage_cnt,
            "reuseTier": reuse_tier,
            "updatedAt": str(ent.get("updatedAt") or ""),
        }
        units.append(unit_rec)
        unit_by_key[uk] = unit_rec

    for res in resources:
        rid = str(res.get("id") or "")
        if not rid:
            continue
        uk = f"resource:{rid}"
        cat = str(res.get("category") or "component")
        rdom = meta_loader.infer_resource_domain(cat, res.get("resourceDomain") or "")
        rgroup = "finance" if rdom == "financial" else ("digital" if rdom == "digital" else "physical")

        idea_stages_r: dict[str, list[dict[str, Any]]] = {}
        for sa in sa_by_unit.get(uk, []):
            iid = str(sa["ideaId"])
            idea_stages_r.setdefault(iid, []).append({
                "assignmentId": sa["id"],
                "stage": sa["stage"],
                "sequenceStep": sa["sequenceStep"],
                "roleInStage": sa["roleInStage"] or cat,
                "capabilityId": sa["capabilityId"],
                "equivalenceClassId": sa["equivalenceClassId"],
                "isSwappable": sa["isSwappable"],
                "costEstimate": sa["costEstimate"] or float(res.get("unitCost") or 0),
                "status": sa["status"],
                "notes": sa["notes"],
            })
        for iid in res.get("dependentIdeaIds") or []:
            if iid and iid not in idea_stages_r and iid in cand_by_id:
                ub = res.get("usageBreakdown") or {}
                default_st = "finance" if rdom == "financial" else ("prototype" if ub.get("capexCount") else "build")
                idea_stages_r[iid] = [{
                    "assignmentId": "",
                    "stage": default_st,
                    "sequenceStep": 2,
                    "roleInStage": cat,
                    "capabilityId": "",
                    "equivalenceClassId": str(res.get("equivalenceClassId") or ""),
                    "isSwappable": True,
                    "costEstimate": float(res.get("unitCost") or 0),
                    "status": "itemized",
                    "notes": "",
                }]
        assoc_ideas_r = []
        for iid, st_list in sorted(idea_stages_r.items(), key=lambda kv: (-len(kv[1]), kv[0])):
            i_status_r = _idea_status(iid)
            is_active_usage_r = bool(
                i_status_r != "killed"
                and any(str(s.get("status") or "").lower() not in ("salvaged", "replaced") for s in st_list)
            )
            assoc_ideas_r.append({
                "ideaId": iid,
                "ideaTitle": _idea_title(iid),
                "ideaStatus": i_status_r,
                "isActiveUsage": is_active_usage_r,
                "stages": st_list,
                "repeatCount": len(st_list),
            })
        active_idea_cnt_r = sum(1 for ai in assoc_ideas_r if ai["isActiveUsage"])
        idea_cnt_r = active_idea_cnt_r
        total_st_r = sum(
            len([s for s in ai["stages"] if str(s.get("status") or "").lower() not in ("salvaged", "replaced")])
            for ai in assoc_ideas_r
            if ai["ideaStatus"] != "killed"
        )
        multi_st_r = sum(1 for ai in assoc_ideas_r if ai["isActiveUsage"] and ai["repeatCount"] >= 2)
        reuse_tier_r = "hub" if active_idea_cnt_r >= 3 else ("shared" if active_idea_cnt_r == 2 else ("single" if active_idea_cnt_r == 1 else "bench"))

        ec_ids_r: list[str] = list(dict.fromkeys([
            *([str(res.get("equivalenceClassId") or "")] if res.get("equivalenceClassId") else []),
            *eq_ids_by_unit.get(uk, []),
        ]))
        unit_ecs_r = []
        for ec_id in ec_ids_r:
            ec_obj = eq_by_id.get(ec_id)
            if not ec_obj:
                continue
            m_cnt = len(ec_obj.get("members") or [])
            unit_ecs_r.append({
                "id": ec_id,
                "name": ec_obj["name"],
                "domainKind": ec_obj["domainKind"],
                "memberCount": m_cnt,
                "swappablePeerCount": max(0, m_cnt - 1),
                "isSpof": m_cnt <= 1,
            })

        prov_ents = [
            {"id": peid, "name": entity_by_id[peid]["name"], "role": entity_by_id[peid]["role"]}
            for peid in (res.get("providerEntityIds") or [])
            if peid in entity_by_id
        ]

        unit_rec_r: dict[str, Any] = {
            "unitKey": uk,
            "unitType": "resource",
            "id": rid,
            "name": str(res.get("name") or rid),
            "roleOrCategory": cat,
            "roleGroup": rgroup,
            "resourceDomain": rdom,
            "entityKind": "asset",
            "location": "",
            "corridor": "",
            "summary": str(res.get("spec") or ""),
            "status": "Standalone" if (res.get("isStandalone") and active_idea_cnt_r == 0) else ("Bench" if active_idea_cnt_r == 0 else "Active"),
            "unit": str(res.get("unit") or "pcs"),
            "unitCost": float(res.get("unitCost") or 0),
            "salvageable": bool(res.get("salvageable", True)),
            "isStandalone": bool(res.get("isStandalone", False)),
            "supplierHint": str(res.get("supplierHint") or ""),
            "url": str(res.get("sourceUrl") or ""),
            "notes": str(res.get("notes") or ""),
            "tags": list(res.get("tags") or []),
            "capabilities": [],
            "needs": [],
            "providedByEntities": prov_ents,
            "equivalenceClasses": unit_ecs_r,
            "associatedIdeas": assoc_ideas_r,
            "ideaCount": idea_cnt_r,
            "activeIdeaCount": active_idea_cnt_r,
            "historicalIdeaCount": len(assoc_ideas_r),
            "totalStageUsages": total_st_r,
            "multiStageIdeaCount": multi_st_r,
            "reuseTier": reuse_tier_r,
            "usageBreakdown": res.get("usageBreakdown") or {},
            "updatedAt": str(res.get("updatedAt") or ""),
        }
        units.append(unit_rec_r)
        unit_by_key[uk] = unit_rec_r

    # Pre-tokenize active ideas for correlation matching
    idea_tokens: dict[str, set[str]] = {}
    idea_eq_slots: dict[str, set[str]] = {}
    for cid in active_idea_ids:
        c = cand_by_id[cid]
        dos_raw = c.get("dossier")
        dos: dict[str, Any] = dos_raw if isinstance(dos_raw, dict) else {}
        res_raw = c.get("resources")
        res_dict: dict[str, Any] = res_raw if isinstance(res_raw, dict) else {}
        res_names = " ".join(
            str(it.get("name") or "")
            for grp in res_dict.values()
            if isinstance(grp, list)
            for it in grp
            if isinstance(it, dict)
        )
        blob = " ".join([
            str(c.get("name") or ""),
            str(c.get("track") or ""),
            str(c.get("whatItIs") or ""),
            str(c.get("buyer") or ""),
            str(c.get("blackbox") or ""),
            str(c.get("demandSupply") or ""),
            str(dos.get("problemSolved") or ""),
            str(dos.get("solutionDetail") or ""),
            " ".join(str(t) for t in (c.get("leverageTags") or [])),
            res_names,
        ])
        idea_tokens[cid] = _extract_semantic_tokens(blob)
        idea_eq_slots[cid] = {
            str(sa["equivalenceClassId"])
            for sa in sa_by_idea.get(cid, [])
            if sa.get("equivalenceClassId")
        }

    # 1. Reusable Capability Matches (Provider capability -> unlinked active Idea)
    reusable_cap_matches: list[dict[str, Any]] = []
    # 2. Warm Buyer Need Matches (Buyer/Customer/Client need -> unlinked active Idea)
    buyer_need_matches: list[dict[str, Any]] = []
    # 3. Direct Supply <-> Demand Matches (Entity A provides -> Entity B needs)
    supply_demand_matches: list[dict[str, Any]] = []

    all_provides: list[tuple[dict[str, Any], dict[str, Any], set[str]]] = []
    all_needs: list[tuple[dict[str, Any], dict[str, Any], set[str]]] = []

    for u in units:
        if u["unitType"] != "entity":
            continue
        linked_set = {ai["ideaId"] for ai in u["associatedIdeas"] if ai.get("isActiveUsage")}
        for cap in u["capabilities"]:
            cap_toks = _extract_semantic_tokens(f"{cap['name']} {cap.get('specs', '')} {' '.join(cap.get('tags') or [])}")
            all_provides.append((u, cap, cap_toks))
            cap_eq = str(cap.get("equivalenceClassId") or "")
            for cid in active_idea_ids:
                if cid in linked_set:
                    continue
                overlap = sorted(cap_toks & idea_tokens.get(cid, set()))
                eq_hit = bool(cap_eq and cap_eq in idea_eq_slots.get(cid, set()))
                if not eq_hit and len(overlap) < 2 and not (len(overlap) == 1 and len(cap_toks) <= 2):
                    continue
                score = min(98, (45 if eq_hit else 0) + len(overlap) * 20 + (10 if cap.get("verified") else 0))
                if score < 35:
                    continue
                reason_parts: list[str] = []
                if eq_hit and cap_eq in eq_by_id:
                    reason_parts.append(f"Matches swap pool '{eq_by_id[cap_eq]['name']}'")
                if overlap:
                    reason_parts.append(f"Shared terms: {', '.join(overlap[:4])}")
                sug_stage = "finance" if cap.get("resourceDomain") == "financial" else ("fulfillment" if u["roleGroup"] == "supply_chain" else "sourcing")
                reusable_cap_matches.append({
                    "entityId": u["id"],
                    "entityName": u["name"],
                    "entityRole": u["roleOrCategory"],
                    "capabilityId": cap["id"],
                    "capabilityName": cap["name"],
                    "equivalenceClassId": cap_eq,
                    "targetIdeaId": cid,
                    "targetIdeaTitle": _idea_title(cid),
                    "matchScore": score,
                    "matchReason": " · ".join(reason_parts) or "Capability overlap",
                    "alreadyUsedInIdeaIds": sorted(linked_set),
                    "suggestedStage": sug_stage,
                })

        for nd in u["needs"]:
            nd_toks = _extract_semantic_tokens(f"{nd['name']} {nd.get('painQuote', '')} {' '.join(nd.get('tags') or [])}")
            all_needs.append((u, nd, nd_toks))
            nd_eq = str(nd.get("equivalenceClassId") or "")
            for cid in active_idea_ids:
                if cid in linked_set:
                    continue
                overlap = sorted(nd_toks & idea_tokens.get(cid, set()))
                eq_hit = bool(nd_eq and nd_eq in idea_eq_slots.get(cid, set()))
                if not eq_hit and len(overlap) < 2 and not (len(overlap) == 1 and len(nd_toks) <= 2):
                    continue
                urg_bonus = 12 if nd.get("urgency") in ("high", "critical") else 0
                score = min(98, (40 if eq_hit else 0) + len(overlap) * 20 + urg_bonus)
                if score < 35:
                    continue
                buyer_need_matches.append({
                    "entityId": u["id"],
                    "entityName": u["name"],
                    "entityRole": u["roleOrCategory"],
                    "needId": nd["id"],
                    "needName": nd["name"],
                    "urgency": nd.get("urgency") or "medium",
                    "budgetSignal": float(nd.get("budgetSignal") or u.get("budgetSignal") or 0),
                    "painQuote": nd.get("painQuote") or u.get("painQuote") or "",
                    "targetIdeaId": cid,
                    "targetIdeaTitle": _idea_title(cid),
                    "matchScore": score,
                    "matchReason": f"Need aligns on: {', '.join(overlap[:4])}" if overlap else "Equivalence match",
                    "alreadyLinkedIdeaIds": sorted(linked_set),
                })

    for pu, pcap, ptoks in all_provides:
        for nu, nnd, ntoks in all_needs:
            if pu["id"] == nu["id"]:
                continue
            eq_match = bool(pcap.get("equivalenceClassId") and pcap.get("equivalenceClassId") == nnd.get("equivalenceClassId"))
            key_match = pcap["name"].strip().lower() == nnd["name"].strip().lower()
            overlap = sorted(ptoks & ntoks)
            if not eq_match and not key_match and len(overlap) < 2:
                continue
            sc = min(99, (50 if eq_match or key_match else 0) + len(overlap) * 20)
            supply_demand_matches.append({
                "providerId": pu["id"],
                "providerName": pu["name"],
                "providerRole": pu["roleOrCategory"],
                "capabilityName": pcap["name"],
                "buyerId": nu["id"],
                "buyerName": nu["name"],
                "buyerRole": nu["roleOrCategory"],
                "needName": nnd["name"],
                "matchScore": sc,
                "matchReason": "Shared equivalence class" if eq_match else (f"Matching terms: {', '.join(overlap[:4])}" if overlap else "Direct match"),
            })

    reusable_cap_matches.sort(key=lambda x: (-x["matchScore"], x["entityName"], x["targetIdeaTitle"]))
    buyer_need_matches.sort(key=lambda x: (-x["matchScore"], -x["budgetSignal"], x["entityName"]))
    supply_demand_matches.sort(key=lambda x: (-x["matchScore"], x["providerName"], x["buyerName"]))

    # 4. Co-Occurrence Pairs (units appearing together in >= 2 distinct ideas)
    ideas_by_unit: dict[str, set[str]] = {
        u["unitKey"]: {ai["ideaId"] for ai in u["associatedIdeas"]}
        for u in units
        if u["associatedIdeas"]
    }
    co_occurrence_pairs: list[dict[str, Any]] = []
    u_keys_with_ideas = sorted(ideas_by_unit.keys())
    for i in range(len(u_keys_with_ideas)):
        ka = u_keys_with_ideas[i]
        sa_set = ideas_by_unit[ka]
        if len(sa_set) < 2:
            continue
        for j in range(i + 1, len(u_keys_with_ideas)):
            kb = u_keys_with_ideas[j]
            shared = sorted(sa_set & ideas_by_unit[kb])
            if len(shared) >= 2:
                ua = unit_by_key[ka]
                ub = unit_by_key[kb]
                co_occurrence_pairs.append({
                    "unitAKey": ka,
                    "unitAName": ua["name"],
                    "unitAType": ua["unitType"],
                    "unitBKey": kb,
                    "unitBName": ub["name"],
                    "unitBType": ub["unitType"],
                    "sharedIdeaIds": shared,
                    "sharedIdeaTitles": [_idea_title(iid) for iid in shared],
                    "sharedCount": len(shared),
                })
    co_occurrence_pairs.sort(key=lambda x: (-x["sharedCount"], x["unitAName"], x["unitBName"]))

    # 5. Multi-Stage Repeat Anchors (same unit repeating in >= 2 stages within the SAME idea)
    multi_stage_anchors: list[dict[str, Any]] = []
    for u in units:
        for ai in u["associatedIdeas"]:
            if ai["repeatCount"] >= 2:
                multi_stage_anchors.append({
                    "unitKey": u["unitKey"],
                    "unitType": u["unitType"],
                    "id": u["id"],
                    "name": u["name"],
                    "roleOrCategory": u["roleOrCategory"],
                    "ideaId": ai["ideaId"],
                    "ideaTitle": ai["ideaTitle"],
                    "repeatCount": ai["repeatCount"],
                    "stages": [st["stage"] for st in ai["stages"]],
                })
    multi_stage_anchors.sort(key=lambda x: (-x["repeatCount"], x["name"], x["ideaTitle"]))

    # 6. Equivalence Swap Pools & SPOF Detection
    swap_pools: list[dict[str, Any]] = []
    spof_alerts: list[dict[str, Any]] = []
    for ec in eq_classes:
        cid = str(ec["id"])
        pool_members: list[dict[str, Any]] = []
        dep_ideas: set[str] = set()
        dep_stages = 0
        for mem in ec.get("members") or []:
            mtype = str(mem.get("memberType") or "").strip().lower()
            mid = str(mem.get("memberId") or "").strip()
            mk = f"{mtype}:{mid}"
            u = unit_by_key.get(mk)
            if u:
                for ai in u["associatedIdeas"]:
                    dep_ideas.add(ai["ideaId"])
                pool_members.append({
                    "unitKey": mk,
                    "memberType": mtype,
                    "memberId": mid,
                    "name": u["name"],
                    "roleOrCategory": u["roleOrCategory"],
                    "weightedScore": u.get("weightedScore", 0),
                    "unitCost": u.get("unitCost", 0),
                    "priceBand": u.get("priceBand", ""),
                    "leadTimeDays": u.get("leadTimeDays", 0),
                    "ideaCount": u["ideaCount"],
                    "fitNote": mem.get("fitNote") or "",
                })
            elif mtype == "idea":
                cand = cand_by_id.get(mid)
                if not cand:
                    continue
                idea_sas = sa_by_unit.get(mk, [])
                parent_idea_ids = {str(sa["ideaId"]) for sa in idea_sas if sa.get("ideaId")}
                dep_ideas.update(parent_idea_ids)
                opp = opp_by_id.get(mid)
                raw_ouc = cand.get("outputUnitCost")
                unit_cost = (
                    float(raw_ouc)
                    if raw_ouc is not None
                    else float((cand.get("econ") or {}).get("landedBom") or 0)
                )
                lead_time = (
                    meta_loader.parse_time_to_cash_days(cand.get("timeToCash"), 0)
                    if cand.get("timeToCash")
                    else 0
                )
                raw_rank = (opp.get("mcda") or {}).get("expected_value_score") if opp else cand.get("totalScore")
                rank_score = float(raw_rank or 0)
                pool_members.append({
                    "unitKey": mk,
                    "unitType": "idea",
                    "id": mid,
                    "memberType": "idea",
                    "memberId": mid,
                    "name": str(cand.get("name") or mid),
                    "category": "sub_idea",
                    "domain": str(cand.get("outputDomain") or ""),
                    "roleOrCategory": str(cand.get("outputCapability") or "Sub-Idea"),
                    "weightedScore": round(rank_score),
                    "rankScore": rank_score,
                    "unitCost": unit_cost,
                    "priceBand": "",
                    "leadTimeDays": lead_time,
                    "ideaCount": len(parent_idea_ids),
                    "fitNote": mem.get("fitNote") or "",
                })
        for sa in sa_by_eq.get(cid, []):
            dep_ideas.add(str(sa["ideaId"]))
            dep_stages += 1
        pool_members.sort(key=lambda x: (-int(x["weightedScore"] or 0), float(x["unitCost"] or 0), x["name"]))
        m_cnt = len(pool_members)
        health = meta_loader.classify_swap_pool_health(m_cnt, len(dep_ideas))
        is_spof = bool(health["isSpof"])
        pool_rec = {
            "id": cid,
            "name": ec["name"],
            "domainKind": ec["domainKind"],
            "description": ec.get("description") or "",
            "substitutionCriteria": ec.get("substitutionCriteria") or "",
            "switchingCost": ec.get("switchingCost") or "medium",
            "tags": ec.get("tags") or [],
            "memberCount": m_cnt,
            "redundancyCount": max(0, m_cnt - 1),
            "members": pool_members,
            "topRankedMember": pool_members[0] if pool_members else None,
            "dependentIdeaIds": sorted(dep_ideas),
            "dependentIdeaTitles": [_idea_title(iid) for iid in sorted(dep_ideas)],
            "activeIdeaCount": len(dep_ideas),
            "dependentStagesCount": dep_stages,
            "stageAssignmentCount": dep_stages,
            "isSinglePointOfFailure": is_spof,
            "isSpof": is_spof,
            "poolHealth": health["poolHealth"],
            "poolHealthLabel": health["label"],
            "poolHealthTone": health["tone"],
        }
        swap_pools.append(pool_rec)
        if is_spof:
            spof_alerts.append(pool_rec)
    swap_pools.sort(key=lambda x: (0 if x["isSinglePointOfFailure"] else 1, -len(x["dependentIdeaIds"]), -x["memberCount"], x["name"]))

    # Optional Local Gemma semantic enrichment
    gemma_ec = _load_cached_gemma_entity_correlations()
    semantic_eq_candidates = list(gemma_ec.get("proposedEquivalencePairs") or [])[:15]
    semantic_reuse_matches = list(gemma_ec.get("semanticReuseMatches") or [])[:20]

    # Multi-Category Resource Clustering (6 Categories)
    def _build_cluster_buckets(cat_key: str, assign_fn: Any) -> list[dict[str, Any]]:
        buckets: dict[str, dict[str, Any]] = {}
        for u in units:
            for gkey, glabel in assign_fn(u):
                b = buckets.setdefault(gkey, {
                    "clusterKey": gkey,
                    "label": glabel,
                    "category": cat_key,
                    "unitKeys": [],
                    "units": [],
                    "ideaIds": [],
                    "ideaTitles": [],
                    "spofCount": 0,
                    "reusableCount": 0,
                })
                if u["unitKey"] not in b["unitKeys"]:
                    b["unitKeys"].append(u["unitKey"])
                    b["units"].append({
                        "unitKey": u["unitKey"],
                        "unitType": u["unitType"],
                        "id": u["id"],
                        "name": u["name"],
                        "roleOrCategory": u["roleOrCategory"],
                        "ideaCount": u["ideaCount"],
                        "reuseTier": u["reuseTier"],
                    })
                    if u["ideaCount"] >= 2 or u["reuseTier"] == "bench":
                        b["reusableCount"] += 1
                    if any(ec["isSpof"] for ec in u["equivalenceClasses"]):
                        b["spofCount"] += 1
                for ai in u["associatedIdeas"]:
                    if ai["ideaId"] not in b["ideaIds"]:
                        b["ideaIds"].append(ai["ideaId"])
                        b["ideaTitles"].append(ai["ideaTitle"])
        out_list = []
        for b in buckets.values():
            b["unitCount"] = len(b["unitKeys"])
            b["ideaCount"] = len(b["ideaIds"])
            b["summary"] = f"{b['unitCount']} unit{'s' if b['unitCount'] != 1 else ''} · {b['ideaCount']} idea{'s' if b['ideaCount'] != 1 else ''}"
            out_list.append(b)
        out_list.sort(key=lambda x: (-x["ideaCount"], -x["unitCount"], x["label"]))
        return out_list

    role_group_labels = {
        "supply": "Supply Providers & Vendors",
        "supply_chain": "Supply Chain & Fulfillment Managers",
        "demand": "Demand (Buyers · Customers · Clients)",
        "finance": "Financial Providers & Capital Resources",
        "physical": "Physical Assets & Equipment",
        "digital": "Digital, API & Software Resources",
        "enabling": "Enabling Partners & Advisors",
    }
    stage_label_map = {
        str(st.get("key")): str(st.get("label"))
        for st in ((m.get("ecosystemRules") or {}).get("ideaStages") or [])
        if isinstance(st, dict)
    }
    reuse_tier_labels = {
        "hub": "Hub Multi-Idea Anchors (>=3 Ideas)",
        "shared": "Cross-Idea Shared (2 Ideas)",
        "single": "Idea-Specific (1 Idea)",
        "bench": "Ready-to-Reuse Bench (0 Ideas)",
    }
    domain_labels = {
        "physical": "Physical Resources & Facilities",
        "financial": "Financial Resources & Capital",
        "digital": "Digital & API Capabilities",
        "operational": "Operational & Supply-Chain Services",
    }

    def _cap_need_groups(u: dict[str, Any]) -> list[tuple[str, str]]:
        groups: list[tuple[str, str]] = []
        for cap in u["capabilities"]:
            ck = f"cap::{cap['category']}"
            cl = f"Provides: {cap['category'].replace('_', ' ').title()}"
            groups.append((ck, cl))
        for nd in u["needs"]:
            nk = f"need::{nd['category']}"
            nl = f"Needs: {nd['category'].replace('_', ' ').title()}"
            groups.append((nk, nl))
        if not groups:
            if u["unitType"] == "resource":
                groups.append((f"asset::{u['roleOrCategory']}", f"Asset: {u['roleOrCategory'].replace('_', ' ').title()}"))
            else:
                rg_lbl = str(role_group_labels.get(u["roleGroup"]) or u["roleGroup"].title())
                groups.append((f"role::{u['roleGroup']}", rg_lbl))
        return list(dict.fromkeys(groups))

    clusters_by_category = {
        "role_group": _build_cluster_buckets(
            "role_group",
            lambda u: [(f"rg::{u['roleGroup']}", role_group_labels.get(u["roleGroup"], u["roleGroup"].title()))],
        ),
        "equivalence_class": _build_cluster_buckets(
            "equivalence_class",
            lambda u: (
                [(f"eq::{ec['id']}", ec["name"]) for ec in u["equivalenceClasses"]]
                if u["equivalenceClasses"]
                else [("eq::unassigned", "Unassigned to Swap Pool")]
            ),
        ),
        "capability_need": _build_cluster_buckets("capability_need", _cap_need_groups),
        "idea_stage": _build_cluster_buckets(
            "idea_stage",
            lambda u: (
                list(dict.fromkeys(
                    (f"st::{st['stage']}", stage_label_map.get(st["stage"], st["stage"].replace("_", " ").title()))
                    for ai in u["associatedIdeas"]
                    if ai.get("isActiveUsage", True)
                    for st in ai["stages"]
                    if str(st.get("status") or "").lower() not in ("salvaged", "replaced")
                ))
                or [("st::bench", "Unassigned / Ready on Bench")]
            ),
        ),
        "reuse_tier": _build_cluster_buckets(
            "reuse_tier",
            lambda u: [(f"rt::{u['reuseTier']}", reuse_tier_labels.get(u["reuseTier"], u["reuseTier"].title()))],
        ),
        "asset_domain": _build_cluster_buckets(
            "asset_domain",
            lambda u: [(f"dom::{u['resourceDomain']}", domain_labels.get(u["resourceDomain"], u["resourceDomain"].title()))],
        ),
    }

    summary_kpis = {
        "totalUnits": len(units),
        "participantsCount": sum(1 for u in units if u["unitType"] == "entity"),
        "physicalAssetsCount": sum(1 for u in units if u["unitType"] == "resource" and u["resourceDomain"] == "physical"),
        "financialAssetsCount": sum(1 for u in units if u["unitType"] == "resource" and u["resourceDomain"] == "financial"),
        "digitalAssetsCount": sum(1 for u in units if u["unitType"] == "resource" and u["resourceDomain"] in ("digital", "operational")),
        "capabilitiesCount": sum(len(u["capabilities"]) for u in units),
        "needsCount": sum(len(u["needs"]) for u in units),
        "swapPoolsCount": len(swap_pools),
        "spofCount": len(spof_alerts),
        "sharedUnitsCount": sum(1 for u in units if u["ideaCount"] >= 2),
        "benchUnitsCount": sum(1 for u in units if u["ideaCount"] == 0),
        "multiStageAnchorsCount": len(multi_stage_anchors),
        "reuseMatchesCount": len(reusable_cap_matches) + len(buyer_need_matches),
    }

    return {
        "units": units,
        "entities": entities,
        "resources": resources,
        "equivalenceClasses": eq_classes,
        "stageAssignments": stage_assignments,
        "correlations": {
            "reusableCapabilityMatches": reusable_cap_matches[:40],
            "buyerNeedMatches": buyer_need_matches[:40],
            "supplyDemandMatches": supply_demand_matches[:30],
            "coOccurrencePairs": co_occurrence_pairs[:30],
            "multiStageAnchors": multi_stage_anchors[:30],
            "equivalenceSwapPools": swap_pools,
            "semanticEquivalenceCandidates": semantic_eq_candidates,
            "semanticReuseMatches": semantic_reuse_matches,
        },
        "spofAlerts": spof_alerts,
        "clustersByCategory": clusters_by_category,
        "summaryKpis": summary_kpis,
    }


def _unit_salvaged_from_idea_ids(unit: dict[str, Any]) -> list[str]:
    out: list[str] = []
    seen: set[str] = set()
    raw_tags: list[str] = [str(t or "") for t in (unit.get("tags") or [])]
    for cap in unit.get("capabilities") or []:
        if isinstance(cap, dict):
            raw_tags.extend(str(t or "") for t in (cap.get("tags") or []))
    for t in raw_tags:
        s = t.strip()
        if s.lower().startswith("salvaged_from:") and ":" in s:
            iid = s.split(":", 1)[1].strip()
            if iid and iid not in seen:
                seen.add(iid)
                out.append(iid)
    return sorted(out)


def compute_portfolio_agency_leverage(
    state: dict[str, Any] | None = None,
    resource_graph: dict[str, Any] | None = None,
    opportunities: list[dict[str, Any]] | None = None,
    meta: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """
    Compute cross-idea agency spend, portfolio concentration, MOQ pooling eligibility,
    and dual-sided (supply+demand) entity bridge recommendations across active ideas.
    """
    m = meta or meta_loader.load_meta_bundle()
    st = state if state is not None else db.read_state_readonly()

    candidates = st.get("candidates") or []
    entities = st.get("entities") or []
    stage_assignments = st.get("stageAssignments") or []
    circuit_flows = st.get("circuitFlows") or []

    opp_status_by_id: dict[str, str] = {}
    for o in opportunities or []:
        if isinstance(o, dict) and o.get("id"):
            opp_status_by_id[str(o["id"])] = _norm_opp_status(o.get("status"))
    cand_by_id: dict[str, dict[str, Any]] = {}
    for c in candidates:
        if not isinstance(c, dict) or not c.get("id"):
            continue
        cid = str(c["id"])
        cand_by_id[cid] = c
        if cid not in opp_status_by_id:
            opp_status_by_id[cid] = _norm_opp_status(c.get("oppStatus"), str(c.get("reviewStatus") or "inbox"))

    active_idea_ids = {cid for cid, st_val in opp_status_by_id.items() if st_val != "killed"}
    active_idea_total = len(active_idea_ids)

    raw_eco = m.get("ecosystemRules")
    eco_rules: dict[str, Any] = raw_eco if isinstance(raw_eco, dict) else {}
    raw_rgs = eco_rules.get("roleGroups")
    role_groups: dict[str, Any] = raw_rgs if isinstance(raw_rgs, dict) else {}
    demand_roles = set(role_groups.get("demand") or ["Buyer", "Customer", "Client", "Integrator"])
    supply_and_channel_roles = set(
        list(role_groups.get("supply") or ["Supplier", "Vendor", "Seller", "Distributor", "Manufacturer", "Service Provider"])
        + list(role_groups.get("supply_chain") or ["Supply Chain Manager", "Distributor", "Integrator"])
        + list(role_groups.get("finance") or ["Financial Provider"])
        + list(role_groups.get("enabling") or ["Partner"])
    )
    demand_stages = {"distribution", "pilot", "discovery"}
    supply_stages = {"sourcing", "prototype", "build", "fulfillment", "finance", "support"}

    # Index active stage assignments & active flows for entities
    sas_by_ent_idea: dict[tuple[str, str], list[dict[str, Any]]] = {}
    for sa in stage_assignments:
        if not isinstance(sa, dict):
            continue
        iid = str(sa.get("ideaId") or "").strip()
        sa_st = str(sa.get("status") or "planned").strip().lower()
        if iid not in active_idea_ids or sa_st in ("salvaged", "replaced"):
            continue
        if str(sa.get("assigneeType") or "").strip().lower() == "entity":
            eid = str(sa.get("assigneeId") or "").strip()
            if eid:
                sas_by_ent_idea.setdefault((eid, iid), []).append(sa)

    flows_by_ent_idea: dict[tuple[str, str], list[dict[str, Any]]] = {}
    for cf in circuit_flows:
        if not isinstance(cf, dict):
            continue
        iid = str(cf.get("ideaId") or "").strip()
        if iid not in active_idea_ids:
            continue
        fnt = str(cf.get("fromNodeType") or "").strip().lower()
        fni = str(cf.get("fromNodeId") or "").strip()
        tnt = str(cf.get("toNodeType") or "").strip().lower()
        tni = str(cf.get("toNodeId") or "").strip()
        if fnt == "entity" and fni:
            flows_by_ent_idea.setdefault((fni, iid), []).append(cf)
        if tnt == "entity" and tni and (tnt != fnt or tni != fni):
            flows_by_ent_idea.setdefault((tni, iid), []).append(cf)

    linked_by_ent_idea: dict[tuple[str, str], list[dict[str, Any]]] = {}
    for iid in active_idea_ids:
        c = cand_by_id[iid]
        for lk in c.get("linkedEntities") or []:
            if isinstance(lk, dict) and lk.get("entityId"):
                eid = str(lk["entityId"]).strip()
                linked_by_ent_idea.setdefault((eid, iid), []).append(lk)

    def _idea_units_per_mo(iid: str) -> float:
        c = cand_by_id.get(iid) or {}
        raw_econ = c.get("econ")
        econ: dict[str, Any] = raw_econ if isinstance(raw_econ, dict) else {}
        raw_u = econ.get("targetMonthlyUnits")
        if raw_u is None:
            return 1.0
        try:
            return max(0.0, float(raw_u))
        except (TypeError, ValueError):
            return 1.0

    def _cap_unit_price(cap: dict[str, Any]) -> float:
        for k in ("unitPrice", "unitCost", "minUnitPrice", "budgetSignal"):
            v = cap.get(k)
            if v is not None and v != "":
                try:
                    fv = float(v)
                    if fv > 0:
                        return fv
                except (TypeError, ValueError):
                    pass
        return 0.0

    agencies: list[dict[str, Any]] = []
    dual_sided_entities: list[dict[str, Any]] = []

    for ent in entities:
        if not isinstance(ent, dict) or not ent.get("id"):
            continue
        eid = str(ent["id"])
        ename = str(ent.get("name") or eid)
        role = str(ent.get("role") or "Supplier")
        rgroup = meta_loader.classify_entity_role_group(role, meta=m)
        min_up = max(0.0, float(ent.get("minUnitPrice") or 0.0))
        caps = [c for c in (ent.get("capabilities") or []) if isinstance(c, dict)]
        needs = [n for n in (ent.get("needs") or []) if isinstance(n, dict)]
        cap_by_id = {str(c.get("id") or ""): c for c in caps if c.get("id")}
        default_cap_price = max((_cap_unit_price(c) for c in caps), default=0.0)

        ent_idea_ids = sorted(
            {iid for (e_k, iid) in sas_by_ent_idea if e_k == eid}
            | {iid for (e_k, iid) in flows_by_ent_idea if e_k == eid}
            | {iid for (e_k, iid) in linked_by_ent_idea if e_k == eid}
        )

        # Rollup active agency spend & stage slots
        shared_breakdown: list[dict[str, Any]] = []
        total_stage_slots = 0
        total_monthly_spend = 0.0

        for iid in ent_idea_ids:
            sas = sas_by_ent_idea.get((eid, iid), [])
            cfs = flows_by_ent_idea.get((eid, iid), [])
            lks = linked_by_ent_idea.get((eid, iid), [])
            units_mo = _idea_units_per_mo(iid)

            stages_ordered: list[str] = []
            seen_stages: set[str] = set()
            sas_by_stage: dict[str, list[dict[str, Any]]] = {}
            for sa in sas:
                st_name = meta_loader.normalize_idea_stage(sa.get("stage"), meta=m, default="build")
                if st_name not in seen_stages:
                    seen_stages.add(st_name)
                    stages_ordered.append(st_name)
                sas_by_stage.setdefault(st_name, []).append(sa)

            flows_by_stage: dict[str, list[dict[str, Any]]] = {}
            for cf in cfs:
                st_name = meta_loader.normalize_idea_stage(cf.get("stage"), meta=m, default="build")
                if st_name not in seen_stages:
                    seen_stages.add(st_name)
                    stages_ordered.append(st_name)
                flows_by_stage.setdefault(st_name, []).append(cf)

            if not stages_ordered and lks:
                for lk in lks:
                    st_name = db._infer_stage_from_relation_and_step(
                        str(lk.get("relation") or role.lower().replace(" ", "_")),
                        int(lk.get("sequenceStep") or 2),
                    )
                    if st_name not in seen_stages:
                        seen_stages.add(st_name)
                        stages_ordered.append(st_name)

            idea_slots = len(sas) if sas else (len(cfs) if cfs else len(lks))
            total_stage_slots += idea_slots

            idea_monthly_spend = 0.0
            for st_name in stages_ordered:
                st_sas = sas_by_stage.get(st_name, [])
                st_cfs = [
                    cf for cf in flows_by_stage.get(st_name, [])
                    if str(cf.get("flowType") or "").strip().lower() != "revenue"
                ]
                sa_cost = sum(max(0.0, float(s.get("costEstimate") or 0.0)) for s in st_sas)
                if sa_cost > 0.0:
                    stage_unit_cost = sa_cost
                else:
                    cf_cost = sum(max(0.0, float(f.get("unitValueUsd") or 0.0)) for f in st_cfs)
                    if cf_cost > 0.0:
                        stage_unit_cost = cf_cost
                    else:
                        cap_prices = [
                            _cap_unit_price(cap_by_id[str(s.get("capabilityId") or "")])
                            for s in st_sas
                            if str(s.get("capabilityId") or "") in cap_by_id
                        ]
                        cap_sum = sum(p for p in cap_prices if p > 0.0)
                        if cap_sum > 0.0:
                            stage_unit_cost = cap_sum
                        elif default_cap_price > 0.0 and st_name not in demand_stages:
                            stage_unit_cost = default_cap_price
                        elif min_up > 0.0 and (rgroup != "demand" or st_name not in demand_stages):
                            stage_unit_cost = min_up
                        else:
                            stage_unit_cost = 0.0
                idea_monthly_spend += stage_unit_cost * units_mo

            idea_monthly_spend = round(idea_monthly_spend, 2)
            total_monthly_spend += idea_monthly_spend
            shared_breakdown.append({
                "ideaId": iid,
                "ideaTitle": str(cand_by_id[iid].get("name") or iid),
                "stages": stages_ordered,
                "stageSlots": idea_slots,
                "monthlySpendUsd": idea_monthly_spend,
            })

        active_cnt = len(ent_idea_ids)
        if active_cnt > 0:
            proj_mo = round(total_monthly_spend, 2)
            proj_yr = round(proj_mo * 12.0, 2)
            conc_pct = round((active_cnt / max(1, active_idea_total)) * 100.0, 1) if active_idea_total > 0 else 0.0
            moq_eligible = active_cnt >= 2
            if conc_pct >= 50.0 and moq_eligible:
                playbook = (
                    f"High concentration ({conc_pct}% across {active_cnt} ideas, {total_stage_slots} stage slots, "
                    f"~${proj_yr:,.0f}/yr): bundle MOQ volume for tiered rebates while qualifying a swap-pool backup."
                )
            elif moq_eligible:
                playbook = (
                    f"MOQ pooling eligible across {active_cnt} ideas ({total_stage_slots} slots, "
                    f"~${proj_yr:,.0f}/yr): consolidate RFQs and negotiate volume rebate tiers."
                )
            elif conc_pct >= 50.0:
                playbook = (
                    f"Single-idea high concentration ({conc_pct}%, ~${proj_yr:,.0f}/yr): "
                    f"lock price-protection terms and pre-qualify backup capacity."
                )
            else:
                playbook = (
                    f"Active in {active_cnt} idea ({total_stage_slots} slot(s), ~${proj_yr:,.0f}/yr): "
                    f"monitor spend before expanding cross-idea commitments."
                )
            agencies.append({
                "entityId": eid,
                "name": ename,
                "role": role,
                "roleGroup": rgroup,
                "activeIdeaCount": active_cnt,
                "totalStageSlots": total_stage_slots,
                "projectedMonthlySpendUsd": proj_mo,
                "projectedAnnualSpendUsd": proj_yr,
                "portfolioConcentrationPct": conc_pct,
                "moqPoolingEligible": moq_eligible,
                "negotiationPlaybook": playbook,
                "sharedIdeaBreakdown": shared_breakdown,
            })

        # Dual-sided entity detection
        supply_idea_ids: set[str] = set()
        demand_idea_ids: set[str] = set()
        supply_roles_set: set[str] = set()
        demand_roles_set: set[str] = set()

        if role in (supply_and_channel_roles - {"Integrator"}):
            supply_roles_set.add(role)
        if role in (demand_roles - {"Integrator"}):
            demand_roles_set.add(role)
        if caps:
            supply_roles_set.add(f"{role} (provides)" if role else "Provides")
        if needs:
            demand_roles_set.add(f"{role} (needs)" if role else "Needs")

        for iid in ent_idea_ids:
            for sa in sas_by_ent_idea.get((eid, iid), []):
                st_name = meta_loader.normalize_idea_stage(sa.get("stage"), meta=m, default="build")
                if st_name in demand_stages:
                    demand_idea_ids.add(iid)
                    demand_roles_set.add(str(sa.get("roleInStage") or role or st_name))
                if st_name in supply_stages:
                    supply_idea_ids.add(iid)
                    supply_roles_set.add(str(sa.get("roleInStage") or role or st_name))
            for cf in flows_by_ent_idea.get((eid, iid), []):
                ft = str(cf.get("flowType") or "").strip().lower()
                st_name = meta_loader.normalize_idea_stage(cf.get("stage"), meta=m, default="build")
                if ft == "revenue" or st_name in demand_stages:
                    demand_idea_ids.add(iid)
                    demand_roles_set.add(role or "Buyer")
                if ft != "revenue" and st_name in supply_stages:
                    supply_idea_ids.add(iid)
                    supply_roles_set.add(role or "Supplier")
            for lk in linked_by_ent_idea.get((eid, iid), []):
                rel = str(lk.get("relation") or "").strip().lower()
                if rel in ("buyer", "customer", "client"):
                    demand_idea_ids.add(iid)
                    demand_roles_set.add(rel.title())
                elif rel in ("supplier", "vendor", "seller", "distributor", "supply_chain_manager", "manufacturer", "service_provider", "partner", "financial_provider"):
                    supply_idea_ids.add(iid)
                    demand_roles_set.discard("")
                    supply_roles_set.add(rel.replace("_", " ").title())
                elif rel == "integrator":
                    if int(lk.get("sequenceStep") or 1) >= 4:
                        demand_idea_ids.add(iid)
                        demand_roles_set.add("Integrator")
                    else:
                        supply_idea_ids.add(iid)
                        supply_roles_set.add("Integrator")

        has_cap_and_need = len(needs) > 0 and len(caps) > 0
        has_demand_side = bool(needs) or bool(demand_idea_ids) or (role in (demand_roles - {"Integrator"}))
        has_supply_side = bool(caps) or bool(supply_idea_ids) or (role in (supply_and_channel_roles - {"Integrator"}))
        if role == "Integrator":
            if needs:
                has_supply_side = True
            if caps:
                has_demand_side = True
        is_dual = has_cap_and_need or (has_demand_side and has_supply_side)

        if is_dual:
            need_preview = ", ".join(str(n.get("name") or "") for n in needs[:2] if n.get("name")) or "target buyer demand"
            cap_preview = ", ".join(str(c.get("name") or "") for c in caps[:2] if c.get("name")) or "supply/channel capability"
            warm_rec = (
                f"Dual-sided bridge for {ename}: pair their supply ({cap_preview}) with demand ({need_preview}) "
                f"for warm cross-sell / barter reciprocity across {len(supply_idea_ids | demand_idea_ids)} idea(s)."
            )
            dual_sided_entities.append({
                "entityId": eid,
                "name": ename,
                "role": role,
                "supplyRoles": sorted(r for r in supply_roles_set if r),
                "demandRoles": sorted(r for r in demand_roles_set if r),
                "supplyIdeaIds": sorted(supply_idea_ids),
                "demandIdeaIds": sorted(demand_idea_ids),
                "warmBridgeRecommendation": warm_rec,
            })

    agencies.sort(key=lambda a: (-int(a["activeIdeaCount"]), -float(a["projectedAnnualSpendUsd"]), -int(a["totalStageSlots"]), str(a["name"])))
    dual_sided_entities.sort(key=lambda d: (-(len(d["supplyIdeaIds"]) + len(d["demandIdeaIds"])), str(d["name"])))

    return {
        "ok": True,
        "activeIdeaCount": active_idea_total,
        "agencyCount": len(agencies),
        "dualSidedCount": len(dual_sided_entities),
        "moqPoolCount": sum(1 for a in agencies if a["moqPoolingEligible"]),
        "highConcentrationCount": sum(1 for a in agencies if a["portfolioConcentrationPct"] >= 50.0),
        "totalProjectedMonthlySpendUsd": round(sum(float(a["projectedMonthlySpendUsd"]) for a in agencies), 2),
        "totalProjectedAnnualSpendUsd": round(sum(float(a["projectedAnnualSpendUsd"]) for a in agencies), 2),
        "agencies": agencies,
        "dualSidedEntities": dual_sided_entities,
    }


def get_resource_graph(filters: dict[str, Any] | None = None) -> dict[str, Any]:
    state = db.read_state_readonly()
    intel = build_resource_graph_intelligence(state=state)
    leverage = compute_portfolio_agency_leverage(state=state, resource_graph=intel)
    dual_ids = {d["entityId"] for d in leverage["dualSidedEntities"]}
    agency_by_eid = {a["entityId"]: a for a in leverage["agencies"]}

    for u in intel["units"]:
        is_dual = u["unitType"] == "entity" and u["id"] in dual_ids
        u["isDualSided"] = is_dual
        if u["unitType"] == "entity" and u["id"] in agency_by_eid:
            u["activeIdeaCount"] = agency_by_eid[u["id"]]["activeIdeaCount"]
        else:
            u["activeIdeaCount"] = u.get("activeIdeaCount", u["ideaCount"])
        u["salvagedFromIdeaIds"] = _unit_salvaged_from_idea_ids(u)

    flt = filters if isinstance(filters, dict) else {}
    domain = str(flt.get("domain") or "").strip().lower()
    role_group = str(flt.get("roleGroup") or "").strip().lower()
    idea_id = str(flt.get("ideaId") or "").strip()
    q = str(flt.get("q") or "").strip().lower()

    units = intel["units"]
    if domain:
        units = [u for u in units if u["resourceDomain"] == domain]
    if role_group:
        units = [u for u in units if u["roleGroup"] == role_group]
    if idea_id:
        units = [u for u in units if any(ai["ideaId"] == idea_id for ai in u["associatedIdeas"])]
    if q:
        units = [
            u for u in units
            if q in (
                f"{u['name']} {u['roleOrCategory']} {u['summary']} {' '.join(u['tags'])} "
                f"{' '.join(c['name'] for c in u['capabilities'])} {' '.join(n['name'] for n in u['needs'])}"
            ).lower()
        ]
    return {
        "ok": True,
        **intel,
        "units": units,
        "portfolioLeverageSummary": {
            "agencyCount": leverage["agencyCount"],
            "dualSidedCount": leverage["dualSidedCount"],
            "moqPoolCount": leverage["moqPoolCount"],
            "highConcentrationCount": leverage["highConcentrationCount"],
            "agencies": leverage["agencies"],
            "dualSidedEntities": leverage["dualSidedEntities"],
        },
    }


def get_unit_dossier(unit_type: str, unit_id: str) -> dict[str, Any]:
    ut = "resource" if str(unit_type or "").strip().lower() == "resource" else "entity"
    uid = str(unit_id or "").strip()
    state = db.read_state_readonly()
    intel = build_resource_graph_intelligence(state=state)
    uk = f"{ut}:{uid}"
    unit = next((u for u in intel["units"] if u["unitKey"] == uk), None)
    if unit is None:
        raise KeyError(f"Resource unit '{uk}' not found.")

    leverage = compute_portfolio_agency_leverage(state=state, resource_graph=intel)
    agency_entry = next((a for a in leverage["agencies"] if a["entityId"] == uid), None) if ut == "entity" else None
    dual_bridge = next((d for d in leverage["dualSidedEntities"] if d["entityId"] == uid), None) if ut == "entity" else None
    salvaged_from_ids = _unit_salvaged_from_idea_ids(unit)

    unit["isDualSided"] = dual_bridge is not None
    unit["salvagedFromIdeaIds"] = salvaged_from_ids

    portfolio_leverage = agency_entry or {
        "entityId": uid if ut == "entity" else "",
        "activeIdeaCount": unit.get("activeIdeaCount", unit["ideaCount"]),
        "totalStageSlots": unit.get("totalStageUsages", 0),
        "projectedMonthlySpendUsd": 0.0,
        "projectedAnnualSpendUsd": 0.0,
        "portfolioConcentrationPct": 0.0,
        "moqPoolingEligible": False,
        "negotiationPlaybook": "",
        "sharedIdeaBreakdown": [],
    }

    eq_ids = {ec["id"] for ec in unit["equivalenceClasses"]}
    pools = [p for p in intel["correlations"]["equivalenceSwapPools"] if p["id"] in eq_ids]
    cap_matches = [m for m in intel["correlations"]["reusableCapabilityMatches"] if m["entityId"] == uid] if ut == "entity" else []
    need_matches = [m for m in intel["correlations"]["buyerNeedMatches"] if m["entityId"] == uid] if ut == "entity" else []
    sd_matches = [
        m for m in intel["correlations"]["supplyDemandMatches"]
        if (m["providerId"] == uid or m["buyerId"] == uid)
    ] if ut == "entity" else []
    co_occ = [
        p for p in intel["correlations"]["coOccurrencePairs"]
        if p["unitAKey"] == uk or p["unitBKey"] == uk
    ]
    explicit_links = [
        lk for lk in (state.get("ideaLinks") or [])
        if (lk["sourceType"] == ut and lk["sourceId"] == uid) or (lk["targetType"] == ut and lk["targetId"] == uid)
    ]
    return {
        "ok": True,
        "unit": unit,
        "swapPools": pools,
        "correlations": {
            "reusableCapabilityMatches": cap_matches,
            "buyerNeedMatches": need_matches,
            "supplyDemandMatches": sd_matches,
            "coOccurrencePairs": co_occ,
        },
        "explicitLinks": explicit_links,
        "portfolioLeverage": portfolio_leverage,
        "dualSidedBridge": dual_bridge,
        "salvagedFromIdeaIds": salvaged_from_ids,
    }


def upsert_resource_asset(payload: dict[str, Any], actor: str = "founder") -> dict[str, Any]:
    if not isinstance(payload, dict) or not str(payload.get("name") or "").strip():
        raise ValueError("Resource name is required.")
    saved = db.upsert_standalone_resource(payload)
    db.record_agent_run(
        actor=db.normalize_actor(actor, default="founder"),
        action="upsert_resource_asset",
        dry_run=False,
        affected_count=1,
        summary=f"Saved standalone resource '{saved['name']}' ({saved['resourceDomain']} · {saved['category']}).",
        details={"resourceId": saved["id"], "category": saved["category"], "resourceDomain": saved["resourceDomain"]},
    )
    return {"ok": True, "resource": saved}


def delete_resource_asset(resource_id: str, actor: str = "founder") -> bool:
    ok = db.delete_resource(resource_id)
    if ok:
        db.record_agent_run(
            actor=db.normalize_actor(actor, default="founder"),
            action="delete_resource_asset",
            dry_run=False,
            affected_count=1,
            summary=f"Deleted resource asset {resource_id}.",
            details={"resourceId": resource_id},
        )
    return ok


def upsert_entity_capability(entity_id: str, payload: dict[str, Any], actor: str = "founder") -> dict[str, Any]:
    if not isinstance(payload, dict):
        raise ValueError("Capability payload must be a JSON object.")
    saved = db.upsert_entity_capability({**payload, "entityId": entity_id})
    db.record_agent_run(
        actor=db.normalize_actor(actor, default="founder"),
        action="upsert_entity_capability",
        dry_run=False,
        affected_count=1,
        summary=f"Recorded {saved['direction']} '{saved['name']}' on entity {entity_id}.",
        details={"entityId": entity_id, "capabilityId": saved["id"], "direction": saved["direction"]},
    )
    return {"ok": True, "capability": saved}


def delete_entity_capability(cap_id: str, actor: str = "founder") -> bool:
    ok = db.delete_entity_capability(cap_id)
    if ok:
        db.record_agent_run(
            actor=db.normalize_actor(actor, default="founder"),
            action="delete_entity_capability",
            dry_run=False,
            affected_count=1,
            summary=f"Deleted entity capability {cap_id}.",
            details={"capabilityId": cap_id},
        )
    return ok


def upsert_equivalence_class(payload: dict[str, Any], actor: str = "founder") -> dict[str, Any]:
    if not isinstance(payload, dict):
        raise ValueError("Equivalence class payload must be a JSON object.")
    saved = db.upsert_equivalence_class(payload)
    db.record_agent_run(
        actor=db.normalize_actor(actor, default="founder"),
        action="upsert_equivalence_class",
        dry_run=False,
        affected_count=1,
        summary=f"Saved equivalence swap pool '{saved['name']}' ({len(saved['members'])} members).",
        details={"equivalenceClassId": saved["id"], "domainKind": saved["domainKind"]},
    )
    return {"ok": True, "equivalenceClass": saved}


def delete_equivalence_class(class_id: str, actor: str = "founder") -> bool:
    ok = db.delete_equivalence_class(class_id)
    if ok:
        db.record_agent_run(
            actor=db.normalize_actor(actor, default="founder"),
            action="delete_equivalence_class",
            dry_run=False,
            affected_count=1,
            summary=f"Deleted equivalence class {class_id}.",
            details={"equivalenceClassId": class_id},
        )
    return ok


def upsert_stage_assignment(payload: dict[str, Any], actor: str = "founder") -> dict[str, Any]:
    if not isinstance(payload, dict):
        raise ValueError("Stage assignment payload must be a JSON object.")
    saved = db.upsert_stage_assignment(payload)
    db.record_agent_run(
        actor=db.normalize_actor(actor, default="founder"),
        action="upsert_stage_assignment",
        dry_run=False,
        affected_count=1,
        summary=f"Assigned {saved['assigneeType']}:{saved['assigneeId']} to {saved['ideaId']} [{saved['stage']}].",
        details={"assignmentId": saved["id"], "ideaId": saved["ideaId"], "stage": saved["stage"]},
    )
    return {"ok": True, "assignment": saved}


def delete_stage_assignment(assignment_id: str, actor: str = "founder") -> bool:
    ok = db.delete_stage_assignment(assignment_id)
    if ok:
        db.record_agent_run(
            actor=db.normalize_actor(actor, default="founder"),
            action="delete_stage_assignment",
            dry_run=False,
            affected_count=1,
            summary=f"Removed stage assignment {assignment_id}.",
            details={"assignmentId": assignment_id},
        )
    return ok


def reuse_unit_in_idea(payload: dict[str, Any], actor: str = "founder") -> dict[str, Any]:
    """1-click Pick Up & Reuse an existing participant, capability, resource, or sub-idea into a target idea & stage."""
    unit_type = str(payload.get("unitType") or payload.get("unit_type") or "entity").strip().lower()
    if unit_type not in ("entity", "resource", "equivalence_class", "idea"):
        unit_type = "entity"
    unit_id = str(payload.get("unitId") or payload.get("unit_id") or "").strip()
    target_idea_id = str(payload.get("targetIdeaId") or payload.get("target_idea_id") or payload.get("ideaId") or "").strip()
    if not unit_id or not target_idea_id:
        raise ValueError("unitId and targetIdeaId are required.")
    stage = str(payload.get("stage") or "sourcing").strip().lower()
    sa = db.upsert_stage_assignment({
        "ideaId": target_idea_id,
        "stage": stage,
        "sequenceStep": int(payload.get("sequenceStep") or payload.get("sequence_step") or 2),
        "assigneeType": unit_type,
        "assigneeId": unit_id,
        "roleInStage": str(payload.get("roleInStage") or payload.get("role_in_stage") or "Reused capability").strip(),
        "capabilityId": str(payload.get("capabilityId") or payload.get("capability_id") or "").strip(),
        "equivalenceClassId": str(payload.get("equivalenceClassId") or payload.get("equivalence_class_id") or "").strip(),
        "isSwappable": bool(payload.get("isSwappable", True)),
        "quantityOrScope": str(payload.get("quantityOrScope") or "").strip(),
        "costEstimate": float(payload.get("costEstimate") or 0),
        "status": str(payload.get("status") or "planned"),
        "notes": str(payload.get("notes") or "").strip(),
    })
    db.record_agent_run(
        actor=db.normalize_actor(actor, default="founder"),
        action="reuse_resource_unit",
        dry_run=False,
        affected_count=1,
        summary=f"Reused {unit_type}:{unit_id} in {target_idea_id} at stage '{sa['stage']}'.",
        details={"assignmentId": sa["id"], "unitType": unit_type, "unitId": unit_id, "targetIdeaId": target_idea_id, "stage": sa["stage"]},
    )
    return {"ok": True, "assignment": sa}


def swap_stage_assignment(
    assignment_id: str,
    new_assignee_id: str,
    new_assignee_type: str = "entity",
    cascade_scope: str = "single",
    note: str = "",
    actor: str = "founder",
) -> dict[str, Any]:
    res = db.swap_stage_assignment(
        assignment_id,
        new_assignee_id=new_assignee_id,
        new_assignee_type=new_assignee_type,
        cascade_scope=cascade_scope,
        note=note,
    )
    db.record_agent_run(
        actor=db.normalize_actor(actor, default="founder"),
        action="swap_equivalent_resource",
        dry_run=False,
        affected_count=int(res["swappedCount"]),
        summary=f"Swapped {res['oldAssigneeId']} -> {res['newAssigneeId']} across {res['swappedCount']} stage assignment(s) ({cascade_scope}).",
        details=res,
    )
    return res


# ---------------------------------------------------------------------------
# Phase 2: Composable Revenue Circuits, Economics Sync, Swap Preview & Layouts
# ---------------------------------------------------------------------------


def _build_circuit_context(
    state: dict[str, Any] | None = None,
    meta: dict[str, Any] | None = None,
) -> dict[str, Any]:
    m = meta or meta_loader.load_meta_bundle()
    st = state if state is not None else db.read_state_readonly()
    return {
        "candidates": st.get("candidates") or [],
        "entities": st.get("entities") or [],
        "resources": st.get("resources") or [],
        "equivalenceClasses": st.get("equivalenceClasses") or [],
        "stageAssignments": st.get("stageAssignments") or [],
        "circuitFlows": st.get("circuitFlows") or [],
        "evidenceLedger": st.get("evidenceLedger") or [],
        "validationBets": st.get("validationBets") or [],
        "buyers": st.get("buyers") or [],
        "experiments": st.get("experiments") or [],
        "profile": st.get("profile"),
        "selfGraph": st.get("selfGraph"),
        "meta": m,
    }


def get_idea_circuit(idea_id: str) -> dict[str, Any]:
    iid = str(idea_id or "").strip()
    if not iid:
        raise ValueError("idea_id is required.")
    state = db.read_state_readonly()
    cands = state.get("candidates") or []
    cand = next((c for c in cands if c.get("id") == iid), None)
    if cand is None:
        raise KeyError(f"Idea '{iid}' not found.")

    ctx = _build_circuit_context(state=state)
    all_evals = meta_loader.evaluate_all_circuits(ctx)
    evaluation = all_evals.get(iid) or meta_loader.evaluate_idea_circuit(cand, ctx)
    explicit_flows = [cf for cf in (state.get("circuitFlows") or []) if cf.get("ideaId") == iid]
    idea_sas = [sa for sa in (state.get("stageAssignments") or []) if sa.get("ideaId") == iid]

    entities_by_id = {str(e["id"]): e for e in (state.get("entities") or []) if isinstance(e, dict) and e.get("id")}
    resources_by_id = {str(r["id"]): r for r in (state.get("resources") or []) if isinstance(r, dict) and r.get("id")}
    ideas_by_id = {str(c["id"]): c for c in cands if isinstance(c, dict) and c.get("id")}

    inferred_flows = (
        []
        if explicit_flows
        else meta_loader.infer_sequential_fallback_flows(
            iid,
            idea_sas,
            entities_by_id=entities_by_id,
            resources_by_id=resources_by_id,
            ideas_by_id=ideas_by_id,
            meta=ctx["meta"],
        )
    )

    raw_econ = copy.deepcopy(cand.get("econ") or {})
    baseline_econ = {
        **raw_econ,
        "baselineCapex": evaluation["baselineCapex"],
        "baselineVariableCost": evaluation["baselineVariableCost"],
        "baselineLeadTimeDays": evaluation["baselineLeadTimeDays"],
        "baselineGrossMarginPct": evaluation["baselineGrossMarginPct"],
        "baselineBreakEvenUnitsMo": evaluation["baselineBreakEvenUnitsMo"],
    }

    sub_ideas: list[dict[str, Any]] = []
    for sub_id in evaluation.get("subIdeaIds") or []:
        sub_c = ideas_by_id.get(sub_id)
        sub_ev = all_evals.get(sub_id)
        if sub_c is None:
            continue
        sub_ideas.append({
            "id": sub_id,
            "title": str(sub_c.get("name") or sub_id),
            "outputCapability": str(sub_c.get("outputCapability") or ""),
            "outputDomain": str(sub_c.get("outputDomain") or ""),
            "outputUnitCost": sub_c.get("outputUnitCost"),
            "verdict": (sub_ev or {}).get("verdict") or "OPEN_NO_SUPPLY",
            "circuitCapex": (sub_ev or {}).get("circuitCapex", 0),
            "circuitVariableCost": (sub_ev or {}).get("circuitVariableCost", 0),
            "circuitLeadTimeDays": (sub_ev or {}).get("circuitLeadTimeDays", 0),
        })

    ccc_ctx = {**ctx, "circuitEvaluation": evaluation}
    ccc_sim = meta_loader.simulate_cash_conversion_cycle(cand, ccc_ctx, overrides=None, meta=ctx["meta"])
    cash_cycle_summary = {
        "cashConversionCycleDays": ccc_sim["cashConversionCycleDays"],
        "daysSalesOutstanding": ccc_sim["daysSalesOutstanding"],
        "daysPayableOutstanding": ccc_sim["daysPayableOutstanding"],
        "daysInventoryAndBuild": ccc_sim["daysInventoryAndBuild"],
        "peakWorkingCapitalDrawUsd": ccc_sim["peakWorkingCapitalDrawUsd"],
        "peakDrawDay": ccc_sim["peakDrawDay"],
        "endingCashDay90Usd": ccc_sim["endingCashDay90Usd"],
        "isNegativeWorkingCapital": ccc_sim["isNegativeWorkingCapital"],
        "passesCapitalCeiling": ccc_sim["passesCapitalCeiling"],
        "cashStalled": ccc_sim["cashStalled"],
    }

    return {
        "ok": True,
        "ideaId": iid,
        "idea": {
            "id": iid,
            "title": str(cand.get("name") or iid),
            "outputCapability": str(cand.get("outputCapability") or ""),
            "outputDomain": str(cand.get("outputDomain") or ""),
            "outputUnitCost": cand.get("outputUnitCost"),
        },
        "evaluation": evaluation,
        "baselineEcon": baseline_econ,
        "circuitFlows": explicit_flows,
        "inferredFlows": inferred_flows,
        "stageAssignments": idea_sas,
        "subIdeas": sub_ideas,
        "cashCycleSummary": cash_cycle_summary,
    }


def get_idea_cash_cycle(opp_id: str, overrides: dict[str, Any] | None = None) -> dict[str, Any]:
    iid = str(opp_id or "").strip()
    if not iid:
        raise ValueError("opp_id is required.")
    state = db.read_state_readonly()
    cand = next((c for c in (state.get("candidates") or []) if c.get("id") == iid), None)
    if cand is None:
        raise KeyError(f"Opportunity '{iid}' not found.")
    ctx = _build_circuit_context(state=state)
    ovr = overrides if isinstance(overrides, dict) and any(v is not None and str(v).strip() != "" for v in overrides.values()) else None
    effective = meta_loader.simulate_cash_conversion_cycle(cand, ctx, overrides=ovr, meta=ctx["meta"])
    baseline = meta_loader.simulate_cash_conversion_cycle(cand, ctx, overrides=None, meta=ctx["meta"]) if ovr else effective
    return {
        "ok": True,
        "ideaId": iid,
        "baseline": baseline,
        "effective": effective,
        **effective,
    }


def simulate_idea_cash_cycle(opp_id: str, overrides: dict[str, Any] | None = None) -> dict[str, Any]:
    iid = str(opp_id or "").strip()
    if not iid:
        raise ValueError("opp_id is required.")
    state = db.read_state_readonly()
    cand = next((c for c in (state.get("candidates") or []) if c.get("id") == iid), None)
    if cand is None:
        raise KeyError(f"Opportunity '{iid}' not found.")
    ctx = _build_circuit_context(state=state)
    ovr = overrides if isinstance(overrides, dict) else None
    baseline = meta_loader.simulate_cash_conversion_cycle(cand, ctx, overrides=None, meta=ctx["meta"])
    simulated = meta_loader.simulate_cash_conversion_cycle(cand, ctx, overrides=ovr, meta=ctx["meta"])
    return {
        "ok": True,
        "ideaId": iid,
        "baseline": baseline,
        "simulated": simulated,
        **simulated,
    }


def sync_circuit_economics(idea_id: str, actor: str = "founder") -> dict[str, Any]:
    iid = str(idea_id or "").strip()
    if not iid:
        raise ValueError("idea_id is required.")
    state = db.read_state_readonly()
    cand = next((c for c in (state.get("candidates") or []) if c.get("id") == iid), None)
    if cand is None:
        raise KeyError(f"Idea '{iid}' not found.")

    ctx = _build_circuit_context(state=state)
    ev = meta_loader.evaluate_idea_circuit(cand, ctx)
    econ = dict(cand.get("econ") or {})
    bd = meta_loader.compute_expense_breakdown(cand, profile=state.get("profile"), meta=ctx["meta"])
    capex_info = bd.get("oneTimeCapex") or {}
    bom_info = bd.get("recurringPerUnit") or {}

    raw_synced_capex = econ.get("lastSyncedCircuitCapex")
    raw_pre_capex = econ.get("lastSyncedPreSyncCapex")
    raw_capex = float(econ.get("capex") or 0)
    if capex_info.get("isItemized"):
        pre_capex: float | int = round(float(capex_info.get("itemizedTotal") or 0))
    elif raw_synced_capex is not None and raw_pre_capex is not None and raw_capex == float(raw_synced_capex):
        pre_capex = float(raw_pre_capex)
    else:
        pre_capex = raw_capex

    raw_synced_bom = econ.get("lastSyncedCircuitDirectBom")
    raw_pre_bom = econ.get("lastSyncedPreSyncBom")
    raw_bom = float(econ.get("landedBom") or 0)
    if bom_info.get("isItemized"):
        pre_bom: float | int = round(float(bom_info.get("itemizedBomTotal") or 0))
    elif raw_synced_bom is not None and raw_pre_bom is not None and raw_bom == float(raw_synced_bom):
        pre_bom = float(raw_pre_bom)
    else:
        pre_bom = raw_bom

    new_econ = {
        **econ,
        "lastSyncedPreSyncCapex": pre_capex,
        "lastSyncedPreSyncBom": pre_bom,
        "capex": ev["circuitCapex"],
        "landedBom": ev["circuitDirectBom"],
        "lastSyncedCircuitCapex": ev["circuitCapex"],
        "lastSyncedCircuitDirectBom": ev["circuitDirectBom"],
    }

    db.upsert_idea({**cand, "econ": new_econ}, prepend=False)
    act = db.normalize_actor(actor, default="founder")
    db.record_agent_run(
        actor=act,
        action="sync_circuit_economics",
        dry_run=False,
        affected_count=1,
        summary=(
            f"Synced circuit economics onto '{cand.get('name') or iid}' "
            f"(CapEx ${ev['circuitCapex']:,}, BOM ${ev['circuitDirectBom']:,})."
        ),
        details={
            "ideaId": iid,
            "circuitCapex": ev["circuitCapex"],
            "circuitDirectBom": ev["circuitDirectBom"],
            "preSyncCapex": pre_capex,
            "preSyncBom": pre_bom,
        },
    )

    circuit_res = get_idea_circuit(iid)
    ds = get_decision_state()
    opp_view = next((o for o in ds["opportunities"] if o["id"] == iid), None)
    return {
        "ok": True,
        "ideaId": iid,
        "econ": new_econ,
        "evaluation": circuit_res["evaluation"],
        "opportunity": opp_view,
    }


def set_idea_bom_cost_mode(idea_id: str, bom_cost_mode: str = "replace", actor: str = "founder") -> dict[str, Any]:
    iid = str(idea_id or "").strip()
    if not iid:
        raise ValueError("idea_id is required.")
    mode = str(bom_cost_mode or "replace").strip().lower()
    if mode not in ("replace", "additive"):
        raise ValueError("bomCostMode must be 'replace' or 'additive'.")
    state = db.read_state_readonly()
    cand = next((c for c in (state.get("candidates") or []) if c.get("id") == iid), None)
    if cand is None:
        raise KeyError(f"Idea '{iid}' not found.")
    new_econ = {**dict(cand.get("econ") or {}), "bomCostMode": mode}
    db.upsert_idea({**cand, "econ": new_econ}, prepend=False)
    act = db.normalize_actor(actor, default="founder")
    db.record_agent_run(
        actor=act,
        action="set_idea_bom_cost_mode",
        dry_run=False,
        affected_count=1,
        summary=f"Set BOM cost mode to '{mode}' on '{cand.get('name') or iid}'.",
        details={"ideaId": iid, "bomCostMode": mode},
    )
    circuit_res = get_idea_circuit(iid)
    return {
        "ok": True,
        "ideaId": iid,
        "bomCostMode": mode,
        "econ": new_econ,
        "evaluation": circuit_res["evaluation"],
    }


def link_evidence_to_opportunities(
    evidence_id: str,
    opportunity_ids: list[str],
    actor: str = "founder",
) -> dict[str, Any]:
    updated = db.link_evidence_to_opportunities(evidence_id, opportunity_ids, actor=actor)
    return {"ok": True, "evidence": updated}


def list_circuit_flows(idea_id: str | None = None) -> list[dict[str, Any]]:
    return db.list_circuit_flows(idea_id=idea_id)


def upsert_circuit_flow(payload: dict[str, Any], actor: str = "founder") -> dict[str, Any]:
    if not isinstance(payload, dict):
        raise ValueError("Circuit flow payload must be a JSON object.")
    saved = db.upsert_circuit_flow(payload)
    act = db.normalize_actor(actor, default="founder")
    db.record_agent_run(
        actor=act,
        action="upsert_circuit_flow",
        dry_run=False,
        affected_count=1,
        summary=(
            f"Wired {saved['flowType']} flow {saved['fromNodeType']}:{saved['fromNodeId']} "
            f"-> {saved['toNodeType']}:{saved['toNodeId']} in {saved['ideaId']} [{saved['stage']}]."
        ),
        details={"flowId": saved["id"], "ideaId": saved["ideaId"], "flowType": saved["flowType"], "stage": saved["stage"]},
    )
    circuit_res = get_idea_circuit(saved["ideaId"])
    return {
        "ok": True,
        "circuitFlow": saved,
        "evaluation": circuit_res["evaluation"],
    }


def delete_circuit_flow(flow_id: str, actor: str = "founder") -> bool:
    ok = db.delete_circuit_flow(flow_id)
    if ok:
        db.record_agent_run(
            actor=db.normalize_actor(actor, default="founder"),
            action="delete_circuit_flow",
            dry_run=False,
            affected_count=1,
            summary=f"Deleted circuit flow {flow_id}.",
            details={"flowId": flow_id},
        )
    return ok


def preview_circuit_swap(assignment_id: str, payload: dict[str, Any] | None = None) -> dict[str, Any]:
    """Read-only, zero-mutation Before/After simulation of swapping an assignment."""
    if payload is not None and not isinstance(payload, dict):
        raise ValueError("Swap preview payload must be a JSON object.")
    body = payload or {}
    new_id = str(body.get("newAssigneeId") or body.get("new_assignee_id") or "").strip()
    if not new_id:
        raise ValueError("newAssigneeId is required for swap preview.")
    new_type = str(body.get("newAssigneeType") or body.get("new_assignee_type") or "entity").strip().lower()
    scope = str(body.get("cascadeScope") or body.get("cascade_scope") or "single").strip().lower()

    ctx = _build_circuit_context()
    res = meta_loader.simulate_circuit_swap(
        assignment_id,
        new_assignee_id=new_id,
        new_assignee_type=new_type,
        cascade_scope=scope,
        context=ctx,
    )
    if not res.get("ok") and not res.get("wouldCreateCycle") and res.get("error"):
        raise KeyError(str(res["error"]))
    return res


def derive_idea_from_nodes(payload: dict[str, Any], actor: str = "founder") -> dict[str, Any]:
    """Derive a new OpportunityNode + stage assignments + circuit flows + links from mixed nodeKeys."""
    if not isinstance(payload, dict):
        raise ValueError("Derive payload must be a JSON object.")
    raw_keys = payload.get("nodeKeys") if "nodeKeys" in payload else payload.get("node_keys")
    if not isinstance(raw_keys, list) or not raw_keys:
        raise ValueError("nodeKeys must be a non-empty array of '<type>:<id>' strings.")

    valid_node_types = ("entity", "resource", "equivalence_class", "idea", "thought")
    parsed_nodes: list[tuple[str, str]] = []
    seen_nodes: set[tuple[str, str]] = set()
    for raw_k in raw_keys:
        s = str(raw_k or "").strip()
        if ":" not in s:
            raise ValueError(f"Invalid nodeKey '{s}' (expected '<type>:<id>').")
        nt, ni = s.split(":", 1)
        nt_clean = nt.strip().lower()
        ni_clean = ni.strip()
        if nt_clean not in valid_node_types or not ni_clean:
            raise ValueError(f"Invalid nodeKey '{s}' (unsupported node type '{nt_clean}').")
        pair = (nt_clean, ni_clean)
        if pair not in seen_nodes:
            seen_nodes.add(pair)
            parsed_nodes.append(pair)

    state = db.read_state_readonly()
    meta = meta_loader.load_meta_bundle()
    ent_by_id = {str(e["id"]): e for e in (state.get("entities") or []) if isinstance(e, dict) and e.get("id")}
    res_by_id = {str(r["id"]): r for r in (state.get("resources") or []) if isinstance(r, dict) and r.get("id")}
    eq_by_id = {str(ec["id"]): ec for ec in (state.get("equivalenceClasses") or []) if isinstance(ec, dict) and ec.get("id")}
    cand_by_id = {str(c["id"]): c for c in (state.get("candidates") or []) if isinstance(c, dict) and c.get("id")}
    th_by_id = {str(t["id"]): t for t in (state.get("thoughts") or []) if isinstance(t, dict) and t.get("id")}

    labels: list[str] = []
    demand_buyer_names: list[str] = []
    has_physical = False
    candidate_sub_ideas: list[str] = []

    for nt, ni in parsed_nodes:
        if nt == "entity":
            ent = ent_by_id.get(ni)
            if ent is None:
                raise KeyError(f"Entity '{ni}' not found.")
            labels.append(str(ent.get("name") or ni))
            rg = meta_loader.classify_entity_role_group(ent.get("role"), meta=meta)
            if ent.get("role") in ("Buyer", "Customer", "Client", "Integrator") or rg == "demand":
                demand_buyer_names.append(str(ent.get("name") or ni))
        elif nt == "resource":
            res = res_by_id.get(ni)
            if res is None:
                raise KeyError(f"Resource '{ni}' not found.")
            labels.append(str(res.get("name") or ni))
            if meta_loader.infer_resource_domain(res.get("category"), res.get("resourceDomain") or "") == "physical":
                has_physical = True
        elif nt == "equivalence_class":
            ec = eq_by_id.get(ni)
            if ec is None:
                raise KeyError(f"Equivalence class '{ni}' not found.")
            labels.append(str(ec.get("name") or ni))
            for mem in ec.get("members") or []:
                if mem.get("memberType") == "idea" and mem.get("memberId"):
                    candidate_sub_ideas.append(str(mem["memberId"]))
        elif nt == "idea":
            cand = cand_by_id.get(ni)
            if cand is None:
                raise KeyError(f"Idea '{ni}' not found.")
            labels.append(str(cand.get("name") or ni))
            candidate_sub_ideas.append(ni)
        elif nt == "thought":
            th = th_by_id.get(ni)
            if th is None:
                raise KeyError(f"Thought '{ni}' not found.")
            labels.append(str(th.get("title") or ni))

    opp_id = str(payload.get("id") or f"opp-drv-{uuid.uuid4().hex[:8]}").strip()
    if opp_id in candidate_sub_ideas:
        raise ValueError(f"Circular idea composition rejected: {opp_id} -> {opp_id}")
    if opp_id in cand_by_id and candidate_sub_ideas:
        with db.get_connection() as conn:
            db.detect_idea_dag_cycle(conn, candidate_edges=[(sid, opp_id) for sid in candidate_sub_ideas])

    inferred_track = "Hardware & IoT" if has_physical else "SaaS & Workflow"
    track = str(payload.get("track") or inferred_track).strip() or inferred_track
    default_title = f"Circuit: {' + '.join(labels[:3])}"[:96] if labels else "Derived Revenue Circuit"
    title = str(payload.get("title") or default_title).strip()
    raw_buyer = str(payload.get("targetBuyer") or payload.get("target_buyer") or "").strip()
    target_buyer = raw_buyer or (f"{demand_buyer_names[0]}" if demand_buyer_names else _default_buyer_for_track(track))
    raw_prob = str(payload.get("problemStatement") or payload.get("problem_statement") or "").strip()
    problem_statement = raw_prob or f"Composable revenue circuit integrating {', '.join(labels[:6])}."

    override_stage = (
        meta_loader.normalize_idea_stage(payload.get("stage"), meta=meta, default="build")
        if payload.get("stage")
        else ""
    )
    raw_ft = str(payload.get("flowType") or payload.get("flow_type") or "").strip().lower()
    if raw_ft and raw_ft not in db.VALID_FLOW_TYPES:
        raise ValueError(f"Invalid flowType '{raw_ft}' (expected one of {db.VALID_FLOW_TYPES}).")

    opp_payload: dict[str, Any] = {
        "id": opp_id,
        "title": title,
        "problem_statement": problem_statement,
        "target_buyer": target_buyer,
        "track": track,
        "status": str(payload.get("status") or "exploring"),
        "kill_criteria": payload.get("killCriteria") or payload.get("kill_criteria") or [
            {"id": "kc-1", "criterion": "Fewer than 2 target buyers confirm paid demand for the integrated circuit", "triggered": False}
        ],
    }
    for src_k, dst_k in (
        ("outputCapability", "outputCapability"),
        ("output_capability", "outputCapability"),
        ("outputDomain", "outputDomain"),
        ("output_domain", "outputDomain"),
        ("outputUnitCost", "outputUnitCost"),
        ("output_unit_cost", "outputUnitCost"),
    ):
        if src_k in payload:
            opp_payload[dst_k] = payload[src_k]

    opp_res = upsert_opportunity(opp_payload, actor=actor)

    created_sas: list[dict[str, Any]] = []
    created_flows: list[dict[str, Any]] = []
    created_links: list[dict[str, Any]] = []
    wired_nodes: set[tuple[str, str]] = set()

    def _wire_entity(eid: str) -> None:
        if ("entity", eid) in wired_nodes or eid not in ent_by_id:
            return
        wired_nodes.add(("entity", eid))
        ent = ent_by_id[eid]
        role = str(ent.get("role") or "Supplier")
        rg = meta_loader.classify_entity_role_group(role, meta=meta)
        is_demand = role in ("Buyer", "Customer", "Client", "Integrator") or rg == "demand"
        stage = override_stage or ("distribution" if is_demand else ("finance" if rg == "finance" else ("fulfillment" if rg == "supply_chain" else "sourcing")))
        step = 4 if is_demand else (3 if rg in ("finance", "supply_chain") else 1)
        sa = db.upsert_stage_assignment({
            "ideaId": opp_id,
            "stage": stage,
            "sequenceStep": step,
            "assigneeType": "entity",
            "assigneeId": eid,
            "roleInStage": role,
            "notes": "Derived via circuit selection",
        })
        created_sas.append(sa)
        lat = max(0.0, float(ent.get("leadTimeDays") or 0))
        if is_demand:
            uv = max(0.0, float(ent.get("budgetSignal") or ent.get("minUnitPrice") or (opp_res["candidate"].get("econ") or {}).get("sellPrice") or 0))
            cf = db.upsert_circuit_flow({
                "ideaId": opp_id,
                "fromNodeType": "idea",
                "fromNodeId": opp_id,
                "toNodeType": "entity",
                "toNodeId": eid,
                "flowType": "revenue",
                "stage": stage,
                "label": f"{role}: {ent.get('name') or eid}",
                "unitValueUsd": uv,
                "latencyDays": lat,
            })
        else:
            ft = raw_ft or ("capital" if rg == "finance" else ("agency" if rg in ("enabling", "supply_chain") else "material"))
            uv = max(0.0, float(ent.get("minUnitPrice") or 0))
            cf = db.upsert_circuit_flow({
                "ideaId": opp_id,
                "fromNodeType": "entity",
                "fromNodeId": eid,
                "toNodeType": "idea",
                "toNodeId": opp_id,
                "flowType": ft,
                "stage": stage,
                "label": f"{role}: {ent.get('name') or eid}",
                "unitValueUsd": uv,
                "latencyDays": lat,
            })
        created_flows.append(cf)

    def _wire_resource(rid: str) -> None:
        if ("resource", rid) in wired_nodes or rid not in res_by_id:
            return
        wired_nodes.add(("resource", rid))
        res = res_by_id[rid]
        cat = meta_loader.canonicalize_resource_category(res.get("category"), default="component")
        rdom = meta_loader.infer_resource_domain(cat, res.get("resourceDomain") or "")
        stage = override_stage or ("finance" if rdom == "financial" else ("prototype" if cat in ("equipment", "facility", "capital_facility") else "build"))
        uc = max(0.0, float(res.get("unitCost") or 0))
        sa = db.upsert_stage_assignment({
            "ideaId": opp_id,
            "stage": stage,
            "sequenceStep": 2,
            "assigneeType": "resource",
            "assigneeId": rid,
            "roleInStage": cat,
            "costEstimate": uc,
            "notes": "Derived via circuit selection",
        })
        created_sas.append(sa)
        ft = raw_ft or ("capital" if rdom == "financial" else ("data" if rdom == "digital" else "material"))
        cf = db.upsert_circuit_flow({
            "ideaId": opp_id,
            "fromNodeType": "resource",
            "fromNodeId": rid,
            "toNodeType": "idea",
            "toNodeId": opp_id,
            "flowType": ft,
            "stage": stage,
            "label": str(res.get("name") or rid),
            "unitValueUsd": uc,
            "latencyDays": 0,
        })
        created_flows.append(cf)

    def _wire_eq_class(ecid: str) -> None:
        if ("equivalence_class", ecid) in wired_nodes or ecid not in eq_by_id:
            return
        wired_nodes.add(("equivalence_class", ecid))
        ec = eq_by_id[ecid]
        dk = str(ec.get("domainKind") or "provider").strip().lower()
        is_demand = dk == "buyer_segment"
        stage = override_stage or ("distribution" if is_demand else ("finance" if dk == "financial_resource" else ("fulfillment" if dk == "supply_chain" else "sourcing")))
        sa = db.upsert_stage_assignment({
            "ideaId": opp_id,
            "stage": stage,
            "sequenceStep": 4 if is_demand else 2,
            "assigneeType": "equivalence_class",
            "assigneeId": ecid,
            "equivalenceClassId": ecid,
            "roleInStage": str(ec.get("name") or dk),
            "notes": "Derived via circuit selection",
        })
        created_sas.append(sa)
        if is_demand:
            cf = db.upsert_circuit_flow({
                "ideaId": opp_id,
                "fromNodeType": "idea",
                "fromNodeId": opp_id,
                "toNodeType": "equivalence_class",
                "toNodeId": ecid,
                "flowType": "revenue",
                "stage": stage,
                "label": str(ec.get("name") or ecid),
            })
        else:
            ft = raw_ft or ("capital" if dk == "financial_resource" else ("agency" if dk in ("supply_chain", "provider") else "material"))
            cf = db.upsert_circuit_flow({
                "ideaId": opp_id,
                "fromNodeType": "equivalence_class",
                "fromNodeId": ecid,
                "toNodeType": "idea",
                "toNodeId": opp_id,
                "flowType": ft,
                "stage": stage,
                "label": str(ec.get("name") or ecid),
            })
        created_flows.append(cf)

    def _wire_sub_idea(sub_id: str) -> None:
        if ("idea", sub_id) in wired_nodes or sub_id not in cand_by_id or sub_id == opp_id:
            return
        wired_nodes.add(("idea", sub_id))
        sub_c = cand_by_id[sub_id]
        stage = override_stage or "build"
        sub_dom = str(sub_c.get("outputDomain") or "").strip().lower()
        raw_ouc = sub_c.get("outputUnitCost")
        uv = max(0.0, float(raw_ouc)) if raw_ouc is not None else 0.0
        sa = db.upsert_stage_assignment({
            "ideaId": opp_id,
            "stage": stage,
            "sequenceStep": 2,
            "assigneeType": "idea",
            "assigneeId": sub_id,
            "roleInStage": str(sub_c.get("outputCapability") or sub_c.get("name") or "Sub-Idea"),
            "costEstimate": uv,
            "notes": "Derived sub-idea composition",
        })
        created_sas.append(sa)
        ft = raw_ft or ("capital" if sub_dom == "financial" else ("data" if sub_dom == "digital" else ("agency" if sub_dom == "operational" else "material")))
        cf = db.upsert_circuit_flow({
            "ideaId": opp_id,
            "fromNodeType": "idea",
            "fromNodeId": sub_id,
            "toNodeType": "idea",
            "toNodeId": opp_id,
            "flowType": ft,
            "stage": stage,
            "label": str(sub_c.get("outputCapability") or sub_c.get("name") or sub_id),
            "unitValueUsd": uv,
            "latencyDays": 0,
        })
        created_flows.append(cf)
        lk = db.upsert_idea_link({
            "sourceType": "idea",
            "sourceId": sub_id,
            "targetType": "idea",
            "targetId": opp_id,
            "relation": "composes_idea",
            "note": f"Sub-idea '{sub_c.get('name') or sub_id}' composed into '{title}'",
            "strength": 4,
            "origin": "manual",
        })
        created_links.append(lk)

    for nt, ni in parsed_nodes:
        if nt == "entity":
            _wire_entity(ni)
        elif nt == "resource":
            _wire_resource(ni)
        elif nt == "equivalence_class":
            _wire_eq_class(ni)
        elif nt == "idea":
            _wire_sub_idea(ni)
        elif nt == "thought":
            th = th_by_id[ni]
            lk = db.upsert_idea_link({
                "sourceType": "thought",
                "sourceId": ni,
                "targetType": "idea",
                "targetId": opp_id,
                "relation": "inspired_by",
                "note": f"Derived from thought '{th.get('title') or ni}'",
                "strength": max(3, int(th.get("energyScore") or 4)),
                "origin": "manual",
            })
            created_links.append(lk)
            linked_ids = list(dict.fromkeys([*(th.get("linkedIdeaIds") or []), opp_id]))
            db.upsert_thought({**th, "linkedIdeaIds": linked_ids})
            for rk in th.get("linkedResourceKeys") or []:
                if ":" not in str(rk):
                    continue
                rt, ri = str(rk).split(":", 1)
                rt_c = rt.strip().lower()
                ri_c = ri.strip()
                if not ri_c or rt_c not in ("entity", "resource", "equivalence_class", "idea"):
                    continue
                if rt_c == "idea" and ri_c == opp_id:
                    continue
                inh_lk = db.upsert_idea_link({
                    "sourceType": rt_c,
                    "sourceId": ri_c,
                    "targetType": "idea",
                    "targetId": opp_id,
                    "relation": "reusable_for",
                    "note": f"Inherited from thought '{th.get('title') or ni}'",
                    "strength": 3,
                    "origin": "manual",
                })
                created_links.append(inh_lk)
                if rt_c == "entity":
                    _wire_entity(ri_c)
                elif rt_c == "resource":
                    _wire_resource(ri_c)

    if len(db.list_evidence(opp_id)) == 0:
        for cat, rw, claim in (
            ("demand", 5, "Target buyers experience acute recurring pain solved by this integrated circuit."),
            ("feasibility", 4, "All wired circuit stages and partners can execute within target cost and lead time."),
        ):
            upsert_evidence(
                {
                    "opportunityId": opp_id,
                    "opportunityIds": [opp_id],
                    "claim": claim,
                    "category": cat,
                    "confidence": "Unknown",
                    "riskWeight": rw,
                    "evidenceMode": "market" if cat == "demand" else "desk",
                    "stance": "neutral",
                },
                actor=actor,
                auto_detect_contradictions=False,
            )

    act = db.normalize_actor(actor, default="founder")
    db.record_agent_run(
        actor=act,
        action="derive_idea_from_nodes",
        dry_run=False,
        affected_count=1 + len(created_sas) + len(created_flows),
        summary=f"Derived idea '{title}' ({opp_id}) from {len(parsed_nodes)} node(s).",
        details={"ideaId": opp_id, "nodeKeys": [f"{nt}:{ni}" for nt, ni in parsed_nodes]},
    )

    circuit_res = get_idea_circuit(opp_id)
    ds = get_decision_state()
    opp_view = next((o for o in ds["opportunities"] if o["id"] == opp_id), opp_res["opportunity"])
    return {
        "ok": True,
        "idea": opp_view,
        "stageAssignments": created_sas,
        "circuitFlows": created_flows,
        "links": created_links,
        "evaluation": circuit_res["evaluation"],
    }


def get_canvas_layouts(view_key: str | None = None) -> dict[str, Any]:
    clean_vk = str(view_key or "").strip() or None
    layouts = db.get_canvas_layouts(view_key=clean_vk)
    return {
        "ok": True,
        "viewKey": clean_vk,
        "layouts": layouts,
    }


def save_canvas_layout(payload: dict[str, Any], actor: str = "founder") -> dict[str, Any]:
    if not isinstance(payload, dict):
        raise ValueError("Canvas layout payload must be a JSON object.")
    view_key = str(payload.get("viewKey") or payload.get("view_key") or "").strip()
    positions = payload.get("positions")
    reset = bool(payload.get("reset", False))
    res = db.save_canvas_layout(view_key, positions=positions, reset=reset)
    db.record_agent_run(
        actor=db.normalize_actor(actor, default="founder"),
        action="save_canvas_layout",
        dry_run=False,
        affected_count=int(res["count"]),
        summary=f"{'Reset' if reset else 'Saved'} canvas layout '{view_key}' ({res['count']} pinned node(s)).",
        details={"viewKey": view_key, "reset": reset, "count": res["count"]},
    )
    return res


# ---------------------------------------------------------------------------
# Phase 3 P1: Reverse-Circuit Opportunity Synthesizer & Materializer
# ---------------------------------------------------------------------------


def synthesize_reverse_circuits(
    limit: int = 10,
    include_bench_only: bool = False,
    min_score: float = 25.0,
    domain_filter: str = "",
    category_filter: str = "",
) -> dict[str, Any]:
    """
    Intersect unused capabilities, standalone/salvaged bench assets, internal sub-idea
    outputCapabilities, documented buyer needs, and finance/channel agencies into
    ranked, deduplicated Pre-Wired Opportunity Blueprints.
    """
    state = db.read_state_readonly()
    meta = meta_loader.load_meta_bundle()
    intel = build_resource_graph_intelligence(state=state, meta=meta)

    unit_res_by_id = {
        str(u["id"]): u
        for u in intel["units"]
        if u.get("unitType") == "resource" and u.get("id")
    }
    enriched_resources: list[dict[str, Any]] = []
    for res in state.get("resources") or []:
        if not isinstance(res, dict) or not res.get("id"):
            continue
        u = unit_res_by_id.get(str(res["id"]))
        if u is not None:
            enriched_resources.append({
                **res,
                "reuseTier": u["reuseTier"],
                "dependentCount": u["activeIdeaCount"],
            })
        else:
            enriched_resources.append(res)

    context = {
        "candidates": state.get("candidates") or [],
        "entities": state.get("entities") or [],
        "resources": enriched_resources,
        "stageAssignments": state.get("stageAssignments") or [],
        "circuitFlows": state.get("circuitFlows") or [],
        "meta": meta,
    }
    options = {
        "limit": limit,
        "includeBenchOnly": bool(include_bench_only),
        "minScore": float(min_score),
        "domainFilter": str(domain_filter or "").strip().lower(),
        "categoryFilter": str(category_filter or "").strip().lower(),
    }
    blueprints = meta_loader.synthesize_reverse_circuits_pure(context, options=options, meta=meta)

    # Summary KPIs across the live workspace pools
    cands = state.get("candidates") or []
    non_killed_ids = {
        str(c["id"])
        for c in cands
        if isinstance(c, dict) and c.get("id") and _norm_opp_status(c.get("oppStatus"), str(c.get("reviewStatus") or "inbox")) != "killed"
    }
    active_ent_ids: set[str] = set()
    active_cap_ids: set[str] = set()
    for sa in state.get("stageAssignments") or []:
        if not isinstance(sa, dict):
            continue
        iid = str(sa.get("ideaId") or "")
        st = str(sa.get("status") or "planned").lower()
        if iid in non_killed_ids and st not in ("salvaged", "replaced"):
            if str(sa.get("assigneeType") or "").lower() == "entity" and sa.get("assigneeId"):
                active_ent_ids.add(str(sa["assigneeId"]))
            if sa.get("capabilityId"):
                active_cap_ids.add(str(sa["capabilityId"]))
    for iid in non_killed_ids:
        cand = next((c for c in cands if c.get("id") == iid), None)
        if cand:
            for lk in cand.get("linkedEntities") or []:
                if isinstance(lk, dict) and lk.get("entityId"):
                    active_ent_ids.add(str(lk["entityId"]))

    total_bench_assets = sum(
        1 for u in intel["units"]
        if u["unitType"] == "resource" and (
            u["reuseTier"] == "bench"
            or u.get("isStandalone")
            or any(str(t).lower().startswith("salvaged_from:") for t in (u.get("tags") or []))
        )
    )
    total_unused_caps = 0
    total_buyer_needs = 0
    demand_roles = set(((meta.get("ecosystemRules") or {}).get("roleGroups") or {}).get("demand") or ["Buyer", "Customer", "Client", "Integrator"])
    for ent in state.get("entities") or []:
        if not isinstance(ent, dict):
            continue
        eid = str(ent.get("id") or "")
        etags = [str(t).lower() for t in (ent.get("tags") or [])]
        for cap in ent.get("capabilities") or []:
            cid = str(cap.get("id") or "")
            ctags = [*etags, *(str(t).lower() for t in (cap.get("tags") or []))]
            is_salv = any(t.startswith("salvaged_from:") for t in ctags)
            if (cid not in active_cap_ids and eid not in active_ent_ids) or is_salv:
                total_unused_caps += 1
        needs = ent.get("needs") or []
        if needs:
            total_buyer_needs += len(needs)
        elif str(ent.get("role") or "") in demand_roles and str(ent.get("productOrReq") or ent.get("painQuote") or "").strip():
            total_buyer_needs += 1

    total_sub_ideas = sum(
        1 for c in cands
        if isinstance(c, dict) and str(c.get("id") or "") in non_killed_ids and str(c.get("outputCapability") or "").strip()
    )
    top_pre_wired = max((float(bp.get("preWiredPct") or 0.0) for bp in blueprints), default=0.0)

    return {
        "ok": True,
        "count": len(blueprints),
        "blueprints": blueprints,
        "summary": {
            "totalBenchAssets": total_bench_assets,
            "totalUnusedCapabilities": total_unused_caps,
            "totalSubIdeas": total_sub_ideas,
            "totalBuyerNeeds": total_buyer_needs,
            "topPreWiredPct": round(top_pre_wired, 1),
        },
    }


def materialize_reverse_circuit(payload: dict[str, Any], actor: str = "founder") -> dict[str, Any]:
    """Materialize a Reverse-Circuit Blueprint into a live OpportunityNode + wired flows + optional hop-closing research job."""
    if not isinstance(payload, dict):
        raise ValueError("Materialize payload must be a JSON object.")

    act = db.normalize_actor(actor, default="founder")
    blueprint = payload.get("blueprint") if isinstance(payload.get("blueprint"), dict) else None
    if blueprint is None:
        bp_id = str(payload.get("blueprintId") or payload.get("blueprint_id") or "").strip()
        if not bp_id:
            raise KeyError("Reverse-circuit blueprintId is required.")
        synth = synthesize_reverse_circuits(limit=50, min_score=0.0)
        blueprint = next((bp for bp in synth["blueprints"] if bp["blueprintId"] == bp_id), None)
        if blueprint is None:
            raise KeyError(f"Reverse-circuit blueprint '{bp_id}' not found.")

    bp_id = str(blueprint.get("blueprintId") or f"bp-{uuid.uuid4().hex[:8]}").strip()

    node_keys: list[str] = []
    seen_nk: set[str] = set()
    for raw_k in blueprint.get("nodeKeys") or []:
        s = str(raw_k or "").strip()
        if ":" in s and s not in seen_nk:
            seen_nk.add(s)
            node_keys.append(s)
    for grp_k in (
        "matchedProviderUnits",
        "matchedBenchAssets",
        "matchedSubIdeas",
        "matchedChannelUnits",
        "matchedBuyerUnits",
    ):
        for item in blueprint.get(grp_k) or []:
            if not isinstance(item, dict):
                continue
            ut = str(item.get("unitType") or "").strip().lower()
            ui = str(item.get("unitId") or "").strip()
            if ut and ui:
                nk = f"{ut}:{ui}"
                if nk not in seen_nk:
                    seen_nk.add(nk)
                    node_keys.append(nk)

    if not node_keys:
        raise ValueError("Blueprint contains no valid nodeKeys to materialize.")

    buyers = blueprint.get("matchedBuyerUnits") or []
    default_buyer = str(buyers[0].get("name") or "") if buyers and isinstance(buyers[0], dict) else ""
    title = str(payload.get("title") or blueprint.get("proposedTitle") or "Reverse-Synthesized Circuit").strip()
    target_buyer = str(payload.get("targetBuyer") or payload.get("target_buyer") or default_buyer).strip()
    problem_statement = str(
        payload.get("problemStatement")
        or payload.get("problem_statement")
        or blueprint.get("rationale")
        or ""
    ).strip()
    status = str(payload.get("status") or "exploring").strip().lower()

    derive_payload: dict[str, Any] = {
        "nodeKeys": node_keys,
        "title": title,
        "status": status,
    }
    if target_buyer:
        derive_payload["targetBuyer"] = target_buyer
    if problem_statement:
        derive_payload["problemStatement"] = problem_statement

    derived = derive_idea_from_nodes(derive_payload, actor=act)
    new_idea_id = str(derived["idea"]["id"])

    # Apply blueprint proposedFlows cleanly without double-counting generic flows from derive_idea_from_nodes
    proposed_flows = [pf for pf in (blueprint.get("proposedFlows") or []) if isinstance(pf, dict)]
    if proposed_flows:
        existing_flows = list(derived.get("circuitFlows") or [])
        for pf in proposed_flows:
            ft = str(pf.get("flowType") or "material").strip().lower()
            if ft not in db.VALID_FLOW_TYPES:
                continue
            st = db._norm_idea_stage(pf.get("stage"), default="build")
            if st not in db.VALID_IDEA_STAGES:
                continue
            fnt = str(pf.get("fromNodeType") or "").strip().lower()
            fni = str(pf.get("fromNodeId") or "").strip()
            tnt = str(pf.get("toNodeType") or "").strip().lower()
            tni = str(pf.get("toNodeId") or "").strip()
            if fni == "__self__":
                fnt, fni = "idea", new_idea_id
            if tni == "__self__":
                tnt, tni = "idea", new_idea_id
            if not (fnt and fni and tnt and tni) or (fnt == tnt and fni == tni):
                continue

            other_key = (fnt, fni) if (tnt == "idea" and tni == new_idea_id) else ((tnt, tni) if (fnt == "idea" and fni == new_idea_id) else None)
            if other_key is not None:
                remaining_flows: list[dict[str, Any]] = []
                for ef in existing_flows:
                    ef_other = (
                        (str(ef["fromNodeType"]), str(ef["fromNodeId"]))
                        if (ef["toNodeType"] == "idea" and ef["toNodeId"] == new_idea_id)
                        else ((str(ef["toNodeType"]), str(ef["toNodeId"])) if (ef["fromNodeType"] == "idea" and ef["fromNodeId"] == new_idea_id) else None)
                    )
                    if ef_other == other_key:
                        db.delete_circuit_flow(str(ef["id"]))
                    else:
                        remaining_flows.append(ef)
                existing_flows = remaining_flows

            db.upsert_circuit_flow({
                "ideaId": new_idea_id,
                "fromNodeType": fnt,
                "fromNodeId": fni,
                "toNodeType": tnt,
                "toNodeId": tni,
                "flowType": ft,
                "stage": st,
                "label": str(pf.get("label") or "")[:80],
                "unitValueUsd": max(0.0, float(pf.get("unitValueUsd") or 0.0)),
                "latencyDays": max(0.0, float(pf.get("latencyDays") or 0.0)),
                "paymentTermsDays": int(pf.get("paymentTermsDays") or 0),
                "upfrontDepositPct": float(pf.get("upfrontDepositPct") or 0.0),
                "billingCadence": str(pf.get("billingCadence") or "one_time"),
            })

    # Update starter econ (sellPrice, landedBom, capex) without double-counting explicit flows/sub-ideas
    state_mid = db.read_state_readonly()
    cand_mid = next((c for c in (state_mid.get("candidates") or []) if c.get("id") == new_idea_id), None)
    if cand_mid is not None:
        ctx_mid = _build_circuit_context(state=state_mid)
        ev_mid = meta_loader.evaluate_idea_circuit(cand_mid, ctx_mid)
        cur_econ = dict(cand_mid.get("econ") or {})
        proj = blueprint.get("projectedEconomics") if isinstance(blueprint.get("projectedEconomics"), dict) else {}
        est_price = float(proj.get("estimatedUnitPrice") or 0.0)
        est_unit_cost = float(proj.get("estimatedUnitCost") or 0.0)
        est_capex = float(blueprint.get("estimatedCapexUsd") or 0.0)

        extra_bom = max(0.0, float(ev_mid.get("circuitDirectBom") or 0.0) - float(cur_econ.get("landedBom") or 0.0))
        extra_capex = max(0.0, float(ev_mid.get("circuitCapex") or 0.0) - float(cur_econ.get("capex") or 0.0))

        starter_econ = {
            **cur_econ,
            "sellPrice": round(max(1.0, est_price), 2) if est_price > 0.0 else float(cur_econ.get("sellPrice") or 500.0),
            "landedBom": max(0.0, round(est_unit_cost - extra_bom, 2)),
            "capex": max(0.0, round(est_capex - extra_capex, 2)),
        }
        db.upsert_idea({**cand_mid, "econ": starter_econ}, prepend=False)
        existing_tags = [str(t).strip() for t in (cand_mid.get("tags") or []) if str(t).strip()]
        db.update_record_tags(None, "ideas", new_idea_id, sorted(set(existing_tags) | {"reverse_circuit"}))

    sync_circuit_economics(new_idea_id, actor=act)

    research_job = None
    wants_research = bool(payload.get("enqueueMissingHopsResearch") or payload.get("askGeminiToCloseHops"))
    missing_hops = blueprint.get("missingHops") or []
    if wants_research and missing_hops:
        import research_queue

        hop_desc = "; ".join(
            f"{mh.get('code')}: {mh.get('message')}" if isinstance(mh, dict) else str(mh)
            for mh in missing_hops
        )
        custom_brief = (
            f"Close missing circuit hops for reverse-synthesized idea '{title}' ({new_idea_id}): {hop_desc}. "
            f"Blueprint rationale: {blueprint.get('rationale') or ''}"
        ).strip()
        jq = research_queue.enqueue_job(
            job_type="custom",
            opportunity_id=new_idea_id,
            custom_brief=custom_brief,
            focus_node_key=f"idea:{new_idea_id}",
            focus_subgraph_keys=list(node_keys),
            source="manual",
            actor=act,
        )
        research_job = jq.get("job")

    db.record_agent_run(
        actor=act,
        action="reverse_circuit_materialize",
        dry_run=False,
        affected_count=1,
        summary=f"Materialized reverse-circuit blueprint '{bp_id}' into '{title}' ({new_idea_id}).",
        details={
            "ideaId": new_idea_id,
            "blueprintId": bp_id,
            "preWiredPct": blueprint.get("preWiredPct"),
            "researchJobId": research_job.get("id") if isinstance(research_job, dict) else None,
        },
        export_snap=True,
    )

    circuit_final = get_idea_circuit(new_idea_id)
    ds_final = get_decision_state()
    opp_final = next((o for o in ds_final["opportunities"] if o["id"] == new_idea_id), derived["idea"])
    return {
        "ok": True,
        "ideaId": new_idea_id,
        "blueprintId": bp_id,
        "opportunity": opp_final,
        "circuit": circuit_final,
        "researchJob": research_job,
    }


# ---------------------------------------------------------------------------
# Phase 4: Chaos Simulator, Portfolio Sequencer, Calibration & Blueprints
# ---------------------------------------------------------------------------


def simulate_node_shock(payload: dict[str, Any]) -> dict[str, Any]:
    """Read-only simulation of node shock & Swap Pool failover blast radius across the portfolio."""
    if not isinstance(payload, dict):
        raise ValueError("Shock simulation payload must be a JSON object.")
    node_type = str(payload.get("nodeType") or payload.get("node_type") or "").strip().lower()
    if node_type not in ("entity", "resource", "idea"):
        raise ValueError(f"Invalid nodeType '{node_type}' (expected entity | resource | idea).")
    node_id = str(payload.get("nodeId") or payload.get("node_id") or "").strip()
    if not node_id:
        raise ValueError("nodeId is required for shock simulation.")
    shock_type = str(payload.get("shockType") or payload.get("shock_type") or "offline").strip().lower()
    if shock_type not in ("offline", "cost_spike", "latency_shock"):
        raise ValueError(f"Invalid shockType '{shock_type}' (expected offline | cost_spike | latency_shock).")

    raw_mag = payload.get("magnitude", 0.0)
    if raw_mag is None or raw_mag == "":
        mag_val = 0.0
    elif isinstance(raw_mag, bool):
        raise ValueError("magnitude must be a finite number, not bool.")
    else:
        try:
            mag_val = float(raw_mag)
        except (TypeError, ValueError) as exc:
            raise ValueError("magnitude must be a finite number.") from exc
        if not math.isfinite(mag_val):
            raise ValueError("magnitude must be a finite number.")

    raw_af = payload.get("autoFailover") if "autoFailover" in payload else payload.get("auto_failover", True)
    auto_failover = bool(raw_af)

    ctx = _build_circuit_context()
    if node_type == "entity":
        if not any(str(e.get("id") or "") == node_id for e in ctx["entities"]):
            raise KeyError(f"Entity '{node_id}' not found.")
    elif node_type == "resource":
        if not any(str(r.get("id") or "") == node_id for r in ctx["resources"]):
            raise KeyError(f"Resource '{node_id}' not found.")
    elif node_type == "idea":
        if not any(str(c.get("id") or "") == node_id for c in ctx["candidates"]):
            raise KeyError(f"Idea '{node_id}' not found.")

    return meta_loader.simulate_node_shock(
        node_type,
        node_id,
        shock_type=shock_type,
        magnitude=mag_val,
        auto_failover=auto_failover,
        context=ctx,
    )


def apply_shock_failover(payload: dict[str, Any], actor: str = "founder") -> dict[str, Any]:
    """Atomically execute recommended Equivalence Swap Pool failovers from a node shock simulation."""
    if not isinstance(payload, dict):
        raise ValueError("Failover payload must be a JSON object.")
    sim = simulate_node_shock({**payload, "autoFailover": True})
    plan = list(sim.get("failoverPlan") or [])

    raw_filter = payload.get("assignmentIds") if "assignmentIds" in payload else payload.get("assignment_ids")
    if isinstance(raw_filter, list):
        allowed_ids = {str(x).strip() for x in raw_filter if str(x).strip()}
        plan = [item for item in plan if str(item.get("assignmentId") or "") in allowed_ids]

    if not plan:
        return {
            "ok": True,
            "swappedCount": 0,
            "swaps": [],
            "swappedIds": [],
            "affectedIdeaIds": [],
            "simulation": sim,
        }

    target = sim.get("target") or {}
    node_type = str(target.get("nodeType") or "")
    node_id = str(target.get("nodeId") or "")
    swaps = [
        {
            "assignmentId": str(item["assignmentId"]),
            "newAssigneeId": str(item["newAssigneeId"]),
            "newAssigneeType": str(item.get("newAssigneeType") or "entity"),
        }
        for item in plan
        if item.get("assignmentId") and item.get("newAssigneeId")
    ]
    batch_res = db.swap_stage_assignments_batch(swaps, note=f"Chaos failover from {node_type}:{node_id}")
    act = db.normalize_actor(actor, default="founder")
    db.record_agent_run(
        actor=act,
        action="shock_apply_failover",
        dry_run=False,
        affected_count=int(batch_res["swappedCount"]),
        summary=f"Applied {batch_res['swappedCount']} Swap Pool failover(s) from {node_type}:{node_id}.",
        details={
            "target": target,
            "swappedIds": batch_res["swappedIds"],
            "affectedIdeaIds": batch_res["affectedIdeaIds"],
        },
    )
    return {
        "ok": True,
        "swappedCount": batch_res["swappedCount"],
        "swaps": batch_res["swaps"],
        "swappedIds": batch_res["swappedIds"],
        "affectedIdeaIds": batch_res["affectedIdeaIds"],
        "assignments": batch_res["assignments"],
        "simulation": sim,
    }


def plan_portfolio_sequence(options: dict[str, Any] | None = None) -> dict[str, Any]:
    """Read-only deterministic multi-idea capital & founder-bandwidth portfolio sequencer."""
    if options is not None and not isinstance(options, dict):
        raise ValueError("Sequence plan options must be a JSON object.")
    ctx = _build_circuit_context()
    return meta_loader.compute_portfolio_sequence_plan(
        ctx,
        options=options,
        meta=ctx["meta"],
    )


def record_stage_actuals(
    assignment_id: str,
    payload: dict[str, Any],
    actor: str = "founder",
) -> dict[str, Any]:
    """Record empirical unit cost, lead time, and source note on a stage assignment and recompute variance."""
    if not isinstance(payload, dict):
        raise ValueError("Actuals payload must be a JSON object.")
    actual_unit_cost = payload["actualUnitCost"] if "actualUnitCost" in payload else payload.get("actual_unit_cost")
    actual_lead_days = payload["actualLeadDays"] if "actualLeadDays" in payload else payload.get("actual_lead_days")
    actual_source_note = payload["actualSourceNote"] if "actualSourceNote" in payload else payload.get("actual_source_note")
    actual_verified_at = payload["actualVerifiedAt"] if "actualVerifiedAt" in payload else payload.get("actual_verified_at")

    updated = db.record_stage_actuals(
        assignment_id,
        actual_unit_cost=actual_unit_cost,
        actual_lead_days=actual_lead_days,
        actual_source_note=actual_source_note,
        actual_verified_at=actual_verified_at,
    )
    norm_actor = db.normalize_actor(actor, default="founder")
    db.record_agent_run(
        actor=norm_actor,
        action="record_stage_actuals",
        dry_run=False,
        affected_count=1,
        summary=(
            f"Logged stage actuals on '{updated['id']}' for {updated['ideaId']} "
            f"(cost={updated['actualUnitCost']}, lead={updated['actualLeadDays']}d)."
        ),
        details={
            "assignmentId": updated["id"],
            "ideaId": updated["ideaId"],
            "actualUnitCost": updated["actualUnitCost"],
            "actualLeadDays": updated["actualLeadDays"],
            "actualSourceNote": updated["actualSourceNote"],
        },
    )
    variance = compute_circuit_variance(updated["ideaId"])
    return {
        "ok": True,
        "assignment": updated,
        "variance": variance,
    }


def compute_circuit_variance(idea_id: str) -> dict[str, Any]:
    """Reconcile stage assignment actuals, ledger spend, and belief signals against modeled circuit estimates."""
    iid = str(idea_id or "").strip()
    if not iid:
        raise ValueError("idea_id is required.")
    state = db.read_state_readonly()
    cands = state.get("candidates") or []
    cand = next((c for c in cands if isinstance(c, dict) and str(c.get("id") or "") == iid), None)
    if cand is None:
        raise KeyError(f"Idea '{iid}' not found.")

    entities_by_id = {str(e["id"]): e for e in (state.get("entities") or []) if isinstance(e, dict) and e.get("id")}
    resources_by_id = {str(r["id"]): r for r in (state.get("resources") or []) if isinstance(r, dict) and r.get("id")}
    eq_by_id = {str(ec["id"]): ec for ec in (state.get("equivalenceClasses") or []) if isinstance(ec, dict) and ec.get("id")}
    ideas_by_id = {str(c["id"]): c for c in cands if isinstance(c, dict) and c.get("id")}

    sas = [
        sa for sa in (state.get("stageAssignments") or [])
        if isinstance(sa, dict) and str(sa.get("ideaId") or "") == iid
    ]
    sas.sort(key=lambda s: (int(s.get("sequenceStep") or 1), str(s.get("stage") or ""), str(s.get("id") or "")))

    hops: list[dict[str, Any]] = []
    for sa in sas:
        atype = str(sa.get("assigneeType") or "entity").strip().lower()
        aid = str(sa.get("assigneeId") or "").strip()
        if atype == "entity":
            assignee_name = str((entities_by_id.get(aid) or {}).get("name") or aid)
        elif atype == "resource":
            assignee_name = str((resources_by_id.get(aid) or {}).get("name") or aid)
        elif atype == "equivalence_class":
            assignee_name = str((eq_by_id.get(aid) or {}).get("name") or aid)
        elif atype == "idea":
            assignee_name = str((ideas_by_id.get(aid) or {}).get("name") or aid)
        else:
            assignee_name = aid

        modeled_cost = max(0.0, float(sa.get("costEstimate") or 0.0))
        ent = entities_by_id.get(aid) if atype == "entity" else None
        modeled_lead = max(0.0, float(ent.get("leadTimeDays") or 0.0)) if ent is not None else 0.0

        raw_ac = sa.get("actualUnitCost")
        raw_al = sa.get("actualLeadDays")
        has_actual_cost = raw_ac is not None
        has_actual_lead = raw_al is not None
        actual_cost = float(raw_ac) if has_actual_cost else None
        actual_lead = float(raw_al) if has_actual_lead else None
        effective_cost = actual_cost if actual_cost is not None else modeled_cost

        if actual_cost is not None:
            cost_var_usd = meta_loader._clean_num(round(actual_cost - modeled_cost, 2))
            if modeled_cost > 0.0:
                cost_var_pct = meta_loader._clean_num(round(((actual_cost - modeled_cost) / modeled_cost) * 100.0, 1))
            else:
                cost_var_pct = meta_loader._clean_num(100.0 if actual_cost > 0.0 else 0.0)
        else:
            cost_var_usd = 0
            cost_var_pct = 0

        if actual_lead is not None:
            lead_var_days = meta_loader._clean_num(round(actual_lead - modeled_lead, 1))
        else:
            lead_var_days = 0

        if not has_actual_cost and not has_actual_lead:
            cal_status = "uncalibrated"
        elif (has_actual_cost and float(cost_var_pct) > 10.0) or (has_actual_lead and float(lead_var_days) > 3.0):
            cal_status = "cost_overrun"
        elif (has_actual_cost and float(cost_var_pct) < -5.0) or (has_actual_lead and float(lead_var_days) < -2.0):
            cal_status = "faster_cheaper"
        else:
            cal_status = "verified_on_track"

        hops.append({
            "assignmentId": str(sa.get("id") or ""),
            "stage": str(sa.get("stage") or "build"),
            "sequenceStep": int(sa.get("sequenceStep") or 1),
            "assigneeType": atype,
            "assigneeId": aid,
            "assigneeName": assignee_name,
            "roleInStage": str(sa.get("roleInStage") or ""),
            "modeledCostUsd": meta_loader._clean_num(round(modeled_cost, 2)),
            "modeledLeadDays": meta_loader._clean_num(round(modeled_lead, 1)),
            "actualUnitCost": meta_loader._clean_num(round(actual_cost, 2)) if actual_cost is not None else None,
            "actualLeadDays": meta_loader._clean_num(round(actual_lead, 1)) if actual_lead is not None else None,
            "actualSourceNote": str(sa.get("actualSourceNote") or ""),
            "actualVerifiedAt": str(sa.get("actualVerifiedAt") or ""),
            "hasActualCost": has_actual_cost,
            "hasActualLead": has_actual_lead,
            "effectiveCostUsd": meta_loader._clean_num(round(effective_cost, 2)),
            "costVarianceUsd": cost_var_usd,
            "costVariancePct": cost_var_pct,
            "leadTimeVarianceDays": lead_var_days,
            "calibrationStatus": cal_status,
        })

    # Ledger reconciliation (strict ideaId, exact id token, or full idea name >= 6 chars)
    idea_name_clean = str(cand.get("name") or "").strip().lower()
    iid_low = iid.lower()
    linked_outflow = 0.0
    linked_inflow = 0.0
    linked_ledger_count = 0
    for tx in state.get("ledger") or []:
        if not isinstance(tx, dict):
            continue
        tx_iid = str(tx.get("ideaId") or "").strip()
        hay = f"{tx.get('item') or ''} {tx.get('notes') or ''}".lower()
        matched = (
            (tx_iid == iid)
            or (iid_low in hay)
            or (len(idea_name_clean) >= 6 and idea_name_clean in hay)
        )
        if matched:
            linked_ledger_count += 1
            linked_outflow += max(0.0, float(tx.get("outflow") or 0.0))
            linked_inflow += max(0.0, float(tx.get("inflow") or 0.0))

    # Belief updates reconciliation (vendor_rfq / buyer_call)
    matched_beliefs = [
        {
            "id": str(b.get("id") or ""),
            "date": str(b.get("date") or ""),
            "sourceType": str(b.get("sourceType") or ""),
            "rawObservation": str(b.get("rawObservation") or ""),
            "challengedAssumption": str(b.get("challengedAssumption") or ""),
            "ruleChangeProposed": str(b.get("ruleChangeProposed") or ""),
            "linkedIdeaId": str(b.get("linkedIdeaId") or ""),
        }
        for b in (state.get("beliefUpdates") or [])
        if isinstance(b, dict)
        and str(b.get("linkedIdeaId") or "").strip() == iid
        and str(b.get("sourceType") or "").strip().lower() in ("vendor_rfq", "buyer_call")
    ]

    total_modeled = meta_loader._clean_num(round(sum(float(h["modeledCostUsd"]) for h in hops), 2))
    total_actual_or_est = meta_loader._clean_num(round(sum(float(h["effectiveCostUsd"]) for h in hops), 2))
    calibrated_modeled_cost = sum(float(h["modeledCostUsd"]) for h in hops if h["hasActualCost"])
    calibrated_hop_count = sum(1 for h in hops if h["hasActualCost"] or h["hasActualLead"])

    if float(total_modeled) > 0.0:
        calibration_pct = meta_loader._clean_num(round((calibrated_modeled_cost / float(total_modeled)) * 100.0, 1))
    elif len(hops) > 0:
        calibration_pct = meta_loader._clean_num(round((calibrated_hop_count / len(hops)) * 100.0, 1))
    else:
        calibration_pct = 0

    if float(total_modeled) > 0.0:
        net_cost_drift_pct = meta_loader._clean_num(
            round(((float(total_actual_or_est) - float(total_modeled)) / float(total_modeled)) * 100.0, 1)
        )
    elif float(total_actual_or_est) > 0.0:
        net_cost_drift_pct = 100
    else:
        net_cost_drift_pct = 0

    net_lead_drift_days = meta_loader._clean_num(round(sum(float(h["leadTimeVarianceDays"]) for h in hops), 1))

    return {
        "ok": True,
        "ideaId": iid,
        "calibrationPct": calibration_pct,
        "totalModeledCostUsd": total_modeled,
        "totalActualOrEstCostUsd": total_actual_or_est,
        "netCostDriftPct": net_cost_drift_pct,
        "netLeadTimeDriftDays": net_lead_drift_days,
        "linkedLedgerOutflowUsd": meta_loader._clean_num(round(linked_outflow, 2)),
        "linkedLedgerInflowUsd": meta_loader._clean_num(round(linked_inflow, 2)),
        "linkedLedgerCount": linked_ledger_count,
        "linkedBeliefSignals": matched_beliefs[:20],
        "linkedBeliefSignalCount": len(matched_beliefs),
        "hops": hops,
    }


def _load_circuit_templates_data() -> dict[str, Any]:
    meta = meta_loader.load_meta_bundle()
    ct = meta.get("circuitTemplates")
    if isinstance(ct, dict) and isinstance(ct.get("templates"), list) and ct["templates"]:
        return ct
    tpl_path = meta_loader.META_DIR / "circuit_templates.json"
    if tpl_path.is_file():
        loaded = json.loads(tpl_path.read_text(encoding="utf-8"))
        if isinstance(loaded, dict):
            return loaded
    return {"version": "1.0.0", "templates": []}


def list_circuit_templates() -> dict[str, Any]:
    """Return declarative USD starter circuit blueprint templates from meta/circuit_templates.json."""
    data = _load_circuit_templates_data()
    templates = [copy.deepcopy(t) for t in (data.get("templates") or []) if isinstance(t, dict)]
    return {
        "ok": True,
        "version": str(data.get("version") or "1.0.0"),
        "templates": templates,
        "count": len(templates),
    }


def instantiate_circuit_template(
    template_id: str,
    custom_title: str = "",
    overrides: dict[str, Any] | None = None,
    actor: str = "founder",
) -> dict[str, Any]:
    """Instantiate a declarative circuit template into an atomic Idea + Stage Assignments + Flows + Swap Pools."""
    tid = str(template_id or "").strip()
    if not tid:
        raise KeyError("templateId is required.")
    if overrides is not None and not isinstance(overrides, dict):
        raise ValueError("overrides must be a JSON object.")
    ovr = dict(overrides or {})

    tpl_data = _load_circuit_templates_data()
    tpl = next((t for t in (tpl_data.get("templates") or []) if isinstance(t, dict) and str(t.get("id") or "") == tid), None)
    if tpl is None:
        raise KeyError(f"Circuit template '{tid}' not found.")

    state_now = db.read_state_readonly()
    meta = meta_loader.load_meta_bundle()
    existing_idea_ids = {str(c.get("id") or "") for c in (state_now.get("candidates") or []) if isinstance(c, dict)}
    ent_by_id = {str(e.get("id") or ""): e for e in (state_now.get("entities") or []) if isinstance(e, dict) and e.get("id")}
    res_by_id = {str(r.get("id") or ""): r for r in (state_now.get("resources") or []) if isinstance(r, dict) and r.get("id")}
    valid_tracks = set((meta.get("taxonomy") or {}).get("tracks") or [])

    slug = re.sub(r"[^a-z0-9]+", "-", tid.lower()).strip("-")[:24] or "circuit"
    opp_id = f"opp-tpl-{slug}-{uuid.uuid4().hex[:6]}"
    while opp_id in existing_idea_ids:
        opp_id = f"opp-tpl-{slug}-{uuid.uuid4().hex[:6]}"

    raw_defaults = tpl.get("defaults")
    defaults: dict[str, Any] = raw_defaults if isinstance(raw_defaults, dict) else {}
    title = str(custom_title or ovr.get("title") or ovr.get("name") or tpl.get("title") or tid).strip()
    raw_track = str(ovr.get("track") or tpl.get("track") or "SaaS & Workflow").strip()
    track = raw_track if (not valid_tracks or raw_track in valid_tracks) else str(tpl.get("track") or "SaaS & Workflow")
    buyer = str(ovr.get("buyer") or ovr.get("targetBuyer") or ovr.get("target_buyer") or defaults.get("buyer") or _default_buyer_for_track(track)).strip()
    what_it_is = str(ovr.get("whatItIs") or ovr.get("problemStatement") or ovr.get("problem_statement") or defaults.get("whatItIs") or tpl.get("description") or "").strip()

    raw_ovr_econ = ovr.get("econ")
    ovr_econ: dict[str, Any] = raw_ovr_econ if isinstance(raw_ovr_econ, dict) else {}

    def _pick_num(keys: tuple[str, ...], fallback: float) -> float:
        for k in keys:
            v = ovr_econ.get(k)
            if v is not None:
                return float(v)
        for k in keys:
            v = ovr.get(k)
            if v is not None:
                return float(v)
        for k in keys:
            v = defaults.get(k)
            if v is not None:
                return float(v)
        return float(fallback)

    sell_price = max(1.0, _pick_num(("sellPrice",), 500.0))
    target_bom = max(0.0, _pick_num(("landedBom",), 50.0))
    target_capex = max(0.0, _pick_num(("capex",), 1200.0))
    target_units = max(1.0, _pick_num(("targetMonthlyUnits",), 10.0))
    init_inv = max(0.0, _pick_num(("initialInventory",), 0.0))
    req_hours = max(0.0, _pick_num(("requiredWeeklyHours", "required_weekly_hours"), 12.0))
    payback_days = max(1, round(_pick_num(("paybackDays", "payback_days"), 30.0)))

    raw_ent_map = ovr.get("entityMap")
    ent_map: dict[str, Any] = raw_ent_map if isinstance(raw_ent_map, dict) else {}
    raw_res_map = ovr.get("resourceMap")
    res_map: dict[str, Any] = raw_res_map if isinstance(raw_res_map, dict) else {}
    raw_slot_map = ovr.get("slotMappings") if isinstance(ovr.get("slotMappings"), dict) else {}
    slot_map: dict[str, Any] = dict(raw_slot_map) if isinstance(raw_slot_map, dict) else {}
    skip_placeholder_pools = bool(ovr.get("skipPlaceholderPools"))
    mapped_stage_keys: set[str] = set()
    direct_pool_keys_used: set[str] = set()

    created_entities: list[dict[str, Any]] = []
    created_resources: list[dict[str, Any]] = []
    created_eqs: list[dict[str, Any]] = []
    stage_node_by_key: dict[str, tuple[str, str]] = {}

    # Pre-assign equivalence pool IDs
    pool_id_by_key: dict[str, str] = {}
    for pool in tpl.get("equivalencePools") or []:
        if not isinstance(pool, dict) or not pool.get("key"):
            continue
        pkey = str(pool["key"]).strip()
        pkey_slug = re.sub(r"[^a-z0-9-]+", "-", pkey.lower()).strip("-") or "pool"
        pool_id_by_key[pkey] = f"eq-{opp_id}-{pkey_slug}"

    # Instantiate stage nodes (mapped existing unit, custom-named unit, or template placeholder)
    for st in tpl.get("stages") or []:
        if not isinstance(st, dict) or not st.get("key"):
            continue
        skey = str(st["key"]).strip()
        skey_slug = re.sub(r"[^a-z0-9-]+", "-", skey.lower()).strip("-") or "stage"
        akind = str(st.get("assigneeKind") or "entity").strip().lower()
        cost_est = max(0.0, float(st.get("costEstimate") or 0.0))
        lead_days = max(0.0, float(st.get("leadTimeDays") or 7.0))
        role_or_cat = str(st.get("roleOrCategory") or "").strip()
        rdom = str(st.get("resourceDomain") or "").strip().lower()
        pname = str(st.get("placeholderName") or f"{title} {skey}").strip()

        raw_slot_cfg = slot_map.get(skey)
        slot_cfg: dict[str, Any] = raw_slot_cfg if isinstance(raw_slot_cfg, dict) else {}
        mapped_existing_type = str(slot_cfg.get("existingType") or "").strip().lower()
        mapped_existing_id = str(slot_cfg.get("existingId") or "").strip()
        custom_create_name = str(slot_cfg.get("createName") or "").strip()
        if slot_cfg.get("unitCost") is not None:
            try:
                cost_est = max(0.0, float(slot_cfg["unitCost"]))
            except (TypeError, ValueError):
                pass

        if mapped_existing_type in ("entity", "resource", "idea", "equivalence_class") and mapped_existing_id:
            if mapped_existing_type == "entity" and mapped_existing_id not in ent_by_id:
                raise KeyError(f"slotMappings['{skey}'] entity '{mapped_existing_id}' not found.")
            if mapped_existing_type == "resource" and mapped_existing_id not in res_by_id:
                raise KeyError(f"slotMappings['{skey}'] resource '{mapped_existing_id}' not found.")
            if mapped_existing_type == "idea" and mapped_existing_id not in existing_idea_ids:
                raise KeyError(f"slotMappings['{skey}'] idea '{mapped_existing_id}' not found.")
            stage_node_by_key[skey] = (mapped_existing_type, mapped_existing_id)
            mapped_stage_keys.add(skey)
            continue

        if akind == "entity":
            mapped_eid = str(ent_map.get(skey) or "").strip()
            if mapped_eid:
                if mapped_eid not in ent_by_id:
                    raise KeyError(f"entityMap['{skey}'] entity '{mapped_eid}' not found.")
                stage_node_by_key[skey] = ("entity", mapped_eid)
                mapped_stage_keys.add(skey)
            else:
                eid = f"ent-tpl-{opp_id}-{skey_slug}" if not custom_create_name else f"ent-{re.sub(r'[^a-z0-9]+', '-', custom_create_name.lower()).strip('-')[:28] or skey_slug}-{uuid.uuid4().hex[:5]}"
                created_entities.append({
                    "id": eid,
                    "name": custom_create_name or pname,
                    "role": role_or_cat or "Supplier",
                    "location": "Remote / Global",
                    "productOrReq": str(st.get("roleInStage") or custom_create_name or pname),
                    "minUnitPrice": cost_est,
                    "leadTimeDays": lead_days,
                    "status": "Active",
                    "tags": ([f"template:{tid}"] if custom_create_name else ["template_placeholder", f"template:{tid}"]),
                })
                stage_node_by_key[skey] = ("entity", eid)
                if custom_create_name:
                    mapped_stage_keys.add(skey)
        elif akind == "resource":
            mapped_rid = str(res_map.get(skey) or "").strip()
            if mapped_rid:
                if mapped_rid not in res_by_id:
                    raise KeyError(f"resourceMap['{skey}'] resource '{mapped_rid}' not found.")
                stage_node_by_key[skey] = ("resource", mapped_rid)
                mapped_stage_keys.add(skey)
            else:
                rid = f"res-tpl-{opp_id}-{skey_slug}" if not custom_create_name else f"res-{re.sub(r'[^a-z0-9]+', '-', custom_create_name.lower()).strip('-')[:28] or skey_slug}-{uuid.uuid4().hex[:5]}"
                cat = meta_loader.canonicalize_resource_category(role_or_cat or "component", default="component")
                dom = meta_loader.infer_resource_domain(cat, rdom)
                created_resources.append({
                    "id": rid,
                    "name": custom_create_name or pname,
                    "normalizedKey": f"{cat}::{opp_id}-{skey_slug}",
                    "category": cat,
                    "resourceDomain": dom,
                    "unitCost": cost_est,
                    "isStandalone": True,
                    "tags": ([f"template:{tid}"] if custom_create_name else ["template_placeholder", f"template:{tid}"]),
                    "notes": str(st.get("roleInStage") or ""),
                })
                stage_node_by_key[skey] = ("resource", rid)
                if custom_create_name:
                    mapped_stage_keys.add(skey)
        elif akind == "equivalence_class":
            pkey = str(st.get("equivalencePoolKey") or skey).strip()
            eq_id = pool_id_by_key.get(pkey) or f"eq-{opp_id}-{skey_slug}"
            pool_id_by_key.setdefault(pkey, eq_id)
            direct_pool_keys_used.add(pkey)
            stage_node_by_key[skey] = ("equivalence_class", eq_id)

    # Instantiate equivalence pools & members (skip placeholder pool creation when skipPlaceholderPools is set unless directly assigned to an unmapped pool stage)
    for pool in tpl.get("equivalencePools") or []:
        if not isinstance(pool, dict) or not pool.get("key"):
            continue
        pkey = str(pool["key"]).strip()
        if skip_placeholder_pools and pkey not in direct_pool_keys_used:
            pool_id_by_key.pop(pkey, None)
            continue
        pkey_slug = re.sub(r"[^a-z0-9-]+", "-", pkey.lower()).strip("-") or "pool"
        eq_id = pool_id_by_key[pkey]
        dk = str(pool.get("domainKind") or "provider").strip().lower()
        members_out: list[dict[str, Any]] = []
        for idx_m, mem in enumerate(pool.get("members") or []):
            if not isinstance(mem, dict):
                continue
            mtype = str(mem.get("memberType") or "entity").strip().lower()
            ref_skey = str(mem.get("stageKey") or "").strip()
            if ref_skey and ref_skey in stage_node_by_key and stage_node_by_key[ref_skey][0] == mtype:
                mid = stage_node_by_key[ref_skey][1]
            elif mem.get("memberId"):
                mid = str(mem["memberId"]).strip()
            elif mtype == "entity":
                mid = f"ent-tpl-{opp_id}-{pkey_slug}-m{idx_m + 1}"
                created_entities.append({
                    "id": mid,
                    "name": str(mem.get("placeholderName") or f"{pkey} Option {idx_m + 1}"),
                    "role": str(mem.get("roleOrCategory") or "Service Provider"),
                    "location": "Remote / Global",
                    "productOrReq": str(pool.get("substitutionCriteria") or ""),
                    "minUnitPrice": max(0.0, float(mem.get("costEstimate") or 0.0)),
                    "leadTimeDays": max(0.0, float(mem.get("leadTimeDays") or 5.0)),
                    "status": "Active",
                    "tags": ["template_placeholder", f"template:{tid}"],
                })
            elif mtype == "resource":
                mid = f"res-tpl-{opp_id}-{pkey_slug}-m{idx_m + 1}"
                cat = meta_loader.canonicalize_resource_category(mem.get("roleOrCategory") or "software_api", default="component")
                dom = meta_loader.infer_resource_domain(cat, mem.get("resourceDomain") or "")
                created_resources.append({
                    "id": mid,
                    "name": str(mem.get("placeholderName") or f"{pkey} Resource {idx_m + 1}"),
                    "normalizedKey": f"{cat}::{opp_id}-{pkey_slug}-m{idx_m + 1}",
                    "category": cat,
                    "resourceDomain": dom,
                    "unitCost": max(0.0, float(mem.get("costEstimate") or 0.0)),
                    "isStandalone": True,
                    "tags": ["template_placeholder", f"template:{tid}"],
                })
            else:
                continue
            members_out.append({
                "memberType": mtype,
                "memberId": mid,
                "rankOrder": idx_m + 1,
                "fitNote": str(mem.get("fitNote") or f"Template pool member ({mtype})"),
            })

        created_eqs.append({
            "id": eq_id,
            "name": str(pool.get("name") or f"{title} {pkey}"),
            "normalizedKey": f"{dk}::{opp_id}-{pkey_slug}",
            "domainKind": dk,
            "description": str(pool.get("substitutionCriteria") or ""),
            "substitutionCriteria": str(pool.get("substitutionCriteria") or ""),
            "switchingCost": str(pool.get("switchingCost") or "medium").lower(),
            "members": members_out,
        })

    # Stage assignments
    created_sas: list[dict[str, Any]] = []
    untracked_res_capex = 0.0
    res_lookup = {r["id"]: r for r in created_resources}
    for st in tpl.get("stages") or []:
        if not isinstance(st, dict) or not st.get("key"):
            continue
        skey = str(st["key"]).strip()
        skey_slug = re.sub(r"[^a-z0-9-]+", "-", skey.lower()).strip("-") or "stage"
        if skey not in stage_node_by_key:
            continue
        atype, aid = stage_node_by_key[skey]
        pkey = str(st.get("equivalencePoolKey") or "").strip()
        eq_id = pool_id_by_key.get(pkey, "") if pkey else (aid if atype == "equivalence_class" else "")
        norm_stage = meta_loader.normalize_idea_stage(st.get("stage"), meta=meta, default="build")
        cost_est = max(0.0, float(st.get("costEstimate") or 0.0))
        if atype == "resource":
            r_obj = res_lookup.get(aid) or res_by_id.get(aid) or {}
            rcat = meta_loader.canonicalize_resource_category(r_obj.get("category"), default="component")
            if rcat in ("equipment", "facility", "capital_facility") or norm_stage in ("prototype", "finance"):
                uc = max(0.0, float(r_obj.get("unitCost") or 0.0))
                untracked_res_capex += cost_est if cost_est > 0 else uc

        created_sas.append({
            "id": f"sa-{opp_id}-{skey_slug}",
            "ideaId": opp_id,
            "stage": norm_stage,
            "sequenceStep": int(st.get("sequenceStep") or 1),
            "assigneeType": atype,
            "assigneeId": aid,
            "roleInStage": str(st.get("roleInStage") or ""),
            "equivalenceClassId": eq_id,
            "isSwappable": True,
            "isPrimary": True,
            "costEstimate": cost_est,
            "status": "planned",
            "paymentTermsDays": int(st.get("paymentTermsDays") or 0),
            "upfrontDepositPct": float(st.get("upfrontDepositPct") or 0.0),
            "billingCadence": str(st.get("billingCadence") or "one_time"),
            "notes": f"Instantiated from template '{tid}'",
        })

    # Circuit flows
    created_flows: list[dict[str, Any]] = []
    flow_var = 0.0
    flow_capex = 0.0
    for idx_f, fl in enumerate(tpl.get("flows") or []):
        if not isinstance(fl, dict):
            continue
        f_key = str(fl.get("fromStageKey") or "").strip()
        t_key = str(fl.get("toStageKey") or "").strip()
        fnt, fni = ("idea", opp_id) if f_key == "_idea" else stage_node_by_key.get(f_key, ("", ""))
        tnt, tni = ("idea", opp_id) if t_key == "_idea" else stage_node_by_key.get(t_key, ("", ""))
        if not fnt or not fni or not tnt or not tni or (fnt == tnt and fni == tni):
            continue
        ftype = str(fl.get("flowType") or "material").strip().lower()
        if ftype not in db.VALID_FLOW_TYPES:
            continue
        uval = max(0.0, float(fl.get("unitValueUsd") or 0.0))
        if ftype in ("material", "agency", "data"):
            flow_var += uval
        elif ftype == "capital":
            flow_capex += uval
        created_flows.append({
            "id": f"cf-{opp_id}-{idx_f + 1}",
            "ideaId": opp_id,
            "fromNodeType": fnt,
            "fromNodeId": fni,
            "toNodeType": tnt,
            "toNodeId": tni,
            "flowType": ftype,
            "stage": meta_loader.normalize_idea_stage(fl.get("stage"), meta=meta, default="build"),
            "label": str(fl.get("label") or ""),
            "unitValueUsd": uval,
            "latencyDays": max(0.0, float(fl.get("latencyDays") or 0.0)),
            "paymentTermsDays": int(fl.get("paymentTermsDays") or 0),
            "upfrontDepositPct": float(fl.get("upfrontDepositPct") or 0.0),
            "billingCadence": str(fl.get("billingCadence") or "one_time"),
            "notes": f"Template '{tid}' flow",
        })

    default_econ, _ = _default_econ_and_payback_for_track(track)
    default_flags, default_cell = _default_flags_and_cell_for_track(track)
    raw_bom_mode = str(ovr_econ.get("bomCostMode") or ovr.get("bomCostMode") or "replace").strip().lower()
    eff_bom_mode = raw_bom_mode if raw_bom_mode in ("replace", "additive") else "replace"
    base_bom = round(target_bom, 2) if eff_bom_mode == "replace" else max(0.0, round(target_bom - flow_var, 2))
    base_capex = max(0.0, round(target_capex - flow_capex - untracked_res_capex, 2))
    econ_obj = {
        **default_econ,
        **ovr_econ,
        "sellPrice": round(sell_price, 2),
        "landedBom": base_bom,
        "bomCostMode": eff_bom_mode,
        "outsourcedMfg": float(ovr_econ.get("outsourcedMfg", 0.0)),
        "pkgShip": float(ovr_econ.get("pkgShip", 0.0)),
        "scrapPct": float(ovr_econ.get("scrapPct", 2.0 if not default_flags.get("requiresPhysicalHardwareOps") else 5.0)),
        "capex": base_capex,
        "initialInventory": round(init_inv, 2),
        "targetMonthlyUnits": target_units,
    }
    raw_status = _norm_opp_status(ovr.get("status") or ovr.get("oppStatus") or "exploring")
    if raw_status == "killed":
        raise ValueError("Cannot instantiate a circuit template directly in 'killed' status without kill_reason.")

    out_cap = str(ovr.get("outputCapability") if "outputCapability" in ovr else tpl.get("outputCapability") or "").strip()
    out_dom = str(ovr.get("outputDomain") if "outputDomain" in ovr else tpl.get("outputDomain") or "").strip().lower()
    raw_ouc = ovr.get("outputUnitCost") if "outputUnitCost" in ovr else tpl.get("outputUnitCost")
    out_uc = float(raw_ouc) if raw_ouc is not None else None

    cand_obj: dict[str, Any] = {
        "id": opp_id,
        "name": title,
        "track": track,
        "ideaKind": "product",
        "reviewStatus": "shortlisted" if raw_status in ("validating", "active") else "inbox",
        "oppStatus": raw_status,
        "parametricCell": default_cell,
        "timeToCash": str(defaults.get("timeToCash") or f"{payback_days} days"),
        "paybackDays": payback_days,
        "requiredWeeklyHours": req_hours,
        "whatItIs": what_it_is,
        "buyer": buyer,
        "demandSupply": what_it_is,
        "flags": default_flags,
        "knockouts": {"k1": True, "k2": True, "k3": True, "k4": True, "k5": True},
        "econ": econ_obj,
        "dossier": {"problemSolved": what_it_is},
        "killCriteria": [
            {"id": "kc-1", "criterion": "Fewer than 2 target buyers confirm paid commitment during pilot", "triggered": False}
        ],
        "outputCapability": out_cap,
        "outputDomain": out_dom if out_dom in ("", "physical", "financial", "digital", "operational") else "",
        "outputUnitCost": out_uc,
        "tags": ["circuit_template", f"template:{tid}"],
    }
    cand_obj["scores"] = meta_loader.compute_heuristic_scores(cand_obj, meta=meta)

    pack = {
        "schemaVersion": "circuit_pack_1.0",
        "rootIdeaId": opp_id,
        "ideas": [cand_obj],
        "entities": created_entities,
        "resources": created_resources,
        "equivalenceClasses": created_eqs,
        "stageAssignments": created_sas,
        "circuitFlows": created_flows,
    }
    db.import_circuit_pack_atomic(pack)

    act = db.normalize_actor(actor, default="founder")
    db.record_agent_run(
        actor=act,
        action="instantiate_circuit_template",
        dry_run=False,
        affected_count=1,
        summary=f"Instantiated circuit template '{tid}' as '{title}' ({opp_id}).",
        details={"templateId": tid, "ideaId": opp_id, "stageAssignmentCount": len(created_sas), "flowCount": len(created_flows)},
    )

    state_after = db.read_state_readonly()
    ctx_after = _build_circuit_context(state=state_after, meta=meta)
    cand_after = next((c for c in (state_after.get("candidates") or []) if c.get("id") == opp_id), cand_obj)
    sg_after = state_after.get("selfGraph") or meta_loader.get_default_self_graph(meta)
    opp_view = project_opportunity(
        cand_after,
        self_graph=sg_after,
        evidence_atoms=state_after.get("evidenceLedger") or [],
        bets=state_after.get("validationBets") or [],
        profile=state_after.get("profile"),
        buyers=state_after.get("buyers") or [],
        experiments=state_after.get("experiments") or [],
        meta=meta,
    )
    evaluation = meta_loader.evaluate_idea_circuit(cand_after, ctx_after)
    sas_after = [sa for sa in (state_after.get("stageAssignments") or []) if sa.get("ideaId") == opp_id]
    flows_after = [cf for cf in (state_after.get("circuitFlows") or []) if cf.get("ideaId") == opp_id]
    eq_ids_created = {e["id"] for e in created_eqs}
    eqs_after = [ec for ec in (state_after.get("equivalenceClasses") or []) if ec.get("id") in eq_ids_created]

    return {
        "ok": True,
        "templateId": tid,
        "ideaId": opp_id,
        "idea": opp_view,
        "stageAssignments": sas_after,
        "circuitFlows": flows_after,
        "equivalenceClasses": eqs_after,
        "evaluation": evaluation,
    }


def export_circuit_pack(idea_id: str) -> dict[str, Any]:
    """Export a self-contained portable circuit_pack_1.0 JSON bundle for an idea and all recursive sub-ideas."""
    iid = str(idea_id or "").strip()
    if not iid:
        raise ValueError("idea_id is required.")
    state = db.read_state_readonly()
    cand_by_id = {str(c["id"]): c for c in (state.get("candidates") or []) if isinstance(c, dict) and c.get("id")}
    if iid not in cand_by_id:
        raise KeyError(f"Idea '{iid}' not found.")

    ent_by_id = {str(e["id"]): e for e in (state.get("entities") or []) if isinstance(e, dict) and e.get("id")}
    res_by_id = {str(r["id"]): r for r in (state.get("resources") or []) if isinstance(r, dict) and r.get("id")}
    eq_by_id = {str(ec["id"]): ec for ec in (state.get("equivalenceClasses") or []) if isinstance(ec, dict) and ec.get("id")}
    all_sas = [sa for sa in (state.get("stageAssignments") or []) if isinstance(sa, dict)]
    all_flows = [cf for cf in (state.get("circuitFlows") or []) if isinstance(cf, dict)]

    # Cycle-safe BFS over composed sub-ideas
    collected_idea_ids: set[str] = {iid}
    queue: list[str] = [iid]
    while queue:
        cur = queue.pop(0)
        for sa in all_sas:
            if str(sa.get("ideaId") or "") != cur:
                continue
            atype = str(sa.get("assigneeType") or "").strip().lower()
            aid = str(sa.get("assigneeId") or "").strip()
            eq_id = str(sa.get("equivalenceClassId") or "").strip()
            if atype == "idea" and aid in cand_by_id and aid not in collected_idea_ids:
                collected_idea_ids.add(aid)
                queue.append(aid)
            pool_ids = [aid] if atype == "equivalence_class" and aid else []
            if eq_id and eq_id not in pool_ids:
                pool_ids.append(eq_id)
            for pid in pool_ids:
                ec = eq_by_id.get(pid)
                if not ec:
                    continue
                for mem in ec.get("members") or []:
                    if str(mem.get("memberType") or "").lower() == "idea":
                        mid = str(mem.get("memberId") or "").strip()
                        if mid in cand_by_id and mid not in collected_idea_ids:
                            collected_idea_ids.add(mid)
                            queue.append(mid)
        for cf in all_flows:
            if str(cf.get("ideaId") or "") != cur:
                continue
            ft = str(cf.get("flowType") or "").strip().lower()
            if ft == "revenue":
                continue
            for ntype_k, nid_k in (("fromNodeType", "fromNodeId"), ("toNodeType", "toNodeId")):
                if str(cf.get(ntype_k) or "").strip().lower() == "idea":
                    nid = str(cf.get(nid_k) or "").strip()
                    if nid in cand_by_id and nid not in collected_idea_ids:
                        collected_idea_ids.add(nid)
                        queue.append(nid)

    exported_sas = sorted(
        [sa for sa in all_sas if str(sa.get("ideaId") or "") in collected_idea_ids],
        key=lambda s: (str(s.get("ideaId") or ""), int(s.get("sequenceStep") or 1), str(s.get("stage") or ""), str(s.get("id") or "")),
    )
    exported_flows = sorted(
        [cf for cf in all_flows if str(cf.get("ideaId") or "") in collected_idea_ids],
        key=lambda f: (str(f.get("ideaId") or ""), str(f.get("stage") or ""), str(f.get("id") or "")),
    )

    ent_ids: set[str] = set()
    res_ids: set[str] = set()
    eq_ids: set[str] = set()

    for cid in collected_idea_ids:
        c = cand_by_id[cid]
        for lk in c.get("linkedEntities") or []:
            if isinstance(lk, dict) and lk.get("entityId"):
                ent_ids.add(str(lk["entityId"]).strip())
        raw_c_res = c.get("resources")
        c_res: dict[str, Any] = raw_c_res if isinstance(raw_c_res, dict) else {}
        for grp in ("capexItems", "bomItems", "workingCapitalItems"):
            for it in c_res.get(grp) or []:
                if isinstance(it, dict) and it.get("resourceId"):
                    res_ids.add(str(it["resourceId"]).strip())

    for sa in exported_sas:
        atype = str(sa.get("assigneeType") or "").strip().lower()
        aid = str(sa.get("assigneeId") or "").strip()
        eq_id = str(sa.get("equivalenceClassId") or "").strip()
        if atype == "entity" and aid:
            ent_ids.add(aid)
        elif atype == "resource" and aid:
            res_ids.add(aid)
        elif atype == "equivalence_class" and aid:
            eq_ids.add(aid)
        if eq_id:
            eq_ids.add(eq_id)

    for cf in exported_flows:
        for ntype_k, nid_k in (("fromNodeType", "fromNodeId"), ("toNodeType", "toNodeId")):
            nt = str(cf.get(ntype_k) or "").strip().lower()
            ni = str(cf.get(nid_k) or "").strip()
            if nt == "entity" and ni:
                ent_ids.add(ni)
            elif nt == "resource" and ni:
                res_ids.add(ni)
            elif nt == "equivalence_class" and ni:
                eq_ids.add(ni)

    for eq_id in list(eq_ids):
        ec = eq_by_id.get(eq_id)
        if not ec:
            continue
        for mem in ec.get("members") or []:
            mt = str(mem.get("memberType") or "").strip().lower()
            mi = str(mem.get("memberId") or "").strip()
            if mt == "entity" and mi:
                ent_ids.add(mi)
            elif mt == "resource" and mi:
                res_ids.add(mi)

    for eid in list(ent_ids):
        ent = ent_by_id.get(eid)
        if not ent:
            continue
        for eq_id in ent.get("equivalenceClassIds") or []:
            if str(eq_id).strip():
                eq_ids.add(str(eq_id).strip())
        for item in [*(ent.get("capabilities") or []), *(ent.get("needs") or [])]:
            if not isinstance(item, dict):
                continue
            if item.get("resourceId"):
                res_ids.add(str(item["resourceId"]).strip())
            if item.get("equivalenceClassId"):
                eq_ids.add(str(item["equivalenceClassId"]).strip())

    for rid in list(res_ids):
        res_obj = res_by_id.get(rid)
        if res_obj and res_obj.get("equivalenceClassId"):
            eq_ids.add(str(res_obj["equivalenceClassId"]).strip())

    ordered_idea_ids = [iid, *sorted(x for x in collected_idea_ids if x != iid)]
    return {
        "ok": True,
        "schemaVersion": "circuit_pack_1.0",
        "exportedAt": db.utc_now_iso(),
        "rootIdeaId": iid,
        "ideas": copy.deepcopy([cand_by_id[x] for x in ordered_idea_ids]),
        "entities": copy.deepcopy([ent_by_id[x] for x in sorted(ent_ids) if x in ent_by_id]),
        "resources": copy.deepcopy([res_by_id[x] for x in sorted(res_ids) if x in res_by_id]),
        "equivalenceClasses": copy.deepcopy([eq_by_id[x] for x in sorted(eq_ids) if x in eq_by_id]),
        "stageAssignments": copy.deepcopy(exported_sas),
        "circuitFlows": copy.deepcopy(exported_flows),
    }


def import_circuit_pack(
    pack: dict[str, Any],
    dry_run: bool = True,
    conflict_policy: str = "remap",
    actor: str = "founder",
) -> dict[str, Any]:
    """Validate, check dangling refs & DAG cycles, remap collisions if requested, and atomically import a circuit pack."""
    if not isinstance(pack, dict):
        raise ValueError("Circuit pack must be a JSON object.")
    if pack.get("schemaVersion") != "circuit_pack_1.0":
        raise ValueError(f"Unsupported circuit pack schemaVersion '{pack.get('schemaVersion')}' (expected 'circuit_pack_1.0').")
    policy = str(conflict_policy or "remap").strip().lower()
    if policy not in ("remap", "upsert"):
        raise ValueError(f"Invalid conflict_policy '{conflict_policy}' (expected 'remap' | 'upsert').")

    raw_ideas = pack.get("ideas")
    if not isinstance(raw_ideas, list) or not raw_ideas:
        raise ValueError("Circuit pack must include a non-empty 'ideas' list.")
    for item in raw_ideas:
        if not isinstance(item, dict) or not str(item.get("id") or "").strip() or not str(item.get("name") or item.get("title") or "").strip():
            raise ValueError("Every idea in circuit pack must be an object with non-empty 'id' and 'name'/'title'.")

    list_sections = ("entities", "resources", "equivalenceClasses", "stageAssignments", "circuitFlows")
    for sec in list_sections:
        val = pack.get(sec)
        if val is not None and not isinstance(val, list):
            raise ValueError(f"Circuit pack '{sec}' must be a list.")
        for elem in val or []:
            if not isinstance(elem, dict):
                raise ValueError(f"Every entry in circuit pack '{sec}' must be an object.")

    raw_entities = list(pack.get("entities") or [])
    raw_resources = list(pack.get("resources") or [])
    raw_eqs = list(pack.get("equivalenceClasses") or [])
    raw_sas = list(pack.get("stageAssignments") or [])
    raw_flows = list(pack.get("circuitFlows") or [])

    for e in raw_entities:
        if not str(e.get("id") or "").strip() or not str(e.get("name") or "").strip():
            raise ValueError("Every entity in circuit pack requires non-empty 'id' and 'name'.")
    for r in raw_resources:
        if not str(r.get("id") or "").strip() or not str(r.get("name") or "").strip():
            raise ValueError("Every resource in circuit pack requires non-empty 'id' and 'name'.")
    for ec in raw_eqs:
        if not str(ec.get("id") or "").strip() or not str(ec.get("name") or "").strip():
            raise ValueError("Every equivalenceClass in circuit pack requires non-empty 'id' and 'name'.")

    pack_idea_ids = {str(c["id"]).strip() for c in raw_ideas}
    pack_entity_ids = {str(e["id"]).strip() for e in raw_entities}
    pack_resource_ids = {str(r["id"]).strip() for r in raw_resources}
    pack_eq_ids = {str(ec["id"]).strip() for ec in raw_eqs}

    raw_root_id = str(pack.get("rootIdeaId") or raw_ideas[0]["id"]).strip()
    if raw_root_id not in pack_idea_ids:
        raise ValueError(f"rootIdeaId '{raw_root_id}' is not present in pack ideas[].")

    state = db.read_state_readonly()
    existing_idea_ids = {str(c.get("id") or "") for c in (state.get("candidates") or []) if isinstance(c, dict) and c.get("id")}
    existing_entity_ids = {str(e.get("id") or "") for e in (state.get("entities") or []) if isinstance(e, dict) and e.get("id")}
    existing_resource_ids = {str(r.get("id") or "") for r in (state.get("resources") or []) if isinstance(r, dict) and r.get("id")}
    existing_eq_ids = {str(ec.get("id") or "") for ec in (state.get("equivalenceClasses") or []) if isinstance(ec, dict) and ec.get("id")}
    existing_sa_ids = {str(sa.get("id") or "") for sa in (state.get("stageAssignments") or []) if isinstance(sa, dict) and sa.get("id")}
    existing_flow_ids = {str(cf.get("id") or "") for cf in (state.get("circuitFlows") or []) if isinstance(cf, dict) and cf.get("id")}
    existing_thought_ids = {str(t.get("id") or "") for t in (state.get("thoughts") or []) if isinstance(t, dict) and t.get("id")}
    existing_cap_ids: set[str] = set()
    for ent in state.get("entities") or []:
        if isinstance(ent, dict):
            for item in [*(ent.get("capabilities") or []), *(ent.get("needs") or [])]:
                if isinstance(item, dict) and item.get("id"):
                    existing_cap_ids.add(str(item["id"]))
    existing_res_norm_keys = {str(r.get("normalizedKey") or "") for r in (state.get("resources") or []) if isinstance(r, dict) and r.get("normalizedKey")}
    existing_eq_norm_keys = {str(ec.get("normalizedKey") or "") for ec in (state.get("equivalenceClasses") or []) if isinstance(ec, dict) and ec.get("normalizedKey")}

    all_idea_ids = pack_idea_ids | existing_idea_ids
    all_entity_ids = pack_entity_ids | existing_entity_ids
    all_resource_ids = pack_resource_ids | existing_resource_ids
    all_eq_ids = pack_eq_ids | existing_eq_ids

    def _ref_exists(ntype: str, nid: str) -> bool:
        if ntype == "idea":
            return nid in all_idea_ids
        if ntype == "entity":
            return nid in all_entity_ids
        if ntype == "resource":
            return nid in all_resource_ids
        if ntype == "equivalence_class":
            return nid in all_eq_ids
        if ntype == "thought":
            return nid in existing_thought_ids
        return False

    # Strict dangling reference validation
    for c in raw_ideas:
        for lk in c.get("linkedEntities") or []:
            if isinstance(lk, dict) and lk.get("entityId"):
                eid = str(lk["entityId"]).strip()
                if eid not in all_entity_ids:
                    raise ValueError(f"Dangling reference in idea '{c['id']}' linkedEntities: entity '{eid}' not found.")

    for ec in raw_eqs:
        for mem in ec.get("members") or []:
            if not isinstance(mem, dict):
                raise ValueError(f"Invalid member entry in equivalenceClass '{ec['id']}'.")
            mt = str(mem.get("memberType") or "entity").strip().lower()
            mi = str(mem.get("memberId") or "").strip()
            if mt not in ("entity", "resource", "idea") or not mi:
                raise ValueError(f"Invalid member ({mt}:{mi}) in equivalenceClass '{ec['id']}'.")
            if not _ref_exists(mt, mi):
                raise ValueError(f"Dangling reference in equivalenceClass '{ec['id']}': {mt}:{mi} not found.")
        for key_k, mt in (("memberEntityIds", "entity"), ("memberResourceIds", "resource"), ("memberIdeaIds", "idea")):
            for mi_raw in ec.get(key_k) or []:
                mi = str(mi_raw or "").strip()
                if mi and not _ref_exists(mt, mi):
                    raise ValueError(f"Dangling reference in equivalenceClass '{ec['id']}'.{key_k}: {mt}:{mi} not found.")

    for sa in raw_sas:
        sa_iid = str(sa.get("ideaId") or sa.get("idea_id") or "").strip()
        atype = str(sa.get("assigneeType") or sa.get("assignee_type") or "entity").strip().lower()
        aid = str(sa.get("assigneeId") or sa.get("assignee_id") or "").strip()
        eq_id = str(sa.get("equivalenceClassId") or sa.get("equivalence_class_id") or "").strip()
        if not sa_iid or not aid:
            raise ValueError("Every stageAssignment in circuit pack requires 'ideaId' and 'assigneeId'.")
        if atype not in ("entity", "resource", "equivalence_class", "idea"):
            raise ValueError(f"Invalid assigneeType '{atype}' in stageAssignment '{sa.get('id') or ''}'.")
        if sa_iid not in all_idea_ids:
            raise ValueError(f"Dangling reference in stageAssignment: ideaId '{sa_iid}' not found.")
        if not _ref_exists(atype, aid):
            raise ValueError(f"Dangling reference in stageAssignment: {atype}:{aid} not found.")
        if eq_id and eq_id not in all_eq_ids:
            raise ValueError(f"Dangling reference in stageAssignment: equivalenceClassId '{eq_id}' not found.")

    for cf in raw_flows:
        cf_iid = str(cf.get("ideaId") or cf.get("idea_id") or "").strip()
        fnt = str(cf.get("fromNodeType") or cf.get("from_node_type") or "").strip().lower()
        fni = str(cf.get("fromNodeId") or cf.get("from_node_id") or "").strip()
        tnt = str(cf.get("toNodeType") or cf.get("to_node_type") or "").strip().lower()
        tni = str(cf.get("toNodeId") or cf.get("to_node_id") or "").strip()
        ftype = str(cf.get("flowType") or cf.get("flow_type") or "material").strip().lower()
        if not cf_iid or not fni or not tni:
            raise ValueError("Every circuitFlow in circuit pack requires 'ideaId', 'fromNodeId', and 'toNodeId'.")
        if fnt not in db.VALID_CIRCUIT_NODE_TYPES or tnt not in db.VALID_CIRCUIT_NODE_TYPES:
            raise ValueError(f"Invalid flow node type ({fnt} -> {tnt}) in circuit pack.")
        if ftype not in db.VALID_FLOW_TYPES:
            raise ValueError(f"Invalid flowType '{ftype}' in circuit pack.")
        if fnt == tnt and fni == tni:
            raise ValueError(f"Self-loop circuitFlow '{fnt}:{fni}' rejected.")
        if cf_iid not in all_idea_ids:
            raise ValueError(f"Dangling reference in circuitFlow: ideaId '{cf_iid}' not found.")
        if not _ref_exists(fnt, fni):
            raise ValueError(f"Dangling reference in circuitFlow fromNode: {fnt}:{fni} not found.")
        if not _ref_exists(tnt, tni):
            raise ValueError(f"Dangling reference in circuitFlow toNode: {tnt}:{tni} not found.")

    # ID remapping / conflict resolution
    short_hash = hashlib.sha1(json.dumps(pack, sort_keys=True, ensure_ascii=False).encode("utf-8")).hexdigest()[:6]

    def _alloc_id(orig: str, allocated: set[str]) -> str:
        if policy == "upsert" or orig not in allocated:
            allocated.add(orig)
            return orig
        base = f"{orig}-imp-{short_hash}"
        if base not in allocated:
            allocated.add(base)
            return base
        n = 2
        while f"{base}-{n}" in allocated:
            n += 1
        cand_id = f"{base}-{n}"
        allocated.add(cand_id)
        return cand_id

    alloc_ideas = set(existing_idea_ids)
    alloc_entities = set(existing_entity_ids)
    alloc_resources = set(existing_resource_ids)
    alloc_eqs = set(existing_eq_ids)
    alloc_sas = set(existing_sa_ids)
    alloc_flows = set(existing_flow_ids)
    alloc_caps = set(existing_cap_ids)

    idea_map: dict[str, str] = {}
    entity_map: dict[str, str] = {}
    resource_map: dict[str, str] = {}
    eq_map: dict[str, str] = {}
    sa_map: dict[str, str] = {}
    flow_map: dict[str, str] = {}
    cap_map: dict[str, str] = {}
    remapped_ids: dict[str, dict[str, str]] = {
        "ideas": {},
        "entities": {},
        "resources": {},
        "equivalenceClasses": {},
        "stageAssignments": {},
        "circuitFlows": {},
        "capabilities": {},
    }
    warnings: list[str] = []

    for c in raw_ideas:
        oid = str(c["id"]).strip()
        nid = _alloc_id(oid, alloc_ideas)
        idea_map[oid] = nid
        if nid != oid:
            remapped_ids["ideas"][oid] = nid
    for e in raw_entities:
        oid = str(e["id"]).strip()
        nid = _alloc_id(oid, alloc_entities)
        entity_map[oid] = nid
        if nid != oid:
            remapped_ids["entities"][oid] = nid
        for item in [*(e.get("capabilities") or []), *(e.get("needs") or [])]:
            if isinstance(item, dict) and item.get("id"):
                ocid = str(item["id"]).strip()
                ncid = _alloc_id(ocid, alloc_caps)
                cap_map[ocid] = ncid
                if ncid != ocid:
                    remapped_ids["capabilities"][ocid] = ncid
    for r in raw_resources:
        oid = str(r["id"]).strip()
        nid = _alloc_id(oid, alloc_resources)
        resource_map[oid] = nid
        if nid != oid:
            remapped_ids["resources"][oid] = nid
    for ec in raw_eqs:
        oid = str(ec["id"]).strip()
        nid = _alloc_id(oid, alloc_eqs)
        eq_map[oid] = nid
        if nid != oid:
            remapped_ids["equivalenceClasses"][oid] = nid
    for idx_s, sa in enumerate(raw_sas):
        oid = str(sa.get("id") or f"sa-pack-{idx_s + 1}").strip()
        nid = _alloc_id(oid, alloc_sas)
        sa_map[oid] = nid
        if nid != oid:
            remapped_ids["stageAssignments"][oid] = nid
    for idx_f, cf in enumerate(raw_flows):
        oid = str(cf.get("id") or f"cf-pack-{idx_f + 1}").strip()
        nid = _alloc_id(oid, alloc_flows)
        flow_map[oid] = nid
        if nid != oid:
            remapped_ids["circuitFlows"][oid] = nid

    if any(remapped_ids.values()):
        total_remaps = sum(len(v) for v in remapped_ids.values())
        warnings.append(f"Remapped {total_remaps} existing ID collision(s) using policy '{policy}'.")

    def _map_ref(ntype: str, nid: str) -> str:
        if ntype == "idea":
            return idea_map.get(nid, nid)
        if ntype == "entity":
            return entity_map.get(nid, nid)
        if ntype == "resource":
            return resource_map.get(nid, nid)
        if ntype == "equivalence_class":
            return eq_map.get(nid, nid)
        return nid

    # Rewrite all nested references cleanly
    resolved_ideas: list[dict[str, Any]] = []
    for c in raw_ideas:
        nc = copy.deepcopy(c)
        nc["id"] = idea_map[str(c["id"]).strip()]
        for lk in nc.get("linkedEntities") or []:
            if isinstance(lk, dict) and lk.get("entityId"):
                lk["entityId"] = entity_map.get(str(lk["entityId"]).strip(), str(lk["entityId"]).strip())
        c_res = nc.get("resources") if isinstance(nc.get("resources"), dict) else None
        if c_res is not None:
            for grp in ("capexItems", "bomItems", "workingCapitalItems"):
                for it in c_res.get(grp) or []:
                    if not isinstance(it, dict):
                        continue
                    old_rid = str(it.get("resourceId") or "").strip()
                    if old_rid and old_rid in resource_map:
                        new_rid = resource_map[old_rid]
                        it["resourceId"] = new_rid
                        if new_rid != old_rid and it.get("normalizedKey"):
                            it["normalizedKey"] = f"{it['normalizedKey']}::{new_rid}"
        resolved_ideas.append(nc)

    alloc_res_nks = set(existing_res_norm_keys)
    resolved_resources: list[dict[str, Any]] = []
    for r in raw_resources:
        nr = copy.deepcopy(r)
        old_rid = str(r["id"]).strip()
        new_rid = resource_map[old_rid]
        nr["id"] = new_rid
        if nr.get("equivalenceClassId"):
            old_eq = str(nr["equivalenceClassId"]).strip()
            nr["equivalenceClassId"] = eq_map.get(old_eq, old_eq)
        cat = meta_loader.canonicalize_resource_category(nr.get("category"), default="component")
        base_nk = str(nr.get("normalizedKey") or "").strip() or meta_loader.normalize_resource_key(nr.get("name"), cat)
        if (new_rid != old_rid or (policy == "remap" and base_nk in alloc_res_nks)):
            cand_nk = f"{base_nk}::{new_rid}"
            while cand_nk in alloc_res_nks:
                cand_nk = f"{cand_nk}-{uuid.uuid4().hex[:4]}"
            nr["normalizedKey"] = cand_nk
        alloc_res_nks.add(str(nr.get("normalizedKey") or base_nk))
        resolved_resources.append(nr)

    resolved_entities: list[dict[str, Any]] = []
    for e in raw_entities:
        ne = copy.deepcopy(e)
        old_eid = str(e["id"]).strip()
        new_eid = entity_map[old_eid]
        ne["id"] = new_eid
        for key_k in ("capabilities", "needs"):
            for item in ne.get(key_k) or []:
                if not isinstance(item, dict):
                    continue
                if item.get("id"):
                    old_cid = str(item["id"]).strip()
                    item["id"] = cap_map.get(old_cid, old_cid)
                item["entityId"] = new_eid
                if item.get("resourceId"):
                    old_rid = str(item["resourceId"]).strip()
                    item["resourceId"] = resource_map.get(old_rid, old_rid)
                if item.get("equivalenceClassId"):
                    old_eq = str(item["equivalenceClassId"]).strip()
                    item["equivalenceClassId"] = eq_map.get(old_eq, old_eq)
        if isinstance(ne.get("equivalenceClassIds"), list):
            ne["equivalenceClassIds"] = [
                eq_map.get(str(x).strip(), str(x).strip()) for x in ne["equivalenceClassIds"] if str(x).strip()
            ]
        resolved_entities.append(ne)

    alloc_eq_nks = set(existing_eq_norm_keys)
    resolved_eqs: list[dict[str, Any]] = []
    for ec in raw_eqs:
        nec = copy.deepcopy(ec)
        old_eqid = str(ec["id"]).strip()
        new_eqid = eq_map[old_eqid]
        nec["id"] = new_eqid
        dk = str(nec.get("domainKind") or "provider").strip().lower()
        clean_slug = re.sub(r"[^a-z0-9]+", "-", str(nec.get("name") or "").lower()).strip("-")[:48] or "pool"
        base_nk = str(nec.get("normalizedKey") or f"{dk}::{clean_slug}").strip().lower()
        if (new_eqid != old_eqid or (policy == "remap" and base_nk in alloc_eq_nks)):
            cand_nk = f"{base_nk}::{new_eqid}"
            while cand_nk in alloc_eq_nks:
                cand_nk = f"{cand_nk}-{uuid.uuid4().hex[:4]}"
            nec["normalizedKey"] = cand_nk
        alloc_eq_nks.add(str(nec.get("normalizedKey") or base_nk))
        for mem in nec.get("members") or []:
            if isinstance(mem, dict) and mem.get("memberId"):
                mt = str(mem.get("memberType") or "entity").strip().lower()
                mem["memberId"] = _map_ref(mt, str(mem["memberId"]).strip())
        if isinstance(nec.get("memberEntityIds"), list):
            nec["memberEntityIds"] = [entity_map.get(str(x).strip(), str(x).strip()) for x in nec["memberEntityIds"] if str(x).strip()]
        if isinstance(nec.get("memberResourceIds"), list):
            nec["memberResourceIds"] = [resource_map.get(str(x).strip(), str(x).strip()) for x in nec["memberResourceIds"] if str(x).strip()]
        if isinstance(nec.get("memberIdeaIds"), list):
            nec["memberIdeaIds"] = [idea_map.get(str(x).strip(), str(x).strip()) for x in nec["memberIdeaIds"] if str(x).strip()]
        resolved_eqs.append(nec)

    resolved_sas: list[dict[str, Any]] = []
    for idx_s, sa in enumerate(raw_sas):
        nsa = copy.deepcopy(sa)
        old_sid = str(sa.get("id") or f"sa-pack-{idx_s + 1}").strip()
        nsa["id"] = sa_map[old_sid]
        nsa["ideaId"] = idea_map.get(str(sa.get("ideaId") or sa.get("idea_id") or "").strip(), str(sa.get("ideaId") or "").strip())
        atype = str(sa.get("assigneeType") or sa.get("assignee_type") or "entity").strip().lower()
        nsa["assigneeType"] = atype
        nsa["assigneeId"] = _map_ref(atype, str(sa.get("assigneeId") or sa.get("assignee_id") or "").strip())
        if sa.get("capabilityId") or sa.get("capability_id"):
            old_cid = str(sa.get("capabilityId") or sa.get("capability_id") or "").strip()
            nsa["capabilityId"] = cap_map.get(old_cid, old_cid)
        if sa.get("equivalenceClassId") or sa.get("equivalence_class_id"):
            old_eq = str(sa.get("equivalenceClassId") or sa.get("equivalence_class_id") or "").strip()
            nsa["equivalenceClassId"] = eq_map.get(old_eq, old_eq)
        resolved_sas.append(nsa)

    resolved_flows: list[dict[str, Any]] = []
    for idx_f, cf in enumerate(raw_flows):
        ncf = copy.deepcopy(cf)
        old_fid = str(cf.get("id") or f"cf-pack-{idx_f + 1}").strip()
        ncf["id"] = flow_map[old_fid]
        ncf["ideaId"] = idea_map.get(str(cf.get("ideaId") or cf.get("idea_id") or "").strip(), str(cf.get("ideaId") or "").strip())
        fnt = str(cf.get("fromNodeType") or cf.get("from_node_type") or "").strip().lower()
        tnt = str(cf.get("toNodeType") or cf.get("to_node_type") or "").strip().lower()
        ncf["fromNodeType"] = fnt
        ncf["toNodeType"] = tnt
        ncf["fromNodeId"] = _map_ref(fnt, str(cf.get("fromNodeId") or cf.get("from_node_id") or "").strip())
        ncf["toNodeId"] = _map_ref(tnt, str(cf.get("toNodeId") or cf.get("to_node_id") or "").strip())
        resolved_flows.append(ncf)

    # Full DAG cycle validation across existing DB + resolved pack before any write
    replaced_sa_ids = {s["id"] for s in resolved_sas} if policy == "upsert" else set()
    replaced_flow_ids = {f["id"] for f in resolved_flows} if policy == "upsert" else set()
    replaced_eq_ids = {ec["id"] for ec in resolved_eqs} if policy == "upsert" else set()

    combined_eqs = [
        ec for ec in (state.get("equivalenceClasses") or [])
        if isinstance(ec, dict) and str(ec.get("id") or "") not in replaced_eq_ids
    ] + resolved_eqs
    combined_sas = [
        sa for sa in (state.get("stageAssignments") or [])
        if isinstance(sa, dict) and str(sa.get("id") or "") not in replaced_sa_ids
    ] + resolved_sas
    combined_flows = [
        cf for cf in (state.get("circuitFlows") or [])
        if isinstance(cf, dict) and str(cf.get("id") or "") not in replaced_flow_ids
    ] + resolved_flows

    eq_idea_members: dict[str, list[str]] = {}
    for ec in combined_eqs:
        ecid = str(ec.get("id") or "").strip()
        if not ecid:
            continue
        mems = [
            str(m.get("memberId") or "").strip()
            for m in (ec.get("members") or [])
            if isinstance(m, dict) and str(m.get("memberType") or "").lower() == "idea" and m.get("memberId")
        ]
        if mems:
            eq_idea_members[ecid] = mems

    dag_edges: list[tuple[str, str]] = []
    for sa in combined_sas:
        iid = str(sa.get("ideaId") or "").strip()
        atype = str(sa.get("assigneeType") or "").strip().lower()
        aid = str(sa.get("assigneeId") or "").strip()
        eq_id = str(sa.get("equivalenceClassId") or "").strip()
        if atype == "idea" and aid:
            dag_edges.append((aid, iid))
        cls_ids: set[str] = set()
        if atype == "equivalence_class" and aid:
            cls_ids.add(aid)
        if eq_id:
            cls_ids.add(eq_id)
        for cid in sorted(cls_ids):
            for mid in eq_idea_members.get(cid, ()):
                dag_edges.append((mid, iid))
    for cf in combined_flows:
        iid = str(cf.get("ideaId") or "").strip()
        fnt = str(cf.get("fromNodeType") or "").strip().lower()
        fni = str(cf.get("fromNodeId") or "").strip()
        tnt = str(cf.get("toNodeType") or "").strip().lower()
        tni = str(cf.get("toNodeId") or "").strip()
        ft = str(cf.get("flowType") or "").strip().lower()
        if fnt == "idea" and tnt == "idea" and fni and tni:
            dag_edges.append((fni, tni))
        if fnt == "idea" and fni and iid and fni != iid and ft != "revenue":
            dag_edges.append((fni, iid))

    cycle_path = meta_loader.find_idea_cycle_path(dag_edges)
    if cycle_path:
        raise ValueError(f"Circular idea composition rejected: {' -> '.join(cycle_path)}")

    resolved_root_id = idea_map.get(raw_root_id, raw_root_id)
    counts = {
        "ideas": len(resolved_ideas),
        "entities": len(resolved_entities),
        "resources": len(resolved_resources),
        "equivalenceClasses": len(resolved_eqs),
        "stageAssignments": len(resolved_sas),
        "circuitFlows": len(resolved_flows),
    }

    if dry_run:
        return {
            "ok": True,
            "dryRun": True,
            "schemaVersion": "circuit_pack_1.0",
            "conflictPolicy": policy,
            "rootIdeaId": resolved_root_id,
            "counts": counts,
            "remappedIds": remapped_ids,
            "warnings": warnings,
        }

    resolved_pack = {
        "schemaVersion": "circuit_pack_1.0",
        "rootIdeaId": resolved_root_id,
        "ideas": resolved_ideas,
        "entities": resolved_entities,
        "resources": resolved_resources,
        "equivalenceClasses": resolved_eqs,
        "stageAssignments": resolved_sas,
        "circuitFlows": resolved_flows,
    }
    db_res = db.import_circuit_pack_atomic(resolved_pack)
    act = db.normalize_actor(actor, default="founder")
    db.record_agent_run(
        actor=act,
        action="import_circuit_pack",
        dry_run=False,
        affected_count=counts["ideas"],
        summary=(
            f"Imported circuit pack '{resolved_root_id}' ({counts['ideas']} idea(s), "
            f"{counts['stageAssignments']} stage hop(s), {counts['circuitFlows']} flow(s))."
        ),
        details={
            "rootIdeaId": resolved_root_id,
            "conflictPolicy": policy,
            "counts": counts,
            "remappedIds": remapped_ids,
        },
    )
    return {
        "ok": True,
        "dryRun": False,
        "schemaVersion": "circuit_pack_1.0",
        "conflictPolicy": policy,
        "rootIdeaId": resolved_root_id,
        "counts": counts,
        "remappedIds": remapped_ids,
        "warnings": warnings,
        "imported": db_res,
    }

