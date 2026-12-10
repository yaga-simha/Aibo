# How to Use Aibo (Partner #1)

> **What Aibo Does in One Sentence:**  
> Aibo turns scattered business ideas, real money/time constraints, personal interests, and AI research into clear decisions—showing what fits you today, what contradicts your assumptions, how your ideas connect, and what **#1 question** to test next.

No messy spreadsheets. No forgotten graveyard notes. Everything stays local in SQLite on your machine. For the complete 12-chapter reference manual (architecture, formulas, REST API, 20 MCP tools, Dual-Lane Gemini, Local Gemma, creative playbooks, and known gaps), see **[WIKI.md](WIKI.md)**.

---

## Start Here Right After Install (60 Seconds)

1. **Launch Aibo** (zero external dependencies beyond Python 3):
   ```bash
   ./start.sh
   # or: python3 server.py --port 8790 (or double-click start_aibo.command)
   ```
   Open **`http://127.0.0.1:8790/`** in your browser.
2. **Choose Your Onboarding Path:**
   - **In-App Help & Learn (`? Help & Learn`):** Click **`?`** in the top-right bar anytime for the **4-tab Help Center** (*Start Here*, *Use Cases*, *AI, Gemma & API*, and *Glossary & Formulas*), plus 1-click launch buttons for **Guided Demo** (`Full 9-Step Demo`, `Brain Dump Demo (4)`, `Load Example Project`, `Clear to Blank Slate`, `Browse All 8 Use Cases →`) and **Full Wiki →** (`#/wiki`).
   - **Guided Walkthrough (4 Interactive Demo Tracks):** Launch from **`? Help & Learn`**, **`⋯ Workspace Menu → Learn & Docs → Guided Demo Tour`**, or **`⌘K Search`** to pick any of **4 interactive tracks**:
     1. *Full Brain-to-Business Tour (9 steps)* — every feature from Thoughts → Search → Kill Tree → Gemini → Graveyard.
     2. *Overwhelmed Brain Dump → Clarity (4 steps)* — turn raw thoughts into ranked wedges fast.
     3. *Stress-Test 1 Flagship Idea with Gemini (4 steps)* — Limits → Kill Tree → Gap Prompt → Contradiction Preview.
     4. *Compare Models, Cross-Link & Offline Gemma (4 steps)* — 6D Axes → Patterns → Graveyard → 16GB Local Gemma.

---

## Choose Your Starting Situation

Every founder arrives in a different spot. Pick yours:

