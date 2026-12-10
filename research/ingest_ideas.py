#!/usr/bin/env python3
"""
Aibo — Parametric Idea, Ecosystem Entity & Link Batch Validator & Atomic Ingestor
Usage:
  python3 research/ingest_ideas.py batch.json [--dry-run] [--advance-cursor]
  python3 research/ingest_ideas.py --entities entities.json [--dry-run]
  cat batch.json | python3 research/ingest_ideas.py - [--dry-run] [--advance-cursor]
"""

from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import json
import os
import sys
import tempfile
import uuid
from pathlib import Path
from typing import Any

RESEARCH_DIR = Path(__file__).resolve().parent
APP_DIR = RESEARCH_DIR.parent
DATA_DIR = Path(os.environ.get("AIBO_DATA_DIR") or (APP_DIR / "data")).resolve()
BACKUPS_DIR = DATA_DIR / "backups"
CURSOR_FILE = RESEARCH_DIR / "research_cursor.json"
MAX_BACKUPS = 30

sys.path.insert(0, str(APP_DIR))
import db  # noqa: E402
import meta_loader  # noqa: E402


def utc_now_iso() -> str:
    return dt.datetime.now(dt.UTC).isoformat(timespec="seconds")


def atomic_write_text(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(prefix=f".{path.name}.", suffix=".tmp", dir=str(path.parent))
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            fh.write(text)
            fh.flush()
            os.fsync(fh.fileno())
        os.replace(tmp_name, path)
    except Exception:
        try:
            os.unlink(tmp_name)
        except OSError:
            pass
        raise


def advance_research_cursor(
    cell_label: str = "",
    extra_cells: list[str] | None = None,
) -> dict | None:
    if not CURSOR_FILE.exists():
        return None
    cursor = json.loads(CURSOR_FILE.read_text(encoding="utf-8"))
    taxonomy = meta_loader.load_meta_bundle().get("taxonomy", {})
    lenses = taxonomy.get("lenses", [])
    archetypes = taxonomy.get("archetypes", [])
    geos = taxonomy.get("geos", [])

    n_l = max(1, len(lenses))
    n_a = max(1, len(archetypes))
    n_g = max(1, len(geos))

    li = int(cursor.get("nextLensIndex", 0)) % n_l
    ai = int(cursor.get("nextArchetypeIndex", 0)) % n_a
    gi = int(cursor.get("nextGeoIndex", 0)) % n_g

    if not cell_label and lenses and archetypes and geos:
        l_code = lenses[li]["code"]
        a_code = archetypes[ai]["code"]
        g_code = geos[gi]["code"]
        cell_label = f"{l_code}-{a_code}-{g_code}"

    completed = cursor.setdefault("completedCells", [])
    for lbl in ([cell_label] if cell_label else []) + list(extra_cells or []):
        clean_lbl = str(lbl or "").strip()
        if clean_lbl and clean_lbl != "MANUAL" and clean_lbl not in completed:
            completed.append(clean_lbl)

    li += 1
    if li >= n_l:
        li = 0
        ai += 1
        if ai >= n_a:
            ai = 0
            gi = (gi + 1) % n_g

    cursor["runCount"] = int(cursor.get("runCount", 0)) + 1
    cursor["nextLensIndex"] = li
    cursor["nextArchetypeIndex"] = ai
    cursor["nextGeoIndex"] = gi
    cursor["lastRunAt"] = utc_now_iso()

    for k in ("lenses", "archetypes", "geos", "rejectedThemes"):
        cursor.pop(k, None)

    atomic_write_text(CURSOR_FILE, json.dumps(cursor, ensure_ascii=False, indent=2) + "\n")
    return cursor


def _plan_and_validate_bundle(
    entities: list[dict[str, Any]],
    candidates: list[dict[str, Any]],
    links: list[dict[str, Any]],
    validation_errors: list[str],
    allow_near_duplicates: bool = False,
) -> dict[str, Any]:
    """Read-only planning & validation across entities[] -> candidates[] -> links[]."""
    ro_state = db.read_state_readonly()
    ro_cands = ro_state.get("candidates") or []
    ro = db.get_readonly_ids()
    existing_idea_ids = set(ro["ideaIds"])
    existing_titles = set(ro["ideaTitles"])
    existing_entity_ids = set(ro["entityIds"])
    existing_entity_roles = dict(ro["entityRoles"])
    existing_by_name_role = dict(ro["entityByNameRole"])
    merged_aliases = db.get_merged_aliases_readonly()

    errors = list(validation_errors)

    planned_entities: list[dict[str, Any]] = []
    known_entity_ids = set(existing_entity_ids)
    known_entity_roles = dict(existing_entity_roles)
    known_by_name_role = dict(existing_by_name_role)

    for ent in entities:
        ent_copy = dict(ent)
        if not ent_copy.get("_idExplicit"):
            norm_key = meta_loader.normalize_entity_key(ent_copy["name"], ent_copy["role"])
            if norm_key in known_by_name_role:
                eid = known_by_name_role[norm_key]
            elif ent_copy["id"] not in known_entity_ids:
                eid = ent_copy["id"]
            else:
                digest = hashlib.sha1(f"{norm_key[0]}|{norm_key[1]}".encode()).hexdigest()[:6]
                eid = f"{ent_copy['id'][:56].rstrip('-')}-{digest}"
            ent_copy["id"] = eid
        else:
            eid = str(ent_copy["id"])
        known_entity_ids.add(eid)
        known_entity_roles[eid] = ent_copy["role"]
        known_by_name_role[meta_loader.normalize_entity_key(ent_copy["name"], ent_copy["role"])] = eid
        planned_entities.append(ent_copy)

    planned_candidates: list[dict[str, Any]] = []
    skipped_dups: list[dict[str, Any]] = []
    known_idea_ids = set(existing_idea_ids)
    known_titles = set(existing_titles)

    def _resolve_alias(iid: str) -> str:
        cur = str(iid or "").strip()
        seen: set[str] = set()
        while cur in merged_aliases and cur not in seen:
            seen.add(cur)
            cur = merged_aliases[cur]
        return cur

    alias_rewritten_links: list[dict[str, Any]] = []
    for cand in candidates:
        cid = str(cand["id"])
        norm_title = meta_loader.normalize_title(cand["name"])
        if cid in merged_aliases:
            surv_id = _resolve_alias(cid)
            skipped_dups.append({"id": cid, "name": cand["name"], "aliasTarget": surv_id})
            for lk in cand.get("linkedEntities") or []:
                if isinstance(lk, dict) and lk.get("entityId"):
                    alias_rewritten_links.append({
                        "ideaId": surv_id,
                        "entityId": str(lk["entityId"]).strip(),
                        "relation": str(lk.get("relation") or "").strip().lower(),
                        "sequenceStep": int(lk.get("sequenceStep") or 1),
                        "roleNote": str(lk.get("roleNote") or "").strip(),
                    })
            continue
        if cid in known_idea_ids or (norm_title and norm_title in known_titles):
            skipped_dups.append({"id": cid, "name": cand["name"]})
            continue
        known_idea_ids.add(cid)
        if norm_title:
            known_titles.add(norm_title)
        planned_candidates.append(cand)

    sem_check = meta_loader.check_semantic_uniqueness(planned_candidates, ro_cands)
    if not sem_check["ok"] and not allow_near_duplicates:
        for w in sem_check["warnings"]:
            errors.append(w)

    for ent in planned_entities:
        eid = ent["id"]
        if isinstance(ent.get("linkedIdeaIds"), list):
            ent["linkedIdeaIds"] = [_resolve_alias(iid) for iid in ent["linkedIdeaIds"]]
        for iid in ent.get("linkedIdeaIds") or []:
            if iid not in known_idea_ids:
                errors.append(f"Entity '{eid}' linkedIdeaIds references unknown ideaId '{iid}'.")

    for cand in planned_candidates:
        cid = cand["id"]
        for lk in cand.get("linkedEntities") or []:
            eid = str(lk.get("entityId") or "").strip()
            if eid not in known_entity_ids:
                errors.append(f"Candidate '{cid}' linkedEntities references unknown entityId '{eid}'.")

    planned_links: list[dict[str, Any]] = []
    for idx, lk in enumerate(list(links) + alias_rewritten_links):
        iid = _resolve_alias(lk["ideaId"])
        eid = lk["entityId"]
        if iid not in known_idea_ids:
            errors.append(f"links[{idx}]: Unknown ideaId '{lk['ideaId']}'.")
            continue
        if eid not in known_entity_ids:
            errors.append(f"links[{idx}]: Unknown entityId '{eid}'.")
            continue
        rel = lk["relation"] or known_entity_roles.get(eid, "Supplier").lower()
        planned_links.append({
            "ideaId": iid,
            "entityId": eid,
            "relation": rel,
            "sequenceStep": lk["sequenceStep"],
            "roleNote": lk["roleNote"],
        })

    planned_resource_keys: set[str] = set()
    planned_resource_links_count = 0
    for cand in planned_candidates:
        norm_res = meta_loader.normalize_idea_resources(cand)
        for grp_key in ("capexItems", "bomItems", "workingCapitalItems"):
            for item in norm_res[grp_key]:
                planned_resource_keys.add(item["normalizedKey"])
                planned_resource_links_count += 1

    return {
        "ok": len(errors) == 0,
        "errors": errors,
        "semanticWarnings": sem_check["warnings"],
        "nearDuplicates": sem_check["nearDuplicates"],
        "maxSemanticCosine": sem_check["maxCosine"],
        "plannedEntities": planned_entities,
        "plannedCandidates": planned_candidates,
        "plannedLinks": planned_links,
        "resourcesUpsertedCount": len(planned_resource_keys),
        "resourceLinksCount": planned_resource_links_count,
        "skippedDuplicates": skipped_dups,
        "totalCandidatesBefore": ro["totalCandidates"],
        "totalEntitiesBefore": ro["totalEntities"],
    }


def onboard_payload(
    payload: Any,
    advance_cursor: bool = False,
    archive_file: bool = True,
    dry_run: bool = False,
    allow_empty_candidates: bool = True,
    enforce_resources: bool | None = None,
    human_verified: bool = False,
    actor: str = "founder",
) -> dict[str, Any]:
    """Unified onboarding for entities[], candidates[], and links[] (supports dry_run read-only)."""
    meta = meta_loader.load_meta_bundle()
    ro = db.get_readonly_ids()
    is_human_verified = bool(
        human_verified
        or (isinstance(payload, dict) and payload.get("humanVerified") is True)
        or (
            isinstance(payload, dict)
            and isinstance(payload.get("batchMeta"), dict)
            and payload["batchMeta"].get("humanVerified") is True
        )
    )
    validated = meta_loader.validate_idea_payload(
        payload,
        meta=meta,
        profile=ro["profile"],
        allow_empty_candidates=allow_empty_candidates,
        enforce_resources=enforce_resources,
        human_verified=is_human_verified,
    )
    if not is_human_verified:
        for cand in validated["candidates"]:
            cand["dataProvenance"] = "ai_ballpark"
            cand["deskPriceVerified"] = False
    batch_meta = validated["batchMeta"]
    allow_near_dups = bool(isinstance(payload, dict) and (payload.get("allowNearDuplicates") or batch_meta.get("allowNearDuplicates")))
    plan = _plan_and_validate_bundle(
        validated["entities"],
        validated["candidates"],
        validated["links"],
        validated["errors"],
        allow_near_duplicates=allow_near_dups,
    )

    if not plan["ok"]:
        return {
            "ok": False,
            "dryRun": bool(dry_run),
            "error": "; ".join(plan["errors"]),
            "errors": plan["errors"],
            "semanticWarnings": plan.get("semanticWarnings", []),
            "nearDuplicates": plan.get("nearDuplicates", []),
            "maxSemanticCosine": plan.get("maxSemanticCosine", 0.0),
            "addedCount": 0,
            "added": [],
            "entitiesCount": 0,
            "linksCount": 0,
            "resourcesUpsertedCount": 0,
            "resourceLinksCount": 0,
            "skippedDuplicates": plan["skippedDuplicates"],
            "totalCandidates": plan["totalCandidatesBefore"],
            "totalEntities": plan["totalEntitiesBefore"],
            "cursorAdvanced": False,
        }

    planned_cands = plan["plannedCandidates"]
    planned_ents = plan["plannedEntities"]
    planned_links = plan["plannedLinks"]

    cand_summaries = [
        {
            "id": c["id"],
            "name": c["name"],
            "ideaKind": c.get("ideaKind", "product"),
            "parametricCell": c.get("parametricCell", "MANUAL"),
            "limitStatus": c.get("limitStatus", "IN_LIMITS"),
            "limitReasons": c.get("limitReasons", []),
            "tags": c.get("tags", []),
            "semanticCluster": c.get("semanticCluster", ""),
        }
        for c in planned_cands
    ]
    ent_summaries = [{"id": e["id"], "name": e["name"], "role": e["role"]} for e in planned_ents]

    if dry_run:
        return {
            "ok": True,
            "dryRun": True,
            "addedCount": len(planned_cands),
            "added": cand_summaries,
            "entitiesCount": len(planned_ents),
            "entities": ent_summaries,
            "linksCount": len(planned_links),
            "links": planned_links,
            "resourcesUpsertedCount": plan.get("resourcesUpsertedCount", 0),
            "resourceLinksCount": plan.get("resourceLinksCount", 0),
            "skippedDuplicates": plan["skippedDuplicates"],
            "semanticWarnings": plan.get("semanticWarnings", []),
            "nearDuplicates": plan.get("nearDuplicates", []),
            "maxSemanticCosine": plan.get("maxSemanticCosine", 0.0),
            "errors": [],
            "totalCandidates": plan["totalCandidatesBefore"] + len(planned_cands),
            "totalEntities": plan["totalEntitiesBefore"],
            "cursorAdvanced": False,
        }

    try:
        res = db.onboard_bundle(
            entities=planned_ents,
            candidates=planned_cands,
            links=planned_links,
            prepend_ideas=True,
        )
    except ValueError as exc:
        return {
            "ok": False,
            "dryRun": False,
            "error": str(exc),
            "errors": [str(exc)],
            "addedCount": 0,
            "added": [],
            "entitiesCount": 0,
            "linksCount": 0,
            "resourcesUpsertedCount": 0,
            "resourceLinksCount": 0,
            "skippedDuplicates": plan["skippedDuplicates"],
            "totalCandidates": plan["totalCandidatesBefore"],
            "totalEntities": plan["totalEntitiesBefore"],
            "cursorAdvanced": False,
        }

    did_mutate = bool(res["addedCandidates"] or res["entitiesUpserted"] or res["linksUpsertedCount"] or res.get("resourceLinksCount"))
    agent_run = None
    if did_mutate:
        if archive_file and res["addedCandidates"]:
            batches_dir = RESEARCH_DIR / "batches"
            batches_dir.mkdir(parents=True, exist_ok=True)
            stamp = dt.datetime.now(dt.UTC).strftime("%Y%m%d_%H%M%S")
            archive_path = batches_dir / f"batch_ingested_{stamp}_{uuid.uuid4().hex[:6]}.json"
            archive_doc: dict[str, Any] = {
                "batchMeta": batch_meta or {"parametricCell": "MANUAL", "generatedAt": utc_now_iso()},
                "candidates": res["addedCandidates"],
            }
            if planned_ents:
                archive_doc["entities"] = planned_ents
            if planned_links:
                archive_doc["links"] = planned_links
            atomic_write_text(archive_path, json.dumps(archive_doc, ensure_ascii=False, indent=2) + "\n")
            db._LAST_BATCH_SIG = db._batches_signature()
        affected = len(res["addedCandidates"]) + len(res["entitiesUpserted"]) + int(res["linksUpsertedCount"] or 0)
        agent_run = db.record_agent_run(
            actor=db.normalize_actor(actor, default="founder"),
            action="onboard",
            dry_run=False,
            affected_count=affected,
            summary=(
                f"Onboarded {len(res['addedCandidates'])} ideas, {len(res['entitiesUpserted'])} entities, "
                f"{res['linksUpsertedCount']} links (humanVerified={is_human_verified})."
            ),
            details={
                "addedIdeaIds": [c["id"] for c in res["addedCandidates"][:30]],
                "entitiesCount": len(res["entitiesUpserted"]),
                "linksCount": res["linksUpsertedCount"],
                "humanVerified": is_human_verified,
            },
        )
        db.backup_db(BACKUPS_DIR)

    cursor_out = None
    if advance_cursor:
        extra_cells: list[str] = []
        for c in res.get("addedCandidates", []):
            pc = str(c.get("parametricCell") or "").strip()
            if pc and pc not in extra_cells:
                extra_cells.append(pc)
        cursor_out = advance_research_cursor(
            str(batch_meta.get("parametricCell") or ""),
            extra_cells=extra_cells,
        )

    return {
        "ok": True,
        "dryRun": False,
        "addedCount": len(res["addedCandidates"]),
        "added": [
            {
                "id": c["id"],
                "name": c["name"],
                "ideaKind": c.get("ideaKind", "product"),
                "parametricCell": c.get("parametricCell", "MANUAL"),
                "limitStatus": c.get("limitStatus", "IN_LIMITS"),
                "limitReasons": c.get("limitReasons", []),
            }
            for c in res["addedCandidates"]
        ],
        "entitiesCount": len(res["entitiesUpserted"]),
        "entities": res["entitiesUpserted"],
        "linksCount": res["linksUpsertedCount"],
        "resourcesUpsertedCount": res.get("resourcesUpsertedCount", 0),
        "resourceLinksCount": res.get("resourceLinksCount", 0),
        "skippedDuplicates": res["skippedDuplicates"],
        "errors": [],
        "totalCandidates": res["totalCandidates"],
        "totalEntities": res["totalEntities"],
        "cursorAdvanced": bool(cursor_out),
        "agentRun": agent_run,
    }


def ingest_batch_payload(
    payload: Any,
    advance_cursor: bool = False,
    archive_file: bool = True,
    dry_run: bool = False,
    enforce_resources: bool | None = None,
    human_verified: bool = False,
    actor: str = "founder",
) -> dict[str, Any]:
    """Ingest idea batch (with optional co-bundled entities[] and links[])."""
    return onboard_payload(
        payload,
        advance_cursor=advance_cursor,
        archive_file=archive_file,
        dry_run=dry_run,
        allow_empty_candidates=False,
        enforce_resources=enforce_resources,
        human_verified=human_verified,
        actor=actor,
    )


def ingest_entities_payload(payload: Any, dry_run: bool = False) -> dict[str, Any]:
    """Validate and ingest standalone ecosystem entities[] and links[] (supports dry_run)."""
    meta = meta_loader.load_meta_bundle()
    validated = meta_loader.validate_entity_payload(payload, meta=meta)
    plan = _plan_and_validate_bundle(
        validated["entities"],
        [],
        validated["links"],
        validated["errors"],
    )
    if not plan["ok"]:
        return {
            "ok": False,
            "dryRun": bool(dry_run),
            "error": "; ".join(plan["errors"]),
            "errors": plan["errors"],
            "entitiesCount": 0,
            "linksCount": 0,
        }

    planned_ents = plan["plannedEntities"]
    planned_links = plan["plannedLinks"]
    ent_summaries = [{"id": e["id"], "name": e["name"], "role": e["role"]} for e in planned_ents]

    if dry_run:
        return {
            "ok": True,
            "dryRun": True,
            "entitiesCount": len(planned_ents),
            "entities": ent_summaries,
            "linksCount": len(planned_links),
            "links": planned_links,
            "errors": [],
        }

    try:
        res = db.upsert_entities_batch(entities=planned_ents, links=planned_links)
    except ValueError as exc:
        return {
            "ok": False,
            "dryRun": False,
            "error": str(exc),
            "errors": [str(exc)],
            "entitiesCount": 0,
            "linksCount": 0,
        }

    return {
        "ok": True,
        "dryRun": False,
        "entitiesCount": res["entitiesCount"],
        "entities": res["entities"],
        "linksCount": res["linksCount"],
        "links": res["links"],
        "errors": [],
    }


def _read_json_input(path_arg: str) -> Any:
    if path_arg == "-":
        raw_text = sys.stdin.read()
    else:
        raw_text = Path(path_arg).read_text(encoding="utf-8")
    return json.loads(raw_text)


def main() -> None:
    parser = argparse.ArgumentParser(description="Ingest parametric idea, entity, and link batches into Aibo.")
    parser.add_argument("batch_file", nargs="?", help="Path to JSON batch file, or '-' to read from stdin.")
    parser.add_argument("--entities", metavar="FILE", help="Path to standalone entity/link JSON file, or '-' for stdin.")
    parser.add_argument("--dry-run", action="store_true", help="Validate without mutating DB, snapshot, cursor, or backups.")
    parser.add_argument("--advance-cursor", action="store_true", help="Advance research_cursor.json after live ingest.")
    parser.add_argument("--human-verified", action="store_true", help="Mark ingested batch as human-verified (allows verified provenance).")
    parser.add_argument("--actor", default="founder", help="Actor recorded in agent_runs (founder|gemini|antigravity|local_gemma).")
    args = parser.parse_args()

    if not args.batch_file and not args.entities:
        print(json.dumps({"ok": False, "error": "Provide a batch_file or --entities <file>."}))
        sys.exit(1)

    target_arg = args.entities or args.batch_file
    try:
        payload = _read_json_input(target_arg)
    except Exception as exc:
        print(json.dumps({"ok": False, "error": f"Failed to read/parse JSON: {exc}"}))
        sys.exit(1)

    if args.entities:
        result = ingest_entities_payload(payload, dry_run=args.dry_run)
    else:
        should_archive = args.batch_file == "-" or Path(args.batch_file).resolve().parent != (RESEARCH_DIR / "batches").resolve()
        has_candidates = isinstance(payload, list) or (isinstance(payload, dict) and "candidates" in payload)
        if has_candidates:
            result = ingest_batch_payload(
                payload,
                advance_cursor=args.advance_cursor,
                archive_file=should_archive,
                dry_run=args.dry_run,
                human_verified=args.human_verified,
                actor=args.actor,
            )
        else:
            result = onboard_payload(
                payload,
                advance_cursor=args.advance_cursor,
                archive_file=should_archive,
                dry_run=args.dry_run,
                allow_empty_candidates=True,
                human_verified=args.human_verified,
                actor=args.actor,
            )

    print(json.dumps(result, ensure_ascii=False, indent=2))
    if not result.get("ok"):
        sys.exit(1)


if __name__ == "__main__":
    main()
