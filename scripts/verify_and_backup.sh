#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

RUN_TYPECHECK=0
for arg in "$@"; do
  if [[ "$arg" == "--typecheck" ]]; then
    RUN_TYPECHECK=1
  fi
done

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
    "scripts/aibo_ops.py",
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
  for js in icons.js engine.js cache.js spline.js seed_data.js atlas.js ecosystem.js idea_detail.js resources.js decision_ui.js knowledge_ui.js queue_ui.js wiki_ui.js demo_tour.js app.js; do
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

echo "== Python Unit Tests (Zero-Warning Gate) =="
python3 -W error -m unittest discover -s tests -v

if command -v node >/dev/null 2>&1; then
  echo "== JS Parity, Module & UI Contract Tests =="
  node tests/test_engine_parity.mjs
  node tests/test_js_modules.mjs
  node tests/test_ui_contracts.mjs >/dev/null
  echo "  [Node suites OK] parity + js_modules + ui_contracts"
fi

if [[ "$RUN_TYPECHECK" -eq 1 ]]; then
  echo "== Static Lint & Type Checks (--typecheck) =="
  uvx ruff check .
  uvx pyright
  npx -y typescript@latest --noEmit -p tsconfig.core.json
  npx -y typescript@latest --noEmit -p jsconfig.json
  echo "  [Static checks OK] ruff + pyright + typescript"
fi

echo "== Shell Scripts Syntax Check =="
bash -n start.sh scripts/aibo_ctl.sh scripts/verify_and_backup.sh
echo "  [bash -n OK] start.sh, scripts/aibo_ctl.sh, scripts/verify_and_backup.sh"

echo "== Live-Site Ops Doctor =="
python3 scripts/aibo_ops.py doctor --skip-http

echo "== Snapshot & Backup =="
python3 -c 'import db; b = db.backup_db(); print("Backup:", b)'
echo "All verification & backup checks passed."
