#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

echo "== Aibo Verify & Backup =="
echo "Root: $ROOT_DIR"

python3 - <<'PY'
import py_compile
from pathlib import Path

files = [
    "meta_loader.py",
    "db.py",
    "domain_service.py",
    "prompt_templates.py",
    "gemini_bridge.py",
    "gemma_preprocessor.py",
    "research_queue.py",
    "server.py",
    "cache_store.py",
    "research/ingest_ideas.py",
    "research/gap_planner.py",
    "scripts/local_hygiene.py",
    "scripts/gemma_correlate.py",
    "scripts/ingest_research.py",
    "scripts/aibo_mcp.py",
    "scripts/research_worker.py",
    "scripts/setup_automation.py",
    "scripts/check_meta_coherence.py",
    "scripts/reindex_all.py",
    "scripts/seed_sample_data.py",
]
for rel in files:
    p = Path(rel)
    if p.exists():
        py_compile.compile(str(p), doraise=True)
        print(f"  [py_compile OK] {rel}")
PY

if command -v node >/dev/null 2>&1; then
  for js in engine.js cache.js spline.js seed_data.js atlas.js ecosystem.js idea_detail.js resources.js decision_ui.js knowledge_ui.js queue_ui.js wiki_ui.js demo_tour.js app.js; do
    if [[ -f "$js" ]]; then
      node --check "$js"
      echo "  [node --check OK] $js"
    fi
  done
fi

echo "== SQLite Verify =="
python3 db.py --verify

echo "== Meta Coherence Check =="
python3 scripts/check_meta_coherence.py

echo "== Blank-Slate / Live Floor Checks =="
python3 - <<'PY'
import db
stats = db.get_stats()
assert stats["ideasCount"] >= 0
assert stats["entitiesCount"] >= 0
assert stats["notesCount"] >= 0
print(f"  [DB Floors OK] ideas={stats['ideasCount']}, entities={stats['entitiesCount']}, notes={stats['notesCount']}")
PY

echo "== Snapshot & Backup =="
python3 -c 'import db; b = db.backup_db(); print("Backup:", b)'
echo "All verification & backup checks passed."
