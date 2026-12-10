# SPEC.md — Aibo v4 (Entrepreneur Brain-to-Business OS)

> **Mission:** Help budding entrepreneurs who overflow with ideas turn scattered sparks, personal interests, ground realities, reusable resources, and Gemini market research into **composable revenue circuits** with clear, evidence-backed decisions on *what to build, where to start, and how to validate it*—while interlinking compounding ideas and archiving dead ones cleanly.

---

## 1. Core Problem Solved

Early founders rarely suffer from a shortage of ideas. They suffer from:
1. **Scattered Thinking:** Sparks live across notes, chats, tabs, and memory without structure.
2. **Untethered Optimism:** Exciting concepts fail to reflect real money, weekly hours, payback horizon, curiosity, or personal non-negotiables (*Anti-Goals*).
3. **Isolated Silos:** Similar ideas get re-invented independently instead of cross-referencing shared buyers, reusable tech, or lessons from past failures.
4. **Research Drift:** AI conversations generate essays instead of cumulative, falsifiable facts that detect contradictions against earlier beliefs.
5. **Retrieval Friction:** When thinking across dozens of thoughts, claims, and market benchmarks, you need sub-second search and pattern recognition.

Aibo solves all five in a calm, local-first workbench powered by SQLite, declarative rules (`meta/*.json`), bidirectional Gemini prompts/JSON ingestion, and 16GB-friendly offline Gemma correlation.

---

## 2. Architecture & Data Model (Composable Revenue Circuits)

All workspace state lives locally in SQLite (`data/aibo.db`) with atomic JSON snapshots (`data/aibo_snapshot.json`) and strict domain service boundaries (`domain_service.py`), ready for MCP or CLI automation.

### 2.0 Core Philosophy: Ideas as Composable Revenue Circuits
Aibo treats every **Opportunity Node (`idea`)** not as an isolated card, but as a **directed value-transfer circuit** connecting supply/agency/data/capital inputs (Ecosystem Participants, Standalone Resources, Equivalence Swap Pools, and recursively composed **Sub-Ideas**) through **9 unified lifecycle stages** (`discovery`, `sourcing`, `prototype`, `build`, `pilot`, `fulfillment`, `distribution`, `finance`, `support`; legacy aliases `validation -> pilot`, `sales -> distribution`) to a paying buyer/demand node returning `revenue`.

- **Recursive Idea-as-a-Resource:** An idea can publish an output contract (`outputCapability`, `outputDomain`, `outputUnitCost`) and be wired as an upstream sub-idea (`assignee_type='idea'`, `member_type='idea'`, `from_node_type='idea'`). Strict DAG acyclicity (`detect_idea_dag_cycle` / `find_idea_cycle_path`) prevents circular composition.
- **Circuit Continuity Verdicts:** Deterministic evaluation (`meta_loader.py` & `engine.js` with `0` diff) classifies every circuit into `CLOSED_PROFITABLE`, `CLOSED_FRAGILE`, `CASH_STALLED`, `OPEN_NO_DEMAND`, or `OPEN_NO_SUPPLY`, while computing **Shared CapEx Amortization** across active ideas, sub-idea cost/lead-time rollups, SPOF fuses, and high-resistance hops (`>14d` latency, `>70%` unit cost, high switching cost).
- **Zero-Mutation Swap & Cash-Cycle Simulation:** `simulate_circuit_swap()` previews Before/After circuit verdicts, CapEx, BoM, lead time, gross margin, and break-even deltas across `single`, `idea`, or `workspace` cascade scopes without mutating SQLite. `simulate_cash_conversion_cycle()` computes 90-day Working-Capital Buffers (`DIO + DSO - DPO`, Day `0..90` cash curve, peak draw, negative working-capital status, and What-If deltas) from additive payment-term columns (`payment_terms_days`, `upfront_deposit_pct`, `billing_cadence`) on `circuit_flows` and `idea_stage_assignments`.
- **Reverse-Circuit Synthesis, Portfolio Leverage & Kill-to-Salvage Compounding:** `synthesize_reverse_circuits()` intersects unused capabilities, standalone/salvaged bench assets, sub-idea `outputCapability` outputs, documented buyer `needs[]`, and finance/channel agencies into ranked Pre-Wired Opportunity Blueprints (`GET /api/resources/reverse-circuits`, `POST .../materialize`). `compute_portfolio_agency_leverage()` tracks cross-idea spend, concentration %, MOQ pooling, and **Dual-Sided Entities** (`GET /api/resources/portfolio-leverage`). `kill_opportunity()` / `recycle_opportunity()` non-destructively salvages stage assignments (`status='salvaged'`, saving `pre_salvage_status`) and tags recycled units with `salvaged_from:<opp_id>` back to the Bench, while `restore_opportunity()` reverts salvage losslessly.

