# Aibo Meta Layer (`meta/`)

This directory is the **single machine-readable source of truth** for Aibo rules, constraints, scoring rubrics, coherence policies, ecosystem rules, taxonomy, and onboarding schemas.

Both the Python backend (`meta_loader.py`, `db.py`, `server.py`, `research/ingest_ideas.py`, `scripts/local_hygiene.py`), the JavaScript frontend (`engine.js`, `atlas.js`, `ecosystem.js`, `app.js`), and external agents consume these files directly.

## Directory Index

| File | Purpose |
| :--- | :--- |
| `founder_constraints.json` | Configurable currency display, founder profile defaults, calibrator options, profile mismatch rules, capital breach curve, budget tranches, unit economics defaults, and resource reconciliation policy. |
| `knockouts.json` | Hard knockouts (`K1-K5`) and `IN_LIMITS` vs `OUT_OF_LIMITS` classification policy (`limitPolicy`). |
| `rubric.json` | 9 weighted scoring criteria (100 pts), `L0-L4` evidence tiers, Mom-Test `>=2/3` gate, buyer stages, focus-ratio weights, verdict policies, and deterministic scoring heuristics. |
| `coherence_rules.json` | 8 Adversarial Coherence Audit tensions (`ca-1..ca-8`), 5 cognitive safeguards, 5 circuit-breaker questions, and 3 outreach templates. |
| `ecosystem_rules.json` | Entity roles (`Supplier`, `Vendor`, `Distributor`, `Buyer`, `Integrator`), 5-scale scoring dimensions, weight presets, integration sequence templates, and cluster rules. |
| `taxonomy.json` | 8 tracks + track clusters, 108-cell/288-cell parametric matrix (`L01-L12` x `A1-A8` x `G1-G3`), orthogonal tag definitions, declarative semantic clusters, and Atlas 2D/6D axis definitions. |
| `narrative_policy.json` | Self-contained plain-English narrative thresholds and `THIN_NARRATIVE` coherence rule. |
| `capabilities.json` | Machine-readable service manifest, participant role matrix, HTTP endpoints, CLI scripts, and MCP tools. |
| `schemas/idea_batch.schema.json` | Draft 2020-12 JSON Schema for onboarding ideas with optional co-bundled entities and links. |
| `schemas/entity_batch.schema.json` | Draft 2020-12 JSON Schema for onboarding ecosystem entities and links. |
