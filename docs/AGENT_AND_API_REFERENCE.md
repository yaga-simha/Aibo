# Agent & API Technical Reference — Aibo v2

> Authoritative backend, REST API, SQLite schema, MCP toolset, and algorithmic contract for **Aibo (Partner #1)**. For the complete 12-chapter universal reference manual, see [../WIKI.md](../WIKI.md). For scenario walkthroughs, see [USE_CASES_AND_RECIPES.md](USE_CASES_AND_RECIPES.md). For system motivation and overview, see [../SPEC.md](../SPEC.md).

---

## 1. System Topology & Source of Truth

| Layer | File(s) | Responsibility |
| :--- | :--- | :--- |
| **Declarative Meta** | `meta/*.json`, `meta/schemas/*.json` | Single source of truth for currency (`USD` `$`), Self-Graph defaults, knockouts (`K1–K5`), 9-criterion rubric, narrative minimums, taxonomy, coherence gates, and capability manifest. |
| **Evaluation Parity Engine** | `meta_loader.py`, `engine.js` | Identical deterministic scoring, 3-tier break-even (`OP`, `LIVING`, `SAFE`), `CONSERVATIVE_STRESS`, MCDA, constraint evaluation, and VoI queue (`maxDiff: 0` enforced by `tests/test_engine_parity.mjs`). |
| **SQLite Persistence** | `db.py` (`data/aibo.db`) | SQLite WAL store, atomic snapshot export (`data/aibo_snapshot.json`), timestamped backups (`data/backups/`), and `agent_runs` append-only audit log. |
| **Domain Services** | `domain_service.py` | 6-entity coordination, Thought promotion, Cross-Link graph, full-text `search_workspace()`, and deterministic `analyze_patterns()`. |
| **Gemini Research Bridge** | `gemini_bridge.py` | Prompt compilation (Gap, Spark Synthesis, Portfolio Patterns), fenced JSON extraction, v1.0/v1.1 schema validation, contradiction detection, preview diffing, and atomic commit. |
| **Local Offline Gemma** | `scripts/local_hygiene.py`, `scripts/gemma_correlate.py` | RAM-aware Ollama host integration (`compact_16gb`, `balanced_24gb`, `full_32gb_plus`), semantic embeddings, Buyer-Problem Wedge clustering, near-duplicate & synergy detection, and resource canonicalization. |
| **HTTP Server** | `server.py` (`http://127.0.0.1:8790`) | Zero-dependency stdlib `ThreadingHTTPServer` serving static console UI, JSON REST endpoints, SSE `/api/events`, background `research_bridge/inbox/` watcher, and Streamable HTTP `POST /mcp`. |
| **MCP Server** | `scripts/aibo_mcp.py` | 20-tool dual-transport MCP server (stdio JSON-RPC 2.0 + Streamable HTTP `POST /mcp`) using live HTTP API with transparent SQLite fallback. |
| **Research Queue & Worker** | `research_queue.py`, `scripts/research_worker.py`, `scripts/setup_automation.py` | Dual-lane SQLite queue (`gemini_app` outbox/inbox + `antigravity` MCP), lease fencing, Auto-Pilot planner, headless `agy -p` runner, and automation installer. |
| **Zero-Build Browser UI** | `index.html`, `style.css`, `styles/*.css` (12 `@layer` files), `icons.js` (50-icon UMD SVG kit), `app.js`, `decision_ui.js`, `knowledge_ui.js`, `queue_ui.js`, `wiki_ui.js`, `demo_tour.js`, `atlas.js`, `idea_detail.js`, `resources.js`, `ecosystem.js`, `spline.js` | Modern-only browser workbench (zero legacy fallbacks, native `light-dark()`, `color-mix(in oklab, ...)`, `document.startViewTransition()`, `@starting-style` dialogs, `>= 11px` `--text-2xs` floor, contextual Constraint Ribbon, progressive `<details>` drawers, non-overlapping `.kg-bar-top` Constellation Graph, live `#/wiki` reader). |

---

## 2. Six-Entity Data Model & SQLite Schema

All state lives inside `data/aibo.db`:

1. **Self-Graph (`self_graph`)**
   - Hard constraints: `capital_ceiling`, `runway_months`, `weekly_hours_available`, `payback_horizon_days`, `risk_tolerance` (`conservative | balanced | aggressive`).
   - Context & preferences: `ground_realities_note`, `interests_json` (`[{id, name, weight}]`), `anti_goals_json` (`[{id, name}]`).
   - Leverage inventory: `verifiable_skills_json`, `owned_assets_json`, `social_agency_json`.
2. **Thought Inbox (`thoughts`)**
   - Columns: `id`, `title`, `body`, `kind` (`spark | observation | market_note | interest | question | gemini_snippet`), `tags_json`, `energy_score` (`1–5`), `status` (`raw | incubating | promoted | archived`), `linked_idea_ids_json`, `promoted_idea_id`, `source_url`, `created_at`, `updated_at`.
3. **Opportunity Nodes (`ideas`)**
   - Stored as canonical structured rows with `opp_status` (`exploring | validating | active | killed`), `review_status` (`inbox | shortlisted | dismissed`), `kill_criteria_json`, `kill_reason` (mandatory when `opp_status == "killed"`), `required_weekly_hours`, `payback_days`, `leverage_tags_json`, plus `scores`, `econ`, `knockouts`, `resources`, `dossier`, `sources`, `data_provenance` (`ai_ballpark | url_scraped | vendor_quote | buyer_confirmed`), and `desk_price_verified`.
4. **Evidence Ledger (`evidence_ledger` + `evidence_opportunity_links`)**
   - Many-to-many linkable atomic claims (`opportunity_id` + `opportunity_ids[]`): `id`, `claim`, `category` (`demand | pricing | buyer_access | feasibility | unit_economics | competition | regulatory`), `confidence` (`Verified | Assumed | Contradicted | Unknown`), `risk_weight` (`1–5`), `evidence_mode` (`desk | market`), `commitment_tier` (`"" | opinion | desk | time | cash`, camelCase `commitmentTier`), `bayesian_prior_pct` (`bayesianPriorPct`), `bayesian_posterior_pct` (`bayesianPosteriorPct`), `source_url`, `contradicts_id`, `stance` (`supports | refutes | neutral`), `actor`, `created_at`, `updated_at`.
5. **Validation Bets (`validation_bets`)**
   - Offline tests linked to an opportunity (and optionally a specific `evidence_id`): `id`, `opportunity_id`, `evidence_id`, `title`, `hypothesis`, `success_metric`, `deadline`, `time_box_hours`, `budget_usd`, `status` (`planned | running | passed | failed`), `outcome`, `created_at`, `updated_at`.
6. **Knowledge Graph Cross-Links (`idea_links`)**
   - Typed directional graph edges across Ideas and Thoughts: `id`, `source_type` (`idea | thought`), `source_id`, `target_type` (`idea | thought`), `target_id`, `relation` (`synergy | builds_on | variant_of | prerequisite | shared_buyer | shared_tech | conflicts_with | inspired_by`), `note`, `strength` (`1–5`), `origin` (`manual | gemini | local_gemma`), `created_at`.

Supporting tables: `entities` (ecosystem buyers/vendors scored on `P·R·S·M·L`), `idea_entity_links` (legacy ecosystem links), `resources` & `idea_resources` (normalized reusable equipment/BoM/working capital items), `idea_notes` (append-only `DECISION`/`FIELD_NOTE` logs), `belief_updates` (assumption change journal), and `agent_runs` (append-only audit log for `founder | gemini | antigravity | local_gemma`).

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
| `POST /api/decision/opportunities/<id>/kill` | **Kill Gate**: requires non-empty `kill_reason` (else HTTP `400`). Sets `oppStatus="killed"` and moves to Graveyard. Optional `triggered_criteria[]`. |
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
| `POST /api/gemini/preview` | Parse fenced ```` ```json ```` block from `{"rawText": "..."}`, validate against v1.0–v1.3 schema (including `commitment_tier`, `bayesian_prior_pct`, `bayesian_posterior_pct`, and `triggered_kill_criteria[]` / `recommended_kill_criteria_triggered[]`), detect contradictions, and return score + entity preview diff (`400` on schema errors). |
| `POST /api/gemini/commit` | Commit validated Gemini JSON (`applyContradictionFlips`, `createBets`, `actor`), atomically upserting `new_opportunities`, `evidence_atoms`, `suggested_links`, `suggested_validation_bets`, `opportunity_updates`, and setting `killCriteria[i].triggered = true` for matched `triggered_kill_criteria[]`. |
| `POST /api/ingest/research` | Direct structured research JSON ingestion endpoint (same v1.2/v1.3 contract & atomic rollback as `/api/gemini/commit`). |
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
| `GET /PUT /POST /api/research/autopilot` | Read or update Auto-Pilot config (`enabled`, `defaultTargetRunner`, `maxJobsPerDay`, `maxAntigravityJobsPerDay`, `maxChainDepth`). |
| `POST /api/research/autopilot/plan` | Preview (`dryRun: true`) or materialize (`dryRun: false`) Auto-Pilot candidate jobs. |
| `GET /api/research/workers` | List active/recent worker heartbeats (`antigravity`, `gemini_app_inbox`, etc.). |
| `POST /mcp` | Streamable HTTP JSON-RPC 2.0 MCP endpoint (optional `Authorization: Bearer $AIBO_MCP_TOKEN`). |

---

## 4. MCP Server (`scripts/aibo_mcp.py` — 20 Tools)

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

---

## 6. Hard Invariants (Never Violate)

1. **Kill Gate Invariant:** Transitioning an opportunity to `killed` requires a non-empty `kill_reason`.
2. **Evidence Citation Discipline:** Gemini prompts and ingestion audit flag `Verified` claims lacking a valid `source_url`.
3. **Schema Versioning:** Accept `schema_version` `"1.0"`, `"1.1"`, `"1.2"`, and `"1.3"`; always provide `new_opportunities[]` when `target_opportunity_id` is `null` in Spark Synthesis. Optional `commitment_tier` (`desk|opinion|time|cash`), `bayesian_prior_pct`, `bayesian_posterior_pct`, and `triggered_kill_criteria[]` (alias `recommended_kill_criteria_triggered[]`) persist atomically across preview/commit and SQLite snapshots.
4. **Zero-Leakage & USD Blank-Slate:** [data/seed_data.json](../data/seed_data.json) stays `0`-record empty; [tests/test_blank_slate_and_sanitization.py](../tests/test_blank_slate_and_sanitization.py) rejects any personal/regional/legacy terms across all project files and SQLite dumps.
5. **Deterministic Parity (`maxDiff: 0`):** Every scoring or constraint rule added to `meta_loader.py` MUST be mirrored identically in `engine.js` and pass `node tests/test_engine_parity.mjs` (15 JS files including `icons.js`).
6. **Modern-Only Frontend & Visual Regression Gates:** `style.css` + `styles/*.css` maintain zero hardcoded colors outside `styles/tokens.css`, zero legacy browser fallbacks/shims, WCAG 2.1 AA contrast (`>=4.5:1` text/accents, `>=3.0:1` `--border-control`), `>=11px` `--text-2xs` floor, zero raw OS emojis (use `icons.js`), and non-overlapping Constellation Graph labels — enforced by Tests 22–31 (31 total contracts) in `tests/test_ui_contracts.mjs`.


---

## Resources & Ecosystem Graph Extension (Schema v1.4 · 23 MCP Tools)

### New SQLite Tables
- `equivalence_classes` & `equivalence_members` — Interchangeable swap pools across providers, procurers, supply chain managers, financial facilities, and physical/digital assets.
- `entity_capabilities` — Exhaustive `provides` capabilities and `needs` requirements per participant.
- `idea_stage_assignments` — Per-stage assignments across 9 stages (`discovery`, `validation`, `sourcing`, `prototype`, `build`, `fulfillment`, `sales`, `support`, `finance`), enabling intra-idea multi-stage repetition and atomic equivalence swaps.

### New REST Endpoints
- `GET /api/resources/graph` — Full units, 6 correlation families, SPOF alerts, and 6-category `clustersByCategory`.
- `GET /api/resources/units/<unitType>/<unitId>` — Standalone unit dossier (`entity` or `resource`).
- `POST /api/resources`, `PUT/DELETE /api/resources/<id>` — Standalone physical/financial/digital resource CRUD.
- `POST /api/resources/reuse` — 1-click Pick Up & Reuse into a target idea & stage.
- `GET/POST /api/equivalence-classes`, `PUT/DELETE /api/equivalence-classes/<id>`, `POST/DELETE /api/equivalence-classes/<id>/members`.
- `GET/POST /api/stage-assignments`, `PUT/DELETE /api/stage-assignments/<id>`, `POST /api/stage-assignments/<id>/swap`.
- `POST /api/entities/<id>/capabilities`, `PUT/DELETE /api/entities/<id>/capabilities/<capId>`.

### New MCP Tools (20 → 23)
- `aibo_query_resources_and_entities` — Query unified resource graph, dossiers, correlations, and 6-category clusters.
- `aibo_upsert_resource_or_entity` — Upsert `entity`, `resource`, `capability`, `equivalence_class`, or `stage_assignment`.
- `aibo_swap_or_reuse_resource` — Execute `action="reuse"` or atomic `action="swap"` (`single` | `idea` | `workspace`).