### 2.1 Self-Graph (Ground Realities, Interests, Anti-Goals & Leverage)
- **Hard Ground Realities:** `capitalCeiling`, `runwayMonths`, `weeklyHoursAvailable`, `paybackHorizonDays`, `riskTolerance`, `groundRealitiesNote` (free-text context such as family commitments, regulatory constraints, or distribution unfair advantages).
- **Personal Interests & Curiosity Domains:** `interests[]` (topics/domains the founder genuinely wants to spend years in; feeds `interest_fit` scoring so founders do not chase hollow businesses they hate).
- **Anti-Goals / Non-Negotiables:** `antiGoals[]` (explicit dealbreakers, e.g., `"no paid ads heavy DTC"`, `"no 24/7 customer support"`, `"no in-person field sales"`; triggers non-blocking `ANTI_GOAL_CONFLICT` advisories).
- **Leverage Inventory:** `verifiableSkills[]`, `ownedAssets[]`, `socialAgency[]`.

### 2.2 Thought Inbox (`thoughts`)
Lightweight zero-friction scratchpad before full business structuring:
- `id`, `title`, `body`, `kind` (`spark | observation | market_note | interest | question | gemini_snippet`), `tags[]`, `energy_score` (1–5 founder excitement), `status` (`raw | incubating | promoted | archived`), `linked_idea_ids[]`, `linked_resource_keys[]` (e.g. `["entity:ent-partner-cpa"]`, auto-synced to `about_resource` links), `promoted_idea_id`, `source_url`, `created_at`, `updated_at`.
- **Workflows:** Capture sparks in seconds; attach resource/entity references; group/select raw thoughts into a **Gemini Spark-to-Opportunity Synthesis** prompt; or **Promote** any thought directly into a structured `OpportunityNode` with an automatic `inspired_by` cross-link.

### 2.3 Opportunity Nodes (`ideas`)
Structured, falsifiable business wedges and composable circuit nodes:
- `id`, `title`, `problem_statement`, `target_buyer`, `track`, `status` (`exploring | validating | active | killed`), `kill_criteria[]`, `kill_reason` (mandatory invariant when `status = killed`), `required_weekly_hours`, `capital_required`, `payback_days`, `leverage_tags[]`, `outputCapability`, `outputDomain`, `outputUnitCost`.
- Derived MCDA scores (`meta_loader.py` & `engine.js` with `0` diff): `personal_edge`, `market_pull`, `confidence`, `effort`, `interest_fit`, `quadrant`, `constraints` (`passes`, `violations[]`, `advisories[]`), plus `circuitEvaluation` (`verdict`, `circuitCapex`, `circuitVariableCost`, `circuitLeadTimeDays`, `amortizedCapexSavings`, `impliedGrossMarginPct`, `circuitDefects`).

### 2.4 Evidence Ledger (`evidence_ledger` + M:N links)
Atomic, source-backed claims linked across one or more `OpportunityNode` IDs:
- `id`, `opportunityId`, `opportunityIds[]`, `claim`, `category` (`demand | pricing | buyer_access | feasibility | unit_economics | competition | regulatory`), `confidence` (`Verified | Assumed | Contradicted | Unknown`), `riskWeight` (1–5), `evidenceMode` (`desk | market`), `sourceUrl`, `contradictsId`, `actor`, `createdAt`.

