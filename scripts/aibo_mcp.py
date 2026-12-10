#!/usr/bin/env python3
"""
Aibo — Stdio & Streamable HTTP JSON-RPC 2.0 MCP Server (100% Python stdlib)
Bridges external agents (Antigravity Scheduled Tasks, agy CLI, Gemini CLI, local Gemma)
directly to Aibo HTTP API (http://127.0.0.1:8790) with transparent SQLite fallback so
scheduled research runs 24/7 even when server.py is not running.

Exposed MCP Tools (32):
  Queue Lifecycle (6):
    1. aibo_list_research_queue
    2. aibo_claim_next_research_job
    3. aibo_heartbeat_research_job
    4. aibo_enqueue_research_job
    5. aibo_submit_research_result
    6. aibo_fail_research_job
  Mid-Research Consultation (6 — auto-logs mcp_consult when job_id is supplied):
    7. aibo_get_self_graph
    8. aibo_search_workspace
    9. aibo_get_opportunity_context
   10. aibo_get_thoughts
   11. aibo_get_patterns_and_graveyard
   12. aibo_preview_research_findings
  Direct Knowledge Writes (2):
   13. aibo_upsert_evidence_or_bet
   14. aibo_ingest_research
  Resources, Swap Pools & Composable Circuits (6):
   15. aibo_query_resources_and_entities
   16. aibo_upsert_resource_or_entity
   17. aibo_swap_or_reuse_resource
   18. aibo_get_idea_circuit
   19. aibo_wire_circuit_flow
   20. aibo_derive_idea_from_resources
  Preserved Legacy Tools (6):
   21. vos_get_capabilities
   22. vos_query_ideas
   23. vos_get_idea_dossier
   24. vos_log_belief_update
   25. vos_log_buyer_signal
   26. vos_get_agent_runs
  Reverse-Circuit Synthesis, Cash-Conversion & Portfolio Leverage (3):
   27. aibo_synthesize_reverse_circuits
   28. aibo_simulate_cash_cycle
   29. aibo_get_portfolio_leverage_and_salvage
  Chaos Simulation, Portfolio Sequencer & Circuit Calibration (3):
   30. aibo_simulate_node_shock
   31. aibo_plan_portfolio_sequence
   32. aibo_log_circuit_actuals_and_variance

Usage:
  python3 scripts/aibo_mcp.py [--base-url http://127.0.0.1:8790] [--actor antigravity]
  python3 scripts/aibo_mcp.py --self-test
"""

from __future__ import annotations

import argparse
import json
import math
import shutil
import sys
import tempfile
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any

SCRIPT_DIR = Path(__file__).resolve().parent
APP_DIR = SCRIPT_DIR.parent
DEFAULT_BASE_URL = "http://127.0.0.1:8790"
SERVER_VERSION = "1.1.0"
PROTOCOL_VERSION = "2026-07-28"
SUPPORTED_PROTOCOL_VERSIONS = {
    "2024-11-05",
    "2025-03-26",
    "2025-06-18",
    "2025-11-25",
    "2026-07-28",
}

for sub in (APP_DIR, APP_DIR / "research", APP_DIR / "scripts"):
    if str(sub) not in sys.path:
        sys.path.insert(0, str(sub))

import db  # noqa: E402
import domain_service  # noqa: E402
import gap_planner  # noqa: E402
import gemini_bridge  # noqa: E402
import meta_loader  # noqa: E402
import research_queue  # noqa: E402

NO_PROXY_OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}))
ACTOR_ENUM = list(db.VALID_AGENT_ACTORS)
JOB_TYPE_ENUM = list(research_queue.VALID_JOB_TYPES)
TARGET_RUNNER_ENUM = list(db.VALID_TARGET_RUNNERS)

