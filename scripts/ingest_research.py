#!/usr/bin/env python3
"""
CLI Research Ingestion & Watched ./research_bridge/inbox/ Folder Runner for Aibo.
Usage:
  python3 scripts/ingest_research.py path/to/response.json [--dry-run] [--actor gemini]
  python3 scripts/ingest_research.py --watch-once [--inbox ./research_bridge/inbox] [--actor gemini]
"""

from __future__ import annotations

import argparse
import json
import re
import shutil
import sys
import time
from pathlib import Path
from typing import Any

SCRIPT_DIR = Path(__file__).resolve().parent
APP_DIR = SCRIPT_DIR.parent
if str(APP_DIR) not in sys.path:
    sys.path.insert(0, str(APP_DIR))

import db  # noqa: E402
import gemini_bridge  # noqa: E402
import research_queue  # noqa: E402

DEFAULT_INBOX_DIR = APP_DIR / "research_bridge" / "inbox"
_JOB_ID_RX = re.compile(r"\b(job-[a-f0-9]{6,16})\b", flags=re.IGNORECASE)


def _extract_job_id(src_path: Path, raw_text: str) -> str | None:
    """Detect Aibo research_jobs ID from JSON payload, YAML frontmatter, or filename."""
    try:
        parsed, _ = gemini_bridge.extract_json_block(raw_text)
        if isinstance(parsed, dict):
            jid = str(parsed.get("job_id") or "").strip()
            if jid:
                return jid
    except Exception:
        pass

    fm_match = re.search(r"^\s*job_id\s*:\s*[\"']?([a-zA-Z0-9_-]+)[\"']?\s*$", raw_text[:1200], flags=re.MULTILINE)
    if fm_match:
        return fm_match.group(1).strip()

    fn_match = _JOB_ID_RX.search(src_path.name)
    if fn_match:
        return fn_match.group(1).lower()
    return None


def process_inbox_once(
    inbox_dir: Path | str = DEFAULT_INBOX_DIR,
    actor: str = "gemini",
) -> dict[str, Any]:
    """Scan inbox_dir/*.json|*.md, validate & commit atomically, and archive into processed/ or failed/."""
    root = Path(inbox_dir)
    processed_dir = root / "processed"
    failed_dir = root / "failed"
    root.mkdir(parents=True, exist_ok=True)
    processed_dir.mkdir(parents=True, exist_ok=True)
    failed_dir.mkdir(parents=True, exist_ok=True)

    processed: list[dict[str, Any]] = []
    failed: list[dict[str, Any]] = []

    candidates = sorted(
        p for p in root.iterdir()
        if p.is_file() and p.suffix.lower() in (".json", ".md", ".txt") and not p.name.startswith(".")
    )

    for src_path in candidates:
        stamp = time.strftime("%Y%m%d_%H%M%S")
        dest_name = f"{stamp}_{src_path.name}"
        try:
            raw_text = src_path.read_text(encoding="utf-8")
            matched_job_id = _extract_job_id(src_path, raw_text)
            matched_job = db.get_research_job(matched_job_id, include_events=False, include_prompt=False) if matched_job_id else None
            if matched_job is not None:
                res = research_queue.submit_job_result(
                    matched_job["id"],
                    raw_text,
                    summary_markdown=raw_text[:4000],
                    actor=actor,
                )
                if not res.get("ok"):
                    raise ValueError("; ".join(str(e) for e in (res.get("errors") or ["Validation failed."])))
            else:
                res = gemini_bridge.ingest_research_payload(raw_text, dry_run=False, actor=actor)
            dest_path = processed_dir / dest_name
            shutil.move(str(src_path), str(dest_path))
            processed.append({
                "file": src_path.name,
                "jobId": matched_job["id"] if matched_job else None,
                "archivedTo": str(dest_path),
                "commitSummary": res.get("commitSummary"),
                "alertsCount": len(res.get("alerts") or []),
            })
        except Exception as exc:
            dest_path = failed_dir / dest_name
            try:
                shutil.move(str(src_path), str(dest_path))
            except Exception:
                pass
            err_report = failed_dir / f"{dest_name}.error.json"
            err_report.write_text(
                json.dumps({"ok": False, "file": src_path.name, "error": str(exc)}, ensure_ascii=False, indent=2),
                encoding="utf-8",
            )
            failed.append({
                "file": src_path.name,
                "archivedTo": str(dest_path),
                "errorReport": str(err_report),
                "error": str(exc),
            })

    return {
        "ok": True,
        "scanned": len(candidates),
        "processedCount": len(processed),
        "failedCount": len(failed),
        "processed": processed,
        "failed": failed,
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Ingest Gemini/agent research outputs into Aibo SQLite")
    parser.add_argument("file", nargs="?", help="Path to a .json, .md, or .txt research output")
    parser.add_argument("--dry-run", action="store_true", help="Validate and preview without modifying SQLite")
    parser.add_argument("--actor", default="gemini", help="Attribution actor (founder|gemini|antigravity|local_gemma)")
    parser.add_argument("--watch-once", action="store_true", help="Scan ./research_bridge/inbox once cleanly and exit")
    parser.add_argument("--inbox", default=str(DEFAULT_INBOX_DIR), help="Inbox directory for --watch-once")
    args = parser.parse_args(argv)

    db.init_db()
    if args.watch_once:
        out = process_inbox_once(args.inbox, actor=args.actor)
        print(json.dumps(out, ensure_ascii=False, indent=2))
        return 0 if out["failedCount"] == 0 else 1

    if not args.file:
        parser.error("Provide a research file path or pass --watch-once.")

    src = Path(args.file)
    if not src.is_file():
        print(json.dumps({"ok": False, "error": f"File not found: {src}"}), file=sys.stderr)
        return 2

    try:
        raw = src.read_text(encoding="utf-8")
        out = gemini_bridge.ingest_research_payload(raw, dry_run=bool(args.dry_run), actor=args.actor)
        print(json.dumps(out, ensure_ascii=False, indent=2))
        return 0
    except Exception as exc:
        print(json.dumps({"ok": False, "error": str(exc)}), file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
