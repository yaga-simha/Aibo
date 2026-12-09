# Data Safety Contract

All automated tools, UI actions, and external agents operating on **Aibo** must enforce these invariants:

1. **Non-Destructive Audits**: Local Gemma correlation (`scripts/local_hygiene.py`, `scripts/gemma_correlate.py`, `POST /api/hygiene/apply`) never deletes candidates or overwrites founder notes. Findings are attached strictly as idempotent `DECISION` audit notes.
2. **Atomic Persistence & Snapshots**: SQLite mutations run inside WAL transactions with `db.backup_db()` and atomic `data/aibo_snapshot.json` export.
3. **Strict Batch Validation**: `research/ingest_ideas.py` and `POST /api/ingest` validate schemas (`meta/schemas/idea_batch.schema.json`), reconcile itemized resources against `econ`, check semantic near-duplicates, and reject malformed payloads before touching SQLite.
4. **Provenance Discipline**: Automated batches default to `dataProvenance="ai_ballpark"` and `deskPriceVerified=false` unless `humanVerified=true` is explicitly authorized.
5. **Audit Trail (`agent_runs`)**: Every write action (`onboard`, `belief_update`, `buyer_signal`, `hygiene_apply`, `update_idea`) records an append-only row in `agent_runs` attributed to one of `["founder", "gemini", "antigravity", "local_gemma"]`.