| Where You Are Today | What to Do First in Aibo | Deep Recipe |
| :--- | :--- | :--- |
| **Too many random ideas floating around** | Open **`Thoughts`**, enter quick 1-line sparks (`1–5` energy; expand `+ Add Details, Tags & Link` if needed), click **`Synthesize with Gemini`** or **`Promote`** on your favorites. | [Recipe 1](docs/USE_CASES_AND_RECIPES.md#recipe-1-too-many-ideas--overwhelmed-brain-dump) |
| **Tight budget, day job, or strict dealbreakers** | Adjust **`Budget`**, **`Hours`**, **`Payback`** sliders at the top, then open **`Limits`** to add **Ground Realities**, **Interests**, and **Anti-Goals**. | [Recipe 2](docs/USE_CASES_AND_RECIPES.md#recipe-2-part-time-side-hustle--tight-budget-founder) |
| **One flagship idea you want to pressure-test** | Open **`Ideas`** → click any **Idea card title** directly (or **Open Dossier →**) → expand **Kill Tree & Evidence Ledger** or **Cost Breakdown**, click **`Research This Gap`** (violet AI button), then log a 5-day test under **`Tasks`**. | [Recipe 3](docs/USE_CASES_AND_RECIPES.md#recipe-3-deep-dive-validation-of-1-flagship-idea) |
| **Comparing SaaS vs. Service vs. Hardware vs. Local** | Open **`Overview`** and read the **6D Parallel Axes** (default 6 core axes, expandable via **`Axes (6/10)`** + **`Range`** toggle — higher solid lines win today). | [Recipe 4](docs/USE_CASES_AND_RECIPES.md#recipe-4-comparing-diverse-business-models-side-by-side) |
| **Ideas overlap — want to spot synergies** | Open **`Patterns`** to explore your **Non-Overlapping Constellation Graph** (`Graph Options` popover + collapsible `Legend`), **Sweet-Spot Convergence (`Interest × Edge × Pull`)**, and **Shared Leverage**. | [Recipe 5](docs/USE_CASES_AND_RECIPES.md#recipe-5-portfolio-compounding--cross-link-graph) |
| **Non-technical / network or domain expert** | Expand **`Skills, Owned Assets & Network Leverage`** inside **`Limits`** and log warm buyers under **`⋯ Workspace Menu → Buyers & Ecosystem`**. | [Recipe 6](docs/USE_CASES_AND_RECIPES.md#recipe-6-non-technical--domain-expert--network-first-founder) |
| **100% offline / privacy-first (16GB MacBook)** | Run Ollama locally (`embeddinggemma` + `gemma4:e4b` / `gemma3:4b-it-qat`) and open **`⋯ Workspace Menu → Local Gemma (Ollama)`** to cluster & correlate privately. | [Recipe 7](docs/USE_CASES_AND_RECIPES.md#recipe-7-100-offline--privacy-first-mode-local-gemma) |
| **Burned out on zombie ideas — need closure** | Kill weak ideas with a mandatory `kill_reason` into **`Graveyard`**, then check **`⌘K Search`** anytime so you never repeat old mistakes. | [Recipe 8](docs/USE_CASES_AND_RECIPES.md#recipe-8-killing-bad-ideas--graveyard-institutional-memory) |

---

## The 6-Stage Loop in Plain English

### 1. Capture Sparks (`Thoughts`)
Dump messy ideas, customer pain quotes, questions, or reading notes into **Thoughts** in 1 line (expand **`+ Add Details, Tags & Link`** whenever you want extra notes, tags, or an idea link). Promote winning sparks with **`Promote`** (marked by a single clickable **`Promoted → Idea`** pill) or select several and click **`Synthesize with Gemini`**.

![Thought Inbox in Dark Mode](docs/screenshots/thoughts-dark.png "Thought Inbox: 1-line spark capture, Promoted → Idea pills, and Synthesize with Gemini")

### 2. Lock Ground Realities & Anti-Goals (`Budget / Hours / Payback` + `Limits`)
Set your honest limits in the **Contextual Constraint Ribbon** (automatically shown on decision views: `Overview`, `Ideas`, `Patterns`, `Tasks`, `Telemetry`, and hidden on focused capture/reading views like `Thoughts`, `Graveyard`, `Queue`, `Wiki`, `Resources`, `Ecosystem`). Add **Personal Interests** (so Aibo boosts ideas you actually enjoy building via `Interest Fit`) and **Anti-Goals** (dealbreakers that trigger amber `Anti-Goal` warnings); optional **Skills, Owned Assets & Network Leverage** sit neatly inside a collapsible drawer. Ideas breaking your money, hours, or payback limits automatically fade on the chart.

### 3. Read the 6D Chart & `#1` Next Move (`Overview`)
- **6D Parallel Axes (left, default) + 2D Cluster Switcher + Integrated KPIs:** Each colored strand represents an idea across 6 default pillars (`Market Pull`, `Pers. Edge`, `Confidence`, `Risk Cap`, `Gross Margin`, `Payback`) with an **`Axes (6/10)`** toggle to expand up to all 10 dimensions, a **`Range`** toggle for numeric filtering, and a **`2D Cluster`** mode with live **`X / Y / Color`** selectors. Higher solid lines win today; dashed faded lines break current limits, and **`Match Chart`** keeps Next-Best Actions aligned in both modes.
- **`#1` Next-Best Action (right) & Category Filter Bar:** Ranked by Value-of-Information (`VoI`) so you tackle the single highest-risk unknown first instead of busywork. Filter the queue instantly with the live-counted category pills — **`Research`** (AI desk gaps), **`Reach Out`** (customer/vendor calls & validation bets), and **`Decide`** (contradicted high-risk claims that need a kill/pivot call). Violet AI buttons mark Gemini/Antigravity delegation; blue buttons mark direct founder decisions.

| Obsidian Studio (Dark) | Alabaster Daylight Studio (Light) |
| :---: | :---: |
| ![Decision Overview in Dark Mode](docs/screenshots/overview-dark.png) | ![Decision Overview in Light Mode](docs/screenshots/overview-light.png) |

### 4. Find Patterns, Interlink Ideas & Search (`Patterns` & `⌘K`)
- **`Patterns`** places graph controls in a clean top bar (**`Clusters`** | **`Quadrants`**, **`Cluster By`**, **`Find node…`**, **`Graph Options`** popover, and bottom-left collapsible **`Legend`** chip) above the unobstructed **Constellation Graph**, with collapsible drawers below for Convergence, Recurring Themes, Shared Leverage, Blind Spots, and the Cross-Reference Ledger.
- **`⌘K` (or `/`):** Instant global search across every thought, idea, market claim, buyer, resource, and graveyard lesson.

![Constellation Patterns Graph in Dark Mode](docs/screenshots/patterns-dark.png "Constellation Graph linking Ideas, Thoughts, #Theme hubs, and Graveyard nodes")

### 5. Bidirectional Gemini Loop (`Research This Gap` → `+ Ingest`)
1. Open any idea's Kill Tree (**Verified** = backed by link/proof, **Assumed** = working guess, **Unknown / Contradicted** = fatal unknown or conflict) or full **Idea Detail** (`#/ideas/<id>`), where the Executive Brief and 3-Tier Unit Economics sit above 6 progressive `<details>` drawers.
2. Click **`Research This Gap`** to copy a complete bundle containing your constraints, leverage, kill rules, open gaps, and strict JSON schema.
3. Paste Gemini's reply into **`+ Ingest`** → **`Preview & Check Contradictions`**. Aibo detects conflicting claims before saving and supports both gap updates (`1.0`) and new ideas/links (`1.1`–`1.3`). *(See [GEMINI_GEM_PROMPT.md](GEMINI_GEM_PROMPT.md) to save a permanent Gemini Gem.)*

![Kill Tree & Evidence Contradictions](docs/screenshots/kill-tree-dark.png "Kill Tree Drawer showing Kill Criteria, Contradicted/Verified/Unknown evidence, and Research This Gap AI CTA")

![Idea Detail Cockpit in Light Mode](docs/screenshots/idea-detail-light.png "Idea Detail Cockpit with Executive Brief and progressive dossier drawers")

### 6. Run Offline Bets (`Tasks`) or Bury Dead Ideas (`Graveyard`)
Run time-boxed customer/vendor bets (`3–5 days`) under **`Tasks`** (filtered cleanly by `Type` and `State`). When a Kill Criterion triggers, archive the idea under **`Graveyard`** with its required `kill_reason` (expand **`View Original Thesis & Evidence`** on any card to review the post-mortem) so insights compound permanently.

![Tasks Execution Matrix in Dark Mode](docs/screenshots/tasks-dark.png "Task Execution Matrix with segmented Type/State filters and Outreach Workbench")

![Graveyard Institutional Memory in Light Mode](docs/screenshots/graveyard-light.png "Graveyard Log preserving killed ideas with mandatory kill reasons")

---

## What's Inside the Built-In Example Project

| Example Idea | Stage | What It Demonstrates |
| :--- | :--- | :--- |
| **SOC2 Drift Monitor** | 🟢 `Validating` (Front-runner) | Fits `$15k / 18h / 45d` limits, `100%` Interest Fit, linked thoughts, and an active buyer validation bet. |
| **Dental Denial Drafter** | 🟡 `Exploring` (Has Red Contradiction + `⚠ ANTI-GOAL`) | Shows live claim contradiction (`ev-dental-2` refuting `ev-dental-1`), `VoI` `#1` urgency, and EHR clearinghouse Anti-Goal advisory. |
| **CNC Spindle Vibration Rig** | ⚫ `Exploring` (Dimmed / Over Limit) | Requires `$22k / 26h/wk` — drag Budget to `$25k` & Hours to `30h` to watch it light up live on the 6D chart! |
| **E-Com Returns Hub** | ☠ `Killed` (In Graveyard) | Documented failure (`14%` margin + `$3,400/mo` warehouse lease) linked cleanly via `conflicts_with`. |

---

## Switching Between Example Project & Blank Slate

- **In the UI:** Click **`Clear`** in the top welcome strip, **`Clear to Blank Slate`** inside **`? Help & Learn → Start Here`**, or at the end of the **Guided Demo** (load the example again anytime via **`Load Example Project`** in `? Help & Learn → Start Here`).
- **In Terminal:**
  ```bash
  python3 scripts/seed_sample_data.py --reset   # Reset to 0-record clean slate
  python3 scripts/seed_sample_data.py --apply   # Load the Example Project
  ```

---

## Keyboard Shortcuts & Top-Bar Controls

- **Clickable Aibo Logo (top-left):** Click **Aibo** from any screen to jump straight back to the **Overview** cockpit (`#/overview`).
- **`⌘K` (Mac) / `Ctrl+K` (Win/Linux) or `/`:** Open Universal Workspace Search & Quick Actions (including *Start Guided Demo* and *Open Master Wiki*).
- **Top-Right `×` Close or `ESC`:** Every modal and drawer shares a consistent top-right **`×`** close button (plus `ESC`) with frosted backdrop & spring entrance.
- **1-Click Theme Toggle (Sun/Moon):** Switch between **Obsidian Studio (Dark)** and **Alabaster Daylight Studio (Light)** themes (featuring subtle studio gradients and reduced-motion-safe G2 motion choreography) directly from the top bar.
- **`? Help & Learn`:** 4-tab Help Center (*Start Here*, *Use Cases*, *AI, Gemma & API*, *Glossary & Formulas*) plus 1-click **`Full 9-Step Demo`**, **`Brain Dump Demo (4)`**, **`Load Example Project`**, **`Clear to Blank Slate`**, **`Browse All 8 Use Cases →`**, and **`Full Wiki →`** (`#/wiki`).
- **`⋯ Workspace Menu`:** Houses **`Learn & Docs`** (**Guided Demo Tour**, **Docs & Reference Wiki**), **Research Queue & Auto-Pilot** (`#/queue`), **Resources Repository** (`#/resources`), **Buyers & Ecosystem** (`#/ecosystem`), **Runway & Telemetry** (`#/telemetry`), **Local Gemma (Ollama)**, **Log Focus Time**, **Sync from SQLite**, and **Backup Snapshot**.

---

## Troubleshooting & FAQ

- **Port `8790` is already in use:** Run on another port: `python3 server.py --port 8795` and open `http://127.0.0.1:8795/`.
- **Changes made via CLI/API don't show up yet:** Click **`⋯ → Sync from SQLite`** (or hard-reload) to bypass the browser `IndexedDB` cache immediately.
- **`+ Ingest` rejects Gemini's response:** Verify Gemini ended with a single fenced ```` ```json ```` block matching [GEMINI_GEM_PROMPT.md](GEMINI_GEM_PROMPT.md) and zero trailing prose inside the JSON block.
- **Ollama on a 16GB Mac feels tight:** Select **`compact_16gb`** inside **`⋯ → Local Gemma (Ollama)`**, pull `embeddinggemma:300m-qat-q8_0` + `gemma4:e4b` (or `gemma3:4b-it-qat`), and Aibo automatically unloads models sequentially inside a 4K context window.
- **Want deep technical docs or AI agent instructions?** Read [SPEC.md](SPEC.md), [docs/USE_CASES_AND_RECIPES.md](docs/USE_CASES_AND_RECIPES.md), and [docs/AGENT_AND_API_REFERENCE.md](docs/AGENT_AND_API_REFERENCE.md).
