---
id: ask_gemini
title: Ask Gemini (Market & Buyer Test Copilot)
version: 1.2
button: ASK GEMINI
mode: market
description: Compiles active constraints, focus belief_id, and buyer interview / adversarial validation prompt with strict JSON output.
---
# Aibo (Partner #1) — Adversarial Market & Buyer Validation Request

## Your Mission
Help pressure-test this offline/market belief (`belief_id`: `{{focus_belief_id}}`) against the founder's real constraints and kill rules.
Propose Mom-Test questions (past behavior, time committed, cash spent—never compliments or hypotheticals), competitive red flags, and return a strict fenced `json` verdict block ready to paste straight back into Aibo.

## 1. Active Founder Constraints & Leverage
- **Capital Ceiling:** {{currency_symbol}}{{capital_ceiling}} | **Weekly Hours:** {{weekly_hours}} hrs/wk | **Payback Horizon:** {{payback_horizon_days}}d | **Risk:** {{risk_tolerance}}
- **Skills:** {{skills}}
- **Assets:** {{assets}}
- **Distribution Access:** {{social_agency}}
- **Anti-Goals (AVOID):** {{anti_goals}}
- **Ground Realities:** {{ground_realities_note}}

## 2. Opportunity & Focus Belief
- **Opportunity ID:** `{{opportunity_id}}` — {{opportunity_title}}
- **Target Buyer:** {{target_buyer}}
- **Focus Belief (`belief_id`):** `{{focus_belief_id}}`
- **Hypothesis / Claim:** {{focus_claim}}
- **Kill Criteria:**
{{kill_criteria_block}}

## 3. Open Gaps & Verified Context
### Existing Beliefs Table (Reference IDs Before Adding New Atoms):
{{existing_beliefs_block}}

{{gaps_block}}

### Already Verified:
{{verified_block}}

## 4. Required Output (End with ONE Fenced JSON Block)
```json
{
  "schema_version": "1.2",
  "target_opportunity_id": "{{opportunity_id}}",
  "belief_id": "{{focus_belief_id}}",
  "verdict": "supported | refuted | inconclusive",
  "confidence_delta": 0,
  "evidence_quotes": [
    "Key objection, pricing benchmark, or observed buyer behavior"
  ],
  "source_urls": [
    "https://credible-reference.example/url"
  ],
  "recommended_next_gap": "Exact follow-up question or buyer outreach bet",
  "suggested_validation_bets": [
    {
      "hypothesis": "Specific falsifiable test tied to this belief",
      "success_metric": ">= 3 of 8 buyers agree to paid pilot / LOI",
      "time_box_hours": 4,
      "deadline_days": 5,
      "budget_usd": 0
    }
  ]
}
```
