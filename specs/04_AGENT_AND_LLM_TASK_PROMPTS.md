# 04 // Agent & Local LLM Task Prompts

## A. Frontier Research Batch Prompt (Template)
> Read `docs/AGENT_ONBOARDING.md`, `meta/schemas/idea_batch.schema.json`, and inspect `python3 research/gap_planner.py --count 10 --shards 2`.
> Generate 10 verifiable venture candidates targeting sparse 6D Atlas cells, complete with realistic USD economics (`sellPrice`, `landedBom`, `capex`, `initialInventory`), itemized `resources.capexItems[]` & `resources.bomItems[]`, co-bundled `entities[]` + `links[]`, and source URLs.
> Validate via `python3 research/ingest_ideas.py batch.json --dry-run --actor gemini` before ingesting.

## B. Local Gemma Correlation CLI / API Workflow
Run semantic clustering, cross-idea synergy discovery, resource canonicalization, and dynamic knockout pre-screening completely offline via Ollama:

```bash
# 1. Verify local Ollama daemon + embeddinggemma + gemma4 models
python3 scripts/gemma_correlate.py --status-only

# 2. Compute correlations & wedges (dry-run writes data/hygiene_report.json)
python3 scripts/gemma_correlate.py --wedges 8 --corr-threshold 0.72 --dup-threshold 0.88

# 3. Apply reviewable DECISION audit notes into SQLite
python3 scripts/gemma_correlate.py --apply --from-report data/hygiene_report.json --apply-correlations --actor local_gemma
```

Or via HTTP:
- `GET http://127.0.0.1:8790/api/gemma/status`
- `POST http://127.0.0.1:8790/api/gemma/correlate`
- `POST http://127.0.0.1:8790/api/hygiene/apply`
