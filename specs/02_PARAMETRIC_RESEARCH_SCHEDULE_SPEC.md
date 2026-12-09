# 02 // Parametric Research Schedule Specification

Aibo organizes systematic idea discovery across the 3D taxonomy defined in [meta/taxonomy.json](../meta/taxonomy.json):

$$\text{Parametric Cell} = \text{Lens } (L01..L12) \times \text{Archetype } (A1..A8) \times \text{Go-to-Market Geo } (G1..G3)$$

Runtime cursor position is tracked cleanly in [research/research_cursor.json](../research/research_cursor.json).

## Using the Live 6D Gap Planner
To prevent clustering in saturated niches, inspect empty or sparse histogram bins across the 6 Parallel Atlas axes (`rawScore`, `grossMarginPct`, `timeToCashDays`, `capitalAtRiskK`, `moat`, `annualSurplusK`):

```bash
python3 research/gap_planner.py --count 20 --shards 4 --format markdown
```

Each shard receives disjoint `(Lens, Archetype, Geo)` cells plus explicit target axis ranges and an up-to-date deduplication index.

## WIP Shortlist Discipline
Shortlisted active finalists are soft-capped via `rubric.wipPolicy.maxShortlisted` (default `5`) so deep customer discovery stays focused on top contenders.
