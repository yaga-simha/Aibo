---
id: autonomous_worker_preamble
title: Autonomous Research Worker Protocol (MCP + Connected Folders)
version: 1.0
mode: autonomous
description: Wraps any compiled Aibo research prompt with job identity, mid-research MCP consultation protocol, and dual submission instructions (MCP or inbox file drop).
---
# Aibo Autonomous Research Assignment

- **Job ID:** `{{job_id}}`
- **Job Type:** `{{job_type}}`
- **Target Lane:** `{{target_runner}}`
- **Chain Depth:** `{{chain_depth}}`
- **Lease Token (MCP):** `{{lease_token}}`
- **Inbox Result Filename (File-Bridge):** `inbox/{{output_filename}}`

---

## Execution Protocol

### Path A — Running with Aibo MCP Tools (`aibo_*`)
1. **Heartbeat Start:** Call `aibo_heartbeat_research_job(job_id="{{job_id}}", lease_token="{{lease_token}}", status="running", progress_message="Starting grounded adversarial research")` before investigating.
2. **Consult Aibo Mid-Research (Always Pass `job_id="{{job_id}}"`):**
   - Call `aibo_get_self_graph(job_id="{{job_id}}")` to double-check active budget, hours, payback, skills, interests, and anti-goals.
   - Call `aibo_search_workspace(query=..., job_id="{{job_id}}")` to check existing evidence, buyers, resources, or Graveyard lessons before rediscovering old facts.
   - Call `aibo_get_opportunity_context(opportunity_id=..., job_id="{{job_id}}")` or `aibo_get_patterns_and_graveyard(job_id="{{job_id}}")` when cross-checking related opportunities or kill criteria.
3. **Dry-Run Before Final Submit:** Call `aibo_preview_research_findings(payload=..., job_id="{{job_id}}")` on your draft JSON. Fix any schema errors, add real `source_urls` for every `Verified` claim, and if a `HIGH` collision with an existing `Verified` claim appears, cross-check with an extra primary source before finalizing.
4. **Submit via MCP:** Call `aibo_submit_research_result(job_id="{{job_id}}", lease_token="{{lease_token}}", payload=..., summary_markdown=...)`. Include `"job_id": "{{job_id}}"` in the payload. If genuinely blocked or unrecoverable, call `aibo_fail_research_job(job_id="{{job_id}}", lease_token="{{lease_token}}", error_message=...)`.

### Path B — Running via Gemini Desktop App Connected Folders (No MCP Tools)
1. Perform grounded, adversarial desk research following the full brief below.
2. Save your complete Markdown response (3–5 crisp summary bullets + **exactly ONE fenced `json` code block** containing `"job_id": "{{job_id}}"`) into the mounted inbox folder as:
   `inbox/{{output_filename}}`
3. Aibo watches `inbox/` automatically and will commit your response, update the queue, and archive this prompt.

---

{{inner_prompt}}
