# Aibo — Agent Operating Guide

This workspace is a local-first **Aibo (Partner #1 · Entrepreneur Brain-to-Business OS)** governed declaratively by `meta/*.json` and persisted in SQLite (`data/aibo.db`).

Deep specifications & contracts:
- [docs/AGENT_AND_API_REFERENCE.md](docs/AGENT_AND_API_REFERENCE.md) — Complete REST endpoints, SQLite tables, 20 MCP tools (stdio + Streamable HTTP `/mcp`), Dual-Lane Research Queue, exact MCDA/VoI/break-even formulas, and invariants.
- [docs/USE_CASES_AND_RECIPES.md](docs/USE_CASES_AND_RECIPES.md) — 10 end-to-end recipes for founders and autonomous agents.
- [docs/AGENT_ONBOARDING.md](docs/AGENT_ONBOARDING.md) — Batch JSON onboarding schema & local Gemma CLI workflows.
- [SPEC.md](SPEC.md) — Full product architecture & 6-entity specification.

## Core Operating Rules for AI Agents
1. **Meta Is Single Source of Truth:** Inspect [meta/README.md](meta/README.md) and `GET /api/capabilities` (or MCP `vos_get_capabilities`) before generating batches or scoring changes. Never hardcode currency (`USD` default), budget ceilings, or knockout gates.
2. **Dry-Run Before Mutating:**
   - Batch onboarding: `python3 research/ingest_ideas.py <batch.json> --dry-run --actor gemini`
   - Gemini research payloads: test via `POST /api/gemini/preview` before `POST /api/gemini/commit` (supports `schema_version` `1.0` & `1.1`).
3. **Attribution (`actor`):** Pass valid actor identifiers (`founder`, `gemini`, `antigravity`, `local_gemma`) via CLI `--actor`, HTTP `X-Aibo-Actor` header, or MCP tool args.
4. **Hard Domain Invariants:**
   - Never kill an opportunity (`POST /api/decision/opportunities/<id>/kill`) without a non-empty `kill_reason`.
   - Never fabricate `source_url` for `Verified` evidence claims.
   - Maintain `maxDiff: 0` parity between `meta_loader.py` and `engine.js` whenever scoring/constraint logic changes.
   - Keep `data/seed_data.json` strictly `0`-record blank-slate and free of any personal/regional leakage (`tests/test_blank_slate_and_sanitization.py`).
5. **Local Gemma Offline Correlation (16GB MacBook Pro Ready):**
   ```bash
   python3 scripts/gemma_correlate.py --profile compact_16gb --dry-run
   # Or POST /api/gemma/correlate on http://127.0.0.1:8790
   ```
6. **Dual-Lane Autonomous Research Queue:**
   - Primary lane (`target_runner="gemini_app"`): jobs are persisted in SQLite (`research_jobs`) and mirrored to `outbox/pending/<job_id>__<slug>.md` + `outbox/QUEUE_INDEX.md`. Results dropped in `inbox/` with matching `job_id` are auto-ingested via `scripts/ingest_research.py`.
   - Secondary lane (`target_runner="antigravity"` / `"any"`): Antigravity Scheduled Automation or `python3 scripts/research_worker.py --once` claims jobs via MCP (`aibo_claim_next_research_job`), consults mid-research via `aibo_*` tools, and commits via `aibo_submit_research_result` (Full Auto-Commit with alert badges; NEVER auto-kills an opportunity).
   - Setup & status: `python3 scripts/setup_automation.py --status`
7. **Preserve Existing Data:** Never delete user thoughts, ideas, notes, buyers, or ledger rows autonomously; hygiene audits attach append-only `DECISION` notes.

## Quick Verification
```bash
python3 scripts/check_meta_coherence.py
node tests/test_engine_parity.mjs
python3 -W default -m unittest discover -s tests -v
node tests/test_ui_contracts.mjs
python3 scripts/aibo_mcp.py --self-test
python3 scripts/research_worker.py --self-test
```
