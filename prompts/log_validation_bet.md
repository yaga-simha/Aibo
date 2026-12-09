---
id: log_validation_bet
title: Log Validation Bet Experiment Designer
version: 1.2
button: LOG VALIDATION BET
mode: experiment
description: Designs a time-boxed offline validation bet with crisp pass/fail metrics and Mom-Test script anchored to belief_id.
---
# Aibo — Offline Validation Bet Blueprint

## Target Opportunity & Belief
- **Opportunity:** `{{opportunity_id}}` — {{opportunity_title}}
- **Target Buyer:** {{target_buyer}}
- **Belief Under Test (`belief_id`):** `{{focus_belief_id}}`
- **Hypothesis:** {{focus_claim}}

## Founder Execution Envelope
- **Max Hours:** {{weekly_hours}} hrs/wk | **Capital Ceiling:** {{currency_symbol}}{{capital_ceiling}} | **Payback Horizon:** {{payback_horizon_days}}d
- **Distribution Leverage:** {{social_agency}}

## Design Rules
1. Keep time-box `<= 4` hours and cash cost as close to `{{currency_symbol}}0` as possible.
2. Measure concrete commitment (**Time** or **Cash**—booked onboarding call, manual CSV shared, deposit, signed LOI), never `"would you use this?"` opinions.
3. Return strict fenced JSON if generating bets for Aibo ingestion:

```json
{
  "schema_version": "1.2",
  "target_opportunity_id": "{{opportunity_id}}",
  "belief_id": "{{focus_belief_id}}",
  "verdict": "inconclusive",
  "confidence_delta": 0,
  "evidence_quotes": [],
  "source_urls": [],
  "recommended_next_gap": "Run the time-boxed buyer test below before writing code.",
  "suggested_validation_bets": [
    {
      "hypothesis": "{{focus_claim}}",
      "success_metric": ">= 3 of 8 qualified buyers share sample workflow data within 5 days",
      "time_box_hours": 4,
      "deadline_days": 5,
      "budget_usd": 0
    }
  ]
}
```
