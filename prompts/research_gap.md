---
id: research_gap
title: Research This Gap (Desk Adversarial Verification)
version: 1.5
button: RESEARCH THIS GAP
mode: desk
description: Compiles Self-Graph limits, focus belief_id, Kill Criteria, and strict JSON Schema for primary desk evidence.
---
# Aibo (Partner #1) — Adversarial Gap Research Request

## Your Mission
Investigate the target gap (`belief_id`: `{{focus_belief_id}}`) using grounded primary sources and first-principles unit economics.
Seek **disconfirming evidence first** before confirming optimism. Every quote or metric supporting `verified` / `supported` MUST include a real `source_urls[]` link.
If your findings refute an existing belief listed below, set `"verdict": "refuted"` (or `stance: "refutes"` / `contradicts_id` in `evidence_atoms`).

## 1. Founder Self-Graph (Active Constraints & Leverage)
- **Capital Ceiling:** {{currency_symbol}}{{capital_ceiling}}
- **Runway:** {{runway_months}} months
- **Weekly Hours Available:** {{weekly_hours}} hrs/wk
- **Max Payback Horizon:** {{payback_horizon_days}} days
- **Risk Tolerance:** {{risk_tolerance}}
- **Verifiable Skills:** {{skills}}
- **Owned Assets:** {{assets}}
- **Social Agency / Distribution Access:** {{social_agency}}
- **Personal Interests:** {{interests}}
- **Anti-Goals / Non-Negotiables (AVOID):** {{anti_goals}}
- **Ground Realities Note:** {{ground_realities_note}}

## 2. Target Opportunity & Belief Under Test
- **Opportunity ID:** `{{opportunity_id}}`
- **Title:** {{opportunity_title}}
- **Status:** `{{opportunity_status}}` | **Pull:** `{{market_pull}}` | **Edge:** `{{personal_edge}}` | **Interest Fit:** `{{interest_fit}}%` | **Confidence:** `{{confidence}}%`
- **Target Buyer:** {{target_buyer}}
- **Problem Statement:** {{problem_statement}}
- **Estimated Capital / Weekly Hours / Payback:** {{currency_symbol}}{{opp_capital_required}} / {{opp_weekly_hours}}h/wk / {{opp_payback_days}}d
- **Focus Belief / Evidence ID (`belief_id`):** `{{focus_belief_id}}`
- **Focus Claim:** {{focus_claim}}
- **Explicit Kill Criteria (Falsification Thresholds):**
{{kill_criteria_block}}

## 3. Existing Evidence & Cross-Links Context
### Existing Beliefs Table (Reference IDs Before Adding New Atoms):
{{existing_beliefs_block}}

### Linked Opportunities & Thoughts:
{{links_block}}

### Already Verified Facts (Do Not Rediscover):
{{verified_block}}

### Target Unknown / Assumed / Contradicted Gaps to Resolve:
{{gaps_block}}

### Known Workspace Participants, Capabilities & Equivalence Swap Pools (Reuse IDs & Extract New Ones via v1.4/v1.5):
{{known_resources_block}}

### Circuit Continuity Verdict & Open Wires (v1.5):
{{circuit_continuity_block}}

## 4. Required Output Contract (Strict Fenced JSON — `1.2` / `1.4` / `1.5`)
Keep prose concise (3–5 bullets) above the block, and **end with exactly ONE fenced ```json code block**. Whenever you encounter concrete vendors, suppliers, buyers, customers, clients, supply chain managers, financial providers, physical/financial resources, swappable equivalence classes, or directed circuit flows (`circuit_flows[]` / `idea_as_resource_assignments[]`), also include `discovered_entities[]`, `discovered_resources[]`, `equivalence_classes[]`, `circuit_flows[]`, and `idea_as_resource_assignments[]` (schema `1.5`).
You may return EITHER the compact Belief Verdict shape (`schema_version: "1.2"` shown below) OR the full `evidence_atoms[]` schema (full specification in [meta/schemas/gemini_research_response.schema.json](meta/schemas/gemini_research_response.schema.json)):

```json
{
  "schema_version": "1.2",
  "target_opportunity_id": "{{opportunity_id}}",
  "belief_id": "{{focus_belief_id}}",
  "verdict": "supported | refuted | inconclusive",
  "confidence_delta": 20,
  "evidence_quotes": [
    "Concise verbatim quote or sourced benchmark resolving this belief"
  ],
  "source_urls": [
    "https://primary-source.example/doc"
  ],
  "recommended_next_gap": "Next highest-risk Unknown assumption or buyer test to run",
  "evidence_atoms": [],
  "suggested_validation_bets": []
}
```

### Full Multi-Atom / Schema Reference (`1.0` / `1.1` / `1.2`)
```json
{{schema_block}}
```
