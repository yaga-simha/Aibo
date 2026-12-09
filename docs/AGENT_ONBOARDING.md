# Agent Onboarding Guide — Aibo

Follow this protocol whenever an AI research agent, CLI pipeline, or MCP client captures thoughts, generates candidate batches, ingests Gemini research, logs field signals, or runs offline Gemma correlation.

See [AGENT_AND_API_REFERENCE.md](AGENT_AND_API_REFERENCE.md) for full HTTP endpoints & formulas, and [USE_CASES_AND_RECIPES.md](USE_CASES_AND_RECIPES.md) for scenario playbooks.

## 1. Inspect Live Workspace Capabilities First
- Via HTTP: `GET http://127.0.0.1:8790/api/capabilities` or `GET http://127.0.0.1:8790/api/decision/state`
- Via 6D Gap Planner: `python3 research/gap_planner.py --count 20 --shards 4 --format markdown`
- Via MCP (`scripts/aibo_mcp.py`): call `vos_get_capabilities` (plus `vos_query_ideas`, `vos_get_idea_dossier`, `vos_log_belief_update`, `vos_log_buyer_signal`, `vos_get_agent_runs`)

## 2. Two Ingestion Channels (Choose the Right Schema)
1. **Interactive Gemini Research & Synthesis (`v1.0` / `v1.1`):**
   - Schema: [meta/schemas/gemini_research_response.schema.json](../meta/schemas/gemini_research_response.schema.json) & [GEMINI_GEM_PROMPT.md](../GEMINI_GEM_PROMPT.md).
   - Endpoints: `GET /api/gemini/prompt`, `POST /api/gemini/prompt/thoughts`, `POST /api/gemini/prompt/patterns` → `POST /api/gemini/preview` → `POST /api/gemini/commit`.
2. **Structured Multi-Idea Batch Onboarding:**
   - Schema: [meta/schemas/idea_batch.schema.json](../meta/schemas/idea_batch.schema.json) (mirrored in [specs/03_IDEA_OUTPUT_JSON_SCHEMA.json](../specs/03_IDEA_OUTPUT_JSON_SCHEMA.json)).
   - Use the currency configured in [meta/founder_constraints.json](../meta/founder_constraints.json) (default `USD`, `$`).
   - Provide plain-English narratives (`dossier.problemSolved`, `dossier.solutionDetail`, `dossier.physicalForm`, `dossier.customerWorkflow`, `dossier.replaces`) per `meta/narrative_policy.json`.
   - Whenever `econ.capex > 0`, provide itemized `resources.capexItems[]`; whenever `econ.landedBom > 0`, provide itemized `resources.bomItems[]` using currency-neutral keys (`unitCost`, `lineTotal`, `salvagePct`, `category`).
   - Co-bundle buyers/vendors in `entities[]` and connect them via `links[]`.

## 3. Dry-Run & Ingest Commands
```bash
# Validate strictly without touching SQLite
python3 research/ingest_ideas.py my_batch.json --dry-run --actor gemini

# Ingest into SQLite + archive copy into research/batches/
python3 research/ingest_ideas.py my_batch.json --advance-cursor --actor gemini
```

## 4. Run Local Gemma Correlation After Ingest (16GB Mac Ready)
```bash
python3 scripts/gemma_correlate.py --profile compact_16gb --dry-run
# Apply DECISION audit notes, or materialize synergies into Cross-Links:
python3 scripts/gemma_correlate.py --profile compact_16gb --apply --from-report data/hygiene_report.json --apply-correlations --actor local_gemma
curl -s -X POST http://127.0.0.1:8790/api/links/sync-gemma
```
