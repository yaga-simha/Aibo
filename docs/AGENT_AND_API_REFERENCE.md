# Agent & API Technical Reference — Aibo v4

> Authoritative backend, REST API, SQLite schema, MCP toolset, and algorithmic contract for **Aibo (Partner #1)**. For the complete 16-chapter universal reference manual, see [../WIKI.md](../WIKI.md). For scenario walkthroughs, see [USE_CASES_AND_RECIPES.md](USE_CASES_AND_RECIPES.md). For system motivation and overview, see [../SPEC.md](../SPEC.md).

---

## 1. System Topology & Source of Truth

| Layer | File(s) | Responsibility |
| :--- | :--- | :--- |
| **Declarative Meta** | `meta/*.json`, `meta/schemas/*.json` | Single source of truth for currency (`USD` `$`), Self-Graph defaults, knockouts (`K1–K5`), 9-criterion rubric, narrative minimums, taxonomy, unified 9 stages (`validation->pilot`, `sales->distribution`), coherence gates, and capability manifest. |
| **Evaluation Parity Engine** | `meta_loader.py`, `engine.js` | Identical deterministic scoring, 3-tier break-even (`OP`, `LIVING`, `SAFE`), `CONSERVATIVE_STRESS`, MCDA, constraint evaluation, VoI queue, **Circuit Continuity Verdicts**, **Shared CapEx Amortization**, **Sequential Fallback Flows**, **DAG Cycle Detection**, **Swap Simulation**, **Reverse-Circuit Synthesis (`synthesize_reverse_circuits_pure` / `score_reverse_circuit_match`)**, and **90-Day Cash-Conversion Cycle (`simulate_cash_conversion_cycle`)** (`maxDiff: 0` enforced by `tests/test_engine_parity.mjs`). |
| **SQLite Persistence** | `db.py` (`data/aibo.db`) | SQLite WAL store, atomic snapshot export (`data/aibo_snapshot.json`), timestamped backups (`data/backups/`), `circuit_flows` & `idea_stage_assignments` (with 7 additive Phase 3 payment-term & `pre_salvage_status` columns), `canvas_layouts`, `update_record_tags()` empty-tag clearing, DAG cycle guard (`detect_idea_dag_cycle`), and `agent_runs` append-only audit log. |
| **Domain Services** | `domain_service.py` | Composable circuit & 6-entity coordination, Thought promotion, Cross-Link graph, Resource & Ecosystem Hub, `synthesize_reverse_circuits()` / `materialize_reverse_circuit()`, `get_idea_cash_cycle()` / `simulate_idea_cash_cycle()`, `compute_portfolio_agency_leverage()`, lossless Kill-to-Salvage & Restore (`kill_opportunity`, `recycle_opportunity`, `get_opportunity_salvage_manifest`, `restore_opportunity`), full-text `search_workspace()`, `derive_idea_from_resources()`, and deterministic `analyze_patterns()`. |
| **Gemini Research Bridge** | `gemini_bridge.py` | Prompt compilation (Gap, Spark Synthesis, Portfolio Patterns), fenced JSON extraction, v1.0–v1.5 schema validation, contradiction detection, preview diffing, and atomic commit. |
| **Local Offline Gemma** | `scripts/local_hygiene.py`, `scripts/gemma_correlate.py` | RAM-aware Ollama host integration (`compact_16gb`, `balanced_24gb`, `full_32gb_plus`), semantic embeddings, Buyer-Problem Wedge clustering, near-duplicate & synergy detection, and resource canonicalization. |
| **HTTP Server** | `server.py` (`http://127.0.0.1:8790`) | Zero-dependency stdlib `ThreadingHTTPServer` serving static console UI, JSON REST endpoints, SSE `/api/events`, background `research_bridge/inbox/` watcher, and Streamable HTTP `POST /mcp`. |
| **MCP Server** | `scripts/aibo_mcp.py` | **32-tool** dual-transport MCP server (stdio JSON-RPC 2.0 + Streamable HTTP `POST /mcp`) using live HTTP API with transparent SQLite fallback. |
| **Research Queue & Worker** | `research_queue.py`, `scripts/research_worker.py`, `scripts/setup_automation.py` | Dual-lane SQLite queue (`gemini_app` outbox/inbox + `antigravity` MCP), lease fencing, Auto-Pilot planner (Rules 1–4 including `autoEnqueueCircuitDefects`), headless `agy -p` runner, and automation installer. |
| **Zero-Build Browser UI** | `index.html`, `style.css`, `styles/*.css` (12 `@layer` files), `icons.js` (59-icon UMD SVG kit), `circuit_graph.js`, `assets/vendor/` (`cytoscape.min.js`, `dagre.min.js`, `cytoscape-dagre.js`), `app.js`, `decision_ui.js`, `knowledge_ui.js`, `queue_ui.js`, `wiki_ui.js`, `demo_tour.js`, `atlas.js`, `idea_detail.js`, `resources.js`, `ecosystem.js`, `spline.js` | Modern-only browser workbench (zero legacy fallbacks, native `light-dark()`, `color-mix(in oklab, ...)`, `document.startViewTransition()`, `@starting-style` dialogs, `>= 11px` `--text-2xs` floor, 4-mode Cytoscape.js interactive circuit canvas, Reverse-Circuit Blueprints, CCC Day 0..90 What-If Simulator, Portfolio Leverage & Dual-Sided Bridges, Graveyard Salvage & Restore, Auto-Pilot Rule 4 controls, and live `#/wiki` reader). |

---

## 2. Six-Entity Data Model & SQLite Schema

All state lives inside `data/aibo.db`:

1. **Self-Graph (`self_graph`)**
   - Hard constraints: `capital_ceiling`, `runway_months`, `weekly_hours_available`, `payback_horizon_days`, `risk_tolerance` (`conservative | balanced | aggressive`).
   - Context & preferences: `ground_realities_note`, `interests_json` (`[{id, name, weight}]`), `anti_goals_json` (`[{id, name}]`).
   - Leverage inventory: `verifiable_skills_json`, `owned_assets_json`, `social_agency_json`.
2. **Thought Inbox (`thoughts`)**
   - Columns: `id`, `title`, `body`, `kind` (`spark | observation | market_note | interest | question | gemini_snippet`), `tags_json`, `energy_score` (`1–5`), `status` (`raw | incubating | promoted | archived`), `linked_idea_ids_json`, `linked_resource_keys_json` (e.g. `["entity:ent-partner-cpa"]`, automatically synced to `about_resource` edges in `idea_links`), `promoted_idea_id`, `source_url`, `created_at`, `updated_at`.
3. **Opportunity Nodes (`ideas`)**
   - Stored as canonical structured rows with `opp_status` (`exploring | validating | active | killed`), `review_status` (`inbox | shortlisted | dismissed`), `kill_criteria_json`, `kill_reason` (mandatory when `opp_status == "killed"`), `required_weekly_hours`, `payback_days`, `leverage_tags_json`, recursive output contract (`output_capability`, `output_domain`, `output_unit_cost`), plus `scores`, `econ`, `knockouts`, `resources`, `dossier`, `sources`, `data_provenance` (`ai_ballpark | url_scraped | vendor_quote | buyer_confirmed`), and `desk_price_verified`.
4. **Evidence Ledger (`evidence_ledger` + `evidence_opportunity_links`)**
   - Many-to-many linkable atomic claims (`opportunity_id` + `opportunity_ids[]`): `id`, `claim`, `category` (`demand | pricing | buyer_access | feasibility | unit_economics | competition | regulatory`), `confidence` (`Verified | Assumed | Contradicted | Unknown`), `risk_weight` (`1–5`), `evidence_mode` (`desk | market`), `commitment_tier` (`"" | opinion | desk | time | cash`, camelCase `commitmentTier`), `bayesian_prior_pct` (`bayesianPriorPct`), `bayesian_posterior_pct` (`bayesianPosteriorPct`), `source_url`, `contradicts_id`, `stance` (`supports | refutes | neutral`), `actor`, `created_at`, `updated_at`.
5. **Validation Bets (`validation_bets`)**
   - Offline tests linked to an opportunity (and optionally a specific `evidence_id`): `id`, `opportunity_id`, `evidence_id`, `title`, `hypothesis`, `success_metric`, `deadline`, `time_box_hours`, `budget_usd`, `status` (`planned | running | passed | failed`), `outcome`, `created_at`, `updated_at`.
6. **Knowledge Graph Cross-Links (`idea_links`)**
   - Typed directional graph edges across `idea | thought | entity | resource | equivalence_class`: `id`, `source_type`, `source_id`, `target_type`, `target_id`, `relation` (`synergy | builds_on | variant_of | prerequisite | shared_buyer | shared_tech | conflicts_with | inspired_by | provides | needs | supplies_stage | buys_from | equivalent_to | substitutes_for | funds | manages_supply_for | reusable_for | about_resource | composes_idea | flows_into`), `note`, `strength` (`1–5`), `origin` (`manual | gemini | local_gemma`), `created_at`.

Circuit & Resource tables: `entities` (ecosystem buyers/vendors scored on `P·R·S·M·L`), `entity_capabilities` (`provides` & `needs`), `resources` & `idea_resources` (normalized reusable equipment/BoM/working capital items), `equivalence_classes` & `equivalence_members` (`member_type` `entity | resource | idea`), `idea_stage_assignments` (9 unified canonical stages, `assignee_type` `entity | resource | equivalence_class | idea`, `status` `planned | active | verified | backup | replaced | salvaged`, plus additive `payment_terms_days`, `upfront_deposit_pct`, `billing_cadence`, and `pre_salvage_status`), `circuit_flows` (directed `agency | material | data | capital | revenue` edges with `unit_value_usd`, `latency_days`, `payment_terms_days`, `upfront_deposit_pct`, and `billing_cadence`), `canvas_layouts` (persisted `(view_key, node_key, x, y, pinned)` coordinates), `idea_entity_links` (legacy ecosystem links), `idea_notes` (append-only `DECISION`/`FIELD_NOTE` logs), `belief_updates` (assumption change journal), and `agent_runs` (append-only audit log for `founder | gemini | antigravity | local_gemma`). `db.update_record_tags()` and `_backfill_idea_classifications()` preserve non-derived `salvaged_from:<opp_id>` and `reverse_circuit` tags while allowing empty `[]` tag clearing on restore.

---

## 3. Complete HTTP REST API (`server.py`)

Pass optional header `X-Aibo-Actor: <founder|gemini|antigravity|local_gemma>` (or `"actor"` in JSON request body) for attribution in `agent_runs`.

### Health, Meta, Cache & State
| Method & Path | Purpose & Key Query/Body Parameters |
| :--- | :--- |
| `GET /api/health` | Service status, DB path, entity counts (`stats`). |
| `GET /api/meta` | Full `meta/*.json` bundle (`no-cache`). |
| `GET /api/capabilities` | Machine-readable agent capability manifest + live DB `stats`. |
| `GET /api/docs` · `GET /api/docs/<slug>` | Allowlisted in-app Documentation Wiki catalog and live Markdown reader (`wiki`, `how-to-use`, `spec`, `api`, `recipes`, `gemini-gem`, `agents`, `data-safety`). |
| `GET /api/state` | Full canonical workspace state JSON (`ETag` supported; pass `?refresh=1` to bypass RAM cache cleanly). |
| `POST /api/state` | Persist complete UI workspace state object (snapshots SQLite). |
| `GET /api/events` | Server-Sent Events (SSE) stream pushing `event: db_changed` on any SQLite write. |
| `GET /api/cache/status` | State & Resource ETags plus `ideasCount`. |
| `POST /api/cache/refresh` | Force server SWR cache rebuild from SQLite. |
| `POST /api/reset` | Reset SQLite cleanly to blank-slate [data/seed_data.json](../data/seed_data.json) (`0` records across all tables). |
| `POST /api/backup` | Write timestamped `.db` backup into `data/backups/` + JSON snapshot. |
| `POST /api/export-markdown` | Export workspace summary Markdown. |
| `GET /api/research-cursor` | Return `research/research_cursor.json` batch progression. |
| `GET /api/clusters` | Return cluster summary from `db.get_cluster_summary()`. |
| `GET /api/resources` | Normalized Resource Repository with dependent idea counts. |
| `GET /api/entities` | Optional `?role=Buyer` filter. |
| `POST /api/entities` | Upsert Buyer / Vendor / Ecosystem entity. |
| `DELETE /api/entities/<id>` | Delete entity by ID. |
| `GET /api/belief-updates` | Optional `?limit=100`. |
| `POST /api/belief-updates` | Append a belief update + `agent_runs` record. |
| `DELETE /api/belief-updates/<id>` | Delete belief update by ID. |
| `GET /api/agent-runs` | Filter via `?limit=50&actor=...&action=...`. |
| `GET /api/gaps` or `/api/gaps/6d` | Compute 6D research gap matrix (`?count=40&shards=8&bins=5`). |

### Decision Entities (Self-Graph, Opportunities, Evidence, Bets, Seed)
| Method & Path | Purpose & Key Query/Body Parameters |
| :--- | :--- |
| `GET /api/decision/state` | Live projected state (`opportunities[]`, `graveyard[]`, `evidenceLedger[]`, `validationBets[]`, `nextBestActions[]`, `thoughts[]`, `ideaLinks[]`, `selfGraph`). Supports temporary constraint overrides: `?capitalCeiling=...&weeklyHoursAvailable=...&paybackHorizonDays=...&riskTolerance=...&runwayMonths=...`. |
| `PUT /POST /api/decision/self-graph` | Update Self-Graph constraints, `groundRealitiesNote`, `interests`, `antiGoals`, skills, assets, and social agency. |
| `POST /api/decision/opportunities` | Create or update an `OpportunityNode` (`status` / `oppStatus`, `kill_criteria`, `leverage_tags`, `scores`, `econ`, etc.). |
| `POST /api/decision/opportunities/<id>/kill` | **Kill Gate & Salvage**: requires non-empty `kill_reason` (else HTTP `400`). Sets `oppStatus="killed"`, moves to Graveyard, and automatically runs Kill-to-Salvage (`salvageManifest`: transitions stage assignments to `'salvaged'`, tags owned/verified units with `salvaged_from:<opp_id>`, recalculates Bench tiers + fresh reuse matches). Optional `triggered_criteria[]`. |
| `POST /api/decision/opportunities/<id>/recycle` | **Idempotent Kill-to-Salvage**: runs `_salvage_opportunity_assets` on a killed Graveyard idea (or kills + salvages if `kill_reason` is supplied for an active idea) without duplicating tags or audit rows. |
| `GET /api/decision/opportunities/<id>/salvage` | Retrieve the Graveyard `salvageManifest` (`salvagedAssignmentCount`, `recycledUnits[]`, `newReuseMatches[]`, `freedCapitalUsd`) and salvage `agent_runs` history. |
| `POST /api/decision/opportunities/<id>/restore` | **Lossless Restore**: transitions a killed Graveyard idea back to `target_status` (`exploring \| validating \| active`), clears `kill_reason`, restores `salvaged` stage assignments back to `pre_salvage_status`, strips `salvaged_from:<opp_id>` tags cleanly, and recalculates Bench reuse tiers. |
| `POST /api/decision/evidence` | Upsert evidence atom(s); runs automatic contradiction detection unless `autoDetectContradictions: false`. |
| `PUT /api/decision/evidence/<id>` | Update specific evidence atom by ID. |
| `DELETE /api/decision/evidence/<id>` | Delete evidence atom by ID. |
| `POST /api/decision/bets` | Create or update a `ValidationBet`. |
| `POST /api/decision/bets/<id>/resolve` | Resolve bet (`status: "passed" \| "failed"`, `outcome`, optional `updateEvidenceConfidence`). |
| `DELETE /api/decision/bets/<id>` | Delete validation bet by ID. |
| `POST /api/decision/seed-sample` | Load [data/sample_decision_seed.json](../data/sample_decision_seed.json) Example Project (returns counts + projected state). |

### Thoughts, Cross-Links, Search & Pattern Engine (v2)
| Method & Path | Purpose & Key Query/Body Parameters |
| :--- | :--- |
| `GET /api/thoughts` | List thoughts with optional `?status=...&kind=...`. |
| `POST /api/thoughts` | Create or update a `Thought` (`title`, `body`, `kind`, `tags`, `energyScore`, `status`). |
| `POST /api/thoughts/<id>/promote` | Promote thought into an `OpportunityNode` and automatically create an `inspired_by` cross-link (`body` overrides supported). |
| `DELETE /api/thoughts/<id>` | Delete thought by ID. |
| `GET /api/links` | List cross-links (`?itemId=<id>` or `?opportunityId=<id>` filters either source or target). |
| `POST /api/links` | **Dual dispatch:** When `sourceId` / `source_id` is present, creates/updates a Knowledge Graph cross-link (`sourceType`, `targetType`, `targetId`, `relation`, `note`, `strength`, `origin`). Otherwise falls back to legacy ecosystem link (`ideaId`, `entityId`, `relation`). |
| `DELETE /api/links/<id>` | Delete cross-link by ID. (`DELETE /api/links?ideaId=...&entityId=...` unlinks legacy ecosystem entities.) |
| `POST /api/links/sync-gemma` | Sync cached local Gemma correlation synergies (`0.72 < cos <= 0.88`) into persistent `idea_links` (`origin: "local_gemma"`). |
| `GET /api/search` | Full-text multi-term search (`?q=...&types=thought,idea,graveyard,evidence,bet,entity,resource&tags=...&limit=40`). Searches titles, bodies, buyers, tags, kill reasons, and Evidence/Bet parent idea titles. |
| `GET /api/patterns` | Return `{ok, convergenceSweetSpots, recurringThemes, sharedLeverage, blindSpotPatterns, graph}` across all workspace entities. |

### Bidirectional Gemini Loop & Batch / Gemma Offline Tools
| Method & Path | Purpose & Key Query/Body Parameters |
| :--- | :--- |
| `GET /api/gemini/prompt` | Compile Mode B Gap Research prompt (`?opportunityId=<id>&evidenceId=<opt>&mode=research_gap\|ask_gemini\|log_validation_bet`). Accepts live slider constraint overrides (`?capitalCeiling=...&weeklyHoursAvailable=...&paybackHorizonDays=...&riskTolerance=...&runwayMonths=...`) and injects `{{existing_beliefs_block}}` + `{{currency_symbol}}`. |
| `POST /api/gemini/prompt/thoughts` | Compile Mode A Spark-to-Opportunity synthesis prompt (`{"thoughtIds": [...]}`). |
| `POST /api/gemini/prompt/patterns` | Compile Mode C Portfolio Pattern & Cross-Link prompt (`{"opportunityIds": [...]}`). |
| `POST /api/gemini/preview` | Parse fenced ```` ```json ```` block from `{"rawText": "..."}`, validate against v1.0–v1.5 schema (including `commitment_tier`, `bayesian_prior_pct`, `bayesian_posterior_pct`, `triggered_kill_criteria[]`, `discovered_entities[]`, `discovered_resources[]`, `equivalence_classes[]`, `circuit_flows[]`, `idea_as_resource_assignments[]`, and `output_capability` / `output_domain` / `output_unit_cost`), detect contradictions & DAG cycles, and return score + circuit preview diff (`400` on schema/cycle errors). |
| `POST /api/gemini/commit` | Commit validated Gemini JSON (`applyContradictionFlips`, `createBets`, `actor`), atomically upserting `new_opportunities`, `evidence_atoms`, `suggested_links`, `suggested_validation_bets`, `opportunity_updates`, `discovered_entities`, `discovered_resources`, `equivalence_classes`, `circuit_flows`, `idea_as_resource_assignments`, and setting `killCriteria[i].triggered = true` for matched `triggered_kill_criteria[]`. |
| `POST /api/ingest/research` | Direct structured research JSON ingestion endpoint (same v1.0–v1.5 contract & atomic rollback as `/api/gemini/commit`). |
| `POST /api/gemma/preprocess-ingest` | Local Gemma Mom-Test & Bayesian pre-processor (with deterministic offline fallback): returns clean unmutated `claim` strings, `commitment_tier`, `bayesian_prior_pct`, `bayesian_posterior_pct`, `availableBeliefs[]`, and a staged `geminiPayload`. |
| `POST /api/ingest` | Validate & ingest bulk batch matching `meta/schemas/idea_batch.schema.json`. |
| `GET /api/gemma/status` | Probe Ollama reachability, pulled models, RAM profile (`?profile=auto\|compact_16gb\|balanced_24gb\|full_32gb_plus&ollamaUrl=...`). |
| `POST /api/gemma/correlate` | Run local Gemma correlation (`dryRun`, `profile`, `embedModel`, `llmModel`, `applyCorrelations`). |
| `GET /api/hygiene/report` | Read latest `data/hygiene_report.json`. |
| `POST /api/hygiene/apply` | Non-destructively apply hygiene/duplicate `DECISION` audit notes. |
| `GET/POST /api/ideas/...` | Legacy idea CRUD (`/api/ideas/<id>/notes`, `/api/ideas/<id>/links`, `PUT/DELETE /api/ideas/<id>`). |

### Autonomous Research Queue, Dual-Lane Routing & Auto-Pilot
| Method & Path | Purpose & Key Query/Body Parameters |
| :--- | :--- |
| `GET /api/research/queue` | List research jobs (`?status=...&lane=...&limit=...`), summary counts, unread alerts, Auto-Pilot config, and `geminiAppBatchPrompt`. |
| `POST /api/research/queue` | Enqueue a research job (`jobType`, `opportunityId`, `evidenceId`, `thoughtIds`, `customBrief`, `targetRunner`: `gemini_app \| antigravity \| any`, `runNow`). |
| `GET /api/research/queue/<id>` | Full job record including compiled prompt, `events[]` (MCP consultation trace), `alerts[]`, and `commitSummary`. |
| `POST /api/research/queue/<id>/cancel` | Cancel a queued or running job. |
| `POST /api/research/queue/<id>/retry` | Re-queue a failed, dead-lettered, or cancelled job. |
| `POST /api/research/queue/<id>/lane` | Switch a queued job's `targetRunner` (`gemini_app \| antigravity \| any`). |
| `POST /api/research/queue/<id>/ack-alerts` | Acknowledge unread high-severity alerts on a completed job. |
| `POST /api/research/alerts/ack-all` | Acknowledge all unread research alerts. |
| `POST /api/research/queue/run-now` | Launch a non-blocking on-demand `research_worker.py --once` pass (HTTP `202 Accepted`). |
| `GET /PUT /POST /api/research/autopilot` | Read or update Auto-Pilot config (`enabled`, `defaultTargetRunner`, `maxJobsPerDay`, `maxAntigravityJobsPerDay`, `maxChainDepth`, plus Rule 4 `autoEnqueueCircuitDefects` default `true` and `circuitDefectLimit` `0..20` default `3`). |
| `POST /api/research/autopilot/plan` | Preview (`dryRun: true`) or materialize (`dryRun: false`) Auto-Pilot candidate jobs across Rules 1–4 (`spofFuses`, `OPEN_NO_DEMAND`, `CASH_STALLED` with `focusNodeKey` / `focusSubgraphKeys`, zero auto-kills). |
| `GET /api/research/workers` | List active/recent worker heartbeats (`antigravity`, `gemini_app_inbox`, etc.). |
| `POST /mcp` | Streamable HTTP JSON-RPC 2.0 MCP endpoint (optional `Authorization: Bearer $AIBO_MCP_TOKEN`). |

---

## 4. MCP Server (`scripts/aibo_mcp.py` — 32 Tools)

Run headless via stdio JSON-RPC (`2024-11-05` / `2025-03-26`) or Streamable HTTP `POST /mcp`:
```bash
python3 scripts/aibo_mcp.py --base-url http://127.0.0.1:8790 --actor antigravity
python3 scripts/aibo_mcp.py --self-test
```

### Queue Orchestration (6 Tools)
- `aibo_list_research_queue`, `aibo_claim_next_research_job`, `aibo_heartbeat_research_job`, `aibo_enqueue_research_job`, `aibo_submit_research_result`, `aibo_fail_research_job`

### Mid-Research Consultation (6 Tools — logs `mcp_consult` events when `job_id` is passed)
- `aibo_get_self_graph`, `aibo_search_workspace`, `aibo_get_opportunity_context`, `aibo_get_thoughts`, `aibo_get_patterns_and_graveyard`, `aibo_preview_research_findings`

### Direct Structured Writes (2 Tools)
- `aibo_upsert_evidence_or_bet`, `aibo_ingest_research`

### Resources, Ecosystem & Composable Revenue Circuits (9 Tools)
- `aibo_query_resources_and_entities`, `aibo_upsert_resource_or_entity`, `aibo_swap_or_reuse_resource`, `aibo_get_idea_circuit`, `aibo_wire_circuit_flow`, `aibo_derive_idea_from_resources`
- `aibo_synthesize_reverse_circuits` — Synthesize ranked Pre-Wired Opportunity Blueprints (`limit?`, `include_bench_only?`, `min_score?`, `domain?`, `category?`, `job_id?`).
- `aibo_simulate_cash_cycle` — Run deterministic 90-day Cash-Conversion Cycle (CCC) & What-If buffer simulation (`opportunity_id`, `overrides?`, `job_id?`).
- `aibo_get_portfolio_leverage_and_salvage` — Compute cross-idea agency spend, concentration %, MOQ pooling, Dual-Sided Entity bridges, and optional Graveyard salvage manifest (`opportunity_id?`, `job_id?`).

### Legacy `vos_*` Tools (6 Preserved Tools)
| Tool Name | Required Inputs | Description |
| :--- | :--- | :--- |
| `vos_get_capabilities` | None | Returns `/api/capabilities`, live counts, and `/api/hygiene/report`. |
| `vos_query_ideas` | Optional `limit_status`, `review_status`, `min_raw_score`, `search`, `limit` | Queries & filters evaluated ideas. |
| `vos_get_idea_dossier` | `idea_id` | Full Kill-Sheet dossier, unit economics, itemized resources, provenance, entities, and notes. |
| `vos_log_belief_update` | `raw_observation` (+ `source_type`, `challenged_assumption`, `rule_change_proposed`, `linked_idea_id`, `actor`) | Logs surprise / quote shock / buyer contradiction into `belief_updates` + `agent_runs`. |
| `vos_log_buyer_signal` | `entity_id` or `name` (+ `idea_id`, `status`, `pain_quote`, `budget_signal`, Mom-Test booleans, `actor`) | Upserts buyer contact and outreach signal + `agent_runs` trace. |
| `vos_get_agent_runs` | Optional `limit`, `actor`, `action` | Audits recent AI & founder actions. |

---

## 5. Deterministic Formulas & Matching Rules (`meta_loader.py` & `engine.js`)

1. **`interest_fit` (`0–100`), `effectiveScores` & `personal_edge` (`0–100`)**:
   - **Effective Rubric Resolution (`effectiveScores`)**: When an opportunity has empty `{}` or all-zero rubric scores (e.g., promoted thoughts), `evaluate_candidate` / `evaluateCandidate` resolves `effectiveScores` via `computeHeuristicDetails()` so `market_pull`, `personal_edge`, `rawScore`, `FEASIBILITY`, and `MOAT` reflect deterministic unit-econ/track heuristics.
   - Execution Fit (`0–45`): `(blackBoxPurity + gate0SpeedCost + ipPilotFit) / 25 * 45`.
   - Leverage Overlap (`0–45`): **word-boundary token overlap** (`[a-z0-9]{3,}` + trailing-`s` singularization, preventing substring false positives such as `"ops"` matching `"devops"` or `"api"` matching `"capital"`) across `verifiableSkills` (`0–20`), `socialAgency` (`0–15`), and `ownedAssets` (`0–10`); defaults to `24.75` if all three lists are empty.
   - Interest Fit (`0–100`): fraction of `selfGraph.interests[]` (weighted denominator capped at `min(3, len(interests))`) matching opportunity text tokens (`50` neutral when no interests defined). Applies `interest_delta = (interest_fit - 50) * 0.16` (`-8` to `+8` pts) to `personal_edge`.
   - Constraint Fit Bonus: `+10` if `evaluateCandidate().mismatches` is empty, else `-15 * mismatches.length`.
2. **`ANTI_GOAL_CONFLICT` Matching (Whole-Word `>= 4`-Char Tokens)**:
   - Extracts lowercase alphanumeric tokens of **length `>= 4`** (excluding stopwords `"and"`, `"the"`, `"for"`, `"with"`) from each `antiGoals[]` item and checks exact **whole-word set membership** against `[a-z0-9]{4,}` tokens in opportunity text (`name`, `track`, `whatItIs`, `buyer`, `riskCatch`, `blackbox`, `moat`, `leverageTags`, `tags`). Prevents short substring false positives (e.g., `"low"` inside `"workflow"`).
3. **Market Pull (`0–100`)**:
   - Commercial Rubric (`0–78`): `(bleedingBudget + speedToCash + channelReach + unitEcon + volumeSafety) / 65 * 78` + Gross Margin bonus (`+12` at `>=55%`, `+6` at `>=35%`) + market evidence delta (`+6 * verifiedMarketAtoms` capped at `+18`, minus `12 * contradictedMarketAtoms` capped at `-30`).
4. **Confidence (`0–100`, Evidence-Tiered)**:
   - Risk-weighted evidence completion: `Verified` scales by `commitment_tier` (`opinion = 0.25`, `desk = 0.45`, `time = 0.75`, `cash = 1.0`; inferred from `evidenceMode` as `"time"` for `"market"` else `"desk"` when omitted), `Assumed = 0.05`, `Unknown | Contradicted | stance=="refutes" = 0.0`, divided by `max(5, sum(riskWeight))`, minus `15 * contradictedCount + 10 * activeRefuteOnlyCount`.
5. **Value-of-Information (`VoI`) Priority Queue (`rank_next_best_actions`)**:
   - For each non-`Verified` evidence atom linked to active (non-killed) opportunities:
     $$\text{VoI} = \frac{\text{round}\!\left(\frac{\max\left(0.25, \frac{\text{market\_pull} + \text{personal\_edge}}{200}\right) \cdot \text{riskWeight}^2 \cdot U \cdot C_{\text{fit}} \cdot B_{\text{run}}}{\sqrt{\max(0.5, \text{effortHours})}} \cdot 100\right)}{10}$$
     where urgency multiplier $U = 1.6$ (`Contradicted`), $1.25$ (`Unknown`), $0.85$ (`Assumed`), constraint factor $C_{\text{fit}} = 1.0$ if `passes` else $0.45$, running-bet discount $B_{\text{run}} = 0.4$ if `hasRunningBet` else $1.0$, and `effortHours` uses the linked bet's `timeBoxHours` if positive else `2.0` (`desk`) / `4.0` (`market`). Each NBA item exposes `effortHours` and `hasRunningBet`.
   - Routes `evidenceMode == "desk"` → **`Research This Gap` (Gemini)**; `evidenceMode == "market"` → **`Log Validation Bet` (Offline)**.
6. **Three-Tier Break-Even & Conservative Stress Test**:
   - Unit Contribution Margin $= \text{sellPrice} - \text{VariableCost/Unit}$ (where variable cost adds landed BoM, outsourced mfg, packaging/shipping, and scrap overhead).
   - Computes monthly units required for **`OP`** (business overhead only), **`LIVING`** (`personalLivingFloor + businessOverhead`), and **`SAFE`** (`safeTargetIncome + businessOverhead`).
   - `CONSERVATIVE_STRESS` caps monthly volume at realistic solo delivery pace to prevent spreadsheet fantasy.
7. **Circuit Continuity Verdicts, Shared CapEx Amortization & Swap Simulation (`evaluate_idea_circuit` / `evaluateIdeaCircuit`)**:
   - **Unified Stages & Aliases:** Canonicalizes every stage via `normalize_idea_stage` into `discovery | sourcing | prototype | build | pilot | fulfillment | distribution | finance | support` (`validation -> pilot`, `sales -> distribution`).
   - **Sequential Fallback Flows:** When an idea has 0 explicit `circuit_flows`, `infer_sequential_fallback_flows` connects sorted `idea_stage_assignments` sequentially (`agency | material | data | capital`) and appends `revenue` closing edges from demand-role participants.
   - **Shared CapEx Amortization & Sub-Idea Rollup:** Itemized/assigned CapEx shared across $N \ge 2$ non-killed ideas amortizes savings $\sum \text{cost} \cdot (1 - 1/N)$; composed sub-ideas roll up $\text{circuitCapex} / \text{parentCount}$ and `outputUnitCost` (or `circuitVariableCost`) plus stage lead times (`max` latency per stage summed across active stages).
   - **Strict Verdict Precedence:**
     1. `OPEN_NO_SUPPLY` (no supply/resource/sub-idea inputs, or sub-idea `OPEN_NO_SUPPLY`, or disconnected supply path).
     2. `OPEN_NO_DEMAND` (no buyer/demand/revenue node, or sub-idea `OPEN_NO_DEMAND`, or supply reaches idea without reaching demand).
     3. `CASH_STALLED` (`impliedContributionMargin <= 0`, `impliedGrossMarginPct < 15%`, `circuitTotalCapitalAtRisk > capitalCeiling`, `circuitLeadTimeDays > paybackHorizonDays`, or sub-idea `CASH_STALLED`).
     4. `CLOSED_FRAGILE` (`spofFuses` from 1-member equivalence pools, `highResistanceHops` with `latencyDays > 14`, `leadTimeDays > 14`, `unitValueUsd > 0.7 * sellPrice`, or high-switching-cost SPOF, or sub-idea `CLOSED_FRAGILE`).
     5. `CLOSED_PROFITABLE` (closed loop passing all margin, capital, lead-time, redundancy, and hop checks).
   - **DAG Acyclicity & Zero-Mutation Swap Preview:** `find_idea_cycle_path` / `detect_idea_dag_cycle` enforces strict DAG order across `idea_stage_assignments`, `equivalence_members`, and `circuit_flows`; `simulate_circuit_swap` previews Before/After metrics and `verdictChanged` across `single | idea | workspace` scopes.
8. **Reverse-Circuit Opportunity Synthesizer (`synthesize_reverse_circuits_pure` / `synthesizeReverseCircuitsPure`):**
   - Intersects 5 pools (unused `provides` capabilities, standalone/salvaged bench assets, non-killed sub-idea `outputCapability` contracts, documented buyer `needs[]`, and finance/channel agencies), excluding `(supplyKey, buyerKey)` pairs already co-assigned in active ideas.
   - Pair score (`0–100`): `compatibilityScore = tokenOverlapScore (0..40) + domainCategoryFit (0..25) + economicHeadroomFit (0..20) + benchAndReadinessBonus (0..15)`.
   - `preWiredPct` (`0–100%`): `+35` (supply/bench/sub-idea covers `sourcing`/`build`) `+ 30` (buyer covers `distribution`/`pilot`) `+ 20` (sub-idea/bench covers core `prototype`/`build`) `+ 15` (finance/channel agency covers `finance`/`distribution`), plus deterministic `blueprintId` (`bp-<sha1[:12]>`), `missingHops[]`, and `projectedEconomics`.
9. **90-Day Cash-Conversion Cycle & Negative Working-Capital Engine (`simulate_cash_conversion_cycle` / `simulateCashConversionCycle`):**
   - Weighted payment terms on active `circuit_flows` and `idea_stage_assignments` (plus optional What-If overrides `buyerDepositPct`, `buyerPaymentTermsDays`, `supplierTermsDays`, `creditLineUsd`, `creditAprPct`, `billingCadenceOverride`, `monthlyUnitsOverride`):
     - $\text{DSO} = \text{round}(\text{buyerPaymentTermsDays} \cdot (1 - \text{buyerDepositPct} / 100),\, 2)$
     - $\text{DPO} = \text{round}(\text{supplierTermsDays} \cdot (1 - \text{supplierDepositPct} / 100),\, 2)$
     - $\text{DIO} = \text{round}(\sum \max\text{latency per stage} \in \{\text{sourcing, prototype, build, fulfillment}\},\, 2)$
     - $\text{CCC} = \text{round}(\text{DIO} + \text{DSO} - \text{DPO},\, 2)$
   - Simulates Day `0..90` (`91`-point `dailyCashCurve[]`) cumulative cash with CapEx outflows, multi-stage staggered supplier COGS cohorts (`0, 30, 60`), customer revenue cohorts (`one_time | monthly | annual` where `annual` collects `12x` monthly revenue), and revolving credit line interest (`creditAprPct` default `0.0`). Emits `peakWorkingCapitalDrawUsd`, `peakDrawDay`, `endingCashDay90Usd`, `isNegativeWorkingCapital` (`monthlyRevenue > 0 and CCC < 0`), `passesCapitalCeiling` (`peakWorkingCapitalDrawUsd <= capitalCeiling + creditLineUsd`), `cashStalled`, and `bufferDelta`.
10. **Cross-Idea Portfolio Leverage & Dual-Sided Entity Intelligence (`compute_portfolio_agency_leverage`):**
    - Aggregates active (non-killed, non-salvaged) stage assignments, flows, and links per entity: `activeIdeaCount`, `totalStageSlots`, `projectedMonthlySpendUsd`, `projectedAnnualSpendUsd`, `portfolioConcentrationPct`, `moqPoolingEligible` (`activeIdeaCount >= 2`), `negotiationPlaybook`, and `sharedIdeaBreakdown[]`.
    - Flags **Dual-Sided Entities** (`dualSidedEntities[]`) that hold both `needs[]` and `provides[]` OR span both demand and supply/channel roles across ideas.

---

## 6. Hard Invariants (Never Violate)

1. **Kill Gate & Lossless Salvage Invariant:** Transitioning an opportunity to `killed` requires a non-empty `kill_reason`. Kill-to-Salvage marks stage assignments `status='salvaged'` (saving `pre_salvage_status`) and tags linked units with `salvaged_from:<opp_id>` without deleting rows; `restore_opportunity()` (and un-killing via `upsert_opportunity()`) reverses salvage losslessly and clears `salvaged_from:<opp_id>` cleanly even when it is the final tag. Auto-Pilot NEVER auto-kills any opportunity.
2. **Evidence Citation Discipline:** Gemini prompts and ingestion audit flag `Verified` claims lacking a valid `source_url`.
3. **Schema Versioning:** Accept `schema_version` `"1.0"` through `"1.5"`; always provide `new_opportunities[]` when `target_opportunity_id` is `null` in Spark Synthesis. Optional `commitment_tier` (`desk|opinion|time|cash`), `bayesian_prior_pct`, `bayesian_posterior_pct`, `triggered_kill_criteria[]` (alias `recommended_kill_criteria_triggered[]`), `discovered_entities[]`, `discovered_resources[]`, `equivalence_classes[]`, `circuit_flows[]`, `idea_as_resource_assignments[]`, and `output_capability` / `output_domain` / `output_unit_cost` persist atomically across preview/commit and SQLite snapshots.
4. **DAG Acyclicity Invariant:** Circular idea-as-a-resource composition across `idea_stage_assignments`, `equivalence_members`, and `circuit_flows` is always rejected (`ValueError` / HTTP `400`).
5. **Zero-Leakage & USD Blank-Slate:** [data/seed_data.json](../data/seed_data.json) stays `0`-record empty; [tests/test_blank_slate_and_sanitization.py](../tests/test_blank_slate_and_sanitization.py) rejects any personal/regional/legacy terms across all project files and SQLite dumps.
6. **Deterministic Parity (`maxDiff: 0`):** Every scoring, constraint, or circuit-continuity rule added to `meta_loader.py` MUST be mirrored identically in `engine.js` and pass `node tests/test_engine_parity.mjs` (including `circuit_graph.js` and `icons.js`).
7. **Modern-Only Frontend & Visual Regression Gates:** `style.css` + `styles/*.css` maintain zero hardcoded colors outside `styles/tokens.css`, zero legacy browser fallbacks/shims, WCAG 2.1 AA contrast (`>=4.5:1` text/accents, `>=3.0:1` `--border-control`), `>=11px` `--text-2xs` floor, zero raw OS emojis (use `icons.js`), offline vendored Cytoscape/Dagre canvas (`assets/vendor/`), and non-overlapping Constellation/Circuit labels — enforced by `tests/test_ui_contracts.mjs` and `tests/test_js_modules.mjs`.


---

## 7. Resources, Ecosystem Graph & Composable Revenue Circuits (Schema v1.4–v1.5 · 32 MCP Tools)

### SQLite Tables (Including 7 Additive Phase 3 Columns)
- `equivalence_classes` & `equivalence_members` — Interchangeable swap pools across providers, procurers, supply chain managers, financial facilities, physical/digital assets, and **composed sub-ideas** (`member_type='idea'`).
- `entity_capabilities` — Exhaustive `provides` capabilities and `needs` requirements per participant.
- `idea_stage_assignments` — Per-stage assignments across 9 unified canonical stages (`discovery`, `sourcing`, `prototype`, `build`, `pilot`, `fulfillment`, `distribution`, `finance`, `support`; aliases `validation -> pilot`, `sales -> distribution`), supporting `assignee_type='idea'`, `status='salvaged'`, atomic equivalence swaps, and **4 additive columns**: `payment_terms_days` (`INTEGER DEFAULT 0`), `upfront_deposit_pct` (`REAL DEFAULT 0`), `billing_cadence` (`TEXT DEFAULT 'one_time'`), `pre_salvage_status` (`TEXT DEFAULT ''`).
- `circuit_flows` — Explicit typed value-transfer edges (`agency | material | data | capital | revenue`) connecting `entity | resource | equivalence_class | idea | thought` nodes with `unit_value_usd`, `latency_days`, and **3 additive columns**: `payment_terms_days` (`INTEGER DEFAULT 0`), `upfront_deposit_pct` (`REAL DEFAULT 0`), `billing_cadence` (`TEXT DEFAULT 'one_time'`).
- `canvas_layouts` — Persisted pinned node coordinates `(view_key, node_key, x, y, pinned)` across all 4 Cytoscape canvas modes (`circuit`, `constellation`, `quadrants`, `focus:<ideaId>`).

### REST Endpoints (Resources, Circuits, Synthesis, CCC, Leverage & Salvage)
- `GET /api/resources/graph` — Full units, 6 correlation families, SPOF alerts, `portfolioLeverageSummary`, and 6-category `clustersByCategory`.
- `GET /api/resources/units/<unitType>/<unitId>` — Standalone unit dossier (`entity` or `resource`), enriched with `portfolioLeverage`, `dualSidedBridge`, and `salvagedFromIdeaIds`.
- `POST /api/resources`, `PUT/DELETE /api/resources/<id>` — Standalone physical/financial/digital resource CRUD.
- `POST /api/resources/reuse` — 1-click Pick Up & Reuse into a target idea & stage.
- `GET /api/resources/reverse-circuits` (`?limit=&includeBenchOnly=&minScore=&domain=&category=`) — Synthesize ranked Pre-Wired Opportunity Blueprints.
- `POST /api/resources/reverse-circuits/materialize` — Materialize a synthesized blueprint into a pre-wired `OpportunityNode` (optionally enqueueing a Gemini research job to close `missingHops[]`).
- `GET /api/resources/portfolio-leverage` — Cross-idea agency spend, concentration %, MOQ pooling eligibility, and Dual-Sided Entity bridges.
- `GET/POST /api/equivalence-classes`, `PUT/DELETE /api/equivalence-classes/<id>`, `POST/DELETE /api/equivalence-classes/<id>/members`.
- `GET/POST /api/stage-assignments`, `PUT/DELETE /api/stage-assignments/<id>`, `POST /api/stage-assignments/<id>/swap`, `POST /api/stage-assignments/<id>/swap/preview` (zero-mutation `simulate_circuit_swap` preview).
- `POST /api/entities/<id>/capabilities`, `PUT/DELETE /api/entities/<id>/capabilities/<capId>`.
- `GET /api/circuits` & `GET /api/ideas/<id>/circuit` — Portfolio and per-idea circuit continuity verdicts, defects, amortized CapEx, lead times, `cashCycleSummary`, flows, and sub-ideas.
- `GET /api/ideas/<id>/cash-cycle` & `POST /api/ideas/<id>/cash-cycle/simulate` — Deterministic 90-day Cash-Conversion Cycle (`DIO + DSO - DPO`, Day `0..90` curve) and read-only What-If working-capital simulation.
- `POST /api/ideas/<id>/sync-circuit-econ` — Sync computed circuit CapEx, variable cost, and lead time into the idea's baseline economics.
- `GET/POST /api/circuit-flows`, `PUT/DELETE /api/circuit-flows/<id>` — Directed `circuit_flows` CRUD with payment-term fields (`paymentTermsDays`, `upfrontDepositPct`, `billingCadence`) and strict DAG cycle guard.
- `POST /api/ideas/derive-from-nodes` — Compose selected resources, entities, sub-ideas, and thoughts into a new `OpportunityNode` with initial stage assignments and flows.
- `POST /api/decision/opportunities/<id>/recycle`, `GET /api/decision/opportunities/<id>/salvage`, `POST /api/decision/opportunities/<id>/restore` — Idempotent Graveyard salvage, manifest inspection, and lossless restore.
- `GET /api/canvas-layout` & `PUT /api/canvas-layout` — Persist or reset (`reset: true`) pinned node positions per canvas view.

### Resource, Circuit & Compounding MCP Tools (20 → 32)
- `aibo_query_resources_and_entities` — Query unified resource graph, dossiers, correlations, and 6-category clusters.
- `aibo_upsert_resource_or_entity` — Upsert `entity`, `resource`, `capability`, `equivalence_class`, or `stage_assignment`.
- `aibo_swap_or_reuse_resource` — Execute `action="reuse"` or atomic `action="swap"` (`single` | `idea` | `workspace`).
- `aibo_get_idea_circuit` — Retrieve full circuit continuity verdict, defects (`missingHops`, `spofFuses`, `highResistanceHops`), amortized CapEx, lead time, flows, and composed sub-ideas for an opportunity.
- `aibo_wire_circuit_flow` — Wire a directed `circuit_flows` edge (`agency|material|data|capital|revenue`) with automatic DAG cycle protection.
- `aibo_derive_idea_from_resources` — Derive and persist a new `OpportunityNode` composed from selected resources, entities, sub-ideas, and thoughts.
- `aibo_synthesize_reverse_circuits` — Synthesize ranked Pre-Wired Opportunity Blueprints from unused capabilities, bench assets, sub-ideas, buyer needs, and finance/channel agencies.
- `aibo_simulate_cash_cycle` — Run deterministic 90-day Cash-Conversion Cycle (CCC) and What-If working-capital buffer simulation for an idea.
- `aibo_get_portfolio_leverage_and_salvage` — Aggregate cross-idea agency spend, concentration %, MOQ pooling, dual-sided entities, and optional Graveyard salvage manifest.


---

## Phase 4 Extensions (Shock Simulation, Portfolio Sequencer, Calibration & Circuit Packs)

### Schema Additions (`idea_stage_assignments`)
Additive nullable columns preserved across migrations:
- `actual_unit_cost REAL` (`actualUnitCost`) — Verified quote or invoice unit cost.
- `actual_lead_days REAL` (`actualLeadDays`) — Verified empirical lead time in days.
- `actual_source_note TEXT` (`actualSourceNote`) — Provenance note (RFQ ID, vendor quote, onboarding log).
- `actual_verified_at TEXT` (`actualVerifiedAt`) — ISO-8601 verification timestamp.

### Phase 4 REST Endpoints (`server.py`)
- `POST /api/resources/shock-simulate` — Run `simulate_node_shock()` (`nodeType`, `nodeId`, `shockType`: `offline` | `cost_spike` | `latency_shock`, `magnitude`, `autoFailover`) and return blast radius, affected ideas, affected slots, and ranked `failoverPlan`.
- `POST /api/resources/shock-apply-failover` — Atomically execute Swap Pool failovers from `simulate_node_shock()` (`nodeType`, `nodeId`, `shockType`, `magnitude`, optional `assignmentIds` filter) and refresh the dependency graph.
- `GET /api/portfolio/sequence-plan` & `POST /api/portfolio/sequence-plan` — Run `plan_portfolio_sequence()` (`meta_loader.compute_portfolio_sequence_plan` / `Engine.computePortfolioSequencePlan`) across `horizonMonths` (1–36, default 12), `maxConcurrentIdeas` (1–10, default 2), `reinvestSurplus` (default `true`), and optional `includeIdeaIds`.
- `POST /api/stage-assignments/<id>/actuals` — Record verified `actualUnitCost`, `actualLeadDays`, `actualSourceNote`, `actualVerifiedAt` and return updated stage + `compute_circuit_variance()` summary.
- `GET /api/ideas/<id>/variance` — Compute live modeled-vs.-actual calibration % and cost/lead drift for an idea circuit.
- `GET /api/circuits/templates` — List reusable templates from `meta/circuit_templates.json`.
- `POST /api/circuits/from-template` — Instantiate a parameterized template (`templateId`, optional `customTitle`, optional `overrides`) into a live opportunity + pre-wired stage assignments, swap pools, and flows.
- `GET /api/ideas/<id>/circuit/export` — Export an idea's recursive sub-ideas, stage assignments, circuit flows, equivalence pools, entities, and resources as a portable `circuit_pack_1.0` bundle.
- `POST /api/circuits/import` — Import and validate a `circuit_pack_1.0` JSON payload into SQLite (supports `dryRun` and `conflictPolicy`).

### Phase 4 MCP Tools (Total: 32 Tools)
32 MCP tools total (adding 3 Phase 4 tools on top of the 29 existing tools):
- `aibo_simulate_node_shock` — (`node_type`, `node_id`, `shock_type?`: `offline | cost_spike | latency_shock`, `magnitude?`, `auto_failover?`, `job_id?`) Simulate node shock and inspect blast radius & failover candidates.
- `aibo_plan_portfolio_sequence` — (`horizon_months?`, `max_concurrent_ideas?`, `reinvest_surplus?`, `include_idea_ids?`, `job_id?`) Compute capital- and resource-constrained portfolio launch wave sequence.
- `aibo_log_circuit_actuals_and_variance` — (`assignment_id?`, `idea_id?`, `actual_unit_cost?`, `actual_lead_days?`, `actual_source_note?`, `actor?`, `job_id?`) Record verified stage actuals and/or inspect modeled-vs.-actual circuit calibration variance.
