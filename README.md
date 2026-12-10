<p align="left">
  <img src="assets/aibo-logo.svg" alt="Aibo — Partner #1" height="56" />
</p>

# Aibo (相棒) — Partner #1 · Entrepreneur Brain-to-Business OS

**Turn scattered startup sparks, personal constraints, interests, and AI research into clear, evidence-backed decisions.** Aibo is a local-first Entrepreneur Decision Workbench built on SQLite (`data/aibo.db`), declarative rules (`meta/*.json`), a 3-mode bidirectional Gemini loop, and 16GB-ready offline Ollama Gemma correlation.

---

## Documentation Map (By Reader)

| Reader / Role | Start With | What You'll Get |
| :--- | :--- | :--- |
| **Everyone (Master Reference Wiki)** | **[WIKI.md](WIKI.md)** | Complete 12-chapter reference manual: philosophy, zero-build setup, architecture, math, UI & Constellation Graph, Dual-Lane Gemini, Local Gemma, full REST API, 20 MCP tools, creative playbooks, known gaps & troubleshooting. |
| **Founder / New User (2 min)** | [HOW_TO_USE.md](HOW_TO_USE.md) | 60-second launch, UI tour, scenario chooser, shortcuts, and troubleshooting. |
| **Specific Use Case / Workflow** | [docs/USE_CASES_AND_RECIPES.md](docs/USE_CASES_AND_RECIPES.md) | 10 deep end-to-end recipes (UI + API/CLI) from brain dumps to offline privacy mode. |
| **Architecture & Product Spec** | [SPEC.md](SPEC.md) | System vision, 6-entity data model, Pattern Engine, and non-negotiable invariants. |
| **Companion Gemini Gem Setup** | [GEMINI_GEM_PROMPT.md](GEMINI_GEM_PROMPT.md) | Paste-ready system prompt + strict v1.0/v1.1 JSON Schema for any business domain. |
| **AI Coding / Research Agents** | [AGENTS.md](AGENTS.md) · [docs/AGENT_AND_API_REFERENCE.md](docs/AGENT_AND_API_REFERENCE.md) | Complete REST API, SQLite schema, 20 MCP tools (stdio + HTTP `/mcp`), Dual-Lane Research Queue, deterministic formulas, and safety checks. |
| **Live Site Ops & Deployment** | [docs/OPERATIONS_AND_DEPLOYMENT.md](docs/OPERATIONS_AND_DEPLOYMENT.md) | Process supervision (`scripts/aibo_ctl.sh`, systemd/launchd/Caddy), 10-point `doctor` diagnostics, and automated state recovery (`scripts/aibo_ops.py`). |
| **Batch Research Onboarding** | [docs/AGENT_ONBOARDING.md](docs/AGENT_ONBOARDING.md) | Dry-run batch validation, itemized BoM/CapEx standards, and offline Gemma commands. |

---

## Super-Simple Quick Start

### Option A: Run Locally / Natively (Python 3.12+, Zero Dependencies)
```bash
./start.sh
# or: python3 server.py --port 8790 (or double-click start_aibo.command on macOS)
```
Open **`http://127.0.0.1:8790/`** in your browser.

For background daemon supervision and automated state recovery on your host machine:
```bash
./scripts/aibo_ctl.sh start --daemon        # Start in background & wait for /api/ready
./scripts/aibo_ctl.sh status                # Check PID and /api/ready
./scripts/aibo_ctl.sh health                # Run 10-point Live-Site Ops doctor
./scripts/aibo_ctl.sh stop                  # Graceful SIGTERM stop + WAL checkpoint
./scripts/aibo_ctl.sh recover-and-restart   # Auto-recover invalid state & restart
```

### Option B: Run in a Container (Docker or Podman)
Aibo ships with an ultra-compact `python:3.13-alpine` OCI image (zero pip dependencies, 2.82 MB / 84-file build context via allowlist `.dockerignore`, persistent SQLite WAL state mounted on `/data`).

**Docker (Compose or CLI):**
```bash
# Recommended — persists SQLite DB & research bridge in named volume `aibo_data`
docker compose up -d --build

# Or build & run directly
docker build -t aibo:1.1.0 .
docker run -d --name aibo -p 127.0.0.1:8790:8790 -v aibo_data:/data aibo:1.1.0
```