### 2.5 Validation Bets (`validation_bets`)
Time-boxed offline customer/vendor experiments linked to specific `Unknown` or `Assumed` evidence atoms:
- `id`, `opportunityId`, `evidenceId`, `title`, `hypothesis`, `successMetric`, `deadline`, `timeBoxHours`, `budgetUsd`, `status` (`planned | running | passed | failed`), `outcome`.

### 2.6 Knowledge Graph Cross-Links (`idea_links`) & Directed Circuit Flows (`circuit_flows`, `canvas_layouts`)
- **Cross-Links (`idea_links`):** Typed directional edges across `idea | thought | entity | resource | equivalence_class` with `relation` (`synergy | builds_on | variant_of | prerequisite | shared_buyer | shared_tech | conflicts_with | inspired_by | provides | needs | supplies_stage | buys_from | equivalent_to | substitutes_for | funds | manages_supply_for | reusable_for | about_resource | composes_idea | flows_into`), `note`, `strength` (1–5), `origin` (`manual | gemini | local_gemma`).
- **Directed Circuit Flows (`circuit_flows`):** Explicit typed value-transfer edges (`agency | material | data | capital | revenue`) connecting `entity | resource | equivalence_class | idea | thought` nodes within an idea's lifecycle stage, carrying `unitValueUsd`, `latencyDays`, `paymentTermsDays` (`0..365`), `upfrontDepositPct` (`0..100`), and `billingCadence` (`one_time | monthly | annual`) (with deterministic sequential fallback inference via `infer_sequential_fallback_flows` when explicit flows are absent). Also mirrored on `idea_stage_assignments` alongside `preSalvageStatus` for lossless Graveyard salvage/restore.
- **Canvas Layouts (`canvas_layouts`):** Persistent pinned node coordinates `(view_key, node_key, x, y, pinned)` across the 4 Cytoscape canvas modes.

---

## 3. Core Capabilities

### 3.1 Universal Instant Search (`⌘K` / `GET /api/search`)
Full-text multi-term search across **Thoughts**, **Opportunities** (titles, problems, solutions, buyers, moats, tags, kill reasons), **Evidence Ledger**, **Validation Bets**, **Cross-Links**, **Entities/Buyers**, and **Resources**, with snippet highlights and 1-click navigation straight to the target Drawer or View.

### 3.2 Pattern Intelligence & 4-Mode Interactive Circuit Canvas (`GET /api/patterns`, `GET /api/circuits` & `#/patterns`)
Deterministic cross-portfolio synthesis + offline **Cytoscape.js + Dagre** interactive graph canvas (`circuit_graph.js` + vendored `assets/vendor/`):
1. **4 Interactive Canvas Modes:**
   - **Circuit Flow (`circuit`):** Left-to-right Dagre revenue circuit view showing supply/data/agency/capital flows → Equivalence Swap Pools → Ideas → Buyers → `revenue` closing loops and continuity verdict badges.
   - **Ecosystem Constellation (`constellation`):** CoSE spring layout with collapsible compound cluster containers (`equivalence_class`, `resource_role`, `idea_stage`, `capability_need`, `reuse_tier`, `connectedness`, `theme`, `thought`, `track`, `feasibility`).
   - **Feasibility Quadrants (`quadrants`):** 2D deterministic scatter plotting customizable `X`/`Y` metrics (`personal_edge`, `market_pull`, `interest_fit`, `confidence`, `feasibility`, `convergence`).
   - **Single-Idea Circuit Focus (`focus`):** Isolated upstream/downstream circuit subgraph for a single idea, including composed sub-ideas and swap pools.
2. **Canvas Interactions:** Floating Action Pill Bar, `#kgNodeDrawer` inspection & swap-simulation drawer, direct click-to-wire edge creation (`circuit_flows` & `idea_links`), drag-to-pin coordinates (`canvas_layouts`), and multi-select **Derive Idea from Selection** (`POST /api/ideas/derive-from-nodes`).
3. **Portfolio Intelligence Panels:** Sweet-Spot Convergence (`Interest × Edge × Pull`), Recurring Themes & Buyer Patterns, Shared Leverage, and Blind-Spot Patterns & Graveyard Guardrails.