TOOLS: list[dict[str, Any]] = [
    # --- Group A: Queue Lifecycle (6) ---
    {
        "name": "aibo_list_research_queue",
        "description": "List Aibo research_jobs with optional filters (status, job_type, target_runner, opportunity_id), plus queue summary counts and autopilot_config.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "status": {"type": "string", "enum": ["queued", "leased", "running", "completed", "failed", "cancelled", "dead_letter", "active", "failed_all"]},
                "job_type": {"type": "string", "enum": JOB_TYPE_ENUM},
                "target_runner": {"type": "string", "enum": TARGET_RUNNER_ENUM},
                "opportunity_id": {"type": "string"},
                "limit": {"type": "integer", "minimum": 1, "maximum": 200, "default": 30},
            },
            "additionalProperties": False,
        },
    },
    {
        "name": "aibo_claim_next_research_job",
        "description": "Atomically claim the highest-priority eligible queued research job with a fencing lease_token and freshly compiled MCP prompt. Defaults to allowed_targets=['antigravity','any'] for Antigravity workers so Gemini App jobs are never stolen.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "worker_id": {"type": "string", "default": "antigravity-sidecar"},
                "runner_type": {"type": "string", "default": "antigravity_sidecar"},
                "actor": {"type": "string", "enum": ACTOR_ENUM},
                "allowed_targets": {"type": "array", "items": {"type": "string", "enum": TARGET_RUNNER_ENUM}},
                "job_types": {"type": "array", "items": {"type": "string", "enum": JOB_TYPE_ENUM}},
                "job_id": {"type": "string", "description": "Optional specific job_id to claim directly."},
                "lease_minutes": {"type": "integer", "minimum": 2, "maximum": 120, "default": 15},
                "run_autopilot_if_empty": {"type": "boolean", "default": False},
            },
            "additionalProperties": False,
        },
    },
    {
        "name": "aibo_heartbeat_research_job",
        "description": "Extend lease_expires_at on a claimed job and post a live progress message visible in Aibo's Research Queue trace.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "job_id": {"type": "string"},
                "lease_token": {"type": "string"},
                "status": {"type": "string", "enum": ["leased", "running"], "default": "running"},
                "progress_message": {"type": "string"},
                "extend_minutes": {"type": "integer", "minimum": 2, "maximum": 120, "default": 15},
                "actor": {"type": "string", "enum": ACTOR_ENUM},
            },
            "required": ["job_id", "lease_token"],
            "additionalProperties": False,
        },
    },
    {
        "name": "aibo_enqueue_research_job",
        "description": "Enqueue a new or follow-up research job into SQLite + outbox/ mirror. Defaults to autopilot_config.defaultTargetRunner ('gemini_app').",
        "inputSchema": {
            "type": "object",
            "properties": {
                "job_type": {"type": "string", "enum": JOB_TYPE_ENUM, "default": "research_gap"},
                "opportunity_id": {"type": "string"},
                "evidence_id": {"type": "string"},
                "thought_ids": {"type": "array", "items": {"type": "string"}},
                "opportunity_ids": {"type": "array", "items": {"type": "string"}},
                "custom_brief": {"type": "string"},
                "title": {"type": "string"},
                "priority": {"type": "number"},
                "target_runner": {"type": "string", "enum": TARGET_RUNNER_ENUM},
                "parent_job_id": {"type": "string"},
                "focus_node_key": {"type": "string"},
                "focus_subgraph_keys": {"type": "array", "items": {"type": "string"}},
                "force": {"type": "boolean", "default": False},
                "actor": {"type": "string", "enum": ACTOR_ENUM},
            },
            "additionalProperties": False,
        },
    },
    {
        "name": "aibo_submit_research_result",
        "description": "Validate, Full-Auto-Commit, extract contradiction/kill alerts, archive outbox, and optionally chain next gap for a claimed research job. On schema errors returns retryableInTurn=true with exact errors without failing the job.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "job_id": {"type": "string"},
                "lease_token": {"type": "string"},
                "payload": {"type": "object", "description": "Structured JSON object matching gemini_research_response.schema.json (or idea_batch.schema.json for gap_6d_shard)."},
                "raw_markdown": {"type": "string", "description": "Alternative raw Markdown containing a fenced ```json block."},
                "summary_markdown": {"type": "string"},
                "apply_contradiction_flips": {"type": "boolean", "default": True},
                "create_bets": {"type": "boolean", "default": True},
                "actor": {"type": "string", "enum": ACTOR_ENUM},
            },
            "required": ["job_id"],
            "additionalProperties": False,
        },
    },
    {
        "name": "aibo_fail_research_job",
        "description": "Explicitly mark a claimed job failed or requeue with exponential backoff when research cannot be completed.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "job_id": {"type": "string"},
                "lease_token": {"type": "string"},
                "error_message": {"type": "string"},
                "retryable": {"type": "boolean", "default": True},
                "actor": {"type": "string", "enum": ACTOR_ENUM},
            },
            "required": ["job_id", "error_message"],
            "additionalProperties": False,
        },
    },
    # --- Group B: Mid-Research Consultation (6) ---
    {
        "name": "aibo_get_self_graph",
        "description": "Read the founder's live Self-Graph: capitalCeiling, runwayMonths, weeklyHoursAvailable, paybackHorizonDays, riskTolerance, skills, ownedAssets, socialAgency, interests, antiGoals, and groundRealitiesNote.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "job_id": {"type": "string", "description": "Optional active job_id to log this mid-research consultation in the job trace."},
            },
            "additionalProperties": False,
        },
    },
    {
        "name": "aibo_search_workspace",
        "description": "Full-text ranked search across Thoughts, Ideas, Graveyard lessons, Evidence Ledger, Validation Bets, Buyers/Entities, and Resources.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "query": {"type": "string"},
                "types": {"type": "array", "items": {"type": "string", "enum": ["thought", "idea", "graveyard", "evidence", "bet", "entity", "resource"]}},
                "tags": {"type": "array", "items": {"type": "string"}},
                "limit": {"type": "integer", "minimum": 1, "maximum": 100, "default": 25},
                "job_id": {"type": "string", "description": "Optional active job_id to log this mid-research consultation."},
            },
            "required": ["query"],
            "additionalProperties": False,
        },
    },
    {
        "name": "aibo_get_opportunity_context",
        "description": "Retrieve deep mid-research context for one opportunity_id: OpportunityNode, MCDA scores, constraint checks, Kill Criteria, all Evidence atoms, Validation Bets, Cross-Links, linked Thoughts, Buyers/Vendors, and Audit Notes.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "opportunity_id": {"type": "string"},
                "job_id": {"type": "string", "description": "Optional active job_id to log this mid-research consultation."},
            },
            "required": ["opportunity_id"],
            "additionalProperties": False,
        },
    },
    {
        "name": "aibo_get_thoughts",
        "description": "List and filter founder's Thought Inbox (sparks, buyer observations, market notes, questions).",
        "inputSchema": {
            "type": "object",
            "properties": {
                "status": {"type": "string", "enum": ["raw", "incubating", "promoted", "archived"]},
                "kind": {"type": "string", "enum": ["spark", "observation", "market_note", "interest", "question", "gemini_snippet"]},
                "limit": {"type": "integer", "minimum": 1, "maximum": 200, "default": 50},
                "job_id": {"type": "string"},
            },
            "additionalProperties": False,
        },
    },
    {
        "name": "aibo_get_patterns_and_graveyard",
        "description": "Return deterministic Pattern Engine summary (convergenceSweetSpots, recurringThemes, sharedLeverage, blindSpotPatterns), Cross-Links, Graveyard killed opportunities with kill_reason, and optional 6D coverage gaps.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "include_6d_gaps": {"type": "boolean", "default": False},
                "job_id": {"type": "string"},
            },
            "additionalProperties": False,
        },
    },
    {
        "name": "aibo_preview_research_findings",
        "description": "Dry-run schema validation, contradiction detection, and MCDA before/after delta simulation on draft findings BEFORE calling aibo_submit_research_result.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "payload": {"type": "object"},
                "raw_markdown": {"type": "string"},
                "job_id": {"type": "string"},
            },
            "additionalProperties": False,
        },
    },
    # --- Group C: Direct Knowledge Writes (2) ---
    {
        "name": "aibo_upsert_evidence_or_bet",
        "description": "Create or update an individual evidence atom, validation bet, cross-link (idea_link), or append-only note on an opportunity.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "entity_type": {"type": "string", "enum": ["evidence", "bet", "idea_link", "note"]},
                "data": {"type": "object"},
                "job_id": {"type": "string"},
                "actor": {"type": "string", "enum": ACTOR_ENUM},
            },
            "required": ["entity_type", "data"],
            "additionalProperties": False,
        },
    },
    {
        "name": "aibo_ingest_research",
        "description": "Standalone atomic validation/ingestion of a Schema v1.0-v1.5 research payload for ad-hoc interactive sessions not tied to a queued job.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "payload": {"type": "object"},
                "raw_markdown": {"type": "string"},
                "dry_run": {"type": "boolean", "default": False},
                "apply_contradiction_flips": {"type": "boolean", "default": True},
                "create_bets": {"type": "boolean", "default": True},
                "actor": {"type": "string", "enum": ACTOR_ENUM},
            },
            "additionalProperties": False,
        },
    },
    # --- Group D: Resources, Capabilities, Equivalence Swap Pools & Stage Reuse (3) ---
    {
        "name": "aibo_query_resources_and_entities",
        "description": "Query the unified Resources & Ecosystem Graph: standalone participants (vendors, buyers, supply chain managers, financial providers, partners), physical/financial/digital assets, exhaustive capabilities & needs, equivalence swap pools, SPOF alerts, reuse matches, and 6-category clusters.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "unit_type": {"type": "string", "enum": ["entity", "resource"]},
                "unit_id": {"type": "string", "description": "Optional exact unit ID to return a full standalone dossier."},
                "domain": {"type": "string", "enum": ["physical", "financial", "digital", "operational"]},
                "role_group": {"type": "string", "enum": ["supply", "demand", "finance", "ops", "physical", "digital"]},
                "idea_id": {"type": "string"},
                "search": {"type": "string"},
                "include_clusters": {"type": "boolean", "default": True},
                "job_id": {"type": "string"},
            },
            "additionalProperties": False,
        },
    },
    {
        "name": "aibo_upsert_resource_or_entity",
        "description": "Create or update a standalone participant entity, physical/financial/digital resource asset, exhaustive capability/need atom, equivalence swap pool, or per-stage idea assignment.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "record_type": {
                    "type": "string",
                    "enum": ["entity", "resource", "capability", "equivalence_class", "stage_assignment"],
                },
                "data": {"type": "object"},
                "job_id": {"type": "string"},
                "actor": {"type": "string", "enum": ACTOR_ENUM},
            },
            "required": ["record_type", "data"],
            "additionalProperties": False,
        },
    },
    {
        "name": "aibo_swap_or_reuse_resource",
        "description": "Either 1-click reuse an existing participant/capability/resource in a target idea & stage (action='reuse'), or atomically swap a stage assignment to an equivalent member of its swap pool (action='swap', scope='single'|'idea'|'workspace').",
        "inputSchema": {
            "type": "object",
            "properties": {
                "action": {"type": "string", "enum": ["reuse", "swap"]},
                "assignment_id": {"type": "string", "description": "Required when action='swap'."},
                "new_assignee_id": {"type": "string", "description": "Required when action='swap'."},
                "new_assignee_type": {"type": "string", "enum": ["entity", "resource", "idea"], "default": "entity"},
                "cascade_scope": {"type": "string", "enum": ["single", "idea", "workspace"], "default": "single"},
                "unit_type": {"type": "string", "enum": ["entity", "resource", "equivalence_class", "idea"], "default": "entity"},
                "unit_id": {"type": "string", "description": "Required when action='reuse'."},
                "target_idea_id": {"type": "string", "description": "Required when action='reuse'."},
                "stage": {"type": "string", "default": "sourcing"},
                "sequence_step": {"type": "integer", "minimum": 1, "maximum": 99, "default": 2},
                "role_in_stage": {"type": "string"},
                "capability_id": {"type": "string"},
                "equivalence_class_id": {"type": "string"},
                "cost_estimate": {"type": "number", "minimum": 0},
                "note": {"type": "string"},
                "job_id": {"type": "string"},
                "actor": {"type": "string", "enum": ACTOR_ENUM},
            },
            "required": ["action"],
            "additionalProperties": False,
        },
    },
    {
        "name": "aibo_get_idea_circuit",
        "description": "Evaluate an idea's directed revenue circuit, Continuity Verdict, circuit defects (missingHops, spofFuses, highResistanceHops), shared CapEx amortization, implied P&L, circuit flows, stage assignments, and composed sub-ideas.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "opportunity_id": {"type": "string", "description": "Target idea/opportunity ID."},
                "job_id": {"type": "string", "description": "Optional active job_id to log this mid-research consultation."},
            },
            "required": ["opportunity_id"],
            "additionalProperties": False,
        },
    },
    {
        "name": "aibo_wire_circuit_flow",
        "description": "Create or update a directed circuit flow (agency, material, data, capital, or revenue) between ecosystem nodes or sub-ideas for an idea, rejecting DAG cycles and returning updated Circuit Continuity evaluation.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "idea_id": {"type": "string"},
                "from_node_type": {"type": "string", "enum": list(db.VALID_CIRCUIT_NODE_TYPES)},
                "from_node_id": {"type": "string"},
                "to_node_type": {"type": "string", "enum": list(db.VALID_CIRCUIT_NODE_TYPES)},
                "to_node_id": {"type": "string"},
                "flow_type": {"type": "string", "enum": list(db.VALID_FLOW_TYPES)},
                "stage": {"type": "string"},
                "label": {"type": "string"},
                "unit_value_usd": {"type": "number", "minimum": 0},
                "latency_days": {"type": "number", "minimum": 0},
                "notes": {"type": "string"},
                "job_id": {"type": "string"},
                "actor": {"type": "string", "enum": ACTOR_ENUM},
            },
            "required": ["idea_id", "from_node_type", "from_node_id", "to_node_type", "to_node_id", "flow_type", "stage"],
            "additionalProperties": False,
        },
    },
    {
        "name": "aibo_derive_idea_from_resources",
        "description": "Derive a new OpportunityNode directly from selected resource, entity, swap pool, sub-idea, or thought node keys (<type>:<id>), automatically wiring stage assignments, circuit flows, cross-links, and starter beliefs.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "node_keys": {"type": "array", "items": {"type": "string"}, "minItems": 1},
                "title": {"type": "string"},
                "track": {"type": "string"},
                "target_buyer": {"type": "string"},
                "problem_statement": {"type": "string"},
                "stage": {"type": "string"},
                "flow_type": {"type": "string", "enum": list(db.VALID_FLOW_TYPES)},
                "job_id": {"type": "string"},
                "actor": {"type": "string", "enum": ACTOR_ENUM},
            },
            "required": ["node_keys"],
            "additionalProperties": False,
        },
    },
    # --- Preserved Legacy Tools (6) ---
    {
        "name": "vos_get_capabilities",
        "description": "Return Aibo machine-readable capability manifest (/api/capabilities), participant role matrix, CLI contracts, live SQLite counts, and live hygiene/correlation summary (/api/hygiene/report).",
        "inputSchema": {
            "type": "object",
            "properties": {},
            "additionalProperties": False,
        },
    },
    {
        "name": "vos_query_ideas",
        "description": "Query and filter Aibo ideas by limit_status, review_status, min_raw_score, and search substring.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "limit_status": {"type": "string", "enum": ["IN_LIMITS", "OUT_OF_LIMITS"]},
                "review_status": {"type": "string", "enum": ["inbox", "shortlisted", "dismissed"]},
                "min_raw_score": {"type": "number", "minimum": 0, "maximum": 100},
                "search": {"type": "string", "description": "Case-insensitive keyword across title, description, buyer, tags, or cluster."},
                "limit": {"type": "integer", "minimum": 1, "maximum": 200, "default": 25},
            },
            "additionalProperties": False,
        },
    },
    {
        "name": "vos_get_idea_dossier",
        "description": "Retrieve full Kill-Sheet dossier, evaluated economics, itemized expense breakdown, epistemic provenance, linked entities, and audit notes for an idea.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "idea_id": {"type": "string", "description": "Exact idea ID."},
            },
            "required": ["idea_id"],
            "additionalProperties": False,
        },
    },
    {
        "name": "vos_log_belief_update",
        "description": "Log a real-world surprise, vendor RFQ quote shock, or buyer contradiction to belief_updates with append-only agent_runs traceability.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "source_type": {"type": "string", "enum": ["buyer_call", "vendor_rfq", "field_surprise"], "default": "field_surprise"},
                "raw_observation": {"type": "string", "minLength": 2},
                "challenged_assumption": {"type": "string"},
                "rule_change_proposed": {"type": "string"},
                "linked_idea_id": {"type": "string"},
                "date": {"type": "string", "description": "Optional YYYY-MM-DD (defaults to today UTC)."},
                "actor": {"type": "string", "enum": ACTOR_ENUM},
            },
            "required": ["raw_observation"],
            "additionalProperties": False,
        },
    },
    {
        "name": "vos_log_buyer_signal",
        "description": "Update an existing buyer (by entity_id) or upsert a buyer (by name) with outreach stage, pain quote, budget signal, and Mom-Test boolean proofs, logging an auditable agent_runs trace.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "entity_id": {"type": "string", "description": "Existing buyer entity ID (optional if creating by name)."},
                "name": {"type": "string", "description": "Buyer company/person name (required when creating a new buyer)."},
                "idea_id": {"type": "string", "description": "Optional idea ID to link this buyer to."},
                "status": {"type": "string", "description": "Buyer stage (e.g. Not Sent, Outreach Sent, Replied, Call Done, Pain Confirmed, Spec & Price Confirmed, Pilot / LOI)."},
                "pain_quote": {"type": "string"},
                "budget_signal": {"type": "number", "minimum": 0},
                "past_behavior": {"type": "boolean"},
                "spend_confirmed": {"type": "boolean"},
                "concrete_commitment": {"type": "boolean"},
                "notes": {"type": "string"},
                "actor": {"type": "string", "enum": ACTOR_ENUM},
            },
            "additionalProperties": False,
        },
    },
    {
        "name": "vos_get_agent_runs",
        "description": "Return recent append-only cross-agent actions from agent_runs.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "limit": {"type": "integer", "minimum": 1, "maximum": 500, "default": 50},
                "actor": {"type": "string", "enum": ACTOR_ENUM},
                "action": {"type": "string"},
            },
            "additionalProperties": False,
        },
    },
    # --- Phase 3: Reverse-Circuit Synthesis, Cash-Cycle & Portfolio Leverage (3) ---
    {
        "name": "aibo_synthesize_reverse_circuits",
        "description": "Synthesize deduplicated, ranked Pre-Wired Opportunity Blueprints by intersecting unused participant capabilities, standalone bench assets, sub-idea output capabilities, documented buyer needs, and finance/channel agencies.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "limit": {"type": "integer", "minimum": 1, "maximum": 50, "default": 10},
                "include_bench_only": {"type": "boolean", "default": False},
                "min_score": {"type": "number", "minimum": 0, "maximum": 100, "default": 25.0},
                "domain": {"type": "string"},
                "category": {"type": "string"},
                "job_id": {"type": "string", "description": "Optional active job_id to log this mid-research consultation."},
            },
            "additionalProperties": False,
        },
    },
    {
        "name": "aibo_simulate_cash_cycle",
        "description": "Run deterministic 90-day Cash-Conversion Cycle (DIO, DSO, DPO, CCC), peak working-capital draw, day-90 ending cash, negative working-capital status, and What-If buffer delta simulation for an idea.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "opportunity_id": {"type": "string", "description": "Target idea/opportunity ID."},
                "overrides": {
                    "type": "object",
                    "description": "Optional What-If overrides (buyerDepositPct, buyerPaymentTermsDays, supplierTermsDays, creditLineUsd, creditAprPct, billingCadenceOverride, monthlyUnitsOverride).",
                },
                "job_id": {"type": "string", "description": "Optional active job_id to log this mid-research consultation."},
            },
            "required": ["opportunity_id"],
            "additionalProperties": False,
        },
    },
    {
        "name": "aibo_get_portfolio_leverage_and_salvage",
        "description": "Compute cross-idea agency spend, portfolio concentration %, MOQ pooling opportunities, and Dual-Sided Entity bridges; optionally also fetch the Graveyard salvage manifest for a specific opportunity_id.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "opportunity_id": {"type": "string", "description": "Optional opportunity_id to include its Graveyard salvage manifest."},
                "job_id": {"type": "string", "description": "Optional active job_id to log this mid-research consultation."},
            },
            "additionalProperties": False,
        },
    },
    # --- Phase 4: Chaos Simulation, Portfolio Sequencer & Circuit Calibration (3) ---
    {
        "name": "aibo_simulate_node_shock",
        "description": "Simulate a portfolio-wide node shock (offline, cost_spike, or latency_shock) on an entity, resource, or idea, tracing recursive DAG blast radius, monthly revenue at risk, and automatic Equivalence Swap Pool failover mitigation.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "node_type": {"type": "string", "enum": ["entity", "resource", "idea"]},
                "node_id": {"type": "string"},
                "shock_type": {"type": "string", "enum": ["offline", "cost_spike", "latency_shock"], "default": "offline"},
                "magnitude": {"type": "number", "minimum": 0, "maximum": 1000, "default": 0},
                "auto_failover": {"type": "boolean", "default": True},
                "job_id": {"type": "string", "description": "Optional active job_id to log this mid-research consultation."},
            },
            "required": ["node_type", "node_id"],
            "additionalProperties": False,
        },
    },
    {
        "name": "aibo_plan_portfolio_sequence",
        "description": "Compute a deterministic multi-idea capital and founder-bandwidth compounding launch sequence plan respecting sub-idea DAG prerequisites, weekly hours ceiling, capital ceiling, and shared bench CapEx avoidance.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "horizon_months": {"type": "integer", "minimum": 1, "maximum": 36, "default": 12},
                "max_concurrent_ideas": {"type": "integer", "minimum": 1, "maximum": 10, "default": 2},
                "reinvest_surplus": {"type": "boolean", "default": True},
                "include_idea_ids": {"type": "array", "items": {"type": "string"}},
                "job_id": {"type": "string", "description": "Optional active job_id to log this mid-research consultation."},
            },
            "additionalProperties": False,
        },
    },
    {
        "name": "aibo_log_circuit_actuals_and_variance",
        "description": "Log empirical actual unit cost, lead days, or quote note onto a stage assignment and return updated modeled-vs.-actual circuit variance telemetry; or query read-only variance by idea_id or assignment_id.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "assignment_id": {"type": "string"},
                "idea_id": {"type": "string"},
                "actual_unit_cost": {"type": "number", "minimum": 0},
                "actual_lead_days": {"type": "number", "minimum": 0},
                "actual_source_note": {"type": "string"},
                "actor": {"type": "string", "enum": ACTOR_ENUM},
                "job_id": {"type": "string"},
            },
            "additionalProperties": False,
        },
    },
]


