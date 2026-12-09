# How to Use Aibo (Partner #1)

> **What Aibo Does in One Sentence:**  
> Aibo turns scattered business ideas, real money/time constraints, personal interests, and AI research into clear decisions—showing what fits you today, what contradicts your assumptions, how your ideas connect, and what **#1 question** to test next.

No messy spreadsheets. No forgotten graveyard notes. Everything stays local in SQLite on your machine.

---

## Start Here Right After Install (60 Seconds)

1. **Launch Aibo** (zero external dependencies beyond Python 3):
   ```bash
   ./start.sh
   # or: python3 server.py --port 8790 (or double-click start_aibo.command)
   ```
   Open **`http://127.0.0.1:8790/`** in your browser.
2. **Choose Your Onboarding Path:**
   - **Guided Walkthrough (`▶ Demo`):** Click **`▶ Demo`** in the top-right bar and pick any of **4 interactive demo tracks**:
     1. *Full Brain-to-Business Tour (9 steps)* — every feature from Thoughts → Search → Kill Tree → Gemini → Graveyard.
     2. *Overwhelmed Brain Dump → Clarity (4 steps)* — turn raw thoughts into ranked wedges fast.
     3. *Stress-Test 1 Flagship Idea with Gemini (4 steps)* — Limits → Kill Tree → Gap Prompt → Contradiction Preview.
     4. *Compare Models, Cross-Link & Offline Gemma (4 steps)* — 6D Axes → Patterns → Graveyard → 16GB Local Gemma.
   - **In-App Guide (`?`):** Open **`?`** anytime for **Start Here**, **8 Use-Case Playbooks**, **AI / Gemma / API Reference**, and a searchable **Glossary & Formulas**.

---

## Choose Your Starting Situation

Every founder arrives in a different spot. Pick yours:

