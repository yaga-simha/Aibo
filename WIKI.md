# Aibo (相棒) — Complete Reference Manual & Universal Wiki

> **Version:** Aibo v4 (Partner #1 · Entrepreneur Brain-to-Business OS)  
> **Audience:** Human Founders, Software Engineers, Autonomous AI Agents, and First-Time Visitors from Any Galaxy  
> **Runtime Stack:** 100% Python 3 Standard Library Backend · SQLite WAL Persistence · Vanilla ES6 Browser Workbench + Vendored Cytoscape.js/Dagre · Dual-Transport MCP Server (32 Tools) · Optional Local Ollama Gemma · Dual-Lane Gemini Research Loop (v1.5)

---

## Table of Contents

1. [First Principles, Inspiration & Philosophy](#1-first-principles-inspiration--philosophy)
2. [Getting Started, Building, Running & Operations](#2-getting-started-building-running--operations)
3. [System Architecture & Complete Data Model](#3-system-architecture--complete-data-model)
4. [Exact Formulas, Constraints, Scoring & Epistemic Math](#4-exact-formulas-constraints-scoring--epistemic-math)
5. [Complete User Interface & Visualization Guide](#5-complete-user-interface--visualization-guide)
6. [Bidirectional Gemini Loop & Dual-Lane Autonomous Research](#6-bidirectional-gemini-loop--dual-lane-autonomous-research)
7. [Complete Local Offline Gemma Guide (Ollama)](#7-complete-local-offline-gemma-guide-ollama)
8. [Complete HTTP REST API Reference](#8-complete-http-rest-api-reference)
9. [Complete 32-Tool MCP Server Reference](#9-complete-32-tool-mcp-server-reference-scriptsaibo_mcppy)
10. [Creative & Advanced Ways to Use Aibo](#10-creative--advanced-ways-to-use-aibo)
11. [Known Gaps, Limitations & Operational Guardrails](#11-known-gaps-limitations--operational-guardrails)
12. [Testing, Verification, Troubleshooting & Contributor Guide](#12-testing-verification-troubleshooting--contributor-guide)
13. [First-Class Resources & Ecosystem Graph](#chapter-13--first-class-resources--ecosystem-graph-resources)
14. [Composable Revenue Circuits & 4-Mode Cytoscape Canvas](#chapter-14--composable-revenue-circuits--4-mode-cytoscape-canvas)
15. [Autonomous Circuit Synthesis, Cash-Conversion Engineering & Portfolio Compounding](#chapter-15--autonomous-circuit-synthesis-cash-conversion-engineering--portfolio-compounding)
16. [Circuit Chaos Simulation, Portfolio Sequencer, Modeled-vs.-Actual Calibration & Blueprint Templates](#chapter-16--circuit-chaos-simulation-portfolio-sequencer-modeled-vs-actual-calibration--blueprint-templates)

---

## 1. First Principles, Inspiration & Philosophy

### 1.1 Why Aibo Exists (The Five Founder Failure Modes)
*Aibo* (相棒) means **"Partner #1"** — a calm, adversarial, evidence-grounded co-pilot. Early-stage builders and researchers rarely suffer from a shortage of ideas. Instead, they fail in five predictable ways:

1. **Scattered Thinking:** Raw sparks live across sticky notes, chat threads, bookmarks, and memory without structure or retrieval.
2. **Untethered Optimism:** Exciting concepts ignore real-world constraints — available upfront capital, weekly hours, payback horizon, personal runway, curiosity, and hard dealbreakers (*Anti-Goals*).
3. **Isolated Silos:** Related ideas are re-invented independently instead of cross-linking shared buyers, reusable hardware/software assets, or lessons from killed experiments.
4. **AI Essay Drift:** Unstructured AI chats produce flattering 1,500-word essays that feel productive but never accumulate into falsifiable facts or flag contradictions against earlier evidence.
5. **Decision Paralysis:** Without a ranked Value-of-Information (VoI) queue, founders polish landing pages instead of testing the single riskiest unknown that could kill the idea in 48 hours.

### 1.2 Core Design Pillars
- **Elimination-First Decision Making:** The fastest way to find a winning wedge is to falsify weak ones cheaply. The **Graveyard** is a first-class knowledge asset, not a trash bin — killing an idea requires an explicit `kill_reason` so future ideas inherit the lesson.
- **Context-In / Schema-Out AI:** Aibo never sends blank prompts and never ingests freeform essays. Every prompt injects the founder's live Self-Graph, existing beliefs, and highest-risk unknowns, and every AI response must pass strict JSON Schema validation (`v1.0`–`v1.5`) before touching SQLite.
- **Ideas as Composable Revenue Circuits:** Every Opportunity Node is modeled as a directed value-transfer circuit from supply/resources/swap-pools/sub-ideas through 9 unified lifecycle stages to paying buyers returning `revenue`. Aibo catches open loops (`OPEN_NO_SUPPLY` / `OPEN_NO_DEMAND`), single-point-of-failure fuses (`CLOSED_FRAGILE`), and stalled cash (`CASH_STALLED`), while amortizing shared CapEx across active ideas.
- **Mom-Test Bayesian Epistemology:** Polite compliments (`Opinion`, `1.25×` likelihood ratio) barely move confidence; real customer time (`Time`, `2.5×`) moves it moderately; hard commitments (`Cash` / paid pilots / LOIs, `6.0×`) move it decisively.
- **Declarative Meta as Single Source of Truth:** Currency (`USD` `$` default), budget ceilings, knockouts (`K1–K5`), 9-criterion rubric weights, taxonomy, and coherence rules live in `meta/*.json` — never hardcoded across UI or backend.
- **Zero-Dependency Local-First Sovereignty:** Zero npm build step, zero third-party Python packages, zero cloud database lock-in. Your entire brain lives in one local SQLite file (`data/aibo.db`) with rolling backups and atomic JSON snapshots.

### 1.3 Universal Mental Model (For Humans, AI Agents & Aliens)
If you have never seen Aibo (or earthly startups) before, Aibo is a **6-node directed epistemic state machine**:

```text
[1. Self-Graph]   (Who you are: budget, hours, payback, skills, assets, interests, anti-goals)
       │
       ▼ constrains & scores
[2. Thought Inbox] ──promote/synthesize──▶ [3. Opportunity Nodes] ──kill gate──▶ [Graveyard]
       │                                          │
       └────────────[6. Knowledge Graph Cross-Links (idea_links)]────────────┘
                                                  │
                                      evaluated by│tested by
                                                  ▼
                      [4. Evidence Ledger] ◀──▶ [5. Validation Bets]
                       (Atomic claims +          (Time-boxed real-world
                        contradiction checks)     experiments)
```

- **For Humans:** Dump raw thoughts → set your real-world limits → let Aibo rank the `#1` riskiest unknown → click **✦ Research This Gap** (auto-queued for Gemini) or **🧪 Log Validation Bet** → kill bad ideas early, double down on Prime Wedges.
- **For AI Agents:** Connect via MCP (`scripts/aibo_mcp.py` or `POST /mcp`), inspect `vos_get_capabilities` or `aibo_list_research_queue`, claim a job with a fencing `lease_token`, consult mid-research via `aibo_*` read tools, and submit schema-valid findings via `aibo_submit_research_result`.

---

## 2. Getting Started, Building, Running & Operations

### 2.1 Prerequisites
| Component | Requirement | Notes |
| :--- | :--- | :--- |
| **Core Runtime** | Python `3.10+` | **Zero external pip packages required** (100% Python standard library: `sqlite3`, `http.server`, `urllib`, `json`, `threading`, `fcntl`). |
| **Browser UI** | Modern / latest browsers only | Latest Chromium, Safari, or Firefox — zero legacy fallbacks/polyfills, zero bundler/transpiler needed. Tuned for 14–17" Retina/2K laptops (`~1210px`), 21–32" 2K/4K monitors & 65–70" 4K TVs (`>=1920px`), and 8.3–13" iPads (`744–1024px`). |
| **Test Suite** | Node.js `18+` (optional) | Needed only to run `tests/test_engine_parity.mjs` and `tests/test_ui_contracts.mjs`. |
| **Offline Gemma** | Ollama (optional) | Only needed for local offline embeddings/correlation/Mom-Test pre-processing. |
| **Autonomous Loop** | Gemini Mac App and/or Antigravity (`agy` CLI) | Optional; enables automated queue execution. |

### 2.2 Building & Running (Zero-Build Architecture)
Aibo intentionally has **no build step** (no Webpack, Vite, or `node_modules`). Editing a `.py`, `.js`, `.css`, or `.json` file takes effect immediately on server restart or browser reload.

```bash
cd <AIBO_DIR>

# Option 1: Recommended launcher (verifies Python & starts server on port 8790)
./start.sh

# Option 2: Direct Python launch with custom flags
python3 server.py --host 127.0.0.1 --port 8790

# Option 3: macOS double-click launcher
open start_aibo.command
```

Open **`http://127.0.0.1:8790/`** in your browser.

#### Server CLI Flags & Environment Variables
| Flag / Env Var | Default | Purpose |
| :--- | :--- | :--- |
| `--host` | `127.0.0.1` | Loopback bind address (keep loopback-only unless fronted by auth proxy). |
| `--port` / `VOS_PORT` | `8790` | HTTP port for UI, REST API, SSE `/api/events`, and Streamable HTTP `/mcp`. |
| `--no-inbox-watcher` | `false` | Disables the 2-second background watcher on `research_bridge/inbox/`. |
| `AIBO_MCP_TOKEN` | *(unset)* | When set, `POST /mcp` requires `Authorization: Bearer <token>` (returns `401` otherwise). |
| `VOS_QUIET_LOGS` | `0` | Set to `1` to suppress HTTP access log lines (used in automated tests). |

### 2.3 Blank-Slate vs. Example Dataset & Backups
Aibo ships as a **0-record blank slate** (`data/seed_data.json`). You can load or reset the 4-idea / 5-thought Example Project at any time:

```bash
# Load the safe Example Project (5 thoughts, 4 ideas, evidence, bets, cross-links)
python3 scripts/seed_sample_data.py --apply

# Reset SQLite back to a clean 0-record blank slate
python3 scripts/seed_sample_data.py --reset

# Verify SQLite integrity, compile all Python/JS, check meta coherence, and create backup
./scripts/verify_and_backup.sh

# Verify SQLite integrity only
python3 db.py --verify
```

Backups are stored in `data/backups/aibo_YYYYMMDD_HHMMSS.db` and an atomic JSON snapshot is maintained at `data/aibo_snapshot.json`.

### 2.4 Complete Repository Map
| Path | Layer | Role |
| :--- | :--- | :--- |
| `server.py` | HTTP/SSE/MCP | Stdlib `ThreadingHTTPServer`, static UI, REST API, SSE `/api/events`, Streamable HTTP `POST /mcp`, background `research_bridge/inbox/` watcher. |
| `db.py` | Persistence | SQLite WAL store (`data/aibo.db`), schema creation & additive migrations, atomic snapshots, rolling backups, CRUD & queue storage. |
| `domain_service.py` | Domain Logic | 6-entity orchestration, Thought promotion, Cross-Link graph, full-text `search_workspace()`, deterministic `analyze_patterns()`. |
| `meta_loader.py` | Scoring Engine (Py) | Loads `meta/*.json` and computes unit economics, 3-tier break-even, `CONSERVATIVE_STRESS`, MCDA, constraints, and VoI ranking. |
| `engine.js` | Scoring Engine (JS) | Browser UMD parity twin of `meta_loader.py` (`maxDiff: 0` enforced by CI/parity tests). |
| `gemini_bridge.py` | AI Bridge | Context-In prompt compiler (all 7 modes), fenced JSON extractor, v1.0–v1.5 validator, contradiction detector, preview diffing, atomic commit. |
| `gemma_preprocessor.py` | Local Mom-Test | Extracts structured Mom-Test claims (`Opinion`/`Time`/`Cash`) + Bayesian updates via local Ollama Gemma with offline heuristic fallback. |
| `research_queue.py` | Queue Engine | Dual-lane SQLite queue (`gemini_app` + `antigravity`), lease fencing, backoff/dead-letter, `research_bridge/outbox/` mirror + `QUEUE_INDEX.md`, Auto-Pilot planner, bounded chaining. |
| `prompt_templates.py` | Templates | Markdown template loader (`prompts/*.md`) with `{{var}}` substitution and frontmatter parsing. |
| `cache_store.py` | Caching | 30-minute stale-while-revalidate (SWR) RAM/gzip cache with ETag invalidation. |
| `index.html`, `style.css`, `styles/*.css` | UI Shell & Modular CSS | Mission-control dark/light console, native `<dialog>` modals, and zero-build `@layer` CSS manifest (`style.css`) importing 12 modular stylesheets in `styles/`. |
| `icons.js` | Vector Icon Kit | Zero-dependency 59-icon Lucide-style 24×24 stroke SVG UMD library (`window.AiboIcons` & `module.exports`, Node `vm`-safe; zero raw OS emojis across UI). |
| `app.js` | UI Controller | Hash routing (`#/overview`..`#/wiki`), native `document.startViewTransition()` tab transitions, contextual Constraint Ribbon visibility, SSE live sync, Tasks/Outreach workbench, Telemetry, Demo launcher. |
| `decision_ui.js` | Decision UI | Contextual Constraint Bar, 6D Parallel Axes default (`Axes (6/10)` switcher + collapsible `Range` toggle + collision-free `CAP` pill), 2D Cluster Radar, Next-Best-Action VoI Queue, Kill-Tree Drawer, Gemini Prompt/Ingest modals, and Graveyard progressive `<details>` cards. |
| `knowledge_ui.js` | Knowledge UI | Thought Inbox (1-line spark capture + collapsible `+ Add Details, Tags & Link` + resource-key linking + single `Promoted → Idea` pill), Patterns & 4-mode Cytoscape Canvas host (`#kgNodeDrawer`, Floating Action Pill Bar, direct edge wiring, Derive Idea), Cross-Link modal, `⌘K` Command Palette. |
| `circuit_graph.js` + `assets/vendor/` | Circuit Canvas | Vendored offline `cytoscape.min.js`, `dagre.min.js`, `cytoscape-dagre.js`, and UMD `VentureCircuitGraph` powering all 4 canvas modes (`Circuit Flow`, `Ecosystem Constellation`, `Feasibility Quadrants`, `Single-Idea Circuit Focus`), compound clustering, drag-to-pin layout persistence, and theme-token styling. |
| `queue_ui.js` | Queue UI | Research Queue view (`#/queue`), 2-column Dual-Lane Launchpad owning `Copy Gemini App Prompt` and `Run Antigravity Now` CTAs, lane switching, Alert triage, MCP Trace Inspector, Auto-Pilot rules. |
| `wiki_ui.js` | In-App Wiki | Live Markdown reader (`#/wiki`) backed by `/api/docs/<slug>` with sidebar TOC, GFM tables, copyable code blocks, internal `.md` cross-links, and instant block search. |
| `atlas.js`, `idea_detail.js`, `resources.js`, `ecosystem.js`, `spline.js`, `demo_tour.js` | Specialized UI | 2-row Ideas Studio, `Filters & Tags` track presets & collapsible Inspector drawer, Idea Detail Executive Brief + 6 progressive `<details class="dossier-drawer">` accordions, Resource Repository condensed filter bar, Buyers/Ecosystem `<select>` Outreach filter & humanized presets, Fritsch-Carlson spline renderer, 4-track Demo Tour & 4-tab Help Center. |
| `meta/*.json` & `meta/schemas/*.json` | Declarative Rules | `founder_constraints.json`, `knockouts.json`, `rubric.json`, `coherence_rules.json`, `ecosystem_rules.json`, `taxonomy.json`, `narrative_policy.json`, `capabilities.json`, and strict JSON Schemas. |
| `prompts/*.md` | Prompt Library | `research_gap.md`, `ask_gemini.md`, `log_validation_bet.md`, `synthesize_thoughts.md`, `analyze_patterns.md`, `custom_research.md`, `autonomous_worker_preamble.md`. |
| `research_bridge/` | File Bridge | Single mountable folder for Gemini Mac App containing `outbox/{pending,running,done,failed}` and `inbox/{processed,failed}`. |
| `scripts/aibo_mcp.py` | MCP Server | **32-tool** dual-transport MCP server (stdio + Streamable HTTP) with transparent offline SQLite fallback. |
| `scripts/research_worker.py` | Headless Worker | Runs `agy -p` / `gemini` / `mock` against queued jobs with `flock` exclusion, 120s heartbeats, stdout fallback, and zero-token idle exit. |
| `scripts/setup_automation.py` | Setup CLI | Idempotent installer for local MCP registration, Antigravity Scheduled Automation sidecar, and optional macOS `launchd`. |
| `scripts/ingest_research.py` | Inbox Watcher | Scans `research_bridge/inbox/`, detects `job_id`, commits atomically via `research_queue.submit_job_result()`, archives to `processed/` or `failed/`. |
| `scripts/local_hygiene.py`, `scripts/gemma_correlate.py` | Offline Gemma | RAM-aware Ollama semantic clustering, Buyer-Problem Wedges, synergy/duplicate/resource-family detection, non-destructive audit attachment. |
| `research/gap_planner.py`, `research/ingest_ideas.py` | 6D Discovery | 6D parametric white-space gap planner and strict batch idea ingestor. |
| `tests/` | Verification | `test_autonomous_research_loop.py`, `test_blank_slate_and_sanitization.py`, `test_decision_dashboard.py`, `test_knowledge_and_patterns.py`, `test_review_upgrades.py`, `test_engine_parity.mjs`, `test_ui_contracts.mjs`. |

---

## 3. System Architecture & Complete Data Model

### 3.1 System Topology

```mermaid
flowchart TB
  subgraph Browser["Browser Workbench (Vanilla ES6, Port 8790)"]
    UI["app.js · decision_ui.js · knowledge_ui.js · queue_ui.js · engine.js"]
  end

  subgraph Server["server.py (Stdlib ThreadingHTTPServer)"]
    REST["REST API (/api/*)"]
    SSE["SSE Stream (/api/events)"]
    HTTPMCP["Streamable HTTP MCP (POST /mcp)"]
    WATCH["Background Watcher (2s poll)"]
  end

  subgraph Core["Python Domain & AI Engines"]
    DS["domain_service.py · meta_loader.py"]
    GB["gemini_bridge.py · gemma_preprocessor.py"]
    RQ["research_queue.py"]
    HYG["scripts/local_hygiene.py"]
  end

  subgraph Storage["Local Storage"]
    DB[("SQLite WAL\ndata/aibo.db")]
    META["Declarative Rules\nmeta/*.json"]
    BRIDGE["research_bridge/\noutbox/ & inbox/"]
  end

  subgraph Runners["External AI & Automation"]
    GAPP["Gemini Mac App\n(Primary Lane: Connected Folder)"]
    AGY["Antigravity Sidecar / agy -p\n(Secondary Lane: Stdio/HTTP MCP)"]
    OLLAMA["Local Ollama\n(Gemma + EmbeddingGemma)"]
  end

  UI <-->|"JSON + ETag"| REST
  SSE -->|"db_changed"| UI
  REST --> DS & GB & RQ & HYG
  HTTPMCP --> RQ & DS & GB
  WATCH -->|"scripts/ingest_research.py"| RQ
  DS & GB & RQ & HYG <--> DB
  DS & GB --> META
  RQ <-->|"Mirror prompts & QUEUE_INDEX.md"| BRIDGE
  GAPP <-->|"Reads outbox/, writes inbox/"| BRIDGE
  AGY <-->|"32 MCP Tools (stdio or /mcp)"| HTTPMCP
  HYG & GB <-->|"127.0.0.1:11434"| OLLAMA
```

### 3.2 Complete SQLite Schema (`data/aibo.db`)
SQLite runs in **WAL mode** (`PRAGMA journal_mode=WAL`, `PRAGMA busy_timeout=15000`, `PRAGMA foreign_keys=ON`) guarded by a process-level lock (`_DB_LOCK`) and `BEGIN IMMEDIATE` write transactions.

| Table | Category | Key Columns & Purpose |
| :--- | :--- | :--- |
| `self_graph` | Core Entity 1 | `capital_ceiling`, `runway_months`, `weekly_hours_available`, `payback_horizon_days`, `risk_tolerance`, `ground_realities_note`, `interests_json`, `anti_goals_json`, `verifiable_skills_json`, `owned_assets_json`, `social_agency_json`. |
| `thoughts` | Core Entity 2 | `id`, `title`, `body`, `kind` (`spark\|observation\|market_note\|interest\|question\|gemini_snippet`), `tags_json`, `energy_score` (`1–5`), `status` (`raw\|incubating\|promoted\|archived`), `linked_idea_ids_json`, `linked_resource_keys_json` (auto-syncs `about_resource` links), `promoted_idea_id`, `source_url`. |
| `ideas` | Core Entity 3 | `id`, `name`, `track`, `opp_status` (`exploring\|validating\|active\|killed`), `review_status` (`inbox\|shortlisted\|dismissed`), `kill_criteria_json`, `kill_reason`, `required_weekly_hours`, `payback_days`, `leverage_tags_json`, `output_capability`, `output_domain`, `output_unit_cost`, `scores_json`, `econ_json`, `knockouts_json`, `dossier_json`, `sources_json`, `data_provenance`. |
| `evidence_ledger` | Core Entity 4 | `id`, `opportunity_id`, `claim`, `category` (`demand\|pricing\|buyer_access\|feasibility\|unit_economics\|competition\|regulatory`), `confidence` (`Verified\|Assumed\|Contradicted\|Unknown`), `risk_weight` (`1–5`), `evidence_mode` (`desk\|market`), `commitment_tier` (`opinion\|desk\|time\|cash`), `bayesian_prior_pct`, `bayesian_posterior_pct`, `source_url`, `contradicts_id`, `stance`, `actor`. |
| `evidence_opportunity_links` | M:N Join | `(evidence_id, opportunity_id)` allowing one verified market fact to inform multiple ideas simultaneously. |
| `validation_bets` | Core Entity 5 | `id`, `opportunity_id`, `evidence_id`, `title`, `hypothesis`, `success_metric`, `deadline`, `time_box_hours`, `budget_usd`, `status` (`planned\|running\|passed\|failed`), `outcome`. |
| `idea_links` | Core Entity 6 | Directional knowledge-graph edges across `idea\|thought\|entity\|resource\|equivalence_class` with `relation` (`synergy\|builds_on\|variant_of\|prerequisite\|shared_buyer\|shared_tech\|conflicts_with\|inspired_by\|provides\|needs\|supplies_stage\|buys_from\|equivalent_to\|substitutes_for\|funds\|manages_supply_for\|reusable_for\|about_resource\|composes_idea\|flows_into`), `strength` (`1–5`), `note`, `origin` (`manual\|gemini\|local_gemma`). |
| `circuit_flows` | Revenue Circuits | Directed typed edges (`agency\|material\|data\|capital\|revenue`) between `entity\|resource\|equivalence_class\|idea\|thought` nodes within an idea's lifecycle stage, carrying `unit_value_usd`, `latency_days`, `payment_terms_days`, `upfront_deposit_pct`, and `billing_cadence`. |
| `canvas_layouts` | Canvas State | Persisted pinned node coordinates `(view_key, node_key, x, y, pinned)` across `circuit`, `constellation`, `quadrants`, and `focus:<ideaId>`. |
| `equivalence_classes` & `equivalence_members` | Swap Pools | Interchangeable provider, procurer, 3PL, asset, or sub-idea (`member_type='idea'`) pools enabling SPOF detection and atomic swaps. |
| `entity_capabilities` & `idea_stage_assignments` | Stage Matrix | Participant `provides`/`needs` records and per-stage assignments across 9 canonical stages (`discovery`, `sourcing`, `prototype`, `build`, `pilot`, `fulfillment`, `distribution`, `finance`, `support`; aliases `validation->pilot`, `sales->distribution`), supporting `assignee_type='idea'`, `status='salvaged'`, `payment_terms_days`, `upfront_deposit_pct`, `billing_cadence`, and `pre_salvage_status`. |
| `research_jobs` | Autonomous Queue | `id`, `job_type`, `status` (`queued\|leased\|running\|completed\|failed\|cancelled\|dead_letter`), `target_runner` (`gemini_app\|antigravity\|any`), `priority`, `dedup_key`, `opportunity_id`, `evidence_id`, `prompt_text`, `outbox_rel_path`, `claimed_by`, `lease_token`, `lease_expires_at`, `attempts`, `max_attempts`, `next_eligible_at`, `chain_depth`, `result_raw`, `commit_summary_json`, `alerts_json`. |
| `research_job_events` | Queue Trace | Append-only event log per job (`enqueued`, `claimed`, `heartbeat`, `progress`, `mcp_consult`, `validation_rejected`, `committed`, `retried`, `failed`, `cancelled`). |
| `worker_heartbeats` | Worker Telemetry | `worker_id`, `runner_type`, `actor`, `status` (`idle\|working\|error`), `current_job_id`, `completed_count`, `failed_count`, `last_error`, `last_seen_at`. |
| `entities` | Ecosystem | Buyers, vendors, partners scored on `P·R·S·M·L` with outreach status, pain quotes, and Mom-Test flags. |
| `idea_entity_links` | Legacy Join | Links `ideas` to `entities` with `relation` and `sequence_step`. |
| `resources` & `idea_resources` | Resource Repo | Normalized reusable equipment, BoM items, and working capital shared across ideas. |
| `idea_notes` | Audit Log | Append-only `DECISION` and `FIELD_NOTE` entries attached to ideas (never overwritten by hygiene runs). |
| `belief_updates` | Epistemic Journal | Tracks challenged assumptions, raw observations, and proposed rule changes. |
| `agent_runs` | Attribution Audit | Append-only ledger of every mutation attributed to `founder`, `gemini`, `antigravity`, or `local_gemma`. |
| `meta_kv` | Config Store | Key-value JSON store for `profile`, `autopilot_config`, `focus_log`, `weekly_retros`, and UI metadata. |

### 3.3 Python ↔ JavaScript Parity & Live Sync
- **Zero-Diff Parity:** `meta_loader.py` (Python) and `engine.js` (Browser JS) implement identical deterministic math for unit economics, 3-tier break-even, constraints, MCDA, and VoI ranking. `node tests/test_engine_parity.mjs` asserts `maxDiff: 0` across 14+ candidates, 20-idea/200-atom scale fixtures, and 15 resource rows.
- **Real-Time Browser Refresh (SSE):** `GET /api/events` streams `event: db_changed` whenever SQLite's `data_version` or write counter advances (even from an external CLI/MCP process!). The browser automatically reloads state without losing unsaved slider edits in the Constraint Bar.

### 3.4 Zero-Build Modular `@layer` CSS & Vector Icon Architecture
Aibo's browser frontend remains **100% zero-build** (no bundler, preprocessor, or icon font) while using a modern CSS cascade architecture and a unified SVG icon kit:

- **`style.css` Cascade Manifest (`@layer`):** Declares deterministic cascade priority in 14 lines:
  ```css
  @layer tokens, base, layout, components, charts, views, overlays, responsive, motion;
  ```
  and imports **12 modular stylesheets** from `styles/`:
  | Stylesheet | `@layer` | Responsibility |
  | :--- | :--- | :--- |
  | `styles/tokens.css` | `tokens` | Single source of truth for all Dark & Light semantic colors via native `light-dark()`, AI Copilot tokens (`--ai-accent`, `--ai-ink`, `--ai-soft`, `--ai-border` via `color-mix(in oklab, ...)`), WCAG AA-calibrated `--border-control`, `#1D4ED8 -> #2563EB` `--brand-grad`, fluid `rem` typography tokens (`--text-2xs` `>= 11px` floor .. `--text-xl`), and `interpolate-size: allow-keywords`. |
  | `styles/base.css` | `base` | Fluid root type scale (`clamp(14px, 0.84rem + 0.18vw, 17px)`), `.aibo-ico` SVG alignment, `.micro-meta`, utility helpers, and global `:visited` link guard. |
  | `styles/shell.css` | `layout` | Zero-overflow single-row `52px` top header (`1210px` `#syncPill` clamp), contextual Constraint Ribbon (`.cfb-context-hidden`), wide-display container (`max-width: min(1920px, 95vw)`), `view-transition-name: aibo-view`, and `68ch` prose cap. |
  | `styles/components.css` | `components` | Buttons (`.btn-primary`, `.btn-ai`, `.btn-danger-ghost`), badges (`.telemetry-badge`, `.tag-ai`), inputs, `.filter-btn` + `.filter-count-pill`, and `--border-control` focus/outline contracts. |
  | `styles/charts.css` | `charts` | 6D Parallel Axes SVG styling, collision-free `CAP $...` pill halo/leader (`.ov-cap-pill-rect`, `.ov-cap-leader`), breached-strand contrast, and 2D Cluster Radar. |
  | `styles/view-overview.css` | `views` | Executive Cockpit `.overview-left-stack`, single-row `.ov-parallel-bar` with `#ovRangeToggleBtn`, integrated 4-up / 2×2 KPI strip (`#dashKpiGrid`), and Next-Best-Action `.nba-idea-link` ellipsis layout. |
  | `styles/view-atlas.css` | `views` | 2-row Ideas Studio toolbar (`.atlas-toolbar-primary` + `.atlas-toolbar-studio`), clickable card titles (`.atlas-card-title-link`), collapsible `.atlas-insp-more` Inspector drawer, and Idea Detail `.dossier-drawer` accordions. |
  | `styles/view-tasks-eco.css` | `views` | Fixed-column `#taskMatrixTable` desktop contract (`min-width: 0` + hiding col 6 `Updated` inside `@container (width < 760px)`), `@container (width < 520px)` narrow stacking, `#ecoOutreachFilter` `<select>`, and Ecosystem KPI/funnel/action-row alignment. |
  | `styles/view-knowledge.css` | `views` | Thought Inbox quick composer + `.thought-composer-more`, deduplicated `Promoted → Idea` pill, and Constellation Graph non-overlapping `.kg-bar-top`, `.kg-options-popover`, `.kg-legend-chip`, and inspector styling. |
  | `styles/view-telemetry-wiki.css` | `views` | Runway & Telemetry balanced simulator + `.telemetry-drawer` accordions, 2-column Dual-Lane Queue Launchpad, collapsible `Technical Bridge Paths`, and `#/wiki` iPad-safe search + Markdown prose/table/code formatting. |
  | `styles/overlays-motion.css` | `overlays` | Pure native `<dialog>` top-layer entry/exit (`@starting-style` + `transition-behavior: allow-discrete`), View Transitions (`::view-transition-old/new(aibo-view)`), `<details>::details-content` smooth expansion (`.dossier-drawer`, `.telemetry-drawer`, `.limits-leverage-drawer`, `.graveyard-details`, `.atlas-insp-more`, `.thought-composer-more`), tactile micro-press, and targeted `prefers-reduced-motion: reduce`. |
  | `styles/responsive.css` | `responsive` | 4 canonical breakpoints (`>=1920px`, `<=1120px`, `<=860px`, `<=540px`) plus `@container` table responsiveness. |
- **Zero-Fallback Hygiene:** Non-token stylesheets contain **zero hardcoded hex/rgba colors** and **zero legacy `@supports not` / JS dialog-exit shims**.
- **`icons.js` (59-Icon UMD SVG Kit):** Provides 59 Lucide-style `24×24` stroke SVG icons via `AiboIcons.svg(name, { size, className })`, `AiboIcons.names()`, and `AiboIcons.has(name)`. Works identically in browser (`window.AiboIcons`) and Node `vm` tests (`module.exports`), eliminating raw OS emoji inconsistencies across all 10 UI modules and `index.html`.

---

## 4. Exact Formulas, Constraints, Scoring & Epistemic Math

### 4.1 Hard Self-Graph Constraints & Soft Anti-Goals
Every Opportunity is evaluated against live Self-Graph limits (`capitalCeiling`, `weeklyHoursAvailable`, `paybackHorizonDays`, `runwayMonths`, `riskTolerance`):

| Violation Code | Trigger Condition |
| :--- | :--- |
| `CAPITAL_EXCEEDED` | `capitalRequired > capitalCeiling` |
| `HOURS_EXCEEDED` | `weeklyHours > weeklyHoursAvailable` |
| `PAYBACK_EXCEEDED` | `paybackDays > paybackHorizonDays` |
| `RUNWAY_EXCEEDED` | `paybackDays > runwayMonths * 30` |
| `RISK_EXCEEDED` | `maxUnrecoverableLoss > riskToleranceCap(capitalCeiling, riskTolerance)` |
| `ANTI_GOAL_CONFLICT` *(advisory)* | Whole-word regex match of any founder `antiGoals[]` phrase against the opportunity's title, description, buyer, or tags (non-blocking amber warning). |

### 4.2 MCDA Dimensions & Quadrant Classification (`0–100`)
Each active Opportunity receives five derived scores:
- **`market_pull` (0–100):** Combines bleeding-budget rubric score, verified demand/pricing evidence, buyer pain signals, and penalty for contradicted demand claims.
- **`personal_edge` (0–100):** Combines founder skill/asset/network lexical & tag overlap against Self-Graph `verifiableSkills`, `ownedAssets`, `socialAgency`, plus channel reach and moat scores.
- **`interest_fit` (0–100):** Overlap between founder `interests[]` (weighted) and opportunity domain/tags/problem statement (neutral `50%` when no interests are configured).
- **`confidence` (0–100%):** Evidence-tiered credibility score weighted by `Verified` claims (boosted by `Cash`/`Time` commitment tiers), `Assumed` claims, and penalized by `Unknown` high-risk gaps and `Contradicted` claims.
- **`effort` (0–100):** Normalized burden combining `weeklyHours`, `capitalRequired`, `paybackDays`, and build complexity (`effort_ease = 100 - effort`).

**Quadrant Assignment (50/50 Split):**
- `market_pull >= 50` & `personal_edge >= 50` → **`PRIME_WEDGE`** (Validate Now)
- `market_pull < 50` & `personal_edge >= 50` → **`UNFAIR_EDGE`** (Test Pull)
- `market_pull >= 50` & `personal_edge < 50` → **`MARKET_TRAP`** (Build Edge / Partner)
- `market_pull < 50` & `personal_edge < 50` → **`ELIMINATE`** (Defer / Kill)

**Sweet-Spot Convergence Score:**
$$\text{Convergence} = 0.35 \cdot \text{market\_pull} + 0.35 \cdot \text{personal\_edge} + 0.30 \cdot \text{interest\_fit}$$

### 4.3 Value-of-Information (VoI) Ranking (`rankNextBestActions`)
Aibo ranks every unresolved (`Unknown`, `Assumed`, `Contradicted`) Evidence Atom across active ideas to surface the single highest-leverage next move:
- Higher `riskWeight` (`1–5`), `Contradicted`/`Unknown` status, higher parent idea `Convergence`, constraint-passing status, and lower `effort` push an atom to `#1`.
- **Action Routing:**
  - `evidenceMode == "desk"` → routes to **✦ Research This Gap** (Gemini / Antigravity autonomous desk research).
  - `evidenceMode == "market"` → routes to **🧪 Log Validation Bet** (real-world customer/vendor experiment).

### 4.4 3-Tier Unit Economics, Break-Even & Stress Testing
- **Gross Margin:** `grossMarginPct = ((sellPrice - landedBom) / sellPrice) * 100`
- **3-Tier Break-Even Units:**
  - `OP` (Operating break-even): covers monthly fixed operating overhead.
  - `LIVING` (Founder living floor): covers operating overhead + founder monthly living draw.
  - `SAFE` (Safety margin): covers `LIVING` + configured safety buffer.
- **`CONSERVATIVE_STRESS`:** Evaluates survival under simultaneous shock (`0.75×` units, `0.90×` price, `1.15×` landed BoM).
- **Knockouts (`K1–K5`):** Declarative binary gates in `meta/knockouts.json` that flag structural dealbreakers independently of rubric scores.

### 4.5 Mom-Test Bayesian Confidence Update
Used in `gemma_preprocessor.py` and the `+ Ingest` Mom-Test pre-processor:

$$p_1 = \frac{p_0 \cdot \text{LR}}{p_0 \cdot \text{LR} + (1 - p_0)}$$

| Commitment Tier | Supports LR | Refutes LR | Neutral LR | Meaning |
| :--- | :---: | :---: | :---: | :--- |
| **`Opinion`** | `1.25×` | `0.75×` | `1.00×` | Polite praise, hypothetical "I would use this", general commentary. |
| **`Time`** | `2.50×` | `0.40×` | `1.00×` | Intro to decision-maker, data export shared, multi-hour pilot setup. |
| **`Cash`** | `6.00×` | `0.15×` | `1.00×` | Paid pilot, deposit, signed purchase order / LOI, or explicit budget refusal. |

Default priors by existing belief confidence: `Verified = 85%`, `Assumed = 50%`, `Unknown = 35%`, `Contradicted = 20%`.

### 4.6 Circuit Continuity, Shared CapEx Amortization & Swap Math (`evaluate_idea_circuit`)
- **Stage Canonicalization:** `normalize_idea_stage` maps legacy `validation -> pilot` and `sales -> distribution` across the 9 unified stages (`discovery`, `sourcing`, `prototype`, `build`, `pilot`, `fulfillment`, `distribution`, `finance`, `support`).
- **Sequential Fallback Flows:** When an idea has 0 explicit `circuit_flows`, `infer_sequential_fallback_flows` generates deterministic inferred edges linking sorted stage assignments (`agency | material | data | capital`) plus `revenue` return edges from demand participants.
- **Shared CapEx & Sub-Idea Rollup:** CapEx resources shared across $N \ge 2$ non-killed ideas save $\sum \text{cost} \cdot (1 - 1/N)$; composed sub-ideas contribute $\text{circuitCapex} / \text{parentCount}$ to CapEx and `outputUnitCost` (or `circuitVariableCost`) to unit BoM, while `circuitLeadTimeDays` sums the maximum latency across active stages.
- **Verdict Precedence:** `OPEN_NO_SUPPLY` → `OPEN_NO_DEMAND` → `CASH_STALLED` (`CM <= 0`, `GM < 15%`, `CAR > capitalCeiling`, `leadTime > paybackHorizonDays`) → `CLOSED_FRAGILE` (1-member SPOF pool or high-resistance hop `>14d` / `>70%` sell price / `high` switching cost) → `CLOSED_PROFITABLE`.
- **Zero-Mutation Swap Simulation (`simulate_circuit_swap`):** Virtualizes `single`, `idea`, or `workspace` stage assignments + mirrored flow endpoints, enforces DAG acyclicity (`find_idea_cycle_path`), and returns `before`, `after`, and `deltas` (`capexDelta`, `variableCostDelta`, `leadTimeDelta`, `grossMarginPctDelta`, `breakEvenUnitsDelta`, `verdictChanged`).

### 4.7 Reverse-Circuit Opportunity Synthesis (`synthesize_reverse_circuits_pure` / `synthesizeReverseCircuitsPure`)
- **5 Intersected Pools:** (1) unused `provides` participant capabilities, (2) standalone/salvaged bench assets (`isStandalone`, `reuseTier == 'bench'`, or `salvaged_from:*`), (3) active sub-idea `outputCapability` contracts, (4) documented buyer `needs[]`, and (5) finance/channel agencies (`Financial Provider`, `Partner`, `Distributor`).
- **Pair Scoring (`0–100`):** `compatibilityScore = tokenOverlapScore (0..40) + domainCategoryFit (0..25) + economicHeadroomFit (0..20) + benchAndReadinessBonus (0..15)`.
- **`preWiredPct` (`0–100%`):** `+35` (supply/bench/sub-idea covers `sourcing`/`build`) `+ 30` (buyer covers `distribution`/`pilot`) `+ 20` (sub-idea/bench covers `prototype`/`build`) `+ 15` (finance/channel agency covers `finance`/`distribution`). Excludes `(supplyKey, buyerKey)` pairs already co-assigned in active ideas and emits deterministic `blueprintId` (`bp-<sha1[:12]>`), `missingHops[]`, and `projectedEconomics`.

### 4.8 90-Day Cash-Conversion Cycle & Negative Working-Capital Math (`simulate_cash_conversion_cycle`)
- **Working-Capital Component Formulas:**
  $$\text{DSO} = \text{round}\!\left(\text{buyerPaymentTermsDays} \cdot \left(1 - \frac{\text{buyerDepositPct}}{100}\right),\, 2\right)$$
  $$\text{DPO} = \text{round}\!\left(\text{supplierTermsDays} \cdot \left(1 - \frac{\text{supplierDepositPct}}{100}\right),\, 2\right)$$
  $$\text{DIO} = \text{round}\!\left(\sum_{s \in \{\text{sourcing, prototype, build, fulfillment}\}} \max(\text{latency}_s),\, 2\right), \qquad \text{CCC} = \text{round}(\text{DIO} + \text{DSO} - \text{DPO},\, 2)$$
- **Day `0..90` Cash Curve (`91` points):** Simulates CapEx outflows, staggered multi-stage supplier COGS cohorts (`c_day = 0, 30, 60`), customer revenue cohorts (`one_time | monthly | annual` where `annual` collects `12×` monthly revenue), and revolving credit draws/interest (`creditAprPct` default `0.0`). Emits `peakWorkingCapitalDrawUsd`, `peakDrawDay`, `endingCashDay90Usd`, `isNegativeWorkingCapital` (`monthlyRevenue > 0 and CCC < 0`), `passesCapitalCeiling` (`peakWorkingCapitalDrawUsd <= capitalCeiling + creditLineUsd`), `cashStalled`, and `bufferDelta`.

### 4.9 Cross-Idea Portfolio Leverage & Kill-to-Salvage (`compute_portfolio_agency_leverage`, `_salvage_opportunity_assets`)
- **Portfolio Agency Leverage:** Rolls up `activeIdeaCount`, `totalStageSlots`, `projectedMonthlySpendUsd`, `projectedAnnualSpendUsd`, `portfolioConcentrationPct`, `moqPoolingEligible` (`activeIdeaCount >= 2`), and `negotiationPlaybook` across active ideas, while identifying **Dual-Sided Entities** (`dualSidedEntities[]`) holding both `needs[]` and `provides[]` or bridging demand and supply/channel roles.
- **Lossless Kill-to-Salvage & Restore:** `kill_opportunity()` / `recycle_opportunity()` marks stage assignments `'salvaged'` (saving `pre_salvage_status`), tags linked units with `salvaged_from:<opp_id>`, recalculates active-only `reuseTier` (`bench` when unused), and logs `graveyard_salvage`; `restore_opportunity()` (and un-killing via `POST /api/decision/opportunities`) reverses salvage losslessly and clears `salvaged_from:<opp_id>` cleanly even when it is the final tag.

---

## 5. Complete User Interface & Visualization Guide

### 5.1 Navigation, Global Chrome & Human-vs-AI Visual Grammar
- **7 Primary Views:**
  1. **Overview (`#/overview`)** — Executive Cockpit pairing the **6D Parallel Axes** (default, with `Axes (6/10)` studio switcher and collapsible `Range` toggle) and integrated KPI strip on the left with the `#1` Next-Best-Action VoI Queue (single-row actions + `Research` / `Reach Out` / `Decide` filters) and High-Severity Research Alert Banner on the right.
  2. **Thoughts (`#/thoughts`)** — Zero-friction 1-line spark capture with a collapsible `+ Add Details, Tags & Link` drawer (persisted open state), single clickable `Promoted → Idea` / `Linked → Idea` pills, tag/status/kind filters, multi-select 1-click **Synthesize with Gemini**, and 1-click **Promote** to Idea (creates an `inspired_by` link automatically).
  3. **Ideas (`#/ideas`) & Idea Detail (`#/ideas/<id>`)** — 2-row Ideas Studio bar (`All`, `Inbox`, `Shortlisted`, `Out of Limits`, `Killed / Dismissed` in the primary strip; track filters `HW/SW Automation`, `Quiet Low-Tech`, `Meta Ideas`, hygiene toggles, and orthogonal tags tucked cleanly in `Filters & Tags`), humanized sort labels (`Best Decision Fit`, `Conservative Monthly Surplus`, `Lowest Capital at Risk`, `Feasibility Score`, `Fastest Time to Cash`, `Highest Evidence Level`), directly clickable Idea card titles, calm Inspector with collapsible `9-Criterion Breakdown, Unit Econ & Correlations`, and a focused **Idea Detail** cockpit (above-the-fold Executive Brief + 3-Tier Unit Economics + 4-Risk strip + 6 persistent progressive `<details class="dossier-drawer">` accordions).
  4. **Patterns (`#/patterns`)** — Interactive **4-Mode Circuit & Constellation Canvas** (`Circuit Flow`, `Ecosystem Constellation`, `Feasibility Quadrants`, `Single-Idea Circuit Focus`) with Floating Action Pill Bar, `#kgNodeDrawer`, direct edge wiring, and collapsible drawers below for Sweet-Spot Convergence, Recurring Themes, Shared Leverage, Blind-Spot Patterns, Resource & Ecosystem Clustering Studio, and Cross-Reference Links Ledger.
  5. **Resources (`#/resources`)** — 5-tab Unified Hub (`All Units`, `Participants`, `Physical & Financial Assets`, `Swap Pools`, `Reuse & Correlation Radar`), 6-category clustering studio, SPOF alerts, and standalone Unit Dossiers (`#/resources/<type>/<id>`).
  6. **Tasks (`#/tasks`)** — Unified Validation Bets & action tracker (`#taskMatrixTable` fixed-column desktop matrix with segmented `Type` & `State` filters) with track-aware Outreach Workbench (`SaaS Pilot DM`, `Vendor RFQ`, `Partner / 3PL SLA & Pilot Quote` — preserving exact tab titles).
  7. **Graveyard (`#/graveyard`)** — Killed ideas with Title, Track, mandatory `kill_reason`, `Inspect Tree` / `Restore`, and a collapsible `View Original Thesis & Evidence` drawer per card.
- **Secondary Views & Overlays:**
  - **Queue (`#/queue`):** Dual-Lane Research Queue & Auto-Pilot launchpad.
  - **Ecosystem (`#/ecosystem`):** `Role` pills, `Outreach` `<select>` (`All Outreach`, `Not Contacted`, `Contacted`, `Verified`), `Idea` select, and humanized `Weighting` presets (`Balanced`, `Cost Priority`, `Prototype Speed`, `Low MOQ Flexibility`, `Strategic Fit`).
  - **Telemetry (`#/telemetry`):** Balanced 12-field Backward Break-Even Simulator + Surplus Curve and Stage-Gate Capital Envelope + Live Cash Ledger above the fold, followed by 3 progressive `<details class="telemetry-drawer">` drawers (*Portfolio Calibration & Assumption Stress-Test*, *Founder Calibrator & Disk Controls*, *Parametric Specs, Coherence Audit, Weekly Retro & Constitution*).
  - **My Limits (`#selfGraphDialog`):** Core quantitative limits, Personal Interests, Anti-Goals, and Ground Realities up front, with `Skills, Owned Assets & Network Leverage` grouped inside a collapsible `<details class="limits-leverage-drawer">`.
  - **Kill Tree Drawer (`#opportunityDrawerDialog`):** Primary action row (`Research This Gap`, Inspect Prompt, `Paste Result`, `Kill` / `Restore`) and compact secondary row (`+ Evidence`, `+ Bet`, `+ Link`, `Open Full Dossier →`).
- **Streamlined Single-Row Top Bar (Home Logo + 6 Global Controls):**
  - **Clickable Aibo Home Logo (`#brandHomeLink`):** Clicking the **Aibo** brand mark/title (`<a href="#/overview">`) returns immediately to the Decision Overview cockpit from any screen.
  1. **`⌘K Search`** (or `/` key) — Universal instant search + quick commands (*Open Research Queue*, *Copy Gemini Mac App Batch Prompt*, *Start Guided Demo*, *Open Master Wiki*, *Capture Thought*, *Edit Limits*, *Paste Gemini JSON*).
  2. **`Queue`** (`#/queue`) — Dual-Lane Research Queue & Auto-Pilot console with live active job counter and crimson unread-alert dot.
  3. **`+ Ingest`** (`.btn-ai` violet sparkle) — Manual paste/drop JSON modal + **Pre-Process Raw Notes (Local Gemma)** Mom-Test Bayesian staging view.
  4. **1-Click Theme Toggle** — Sun/Moon button directly in the top bar switching between **Obsidian Studio (Dark)** and **Alabaster Daylight Studio (Light)** themes via native CSS `light-dark()`.
  5. **`? Help & Learn`** — 4-tab Help Center (*Start Here*, *Use Cases*, *AI, Gemma & API*, *Glossary & Formulas*) with unified Title Case CTAs (`Full 9-Step Demo`, `Brain Dump Demo (4)`, `Load Example Project`, `Clear to Blank Slate`, `Browse All 8 Use Cases →`) and 1-click launch buttons for **Guided Demo** (4 interactive tracks) and **Master Wiki** (`#/wiki`).
  6. **`⋯ Workspace Menu`** — Top **`Learn & Docs`** section (**Guided Demo Tour** & **Docs & Reference Wiki**), followed by secondary views (**Resources Repository**, **Buyers & Ecosystem**, **Runway & Telemetry**), **Local Gemma (Ollama)**, **Log Focus Time**, **Sync from SQLite**, and **Backup Snapshot**.
- **Studio Theme, Calm Chrome & G2 Motion Choreography:**
  - **Obsidian Studio (Dark) & Alabaster Daylight Studio (Light):** Deep Obsidian dark and crisp Alabaster daylight surfaces paired with harmonious indigo-blue primary tokens (`#60A5FA` / `#1D4ED8`), subtle top-center ambient aurora wash, top specular sheen on panels/KPIs, calm frosted neutral status pills & segmented toggles, and subtle studio gradients (`--brand-grad`, `--ai-grad`) with diagonal hover shimmer reserved for hero CTAs.
  - **G2 Motion Choreography (Reduced-Motion Safe):** Live beacon pulse on the sync LED, staggered card-rise entrances (`40ms` step) with `translateY(-2px)` hover lift, `:active` `scale(0.98)` press physics, 6D parallel strand hover bloom & sibling dimming, constellation/matrix node hover bloom, and `blur(8px)` frosted dialog backdrops with spring scale entrance.
- **Human-vs-AI Visual Grammar:**
  - **Violet AI Copilot (`.btn-ai`, `.tag-ai`):** Powered by `color-mix(in oklab, ...)` tokens (`--ai-accent`, `--ai-ink`, `--ai-soft`, `--ai-border`) to make every AI-delegated action immediately distinct (`+ Ingest`, `Research This Gap`, `Synthesize with Gemini`, `Analyze Patterns with Gemini`, `Run Antigravity Now`, `Gemini Gap Brief`, `Gemma Wedges`).
  - **Blue Human Decision (`.btn-primary`):** Reserved for direct founder commitments (`Promote`, `Log Validation Bet`, `Save Limits`, `Create Opportunity`).
  - **Crimson Destructive / Kill (`.btn-danger-ghost`):** Signals irreversible or high-caution actions (`Kill & Archive`, `Delete`, high-severity contradiction alerts).
  - **Zero Raw OS Emojis:** All UI chrome, badges, and buttons render crisp 24×24 stroke vector icons from `icons.js` (`window.AiboIcons`).
- **Native View Transitions & Universal Top-Right `×` Close Modals:**
  - Cross-tab route switches in `applyRoute()` animate smoothly via native `document.startViewTransition()` (`view-transition-name: aibo-view` on `#mainContent`, automatically bypassed when `prefers-reduced-motion: reduce` is enabled).
  - All 26 modals and drawers use pure native `<dialog>` top-layer transitions (`@starting-style` + `transition-behavior: allow-discrete` + `overlay`) with a standardized top-right **`×` Close** icon button (`.dialog-close-x` / `data-close-dialog`, `title="Close (Esc)"`) separated cleanly from header action buttons — replacing legacy `ESC / CLOSE` text buttons.

#### Live Studio Gallery: Obsidian Dark vs. Alabaster Light (`#/overview` & `#/wiki`)

| Obsidian Studio (Dark) | Alabaster Daylight Studio (Light) |
| :---: | :---: |
| ![Decision Overview in Dark Mode](docs/screenshots/overview-dark.png) | ![Decision Overview in Light Mode](docs/screenshots/overview-light.png) |
| ![In-App Documentation Wiki in Dark Mode](docs/screenshots/wiki-dark.png) | ![In-App Documentation Wiki in Light Mode](docs/screenshots/wiki-light.png) |

### 5.2 Contextual Constraint Ribbon
- **Context-Aware Visibility:** The Constraint Ribbon automatically **shows** on decision and portfolio-evaluation views (**`Overview`**, **`Ideas`**, **`Patterns`**, **`Tasks`**, **`Telemetry`**) and automatically **hides** (`.cfb-context-hidden`) on focused capture, reading, and queue views (**`Thoughts`**, **`Graveyard`**, **`Queue`**, **`Wiki`**, **`Resources`**, **`Ecosystem`**) so reading and writing surfaces stay uncluttered.
- **Live What-If Controls:** Adjust **Budget**, **Hours/wk**, **Payback days**, and **Risk Tolerance** in real time via sliders or by clicking any numeric pill to type an exact value. Toggle **Dim** vs **Hide** for ideas breaching limits. Unsaved changes highlight **Save \*** and reveal **Reset**; live slider values are automatically forwarded into compiled Gemini prompts (`constraintOverrides`) without overwriting your saved Self-Graph until you click **Save**.
- **Responsive Layout:** Stays on a single unwrapped row down to `1120px`, and collapses cleanly behind an expandable drawer on narrow/iPad portrait screens (`<=860px`).

### 5.3 Interactive 4-Mode Circuit & Constellation Canvas (`#/patterns` · Cytoscape.js)
Powered by offline vendored **Cytoscape.js + Dagre** (`circuit_graph.js` + `assets/vendor/`), the `#/patterns` canvas unifies portfolio patterns and revenue circuits into **4 interactive spatial modes**:

- **4 Canvas Modes:**
  1. **`Circuit Flow` (`circuit`):** Left-to-right Dagre flow topology showing supply entities/resources → equivalence swap pools → composed sub-ideas → target ideas → buyers → `revenue` closing loops, with verdict badges (`CLOSED_PROFITABLE`, `CLOSED_FRAGILE`, `CASH_STALLED`, `OPEN_NO_DEMAND`, `OPEN_NO_SUPPLY`).
  2. **`Ecosystem Constellation` (`constellation`):** Force-directed CoSE layout with collapsible compound containers grouped by `equivalence_class`, `resource_role`, `idea_stage`, `capability_need`, `reuse_tier`, `connectedness`, `theme`, `thought`, `track`, or `feasibility`.
  3. **`Feasibility Quadrants` (`quadrants`):** Maps ideas onto a 4-quadrant coordinate plane with selectable **X** and **Y** axes (`Personal Edge`, `Market Pull`, `Interest Fit`, `Evidence Confidence`, `Feasibility Score`, `Convergence`).
  4. **`Single-Idea Circuit Focus` (`focus`):** Isolates a single `focusIdeaId` and its full upstream/downstream supply, sub-idea, swap-pool, and buyer circuit.
- **Floating Action Pill Bar, `#kgNodeDrawer` & Direct Edge Wiring:**
  - Compact top bar + Floating Action Pill Bar for mode switching, flow-type filtering (`agency | material | data | capital | revenue`), zoom/fit, **Direct Edge Wiring** (click source node → click target node to create `circuit_flows` or `idea_links` with DAG cycle validation), **Derive Idea from Selection** (`POST /api/ideas/derive-from-nodes`), and **Reset Layout**.
  - Dragging any node pins its coordinates into SQLite `canvas_layouts` (`PUT /api/canvas-layout`).
  - Clicking any node or edge opens `#kgNodeDrawer` showing live circuit continuity metrics, SPOF fuses, high-resistance hops, before/after swap simulation (`POST /api/stage-assignments/<id>/swap/preview`), and quick jump to Idea Dossier / Unit Dossier.

| Constellation Graph (Dark Mode) | Constellation Graph (Light Mode) |
| :---: | :---: |
| ![Constellation Graph in Dark Mode](docs/screenshots/patterns-dark.png) | ![Constellation Graph in Light Mode](docs/screenshots/patterns-light.png) |

### 5.4 Executive Cockpit, Ideas Studio, Dual-Lane Queue & Multi-Display Design
- **Executive Cockpit Overview (`#/overview`):**
  - Left column (`.overview-left-stack`) stacks the **6D Parallel Axes** chart directly above the integrated KPI strip (`#dashKpiGrid`: 4-up at `>=1360px`, 2×2 at `1120–1359px`).
  - Single-row `.ov-parallel-bar` keeps the **Axis** selector, `← 0/3 →` cycler, **`Range`** collapsible toggle (`#ovRangeToggleBtn`), **`Axes (6/10)`** switcher, and **`All`** toggle cleanly aligned without wrapping onto orphan rows.
  - Defaults to **6 core decision axes** (`Market Pull`, `Pers. Edge`, `Confidence`, `Risk Cap`, `Gross Margin`, `Payback`) with an **`Axes (6/10)`** toggle to expand up to all 10 rubric/economics dimensions.
  - The capital ceiling marker renders as a collision-free **`CAP $...` pill halo with leader line** in the top callouts layer, avoiding overlap with rail ticks (`0%`/`50%`/`100%`) and active strand dots.
  - Right column surfaces the **Next-Best Action VoI Queue** with a live-counted **Category Filter Bar** (`#nbaCategoryFilterBar`: **`All`**, **`Research`** for AI desk gaps, **`Reach Out`** for customer/vendor calls & validation bets, and conditional **`Decide`** for contradicted high-risk `>= 4` claims requiring kill/pivot decisions). Each card displays its category pill, quiet VoI rank badge, full single-line CSS-ellipsized idea link (`.nba-idea-link` + native tooltip), claim summary, and a crisp single-row `.btn-ai` vs `.btn-primary` vs `.btn-danger-ghost` CTA bar.
- **2-Row Ideas Studio & Clickable Cards (`#/ideas`):**
  - Streamlined into two tight single-line rows on desktop (`>=1120px`): `.atlas-toolbar-primary` (`All`, `Inbox`, `Shortlisted`, `Out of Limits`, `Killed / Dismissed`, Sort, and `Filters & Tags` toggle) and `.atlas-toolbar-studio` (6D/2D/Wedges mode toggle, Cluster select, Pareto Spotlight, Search, and View Options). Track presets (`HW/SW Automation`, `Quiet Low-Tech`, `Meta Ideas`), hygiene toggles (`Include Graveyard`, `Hide Suspects`), presets, and orthogonal tags live inside `#atlasFilterDrawer`.
  - Every Idea card title (`.atlas-card-title-link`) is directly clickable to open the Kill-Tree / Dossier. On sparse manual ideas, missing optional fields collapse into a single inline **`Complete missing dossier fields →`** prompt instead of repeating `Not specified` rows.
- **Dual-Lane Queue Launchpad (`#/queue`):**
  - Top `.section-head` keeps **`+ Custom Job`**, **`Autopilot`**, and **`Rules`**, while the **2-column Launchpad** below owns the primary lane CTAs: **Lane 1 (`Gemini App (Outbox)`)** with 1-click **`Copy Gemini App Prompt`** and **Lane 2 (`Antigravity (MCP)`)** with `.btn-ai` **`Run Antigravity Now`** and **`+ Custom Job`**. Raw filesystem paths are tucked neatly inside a collapsible **`Technical Bridge Paths`** (`<details>`) disclosure.
- **Modern-Only Retina / 2K / 4K / TV & iPad Display Design:**
  - Built exclusively for modern browsers with fluid root scaling (`clamp(14px, 0.84rem + 0.18vw, 17px)`), `rem` typography tokens, `max-width: min(1920px, 95vw)` wide-canvas layouts, and `68ch` prose reading width in `#/wiki`.
  - **4 Canonical Breakpoints (`styles/responsive.css`):** `>=1920px` (21–32" 2K/4K monitors & 65–70" 4K TVs), `<=1120px` (compact laptops / 14–17" Retina at 125% scaling `~1210px`), `<=860px` (8.3–13" iPads `744–1024px` portrait with collapsible Constraint Ribbon & Apple HIG `40–44px` touch targets), and `<=540px` (optional zero-overflow single-column phone fallback), plus `@container` table responsiveness (`<480px` for `#ledgerTable`, `<520px` for `#taskMatrixTable`).

#### Ideas Studio, Thought Inbox, Kill Tree, Tasks & Graveyard Gallery

| Surface | Dark / Light Preview |
| :--- | :---: |
| **Ideas Cluster Atlas (`#/ideas`)** | ![Ideas Cluster Atlas in Dark Mode](docs/screenshots/ideas-dark.png) |
| **Ideas Cluster Atlas (Light)** | ![Ideas Cluster Atlas in Light Mode](docs/screenshots/ideas-light.png) |
| **Idea Detail Cockpit (`#/ideas/<id>`)** | ![Idea Detail Cockpit in Light Mode](docs/screenshots/idea-detail-light.png) |
| **Kill Tree Drawer (`#opportunityDrawerDialog`)** | ![Kill Tree Drawer in Light Mode](docs/screenshots/kill-tree-light.png) |
| **Thought Inbox (`#/thoughts`)** | ![Thought Inbox in Light Mode](docs/screenshots/thoughts-light.png) |
| **Task Execution Matrix (`#/tasks`)** | ![Task Execution Matrix in Dark Mode](docs/screenshots/tasks-dark.png) |
| **Task Execution Matrix (Light)** | ![Task Execution Matrix in Light Mode](docs/screenshots/tasks-light.png) |
| **Graveyard Institutional Memory (`#/graveyard`)** | ![Graveyard Log in Dark Mode](docs/screenshots/graveyard-dark.png) |

---

## 6. Bidirectional Gemini Loop & Dual-Lane Autonomous Research

### 6.1 Prompt Library (`prompts/*.md`) & Strict JSON Schema (`v1.0`–`v1.5`)
All prompts are editable Markdown templates in `prompts/`:
1. `research_gap.md` — Adversarial desk research on the highest-risk `Unknown`/`Assumed`/`Contradicted` claim.
2. `ask_gemini.md` — Market & buyer validation copilot (scripts, channels, objections).
3. `log_validation_bet.md` — Designs time-boxed offline experiments (`suggested_validation_bets[]`).
4. `synthesize_thoughts.md` — Turns selected raw thoughts into structured `new_opportunities[]` + `suggested_links[]`.
5. `analyze_patterns.md` — Cross-idea portfolio leverage, shared distribution, and missing cross-links.
6. `custom_research.md` — Ad-hoc founder research brief scoped to an optional opportunity.
7. `autonomous_worker_preamble.md` — Wraps any prompt with `job_id`, `lease_token`, mid-research MCP protocol, and `research_bridge/inbox/` submission rules.

Responses must contain **one fenced ```` ```json ```` block** conforming to `meta/schemas/gemini_research_response.schema.json` (`schema_version`: `"1.0"`–`"1.5"`), supporting `job_id`, `target_opportunity_id`, `belief_id`, `verdict`, `confidence_delta`, `evidence_atoms[]`, `new_opportunities[]`, `suggested_links[]`, `discovered_entities[]`, `discovered_resources[]`, `equivalence_classes[]`, `circuit_flows[]`, `idea_as_resource_assignments[]`, `output_capability` / `output_domain` / `output_unit_cost`, `suggested_validation_bets[]`, `opportunity_updates` (including `recommend_kill` and `triggered_kill_criteria[]`), and `recommended_next_gap`.

### 6.2 Contradiction Detection, Full Auto-Commit & Safety Guardrails
Every ingestion runs through `gemini_bridge.preview_gemini_ingestion()` before committing:
- **Automatic Contradiction Detection:** Flags opposing polarity/negation, `>2×` quantitative divergence, or upper-bound clashes against existing claims in the same category.
- **Full Auto-Commit:** Schema-valid autonomous job outputs commit atomically to SQLite (with a rolling 60-minute pre-commit `.db` backup).
- **High-Severity Alert Badges:**
  - `VERIFIED_CONTRADICTION` — Incoming finding contradicts an existing `Verified` claim.
  - `RECOMMEND_KILL` — Gemini recommends killing the opportunity based on new evidence.
  - **Hard Safety Invariant:** Aibo **NEVER** auto-kills an opportunity. Kill recommendations surface as crimson alert badges in Overview, the Opportunity Drawer, and `#/queue` for explicit founder sign-off.

### 6.3 Dual-Lane Architecture (Quota Conservation)
Both lanes share the **exact same atomic SQLite queue** (`research_jobs`):

#### Lane 1: Gemini Mac App (`target_runner: "gemini_app"` — Primary Default)
Designed so you can run bulk research using your Gemini Desktop App subscription **without consuming Antigravity credits**:
1. Every queued job is mirrored to `research_bridge/outbox/pending/<job_id>__<slug>.md` with a live index at `research_bridge/outbox/QUEUE_INDEX.md`.
2. Mount **only `<AIBO_DIR>/research_bridge/`** in Gemini Mac App **Connected Folders** (least privilege — Gemini never sees `data/aibo.db`, backups, or source code).
3. In Aibo's **Queue** view (`#/queue`), click **Copy Gemini App Prompt** inside the Gemini Mac App lane card (or press `⌘K` → *Copy Gemini Mac App Batch Prompt*) and run it in Gemini Mac App (or a scheduled Gemini Task).
4. Gemini saves each completed Markdown/JSON output into `inbox/<job_id>_result.md` inside the mounted `research_bridge/` folder.
5. `server.py`'s 2-second background watcher (`scripts/ingest_research.py`) matches `job_id` (from JSON, YAML frontmatter, or filename), validates, commits via `research_queue.submit_job_result()`, moves the prompt to `research_bridge/outbox/done/`, archives the drop to `research_bridge/inbox/processed/` (or `failed/` + `.error.json` on invalid schema), and pushes `db_changed` via SSE to update the UI immediately.

#### Lane 2: Antigravity MCP & Headless CLI (`target_runner: "antigravity"` / `"any"` — Quota-Protected)
Designed for high-leverage deep runs that need **mid-research MCP consultation** against your live workspace:
- **Setup (one command):**
  ```bash
  python3 scripts/setup_automation.py --install-mcp --install-sidecar
  python3 scripts/setup_automation.py --status
  ```
  This registers the `aibo` stdio MCP server (`agy mcp add` + `~/.gemini/config/mcp_config.json`) and installs the hourly **`Aibo Research Queue Runner`** Antigravity Scheduled Automation sidecar (`0 * * * *` in your local IANA timezone). Enable it explicitly in Antigravity's Automations panel (`sidecar://dashboard`).
- **Quota Protection:** Antigravity scheduled runs ONLY claim `target_runner IN ('antigravity', 'any')` (never stealing `gemini_app` jobs) and enforce a dedicated daily cap (`maxAntigravityJobsPerDay = 3`, `maxJobsPerRun = 1`).
- **Headless Worker (`scripts/research_worker.py`):**
  ```bash
  # Drain 1 eligible Antigravity job via agy -p (exits immediately with 0 tokens if queue is empty)
  python3 scripts/research_worker.py --once --runner agy

  # Run a specific job immediately (also triggered by "Run Antigravity Now" in the UI)
  python3 scripts/research_worker.py --once --job-id job-abc1234567

  # Run isolated self-test (verifies idle_exit, mcp_submit, stdout_fallback)
  python3 scripts/research_worker.py --self-test
  ```
  Features `fcntl.flock` single-instance locking, 120-second lease heartbeats, exponential backoff (`60s × 2^(attempts-1)`) up to `max_attempts = 3` → `dead_letter`, and a stdout JSON fallback safety net if the CLI exits `0` without calling `aibo_submit_research_result`.
- **Auto-Pilot & Bounded Chaining:** Toggleable in `#/queue` (`⚙ Rules`). Auto-Pilot deterministically queues top-VoI `desk` gaps (Rule 1), accumulated `raw` thoughts ≥3 (Rule 2), periodic portfolio pattern scans (Rule 3), and **Circuit-Defect Remediation (Rule 4)** (`autoEnqueueCircuitDefects` default `true`, `circuitDefectLimit` default `3` — scanning `spofFuses`, `OPEN_NO_DEMAND`, and `CASH_STALLED` with targeted `focusNodeKey`/`focusSubgraphKeys`) within `maxJobsPerDay` (default `12`) and active cooldowns, never auto-killing. Follow-up `recommended_next_gap` chaining is strictly bounded by `maxChainDepth = 2`.

| Dual-Lane Research Queue (Dark) | Dual-Lane Research Queue (Light) |
| :---: | :---: |
| ![Research Queue in Dark Mode](docs/screenshots/queue-dark.png) | ![Research Queue in Light Mode](docs/screenshots/queue-light.png) |

---

## 7. Complete Local Offline Gemma Guide (Ollama)

Run semantic clustering, synergy discovery, duplicate detection, and Mom-Test pre-processing **100% locally with zero cloud calls**.

### 7.1 Setup & RAM Profiles
```bash
ollama serve
ollama pull embeddinggemma:300m-qat-q8_0   # ~0.4 GB quantized embedder
ollama pull gemma4:e4b                      # ~5.5 GB Edge 4B (16GB Mac sweet spot)
```

| Profile | Target RAM | Context & Execution Behavior |
| :--- | :--- | :--- |
| `compact_16gb` | 16 GB | Sequential model unload (unloads embedder before loading LLM), 4K context, compact batching. |
| `balanced_24gb` | 24 GB | 8K context, moderate concurrency. |
| `full_32gb_plus` | 32 GB+ | 16K+ context, keep-alive models in VRAM. |
| `auto` | Auto-detected | Inspects host RAM and selects the safest profile automatically. |

Supported model tags: `gemma4`, `gemma4:e4b`, `gemma4:e2b`, `gemma3:4b-it-qat`, `gemma3:4b-it-q4_K_M`, `gemma3:12b-it-qat`, `gemma3n:e4b`, `gemma2:2b-instruct-q4_K_M`, plus `embeddinggemma:300m-qat-q8_0` / `embeddinggemma:300m-qat-q4_0`.

### 7.2 Semantic Correlation (`scripts/local_hygiene.py` & `scripts/gemma_correlate.py`)
```bash
python3 scripts/gemma_correlate.py --profile compact_16gb --dry-run
# Or trigger from UI: ⋯ → ✦ Local Gemma (Ollama)
```
- **Cosine Similarity Thresholds:**
  - `0.72 < cos <= 0.88` → **Cross-Idea Synergy** (1-click importable into `idea_links` via `POST /api/links/sync-gemma` or **↻ Import Gemma Synergies** in `#/patterns`).
  - `cos > 0.88` → **Near-Duplicate Flag** (attaches non-destructive `DECISION` audit note; never deletes user ideas).
  - `cos > 0.82` → **Shared Resource Family** (clusters reusable BoM/equipment across ideas).
- **Buyer-Problem Wedges:** Groups ideas addressing the same underlying buyer pain across different tracks.

### 7.3 Mom-Test & Bayesian Pre-Processor (`gemma_preprocessor.py`)
Accessible via **+ Ingest → ✦ Pre-Process Raw Notes (Local Gemma)** or `POST /api/gemma/preprocess-ingest`. Paste raw call transcripts, emails, or field notes; Aibo extracts individual claims, classifies `Opinion` / `Time` / `Cash` + `supports` / `refutes` / `neutral`, maps each claim to an existing belief (or `new_belief`), computes the exact Bayesian posterior, and stages a v1.2 JSON payload for interactive review before committing. **If Ollama is offline**, Aibo falls back cleanly to a deterministic regex/heuristic pre-processor with an amber banner warning.

---

## 8. Complete HTTP REST API Reference

Pass optional header `X-Aibo-Actor: founder|gemini|antigravity|local_gemma` (or `"actor"` in JSON body) for attribution in `agent_runs`. All JSON responses include `"ok": true|false`.

### 8.1 Health, Meta, Cache, State & Live Events
| Method & Path | Purpose & Key Parameters |
| :--- | :--- |
| `GET /api/health` | Service status, DB path, live entity & queue counts (`stats`). |
| `GET /api/meta` | Full `meta/*.json` declarative bundle (`no-cache`). |
| `GET /api/capabilities` | Machine-readable agent capability manifest + live `stats`. |
| `GET /api/docs` · `GET /api/docs/<slug>` | Allowlisted in-app Documentation Wiki catalog and live Markdown reader (`wiki`, `how-to-use`, `spec`, `api`, `recipes`, `gemini-gem`, `agents`, `data-safety`). |
| `GET /api/state` | Full canonical workspace state (`ETag` supported; `?refresh=1` bypasses RAM cache). |
| `POST /api/state` | Persist complete UI workspace state object + atomic snapshot. |
| `GET /api/events` | Server-Sent Events (SSE) stream pushing `event: db_changed` on any SQLite write. |
| `GET /api/cache/status` | State & Resource ETags + `ideasCount`. |
| `POST /api/cache/refresh` | Invalidate and rebuild server SWR cache from SQLite. |
| `POST /api/reset` | Reset SQLite to blank-slate `data/seed_data.json` (`0` records). |
| `POST /api/backup` | Write timestamped `.db` backup into `data/backups/` + snapshot. |
| `POST /api/export-markdown` | Write workspace Markdown summary to `data/aibo_snapshot.md`. |

### 8.2 Decision Entities (Self-Graph, Opportunities, Evidence, Bets)
| Method & Path | Purpose & Key Parameters |
| :--- | :--- |
| `GET /api/decision/state` | Projected decision state (`opportunities`, `graveyard`, `evidenceLedger`, `validationBets`, `nextBestActions`, `thoughts`, `ideaLinks`, `selfGraph`, `patternSummary`, `researchQueueSummary`, `unreadResearchAlerts`, `autopilotConfig`). Supports temporary constraint overrides (`?capitalCeiling=...&weeklyHoursAvailable=...&paybackHorizonDays=...&riskTolerance=...&runwayMonths=...`). |
| `PUT /POST /api/decision/self-graph` | Update Self-Graph constraints, `groundRealitiesNote`, `interests`, `antiGoals`, skills, assets, and social agency. |
| `POST /api/decision/opportunities` | Create or update an Opportunity Node. |
| `POST /api/decision/opportunities/<id>/kill` | **Kill Gate & Salvage:** requires non-empty `kill_reason` (else `400`). Moves opportunity to Graveyard (`oppStatus="killed"`) and returns `salvageManifest`. |
| `POST /api/decision/opportunities/<id>/recycle` | **Idempotent Kill-to-Salvage:** salvages stage assignments (`'salvaged'`), owned resources, verified capabilities/entities, and reusable sub-ideas back to Bench. |
| `GET /api/decision/opportunities/<id>/salvage` | Inspect Graveyard `salvageManifest`, `freedCapitalUsd`, `recycledUnits[]`, `newReuseMatches[]`, and `auditRuns[]`. |
| `POST /api/decision/opportunities/<id>/restore` | **Lossless Restore:** restores killed opportunity to `exploring\|validating\|active`, reverts `salvaged` stage assignments via `pre_salvage_status`, and clears `salvaged_from:<opp_id>` tags. |
| `POST /api/decision/evidence` | Upsert evidence atom(s) with automatic contradiction detection (`autoDetectContradictions: true`). |
| `PUT /DELETE /api/decision/evidence/<id>` | Update or delete an evidence atom by ID. |
| `POST /api/decision/bets` | Create or update a `ValidationBet`. |
| `POST /api/decision/bets/<id>/resolve` | Resolve bet (`status: "passed"\|"failed"`, `outcome`, `updateEvidenceConfidence`). |
| `DELETE /api/decision/bets/<id>` | Delete validation bet by ID. |
| `POST /api/decision/seed-sample` | Load the Example Project (`data/sample_decision_seed.json`). |

### 8.3 Thoughts, Cross-Links, Search & Patterns
| Method & Path | Purpose & Key Parameters |
| :--- | :--- |
| `GET /POST /api/thoughts` | List (`?status=...&kind=...`) or upsert a Thought. |
| `POST /api/thoughts/<id>/promote` | Promote Thought into an Opportunity Node + auto-create `inspired_by` cross-link. |
| `DELETE /api/thoughts/<id>` | Delete a Thought. |
| `GET /POST /DELETE /api/links` | List (`?itemId=...`), upsert Knowledge Graph cross-link (`sourceId` present) or legacy entity link, or delete (`/api/links/<id>`). |
| `POST /api/links/sync-gemma` | Import cached local Gemma synergies (`0.72 < cos <= 0.88`) into `idea_links`. |
| `GET /api/search` | Multi-term ranked full-text search (`?q=...&types=thought,idea,graveyard,evidence,bet,entity,resource&tags=...&limit=40`). |
| `GET /api/patterns` | Return `{convergenceSweetSpots, recurringThemes, sharedLeverage, blindSpotPatterns, graph}`. |

### 8.4 Bidirectional Gemini, Local Gemma, Batch Ingest & 6D Gaps
| Method & Path | Purpose & Key Parameters |
| :--- | :--- |
| `GET /api/gemini/prompt` | Compile Gap / Ask Gemini / Validation Bet prompt (`?opportunityId=...&evidenceId=...&mode=...` + live constraint overrides). |
| `POST /api/gemini/prompt/thoughts` | Compile Spark-to-Opportunity prompt (`{"thoughtIds": [...], "constraintOverrides": {...}}`). |
| `POST /api/gemini/prompt/patterns` | Compile Portfolio Pattern prompt (`{"opportunityIds": [...], "constraintOverrides": {...}}`). |
| `POST /api/gemini/preview` | Parse, validate (v1.0–v1.5), detect contradictions, and return score/circuit/entity diff (`400` on schema/cycle errors). |
| `POST /api/gemini/commit` | Commit validated Gemini JSON (`rawText`, `applyContradictionFlips`, `createBets`, `actor`). |
| `POST /api/ingest/research` | Direct structured research JSON ingestion (atomic rollback on error). |
| `POST /api/gemma/preprocess-ingest` | Local Gemma Mom-Test & Bayesian pre-processor (with offline heuristic fallback). |
| `GET /api/gemma/status` | Probe Ollama reachability, pulled models, and RAM profile (`?profile=auto\|compact_16gb\|...`). |
| `POST /api/gemma/correlate` | Run local Gemma semantic correlation (`dryRun`, `profile`, `embedModel`, `llmModel`, `applyCorrelations`). |
| `GET /api/hygiene/report` · `POST /api/hygiene/apply` | Read or non-destructively apply hygiene audit notes. |
| `POST /api/ingest` | Validate & ingest bulk idea batch (`meta/schemas/idea_batch.schema.json`). |
| `GET /api/gaps` · `GET /api/gaps/6d` | Compute 6D parametric coverage gap plan (`?count=40&shards=8&bins=5`). |
| `GET /api/research-cursor` · `/api/clusters` · `/api/resources` | Batch cursor, cluster summary, and normalized Resource Repository. |
| `GET/POST/DELETE /api/entities` · `/api/belief-updates` · `GET /api/agent-runs` · `/api/ideas/<id>/...` | Ecosystem entities, belief journal, audit log, and legacy idea CRUD. |

### 8.5 Autonomous Research Queue, Auto-Pilot & Streamable HTTP MCP
| Method & Path | Purpose & Key Parameters |
| :--- | :--- |
| `GET /api/research/queue` | List jobs (`?status=...&lane=...&limit=...`), summary counts, unread alerts, workers, `autopilotConfig`, `geminiAppBatchPrompt`, `bridgeDirName` (`"research_bridge"`). |
| `POST /api/research/queue` | Enqueue job (`jobType`, `opportunityId`, `evidenceId`, `thoughtIds`, `customBrief`, `targetRunner`: `gemini_app\|antigravity\|any`, `runNow`). |
| `GET /api/research/queue/<id>` | Full job record including compiled `promptText`, `events[]` (MCP consultation trace), `alerts[]`, `commitSummary`. |
| `POST /api/research/queue/<id>/cancel` | Cancel a queued or running job. |
| `POST /api/research/queue/<id>/retry` | Re-queue a failed, dead-lettered, or cancelled job. |
| `POST /api/research/queue/<id>/lane` | Switch a queued job's `targetRunner` (`gemini_app\|antigravity\|any`). |
| `POST /api/research/queue/<id>/ack-alerts` | Acknowledge unread alert(s) on a job. |
| `POST /api/research/alerts/ack-all` | Acknowledge all unread alerts across all jobs. |
| `POST /api/research/queue/run-now` | Launch non-blocking on-demand `research_worker.py --once` pass (HTTP `202 Accepted`). |
| `GET /PUT /POST /api/research/autopilot` | Read or update `autopilot_config` (`enabled`, `defaultTargetRunner`, `maxJobsPerDay`, `maxAntigravityJobsPerDay`, `maxChainDepth`, `autoEnqueueCircuitDefects`, `circuitDefectLimit`, etc.). |
| `POST /api/research/autopilot/plan` | Preview (`dryRun: true`) or enqueue (`dryRun: false`) Auto-Pilot picks. |
| `GET /api/research/workers` | Worker heartbeats + local automation readiness (`mcpRegistered`, `sidecar`, `binaries`, `bridgeDir`). |
| `POST /mcp` | Streamable HTTP JSON-RPC 2.0 MCP endpoint (`MCP-Protocol-Version: 2025-03-26`; enforces `Authorization: Bearer $AIBO_MCP_TOKEN` when configured). |

### 8.6 Resources, Circuits & Interactive Canvas
| Method & Path | Purpose & Key Parameters |
| :--- | :--- |
| `GET /api/resources/graph` | Unified resource units, 6 correlation families, SPOF alerts, `portfolioLeverageSummary`, and 6-category `clustersByCategory`. |
| `GET /api/resources/units/<unitType>/<unitId>` | Standalone unit dossier (`entity` or `resource`), enriched with `portfolioLeverage`, `dualSidedBridge`, and `salvagedFromIdeaIds`. |
| `POST /api/resources`, `PUT/DELETE /api/resources/<id>` | Standalone physical/financial/digital resource CRUD. |
| `POST /api/resources/reuse` | 1-click Pick Up & Reuse into a target idea & stage. |
| `GET /api/resources/reverse-circuits` | Synthesize ranked Pre-Wired Opportunity Blueprints (`?limit=&includeBenchOnly=&minScore=&domain=&category=`). |
| `POST /api/resources/reverse-circuits/materialize` | Materialize a reverse-circuit blueprint into a pre-wired `OpportunityNode` (with optional Gemini hop-closing job). |
| `GET /api/resources/portfolio-leverage` | Cross-idea agency spend, portfolio concentration %, MOQ pooling eligibility, and Dual-Sided Entity bridges. |
| `GET/POST /api/equivalence-classes`, `PUT/DELETE /api/equivalence-classes/<id>` | Equivalence swap pool CRUD + `POST/DELETE /api/equivalence-classes/<id>/members`. |
| `GET/POST /api/stage-assignments`, `PUT/DELETE /api/stage-assignments/<id>` | Stage assignment CRUD (`assignee_type`: `entity\|resource\|equivalence_class\|idea`, payment terms, `preSalvageStatus`), atomic `POST .../swap`, and zero-mutation `POST .../swap/preview`. |
| `POST /api/entities/<id>/capabilities`, `PUT/DELETE .../capabilities/<capId>` | Participant `provides` & `needs` capability CRUD. |
| `GET /api/circuits` · `GET /api/ideas/<id>/circuit` | Portfolio and per-idea circuit continuity verdicts, defects, amortized CapEx, lead time, `cashCycleSummary`, flows, and composed sub-ideas. |
| `GET /api/ideas/<id>/cash-cycle` · `POST /api/ideas/<id>/cash-cycle/simulate` | Deterministic 90-day Cash-Conversion Cycle (`DIO + DSO - DPO`, Day `0..90` cash curve) and read-only What-If buffer simulation. |
| `POST /api/ideas/<id>/sync-circuit-econ` | Sync computed circuit economics (CapEx, variable cost, lead time) into the idea's baseline economics. |
| `GET/POST /api/circuit-flows` · `PUT/DELETE /api/circuit-flows/<id>` | Directed `circuit_flows` CRUD (`agency\|material\|data\|capital\|revenue`, plus `paymentTermsDays`, `upfrontDepositPct`, `billingCadence`) with DAG cycle check. |
| `POST /api/ideas/derive-from-nodes` | Materialize a new `OpportunityNode` composed from selected resources, entities, sub-ideas, and thoughts. |
| `GET /api/canvas-layout` · `PUT /api/canvas-layout` | Persist or reset (`reset: true`) pinned Cytoscape node positions per canvas view. |

---

## 9. Complete 32-Tool MCP Server Reference (`scripts/aibo_mcp.py`)

### 9.1 Transports, Fallback & Protocol
- **Stdio JSON-RPC 2.0** (both NDJSON and `Content-Length` framing, protocol versions `2024-11-05` and `2025-03-26`):
  ```bash
  python3 scripts/aibo_mcp.py --base-url http://127.0.0.1:8790 --actor antigravity
  python3 scripts/aibo_mcp.py --self-test
  ```
- **Streamable HTTP:** `POST http://127.0.0.1:8790/mcp` (optional `Authorization: Bearer $AIBO_MCP_TOKEN`).
- **Offline SQLite Fallback:** If `server.py` is stopped, `scripts/aibo_mcp.py` seamlessly falls back to direct SQLite (`db.py`) so scheduled automations still run 24/7.
- **Mid-Research Consultation Trace:** Passing `job_id` to any Group B consultation tool automatically appends an `mcp_consult` event to `research_job_events`, visible in the UI's Job Trace dialog.
- **In-Turn Schema Recovery:** If `aibo_submit_research_result` receives invalid JSON, it returns `{ok: false, retryableInTurn: true, errors: [...]}` and keeps the job leased so the agent can self-correct in the same turn.

### 9.2 Complete 32-Tool Catalog

#### Group A — Queue Lifecycle (6 Tools)
| Tool | Key Arguments | Behavior |
| :--- | :--- | :--- |
| `aibo_list_research_queue` | `status?`, `job_type?`, `target_runner?`, `opportunity_id?`, `limit?` | Lists jobs + summary counts + `autopilotConfig`. |
| `aibo_claim_next_research_job` | `worker_id?`, `runner_type?`, `allowed_targets?`, `job_types?`, `job_id?`, `lease_minutes?`, `run_autopilot_if_empty?` | Atomically claims highest-priority eligible job (`BEGIN IMMEDIATE`), returns fencing `leaseToken` and compiled `mcpPrompt`. Defaults to `["antigravity","any"]` so `gemini_app` jobs are never stolen. |
| `aibo_heartbeat_research_job` | `job_id`, `lease_token`, `status?`, `progress_message?`, `extend_minutes?` | Extends `lease_expires_at` and logs live progress. |
| `aibo_enqueue_research_job` | `job_type`, `opportunity_id?`, `evidence_id?`, `thought_ids?`, `custom_brief?`, `target_runner?`, `priority?`, `force?` | Compiles prompt, inserts into SQLite (deduped), and mirrors to `research_bridge/outbox/pending/`. |
| `aibo_submit_research_result` | `job_id`, `lease_token?`, `payload?` or `raw_markdown?`, `summary_markdown?`, `apply_contradiction_flips?`, `create_bets?` | Validates, Full-Auto-Commits, extracts high-severity alerts, archives outbox to `done/`, and optionally chains `recommended_next_gap` up to `maxChainDepth`. |
| `aibo_fail_research_job` | `job_id`, `error_message`, `lease_token?`, `retryable?` | Requeues with exponential backoff or moves to `failed`/`dead_letter`. |

#### Group B — Mid-Research Consultation (6 Tools — logs `mcp_consult` when `job_id` is passed)
| Tool | Key Arguments | Behavior |
| :--- | :--- | :--- |
| `aibo_get_self_graph` | `job_id?` | Returns live Self-Graph constraints, interests, anti-goals, and leverage inventory. |
| `aibo_search_workspace` | `query`, `types?`, `tags?`, `limit?`, `job_id?` | Full-text ranked search across all 7 workspace record types. |
| `aibo_get_opportunity_context` | `opportunity_id`, `job_id?` | Deep dossier: MCDA scores, constraint checks, Kill Criteria, all Evidence atoms, Bets, Cross-Links, linked Thoughts, Buyers, Notes. |
| `aibo_get_thoughts` | `status?`, `kind?`, `limit?`, `job_id?` | Lists and filters the Thought Inbox. |
| `aibo_get_patterns_and_graveyard` | `job_id?` | Returns Convergence Sweet Spots, Recurring Themes, Shared Leverage, Blind Spots, and Graveyard lessons. |
| `aibo_preview_research_findings` | `payload?` or `raw_markdown?`, `job_id?` | Dry-run schema validation, contradiction check, and score-delta preview without mutating DB. |

#### Group C — Direct Knowledge Writes (2 Tools)
| Tool | Key Arguments | Behavior |
| :--- | :--- | :--- |
| `aibo_upsert_evidence_or_bet` | `kind` (`"evidence"\|"bet"`), `opportunity_id`, plus atom/bet fields | Directly inserts/updates an Evidence Atom or Validation Bet with actor attribution. |
| `aibo_ingest_research` | `payload?` or `raw_markdown?`, `dry_run?`, `apply_contradiction_flips?`, `create_bets?` | Direct structured research ingestion outside a queued job. |

#### Group D — Resources, Ecosystem, Composable Revenue Circuits, Resilience & Calibration (12 Tools)
| Tool | Key Arguments | Behavior |
| :--- | :--- | :--- |
| `aibo_query_resources_and_entities` | `unit_type?`, `unit_id?`, `domain?`, `search?`, `job_id?` | Queries unified resource graph, dossiers, 6 correlation families, SPOF alerts, and 6-category clusters. |
| `aibo_upsert_resource_or_entity` | `kind` (`entity\|resource\|capability\|equivalence_class\|stage_assignment`), fields | Upserts participants, assets, capabilities, swap pools, or stage assignments (with DAG cycle check). |
| `aibo_swap_or_reuse_resource` | `action` (`reuse\|swap`), `assignment_id?`, `cascade_scope?`, target fields | Executes 1-click reuse or atomic equivalence swap (`single \| idea \| workspace`). |
| `aibo_get_idea_circuit` | `opportunity_id`, `job_id?` | Returns circuit continuity verdict, defects, amortized CapEx, lead time, flows, and sub-ideas. |
| `aibo_wire_circuit_flow` | `idea_id`, `from_node_type`, `from_node_id`, `to_node_type`, `to_node_id`, `flow_type`, `stage?`, `unit_value_usd?`, `latency_days?` | Wires a directed `circuit_flows` edge with strict DAG cycle protection. |
| `aibo_derive_idea_from_resources` | `title`, `problem_statement?`, `target_buyer?`, `track?`, `unit_keys?`, `thought_ids?`, `sub_idea_ids?` | Composes selected resources, entities, sub-ideas, and thoughts into a new `OpportunityNode`. |
| `aibo_synthesize_reverse_circuits` | `limit?`, `include_bench_only?`, `min_score?`, `domain?`, `category?`, `job_id?` | Synthesizes ranked Pre-Wired Opportunity Blueprints from unused capabilities, bench assets, sub-ideas, buyer needs, and channel agencies. |
| `aibo_simulate_cash_cycle` | `opportunity_id`, `overrides?`, `job_id?` | Runs deterministic 90-day Cash-Conversion Cycle (`DIO + DSO - DPO`) and What-If working-capital buffer simulation. |
| `aibo_get_portfolio_leverage_and_salvage` | `opportunity_id?`, `job_id?` | Computes cross-idea agency spend, concentration %, MOQ pooling, Dual-Sided Entity bridges, and optional Graveyard salvage manifest. |
| `aibo_simulate_node_shock` | `node_type`, `node_id`, `shock_type?`, `magnitude?`, `auto_failover?`, `job_id?` | Simulates `offline`, `cost_spike`, or `latency_shock` across the DAG, computing blast radius, revenue at risk, and Swap Pool failover plan. |
| `aibo_plan_portfolio_sequence` | `horizon_months?`, `max_concurrent_ideas?`, `reinvest_surplus?`, `include_idea_ids?`, `job_id?` | Computes deterministic capital- and hours-constrained portfolio launch waves with shared CapEx avoidance. |
| `aibo_log_circuit_actuals_and_variance` | `assignment_id?`, `idea_id?`, `actual_unit_cost?`, `actual_lead_days?`, `actual_source_note?`, `actor?`, `job_id?` | Records verified stage actuals (`actual_unit_cost`, `actual_lead_days`, `actual_source_note`) or inspects modeled-vs.-actual circuit variance. |

#### Group E — Preserved Legacy `vos_*` Tools (6 Tools)
| Tool | Key Arguments | Behavior |
| :--- | :--- | :--- |
| `vos_get_capabilities` | None | Returns `/api/capabilities`, live counts, and `/api/hygiene/report`. |
| `vos_query_ideas` | `limit_status?`, `review_status?`, `min_raw_score?`, `search?`, `limit?` | Queries & filters evaluated ideas. |
| `vos_get_idea_dossier` | `idea_id` | Full Kill-Sheet dossier, unit economics, resources, entities, and notes. |
| `vos_log_belief_update` | `raw_observation`, `source_type?`, `challenged_assumption?`, `rule_change_proposed?`, `linked_idea_id?` | Appends a belief update + `agent_runs` trace. |
| `vos_log_buyer_signal` | `entity_id?` or `name`, `idea_id?`, `status?`, `pain_quote?`, `budget_signal?`, Mom-Test flags | Upserts buyer contact and outreach signal. |
| `vos_get_agent_runs` | `limit?`, `actor?`, `action?` | Audits recent AI & founder actions. |

---

## 10. Creative & Advanced Ways to Use Aibo

1. **Zero-Credit Overnight Research Factory:** Queue 5–10 high-VoI gaps in Aibo (default `gemini_app` lane), mount `research_bridge/` in Gemini Mac App, and run a scheduled Gemini Task. Wake up to auto-committed evidence, updated MCDA scores, and contradiction alerts — zero Antigravity credits spent.
2. **Adversarial Pre-Mortem Stress-Testing:** Before writing code or ordering prototypes, open an idea's Kill-Tree Drawer and click **✦ Research This Gap** on every `Assumed` pricing/demand claim. Aibo's prompts explicitly hunt for disconfirming evidence first.
3. **Portfolio Compounding via Constellation Feasibility Quadrants:** Switch `#/patterns` to **`⊞ Feasibility Quadrants`** (`X = Personal Edge`, `Y = Market Pull`, `Color = Feasibility`, `Size = Connections`). Look for **clusters of 2–3 ideas connected by `shared_tech` or `shared_buyer` in the top-right quadrant** — build one shared platform asset that unlocks multiple wedges.
4. **6D Parametric White-Space Mining:** Run `GET /api/gaps/6d` or `research/gap_planner.py` to discover unexplored combinations of business tracks, buyer types, and economics cells, then ingest validated batches via `research/ingest_ideas.py <batch.json> --dry-run`.
5. **Raw Customer Call → Bayesian Confidence Engine:** Paste raw Zoom/call transcripts or buyer emails into **+ Ingest → ✦ Pre-Process Raw Notes (Local Gemma)**. Review each extracted claim's `Opinion`/`Time`/`Cash` tier and watch confidence update mathematically.
6. **100% Air-Gapped / Privacy-First Mode:** Disconnect from the internet, run `ollama serve` with `embeddinggemma` + `gemma4:e4b`, and use Aibo's local SQLite + offline Gemma correlation + Mom-Test pre-processor for confidential R&D or stealth projects.
7. **Re-Skin Aibo for Non-Startup Decisions:** Because `meta/*.json` is declarative, you can adapt `meta/taxonomy.json`, `meta/rubric.json`, `meta/knockouts.json`, and `meta/founder_constraints.json` to run Aibo as a **PhD Research Topic Selector**, **Product Roadmap Prioritizer**, **Angel/VC Deal-Flow Triage Desk**, or **Personal Career Pivot Workbench** without changing a line of Python or JS.
8. **Multi-Agent Research Swarms over HTTP `/mcp`:** Start `AIBO_MCP_TOKEN=<secret> python3 server.py` and connect multiple specialized local agents to `POST http://127.0.0.1:8790/mcp`. SQLite `BEGIN IMMEDIATE` + `lease_token` fencing guarantees zero double-claims and safe concurrent commits.
9. **Continuous Constraint Sensitivity Analysis:** Drag the persistent **Budget** and **Hours** sliders on Overview while watching the 6D Parallel Axes and `#/patterns` Feasibility rings respond live — immediately discover which ideas become viable if you free up 5 more hours/week or raise `$10k`.
10. **Graveyard Anti-Pattern Mining:** Periodically run **✦ Analyze Patterns with Gemini** (`#/patterns`). Aibo injects your Graveyard `kill_reason` history so Gemini flags when a shiny new idea is secretly repeating a mistake you already killed 3 months ago.

---

## 11. Known Gaps, Limitations & Operational Guardrails

Transparency matters — here are the exact boundaries and known gaps to be aware of:

1. **Single-User Loopback Security Model:** `server.py` binds to `127.0.0.1` and has **no user login, RBAC, or TLS**. Only `POST /mcp` supports optional Bearer token auth (`AIBO_MCP_TOKEN`). Never expose port `8790` directly to the public internet without a reverse proxy + authentication layer.
2. **SQLite Write Concurrency Envelope:** SQLite WAL + `_DB_LOCK` + `busy_timeout=15000` comfortably handles a browser + inbox watcher + 2–5 local agents, but is not designed for high-throughput distributed multi-node SaaS workloads.
3. **No Built-In Web Scraper or External CRM Sync:** `server.py` is strictly stdlib and offline-capable; it does not scrape URLs, send emails, or sync with Notion/HubSpot/Google Calendar directly. Web grounding is delegated to Gemini Mac App, Antigravity, or external MCP clients.
4. **Lexical & Numeric Contradiction Heuristics:** `gemini_bridge.py`'s automatic contradiction detector uses polarity/negation tokens, `>2×` numeric deltas, and upper-bound checks — not a neural NLI model. Subtle semantic contradictions without shared keywords or opposing numbers may not auto-flag and still benefit from human or Gemini/Gemma review.
5. **No Browser-Side Undo/Redo Stack:** Destructive actions are mitigated by explicit confirmation gates, mandatory `kill_reason` (reversible via Graveyard **↺ Restore**), append-only audit logs (`agent_runs`, `idea_notes`), and rolling SQLite backups (`data/backups/`), rather than an in-memory `⌘Z` undo stack.
6. **Gemini Mac App File-Bridge vs. Live MCP Tradeoff:** Because Gemini Mac App interacts via `research_bridge/` Connected Folders rather than localhost HTTP MCP, `gemini_app` lane jobs cannot make dynamic mid-research MCP queries back into Aibo. To compensate, Aibo pre-compiles your complete Self-Graph, existing beliefs, and opportunity context into every `research_bridge/outbox/pending/*.md` file.
7. **Local Gemma Quality & Offline Heuristic Fallback:** Smaller quantized models (`gemma4:e2b` / `gemma3:4b`) can occasionally misclassify nuanced Mom-Test signals; always review staged claims in the pre-processor preview before clicking **Save to Workspace**. When Ollama is offline, the heuristic fallback is regex-based.
8. **Data Safety & Sanitization Contracts:** See [DATA_SAFETY_CONTRACT.md](DATA_SAFETY_CONTRACT.md). `data/seed_data.json` must remain a 0-record blank slate, and `tests/test_blank_slate_and_sanitization.py` enforces zero personal/regional leakage across all repo text files and the blank DB dump.

> **Resolved UI, Responsive, Financial SSoT & Research Queue Gaps:** Previously open issues — shadowed `POST /api/research/queue` & `POST /api/research/autopilot` routes, static asset caching, `$12k` vs `$25k` capital ceiling divergence (now proportionally scaled using currency-aware minimum steps, `$500` at `1k` scale / `50,000` at `100k` scale), hardware copy leaking into SaaS views, Mom-Test verification drift between `#/tasks` and `#/ecosystem`, Parallel Axes label/arrow/tick collisions, raw `CLUSTER //` legend prefixes, disabled `Match Chart` in 2D Cluster (now always enabled alongside an `X / Y / Color` switcher), `#/patterns` `#saas` halo duplication & deferred `#theme` labels, calm 2-click inline arm/confirm row deletes, and WCAG AA Light/Dark contrast — have been resolved and locked behind automated regression gates in `tests/test_ui_contracts.mjs`, `tests/test_engine_parity.mjs`, and `tests/test_autonomous_research_loop.py`.

---

## 12. Testing, Verification, Troubleshooting & Contributor Guide

### 12.1 Full Verification Suite
Run these commands from `<AIBO_DIR>` after any change — all must exit `0`:

```bash
python3 db.py --verify
python3 scripts/check_meta_coherence.py
node tests/test_engine_parity.mjs
node tests/test_js_modules.mjs
node tests/test_ui_contracts.mjs
python3 -W default -m unittest discover -s tests -v
python3 scripts/aibo_mcp.py --self-test
python3 scripts/research_worker.py --self-test
./scripts/verify_and_backup.sh
```

| Test Suite | What It Verifies |
| :--- | :--- |
| `scripts/check_meta_coherence.py` | Declarative `meta/*.json` schema integrity, unified 9 stages, tracks, lenses, currency, valid actors. |
| `tests/test_engine_parity.mjs` | `node --check` on all JS modules (`icons.js`, `circuit_graph.js`, `engine.js`, etc.) + `maxDiff: 0` Python↔JS scoring, economics, and circuit-continuity parity. |
| `tests/test_js_modules.mjs` | UMD module contracts (`circuit_graph.js`, 4-mode canvas model, Cytoscape graph invariants). |
| `tests/test_ui_contracts.mjs` | **31+ automated UI contracts:** DOM/behavioral tests (modals, 6D Parallel Axes, 2D Cluster, 4-mode Cytoscape Canvas, Queue UI, Wiki `#/wiki`, SSE dirty-slider preservation, 20-idea/200-atom scale) **plus visual-quality, responsive & decluttering regression gates** (WCAG 2.1 AA Dark/Light contrast `>= 4.5:1` & `--border-control >= 3.0:1`, modern-only zero-fallback & zero-hardcoded-color hygiene, zero raw OS emojis, `>= 11px` typography floor, progressive `<details>` drawers, humanized copy). |
| `tests/test_autonomous_research_loop.py` | Queue dedup, dual-lane routing, concurrent atomic claim, lease fencing, backoff→dead-letter, `research_bridge/` paths, inbox watcher, 32 MCP tools (stdio + HTTP `/mcp` Bearer auth), Auto-Pilot Rules 1–4 & caps, bounded chaining, mock worker. |
| `tests/test_phase3_circuit_intelligence.py` | Additive 7-column migrations, Reverse-Circuit Synthesizer scale & materialization, 90-day CCC & Negative Working Capital, Portfolio Leverage & Dual-Sided Entities, Kill-to-Salvage & Restore idempotency, Auto-Pilot Rule 4, and SQLite WAL concurrency. |
| `tests/test_blank_slate_and_sanitization.py` | 0-record seed invariant, USD neutral default, zero personal/regional leakage across all files & DB dump. |
| `tests/test_decision_dashboard.py` · `test_knowledge_and_patterns.py` · `test_review_upgrades.py` | 6-entity CRUD, Kill Gate invariant, Thoughts promotion, Patterns, Search, SSE, Mom-Test Bayesian pre-processor, rollback safety. |

### 12.2 Troubleshooting Matrix
| Symptom | Likely Cause | Fix |
| :--- | :--- | :--- |
| `Address already in use` on port `8790` | Another `server.py` instance is running | Run `lsof -i :8790` or start with `python3 server.py --port 8791`. |
| Gemini drop moved to `research_bridge/inbox/failed/` | Missing fenced ```` ```json ```` block or schema error | Open the accompanying `.error.json` in `research_bridge/inbox/failed/` for exact validation errors; fix and drop back into `research_bridge/inbox/`. |
| Antigravity worker says `No eligible queued jobs` | All pending jobs are in `gemini_app` lane (default) | Switch the job's lane to `Antigravity (MCP)` in `#/queue`, or click **Run Antigravity Now** in the Launchpad / job card. |
| Job stuck in `running` after crash | Worker exited before heartbeat expiry | Wait for lease timeout (default 15m) or click **Retry** / **Cancel** in `#/queue`. |
| `Ollama offline` banner in Pre-Processor | `ollama serve` is not running on `127.0.0.1:11434` | Start `ollama serve` and pull `gemma4:e4b` + `embeddinggemma:300m-qat-q8_0`, or use the built-in heuristic preview. |
| `POST /mcp` returns `401` | `AIBO_MCP_TOKEN` is set in server environment | Pass `Authorization: Bearer <token>` header or unset `AIBO_MCP_TOKEN` for local loopback use. |
| `test_engine_parity.mjs` reports `maxDiff > 0` | Formula edited in `meta_loader.py` without mirroring in `engine.js` (or vice versa) | Keep both files strictly synchronized and re-run `node tests/test_engine_parity.mjs`. |

### 12.3 Safe Extension Checklist (For Humans & AI Coding Agents)
1. **Check `meta/*.json` first** — prefer declarative rule updates over hardcoding constants.
2. **Maintain Python ↔ JS parity** — any scoring/constraint/economics change MUST update both `meta_loader.py` and `engine.js`.
3. **Never bypass the Kill Gate** — never auto-kill opportunities; always require non-empty `kill_reason`.
4. **Never fabricate `source_url`** for `Verified` evidence claims.
5. **Isolate tests** — always redirect `db.DATA_DIR`/`DB_PATH`/`SNAPSHOT_PATH`/`BACKUPS_DIR` and `research_queue.OUTBOX_DIR` to `tempfile.TemporaryDirectory()` so live `data/aibo.db` and `research_bridge/` stay clean.
6. **Run the full verification suite** before committing, especially `test_blank_slate_and_sanitization.py`.


---

## Chapter 13 · First-Class Resources & Ecosystem Graph (`#/resources`)

Aibo treats **Resources & Participants** as top-level building blocks alongside Ideas and Patterns:

- **Top-Level Navigation (`#/resources`):** 5-tab Unified Hub (`All Units`, `Participants`, `Physical & Financial Assets`, `Swap Pools`, `Reuse & Correlation Radar`) plus a **Standalone Unit Dossier** for any participant or physical/financial/digital asset.
- **Exhaustive Capabilities & Needs (`entity_capabilities`):** Every vendor, supplier, supply chain manager, financial provider, partner, buyer, customer, or client tracks exhaustive `provides` capabilities and `needs` requirements independently of any single idea.
- **Multi-Stage & Cross-Idea Reuse (`idea_stage_assignments`):** A single participant or asset can repeat across multiple stages of the same idea (e.g., `prototype` → `build`) and be picked up with 1 click (`Pick Up & Reuse`) into other ideas.
- **Equivalence Swap Pools (`equivalence_classes`, `equivalence_members`):** Group interchangeable providers, procurers, 3PLs, or capital facilities to surface **Single Point of Failure (SPOF)** alerts and execute atomic swaps (`single`, `idea`, or `workspace` cascade).
- **First-Party in Patterns Constellation (`#/patterns`):** Participants (hexagons) and Assets (rounded squares) render by default in the Constellation alongside Ideas, Thoughts, and Themes, with 5 Resource Clustering modes and a 6-category **Resource & Ecosystem Clustering Studio**.
- **Gemini Schema `v1.4`–`v1.5` & 32 MCP Tools:** Autonomous research payloads can emit `discovered_entities[]`, `discovered_resources[]`, `equivalence_classes[]`, `circuit_flows[]`, `idea_as_resource_assignments[]`, `output_capability` / `output_domain` / `output_unit_cost`, and extended cross-links; agents can query, upsert, reuse, swap, inspect circuits, wire flows, synthesize reverse circuits, simulate 90-day cash cycles, inspect portfolio leverage/salvage, simulate node shocks, plan portfolio launch waves, log verified stage actuals, and derive composed ideas directly via MCP.

---

## Chapter 14 · Composable Revenue Circuits & 4-Mode Cytoscape Canvas

Aibo models every business idea as a **Composable Revenue Circuit** connecting upstream capabilities, reusable assets, equivalence swap pools, and sub-ideas through **9 unified lifecycle stages** (`discovery`, `sourcing`, `prototype`, `build`, `pilot`, `fulfillment`, `distribution`, `finance`, `support`; legacy aliases `validation -> pilot`, `sales -> distribution`) to paying demand nodes:

- **Recursive Idea-as-a-Resource:** An idea can publish an output contract (`outputCapability`, `outputDomain`, `outputUnitCost`) and plug into downstream ideas (`assignee_type='idea'`, `member_type='idea'`, `from_node_type='idea'`). Strict DAG acyclicity rejects circular dependencies deterministically across SQLite and JS.
- **Continuity Verdicts & Shared CapEx Amortization:** `evaluate_idea_circuit()` / `evaluateIdeaCircuit()` roll up sub-idea costs/lead times, amortize shared CapEx across active ideas, detect 1-member SPOF fuses and high-resistance hops (`>14d` latency, `>70%` unit cost, high switching cost), and classify every circuit into `CLOSED_PROFITABLE`, `CLOSED_FRAGILE`, `CASH_STALLED`, `OPEN_NO_DEMAND`, or `OPEN_NO_SUPPLY`.
- **Example Project Calibration (`data/sample_decision_seed.json`):** Demonstrates four complementary circuit & working-capital states out of the box — `opp-soc2-drift` (`CLOSED_PROFITABLE`, annual prepay with negative working capital `CCC = -7.5d`), `opp-dental-denials` (`CLOSED_FRAGILE`, Net-60 clinic billing with 20% deposit, composing `idea:opp-soc2-drift` in `pilot` + 1-member SPOF pool `eq-clearinghouse-api`), `opp-cnc-spindle` (`OPEN_NO_DEMAND`, Net-90 PO facility + Net-60 build + Net-30 3PL with no buyer/demand node yet), and `opp-ecom-returns` (killed Graveyard idea ready for salvage/restore), plus dual-sided `ent-partner-cpa` and an unlinked bench-to-need match (`res-standalone-cal-bench` + `ent-cnc-backup` → `ent-buyer-servo-oem`).
- **4-Mode Offline Cytoscape.js Canvas (`circuit_graph.js` + `assets/vendor/`):** Switch cleanly between **`Circuit Flow`**, **`Ecosystem Constellation`**, **`Feasibility Quadrants`**, and **`Single-Idea Circuit Focus`**, wire flows directly on canvas, preview zero-mutation swaps in `#kgNodeDrawer`, derive new ideas from selected nodes, and persist pinned positions in `canvas_layouts`.

---

## Chapter 15 · Autonomous Circuit Synthesis, Cash-Conversion Engineering & Portfolio Compounding

Phase 3 turns Aibo's circuit graph from a passive evaluator into an autonomous compounding engine:

1. **Reverse-Circuit Opportunity Synthesizer (`#/resources` Radar & `#/patterns`):** `synthesize_reverse_circuits()` (`GET /api/resources/reverse-circuits`) intersects unused `provides` capabilities, standalone/salvaged bench assets, sub-idea `outputCapability` modules, unlinked buyer `needs[]`, and finance/channel agencies to generate ranked Pre-Wired Opportunity Blueprints with `preWiredPct`, `trustScore`, `estimatedCapexUsd`, and `missingHops[]`. Click **Materialize Blueprint** (`POST /api/resources/reverse-circuits/materialize`) or **Ask Gemini to Close Missing Hops** to launch a pre-wired Idea immediately.
2. **90-Day Cash-Conversion Cycle & Working-Capital Simulator (`#/ideas/<id>` & `#kgFocusPnLBar`):** Additive payment-term columns (`payment_terms_days`, `upfront_deposit_pct`, `billing_cadence`) power `simulate_cash_conversion_cycle()` (`DIO + DSO - DPO`) and a live Day `0..90` SVG cash curve with 1-click What-If toggles (**50% Upfront Deposit**, **Net-60 PO Credit Line**, **Annual Prepay**) via `GET /api/ideas/<id>/cash-cycle` and `POST .../simulate`.
3. **Portfolio Agency Leverage & Dual-Sided Entities (`#/resources` & Unit Dossier):** `compute_portfolio_agency_leverage()` (`GET /api/resources/portfolio-leverage`) flags cross-idea spend, concentration %, MOQ pooling (`>= 2` active ideas), and **Dual-Sided Entities** spanning both supply/channel and demand roles.
4. **Kill-to-Salvage Graveyard Recycling (`#/graveyard`):** Killing or clicking **Recycle to Bench / Reuse** (`POST /api/decision/opportunities/<id>/recycle`) transitions stage assignments to `'salvaged'` (saving `pre_salvage_status`), tags owned resources, verified capabilities/entities, and reusable sub-ideas with `salvaged_from:<opp_id>`, recalculates active-only `reuseTier` (`bench` when unused), and surfaces fresh reuse matches (`GET /api/decision/opportunities/<id>/salvage`). **Restore to Pipeline** (`POST .../restore`) reverses salvage losslessly.
5. **Auto-Pilot Rule 4 (`#/queue`):** Configurable `autoEnqueueCircuitDefects` (default `true`) and `circuitDefectLimit` (default `3`) scan active ideas for `spofFuses`, `OPEN_NO_DEMAND`, and `CASH_STALLED` defects with targeted `focusNodeKey`/`focusSubgraphKeys`, bounded strictly by `maxJobsPerDay`, cooldowns, and the hard invariant that Auto-Pilot never auto-kills.


---

## Chapter 16 · Circuit Chaos Simulation, Portfolio Sequencer, Modeled-vs.-Actual Calibration & Blueprint Templates

Phase 4 adds operational resilience, capital-aware launch ordering, empirical quote/lead calibration, and portable circuit blueprints across both `meta_loader.py` and `engine.js` (`maxDiff: 0` parity).

1. **Circuit Chaos & Failover Lab (`#kgDrawerShockPanel` & `#resUnitBlastRadiusBtn`):**
   - Select any `entity`, `resource`, or `idea` node in `#/patterns` (or open a unit dossier in `#/resources`) and trigger `Offline` (`offline`), `+40% Cost` (`cost_spike`), or `+30d Delay` (`latency_shock`) (`POST /api/resources/shock-simulate`, MCP `aibo_simulate_node_shock`).
   - Cytoscape canvas styles and `.kg-semantic-mirror` highlight directly tripped hops (`is-shock-tripped`, `data-kg-shock="tripped"`) vs. equivalence-class cushioned hops (`is-shock-mitigated`, `data-kg-shock="mitigated"`), and allow 1-click Swap Pool failovers (`POST /api/resources/shock-apply-failover` with `nodeType`, `nodeId`, `shockType`, `magnitude`, and optional `assignmentIds`).
2. **Portfolio Launch Sequencer (`#patSequencePlannerDrawer`):**
   - Located inside `#/patterns`, schedules concurrent circuit launches (`horizonMonths`: `6` / `12` / `18`, `maxConcurrentIdeas`: `1` / `2` / `3`, optional `reinvestSurplus`, optional `includeIdeaIds`) via `GET/POST /api/portfolio/sequence-plan` (`Engine.computePortfolioSequencePlan`, MCP `aibo_plan_portfolio_sequence`).
   - Surfaces avoided shared CapEx, excluded bottleneck badges, wave timelines, and a monotone cubic spline SVG cumulative net cash curve rendered with `VentureSpline`.
3. **Modeled-vs.-Actual Circuit Calibration (`#detCircuitCalibrationPill` & `#kgDrawerCalibrationPill`):**
   - Extends `idea_stage_assignments` with `actual_unit_cost`, `actual_lead_days`, `actual_source_note`, and `actual_verified_at`.
   - Log verified vendor RFQs or invoice lead times directly inline on `#/ideas/<id>` (`POST /api/stage-assignments/<id>/actuals`) or via MCP `aibo_log_circuit_actuals_and_variance` and monitor live calibration % and cost/lead drift (`GET /api/ideas/<id>/variance`), plus Local Gemma circuit drift hygiene audits.
4. **Blueprint Templates & Portable Circuit Packs (`#kgFromTemplateSelect`, `#kgExportCircuitBtn`, `#detExportCircuitBtn`):**
   - Instantiate pre-structured circuits from `meta/circuit_templates.json` (`GET /api/circuits/templates`, `POST /api/circuits/from-template`) or export/import portable `circuit_pack_1.0` JSON bundles (`GET /api/ideas/<id>/circuit/export`, `POST /api/circuits/import`).