class VentureOSBridge:
    def __init__(self, base_url: str = DEFAULT_BASE_URL, default_actor: str = "antigravity", use_http: bool = True) -> None:
        self.base_url = base_url.rstrip("/")
        self.default_actor = db.normalize_actor(default_actor, default="antigravity")
        self.use_http = use_http

    def _http_json(
        self,
        method: str,
        path: str,
        body: dict[str, Any] | None = None,
        actor: str | None = None,
    ) -> dict[str, Any] | None:
        if not self.use_http:
            return None
        url = self.base_url + path
        headers = {"Accept": "application/json"}
        if actor:
            headers["X-Aibo-Actor"] = actor
        data = None
        if body is not None:
            headers["Content-Type"] = "application/json"
            data = json.dumps(body, ensure_ascii=False).encode("utf-8")
        req = urllib.request.Request(url, data=data, method=method, headers=headers)
        try:
            with NO_PROXY_OPENER.open(req, timeout=10.0) as resp:
                return json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as exc:
            raw = exc.read().decode("utf-8", errors="replace")
            code = exc.code
            exc.close()
            try:
                err_obj = json.loads(raw)
                msg = err_obj.get("error") or raw
            except Exception:
                msg = raw or str(exc)
            raise ValueError(f"HTTP {code}: {msg}") from None
        except (urllib.error.URLError, ConnectionError, TimeoutError, OSError):
            return None

    def _load_state(self) -> dict[str, Any]:
        res = self._http_json("GET", "/api/state")
        if isinstance(res, dict) and isinstance(res.get("state"), dict):
            return res["state"]
        return db.read_state_readonly()

    # ---------------- Group A: Queue Lifecycle ----------------

    def aibo_list_research_queue(self, args: dict[str, Any]) -> dict[str, Any]:
        jobs = db.list_research_jobs(
            status=args.get("status"),
            job_type=args.get("job_type"),
            target_runner=args.get("target_runner"),
            opportunity_id=args.get("opportunity_id"),
            limit=int(args.get("limit") or 30),
            include_prompt=False,
        )
        return {
            "ok": True,
            "count": len(jobs),
            "jobs": jobs,
            "summary": db.get_research_queue_summary(),
            "autopilotConfig": db.get_autopilot_config(),
        }

    def aibo_claim_next_research_job(self, args: dict[str, Any]) -> dict[str, Any]:
        actor = db.normalize_actor(args.get("actor") or self.default_actor, default=self.default_actor)
        return research_queue.claim_next_job(
            worker_id=str(args.get("worker_id") or "antigravity-sidecar"),
            runner_type=str(args.get("runner_type") or "antigravity_sidecar"),
            actor=actor,
            job_types=args.get("job_types"),
            allowed_targets=args.get("allowed_targets"),
            job_id=args.get("job_id"),
            lease_minutes=args.get("lease_minutes"),
            run_autopilot_if_empty=bool(args.get("run_autopilot_if_empty", False)),
            recompile=True,
        )

    def aibo_heartbeat_research_job(self, args: dict[str, Any]) -> dict[str, Any]:
        actor = db.normalize_actor(args.get("actor") or self.default_actor, default=self.default_actor)
        return research_queue.heartbeat_job(
            job_id=str(args.get("job_id") or ""),
            lease_token=str(args.get("lease_token") or ""),
            status=str(args.get("status") or "running"),
            progress_message=str(args.get("progress_message") or ""),
            extend_minutes=int(args.get("extend_minutes") or 15),
            actor=actor,
        )

    def aibo_enqueue_research_job(self, args: dict[str, Any]) -> dict[str, Any]:
        actor = db.normalize_actor(args.get("actor") or self.default_actor, default=self.default_actor)
        return research_queue.enqueue_job(
            job_type=str(args.get("job_type") or "research_gap"),
            opportunity_id=str(args.get("opportunity_id") or ""),
            evidence_id=str(args.get("evidence_id") or ""),
            thought_ids=args.get("thought_ids"),
            opportunity_ids=args.get("opportunity_ids"),
            custom_brief=str(args.get("custom_brief") or ""),
            title=str(args.get("title") or ""),
            priority=args.get("priority"),
            target_runner=args.get("target_runner"),
            source="mcp",
            parent_job_id=str(args.get("parent_job_id") or ""),
            actor=actor,
            force=bool(args.get("force", False)),
            focus_node_key=args.get("focus_node_key"),
            focus_subgraph_keys=args.get("focus_subgraph_keys"),
        )

    def aibo_submit_research_result(self, args: dict[str, Any]) -> dict[str, Any]:
        actor = db.normalize_actor(args.get("actor") or self.default_actor, default=self.default_actor)
        payload = args.get("payload") if args.get("payload") is not None else args.get("raw_markdown")
        if payload is None:
            raise ValueError("Provide either 'payload' (JSON object) or 'raw_markdown' (string).")
        return research_queue.submit_job_result(
            job_id=str(args.get("job_id") or ""),
            payload_or_raw_text=payload,
            lease_token=args.get("lease_token"),
            summary_markdown=str(args.get("summary_markdown") or ""),
            actor=actor,
            apply_contradiction_flips=bool(args.get("apply_contradiction_flips", True)),
            create_bets=bool(args.get("create_bets", True)),
        )

    def aibo_fail_research_job(self, args: dict[str, Any]) -> dict[str, Any]:
        actor = db.normalize_actor(args.get("actor") or self.default_actor, default=self.default_actor)
        return research_queue.fail_job(
            job_id=str(args.get("job_id") or ""),
            error_message=str(args.get("error_message") or "Worker reported failure"),
            lease_token=args.get("lease_token"),
            retryable=bool(args.get("retryable", True)),
            actor=actor,
        )

    # ---------------- Group B: Mid-Research Consultation ----------------

    def aibo_get_self_graph(self, args: dict[str, Any]) -> dict[str, Any]:
        sg = db.get_self_graph()
        research_queue.log_consultation(
            args.get("job_id"),
            "aibo_get_self_graph",
            summary=f"Checked Self-Graph (Cap<={sg.get('capitalCeiling')}, {sg.get('weeklyHoursAvailable')}h/wk)",
            actor=self.default_actor,
        )
        return {"ok": True, "selfGraph": sg}

    def aibo_search_workspace(self, args: dict[str, Any]) -> dict[str, Any]:
        q = str(args.get("query") or "")
        out = domain_service.search_workspace(
            q,
            types=args.get("types"),
            tags=args.get("tags"),
            limit=int(args.get("limit") or 25),
        )
        research_queue.log_consultation(
            args.get("job_id"),
            "aibo_search_workspace",
            summary=f"Searched '{q[:80]}' -> {len(out.get('results') or [])} hit(s)",
            details={"query": q, "types": args.get("types"), "hits": len(out.get("results") or [])},
            actor=self.default_actor,
        )
        return out

    def aibo_get_opportunity_context(self, args: dict[str, Any]) -> dict[str, Any]:
        opp_id = str(args.get("opportunity_id") or "").strip()
        if not opp_id:
            raise ValueError("opportunity_id is required.")
        ds = domain_service.get_decision_state()
        opp = next((o for o in ds["opportunities"] if o["id"] == opp_id), None)
        if opp is None:
            raise ValueError(f"Opportunity not found: {opp_id}")
        ev = [
            e for e in ds["evidenceLedger"]
            if e.get("opportunityId") == opp_id or opp_id in (e.get("opportunityIds") or [])
        ]
        bets = [b for b in ds["validationBets"] if b.get("opportunityId") == opp_id]
        links = [lk for lk in (ds.get("ideaLinks") or []) if lk.get("sourceId") == opp_id or lk.get("targetId") == opp_id]
        thoughts = [t for t in (ds.get("thoughts") or []) if t.get("promotedIdeaId") == opp_id or opp_id in (t.get("linkedIdeaIds") or [])]
        notes = db.list_notes(opp_id)
        rg = domain_service.get_resource_graph({"ideaId": opp_id})
        stage_assignments = [sa for sa in (rg.get("stageAssignments") or []) if sa.get("ideaId") == opp_id]
        reusable_for_opp = [
            m for m in ((rg.get("correlations") or {}).get("reusableCapabilityMatches") or [])
            if m.get("targetIdeaId") == opp_id
        ]
        buyer_needs_for_opp = [
            m for m in ((rg.get("correlations") or {}).get("buyerNeedMatches") or [])
            if m.get("targetIdeaId") == opp_id
        ]
        research_queue.log_consultation(
            args.get("job_id"),
            "aibo_get_opportunity_context",
            summary=f"Inspected '{opp['title'][:60]}' ({len(ev)} evidence, {len(bets)} bets, {len(links)} links, {len(stage_assignments)} stage assignments)",
            details={"opportunityId": opp_id},
            actor=self.default_actor,
        )
        return {
            "ok": True,
            "opportunity": opp,
            "evidence": ev,
            "validationBets": bets,
            "crossLinks": links,
            "linkedThoughts": thoughts,
            "auditNotes": notes,
            "stageAssignments": stage_assignments,
            "assignedResourceUnits": rg.get("units") or [],
            "reusableCapabilityMatches": reusable_for_opp[:10],
            "buyerNeedMatches": buyer_needs_for_opp[:10],
        }

    def aibo_get_thoughts(self, args: dict[str, Any]) -> dict[str, Any]:
        items = domain_service.list_thoughts(status=args.get("status"), kind=args.get("kind"))
        lim = max(1, min(200, int(args.get("limit") or 50)))
        research_queue.log_consultation(
            args.get("job_id"),
            "aibo_get_thoughts",
            summary=f"Read {min(lim, len(items))}/{len(items)} thoughts",
            details={"status": args.get("status"), "kind": args.get("kind")},
            actor=self.default_actor,
        )
        return {"ok": True, "total": len(items), "thoughts": items[:lim]}

    def aibo_get_patterns_and_graveyard(self, args: dict[str, Any]) -> dict[str, Any]:
        ds = domain_service.get_decision_state()
        pat = domain_service.analyze_patterns()
        out: dict[str, Any] = {
            "ok": True,
            "patterns": pat.get("patterns") or pat,
            "graveyard": [
                {
                    "id": g["id"],
                    "title": g["title"],
                    "track": g["track"],
                    "killReason": g["kill_reason"],
                    "killCriteria": g["kill_criteria"],
                }
                for g in (ds.get("graveyard") or [])
            ],
            "crossLinks": ds.get("ideaLinks") or [],
            "resourceIntelligence": (pat.get("patterns") or pat).get("resourceIntelligence") or {},
        }
        if args.get("include_6d_gaps"):
            out["gaps6d"] = gap_planner.compute_6d_gap_plan(count=12, shards=3, include_dedup=False)
        research_queue.log_consultation(
            args.get("job_id"),
            "aibo_get_patterns_and_graveyard",
            summary=f"Consulted patterns & {len(out['graveyard'])} graveyard lesson(s)",
            details={"include6dGaps": bool(args.get("include_6d_gaps"))},
            actor=self.default_actor,
        )
        return out

    def aibo_preview_research_findings(self, args: dict[str, Any]) -> dict[str, Any]:
        payload = args.get("payload") if args.get("payload") is not None else args.get("raw_markdown")
        if payload is None:
            raise ValueError("Provide either 'payload' or 'raw_markdown'.")
        raw_str = payload if isinstance(payload, str) else json.dumps(payload, ensure_ascii=False)
        prev = gemini_bridge.preview_gemini_ingestion(raw_str)
        contradictions = ((prev.get("preview") or {}).get("contradictions") or []) if prev.get("ok") else []
        research_queue.log_consultation(
            args.get("job_id"),
            "aibo_preview_research_findings",
            summary=f"Dry-run preview ok={prev.get('ok')} ({len(contradictions)} contradiction(s), {len(prev.get('errors') or [])} error(s))",
            details={"ok": prev.get("ok"), "contradictionsCount": len(contradictions), "errorsCount": len(prev.get("errors") or [])},
            actor=self.default_actor,
        )
        return prev

    # ---------------- Group C: Direct Knowledge Writes ----------------

    def aibo_upsert_evidence_or_bet(self, args: dict[str, Any]) -> dict[str, Any]:
        etype = str(args.get("entity_type") or "").strip().lower()
        data = args.get("data")
        if not isinstance(data, dict):
            raise ValueError("'data' must be a JSON object.")
        actor = db.normalize_actor(args.get("actor") or self.default_actor, default=self.default_actor)
        if etype == "evidence":
            res = domain_service.upsert_evidence(data, actor=actor)
        elif etype == "bet":
            res = domain_service.upsert_validation_bet(data, actor=actor)
        elif etype == "idea_link":
            res = domain_service.upsert_idea_link(data, actor=actor)
        elif etype == "note":
            idea_id = str(data.get("ideaId") or data.get("opportunityId") or data.get("idea_id") or "").strip()
            if not idea_id:
                raise ValueError("data.ideaId (or opportunityId) is required for entity_type='note'.")
            note = db.add_note(idea_id=idea_id, body=str(data.get("body") or ""), category=str(data.get("category") or "DECISION"))
            db.record_agent_run(actor=actor, action="add_note", dry_run=False, affected_count=1, summary=f"Added {note['category']} note to {idea_id}.", details={"ideaId": idea_id, "noteId": note["id"]})
            res = {"ok": True, "note": note}
        else:
            raise ValueError(f"Unsupported entity_type '{etype}'.")
        research_queue.log_consultation(
            args.get("job_id"),
            "aibo_upsert_evidence_or_bet",
            summary=f"Saved {etype} via MCP",
            details={"entityType": etype},
            actor=actor,
        )
        return res

    def aibo_ingest_research(self, args: dict[str, Any]) -> dict[str, Any]:
        payload = args.get("payload") if args.get("payload") is not None else args.get("raw_markdown")
        if payload is None:
            raise ValueError("Provide either 'payload' or 'raw_markdown'.")
        actor = db.normalize_actor(args.get("actor") or self.default_actor, default=self.default_actor)
        return gemini_bridge.ingest_research_payload(
            payload,
            dry_run=bool(args.get("dry_run", False)),
            apply_contradiction_flips=bool(args.get("apply_contradiction_flips", True)),
            create_bets=bool(args.get("create_bets", True)),
            actor=actor,
        )

    # ---------------- Group D: Resources, Equivalence Swap Pools & Stage Reuse ----------------

    def aibo_query_resources_and_entities(self, args: dict[str, Any]) -> dict[str, Any]:
        unit_id = str(args.get("unit_id") or "").strip()
        unit_type = str(args.get("unit_type") or "entity").strip().lower()
        if unit_id:
            res = domain_service.get_unit_dossier(unit_type, unit_id)
            research_queue.log_consultation(
                args.get("job_id"),
                "aibo_query_resources_and_entities",
                summary=f"Read unit dossier {unit_type}:{unit_id}",
                details={"unitType": unit_type, "unitId": unit_id},
                actor=self.default_actor,
            )
            return res
        filters = {
            "domain": str(args.get("domain") or "").strip(),
            "roleGroup": str(args.get("role_group") or "").strip(),
            "ideaId": str(args.get("idea_id") or "").strip(),
            "q": str(args.get("search") or "").strip(),
        }
        rg = domain_service.get_resource_graph(filters)
        if not bool(args.get("include_clusters", True)):
            rg = {k: v for k, v in rg.items() if k != "clustersByCategory"}
        research_queue.log_consultation(
            args.get("job_id"),
            "aibo_query_resources_and_entities",
            summary=f"Queried resource graph -> {len(rg.get('units') or [])} unit(s), {len(rg.get('equivalenceClasses') or [])} swap pool(s)",
            details=filters,
            actor=self.default_actor,
        )
        return rg

    def aibo_upsert_resource_or_entity(self, args: dict[str, Any]) -> dict[str, Any]:
        rtype = str(args.get("record_type") or "").strip().lower()
        data = args.get("data")
        if not isinstance(data, dict):
            raise ValueError("'data' must be a JSON object.")
        actor = db.normalize_actor(args.get("actor") or self.default_actor, default=self.default_actor)
        if rtype == "entity":
            saved = db.upsert_entity(data)
            db.record_agent_run(
                actor=actor,
                action="upsert_entity",
                dry_run=False,
                affected_count=1,
                summary=f"Upserted entity '{saved['name']}' ({saved['role']}).",
                details={"entityId": saved["id"], "role": saved["role"]},
            )
            res: dict[str, Any] = {"ok": True, "entity": saved}
        elif rtype == "resource":
            res = domain_service.upsert_resource_asset(data, actor=actor)
        elif rtype == "capability":
            eid = str(data.get("entityId") or data.get("entity_id") or "").strip()
            if not eid:
                raise ValueError("data.entityId is required for record_type='capability'.")
            res = domain_service.upsert_entity_capability(eid, data, actor=actor)
        elif rtype == "equivalence_class":
            res = domain_service.upsert_equivalence_class(data, actor=actor)
        elif rtype == "stage_assignment":
            res = domain_service.upsert_stage_assignment(data, actor=actor)
        else:
            raise ValueError(f"Unsupported record_type '{rtype}'.")
        research_queue.log_consultation(
            args.get("job_id"),
            "aibo_upsert_resource_or_entity",
            summary=f"Saved {rtype} via MCP",
            details={"recordType": rtype},
            actor=actor,
        )
        return res

    def aibo_swap_or_reuse_resource(self, args: dict[str, Any]) -> dict[str, Any]:
        action = str(args.get("action") or "").strip().lower()
        actor = db.normalize_actor(args.get("actor") or self.default_actor, default=self.default_actor)
        if action == "reuse":
            res = domain_service.reuse_unit_in_idea(
                {
                    "unitType": args.get("unit_type") or "entity",
                    "unitId": args.get("unit_id") or "",
                    "targetIdeaId": args.get("target_idea_id") or "",
                    "stage": args.get("stage") or "sourcing",
                    "sequenceStep": args.get("sequence_step") or 2,
                    "roleInStage": args.get("role_in_stage") or "Reused capability",
                    "capabilityId": args.get("capability_id") or "",
                    "equivalenceClassId": args.get("equivalence_class_id") or "",
                    "costEstimate": args.get("cost_estimate") or 0,
                    "notes": args.get("note") or "",
                },
                actor=actor,
            )
        elif action == "swap":
            res = domain_service.swap_stage_assignment(
                str(args.get("assignment_id") or ""),
                new_assignee_id=str(args.get("new_assignee_id") or ""),
                new_assignee_type=str(args.get("new_assignee_type") or "entity"),
                cascade_scope=str(args.get("cascade_scope") or "single"),
                note=str(args.get("note") or ""),
                actor=actor,
            )
        else:
            raise ValueError(f"Unsupported action '{action}'. Use 'reuse' or 'swap'.")
        research_queue.log_consultation(
            args.get("job_id"),
            "aibo_swap_or_reuse_resource",
            summary=f"Executed resource {action} via MCP",
            details={"action": action},
            actor=actor,
        )
        return res

    def aibo_get_idea_circuit(self, args: dict[str, Any]) -> dict[str, Any]:
        opp_id = str(args.get("opportunity_id") or "").strip()
        if not opp_id:
            raise ValueError("opportunity_id is required.")
        res = self._http_json("GET", f"/api/ideas/{urllib.parse.quote(opp_id, safe='')}/circuit")
        if not (isinstance(res, dict) and res.get("ok")):
            res = domain_service.get_idea_circuit(opp_id)
        research_queue.log_consultation(
            args.get("job_id"),
            "aibo_get_idea_circuit",
            summary=f"Evaluated circuit for '{opp_id}' -> {(res.get('evaluation') or {}).get('verdict')}",
            details={"opportunityId": opp_id, "verdict": (res.get("evaluation") or {}).get("verdict")},
            actor=self.default_actor,
        )
        return res

    def aibo_wire_circuit_flow(self, args: dict[str, Any]) -> dict[str, Any]:
        actor = db.normalize_actor(args.get("actor") or self.default_actor, default=self.default_actor)
        payload: dict[str, Any] = {
            "ideaId": str(args.get("idea_id") or "").strip(),
            "fromNodeType": str(args.get("from_node_type") or "").strip().lower(),
            "fromNodeId": str(args.get("from_node_id") or "").strip(),
            "toNodeType": str(args.get("to_node_type") or "").strip().lower(),
            "toNodeId": str(args.get("to_node_id") or "").strip(),
            "flowType": str(args.get("flow_type") or "material").strip().lower(),
            "stage": str(args.get("stage") or "build").strip(),
            "label": str(args.get("label") or "").strip(),
            "unitValueUsd": float(args.get("unit_value_usd") or 0),
            "latencyDays": float(args.get("latency_days") or 0),
            "notes": str(args.get("notes") or "").strip(),
        }
        res = self._http_json("POST", "/api/circuit-flows", body=payload, actor=actor)
        if not (isinstance(res, dict) and res.get("ok")):
            res = domain_service.upsert_circuit_flow(payload, actor=actor)
        research_queue.log_consultation(
            args.get("job_id"),
            "aibo_wire_circuit_flow",
            summary=f"Wired {payload['flowType']} flow in {payload['ideaId']} [{payload['stage']}]",
            details={"ideaId": payload["ideaId"], "flowType": payload["flowType"]},
            actor=actor,
        )
        return res

    def aibo_derive_idea_from_resources(self, args: dict[str, Any]) -> dict[str, Any]:
        actor = db.normalize_actor(args.get("actor") or self.default_actor, default=self.default_actor)
        payload: dict[str, Any] = {"nodeKeys": args.get("node_keys") or []}
        for arg_k, pay_k in (
            ("title", "title"),
            ("track", "track"),
            ("target_buyer", "targetBuyer"),
            ("problem_statement", "problemStatement"),
            ("stage", "stage"),
            ("flow_type", "flowType"),
        ):
            if args.get(arg_k) is not None and str(args.get(arg_k)).strip() != "":
                payload[pay_k] = args.get(arg_k)
        res = self._http_json("POST", "/api/ideas/derive-from-nodes", body=payload, actor=actor)
        if not (isinstance(res, dict) and res.get("ok")):
            res = domain_service.derive_idea_from_nodes(payload, actor=actor)
        derived_id = (res.get("idea") or {}).get("id")
        research_queue.log_consultation(
            args.get("job_id"),
            "aibo_derive_idea_from_resources",
            summary=f"Derived idea '{derived_id}' from {len(payload['nodeKeys'])} node(s)",
            details={"derivedIdeaId": derived_id},
            actor=actor,
        )
        return res

    # ---------------- Preserved Legacy Tools (6) ----------------

    def vos_get_capabilities(self, _args: dict[str, Any]) -> dict[str, Any]:
        res = self._http_json("GET", "/api/capabilities")
        if isinstance(res, dict) and res.get("ok"):
            return res
        hyg_path = db.DATA_DIR / "hygiene_report.json"
        hyg_summary: dict[str, Any] = {
            "available": False,
            "endpoint": "/api/hygiene/report",
            "path": "data/hygiene_report.json",
        }
        if hyg_path.is_file():
            try:
                raw = json.loads(hyg_path.read_text(encoding="utf-8"))
                wedges = raw.get("wedgeChampions") or (raw.get("wedgeDiscovery") or {}).get("wedges") or []
                suspects = raw.get("knockoutSuspects") or []
                near_dups = raw.get("nearDuplicates") or (raw.get("wedgeDiscovery") or {}).get("nearDuplicates") or []
                corrs = raw.get("correlatedPairs") or (raw.get("wedgeDiscovery") or {}).get("correlatedPairs") or []
                hyg_summary = {
                    "available": True,
                    "endpoint": "/api/hygiene/report",
                    "path": "data/hygiene_report.json",
                    "generatedAt": raw.get("generatedAt"),
                    "wedgesCount": len(wedges),
                    "correlatedPairsCount": len(corrs),
                    "suspectsCount": len(suspects),
                    "nearDuplicatesCount": len(near_dups),
                }
            except Exception:
                pass
        return {
            "ok": True,
            "capabilities": meta_loader.load_capabilities(),
            "stats": db.get_stats(),
            "hygieneReport": hyg_summary,
            "source": "sqlite_fallback",
        }

    def vos_query_ideas(self, args: dict[str, Any]) -> dict[str, Any]:
        state = self._load_state()
        meta = meta_loader.load_meta_bundle()
        profile = state.get("profile") or meta_loader.get_default_profile(meta)
        buyers = state.get("buyers") or []
        exps = state.get("experiments") or []

        lim_filter = str(args.get("limit_status") or "").strip().upper()
        rev_filter = str(args.get("review_status") or "").strip().lower()
        min_raw = args.get("min_raw_score")
        min_raw_val = float(min_raw) if min_raw is not None else None
        q = str(args.get("search") or "").strip().lower()
        limit = max(1, min(200, int(args.get("limit") or 25)))

        matched: list[dict[str, Any]] = []
        for c in state.get("candidates") or []:
            if rev_filter and str(c.get("reviewStatus") or "inbox").lower() != rev_filter:
                continue
            if q:
                hay = " ".join([
                    str(c.get("id") or ""),
                    str(c.get("name") or ""),
                    str(c.get("whatItIs") or ""),
                    str(c.get("buyer") or ""),
                    str(c.get("track") or ""),
                    str(c.get("semanticCluster") or ""),
                    " ".join(str(t) for t in (c.get("tags") or [])),
                ]).lower()
                if q not in hay:
                    continue
            ev = meta_loader.evaluate_candidate(c, profile=profile, meta=meta, buyers=buyers, experiments=exps)
            if lim_filter and ev.get("limitStatus") != lim_filter:
                continue
            raw_score = int(ev.get("rawScore") or 0)
            if min_raw_val is not None and raw_score < min_raw_val:
                continue
            ue = ev.get("unitEcon") or {}
            econ = c.get("econ") or {}
            matched.append({
                "id": c["id"],
                "name": c.get("name", ""),
                "track": c.get("track", ""),
                "limitStatus": ev.get("limitStatus"),
                "limitReasons": ev.get("limitReasons") or [],
                "reviewStatus": c.get("reviewStatus", "inbox"),
                "rawScore": raw_score,
                "effectiveScore": ev.get("effectiveScore"),
                "evidenceTier": (ev.get("evidence") or {}).get("code", "L0"),
                "dataProvenance": c.get("dataProvenance", "ai_ballpark"),
                "deskPriceVerified": bool(c.get("deskPriceVerified")),
                "sellPrice": econ.get("sellPrice", 0),
                "capex": econ.get("capex", 0),
                "grossMarginPct": ue.get("grossMarginPct", 0),
                "semanticCluster": c.get("semanticCluster", ""),
            })

        matched.sort(key=lambda x: (-x["rawScore"], x["name"]))
        return {
            "ok": True,
            "totalMatched": len(matched),
            "returned": min(limit, len(matched)),
            "ideas": matched[:limit],
        }

    def vos_get_idea_dossier(self, args: dict[str, Any]) -> dict[str, Any]:
        idea_id = str(args.get("idea_id") or "").strip()
        if not idea_id:
            raise ValueError("idea_id is required")
        state = self._load_state()
        cand = next((c for c in (state.get("candidates") or []) if c.get("id") == idea_id), None)
        if cand is None:
            raise ValueError(f"Idea not found: {idea_id}")
        meta = meta_loader.load_meta_bundle()
        profile = state.get("profile") or meta_loader.get_default_profile(meta)
        buyers = state.get("buyers") or []
        exps = state.get("experiments") or []
        ev = meta_loader.evaluate_candidate(cand, profile=profile, meta=meta, buyers=buyers, experiments=exps)
        breakdown = meta_loader.compute_expense_breakdown(cand, profile=profile, meta=meta)

        ent_by_id = {e["id"]: e for e in (state.get("entities") or []) if isinstance(e, dict) and e.get("id")}
        linked = []
        for lk in cand.get("linkedEntities") or []:
            ent = ent_by_id.get(lk.get("entityId"), {})
            linked.append({
                "entityId": lk.get("entityId"),
                "name": ent.get("name", ""),
                "role": ent.get("role", ""),
                "relation": lk.get("relation", ""),
                "status": ent.get("status", ""),
                "sequenceStep": lk.get("sequenceStep", 1),
                "roleNote": lk.get("roleNote", ""),
            })
        notes = [n for n in (state.get("ideaNotes") or []) if n.get("ideaId") == idea_id]

        return {
            "ok": True,
            "idea": {
                "id": cand["id"],
                "name": cand.get("name", ""),
                "ideaKind": cand.get("ideaKind", "product"),
                "track": cand.get("track", ""),
                "reviewStatus": cand.get("reviewStatus", "inbox"),
                "parametricCell": cand.get("parametricCell", ""),
                "timeToCash": cand.get("timeToCash", ""),
                "dataProvenance": cand.get("dataProvenance", "ai_ballpark"),
                "deskPriceVerified": bool(cand.get("deskPriceVerified")),
                "whatItIs": cand.get("whatItIs", ""),
                "buyer": cand.get("buyer", ""),
                "competitors": cand.get("competitors", ""),
                "demandSupply": cand.get("demandSupply", ""),
                "blackbox": cand.get("blackbox", ""),
                "moat": cand.get("moat", ""),
                "sra": cand.get("sra", ""),
                "riskCatch": cand.get("riskCatch", ""),
                "sources": cand.get("sources") or [],
                "knockouts": cand.get("knockouts") or {},
                "flags": cand.get("flags") or {},
                "scores": cand.get("scores") or {},
                "econ": cand.get("econ") or {},
                "dossier": cand.get("dossier") or {},
                "tags": cand.get("tags") or [],
                "semanticCluster": cand.get("semanticCluster", ""),
            },
            "evaluation": ev,
            "expenseBreakdown": breakdown,
            "linkedEntities": linked,
            "auditNotes": notes,
        }

    def vos_log_belief_update(self, args: dict[str, Any]) -> dict[str, Any]:
        actor = db.normalize_actor(args.get("actor") or self.default_actor, default=self.default_actor, strict=True)
        payload = {
            "date": args.get("date") or "",
            "source_type": args.get("source_type") or "field_surprise",
            "raw_observation": args.get("raw_observation") or "",
            "challenged_assumption": args.get("challenged_assumption") or "",
            "rule_change_proposed": args.get("rule_change_proposed") or "",
            "linked_idea_id": args.get("linked_idea_id") or "",
            "actor": actor,
        }
        res = self._http_json("POST", "/api/belief-updates", body=payload, actor=actor)
        if isinstance(res, dict) and res.get("ok"):
            return res
        saved = db.add_belief_update(payload)
        run_rec = db.record_agent_run(
            actor=actor,
            action="belief_update",
            dry_run=False,
            affected_count=1,
            summary=f"[{saved['sourceType']}] {saved['rawObservation'][:120]}",
            details={"beliefId": saved["id"], "sourceType": saved["sourceType"], "linkedIdeaId": saved["linkedIdeaId"]},
        )
        return {"ok": True, "beliefUpdate": saved, "agentRun": run_rec}

    def vos_log_buyer_signal(self, args: dict[str, Any]) -> dict[str, Any]:
        actor = db.normalize_actor(args.get("actor") or self.default_actor, default=self.default_actor, strict=True)
        eid = str(args.get("entity_id") or "").strip()
        name = str(args.get("name") or "").strip()
        idea_id = str(args.get("idea_id") or "").strip()
        if not eid and not name:
            raise ValueError("Provide entity_id (existing buyer) or name (new/upserted buyer)")

        existing: dict[str, Any] = {}
        if eid:
            state = self._load_state()
            existing = next((e for e in (state.get("entities") or []) if e.get("id") == eid), {})

        raw_mom = existing.get("momTest")
        mom_existing: dict[str, Any] = raw_mom if isinstance(raw_mom, dict) else {}
        mom_test = {
            "pastBehavior": bool(args["past_behavior"]) if "past_behavior" in args else bool(mom_existing.get("pastBehavior", False)),
            "spendConfirmed": bool(args["spend_confirmed"]) if "spend_confirmed" in args else bool(mom_existing.get("spendConfirmed", False)),
            "concreteCommitment": bool(args["concrete_commitment"]) if "concrete_commitment" in args else bool(mom_existing.get("concreteCommitment", False)),
        }
        mom_score = sum(1 for v in mom_test.values() if v)

        linked_ids = list(existing.get("linkedIdeaIds") or [])
        if idea_id and idea_id not in linked_ids:
            linked_ids.append(idea_id)

        b_sig = args.get("budget_signal")
        if b_sig is None:
            b_sig = existing.get("budgetSignal", 0)

        ent_payload: dict[str, Any] = {
            **existing,
            "name": name or existing.get("name") or eid,
            "role": existing.get("role") if existing.get("role") in ("Buyer", "Integrator") else "Buyer",
            "status": str(args.get("status") or existing.get("status") or "Replied"),
            "painQuote": str(args["pain_quote"]) if "pain_quote" in args else str(existing.get("painQuote") or ""),
            "budgetSignal": float(b_sig or 0),
            "momTest": mom_test,
            "notes": str(args["notes"]) if "notes" in args else str(existing.get("notes") or ""),
            "linkedIdeaIds": linked_ids,
            "actor": actor,
        }
        if eid:
            ent_payload["id"] = eid

        if eid:
            res = self._http_json("PUT", f"/api/entities/{urllib.parse.quote(eid, safe='')}", body=ent_payload, actor=actor)
        else:
            res = self._http_json("POST", "/api/entities", body=ent_payload, actor=actor)

        if isinstance(res, dict) and res.get("ok"):
            return {
                "ok": True,
                "entity": res["entity"],
                "momTestScore": mom_score,
                "momTestVerified": mom_score >= 2,
                "actor": actor,
            }

        saved = db.upsert_entity(ent_payload)
        run_rec = db.record_agent_run(
            actor=actor,
            action="buyer_signal",
            dry_run=False,
            affected_count=1,
            summary=f"Buyer signal on '{saved['name']}' (status={saved['status']}, momTest={mom_score}/3).",
            details={"entityId": saved["id"], "ideaId": idea_id, "status": saved["status"], "momTest": mom_test},
        )
        return {
            "ok": True,
            "entity": saved,
            "momTestScore": mom_score,
            "momTestVerified": mom_score >= 2,
            "agentRun": run_rec,
        }

    def vos_get_agent_runs(self, args: dict[str, Any]) -> dict[str, Any]:
        limit = max(1, min(500, int(args.get("limit") or 50)))
        actor = str(args.get("actor") or "").strip() or None
        action = str(args.get("action") or "").strip() or None
        params: dict[str, Any] = {"limit": limit}
        if actor:
            params["actor"] = actor
        if action:
            params["action"] = action
        qs = urllib.parse.urlencode(params)
        res = self._http_json("GET", f"/api/agent-runs?{qs}")
        if isinstance(res, dict) and res.get("ok"):
            return res
        runs = db.list_agent_runs(limit=limit, actor=actor, action=action)
        return {"ok": True, "agentRuns": runs, "count": len(runs)}

    # ---------------- Phase 3: Reverse-Circuit Synthesis, CCC & Portfolio Leverage (3) ----------------

    def aibo_synthesize_reverse_circuits(self, args: dict[str, Any]) -> dict[str, Any]:
        limit = max(1, min(50, int(args.get("limit") or 10)))
        include_bench_only = bool(args.get("include_bench_only", False))
        raw_min = args.get("min_score")
        min_score = float(raw_min) if raw_min is not None else 25.0
        domain_f = str(args.get("domain") or "").strip()
        cat_f = str(args.get("category") or "").strip()

        qs_params: dict[str, Any] = {
            "limit": limit,
            "includeBenchOnly": "1" if include_bench_only else "0",
            "minScore": min_score,
        }
        if domain_f:
            qs_params["domain"] = domain_f
        if cat_f:
            qs_params["category"] = cat_f
        http_res = self._http_json("GET", f"/api/resources/reverse-circuits?{urllib.parse.urlencode(qs_params)}")
        if isinstance(http_res, dict) and http_res.get("ok"):
            res: dict[str, Any] = http_res
        else:
            synth_fn = getattr(domain_service, "synthesize_reverse_circuits", None)
            if callable(synth_fn):
                raw_res = synth_fn(
                    limit=limit,
                    include_bench_only=include_bench_only,
                    min_score=min_score,
                    domain_filter=domain_f,
                    category_filter=cat_f,
                )
                res = raw_res if isinstance(raw_res, dict) else {"ok": True, "blueprints": []}
            else:
                ctx = domain_service._build_circuit_context()
                blueprints = meta_loader.synthesize_reverse_circuits_pure(
                    ctx,
                    options={
                        "limit": limit,
                        "includeBenchOnly": include_bench_only,
                        "minScore": min_score,
                        "domainFilter": domain_f,
                        "categoryFilter": cat_f,
                    },
                    meta=ctx["meta"],
                )
                res = {
                    "ok": True,
                    "count": len(blueprints),
                    "blueprints": blueprints,
                    "summary": {
                        "topPreWiredPct": blueprints[0]["preWiredPct"] if blueprints else 0.0,
                    },
                }

        research_queue.log_consultation(
            args.get("job_id"),
            "aibo_synthesize_reverse_circuits",
            summary=f"Synthesized {len(res.get('blueprints') or [])} reverse-circuit blueprint(s)",
            details={"limit": limit, "includeBenchOnly": include_bench_only, "domain": domain_f, "category": cat_f},
            actor=self.default_actor,
        )
        return res

    def aibo_simulate_cash_cycle(self, args: dict[str, Any]) -> dict[str, Any]:
        opp_id = str(args.get("opportunity_id") or "").strip()
        if not opp_id:
            raise ValueError("opportunity_id is required.")
        raw_ovr = args.get("overrides")
        overrides: dict[str, Any] | None = raw_ovr if isinstance(raw_ovr, dict) else None

        http_res = self._http_json(
            "POST",
            f"/api/ideas/{urllib.parse.quote(opp_id, safe='')}/cash-cycle/simulate",
            body=overrides or {},
        )
        if isinstance(http_res, dict) and http_res.get("ok"):
            res: dict[str, Any] = http_res
        else:
            sim_fn = getattr(domain_service, "simulate_idea_cash_cycle", None)
            if callable(sim_fn):
                raw_res = sim_fn(opp_id, overrides=overrides)
                res = raw_res if isinstance(raw_res, dict) else {"ok": True}
            else:
                state = db.read_state_readonly()
                cand = next((c for c in (state.get("candidates") or []) if c.get("id") == opp_id), None)
                if cand is None:
                    raise KeyError(f"Idea '{opp_id}' not found.")
                ctx = domain_service._build_circuit_context(state=state)
                sim = meta_loader.simulate_cash_conversion_cycle(cand, ctx, overrides=overrides, meta=ctx["meta"])
                res = {"ok": True, "ideaId": opp_id, "simulation": sim, **sim}

        raw_sim = res.get("simulation")
        sim_obj: dict[str, Any] = raw_sim if isinstance(raw_sim, dict) else res
        research_queue.log_consultation(
            args.get("job_id"),
            "aibo_simulate_cash_cycle",
            summary=f"Simulated CCC for '{opp_id}' -> CCC={sim_obj.get('cashConversionCycleDays')}d, peakDraw=${sim_obj.get('peakWorkingCapitalDrawUsd')}",
            details={"opportunityId": opp_id, "hasOverrides": bool(overrides)},
            actor=self.default_actor,
        )
        return res

    def aibo_get_portfolio_leverage_and_salvage(self, args: dict[str, Any]) -> dict[str, Any]:
        opp_id = str(args.get("opportunity_id") or "").strip()

        http_lev = self._http_json("GET", "/api/resources/portfolio-leverage")
        if isinstance(http_lev, dict) and http_lev.get("ok"):
            lev_res: dict[str, Any] = http_lev
        else:
            lev_fn = getattr(domain_service, "compute_portfolio_agency_leverage", None)
            if callable(lev_fn):
                raw_lev = lev_fn()
                lev_res = raw_lev if isinstance(raw_lev, dict) else {"ok": True, "agencies": [], "dualSidedEntities": []}
            else:
                state = db.read_state_readonly()
                active_ideas = [
                    c for c in (state.get("candidates") or [])
                    if isinstance(c, dict) and str(c.get("oppStatus") or "").lower() != "killed"
                ]
                lev_res = {
                    "ok": True,
                    "activeIdeaCount": len(active_ideas),
                    "agencies": [],
                    "dualSidedEntities": [],
                }

        out: dict[str, Any] = {
            "ok": True,
            "portfolioLeverage": lev_res,
            "agencies": lev_res.get("agencies") or [],
            "dualSidedEntities": lev_res.get("dualSidedEntities") or [],
        }

        if opp_id:
            http_sal = self._http_json("GET", f"/api/decision/opportunities/{urllib.parse.quote(opp_id, safe='')}/salvage")
            if isinstance(http_sal, dict) and http_sal.get("ok"):
                sal_res: dict[str, Any] = http_sal
            else:
                sal_fn = getattr(domain_service, "get_opportunity_salvage_manifest", None)
                if callable(sal_fn):
                    raw_sal = sal_fn(opp_id)
                    sal_res = raw_sal if isinstance(raw_sal, dict) else {"ok": True, "killedIdeaId": opp_id}
                else:
                    sal_res = {
                        "ok": True,
                        "killedIdeaId": opp_id,
                        "salvagedAssignmentCount": 0,
                        "recycledUnits": [],
                        "newReuseMatches": [],
                        "freedCapitalUsd": 0.0,
                    }
            out["salvageManifest"] = sal_res

        research_queue.log_consultation(
            args.get("job_id"),
            "aibo_get_portfolio_leverage_and_salvage",
            summary=f"Checked portfolio leverage ({len(out['agencies'])} agencies, {len(out['dualSidedEntities'])} dual-sided)" + (f" + salvage({opp_id})" if opp_id else ""),
            details={"opportunityId": opp_id or None},
            actor=self.default_actor,
        )
        return out

    # ---------------- Phase 4: Chaos Simulation, Portfolio Sequencer & Circuit Calibration (3) ----------------

    @staticmethod
    def _validate_non_negative_num(raw: Any, field_name: str) -> float:
        if isinstance(raw, bool):
            raise ValueError(f"{field_name} must be numeric, not boolean.")
        try:
            val = float(raw)
        except (TypeError, ValueError) as exc:
            raise ValueError(f"{field_name} must be numeric.") from exc
        if not math.isfinite(val) or val < 0:
            raise ValueError(f"{field_name} must be a finite non-negative number.")
        return val

    def aibo_simulate_node_shock(self, args: dict[str, Any]) -> dict[str, Any]:
        node_type = str(args.get("node_type") or "").strip().lower()
        node_id = str(args.get("node_id") or "").strip()
        if node_type not in ("entity", "resource", "idea"):
            raise ValueError(f"Unsupported node_type '{node_type}'. Expected entity, resource, or idea.")
        if not node_id:
            raise ValueError("node_id is required.")
        shock_type = str(args.get("shock_type") or "offline").strip().lower()
        if shock_type not in ("offline", "cost_spike", "latency_shock"):
            raise ValueError(f"Unsupported shock_type '{shock_type}'. Expected offline, cost_spike, or latency_shock.")
        raw_mag = args.get("magnitude", 0.0)
        magnitude = 0.0 if shock_type == "offline" else self._validate_non_negative_num(raw_mag, "magnitude")
        auto_failover = bool(args.get("auto_failover", True))

        payload: dict[str, Any] = {
            "nodeType": node_type,
            "nodeId": node_id,
            "shockType": shock_type,
            "magnitude": magnitude,
            "autoFailover": auto_failover,
        }
        http_res = self._http_json("POST", "/api/resources/shock-simulate", body=payload)
        if isinstance(http_res, dict) and http_res.get("ok"):
            res: dict[str, Any] = http_res
        else:
            sim_fn = getattr(domain_service, "simulate_node_shock", None)
            if callable(sim_fn):
                raw_res = sim_fn(payload)
                res = raw_res if isinstance(raw_res, dict) else {"ok": True}
            else:
                state = db.read_state_readonly()
                ctx = domain_service._build_circuit_context(state=state)
                meta_fn = getattr(meta_loader, "simulate_node_shock", None)
                if callable(meta_fn):
                    if node_type == "entity" and not any(e.get("id") == node_id for e in ctx.get("entities") or []):
                        raise KeyError(f"Entity '{node_id}' not found.")
                    if node_type == "resource" and not any(r.get("id") == node_id for r in ctx.get("resources") or []):
                        raise KeyError(f"Resource '{node_id}' not found.")
                    if node_type == "idea" and not any(c.get("id") == node_id for c in ctx.get("candidates") or []):
                        raise KeyError(f"Idea '{node_id}' not found.")
                    raw_meta = meta_fn(node_type, node_id, shock_type=shock_type, magnitude=magnitude, auto_failover=auto_failover, context=ctx)
                    res = raw_meta if isinstance(raw_meta, dict) else {"ok": True}
                else:
                    node_name = node_id
                    if node_type == "entity":
                        ent = next((e for e in (ctx.get("entities") or []) if e.get("id") == node_id), None)
                        if ent is None:
                            raise KeyError(f"Entity '{node_id}' not found.")
                        node_name = str(ent.get("name") or node_id)
                    elif node_type == "resource":
                        rs = next((r for r in (ctx.get("resources") or []) if r.get("id") == node_id), None)
                        if rs is None:
                            raise KeyError(f"Resource '{node_id}' not found.")
                        node_name = str(rs.get("name") or node_id)
                    else:
                        cand = next((c for c in (ctx.get("candidates") or []) if c.get("id") == node_id), None)
                        if cand is None:
                            raise KeyError(f"Idea '{node_id}' not found.")
                        node_name = str(cand.get("name") or node_id)
                    res = {
                        "ok": True,
                        "target": {"nodeType": node_type, "nodeId": node_id, "nodeName": node_name, "nodeKey": f"{node_type}:{node_id}"},
                        "shockType": shock_type,
                        "magnitude": magnitude,
                        "autoFailover": auto_failover,
                        "blastRadiusScore": 0,
                        "affectedIdeaIds": [],
                        "affectedNodeKeys": [f"{node_type}:{node_id}"],
                        "monthlyRevenueAtRiskUsd": 0,
                        "unmitigatedMonthlyRevenueAtRiskUsd": 0,
                        "mitigatedMonthlyRevenueAtRiskUsd": 0,
                        "monthlyMarginDeltaUsd": 0,
                        "affectedIdeas": [],
                        "affectedSlots": [],
                        "failoverPlan": [],
                    }

        research_queue.log_consultation(
            args.get("job_id"),
            "aibo_simulate_node_shock",
            summary=f"Simulated {shock_type} on {node_type}:{node_id} -> blast={res.get('blastRadiusScore')}, affected={len(res.get('affectedIdeaIds') or [])}",
            details={"nodeType": node_type, "nodeId": node_id, "shockType": shock_type, "blastRadiusScore": res.get("blastRadiusScore")},
            actor=self.default_actor,
        )
        return res

    def aibo_plan_portfolio_sequence(self, args: dict[str, Any]) -> dict[str, Any]:
        raw_h = args.get("horizon_months", 12)
        if isinstance(raw_h, bool):
            raise ValueError("horizon_months must be an integer.")
        horizon_months = max(1, min(36, int(raw_h)))
        raw_mc = args.get("max_concurrent_ideas", 2)
        if isinstance(raw_mc, bool):
            raise ValueError("max_concurrent_ideas must be an integer.")
        max_concurrent = max(1, min(10, int(raw_mc)))
        reinvest_surplus = bool(args.get("reinvest_surplus", True))

        options: dict[str, Any] = {
            "horizonMonths": horizon_months,
            "maxConcurrentIdeas": max_concurrent,
            "reinvestSurplus": reinvest_surplus,
        }
        if args.get("include_idea_ids") is not None:
            raw_inc = args.get("include_idea_ids")
            if not isinstance(raw_inc, list):
                raise ValueError("include_idea_ids must be an array of strings.")
            options["includeIdeaIds"] = [str(x).strip() for x in raw_inc if str(x).strip()]

        http_res = self._http_json("POST", "/api/portfolio/sequence-plan", body=options)
        if isinstance(http_res, dict) and http_res.get("ok"):
            res: dict[str, Any] = http_res
        else:
            plan_fn = getattr(domain_service, "plan_portfolio_sequence", None)
            if callable(plan_fn):
                raw_res = plan_fn(options=options)
                res = raw_res if isinstance(raw_res, dict) else {"ok": True}
            else:
                state = db.read_state_readonly()
                ctx = domain_service._build_circuit_context(state=state)
                meta_fn = getattr(meta_loader, "compute_portfolio_sequence_plan", None)
                if callable(meta_fn):
                    raw_meta = meta_fn(ctx, options=options, meta=ctx["meta"])
                    res = raw_meta if isinstance(raw_meta, dict) else {"ok": True}
                else:
                    sg = ctx.get("selfGraph") or {}
                    res = {
                        "ok": True,
                        "horizonMonths": horizon_months,
                        "maxConcurrentIdeas": max_concurrent,
                        "reinvestSurplus": reinvest_surplus,
                        "constraints": {
                            "capitalCeilingUsd": float(sg.get("capitalCeiling", 25000)),
                            "weeklyHoursAvailable": float(sg.get("weeklyHoursAvailable", 20)),
                        },
                        "selectedSequence": [],
                        "excludedIdeas": [],
                        "monthByMonthTimeline": [],
                        "totalHorizonNetProfitUsd": 0,
                        "peakCapitalDrawUsd": 0,
                        "peakWeeklyHours": 0,
                        "sharedCapexAvoidedUsd": 0,
                    }

        research_queue.log_consultation(
            args.get("job_id"),
            "aibo_plan_portfolio_sequence",
            summary=f"Planned {horizon_months}mo portfolio sequence -> {len(res.get('selectedSequence') or [])} selected, profit=${res.get('totalHorizonNetProfitUsd')}",
            details={"horizonMonths": horizon_months, "maxConcurrentIdeas": max_concurrent, "selectedCount": len(res.get("selectedSequence") or [])},
            actor=self.default_actor,
        )
        return res

    def aibo_log_circuit_actuals_and_variance(self, args: dict[str, Any]) -> dict[str, Any]:
        assignment_id = str(args.get("assignment_id") or "").strip()
        idea_id = str(args.get("idea_id") or "").strip()
        if not assignment_id and not idea_id:
            raise ValueError("Provide either 'assignment_id' or 'idea_id'.")

        raw_cost = args.get("actual_unit_cost")
        raw_lead = args.get("actual_lead_days")
        raw_note = args.get("actual_source_note")

        actual_cost: float | None = (
            self._validate_non_negative_num(raw_cost, "actual_unit_cost")
            if raw_cost is not None
            else None
        )
        actual_lead: float | None = (
            self._validate_non_negative_num(raw_lead, "actual_lead_days")
            if raw_lead is not None
            else None
        )
        note_str: str | None = str(raw_note).strip() if raw_note is not None else None
        has_note = note_str is not None and note_str != ""
        has_actuals = (actual_cost is not None) or (actual_lead is not None) or has_note

        if has_actuals:
            if not assignment_id:
                raise ValueError("assignment_id is required when logging actuals.")
            actor = db.normalize_actor(args.get("actor") or self.default_actor, default=self.default_actor)
            payload: dict[str, Any] = {}
            if actual_cost is not None:
                payload["actualUnitCost"] = actual_cost
            if actual_lead is not None:
                payload["actualLeadDays"] = actual_lead
            if has_note and note_str is not None:
                payload["actualSourceNote"] = note_str

            http_res = self._http_json(
                "POST",
                f"/api/stage-assignments/{urllib.parse.quote(assignment_id, safe='')}/actuals",
                body=payload,
                actor=actor,
            )
            if isinstance(http_res, dict) and http_res.get("ok"):
                res: dict[str, Any] = http_res
            else:
                rec_fn = getattr(domain_service, "record_stage_actuals", None)
                if callable(rec_fn):
                    raw_res = rec_fn(assignment_id, payload, actor=actor)
                    res = raw_res if isinstance(raw_res, dict) else {"ok": True}
                else:
                    sas = db.list_stage_assignments()
                    sa = next((s for s in sas if s.get("id") == assignment_id), None)
                    if sa is None:
                        raise KeyError(f"Stage assignment '{assignment_id}' not found.")
                    updated_sa = dict(sa)
                    if actual_cost is not None:
                        updated_sa["actualUnitCost"] = actual_cost
                    if actual_lead is not None:
                        updated_sa["actualLeadDays"] = actual_lead
                    if has_note and note_str is not None:
                        updated_sa["actualSourceNote"] = note_str
                    res = {
                        "ok": True,
                        "assignment": updated_sa,
                        "variance": {
                            "ok": True,
                            "ideaId": str(sa.get("ideaId") or idea_id),
                            "calibrationPct": 100.0 if actual_cost is not None else 0.0,
                            "hops": [],
                        },
                    }

            target_iid = str(((res.get("assignment") or {}).get("ideaId")) or ((res.get("variance") or {}).get("ideaId")) or idea_id)
            research_queue.log_consultation(
                args.get("job_id"),
                "aibo_log_circuit_actuals_and_variance",
                summary=f"Logged actuals on {assignment_id} (idea={target_iid})",
                details={"assignmentId": assignment_id, "ideaId": target_iid, "mutated": True},
                actor=actor,
            )
            return res

        # Read-only variance mode
        target_idea_id = idea_id
        if assignment_id:
            sas = db.list_stage_assignments()
            sa = next((s for s in sas if s.get("id") == assignment_id), None)
            if sa is None:
                raise KeyError(f"Stage assignment '{assignment_id}' not found.")
            target_idea_id = str(sa.get("ideaId") or target_idea_id)

        http_var = self._http_json("GET", f"/api/ideas/{urllib.parse.quote(target_idea_id, safe='')}/variance")
        if isinstance(http_var, dict) and http_var.get("ok"):
            var_res: dict[str, Any] = http_var
        else:
            var_fn = getattr(domain_service, "compute_circuit_variance", None)
            if callable(var_fn):
                raw_var = var_fn(target_idea_id)
                var_res = raw_var if isinstance(raw_var, dict) else {"ok": True, "ideaId": target_idea_id}
            else:
                state = db.read_state_readonly()
                if not any(c.get("id") == target_idea_id for c in (state.get("candidates") or [])):
                    raise KeyError(f"Idea '{target_idea_id}' not found.")
                var_res = {
                    "ok": True,
                    "ideaId": target_idea_id,
                    "calibrationPct": 0.0,
                    "totalModeledCostUsd": 0.0,
                    "totalActualOrEstCostUsd": 0.0,
                    "netCostDriftPct": 0.0,
                    "netLeadTimeDriftDays": 0.0,
                    "hops": [],
                }

        research_queue.log_consultation(
            args.get("job_id"),
            "aibo_log_circuit_actuals_and_variance",
            summary=f"Read circuit variance for '{target_idea_id}' (calibration={var_res.get('calibrationPct')}%)",
            details={"assignmentId": assignment_id or None, "ideaId": target_idea_id, "mutated": False},
            actor=self.default_actor,
        )
        return var_res

    def dispatch_tool(self, name: str, arguments: dict[str, Any]) -> dict[str, Any]:
        handlers = {
            "aibo_list_research_queue": self.aibo_list_research_queue,
            "aibo_claim_next_research_job": self.aibo_claim_next_research_job,
            "aibo_heartbeat_research_job": self.aibo_heartbeat_research_job,
            "aibo_enqueue_research_job": self.aibo_enqueue_research_job,
            "aibo_submit_research_result": self.aibo_submit_research_result,
            "aibo_fail_research_job": self.aibo_fail_research_job,
            "aibo_get_self_graph": self.aibo_get_self_graph,
            "aibo_search_workspace": self.aibo_search_workspace,
            "aibo_get_opportunity_context": self.aibo_get_opportunity_context,
            "aibo_get_thoughts": self.aibo_get_thoughts,
            "aibo_get_patterns_and_graveyard": self.aibo_get_patterns_and_graveyard,
            "aibo_preview_research_findings": self.aibo_preview_research_findings,
            "aibo_upsert_evidence_or_bet": self.aibo_upsert_evidence_or_bet,
            "aibo_ingest_research": self.aibo_ingest_research,
            "aibo_query_resources_and_entities": self.aibo_query_resources_and_entities,
            "aibo_upsert_resource_or_entity": self.aibo_upsert_resource_or_entity,
            "aibo_swap_or_reuse_resource": self.aibo_swap_or_reuse_resource,
            "aibo_get_idea_circuit": self.aibo_get_idea_circuit,
            "aibo_wire_circuit_flow": self.aibo_wire_circuit_flow,
            "aibo_derive_idea_from_resources": self.aibo_derive_idea_from_resources,
            "vos_get_capabilities": self.vos_get_capabilities,
            "vos_query_ideas": self.vos_query_ideas,
            "vos_get_idea_dossier": self.vos_get_idea_dossier,
            "vos_log_belief_update": self.vos_log_belief_update,
            "vos_log_buyer_signal": self.vos_log_buyer_signal,
            "vos_get_agent_runs": self.vos_get_agent_runs,
            "aibo_synthesize_reverse_circuits": self.aibo_synthesize_reverse_circuits,
            "aibo_simulate_cash_cycle": self.aibo_simulate_cash_cycle,
            "aibo_get_portfolio_leverage_and_salvage": self.aibo_get_portfolio_leverage_and_salvage,
            "aibo_simulate_node_shock": self.aibo_simulate_node_shock,
            "aibo_plan_portfolio_sequence": self.aibo_plan_portfolio_sequence,
            "aibo_log_circuit_actuals_and_variance": self.aibo_log_circuit_actuals_and_variance,
        }
        fn = handlers.get(name)
        if fn is None:
            raise KeyError(f"Unknown MCP tool: {name}")
        return fn(arguments if isinstance(arguments, dict) else {})