| Where You Are Today | What to Do First in Aibo | Deep Recipe |
| :--- | :--- | :--- |
| **Too many random ideas floating around** | Open **`Thoughts`**, dump 5–10 sparks (`1–5` energy), click **`✦ Synthesize with Gemini`** or **`↗ Promote`** on your favorites. | [Recipe 1](docs/USE_CASES_AND_RECIPES.md#recipe-1-too-many-ideas--overwhelmed-brain-dump) |
| **Tight budget, day job, or strict dealbreakers** | Adjust **`Budget`**, **`Hours`**, **`Payback`** sliders at the top, then open **`⚙ Limits`** to add **Ground Realities**, **Interests**, and **Anti-Goals**. | [Recipe 2](docs/USE_CASES_AND_RECIPES.md#recipe-2-part-time-side-hustle--tight-budget-founder) |
| **One flagship idea you want to pressure-test** | Open **`Ideas`** → add `Kill Criteria`, check **Green / Yellow / Red** facts, click **`✦ Research This Gap`**, then log a 5-day test under **`Tasks`**. | [Recipe 3](docs/USE_CASES_AND_RECIPES.md#recipe-3-deep-dive-validation-of-1-flagship-idea) |
| **Comparing SaaS vs. Service vs. Hardware vs. Local** | Open **`Overview`** and read the **6D Parallel Axes** (higher solid lines = stronger across pull, edge, confidence, margin, risk cap, payback). | [Recipe 4](docs/USE_CASES_AND_RECIPES.md#recipe-4-comparing-diverse-business-models-side-by-side) |
| **Ideas overlap — want to spot synergies** | Open **`Patterns`** to explore your **Constellation Graph**, **Sweet-Spot Convergence (`Interest × Edge × Pull`)**, and **Shared Leverage**. | [Recipe 5](docs/USE_CASES_AND_RECIPES.md#recipe-5-portfolio-compounding--cross-link-graph) |
| **Non-technical / network or domain expert** | Fill **`Social Agency`**, **`Owned Assets`**, and **`Interests`** inside **`⚙ Limits`** and log warm buyers under **`⋯ → Buyers & Ecosystem`**. | [Recipe 6](docs/USE_CASES_AND_RECIPES.md#recipe-6-non-technical--domain-expert--network-first-founder) |
| **100% offline / privacy-first (16GB MacBook)** | Run Ollama locally (`embeddinggemma` + `gemma4:e4b` / `gemma3:4b-it-qat`) and open **`⋯ → ✦ Local Gemma`** to cluster & correlate privately. | [Recipe 7](docs/USE_CASES_AND_RECIPES.md#recipe-7-100-offline--privacy-first-mode-local-gemma) |
| **Burned out on zombie ideas — need closure** | Kill weak ideas with a mandatory `kill_reason` into **`Graveyard`**, then check **`⌘K Search`** anytime so you never repeat old mistakes. | [Recipe 8](docs/USE_CASES_AND_RECIPES.md#recipe-8-killing-bad-ideas--graveyard-institutional-memory) |

---

## The 6-Stage Loop in Plain English

### 1. Capture Sparks (`Thoughts`)
Dump messy ideas, customer pain quotes, questions, or reading notes into **Thoughts** in seconds. Promote winning sparks with **`↗ Promote`** or select several and click **`✦ Synthesize with Gemini`**.

### 2. Lock Ground Realities & Anti-Goals (`Budget / Hours / Payback` + `⚙ Limits`)
Set your honest limits right below the header. Add **Personal Interests** (so Aibo boosts ideas you actually enjoy building via `Interest Fit`) and **Anti-Goals** (dealbreakers that trigger yellow `⚠ ANTI-GOAL` warnings). Ideas breaking your money, hours, or payback limits automatically fade on the chart.

### 3. Read the 6D Chart & `#1` Next Move (`Overview`)
- **6D Parallel Axes (left, default):** Each colored strand represents an idea across 6 pillars (`Market Pull`, `Pers. Edge`, `Confidence`, `Gross Margin`, `Risk Cap`, `Payback`). Higher solid lines win today; dashed faded lines break current limits.
- **`#1` Next-Best Action (right):** Ranked by Value-of-Information (`VoI`) so you tackle the single highest-risk unknown first instead of busywork.

### 4. Find Patterns, Interlink Ideas & Search (`Patterns` & `⌘K`)
- **`Patterns`** draws your **Constellation Graph** connecting ideas and thoughts (`shared_tech`, `shared_buyer`, `synergy`, `builds_on`, `prerequisite`, `variant_of`, `conflicts_with`, `inspired_by`), plus recurring themes and shared skills/resources.
- **`⌘K` (or `/`):** Instant global search across every thought, idea, market claim, buyer, resource, and graveyard lesson.

### 5. Bidirectional Gemini Loop (`✦ Research This Gap` → `+ Ingest`)
1. Open any idea's Kill Tree (**Green** = Verified with link/proof, **Yellow** = Assumed guess, **Red** = Fatal unknown or contradiction).
2. Click **`✦ Research This Gap`** to copy a complete bundle containing your constraints, leverage, kill rules, open gaps, and strict JSON schema.
3. Paste Gemini's reply into **`+ Ingest`** → **`Preview & Check Contradictions`**. Aibo detects conflicting claims before saving and supports both gap updates (`1.0`) and new ideas/links (`1.1`). *(See [GEMINI_GEM_PROMPT.md](GEMINI_GEM_PROMPT.md) to save a permanent Gemini Gem.)*

### 6. Run Offline Bets (`Tasks`) or Bury Dead Ideas (`Graveyard`)
Run time-boxed customer/vendor bets (`3–5 days`) under **`Tasks`**. When a Kill Criterion triggers, archive the idea under **`Graveyard`** with its required `kill_reason` so insights compound permanently.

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

- **In the UI:** Click **`Clear to Blank`** in the top welcome strip, inside **`?`**, or at the end of **`▶ Demo`** (load the example again anytime from `? → ★ Start Here`).
- **In Terminal:**
  ```bash
  python3 scripts/seed_sample_data.py --reset   # Reset to 0-record clean slate
  python3 scripts/seed_sample_data.py --apply   # Load the Example Project
  ```

---

## Keyboard Shortcuts & Secondary Tools

- **`⌘K` (Mac) / `Ctrl+K` (Win/Linux) or `/`:** Open Universal Workspace Search & Quick Actions.
- **`ESC`:** Close open drawers/modals cleanly.
- **`⋯` Top-Right Menu:** Houses **Resources Repository** (`#/resources`), **Buyers & Ecosystem** (`#/ecosystem`), **Runway & Telemetry** (`#/telemetry`), **✦ Local Gemma (Ollama)**, **Theme Toggle**, **+ Log Focus Time**, **Sync from SQLite**, and **Backup Snapshot**.

---

## Troubleshooting & FAQ

- **Port `8790` is already in use:** Run on another port: `python3 server.py --port 8795` and open `http://127.0.0.1:8795/`.
- **Changes made via CLI/API don't show up yet:** Click **`⋯ → ↻ Sync from SQLite`** (or hard-reload) to bypass the browser `IndexedDB` cache immediately.
- **`+ Ingest` rejects Gemini's response:** Verify Gemini ended with a single fenced ```` ```json ```` block matching [GEMINI_GEM_PROMPT.md](GEMINI_GEM_PROMPT.md) and zero trailing prose inside the JSON block.
- **Ollama on a 16GB Mac feels tight:** Select **`compact_16gb`** inside **`⋯ → ✦ Local Gemma`**, pull `embeddinggemma:300m-qat-q8_0` + `gemma4:e4b` (or `gemma3:4b-it-qat`), and Aibo automatically unloads models sequentially inside a 4K context window.
- **Want deep technical docs or AI agent instructions?** Read [SPEC.md](SPEC.md), [docs/USE_CASES_AND_RECIPES.md](docs/USE_CASES_AND_RECIPES.md), and [docs/AGENT_AND_API_REFERENCE.md](docs/AGENT_AND_API_REFERENCE.md).
