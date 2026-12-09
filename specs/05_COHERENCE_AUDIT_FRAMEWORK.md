# 05 // Coherence Audit Framework

To counter research optimism and confirmation bias, [meta/coherence_rules.json](../meta/coherence_rules.json) tracks:

1. **8 Structural Tensions (`OPEN -> CONFRONTED -> RESOLVED`)**:
   - Real-world customer evidence vs. desk scoring (`T1`, `T8`)
   - Upfront capital & volume optimism (`T2`, `T5`)
   - Delivery bandwidth & support burden (`T3`, `T6`)
   - Procurement/channel realism & build-vs-buy leverage (`T4`, `T7`)
2. **Pre-Deep-Dive Circuit Breaker**: A 5-point empirical gate checked before committing extended build/CAD/engineering time to any concept.
3. **Epistemic Reality Logging**: Log buyer contradictions or vendor quote shocks immediately via **`+ LOG_BELIEF`** (`/api/belief-updates` or MCP `vos_log_belief_update`) and challenge rule thresholds in `TELEMETRY -> Challenge My Assumptions`.
4. **Weekly Founder Retrospection**: Track external buyer conversations vs. internal tool tinkering hours each week so validation stays ahead of theoretical refinement.