AiboMCPBridge = VentureOSBridge


def handle_rpc_message(msg: dict[str, Any], bridge: VentureOSBridge) -> dict[str, Any] | None:
    method = str(msg.get("method") or "")
    req_id = msg.get("id")
    raw_params = msg.get("params")
    params: dict[str, Any] = raw_params if isinstance(raw_params, dict) else {}

    if req_id is None and method.startswith("notifications/"):
        return None

    if method == "initialize":
        req_ver = str(params.get("protocolVersion") or "").strip()
        chosen_ver = req_ver if req_ver in SUPPORTED_PROTOCOL_VERSIONS else PROTOCOL_VERSION
        return {
            "jsonrpc": "2.0",
            "id": req_id,
            "result": {
                "protocolVersion": chosen_ver,
                "capabilities": {"tools": {"listChanged": False}},
                "serverInfo": {"name": "aibo-mcp", "version": SERVER_VERSION},
            },
        }

    if method == "server/discover":
        return {
            "jsonrpc": "2.0",
            "id": req_id,
            "result": {
                "protocolVersion": PROTOCOL_VERSION,
                "supportedProtocolVersions": sorted(SUPPORTED_PROTOCOL_VERSIONS),
                "serverInfo": {"name": "aibo-mcp", "version": SERVER_VERSION},
                "capabilities": {"tools": {"listChanged": False}},
                "tools": TOOLS,
            },
        }

    if method == "ping":
        return {"jsonrpc": "2.0", "id": req_id, "result": {}}

    if method == "tools/list":
        return {"jsonrpc": "2.0", "id": req_id, "result": {"tools": TOOLS}}

    if method == "tools/call":
        tool_name = str(params.get("name") or "")
        raw_args = params.get("arguments")
        tool_args: dict[str, Any] = raw_args if isinstance(raw_args, dict) else {}
        try:
            result_obj = bridge.dispatch_tool(tool_name, tool_args)
            return {
                "jsonrpc": "2.0",
                "id": req_id,
                "result": {
                    "content": [{"type": "text", "text": json.dumps(result_obj, ensure_ascii=False)}],
                    "structuredContent": result_obj,
                    "isError": False,
                },
            }
        except KeyError as exc:
            return {"jsonrpc": "2.0", "id": req_id, "error": {"code": -32601, "message": str(exc)}}
        except Exception as exc:
            return {
                "jsonrpc": "2.0",
                "id": req_id,
                "result": {
                    "content": [{"type": "text", "text": json.dumps({"ok": False, "error": str(exc)})}],
                    "isError": True,
                },
            }

    return {"jsonrpc": "2.0", "id": req_id, "error": {"code": -32601, "message": f"Method not found: {method}"}}


