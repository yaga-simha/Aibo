#!/usr/bin/env python3
"""
Aibo — Full Re-Evaluation & Resource/Tag Reindex Script
Re-runs meta_loader evaluation, tags, semanticCluster, and resource ledger across all
stored candidates (safe no-op on 0-idea blank-slate databases).
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Any

SCRIPT_DIR = Path(__file__).resolve().parent
APP_DIR = SCRIPT_DIR.parent
sys.path.insert(0, str(APP_DIR))

import db  # noqa: E402
import meta_loader  # noqa: E402


def reindex_all(dry_run: bool = False) -> dict[str, Any]:
    meta = meta_loader.load_meta_bundle()
    state = db.read_state_readonly() if dry_run else db.get_full_state()
    profile = state.get("profile") or meta_loader.get_default_profile(meta)
    buyers = state.get("buyers") or []
    exps = state.get("experiments") or []
    candidates = state.get("candidates") or []

    updated = 0
    for cand in candidates:
        ev = meta_loader.evaluate_candidate(cand, profile=profile, meta=meta, buyers=buyers, experiments=exps)
        tags, cluster = meta_loader.derive_tags_and_cluster(cand, eval_info=ev, meta=meta)
        cand["limitStatus"] = ev["limitStatus"]
        cand["limitReasons"] = ev["limitReasons"]
        cand["tags"] = tags
        cand["semanticCluster"] = cluster
        cand["resources"] = meta_loader.normalize_idea_resources(cand, meta=meta)
        updated += 1

    if not dry_run:
        state["candidates"] = candidates
        db.save_full_state(state)
        db.backup_db()

    return {
        "ok": True,
        "dryRun": bool(dry_run),
        "reindexedIdeasCount": updated,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="Re-evaluate all ideas & resources against active meta/*.json rules.")
    parser.add_argument("--dry-run", action="store_true", help="Compute reindex preview without mutating SQLite.")
    args = parser.parse_args()
    res = reindex_all(dry_run=args.dry_run)
    print(json.dumps(res, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