**Podman (macOS & rootless Linux):**
```bash
# macOS one-time VM setup
podman machine init --cpus 2 --memory 2048 --disk-size 20
podman machine start

# Build (--format docker preserves the HEALTHCHECK instruction)
podman build --format docker -t aibo:1.1.0 .

# Run with a named volume (recommended — /data 10001:10001 ownership works automatically)
podman run -d --name aibo -p 127.0.0.1:8790:8790 -v aibo_data:/data aibo:1.1.0

# Or run with a host bind mount in rootless Podman (maps host UID to 10001; :Z for SELinux)
podman run -d --name aibo -p 127.0.0.1:8790:8790 \
  --userns=keep-id:uid=10001,gid=10001 \
  -v ./aibo_data:/data:Z aibo:1.1.0
```

- **Open in browser:** **`http://127.0.0.1:8790/`**
- **End-to-end container smoke test (auto-detects `podman` or `docker`):** `./scripts/container_smoke_test.sh`
- **In-container Live-Site Ops:** `docker exec aibo python3 scripts/aibo_ops.py doctor` (or `podman exec ...` / `podman healthcheck run aibo`)
- **Linux rootless auto-start:** Install the Podman Quadlet unit [deploy/aibo.container](deploy/aibo.container) into `~/.config/containers/systemd/` (see [docs/OPERATIONS_AND_DEPLOYMENT.md](docs/OPERATIONS_AND_DEPLOYMENT.md)).

### First-Run Tour & Sample Data
1. **Explore in 1 Click (`? Help & Learn`, `⋯ Workspace Menu`, or `⌘K Search`):**
   - Click **`? Help & Learn`** for the **4-tab Help Center** (*Start Here*, *Use Cases*, *AI, Gemma & API*, *Glossary & Formulas*) plus 1-click launch buttons (`Full 9-Step Demo`, `Brain Dump Demo (4)`, `Load Example Project`, `Clear to Blank Slate`, `Browse All 8 Use Cases →`, and `Full Wiki →` for `#/wiki`).
   - Guided Demo Tour & Docs & Reference Wiki are also directly accessible from **`⋯ Workspace Menu → Learn & Docs`** and **`⌘K Search`**.
2. **Top-Bar Workspace Map:**
   - **6 Primary Views:** `Overview` (Executive Cockpit: 6D Parallel Axes with `Axes (6/10)` & `Range` toggle + 2D Cluster `X/Y/Color` switcher + persistent `Match Chart` + KPI strip + top-3 above-the-fold Next-Best Action) · `Thoughts` (1-line spark capture + collapsible `+ Add Details, Tags & Link` + single `Promoted → Idea` pill) · `Ideas` (2-row Studio bar + `Filters & Tags` track filters + clickable card titles + track-aware progressive Idea Detail drawers) · `Patterns` (non-overlapping `.kg-bar-top`, `Graph Options` popover, collapsible `Legend`, Constellation Graph with deferred `#theme` labels & frosted pills) · `Tasks` (segmented `Type` & `State` filters + unified Mom-Test verification) · `Graveyard` (collapsible `View Original Thesis & Evidence`).
   - **6 Global Top-Bar Controls:** `⌘K Search` · `Queue` (`#/queue`) · `+ Ingest` (violet `.btn-ai`) · **1-Click Theme Toggle** (Sun/Moon) · `? Help & Learn` · `⋯ Workspace Menu` (`Learn & Docs` Tour & Wiki, `Resources Repository`, `Buyers & Ecosystem`, `Runway & Telemetry`, `Local Gemma (Ollama)`, `Log Focus Time`, `Sync from SQLite`, `Backup Snapshot`).
   - **Contextual Constraint Ribbon:** Auto-shows on decision views (`Overview`, `Ideas`, `Patterns`, `Tasks`, `Telemetry`) and hides on reading/capture views (`Thoughts`, `Graveyard`, `Queue`, `Wiki`, `Resources`, `Ecosystem`).
3. **Reset or Reload the Example Anytime:**
   ```bash
   python3 scripts/seed_sample_data.py --reset   # Clean 0-record blank slate
   python3 scripts/seed_sample_data.py --apply   # Load the 5-thought / 4-idea Example Project
   ```

---

## Visual Tour: Dark & Light Studio

Aibo renders natively in **Obsidian Studio (Dark)** and **Alabaster Daylight Studio (Light)** with 1-click theme switching from the top bar.

### Executive Decision Overview (`#/overview`)

| Obsidian Studio (Dark) | Alabaster Daylight Studio (Light) |
| :---: | :---: |
| ![Decision Overview in Dark Mode](docs/screenshots/overview-dark.png) | ![Decision Overview in Light Mode](docs/screenshots/overview-light.png) |

