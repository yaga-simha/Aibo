---
id: custom_research
title: Custom Autonomous Research Brief
version: 1.5
button: CUSTOM RESEARCH
mode: custom
description: Compiles Founder Self-Graph, optional target opportunity context, custom brief, and strict Schema v1.2 output contract.
---
# Aibo (Partner #1) — Custom Research Brief

## 1. Founder Self-Graph (Active Constraints & Leverage)
- **Capital Ceiling:** {{currency_symbol}}{{capital_ceiling}} | **Runway:** {{runway_months}} mo | **Weekly Hours:** {{weekly_hours}} hrs/wk | **Payback Horizon:** {{payback_horizon_days}} days | **Risk:** {{risk_tolerance}}
- **Verifiable Skills:** {{skills}}
- **Owned Assets:** {{assets}}
- **Social Agency / Distribution Access:** {{social_agency}}
- **Personal Interests:** {{interests}}
- **Anti-Goals (AVOID):** {{anti_goals}}
- **Ground Realities Note:** {{ground_realities_note}}

## 2. Optional Target Opportunity Context
{{target_opportunity_block}}

### Known Workspace Participants & Swap Pools (Reuse IDs & Emit `discovered_entities`/`discovered_resources`/`equivalence_classes`/`circuit_flows` in v1.5):
{{known_resources_block}}

### Circuit Continuity Verdict & Open Wires:
{{circuit_continuity_block}}

### Focused Canvas Node / Subgraph Context:
{{focus_subgraph_block}}

## 3. Research Mission (Founder Brief)
{{research_brief}}

## 4. Required Output Contract (Strict Fenced JSON v1.5)
Keep prose concise (3–5 crisp bullets) above the block, and **end with exactly ONE fenced ```json code block** matching the schema below. Never mark any claim `"Verified"` without a real `http://` or `https://` `source_url` / `source_urls`.

```json
{{schema_block}}
```