### 3.3 Bidirectional Gemini Research Loop (3 Modes · Schema v1.0–v1.5)
Strict Context-In / Schema-Out contract (`gemini_bridge.py`, [GEMINI_GEM_PROMPT.md](GEMINI_GEM_PROMPT.md), [meta/schemas/gemini_research_response.schema.json](meta/schemas/gemini_research_response.schema.json)):
- **Mode A — Spark-to-Opportunity Synthesis (`POST /api/gemini/prompt/thoughts`):** Compiles selected raw Thoughts + Self-Graph (Ground Realities, Interests, Anti-Goals, Leverage) into a prompt asking Gemini to synthesize concrete `new_opportunities[]`, initial `evidence_atoms[]`, and `suggested_links[]`.
- **Mode B — Gap-Driven Opportunity Research (`GET /api/gemini/prompt`):** Targets an Opportunity's highest-risk `Unknown`/`Assumed`/`Contradicted` facts + existing links + circuit gaps and asks Gemini for disconfirming primary evidence first.
- **Mode C — Cross-Idea Pattern & Strategy Synthesis (`POST /api/gemini/prompt/patterns`):** Sends active Ideas, Cross-Links, Circuit Verdicts, Graveyard lessons, and Self-Graph to Gemini to discover combinable wedges, shared distribution plays, and missing `suggested_links[]` / `circuit_flows[]`.
- **Preview, Contradiction Detection & Commit (`/api/gemini/preview` & `/api/gemini/commit`):** Extracts fenced ```` ```json ```` blocks, validates against JSON Schema `1.0`–`1.5` (including `discovered_entities[]`, `discovered_resources[]`, `equivalence_classes[]`, `circuit_flows[]`, `idea_as_resource_assignments[]`, and `output_capability` / `output_domain` / `output_unit_cost`), flags conflicts against existing `Verified`/`Assumed` claims, enforces DAG acyclicity, previews score/circuit deltas, and commits atomically. Also exposed across **32 MCP tools** (`scripts/aibo_mcp.py`, including `aibo_get_idea_circuit`, `aibo_wire_circuit_flow`, `aibo_derive_idea_from_resources`, `aibo_synthesize_reverse_circuits`, `aibo_simulate_cash_cycle`, `aibo_get_portfolio_leverage_and_salvage`, `aibo_simulate_node_shock`, `aibo_plan_portfolio_sequence`, and `aibo_log_circuit_actuals_and_variance`), backed by **Auto-Pilot Rule 4** (`autoEnqueueCircuitDefects`, `circuitDefectLimit`) scanning active circuits for `spofFuses`, `OPEN_NO_DEMAND`, and `CASH_STALLED` defects without ever auto-killing.

### 3.4 Offline Local Gemma Correlation (16GB MacBook Pro Ready)
Via local Ollama (`scripts/local_hygiene.py`):
- Automatically detects host RAM and scales context, batch sizes, and sequential model unloading (`compact_16gb`, `balanced_24gb`, `full_32gb_plus`).
- Supports `gemma4`, `gemma4:e4b`, `gemma4:e2b`, `gemma3:4b-it-qat`, `gemma3:4b-it-q4_K_M`, `gemma3n:e4b`, `gemma2:2b-instruct-q4_K_M`, and `embeddinggemma:300m-qat-q8_0`.
- Discovers semantic Buyer-Problem Wedges, synergy pairs (syncable directly into `idea_links`), near-duplicates, and shared resource families completely offline.

### 3.5 Sleek UX & Navigation Ergonomics
- **Single-Row Header (`<= 1280px`):** Compact logo + sync indicator, **7 primary workflow tabs** (`Overview`, `Thoughts`, `Ideas`, `Patterns`, `Resources`, `Tasks`, `Graveyard`), and top-bar actions (`⌘K`, `Queue`, `+ Ingest`, theme toggle, `?`, `⋯` containing Tour/Wiki plus `Queue`, `Resources`, `Ecosystem`, `Telemetry` and theme/sync/backup).
- **6D Parallel Axes Default:** Default primary visualization across both `#/overview` and `#/ideas` (with `2D Cluster` preserved as an optional unselected view).
- **Above-the-Fold Decision Workspace:** Overview places live Self-Graph limit sliders (`Budget`, `Hours`, `Payback`, `Risk`), 6D Parallel Axes, and `#1` Next-Best Action immediately at the top.