### Constellation Patterns Graph (`#/patterns`)

| Obsidian Studio (Dark) | Alabaster Daylight Studio (Light) |
| :---: | :---: |
| ![Constellation Patterns Graph in Dark Mode](docs/screenshots/patterns-dark.png) | ![Constellation Patterns Graph in Light Mode](docs/screenshots/patterns-light.png) |

### Ideas Cluster Atlas (`#/ideas`) & Idea Detail Cockpit (`#/ideas/<id>`)

| Ideas Cluster Atlas (Dark) | Idea Detail Cockpit (Light) |
| :---: | :---: |
| ![Ideas Cluster Atlas in Dark Mode](docs/screenshots/ideas-dark.png) | ![Idea Detail Cockpit in Light Mode](docs/screenshots/idea-detail-light.png) |

| Ideas Cluster Atlas (Light) | Idea Detail Cockpit (Dark) |
| :---: | :---: |
| ![Ideas Cluster Atlas in Light Mode](docs/screenshots/ideas-light.png) | ![Idea Detail Cockpit in Dark Mode](docs/screenshots/idea-detail-dark.png) |

### Kill Tree & Evidence Contradictions · Task Execution Matrix (`#/tasks`)

| Kill Tree & Evidence Ledger (Dark) | Task Execution Matrix (Dark) |
| :---: | :---: |
| ![Kill Tree Drawer in Dark Mode](docs/screenshots/kill-tree-dark.png) | ![Task Execution Matrix in Dark Mode](docs/screenshots/tasks-dark.png) |

### Dual-Lane Autonomous Research Queue (`#/queue`) & In-App Wiki (`#/wiki`)

| Dual-Lane Research Queue (Dark) | In-App Documentation Wiki (Light) |
| :---: | :---: |
| ![Research Queue in Dark Mode](docs/screenshots/queue-dark.png) | ![In-App Wiki in Light Mode](docs/screenshots/wiki-light.png) |

---

## Local Offline Gemma Setup (16GB MacBook Pro Ready)

Run semantic clustering, Buyer-Problem Wedges, cross-idea synergies (`0.72 < cos <= 0.88`), duplicate checks (`cos > 0.88`), resource families (`cos > 0.82`), and knockout pre-screening with zero cloud calls:

```bash
ollama serve
ollama pull embeddinggemma:300m-qat-q8_0   # ~0.4 GB quantized embedder
ollama pull gemma4:e4b                      # ~5.5 GB Edge 4B (or gemma3:4b-it-qat / gemma4:e2b)
```

- **RAM Profiles:** `compact_16gb` (sequential model unload, 4K context), `balanced_24gb`, `full_32gb_plus`, or `auto` detection.
- **Supported Gemma Variants:** `gemma4:e2b`, `gemma4:e4b`, `gemma4:12b`, `gemma4:26b`, `gemma4:31b`, `gemma3:4b-it-qat`, `gemma3:12b-it-qat`, `gemma3n:e4b`, plus `embeddinggemma-2` / `embeddinggemma:300m-qat-q8_0` / `embeddinggemma:300m-qat-q4_0`.
- Trigger via **`⋯ → Local Gemma (Ollama)`** in the UI, or CLI:
  ```bash
  python3 scripts/gemma_correlate.py --profile compact_16gb --dry-run
  ```

---

## Core Repository Architecture

