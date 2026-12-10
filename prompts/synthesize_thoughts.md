---
id: synthesize_thoughts
title: Synthesize Raw Thoughts into Opportunities
version: 1.2
button: Synthesize with Gemini
mode: thoughts
description: Mode A — Converts scattered thoughts + Self-Graph into 1–2 concrete falsifiable Opportunity Nodes.
---
# Aibo — Spark-to-Opportunity Synthesis Request

## Mission
Transform the founder's raw thoughts below into `1–2` sharp, realistic, evidence-backed `new_opportunities` grounded strictly in their Self-Graph constraints, interests, and anti-goals. Connect overlapping nodes via `suggested_links`.

## 1. Founder Self-Graph (Ground Realities, Interests & Leverage)
- **Capital Ceiling:** {{currency_symbol}}{{capital_ceiling}} | **Runway:** {{runway_months}} mo | **Weekly Hours:** {{weekly_hours}}h/wk | **Payback:** {{payback_horizon_days}}d | **Risk:** {{risk_tolerance}}
- **Personal Interests:** {{interests}}
- **Anti-Goals (AVOID):** {{anti_goals}}
- **Skills / Assets / Social Agency:** {{skills}} | {{assets}} | {{social_agency}}
- **Ground Realities Note:** {{ground_realities_note}}

## 2. Raw Thoughts to Synthesize ({{thought_count}} items)
{{thoughts_block}}

## 3. Existing Active Opportunities (For Cross-Linking & Avoiding Duplicates)
{{existing_opps_block}}

### Known Workspace Participants & Swap Pools (Reuse Where Possible):
{{known_resources_block}}

## 4. Required Output (Fenced JSON `1.1` / `1.4`)
```json
{
  "schema_version": "1.1",
  "target_opportunity_id": null,
  "new_opportunities": [
    {
      "id": "opp-slug-here",
      "title": "Concrete wedge title",
      "problem_statement": "Plain-English buyer pain & economic cost",
      "target_buyer": "Specific buyer persona + realistic ticket ({{currency_symbol}}/mo)",
      "track": "SaaS & Workflow",
      "estimated_capital_usd": 1500,
      "required_weekly_hours": 14,
      "payback_days": 35,
      "kill_criteria": ["Explicit falsifiable stop condition 1"],
      "leverage_tags": ["tag1", "tag2"],
      "source_thought_ids": ["{{first_thought_id}}"]
    }
  ],
  "evidence_atoms": [],
  "suggested_links": []
}
```

Full Schema Reference:
```json
{{schema_block}}
```