---

## 4. Quality & Parity Invariants

1. **Zero Personal / Regional Leakage:** Verified continuously by `tests/test_blank_slate_and_sanitization.py`. Default currency is USD (`$`).
2. **Blank-Slate Template Integrity:** `data/seed_data.json` remains `0` records across all entities; first-run onboarding is served explicitly via `data/sample_decision_seed.json` and Demo Mode.
3. **Python ↔ JS Deterministic Parity (`0` Diff):** Verified by `node tests/test_engine_parity.mjs`.
4. **End-to-End API, Bridge & UI Coverage:** Verified by `unittest discover -s tests -v`, `scripts/check_meta_coherence.py`, `scripts/aibo_mcp.py --self-test`, `./scripts/verify_and_backup.sh`, and live browser checks.

---

## 5. Companion Documentation

- **Plain-English Onboarding:** [HOW_TO_USE.md](HOW_TO_USE.md)
- **Broad & Deep Use-Case Playbooks (Human + Agent):** [docs/USE_CASES_AND_RECIPES.md](docs/USE_CASES_AND_RECIPES.md)
- **Technical REST API, MCP & Formula Reference:** [docs/AGENT_AND_API_REFERENCE.md](docs/AGENT_AND_API_REFERENCE.md)
- **Companion Gemini Gem Instructions:** [GEMINI_GEM_PROMPT.md](GEMINI_GEM_PROMPT.md)


## Phase 4 · Circuit Resilience, Portfolio Sequencing, Calibration & Portable Blueprints
1. **Circuit Chaos & Failover Engine (`simulate_node_shock` / `Engine.simulateNodeShock`):** Models `offline`, `cost_spike`, and `latency_shock` perturbations on any `entity | resource | idea` node, computes blast-radius severity and tripped vs. `equivalenceClassId`-mitigated hops, surfaces visual overlays in Cytoscape & semantic mirror (`is-shock-tripped`, `is-shock-mitigated`), and atomically executes Swap Pool failovers (`POST /api/resources/shock-simulate`, `POST /api/resources/shock-apply-failover`).
2. **Portfolio Launch Sequencer (`compute_portfolio_sequence_plan` / `Engine.computePortfolioSequencePlan`):** Greedy marginal-bottleneck wave scheduler across `horizonMonths` (default 12), `maxConcurrentIdeas` (1–3), and `reinvestSurplus` calculating avoided shared CapEx, bottleneck exclusions, and monthly cumulative net cash (`GET/POST /api/portfolio/sequence-plan`).
3. **Modeled-vs.-Actual Calibration (`compute_circuit_variance` / `VentureIdeaDetail.computeClientCircuitVariance`):** Extends `idea_stage_assignments` with 4 nullable actuals columns (`actual_unit_cost`, `actual_lead_days`, `actual_source_note`, `actual_verified_at`), computes per-hop and circuit-wide drift & calibration % (`POST /api/stage-assignments/<id>/actuals`, `GET /api/ideas/<id>/variance`), and feeds Local Gemma drift/hygiene audits.
4. **Circuit Blueprint Templates & Portable Circuit Packs:** Parameterized blueprint instantiation from `meta/circuit_templates.json` (`GET /api/circuits/templates`, `POST /api/circuits/from-template`) plus portable `circuit_pack_1.0` export/import (`GET /api/ideas/<id>/circuit/export`, `POST /api/circuits/import`).