| File / Directory | Purpose |
| :--- | :--- |
| `meta/*.json`, `meta/schemas/*.json` | Declarative defaults (`USD` `$`), knockouts `K1–K5`, 9-criterion rubric, narrative policy, taxonomy, Gemini v1.0/v1.1 & batch schemas. |
| `meta_loader.py` & `engine.js` | Parity-locked (`maxDiff: 0`) MCDA (`personal_edge`, `market_pull`, `confidence`, `effort`, `interest_fit`), `VoI` ranking, whole-word `ANTI_GOAL_CONFLICT`, 3-tier break-even. |
| `db.py` & `domain_service.py` | SQLite WAL persistence (`data/aibo.db`), atomic snapshots, 6-entity coordination, `search_workspace()`, `analyze_patterns()`, Thought promotion, Cross-Links. |
| `gemini_bridge.py` & `research_queue.py` | Context-In prompt compiler (Gap, Spark Synthesis, Portfolio Patterns, Custom), Dual-Lane Research Queue (`gemini_app` outbox/inbox + `antigravity` MCP), Auto-Pilot planner, fenced JSON parser, schema validator, contradiction detector, Full Auto-Commit + alert badges. |
| `server.py` & `cache_store.py` | Stdlib HTTP server (port `8790`), REST endpoints, Streamable HTTP `POST /mcp`, SSE `/api/events`, background `research_bridge/inbox/` watcher, and 30-min SWR memory/gzip cache. |
| `scripts/local_hygiene.py`, `scripts/gemma_correlate.py` | Local Ollama Gemma correlation engine & non-destructive audit attachment. |
| `scripts/aibo_mcp.py` | 20-tool dual-transport MCP server (stdio JSON-RPC 2.0 + Streamable HTTP `POST /mcp`) for queue orchestration, mid-research consultation (`aibo_*`), and legacy `vos_*` tools. |
| `scripts/research_worker.py`, `scripts/setup_automation.py` | Headless `agy -p` / `gemini` / `mock` worker with zero-token idle exit & lease heartbeats; idempotent local MCP + Antigravity Automation sidecar installer. |
| `research/ingest_ideas.py`, `research/gap_planner.py` | Strict schema batch ingestor & 6D coverage gap prompt planner. |
| `scripts/aibo_ops.py`, `scripts/aibo_ctl.sh` | Live-Site Operations (`doctor`, quarantine-first `recover`, point-in-time `restore`, `queue-repair`, `db-maintain`, `bundle`) & daemon process controller. |
| `Dockerfile`, `.dockerignore`, `docker-compose.yml`, `deploy/aibo.container`, `scripts/container_smoke_test.sh` | Ultra-compact `python:3.13-alpine` Docker/Podman packaging, rootless Linux Quadlet unit, and end-to-end container smoke test. |
| `pyproject.toml`, `jsconfig.json`, `tsconfig.core.json`, `types/aibo.d.ts` | Zero-runtime-dependency Ruff, Pyright, and TypeScript 7 (`checkJs`) static analysis & type declarations. |
| `index.html`, `style.css`, `styles/*.css`, `icons.js` | Modern-only zero-build UI shell, 12 modular `@layer` CSS stylesheets (`tokens`, `base`, `shell`, `components`, `charts`, `view-*`, `overlays-motion`, `responsive`), and 50-icon Lucide-style SVG UMD kit (`window.AiboIcons`, zero raw OS emojis). |
| `app.js`, `decision_ui.js`, `knowledge_ui.js`, `queue_ui.js`, `wiki_ui.js`, `demo_tour.js`, `atlas.js`, `idea_detail.js`, `resources.js`, `ecosystem.js`, `spline.js` | Browser workbench (6 primary tabs + Research Queue Launchpad + live `#/wiki` Markdown viewer, 1-click enqueue, 4-tab Help Center, Multi-Track Demo Tour, `⌘K` Command Palette, Non-Overlapping Constellation Graph, 6D Parallel Axes with `Axes (6/10)` switcher, 2-row Ideas Studio & clickable cards, 3-Tier Kill-Sheet). |

---

## Dual-Lane Autonomous Research Loop

Aibo supports two complementary autonomous research lanes backed by one atomic SQLite queue (`research_jobs`):
1. **Gemini Mac App Lane (Primary Default — `target_runner: "gemini_app"`):** Every queued job is mirrored to `research_bridge/outbox/pending/<job_id>__<slug>.md` with `research_bridge/outbox/QUEUE_INDEX.md`. Mount **only** `research_bridge/` in Gemini Mac App Connected Folders, paste the 1-click **Copy Gemini App Prompt** from the **Queue** view, and let Gemini write results into `inbox/`. Aibo's background watcher (`scripts/ingest_research.py`) automatically commits them via Full Auto-Commit and updates the UI live via SSE.
2. **Antigravity MCP Lane (Secondary Quota-Protected — `target_runner: "antigravity"` / `"any"`):** Register the local MCP server and Antigravity Scheduled Automation sidecar:
   ```bash
   python3 scripts/setup_automation.py --install-mcp --install-sidecar
   python3 scripts/setup_automation.py --status
   ```
   Then enable **`Aibo Research Queue Runner`** in Antigravity's Automations panel (or run a single job on demand via **`Run Antigravity Now`** in `#/queue` or `python3 scripts/research_worker.py --once`).

---

## Verification Suite

```bash
python3 db.py --verify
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
./scripts/verify_and_backup.sh
./scripts/container_smoke_test.sh   # when Docker or Podman is running
```
