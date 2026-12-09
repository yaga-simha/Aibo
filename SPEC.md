# SPEC.md — Aibo v2 (Entrepreneur Brain-to-Business OS)

> **Mission:** Help budding entrepreneurs who overflow with ideas turn scattered sparks, personal interests, ground realities, and Gemini market research into a clear, evidence-backed decision on *what to build, where to start, and how to validate it*—while interlinking compounding ideas and archiving dead ones cleanly.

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

## 2. Architecture & Data Model (6 Linked Entities)

All workspace state lives locally in SQLite (`data/aibo.db`) with atomic JSON snapshots (`data/aibo_snapshot.json`) and strict domain service boundaries (`domain_service.py`), ready for MCP or CLI automation.

### 2.1 Self-Graph (Ground Realities, Interests, Anti-Goals & Leverage)
- **Hard Ground Realities:** `capitalCeiling`, `runwayMonths`, `weeklyHoursAvailable`, `paybackHorizonDays`, `riskTolerance`, `groundRealitiesNote` (free-text context such as family commitments, regulatory constraints, or distribution unfair advantages).
- **Personal Interests & Curiosity Domains:** `interests[]` (topics/domains the founder genuinely wants to spend years in; feeds `interest_fit` scoring so founders do not chase hollow businesses they hate).
- **Anti-Goals / Non-Negotiables:** `antiGoals[]` (explicit dealbreakers, e.g., `"no paid ads heavy DTC"`, `"no 24/7 customer support"`, `"no in-person field sales"`; triggers non-blocking `ANTI_GOAL_CONFLICT` advisories).
- **Leverage Inventory:** `verifiableSkills[]`, `ownedAssets[]`, `socialAgency[]`.

### 2.2 Thought Inbox (`thoughts`)
Lightweight zero-friction scratchpad before full business structuring:
- `id`, `title`, `body`, `kind` (`spark | observation | market_note | interest | question | gemini_snippet`), `tags[]`, `energy_score` (1–5 founder excitement), `status` (`raw | incubating | promoted | archived`), `linked_idea_ids[]`, `promoted_idea_id`, `source_url`, `created_at`, `updated_at`.
- **Workflows:** Capture sparks in seconds; group/select raw thoughts into a **Gemini Spark-to-Opportunity Synthesis** prompt; or **Promote** any thought directly into a structured `OpportunityNode` with an automatic `inspired_by` cross-link.

### 2.3 Opportunity Nodes (`ideas`)
Structured, falsifiable business wedges:
- `id`, `title`, `problem_statement`, `target_buyer`, `track`, `status` (`exploring | validating | active | killed`), `kill_criteria[]`, `kill_reason` (mandatory invariant when `status = killed`), `required_weekly_hours`, `capital_required`, `payback_days`, `leverage_tags[]`.
- Derived MCDA scores (`meta_loader.py` & `engine.js` with `0` diff): `personal_edge`, `market_pull`, `confidence`, `effort`, `interest_fit`, `quadrant`, plus `constraints` (`passes`, `violations[]`, `advisories[]`).

### 2.4 Evidence Ledger (`evidence_ledger` + M:N links)
Atomic, source-backed claims linked across one or more `OpportunityNode` IDs:
- `id`, `opportunityId`, `opportunityIds[]`, `claim`, `category` (`demand | pricing | buyer_access | feasibility | unit_economics | competition | regulatory`), `confidence` (`Verified | Assumed | Contradicted | Unknown`), `riskWeight` (1–5), `evidenceMode` (`desk | market`), `sourceUrl`, `contradictsId`, `actor`, `createdAt`.

### 2.5 Validation Bets (`validation_bets`)
Time-boxed offline customer/vendor experiments linked to specific `Unknown` or `Assumed` evidence atoms:
- `id`, `opportunityId`, `evidenceId`, `title`, `hypothesis`, `successMetric`, `deadline`, `timeBoxHours`, `budgetUsd`, `status` (`planned | running | passed | failed`), `outcome`.

### 2.6 Knowledge Graph Cross-Links (`idea_links`)
Explicit typed directional edges linking **Ideas ↔ Ideas**, **Thoughts ↔ Ideas**, or **Thoughts ↔ Thoughts**:
- `id`, `sourceType` (`idea | thought`), `sourceId`, `targetType` (`idea | thought`), `targetId`, `relation` (`synergy | builds_on | variant_of | prerequisite | shared_buyer | shared_tech | conflicts_with | inspired_by`), `note`, `strength` (1–5), `origin` (`manual | gemini | local_gemma`), `createdAt`.