def _read_stdio_message(stream: Any) -> tuple[dict[str, Any] | None, str]:
    while True:
        line = stream.readline()
        if not line:
            return None, "ndjson"
        text = line.decode("utf-8", errors="replace").strip() if isinstance(line, bytes) else line.strip()
        if not text:
            continue
        if text.lower().startswith("content-length:"):
            length = int(text.split(":", 1)[1].strip())
            while True:
                hdr = stream.readline()
                if not hdr or hdr.strip() == b"" or hdr.strip() == "":
                    break
            body = stream.read(length)
            if isinstance(body, bytes):
                body = body.decode("utf-8", errors="replace")
            return json.loads(body), "lsp"
        return json.loads(text), "ndjson"


def _write_stdio_message(stream: Any, payload: dict[str, Any], mode: str) -> None:
    raw = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    if mode == "lsp":
        header = f"Content-Length: {len(raw)}\r\n\r\n".encode("ascii")
        stream.write(header + raw)
    else:
        stream.write(raw + b"\n")
    stream.flush()


def run_self_test(base_url: str, actor: str) -> int:
    """Verify JSON-RPC handshake, tools/list, and all 32 tools on isolated temp DB + temp outbox."""
    db.init_db()
    bridge = VentureOSBridge(base_url=base_url, default_actor=actor, use_http=False)

    init_resp = handle_rpc_message({"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"protocolVersion": "2025-03-26"}}, bridge)
    assert init_resp and init_resp["result"]["serverInfo"]["name"] == "aibo-mcp"
    assert init_resp["result"]["serverInfo"]["version"] == SERVER_VERSION
    assert init_resp["result"]["protocolVersion"] == "2025-03-26"

    init_latest = handle_rpc_message({"jsonrpc": "2.0", "id": 11, "method": "initialize", "params": {"protocolVersion": PROTOCOL_VERSION}}, bridge)
    assert init_latest and init_latest["result"]["protocolVersion"] == PROTOCOL_VERSION

    disc_resp = handle_rpc_message({"jsonrpc": "2.0", "id": 12, "method": "server/discover"}, bridge)
    assert disc_resp and disc_resp["result"]["protocolVersion"] == PROTOCOL_VERSION
    assert len(disc_resp["result"]["tools"]) == 32

    list_resp = handle_rpc_message({"jsonrpc": "2.0", "id": 2, "method": "tools/list"}, bridge)
    assert list_resp is not None
    tool_names = [t["name"] for t in list_resp["result"]["tools"]]
    assert len(tool_names) == 32, f"Expected 32 tools, got {len(tool_names)}: {tool_names}"
    for req_t in (
        "aibo_claim_next_research_job",
        "aibo_submit_research_result",
        "aibo_search_workspace",
        "aibo_query_resources_and_entities",
        "aibo_upsert_resource_or_entity",
        "aibo_swap_or_reuse_resource",
        "aibo_get_idea_circuit",
        "aibo_wire_circuit_flow",
        "aibo_derive_idea_from_resources",
        "vos_get_capabilities",
        "vos_log_buyer_signal",
        "aibo_synthesize_reverse_circuits",
        "aibo_simulate_cash_cycle",
        "aibo_get_portfolio_leverage_and_salvage",
        "aibo_simulate_node_shock",
        "aibo_plan_portfolio_sequence",
        "aibo_log_circuit_actuals_and_variance",
    ):
        assert req_t in tool_names

    with tempfile.TemporaryDirectory() as tmpdir:
        tmp_path = Path(tmpdir)
        tmp_db = tmp_path / "aibo.db"
        shutil.copy2(db.DB_PATH, tmp_db)
        orig_db = (db.DATA_DIR, db.DB_PATH, db.SNAPSHOT_PATH, db.BACKUPS_DIR)
        orig_outbox = research_queue.OUTBOX_DIR
        try:
            db.DATA_DIR = tmp_path
            db.DB_PATH = tmp_db
            db.SNAPSHOT_PATH = tmp_path / "aibo_snapshot.json"
            db.BACKUPS_DIR = tmp_path / "backups"
            research_queue.OUTBOX_DIR = tmp_path / "outbox"
            db.reset_to_seed()
            domain_service.seed_sample_dataset(actor="founder")
            db.save_autopilot_config({"enabled": True, "autoChainRecommendedGaps": True, "maxChainDepth": 2})

            iso = VentureOSBridge(base_url=base_url, default_actor="antigravity", use_http=False)

            def _call(name: str, args: dict[str, Any]) -> dict[str, Any]:
                resp = handle_rpc_message(
                    {"jsonrpc": "2.0", "id": 10, "method": "tools/call", "params": {"name": name, "arguments": args}},
                    iso,
                )
                assert resp and not resp["result"].get("isError"), f"{name} failed: {resp}"
                return resp["result"]["structuredContent"]

            assert _call("vos_get_capabilities", {})["ok"] is True
            assert _call("vos_query_ideas", {"limit": 10})["returned"] >= 1
            assert _call("vos_get_idea_dossier", {"idea_id": "opp-soc2-drift"})["ok"] is True
            assert _call("vos_log_belief_update", {"raw_observation": "Self-test surprise", "linked_idea_id": "opp-soc2-drift", "actor": "antigravity"})["ok"] is True
            assert _call("vos_log_buyer_signal", {"name": "Example QA Co", "idea_id": "opp-soc2-drift", "status": "Pain Confirmed", "past_behavior": True, "spend_confirmed": True, "actor": "antigravity"})["momTestVerified"] is True
            assert _call("vos_get_agent_runs", {"limit": 10})["count"] >= 2

            # Queue + Consultation + Schema-error recovery + Commit + Chaining
            enq = _call("aibo_enqueue_research_job", {"job_type": "research_gap", "opportunity_id": "opp-soc2-drift", "target_runner": "antigravity"})
            assert enq["ok"] and not enq["deduplicated"]
            jid = enq["job"]["id"]
            assert _call("aibo_list_research_queue", {"status": "queued"})["count"] >= 1

            clm = _call("aibo_claim_next_research_job", {"worker_id": "self-test-worker", "runner_type": "antigravity_sidecar", "actor": "antigravity"})
            assert clm["claimed"] is True and clm["jobId"] == jid
            tok = clm["leaseToken"]

            assert _call("aibo_heartbeat_research_job", {"job_id": jid, "lease_token": tok, "progress_message": "Self-test consulting Aibo"})["ok"] is True
            assert _call("aibo_get_self_graph", {"job_id": jid})["ok"] is True
            assert _call("aibo_search_workspace", {"query": "SOC2", "job_id": jid})["ok"] is True
            assert _call("aibo_get_opportunity_context", {"opportunity_id": "opp-soc2-drift", "job_id": jid})["ok"] is True
            assert _call("aibo_get_thoughts", {"job_id": jid})["ok"] is True
            assert _call("aibo_get_patterns_and_graveyard", {"include_6d_gaps": True, "job_id": jid})["ok"] is True

            # Invalid submit returns retryableInTurn=True without failing job
            bad_sub = _call("aibo_submit_research_result", {"job_id": jid, "lease_token": tok, "payload": {"schema_version": "1.2", "verdict": "bogus"}})
            assert bad_sub["ok"] is False and bad_sub["retryableInTurn"] is True

            valid_payload = {
                "schema_version": "1.2",
                "job_id": jid,
                "target_opportunity_id": "opp-soc2-drift",
                "belief_id": "ev-soc2-assumed-price",
                "verdict": "refuted",
                "confidence_delta": -25,
                "evidence_quotes": ["Incumbents bundle drift checks at $250/mo."],
                "source_urls": ["https://example.org/soc2-pricing-study"],
                "recommended_next_gap": "Audit whether SOC2 teams pay for standalone evidence exports.",
            }
            assert _call("aibo_preview_research_findings", {"payload": valid_payload, "job_id": jid})["ok"] is True
            sub = _call("aibo_submit_research_result", {"job_id": jid, "lease_token": tok, "payload": valid_payload, "summary_markdown": "Verified pricing ceiling."})
            assert sub["ok"] is True and sub["chainedJob"] is not None

            # Direct write & fail tool check
            assert _call("aibo_upsert_evidence_or_bet", {"entity_type": "note", "data": {"ideaId": "opp-soc2-drift", "body": "Self-test MCP note", "category": "DECISION"}})["ok"] is True
            assert _call("aibo_ingest_research", {"payload": valid_payload, "dry_run": True})["ok"] is True

            # Resources, Swap Pool & Reuse MCP tools check
            ent_a = _call("aibo_upsert_resource_or_entity", {"record_type": "entity", "data": {"name": "Alpha Precision CNC", "role": "Vendor", "capabilities": [{"direction": "provides", "category": "manufacturing", "name": "5-axis CNC Machining"}]}})["entity"]
            ent_b = _call("aibo_upsert_resource_or_entity", {"record_type": "entity", "data": {"name": "Beta Precision CNC", "role": "Vendor"}})["entity"]
            pool = _call("aibo_upsert_resource_or_entity", {"record_type": "equivalence_class", "data": {"name": "CNC Machining Pool", "domainKind": "provider", "members": [{"memberType": "entity", "memberId": ent_a["id"], "priorityRank": 1}, {"memberType": "entity", "memberId": ent_b["id"], "priorityRank": 2}]}})["equivalenceClass"]
            reused = _call("aibo_swap_or_reuse_resource", {"action": "reuse", "unit_type": "entity", "unit_id": ent_a["id"], "target_idea_id": "opp-soc2-drift", "stage": "prototype", "equivalence_class_id": pool["id"]})
            assert reused["ok"] is True
            swapped = _call("aibo_swap_or_reuse_resource", {"action": "swap", "assignment_id": reused["assignment"]["id"], "new_assignee_id": ent_b["id"], "cascade_scope": "single"})
            assert swapped["ok"] is True and swapped["swappedCount"] == 1
            rg_mcp = _call("aibo_query_resources_and_entities", {"include_clusters": True, "job_id": jid})
            assert rg_mcp["ok"] is True and len(rg_mcp["units"]) >= 2

            # Phase 2 Circuit MCP tools check (24-26)
            circ = _call("aibo_get_idea_circuit", {"opportunity_id": "opp-soc2-drift", "job_id": jid})
            assert circ["ok"] is True and circ["evaluation"]["ideaId"] == "opp-soc2-drift"
            wired = _call("aibo_wire_circuit_flow", {
                "idea_id": "opp-soc2-drift",
                "from_node_type": "entity",
                "from_node_id": ent_b["id"],
                "to_node_type": "idea",
                "to_node_id": "opp-soc2-drift",
                "flow_type": "agency",
                "stage": "build",
                "unit_value_usd": 45,
                "latency_days": 5,
                "job_id": jid,
            })
            assert wired["ok"] is True and wired["circuitFlow"]["flowType"] == "agency"
            derived = _call("aibo_derive_idea_from_resources", {
                "node_keys": [f"entity:{ent_b['id']}", "idea:opp-soc2-drift"],
                "title": "MCP Derived Composable Circuit",
                "job_id": jid,
            })
            assert derived["ok"] is True and derived["idea"]["id"]
            assert len(derived["circuitFlows"]) >= 2

            # Phase 3 MCP tools check (27-29)
            synth = _call("aibo_synthesize_reverse_circuits", {"limit": 5, "min_score": 0, "job_id": jid})
            assert synth["ok"] is True and isinstance(synth.get("blueprints"), list)
            ccc_sim = _call("aibo_simulate_cash_cycle", {
                "opportunity_id": "opp-soc2-drift",
                "overrides": {"buyerDepositPct": 50, "creditLineUsd": 5000},
                "job_id": jid,
            })
            assert ccc_sim["ok"] is True
            raw_ccc_p = ccc_sim.get("simulation")
            ccc_payload: dict[str, Any] = raw_ccc_p if isinstance(raw_ccc_p, dict) else ccc_sim
            assert "cashConversionCycleDays" in ccc_payload and len(ccc_payload.get("dailyCashCurve") or []) == 91
            lev_sal = _call("aibo_get_portfolio_leverage_and_salvage", {
                "opportunity_id": "opp-soc2-drift",
                "job_id": jid,
            })
            assert lev_sal["ok"] is True and "portfolioLeverage" in lev_sal and "salvageManifest" in lev_sal

            # Phase 4 MCP tools check (30-32)
            shock_sim = _call("aibo_simulate_node_shock", {
                "node_type": "entity",
                "node_id": ent_b["id"],
                "shock_type": "offline",
                "auto_failover": True,
                "job_id": jid,
            })
            assert shock_sim["ok"] is True and "blastRadiusScore" in shock_sim
            seq_plan = _call("aibo_plan_portfolio_sequence", {
                "horizon_months": 12,
                "max_concurrent_ideas": 2,
                "reinvest_surplus": True,
                "job_id": jid,
            })
            assert seq_plan["ok"] is True and isinstance(seq_plan.get("selectedSequence"), list)
            act_log = _call("aibo_log_circuit_actuals_and_variance", {
                "assignment_id": reused["assignment"]["id"],
                "actual_unit_cost": 420,
                "actual_lead_days": 8,
                "actual_source_note": "Self-test vendor quote",
                "job_id": jid,
            })
            assert act_log["ok"] is True and "variance" in act_log
            var_ro_sa = _call("aibo_log_circuit_actuals_and_variance", {
                "assignment_id": reused["assignment"]["id"],
                "job_id": jid,
            })
            assert var_ro_sa["ok"] is True and "calibrationPct" in var_ro_sa
            var_ro_idea = _call("aibo_log_circuit_actuals_and_variance", {
                "idea_id": "opp-soc2-drift",
                "job_id": jid,
            })
            assert var_ro_idea["ok"] is True and var_ro_idea.get("ideaId") == "opp-soc2-drift"
            err_act = handle_rpc_message(
                {"jsonrpc": "2.0", "id": 19, "method": "tools/call", "params": {"name": "aibo_log_circuit_actuals_and_variance", "arguments": {}}},
                iso,
            )
            assert err_act and err_act["result"]["isError"] is True

            enq2 = _call("aibo_enqueue_research_job", {"job_type": "custom", "custom_brief": "Check SOC2 audit pricing tiers", "target_runner": "antigravity"})
            clm2 = _call("aibo_claim_next_research_job", {"worker_id": "self-test-worker", "job_id": enq2["job"]["id"]})
            assert _call("aibo_fail_research_job", {"job_id": clm2["jobId"], "lease_token": clm2["leaseToken"], "error_message": "Self-test fail", "retryable": False})["status"] == "failed"

            # Verify consultation events were logged
            full_j = db.get_research_job(jid, include_events=True)
            assert full_j is not None
            consult_cnt = sum(1 for e in (full_j.get("events") or []) if e["eventType"] == "mcp_consult")
            assert consult_cnt >= 6, f"Expected >=6 mcp_consult events, got {consult_cnt}"
        finally:
            db.DATA_DIR, db.DB_PATH, db.SNAPSHOT_PATH, db.BACKUPS_DIR = orig_db
            research_queue.OUTBOX_DIR = orig_outbox

    summary = {
        "ok": True,
        "protocolVersion": PROTOCOL_VERSION,
        "serverVersion": SERVER_VERSION,
        "toolsCount": len(tool_names),
        "toolsVerified": tool_names,
        "isolatedToolsCheck": "passed",
    }
    print(json.dumps(summary, ensure_ascii=False, indent=2))
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Aibo Stdio JSON-RPC 2.0 MCP Server (stdlib only).")
    parser.add_argument("--base-url", default=DEFAULT_BASE_URL, help=f"HTTP server base URL (default: {DEFAULT_BASE_URL}).")
    parser.add_argument("--actor", default="antigravity", help="Default actor for agent_runs traceability (default: antigravity).")
    parser.add_argument("--self-test", action="store_true", help="Run JSON-RPC + 32-tool self-test (zero live DB mutation) and exit.")
    args = parser.parse_args(argv)

    if args.self_test:
        return run_self_test(args.base_url, args.actor)

    bridge = VentureOSBridge(base_url=args.base_url, default_actor=args.actor, use_http=True)
    in_stream = sys.stdin.buffer
    out_stream = sys.stdout.buffer

    while True:
        try:
            msg, mode = _read_stdio_message(in_stream)
        except Exception as exc:
            err_resp = {"jsonrpc": "2.0", "id": None, "error": {"code": -32700, "message": f"Parse error: {exc}"}}
            _write_stdio_message(out_stream, err_resp, "ndjson")
            continue
        if msg is None:
            break
        resp = handle_rpc_message(msg, bridge)
        if resp is not None:
            _write_stdio_message(out_stream, resp, mode)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
