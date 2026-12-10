# Aibo — Agent Operating Guide

This workspace is a local-first **Aibo (Partner #1 · Entrepreneur Brain-to-Business OS)** governed declaratively by `meta/*.json` and persisted in SQLite (`data/aibo.db`).

Deep specifications & contracts:
- [WIKI.md](WIKI.md) — Complete 16-chapter universal reference manual (architecture, math, composable revenue circuits, autonomous circuit synthesis, cash-conversion engineering, chaos simulation, portfolio launch sequencing, calibration & blueprint templates, UI, Cytoscape 4-mode canvas, Dual-Lane Gemini v1.5, Local Gemma, REST API, 32 MCP tools, creative playbooks, known gaps, and troubleshooting).
- [docs/AGENT_AND_API_REFERENCE.md](docs/AGENT_AND_API_REFERENCE.md) — Complete REST endpoints, SQLite tables, 32 MCP tools (stdio + Streamable HTTP `/mcp`), Dual-Lane Research Queue (including Auto-Pilot Rule 4 circuit-defect scanning), exact MCDA/VoI/break-even/circuit-continuity/CCC/reverse-synthesis/shock/sequence/variance formulas, and invariants.
- [docs/USE_CASES_AND_RECIPES.md](docs/USE_CASES_AND_RECIPES.md) — 10 end-to-end recipes for founders and autonomous agents.
- [docs/OPERATIONS_AND_DEPLOYMENT.md](docs/OPERATIONS_AND_DEPLOYMENT.md) — Live Site Operations (`scripts/aibo_ops.py`, `scripts/aibo_ctl.sh`), state recovery playbooks, and deployment templates.
- [docs/AGENT_ONBOARDING.md](docs/AGENT_ONBOARDING.md) — Batch JSON onboarding schema & local Gemma CLI workflows.
- [SPEC.md](SPEC.md) — Full product architecture, composable revenue circuits & 6-entity specification.

## Core Operating Rules for AI Agents
1. **Meta Is Single Source of Truth:** Inspect [meta/README.md](meta/README.md) and `GET /api/capabilities` (or MCP `vos_get_capabilities`) before generating batches or scoring changes. Never hardcode currency (`USD` default), budget ceilings, or knockout gates. Use the unified 9 canonical lifecycle stages (`discovery`, `sourcing`, `prototype`, `build`, `pilot`, `fulfillment`, `distribution`, `finance`, `support`; legacy aliases `validation -> pilot`, `sales -> distribution`).
2. **Dry-Run Before Mutating:**
   - Batch onboarding: `python3 research/ingest_ideas.py <batch.json> --dry-run --actor gemini`
   - Gemini research payloads: test via `POST /api/gemini/preview` before `POST /api/gemini/commit` (supports `schema_version` `1.0`–`1.5`).
   - Resource/sub-idea swaps: preview via `POST /api/stage-assignments/<id>/swap/preview` (`simulate_circuit_swap`) before mutating.
   - Working-capital & cash-cycle scenarios: simulate via `POST /api/ideas/<id>/cash-cycle/simulate` (`simulate_cash_conversion_cycle`) before changing payment terms.
3. **Attribution (`actor`):** Pass valid actor identifiers (`founder`, `gemini`, `antigravity`, `local_gemma`) via CLI `--actor`, HTTP `X-Aibo-Actor` header, or MCP tool args.
4. **Hard Domain Invariants:**
   - Never kill an opportunity (`POST /api/decision/opportunities/<id>/kill`) without a non-empty `kill_reason`. Kill-to-Salvage (`_salvage_opportunity_assets`) non-destructively transitions stage assignments to `'salvaged'` (preserving `pre_salvage_status`) and tags linked resources/verified capabilities/sub-ideas with `salvaged_from:<opp_id>`; `POST /api/decision/opportunities/<id>/restore` (or un-killing via `POST /api/decision/opportunities`) reverses salvage losslessly.
   - Never fabricate `source_url` for `Verified` evidence claims.
   - Maintain `maxDiff: 0` parity between `meta_loader.py` and `engine.js` whenever scoring, constraint, circuit-continuity, reverse-circuit synthesis, or 90-day CCC simulation logic changes.
   - **DAG Acyclicity:** Never introduce circular idea-as-a-resource composition (`assignee_type='idea'`, `member_type='idea'`, or `circuit_flows` across ideas); `detect_idea_dag_cycle` / `find_idea_cycle_path` rejects cycles deterministically.
   - Keep `data/seed_data.json` strictly `0`-record blank-slate and free of any personal/regional leakage (`tests/test_blank_slate_and_sanitization.py`).
5. **Local Gemma Offline Correlation (16GB MacBook Pro Ready):**
   ```bash
   python3 scripts/gemma_correlate.py --profile compact_16gb --dry-run
   # Or POST /api/gemma/correlate on http://127.0.0.1:8790
   ```
6. **Dual-Lane Autonomous Research Queue (with Auto-Pilot Rule 4):**
   - Primary lane (`target_runner="gemini_app"`): jobs are persisted in SQLite (`research_jobs`) and mirrored to `research_bridge/outbox/pending/<job_id>__<slug>.md` + `research_bridge/outbox/QUEUE_INDEX.md`. Mount only `research_bridge/` in Gemini Mac App; results dropped in `research_bridge/inbox/` with matching `job_id` are auto-ingested via `scripts/ingest_research.py`.
   - Secondary lane (`target_runner="antigravity"` / `"any"`): Antigravity Scheduled Automation or `python3 scripts/research_worker.py --once` claims jobs via MCP (`aibo_claim_next_research_job`), consults mid-research via `aibo_*` tools (32 MCP tools total), and commits via `aibo_submit_research_result` (Full Auto-Commit with alert badges; NEVER auto-kills an opportunity).
   - Auto-Pilot Rule 4 (`autoEnqueueCircuitDefects`, `circuitDefectLimit` default `3`): scans active ideas for `spofFuses`, `OPEN_NO_DEMAND`, and `CASH_STALLED` defects with targeted `focusNodeKey`/`focusSubgraphKeys`, respecting `maxJobsPerDay` and cooldowns.
   - Setup & status: `python3 scripts/setup_automation.py --status`
7. **Preserve Existing Data:** Never delete user thoughts, ideas, notes, buyers, or ledger rows autonomously; hygiene audits attach append-only `DECISION` notes.
8. **Phase 4 Resilience, Sequencing & Circuit Calibration:**
   - **Chaos & Failover Simulation:** Simulate node failures, cost spikes, or latency shocks (`shockType`: `offline | cost_spike | latency_shock`) via `POST /api/resources/shock-simulate` (or MCP `aibo_simulate_node_shock`) and apply `equivalenceClassId` failover swaps via `POST /api/resources/shock-apply-failover` (`nodeType`, `nodeId`, optional `assignmentIds`).
   - **Portfolio Launch Sequencing:** Schedule capital- and resource-constrained launch waves (`horizonMonths`, `maxConcurrentIdeas`, `reinvestSurplus`) via `POST /api/portfolio/sequence-plan` (or MCP `aibo_plan_portfolio_sequence`).
   - **Modeled-vs.-Actual Calibration:** Log verified RFQ/invoice quotes (`actualUnitCost`, `actualLeadDays`, `actualSourceNote`, `actualVerifiedAt`) via `POST /api/stage-assignments/<id>/actuals` (or MCP `aibo_log_circuit_actuals_and_variance`) and check drift via `GET /api/ideas/<id>/variance`.
   - **Blueprint Templates & Portable Packs:** Instantiate `meta/circuit_templates.json` (`GET /api/circuits/templates`, `POST /api/circuits/from-template`) and exchange `circuit_pack_1.0` bundles (`GET /api/ideas/<id>/circuit/export`, `POST /api/circuits/import`).

## Browser & Display Support Policy
- **Modern / latest browsers only — zero legacy fallbacks or polyfills** (`@layer`, native `light-dark()`, `color-mix(in oklab, ...)`, `interpolate-size: allow-keywords`, `@starting-style` + `overlay`, `document.startViewTransition()`, `@container`). Do not introduce `@supports not` blocks, JS dialog-exit shims, or vendor-prefixed legacy workarounds.
- **Primary displays:** 14–17" Retina/2K laptops at 125% scaling (`~1210px`), 21–32" 2K/4K external monitors & 65–70" 4K TVs (`>=1920px`), and 8.3–13" iPads (`744–1024px` portrait). Phone screens (`<=540px`) are optional zero-overflow fallbacks.
- **Modular Zero-Build CSS (`style.css` + `styles/*.css`):** `style.css` is a 14-line `@layer` + `@import` manifest (`tokens, base, layout, components, charts, views, overlays, responsive, motion`) loading 12 stylesheets under `styles/` (`tokens.css`, `base.css`, `shell.css`, `components.css`, `charts.css`, `view-overview.css`, `view-atlas.css`, `view-tasks-eco.css`, `view-knowledge.css`, `view-telemetry-wiki.css`, `overlays-motion.css`, `responsive.css`). Keep **all** color literals inside `styles/tokens.css` (0 hardcoded hex/rgba in the other 11 files), preserve the `>= 11px` `--text-2xs` floor (zero inline `<11px` text), preserve `::details-content` smooth disclosure drawers (`.dossier-drawer`, `.telemetry-drawer`, `.limits-leverage-drawer`, `.graveyard-details`, `.atlas-insp-more`, `.thought-composer-more`), and enforce WCAG 2.1 AA contrast (`>=4.5:1` text/accents, `>=3.0:1` `--border-control`).
- **Vector Icon Kit (`icons.js`):** Zero-dependency UMD 59-icon Lucide-style 24×24 stroke SVG kit (`window.AiboIcons` & `module.exports`, Node `vm`-safe). Use `AiboIcons?.svg(name, { size, className })` instead of raw OS emojis across `index.html` and all UI JS modules (verified by `tests/test_ui_contracts.mjs`).
- **Offline Interactive Circuit Canvas (`circuit_graph.js` + `assets/vendor/`):** Vendored Cytoscape.js + Dagre + `cytoscape-dagre` (`window.VentureCircuitGraph`) powering the 4-mode canvas (`Circuit Flow`, `Ecosystem Constellation`, `Feasibility Quadrants`, `Single-Idea Circuit Focus`), Floating Action Pill Bar, `#kgNodeDrawer`, direct edge wiring, and persistent `canvas_layouts`.

## Quick Verification
```bash
python3 scripts/check_meta_coherence.py
node tests/test_engine_parity.mjs
python3 -W error -m unittest discover -s tests -v
node tests/test_ui_contracts.mjs
node tests/test_js_modules.mjs
uvx ruff check .
uvx pyright
npx -y typescript@latest --noEmit -p tsconfig.core.json
npx -y typescript@latest --noEmit -p jsconfig.json
python3 scripts/aibo_mcp.py --self-test
python3 scripts/research_worker.py --self-test
```