---

## 3. Core Capabilities

### 3.1 Universal Instant Search (`⌘K` / `GET /api/search`)
Full-text multi-term search across **Thoughts**, **Opportunities** (titles, problems, solutions, buyers, moats, tags, kill reasons), **Evidence Ledger**, **Validation Bets**, **Cross-Links**, **Entities/Buyers**, and **Resources**, with snippet highlights and 1-click navigation straight to the target Drawer or View.

### 3.2 Pattern Intelligence Engine (`GET /api/patterns` & `#/patterns`)
Deterministic cross-portfolio synthesis + interactive SVG Constellation Graph:
1. **Sweet-Spot Convergence (`Interest × Edge × Pull`):** Ranks active ideas combining strong market demand, founder leverage fit, and genuine personal interest while checking constraints and anti-goal warnings.
2. **Recurring Themes & Buyer Patterns:** Clusters shared tags/keywords recurring across Thoughts, Ideas, and Evidence so scattered hunches coalesce into thesis themes.
3. **Shared Leverage:** Surfaces skills, interests, and itemized resources reused across 2+ active ideas.
4. **Blind-Spot Patterns & Graveyard Guardrails:** Highlights recurring unresolved risk categories, repeated constraint bottlenecks, and `ANTI_GOAL_CONFLICT` patterns across your ideas.

### 3.3 Bidirectional Gemini Research Loop (3 Modes)
Strict Context-In / Schema-Out contract (`gemini_bridge.py`, [GEMINI_GEM_PROMPT.md](GEMINI_GEM_PROMPT.md), [meta/schemas/gemini_research_response.schema.json](meta/schemas/gemini_research_response.schema.json)):
- **Mode A — Spark-to-Opportunity Synthesis (`POST /api/gemini/prompt/thoughts`):** Compiles selected raw Thoughts + Self-Graph (Ground Realities, Interests, Anti-Goals, Leverage) into a prompt asking Gemini to synthesize concrete `new_opportunities[]`, initial `evidence_atoms[]`, and `suggested_links[]`.
- **Mode B — Gap-Driven Opportunity Research (`GET /api/gemini/prompt`):** Targets an Opportunity's highest-risk `Unknown`/`Assumed`/`Contradicted` facts + existing links and asks Gemini for disconfirming primary evidence first.
- **Mode C — Cross-Idea Pattern & Strategy Synthesis (`POST /api/gemini/prompt/patterns`):** Sends active Ideas, Cross-Links, Graveyard lessons, and Self-Graph to Gemini to discover combinable wedges, shared distribution plays, and missing `suggested_links[]`.
- **Preview, Contradiction Detection & Commit (`/api/gemini/preview` & `/api/gemini/commit`):** Extracts fenced ```` ```json ```` blocks, validates against JSON Schema `1.0`/`1.1`, flags conflicts against existing `Verified`/`Assumed` claims, previews score deltas + `new_opportunities` + `suggested_links`, and commits atomically.

### 3.4 Offline Local Gemma Correlation (16GB MacBook Pro Ready)
Via local Ollama (`scripts/local_hygiene.py`):
- Automatically detects host RAM and scales context, batch sizes, and sequential model unloading (`compact_16gb`, `balanced_24gb`, `full_32gb_plus`).
- Supports `gemma4`, `gemma4:e4b`, `gemma4:e2b`, `gemma3:4b-it-qat`, `gemma3:4b-it-q4_K_M`, `gemma3n:e4b`, `gemma2:2b-instruct-q4_K_M`, and `embeddinggemma:300m-qat-q8_0`.
- Discovers semantic Buyer-Problem Wedges, synergy pairs (syncable directly into `idea_links`), near-duplicates, and shared resource families completely offline.

### 3.5 Sleek UX & Navigation Ergonomics
- **Single-Row Header (`<= 1280px`):** Compact logo + sync indicator, **6 primary workflow tabs** (`Overview`, `Thoughts`, `Ideas`, `Patterns`, `Tasks`, `Graveyard`), and 5 sleek actions (`⌘K`, `+ Ingest`, `▶ Demo`, `?`, `⋯` containing secondary views `Resources`, `Ecosystem`, `Telemetry` plus theme/sync/backup).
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
