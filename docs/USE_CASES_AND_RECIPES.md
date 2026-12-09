# Use Cases & Recipes — Aibo Partner #1

> **Who this guide is for:**  
> - **Founders & Builders (Human UI):** Pick the recipe that matches where you are stuck today and follow the exact clicks.  
> - **AI Research & Coding Agents (API / CLI / MCP):** Follow the matching automation block under each recipe for deterministic execution without guessing schemas or bypassing invariants.

For plain-English onboarding, start with [HOW_TO_USE.md](../HOW_TO_USE.md). For deep endpoint/formula contracts, see [AGENT_AND_API_REFERENCE.md](AGENT_AND_API_REFERENCE.md).

---

## Quick Recipe Selector

| If your situation is… | Jump to | Primary Views & Tools |
| :--- | :--- | :--- |
| "I have 20 scattered ideas & notes everywhere" | [Recipe 1](#recipe-1-too-many-ideas--overwhelmed-brain-dump) | `Thoughts` → Gemini Spark Synthesis → `Overview` |
| "I have a day job, tight budget, or non-negotiables" | [Recipe 2](#recipe-2-part-time-side-hustle--tight-budget-founder) | Budget/Hours/Payback Sliders · `⚙ Limits` (Self-Graph) |
| "I already picked ONE idea — pressure-test it" | [Recipe 3](#recipe-3-deep-dive-validation-of-1-flagship-idea) | Kill Tree (`#opportunityDrawerDialog`) → `+ Ingest` → `Tasks` |
| "I'm comparing SaaS vs. Service vs. Hardware vs. Local" | [Recipe 4](#recipe-4-comparing-diverse-business-models-side-by-side) | `Overview` 6D Parallel Axes · `Resources` BoM/CapEx · 3-Tier Break-Even |
| "My ideas seem connected — help me spot synergies" | [Recipe 5](#recipe-5-portfolio-compounding--cross-link-graph) | `Patterns` Constellation Graph · Cross-Links · Shared Leverage |
| "I'm non-technical or network/domain-first" | [Recipe 6](#recipe-6-non-technical--domain-expert--network-first-founder) | `⚙ Limits` (`Social Agency`, `Owned Assets`, `Interests`) |
| "I need 100% offline / private research (16GB Mac)" | [Recipe 7](#recipe-7-100-offline--privacy-first-mode-local-gemma) | `⋯ → ✦ Local Gemma` · `compact_16gb` · `POST /api/links/sync-gemma` |
| "An idea failed or feels like a zombie — bury it cleanly" | [Recipe 8](#recipe-8-killing-bad-ideas--graveyard-institutional-memory) | Kill Drawer (`kill_reason`) · `Graveyard` · `⌘K Search` |
| "New research contradicts something I believed" | [Recipe 9](#recipe-9-contradiction-resolution--belief-updating) | `+ Ingest` (`stance: "refutes"`) · `belief_updates` · `Tasks` |
| "I'm an AI agent automating research, clustering, or logs" | [Recipe 10](#recipe-10-headless-ai-agent--pipeline-automation) | `GET /api/capabilities` · `aibo_mcp.py` · `gap_planner.py` |

---

## Recipe 1: Too Many Ideas & Overwhelmed Brain Dump

**When to use it:** Your head is full of half-formed concepts, random customer complaints, links, and curiosities across notebooks or chats, and you don't know which ones deserve a business wedge.

### Human UI Walkthrough
1. Open the **`Thoughts`** tab (`#/thoughts`).
2. Add raw items quickly using **Title**, optional **Note**, **Kind** (`spark`, `observation`, `market_note`, `interest`, `question`, `gemini_snippet`), comma-separated **Tags**, and **Energy (1–5)**. Keep entries rough—do not over-edit.
3. Filter by Kind, Status (`raw | incubating | promoted | archived`), or Tag to review clusters of thoughts.
4. Choose your next path:
   - **Single clear spark:** Click **`↗ Promote`** on a thought to turn it directly into an `OpportunityNode` (Aibo automatically links it back via `inspired_by`).
   - **3–6 overlapping sparks:** Select checkboxes (or leave unselected to include all un-promoted raw thoughts) and click **`✦ Synthesize with Gemini`**. Copy the compiled prompt, paste it into your Gemini Gem, then click **`+ Ingest`** and paste Gemini's `schema_version: "1.1"` reply containing `new_opportunities[]`, `evidence_atoms[]`, and `suggested_links[]`.
5. Switch to **`Overview`** (`#/overview`) to see your new opportunities plotted on the **6D Parallel Axes** chart and ranked inside **Next-Best Action**.

### Agent / API / CLI Equivalent
1. Create raw thoughts via `POST /api/thoughts`:
   ```json
   {
     "id": "th-clinic-billing",
     "title": "Out-of-network billing appeal delays at dental clinics",
     "body": "Front-desk staff spend 6+ hours/week re-typing denial letters from PDFs.",
     "kind": "spark",
     "tags": ["healthcare", "workflow", "automation"],
     "energyScore": 4
   }
   ```
2. Either promote directly via `POST /api/thoughts/th-clinic-billing/promote` (optionally passing `target_buyer`, `problem_statement`, `estimated_capital_usd`, `required_weekly_hours`, `payback_days`, `kill_criteria`) **or** compile a batch Spark-to-Opportunity prompt via `POST /api/gemini/prompt/thoughts` (`{"thoughtIds": [...]}`) and ingest the resulting v1.1 JSON through `POST /api/gemini/preview` → `POST /api/gemini/commit`.

### Done Signal
Every raw spark is either promoted, synthesized (`status: "promoted"` with linked `inspired_by` edges), or parked (`status: "archived"`), and active opportunities appear on `Overview` with initial Evidence and Kill Criteria.

---

## Recipe 2: Part-Time / Side-Hustle / Tight-Budget Founder

**When to use it:** You have fixed personal bounds—for example `$3,000`–`$15,000` capital ceiling, `10`–`18 hrs/wk` evenings/weekends, `<= 45 days` payback tolerance, and strict dealbreakers (e.g., no warehouse leases, no manual fulfillment, no multi-month regulatory gates).

### Human UI Walkthrough
1. Look at the persistent **Constraint Filter Bar** right under the top header on **`Overview`**.
2. Drag **`Budget`**, **`Hours`**, and **`Payback`** sliders and set **`Risk`** (`Conservative` | `Balanced` | `Aggressive`) to reflect reality today—not wishful future capacity.
3. Keep **`Dim`** toggled so over-limit ideas fade into dashed strands instead of disappearing completely (you can see *what* exceeds your limits). Click **`Save`** to persist slider values to SQLite `self_graph`.
4. Click **`⚙ Limits`** (`#selfGraphDialog`) to capture nuance:
   - **Ground Realities Note:** Free-text context passed to Gemini prompts (e.g., *"Solo builder 15h/wk evenings, $8k hard cap, zero physical storage"*).
   - **Anti-Goals / Dealbreakers:** One per line (e.g., `"Commercial warehouse lease"`, `"24/7 phone support"`). Whole-word (`>= 4`-char) token matching triggers amber **`⚠ ANTI-GOAL`** advisories without blocking inspection.
   - **Personal Interests (`1–5`):** Feeds `interest_fit` (`0–100`) and nudges `personal_edge`.

### Agent / API / CLI Equivalent
1. Update Self-Graph atomically via `PUT /api/decision/self-graph`:
   ```json
   {
     "capitalCeiling": 8000,
     "runwayMonths": 6,
     "weeklyHoursAvailable": 15,
     "paybackHorizonDays": 45,
     "riskTolerance": "conservative",
     "groundRealitiesNote": "15h/wk evenings only; zero physical inventory.",
     "interests": [{"id": "int-1", "name": "B2B Developer Tools", "weight": 5}],
     "antiGoals": [{"id": "ag-1", "name": "Physical warehouse fulfillment"}]
   }
   ```
2. Query live-filtered state at alternate constraint thresholds without mutating SQLite via `GET /api/decision/state?capitalCeiling=8000&weeklyHoursAvailable=15&paybackHorizonDays=45&riskTolerance=conservative`.

### Done Signal
Ideas exceeding your budget, hours, payback window, or `conservative` downside limit (`capitalRequired > 0.5 * capitalCeiling` or `maxUnrecoverableLoss > 0.25 * capitalCeiling`) fail constraints (`passes: false`) and dim on the 6D chart; Anti-Goal matches surface `ANTI_GOAL_CONFLICT` advisories.

---

## Recipe 3: Deep-Dive Validation of 1 Flagship Idea

**When to use it:** You already have one primary startup or product idea and need ruthless rigor before spending months coding or buying tooling.

### Human UI Walkthrough
1. Create or open your idea in **`Ideas`** (`#/ideas`) or click **`+ Add Opportunity`** inside the Kill Tree / Overview (`+ Ingest` or `Ideas` add flow). Fill in plain-English `What It Is`, `Buyer`, `Replaces`, and at least **2 explicit falsifiable `Kill Criteria`** (conditions that will force you to stop or pivot).
2. Open the idea's **Kill Tree Drawer** (`#opportunityDrawerDialog`). Inspect **Section 1 // Kill Criteria** and **Section 2 // Evidence Ledger (Green / Yellow / Red)**.
3. For any **Red (`Unknown` / `Contradicted`)** desk claim, click **`✦ Research This Gap`** inside Next-Best Action or the drawer. Copy the compiled prompt bundle, run it in Gemini, and paste the reply into **`+ Ingest`** → **`Preview & Check Contradictions`** → **`Commit`**.
4. For **Market** unknowns (willingness to pay, workflow pain, procurement speed), click **`+ Log Bet`** (`#validationBetDialog`) to create a time-boxed offline bet (`<= 5 days`, numeric pass/fail `success_metric`).
5. Track execution under **`Tasks`** (`#/tasks`) and resolve the bet as `passed` or `failed` to update confidence honestly.

### Agent / API / CLI Equivalent
1. Upsert the opportunity (`POST /api/decision/opportunities`) and high-risk `Unknown` claims (`POST /api/decision/evidence` with `"confidence": "Unknown"`, `"riskWeight": 5`, `"evidenceMode": "desk" | "market"`).
2. Compile the exact gap prompt: `GET /api/gemini/prompt?opportunityId=<id>&evidenceId=<ev_id>`.
3. Validate & commit Gemini findings: `POST /api/gemini/preview` → `POST /api/gemini/commit`.
4. Create & resolve real-world experiments: `POST /api/decision/bets` → `POST /api/decision/bets/<bet_id>/resolve` (`{"status": "passed", "outcome": "3 of 6 prospects signed LOIs", "updateEvidenceConfidence": "Verified"}`).

### Done Signal
Confidence score climbs from `< 40%` toward `70%+` backed by `Verified` claims with `sourceUrl` citations and resolved `passed` bets—or a Kill Criterion triggers early, saving months of wasted effort.

---

## Recipe 4: Comparing Diverse Business Models Side-by-Side

**When to use it:** You are deciding across fundamentally different venture archetypes—for instance B2B SaaS, productized service/agency, niche creator/media, local service, vs. boutique hardware/physical goods.

### Human UI Walkthrough
1. Ensure all candidates sit in the workspace with honest `econ` numbers (`sellPrice`, `landedBom`, `outsourcedMfg`, `pkgShip`, `scrapPct`, `capex`, `initialInventory`, `liquidationPct`, `targetMonthlyUnits`) and `requiredWeeklyHours` / `paybackDays`.
2. For physical/hardware/inventory ideas, add itemized `resources.capexItems[]`, `resources.bomItems[]`, and `resources.workingCapitalItems[]` so **CapEx**, **Variable Cost**, **Total Capital at Risk (CAR)**, and **Max Unrecoverable Loss** (after `liquidationPct` salvage) reflect reality.
3. On **`Overview`**, read the **6D Parallel Axes** chart (the default visualization): compare **Market Pull**, **Pers. Edge**, **Confidence**, **Gross Mrg**, **Risk Cap ($k ↓)**, and **Payback (days ↓)** across every business model simultaneously. (Optional: toggle `2D Cluster` only when exploring thematic clusters, then return to `6D Axes`.)
4. Click **`Ideas`** (`#/ideas`) or open a candidate's deep **Workbench** (`#/ideas/<id>`) to check **3-Tier Break-Even** (`OP` lean business survival, `LIVING` founder living floor, `SAFE` comfort target) and `CONSERVATIVE_STRESS` solo-volume survival (`targetMonthlyUnits` capped at realistic solo delivery pace).
5. Open **`⋯ → Resources Repository`** (`#/resources`) to see if two competing models share expensive CapEx or raw materials, reducing risk if you sequence them.

### Agent / API / CLI Equivalent
- Use **`POST /api/ingest`** or **`python3 research/ingest_ideas.py batch.json --dry-run --actor gemini`** to bulk-onboard cross-model batches adhering to `meta/schemas/idea_batch.schema.json`.
- Notice `meta_loader.py` and `engine.js` evaluate all archetypes with zero drift (`maxDiff: 0`):
  - `COHERENCE_RESOURCE_ECON_DELTA` flags discrepancies if itemized `resources` totals diverge from `econ` aggregates.
  - `OPTIMISTIC_VOLUME` flags monthly unit targets `>= 12` unless justified by software/automation leverage.
  - Query ranked candidates via MCP tool `vos_query_ideas` or `GET /api/decision/state`.

### Done Signal
You can point to exact 6D axis trade-offs, verify `OP` and `LIVING` break-even feasibility under conservative volume, and eliminate models that violate capital/downside tolerances.

---

## Recipe 5: Portfolio Compounding & Cross-Link Graph

**When to use it:** You are incubating multiple complementary wedges, building a studio/holding portfolio, or want reusable code/audiences from Idea A to de-risk Idea B.

### Human UI Walkthrough
1. Open the **`Patterns`** tab (`#/patterns`).
2. Inspect the interactive **Constellation Graph** linking `Ideas` (`circle`), `Thoughts` (`diamond`), and `Graveyard` (`muted`) nodes with typed directional edges (`synergy`, `builds_on`, `variant_of`, `prerequisite`, `shared_buyer`, `shared_tech`, `conflicts_with`, `inspired_by`). Click any node to open its Opportunity Drawer or jump to the Thought.
3. Review the three deterministic intelligence panels below the graph:
   - **Sweet-Spot Convergence (`Interest × Edge × Pull`):** Composite rank combining personal alignment, unfair advantage, and market demand.
   - **Recurring Themes Across Thoughts & Ideas:** Tags/concepts appearing across raw sparks and active ideas that suggest a unifying thesis.
   - **Shared Leverage & Reusable Assets:** Skills, interests, and normalized resource families (`#/resources`) reused by `2+` active ideas.
   - **Blind-Spot Patterns:** Repeated unresolved Evidence risk categories, recurring constraint bottlenecks, and Graveyard lessons.
4. Click **`+ Interlink Ideas`** (`#ideaLinkDialog`) or click **`+ Link`** inside any Opportunity Drawer's *Section 3 // Cross-References* to add explicit typed links, or click **`✦ Ask Gemini for Portfolio Patterns`** to synthesize cross-portfolio wedges.

### Agent / API / CLI Equivalent
- Read full deterministic synthesis: `GET /api/patterns`.
- Create typed cross-links via `POST /api/links`:
  ```json
  {
    "sourceType": "idea",
    "sourceId": "opp-soc2-drift",
    "targetType": "thought",
    "targetId": "th-zero-egress",
    "relation": "shared_tech",
    "note": "Both reuse the local Ollama read-only artifact scanner",
    "strength": 5,
    "origin": "gemini"
  }
  ```
- Compile Mode C portfolio prompt: `POST /api/gemini/prompt/patterns` (`{"opportunityIds": [...]}`).

### Done Signal
Key ideas share documented skills/resources/buyers via explicit `idea_links`, and your #1 convergence wedge maximizes `Interest × Edge × Pull` without blind-spot repetition.

---

## Recipe 6: Non-Technical / Domain-Expert / Network-First Founder

**When to use it:** Your edge is industry access, domain workflow insight, proprietary data, or trusted buyer relationships rather than software engineering.

### Human UI Walkthrough
1. Open **`⚙ Limits`** (`#selfGraphDialog`) and invest extra detail into:
   - **Social Agency / Networks:** List every reachable community, association, buyer list, or warm intro channel (`network`, `accessLevel`, `distributionReach`).
   - **Owned Assets:** Include domain playbooks, templates, supplier relationships, licenses, newsletters, or existing physical space—not just hardware or software SDKs.
   - **Personal Interests & Ground Realities Note:** Explain your domain background in plain English so Gemini never suggests code-heavy developer infrastructure that doesn't match your skills.
2. Open **`⋯ → Buyers & Ecosystem`** (`#/ecosystem`) to record real warm prospects, distribution partners, or vendors scored on the 5-axis `P · R · S · M · L` scale (**Pain**, **Reachability**, **Speed**, **Margin**, **Learning**).
3. On **`Overview`**, watch **`Pers. Edge`** reward ideas whose `buyer`, `track`, and `leverage_tags` overlap your `Social Agency` and `Owned Assets`, and compare options along the **6D Parallel Axes**.

### Agent / API / CLI Equivalent
- Pass structured `socialAgency`, `ownedAssets`, `interests`, and `groundRealitiesNote` via `PUT /api/decision/self-graph`.
- Log buyer signals (Mom-Test booleans: `pastBehavior`, `spendConfirmed`, `concreteCommitment`) via `POST /api/entities` or MCP tool `vos_log_buyer_signal`.

### Done Signal
Ideas matching your distribution channels and industry assets score high on `Pers. Edge`, and real buyer proof lives on named entities rather than abstract guesses.

---

## Recipe 7: 100% Offline / Privacy-First Mode (Local Gemma)

**When to use it:** You are handling proprietary R&D, confidential client pain points, sensitive financials, or working on a **16GB MacBook Pro** without sending data to cloud LLMs.

### Human UI Walkthrough
1. Ensure [Ollama](https://ollama.com) is running locally with quantized Gemma models pulled:
   ```bash
   ollama serve
   ollama pull embeddinggemma:300m-qat-q8_0
   ollama pull gemma4:e4b   # or gemma3:4b-it-qat / gemma4:e2b
   ```
2. In Aibo, open **`⋯ → ✦ Local Gemma (Ollama)`** (`#gemmaCorrelateDialog`).
3. Keep Memory Profile on **`Auto`** (or select **`compact_16gb`** on a 16GB machine) and pick your pulled Embedding + Reasoning model variant.
4. Click **`✦ Run Correlation`** to embed active ideas locally, form semantic **Buyer-Problem Wedges**, flag near-duplicates (`cos > 0.88`), detect cross-idea synergies (`0.72 < cos <= 0.88`), propose canonical Resource Families (`cos > 0.82`), and pre-screen `meta/knockouts.json`.
5. Optionally click **`Apply Audit Notes`** to attach non-destructive `DECISION` notes, and jump to **`Patterns`** to click **`✦ Sync Gemma Synergies`** to materialize local correlations into your Knowledge Graph.

### Agent / API / CLI Equivalent
- Inspect host RAM profile & detected Ollama tags: `GET /api/gemma/status?profile=compact_16gb`.
- Run offline correlation:
  ```bash
  python3 scripts/gemma_correlate.py --profile compact_16gb --dry-run
  # Apply non-destructive DECISION audit notes:
  python3 scripts/gemma_correlate.py --profile compact_16gb --apply --from-report data/hygiene_report.json --apply-correlations --actor local_gemma
  ```
- Sync discovered synergies into `idea_links` via HTTP: `POST /api/links/sync-gemma`.

### Done Signal
Local embeddings, wedges, resource families, and synergy edges (`origin: "local_gemma"`) appear inside Aibo with zero external API calls.

---

## Recipe 8: Killing Bad Ideas & Graveyard Institutional Memory

**When to use it:** A candidate hits a Kill Criterion, fails a Validation Bet, triggers an unresolvable knockout, or keeps draining energy with poor economics.

### Human UI Walkthrough
1. Open the idea's **Kill Tree Drawer** (`#opportunityDrawerDialog`), scroll to **Kill Criteria / Retire Idea**, check any triggered Kill Criteria, and enter a crisp, honest **`kill_reason`** (required invariant—cannot kill without explaining why).
2. Click **`☠ Kill & Archive to Graveyard`**.
3. Switch to **`Graveyard`** (`#/graveyard`) to review archived post-mortems anytime.
4. Before pursuing a similar pitch months later, press **`⌘K`** (`⌘K Search`) and search keywords from your domain—Graveyard results carry `[KILLED]` tags and surface the original thesis + fatal lesson immediately.

### Agent / API / CLI Equivalent
- Kill an opportunity atomically via `POST /api/decision/opportunities/<opp_id>/kill`:
  ```json
  {
    "kill_reason": "Gross margin fell to 14% after $3,400/mo warehouse lease quotes.",
    "triggered_criteria": ["kc-ecom-1"]
  }
  ```
  *(Returns HTTP `400` if `kill_reason` is empty/missing; sets `oppStatus="killed"` and `reviewStatus="dismissed"`.)*
- Search Graveyard specifically: `GET /api/search?q=warehouse&types=graveyard`.

### Done Signal
Dead ideas never clog active 6D axes or Next-Best Action queues, yet remain searchable via `⌘K` and fed as negative guardrails into Mode C Gemini Pattern prompts.

---

## Recipe 9: Contradiction Resolution & Belief Updating

**When to use it:** Pricing research, vendor RFQs, or buyer calls disagree with an earlier claim (for example, an incumbent includes a feature free, or a component costs 3× more than assumed).

### Human UI Walkthrough
1. In **Next-Best Action** or **Kill Tree**, click **`✦ Research This Gap`** on the questioned assumption, run Gemini, and paste the JSON reply into **`+ Ingest`** → **`Preview & Check Contradictions`**.
2. Review the preview diff: claims with `stance: "refutes"`, explicit `contradicts_id`, or high token overlap + opposing polarity/numbers are flagged automatically as **Contradictions** (Red).
3. Click **`Commit`** to save the evidence and automatically re-rank Next-Best Action (Contradictions receive a `1.6×` VoI urgency multiplier so resolving the conflict jumps to `#1`).
4. Click **`+ Log Belief`** in the header sub-bar (or Telemetry view) to record permanent mental-model updates (`field_surprise`, `buyer_call`, `vendor_rfq`) across the workspace.
5. Verify or pivot by updating `confidence` in the Kill Tree Drawer once resolved, or logging a counter-bet under **`Tasks`**.

### Agent / API / CLI Equivalent
- Manual contradiction upsert: `POST /api/decision/evidence` with `"autoDetectContradictions": true` (default).
- Schema-driven refutation: include `"stance": "refutes"` and optional `"contradicts_id": "ev-existing-id"` in `evidence_atoms[]` passed to `POST /api/gemini/preview` and `POST /api/gemini/commit`.
- Record cross-cutting learning: MCP `vos_log_belief_update` or `POST /api/belief-updates`.

### Done Signal
Contradicted claims highlight in Red, lower weighted `confidence` honestly, float to the top of Next-Best Action (`1.6×` urgency), and resolve only with `Verified` evidence or a Kill decision.

---

## Recipe 10: Headless AI Agent & Pipeline Automation

**When to use it:** An external coding agent (Antigravity, Claude, Codex), Gemini research runner, or cron job needs to inspect live workspace gaps, propose structured batches, score ideas identically to the browser UI, or log field outcomes programmatically.

### Workflow Checklist for Agents
1. **Bootstrap & Capability Discovery:**
   - Call `GET /api/capabilities` (or MCP tool `vos_get_capabilities`) to read active `meta/*.json` thresholds, currency (`USD` `$`), valid actors (`founder`, `gemini`, `antigravity`, `local_gemma`), and current workspace counts.
   - Never hardcode currency symbols, capital thresholds, or knockouts; read them from `meta/` or `/api/capabilities`.
2. **Identify Parametric Gaps:**
   ```bash
   python3 research/gap_planner.py --count 20 --shards 4 --format markdown
   ```
3. **Validate Before Mutating SQLite:**
   ```bash
   python3 research/ingest_ideas.py candidate_batch.json --dry-run --actor gemini
   ```
   Or commit safely after dry-run passes:
   ```bash
   python3 research/ingest_ideas.py candidate_batch.json --advance-cursor --actor gemini
   ```
4. **Interact via Stdio MCP (`scripts/aibo_mcp.py`):**
   - Tools available: `vos_get_capabilities`, `vos_query_ideas`, `vos_get_idea_dossier`, `vos_log_belief_update`, `vos_log_buyer_signal`, `vos_get_agent_runs`.
5. **Preserve Safety Contracts ([DATA_SAFETY_CONTRACT.md](../DATA_SAFETY_CONTRACT.md)):**
   - Default new ingested hypotheses to `"dataProvenance": "ai_ballpark"` and `"deskPriceVerified": false`.
   - Never delete ideas or notes autonomously; record rationales in `agent_runs` (`X-Aibo-Actor` header) or append-only `DECISION` notes.
6. **Verify Before Handing Off:**
   ```bash
   node tests/test_engine_parity.mjs
   python3 -W default -m unittest discover -s tests -v
   ./scripts/verify_and_backup.sh
   ```

### Done Signal
`test_engine_parity.mjs` reports `maxDiff: 0`, all `unittest` suites pass (including `test_blank_slate_and_sanitization.py`), and `verify_and_backup.sh` snapshots SQLite cleanly.
