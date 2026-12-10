---
id: analyze_patterns
title: Portfolio Pattern & Cross-Reference Synthesis
version: 1.5
button: Ask Gemini for Portfolio Patterns
mode: patterns
description: Mode C — Discovers cross-idea synergies, shared platforms, Graveyard guardrails, and missing suggested_links.
---
# Aibo — Cross-Idea Pattern & Portfolio Synthesis Request

## Mission
Analyze active opportunities, existing cross-links, recurring themes, and Graveyard lessons to uncover combinable wedges, shared distribution/tech assets, hidden repeated bottlenecks, and missing `suggested_links` (`shared_tech`, `shared_buyer`, `synergy`, `builds_on`, `prerequisite`, `conflicts_with`).

## 1. Founder Self-Graph & Interests
- **Limits:** {{currency_symbol}}{{capital_ceiling}} | {{weekly_hours}}h/wk | {{payback_horizon_days}}d | {{risk_tolerance}}
- **Interests:** {{interests}} | **Anti-Goals:** {{anti_goals}}
- **Leverage:** {{skills}} | {{assets}} | {{social_agency}}

## 2. Portfolio Opportunities ({{opportunity_count}} active)
{{portfolio_block}}

## 3. Existing Cross-Links & Graveyard Guardrails
### Existing Links:
{{existing_links_block}}

### Graveyard Lessons (Never Repeat):
{{graveyard_block}}

### Known Workspace Participants, Capabilities & Equivalence Swap Pools:
{{known_resources_block}}

### Circuit Continuity Verdicts & Open Wires Across Portfolio:
{{circuit_continuity_block}}

## 4. Required Output (End with ONE Fenced JSON Block — `1.5`)
Include cross-idea `suggested_links[]` (`synergy`, `composes_idea`, `flows_into`, etc.) AND any newly identified `equivalence_classes[]` (including Build-vs.-Buy `member_idea_ids[]`), reusable `discovered_entities[]`, `discovered_resources[]`, `circuit_flows[]`, or `idea_as_resource_assignments[]`.
```json
{{schema_block}}
```
