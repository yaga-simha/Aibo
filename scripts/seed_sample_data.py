#!/usr/bin/env python3
"""
Aibo — Sample Decision Dataset Seeder & Blank-Slate Reset Tool
Usage:
  python3 scripts/seed_sample_data.py --apply   # Load realistic 4-entity sample dataset
  python3 scripts/seed_sample_data.py --reset   # Reset workspace back to clean 0-record blank slate
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

SCRIPT_DIR = Path(__file__).resolve().parent
APP_DIR = SCRIPT_DIR.parent
sys.path.insert(0, str(APP_DIR))

import db  # noqa: E402
import domain_service  # noqa: E402


def main() -> int:
    parser = argparse.ArgumentParser(description="Seed realistic 4-entity sample decision data or reset to blank slate.")
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--apply", action="store_true", help="Load data/sample_decision_seed.json into SQLite + snapshot.")
    group.add_argument("--reset", action="store_true", help="Reset SQLite + snapshot to 0-record blank slate.")
    parser.add_argument("--actor", default="founder", help="Actor attribution recorded in agent_runs.")
    args = parser.parse_args()

    if args.reset:
        db.reset_to_seed()
        print(json.dumps({"ok": True, "mode": "blank_slate_reset", "stats": db.get_stats()}, indent=2))
        return 0

    ds = domain_service.seed_sample_dataset(actor=args.actor)
    print(
        json.dumps(
            {
                "ok": True,
                "mode": "sample_seeded",
                "opportunitiesCount": len(ds["opportunities"]),
                "graveyardCount": len(ds["graveyard"]),
                "evidenceCount": len(ds["evidenceLedger"]),
                "validationBetsCount": len(ds["validationBets"]),
                "stats": ds["stats"],
            },
            indent=2,
        )
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
