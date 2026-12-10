---
id: analyze_patterns
title: Portfolio Pattern & Cross-Reference Synthesis
version: 1.2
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

## 4. Required Output (End with ONE Fenced JSON Block — `1.4`)
Include cross-idea `suggested_links[]` AND any newly identified `equivalence_classes[]`, reusable `discovered_entities[]`, or `discovered_resources[]`.
```json
{{schema_block}}
```
