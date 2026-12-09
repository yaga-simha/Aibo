# 01 // Venture Constitution & Constraints

All quantitative limits and strategic filters live in [meta/founder_constraints.json](../meta/founder_constraints.json) and [meta/knockouts.json](../meta/knockouts.json). Customize those JSON files before starting your workspace.

## 1. Stage-Gate Capital Discipline (Default Template Values)
- **Hard Cap**: `$25,000` total venture capital at risk (`CapEx + Initial Working Capital`).
- **Tranches**:
  - **Gate 0 (`$1,000`)**: Proof-of-concept, landing pages, sample prototypes, buyer interviews.
  - **Gate 1 (`$4,000`)**: Initial tooling/integration MVP funded only after L2 confirmed pain.
  - **Gate 2 (`$8,000`)**: Early batch repeatability / certification prep.
  - **Working Capital (`$12,000`)**: Inventory buffer once unit economics and buyer demand hold.

## 2. Three-Tier Unit Economics Break-Even
Engine (`engine.js` & `meta_loader.py`) evaluates every candidate across three burn tiers configured in `profile`:
1. **`OP_ALIVE_ONLY`**: Covers `monthlyBusinessBurn` (`$500/mo` default).
2. **`LIVING_FLOOR`**: Covers `livingFloorMonthly` + `monthlyBusinessBurn` (`$3,500/mo` total default).
3. **`SAFE_TARGET`**: Covers `targetIncomeMonthly` + `monthlyBusinessBurn` (`$6,500/mo` total default).

Both **Target Volume** (`econ.targetMonthlyUnits`) and **Conservative Solo Stress** (capped at `conservativeUnitCap` in `meta/rubric.json`) are reported side-by-side.

## 3. Hard Knockouts (K1–K5)
Ideas failing any knockout in [meta/knockouts.json](../meta/knockouts.json) or exceeding `limitPolicy` (`maxInLimitCapex`, `maxInLimitCapitalAtRisk`, `maxTimeToCashDays`) remain stored cleanly as `OUT_OF_LIMITS` so frontier/stretch concepts stay visible without distorting Stage-1 decisions.
