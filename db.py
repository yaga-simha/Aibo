#!/usr/bin/env python3
"""
Aibo — SQLite Database Persistence Layer
Stores ideas, ecosystem entities (Suppliers, Vendors, Distributors, Buyers, Integrators),
many-to-many idea-entity relationships + integration step mapping, timestamped idea notes,
experiments, cash ledger, belief updates, agent_runs, and calibration state in SQLite (WAL mode).
"""

from __future__ import annotations

import datetime as dt
import hashlib
import json
import math
import os
import re
import sqlite3
import tempfile
import threading
import uuid
from collections import deque
from pathlib import Path
from typing import Any

import meta_loader

APP_DIR = Path(__file__).resolve().parent
DATA_DIR = Path(os.environ.get("AIBO_DATA_DIR") or (APP_DIR / "data")).resolve()
DB_PATH = DATA_DIR / "aibo.db"
SNAPSHOT_PATH = DATA_DIR / "aibo_snapshot.json"
SEED_JSON_PATH = APP_DIR / "data" / "seed_data.json"
BACKUPS_DIR = DATA_DIR / "backups"
BATCHES_DIR = APP_DIR / "research" / "batches"
MAX_BACKUPS = 30

_DB_LOCK = threading.RLock()
_LAST_BATCH_SIG: tuple[tuple[str, int, int], ...] | None = None
_INITIALIZED_DB_KEY: tuple[str, int, int] | None = None


def reset_init_cache() -> None:
    """Force the next init_db() call to re-run schema, migration, and batch checks."""
    global _INITIALIZED_DB_KEY, _LAST_BATCH_SIG
    with _DB_LOCK:
        _INITIALIZED_DB_KEY = None
        _LAST_BATCH_SIG = None


def _current_db_identity() -> tuple[str, int, int] | None:
    try:
        st = DB_PATH.stat()
        return (str(DB_PATH.resolve()), int(st.st_dev), int(st.st_ino))
    except OSError:
        return None

PERSISTED_META_KEYS = (
    "schemaVersion",
    "createdAt",
    "activeLockCandidateId",
    "_lastSavedAt",
    "profile",
    "focusLog",
    "coherenceAudit",
    "weeklyRetros",
)
STATIC_COHERENCE_KEYS = ("safeguards", "circuitBreakerQuestions", "outreachScripts")

SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS meta_kv (
    key TEXT PRIMARY KEY,
    value_json TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ideas (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    track TEXT DEFAULT 'SaaS & Workflow',
    review_status TEXT DEFAULT 'inbox',
    parametric_cell TEXT DEFAULT 'MANUAL',
    time_to_cash TEXT DEFAULT '30-60 days',
    what_it_is TEXT DEFAULT '',
    buyer TEXT DEFAULT '',
    competitors TEXT DEFAULT '',
    demand_supply TEXT DEFAULT '',
    blackbox TEXT DEFAULT '',
    moat TEXT DEFAULT '',
    sra TEXT DEFAULT '',
    risk_catch TEXT DEFAULT '',
    desk_price_verified INTEGER DEFAULT 0,
    data_provenance TEXT DEFAULT 'ai_ballpark',
    sources_json TEXT DEFAULT '[]',
    knockouts_json TEXT DEFAULT '{}',
    flags_json TEXT DEFAULT '{}',
    scores_json TEXT DEFAULT '{}',
    econ_json TEXT DEFAULT '{}',
    dossier_json TEXT DEFAULT '{}',
    idea_kind TEXT DEFAULT 'product',
    limit_status TEXT DEFAULT 'IN_LIMITS',
    limit_reasons_json TEXT DEFAULT '[]',
    tags_json TEXT DEFAULT '[]',
    semantic_cluster TEXT DEFAULT '',
    opp_status TEXT DEFAULT 'exploring',
    kill_criteria_json TEXT DEFAULT '[]',
    kill_reason TEXT DEFAULT '',
    required_weekly_hours REAL DEFAULT 15,
    payback_days INTEGER DEFAULT 45,
    leverage_tags_json TEXT DEFAULT '[]',
    derived_scores_json TEXT DEFAULT '{}',
    output_capability TEXT NOT NULL DEFAULT '',
    output_domain TEXT NOT NULL DEFAULT '',
    output_unit_cost REAL DEFAULT NULL,
    sort_order INTEGER DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS self_graph (
    id TEXT PRIMARY KEY DEFAULT 'default',
    capital_ceiling REAL NOT NULL DEFAULT 25000,
    runway_months REAL NOT NULL DEFAULT 12,
    weekly_hours_available REAL NOT NULL DEFAULT 20,
    payback_horizon_days INTEGER NOT NULL DEFAULT 60,
    risk_tolerance TEXT NOT NULL DEFAULT 'balanced',
    verifiable_skills_json TEXT NOT NULL DEFAULT '[]',
    owned_assets_json TEXT NOT NULL DEFAULT '[]',
    social_agency_json TEXT NOT NULL DEFAULT '[]',
    interests_json TEXT NOT NULL DEFAULT '[]',
    anti_goals_json TEXT NOT NULL DEFAULT '[]',
    ground_realities_note TEXT NOT NULL DEFAULT '',
    currency_code TEXT NOT NULL DEFAULT 'USD',
    fx_rate_to_usd REAL NOT NULL DEFAULT 1.0,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS thoughts (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    body TEXT NOT NULL DEFAULT '',
    kind TEXT NOT NULL DEFAULT 'spark',
    tags_json TEXT NOT NULL DEFAULT '[]',
    energy_score INTEGER NOT NULL DEFAULT 3,
    status TEXT NOT NULL DEFAULT 'raw',
    linked_idea_ids_json TEXT NOT NULL DEFAULT '[]',
    linked_resource_keys_json TEXT NOT NULL DEFAULT '[]',
    promoted_idea_id TEXT NOT NULL DEFAULT '',
    source_url TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_thoughts_status ON thoughts(status, updated_at DESC);

CREATE TABLE IF NOT EXISTS idea_links (
    id TEXT PRIMARY KEY,
    source_type TEXT NOT NULL DEFAULT 'idea',
    source_id TEXT NOT NULL,
    target_type TEXT NOT NULL DEFAULT 'idea',
    target_id TEXT NOT NULL,
    relation TEXT NOT NULL DEFAULT 'synergy',
    note TEXT NOT NULL DEFAULT '',
    strength INTEGER NOT NULL DEFAULT 3,
    origin TEXT NOT NULL DEFAULT 'manual',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE(source_type, source_id, target_type, target_id, relation)
);

CREATE INDEX IF NOT EXISTS idx_idea_links_src ON idea_links(source_type, source_id);
CREATE INDEX IF NOT EXISTS idx_idea_links_tgt ON idea_links(target_type, target_id);

CREATE TABLE IF NOT EXISTS evidence_ledger (
    id TEXT PRIMARY KEY,
    opportunity_id TEXT NOT NULL,
    claim TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'demand',
    confidence TEXT NOT NULL DEFAULT 'Unknown',
    risk_weight INTEGER NOT NULL DEFAULT 3,
    evidence_mode TEXT NOT NULL DEFAULT 'desk',
    kill_criterion_index INTEGER NOT NULL DEFAULT -1,
    source_url TEXT NOT NULL DEFAULT '',
    contradicts_id TEXT DEFAULT NULL,
    stance TEXT NOT NULL DEFAULT 'neutral',
    commitment_tier TEXT NOT NULL DEFAULT '',
    bayesian_prior_pct INTEGER DEFAULT NULL,
    bayesian_posterior_pct INTEGER DEFAULT NULL,
    actor TEXT NOT NULL DEFAULT 'founder',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_evidence_opp ON evidence_ledger(opportunity_id);
CREATE INDEX IF NOT EXISTS idx_evidence_conf ON evidence_ledger(confidence, risk_weight DESC);

CREATE TABLE IF NOT EXISTS evidence_opportunity_links (
    evidence_id TEXT NOT NULL REFERENCES evidence_ledger(id) ON DELETE CASCADE,
    opportunity_id TEXT NOT NULL REFERENCES ideas(id) ON DELETE CASCADE,
    PRIMARY KEY (evidence_id, opportunity_id)
);

CREATE TABLE IF NOT EXISTS validation_bets (
    id TEXT PRIMARY KEY,
    opportunity_id TEXT NOT NULL,
    evidence_id TEXT NOT NULL DEFAULT '',
    title TEXT NOT NULL DEFAULT '',
    hypothesis TEXT NOT NULL,
    success_metric TEXT NOT NULL,
    deadline TEXT NOT NULL DEFAULT '',
    time_box_hours REAL NOT NULL DEFAULT 4,
    budget_usd REAL NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'planned',
    outcome TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_bets_opp ON validation_bets(opportunity_id);
CREATE INDEX IF NOT EXISTS idx_bets_ev ON validation_bets(evidence_id);

CREATE TABLE IF NOT EXISTS entities (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    role TEXT NOT NULL,
    location TEXT DEFAULT 'Remote / Global',
    corridor TEXT DEFAULT '',
    product_or_req TEXT DEFAULT '',
    moq_qty TEXT DEFAULT '1-5 pcs',
    price_band TEXT DEFAULT 'TBD',
    min_unit_price REAL DEFAULT 0,
    lead_time_days REAL DEFAULT 7,
    contact_info TEXT DEFAULT '',
    url TEXT DEFAULT '',
    channel TEXT DEFAULT '',
    status TEXT DEFAULT 'Active',
    pain_quote TEXT DEFAULT '',
    budget_signal REAL DEFAULT 0,
    mom_test_json TEXT DEFAULT '{"pastBehavior":false,"spendConfirmed":false,"concreteCommitment":false}',
    scores_json TEXT DEFAULT '{"priceValue":3,"reliability":3,"responsiveness":3,"moqFlex":3,"proximitySafety":3}',
    entity_kind TEXT NOT NULL DEFAULT 'organization',
    tags_json TEXT NOT NULL DEFAULT '[]',
    metadata_json TEXT NOT NULL DEFAULT '{}',
    notes TEXT DEFAULT '',
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS idea_entities (
    idea_id TEXT NOT NULL REFERENCES ideas(id) ON DELETE CASCADE,
    entity_id TEXT NOT NULL REFERENCES entities(id) ON DELETE CASCADE,
    relation TEXT NOT NULL,
    sequence_step INTEGER DEFAULT 1,
    role_note TEXT DEFAULT '',
    PRIMARY KEY (idea_id, entity_id, relation)
);

CREATE TABLE IF NOT EXISTS idea_notes (
    id TEXT PRIMARY KEY,
    idea_id TEXT NOT NULL REFERENCES ideas(id) ON DELETE CASCADE,
    category TEXT DEFAULT 'FIELD_NOTE',
    body TEXT NOT NULL,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS experiments (
    id TEXT PRIMARY KEY,
    candidate_id TEXT DEFAULT '',
    status TEXT DEFAULT 'Queued',
    title TEXT NOT NULL,
    sra TEXT DEFAULT '',
    test_plan TEXT DEFAULT '',
    time_cap_hrs REAL DEFAULT 4,
    cash_cap REAL DEFAULT 0,
    deadline TEXT DEFAULT '',
    pass_criteria TEXT DEFAULT '',
    kill_criteria TEXT DEFAULT '',
    outcome_notes TEXT DEFAULT '',
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ledger (
    id TEXT PRIMARY KEY,
    date TEXT NOT NULL,
    gate TEXT NOT NULL,
    item TEXT NOT NULL,
    inflow REAL DEFAULT 0,
    outflow REAL DEFAULT 0,
    liquidation_pct REAL DEFAULT 0,
    notes TEXT DEFAULT ''
);

CREATE TABLE IF NOT EXISTS resources (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    normalized_key TEXT NOT NULL UNIQUE,
    category TEXT NOT NULL DEFAULT 'component',
    resource_domain TEXT NOT NULL DEFAULT 'physical',
    equivalence_class_id TEXT NOT NULL DEFAULT '',
    is_standalone INTEGER NOT NULL DEFAULT 0,
    tags_json TEXT NOT NULL DEFAULT '[]',
    metadata_json TEXT NOT NULL DEFAULT '{}',
    spec TEXT DEFAULT '',
    unit TEXT DEFAULT 'pcs',
    unit_cost REAL NOT NULL DEFAULT 0,
    source_url TEXT DEFAULT '',
    supplier_hint TEXT DEFAULT '',
    salvageable INTEGER NOT NULL DEFAULT 1,
    notes TEXT DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS idea_resources (
    idea_id TEXT NOT NULL REFERENCES ideas(id) ON DELETE CASCADE,
    resource_id TEXT NOT NULL REFERENCES resources(id) ON DELETE CASCADE,
    expense_group TEXT NOT NULL,
    resource_type TEXT NOT NULL DEFAULT 'component',
    stage TEXT NOT NULL DEFAULT 'build',
    equivalence_class_id TEXT NOT NULL DEFAULT '',
    provider_entity_id TEXT NOT NULL DEFAULT '',
    item_name TEXT NOT NULL DEFAULT '',
    spec TEXT DEFAULT '',
    qty REAL NOT NULL DEFAULT 1,
    unit TEXT DEFAULT 'pcs',
    unit_cost REAL NOT NULL DEFAULT 0,
    line_total REAL NOT NULL DEFAULT 0,
    is_ots INTEGER NOT NULL DEFAULT 1,
    salvage_pct REAL NOT NULL DEFAULT 50,
    source_url TEXT DEFAULT '',
    notes TEXT DEFAULT '',
    sort_order INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (idea_id, expense_group, sort_order)
);

CREATE TABLE IF NOT EXISTS equivalence_classes (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    normalized_key TEXT NOT NULL UNIQUE,
    domain_kind TEXT NOT NULL DEFAULT 'provider',
    description TEXT NOT NULL DEFAULT '',
    substitution_criteria TEXT NOT NULL DEFAULT '',
    switching_cost TEXT NOT NULL DEFAULT 'medium',
    tags_json TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS equivalence_members (
    class_id TEXT NOT NULL REFERENCES equivalence_classes(id) ON DELETE CASCADE,
    member_type TEXT NOT NULL DEFAULT 'entity',
    member_id TEXT NOT NULL,
    rank_order INTEGER NOT NULL DEFAULT 0,
    fit_note TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    PRIMARY KEY (class_id, member_type, member_id)
);

CREATE INDEX IF NOT EXISTS idx_eq_members_member ON equivalence_members(member_type, member_id);

CREATE TABLE IF NOT EXISTS entity_capabilities (
    id TEXT PRIMARY KEY,
    entity_id TEXT NOT NULL REFERENCES entities(id) ON DELETE CASCADE,
    direction TEXT NOT NULL DEFAULT 'provides',
    name TEXT NOT NULL,
    normalized_key TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'service_capability',
    resource_domain TEXT NOT NULL DEFAULT 'operational',
    resource_id TEXT NOT NULL DEFAULT '',
    equivalence_class_id TEXT NOT NULL DEFAULT '',
    specs TEXT NOT NULL DEFAULT '',
    moq TEXT NOT NULL DEFAULT '',
    price_band TEXT NOT NULL DEFAULT '',
    lead_time_days REAL DEFAULT NULL,
    urgency TEXT NOT NULL DEFAULT 'medium',
    budget_signal REAL NOT NULL DEFAULT 0,
    pain_quote TEXT NOT NULL DEFAULT '',
    current_workaround TEXT NOT NULL DEFAULT '',
    verified INTEGER NOT NULL DEFAULT 0,
    source_url TEXT NOT NULL DEFAULT '',
    tags_json TEXT NOT NULL DEFAULT '[]',
    notes TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_entity_caps_ent ON entity_capabilities(entity_id, direction);
CREATE INDEX IF NOT EXISTS idx_entity_caps_key ON entity_capabilities(normalized_key, direction);
CREATE INDEX IF NOT EXISTS idx_entity_caps_eq ON entity_capabilities(equivalence_class_id);

CREATE TABLE IF NOT EXISTS idea_stage_assignments (
    id TEXT PRIMARY KEY,
    idea_id TEXT NOT NULL REFERENCES ideas(id) ON DELETE CASCADE,
    stage TEXT NOT NULL DEFAULT 'build',
    sequence_step INTEGER NOT NULL DEFAULT 1,
    assignee_type TEXT NOT NULL DEFAULT 'entity',
    assignee_id TEXT NOT NULL,
    role_in_stage TEXT NOT NULL DEFAULT '',
    capability_id TEXT NOT NULL DEFAULT '',
    equivalence_class_id TEXT NOT NULL DEFAULT '',
    is_swappable INTEGER NOT NULL DEFAULT 1,
    is_primary INTEGER NOT NULL DEFAULT 1,
    quantity_or_scope TEXT NOT NULL DEFAULT '',
    cost_estimate REAL NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'planned',
    payment_terms_days INTEGER DEFAULT 0,
    upfront_deposit_pct REAL DEFAULT 0,
    billing_cadence TEXT DEFAULT 'one_time',
    pre_salvage_status TEXT DEFAULT '',
    actual_unit_cost REAL DEFAULT NULL,
    actual_lead_days REAL DEFAULT NULL,
    actual_source_note TEXT NOT NULL DEFAULT '',
    actual_verified_at TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_stage_assign_idea ON idea_stage_assignments(idea_id, stage, sequence_step);
CREATE INDEX IF NOT EXISTS idx_stage_assign_assignee ON idea_stage_assignments(assignee_type, assignee_id);
CREATE INDEX IF NOT EXISTS idx_stage_assign_eq ON idea_stage_assignments(equivalence_class_id);

CREATE TABLE IF NOT EXISTS circuit_flows (
    id TEXT PRIMARY KEY,
    idea_id TEXT NOT NULL REFERENCES ideas(id) ON DELETE CASCADE,
    from_node_type TEXT NOT NULL,
    from_node_id TEXT NOT NULL,
    to_node_type TEXT NOT NULL,
    to_node_id TEXT NOT NULL,
    flow_type TEXT NOT NULL DEFAULT 'material',
    stage TEXT NOT NULL DEFAULT 'build',
    label TEXT NOT NULL DEFAULT '',
    unit_value_usd REAL NOT NULL DEFAULT 0,
    latency_days REAL NOT NULL DEFAULT 0,
    payment_terms_days INTEGER DEFAULT 0,
    upfront_deposit_pct REAL DEFAULT 0,
    billing_cadence TEXT DEFAULT 'one_time',
    notes TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_circuit_flows_idea ON circuit_flows(idea_id, stage);
CREATE INDEX IF NOT EXISTS idx_circuit_flows_from ON circuit_flows(from_node_type, from_node_id);
CREATE INDEX IF NOT EXISTS idx_circuit_flows_to ON circuit_flows(to_node_type, to_node_id);

CREATE TABLE IF NOT EXISTS canvas_layouts (
    view_key TEXT NOT NULL,
    node_key TEXT NOT NULL,
    x REAL NOT NULL,
    y REAL NOT NULL,
    pinned INTEGER NOT NULL DEFAULT 1,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (view_key, node_key)
);

CREATE INDEX IF NOT EXISTS idx_ideas_sort ON ideas(sort_order ASC, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ideas_status ON ideas(opp_status, review_status);
CREATE INDEX IF NOT EXISTS idx_idea_notes_idea ON idea_notes(idea_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_idea_entities_entity ON idea_entities(entity_id);
CREATE INDEX IF NOT EXISTS idx_experiments_cand ON experiments(candidate_id);
CREATE INDEX IF NOT EXISTS idx_evidence_opp_links_opp ON evidence_opportunity_links(opportunity_id);
CREATE INDEX IF NOT EXISTS idx_idea_resources_resource ON idea_resources(resource_id);
CREATE INDEX IF NOT EXISTS idx_idea_resources_res_idea ON idea_resources(resource_id, idea_id);
CREATE INDEX IF NOT EXISTS idx_idea_resources_idea ON idea_resources(idea_id);

CREATE TABLE IF NOT EXISTS belief_updates (
    id TEXT PRIMARY KEY,
    date TEXT NOT NULL,
    source_type TEXT NOT NULL DEFAULT 'field_surprise',
    raw_observation TEXT NOT NULL,
    challenged_assumption TEXT DEFAULT '',
    rule_change_proposed TEXT DEFAULT '',
    linked_idea_id TEXT DEFAULT '',
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_belief_updates_date ON belief_updates(date DESC, created_at DESC);

CREATE TABLE IF NOT EXISTS agent_runs (
    id TEXT PRIMARY KEY,
    actor TEXT NOT NULL DEFAULT 'founder',
    action TEXT NOT NULL,
    dry_run INTEGER NOT NULL DEFAULT 0,
    affected_count INTEGER NOT NULL DEFAULT 0,
    summary TEXT NOT NULL DEFAULT '',
    details_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_agent_runs_created ON agent_runs(created_at DESC, id DESC);

CREATE TABLE IF NOT EXISTS research_jobs (
    id TEXT PRIMARY KEY,
    job_type TEXT NOT NULL DEFAULT 'research_gap',
    status TEXT NOT NULL DEFAULT 'queued',
    target_runner TEXT NOT NULL DEFAULT 'gemini_app',
    priority REAL NOT NULL DEFAULT 50.0,
    dedup_key TEXT NOT NULL DEFAULT '',
    title TEXT NOT NULL,
    opportunity_id TEXT NOT NULL DEFAULT '',
    evidence_id TEXT NOT NULL DEFAULT '',
    thought_ids_json TEXT NOT NULL DEFAULT '[]',
    opportunity_ids_json TEXT NOT NULL DEFAULT '[]',
    mode TEXT NOT NULL DEFAULT 'research_gap',
    params_json TEXT NOT NULL DEFAULT '{}',
    prompt_text TEXT NOT NULL DEFAULT '',
    outbox_rel_path TEXT NOT NULL DEFAULT '',
    schema_version TEXT NOT NULL DEFAULT '1.2',
    source TEXT NOT NULL DEFAULT 'manual',
    parent_job_id TEXT NOT NULL DEFAULT '',
    chain_depth INTEGER NOT NULL DEFAULT 0,
    requested_by TEXT NOT NULL DEFAULT 'founder',
    claimed_by TEXT NOT NULL DEFAULT '',
    claimed_actor TEXT NOT NULL DEFAULT '',
    lease_token TEXT NOT NULL DEFAULT '',
    lease_expires_at TEXT NOT NULL DEFAULT '',
    attempts INTEGER NOT NULL DEFAULT 0,
    max_attempts INTEGER NOT NULL DEFAULT 3,
    next_eligible_at TEXT NOT NULL DEFAULT '',
    result_raw TEXT NOT NULL DEFAULT '',
    result_payload_json TEXT NOT NULL DEFAULT '{}',
    commit_summary_json TEXT NOT NULL DEFAULT '{}',
    alerts_json TEXT NOT NULL DEFAULT '[]',
    error_message TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    started_at TEXT NOT NULL DEFAULT '',
    completed_at TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_research_jobs_pick ON research_jobs(status, priority DESC, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_research_jobs_dedup ON research_jobs(dedup_key, status);
CREATE INDEX IF NOT EXISTS idx_research_jobs_opp ON research_jobs(opportunity_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_research_jobs_runner ON research_jobs(target_runner, status, priority DESC);

CREATE TABLE IF NOT EXISTS research_job_events (
    id TEXT PRIMARY KEY,
    job_id TEXT NOT NULL REFERENCES research_jobs(id) ON DELETE CASCADE,
    event_type TEXT NOT NULL,
    actor TEXT NOT NULL DEFAULT 'founder',
    message TEXT NOT NULL DEFAULT '',
    details_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_research_job_events_job ON research_job_events(job_id, created_at ASC);

CREATE TABLE IF NOT EXISTS worker_heartbeats (
    worker_id TEXT PRIMARY KEY,
    runner_type TEXT NOT NULL DEFAULT 'agy_cli',
    actor TEXT NOT NULL DEFAULT 'antigravity',
    status TEXT NOT NULL DEFAULT 'idle',
    current_job_id TEXT NOT NULL DEFAULT '',
    jobs_completed INTEGER NOT NULL DEFAULT 0,
    jobs_failed INTEGER NOT NULL DEFAULT 0,
    last_error TEXT NOT NULL DEFAULT '',
    meta_json TEXT NOT NULL DEFAULT '{}',
    last_seen_at TEXT NOT NULL
);
"""

VALID_TARGET_RUNNERS = ("gemini_app", "antigravity", "any")
VALID_CLI_RUNNERS = ("agy", "gemini")

DEFAULT_AUTOPILOT_CONFIG: dict[str, Any] = {
    "enabled": False,
    "defaultTargetRunner": "gemini_app",
    "cliRunner": "agy",
    "model": "",
    "effort": "",
    "mode": "",
    "timeoutSec": 420,
    "maxJobsPerDay": 12,
    "maxAntigravityJobsPerDay": 3,
    "maxJobsPerRun": 1,
    "maxChainDepth": 2,
    "cooldownHoursPerTarget": 24,
    "autoEnqueueTopVoiGaps": True,
    "topVoiMinScore": 15.0,
    "topVoiLimit": 3,
    "autoEnqueueRawThoughts": True,
    "rawThoughtsMinCount": 3,
    "autoEnqueuePatternScan": True,
    "patternScanIntervalHours": 72,
    "autoChainRecommendedGaps": True,
    "autoEnqueue6dGaps": False,
    "autoEnqueueCircuitDefects": True,
    "circuitDefectLimit": 3,
    "syncOutboxMarkdown": True,
    "leaseTimeoutMinutes": 15,
}

VALID_BELIEF_SOURCE_TYPES = ("buyer_call", "vendor_rfq", "field_surprise")
VALID_AGENT_ACTORS = ("founder", "gemini", "antigravity", "local_gemma")
_ACTOR_ALIASES = {
    "founder": "founder",
    "human": "founder",
    "user": "founder",
    "gemini": "gemini",
    "gemini_frontier": "gemini",
    "gemini-frontier": "gemini",
    "antigravity": "antigravity",
    "agy": "antigravity",
    "local_gemma": "local_gemma",
    "local-gemma": "local_gemma",
    "gemma": "local_gemma",
    "ollama": "local_gemma",
}


def normalize_actor(value: Any, default: str = "founder", strict: bool = False) -> str:
    raw = str(value or "").strip().lower().replace(" ", "_")
    if not raw:
        return default
    if raw in _ACTOR_ALIASES:
        return _ACTOR_ALIASES[raw]
    if strict:
        raise ValueError(f"Invalid actor '{value}' (expected one of {VALID_AGENT_ACTORS})")
    return default


def utc_now_iso() -> str:
    return dt.datetime.now(dt.UTC).isoformat(timespec="seconds")


def _valid_roles_and_relations(meta: dict[str, Any] | None = None) -> tuple[set[str], set[str]]:
    m = meta or meta_loader.load_meta_bundle()
    eco = m.get("ecosystemRules", {})
    roles = set(eco.get("validRoles", ["Supplier", "Vendor", "Distributor", "Buyer", "Integrator"]))
    rels = set(eco.get("validRelations", ["supplier", "vendor", "distributor", "buyer", "integrator"]))
    return roles, rels


class _AutoCloseConnection(sqlite3.Connection):
    def __exit__(self, exc_type: Any, exc_val: Any, exc_tb: Any) -> Any:
        try:
            return super().__exit__(exc_type, exc_val, exc_tb)
        finally:
            self.close()


def get_connection() -> sqlite3.Connection:
    """Open a tuned read/write SQLite connection with auto-close context manager."""
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(DB_PATH), timeout=30.0, check_same_thread=False, factory=_AutoCloseConnection)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA busy_timeout = 10000;")
    conn.execute("PRAGMA synchronous = NORMAL;")
    conn.execute("PRAGMA foreign_keys = ON;")
    conn.execute("PRAGMA temp_store = MEMORY;")
    conn.execute("PRAGMA cache_size = -16000;")
    return conn


def get_readonly_connection() -> sqlite3.Connection:
    """Open a tuned read-only SQLite connection against DB_PATH."""
    conn = sqlite3.connect(f"file:{DB_PATH}?mode=ro", uri=True, timeout=10.0, check_same_thread=False, factory=_AutoCloseConnection)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA busy_timeout = 5000;")
    conn.execute("PRAGMA temp_store = MEMORY;")
    conn.execute("PRAGMA cache_size = -16000;")
    return conn


def integrity_check(db_path: Path | None = None) -> tuple[bool, list[str]]:
    """Run SQLite PRAGMA integrity_check on db_path (defaults to active DB_PATH)."""
    target = Path(db_path) if db_path is not None else DB_PATH
    if not target.is_file() or target.stat().st_size == 0:
        return False, ["Database file is missing or empty."]
    try:
        with sqlite3.connect(f"file:{target}?mode=ro", uri=True, timeout=5.0, factory=_AutoCloseConnection) as conn:
            rows = [str(r[0]) for r in conn.execute("PRAGMA integrity_check;").fetchall()]
        ok = len(rows) == 1 and rows[0].lower() == "ok"
        return ok, rows
    except Exception as exc:
        return False, [f"{type(exc).__name__}: {exc}"]


def foreign_key_check(db_path: Path | None = None) -> list[dict[str, Any]]:
    """Run SQLite PRAGMA foreign_key_check and return any violation records."""
    target = Path(db_path) if db_path is not None else DB_PATH
    if not target.is_file():
        return []
    with sqlite3.connect(f"file:{target}?mode=ro", uri=True, timeout=5.0, factory=_AutoCloseConnection) as conn:
        rows = conn.execute("PRAGMA foreign_key_check;").fetchall()
    return [
        {"table": r[0], "rowid": r[1], "parent": r[2], "fkid": r[3]}
        for r in rows
    ]


def checkpoint_wal(mode: str = "PASSIVE") -> dict[str, int]:
    """Checkpoint the SQLite WAL journal safely (mode: PASSIVE|FULL|RESTART|TRUNCATE)."""
    clean_mode = str(mode or "PASSIVE").strip().upper()
    if clean_mode not in ("PASSIVE", "FULL", "RESTART", "TRUNCATE"):
        raise ValueError(f"Invalid WAL checkpoint mode: {mode}")
    with _DB_LOCK:
        if not DB_PATH.exists():
            return {"busy": 0, "log": 0, "checkpointed": 0}
        with get_connection() as conn:
            row = conn.execute(f"PRAGMA wal_checkpoint({clean_mode});").fetchone()
            if not row:
                return {"busy": 0, "log": 0, "checkpointed": 0}
            return {"busy": int(row[0]), "log": int(row[1]), "checkpointed": int(row[2])}


def get_db_version_token(watch_conn: sqlite3.Connection | None = None) -> dict[str, Any]:
    """Return a lightweight version signature reflecting both SQLite PRAGMA data_version and WAL mtime."""
    data_ver = 0
    if watch_conn is not None:
        try:
            row = watch_conn.execute("PRAGMA data_version;").fetchone()
            if row is not None:
                data_ver = int(row[0])
        except Exception:
            data_ver = 0
    elif DB_PATH.exists():
        try:
            with sqlite3.connect(f"file:{DB_PATH}?mode=ro", uri=True, timeout=2.0, factory=_AutoCloseConnection) as tmp:
                row = tmp.execute("PRAGMA data_version;").fetchone()
                if row is not None:
                    data_ver = int(row[0])
        except Exception:
            data_ver = 0

    db_stat = DB_PATH.stat() if DB_PATH.exists() else None
    wal_path = Path(str(DB_PATH) + "-wal")
    wal_stat = wal_path.stat() if wal_path.exists() else None
    db_mtime = int(db_stat.st_mtime_ns) if db_stat else 0
    db_size = int(db_stat.st_size) if db_stat else 0
    wal_mtime = int(wal_stat.st_mtime_ns) if wal_stat else 0
    wal_size = int(wal_stat.st_size) if wal_stat else 0
    token = f"{data_ver}:{db_mtime}:{db_size}:{wal_mtime}:{wal_size}"
    return {
        "token": token,
        "dataVersion": data_ver,
        "dbMtimeNs": db_mtime,
        "walMtimeNs": wal_mtime,
        "walSize": wal_size,
    }


def _load_seed_from_json(meta: dict[str, Any] | None = None) -> dict[str, Any]:
    m = meta or meta_loader.load_meta_bundle()
    base: dict[str, Any] = {
        "schemaVersion": 4,
        "candidates": [],
        "ecosystemEntities": [],
        "buyers": [],
        "ideaNotes": [],
        "experiments": [],
        "ledger": [],
        "weeklyRetros": [],
        "beliefUpdates": [],
        "focusLog": {"knowledgeHrs": 0, "validationHrs": 0, "entries": []},
        "profile": meta_loader.get_default_profile(m),
    }
    if SEED_JSON_PATH.exists():
        loaded = json.loads(SEED_JSON_PATH.read_text(encoding="utf-8"))
        if isinstance(loaded, dict):
            base.update(loaded)
            base["profile"] = meta_loader.merge_profile(loaded.get("profile"), m)
    return base


def _norm_scores(raw: Any) -> dict[str, int]:
    s = raw if isinstance(raw, dict) else {}

    def _v(k: str) -> int:
        try:
            n = round(float(s.get(k, 3)))
        except (TypeError, ValueError):
            n = 3
        return max(1, min(5, n))

    return {
        "priceValue": _v("priceValue"),
        "reliability": _v("reliability"),
        "responsiveness": _v("responsiveness"),
        "moqFlex": _v("moqFlex"),
        "proximitySafety": _v("proximitySafety"),
    }


def _norm_mom(raw: Any) -> dict[str, bool]:
    m = raw if isinstance(raw, dict) else {}
    return {
        "pastBehavior": bool(m.get("pastBehavior", False)),
        "spendConfirmed": bool(m.get("spendConfirmed", False)),
        "concreteCommitment": bool(m.get("concreteCommitment", False)),
    }


def _get_active_profile_from_conn(conn: sqlite3.Connection, meta: dict[str, Any] | None = None) -> dict[str, Any]:
    m = meta or meta_loader.load_meta_bundle()
    row = conn.execute("SELECT value_json FROM meta_kv WHERE key = 'profile'").fetchone()
    saved_profile = None
    if row:
        try:
            saved_profile = json.loads(row["value_json"])
        except json.JSONDecodeError:
            saved_profile = None
    return meta_loader.merge_profile(saved_profile, m)


VALID_IDEA_STAGES = (
    "discovery",
    "sourcing",
    "prototype",
    "build",
    "pilot",
    "fulfillment",
    "distribution",
    "finance",
    "support",
)
STAGE_ALIASES: dict[str, str] = {
    "validation": "pilot",
    "sales": "distribution",
}
VALID_FLOW_TYPES = ("agency", "material", "data", "capital", "revenue")
VALID_CIRCUIT_NODE_TYPES = ("entity", "resource", "equivalence_class", "idea", "thought")
VALID_BILLING_CADENCES = ("one_time", "monthly", "annual")
VALID_STAGE_ASSIGNMENT_STATUSES = ("planned", "active", "verified", "backup", "replaced", "salvaged")
VALID_TAG_TABLES = ("entities", "resources", "entity_capabilities", "ideas")
VALID_LINK_NODE_TYPES = ("idea", "thought", "entity", "resource", "equivalence_class")
VALID_LINK_RELATIONS = (
    "synergy",
    "builds_on",
    "variant_of",
    "prerequisite",
    "shared_buyer",
    "shared_tech",
    "conflicts_with",
    "inspired_by",
    "provides",
    "needs",
    "supplies_stage",
    "buys_from",
    "equivalent_to",
    "substitutes_for",
    "funds",
    "manages_supply_for",
    "reusable_for",
    "about_resource",
    "composes_idea",
    "flows_into",
)


def _infer_stage_from_relation_and_step(relation: str, sequence_step: int = 1) -> str:
    rel = str(relation or "").strip().lower()
    if rel in ("buyer", "customer", "client"):
        return "distribution" if sequence_step >= 4 else "discovery"
    if rel == "financial_provider":
        return "finance"
    if rel == "supply_chain_manager":
        return "fulfillment"
    if rel == "integrator":
        return "pilot" if sequence_step <= 3 else "distribution"
    if sequence_step <= 1:
        return "sourcing"
    if sequence_step == 2:
        return "build"
    if sequence_step == 3:
        return "pilot"
    return "fulfillment"


def _norm_idea_stage(stage: Any, default: str = "build") -> str:
    s = str(stage or "").strip().lower().replace("-", "_").replace(" ", "_")
    s = STAGE_ALIASES.get(s, s)
    if s in VALID_IDEA_STAGES:
        return s
    return default


def _norm_payment_terms_days(val: Any) -> int:
    if val is None or isinstance(val, bool) or str(val).strip() == "":
        return 0
    try:
        f = float(val)
    except (TypeError, ValueError):
        return 0
    if not math.isfinite(f):
        return 0
    return max(0, min(365, round(f)))


def _norm_upfront_deposit_pct(val: Any) -> float:
    if val is None or isinstance(val, bool) or str(val).strip() == "":
        return 0.0
    try:
        f = float(val)
    except (TypeError, ValueError):
        return 0.0
    if not math.isfinite(f):
        return 0.0
    return max(0.0, min(100.0, round(f, 4)))


def _norm_billing_cadence(val: Any) -> str:
    s = str(val or "one_time").strip().lower().replace("-", "_").replace(" ", "_")
    return s if s in VALID_BILLING_CADENCES else "one_time"


def _norm_pre_salvage_status(val: Any) -> str:
    s = str(val or "").strip().lower()
    return s if s in ("planned", "active", "verified", "backup", "replaced") else ""


def _normalize_record_tags(tags: Any, *, preserve_case: bool = False) -> list[str]:
    if not isinstance(tags, (list, tuple, set)):
        return []
    out: set[str] = set()
    for item in tags:
        s = str(item or "").strip()
        if not s:
            continue
        if preserve_case or s.lower().startswith("salvaged_from:"):
            out.add(s)
        else:
            out.add(s.lower())
    return sorted(out)


def update_record_tags(
    conn: sqlite3.Connection | None,
    table: str,
    record_id: str,
    tags: Any,
) -> list[str]:
    clean_table = str(table or "").strip().lower()
    if clean_table not in VALID_TAG_TABLES:
        raise ValueError(f"Invalid tag table '{table}' (expected one of {VALID_TAG_TABLES}).")
    clean_id = str(record_id or "").strip()
    if not clean_id:
        raise ValueError("record_id is required for update_record_tags.")
    clean_tags = _normalize_record_tags(tags, preserve_case=(clean_table == "ideas"))
    payload_json = json.dumps(clean_tags, ensure_ascii=False)
    now = utc_now_iso()
    if conn is not None:
        conn.execute(
            f"UPDATE {clean_table} SET tags_json = ?, updated_at = ? WHERE id = ?",
            (payload_json, now, clean_id),
        )
        return clean_tags
    with _DB_LOCK:
        init_db()
        with get_connection() as own_conn:
            own_conn.execute(
                f"UPDATE {clean_table} SET tags_json = ?, updated_at = ? WHERE id = ?",
                (payload_json, now, clean_id),
            )
            own_conn.commit()
            export_snapshot(own_conn)
    return clean_tags


def _ensure_additive_columns(conn: sqlite3.Connection) -> bool:
    cols = {r["name"] for r in conn.execute("PRAGMA table_info(ideas)").fetchall()}
    added = False
    for col_def, col_name in (
        ("idea_kind TEXT DEFAULT 'product'", "idea_kind"),
        ("limit_status TEXT DEFAULT 'IN_LIMITS'", "limit_status"),
        ("limit_reasons_json TEXT DEFAULT '[]'", "limit_reasons_json"),
        ("tags_json TEXT DEFAULT '[]'", "tags_json"),
        ("semantic_cluster TEXT DEFAULT ''", "semantic_cluster"),
        ("data_provenance TEXT DEFAULT 'ai_ballpark'", "data_provenance"),
        ("opp_status TEXT DEFAULT 'exploring'", "opp_status"),
        ("kill_criteria_json TEXT DEFAULT '[]'", "kill_criteria_json"),
        ("kill_reason TEXT DEFAULT ''", "kill_reason"),
        ("required_weekly_hours REAL DEFAULT 15", "required_weekly_hours"),
        ("payback_days INTEGER DEFAULT 45", "payback_days"),
        ("leverage_tags_json TEXT DEFAULT '[]'", "leverage_tags_json"),
        ("derived_scores_json TEXT DEFAULT '{}'", "derived_scores_json"),
        ("output_capability TEXT NOT NULL DEFAULT ''", "output_capability"),
        ("output_domain TEXT NOT NULL DEFAULT ''", "output_domain"),
        ("output_unit_cost REAL DEFAULT NULL", "output_unit_cost"),
    ):
        if col_name not in cols:
            conn.execute(f"ALTER TABLE ideas ADD COLUMN {col_def}")
            added = True
    th_cols = {r["name"] for r in conn.execute("PRAGMA table_info(thoughts)").fetchall()}
    if th_cols and "linked_resource_keys_json" not in th_cols:
        conn.execute("ALTER TABLE thoughts ADD COLUMN linked_resource_keys_json TEXT NOT NULL DEFAULT '[]'")
        added = True
    sg_cols = {r["name"] for r in conn.execute("PRAGMA table_info(self_graph)").fetchall()}
    for col_def, col_name in (
        ("interests_json TEXT NOT NULL DEFAULT '[]'", "interests_json"),
        ("anti_goals_json TEXT NOT NULL DEFAULT '[]'", "anti_goals_json"),
        ("ground_realities_note TEXT NOT NULL DEFAULT ''", "ground_realities_note"),
        ("currency_code TEXT NOT NULL DEFAULT 'USD'", "currency_code"),
        ("fx_rate_to_usd REAL NOT NULL DEFAULT 1.0", "fx_rate_to_usd"),
    ):
        if col_name not in sg_cols:
            conn.execute(f"ALTER TABLE self_graph ADD COLUMN {col_def}")
            added = True
    ev_cols = {r["name"] for r in conn.execute("PRAGMA table_info(evidence_ledger)").fetchall()}
    if ev_cols:
        for col_def, col_name in (
            ("stance TEXT NOT NULL DEFAULT 'neutral'", "stance"),
            ("commitment_tier TEXT NOT NULL DEFAULT ''", "commitment_tier"),
            ("bayesian_prior_pct INTEGER DEFAULT NULL", "bayesian_prior_pct"),
            ("bayesian_posterior_pct INTEGER DEFAULT NULL", "bayesian_posterior_pct"),
        ):
            if col_name not in ev_cols:
                conn.execute(f"ALTER TABLE evidence_ledger ADD COLUMN {col_def}")
                added = True
    rj_cols = {r["name"] for r in conn.execute("PRAGMA table_info(research_jobs)").fetchall()}
    if rj_cols:
        for col_def, col_name in (
            ("target_runner TEXT NOT NULL DEFAULT 'gemini_app'", "target_runner"),
            ("outbox_rel_path TEXT NOT NULL DEFAULT ''", "outbox_rel_path"),
        ):
            if col_name not in rj_cols:
                conn.execute(f"ALTER TABLE research_jobs ADD COLUMN {col_def}")
                added = True
    ent_cols = {r["name"] for r in conn.execute("PRAGMA table_info(entities)").fetchall()}
    if ent_cols:
        for col_def, col_name in (
            ("entity_kind TEXT NOT NULL DEFAULT 'organization'", "entity_kind"),
            ("tags_json TEXT NOT NULL DEFAULT '[]'", "tags_json"),
            ("metadata_json TEXT NOT NULL DEFAULT '{}'", "metadata_json"),
        ):
            if col_name not in ent_cols:
                conn.execute(f"ALTER TABLE entities ADD COLUMN {col_def}")
                added = True
    res_cols = {r["name"] for r in conn.execute("PRAGMA table_info(resources)").fetchall()}
    if res_cols:
        for col_def, col_name in (
            ("resource_domain TEXT NOT NULL DEFAULT 'physical'", "resource_domain"),
            ("equivalence_class_id TEXT NOT NULL DEFAULT ''", "equivalence_class_id"),
            ("is_standalone INTEGER NOT NULL DEFAULT 0", "is_standalone"),
            ("tags_json TEXT NOT NULL DEFAULT '[]'", "tags_json"),
            ("metadata_json TEXT NOT NULL DEFAULT '{}'", "metadata_json"),
        ):
            if col_name not in res_cols:
                conn.execute(f"ALTER TABLE resources ADD COLUMN {col_def}")
                added = True
    ir_cols = {r["name"] for r in conn.execute("PRAGMA table_info(idea_resources)").fetchall()}
    if ir_cols:
        for col_def, col_name in (
            ("stage TEXT NOT NULL DEFAULT 'build'", "stage"),
            ("equivalence_class_id TEXT NOT NULL DEFAULT ''", "equivalence_class_id"),
            ("provider_entity_id TEXT NOT NULL DEFAULT ''", "provider_entity_id"),
        ):
            if col_name not in ir_cols:
                conn.execute(f"ALTER TABLE idea_resources ADD COLUMN {col_def}")
                added = True
    sa_cols = {r["name"] for r in conn.execute("PRAGMA table_info(idea_stage_assignments)").fetchall()}
    if sa_cols:
        for col_def, col_name in (
            ("payment_terms_days INTEGER DEFAULT 0", "payment_terms_days"),
            ("upfront_deposit_pct REAL DEFAULT 0", "upfront_deposit_pct"),
            ("billing_cadence TEXT DEFAULT 'one_time'", "billing_cadence"),
            ("pre_salvage_status TEXT DEFAULT ''", "pre_salvage_status"),
            ("actual_unit_cost REAL DEFAULT NULL", "actual_unit_cost"),
            ("actual_lead_days REAL DEFAULT NULL", "actual_lead_days"),
            ("actual_source_note TEXT NOT NULL DEFAULT ''", "actual_source_note"),
            ("actual_verified_at TEXT NOT NULL DEFAULT ''", "actual_verified_at"),
        ):
            if col_name not in sa_cols:
                conn.execute(f"ALTER TABLE idea_stage_assignments ADD COLUMN {col_def}")
                added = True
    cf_cols = {r["name"] for r in conn.execute("PRAGMA table_info(circuit_flows)").fetchall()}
    if cf_cols:
        for col_def, col_name in (
            ("payment_terms_days INTEGER DEFAULT 0", "payment_terms_days"),
            ("upfront_deposit_pct REAL DEFAULT 0", "upfront_deposit_pct"),
            ("billing_cadence TEXT DEFAULT 'one_time'", "billing_cadence"),
        ):
            if col_name not in cf_cols:
                conn.execute(f"ALTER TABLE circuit_flows ADD COLUMN {col_def}")
                added = True
    # Idempotently backfill legacy idea_entities into idea_stage_assignments
    tables = _existing_tables(conn)
    if "idea_entities" in tables and "idea_stage_assignments" in tables:
        now = utc_now_iso()
        leg_rows = conn.execute(
            "SELECT idea_id, entity_id, relation, sequence_step, role_note FROM idea_entities"
        ).fetchall()
        for lr in leg_rows:
            iid = str(lr["idea_id"])
            eid = str(lr["entity_id"])
            rel = str(lr["relation"] or "supplier").lower()
            step = int(lr["sequence_step"] or 1)
            exists_sa = conn.execute(
                "SELECT 1 FROM idea_stage_assignments WHERE idea_id = ? AND assignee_type = 'entity' AND assignee_id = ? LIMIT 1",
                (iid, eid),
            ).fetchone()
            if exists_sa:
                continue
            stage = _infer_stage_from_relation_and_step(rel, step)
            sa_id = f"sa-leg-{hashlib.sha1(f'{iid}|{eid}|{rel}'.encode()).hexdigest()[:10]}"
            conn.execute(
                """INSERT OR IGNORE INTO idea_stage_assignments (
                    id, idea_id, stage, sequence_step, assignee_type, assignee_id,
                    role_in_stage, capability_id, equivalence_class_id, is_swappable,
                    is_primary, quantity_or_scope, cost_estimate, status, notes, created_at, updated_at
                ) VALUES (?, ?, ?, ?, 'entity', ?, ?, '', '', 1, 1, '', 0, 'active', ?, ?, ?)""",
                (sa_id, iid, stage, step, eid, rel, str(lr["role_note"] or ""), now, now),
            )
            added = True
    return added


def _backfill_data_provenance(conn: sqlite3.Connection, force_infer: bool = False) -> bool:
    cols = {r["name"] for r in conn.execute("PRAGMA table_info(ideas)").fetchall()}
    if "data_provenance" not in cols:
        return False

    migrated_row = conn.execute(
        "SELECT value_json FROM meta_kv WHERE key = 'data_provenance_migrated_v1'"
    ).fetchone()
    already_migrated = bool(migrated_row and migrated_row["value_json"] in ("true", "1", '"true"'))

    changed = False
    if force_infer or not already_migrated:
        vendor_quote_ids = {
            r["idea_id"]
            for r in conn.execute(
                "SELECT DISTINCT idea_id FROM idea_notes WHERE UPPER(category) = 'VENDOR_QUOTE'"
            ).fetchall()
        }
        rows = conn.execute("SELECT id, sources_json, data_provenance FROM ideas").fetchall()
        for r in rows:
            cur_raw = str(r["data_provenance"] or "").strip().lower()
            if cur_raw == "buyer_confirmed":
                target = "buyer_confirmed"
            elif r["id"] in vendor_quote_ids or cur_raw == "vendor_quote":
                target = "vendor_quote"
            elif meta_loader.has_source_urls(r["sources_json"]):
                target = "url_scraped"
            else:
                target = "ai_ballpark"
            if cur_raw != target:
                conn.execute("UPDATE ideas SET data_provenance = ? WHERE id = ?", (target, r["id"]))
                changed = True
        conn.execute(
            "INSERT OR REPLACE INTO meta_kv (key, value_json, updated_at) VALUES ('data_provenance_migrated_v1', 'true', ?)",
            (utc_now_iso(),),
        )
        return True

    cur = conn.execute(
        """UPDATE ideas
           SET data_provenance = 'ai_ballpark'
           WHERE data_provenance IS NULL OR TRIM(data_provenance) = ''
              OR LOWER(data_provenance) NOT IN ('ai_ballpark', 'url_scraped', 'vendor_quote', 'buyer_confirmed')"""
    )
    if cur.rowcount and cur.rowcount > 0:
        changed = True
    return changed


def _get_merged_aliases(conn: sqlite3.Connection, meta: dict[str, Any] | None = None) -> dict[str, str]:
    m = meta or meta_loader.load_meta_bundle()
    aliases: dict[str, str] = {}
    tax_aliases = m.get("taxonomy", {}).get("mergedIdeaAliases")
    if isinstance(tax_aliases, dict):
        for dup_id, surv_id in tax_aliases.items():
            if dup_id and surv_id:
                aliases[str(dup_id).strip()] = str(surv_id).strip()
    row = conn.execute("SELECT value_json FROM meta_kv WHERE key = 'merged_idea_aliases'").fetchone()
    if row:
        try:
            kv_aliases = json.loads(row["value_json"])
            if isinstance(kv_aliases, dict):
                for dup_id, surv_id in kv_aliases.items():
                    if dup_id and surv_id:
                        aliases[str(dup_id).strip()] = str(surv_id).strip()
        except json.JSONDecodeError:
            pass
    return aliases


def _resolve_alias_target(idea_id: str, aliases: dict[str, str]) -> str:
    cur = str(idea_id or "").strip()
    seen: set[str] = set()
    while cur in aliases and cur not in seen:
        seen.add(cur)
        cur = aliases[cur]
    return cur


def _backfill_idea_classifications(conn: sqlite3.Connection, meta: dict[str, Any] | None = None) -> bool:
    m = meta or meta_loader.load_meta_bundle()
    active_profile = _get_active_profile_from_conn(conn, m)
    rows = conn.execute(
        """SELECT id, name, track, parametric_cell, time_to_cash, what_it_is, buyer, blackbox, moat,
                  sources_json, idea_kind, limit_status, limit_reasons_json, knockouts_json, flags_json,
                  econ_json, dossier_json, tags_json, semantic_cluster
           FROM ideas"""
    ).fetchall()
    changed = False
    for r in rows:
        cur_kind = (r["idea_kind"] or "").strip().lower()
        target_kind = cur_kind if cur_kind in ("product", "meta") else ("meta" if str(r["id"]).startswith("meta-") else "product")

        try:
            stored_reasons = json.loads(r["limit_reasons_json"] or "[]")
            if not isinstance(stored_reasons, list):
                stored_reasons = []
        except json.JSONDecodeError:
            stored_reasons = []

        cand_proxy = {
            "id": r["id"],
            "name": r["name"],
            "ideaKind": target_kind,
            "track": r["track"],
            "parametricCell": r["parametric_cell"],
            "timeToCash": r["time_to_cash"],
            "whatItIs": r["what_it_is"],
            "buyer": r["buyer"],
            "blackbox": r["blackbox"],
            "moat": r["moat"],
            "sources": json.loads(r["sources_json"] or "[]"),
            "knockouts": json.loads(r["knockouts_json"] or "{}"),
            "flags": json.loads(r["flags_json"] or "{}"),
            "econ": json.loads(r["econ_json"] or "{}"),
            "dossier": json.loads(r["dossier_json"] or "{}"),
            "limitReasons": stored_reasons,
            "outOfLimits": "EXPLICIT_OUT_OF_LIMITS" in stored_reasons,
        }
        target_status, target_reasons = meta_loader.classify_limit_status(cand_proxy, profile=active_profile, meta=m)
        target_reasons_json = json.dumps(target_reasons, ensure_ascii=False)
        target_tags, target_cluster = meta_loader.derive_tags_and_cluster(
            cand_proxy,
            eval_info={"limitStatus": target_status, "limitReasons": target_reasons},
            meta=m,
        )
        try:
            existing_tags = json.loads(r["tags_json"] or "[]")
            if not isinstance(existing_tags, list):
                existing_tags = []
        except json.JSONDecodeError:
            existing_tags = []
        preserved_tags = {
            str(t).strip()
            for t in existing_tags
            if str(t).strip()
            and (
                str(t).strip().lower().startswith("salvaged_from:")
                or str(t).strip().lower() == "reverse_circuit"
            )
        }
        merged_tags = sorted(set(target_tags) | preserved_tags)
        target_tags_json = json.dumps(merged_tags, ensure_ascii=False)

        if (
            cur_kind != target_kind
            or (r["limit_status"] or "") != target_status
            or (r["limit_reasons_json"] or "[]") != target_reasons_json
            or (r["tags_json"] or "[]") != target_tags_json
            or (r["semantic_cluster"] or "") != target_cluster
        ):
            conn.execute(
                """UPDATE ideas
                   SET idea_kind = ?, limit_status = ?, limit_reasons_json = ?, tags_json = ?, semantic_cluster = ?
                   WHERE id = ?""",
                (target_kind, target_status, target_reasons_json, target_tags_json, target_cluster, r["id"]),
            )
            changed = True
    return changed


def _upsert_idea_row(
    conn: sqlite3.Connection,
    c: dict,
    sort_order: int = 0,
    now: str | None = None,
    profile: dict[str, Any] | None = None,
    meta: dict[str, Any] | None = None,
) -> None:
    ts = now or utc_now_iso()
    m = meta or meta_loader.load_meta_bundle()
    active_profile = profile if profile is not None else _get_active_profile_from_conn(conn, m)

    cid = str(c.get("id") or "")
    raw_kind = str(c.get("ideaKind") or ("meta" if cid.startswith("meta-") else "product")).strip().lower()
    idea_kind = raw_kind if raw_kind in ("product", "meta") else "product"

    limit_status, limit_reasons = meta_loader.classify_limit_status(c, profile=active_profile, meta=m)
    derived_tags, derived_cluster = meta_loader.derive_tags_and_cluster(
        c,
        eval_info={"limitStatus": limit_status, "limitReasons": limit_reasons},
        meta=m,
    )
    raw_tags = c.get("tags")
    if isinstance(raw_tags, list) and raw_tags:
        tags = sorted({str(t).strip() for t in raw_tags if str(t).strip()} | set(derived_tags))
    else:
        tags = derived_tags
    valid_sc = {sc.get("key") for sc in m.get("taxonomy", {}).get("semanticClusters", []) if sc.get("key")}
    raw_sc = str(c.get("semanticCluster") or "").strip()
    sem_cluster = raw_sc if (raw_sc and raw_sc in valid_sc) else derived_cluster
    data_prov = meta_loader.normalize_data_provenance(
        c.get("dataProvenance") or c.get("data_provenance"),
        default="ai_ballpark",
    )
    default_track = (m.get("taxonomy", {}).get("tracks") or ["SaaS & Workflow"])[0]

    raw_rev = str(c.get("reviewStatus") or "inbox").strip().lower()
    raw_opp_status = str(c.get("oppStatus") or c.get("status") or "").strip().lower()
    if raw_opp_status in ("exploring", "validating", "active", "killed"):
        opp_status = raw_opp_status
    elif raw_rev == "dismissed":
        opp_status = "killed"
    elif raw_rev == "shortlisted":
        opp_status = "validating"
    else:
        opp_status = "exploring"

    review_status = raw_rev
    if opp_status == "killed":
        review_status = "dismissed"
    elif opp_status in ("validating", "active") and review_status == "inbox":
        review_status = "shortlisted"

    kill_reason = str(c.get("killReason") or c.get("kill_reason") or "").strip()
    raw_kc = c.get("killCriteria") if "killCriteria" in c else c.get("kill_criteria")
    kill_criteria: list[Any] = []
    if isinstance(raw_kc, list):
        for idx_k, kc_item in enumerate(raw_kc):
            if isinstance(kc_item, dict):
                txt = str(kc_item.get("criterion") or kc_item.get("text") or "").strip()
                if txt:
                    kill_criteria.append({
                        "id": str(kc_item.get("id") or f"kc-{idx_k + 1}"),
                        "criterion": txt,
                        "triggered": bool(kc_item.get("triggered", False)),
                    })
            elif str(kc_item).strip():
                kill_criteria.append({
                    "id": f"kc-{idx_k + 1}",
                    "criterion": str(kc_item).strip(),
                    "triggered": False,
                })

    try:
        raw_hrs = c.get("requiredWeeklyHours") if c.get("requiredWeeklyHours") is not None else c.get("required_weekly_hours", 15)
        req_hrs = max(0.0, float(raw_hrs) if raw_hrs is not None else 15.0)
    except (TypeError, ValueError):
        req_hrs = 15.0
    try:
        raw_pb = c.get("paybackDays") if c.get("paybackDays") is not None else c.get("payback_days")
        payback_days = max(1, round(float(raw_pb))) if raw_pb is not None else int(meta_loader.parse_time_to_cash_days(c.get("timeToCash")))
    except (TypeError, ValueError):
        payback_days = 45

    raw_lev = c.get("leverageTags") if "leverageTags" in c else c.get("leverage_tags")
    lev_tags = sorted({str(t).strip().lower() for t in (raw_lev or []) if str(t).strip()}) if isinstance(raw_lev, list) else []
    derived_scores = c.get("derivedScores") if isinstance(c.get("derivedScores"), dict) else (c.get("derived_scores") if isinstance(c.get("derived_scores"), dict) else {})
    output_capability = str(
        c.get("outputCapability") if c.get("outputCapability") is not None else (c.get("output_capability") or "")
    ).strip()
    raw_out_domain = str(
        c.get("outputDomain") if c.get("outputDomain") is not None else (c.get("output_domain") or "")
    ).strip().lower()
    output_domain = raw_out_domain if raw_out_domain in ("", "physical", "financial", "digital", "operational") else ""
    raw_ouc = c.get("outputUnitCost") if "outputUnitCost" in c else c.get("output_unit_cost")
    output_unit_cost: float | None = None
    if raw_ouc is not None and str(raw_ouc).strip() != "":
        try:
            ouc_val = float(raw_ouc)
            if math.isfinite(ouc_val):
                output_unit_cost = max(0.0, ouc_val)
        except (TypeError, ValueError):
            output_unit_cost = None

    conn.execute(
        """INSERT INTO ideas (
            id, name, track, review_status, parametric_cell, time_to_cash,
            what_it_is, buyer, competitors, demand_supply, blackbox, moat, sra, risk_catch,
            desk_price_verified, data_provenance, sources_json, knockouts_json, flags_json, scores_json,
            econ_json, dossier_json, idea_kind, limit_status, limit_reasons_json,
            tags_json, semantic_cluster, opp_status, kill_criteria_json, kill_reason,
            required_weekly_hours, payback_days, leverage_tags_json, derived_scores_json,
            output_capability, output_domain, output_unit_cost,
            sort_order, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
            name=excluded.name,
            track=excluded.track,
            review_status=excluded.review_status,
            parametric_cell=excluded.parametric_cell,
            time_to_cash=excluded.time_to_cash,
            what_it_is=excluded.what_it_is,
            buyer=excluded.buyer,
            competitors=excluded.competitors,
            demand_supply=excluded.demand_supply,
            blackbox=excluded.blackbox,
            moat=excluded.moat,
            sra=excluded.sra,
            risk_catch=excluded.risk_catch,
            desk_price_verified=excluded.desk_price_verified,
            data_provenance=excluded.data_provenance,
            sources_json=excluded.sources_json,
            knockouts_json=excluded.knockouts_json,
            flags_json=excluded.flags_json,
            scores_json=excluded.scores_json,
            econ_json=excluded.econ_json,
            dossier_json=excluded.dossier_json,
            idea_kind=excluded.idea_kind,
            limit_status=excluded.limit_status,
            limit_reasons_json=excluded.limit_reasons_json,
            tags_json=excluded.tags_json,
            semantic_cluster=excluded.semantic_cluster,
            opp_status=excluded.opp_status,
            kill_criteria_json=excluded.kill_criteria_json,
            kill_reason=excluded.kill_reason,
            required_weekly_hours=excluded.required_weekly_hours,
            payback_days=excluded.payback_days,
            leverage_tags_json=excluded.leverage_tags_json,
            derived_scores_json=excluded.derived_scores_json,
            output_capability=excluded.output_capability,
            output_domain=excluded.output_domain,
            output_unit_cost=excluded.output_unit_cost,
            sort_order=excluded.sort_order,
            updated_at=excluded.updated_at""",
        (
            cid,
            str(c.get("name") or c.get("title") or "Unnamed Idea"),
            str(c.get("track") or default_track),
            review_status,
            str(c.get("parametricCell") or "MANUAL"),
            str(c.get("timeToCash") or f"{payback_days} days"),
            str(c.get("whatItIs") or c.get("problem_statement") or ""),
            str(c.get("buyer") or c.get("target_buyer") or ""),
            str(c.get("competitors") or ""),
            str(c.get("demandSupply") or c.get("problem_statement") or ""),
            str(c.get("blackbox") or ""),
            str(c.get("moat") or ""),
            str(c.get("sra") or ""),
            str(c.get("riskCatch") or ""),
            1 if c.get("deskPriceVerified") else 0,
            data_prov,
            json.dumps(c.get("sources") or [], ensure_ascii=False),
            json.dumps(c.get("knockouts") or {}, ensure_ascii=False),
            json.dumps(c.get("flags") or {}, ensure_ascii=False),
            json.dumps(c.get("scores") or {}, ensure_ascii=False),
            json.dumps(c.get("econ") or {}, ensure_ascii=False),
            json.dumps(c.get("dossier") or {}, ensure_ascii=False),
            idea_kind,
            limit_status,
            json.dumps(limit_reasons, ensure_ascii=False),
            json.dumps(tags, ensure_ascii=False),
            sem_cluster,
            opp_status,
            json.dumps(kill_criteria, ensure_ascii=False),
            kill_reason,
            req_hrs,
            payback_days,
            json.dumps(lev_tags, ensure_ascii=False),
            json.dumps(derived_scores, ensure_ascii=False),
            output_capability,
            output_domain,
            output_unit_cost,
            int(sort_order),
            str(c.get("ingestedAt") or ts),
            ts,
        ),
    )


def _upsert_entity_row(
    conn: sqlite3.Connection,
    ent: dict,
    now: str | None = None,
    valid_roles: set[str] | None = None,
    *,
    replace_tags: bool = False,
) -> None:
    ts = now or utc_now_iso()
    roles = valid_roles or _valid_roles_and_relations()[0]
    role = ent.get("role") if ent.get("role") in roles else "Supplier"
    price_band = ent.get("priceBand")
    min_up = ent.get("minUnitPrice")
    bud_sig = ent.get("budgetSignal")
    ent_kind = str(ent.get("entityKind") or ent.get("entity_kind") or "organization").strip().lower()
    if ent_kind not in ("organization", "person", "platform", "institution", "capital_source", "community"):
        ent_kind = "organization"
    raw_tags = ent.get("tags")
    tags_clean = _normalize_record_tags(raw_tags)
    do_replace_tags = bool(replace_tags or ent.get("replaceTags") or ent.get("_replaceTags") or ent.get("replace_tags"))
    meta_obj = ent.get("metadata") if isinstance(ent.get("metadata"), dict) else {}

    conn.execute(
        f"""INSERT INTO entities (
            id, name, role, location, corridor, product_or_req, moq_qty, price_band,
            min_unit_price, lead_time_days, contact_info, url, channel, status,
            pain_quote, budget_signal, mom_test_json, scores_json,
            entity_kind, tags_json, metadata_json, notes, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
            name=excluded.name,
            role=excluded.role,
            location=excluded.location,
            corridor=excluded.corridor,
            product_or_req=excluded.product_or_req,
            moq_qty=excluded.moq_qty,
            price_band=excluded.price_band,
            min_unit_price=excluded.min_unit_price,
            lead_time_days=excluded.lead_time_days,
            contact_info=excluded.contact_info,
            url=excluded.url,
            channel=excluded.channel,
            status=excluded.status,
            pain_quote=excluded.pain_quote,
            budget_signal=excluded.budget_signal,
            mom_test_json=excluded.mom_test_json,
            scores_json=excluded.scores_json,
            entity_kind=excluded.entity_kind,
            tags_json={"excluded.tags_json" if do_replace_tags else "CASE WHEN excluded.tags_json != '[]' THEN excluded.tags_json ELSE entities.tags_json END"},
            metadata_json=CASE WHEN excluded.metadata_json != '{{}}' THEN excluded.metadata_json ELSE entities.metadata_json END,
            notes=excluded.notes,
            updated_at=excluded.updated_at""",
        (
            str(ent.get("id") or f"ent-{uuid.uuid4().hex[:8]}"),
            str(ent.get("name") or ent.get("company") or "Unnamed Entity"),
            role,
            str(ent.get("location") or "Remote / Global"),
            str(ent.get("corridor") or ""),
            str(ent.get("productOrReq") or ent.get("whyFit") or ""),
            str(ent.get("moqQty") or "1-5 pcs"),
            str(price_band or "TBD"),
            float(min_up or 0),
            float(ent.get("leadTimeDays") or 7),
            str(ent.get("contactInfo") or ""),
            str(ent.get("url") or ""),
            str(ent.get("channel") or ""),
            str(ent.get("status") or ("Not Sent" if role in ("Buyer", "Customer", "Client", "Integrator") else "Active")),
            str(ent.get("painQuote") or ""),
            float(bud_sig or 0),
            json.dumps(_norm_mom(ent.get("momTest")), ensure_ascii=False),
            json.dumps(_norm_scores(ent.get("scores")), ensure_ascii=False),
            ent_kind,
            json.dumps(tags_clean, ensure_ascii=False),
            json.dumps(meta_obj, ensure_ascii=False),
            str(ent.get("notes") or ""),
            str(ent.get("updatedAt") or ts[:10]),
        ),
    )


def _upsert_link_row(
    conn: sqlite3.Connection,
    idea_id: str,
    entity_id: str,
    relation: str,
    sequence_step: int = 1,
    role_note: str = "",
    overwrite: bool = True,
) -> None:
    if overwrite:
        conn.execute(
            """INSERT INTO idea_entities (idea_id, entity_id, relation, sequence_step, role_note)
               VALUES (?, ?, ?, ?, ?)
               ON CONFLICT(idea_id, entity_id, relation) DO UPDATE SET
                   sequence_step = excluded.sequence_step,
                   role_note = CASE WHEN excluded.role_note != '' THEN excluded.role_note ELSE idea_entities.role_note END""",
            (idea_id, entity_id, relation, int(sequence_step), str(role_note or "").strip()),
        )
    else:
        conn.execute(
            """INSERT OR IGNORE INTO idea_entities (idea_id, entity_id, relation, sequence_step, role_note)
               VALUES (?, ?, ?, ?, ?)""",
            (idea_id, entity_id, relation, int(sequence_step), str(role_note or "").strip()),
        )


def _upsert_experiment_row(conn: sqlite3.Connection, e: dict, now: str | None = None) -> None:
    ts = now or utc_now_iso()
    cash_cap = e.get("cashCap")
    conn.execute(
        """INSERT OR REPLACE INTO experiments (
            id, candidate_id, status, title, sra, test_plan, time_cap_hrs, cash_cap,
            deadline, pass_criteria, kill_criteria, outcome_notes, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
        (
            str(e.get("id") or f"exp-{uuid.uuid4().hex[:8]}"),
            str(e.get("candidateId") or ""),
            str(e.get("status") or "Queued"),
            str(e.get("title") or "Untitled Kill-Test"),
            str(e.get("sra") or ""),
            str(e.get("testPlan") or ""),
            float(e.get("timeCapHrs") or 4),
            float(cash_cap or 0),
            str(e.get("deadline") or ts[:10]),
            str(e.get("passCriteria") or ""),
            str(e.get("killCriteria") or ""),
            str(e.get("outcomeNotes") or ""),
            str(e.get("updatedAt") or ts[:10]),
        ),
    )


def _upsert_ledger_row(conn: sqlite3.Connection, tx: dict) -> None:
    inflow = tx.get("inflow")
    outflow = tx.get("outflow")
    conn.execute(
        """INSERT OR REPLACE INTO ledger (
            id, date, gate, item, inflow, outflow, liquidation_pct, notes
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
        (
            str(tx.get("id") or f"tx-{uuid.uuid4().hex[:8]}"),
            str(tx.get("date") or utc_now_iso()[:10]),
            str(tx.get("gate") or "Gate 0"),
            str(tx.get("item") or "Transaction"),
            float(inflow or 0),
            float(outflow or 0),
            float(tx.get("liquidationPct") or 0),
            str(tx.get("notes") or ""),
        ),
    )


def _existing_tables(conn: sqlite3.Connection) -> set[str]:
    return {r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()}


def _has_resources_param(cand: dict[str, Any]) -> bool:
    if "resources" in cand and isinstance(cand["resources"], dict):
        return True
    alias_keys = (
        "capexItems",
        "capex_items",
        "equipment",
        "bomItems",
        "bom_items",
        "materials",
        "workingCapitalItems",
        "working_capital_items",
        "initialInventoryItems",
    )
    return any(isinstance(cand.get(k), list) for k in alias_keys)


def _upsert_resource_row(
    conn: sqlite3.Connection,
    res_obj: dict[str, Any],
    now: str | None = None,
    *,
    replace_tags: bool = False,
    preserve_id: bool = False,
) -> str:
    ts = now or utc_now_iso()
    name = str(res_obj.get("name") or "Unnamed Resource").strip() or "Unnamed Resource"
    category = meta_loader.canonicalize_resource_category(res_obj.get("category"), default="component")
    norm_key = str(res_obj.get("normalizedKey") or "").strip() or meta_loader.normalize_resource_key(name, category)

    existing_by_key = conn.execute(
        "SELECT id FROM resources WHERE normalized_key = ?",
        (norm_key,),
    ).fetchone()
    raw_id = str(res_obj.get("resourceId") or res_obj.get("id") or "").strip()
    if existing_by_key and not (preserve_id and raw_id and str(existing_by_key["id"]) != raw_id):
        res_id = str(existing_by_key["id"])
    else:
        if preserve_id and raw_id:
            cand_id = raw_id
        else:
            cand_id = raw_id if re.match(r"^res-[a-z0-9-]+$", raw_id) else meta_loader.slugify_resource_id(name, category)
        coll = conn.execute(
            "SELECT id, normalized_key FROM resources WHERE id = ?",
            (cand_id,),
        ).fetchone()
        if coll and coll["normalized_key"] != norm_key and not preserve_id:
            res_id = meta_loader.slugify_resource_id(name, category)
            coll2 = conn.execute("SELECT id, normalized_key FROM resources WHERE id = ?", (res_id,)).fetchone()
            if coll2 and coll2["normalized_key"] != norm_key:
                digest = hashlib.sha1(norm_key.encode("utf-8")).hexdigest()[:8]
                res_id = f"{res_id[:50]}-{digest}"
        else:
            res_id = cand_id

    raw_salv_pct = res_obj.get("salvagePct")
    salv_pct_val = float(raw_salv_pct) if raw_salv_pct is not None else 50.0
    raw_salvg = res_obj.get("salvageable")
    salvageable = 1 if (bool(raw_salvg) if raw_salvg is not None else salv_pct_val > 0) else 0
    raw_uc = res_obj.get("unitCost") if res_obj.get("unitCost") is not None else res_obj.get("unit_cost")
    unit_cost = max(0.0, float(raw_uc) if raw_uc is not None else 0.0)
    spec = str(res_obj.get("spec") or "").strip()
    unit = str(res_obj.get("unit") or "pcs").strip() or "pcs"
    source_url = str(res_obj.get("sourceUrl") or res_obj.get("source_url") or "").strip()
    supplier_hint = str(res_obj.get("supplierHint") or res_obj.get("supplier_hint") or "").strip()
    notes = str(res_obj.get("notes") or "").strip()
    resource_domain = meta_loader.infer_resource_domain(
        category,
        res_obj.get("resourceDomain") or res_obj.get("resource_domain") or "",
    )
    eq_class_id = str(res_obj.get("equivalenceClassId") or res_obj.get("equivalence_class_id") or "").strip()
    is_standalone = 1 if bool(res_obj.get("isStandalone") or res_obj.get("is_standalone")) else 0
    raw_rtags = res_obj.get("tags")
    rtags_clean = _normalize_record_tags(raw_rtags)
    do_replace_rtags = bool(replace_tags or res_obj.get("replaceTags") or res_obj.get("_replaceTags") or res_obj.get("replace_tags"))
    rmeta = res_obj.get("metadata") if isinstance(res_obj.get("metadata"), dict) else {}
    created_at = str(res_obj.get("createdAt") or ts)
    updated_at = str(res_obj.get("updatedAt") or ts)

    conn.execute(
        f"""INSERT INTO resources (
            id, name, normalized_key, category, resource_domain, equivalence_class_id,
            is_standalone, tags_json, metadata_json, spec, unit, unit_cost,
            source_url, supplier_hint, salvageable, notes, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
            name = CASE WHEN resources.name = '' THEN excluded.name ELSE resources.name END,
            category = excluded.category,
            resource_domain = excluded.resource_domain,
            equivalence_class_id = CASE WHEN excluded.equivalence_class_id != '' THEN excluded.equivalence_class_id ELSE resources.equivalence_class_id END,
            is_standalone = CASE WHEN excluded.is_standalone = 1 THEN 1 ELSE resources.is_standalone END,
            tags_json = {"excluded.tags_json" if do_replace_rtags else "CASE WHEN excluded.tags_json != '[]' THEN excluded.tags_json ELSE resources.tags_json END"},
            metadata_json = CASE WHEN excluded.metadata_json != '{{}}' THEN excluded.metadata_json ELSE resources.metadata_json END,
            spec = CASE WHEN excluded.spec != '' THEN excluded.spec ELSE resources.spec END,
            unit = CASE WHEN excluded.unit != '' THEN excluded.unit ELSE resources.unit END,
            unit_cost = CASE WHEN excluded.unit_cost > 0 THEN excluded.unit_cost ELSE resources.unit_cost END,
            source_url = CASE WHEN excluded.source_url != '' THEN excluded.source_url ELSE resources.source_url END,
            supplier_hint = CASE WHEN excluded.supplier_hint != '' THEN excluded.supplier_hint ELSE resources.supplier_hint END,
            salvageable = excluded.salvageable,
            notes = CASE WHEN excluded.notes != '' THEN excluded.notes ELSE resources.notes END,
            updated_at = excluded.updated_at""",
        (
            res_id,
            name,
            norm_key,
            category,
            resource_domain,
            eq_class_id,
            is_standalone,
            json.dumps(rtags_clean, ensure_ascii=False),
            json.dumps(rmeta, ensure_ascii=False),
            spec,
            unit,
            unit_cost,
            source_url,
            supplier_hint,
            salvageable,
            notes,
            created_at,
            updated_at,
        ),
    )
    return res_id


def _sync_candidate_resources_in_conn(
    conn: sqlite3.Connection,
    idea_id: str,
    cand_or_resources: dict[str, Any],
    now: str | None = None,
    meta: dict[str, Any] | None = None,
) -> tuple[set[str], int]:
    ts = now or utc_now_iso()
    if "resources" in cand_or_resources or not any(
        k in cand_or_resources
        for k in ("capexItems", "capex_items", "equipment", "bomItems", "bom_items", "materials", "workingCapitalItems", "working_capital_items", "initialInventoryItems")
    ):
        norm = meta_loader.normalize_idea_resources(cand_or_resources, meta=meta)
    else:
        norm = meta_loader.normalize_idea_resources({"resources": cand_or_resources}, meta=meta)

    conn.execute("DELETE FROM idea_resources WHERE idea_id = ?", (idea_id,))
    upserted_ids: set[str] = set()
    link_count = 0

    groups = (
        ("capex", norm["capexItems"]),
        ("bom", norm["bomItems"]),
        ("working_capital", norm["workingCapitalItems"]),
    )
    for exp_group, items in groups:
        for sort_order, item in enumerate(items):
            res_id = _upsert_resource_row(conn, item, now=ts)
            upserted_ids.add(res_id)
            conn.execute(
                """INSERT INTO idea_resources (
                    idea_id, resource_id, expense_group, resource_type, item_name,
                    spec, qty, unit, unit_cost, line_total,
                    is_ots, salvage_pct, source_url, notes, sort_order
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (
                    idea_id,
                    res_id,
                    exp_group,
                    item["category"],
                    item["name"],
                    item["spec"],
                    float(item["qty"]),
                    item["unit"],
                    float(item["unitCost"]),
                    float(item["lineTotal"]),
                    1 if item["isOts"] else 0,
                    float(item["salvagePct"]),
                    item["sourceUrl"],
                    item["notes"],
                    int(sort_order),
                ),
            )
            link_count += 1
    return upserted_ids, link_count


def _prune_orphan_resources(conn: sqlite3.Connection) -> int:
    tables = _existing_tables(conn)
    if "resources" not in tables or "idea_resources" not in tables:
        return 0
    keep_clauses = ["SELECT DISTINCT resource_id FROM idea_resources"]
    if "idea_stage_assignments" in tables:
        keep_clauses.append("SELECT DISTINCT assignee_id FROM idea_stage_assignments WHERE assignee_type = 'resource'")
    if "entity_capabilities" in tables:
        keep_clauses.append("SELECT DISTINCT resource_id FROM entity_capabilities WHERE resource_id != ''")
    if "equivalence_members" in tables:
        keep_clauses.append("SELECT DISTINCT member_id FROM equivalence_members WHERE member_type = 'resource'")
    union_sql = " UNION ".join(keep_clauses)
    cur = conn.execute(
        f"DELETE FROM resources WHERE COALESCE(is_standalone, 0) = 0 AND id NOT IN ({union_sql})"
    )
    return int(cur.rowcount or 0)


def _list_resources_from_conn(conn: sqlite3.Connection) -> list[dict[str, Any]]:
    tables = _existing_tables(conn)
    if "resources" not in tables or "idea_resources" not in tables:
        return []

    idea_ids_by_res: dict[str, list[str]] = {}
    for row in conn.execute(
        "SELECT DISTINCT resource_id, idea_id FROM idea_resources ORDER BY idea_id ASC"
    ).fetchall():
        idea_ids_by_res.setdefault(row["resource_id"], []).append(row["idea_id"])

    providers_by_res: dict[str, set[str]] = {}
    if "entity_capabilities" in tables:
        for prow in conn.execute(
            "SELECT DISTINCT resource_id, entity_id FROM entity_capabilities WHERE resource_id != '' AND direction = 'provides'"
        ).fetchall():
            providers_by_res.setdefault(str(prow["resource_id"]), set()).add(str(prow["entity_id"]))
    ir_cols = {r["name"] for r in conn.execute("PRAGMA table_info(idea_resources)").fetchall()}
    if "provider_entity_id" in ir_cols:
        for prow in conn.execute(
            "SELECT DISTINCT resource_id, provider_entity_id FROM idea_resources WHERE provider_entity_id != ''"
        ).fetchall():
            providers_by_res.setdefault(str(prow["resource_id"]), set()).add(str(prow["provider_entity_id"]))

    rows = conn.execute(
        """SELECT r.*,
                  COUNT(DISTINCT ir.idea_id) AS dependent_count,
                  COUNT(DISTINCT CASE WHEN ir.expense_group = 'capex' THEN ir.idea_id END) AS capex_count,
                  COUNT(DISTINCT CASE WHEN ir.expense_group = 'bom' THEN ir.idea_id END) AS bom_count,
                  COUNT(DISTINCT CASE WHEN ir.expense_group = 'working_capital' THEN ir.idea_id END) AS wc_count
           FROM resources r
           LEFT JOIN idea_resources ir ON ir.resource_id = r.id
           GROUP BY r.id
           HAVING COUNT(DISTINCT ir.idea_id) > 0 OR COALESCE(r.is_standalone, 0) = 1
           ORDER BY dependent_count DESC, LOWER(r.name) ASC, r.id ASC"""
    ).fetchall()

    out: list[dict[str, Any]] = []
    for r in rows:
        rid = r["id"]
        r_keys = set(r.keys())
        dep_ids = idea_ids_by_res.get(rid, [])
        uc = float(r["unit_cost"]) if r["unit_cost"] is not None else 0.0
        fam_key, fam_name = meta_loader.canonicalize_resource_family(r["name"], r["category"])
        try:
            r_tags = json.loads(r["tags_json"] or "[]") if "tags_json" in r_keys else []
        except json.JSONDecodeError:
            r_tags = []
        try:
            r_meta = json.loads(r["metadata_json"] or "{}") if "metadata_json" in r_keys else {}
        except json.JSONDecodeError:
            r_meta = {}
        out.append({
            "id": rid,
            "name": r["name"],
            "normalizedKey": r["normalized_key"],
            "familyKey": fam_key,
            "familyName": fam_name,
            "category": r["category"],
            "resourceDomain": meta_loader.infer_resource_domain(
                r["category"],
                r["resource_domain"] if "resource_domain" in r_keys else "",
            ),
            "equivalenceClassId": str(r["equivalence_class_id"] or "") if "equivalence_class_id" in r_keys else "",
            "isStandalone": bool(r["is_standalone"]) if "is_standalone" in r_keys else False,
            "tags": r_tags if isinstance(r_tags, list) else [],
            "metadata": r_meta if isinstance(r_meta, dict) else {},
            "providerEntityIds": sorted(providers_by_res.get(rid, set())),
            "spec": r["spec"],
            "unit": r["unit"],
            "unitCost": int(uc) if uc.is_integer() else uc,
            "sourceUrl": r["source_url"],
            "supplierHint": r["supplier_hint"],
            "salvageable": bool(r["salvageable"]),
            "notes": r["notes"],
            "dependentCount": int(r["dependent_count"]),
            "dependentIdeaIds": dep_ids,
            "usageBreakdown": {
                "capexCount": int(r["capex_count"]),
                "bomCount": int(r["bom_count"]),
                "workingCapitalCount": int(r["wc_count"]),
            },
            "updatedAt": r["updated_at"],
        })
    return out


def list_resources() -> list[dict[str, Any]]:
    with _DB_LOCK:
        init_db()
        _sync_batches_if_needed()
        with get_connection() as conn:
            return _list_resources_from_conn(conn)


def _insert_seed_into_conn(conn: sqlite3.Connection, seed: dict, meta: dict[str, Any] | None = None) -> None:
    now = utc_now_iso()
    m = meta or meta_loader.load_meta_bundle()
    valid_roles, valid_relations = _valid_roles_and_relations(m)

    for k in PERSISTED_META_KEYS:
        if k in seed:
            conn.execute(
                "INSERT OR REPLACE INTO meta_kv (key, value_json, updated_at) VALUES (?, ?, ?)",
                (k, json.dumps(seed[k], ensure_ascii=False), now),
            )
    conn.execute(
        "INSERT OR REPLACE INTO meta_kv (key, value_json, updated_at) VALUES ('schemaVersion', '4', ?)",
        (now,),
    )

    active_profile = meta_loader.merge_profile(seed.get("profile"), m)
    for idx, c in enumerate(seed.get("candidates") or []):
        _upsert_idea_row(conn, c, sort_order=idx, now=now, profile=active_profile, meta=m)

    seen_entity_ids: set[str] = set()
    for ent in seed.get("ecosystemEntities") or []:
        eid = str(ent.get("id") or "").strip()
        if not eid or eid in seen_entity_ids:
            continue
        seen_entity_ids.add(eid)
        _upsert_entity_row(conn, ent, now=now, valid_roles=valid_roles)

    for b in seed.get("buyers") or []:
        bid = str(b.get("id") or "").strip()
        if not bid:
            continue
        ent_payload = {
            "id": bid,
            "name": b.get("company") or b.get("name") or "Buyer",
            "role": b.get("role") if b.get("role") in valid_roles else "Buyer",
            "location": b.get("location") or "Remote / Global",
            "corridor": b.get("corridor") or b.get("location") or "",
            "productOrReq": b.get("productOrReq") or b.get("whyFit") or "",
            "moqQty": b.get("moqQty") or "1-2 pilots",
            "priceBand": b.get("priceBand") or "TBD",
            "minUnitPrice": float(b.get("minUnitPrice") or b.get("budgetSignal") or 0),
            "leadTimeDays": float(b.get("leadTimeDays") or 14),
            "contactInfo": b.get("contactInfo") or b.get("channel") or "",
            "url": b.get("url") or "",
            "channel": b.get("channel") or "",
            "status": b.get("status") or "Not Sent",
            "painQuote": b.get("painQuote") or "",
            "budgetSignal": float(b.get("budgetSignal") or 0),
            "momTest": _norm_mom(b.get("momTest")),
            "scores": _norm_scores(b.get("scores")),
            "notes": b.get("notes") or "",
            "updatedAt": b.get("updatedAt") or now[:10],
        }
        if bid not in seen_entity_ids:
            seen_entity_ids.add(bid)
            _upsert_entity_row(conn, ent_payload, now=now, valid_roles=valid_roles)
        cid = str(b.get("candidateId") or "").strip()
        if cid:
            conn.execute(
                """INSERT OR IGNORE INTO idea_entities (idea_id, entity_id, relation, sequence_step, role_note)
                   SELECT ?, ?, ?, 4, ? WHERE EXISTS (SELECT 1 FROM ideas WHERE id = ?)""",
                (cid, bid, "buyer", str(b.get("whyFit") or "")[:180], cid),
            )

    for c in seed.get("candidates") or []:
        cid = str(c.get("id") or "").strip()
        for link in c.get("linkedEntities") or []:
            eid = str(link.get("entityId") or "").strip()
            rel = str(link.get("relation") or "supplier").lower()
            if rel not in valid_relations:
                rel = "supplier"
            step = int(link.get("sequenceStep") or 1)
            note = str(link.get("roleNote") or "")
            if cid and eid:
                conn.execute(
                    """INSERT OR IGNORE INTO idea_entities (idea_id, entity_id, relation, sequence_step, role_note)
                       SELECT ?, ?, ?, ?, ?
                       WHERE EXISTS (SELECT 1 FROM ideas WHERE id = ?)
                         AND EXISTS (SELECT 1 FROM entities WHERE id = ?)""",
                    (cid, eid, rel, step, note, cid, eid),
                )

    for n in seed.get("ideaNotes") or []:
        nid = str(n.get("id") or f"note-{uuid.uuid4().hex[:8]}")
        iid = str(n.get("ideaId") or "").strip()
        body = str(n.get("body") or "").strip()
        if iid and body:
            conn.execute(
                """INSERT OR IGNORE INTO idea_notes (id, idea_id, category, body, created_at)
                   SELECT ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM ideas WHERE id = ?)""",
                (nid, iid, str(n.get("category") or "FIELD_NOTE"), body, str(n.get("createdAt") or now), iid),
            )

    for exp in seed.get("experiments") or []:
        _upsert_experiment_row(conn, exp, now=now)

    for tx in seed.get("ledger") or []:
        _upsert_ledger_row(conn, tx)

    if isinstance(seed.get("selfGraph"), dict):
        _upsert_self_graph_row(conn, seed["selfGraph"], now=now, meta=m)
    for ev in seed.get("evidenceLedger") or []:
        if isinstance(ev, dict) and str(ev.get("claim") or "").strip():
            _upsert_evidence_row(conn, ev, now=now)
    for bet in seed.get("validationBets") or []:
        if isinstance(bet, dict) and str(bet.get("hypothesis") or "").strip():
            _upsert_validation_bet_row(conn, bet, now=now)
    for th in seed.get("thoughts") or []:
        if isinstance(th, dict) and str(th.get("title") or th.get("body") or "").strip():
            _upsert_thought_row(conn, th, now=now)
    for lk in seed.get("ideaLinks") or []:
        if isinstance(lk, dict) and lk.get("sourceId") and lk.get("targetId"):
            _upsert_idea_link_row(conn, lk, now=now)
    for eqc in seed.get("equivalenceClasses") or []:
        if isinstance(eqc, dict) and str(eqc.get("name") or "").strip():
            _upsert_equivalence_class_row(conn, eqc, now=now)
    for res_item in seed.get("resources") or []:
        if isinstance(res_item, dict) and str(res_item.get("name") or "").strip():
            if res_item.get("isStandalone") or res_item.get("is_standalone"):
                rid = _upsert_resource_row(conn, {**res_item, "isStandalone": True}, now=now)
                eq_id = str(res_item.get("equivalenceClassId") or res_item.get("equivalence_class_id") or "").strip()
                if eq_id:
                    _upsert_equivalence_member_row(conn, eq_id, "resource", rid, now=now)
    for ent in [*(seed.get("ecosystemEntities") or []), *(seed.get("entities") or [])]:
        if not isinstance(ent, dict):
            continue
        eid = str(ent.get("id") or "").strip()
        if not eid:
            continue
        if eid not in seen_entity_ids:
            seen_entity_ids.add(eid)
            _upsert_entity_row(conn, ent, now=now, valid_roles=valid_roles)
        for cap in ent.get("capabilities") or []:
            if isinstance(cap, dict) and str(cap.get("name") or "").strip():
                _upsert_entity_capability_row(conn, {**cap, "entityId": eid, "direction": "provides"}, now=now)
        for nd in ent.get("needs") or []:
            if isinstance(nd, dict) and str(nd.get("name") or "").strip():
                _upsert_entity_capability_row(conn, {**nd, "entityId": eid, "direction": "needs"}, now=now)
        for eq_id in ent.get("equivalenceClassIds") or []:
            clean_eq = str(eq_id or "").strip()
            if clean_eq:
                _upsert_equivalence_member_row(conn, clean_eq, "entity", eid, now=now)
    for sa in seed.get("stageAssignments") or []:
        if isinstance(sa, dict) and sa.get("ideaId") and sa.get("assigneeId"):
            _upsert_stage_assignment_row(conn, sa, now=now)
    for cf in seed.get("circuitFlows") or []:
        if isinstance(cf, dict) and cf.get("ideaId") and cf.get("fromNodeId") and cf.get("toNodeId"):
            _upsert_circuit_flow_row(conn, cf, now=now)
    if seed.get("canvasLayouts") is not None:
        _restore_canvas_layouts_in_conn(conn, seed.get("canvasLayouts"), now=now)
    detect_idea_dag_cycle(conn)


def _resolve_entity_id_for_upsert(
    ent: dict[str, Any],
    existing_entity_ids: set[str],
    existing_by_name_role: dict[tuple[str, str], str],
) -> str:
    if ent.get("_idExplicit"):
        return str(ent["id"])
    norm_key = meta_loader.normalize_entity_key(ent["name"], ent["role"])
    if norm_key in existing_by_name_role:
        return existing_by_name_role[norm_key]
    base_id = str(ent["id"])
    if base_id not in existing_entity_ids:
        return base_id
    digest = hashlib.sha1(f"{norm_key[0]}|{norm_key[1]}".encode()).hexdigest()[:6]
    return f"{base_id[:56].rstrip('-')}-{digest}"


def _sync_batches(conn: sqlite3.Connection, meta: dict[str, Any] | None = None) -> bool:
    """Automatic ingestion of new research/batches/*.json files."""
    now = utc_now_iso()
    m = meta or meta_loader.load_meta_bundle()
    valid_roles, valid_relations = _valid_roles_and_relations(m)
    active_profile = _get_active_profile_from_conn(conn, m)

    merged_aliases = _get_merged_aliases(conn, m)
    deferred_links: list[tuple[str, str, str, int, str, bool]] = []
    deferred_entity_idea_links: list[tuple[str, str, str, int]] = []

    existing_ids = {r["id"] for r in conn.execute("SELECT id FROM ideas").fetchall()}
    existing_titles = {
        meta_loader.normalize_title(r["name"] or "")
        for r in conn.execute("SELECT name FROM ideas").fetchall()
    }
    ent_rows = conn.execute("SELECT id, name, role FROM entities").fetchall()
    existing_entity_ids = {r["id"] for r in ent_rows}
    entity_roles = {r["id"]: r["role"] for r in ent_rows}
    existing_by_name_role = {
        meta_loader.normalize_entity_key(r["name"], r["role"]): r["id"]
        for r in ent_rows
    }

    ing_row = conn.execute("SELECT value_json FROM meta_kv WHERE key = 'ingested_batch_files'").fetchone()
    ingested_files = set(json.loads(ing_row["value_json"])) if ing_row else set()
    changed_batches = False

    if BATCHES_DIR.exists():
        max_ord_row = conn.execute("SELECT COALESCE(MAX(sort_order), 0) FROM ideas").fetchone()
        next_ord = int(max_ord_row[0]) + 1
        for bfile in sorted(BATCHES_DIR.glob("*.json")):
            if bfile.name in ingested_files:
                continue
            try:
                payload = json.loads(bfile.read_text(encoding="utf-8"))
            except Exception:
                continue

            if isinstance(payload, dict):
                pe = payload.get("entities")
                pc = payload.get("candidates")
                pl = payload.get("links")
                raw_entities: list[Any] = pe if isinstance(pe, list) else []
                raw_cands: list[Any] = pc if isinstance(pc, list) else []
                raw_links: list[Any] = pl if isinstance(pl, list) else []
            elif isinstance(payload, list):
                raw_entities = []
                raw_cands = payload
                raw_links = []
            else:
                continue

            for raw_ent in raw_entities:
                ent, err = meta_loader.sanitize_entity(raw_ent, meta=m)
                if err or ent is None:
                    continue
                eid = _resolve_entity_id_for_upsert(ent, existing_entity_ids, existing_by_name_role)
                ent["id"] = eid
                _upsert_entity_row(conn, ent, now=now, valid_roles=valid_roles)
                existing_entity_ids.add(eid)
                entity_roles[eid] = ent["role"]
                existing_by_name_role[meta_loader.normalize_entity_key(ent["name"], ent["role"])] = eid
                rel = ent["role"].lower()
                if rel not in valid_relations:
                    rel = "supplier"
                step = 4 if rel in ("buyer", "integrator") else 1 if rel == "distributor" else 2
                for iid in ent.get("linkedIdeaIds") or []:
                    target_iid = _resolve_alias_target(iid, merged_aliases)
                    deferred_entity_idea_links.append((target_iid, eid, rel, step))

            for raw_c in raw_cands:
                if not isinstance(raw_c, dict):
                    continue
                cid = str(raw_c.get("id") or "").strip()
                norm_t = meta_loader.normalize_title(str(raw_c.get("name") or ""))
                if not cid:
                    continue
                if cid in merged_aliases:
                    surv_id = _resolve_alias_target(cid, merged_aliases)
                    cand_obj = dict(raw_c)
                    if not isinstance(cand_obj.get("dossier"), dict):
                        cand_obj["dossier"] = {}
                    explicit_cand_links = cand_obj.get("linkedEntities")
                    if isinstance(explicit_cand_links, list) and explicit_cand_links:
                        for lk in explicit_cand_links:
                            if not isinstance(lk, dict):
                                continue
                            eid = str(lk.get("entityId") or "").strip()
                            rel = str(lk.get("relation") or "supplier").lower()
                            if rel not in valid_relations:
                                rel = "supplier"
                            if eid:
                                deferred_links.append((surv_id, eid, rel, int(lk.get("sequenceStep") or 1), str(lk.get("roleNote") or ""), False))
                    else:
                        for eid, rel, step, note in meta_loader.infer_links_and_sequence(cand_obj, m):
                            deferred_links.append((surv_id, eid, rel, step, note, False))
                    continue
                if cid in existing_ids or (norm_t and norm_t in existing_titles):
                    continue
                cand_obj = dict(raw_c)
                if not isinstance(cand_obj.get("dossier"), dict):
                    cand_obj["dossier"] = {}
                inferred_links = meta_loader.infer_links_and_sequence(cand_obj, m)
                _upsert_idea_row(conn, cand_obj, sort_order=next_ord, now=now, profile=active_profile, meta=m)
                if _has_resources_param(cand_obj):
                    _sync_candidate_resources_in_conn(conn, cid, cand_obj, now=now, meta=m)
                existing_ids.add(cid)
                if norm_t:
                    existing_titles.add(norm_t)
                next_ord += 1

                explicit_cand_links = cand_obj.get("linkedEntities")
                if isinstance(explicit_cand_links, list) and explicit_cand_links:
                    for lk in explicit_cand_links:
                        if not isinstance(lk, dict):
                            continue
                        eid = str(lk.get("entityId") or "").strip()
                        rel = str(lk.get("relation") or "supplier").lower()
                        if rel not in valid_relations:
                            rel = "supplier"
                        step = int(lk.get("sequenceStep") or 1)
                        note = str(lk.get("roleNote") or "")
                        if eid:
                            deferred_links.append((cid, eid, rel, step, note, True))
                else:
                    for eid, rel, step, note in inferred_links:
                        deferred_links.append((cid, eid, rel, step, note, False))

            for raw_lk in raw_links:
                lk, err = meta_loader.sanitize_link(raw_lk, meta=m)
                if err or lk is None:
                    continue
                iid = _resolve_alias_target(lk["ideaId"], merged_aliases)
                eid = lk["entityId"]
                deferred_links.append((iid, eid, lk["relation"], lk["sequenceStep"], lk["roleNote"], True))

            ingested_files.add(bfile.name)
            changed_batches = True

    for iid, eid, rel, step, note, overwrite in deferred_links:
        target_iid = _resolve_alias_target(iid, merged_aliases)
        if target_iid in existing_ids and eid in existing_entity_ids:
            eff_rel = rel or entity_roles.get(eid, "Supplier").lower()
            if eff_rel not in valid_relations:
                eff_rel = "supplier"
            _upsert_link_row(conn, target_iid, eid, eff_rel, step, note, overwrite=overwrite)

    for iid, eid, rel, step in deferred_entity_idea_links:
        target_iid = _resolve_alias_target(iid, merged_aliases)
        if target_iid in existing_ids and eid in existing_entity_ids:
            _upsert_link_row(conn, target_iid, eid, rel, step, "", overwrite=False)

    if changed_batches:
        conn.execute(
            "INSERT OR REPLACE INTO meta_kv (key, value_json, updated_at) VALUES ('ingested_batch_files', ?, ?)",
            (json.dumps(sorted(ingested_files)), now),
        )
    return changed_batches


def _atomic_write_text(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(prefix=f".{path.name}.", suffix=".tmp", dir=str(path.parent))
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            fh.write(text)
            fh.flush()
            os.fsync(fh.fileno())
        os.replace(tmp_name, path)
    except Exception:
        try:
            os.unlink(tmp_name)
        except OSError:
            pass
        raise


def _batches_signature() -> tuple[tuple[str, int, int], ...]:
    if not BATCHES_DIR.exists():
        return ()
    sig: list[tuple[str, int, int]] = []
    for bfile in sorted(BATCHES_DIR.glob("*.json")):
        try:
            st = bfile.stat()
            sig.append((bfile.name, int(st.st_mtime_ns), int(st.st_size)))
        except OSError:
            continue
    return tuple(sig)


def _restore_from_snapshot(conn: sqlite3.Connection, snap: dict, meta: dict[str, Any] | None = None) -> None:
    now = utc_now_iso()
    m = meta or meta_loader.load_meta_bundle()
    valid_roles, valid_relations = _valid_roles_and_relations(m)

    for k in (*PERSISTED_META_KEYS, "ingested_batch_files", "merged_idea_aliases"):
        if k in snap:
            conn.execute(
                "INSERT OR REPLACE INTO meta_kv (key, value_json, updated_at) VALUES (?, ?, ?)",
                (k, json.dumps(snap[k], ensure_ascii=False), now),
            )
    merged_aliases = _get_merged_aliases(conn, m)
    active_profile = meta_loader.merge_profile(snap.get("profile"), m)
    for res in snap.get("resources") or []:
        if isinstance(res, dict) and res.get("name"):
            _upsert_resource_row(conn, res, now=now)
    for ent in snap.get("entities") or []:
        _upsert_entity_row(conn, ent, now=now, valid_roles=valid_roles)
    for idx, c in enumerate(snap.get("candidates") or []):
        cid = str(c.get("id") or "").strip()
        if cid and cid not in merged_aliases:
            _upsert_idea_row(conn, c, sort_order=idx, now=now, profile=active_profile, meta=m)
            if isinstance(c.get("resources"), dict):
                _sync_candidate_resources_in_conn(conn, cid, c["resources"], now=now, meta=m)
    _prune_orphan_resources(conn)
    for c in snap.get("candidates") or []:
        cid = _resolve_alias_target(str(c.get("id") or "").strip(), merged_aliases)
        for lk in c.get("linkedEntities") or []:
            eid = str(lk.get("entityId") or "").strip()
            rel = str(lk.get("relation") or "supplier").lower()
            if rel not in valid_relations:
                rel = "supplier"
            if cid and eid:
                conn.execute(
                    """INSERT OR IGNORE INTO idea_entities (idea_id, entity_id, relation, sequence_step, role_note)
                       SELECT ?, ?, ?, ?, ?
                       WHERE EXISTS (SELECT 1 FROM ideas WHERE id = ?)
                         AND EXISTS (SELECT 1 FROM entities WHERE id = ?)""",
                    (cid, eid, rel, int(lk.get("sequenceStep") or 1), str(lk.get("roleNote") or ""), cid, eid),
                )
    for n in snap.get("ideaNotes") or []:
        nid = str(n.get("id") or f"note-{uuid.uuid4().hex[:8]}")
        iid = _resolve_alias_target(str(n.get("ideaId") or "").strip(), merged_aliases)
        body = str(n.get("body") or "").strip()
        if iid and body:
            conn.execute(
                """INSERT OR IGNORE INTO idea_notes (id, idea_id, category, body, created_at)
                   SELECT ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM ideas WHERE id = ?)""",
                (nid, iid, str(n.get("category") or "FIELD_NOTE"), body, str(n.get("createdAt") or now), iid),
            )
    for exp in snap.get("experiments") or []:
        _upsert_experiment_row(conn, exp, now=now)
    for tx in snap.get("ledger") or []:
        _upsert_ledger_row(conn, tx)
    for b in snap.get("beliefUpdates") or []:
        if isinstance(b, dict) and str(b.get("rawObservation") or "").strip():
            bid = str(b.get("id") or f"belief-{uuid.uuid4().hex[:8]}")
            stype = str(b.get("sourceType") or "field_surprise").strip().lower()
            if stype not in VALID_BELIEF_SOURCE_TYPES:
                stype = "field_surprise"
            conn.execute(
                """INSERT OR IGNORE INTO belief_updates (
                    id, date, source_type, raw_observation, challenged_assumption,
                    rule_change_proposed, linked_idea_id, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
                (
                    bid,
                    str(b.get("date") or now[:10]),
                    stype,
                    str(b.get("rawObservation") or "").strip(),
                    str(b.get("challengedAssumption") or "").strip(),
                    str(b.get("ruleChangeProposed") or "").strip(),
                    _resolve_alias_target(str(b.get("linkedIdeaId") or "").strip(), merged_aliases),
                    str(b.get("createdAt") or now),
                ),
            )
    for run in snap.get("agentRuns") or []:
        if isinstance(run, dict) and str(run.get("action") or "").strip():
            rid = str(run.get("id") or f"run-{uuid.uuid4().hex[:10]}")
            actor = normalize_actor(run.get("actor"), default="founder")
            details = run.get("details")
            details_json = json.dumps(details if details is not None else {}, ensure_ascii=False)
            conn.execute(
                """INSERT OR IGNORE INTO agent_runs (
                    id, actor, action, dry_run, affected_count, summary, details_json, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
                (
                    rid,
                    actor,
                    str(run.get("action") or "").strip(),
                    1 if run.get("dryRun") else 0,
                    int(run.get("affectedCount") or 0),
                    str(run.get("summary") or "").strip(),
                    details_json,
                    str(run.get("createdAt") or now),
                ),
            )
    if isinstance(snap.get("selfGraph"), dict):
        _upsert_self_graph_row(conn, snap["selfGraph"], now=now, meta=m)
    for ev in snap.get("evidenceLedger") or []:
        if isinstance(ev, dict) and str(ev.get("claim") or "").strip():
            _upsert_evidence_row(conn, ev, now=now)
    for bet in snap.get("validationBets") or []:
        if isinstance(bet, dict) and str(bet.get("hypothesis") or "").strip():
            _upsert_validation_bet_row(conn, bet, now=now)
    for th in snap.get("thoughts") or []:
        if isinstance(th, dict) and str(th.get("title") or th.get("body") or "").strip():
            _upsert_thought_row(conn, th, now=now)
    for lk in snap.get("ideaLinks") or []:
        if isinstance(lk, dict) and lk.get("sourceId") and lk.get("targetId"):
            _upsert_idea_link_row(conn, lk, now=now)
    for eqc in snap.get("equivalenceClasses") or []:
        if isinstance(eqc, dict) and str(eqc.get("name") or "").strip():
            _upsert_equivalence_class_row(conn, eqc, now=now, skip_cycle_check=True)
    for res_item in snap.get("resources") or []:
        if isinstance(res_item, dict) and str(res_item.get("name") or "").strip():
            if res_item.get("isStandalone") or res_item.get("is_standalone"):
                rid = _upsert_resource_row(conn, {**res_item, "isStandalone": True}, now=now)
                eq_id = str(res_item.get("equivalenceClassId") or res_item.get("equivalence_class_id") or "").strip()
                if eq_id:
                    _upsert_equivalence_member_row(conn, eq_id, "resource", rid, now=now, skip_cycle_check=True)
    for ent in [*(snap.get("ecosystemEntities") or []), *(snap.get("entities") or [])]:
        if not isinstance(ent, dict):
            continue
        eid = str(ent.get("id") or "").strip()
        if not eid:
            continue
        for cap in ent.get("capabilities") or []:
            if isinstance(cap, dict) and str(cap.get("name") or "").strip():
                _upsert_entity_capability_row(conn, {**cap, "entityId": eid, "direction": "provides"}, now=now)
        for nd in ent.get("needs") or []:
            if isinstance(nd, dict) and str(nd.get("name") or "").strip():
                _upsert_entity_capability_row(conn, {**nd, "entityId": eid, "direction": "needs"}, now=now)
        for eq_id in ent.get("equivalenceClassIds") or []:
            clean_eq = str(eq_id or "").strip()
            if clean_eq:
                _upsert_equivalence_member_row(conn, clean_eq, "entity", eid, now=now, skip_cycle_check=True)
    for sa in snap.get("stageAssignments") or []:
        if isinstance(sa, dict) and sa.get("ideaId") and sa.get("assigneeId"):
            _upsert_stage_assignment_row(conn, sa, now=now, skip_cycle_check=True)
    for cf in snap.get("circuitFlows") or []:
        if isinstance(cf, dict) and cf.get("ideaId") and cf.get("fromNodeId") and cf.get("toNodeId"):
            _upsert_circuit_flow_row(conn, cf, now=now, skip_cycle_check=True)
    if snap.get("canvasLayouts") is not None:
        _restore_canvas_layouts_in_conn(conn, snap.get("canvasLayouts"), now=now)
    detect_idea_dag_cycle(conn)
    if isinstance(snap.get("autopilotConfig"), dict):
        conn.execute(
            "INSERT OR REPLACE INTO meta_kv (key, value_json, updated_at) VALUES ('autopilot_config', ?, ?)",
            (json.dumps(_normalize_autopilot_config(snap["autopilotConfig"]), ensure_ascii=False), now),
        )


def init_db() -> None:
    global _LAST_BATCH_SIG, _INITIALIZED_DB_KEY
    with _DB_LOCK:
        cur_id = _current_db_identity()
        if cur_id is not None and cur_id == _INITIALIZED_DB_KEY:
            return
        should_export = False
        meta = meta_loader.load_meta_bundle()
        with get_connection() as conn:
            conn.execute("PRAGMA journal_mode = WAL;")
            conn.executescript(SCHEMA_SQL)
            added_cols = _ensure_additive_columns(conn)
            row = conn.execute("SELECT COUNT(*) AS cnt FROM ideas").fetchone()
            kv_cnt = conn.execute("SELECT COUNT(*) AS cnt FROM meta_kv").fetchone()
            if int(row["cnt"]) == 0 and int(kv_cnt["cnt"]) == 0:
                restored = False
                if SNAPSHOT_PATH.exists():
                    try:
                        snap = json.loads(SNAPSHOT_PATH.read_text(encoding="utf-8"))
                        if isinstance(snap, dict) and snap.get("candidates"):
                            conn.execute("SAVEPOINT restore_snap")
                            try:
                                _restore_from_snapshot(conn, snap, meta=meta)
                            except Exception:
                                conn.execute("ROLLBACK TO SAVEPOINT restore_snap")
                                conn.execute("RELEASE SAVEPOINT restore_snap")
                                raise
                            conn.execute("RELEASE SAVEPOINT restore_snap")
                            restored = True
                    except Exception:
                        restored = False
                if not restored:
                    seed = _load_seed_from_json(meta=meta)
                    _insert_seed_into_conn(conn, seed, meta=meta)
                should_export = True
            changed = _sync_batches(conn, meta=meta)
            backfilled = _backfill_idea_classifications(conn, meta=meta)
            prov_backfilled = _backfill_data_provenance(conn, force_infer=False)
            _LAST_BATCH_SIG = _batches_signature()
            conn.commit()
            if added_cols or changed or backfilled or prov_backfilled or should_export or not SNAPSHOT_PATH.exists():
                export_snapshot(conn)
        _INITIALIZED_DB_KEY = _current_db_identity()


def _sync_batches_if_needed() -> None:
    global _LAST_BATCH_SIG
    cur_sig = _batches_signature()
    if cur_sig == _LAST_BATCH_SIG:
        return
    with _DB_LOCK:
        meta = meta_loader.load_meta_bundle()
        with get_connection() as conn:
            changed = _sync_batches(conn, meta=meta)
            backfilled = _backfill_idea_classifications(conn, meta=meta)
            _LAST_BATCH_SIG = cur_sig
            conn.commit()
            if changed or backfilled:
                export_snapshot(conn)


def export_snapshot(conn: sqlite3.Connection | None = None, path: Path | None = None) -> Path:
    target_path = path if path is not None else SNAPSHOT_PATH
    with _DB_LOCK:
        if conn is None:
            with get_connection() as own_conn:
                snap = _read_state_from_conn(own_conn, include_internal_meta=True)
        else:
            snap = _read_state_from_conn(conn, include_internal_meta=True)
        snap["snapshotExportedAt"] = utc_now_iso()
        _atomic_write_text(target_path, json.dumps(snap, ensure_ascii=False, indent=2) + "\n")
        return target_path


def _row_to_entity(
    row: sqlite3.Row,
    linked_ids: list[str] | None = None,
    *,
    capabilities: list[dict[str, Any]] | None = None,
    needs: list[dict[str, Any]] | None = None,
    equivalence_class_ids: list[str] | None = None,
    stage_assignments: list[dict[str, Any]] | None = None,
) -> dict:
    r_keys = set(row.keys())
    try:
        tags = json.loads(row["tags_json"] or "[]") if "tags_json" in r_keys else []
    except json.JSONDecodeError:
        tags = []
    try:
        meta_obj = json.loads(row["metadata_json"] or "{}") if "metadata_json" in r_keys else {}
    except json.JSONDecodeError:
        meta_obj = {}
    return {
        "id": row["id"],
        "name": row["name"],
        "role": row["role"],
        "entityKind": str(row["entity_kind"] or "organization") if "entity_kind" in r_keys else "organization",
        "tags": tags if isinstance(tags, list) else [],
        "metadata": meta_obj if isinstance(meta_obj, dict) else {},
        "location": row["location"],
        "corridor": row["corridor"],
        "productOrReq": row["product_or_req"],
        "moqQty": row["moq_qty"],
        "priceBand": row["price_band"],
        "minUnitPrice": row["min_unit_price"],
        "leadTimeDays": row["lead_time_days"],
        "contactInfo": row["contact_info"],
        "url": row["url"],
        "channel": row["channel"],
        "status": row["status"],
        "painQuote": row["pain_quote"],
        "budgetSignal": row["budget_signal"],
        "momTest": json.loads(row["mom_test_json"] or "{}"),
        "scores": json.loads(row["scores_json"] or "{}"),
        "notes": row["notes"],
        "updatedAt": row["updated_at"],
        "linkedIdeaIds": linked_ids if linked_ids is not None else [],
        "capabilities": capabilities if capabilities is not None else [],
        "needs": needs if needs is not None else [],
        "equivalenceClassIds": equivalence_class_ids if equivalence_class_ids is not None else [],
        "stageAssignments": stage_assignments if stage_assignments is not None else [],
    }


def get_stats() -> dict:
    with _DB_LOCK:
        init_db()
        _sync_batches_if_needed()
        with get_connection() as conn:
            tables = _existing_tables(conn)
            has_res = "resources" in tables and "idea_resources" in tables
            has_beliefs = "belief_updates" in tables
            has_runs = "agent_runs" in tables
            has_ev = "evidence_ledger" in tables
            has_bets = "validation_bets" in tables
            idea_cols = {r["name"] for r in conn.execute("PRAGMA table_info(ideas)").fetchall()}
            prov_counts = {"ai_ballpark": 0, "url_scraped": 0, "vendor_quote": 0, "buyer_confirmed": 0}
            if "data_provenance" in idea_cols:
                for pr in conn.execute("SELECT COALESCE(NULLIF(LOWER(data_provenance), ''), 'ai_ballpark') AS dp, COUNT(*) AS cnt FROM ideas GROUP BY dp").fetchall():
                    dp = pr["dp"] if pr["dp"] in prov_counts else "ai_ballpark"
                    prov_counts[dp] += int(pr["cnt"])
            killed_cnt = 0
            if "opp_status" in idea_cols:
                killed_cnt = int(
                    conn.execute(
                        "SELECT COUNT(*) FROM ideas WHERE LOWER(COALESCE(opp_status, '')) = 'killed' OR LOWER(COALESCE(review_status, '')) = 'dismissed'"
                    ).fetchone()[0]
                )
            return {
                "ideasCount": int(conn.execute("SELECT COUNT(*) FROM ideas").fetchone()[0]),
                "entitiesCount": int(conn.execute("SELECT COUNT(*) FROM entities").fetchone()[0]),
                "notesCount": int(conn.execute("SELECT COUNT(*) FROM idea_notes").fetchone()[0]),
                "linksCount": int(conn.execute("SELECT COUNT(*) FROM idea_entities").fetchone()[0]),
                "resourcesCount": int(conn.execute("SELECT COUNT(*) FROM resources").fetchone()[0]) if has_res else 0,
                "ideaResourceLinksCount": int(conn.execute("SELECT COUNT(*) FROM idea_resources").fetchone()[0]) if has_res else 0,
                "itemizedIdeasCount": int(conn.execute("SELECT COUNT(DISTINCT idea_id) FROM idea_resources").fetchone()[0]) if has_res else 0,
                "beliefUpdatesCount": int(conn.execute("SELECT COUNT(*) FROM belief_updates").fetchone()[0]) if has_beliefs else 0,
                "agentRunsCount": int(conn.execute("SELECT COUNT(*) FROM agent_runs").fetchone()[0]) if has_runs else 0,
                "evidenceCount": int(conn.execute("SELECT COUNT(*) FROM evidence_ledger").fetchone()[0]) if has_ev else 0,
                "contradictionsCount": int(conn.execute("SELECT COUNT(*) FROM evidence_ledger WHERE confidence = 'Contradicted'").fetchone()[0]) if has_ev else 0,
                "validationBetsCount": int(conn.execute("SELECT COUNT(*) FROM validation_bets").fetchone()[0]) if has_bets else 0,
                "thoughtsCount": int(conn.execute("SELECT COUNT(*) FROM thoughts").fetchone()[0]) if "thoughts" in tables else 0,
                "ideaLinksCount": int(conn.execute("SELECT COUNT(*) FROM idea_links").fetchone()[0]) if "idea_links" in tables else 0,
                "equivalenceClassesCount": int(conn.execute("SELECT COUNT(*) FROM equivalence_classes").fetchone()[0]) if "equivalence_classes" in tables else 0,
                "capabilitiesCount": int(conn.execute("SELECT COUNT(*) FROM entity_capabilities WHERE direction = 'provides'").fetchone()[0]) if "entity_capabilities" in tables else 0,
                "needsCount": int(conn.execute("SELECT COUNT(*) FROM entity_capabilities WHERE direction = 'needs'").fetchone()[0]) if "entity_capabilities" in tables else 0,
                "stageAssignmentsCount": int(conn.execute("SELECT COUNT(*) FROM idea_stage_assignments").fetchone()[0]) if "idea_stage_assignments" in tables else 0,
                "circuitFlowsCount": int(conn.execute("SELECT COUNT(*) FROM circuit_flows").fetchone()[0]) if "circuit_flows" in tables else 0,
                "standaloneResourcesCount": int(conn.execute("SELECT COUNT(*) FROM resources WHERE COALESCE(is_standalone, 0) = 1").fetchone()[0]) if has_res else 0,
                "killedOpportunitiesCount": killed_cnt,
                "provenanceCounts": prov_counts,
                **(_queue_counts_for_stats(conn) if "research_jobs" in tables else {
                    "queuedJobsCount": 0,
                    "runningJobsCount": 0,
                    "completedJobsCount": 0,
                    "failedJobsCount": 0,
                    "unreadAlertsCount": 0,
                }),
            }


def _hydrate_meta_precedence(state: dict[str, Any], meta: dict[str, Any]) -> None:
    coherence_rules = meta.get("coherenceRules", {})
    for static_key in STATIC_COHERENCE_KEYS:
        state[static_key] = list(coherence_rules.get(static_key, []))

    state["profile"] = meta_loader.merge_profile(state.get("profile"), meta)

    raw_persisted = state.get("coherenceAudit")
    persisted_list: list[Any] = raw_persisted if isinstance(raw_persisted, list) else []
    persisted_by_id = {
        str(item.get("id")): item
        for item in persisted_list
        if isinstance(item, dict) and item.get("id")
    }
    merged_audit = []
    for item in coherence_rules.get("coherenceAudit", []):
        cid = item["id"]
        saved = persisted_by_id.get(cid, {})
        merged_audit.append({
            "id": cid,
            "title": item["title"],
            "category": item["category"],
            "status": saved.get("status") or item.get("defaultStatus", "OPEN"),
            "tension": item["tension"],
            "requiredProof": item["requiredProof"],
            "resolutionNote": saved.get("resolutionNote", item.get("defaultResolutionNote", "")),
        })
    state["coherenceAudit"] = merged_audit


def _read_state_from_conn(conn: sqlite3.Connection, include_internal_meta: bool = False) -> dict:
    meta = meta_loader.load_meta_bundle()
    state: dict[str, Any] = {}
    for r in conn.execute("SELECT key, value_json FROM meta_kv").fetchall():
        if not include_internal_meta and r["key"] in ("ingested_batch_files", "merged_idea_aliases", "data_provenance_migrated_v1"):
            continue
        if r["key"] in STATIC_COHERENCE_KEYS:
            continue
        try:
            state[r["key"]] = json.loads(r["value_json"])
        except json.JSONDecodeError:
            pass

    _hydrate_meta_precedence(state, meta)
    active_profile = state["profile"]

    links_rows = conn.execute(
        "SELECT idea_id, entity_id, relation, sequence_step, role_note FROM idea_entities ORDER BY sequence_step ASC, entity_id ASC"
    ).fetchall()
    links_by_idea: dict[str, list[dict]] = {}
    idea_ids_by_entity: dict[str, list[str]] = {}
    for lr in links_rows:
        item = {
            "ideaId": lr["idea_id"],
            "entityId": lr["entity_id"],
            "relation": lr["relation"],
            "sequenceStep": lr["sequence_step"],
            "roleNote": lr["role_note"],
        }
        links_by_idea.setdefault(lr["idea_id"], []).append(item)
        idea_ids_by_entity.setdefault(lr["entity_id"], [])
        if lr["idea_id"] not in idea_ids_by_entity[lr["entity_id"]]:
            idea_ids_by_entity[lr["entity_id"]].append(lr["idea_id"])

    notes_rows = conn.execute(
        "SELECT id, idea_id, category, body, created_at FROM idea_notes ORDER BY created_at DESC"
    ).fetchall()
    idea_notes = [
        {
            "id": nr["id"],
            "ideaId": nr["idea_id"],
            "category": nr["category"],
            "body": nr["body"],
            "createdAt": nr["created_at"],
        }
        for nr in notes_rows
    ]

    tables = _existing_tables(conn)
    has_res_tables = "resources" in tables and "idea_resources" in tables
    resources_by_idea: dict[str, dict[str, list[dict[str, Any]]]] = {}
    if has_res_tables:
        ir_rows = conn.execute(
            """SELECT ir.*, r.normalized_key, r.supplier_hint
               FROM idea_resources ir
               LEFT JOIN resources r ON r.id = ir.resource_id
               ORDER BY ir.idea_id ASC, ir.expense_group ASC, ir.sort_order ASC"""
        ).fetchall()
        grp_map = {
            "capex": "capexItems",
            "bom": "bomItems",
            "working_capital": "workingCapitalItems",
        }
        for ir in ir_rows:
            iid = ir["idea_id"]
            bucket = resources_by_idea.setdefault(
                iid,
                {"capexItems": [], "bomItems": [], "workingCapitalItems": []},
            )
            g_key = grp_map.get(ir["expense_group"], "bomItems")
            qty_v = float(ir["qty"]) if ir["qty"] is not None else 1.0
            uc_v = float(ir["unit_cost"]) if ir["unit_cost"] is not None else 0.0
            lt_v = float(ir["line_total"]) if ir["line_total"] is not None else 0.0
            salv_v = float(ir["salvage_pct"]) if ir["salvage_pct"] is not None else 50.0
            bucket[g_key].append({
                "resourceId": ir["resource_id"],
                "normalizedKey": ir["normalized_key"] or meta_loader.normalize_resource_key(ir["item_name"], ir["resource_type"]),
                "name": ir["item_name"],
                "category": ir["resource_type"],
                "spec": ir["spec"],
                "qty": int(qty_v) if qty_v.is_integer() else qty_v,
                "unit": ir["unit"],
                "unitCost": int(uc_v) if uc_v.is_integer() else uc_v,
                "lineTotal": round(lt_v),
                "isOts": bool(ir["is_ots"]) if ir["is_ots"] is not None else True,
                "salvagePct": int(salv_v) if salv_v.is_integer() else salv_v,
                "sourceUrl": ir["source_url"],
                "supplierHint": ir["supplier_hint"] or "",
                "notes": ir["notes"],
            })

    vendor_quote_idea_ids = {
        r["idea_id"]
        for r in conn.execute(
            "SELECT DISTINCT idea_id FROM idea_notes WHERE UPPER(category) = 'VENDOR_QUOTE'"
        ).fetchall()
    }
    candidates = []
    for r in conn.execute("SELECT * FROM ideas ORDER BY sort_order ASC, created_at DESC").fetchall():
        r_keys = set(r.keys())
        raw_kind = r["idea_kind"] if "idea_kind" in r_keys and r["idea_kind"] else ("meta" if str(r["id"]).startswith("meta-") else "product")
        idea_kind = raw_kind if raw_kind in ("product", "meta") else "product"
        try:
            stored_reasons = json.loads(r["limit_reasons_json"] or "[]") if "limit_reasons_json" in r_keys else []
            if not isinstance(stored_reasons, list):
                stored_reasons = []
        except json.JSONDecodeError:
            stored_reasons = []
        parsed_sources = json.loads(r["sources_json"] or "[]")
        if "data_provenance" in r_keys and str(r["data_provenance"] or "").strip():
            data_prov = meta_loader.normalize_data_provenance(r["data_provenance"], default="ai_ballpark")
        elif r["id"] in vendor_quote_idea_ids:
            data_prov = "vendor_quote"
        elif meta_loader.has_source_urls(parsed_sources):
            data_prov = "url_scraped"
        else:
            data_prov = "ai_ballpark"

        cand: dict[str, Any] = {
            "id": r["id"],
            "name": r["name"],
            "ideaKind": idea_kind,
            "track": r["track"],
            "reviewStatus": r["review_status"],
            "parametricCell": r["parametric_cell"],
            "timeToCash": r["time_to_cash"],
            "whatItIs": r["what_it_is"],
            "buyer": r["buyer"],
            "competitors": r["competitors"],
            "demandSupply": r["demand_supply"],
            "blackbox": r["blackbox"],
            "moat": r["moat"],
            "sra": r["sra"],
            "riskCatch": r["risk_catch"],
            "deskPriceVerified": bool(r["desk_price_verified"]),
            "dataProvenance": data_prov,
            "sources": parsed_sources,
            "knockouts": json.loads(r["knockouts_json"] or "{}"),
            "flags": json.loads(r["flags_json"] or "{}"),
            "scores": json.loads(r["scores_json"] or "{}"),
            "econ": json.loads(r["econ_json"] or "{}"),
            "dossier": json.loads(r["dossier_json"] or "{}"),
            "linkedEntities": links_by_idea.get(r["id"], []),
            "outOfLimits": "EXPLICIT_OUT_OF_LIMITS" in stored_reasons,
            "limitReasons": stored_reasons,
        }
        limit_status, limit_reasons = meta_loader.classify_limit_status(cand, profile=active_profile, meta=meta)
        cand["limitStatus"] = limit_status
        cand["limitReasons"] = limit_reasons
        cand["outOfLimits"] = "EXPLICIT_OUT_OF_LIMITS" in limit_reasons
        try:
            stored_tags = json.loads(r["tags_json"] or "[]") if "tags_json" in r_keys else []
            if not isinstance(stored_tags, list):
                stored_tags = []
        except json.JSONDecodeError:
            stored_tags = []
        stored_sc = (r["semantic_cluster"] or "") if "semantic_cluster" in r_keys else ""
        if not stored_tags or not stored_sc:
            derived_tags, derived_sc = meta_loader.derive_tags_and_cluster(
                cand,
                eval_info={"limitStatus": limit_status, "limitReasons": limit_reasons},
                meta=meta,
            )
            if not stored_tags:
                stored_tags = derived_tags
            if not stored_sc:
                stored_sc = derived_sc
        cand["tags"] = stored_tags
        cand["semanticCluster"] = stored_sc
        rev_st = str(cand.get("reviewStatus") or "inbox").lower()
        raw_opp_st = str(r["opp_status"] or "").strip().lower() if "opp_status" in r_keys else ""
        if raw_opp_st in ("exploring", "validating", "active", "killed"):
            cand["oppStatus"] = raw_opp_st
        elif rev_st == "dismissed":
            cand["oppStatus"] = "killed"
        elif rev_st == "shortlisted":
            cand["oppStatus"] = "validating"
        else:
            cand["oppStatus"] = "exploring"
        try:
            cand["killCriteria"] = json.loads(r["kill_criteria_json"] or "[]") if "kill_criteria_json" in r_keys else []
        except json.JSONDecodeError:
            cand["killCriteria"] = []
        cand["killReason"] = str(r["kill_reason"] or "") if "kill_reason" in r_keys else ""
        try:
            cand["requiredWeeklyHours"] = float(r["required_weekly_hours"]) if ("required_weekly_hours" in r_keys and r["required_weekly_hours"] is not None) else 15.0
        except (TypeError, ValueError):
            cand["requiredWeeklyHours"] = 15.0
        try:
            cand["paybackDays"] = int(r["payback_days"]) if ("payback_days" in r_keys and r["payback_days"] is not None) else int(meta_loader.parse_time_to_cash_days(cand.get("timeToCash")))
        except (TypeError, ValueError):
            cand["paybackDays"] = 45
        try:
            cand["leverageTags"] = json.loads(r["leverage_tags_json"] or "[]") if "leverage_tags_json" in r_keys else []
        except json.JSONDecodeError:
            cand["leverageTags"] = []
        try:
            cand["derivedScores"] = json.loads(r["derived_scores_json"] or "{}") if "derived_scores_json" in r_keys else {}
        except json.JSONDecodeError:
            cand["derivedScores"] = {}
        cand["outputCapability"] = str(r["output_capability"] or "") if "output_capability" in r_keys else ""
        cand["outputDomain"] = str(r["output_domain"] or "") if "output_domain" in r_keys else ""
        ouc_raw = r["output_unit_cost"] if "output_unit_cost" in r_keys else None
        cand["outputUnitCost"] = float(ouc_raw) if ouc_raw is not None else None
        if r["id"] in resources_by_idea:
            cand["resources"] = resources_by_idea[r["id"]]
        candidates.append(cand)

    caps_by_entity: dict[str, list[dict[str, Any]]] = {}
    needs_by_entity: dict[str, list[dict[str, Any]]] = {}
    if "entity_capabilities" in tables:
        for cap_item in _list_entity_capabilities_from_conn(conn):
            if cap_item["direction"] == "needs":
                needs_by_entity.setdefault(cap_item["entityId"], []).append(cap_item)
            else:
                caps_by_entity.setdefault(cap_item["entityId"], []).append(cap_item)

    eq_classes = _list_equivalence_classes_from_conn(conn) if "equivalence_classes" in tables else []
    eq_ids_by_entity: dict[str, list[str]] = {}
    for eqc in eq_classes:
        for eid in eqc.get("memberEntityIds") or []:
            eq_ids_by_entity.setdefault(eid, []).append(eqc["id"])

    stage_assignments = _list_stage_assignments_from_conn(conn) if "idea_stage_assignments" in tables else []
    sa_by_entity: dict[str, list[dict[str, Any]]] = {}
    for sa in stage_assignments:
        if sa["assigneeType"] == "entity":
            sa_by_entity.setdefault(sa["assigneeId"], []).append(sa)
            idea_ids_by_entity.setdefault(sa["assigneeId"], [])
            if sa["ideaId"] not in idea_ids_by_entity[sa["assigneeId"]]:
                idea_ids_by_entity[sa["assigneeId"]].append(sa["ideaId"])

    entities = [
        _row_to_entity(
            r,
            idea_ids_by_entity.get(r["id"], []),
            capabilities=caps_by_entity.get(r["id"], []),
            needs=needs_by_entity.get(r["id"], []),
            equivalence_class_ids=eq_ids_by_entity.get(r["id"], []),
            stage_assignments=sa_by_entity.get(r["id"], []),
        )
        for r in conn.execute("SELECT * FROM entities ORDER BY role ASC, name ASC").fetchall()
    ]

    buyers: list[dict] = []
    entity_map = {e["id"]: e for e in entities}
    seen_buyer_pairs: set[tuple[str, str]] = set()
    for lr in links_rows:
        ent = entity_map.get(lr["entity_id"])
        if not ent or ent["role"] not in ("Buyer", "Integrator"):
            continue
        pair = (lr["idea_id"], ent["id"])
        if pair in seen_buyer_pairs:
            continue
        seen_buyer_pairs.add(pair)
        buyers.append({
            "id": ent["id"],
            "candidateId": lr["idea_id"],
            "company": ent["name"],
            "location": ent["location"],
            "channel": ent["channel"] or ent["contactInfo"],
            "url": ent["url"],
            "whyFit": ent["productOrReq"],
            "status": ent["status"],
            "painQuote": ent["painQuote"],
            "budgetSignal": ent["budgetSignal"],
            "momTest": ent["momTest"],
            "notes": ent["notes"],
            "updatedAt": ent["updatedAt"],
        })
    linked_buyer_ids = {b["id"] for b in buyers}
    for ent in entities:
        if ent["role"] == "Buyer" and ent["id"] not in linked_buyer_ids:
            buyers.append({
                "id": ent["id"],
                "candidateId": "",
                "company": ent["name"],
                "location": ent["location"],
                "channel": ent["channel"] or ent["contactInfo"],
                "url": ent["url"],
                "whyFit": ent["productOrReq"],
                "status": ent["status"],
                "painQuote": ent["painQuote"],
                "budgetSignal": ent["budgetSignal"],
                "momTest": ent["momTest"],
                "notes": ent["notes"],
                "updatedAt": ent["updatedAt"],
            })

    experiments = [
        {
            "id": r["id"],
            "candidateId": r["candidate_id"],
            "status": r["status"],
            "title": r["title"],
            "sra": r["sra"],
            "testPlan": r["test_plan"],
            "timeCapHrs": r["time_cap_hrs"],
            "cashCap": r["cash_cap"],
            "deadline": r["deadline"],
            "passCriteria": r["pass_criteria"],
            "killCriteria": r["kill_criteria"],
            "outcomeNotes": r["outcome_notes"],
            "updatedAt": r["updated_at"],
        }
        for r in conn.execute("SELECT * FROM experiments ORDER BY updated_at DESC, id ASC").fetchall()
    ]

    ledger = [
        {
            "id": r["id"],
            "date": r["date"],
            "gate": r["gate"],
            "item": r["item"],
            "inflow": r["inflow"],
            "outflow": r["outflow"],
            "liquidationPct": r["liquidation_pct"],
            "notes": r["notes"],
        }
        for r in conn.execute("SELECT * FROM ledger ORDER BY date ASC, id ASC").fetchall()
    ]

    belief_updates = []
    if "belief_updates" in tables:
        belief_updates = [
            {
                "id": r["id"],
                "date": r["date"],
                "sourceType": r["source_type"],
                "rawObservation": r["raw_observation"],
                "challengedAssumption": r["challenged_assumption"],
                "ruleChangeProposed": r["rule_change_proposed"],
                "linkedIdeaId": r["linked_idea_id"],
                "createdAt": r["created_at"],
            }
            for r in conn.execute(
                "SELECT * FROM belief_updates ORDER BY date DESC, created_at DESC, id ASC"
            ).fetchall()
        ]

    agent_runs = []
    if "agent_runs" in tables:
        for r in conn.execute(
            "SELECT * FROM agent_runs ORDER BY created_at DESC, rowid DESC LIMIT 200"
        ).fetchall():
            try:
                det = json.loads(r["details_json"] or "{}")
            except json.JSONDecodeError:
                det = {}
            agent_runs.append({
                "id": r["id"],
                "actor": r["actor"],
                "action": r["action"],
                "dryRun": bool(r["dry_run"]),
                "affectedCount": int(r["affected_count"] or 0),
                "summary": r["summary"],
                "details": det,
                "createdAt": r["created_at"],
            })

    state.setdefault("schemaVersion", 4)
    state.setdefault("focusLog", {"knowledgeHrs": 0, "validationHrs": 0, "entries": []})
    state.setdefault("weeklyRetros", [])
    state["candidates"] = candidates
    state["entities"] = entities
    state["resources"] = _list_resources_from_conn(conn) if has_res_tables else []
    state["equivalenceClasses"] = eq_classes
    state["stageAssignments"] = stage_assignments
    state["circuitFlows"] = _list_circuit_flows_from_conn(conn) if "circuit_flows" in tables else []
    state["canvasLayouts"] = _list_canvas_layouts_from_conn(conn) if "canvas_layouts" in tables else {}
    state["buyers"] = buyers
    state["ideaNotes"] = idea_notes
    state["experiments"] = experiments
    state["ledger"] = ledger
    state["beliefUpdates"] = belief_updates
    state["agentRuns"] = agent_runs
    state["selfGraph"] = _read_self_graph_from_conn(conn, meta=meta)
    if isinstance(state.get("profile"), dict) and state["selfGraph"].get("capitalCeiling") is not None:
        state["profile"]["hardCap"] = float(state["selfGraph"]["capitalCeiling"])
    state["evidenceLedger"] = _list_evidence_from_conn(conn) if "evidence_ledger" in tables else []
    state["validationBets"] = _list_validation_bets_from_conn(conn) if "validation_bets" in tables else []
    state["thoughts"] = _list_thoughts_from_conn(conn) if "thoughts" in tables else []
    state["ideaLinks"] = _list_idea_links_from_conn(conn) if "idea_links" in tables else []
    state["autopilotConfig"] = _read_autopilot_config_from_conn(conn)
    state["researchQueueSummary"] = _get_research_queue_summary_from_conn(conn)
    state["unreadResearchAlerts"] = _list_unread_research_alerts_from_conn(conn, limit=50)
    return state


def read_state_readonly() -> dict:
    meta = meta_loader.load_meta_bundle()
    if DB_PATH.exists():
        ro_conn = sqlite3.connect(f"file:{DB_PATH}?mode=ro", uri=True, timeout=10.0, factory=_AutoCloseConnection)
        ro_conn.row_factory = sqlite3.Row
        try:
            return _read_state_from_conn(ro_conn, include_internal_meta=False)
        finally:
            ro_conn.close()
    if SNAPSHOT_PATH.exists():
        snap = json.loads(SNAPSHOT_PATH.read_text(encoding="utf-8"))
        if isinstance(snap, dict):
            _hydrate_meta_precedence(snap, meta)
            snap.setdefault("resources", [])
            snap.setdefault("circuitFlows", [])
            snap.setdefault("canvasLayouts", {})
            return snap
    seed = _load_seed_from_json(meta=meta)
    _hydrate_meta_precedence(seed, meta)
    seed.setdefault("resources", [])
    seed.setdefault("circuitFlows", [])
    seed.setdefault("canvasLayouts", {})
    return seed


def get_readonly_ids() -> dict[str, Any]:
    state = read_state_readonly()
    cands = state.get("candidates") or []
    ents = state.get("entities") or state.get("ecosystemEntities") or []
    return {
        "ideaIds": {str(c.get("id") or "").strip() for c in cands if c.get("id")},
        "ideaTitles": {meta_loader.normalize_title(str(c.get("name") or "")) for c in cands if c.get("name")},
        "entityIds": {str(e.get("id") or "").strip() for e in ents if e.get("id")},
        "entityRoles": {str(e.get("id") or "").strip(): str(e.get("role") or "Supplier") for e in ents if e.get("id")},
        "entityByNameRole": {
            meta_loader.normalize_entity_key(str(e.get("name") or ""), str(e.get("role") or "Supplier")): str(e.get("id") or "").strip()
            for e in ents
            if e.get("id") and e.get("name")
        },
        "profile": state.get("profile") or meta_loader.get_default_profile(),
        "totalCandidates": len(cands),
        "totalEntities": len(ents),
    }


def get_db_file_signature() -> str:
    parts: list[str] = [str(DB_PATH)]
    for p in (DB_PATH, DB_PATH.with_name(DB_PATH.name + "-wal")):
        try:
            st = p.stat()
            parts.append(f"{p.name}:{st.st_mtime_ns}:{st.st_size}")
        except OSError:
            parts.append(f"{p.name}:0:0")
    try:
        b_stat = BATCHES_DIR.stat()
        b_cnt = sum(1 for _ in BATCHES_DIR.glob("*.json"))
        parts.append(f"batches:{b_stat.st_mtime_ns}:{b_cnt}")
    except OSError:
        parts.append("batches:0:0")
    return "|".join(parts)


def get_full_state() -> dict:
    with _DB_LOCK:
        init_db()
        _sync_batches_if_needed()
        with get_connection() as conn:
            return _read_state_from_conn(conn)


def save_full_state(state: dict) -> str:
    with _DB_LOCK:
        init_db()
        meta = meta_loader.load_meta_bundle()
        valid_roles, valid_relations = _valid_roles_and_relations(meta)
        now = utc_now_iso()
        state["_lastSavedAt"] = now
        active_profile = meta_loader.merge_profile(state.get("profile"), meta)

        with get_connection() as conn:
            conn.execute("BEGIN IMMEDIATE")
            for k in PERSISTED_META_KEYS:
                if k in state:
                    val = state[k]
                    if k == "coherenceAudit" and isinstance(val, list):
                        val = [
                            {
                                "id": item.get("id"),
                                "status": item.get("status"),
                                "resolutionNote": item.get("resolutionNote", ""),
                            }
                            for item in val
                            if isinstance(item, dict) and item.get("id")
                        ]
                    conn.execute(
                        "INSERT OR REPLACE INTO meta_kv (key, value_json, updated_at) VALUES (?, ?, ?)",
                        (k, json.dumps(val, ensure_ascii=False), now),
                    )
            q_static = ",".join("?" for _ in STATIC_COHERENCE_KEYS)
            conn.execute(f"DELETE FROM meta_kv WHERE key IN ({q_static})", STATIC_COHERENCE_KEYS)

            candidates = state.get("candidates") or []
            cand_ids = [str(c.get("id") or "") for c in candidates if c.get("id")]
            existing_ids_db = {r[0] for r in conn.execute("SELECT id FROM ideas").fetchall()}
            existing_cnt = len(existing_ids_db)
            drop_cnt = len(existing_ids_db - set(cand_ids))
            allow_bulk = bool(state.get("_allowBulkDelete"))

            for idx, c in enumerate(candidates):
                if c.get("id"):
                    _upsert_idea_row(conn, c, sort_order=idx, now=now, profile=active_profile, meta=meta)
                    if "resources" in c and isinstance(c["resources"], dict):
                        _sync_candidate_resources_in_conn(conn, str(c["id"]), c["resources"], now=now, meta=meta)
            if cand_ids:
                if allow_bulk or not (existing_cnt >= 20 and drop_cnt > max(5, existing_cnt // 3)):
                    q_marks = ",".join("?" for _ in cand_ids)
                    conn.execute(f"DELETE FROM ideas WHERE id NOT IN ({q_marks})", cand_ids)
            elif allow_bulk:
                conn.execute("DELETE FROM ideas")
            _prune_orphan_resources(conn)

            entities = state.get("entities")
            buyers_by_id: dict[str, dict] = {}
            for b in state.get("buyers") or []:
                bid = str(b.get("id") or "").strip()
                if bid and bid not in buyers_by_id:
                    buyers_by_id[bid] = b

            if isinstance(entities, list):
                ent_ids = []
                for ent in entities:
                    eid = str(ent.get("id") or "").strip()
                    if not eid:
                        continue
                    ent_ids.append(eid)
                    b_match = buyers_by_id.get(eid)
                    if b_match and ent.get("role") in ("Buyer", "Integrator"):
                        merged = dict(ent)
                        merged["status"] = b_match.get("status", merged.get("status"))
                        merged["painQuote"] = b_match.get("painQuote", merged.get("painQuote", ""))
                        merged["budgetSignal"] = b_match.get("budgetSignal", merged.get("budgetSignal", 0))
                        merged["momTest"] = b_match.get("momTest", merged.get("momTest"))
                        merged["notes"] = b_match.get("notes", merged.get("notes", ""))
                        merged["updatedAt"] = b_match.get("updatedAt", merged.get("updatedAt"))
                        _upsert_entity_row(conn, merged, now=now, valid_roles=valid_roles)
                    else:
                        _upsert_entity_row(conn, ent, now=now, valid_roles=valid_roles)
                existing_set = set(ent_ids)
                for bid, b in buyers_by_id.items():
                    if bid not in existing_set:
                        _upsert_entity_row(conn, {
                            "id": bid,
                            "name": b.get("company") or "Buyer",
                            "role": "Buyer",
                            "location": b.get("location") or "Remote / Global",
                            "productOrReq": b.get("whyFit") or "",
                            "channel": b.get("channel") or "",
                            "url": b.get("url") or "",
                            "status": b.get("status") or "Not Sent",
                            "painQuote": b.get("painQuote") or "",
                            "budgetSignal": b.get("budgetSignal") or 0,
                            "momTest": b.get("momTest") or {},
                            "notes": b.get("notes") or "",
                            "updatedAt": b.get("updatedAt") or now[:10],
                        }, now=now, valid_roles=valid_roles)
                        ent_ids.append(bid)
                if ent_ids:
                    existing_ent_ids = {r[0] for r in conn.execute("SELECT id FROM entities").fetchall()}
                    ent_drop_cnt = len(existing_ent_ids - set(ent_ids))
                    stale_idea_wipe = (existing_cnt >= 20 and drop_cnt > max(5, existing_cnt // 3))
                    if allow_bulk or (not stale_idea_wipe and not (len(existing_ent_ids) >= 10 and ent_drop_cnt > max(2, len(existing_ent_ids) // 4))):
                        q_marks = ",".join("?" for _ in ent_ids)
                        conn.execute(f"DELETE FROM entities WHERE id NOT IN ({q_marks})", ent_ids)

            for c in candidates:
                cid = str(c.get("id") or "")
                if not cid or not isinstance(c.get("linkedEntities"), list):
                    continue
                for link in c["linkedEntities"]:
                    eid = str(link.get("entityId") or "").strip()
                    rel = str(link.get("relation") or "supplier").lower()
                    if rel not in valid_relations:
                        rel = "supplier"
                    if eid:
                        conn.execute(
                            """INSERT OR IGNORE INTO idea_entities (idea_id, entity_id, relation, sequence_step, role_note)
                               SELECT ?, ?, ?, ?, ?
                               WHERE EXISTS (SELECT 1 FROM ideas WHERE id = ?)
                                 AND EXISTS (SELECT 1 FROM entities WHERE id = ?)""",
                            (cid, eid, rel, int(link.get("sequenceStep") or 1), str(link.get("roleNote") or ""), cid, eid),
                        )

            for b in state.get("buyers") or []:
                bid = str(b.get("id") or "").strip()
                cid = str(b.get("candidateId") or "").strip()
                if bid and cid:
                    conn.execute(
                        """INSERT OR IGNORE INTO idea_entities (idea_id, entity_id, relation, sequence_step, role_note)
                           SELECT ?, ?, 'buyer', 4, ''
                           WHERE EXISTS (SELECT 1 FROM ideas WHERE id = ?)
                             AND EXISTS (SELECT 1 FROM entities WHERE id = ?)
                             AND NOT EXISTS (SELECT 1 FROM idea_entities WHERE idea_id = ? AND entity_id = ?)""",
                        (cid, bid, cid, bid, cid, bid),
                    )

            exps = state.get("experiments") or []
            exp_ids = [str(e.get("id") or "") for e in exps if e.get("id")]
            for e in exps:
                if e.get("id"):
                    _upsert_experiment_row(conn, e, now=now)
            if exp_ids:
                q_marks = ",".join("?" for _ in exp_ids)
                conn.execute(f"DELETE FROM experiments WHERE id NOT IN ({q_marks})", exp_ids)
            else:
                conn.execute("DELETE FROM experiments")

            txs = state.get("ledger") or []
            tx_ids = [str(t.get("id") or "") for t in txs if t.get("id")]
            for t in txs:
                if t.get("id"):
                    _upsert_ledger_row(conn, t)
            if tx_ids:
                q_marks = ",".join("?" for _ in tx_ids)
                conn.execute(f"DELETE FROM ledger WHERE id NOT IN ({q_marks})", tx_ids)
            else:
                conn.execute("DELETE FROM ledger")

            if isinstance(state.get("beliefUpdates"), list):
                for b in state["beliefUpdates"]:
                    if isinstance(b, dict) and str(b.get("rawObservation") or "").strip():
                        bid = str(b.get("id") or f"belief-{uuid.uuid4().hex[:8]}")
                        stype = str(b.get("sourceType") or "field_surprise").strip().lower()
                        if stype not in VALID_BELIEF_SOURCE_TYPES:
                            stype = "field_surprise"
                        conn.execute(
                            """INSERT INTO belief_updates (
                                id, date, source_type, raw_observation, challenged_assumption,
                                rule_change_proposed, linked_idea_id, created_at
                            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                            ON CONFLICT(id) DO UPDATE SET
                                date=excluded.date,
                                source_type=excluded.source_type,
                                raw_observation=excluded.raw_observation,
                                challenged_assumption=excluded.challenged_assumption,
                                rule_change_proposed=excluded.rule_change_proposed,
                                linked_idea_id=excluded.linked_idea_id""",
                            (
                                bid,
                                str(b.get("date") or now[:10]),
                                stype,
                                str(b.get("rawObservation") or "").strip(),
                                str(b.get("challengedAssumption") or "").strip(),
                                str(b.get("ruleChangeProposed") or "").strip(),
                                str(b.get("linkedIdeaId") or "").strip(),
                                str(b.get("createdAt") or now),
                            ),
                        )

            if isinstance(state.get("selfGraph"), dict):
                _upsert_self_graph_row(conn, state["selfGraph"], now=now, meta=meta)

            if isinstance(state.get("evidenceLedger"), list):
                ev_ids: list[str] = []
                for ev in state["evidenceLedger"]:
                    if isinstance(ev, dict) and str(ev.get("claim") or "").strip():
                        saved_id = _upsert_evidence_row(conn, ev, now=now)
                        if saved_id:
                            ev_ids.append(saved_id)
                if ev_ids:
                    q_marks = ",".join("?" for _ in ev_ids)
                    conn.execute(f"DELETE FROM evidence_ledger WHERE id NOT IN ({q_marks})", ev_ids)
                elif allow_bulk:
                    conn.execute("DELETE FROM evidence_ledger")

            if isinstance(state.get("validationBets"), list):
                bet_ids: list[str] = []
                for bet in state["validationBets"]:
                    if isinstance(bet, dict) and str(bet.get("hypothesis") or "").strip():
                        saved_bet = _upsert_validation_bet_row(conn, bet, now=now)
                        if saved_bet:
                            bet_ids.append(saved_bet)
                if bet_ids:
                    q_marks = ",".join("?" for _ in bet_ids)
                    conn.execute(f"DELETE FROM validation_bets WHERE id NOT IN ({q_marks})", bet_ids)
                elif allow_bulk:
                    conn.execute("DELETE FROM validation_bets")

            if isinstance(state.get("thoughts"), list):
                th_ids: list[str] = []
                for th in state["thoughts"]:
                    if isinstance(th, dict) and str(th.get("title") or th.get("body") or "").strip():
                        saved_th = _upsert_thought_row(conn, th, now=now)
                        if saved_th:
                            th_ids.append(saved_th)
                if th_ids:
                    q_marks = ",".join("?" for _ in th_ids)
                    conn.execute(f"DELETE FROM thoughts WHERE id NOT IN ({q_marks})", th_ids)
                elif allow_bulk:
                    conn.execute("DELETE FROM thoughts")

            if isinstance(state.get("ideaLinks"), list):
                lk_ids: list[str] = []
                for lk in state["ideaLinks"]:
                    if isinstance(lk, dict) and lk.get("sourceId") and lk.get("targetId"):
                        saved_lk = _upsert_idea_link_row(conn, lk, now=now)
                        if saved_lk:
                            lk_ids.append(saved_lk)
                if lk_ids:
                    q_marks = ",".join("?" for _ in lk_ids)
                    conn.execute(f"DELETE FROM idea_links WHERE id NOT IN ({q_marks})", lk_ids)
                elif allow_bulk:
                    conn.execute("DELETE FROM idea_links")

            if isinstance(state.get("equivalenceClasses"), list):
                eq_ids: list[str] = []
                for eqc in state["equivalenceClasses"]:
                    if isinstance(eqc, dict) and str(eqc.get("name") or "").strip():
                        saved_eq = _upsert_equivalence_class_row(conn, eqc, now=now, skip_cycle_check=True)
                        if saved_eq:
                            eq_ids.append(saved_eq)
                if eq_ids:
                    q_marks = ",".join("?" for _ in eq_ids)
                    conn.execute(f"DELETE FROM equivalence_classes WHERE id NOT IN ({q_marks})", eq_ids)
                elif allow_bulk:
                    conn.execute("DELETE FROM equivalence_classes")

            if isinstance(state.get("resources"), list):
                for r_item in state["resources"]:
                    if isinstance(r_item, dict) and str(r_item.get("name") or "").strip():
                        if r_item.get("isStandalone") or r_item.get("is_standalone"):
                            rid = _upsert_resource_row(conn, {**r_item, "isStandalone": True}, now=now)
                            eq_id = str(r_item.get("equivalenceClassId") or r_item.get("equivalence_class_id") or "").strip()
                            if eq_id:
                                _upsert_equivalence_member_row(conn, eq_id, "resource", rid, now=now, skip_cycle_check=True)

            if isinstance(entities, list):
                for ent in entities:
                    eid = str(ent.get("id") or "").strip()
                    if not eid:
                        continue
                    if isinstance(ent.get("capabilities"), list):
                        for cap in ent["capabilities"]:
                            if isinstance(cap, dict) and str(cap.get("name") or "").strip():
                                _upsert_entity_capability_row(conn, {**cap, "entityId": eid, "direction": "provides"}, now=now)
                    if isinstance(ent.get("needs"), list):
                        for nd in ent["needs"]:
                            if isinstance(nd, dict) and str(nd.get("name") or "").strip():
                                _upsert_entity_capability_row(conn, {**nd, "entityId": eid, "direction": "needs"}, now=now)
                    if isinstance(ent.get("equivalenceClassIds"), list):
                        for eq_id in ent["equivalenceClassIds"]:
                            clean_eq = str(eq_id or "").strip()
                            if clean_eq:
                                _upsert_equivalence_member_row(conn, clean_eq, "entity", eid, now=now, skip_cycle_check=True)

            if isinstance(state.get("stageAssignments"), list):
                sa_ids: list[str] = []
                for sa in state["stageAssignments"]:
                    if isinstance(sa, dict) and sa.get("ideaId") and sa.get("assigneeId"):
                        saved_sa = _upsert_stage_assignment_row(conn, sa, now=now, skip_cycle_check=True)
                        if saved_sa:
                            sa_ids.append(saved_sa)
                if sa_ids:
                    q_marks = ",".join("?" for _ in sa_ids)
                    conn.execute(f"DELETE FROM idea_stage_assignments WHERE id NOT IN ({q_marks})", sa_ids)
                elif allow_bulk:
                    conn.execute("DELETE FROM idea_stage_assignments")

            if isinstance(state.get("circuitFlows"), list):
                cf_ids: list[str] = []
                for cf in state["circuitFlows"]:
                    if isinstance(cf, dict) and cf.get("ideaId") and cf.get("fromNodeId") and cf.get("toNodeId"):
                        saved_cf = _upsert_circuit_flow_row(conn, cf, now=now, skip_cycle_check=True)
                        if saved_cf:
                            cf_ids.append(saved_cf)
                if cf_ids:
                    q_marks = ",".join("?" for _ in cf_ids)
                    conn.execute(f"DELETE FROM circuit_flows WHERE id NOT IN ({q_marks})", cf_ids)
                elif allow_bulk:
                    conn.execute("DELETE FROM circuit_flows")

            if "canvasLayouts" in state and state.get("canvasLayouts") is not None:
                if allow_bulk:
                    conn.execute("DELETE FROM canvas_layouts")
                _restore_canvas_layouts_in_conn(conn, state.get("canvasLayouts"), now=now)

            detect_idea_dag_cycle(conn)
            conn.commit()
            export_snapshot(conn)
        return now


def upsert_idea(cand: dict, prepend: bool = False) -> dict:
    with _DB_LOCK:
        init_db()
        meta = meta_loader.load_meta_bundle()
        _, valid_relations = _valid_roles_and_relations(meta)
        now = utc_now_iso()
        with get_connection() as conn:
            active_profile = _get_active_profile_from_conn(conn, meta)
            if prepend:
                min_ord = conn.execute("SELECT COALESCE(MIN(sort_order), 0) FROM ideas").fetchone()[0]
                order = int(min_ord) - 1
            else:
                row = conn.execute("SELECT sort_order FROM ideas WHERE id = ?", (str(cand.get("id") or ""),)).fetchone()
                order = int(row["sort_order"]) if row else int(conn.execute("SELECT COALESCE(MAX(sort_order), 0) + 1 FROM ideas").fetchone()[0])
            inferred_links = meta_loader.infer_links_and_sequence(cand, meta)
            _upsert_idea_row(conn, cand, sort_order=order, now=now, profile=active_profile, meta=meta)
            cid = str(cand.get("id") or "")
            if cid and "resources" in cand and isinstance(cand["resources"], dict):
                _sync_candidate_resources_in_conn(conn, cid, cand["resources"], now=now, meta=meta)
                _prune_orphan_resources(conn)
            raw_links = cand.get("linkedEntities")
            if isinstance(raw_links, list) and raw_links:
                for lk in raw_links:
                    eid = str(lk.get("entityId") or "").strip()
                    rel = str(lk.get("relation") or "supplier").lower()
                    if rel not in valid_relations:
                        rel = "supplier"
                    if cid and eid:
                        conn.execute(
                            """INSERT OR IGNORE INTO idea_entities (idea_id, entity_id, relation, sequence_step, role_note)
                               SELECT ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM entities WHERE id = ?)""",
                            (cid, eid, rel, int(lk.get("sequenceStep") or 1), str(lk.get("roleNote") or ""), eid),
                        )
            else:
                for eid, rel, step, note in inferred_links:
                    conn.execute(
                        """INSERT OR IGNORE INTO idea_entities (idea_id, entity_id, relation, sequence_step, role_note)
                           SELECT ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM entities WHERE id = ?)""",
                        (cid, eid, rel, step, note, eid),
                    )
            conn.commit()
            export_snapshot(conn)
        return cand


def upsert_entities_batch(entities: list[dict] | None = None, links: list[dict] | None = None) -> dict:
    meta = meta_loader.load_meta_bundle()
    validated = meta_loader.validate_entity_payload(
        {"entities": entities or [], "links": links or []},
        meta=meta,
    )
    if not validated["ok"]:
        raise ValueError("; ".join(validated["errors"]))

    valid_roles, valid_relations = _valid_roles_and_relations(meta)
    clean_entities = validated["entities"]
    clean_links = validated["links"]

    with _DB_LOCK:
        init_db()
        now = utc_now_iso()
        with get_connection() as conn:
            conn.execute("BEGIN IMMEDIATE")
            existing_idea_ids = {r["id"] for r in conn.execute("SELECT id FROM ideas").fetchall()}
            ent_rows = conn.execute("SELECT id, name, role FROM entities").fetchall()
            existing_entity_ids = {r["id"] for r in ent_rows}
            entity_roles = {r["id"]: r["role"] for r in ent_rows}
            existing_by_name_role = {
                meta_loader.normalize_entity_key(r["name"], r["role"]): r["id"]
                for r in ent_rows
            }

            upserted_entities: list[dict] = []
            pending_shorthand_links: list[tuple[str, str, str, int]] = []
            for ent in clean_entities:
                eid = _resolve_entity_id_for_upsert(ent, existing_entity_ids, existing_by_name_role)
                ent["id"] = eid
                _upsert_entity_row(conn, ent, now=now, valid_roles=valid_roles)
                existing_entity_ids.add(eid)
                entity_roles[eid] = ent["role"]
                existing_by_name_role[meta_loader.normalize_entity_key(ent["name"], ent["role"])] = eid
                upserted_entities.append({"id": eid, "name": ent["name"], "role": ent["role"]})

                if isinstance(ent.get("linkedIdeaIds"), list):
                    rel = ent["role"].lower()
                    if rel not in valid_relations:
                        rel = "supplier"
                    step = 4 if rel in ("buyer", "integrator") else 1 if rel == "distributor" else 2
                    for iid in ent["linkedIdeaIds"]:
                        if iid not in existing_idea_ids:
                            raise ValueError(f"Entity '{eid}' linkedIdeaIds references unknown ideaId '{iid}'")
                        pending_shorthand_links.append((iid, eid, rel, step))

            for iid, eid, rel, step in pending_shorthand_links:
                _upsert_link_row(conn, iid, eid, rel, step, "", overwrite=False)

            upserted_links: list[dict] = []
            for lk in clean_links:
                iid = lk["ideaId"]
                eid = lk["entityId"]
                if iid not in existing_idea_ids:
                    raise ValueError(f"Link references unknown ideaId '{iid}'")
                if eid not in existing_entity_ids:
                    raise ValueError(f"Link references unknown entityId '{eid}'")
                rel = lk["relation"] or entity_roles.get(eid, "Supplier").lower()
                if rel not in valid_relations:
                    rel = "supplier"
                _upsert_link_row(conn, iid, eid, rel, lk["sequenceStep"], lk["roleNote"], overwrite=True)
                upserted_links.append({
                    "ideaId": iid,
                    "entityId": eid,
                    "relation": rel,
                    "sequenceStep": lk["sequenceStep"],
                    "roleNote": lk["roleNote"],
                })

            conn.commit()
            export_snapshot(conn)
            return {
                "entitiesCount": len(upserted_entities),
                "linksCount": len(upserted_links) + len(pending_shorthand_links),
                "entities": upserted_entities,
                "links": upserted_links,
            }


def onboard_bundle(
    entities: list[dict] | None = None,
    candidates: list[dict] | None = None,
    links: list[dict] | None = None,
    prepend_ideas: bool = True,
) -> dict[str, Any]:
    meta = meta_loader.load_meta_bundle()
    valid_roles, valid_relations = _valid_roles_and_relations(meta)
    clean_entities = entities or []
    clean_candidates = candidates or []
    clean_links = links or []

    with _DB_LOCK:
        init_db()
        now = utc_now_iso()
        with get_connection() as conn:
            conn.execute("BEGIN IMMEDIATE")
            active_profile = _get_active_profile_from_conn(conn, meta)
            merged_aliases = _get_merged_aliases(conn, meta)

            idea_rows = conn.execute("SELECT id, name FROM ideas").fetchall()
            existing_idea_ids = {r["id"] for r in idea_rows}
            existing_titles = {meta_loader.normalize_title(r["name"]) for r in idea_rows}

            ent_rows = conn.execute("SELECT id, name, role FROM entities").fetchall()
            existing_entity_ids = {r["id"] for r in ent_rows}
            entity_roles = {r["id"]: r["role"] for r in ent_rows}
            existing_by_name_role = {
                meta_loader.normalize_entity_key(r["name"], r["role"]): r["id"]
                for r in ent_rows
            }

            upserted_entities: list[dict] = []
            pending_shorthand_links: list[tuple[str, str, str, int]] = []
            for ent in clean_entities:
                eid = _resolve_entity_id_for_upsert(ent, existing_entity_ids, existing_by_name_role)
                ent["id"] = eid
                _upsert_entity_row(conn, ent, now=now, valid_roles=valid_roles)
                existing_entity_ids.add(eid)
                entity_roles[eid] = ent["role"]
                existing_by_name_role[meta_loader.normalize_entity_key(ent["name"], ent["role"])] = eid
                upserted_entities.append({"id": eid, "name": ent["name"], "role": ent["role"]})
                if isinstance(ent.get("linkedIdeaIds"), list):
                    rel = ent["role"].lower()
                    if rel not in valid_relations:
                        rel = "supplier"
                    step = 4 if rel in ("buyer", "integrator") else 1 if rel == "distributor" else 2
                    for iid in ent["linkedIdeaIds"]:
                        pending_shorthand_links.append((iid, eid, rel, step))

            added_candidates: list[dict] = []
            skipped_dups: list[dict] = []
            if prepend_ideas:
                next_ord = int(conn.execute("SELECT COALESCE(MIN(sort_order), 0) FROM ideas").fetchone()[0]) - 1
                ord_step = -1
            else:
                next_ord = int(conn.execute("SELECT COALESCE(MAX(sort_order), 0) + 1 FROM ideas").fetchone()[0])
                ord_step = 1

            pending_cand_links: list[tuple[str, str, str, int, str, bool]] = []
            upserted_resource_ids: set[str] = set()
            resource_links_count = 0
            for cand in clean_candidates:
                cid = str(cand["id"])
                norm_t = meta_loader.normalize_title(cand["name"])
                if cid in merged_aliases:
                    surv_id = _resolve_alias_target(cid, merged_aliases)
                    skipped_dups.append({"id": cid, "name": cand["name"], "aliasTarget": surv_id})
                    for lk in cand.get("linkedEntities") or []:
                        if isinstance(lk, dict):
                            eid = str(lk.get("entityId") or "").strip()
                            rel = str(lk.get("relation") or "supplier").lower()
                            if rel not in valid_relations:
                                rel = "supplier"
                            if surv_id in existing_idea_ids and eid:
                                pending_cand_links.append((surv_id, eid, rel, int(lk.get("sequenceStep") or 1), str(lk.get("roleNote") or ""), False))
                    continue
                if cid in existing_idea_ids or (norm_t and norm_t in existing_titles):
                    skipped_dups.append({"id": cid, "name": cand["name"]})
                    continue

                inferred_links = meta_loader.infer_links_and_sequence(cand, meta)
                _upsert_idea_row(conn, cand, sort_order=next_ord, now=now, profile=active_profile, meta=meta)
                if _has_resources_param(cand):
                    r_ids, r_links = _sync_candidate_resources_in_conn(conn, cid, cand, now=now, meta=meta)
                    upserted_resource_ids.update(r_ids)
                    resource_links_count += r_links
                next_ord += ord_step
                existing_idea_ids.add(cid)
                if norm_t:
                    existing_titles.add(norm_t)
                added_candidates.append(cand)

                raw_links = cand.get("linkedEntities")
                if isinstance(raw_links, list) and raw_links:
                    for lk in raw_links:
                        eid = str(lk.get("entityId") or "").strip()
                        rel = str(lk.get("relation") or "supplier").lower()
                        if rel not in valid_relations:
                            rel = "supplier"
                        pending_cand_links.append((cid, eid, rel, int(lk.get("sequenceStep") or 1), str(lk.get("roleNote") or ""), True))
                else:
                    for eid, rel, step, note in inferred_links:
                        if eid in existing_entity_ids:
                            pending_cand_links.append((cid, eid, rel, step, note, False))

            links_added = 0
            for iid, eid, rel, step in pending_shorthand_links:
                target_iid = _resolve_alias_target(iid, merged_aliases)
                if target_iid not in existing_idea_ids:
                    raise ValueError(f"Entity '{eid}' linkedIdeaIds references unknown ideaId '{iid}'")
                if eid not in existing_entity_ids:
                    raise ValueError(f"Entity '{eid}' missing during link")
                _upsert_link_row(conn, target_iid, eid, rel, step, "", overwrite=False)
                links_added += 1

            for cid, eid, rel, step, note, is_explicit in pending_cand_links:
                target_cid = _resolve_alias_target(cid, merged_aliases)
                if eid not in existing_entity_ids:
                    if is_explicit:
                        raise ValueError(f"Candidate '{cid}' linkedEntities references unknown entityId '{eid}'")
                    continue
                _upsert_link_row(conn, target_cid, eid, rel, step, note, overwrite=is_explicit)
                links_added += 1

            for lk in clean_links:
                iid = _resolve_alias_target(lk["ideaId"], merged_aliases)
                eid = lk["entityId"]
                if iid not in existing_idea_ids:
                    raise ValueError(f"Link references unknown ideaId '{lk['ideaId']}'")
                if eid not in existing_entity_ids:
                    raise ValueError(f"Link references unknown entityId '{eid}'")
                rel = lk["relation"] or entity_roles.get(eid, "Supplier").lower()
                if rel not in valid_relations:
                    rel = "supplier"
                _upsert_link_row(conn, iid, eid, rel, lk["sequenceStep"], lk["roleNote"], overwrite=True)
                links_added += 1

            _prune_orphan_resources(conn)
            conn.commit()
            export_snapshot(conn)
            total_ideas = int(conn.execute("SELECT COUNT(*) FROM ideas").fetchone()[0])
            total_entities = int(conn.execute("SELECT COUNT(*) FROM entities").fetchone()[0])

        return {
            "entitiesUpserted": upserted_entities,
            "addedCandidates": added_candidates,
            "skippedDuplicates": skipped_dups,
            "linksUpsertedCount": links_added,
            "resourcesUpsertedCount": len(upserted_resource_ids),
            "resourceLinksCount": resource_links_count,
            "totalCandidates": total_ideas,
            "totalEntities": total_entities,
        }


def delete_idea(idea_id: str) -> bool:
    """Delete an idea/opportunity and clean up its dependent links, evidence, bets, and orphan resources."""
    iid = str(idea_id or "").strip()
    if not iid:
        return False
    with _DB_LOCK:
        init_db()
        with get_connection() as conn:
            conn.execute("BEGIN IMMEDIATE")
            exists = conn.execute("SELECT 1 FROM ideas WHERE id = ?", (iid,)).fetchone()
            if not exists:
                conn.rollback()
                return False
            conn.execute("DELETE FROM validation_bets WHERE opportunity_id = ?", (iid,))
            conn.execute("DELETE FROM evidence_ledger WHERE opportunity_id = ?", (iid,))
            conn.execute(
                "DELETE FROM idea_links WHERE (source_type = 'idea' AND source_id = ?) OR (target_type = 'idea' AND target_id = ?)",
                (iid, iid),
            )
            conn.execute(
                "DELETE FROM idea_stage_assignments WHERE assignee_type = 'idea' AND assignee_id = ?",
                (iid,),
            )
            conn.execute(
                "DELETE FROM equivalence_members WHERE member_type = 'idea' AND member_id = ?",
                (iid,),
            )
            conn.execute(
                "DELETE FROM circuit_flows WHERE (from_node_type = 'idea' AND from_node_id = ?) OR (to_node_type = 'idea' AND to_node_id = ?)",
                (iid, iid),
            )
            conn.execute(
                "DELETE FROM canvas_layouts WHERE view_key = ? OR node_key = ?",
                (f"focus:{iid}", f"idea:{iid}"),
            )
            cur = conn.execute("DELETE FROM ideas WHERE id = ?", (iid,))
            _prune_orphan_resources(conn)
            conn.commit()
            if cur.rowcount > 0:
                export_snapshot(conn)
            return cur.rowcount > 0


def list_entities(role: str | None = None) -> list[dict]:
    """List ecosystem entities, optionally filtered by role (case-insensitive)."""
    with _DB_LOCK:
        init_db()
        clean_role = str(role or "").strip().lower()
        with get_connection() as conn:
            tables = _existing_tables(conn)
            links_rows = conn.execute("SELECT idea_id, entity_id FROM idea_entities").fetchall()
            idea_ids_by_entity: dict[str, list[str]] = {}
            for lr in links_rows:
                idea_ids_by_entity.setdefault(lr["entity_id"], [])
                if lr["idea_id"] not in idea_ids_by_entity[lr["entity_id"]]:
                    idea_ids_by_entity[lr["entity_id"]].append(lr["idea_id"])
            caps_by_entity: dict[str, list[dict[str, Any]]] = {}
            needs_by_entity: dict[str, list[dict[str, Any]]] = {}
            if "entity_capabilities" in tables:
                for c in _list_entity_capabilities_from_conn(conn):
                    if c["direction"] == "needs":
                        needs_by_entity.setdefault(c["entityId"], []).append(c)
                    else:
                        caps_by_entity.setdefault(c["entityId"], []).append(c)
            eq_ids_by_entity: dict[str, list[str]] = {}
            if "equivalence_members" in tables:
                for er in conn.execute(
                    "SELECT class_id, member_id FROM equivalence_members WHERE member_type = 'entity' ORDER BY class_id ASC"
                ).fetchall():
                    eq_ids_by_entity.setdefault(str(er["member_id"]), []).append(str(er["class_id"]))
            sa_by_entity: dict[str, list[dict[str, Any]]] = {}
            if "idea_stage_assignments" in tables:
                for sa in _list_stage_assignments_from_conn(conn):
                    if sa["assigneeType"] == "entity":
                        sa_by_entity.setdefault(sa["assigneeId"], []).append(sa)
                        idea_ids_by_entity.setdefault(sa["assigneeId"], [])
                        if sa["ideaId"] not in idea_ids_by_entity[sa["assigneeId"]]:
                            idea_ids_by_entity[sa["assigneeId"]].append(sa["ideaId"])
            if clean_role:
                rows = conn.execute(
                    "SELECT * FROM entities WHERE LOWER(role) = ? ORDER BY role ASC, name ASC",
                    (clean_role,),
                ).fetchall()
            else:
                rows = conn.execute("SELECT * FROM entities ORDER BY role ASC, name ASC").fetchall()
            return [
                _row_to_entity(
                    r,
                    idea_ids_by_entity.get(r["id"], []),
                    capabilities=caps_by_entity.get(r["id"], []),
                    needs=needs_by_entity.get(r["id"], []),
                    equivalence_class_ids=eq_ids_by_entity.get(r["id"], []),
                    stage_assignments=sa_by_entity.get(r["id"], []),
                )
                for r in rows
            ]


def upsert_entity(payload: dict) -> dict:
    with _DB_LOCK:
        init_db()
        meta = meta_loader.load_meta_bundle()
        valid_roles, valid_relations = _valid_roles_and_relations(meta)
        role_to_rel = (meta.get("ecosystemRules") or {}).get("roleToDefaultRelation") or {}
        now = utc_now_iso()
        eid = str(payload.get("id") or "").strip() or f"ent-{uuid.uuid4().hex[:8]}"
        ent_data = dict(payload)
        ent_data["id"] = eid
        raw_role = ent_data.get("role")
        role = str(raw_role) if isinstance(raw_role, str) and raw_role in valid_roles else "Supplier"
        ent_data["role"] = role
        rel = str(role_to_rel.get(role) or role.lower().replace(" ", "_")).lower()
        if rel not in valid_relations:
            rel = "supplier"

        with get_connection() as conn:
            _upsert_entity_row(conn, ent_data, now=now, valid_roles=valid_roles)
            if isinstance(payload.get("linkedIdeaIds"), list):
                conn.execute("DELETE FROM idea_entities WHERE entity_id = ?", (eid,))
                for iid in payload["linkedIdeaIds"]:
                    clean_iid = str(iid).strip()
                    if clean_iid:
                        step = 4 if rel in ("buyer", "customer", "client", "integrator") else 1 if rel == "distributor" else 2
                        conn.execute(
                            """INSERT OR IGNORE INTO idea_entities (idea_id, entity_id, relation, sequence_step, role_note)
                               SELECT ?, ?, ?, ?, '' WHERE EXISTS (SELECT 1 FROM ideas WHERE id = ?)""",
                            (clean_iid, eid, rel, step, clean_iid),
                        )
            if isinstance(payload.get("capabilities"), list):
                if payload.get("_replaceCapabilities"):
                    conn.execute("DELETE FROM entity_capabilities WHERE entity_id = ? AND direction = 'provides'", (eid,))
                for cap in payload["capabilities"]:
                    if isinstance(cap, dict) and str(cap.get("name") or "").strip():
                        _upsert_entity_capability_row(conn, {**cap, "entityId": eid, "direction": "provides"}, now=now)
            if isinstance(payload.get("needs"), list):
                if payload.get("_replaceNeeds"):
                    conn.execute("DELETE FROM entity_capabilities WHERE entity_id = ? AND direction = 'needs'", (eid,))
                for nd in payload["needs"]:
                    if isinstance(nd, dict) and str(nd.get("name") or "").strip():
                        _upsert_entity_capability_row(conn, {**nd, "entityId": eid, "direction": "needs"}, now=now)
            if isinstance(payload.get("equivalenceClassIds"), list):
                conn.execute("DELETE FROM equivalence_members WHERE member_type = 'entity' AND member_id = ?", (eid,))
                for eq_id in payload["equivalenceClassIds"]:
                    clean_eq = str(eq_id or "").strip()
                    if clean_eq:
                        _upsert_equivalence_member_row(conn, clean_eq, "entity", eid, now=now)
            if isinstance(payload.get("stageAssignments"), list):
                for sa in payload["stageAssignments"]:
                    if isinstance(sa, dict) and sa.get("ideaId"):
                        _upsert_stage_assignment_row(conn, {**sa, "assigneeType": "entity", "assigneeId": eid}, now=now)
            conn.commit()
            export_snapshot(conn)
            row = conn.execute("SELECT * FROM entities WHERE id = ?", (eid,)).fetchone()
            linked = [r["idea_id"] for r in conn.execute("SELECT idea_id FROM idea_entities WHERE entity_id = ?", (eid,)).fetchall()]
            caps = _list_entity_capabilities_from_conn(conn, entity_id=eid, direction="provides")
            needs = _list_entity_capabilities_from_conn(conn, entity_id=eid, direction="needs")
            eq_ids = [
                str(r["class_id"])
                for r in conn.execute(
                    "SELECT class_id FROM equivalence_members WHERE member_type = 'entity' AND member_id = ?",
                    (eid,),
                ).fetchall()
            ]
            sas = _list_stage_assignments_from_conn(conn, assignee_type="entity", assignee_id=eid)
            for sa in sas:
                if sa["ideaId"] not in linked:
                    linked.append(sa["ideaId"])
            return _row_to_entity(row, linked, capabilities=caps, needs=needs, equivalence_class_ids=eq_ids, stage_assignments=sas)


def delete_entity(entity_id: str) -> bool:
    with _DB_LOCK:
        init_db()
        with get_connection() as conn:
            cur = conn.execute("DELETE FROM entities WHERE id = ?", (entity_id,))
            conn.commit()
            if cur.rowcount > 0:
                export_snapshot(conn)
            return cur.rowcount > 0


def list_notes(idea_id: str) -> list[dict]:
    with _DB_LOCK:
        init_db()
        with get_connection() as conn:
            rows = conn.execute(
                "SELECT id, idea_id, category, body, created_at FROM idea_notes WHERE idea_id = ? ORDER BY created_at DESC",
                (idea_id,),
            ).fetchall()
            return [
                {
                    "id": r["id"],
                    "ideaId": r["idea_id"],
                    "category": r["category"],
                    "body": r["body"],
                    "createdAt": r["created_at"],
                }
                for r in rows
            ]


def add_note(idea_id: str, body: str, category: str = "FIELD_NOTE") -> dict:
    with _DB_LOCK:
        init_db()
        clean_body = str(body or "").strip()
        if not clean_body:
            raise ValueError("Note body cannot be empty")
        now = utc_now_iso()
        nid = f"note-{uuid.uuid4().hex[:8]}"
        cat = str(category or "FIELD_NOTE").strip().upper()[:32]
        with get_connection() as conn:
            exists = conn.execute("SELECT 1 FROM ideas WHERE id = ?", (idea_id,)).fetchone()
            if not exists:
                raise KeyError(f"Unknown idea id: {idea_id}")
            conn.execute(
                "INSERT INTO idea_notes (id, idea_id, category, body, created_at) VALUES (?, ?, ?, ?, ?)",
                (nid, idea_id, cat, clean_body, now),
            )
            if cat == "VENDOR_QUOTE":
                conn.execute(
                    """UPDATE ideas
                       SET data_provenance = 'vendor_quote', updated_at = ?
                       WHERE id = ? AND COALESCE(LOWER(data_provenance), 'ai_ballpark') IN ('ai_ballpark', 'url_scraped', '')""",
                    (now, idea_id),
                )
            conn.commit()
            export_snapshot(conn)
        return {"id": nid, "ideaId": idea_id, "category": cat, "body": clean_body, "createdAt": now}


def list_belief_updates(
    source_type: str | None = None,
    idea_id: str | None = None,
    limit: int | None = None,
) -> list[dict[str, Any]]:
    with _DB_LOCK:
        init_db()
        with get_connection() as conn:
            clauses: list[str] = []
            params: list[Any] = []
            if source_type:
                st = str(source_type).strip().lower()
                if st not in VALID_BELIEF_SOURCE_TYPES:
                    raise ValueError(f"Invalid source_type '{source_type}' (expected one of {VALID_BELIEF_SOURCE_TYPES})")
                clauses.append("source_type = ?")
                params.append(st)
            if idea_id:
                clauses.append("linked_idea_id = ?")
                params.append(str(idea_id).strip())
            sql = "SELECT * FROM belief_updates"
            if clauses:
                sql += " WHERE " + " AND ".join(clauses)
            sql += " ORDER BY date DESC, created_at DESC, id ASC"
            if limit is not None and int(limit) > 0:
                sql += " LIMIT ?"
                params.append(int(limit))
            rows = conn.execute(sql, params).fetchall()
            return [
                {
                    "id": r["id"],
                    "date": r["date"],
                    "sourceType": r["source_type"],
                    "rawObservation": r["raw_observation"],
                    "challengedAssumption": r["challenged_assumption"],
                    "ruleChangeProposed": r["rule_change_proposed"],
                    "linkedIdeaId": r["linked_idea_id"],
                    "createdAt": r["created_at"],
                }
                for r in rows
            ]


def add_belief_update(payload: dict[str, Any]) -> dict[str, Any]:
    with _DB_LOCK:
        init_db()
        if not isinstance(payload, dict):
            raise ValueError("Belief update payload must be a JSON object")
        raw_obs = str(payload.get("rawObservation") or payload.get("raw_observation") or "").strip()
        if not raw_obs:
            raise ValueError("raw_observation cannot be empty")
        raw_src = str(payload.get("sourceType") or payload.get("source_type") or "field_surprise").strip().lower()
        if raw_src not in VALID_BELIEF_SOURCE_TYPES:
            raise ValueError(f"Invalid source_type '{raw_src}' (expected one of {VALID_BELIEF_SOURCE_TYPES})")
        now = utc_now_iso()
        date_val = str(payload.get("date") or now[:10]).strip()[:10] or now[:10]
        challenged = str(payload.get("challengedAssumption") or payload.get("challenged_assumption") or "").strip()
        rule_change = str(payload.get("ruleChangeProposed") or payload.get("rule_change_proposed") or "").strip()
        linked_idea = str(payload.get("linkedIdeaId") or payload.get("linked_idea_id") or "").strip()
        bid = str(payload.get("id") or f"belief-{uuid.uuid4().hex[:8]}").strip()

        with get_connection() as conn:
            conn.execute(
                """INSERT INTO belief_updates (
                    id, date, source_type, raw_observation, challenged_assumption,
                    rule_change_proposed, linked_idea_id, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
                (bid, date_val, raw_src, raw_obs, challenged, rule_change, linked_idea, now),
            )
            conn.commit()
            export_snapshot(conn)
        return {
            "id": bid,
            "date": date_val,
            "sourceType": raw_src,
            "rawObservation": raw_obs,
            "challengedAssumption": challenged,
            "ruleChangeProposed": rule_change,
            "linkedIdeaId": linked_idea,
            "createdAt": now,
        }


def delete_belief_update(belief_id: str) -> bool:
    with _DB_LOCK:
        init_db()
        with get_connection() as conn:
            cur = conn.execute("DELETE FROM belief_updates WHERE id = ?", (belief_id,))
            conn.commit()
            if cur.rowcount > 0:
                export_snapshot(conn)
            return cur.rowcount > 0


def _record_agent_run_in_conn(
    conn: sqlite3.Connection,
    actor: str = "founder",
    action: str = "unknown",
    dry_run: bool = False,
    affected_count: int = 0,
    summary: str = "",
    details: Any = None,
    now: str | None = None,
) -> dict[str, Any]:
    ts = now or utc_now_iso()
    norm_actor = normalize_actor(actor, default="founder", strict=True)
    clean_action = str(action or "").strip()
    if not clean_action:
        raise ValueError("action cannot be empty")
    rid = f"run-{uuid.uuid4().hex[:10]}"
    clean_summary = str(summary or "").strip()
    det_obj = details if details is not None else {}
    conn.execute(
        """INSERT INTO agent_runs (
            id, actor, action, dry_run, affected_count, summary, details_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
        (
            rid,
            norm_actor,
            clean_action,
            1 if dry_run else 0,
            max(0, int(affected_count or 0)),
            clean_summary,
            json.dumps(det_obj, ensure_ascii=False),
            ts,
        ),
    )
    return {
        "id": rid,
        "actor": norm_actor,
        "action": clean_action,
        "dryRun": bool(dry_run),
        "affectedCount": max(0, int(affected_count or 0)),
        "summary": clean_summary,
        "details": det_obj,
        "createdAt": ts,
    }


def record_agent_run(
    actor: str = "founder",
    action: str = "unknown",
    dry_run: bool = False,
    affected_count: int = 0,
    summary: str = "",
    details: Any = None,
    export_snap: bool = False,
) -> dict[str, Any]:
    with _DB_LOCK:
        init_db()
        with get_connection() as conn:
            rec = _record_agent_run_in_conn(
                conn,
                actor=actor,
                action=action,
                dry_run=dry_run,
                affected_count=affected_count,
                summary=summary,
                details=details,
            )
            conn.commit()
            if export_snap:
                export_snapshot(conn)
            return rec


def list_agent_runs(
    limit: int = 50,
    actor: str | None = None,
    action: str | None = None,
) -> list[dict[str, Any]]:
    with _DB_LOCK:
        init_db()
        eff_limit = max(1, min(500, int(limit or 50)))
        clauses: list[str] = []
        params: list[Any] = []
        if actor:
            norm_actor = normalize_actor(actor, strict=True)
            clauses.append("actor = ?")
            params.append(norm_actor)
        if action:
            clauses.append("action = ?")
            params.append(str(action).strip())
        sql = "SELECT * FROM agent_runs"
        if clauses:
            sql += " WHERE " + " AND ".join(clauses)
        sql += " ORDER BY created_at DESC, rowid DESC LIMIT ?"
        params.append(eff_limit)
        with get_connection() as conn:
            rows = conn.execute(sql, params).fetchall()
            out: list[dict[str, Any]] = []
            for r in rows:
                try:
                    det = json.loads(r["details_json"] or "{}")
                except json.JSONDecodeError:
                    det = {}
                out.append({
                    "id": r["id"],
                    "actor": r["actor"],
                    "action": r["action"],
                    "dryRun": bool(r["dry_run"]),
                    "affectedCount": int(r["affected_count"] or 0),
                    "summary": r["summary"],
                    "details": det,
                    "createdAt": r["created_at"],
                })
            return out


def apply_hygiene_report(
    report: dict[str, Any],
    *,
    actor: str = "local_gemma",
    dry_run: bool = True,
    suspect_ids: list[str] | None = None,
    apply_duplicates: bool = True,
    apply_correlations: bool = False,
) -> dict[str, Any]:
    """
    Preview (dry_run=True) or apply a reviewed local Gemma correlation/hygiene report.
    Attaches idempotent DECISION audit notes without ever deleting ideas.
    """
    if not isinstance(report, dict):
        raise ValueError("Hygiene report must be a JSON object")

    norm_actor = normalize_actor(actor, default="local_gemma", strict=True)
    raw_suspects = (
        report.get("knockoutSuspects")
        or (report.get("leakPreScreen") or {}).get("suspects")
        or []
    )
    raw_dups = (
        report.get("nearDuplicates")
        or (report.get("wedgeDiscovery") or {}).get("nearDuplicates")
        or []
    )
    raw_corrs = (
        report.get("correlatedPairs")
        or (report.get("wedgeDiscovery") or {}).get("correlatedPairs")
        or []
    )
    wedges = (report.get("wedgeDiscovery") or {}).get("wedges") or report.get("wedges") or []
    res_families = (
        (report.get("resourceCanonicalization") or {}).get("proposedFamilies")
        or report.get("proposedResourceFamilies")
        or []
    )

    allow_ids = {str(x).strip() for x in suspect_ids if str(x).strip()} if suspect_ids else None

    planned_notes: list[dict[str, Any]] = []
    seen_note_ids: set[str] = set()

    for item in raw_suspects:
        if not isinstance(item, dict):
            continue
        iid = str(item.get("ideaId") or item.get("id") or "").strip()
        if not iid:
            continue
        if allow_ids is not None and iid not in allow_ids:
            continue
        failed = item.get("failedKnockouts") or item.get("suspectKnockouts") or []
        if isinstance(failed, str):
            failed = [failed]
        ko_tag = ", ".join(str(k).strip().upper() for k in failed if str(k).strip()) or "K1-K5"
        reason = str(item.get("reason") or "Flagged by local Gemma knockout pre-screener.").strip()
        body = f"[LOCAL_HYGIENE_PRE_SCREEN] Suspect ({ko_tag}): {reason}"
        nid = "note-hyg-" + hashlib.sha1(f"suspect|{iid}|{ko_tag}|{reason[:80]}".encode()).hexdigest()[:10]
        if nid not in seen_note_ids:
            seen_note_ids.add(nid)
            planned_notes.append({"id": nid, "ideaId": iid, "category": "DECISION", "body": body, "kind": "knockout_suspect"})

    if apply_duplicates:
        for dup in raw_dups:
            if not isinstance(dup, dict):
                continue
            a_id = str(dup.get("ideaA") or dup.get("idA") or "").strip()
            b_id = str(dup.get("ideaB") or dup.get("idB") or "").strip()
            if not a_id or not b_id:
                continue
            sim = dup.get("cosine") or dup.get("similarity") or 0
            try:
                sim_str = f"{float(sim):.3f}"
            except (TypeError, ValueError):
                sim_str = str(sim)
            body = f"[LOCAL_HYGIENE_NEAR_DUP] Near-duplicate candidate (cosine={sim_str}) with {a_id} — review before manual merge."
            nid = "note-hyg-" + hashlib.sha1(f"dup|{a_id}|{b_id}".encode()).hexdigest()[:10]
            if nid not in seen_note_ids:
                seen_note_ids.add(nid)
                planned_notes.append({"id": nid, "ideaId": b_id, "category": "DECISION", "body": body, "kind": "near_duplicate"})

    if apply_correlations:
        for corr in raw_corrs:
            if not isinstance(corr, dict):
                continue
            a_id = str(corr.get("ideaA") or corr.get("idA") or "").strip()
            b_id = str(corr.get("ideaB") or corr.get("idB") or "").strip()
            if not a_id or not b_id:
                continue
            sim = corr.get("cosine") or corr.get("similarity") or 0
            try:
                sim_str = f"{float(sim):.3f}"
            except (TypeError, ValueError):
                sim_str = str(sim)
            body = f"[LOCAL_GEMMA_CORRELATION] Strong thematic/buyer synergy (cosine={sim_str}) with {b_id}."
            nid = "note-cor-" + hashlib.sha1(f"corr|{a_id}|{b_id}".encode()).hexdigest()[:10]
            if nid not in seen_note_ids:
                seen_note_ids.add(nid)
                planned_notes.append({"id": nid, "ideaId": a_id, "category": "DECISION", "body": body, "kind": "correlated_pair"})

    with _DB_LOCK:
        init_db()
        with get_connection() as conn:
            existing_ideas = {r["id"] for r in conn.execute("SELECT id FROM ideas").fetchall()}
            existing_notes = {r["id"] for r in conn.execute("SELECT id FROM idea_notes").fetchall()}

            valid_notes = [n for n in planned_notes if n["ideaId"] in existing_ideas]
            missing_ideas = [n["ideaId"] for n in planned_notes if n["ideaId"] not in existing_ideas]
            new_notes = [n for n in valid_notes if n["id"] not in existing_notes]
            skipped_existing = len(valid_notes) - len(new_notes)

            if dry_run:
                return {
                    "ok": True,
                    "dryRun": True,
                    "actor": norm_actor,
                    "plannedNotesCount": len(new_notes),
                    "skippedExistingCount": skipped_existing,
                    "missingIdeasCount": len(missing_ideas),
                    "wedgesCount": len(wedges),
                    "correlatedPairsCount": len(raw_corrs),
                    "proposedResourceFamiliesCount": len(res_families),
                    "plannedNotes": new_notes[:50],
                }

            now = utc_now_iso()
            for n in new_notes:
                conn.execute(
                    "INSERT OR IGNORE INTO idea_notes (id, idea_id, category, body, created_at) VALUES (?, ?, ?, ?, ?)",
                    (n["id"], n["ideaId"], n["category"], n["body"], now),
                )

            meta_summary = {
                "appliedAt": now,
                "actor": norm_actor,
                "notesAdded": len(new_notes),
                "wedgesCount": len(wedges),
                "correlatedPairsCount": len(raw_corrs),
                "nearDuplicatesCount": len(raw_dups),
                "proposedResourceFamiliesCount": len(res_families),
                "suspectsCount": len(raw_suspects),
                "models": report.get("models") or {},
            }
            conn.execute(
                "INSERT OR REPLACE INTO meta_kv (key, value_json, updated_at) VALUES ('last_hygiene_applied', ?, ?)",
                (json.dumps(meta_summary, ensure_ascii=False), now),
            )
            run_rec = _record_agent_run_in_conn(
                conn,
                actor=norm_actor,
                action="hygiene_apply",
                dry_run=False,
                affected_count=len(new_notes),
                summary=(
                    f"Applied local Gemma correlation report: added {len(new_notes)} DECISION audit notes "
                    f"({skipped_existing} already present; {len(wedges)} wedges, {len(raw_corrs)} correlated pairs, {len(res_families)} resource families)."
                ),
                details=meta_summary,
                now=now,
            )
            conn.commit()
            export_snapshot(conn)

        backup_info = backup_db(BACKUPS_DIR)
        return {
            "ok": True,
            "dryRun": False,
            "actor": norm_actor,
            "appliedNotesCount": len(new_notes),
            "skippedExistingCount": skipped_existing,
            "missingIdeasCount": len(missing_ideas),
            "wedgesCount": len(wedges),
            "correlatedPairsCount": len(raw_corrs),
            "proposedResourceFamiliesCount": len(res_families),
            "agentRun": run_rec,
            "backup": backup_info,
        }


def delete_note(note_id: str) -> bool:
    with _DB_LOCK:
        init_db()
        with get_connection() as conn:
            cur = conn.execute("DELETE FROM idea_notes WHERE id = ?", (note_id,))
            conn.commit()
            if cur.rowcount > 0:
                export_snapshot(conn)
            return cur.rowcount > 0


def link_entity(idea_id: str, entity_id: str, relation: str = "supplier", sequence_step: int = 1, role_note: str = "") -> dict:
    with _DB_LOCK:
        init_db()
        _, valid_relations = _valid_roles_and_relations()
        rel = str(relation or "supplier").lower()
        if rel not in valid_relations:
            rel = "supplier"
        step = max(1, min(20, int(sequence_step or 1)))
        with get_connection() as conn:
            if not conn.execute("SELECT 1 FROM ideas WHERE id = ?", (idea_id,)).fetchone():
                raise ValueError(f"Unknown ideaId: {idea_id}")
            if not conn.execute("SELECT 1 FROM entities WHERE id = ?", (entity_id,)).fetchone():
                raise ValueError(f"Unknown entityId: {entity_id}")
            _upsert_link_row(conn, idea_id, entity_id, rel, step, role_note, overwrite=True)
            conn.commit()
            export_snapshot(conn)
        return {"ideaId": idea_id, "entityId": entity_id, "relation": rel, "sequenceStep": step, "roleNote": str(role_note or "").strip()}


def unlink_entity(idea_id: str, entity_id: str, relation: str | None = None) -> bool:
    with _DB_LOCK:
        init_db()
        with get_connection() as conn:
            if relation:
                cur = conn.execute(
                    "DELETE FROM idea_entities WHERE idea_id = ? AND entity_id = ? AND relation = ?",
                    (idea_id, entity_id, relation.lower()),
                )
            else:
                cur = conn.execute(
                    "DELETE FROM idea_entities WHERE idea_id = ? AND entity_id = ?",
                    (idea_id, entity_id),
                )
            conn.commit()
            if cur.rowcount > 0:
                export_snapshot(conn)
            return cur.rowcount > 0


def get_merged_aliases_readonly(meta: dict[str, Any] | None = None) -> dict[str, str]:
    m = meta or meta_loader.load_meta_bundle()
    aliases: dict[str, str] = {}
    tax_aliases = m.get("taxonomy", {}).get("mergedIdeaAliases")
    if isinstance(tax_aliases, dict):
        for k, v in tax_aliases.items():
            if k and v:
                aliases[str(k).strip()] = str(v).strip()
    if DB_PATH.exists():
        ro_conn = sqlite3.connect(f"file:{DB_PATH}?mode=ro", uri=True, timeout=10.0, factory=_AutoCloseConnection)
        ro_conn.row_factory = sqlite3.Row
        try:
            row = ro_conn.execute("SELECT value_json FROM meta_kv WHERE key = 'merged_idea_aliases'").fetchone()
            if row:
                kv_aliases = json.loads(row["value_json"])
                if isinstance(kv_aliases, dict):
                    for k, v in kv_aliases.items():
                        if k and v:
                            aliases[str(k).strip()] = str(v).strip()
        except Exception:
            pass
        finally:
            ro_conn.close()
    return aliases


def get_cluster_summary() -> dict[str, Any]:
    meta = meta_loader.load_meta_bundle()
    state = read_state_readonly()
    cands = state.get("candidates") or []
    buyers = state.get("buyers") or []
    exps = state.get("experiments") or []
    profile = state.get("profile")

    tax = meta.get("taxonomy", {})
    sem_defs = {sc["key"]: sc for sc in tax.get("semanticClusters", []) if sc.get("key")}
    verdict_defs = tax.get("verdictClusters", [])
    default_sem = next((sc["key"] for sc in tax.get("semanticClusters", []) if sc.get("isDefault")), "sem-saas-workflow")
    default_track = (tax.get("tracks") or ["SaaS & Workflow"])[0]

    sem_counts: dict[str, dict[str, Any]] = {
        k: {"key": k, "label": v.get("label", k), "description": v.get("description", ""), "count": 0, "inLimitsCount": 0}
        for k, v in sem_defs.items()
    }
    track_counts: dict[str, int] = {}
    verdict_tier_counts: dict[str, int] = {}
    tag_counts: dict[str, int] = {}

    for c in cands:
        ev = meta_loader.evaluate_candidate(c, profile=profile, meta=meta, buyers=buyers, experiments=exps)
        sc_key = c.get("semanticCluster") or default_sem
        if sc_key not in sem_counts:
            sem_counts[sc_key] = {"key": sc_key, "label": sc_key, "description": "", "count": 0, "inLimitsCount": 0}
        sem_counts[sc_key]["count"] += 1
        if ev["limitStatus"] == "IN_LIMITS":
            sem_counts[sc_key]["inLimitsCount"] += 1

        tr = str(c.get("track") or default_track)
        track_counts[tr] = track_counts.get(tr, 0) + 1

        tier = str((ev.get("verdict") or {}).get("tier") or "MARGIN_OR_VOLUME_WATCH")
        verdict_tier_counts[tier] = verdict_tier_counts.get(tier, 0) + 1

        for t in c.get("tags") or []:
            tag_counts[t] = tag_counts.get(t, 0) + 1

    verdict_clusters: list[dict[str, Any]] = []
    for vc in verdict_defs:
        tiers = set(vc.get("tiers") or [])
        cnt = sum(verdict_tier_counts.get(t, 0) for t in tiers)
        verdict_clusters.append({
            "key": vc["key"],
            "label": vc["label"],
            "tiers": sorted(tiers),
            "count": cnt,
        })

    return {
        "ok": True,
        "totalIdeas": len(cands),
        "semantic": list(sem_counts.values()),
        "track": [{"track": k, "count": v} for k, v in sorted(track_counts.items(), key=lambda x: (-x[1], x[0]))],
        "verdict": verdict_clusters,
        "verdictTierCounts": verdict_tier_counts,
        "tagCounts": dict(sorted(tag_counts.items(), key=lambda x: (-x[1], x[0]))),
    }


def _default_self_graph(meta: dict[str, Any] | None = None) -> dict[str, Any]:
    m = meta or meta_loader.load_meta_bundle()
    pd = meta_loader.get_default_profile(m)
    return {
        "id": "default",
        "capitalCeiling": float(pd.get("hardCap", 25000)),
        "runwayMonths": 12.0,
        "weeklyHoursAvailable": 20.0,
        "paybackHorizonDays": 60,
        "riskTolerance": "balanced",
        "verifiableSkills": [],
        "ownedAssets": [],
        "socialAgency": [],
        "interests": [],
        "antiGoals": [],
        "groundRealitiesNote": "",
        "currencyCode": "USD",
        "fxRateToUsd": 1.0,
        "updatedAt": "",
    }


def _normalize_currency_code(raw: Any) -> str:
    s = re.sub(r"[^A-Za-z]", "", str(raw or "USD")).upper()[:3]
    return s if len(s) == 3 else "USD"


def _normalize_fx_rate(raw: Any, code: str) -> float:
    if code == "USD":
        return 1.0
    try:
        v = float(raw)
        if v > 0 and v < 1000000:
            return round(v, 4)
    except (TypeError, ValueError):
        pass
    return 1.0


def _read_self_graph_from_conn(conn: sqlite3.Connection, meta: dict[str, Any] | None = None) -> dict[str, Any]:
    tables = _existing_tables(conn)
    base = _default_self_graph(meta)
    if "self_graph" not in tables:
        return base
    row = conn.execute("SELECT * FROM self_graph WHERE id = 'default'").fetchone()
    if row is None:
        return base
    row_keys = set(row.keys())
    def _jload(raw_txt: Any, fallback: list[Any]) -> list[Any]:
        try:
            val = json.loads(raw_txt or "[]")
            return val if isinstance(val, list) else fallback
        except (TypeError, json.JSONDecodeError):
            return fallback
    return {
        "id": "default",
        "capitalCeiling": float(row["capital_ceiling"]),
        "runwayMonths": float(row["runway_months"]),
        "weeklyHoursAvailable": float(row["weekly_hours_available"]),
        "paybackHorizonDays": int(row["payback_horizon_days"]),
        "riskTolerance": str(row["risk_tolerance"] or "balanced"),
        "verifiableSkills": _jload(row["verifiable_skills_json"], []),
        "ownedAssets": _jload(row["owned_assets_json"], []),
        "socialAgency": _jload(row["social_agency_json"], []),
        "interests": _jload(row["interests_json"], []) if "interests_json" in row_keys else [],
        "antiGoals": _jload(row["anti_goals_json"], []) if "anti_goals_json" in row_keys else [],
        "groundRealitiesNote": str(row["ground_realities_note"] or "") if "ground_realities_note" in row_keys else "",
        "currencyCode": _normalize_currency_code(row["currency_code"]) if "currency_code" in row_keys else "USD",
        "fxRateToUsd": _normalize_fx_rate(row["fx_rate_to_usd"], _normalize_currency_code(row["currency_code"])) if "fx_rate_to_usd" in row_keys and "currency_code" in row_keys else 1.0,
        "updatedAt": str(row["updated_at"] or ""),
    }


def _upsert_self_graph_row(
    conn: sqlite3.Connection,
    sg: dict[str, Any],
    now: str | None = None,
    meta: dict[str, Any] | None = None,
) -> dict[str, Any]:
    ts = now or utc_now_iso()
    base = _default_self_graph(meta)
    cap = max(0.0, float(sg.get("capitalCeiling", sg.get("capital_ceiling", base["capitalCeiling"]))))
    runway = max(0.5, float(sg.get("runwayMonths", sg.get("runway_months", base["runwayMonths"]))))
    hrs = max(1.0, float(sg.get("weeklyHoursAvailable", sg.get("weekly_hours_available", base["weeklyHoursAvailable"]))))
    payback = max(1, round(float(sg.get("paybackHorizonDays", sg.get("payback_horizon_days", base["paybackHorizonDays"])))))
    risk = str(sg.get("riskTolerance") or sg.get("risk_tolerance") or base["riskTolerance"]).strip().lower()
    if risk not in ("conservative", "balanced", "aggressive"):
        risk = "balanced"
    skills = sg.get("verifiableSkills") if isinstance(sg.get("verifiableSkills"), list) else (sg.get("verifiable_skills") if isinstance(sg.get("verifiable_skills"), list) else [])
    assets = sg.get("ownedAssets") if isinstance(sg.get("ownedAssets"), list) else (sg.get("owned_assets") if isinstance(sg.get("owned_assets"), list) else [])
    agency = sg.get("socialAgency") if isinstance(sg.get("socialAgency"), list) else (sg.get("social_agency") if isinstance(sg.get("social_agency"), list) else [])
    interests = sg.get("interests") if isinstance(sg.get("interests"), list) else []
    anti_goals = sg.get("antiGoals") if isinstance(sg.get("antiGoals"), list) else (sg.get("anti_goals") if isinstance(sg.get("anti_goals"), list) else [])
    ground_note = str(sg.get("groundRealitiesNote") if sg.get("groundRealitiesNote") is not None else sg.get("ground_realities_note", "")).strip()
    cur_code = _normalize_currency_code(sg.get("currencyCode") if sg.get("currencyCode") is not None else sg.get("currency_code", base.get("currencyCode", "USD")))
    fx_rate = _normalize_fx_rate(sg.get("fxRateToUsd") if sg.get("fxRateToUsd") is not None else sg.get("fx_rate_to_usd", base.get("fxRateToUsd", 1.0)), cur_code)

    conn.execute(
        """INSERT INTO self_graph (
            id, capital_ceiling, runway_months, weekly_hours_available, payback_horizon_days,
            risk_tolerance, verifiable_skills_json, owned_assets_json, social_agency_json,
            interests_json, anti_goals_json, ground_realities_note, currency_code, fx_rate_to_usd, updated_at
        ) VALUES ('default', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
            capital_ceiling=excluded.capital_ceiling,
            runway_months=excluded.runway_months,
            weekly_hours_available=excluded.weekly_hours_available,
            payback_horizon_days=excluded.payback_horizon_days,
            risk_tolerance=excluded.risk_tolerance,
            verifiable_skills_json=excluded.verifiable_skills_json,
            owned_assets_json=excluded.owned_assets_json,
            social_agency_json=excluded.social_agency_json,
            interests_json=excluded.interests_json,
            anti_goals_json=excluded.anti_goals_json,
            ground_realities_note=excluded.ground_realities_note,
            currency_code=excluded.currency_code,
            fx_rate_to_usd=excluded.fx_rate_to_usd,
            updated_at=excluded.updated_at""",
        (
            cap,
            runway,
            hrs,
            payback,
            risk,
            json.dumps(skills, ensure_ascii=False),
            json.dumps(assets, ensure_ascii=False),
            json.dumps(agency, ensure_ascii=False),
            json.dumps(interests, ensure_ascii=False),
            json.dumps(anti_goals, ensure_ascii=False),
            ground_note,
            cur_code,
            fx_rate,
            ts,
        ),
    )
    # Sync single-source budget ceiling into profile.hardCap in meta_kv
    prof_row = conn.execute("SELECT value_json FROM meta_kv WHERE key='profile'").fetchone()
    try:
        prof_obj = json.loads(prof_row["value_json"]) if prof_row and prof_row["value_json"] else {}
    except (TypeError, ValueError, json.JSONDecodeError):
        prof_obj = {}
    if not isinstance(prof_obj, dict):
        prof_obj = {}
    prof_obj["hardCap"] = cap
    conn.execute(
        "INSERT OR REPLACE INTO meta_kv (key, value_json, updated_at) VALUES ('profile', ?, ?)",
        (json.dumps(prof_obj, ensure_ascii=False), ts),
    )
    return _read_self_graph_from_conn(conn, meta=meta)


WORKSPACE_EVIDENCE_OPP_ID = "__workspace__"


def _list_evidence_from_conn(conn: sqlite3.Connection, opportunity_id: str | None = None) -> list[dict[str, Any]]:
    tables = _existing_tables(conn)
    if "evidence_ledger" not in tables:
        return []
    link_map: dict[str, list[str]] = {}
    if "evidence_opportunity_links" in tables:
        for lr in conn.execute("SELECT evidence_id, opportunity_id FROM evidence_opportunity_links ORDER BY opportunity_id ASC").fetchall():
            link_map.setdefault(lr["evidence_id"], []).append(lr["opportunity_id"])

    rows = conn.execute(
        "SELECT * FROM evidence_ledger ORDER BY risk_weight DESC, created_at DESC, id ASC"
    ).fetchall()
    out: list[dict[str, Any]] = []
    for r in rows:
        opp_id = str(r["opportunity_id"] or "").strip()
        is_ws = opp_id == WORKSPACE_EVIDENCE_OPP_ID
        opp_ids = [x for x in link_map.get(r["id"], []) if x != WORKSPACE_EVIDENCE_OPP_ID]
        if opp_id and not is_ws and opp_id not in opp_ids:
            opp_ids.insert(0, opp_id)
        if opportunity_id and opportunity_id not in opp_ids and opp_id != opportunity_id:
            continue
        r_keys = set(r.keys())
        prior_raw = r["bayesian_prior_pct"] if "bayesian_prior_pct" in r_keys else None
        post_raw = r["bayesian_posterior_pct"] if "bayesian_posterior_pct" in r_keys else None
        out.append({
            "id": r["id"],
            "opportunityId": opp_id,
            "opportunityIds": opp_ids,
            "scope": "workspace" if is_ws else "opportunity",
            "claim": r["claim"],
            "category": r["category"],
            "confidence": r["confidence"],
            "riskWeight": int(r["risk_weight"]),
            "evidenceMode": r["evidence_mode"],
            "killCriterionIndex": int(r["kill_criterion_index"]),
            "sourceUrl": r["source_url"],
            "contradictsId": r["contradicts_id"],
            "stance": (str(r["stance"] or "").strip().lower() or "neutral") if "stance" in r_keys else "neutral",
            "commitmentTier": (str(r["commitment_tier"] or "").strip().lower()) if "commitment_tier" in r_keys else "",
            "bayesianPriorPct": int(prior_raw) if prior_raw is not None else None,
            "bayesianPosteriorPct": int(post_raw) if post_raw is not None else None,
            "actor": r["actor"],
            "createdAt": r["created_at"],
            "updatedAt": r["updated_at"],
        })
    return out


def _upsert_evidence_row(
    conn: sqlite3.Connection,
    ev: dict[str, Any],
    now: str | None = None,
    *,
    allow_workspace_scope: bool = False,
) -> str:
    ts = now or utc_now_iso()
    ev_id = str(ev.get("id") or f"ev-{uuid.uuid4().hex[:10]}").strip()
    opp_id = str(ev.get("opportunityId") or ev.get("opportunity_id") or "").strip()
    raw_oids_a = ev.get("opportunityIds")
    raw_oids_b = ev.get("opportunity_ids")
    raw_opp_ids: list[Any] = raw_oids_a if isinstance(raw_oids_a, list) else (raw_oids_b if isinstance(raw_oids_b, list) else [])
    opp_ids = [str(x).strip() for x in raw_opp_ids if str(x).strip() and str(x).strip() != WORKSPACE_EVIDENCE_OPP_ID]
    if opp_id and opp_id != WORKSPACE_EVIDENCE_OPP_ID and opp_id not in opp_ids:
        opp_ids.insert(0, opp_id)
    elif (not opp_id or opp_id == WORKSPACE_EVIDENCE_OPP_ID) and opp_ids:
        opp_id = opp_ids[0]
    if not opp_id:
        scope_val = str(ev.get("scope") or "").strip().lower()
        if allow_workspace_scope or scope_val == "workspace":
            opp_id = WORKSPACE_EVIDENCE_OPP_ID
        else:
            raise ValueError("Evidence atom requires opportunity_id.")

    claim = str(ev.get("claim") or "").strip()
    if not claim:
        raise ValueError("Evidence atom requires non-empty claim.")

    cat = str(ev.get("category") or "demand").strip().lower()
    valid_cats = {"demand", "pricing", "buyer_access", "feasibility", "unit_economics", "competition", "regulatory"}
    if cat not in valid_cats:
        cat = "demand"

    conf_raw = str(ev.get("confidence") or "Unknown").strip().title()
    if conf_raw not in ("Verified", "Assumed", "Contradicted", "Unknown"):
        raise ValueError(f"Invalid confidence '{ev.get('confidence')}' (expected Verified|Assumed|Contradicted|Unknown).")

    raw_rw = ev.get("riskWeight") if ev.get("riskWeight") is not None else ev.get("risk_weight", 3)
    rw = round(float(raw_rw) if raw_rw is not None else 3.0)
    rw = max(1, min(5, rw))
    mode = str(ev.get("evidenceMode") or ev.get("evidence_mode") or "desk").strip().lower()
    if mode not in ("desk", "market"):
        mode = "desk"
    raw_kc = ev.get("killCriterionIndex") if ev.get("killCriterionIndex") is not None else ev.get("kill_criterion_index", -1)
    kc_idx = int(raw_kc) if raw_kc is not None else -1
    src_url = str(ev.get("sourceUrl") or ev.get("source_url") or "").strip()
    c_id_raw = ev.get("contradictsId") if "contradictsId" in ev else ev.get("contradicts_id")
    c_id = str(c_id_raw).strip() if c_id_raw else None
    stance_raw = str(ev.get("stance") or "neutral").strip().lower()
    stance = stance_raw if stance_raw in ("supports", "refutes", "neutral") else "neutral"
    raw_tier = ev.get("commitmentTier") if ev.get("commitmentTier") is not None else ev.get("commitment_tier")
    tier_norm = str(raw_tier or "").strip().lower()
    commitment_tier = tier_norm if tier_norm in ("desk", "opinion", "time", "cash") else ""

    def _opt_pct(camel: str, snake: str) -> int | None:
        raw = ev.get(camel) if camel in ev else ev.get(snake)
        if raw is None or raw == "":
            return None
        try:
            return max(0, min(100, round(float(raw))))
        except (TypeError, ValueError):
            return None

    bayesian_prior_pct = _opt_pct("bayesianPriorPct", "bayesian_prior_pct")
    bayesian_posterior_pct = _opt_pct("bayesianPosteriorPct", "bayesian_posterior_pct")
    actor = normalize_actor(ev.get("actor"), default="founder")
    created = str(ev.get("createdAt") or ev.get("created_at") or ts)

    conn.execute(
        """INSERT INTO evidence_ledger (
            id, opportunity_id, claim, category, confidence, risk_weight,
            evidence_mode, kill_criterion_index, source_url, contradicts_id,
            stance, commitment_tier, bayesian_prior_pct, bayesian_posterior_pct,
            actor, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
            opportunity_id=excluded.opportunity_id,
            claim=excluded.claim,
            category=excluded.category,
            confidence=excluded.confidence,
            risk_weight=excluded.risk_weight,
            evidence_mode=excluded.evidence_mode,
            kill_criterion_index=excluded.kill_criterion_index,
            source_url=excluded.source_url,
            contradicts_id=excluded.contradicts_id,
            stance=excluded.stance,
            commitment_tier=excluded.commitment_tier,
            bayesian_prior_pct=excluded.bayesian_prior_pct,
            bayesian_posterior_pct=excluded.bayesian_posterior_pct,
            actor=excluded.actor,
            updated_at=excluded.updated_at""",
        (
            ev_id,
            opp_id,
            claim,
            cat,
            conf_raw,
            rw,
            mode,
            kc_idx,
            src_url,
            c_id,
            stance,
            commitment_tier,
            bayesian_prior_pct,
            bayesian_posterior_pct,
            actor,
            created,
            ts,
        ),
    )

    conn.execute("DELETE FROM evidence_opportunity_links WHERE evidence_id = ?", (ev_id,))
    for oid in opp_ids:
        if oid == WORKSPACE_EVIDENCE_OPP_ID:
            continue
        conn.execute(
            """INSERT OR IGNORE INTO evidence_opportunity_links (evidence_id, opportunity_id)
               SELECT ?, ? WHERE EXISTS (SELECT 1 FROM ideas WHERE id = ?)""",
            (ev_id, oid, oid),
        )
    return ev_id


def link_evidence_to_opportunities(
    evidence_id: str,
    opportunity_ids: list[str],
    actor: str = "founder",
) -> dict[str, Any]:
    """Attach a workspace-scoped (or existing) evidence atom to one or more opportunities."""
    eid = str(evidence_id or "").strip()
    if not eid:
        raise ValueError("evidence_id is required.")
    clean_oids = list(dict.fromkeys(str(x).strip() for x in (opportunity_ids or []) if str(x).strip() and str(x).strip() != WORKSPACE_EVIDENCE_OPP_ID))
    now = utc_now_iso()
    with _DB_LOCK:
        init_db()
        with get_connection() as conn:
            row = conn.execute("SELECT * FROM evidence_ledger WHERE id = ?", (eid,)).fetchone()
            if row is None:
                raise KeyError(f"Evidence atom '{eid}' not found.")
            valid_oids = [
                oid
                for oid in clean_oids
                if conn.execute("SELECT 1 FROM ideas WHERE id = ?", (oid,)).fetchone() is not None
            ]
            if clean_oids and not valid_oids:
                raise KeyError("None of the specified opportunity IDs exist in workspace.")
            primary_opp = valid_oids[0] if valid_oids else WORKSPACE_EVIDENCE_OPP_ID
            conn.execute(
                "UPDATE evidence_ledger SET opportunity_id = ?, actor = ?, updated_at = ? WHERE id = ?",
                (primary_opp, normalize_actor(actor), now, eid),
            )
            conn.execute("DELETE FROM evidence_opportunity_links WHERE evidence_id = ?", (eid,))
            for oid in valid_oids:
                conn.execute(
                    "INSERT OR IGNORE INTO evidence_opportunity_links (evidence_id, opportunity_id) VALUES (?, ?)",
                    (eid, oid),
                )
            conn.commit()
            export_snapshot(conn)
            updated = next((e for e in _list_evidence_from_conn(conn) if e["id"] == eid), None)
    return updated or {"id": eid, "opportunityId": primary_opp, "opportunityIds": valid_oids}


def _list_validation_bets_from_conn(conn: sqlite3.Connection, opportunity_id: str | None = None) -> list[dict[str, Any]]:
    tables = _existing_tables(conn)
    if "validation_bets" not in tables:
        return []
    if opportunity_id:
        rows = conn.execute(
            "SELECT * FROM validation_bets WHERE opportunity_id = ? ORDER BY updated_at DESC, id ASC",
            (opportunity_id,),
        ).fetchall()
    else:
        rows = conn.execute("SELECT * FROM validation_bets ORDER BY updated_at DESC, id ASC").fetchall()
    return [
        {
            "id": r["id"],
            "opportunityId": r["opportunity_id"],
            "evidenceId": r["evidence_id"],
            "title": r["title"],
            "hypothesis": r["hypothesis"],
            "successMetric": r["success_metric"],
            "deadline": r["deadline"],
            "timeBoxHours": float(r["time_box_hours"]),
            "budgetUsd": float(r["budget_usd"]),
            "status": r["status"],
            "outcome": r["outcome"],
            "createdAt": r["created_at"],
            "updatedAt": r["updated_at"],
        }
        for r in rows
    ]


def _upsert_validation_bet_row(
    conn: sqlite3.Connection,
    bet: dict[str, Any],
    now: str | None = None,
) -> str:
    ts = now or utc_now_iso()
    bid = str(bet.get("id") or f"bet-{uuid.uuid4().hex[:10]}").strip()
    opp_id = str(bet.get("opportunityId") or bet.get("opportunity_id") or "").strip()
    ev_id = str(bet.get("evidenceId") or bet.get("evidence_id") or "").strip()
    hyp = str(bet.get("hypothesis") or "").strip()
    metric = str(bet.get("successMetric") or bet.get("success_metric") or "").strip()
    if not opp_id or not hyp or not metric:
        raise ValueError("Validation Bet requires opportunity_id, hypothesis, and success_metric.")
    title = str(bet.get("title") or hyp[:64]).strip()
    deadline = str(bet.get("deadline") or "").strip()
    raw_tb = bet.get("timeBoxHours") if bet.get("timeBoxHours") is not None else bet.get("time_box_hours", 4)
    tb_hrs = max(0.5, float(raw_tb) if raw_tb is not None else 4.0)
    raw_bud = bet.get("budgetUsd") if bet.get("budgetUsd") is not None else bet.get("budget_usd", 0)
    budget = max(0.0, float(raw_bud) if raw_bud is not None else 0.0)
    st = str(bet.get("status") or "planned").strip().lower()
    if st not in ("planned", "running", "passed", "failed"):
        st = "planned"
    outcome = str(bet.get("outcome") or "").strip()
    created = str(bet.get("createdAt") or bet.get("created_at") or ts)

    conn.execute(
        """INSERT INTO validation_bets (
            id, opportunity_id, evidence_id, title, hypothesis, success_metric,
            deadline, time_box_hours, budget_usd, status, outcome, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
            opportunity_id=excluded.opportunity_id,
            evidence_id=excluded.evidence_id,
            title=excluded.title,
            hypothesis=excluded.hypothesis,
            success_metric=excluded.success_metric,
            deadline=excluded.deadline,
            time_box_hours=excluded.time_box_hours,
            budget_usd=excluded.budget_usd,
            status=excluded.status,
            outcome=excluded.outcome,
            updated_at=excluded.updated_at""",
        (bid, opp_id, ev_id, title, hyp, metric, deadline, tb_hrs, budget, st, outcome, created, ts),
    )
    return bid


def get_self_graph() -> dict[str, Any]:
    with _DB_LOCK:
        init_db()
        with get_connection() as conn:
            return _read_self_graph_from_conn(conn)


def save_self_graph(sg: dict[str, Any]) -> dict[str, Any]:
    with _DB_LOCK:
        init_db()
        now = utc_now_iso()
        with get_connection() as conn:
            saved = _upsert_self_graph_row(conn, sg, now=now)
            conn.commit()
            export_snapshot(conn)
            return saved


def list_evidence(opportunity_id: str | None = None) -> list[dict[str, Any]]:
    with _DB_LOCK:
        init_db()
        with get_connection() as conn:
            return _list_evidence_from_conn(conn, opportunity_id=opportunity_id)


def upsert_evidence(ev: dict[str, Any]) -> dict[str, Any]:
    with _DB_LOCK:
        init_db()
        now = utc_now_iso()
        with get_connection() as conn:
            ev_id = _upsert_evidence_row(conn, ev, now=now)
            conn.commit()
            export_snapshot(conn)
            items = _list_evidence_from_conn(conn)
            return next((x for x in items if x["id"] == ev_id), {})


def delete_evidence(ev_id: str) -> bool:
    with _DB_LOCK:
        init_db()
        with get_connection() as conn:
            cur = conn.execute("DELETE FROM evidence_ledger WHERE id = ?", (ev_id,))
            conn.commit()
            if cur.rowcount > 0:
                export_snapshot(conn)
                return True
            return False


def list_validation_bets(opportunity_id: str | None = None) -> list[dict[str, Any]]:
    with _DB_LOCK:
        init_db()
        with get_connection() as conn:
            return _list_validation_bets_from_conn(conn, opportunity_id=opportunity_id)


def upsert_validation_bet(bet: dict[str, Any]) -> dict[str, Any]:
    with _DB_LOCK:
        init_db()
        now = utc_now_iso()
        with get_connection() as conn:
            bid = _upsert_validation_bet_row(conn, bet, now=now)
            conn.commit()
            export_snapshot(conn)
            items = _list_validation_bets_from_conn(conn)
            return next((x for x in items if x["id"] == bid), {})


def delete_validation_bet(bet_id: str) -> bool:
    with _DB_LOCK:
        init_db()
        with get_connection() as conn:
            cur = conn.execute("DELETE FROM validation_bets WHERE id = ?", (bet_id,))
            conn.commit()
            if cur.rowcount > 0:
                export_snapshot(conn)
                return True
            return False


def _row_to_thought(row: sqlite3.Row) -> dict[str, Any]:
    r_keys = set(row.keys())

    def _jlist(raw: Any) -> list[str]:
        try:
            v = json.loads(raw or "[]")
            return [str(x) for x in v if str(x).strip()] if isinstance(v, list) else []
        except (TypeError, json.JSONDecodeError):
            return []
    return {
        "id": row["id"],
        "title": str(row["title"] or ""),
        "body": str(row["body"] or ""),
        "kind": str(row["kind"] or "spark"),
        "tags": _jlist(row["tags_json"]),
        "energyScore": int(row["energy_score"] or 3),
        "status": str(row["status"] or "raw"),
        "linkedIdeaIds": _jlist(row["linked_idea_ids_json"]),
        "linkedResourceKeys": _jlist(row["linked_resource_keys_json"]) if "linked_resource_keys_json" in r_keys else [],
        "promotedIdeaId": str(row["promoted_idea_id"] or ""),
        "sourceUrl": str(row["source_url"] or ""),
        "createdAt": str(row["created_at"] or ""),
        "updatedAt": str(row["updated_at"] or ""),
    }


def _normalize_thought_resource_keys(raw: Any) -> list[str]:
    if not isinstance(raw, list):
        return []
    out: list[str] = []
    seen: set[str] = set()
    valid_prefixes = ("entity", "resource", "equivalence_class", "idea")
    for item in raw:
        s = str(item or "").strip()
        if ":" not in s:
            continue
        prefix, ident = s.split(":", 1)
        prefix_clean = prefix.strip().lower()
        ident_clean = ident.strip()
        if prefix_clean not in valid_prefixes or not ident_clean:
            continue
        norm = f"{prefix_clean}:{ident_clean}"
        if norm not in seen:
            seen.add(norm)
            out.append(norm)
    return out


def _upsert_thought_row(conn: sqlite3.Connection, th: dict[str, Any], now: str | None = None) -> str:
    ts = now or utc_now_iso()
    tid = str(th.get("id") or f"th-{uuid.uuid4().hex[:8]}").strip()
    title = str(th.get("title") or "").strip()
    body = str(th.get("body") or "").strip()
    if not title and body:
        title = body.splitlines()[0][:80]
    if not title:
        raise ValueError("Thought title or body is required.")
    kind = str(th.get("kind") or "spark").strip().lower()
    if kind not in ("spark", "observation", "market_note", "interest", "question", "gemini_snippet"):
        kind = "spark"
    status = str(th.get("status") or "raw").strip().lower()
    if status not in ("raw", "incubating", "promoted", "archived"):
        status = "raw"
    try:
        energy = max(1, min(5, int(th.get("energyScore", th.get("energy_score", 3)))))
    except (TypeError, ValueError):
        energy = 3
    raw_tags_v = th.get("tags")
    tags_raw: list[Any] = raw_tags_v if isinstance(raw_tags_v, list) else []
    tags = [str(t).strip().lower() for t in tags_raw if str(t).strip()]
    raw_lnk_a = th.get("linkedIdeaIds")
    raw_lnk_b = th.get("linked_idea_ids")
    linked_raw: list[Any] = raw_lnk_a if isinstance(raw_lnk_a, list) else (raw_lnk_b if isinstance(raw_lnk_b, list) else [])
    linked = list(dict.fromkeys(str(x).strip() for x in linked_raw if str(x).strip()))
    has_lrk = ("linkedResourceKeys" in th) or ("linked_resource_keys" in th)
    raw_lrk = th.get("linkedResourceKeys") if "linkedResourceKeys" in th else th.get("linked_resource_keys")
    linked_res_keys = _normalize_thought_resource_keys(raw_lrk) if has_lrk else []
    promoted_id = str(th.get("promotedIdeaId") if th.get("promotedIdeaId") is not None else th.get("promoted_idea_id", "")).strip()
    if promoted_id and status == "raw":
        status = "promoted"
    src_url = str(th.get("sourceUrl") if th.get("sourceUrl") is not None else th.get("source_url", "")).strip()
    created_at = str(th.get("createdAt") or th.get("created_at") or ts)

    lrk_update_expr = (
        "excluded.linked_resource_keys_json"
        if has_lrk
        else "thoughts.linked_resource_keys_json"
    )
    conn.execute(
        f"""INSERT INTO thoughts (
            id, title, body, kind, tags_json, energy_score, status,
            linked_idea_ids_json, linked_resource_keys_json, promoted_idea_id, source_url, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
            title=excluded.title,
            body=excluded.body,
            kind=excluded.kind,
            tags_json=excluded.tags_json,
            energy_score=excluded.energy_score,
            status=excluded.status,
            linked_idea_ids_json=excluded.linked_idea_ids_json,
            linked_resource_keys_json={lrk_update_expr},
            promoted_idea_id=excluded.promoted_idea_id,
            source_url=excluded.source_url,
            updated_at=excluded.updated_at""",
        (
            tid,
            title,
            body,
            kind,
            json.dumps(tags, ensure_ascii=False),
            energy,
            status,
            json.dumps(linked, ensure_ascii=False),
            json.dumps(linked_res_keys, ensure_ascii=False),
            promoted_id,
            src_url,
            created_at,
            ts,
        ),
    )
    if has_lrk and "idea_links" in _existing_tables(conn):
        conn.execute(
            "DELETE FROM idea_links WHERE source_type = 'thought' AND source_id = ? AND relation = 'about_resource'",
            (tid,),
        )
        for rk in linked_res_keys:
            t_type, t_id = rk.split(":", 1)
            _upsert_idea_link_row(
                conn,
                {
                    "sourceType": "thought",
                    "sourceId": tid,
                    "targetType": t_type,
                    "targetId": t_id,
                    "relation": "about_resource",
                    "origin": "manual",
                },
                now=ts,
            )
    return tid


def _list_thoughts_from_conn(conn: sqlite3.Connection, status: str | None = None, kind: str | None = None) -> list[dict[str, Any]]:
    tables = _existing_tables(conn)
    if "thoughts" not in tables:
        return []
    rows = conn.execute("SELECT * FROM thoughts ORDER BY updated_at DESC, energy_score DESC, id ASC").fetchall()
    out = [_row_to_thought(r) for r in rows]
    if status:
        st = status.strip().lower()
        out = [x for x in out if x["status"] == st]
    if kind:
        kd = kind.strip().lower()
        out = [x for x in out if x["kind"] == kd]
    return out


def list_thoughts(status: str | None = None, kind: str | None = None) -> list[dict[str, Any]]:
    with _DB_LOCK:
        init_db()
        with get_connection() as conn:
            return _list_thoughts_from_conn(conn, status=status, kind=kind)


def upsert_thought(th: dict[str, Any]) -> dict[str, Any]:
    with _DB_LOCK:
        init_db()
        now = utc_now_iso()
        with get_connection() as conn:
            tid = _upsert_thought_row(conn, th, now=now)
            conn.commit()
            export_snapshot(conn)
            row = conn.execute("SELECT * FROM thoughts WHERE id = ?", (tid,)).fetchone()
            return _row_to_thought(row)


def delete_thought(thought_id: str) -> bool:
    with _DB_LOCK:
        init_db()
        with get_connection() as conn:
            cur = conn.execute("DELETE FROM thoughts WHERE id = ?", (thought_id,))
            conn.commit()
            if cur.rowcount > 0:
                export_snapshot(conn)
                return True
            return False


def _row_to_idea_link(row: sqlite3.Row) -> dict[str, Any]:
    return {
        "id": row["id"],
        "sourceType": str(row["source_type"] or "idea"),
        "sourceId": str(row["source_id"] or ""),
        "targetType": str(row["target_type"] or "idea"),
        "targetId": str(row["target_id"] or ""),
        "relation": str(row["relation"] or "synergy"),
        "note": str(row["note"] or ""),
        "strength": int(row["strength"] or 3),
        "origin": str(row["origin"] or "manual"),
        "createdAt": str(row["created_at"] or ""),
        "updatedAt": str(row["updated_at"] or ""),
    }


def _upsert_idea_link_row(conn: sqlite3.Connection, lk: dict[str, Any], now: str | None = None) -> str:
    ts = now or utc_now_iso()
    src_type = str(lk.get("sourceType") or lk.get("source_type") or "idea").strip().lower()
    tgt_type = str(lk.get("targetType") or lk.get("target_type") or "idea").strip().lower()
    if src_type not in VALID_LINK_NODE_TYPES:
        src_type = "idea"
    if tgt_type not in VALID_LINK_NODE_TYPES:
        tgt_type = "idea"
    src_id = str(lk.get("sourceId") or lk.get("source_id") or "").strip()
    tgt_id = str(lk.get("targetId") or lk.get("target_id") or "").strip()
    if not src_id or not tgt_id:
        raise ValueError("Both sourceId and targetId are required.")
    if src_type == tgt_type and src_id == tgt_id:
        raise ValueError("Cannot link an item to itself.")
    relation = str(lk.get("relation") or "synergy").strip().lower()
    if relation not in VALID_LINK_RELATIONS:
        relation = "synergy"
    try:
        strength = max(1, min(5, int(lk.get("strength", 3))))
    except (TypeError, ValueError):
        strength = 3
    note = str(lk.get("note") or "").strip()
    origin = str(lk.get("origin") or "manual").strip().lower()
    if origin not in ("manual", "gemini", "local_gemma"):
        origin = "manual"
    lid = str(lk.get("id") or f"lk-{hashlib.sha1(f'{src_type}:{src_id}|{tgt_type}:{tgt_id}|{relation}'.encode()).hexdigest()[:10]}").strip()
    created_at = str(lk.get("createdAt") or lk.get("created_at") or ts)

    conn.execute(
        """INSERT INTO idea_links (
            id, source_type, source_id, target_type, target_id,
            relation, note, strength, origin, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(source_type, source_id, target_type, target_id, relation) DO UPDATE SET
            note=CASE WHEN excluded.note != '' THEN excluded.note ELSE idea_links.note END,
            strength=excluded.strength,
            origin=excluded.origin,
            updated_at=excluded.updated_at""",
        (lid, src_type, src_id, tgt_type, tgt_id, relation, note, strength, origin, created_at, ts),
    )
    row = conn.execute(
        "SELECT id FROM idea_links WHERE source_type = ? AND source_id = ? AND target_type = ? AND target_id = ? AND relation = ?",
        (src_type, src_id, tgt_type, tgt_id, relation),
    ).fetchone()
    return str(row["id"]) if row else lid


def _list_idea_links_from_conn(conn: sqlite3.Connection, item_id: str | None = None) -> list[dict[str, Any]]:
    tables = _existing_tables(conn)
    if "idea_links" not in tables:
        return []
    if item_id:
        rows = conn.execute(
            "SELECT * FROM idea_links WHERE source_id = ? OR target_id = ? ORDER BY strength DESC, updated_at DESC, id ASC",
            (item_id, item_id),
        ).fetchall()
    else:
        rows = conn.execute("SELECT * FROM idea_links ORDER BY strength DESC, updated_at DESC, id ASC").fetchall()
    return [_row_to_idea_link(r) for r in rows]


def list_idea_links(item_id: str | None = None) -> list[dict[str, Any]]:
    with _DB_LOCK:
        init_db()
        with get_connection() as conn:
            return _list_idea_links_from_conn(conn, item_id=item_id)


def upsert_idea_link(lk: dict[str, Any]) -> dict[str, Any]:
    with _DB_LOCK:
        init_db()
        now = utc_now_iso()
        with get_connection() as conn:
            lid = _upsert_idea_link_row(conn, lk, now=now)
            conn.commit()
            export_snapshot(conn)
            row = conn.execute("SELECT * FROM idea_links WHERE id = ?", (lid,)).fetchone()
            return _row_to_idea_link(row)


def delete_idea_link(link_id: str) -> bool:
    with _DB_LOCK:
        init_db()
        with get_connection() as conn:
            cur = conn.execute("DELETE FROM idea_links WHERE id = ?", (link_id,))
            conn.commit()
            if cur.rowcount > 0:
                export_snapshot(conn)
                return True
            return False


def _normalize_autopilot_config(raw: Any) -> dict[str, Any]:
    cfg = dict(DEFAULT_AUTOPILOT_CONFIG)
    if not isinstance(raw, dict):
        return cfg
    if "enabled" in raw:
        cfg["enabled"] = bool(raw["enabled"])
    if "defaultTargetRunner" in raw:
        tr = str(raw["defaultTargetRunner"] or "gemini_app").strip().lower()
        cfg["defaultTargetRunner"] = tr if tr in VALID_TARGET_RUNNERS else "gemini_app"
    if "cliRunner" in raw:
        cr = str(raw["cliRunner"] or "agy").strip().lower()
        cfg["cliRunner"] = cr if cr in VALID_CLI_RUNNERS else "agy"
    if "model" in raw:
        cfg["model"] = str(raw["model"] or "").strip()[:120]
    if "effort" in raw:
        ef = str(raw["effort"] or "").strip().lower()
        cfg["effort"] = ef if ef in ("", "none", "low", "medium", "high", "xhigh", "max") else ""
    if "mode" in raw:
        md = str(raw["mode"] or "").strip().lower()
        cfg["mode"] = md if md in ("", "auto", "accept-edits", "plan") else ""
    for int_k, lo, hi in (
        ("timeoutSec", 30, 1800),
        ("maxJobsPerDay", 1, 200),
        ("maxAntigravityJobsPerDay", 0, 100),
        ("maxJobsPerRun", 1, 10),
        ("maxChainDepth", 0, 5),
        ("cooldownHoursPerTarget", 0, 720),
        ("topVoiLimit", 1, 20),
        ("rawThoughtsMinCount", 1, 50),
        ("patternScanIntervalHours", 1, 720),
        ("circuitDefectLimit", 0, 20),
        ("leaseTimeoutMinutes", 2, 120),
    ):
        if int_k in raw and raw[int_k] is not None:
            try:
                cfg[int_k] = max(lo, min(hi, round(float(raw[int_k]))))
            except (TypeError, ValueError):
                pass
    if "topVoiMinScore" in raw and raw["topVoiMinScore"] is not None:
        try:
            cfg["topVoiMinScore"] = max(0.0, min(1000.0, float(raw["topVoiMinScore"])))
        except (TypeError, ValueError):
            pass
    for bool_k in (
        "autoEnqueueTopVoiGaps",
        "autoEnqueueRawThoughts",
        "autoEnqueuePatternScan",
        "autoChainRecommendedGaps",
        "autoEnqueue6dGaps",
        "autoEnqueueCircuitDefects",
        "syncOutboxMarkdown",
    ):
        if bool_k in raw:
            cfg[bool_k] = bool(raw[bool_k])
    return cfg


def _read_autopilot_config_from_conn(conn: sqlite3.Connection) -> dict[str, Any]:
    tables = _existing_tables(conn)
    if "meta_kv" not in tables:
        return dict(DEFAULT_AUTOPILOT_CONFIG)
    row = conn.execute("SELECT value_json FROM meta_kv WHERE key = 'autopilot_config'").fetchone()
    if not row:
        return dict(DEFAULT_AUTOPILOT_CONFIG)
    try:
        return _normalize_autopilot_config(json.loads(row["value_json"]))
    except (TypeError, json.JSONDecodeError):
        return dict(DEFAULT_AUTOPILOT_CONFIG)


def get_autopilot_config(conn: sqlite3.Connection | None = None) -> dict[str, Any]:
    if conn is not None:
        return _read_autopilot_config_from_conn(conn)
    with _DB_LOCK:
        init_db()
        with get_connection() as own_conn:
            return _read_autopilot_config_from_conn(own_conn)


def save_autopilot_config(patch: dict[str, Any]) -> dict[str, Any]:
    if not isinstance(patch, dict):
        raise ValueError("Autopilot config patch must be a JSON object.")
    with _DB_LOCK:
        init_db()
        now = utc_now_iso()
        with get_connection() as conn:
            cur = _read_autopilot_config_from_conn(conn)
            merged = _normalize_autopilot_config({**cur, **patch})
            conn.execute(
                "INSERT OR REPLACE INTO meta_kv (key, value_json, updated_at) VALUES ('autopilot_config', ?, ?)",
                (json.dumps(merged, ensure_ascii=False), now),
            )
            conn.commit()
            export_snapshot(conn)
            return merged


def _safe_json_loads(raw: Any, default: Any) -> Any:
    if raw is None or raw == "":
        return default
    try:
        return json.loads(raw)
    except (TypeError, json.JSONDecodeError):
        return default


def _row_to_research_job(row: sqlite3.Row, include_prompt: bool = True) -> dict[str, Any]:
    r_keys = set(row.keys())
    alerts = _safe_json_loads(row["alerts_json"], [])
    if not isinstance(alerts, list):
        alerts = []
    unread_alerts = [a for a in alerts if isinstance(a, dict) and not a.get("acknowledged")]
    out: dict[str, Any] = {
        "id": row["id"],
        "jobType": str(row["job_type"] or "research_gap"),
        "status": str(row["status"] or "queued"),
        "targetRunner": str(row["target_runner"] or "gemini_app") if "target_runner" in r_keys else "gemini_app",
        "priority": float(row["priority"] if row["priority"] is not None else 50.0),
        "dedupKey": str(row["dedup_key"] or ""),
        "title": str(row["title"] or ""),
        "opportunityId": str(row["opportunity_id"] or ""),
        "evidenceId": str(row["evidence_id"] or ""),
        "thoughtIds": _safe_json_loads(row["thought_ids_json"], []),
        "opportunityIds": _safe_json_loads(row["opportunity_ids_json"], []),
        "mode": str(row["mode"] or "research_gap"),
        "params": _safe_json_loads(row["params_json"], {}),
        "outboxRelPath": str(row["outbox_rel_path"] or "") if "outbox_rel_path" in r_keys else "",
        "schemaVersion": str(row["schema_version"] or "1.2"),
        "source": str(row["source"] or "manual"),
        "parentJobId": str(row["parent_job_id"] or ""),
        "chainDepth": int(row["chain_depth"] or 0),
        "requestedBy": str(row["requested_by"] or "founder"),
        "claimedBy": str(row["claimed_by"] or ""),
        "claimedActor": str(row["claimed_actor"] or ""),
        "leaseToken": str(row["lease_token"] or ""),
        "leaseExpiresAt": str(row["lease_expires_at"] or ""),
        "attempts": int(row["attempts"] or 0),
        "maxAttempts": int(row["max_attempts"] or 3),
        "nextEligibleAt": str(row["next_eligible_at"] or ""),
        "commitSummary": _safe_json_loads(row["commit_summary_json"], {}),
        "alerts": alerts,
        "unreadAlertsCount": len(unread_alerts),
        "errorMessage": str(row["error_message"] or ""),
        "createdAt": str(row["created_at"] or ""),
        "startedAt": str(row["started_at"] or ""),
        "completedAt": str(row["completed_at"] or ""),
        "updatedAt": str(row["updated_at"] or ""),
    }
    if include_prompt:
        out["promptText"] = str(row["prompt_text"] or "")
        out["resultRaw"] = str(row["result_raw"] or "")
        out["resultPayload"] = _safe_json_loads(row["result_payload_json"], {})
    return out


def _row_to_job_event(row: sqlite3.Row) -> dict[str, Any]:
    return {
        "id": row["id"],
        "jobId": row["job_id"],
        "eventType": str(row["event_type"] or ""),
        "actor": str(row["actor"] or "founder"),
        "message": str(row["message"] or ""),
        "details": _safe_json_loads(row["details_json"], {}),
        "createdAt": str(row["created_at"] or ""),
    }


def _row_to_worker_heartbeat(row: sqlite3.Row) -> dict[str, Any]:
    return {
        "workerId": row["worker_id"],
        "runnerType": str(row["runner_type"] or "agy_cli"),
        "actor": str(row["actor"] or "antigravity"),
        "status": str(row["status"] or "idle"),
        "currentJobId": str(row["current_job_id"] or ""),
        "jobsCompleted": int(row["jobs_completed"] or 0),
        "jobsFailed": int(row["jobs_failed"] or 0),
        "lastError": str(row["last_error"] or ""),
        "meta": _safe_json_loads(row["meta_json"], {}),
        "lastSeenAt": str(row["last_seen_at"] or ""),
    }


def _list_unread_research_alerts_from_conn(conn: sqlite3.Connection, limit: int = 50) -> list[dict[str, Any]]:
    tables = _existing_tables(conn)
    if "research_jobs" not in tables:
        return []
    rows = conn.execute(
        "SELECT id, title, opportunity_id, evidence_id, completed_at, alerts_json FROM research_jobs WHERE alerts_json != '[]' ORDER BY completed_at DESC, updated_at DESC LIMIT 200"
    ).fetchall()
    out: list[dict[str, Any]] = []
    for r in rows:
        alerts = _safe_json_loads(r["alerts_json"], [])
        if not isinstance(alerts, list):
            continue
        for al in alerts:
            if not isinstance(al, dict) or al.get("acknowledged"):
                continue
            out.append({
                **al,
                "jobId": r["id"],
                "jobTitle": r["title"],
                "opportunityId": al.get("opportunityId") or r["opportunity_id"] or "",
                "evidenceId": al.get("evidenceId") or r["evidence_id"] or "",
                "completedAt": r["completed_at"] or "",
            })
            if len(out) >= limit:
                return out
    return out


def list_unread_research_alerts(conn: sqlite3.Connection | None = None, limit: int = 50) -> list[dict[str, Any]]:
    if conn is not None:
        return _list_unread_research_alerts_from_conn(conn, limit=limit)
    with _DB_LOCK:
        init_db()
        with get_connection() as own_conn:
            return _list_unread_research_alerts_from_conn(own_conn, limit=limit)


def _get_research_queue_summary_from_conn(conn: sqlite3.Connection) -> dict[str, Any]:
    empty = {
        "queued": 0,
        "leased": 0,
        "running": 0,
        "completed": 0,
        "failed": 0,
        "cancelled": 0,
        "deadLetter": 0,
        "active": 0,
        "unreadAlerts": 0,
        "highAlerts": 0,
        "byRunner": {"gemini_app": 0, "antigravity": 0, "any": 0},
        "todayTotal": 0,
        "todayAntigravity": 0,
        "activeByOppId": {},
        "activeByEvidenceId": {},
    }
    tables = _existing_tables(conn)
    if "research_jobs" not in tables:
        return empty
    summary = dict(empty)
    summary["byRunner"] = {"gemini_app": 0, "antigravity": 0, "any": 0}
    summary["activeByOppId"] = {}
    summary["activeByEvidenceId"] = {}
    key_map = {
        "queued": "queued",
        "leased": "leased",
        "running": "running",
        "completed": "completed",
        "failed": "failed",
        "cancelled": "cancelled",
        "dead_letter": "deadLetter",
    }
    for r in conn.execute("SELECT status, COUNT(*) AS cnt FROM research_jobs GROUP BY status").fetchall():
        sk = key_map.get(str(r["status"] or "").lower())
        if sk:
            summary[sk] = int(r["cnt"] or 0)
    summary["active"] = summary["queued"] + summary["leased"] + summary["running"]

    for r in conn.execute(
        "SELECT target_runner, COUNT(*) AS cnt FROM research_jobs WHERE status IN ('queued','leased','running') GROUP BY target_runner"
    ).fetchall():
        tr = str(r["target_runner"] or "gemini_app").lower()
        if tr in summary["byRunner"]:
            summary["byRunner"][tr] = int(r["cnt"] or 0)

    today_prefix = utc_now_iso()[:10]
    summary["todayTotal"] = int(
        conn.execute("SELECT COUNT(*) FROM research_jobs WHERE created_at LIKE ?", (f"{today_prefix}%",)).fetchone()[0]
    )
    summary["todayAntigravity"] = int(
        conn.execute(
            """SELECT COUNT(*) FROM research_jobs
               WHERE (claimed_actor = 'antigravity' OR claimed_by LIKE 'antigravity%' OR claimed_by LIKE 'agy%')
                 AND (started_at LIKE ? OR completed_at LIKE ?)""",
            (f"{today_prefix}%", f"{today_prefix}%"),
        ).fetchone()[0]
    )

    for r in conn.execute(
        "SELECT id, status, target_runner, opportunity_id, evidence_id FROM research_jobs WHERE status IN ('queued','leased','running')"
    ).fetchall():
        info = {"jobId": r["id"], "status": r["status"], "targetRunner": r["target_runner"]}
        if r["opportunity_id"]:
            summary["activeByOppId"][r["opportunity_id"]] = info
        if r["evidence_id"]:
            summary["activeByEvidenceId"][r["evidence_id"]] = info

    alerts = _list_unread_research_alerts_from_conn(conn, limit=200)
    summary["unreadAlerts"] = len(alerts)
    summary["highAlerts"] = sum(1 for a in alerts if str(a.get("severity") or "").lower() == "high")
    return summary


def get_research_queue_summary(conn: sqlite3.Connection | None = None) -> dict[str, Any]:
    if conn is not None:
        return _get_research_queue_summary_from_conn(conn)
    with _DB_LOCK:
        init_db()
        with get_connection() as own_conn:
            return _get_research_queue_summary_from_conn(own_conn)


def _queue_counts_for_stats(conn: sqlite3.Connection) -> dict[str, int]:
    s = _get_research_queue_summary_from_conn(conn)
    return {
        "queuedJobsCount": int(s["queued"]),
        "runningJobsCount": int(s["leased"] + s["running"]),
        "completedJobsCount": int(s["completed"]),
        "failedJobsCount": int(s["failed"] + s["deadLetter"]),
        "unreadAlertsCount": int(s["unreadAlerts"]),
    }


def list_research_jobs(
    status: str | None = None,
    job_type: str | None = None,
    target_runner: str | None = None,
    opportunity_id: str | None = None,
    limit: int = 100,
    include_prompt: bool = False,
) -> list[dict[str, Any]]:
    with _DB_LOCK:
        init_db()
        with get_connection() as conn:
            clauses: list[str] = []
            params: list[Any] = []
            if status:
                st_low = status.strip().lower()
                if st_low == "active":
                    clauses.append("status IN ('queued','leased','running')")
                elif st_low == "failed_all":
                    clauses.append("status IN ('failed','dead_letter')")
                else:
                    clauses.append("status = ?")
                    params.append(st_low)
            if job_type:
                clauses.append("job_type = ?")
                params.append(job_type.strip().lower())
            if target_runner:
                clauses.append("target_runner = ?")
                params.append(target_runner.strip().lower())
            if opportunity_id:
                clauses.append("opportunity_id = ?")
                params.append(opportunity_id.strip())
            where_sql = ("WHERE " + " AND ".join(clauses)) if clauses else ""
            lim = max(1, min(500, int(limit or 100)))
            rows = conn.execute(
                f"""SELECT * FROM research_jobs {where_sql}
                    ORDER BY
                        CASE status
                            WHEN 'running' THEN 0
                            WHEN 'leased' THEN 1
                            WHEN 'queued' THEN 2
                            WHEN 'failed' THEN 3
                            WHEN 'dead_letter' THEN 4
                            WHEN 'completed' THEN 5
                            ELSE 6
                        END ASC,
                        priority DESC,
                        updated_at DESC
                    LIMIT ?""",
                (*params, lim),
            ).fetchall()
            return [_row_to_research_job(r, include_prompt=include_prompt) for r in rows]


def get_research_job(
    job_id: str,
    include_events: bool = True,
    include_prompt: bool = True,
) -> dict[str, Any] | None:
    jid = str(job_id or "").strip()
    if not jid:
        return None
    with _DB_LOCK:
        init_db()
        with get_connection() as conn:
            row = conn.execute("SELECT * FROM research_jobs WHERE id = ?", (jid,)).fetchone()
            if not row:
                return None
            out = _row_to_research_job(row, include_prompt=include_prompt)
            if include_events:
                ev_rows = conn.execute(
                    "SELECT * FROM research_job_events WHERE job_id = ? ORDER BY created_at ASC, rowid ASC",
                    (jid,),
                ).fetchall()
                out["events"] = [_row_to_job_event(er) for er in ev_rows]
            return out


def append_job_event(
    job_id: str,
    event_type: str,
    actor: str = "gemini",
    message: str = "",
    details: dict[str, Any] | None = None,
    conn: sqlite3.Connection | None = None,
) -> dict[str, Any]:
    now = utc_now_iso()
    eid = f"jev-{uuid.uuid4().hex[:10]}"
    act = normalize_actor(actor, default="gemini")
    det_json = json.dumps(details if isinstance(details, dict) else {}, ensure_ascii=False)
    rec = {
        "id": eid,
        "jobId": str(job_id),
        "eventType": str(event_type or "progress"),
        "actor": act,
        "message": str(message or "")[:1000],
        "details": details if isinstance(details, dict) else {},
        "createdAt": now,
    }
    if conn is not None:
        conn.execute(
            """INSERT INTO research_job_events (id, job_id, event_type, actor, message, details_json, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?)""",
            (eid, rec["jobId"], rec["eventType"], act, rec["message"], det_json, now),
        )
        return rec
    with _DB_LOCK:
        init_db()
        with get_connection() as own_conn:
            own_conn.execute(
                """INSERT INTO research_job_events (id, job_id, event_type, actor, message, details_json, created_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?)""",
                (eid, rec["jobId"], rec["eventType"], act, rec["message"], det_json, now),
            )
            own_conn.commit()
    return rec


def upsert_worker_heartbeat(
    worker_id: str,
    runner_type: str = "agy_cli",
    actor: str = "antigravity",
    status: str = "idle",
    current_job_id: str = "",
    inc_completed: int = 0,
    inc_failed: int = 0,
    last_error: str = "",
    meta: dict[str, Any] | None = None,
    conn: sqlite3.Connection | None = None,
) -> dict[str, Any]:
    wid = str(worker_id or "agy-cli-worker").strip()[:80]
    now = utc_now_iso()
    act = normalize_actor(actor, default="antigravity")
    meta_json = json.dumps(meta if isinstance(meta, dict) else {}, ensure_ascii=False)

    def _run(c: sqlite3.Connection) -> dict[str, Any]:
        c.execute(
            """INSERT INTO worker_heartbeats (
                   worker_id, runner_type, actor, status, current_job_id,
                   jobs_completed, jobs_failed, last_error, meta_json, last_seen_at
               ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
               ON CONFLICT(worker_id) DO UPDATE SET
                   runner_type=excluded.runner_type,
                   actor=excluded.actor,
                   status=excluded.status,
                   current_job_id=excluded.current_job_id,
                   jobs_completed=worker_heartbeats.jobs_completed + excluded.jobs_completed,
                   jobs_failed=worker_heartbeats.jobs_failed + excluded.jobs_failed,
                   last_error=CASE WHEN excluded.last_error != '' THEN excluded.last_error ELSE worker_heartbeats.last_error END,
                   meta_json=CASE WHEN excluded.meta_json != '{}' THEN excluded.meta_json ELSE worker_heartbeats.meta_json END,
                   last_seen_at=excluded.last_seen_at""",
            (
                wid,
                str(runner_type or "agy_cli"),
                act,
                str(status or "idle"),
                str(current_job_id or ""),
                max(0, int(inc_completed or 0)),
                max(0, int(inc_failed or 0)),
                str(last_error or "")[:500],
                meta_json,
                now,
            ),
        )
        row = c.execute("SELECT * FROM worker_heartbeats WHERE worker_id = ?", (wid,)).fetchone()
        return _row_to_worker_heartbeat(row)

    if conn is not None:
        return _run(conn)
    with _DB_LOCK:
        init_db()
        with get_connection() as own_conn:
            out = _run(own_conn)
            own_conn.commit()
            return out


def list_worker_heartbeats() -> list[dict[str, Any]]:
    with _DB_LOCK:
        init_db()
        with get_connection() as conn:
            rows = conn.execute("SELECT * FROM worker_heartbeats ORDER BY last_seen_at DESC, worker_id ASC").fetchall()
            return [_row_to_worker_heartbeat(r) for r in rows]


def maybe_periodic_backup(min_interval_sec: int = 3600) -> dict | None:
    """Create a rolling backup only when the newest backup is older than min_interval_sec."""
    with _DB_LOCK:
        if BACKUPS_DIR.is_dir():
            existing = sorted(BACKUPS_DIR.glob("aibo_*.db"), key=lambda p: p.stat().st_mtime, reverse=True)
            if existing:
                age = dt.datetime.now(dt.UTC).timestamp() - existing[0].stat().st_mtime
                if age < max(60, int(min_interval_sec)):
                    return None
        return backup_db()


# ---------------------------------------------------------------------------
# Standalone Resources, Exhaustive Capabilities/Needs, Equivalence Swap Pools &
# Multi-Stage Assignments (v4 Resource Graph Persistence)
# ---------------------------------------------------------------------------


def _row_to_entity_capability(row: sqlite3.Row) -> dict[str, Any]:
    try:
        tags = json.loads(row["tags_json"] or "[]")
    except json.JSONDecodeError:
        tags = []
    lt = row["lead_time_days"]
    return {
        "id": str(row["id"]),
        "entityId": str(row["entity_id"]),
        "direction": str(row["direction"] or "provides"),
        "name": str(row["name"]),
        "normalizedKey": str(row["normalized_key"]),
        "category": str(row["category"] or "service_capability"),
        "resourceDomain": str(row["resource_domain"] or "operational"),
        "resourceId": str(row["resource_id"] or ""),
        "equivalenceClassId": str(row["equivalence_class_id"] or ""),
        "specs": str(row["specs"] or ""),
        "moq": str(row["moq"] or ""),
        "priceBand": str(row["price_band"] or ""),
        "leadTimeDays": float(lt) if lt is not None else None,
        "urgency": str(row["urgency"] or "medium"),
        "budgetSignal": float(row["budget_signal"] or 0),
        "painQuote": str(row["pain_quote"] or ""),
        "currentWorkaround": str(row["current_workaround"] or ""),
        "verified": bool(row["verified"]),
        "sourceUrl": str(row["source_url"] or ""),
        "tags": tags if isinstance(tags, list) else [],
        "notes": str(row["notes"] or ""),
        "createdAt": str(row["created_at"] or ""),
        "updatedAt": str(row["updated_at"] or ""),
    }


def _list_entity_capabilities_from_conn(
    conn: sqlite3.Connection,
    entity_id: str | None = None,
    direction: str | None = None,
) -> list[dict[str, Any]]:
    tables = _existing_tables(conn)
    if "entity_capabilities" not in tables:
        return []
    clauses: list[str] = []
    params: list[Any] = []
    if entity_id:
        clauses.append("entity_id = ?")
        params.append(str(entity_id))
    if direction:
        clauses.append("direction = ?")
        params.append("needs" if str(direction).strip().lower() == "needs" else "provides")
    where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""
    rows = conn.execute(
        f"SELECT * FROM entity_capabilities {where_sql} ORDER BY verified DESC, LOWER(name) ASC, id ASC",
        tuple(params),
    ).fetchall()
    return [_row_to_entity_capability(r) for r in rows]


def _upsert_entity_capability_row(
    conn: sqlite3.Connection,
    cap: dict[str, Any],
    now: str | None = None,
    *,
    replace_tags: bool = False,
) -> str:
    ts = now or utc_now_iso()
    entity_id = str(cap.get("entityId") or cap.get("entity_id") or "").strip()
    if not entity_id:
        raise ValueError("entityId is required for entity capability.")
    name = str(cap.get("name") or "").strip()
    if not name:
        raise ValueError("Capability or need name is required.")
    direction = "needs" if str(cap.get("direction") or "provides").strip().lower() == "needs" else "provides"
    norm_key = meta_loader.normalize_capability_key(name, direction)
    category = meta_loader.canonicalize_resource_category(
        cap.get("category"),
        default="service_capability",
    )
    res_domain = meta_loader.infer_resource_domain(
        category,
        cap.get("resourceDomain") or cap.get("resource_domain") or "",
    )
    resource_id = str(cap.get("resourceId") or cap.get("resource_id") or "").strip()
    eq_id = str(cap.get("equivalenceClassId") or cap.get("equivalence_class_id") or "").strip()
    raw_id = str(cap.get("id") or "").strip()
    if not raw_id:
        existing = conn.execute(
            "SELECT id FROM entity_capabilities WHERE entity_id = ? AND direction = ? AND normalized_key = ? LIMIT 1",
            (entity_id, direction, norm_key),
        ).fetchone()
        cid = str(existing["id"]) if existing else f"cap-{hashlib.sha1(f'{entity_id}|{direction}|{norm_key}'.encode()).hexdigest()[:10]}"
    else:
        cid = raw_id
    urgency = str(cap.get("urgency") or "medium").strip().lower()
    if urgency not in ("low", "medium", "high", "critical"):
        urgency = "medium"
    raw_lt = cap.get("leadTimeDays") if "leadTimeDays" in cap else cap.get("lead_time_days")
    lead_time = float(raw_lt) if raw_lt is not None and str(raw_lt).strip() != "" else None
    raw_tags = cap.get("tags")
    tags_clean = _normalize_record_tags(raw_tags)
    do_replace_cap_tags = bool(replace_tags or cap.get("replaceTags") or cap.get("_replaceTags") or cap.get("replace_tags"))
    conn.execute(
        f"""INSERT INTO entity_capabilities (
            id, entity_id, direction, name, normalized_key, category, resource_domain,
            resource_id, equivalence_class_id, specs, moq, price_band, lead_time_days,
            urgency, budget_signal, pain_quote, current_workaround, verified, source_url,
            tags_json, notes, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
            name=excluded.name,
            normalized_key=excluded.normalized_key,
            category=excluded.category,
            resource_domain=excluded.resource_domain,
            resource_id=CASE WHEN excluded.resource_id != '' THEN excluded.resource_id ELSE entity_capabilities.resource_id END,
            equivalence_class_id=CASE WHEN excluded.equivalence_class_id != '' THEN excluded.equivalence_class_id ELSE entity_capabilities.equivalence_class_id END,
            specs=CASE WHEN excluded.specs != '' THEN excluded.specs ELSE entity_capabilities.specs END,
            moq=CASE WHEN excluded.moq != '' THEN excluded.moq ELSE entity_capabilities.moq END,
            price_band=CASE WHEN excluded.price_band != '' THEN excluded.price_band ELSE entity_capabilities.price_band END,
            lead_time_days=COALESCE(excluded.lead_time_days, entity_capabilities.lead_time_days),
            urgency=excluded.urgency,
            budget_signal=CASE WHEN excluded.budget_signal > 0 THEN excluded.budget_signal ELSE entity_capabilities.budget_signal END,
            pain_quote=CASE WHEN excluded.pain_quote != '' THEN excluded.pain_quote ELSE entity_capabilities.pain_quote END,
            current_workaround=CASE WHEN excluded.current_workaround != '' THEN excluded.current_workaround ELSE entity_capabilities.current_workaround END,
            verified=CASE WHEN excluded.verified = 1 THEN 1 ELSE entity_capabilities.verified END,
            source_url=CASE WHEN excluded.source_url != '' THEN excluded.source_url ELSE entity_capabilities.source_url END,
            tags_json={"excluded.tags_json" if do_replace_cap_tags else "CASE WHEN excluded.tags_json != '[]' THEN excluded.tags_json ELSE entity_capabilities.tags_json END"},
            notes=CASE WHEN excluded.notes != '' THEN excluded.notes ELSE entity_capabilities.notes END,
            updated_at=excluded.updated_at""",
        (
            cid,
            entity_id,
            direction,
            name,
            norm_key,
            category,
            res_domain,
            resource_id,
            eq_id,
            str(cap.get("specs") or "").strip(),
            str(cap.get("moq") or "").strip(),
            str(cap.get("priceBand") or cap.get("price_band") or "").strip(),
            lead_time,
            urgency,
            max(0.0, float(cap.get("budgetSignal") or cap.get("budget_signal") or 0)),
            str(cap.get("painQuote") or cap.get("pain_quote") or "").strip(),
            str(cap.get("currentWorkaround") or cap.get("current_workaround") or "").strip(),
            1 if cap.get("verified") else 0,
            str(cap.get("sourceUrl") or cap.get("source_url") or "").strip(),
            json.dumps(tags_clean, ensure_ascii=False),
            str(cap.get("notes") or "").strip(),
            str(cap.get("createdAt") or ts),
            ts,
        ),
    )
    if eq_id:
        _upsert_equivalence_member_row(conn, eq_id, "entity", entity_id, now=ts)
    return cid


def list_entity_capabilities(entity_id: str | None = None, direction: str | None = None) -> list[dict[str, Any]]:
    with _DB_LOCK:
        init_db()
        with get_connection() as conn:
            return _list_entity_capabilities_from_conn(conn, entity_id=entity_id, direction=direction)


def upsert_entity_capability(payload: dict[str, Any]) -> dict[str, Any]:
    with _DB_LOCK:
        init_db()
        now = utc_now_iso()
        with get_connection() as conn:
            cid = _upsert_entity_capability_row(conn, payload, now=now)
            conn.commit()
            export_snapshot(conn)
            row = conn.execute("SELECT * FROM entity_capabilities WHERE id = ?", (cid,)).fetchone()
            return _row_to_entity_capability(row)


def delete_entity_capability(cap_id: str) -> bool:
    with _DB_LOCK:
        init_db()
        with get_connection() as conn:
            cur = conn.execute("DELETE FROM entity_capabilities WHERE id = ?", (cap_id,))
            conn.commit()
            if cur.rowcount > 0:
                export_snapshot(conn)
            return cur.rowcount > 0


def _local_would_create_idea_cycle(
    edges: list[tuple[str, str]],
    candidate_edge: tuple[str, str],
) -> tuple[bool, list[str]]:
    src = str(candidate_edge[0] or "").strip()
    dst = str(candidate_edge[1] or "").strip()
    if not src or not dst:
        return False, []
    if src == dst:
        return True, [src, dst]
    adj: dict[str, list[str]] = {}
    for u, v in edges:
        uu = str(u or "").strip()
        vv = str(v or "").strip()
        if uu and vv:
            adj.setdefault(uu, []).append(vv)
    for k in adj:
        adj[k] = sorted(set(adj[k]))
    queue: deque[str] = deque([dst])
    parent: dict[str, str | None] = {dst: None}
    while queue:
        cur = queue.popleft()
        if cur == src:
            path = [cur]
            p = parent[cur]
            while p is not None:
                path.append(p)
                p = parent[p]
            path.reverse()
            return True, [src, *path]
        for nxt in adj.get(cur, ()):
            if nxt not in parent:
                parent[nxt] = cur
                queue.append(nxt)
    return False, []


def _invoke_cycle_checker(
    cur_edges: list[tuple[str, str]],
    edge: tuple[str, str],
) -> list[str] | None:
    checker: Any = getattr(meta_loader, "would_create_idea_cycle", _local_would_create_idea_cycle)
    res: Any = checker(cur_edges, edge)
    has_cycle = False
    cycle_path: list[str] = []
    if isinstance(res, tuple):
        has_cycle = bool(res[0])
        if len(res) > 1 and isinstance(res[1], (list, tuple)):
            cycle_path = [str(x) for x in res[1]]
    elif isinstance(res, dict):
        has_cycle = bool(res.get("hasCycle") or res.get("cycle") or res.get("wouldCycle"))
        raw_p = res.get("cyclePath") or res.get("path") or []
        if isinstance(raw_p, (list, tuple)):
            cycle_path = [str(x) for x in raw_p]
    else:
        has_cycle = bool(res)
    if not has_cycle:
        return None
    if not cycle_path:
        _, cycle_path = _local_would_create_idea_cycle(cur_edges, edge)
        if not cycle_path:
            cycle_path = [edge[0], edge[1]]
    return cycle_path


def detect_idea_dag_cycle(
    conn: sqlite3.Connection,
    candidate_edge: tuple[str, str] | None = None,
    *,
    candidate_edges: list[tuple[str, str]] | None = None,
    ignore_assignment_ids: set[str] | None = None,
    ignore_flow_ids: set[str] | None = None,
    raise_on_cycle: bool = True,
) -> list[str] | None:
    """
    Build the directed supply-to-consumer idea graph G_ideas across:
    1) idea_stage_assignments (assignee_type='idea')
    2) equivalence_members (member_type='idea') + idea_stage_assignments referencing that class
    3) circuit_flows (idea -> idea, or upstream idea -> flow.idea_id for non-revenue flows)
    and check whether candidate_edge(s) (or the full graph if none supplied) introduce a cycle.
    """
    tables = _existing_tables(conn)
    edges: list[tuple[str, str]] = []
    eq_idea_members: dict[str, list[str]] = {}
    if "equivalence_members" in tables:
        for mr in conn.execute(
            "SELECT class_id, member_id FROM equivalence_members WHERE member_type = 'idea' ORDER BY class_id ASC, member_id ASC"
        ).fetchall():
            eq_idea_members.setdefault(str(mr["class_id"]), []).append(str(mr["member_id"]))

    if "idea_stage_assignments" in tables:
        for sa in conn.execute(
            "SELECT id, idea_id, assignee_type, assignee_id, equivalence_class_id FROM idea_stage_assignments ORDER BY id ASC"
        ).fetchall():
            sid = str(sa["id"])
            if ignore_assignment_ids and sid in ignore_assignment_ids:
                continue
            iid = str(sa["idea_id"])
            atype = str(sa["assignee_type"] or "")
            aid = str(sa["assignee_id"] or "")
            eq_id = str(sa["equivalence_class_id"] or "")
            if atype == "idea" and aid:
                edges.append((aid, iid))
            cls_ids: set[str] = set()
            if atype == "equivalence_class" and aid:
                cls_ids.add(aid)
            if eq_id:
                cls_ids.add(eq_id)
            for cid in sorted(cls_ids):
                for mid in eq_idea_members.get(cid, ()):
                    edges.append((mid, iid))

    if "circuit_flows" in tables:
        for cf in conn.execute(
            "SELECT id, idea_id, from_node_type, from_node_id, to_node_type, to_node_id, flow_type FROM circuit_flows ORDER BY id ASC"
        ).fetchall():
            fid = str(cf["id"])
            if ignore_flow_ids and fid in ignore_flow_ids:
                continue
            iid = str(cf["idea_id"] or "")
            ft = str(cf["from_node_type"] or "")
            fid_node = str(cf["from_node_id"] or "")
            tt = str(cf["to_node_type"] or "")
            tid_node = str(cf["to_node_id"] or "")
            ftype = str(cf["flow_type"] or "")
            if ft == "idea" and tt == "idea" and fid_node and tid_node:
                edges.append((fid_node, tid_node))
            if ft == "idea" and fid_node and iid and fid_node != iid and ftype != "revenue":
                edges.append((fid_node, iid))

    to_check: list[tuple[str, str]] = []
    if candidate_edge is not None:
        to_check.append((str(candidate_edge[0] or "").strip(), str(candidate_edge[1] or "").strip()))
    if candidate_edges:
        for u, v in candidate_edges:
            to_check.append((str(u or "").strip(), str(v or "").strip()))

    if to_check:
        acc = list(edges)
        for edge in to_check:
            cp = _invoke_cycle_checker(acc, edge)
            if cp:
                if raise_on_cycle:
                    raise ValueError(f"Circular idea composition rejected: {' -> '.join(cp)}")
                return cp
            acc.append(edge)
        return None

    acc_full: list[tuple[str, str]] = []
    for edge in edges:
        cp = _invoke_cycle_checker(acc_full, edge)
        if cp:
            if raise_on_cycle:
                raise ValueError(f"Circular idea composition rejected: {' -> '.join(cp)}")
            return cp
        acc_full.append(edge)
    return None


def _upsert_equivalence_member_row(
    conn: sqlite3.Connection,
    class_id: str,
    member_type: str,
    member_id: str,
    rank_order: int = 0,
    fit_note: str = "",
    now: str | None = None,
    *,
    skip_cycle_check: bool = False,
) -> bool:
    cid = str(class_id or "").strip()
    mid = str(member_id or "").strip()
    raw_mt = str(member_type or "entity").strip().lower()
    if raw_mt not in ("entity", "resource", "idea"):
        raise ValueError(f"Invalid equivalence member_type '{member_type}' (expected entity|resource|idea).")
    mtype = raw_mt
    if not cid or not mid:
        return False
    exists_cls = conn.execute("SELECT 1 FROM equivalence_classes WHERE id = ?", (cid,)).fetchone()
    if not exists_cls:
        return False
    if mtype == "idea":
        exists_idea = conn.execute("SELECT 1 FROM ideas WHERE id = ?", (mid,)).fetchone()
        if not exists_idea:
            raise KeyError(f"Idea '{mid}' not found.")
        if not skip_cycle_check and "idea_stage_assignments" in _existing_tables(conn):
            sa_rows = conn.execute(
                """SELECT idea_id FROM idea_stage_assignments
                   WHERE (assignee_type = 'equivalence_class' AND assignee_id = ?)
                      OR equivalence_class_id = ?""",
                (cid, cid),
            ).fetchall()
            cand_edges: list[tuple[str, str]] = []
            for sar in sa_rows:
                target_iid = str(sar["idea_id"])
                if mid == target_iid:
                    raise ValueError(f"Circular idea composition rejected: {mid} -> {mid}")
                cand_edges.append((mid, target_iid))
            if cand_edges:
                detect_idea_dag_cycle(conn, candidate_edges=cand_edges)
    ts = now or utc_now_iso()
    conn.execute(
        """INSERT INTO equivalence_members (class_id, member_type, member_id, rank_order, fit_note, created_at)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(class_id, member_type, member_id) DO UPDATE SET
               rank_order=excluded.rank_order,
               fit_note=CASE WHEN excluded.fit_note != '' THEN excluded.fit_note ELSE equivalence_members.fit_note END""",
        (cid, mtype, mid, int(rank_order), str(fit_note or "").strip(), ts),
    )
    return True


def _upsert_equivalence_class_row(
    conn: sqlite3.Connection,
    eq_obj: dict[str, Any],
    now: str | None = None,
    *,
    skip_cycle_check: bool = False,
) -> str:
    ts = now or utc_now_iso()
    name = str(eq_obj.get("name") or "").strip()
    if not name:
        raise ValueError("Equivalence class name is required.")
    domain_kind = str(eq_obj.get("domainKind") or eq_obj.get("domain_kind") or "provider").strip().lower()
    if domain_kind not in ("provider", "procurer", "supply_chain", "buyer_segment", "physical_resource", "financial_resource", "capability"):
        domain_kind = "provider"
    clean_slug = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")[:48] or "pool"
    norm_key = str(eq_obj.get("normalizedKey") or f"{domain_kind}::{clean_slug}").strip().lower()
    existing = conn.execute("SELECT id FROM equivalence_classes WHERE normalized_key = ?", (norm_key,)).fetchone()
    raw_id = str(eq_obj.get("id") or "").strip()
    if existing:
        cid = str(existing["id"])
    elif raw_id:
        cid = raw_id
    else:
        cid = f"eqc-{clean_slug}-{hashlib.sha1(norm_key.encode()).hexdigest()[:6]}"
    switching_cost = str(eq_obj.get("switchingCost") or eq_obj.get("switching_cost") or "medium").strip().lower()
    if switching_cost not in ("low", "medium", "high"):
        switching_cost = "medium"
    raw_tags = eq_obj.get("tags")
    tags_list: list[Any] = raw_tags if isinstance(raw_tags, list) else []
    tags_clean = sorted({str(t).strip().lower() for t in tags_list if str(t).strip()})
    conn.execute(
        """INSERT INTO equivalence_classes (
            id, name, normalized_key, domain_kind, description,
            substitution_criteria, switching_cost, tags_json, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
            name=excluded.name,
            domain_kind=excluded.domain_kind,
            description=CASE WHEN excluded.description != '' THEN excluded.description ELSE equivalence_classes.description END,
            substitution_criteria=CASE WHEN excluded.substitution_criteria != '' THEN excluded.substitution_criteria ELSE equivalence_classes.substitution_criteria END,
            switching_cost=excluded.switching_cost,
            tags_json=CASE WHEN excluded.tags_json != '[]' THEN excluded.tags_json ELSE equivalence_classes.tags_json END,
            updated_at=excluded.updated_at""",
        (
            cid,
            name,
            norm_key,
            domain_kind,
            str(eq_obj.get("description") or "").strip(),
            str(eq_obj.get("substitutionCriteria") or eq_obj.get("substitution_criteria") or "").strip(),
            switching_cost,
            json.dumps(tags_clean, ensure_ascii=False),
            str(eq_obj.get("createdAt") or ts),
            ts,
        ),
    )
    replace_members = bool(eq_obj.get("_replaceMembers"))
    has_eids = isinstance(eq_obj.get("memberEntityIds") if "memberEntityIds" in eq_obj else eq_obj.get("member_entity_ids"), list)
    has_rids = isinstance(eq_obj.get("memberResourceIds") if "memberResourceIds" in eq_obj else eq_obj.get("member_resource_ids"), list)
    has_iids = isinstance(eq_obj.get("memberIdeaIds") if "memberIdeaIds" in eq_obj else eq_obj.get("member_idea_ids"), list)
    if has_eids:
        m_eids = eq_obj.get("memberEntityIds") if "memberEntityIds" in eq_obj else eq_obj.get("member_entity_ids")
        if replace_members:
            conn.execute("DELETE FROM equivalence_members WHERE class_id = ? AND member_type = 'entity'", (cid,))
        for idx, mid in enumerate(m_eids or []):
            _upsert_equivalence_member_row(conn, cid, "entity", str(mid), rank_order=idx, now=ts, skip_cycle_check=skip_cycle_check)
    if has_rids:
        m_rids = eq_obj.get("memberResourceIds") if "memberResourceIds" in eq_obj else eq_obj.get("member_resource_ids")
        if replace_members:
            conn.execute("DELETE FROM equivalence_members WHERE class_id = ? AND member_type = 'resource'", (cid,))
        for idx, mid in enumerate(m_rids or []):
            _upsert_equivalence_member_row(conn, cid, "resource", str(mid), rank_order=idx, now=ts, skip_cycle_check=skip_cycle_check)
    if has_iids:
        m_iids = eq_obj.get("memberIdeaIds") if "memberIdeaIds" in eq_obj else eq_obj.get("member_idea_ids")
        if replace_members:
            conn.execute("DELETE FROM equivalence_members WHERE class_id = ? AND member_type = 'idea'", (cid,))
        for idx, mid in enumerate(m_iids or []):
            _upsert_equivalence_member_row(conn, cid, "idea", str(mid), rank_order=idx, now=ts, skip_cycle_check=skip_cycle_check)
    if isinstance(eq_obj.get("members"), list):
        if replace_members and not (has_eids or has_rids or has_iids):
            conn.execute("DELETE FROM equivalence_members WHERE class_id = ?", (cid,))
        for idx, mem in enumerate(eq_obj["members"]):
            if isinstance(mem, dict) and mem.get("memberId"):
                _upsert_equivalence_member_row(
                    conn,
                    cid,
                    str(mem.get("memberType") or "entity"),
                    str(mem["memberId"]),
                    rank_order=int(mem.get("rankOrder", idx)),
                    fit_note=str(mem.get("fitNote") or ""),
                    now=ts,
                    skip_cycle_check=skip_cycle_check,
                )
    return cid


def _list_equivalence_classes_from_conn(conn: sqlite3.Connection) -> list[dict[str, Any]]:
    tables = _existing_tables(conn)
    if "equivalence_classes" not in tables:
        return []
    members_by_cls: dict[str, list[dict[str, Any]]] = {}
    if "equivalence_members" in tables:
        for mr in conn.execute(
            "SELECT * FROM equivalence_members ORDER BY class_id ASC, rank_order ASC, member_id ASC"
        ).fetchall():
            members_by_cls.setdefault(str(mr["class_id"]), []).append({
                "memberType": str(mr["member_type"]),
                "memberId": str(mr["member_id"]),
                "rankOrder": int(mr["rank_order"] or 0),
                "fitNote": str(mr["fit_note"] or ""),
            })
    out: list[dict[str, Any]] = []
    for r in conn.execute("SELECT * FROM equivalence_classes ORDER BY LOWER(name) ASC, id ASC").fetchall():
        cid = str(r["id"])
        mems = members_by_cls.get(cid, [])
        try:
            tags = json.loads(r["tags_json"] or "[]")
        except json.JSONDecodeError:
            tags = []
        out.append({
            "id": cid,
            "name": str(r["name"]),
            "normalizedKey": str(r["normalized_key"]),
            "domainKind": str(r["domain_kind"] or "provider"),
            "description": str(r["description"] or ""),
            "substitutionCriteria": str(r["substitution_criteria"] or ""),
            "switchingCost": str(r["switching_cost"] or "medium"),
            "tags": tags if isinstance(tags, list) else [],
            "members": mems,
            "memberEntityIds": [m["memberId"] for m in mems if m["memberType"] == "entity"],
            "memberResourceIds": [m["memberId"] for m in mems if m["memberType"] == "resource"],
            "memberIdeaIds": [m["memberId"] for m in mems if m["memberType"] == "idea"],
            "createdAt": str(r["created_at"] or ""),
            "updatedAt": str(r["updated_at"] or ""),
        })
    return out


def list_equivalence_classes() -> list[dict[str, Any]]:
    with _DB_LOCK:
        init_db()
        with get_connection() as conn:
            return _list_equivalence_classes_from_conn(conn)


def upsert_equivalence_class(payload: dict[str, Any]) -> dict[str, Any]:
    with _DB_LOCK:
        init_db()
        now = utc_now_iso()
        with get_connection() as conn:
            cid = _upsert_equivalence_class_row(conn, payload, now=now)
            conn.commit()
            export_snapshot(conn)
            all_cls = _list_equivalence_classes_from_conn(conn)
            return next(c for c in all_cls if c["id"] == cid)


def delete_equivalence_class(class_id: str) -> bool:
    with _DB_LOCK:
        init_db()
        with get_connection() as conn:
            cur = conn.execute("DELETE FROM equivalence_classes WHERE id = ?", (class_id,))
            conn.commit()
            if cur.rowcount > 0:
                export_snapshot(conn)
            return cur.rowcount > 0


def set_equivalence_member(
    class_id: str,
    member_type: str,
    member_id: str,
    rank_order: int = 0,
    fit_note: str = "",
) -> dict[str, Any]:
    with _DB_LOCK:
        init_db()
        now = utc_now_iso()
        with get_connection() as conn:
            ok = _upsert_equivalence_member_row(conn, class_id, member_type, member_id, rank_order=rank_order, fit_note=fit_note, now=now)
            if not ok:
                raise KeyError(f"Equivalence class '{class_id}' not found.")
            conn.commit()
            export_snapshot(conn)
            all_cls = _list_equivalence_classes_from_conn(conn)
            return next(c for c in all_cls if c["id"] == class_id)


def remove_equivalence_member(class_id: str, member_type: str, member_id: str) -> bool:
    mtype = str(member_type or "entity").strip().lower()
    if mtype not in ("entity", "resource", "idea"):
        raise ValueError(f"Invalid equivalence member_type '{member_type}' (expected entity|resource|idea).")
    with _DB_LOCK:
        init_db()
        with get_connection() as conn:
            cur = conn.execute(
                "DELETE FROM equivalence_members WHERE class_id = ? AND member_type = ? AND member_id = ?",
                (class_id, mtype, member_id),
            )
            conn.commit()
            if cur.rowcount > 0:
                export_snapshot(conn)
            return cur.rowcount > 0


def _validate_non_negative_actual(val: Any, field_name: str) -> float:
    if isinstance(val, bool):
        raise ValueError(f"{field_name} must be a non-negative finite number, not bool.")
    try:
        num = float(val)
    except (TypeError, ValueError) as exc:
        raise ValueError(f"{field_name} must be a valid non-negative number.") from exc
    if not math.isfinite(num) or num < 0.0:
        raise ValueError(f"{field_name} must be a finite non-negative number.")
    return float(num)


def _row_to_stage_assignment(row: sqlite3.Row) -> dict[str, Any]:
    r_keys = set(row.keys())
    return {
        "id": str(row["id"]),
        "ideaId": str(row["idea_id"]),
        "stage": _norm_idea_stage(row["stage"], default="build"),
        "sequenceStep": int(row["sequence_step"] or 1),
        "assigneeType": str(row["assignee_type"] or "entity"),
        "assigneeId": str(row["assignee_id"]),
        "roleInStage": str(row["role_in_stage"] or ""),
        "capabilityId": str(row["capability_id"] or ""),
        "equivalenceClassId": str(row["equivalence_class_id"] or ""),
        "isSwappable": bool(row["is_swappable"]),
        "isPrimary": bool(row["is_primary"]),
        "quantityOrScope": str(row["quantity_or_scope"] or ""),
        "costEstimate": float(row["cost_estimate"] or 0),
        "status": str(row["status"] or "planned"),
        "paymentTermsDays": _norm_payment_terms_days(row["payment_terms_days"]) if "payment_terms_days" in r_keys else 0,
        "upfrontDepositPct": _norm_upfront_deposit_pct(row["upfront_deposit_pct"]) if "upfront_deposit_pct" in r_keys else 0.0,
        "billingCadence": _norm_billing_cadence(row["billing_cadence"]) if "billing_cadence" in r_keys else "one_time",
        "preSalvageStatus": _norm_pre_salvage_status(row["pre_salvage_status"]) if "pre_salvage_status" in r_keys else "",
        "actualUnitCost": float(row["actual_unit_cost"]) if ("actual_unit_cost" in r_keys and row["actual_unit_cost"] is not None) else None,
        "actualLeadDays": float(row["actual_lead_days"]) if ("actual_lead_days" in r_keys and row["actual_lead_days"] is not None) else None,
        "actualSourceNote": str(row["actual_source_note"] or "") if "actual_source_note" in r_keys else "",
        "actualVerifiedAt": str(row["actual_verified_at"] or "") if "actual_verified_at" in r_keys else "",
        "notes": str(row["notes"] or ""),
        "createdAt": str(row["created_at"] or ""),
        "updatedAt": str(row["updated_at"] or ""),
    }


def _list_stage_assignments_from_conn(
    conn: sqlite3.Connection,
    *,
    idea_id: str | None = None,
    assignee_type: str | None = None,
    assignee_id: str | None = None,
    stage: str | None = None,
) -> list[dict[str, Any]]:
    tables = _existing_tables(conn)
    if "idea_stage_assignments" not in tables:
        return []
    clauses: list[str] = []
    params: list[Any] = []
    if idea_id:
        clauses.append("idea_id = ?")
        params.append(str(idea_id))
    if assignee_type:
        clauses.append("assignee_type = ?")
        params.append(str(assignee_type).strip().lower())
    if assignee_id:
        clauses.append("assignee_id = ?")
        params.append(str(assignee_id))
    if stage:
        clauses.append("stage = ?")
        params.append(_norm_idea_stage(stage))
    where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""
    rows = conn.execute(
        f"SELECT * FROM idea_stage_assignments {where_sql} ORDER BY idea_id ASC, sequence_step ASC, stage ASC, id ASC",
        tuple(params),
    ).fetchall()
    return [_row_to_stage_assignment(r) for r in rows]


def _upsert_stage_assignment_row(
    conn: sqlite3.Connection,
    sa: dict[str, Any],
    now: str | None = None,
    *,
    skip_cycle_check: bool = False,
) -> str:
    ts = now or utc_now_iso()
    idea_id = str(sa.get("ideaId") or sa.get("idea_id") or sa.get("opportunityId") or sa.get("opportunity_id") or "").strip()
    if not idea_id:
        raise ValueError("ideaId is required for stage assignment.")
    exists_idea = conn.execute("SELECT 1 FROM ideas WHERE id = ?", (idea_id,)).fetchone()
    if not exists_idea:
        raise KeyError(f"Idea '{idea_id}' not found.")
    a_type = str(sa.get("assigneeType") or sa.get("assignee_type") or "entity").strip().lower()
    if a_type not in ("entity", "resource", "equivalence_class", "idea"):
        a_type = "entity"
    a_id = str(sa.get("assigneeId") or sa.get("assignee_id") or "").strip()
    if not a_id:
        raise ValueError("assigneeId is required for stage assignment.")
    stage = _norm_idea_stage(sa.get("stage"), default="build")
    seq_step = max(1, min(10, int(sa.get("sequenceStep") or sa.get("sequence_step") or 1)))
    role_in_stage = str(sa.get("roleInStage") or sa.get("role_in_stage") or "").strip()
    cap_id = str(sa.get("capabilityId") or sa.get("capability_id") or "").strip()
    eq_id = str(sa.get("equivalenceClassId") or sa.get("equivalence_class_id") or "").strip()
    if a_type == "equivalence_class" and not eq_id:
        eq_id = a_id
    raw_id = str(sa.get("id") or "").strip()
    if raw_id:
        sid = raw_id
    else:
        dedup = hashlib.sha1(f"{idea_id}|{stage}|{seq_step}|{a_type}|{a_id}|{role_in_stage.lower()}".encode()).hexdigest()[:10]
        sid = f"sa-{dedup}"
    status = str(sa.get("status") or "planned").strip().lower()
    if status not in VALID_STAGE_ASSIGNMENT_STATUSES:
        status = "planned"
    raw_pt = sa["paymentTermsDays"] if "paymentTermsDays" in sa else sa.get("payment_terms_days")
    payment_terms_days = _norm_payment_terms_days(raw_pt)
    raw_ud = sa["upfrontDepositPct"] if "upfrontDepositPct" in sa else sa.get("upfront_deposit_pct")
    upfront_deposit_pct = _norm_upfront_deposit_pct(raw_ud)
    raw_bc = sa["billingCadence"] if "billingCadence" in sa else sa.get("billing_cadence")
    billing_cadence = _norm_billing_cadence(raw_bc)
    raw_ps = sa["preSalvageStatus"] if "preSalvageStatus" in sa else sa.get("pre_salvage_status")
    pre_salvage_status = _norm_pre_salvage_status(raw_ps)

    has_actual_cost = ("actualUnitCost" in sa) or ("actual_unit_cost" in sa)
    has_actual_lead = ("actualLeadDays" in sa) or ("actual_lead_days" in sa)
    has_actual_note = ("actualSourceNote" in sa) or ("actual_source_note" in sa)
    has_actual_ver = ("actualVerifiedAt" in sa) or ("actual_verified_at" in sa)

    raw_ac = sa["actualUnitCost"] if "actualUnitCost" in sa else sa.get("actual_unit_cost")
    actual_unit_cost: float | None = (
        _validate_non_negative_actual(raw_ac, "actualUnitCost")
        if (has_actual_cost and raw_ac is not None and str(raw_ac).strip() != "")
        else None
    )
    raw_al = sa["actualLeadDays"] if "actualLeadDays" in sa else sa.get("actual_lead_days")
    actual_lead_days: float | None = (
        _validate_non_negative_actual(raw_al, "actualLeadDays")
        if (has_actual_lead and raw_al is not None and str(raw_al).strip() != "")
        else None
    )
    actual_source_note = str(
        (sa["actualSourceNote"] if "actualSourceNote" in sa else sa.get("actual_source_note")) or ""
    ).strip() if has_actual_note else ""
    actual_verified_at = str(
        (sa["actualVerifiedAt"] if "actualVerifiedAt" in sa else sa.get("actual_verified_at")) or ""
    ).strip() if has_actual_ver else ""

    if a_type == "idea":
        exists_sub = conn.execute("SELECT 1 FROM ideas WHERE id = ?", (a_id,)).fetchone()
        if not exists_sub:
            raise KeyError(f"Assignee idea '{a_id}' not found.")
        if a_id == idea_id:
            raise ValueError(f"Circular idea composition rejected: {idea_id} -> {idea_id}")
        if not skip_cycle_check:
            detect_idea_dag_cycle(conn, candidate_edge=(a_id, idea_id), ignore_assignment_ids={sid})
    if eq_id and not skip_cycle_check and "equivalence_members" in _existing_tables(conn):
        eq_ideas = [
            str(r["member_id"])
            for r in conn.execute(
                "SELECT member_id FROM equivalence_members WHERE class_id = ? AND member_type = 'idea'",
                (eq_id,),
            ).fetchall()
        ]
        eq_edges: list[tuple[str, str]] = []
        for mid in eq_ideas:
            if mid == idea_id:
                raise ValueError(f"Circular idea composition rejected: {idea_id} -> {idea_id}")
            eq_edges.append((mid, idea_id))
        if eq_edges:
            detect_idea_dag_cycle(conn, candidate_edges=eq_edges, ignore_assignment_ids={sid})

    conflict_sets = [
        "stage=excluded.stage",
        "sequence_step=excluded.sequence_step",
        "assignee_type=excluded.assignee_type",
        "assignee_id=excluded.assignee_id",
        "role_in_stage=excluded.role_in_stage",
        "capability_id=excluded.capability_id",
        "equivalence_class_id=excluded.equivalence_class_id",
        "is_swappable=excluded.is_swappable",
        "is_primary=excluded.is_primary",
        "quantity_or_scope=excluded.quantity_or_scope",
        "cost_estimate=excluded.cost_estimate",
        "status=excluded.status",
        "payment_terms_days=excluded.payment_terms_days",
        "upfront_deposit_pct=excluded.upfront_deposit_pct",
        "billing_cadence=excluded.billing_cadence",
        "pre_salvage_status=excluded.pre_salvage_status",
        "notes=excluded.notes",
        "updated_at=excluded.updated_at",
    ]
    if has_actual_cost:
        conflict_sets.append("actual_unit_cost=excluded.actual_unit_cost")
    if has_actual_lead:
        conflict_sets.append("actual_lead_days=excluded.actual_lead_days")
    if has_actual_note:
        conflict_sets.append("actual_source_note=excluded.actual_source_note")
    if has_actual_ver:
        conflict_sets.append("actual_verified_at=excluded.actual_verified_at")

    conn.execute(
        f"""INSERT INTO idea_stage_assignments (
            id, idea_id, stage, sequence_step, assignee_type, assignee_id,
            role_in_stage, capability_id, equivalence_class_id, is_swappable,
            is_primary, quantity_or_scope, cost_estimate, status,
            payment_terms_days, upfront_deposit_pct, billing_cadence, pre_salvage_status,
            actual_unit_cost, actual_lead_days, actual_source_note, actual_verified_at,
            notes, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
            {', '.join(conflict_sets)}""",
        (
            sid,
            idea_id,
            stage,
            seq_step,
            a_type,
            a_id,
            role_in_stage,
            cap_id,
            eq_id,
            1 if sa.get("isSwappable", sa.get("is_swappable", True)) else 0,
            1 if sa.get("isPrimary", sa.get("is_primary", True)) else 0,
            str(sa.get("quantityOrScope") or sa.get("quantity_or_scope") or "").strip(),
            max(0.0, float(sa.get("costEstimate") or sa.get("cost_estimate") or 0)),
            status,
            payment_terms_days,
            upfront_deposit_pct,
            billing_cadence,
            pre_salvage_status,
            actual_unit_cost,
            actual_lead_days,
            actual_source_note,
            actual_verified_at,
            str(sa.get("notes") or "").strip(),
            str(sa.get("createdAt") or ts),
            ts,
        ),
    )

    # Keep legacy idea_entities summary table synchronized when assigning an entity
    if a_type == "entity":
        ent_row = conn.execute("SELECT role FROM entities WHERE id = ?", (a_id,)).fetchone()
        if ent_row:
            rel = str(sa.get("relation") or ent_row["role"] or "supplier").strip().lower().replace(" ", "_")
            _, valid_rels = _valid_roles_and_relations()
            if rel not in valid_rels:
                rel = "supplier"
            _upsert_link_row(conn, idea_id, a_id, rel, sequence_step=seq_step, role_note=role_in_stage, overwrite=False)
    return sid


def list_stage_assignments(
    *,
    idea_id: str | None = None,
    assignee_type: str | None = None,
    assignee_id: str | None = None,
    stage: str | None = None,
) -> list[dict[str, Any]]:
    with _DB_LOCK:
        init_db()
        with get_connection() as conn:
            return _list_stage_assignments_from_conn(
                conn,
                idea_id=idea_id,
                assignee_type=assignee_type,
                assignee_id=assignee_id,
                stage=stage,
            )


def upsert_stage_assignment(payload: dict[str, Any]) -> dict[str, Any]:
    with _DB_LOCK:
        init_db()
        now = utc_now_iso()
        with get_connection() as conn:
            sid = _upsert_stage_assignment_row(conn, payload, now=now)
            conn.commit()
            export_snapshot(conn)
            row = conn.execute("SELECT * FROM idea_stage_assignments WHERE id = ?", (sid,)).fetchone()
            return _row_to_stage_assignment(row)


def delete_stage_assignment(assignment_id: str) -> bool:
    with _DB_LOCK:
        init_db()
        with get_connection() as conn:
            cur = conn.execute("DELETE FROM idea_stage_assignments WHERE id = ?", (assignment_id,))
            conn.commit()
            if cur.rowcount > 0:
                export_snapshot(conn)
            return cur.rowcount > 0


def swap_stage_assignment(
    assignment_id: str,
    new_assignee_id: str,
    new_assignee_type: str = "entity",
    cascade_scope: str = "single",
    note: str = "",
) -> dict[str, Any]:
    """Atomically swap an assigned entity/resource/idea to an equivalent member (single, idea, or workspace scope)."""
    clean_new_id = str(new_assignee_id or "").strip()
    if not clean_new_id:
        raise ValueError("new_assignee_id is required for swap.")
    clean_new_type = str(new_assignee_type or "entity").strip().lower()
    if clean_new_type not in ("entity", "resource", "idea"):
        raise ValueError(f"Invalid new_assignee_type '{new_assignee_type}' (expected entity|resource|idea).")
    scope = str(cascade_scope or "single").strip().lower()
    if scope not in ("single", "idea", "workspace"):
        scope = "single"
    with _DB_LOCK:
        init_db()
        now = utc_now_iso()
        with get_connection() as conn:
            conn.execute("BEGIN IMMEDIATE")
            try:
                if clean_new_type == "entity":
                    if not conn.execute("SELECT 1 FROM entities WHERE id = ?", (clean_new_id,)).fetchone():
                        raise KeyError(f"Target entity '{clean_new_id}' not found.")
                elif clean_new_type == "resource":
                    if not conn.execute("SELECT 1 FROM resources WHERE id = ?", (clean_new_id,)).fetchone():
                        raise KeyError(f"Target resource '{clean_new_id}' not found.")
                elif clean_new_type == "idea":
                    if not conn.execute("SELECT 1 FROM ideas WHERE id = ?", (clean_new_id,)).fetchone():
                        raise KeyError(f"Target idea '{clean_new_id}' not found.")

                row = conn.execute("SELECT * FROM idea_stage_assignments WHERE id = ?", (assignment_id,)).fetchone()
                if not row:
                    raise KeyError(f"Stage assignment '{assignment_id}' not found.")
                old_id = str(row["assignee_id"])
                old_type = str(row["assignee_type"])
                eq_id = str(row["equivalence_class_id"] or "")
                idea_id = str(row["idea_id"])

                if scope == "single":
                    target_rows = [row]
                elif scope == "idea":
                    target_rows = conn.execute(
                        "SELECT * FROM idea_stage_assignments WHERE idea_id = ? AND assignee_id = ? AND assignee_type = ?",
                        (idea_id, old_id, old_type),
                    ).fetchall() or [row]
                else:
                    target_rows = conn.execute(
                        "SELECT * FROM idea_stage_assignments WHERE assignee_id = ? AND assignee_type = ?",
                        (old_id, old_type),
                    ).fetchall() or [row]

                swapped_ids: list[str] = []
                affected_idea_ids: set[str] = set()
                for tr in target_rows:
                    tid = str(tr["id"])
                    t_idea = str(tr["idea_id"])
                    affected_idea_ids.add(t_idea)
                    prev_notes = str(tr["notes"] or "").strip()
                    swap_note = f"[Swapped from {old_id}] {note}".strip() if note else f"[Swapped from {old_id}]"
                    merged_note = f"{prev_notes} | {swap_note}".strip(" |") if prev_notes else swap_note
                    conn.execute(
                        """UPDATE idea_stage_assignments
                           SET assignee_type = ?, assignee_id = ?, notes = ?, updated_at = ?
                           WHERE id = ?""",
                        (clean_new_type, clean_new_id, merged_note, now, tid),
                    )
                    swapped_ids.append(tid)
                    if clean_new_type == "entity":
                        ent_row = conn.execute("SELECT role FROM entities WHERE id = ?", (clean_new_id,)).fetchone()
                        if ent_row:
                            rel = str(ent_row["role"] or "supplier").strip().lower().replace(" ", "_")
                            _, valid_rels = _valid_roles_and_relations()
                            if rel not in valid_rels:
                                rel = "supplier"
                            _upsert_link_row(conn, t_idea, clean_new_id, rel, sequence_step=int(tr["sequence_step"] or 1), role_note=str(tr["role_in_stage"] or ""), overwrite=False)

                if affected_idea_ids:
                    aff_list = sorted(affected_idea_ids)
                    placeholders = ",".join("?" for _ in aff_list)
                    conn.execute(
                        f"""UPDATE circuit_flows
                            SET from_node_type = ?, from_node_id = ?, updated_at = ?
                            WHERE idea_id IN ({placeholders})
                              AND from_node_type = ? AND from_node_id = ?""",
                        (clean_new_type, clean_new_id, now, *aff_list, old_type, old_id),
                    )
                    conn.execute(
                        f"""UPDATE circuit_flows
                            SET to_node_type = ?, to_node_id = ?, updated_at = ?
                            WHERE idea_id IN ({placeholders})
                              AND to_node_type = ? AND to_node_id = ?""",
                        (clean_new_type, clean_new_id, now, *aff_list, old_type, old_id),
                    )
                    conn.execute(
                        f"""DELETE FROM circuit_flows
                            WHERE idea_id IN ({placeholders})
                              AND from_node_type = to_node_type
                              AND from_node_id = to_node_id""",
                        tuple(aff_list),
                    )

                detect_idea_dag_cycle(conn)
                conn.commit()
                export_snapshot(conn)
                updated_rows = [
                    _row_to_stage_assignment(r)
                    for r in conn.execute(
                        f"SELECT * FROM idea_stage_assignments WHERE id IN ({','.join('?' for _ in swapped_ids)})",
                        swapped_ids,
                    ).fetchall()
                ]
                return {
                    "ok": True,
                    "swappedCount": len(swapped_ids),
                    "swappedIds": swapped_ids,
                    "affectedIdeaIds": sorted(affected_idea_ids),
                    "oldAssigneeId": old_id,
                    "newAssigneeId": clean_new_id,
                    "newAssigneeType": clean_new_type,
                    "equivalenceClassId": eq_id,
                    "assignments": updated_rows,
                }
            except Exception:
                conn.rollback()
                raise


def record_stage_actuals(
    assignment_id: str,
    actual_unit_cost: float | None = None,
    actual_lead_days: float | None = None,
    actual_source_note: str | None = None,
    actual_verified_at: str | None = None,
) -> dict[str, Any]:
    """Partially update empirical actual cost/lead/note on a stage assignment atomically."""
    clean_id = str(assignment_id or "").strip()
    if not clean_id:
        raise KeyError("Stage assignment ID is required.")
    clean_cost: float | None = (
        _validate_non_negative_actual(actual_unit_cost, "actual_unit_cost")
        if actual_unit_cost is not None
        else None
    )
    clean_lead: float | None = (
        _validate_non_negative_actual(actual_lead_days, "actual_lead_days")
        if actual_lead_days is not None
        else None
    )
    clean_note: str | None = str(actual_source_note).strip() if actual_source_note is not None else None
    clean_ver: str | None = str(actual_verified_at).strip() if actual_verified_at is not None else None

    with _DB_LOCK:
        init_db()
        now = utc_now_iso()
        with get_connection() as conn:
            conn.execute("BEGIN IMMEDIATE")
            try:
                row = conn.execute("SELECT * FROM idea_stage_assignments WHERE id = ?", (clean_id,)).fetchone()
                if not row:
                    raise KeyError(f"Stage assignment '{clean_id}' not found.")
                set_clauses: list[str] = ["updated_at = ?"]
                params: list[Any] = [now]
                if clean_cost is not None:
                    set_clauses.append("actual_unit_cost = ?")
                    params.append(clean_cost)
                if clean_lead is not None:
                    set_clauses.append("actual_lead_days = ?")
                    params.append(clean_lead)
                if clean_note is not None:
                    set_clauses.append("actual_source_note = ?")
                    params.append(clean_note)
                if clean_cost is not None or clean_lead is not None:
                    set_clauses.append("actual_verified_at = ?")
                    params.append(clean_ver or now)
                elif clean_ver:
                    set_clauses.append("actual_verified_at = ?")
                    params.append(clean_ver)
                params.append(clean_id)
                conn.execute(
                    f"UPDATE idea_stage_assignments SET {', '.join(set_clauses)} WHERE id = ?",
                    tuple(params),
                )
                conn.commit()
                export_snapshot(conn)
                updated_row = conn.execute("SELECT * FROM idea_stage_assignments WHERE id = ?", (clean_id,)).fetchone()
                return _row_to_stage_assignment(updated_row)
            except Exception:
                conn.rollback()
                raise


def swap_stage_assignments_batch(
    swaps: list[dict[str, Any]],
    note: str = "",
) -> dict[str, Any]:
    """Atomically execute multiple Swap Pool failovers in one transaction with cycle check and full rollback."""
    if not isinstance(swaps, list):
        raise ValueError("swaps must be a list of swap objects.")
    if not swaps:
        return {
            "ok": True,
            "swappedCount": 0,
            "swappedIds": [],
            "affectedIdeaIds": [],
            "assignments": [],
            "swaps": [],
        }
    normalized_swaps: list[tuple[str, str, str, str]] = []
    for item in swaps:
        if not isinstance(item, dict):
            raise ValueError("Each swap entry must be an object.")
        aid = str(item.get("assignmentId") or item.get("assignment_id") or "").strip()
        new_id = str(item.get("newAssigneeId") or item.get("new_assignee_id") or "").strip()
        new_type = str(item.get("newAssigneeType") or item.get("new_assignee_type") or "entity").strip().lower()
        item_note = str(item.get("note") if item.get("note") is not None else note).strip()
        if not aid or not new_id:
            raise ValueError("Each swap entry requires assignmentId and newAssigneeId.")
        if new_type not in ("entity", "resource", "idea"):
            raise ValueError(f"Invalid newAssigneeType '{new_type}' (expected entity|resource|idea).")
        normalized_swaps.append((aid, new_id, new_type, item_note))

    with _DB_LOCK:
        init_db()
        now = utc_now_iso()
        _, valid_rels = _valid_roles_and_relations()
        with get_connection() as conn:
            conn.execute("BEGIN IMMEDIATE")
            try:
                swapped_ids: list[str] = []
                affected_idea_ids: set[str] = set()
                applied_details: list[dict[str, Any]] = []
                for aid, clean_new_id, clean_new_type, item_note in normalized_swaps:
                    if clean_new_type == "entity":
                        if not conn.execute("SELECT 1 FROM entities WHERE id = ?", (clean_new_id,)).fetchone():
                            raise KeyError(f"Target entity '{clean_new_id}' not found.")
                    elif clean_new_type == "resource":
                        if not conn.execute("SELECT 1 FROM resources WHERE id = ?", (clean_new_id,)).fetchone():
                            raise KeyError(f"Target resource '{clean_new_id}' not found.")
                    elif clean_new_type == "idea":
                        if not conn.execute("SELECT 1 FROM ideas WHERE id = ?", (clean_new_id,)).fetchone():
                            raise KeyError(f"Target idea '{clean_new_id}' not found.")

                    row = conn.execute("SELECT * FROM idea_stage_assignments WHERE id = ?", (aid,)).fetchone()
                    if not row:
                        raise KeyError(f"Stage assignment '{aid}' not found.")

                    old_id = str(row["assignee_id"])
                    old_type = str(row["assignee_type"])
                    idea_id = str(row["idea_id"])
                    affected_idea_ids.add(idea_id)

                    prev_notes = str(row["notes"] or "").strip()
                    swap_note = f"[Swapped from {old_id}] {item_note}".strip() if item_note else f"[Swapped from {old_id}]"
                    merged_note = f"{prev_notes} | {swap_note}".strip(" |") if prev_notes else swap_note
                    conn.execute(
                        """UPDATE idea_stage_assignments
                           SET assignee_type = ?, assignee_id = ?, notes = ?, updated_at = ?
                           WHERE id = ?""",
                        (clean_new_type, clean_new_id, merged_note, now, aid),
                    )
                    if aid not in swapped_ids:
                        swapped_ids.append(aid)

                    if clean_new_type == "entity":
                        ent_row = conn.execute("SELECT role FROM entities WHERE id = ?", (clean_new_id,)).fetchone()
                        if ent_row:
                            rel = str(ent_row["role"] or "supplier").strip().lower().replace(" ", "_")
                            if rel not in valid_rels:
                                rel = "supplier"
                            _upsert_link_row(
                                conn,
                                idea_id,
                                clean_new_id,
                                rel,
                                sequence_step=int(row["sequence_step"] or 1),
                                role_note=str(row["role_in_stage"] or ""),
                                overwrite=False,
                            )

                    conn.execute(
                        """UPDATE circuit_flows
                           SET from_node_type = ?, from_node_id = ?, updated_at = ?
                           WHERE idea_id = ?
                             AND from_node_type = ? AND from_node_id = ?""",
                        (clean_new_type, clean_new_id, now, idea_id, old_type, old_id),
                    )
                    conn.execute(
                        """UPDATE circuit_flows
                           SET to_node_type = ?, to_node_id = ?, updated_at = ?
                           WHERE idea_id = ?
                             AND to_node_type = ? AND to_node_id = ?""",
                        (clean_new_type, clean_new_id, now, idea_id, old_type, old_id),
                    )
                    conn.execute(
                        """DELETE FROM circuit_flows
                           WHERE idea_id = ?
                             AND from_node_type = to_node_type
                             AND from_node_id = to_node_id""",
                        (idea_id,),
                    )
                    applied_details.append({
                        "assignmentId": aid,
                        "ideaId": idea_id,
                        "oldAssigneeType": old_type,
                        "oldAssigneeId": old_id,
                        "newAssigneeType": clean_new_type,
                        "newAssigneeId": clean_new_id,
                    })

                detect_idea_dag_cycle(conn)
                conn.commit()
                export_snapshot(conn)
                updated_rows = [
                    _row_to_stage_assignment(r)
                    for r in conn.execute(
                        f"SELECT * FROM idea_stage_assignments WHERE id IN ({','.join('?' for _ in swapped_ids)})",
                        swapped_ids,
                    ).fetchall()
                ]
                return {
                    "ok": True,
                    "swappedCount": len(swapped_ids),
                    "swappedIds": swapped_ids,
                    "affectedIdeaIds": sorted(affected_idea_ids),
                    "assignments": updated_rows,
                    "swaps": applied_details,
                }
            except Exception:
                conn.rollback()
                raise


def import_circuit_pack_atomic(resolved_pack: dict[str, Any]) -> dict[str, Any]:
    """Atomically commit a validated & ID-resolved circuit pack under _DB_LOCK with cycle check & rollback."""
    if not isinstance(resolved_pack, dict):
        raise ValueError("resolved_pack must be a dict.")
    meta = meta_loader.load_meta_bundle()
    valid_roles, valid_relations = _valid_roles_and_relations(meta)

    with _DB_LOCK:
        init_db()
        now = utc_now_iso()
        with get_connection() as conn:
            conn.execute("BEGIN IMMEDIATE")
            try:
                active_profile = _get_active_profile_from_conn(conn, meta)
                max_sort_row = conn.execute("SELECT COALESCE(MAX(sort_order), -1) AS mx FROM ideas").fetchone()
                next_sort = int(max_sort_row["mx"] or -1) + 1

                imported_res_ids: list[str] = []
                for res_item in resolved_pack.get("resources") or []:
                    if not isinstance(res_item, dict):
                        continue
                    rid = _upsert_resource_row(conn, res_item, now=now, preserve_id=True)
                    imported_res_ids.append(rid)

                imported_ent_ids: list[str] = []
                for ent in resolved_pack.get("entities") or []:
                    if not isinstance(ent, dict):
                        continue
                    eid = str(ent.get("id") or "").strip()
                    if not eid:
                        raise ValueError("Entity id is required in circuit pack.")
                    _upsert_entity_row(conn, ent, now=now, valid_roles=valid_roles)
                    imported_ent_ids.append(eid)

                imported_idea_ids: list[str] = []
                for idx, cand in enumerate(resolved_pack.get("ideas") or []):
                    if not isinstance(cand, dict):
                        continue
                    cid = str(cand.get("id") or "").strip()
                    if not cid:
                        raise ValueError("Idea id is required in circuit pack.")
                    _upsert_idea_row(conn, cand, sort_order=next_sort + idx, now=now, profile=active_profile, meta=meta)
                    if isinstance(cand.get("resources"), dict):
                        _sync_candidate_resources_in_conn(conn, cid, cand["resources"], now=now, meta=meta)
                    for lk in cand.get("linkedEntities") or []:
                        if not isinstance(lk, dict):
                            continue
                        eid = str(lk.get("entityId") or "").strip()
                        rel = str(lk.get("relation") or "supplier").lower()
                        if rel not in valid_relations:
                            rel = "supplier"
                        if eid:
                            conn.execute(
                                """INSERT OR IGNORE INTO idea_entities (idea_id, entity_id, relation, sequence_step, role_note)
                                   SELECT ?, ?, ?, ?, ?
                                   WHERE EXISTS (SELECT 1 FROM ideas WHERE id = ?)
                                     AND EXISTS (SELECT 1 FROM entities WHERE id = ?)""",
                                (cid, eid, rel, int(lk.get("sequenceStep") or 1), str(lk.get("roleNote") or ""), cid, eid),
                            )
                    imported_idea_ids.append(cid)

                imported_eq_ids: list[str] = []
                for eqc in resolved_pack.get("equivalenceClasses") or []:
                    if not isinstance(eqc, dict):
                        continue
                    eq_payload = {**eqc, "_replaceMembers": True}
                    eq_id = _upsert_equivalence_class_row(conn, eq_payload, now=now, skip_cycle_check=True)
                    imported_eq_ids.append(eq_id)

                for ent in resolved_pack.get("entities") or []:
                    if not isinstance(ent, dict):
                        continue
                    eid = str(ent.get("id") or "").strip()
                    if not eid:
                        continue
                    for cap in ent.get("capabilities") or []:
                        if isinstance(cap, dict) and str(cap.get("name") or "").strip():
                            _upsert_entity_capability_row(conn, {**cap, "entityId": eid, "direction": "provides"}, now=now)
                    for nd in ent.get("needs") or []:
                        if isinstance(nd, dict) and str(nd.get("name") or "").strip():
                            _upsert_entity_capability_row(conn, {**nd, "entityId": eid, "direction": "needs"}, now=now)
                    for eq_id in ent.get("equivalenceClassIds") or []:
                        clean_eq = str(eq_id or "").strip()
                        if clean_eq:
                            _upsert_equivalence_member_row(conn, clean_eq, "entity", eid, now=now, skip_cycle_check=True)

                for res_item in resolved_pack.get("resources") or []:
                    if not isinstance(res_item, dict):
                        continue
                    rid = str(res_item.get("id") or "").strip()
                    eq_id = str(res_item.get("equivalenceClassId") or res_item.get("equivalence_class_id") or "").strip()
                    if rid and eq_id:
                        _upsert_equivalence_member_row(conn, eq_id, "resource", rid, now=now, skip_cycle_check=True)

                imported_sa_ids: list[str] = []
                for sa in resolved_pack.get("stageAssignments") or []:
                    if not isinstance(sa, dict):
                        continue
                    sid = _upsert_stage_assignment_row(conn, sa, now=now, skip_cycle_check=True)
                    imported_sa_ids.append(sid)

                imported_flow_ids: list[str] = []
                for cf in resolved_pack.get("circuitFlows") or []:
                    if not isinstance(cf, dict):
                        continue
                    fid = _upsert_circuit_flow_row(conn, cf, now=now, skip_cycle_check=True)
                    imported_flow_ids.append(fid)

                detect_idea_dag_cycle(conn)
                conn.commit()
                export_snapshot(conn)
                return {
                    "ok": True,
                    "importedIdeas": len(imported_idea_ids),
                    "importedEntities": len(imported_ent_ids),
                    "importedResources": len(imported_res_ids),
                    "importedEquivalenceClasses": len(imported_eq_ids),
                    "importedStageAssignments": len(imported_sa_ids),
                    "importedCircuitFlows": len(imported_flow_ids),
                    "ideaIds": imported_idea_ids,
                }
            except Exception:
                conn.rollback()
                raise


def _row_to_circuit_flow(row: sqlite3.Row) -> dict[str, Any]:
    r_keys = set(row.keys())
    return {
        "id": str(row["id"]),
        "ideaId": str(row["idea_id"]),
        "fromNodeType": str(row["from_node_type"]),
        "fromNodeId": str(row["from_node_id"]),
        "toNodeType": str(row["to_node_type"]),
        "toNodeId": str(row["to_node_id"]),
        "flowType": str(row["flow_type"] or "material"),
        "stage": _norm_idea_stage(row["stage"], default="build"),
        "label": str(row["label"] or ""),
        "unitValueUsd": float(row["unit_value_usd"] or 0),
        "latencyDays": float(row["latency_days"] or 0),
        "paymentTermsDays": _norm_payment_terms_days(row["payment_terms_days"]) if "payment_terms_days" in r_keys else 0,
        "upfrontDepositPct": _norm_upfront_deposit_pct(row["upfront_deposit_pct"]) if "upfront_deposit_pct" in r_keys else 0.0,
        "billingCadence": _norm_billing_cadence(row["billing_cadence"]) if "billing_cadence" in r_keys else "one_time",
        "notes": str(row["notes"] or ""),
        "isInferred": False,
        "createdAt": str(row["created_at"] or ""),
        "updatedAt": str(row["updated_at"] or ""),
    }


def _list_circuit_flows_from_conn(
    conn: sqlite3.Connection,
    *,
    idea_id: str | None = None,
    flow_type: str | None = None,
    stage: str | None = None,
) -> list[dict[str, Any]]:
    tables = _existing_tables(conn)
    if "circuit_flows" not in tables:
        return []
    clauses: list[str] = []
    params: list[Any] = []
    if idea_id:
        clauses.append("idea_id = ?")
        params.append(str(idea_id).strip())
    if flow_type:
        ft = str(flow_type).strip().lower()
        if ft not in VALID_FLOW_TYPES:
            raise ValueError(f"Invalid flowType '{flow_type}' (expected one of {VALID_FLOW_TYPES}).")
        clauses.append("flow_type = ?")
        params.append(ft)
    if stage:
        clauses.append("stage = ?")
        params.append(_norm_idea_stage(stage))
    where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""
    rows = conn.execute(
        f"SELECT * FROM circuit_flows {where_sql} ORDER BY idea_id ASC, stage ASC, created_at ASC, id ASC",
        tuple(params),
    ).fetchall()
    return [_row_to_circuit_flow(r) for r in rows]


def _upsert_circuit_flow_row(
    conn: sqlite3.Connection,
    flow: dict[str, Any],
    now: str | None = None,
    *,
    skip_cycle_check: bool = False,
) -> str:
    ts = now or utc_now_iso()
    idea_id = str(flow.get("ideaId") or flow.get("idea_id") or "").strip()
    if not idea_id:
        raise ValueError("ideaId is required for circuit flow.")
    if not conn.execute("SELECT 1 FROM ideas WHERE id = ?", (idea_id,)).fetchone():
        raise KeyError(f"Idea '{idea_id}' not found.")
    from_type = str(flow.get("fromNodeType") or flow.get("from_node_type") or "").strip().lower()
    to_type = str(flow.get("toNodeType") or flow.get("to_node_type") or "").strip().lower()
    if from_type not in VALID_CIRCUIT_NODE_TYPES:
        raise ValueError(f"Invalid fromNodeType '{from_type}' (expected one of {VALID_CIRCUIT_NODE_TYPES}).")
    if to_type not in VALID_CIRCUIT_NODE_TYPES:
        raise ValueError(f"Invalid toNodeType '{to_type}' (expected one of {VALID_CIRCUIT_NODE_TYPES}).")
    from_id = str(flow.get("fromNodeId") or flow.get("from_node_id") or "").strip()
    to_id = str(flow.get("toNodeId") or flow.get("to_node_id") or "").strip()
    if not from_id or not to_id:
        raise ValueError("fromNodeId and toNodeId are required for circuit flow.")
    if from_type == to_type and from_id == to_id:
        raise ValueError("Circuit flow cannot be a self-loop.")
    flow_type = str(flow.get("flowType") or flow.get("flow_type") or "material").strip().lower()
    if flow_type not in VALID_FLOW_TYPES:
        raise ValueError(f"Invalid flowType '{flow_type}' (expected one of {VALID_FLOW_TYPES}).")
    stage = _norm_idea_stage(flow.get("stage"), default="build")
    label = str(flow.get("label") or "").strip()
    raw_uv = flow.get("unitValueUsd") if "unitValueUsd" in flow else flow.get("unit_value_usd", 0)
    try:
        unit_val = max(0.0, float(raw_uv if raw_uv is not None else 0.0))
    except (TypeError, ValueError):
        unit_val = 0.0
    if not math.isfinite(unit_val):
        unit_val = 0.0
    raw_lat = flow.get("latencyDays") if "latencyDays" in flow else flow.get("latency_days", 0)
    try:
        lat_days = max(0.0, float(raw_lat if raw_lat is not None else 0.0))
    except (TypeError, ValueError):
        lat_days = 0.0
    if not math.isfinite(lat_days):
        lat_days = 0.0
    raw_pt = flow["paymentTermsDays"] if "paymentTermsDays" in flow else flow.get("payment_terms_days")
    payment_terms_days = _norm_payment_terms_days(raw_pt)
    raw_ud = flow["upfrontDepositPct"] if "upfrontDepositPct" in flow else flow.get("upfront_deposit_pct")
    upfront_deposit_pct = _norm_upfront_deposit_pct(raw_ud)
    raw_bc = flow["billingCadence"] if "billingCadence" in flow else flow.get("billing_cadence")
    billing_cadence = _norm_billing_cadence(raw_bc)
    notes = str(flow.get("notes") or "").strip()
    raw_id = str(flow.get("id") or "").strip()
    fid = raw_id or f"cf-{hashlib.sha1(f'{idea_id}|{from_type}|{from_id}|{to_type}|{to_id}|{flow_type}|{stage}'.encode()).hexdigest()[:10]}"
    created_at = str(flow.get("createdAt") or flow.get("created_at") or ts)

    if not skip_cycle_check:
        cand_edges: list[tuple[str, str]] = []
        if from_type == "idea" and to_type == "idea":
            cand_edges.append((from_id, to_id))
        if from_type == "idea" and from_id != idea_id and flow_type != "revenue":
            cand_edges.append((from_id, idea_id))
        if cand_edges:
            detect_idea_dag_cycle(conn, candidate_edges=cand_edges, ignore_flow_ids={fid})

    conn.execute(
        """INSERT INTO circuit_flows (
            id, idea_id, from_node_type, from_node_id, to_node_type, to_node_id,
            flow_type, stage, label, unit_value_usd, latency_days,
            payment_terms_days, upfront_deposit_pct, billing_cadence,
            notes, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
            idea_id=excluded.idea_id,
            from_node_type=excluded.from_node_type,
            from_node_id=excluded.from_node_id,
            to_node_type=excluded.to_node_type,
            to_node_id=excluded.to_node_id,
            flow_type=excluded.flow_type,
            stage=excluded.stage,
            label=excluded.label,
            unit_value_usd=excluded.unit_value_usd,
            latency_days=excluded.latency_days,
            payment_terms_days=excluded.payment_terms_days,
            upfront_deposit_pct=excluded.upfront_deposit_pct,
            billing_cadence=excluded.billing_cadence,
            notes=excluded.notes,
            updated_at=excluded.updated_at""",
        (
            fid, idea_id, from_type, from_id, to_type, to_id, flow_type, stage, label,
            unit_val, lat_days, payment_terms_days, upfront_deposit_pct, billing_cadence,
            notes, created_at, ts,
        ),
    )
    return fid


def list_circuit_flows(
    *,
    idea_id: str | None = None,
    flow_type: str | None = None,
    stage: str | None = None,
) -> list[dict[str, Any]]:
    with _DB_LOCK:
        init_db()
        with get_connection() as conn:
            return _list_circuit_flows_from_conn(conn, idea_id=idea_id, flow_type=flow_type, stage=stage)


def get_circuit_flow(flow_id: str) -> dict[str, Any] | None:
    fid = str(flow_id or "").strip()
    if not fid:
        return None
    with _DB_LOCK:
        init_db()
        with get_connection() as conn:
            if "circuit_flows" not in _existing_tables(conn):
                return None
            row = conn.execute("SELECT * FROM circuit_flows WHERE id = ?", (fid,)).fetchone()
            return _row_to_circuit_flow(row) if row else None


def upsert_circuit_flow(payload: dict[str, Any]) -> dict[str, Any]:
    with _DB_LOCK:
        init_db()
        now = utc_now_iso()
        with get_connection() as conn:
            fid = _upsert_circuit_flow_row(conn, payload, now=now)
            conn.commit()
            export_snapshot(conn)
            row = conn.execute("SELECT * FROM circuit_flows WHERE id = ?", (fid,)).fetchone()
            return _row_to_circuit_flow(row)


def delete_circuit_flow(flow_id: str) -> bool:
    fid = str(flow_id or "").strip()
    if not fid:
        return False
    with _DB_LOCK:
        init_db()
        with get_connection() as conn:
            cur = conn.execute("DELETE FROM circuit_flows WHERE id = ?", (fid,))
            conn.commit()
            if cur.rowcount > 0:
                export_snapshot(conn)
            return cur.rowcount > 0


def _list_canvas_layouts_from_conn(
    conn: sqlite3.Connection,
    view_key: str | None = None,
) -> dict[str, Any]:
    if "canvas_layouts" not in _existing_tables(conn):
        return {}
    clean_vk = str(view_key or "").strip()
    if clean_vk:
        rows = conn.execute(
            "SELECT node_key, x, y, pinned, updated_at FROM canvas_layouts WHERE view_key = ? ORDER BY node_key ASC",
            (clean_vk,),
        ).fetchall()
        return {
            str(r["node_key"]): {
                "x": float(r["x"]),
                "y": float(r["y"]),
                "pinned": bool(r["pinned"]),
                "updatedAt": str(r["updated_at"] or ""),
            }
            for r in rows
        }
    rows = conn.execute(
        "SELECT view_key, node_key, x, y, pinned, updated_at FROM canvas_layouts ORDER BY view_key ASC, node_key ASC"
    ).fetchall()
    out: dict[str, dict[str, dict[str, Any]]] = {}
    for r in rows:
        vk = str(r["view_key"])
        nk = str(r["node_key"])
        out.setdefault(vk, {})[nk] = {
            "x": float(r["x"]),
            "y": float(r["y"]),
            "pinned": bool(r["pinned"]),
            "updatedAt": str(r["updated_at"] or ""),
        }
    return out


def _restore_canvas_layouts_in_conn(
    conn: sqlite3.Connection,
    raw_layouts: Any,
    now: str | None = None,
) -> None:
    ts = now or utc_now_iso()
    if "canvas_layouts" not in _existing_tables(conn):
        return

    def _insert_entry(vk: str, nk: str, entry: dict[str, Any]) -> None:
        clean_vk = str(vk or "").strip()
        clean_nk = str(nk or "").strip()
        if not clean_vk or not clean_nk:
            return
        try:
            xv = float(entry.get("x"))  # type: ignore[arg-type]
            yv = float(entry.get("y"))  # type: ignore[arg-type]
        except (TypeError, ValueError):
            return
        if not (math.isfinite(xv) and math.isfinite(yv)):
            return
        pinned = 1 if entry.get("pinned", True) else 0
        upd = str(entry.get("updatedAt") or entry.get("updated_at") or ts)
        conn.execute(
            """INSERT INTO canvas_layouts (view_key, node_key, x, y, pinned, updated_at)
               VALUES (?, ?, ?, ?, ?, ?)
               ON CONFLICT(view_key, node_key) DO UPDATE SET
                   x=excluded.x,
                   y=excluded.y,
                   pinned=excluded.pinned,
                   updated_at=excluded.updated_at""",
            (clean_vk, clean_nk, xv, yv, pinned, upd),
        )

    if isinstance(raw_layouts, dict):
        for vk, nodes_map in raw_layouts.items():
            if isinstance(nodes_map, dict):
                for nk, pos in nodes_map.items():
                    if isinstance(pos, dict):
                        _insert_entry(str(vk), str(nk), pos)
            elif isinstance(nodes_map, list):
                for pos in nodes_map:
                    if isinstance(pos, dict):
                        _insert_entry(str(vk), str(pos.get("nodeKey") or pos.get("node_key") or ""), pos)
    elif isinstance(raw_layouts, list):
        for pos in raw_layouts:
            if isinstance(pos, dict):
                _insert_entry(
                    str(pos.get("viewKey") or pos.get("view_key") or ""),
                    str(pos.get("nodeKey") or pos.get("node_key") or ""),
                    pos,
                )


def get_canvas_layouts(view_key: str | None = None) -> dict[str, Any]:
    with _DB_LOCK:
        init_db()
        with get_connection() as conn:
            return _list_canvas_layouts_from_conn(conn, view_key=view_key)


def save_canvas_layout(
    view_key: str,
    positions: list[dict[str, Any]] | dict[str, Any] | None = None,
    reset: bool = False,
) -> dict[str, Any]:
    clean_vk = str(view_key or "").strip()
    if not clean_vk:
        raise ValueError("view_key is required for canvas layout.")
    items: list[dict[str, Any]] = []
    if isinstance(positions, list):
        items = [p for p in positions if isinstance(p, dict)]
    elif isinstance(positions, dict):
        for nk, pos in positions.items():
            if isinstance(pos, dict):
                items.append({"nodeKey": nk, **pos})
    elif positions is not None:
        raise ValueError("positions must be a list of {nodeKey, x, y} objects.")

    parsed: list[tuple[str, float, float, int]] = []
    for pos in items:
        nk = str(pos.get("nodeKey") or pos.get("node_key") or "").strip()
        if not nk:
            raise ValueError("Each canvas layout position requires nodeKey.")
        try:
            xv = float(pos["x"])
            yv = float(pos["y"])
        except (KeyError, TypeError, ValueError) as exc:
            raise ValueError(f"Canvas layout coordinates x and y for '{nk}' must be finite numbers.") from exc
        if not (math.isfinite(xv) and math.isfinite(yv)):
            raise ValueError(f"Canvas layout coordinates x and y for '{nk}' must be finite numbers.")
        pinned = 1 if pos.get("pinned", True) else 0
        parsed.append((nk, xv, yv, pinned))

    with _DB_LOCK:
        init_db()
        now = utc_now_iso()
        with get_connection() as conn:
            conn.execute("BEGIN IMMEDIATE")
            if reset:
                conn.execute("DELETE FROM canvas_layouts WHERE view_key = ?", (clean_vk,))
            for nk, xv, yv, pinned in parsed:
                conn.execute(
                    """INSERT INTO canvas_layouts (view_key, node_key, x, y, pinned, updated_at)
                       VALUES (?, ?, ?, ?, ?, ?)
                       ON CONFLICT(view_key, node_key) DO UPDATE SET
                           x=excluded.x,
                           y=excluded.y,
                           pinned=excluded.pinned,
                           updated_at=excluded.updated_at""",
                    (clean_vk, nk, xv, yv, pinned, now),
                )
            conn.commit()
            export_snapshot(conn)
            saved_positions = _list_canvas_layouts_from_conn(conn, view_key=clean_vk)
            return {
                "ok": True,
                "viewKey": clean_vk,
                "reset": bool(reset),
                "count": len(saved_positions),
                "positions": saved_positions,
            }


def upsert_standalone_resource(payload: dict[str, Any]) -> dict[str, Any]:
    with _DB_LOCK:
        init_db()
        now = utc_now_iso()
        data = dict(payload)
        data["isStandalone"] = True
        with get_connection() as conn:
            rid = _upsert_resource_row(conn, data, now=now)
            eq_id = str(data.get("equivalenceClassId") or data.get("equivalence_class_id") or "").strip()
            if eq_id:
                _upsert_equivalence_member_row(conn, eq_id, "resource", rid, now=now)
            if isinstance(data.get("providerEntityIds"), list):
                for peid in data["providerEntityIds"]:
                    clean_peid = str(peid or "").strip()
                    if clean_peid and conn.execute("SELECT 1 FROM entities WHERE id = ?", (clean_peid,)).fetchone():
                        _upsert_entity_capability_row(
                            conn,
                            {
                                "entityId": clean_peid,
                                "direction": "provides",
                                "name": str(data.get("name") or "Resource"),
                                "category": str(data.get("category") or "component"),
                                "resourceDomain": str(data.get("resourceDomain") or ""),
                                "resourceId": rid,
                                "equivalenceClassId": eq_id,
                                "specs": str(data.get("spec") or ""),
                            },
                            now=now,
                        )
            conn.commit()
            export_snapshot(conn)
            all_res = _list_resources_from_conn(conn)
            return next(r for r in all_res if r["id"] == rid)


def delete_resource(resource_id: str) -> bool:
    with _DB_LOCK:
        init_db()
        with get_connection() as conn:
            conn.execute("DELETE FROM equivalence_members WHERE member_type = 'resource' AND member_id = ?", (resource_id,))
            conn.execute("DELETE FROM idea_stage_assignments WHERE assignee_type = 'resource' AND assignee_id = ?", (resource_id,))
            cur = conn.execute("DELETE FROM resources WHERE id = ?", (resource_id,))
            conn.commit()
            if cur.rowcount > 0:
                export_snapshot(conn)
            return cur.rowcount > 0


def reset_to_seed() -> dict[str, Any]:
    with _DB_LOCK:
        reset_init_cache()
        init_db()
        meta = meta_loader.load_meta_bundle()
        with get_connection() as conn:
            conn.execute("BEGIN IMMEDIATE")
            for tbl in (
                "research_job_events",
                "research_jobs",
                "worker_heartbeats",
                "canvas_layouts",
                "circuit_flows",
                "idea_stage_assignments",
                "entity_capabilities",
                "equivalence_members",
                "equivalence_classes",
                "idea_links",
                "thoughts",
                "evidence_opportunity_links",
                "validation_bets",
                "evidence_ledger",
                "self_graph",
                "idea_resources",
                "resources",
                "idea_entities",
                "idea_notes",
                "experiments",
                "ledger",
                "belief_updates",
                "entities",
                "ideas",
                "meta_kv",
            ):
                conn.execute(f"DELETE FROM {tbl}")
            seed = _load_seed_from_json(meta=meta)
            _insert_seed_into_conn(conn, seed, meta=meta)
            conn.commit()
            export_snapshot(conn)
            return _read_state_from_conn(conn)


def restore_from_snapshot_file(snapshot_path: Path | None = None) -> dict[str, Any]:
    """Rebuild DB_PATH atomically from a validated JSON snapshot file."""
    src = Path(snapshot_path) if snapshot_path is not None else SNAPSHOT_PATH
    if not src.is_file():
        raise FileNotFoundError(f"Snapshot file not found: {src}")
    snap = json.loads(src.read_text(encoding="utf-8"))
    if not isinstance(snap, dict):
        raise ValueError("Snapshot JSON must be an object.")
    with _DB_LOCK:
        DATA_DIR.mkdir(parents=True, exist_ok=True)
        meta = meta_loader.load_meta_bundle()
        fd, tmp_name = tempfile.mkstemp(prefix=".aibo_restore_", suffix=".db", dir=str(DATA_DIR))
        os.close(fd)
        tmp_path = Path(tmp_name)
        try:
            with sqlite3.connect(str(tmp_path), factory=_AutoCloseConnection) as conn:
                conn.row_factory = sqlite3.Row
                conn.execute("PRAGMA foreign_keys = ON;")
                conn.execute("PRAGMA journal_mode = WAL;")
                conn.executescript(SCHEMA_SQL)
                _ensure_additive_columns(conn)
                _restore_from_snapshot(conn, snap, meta=meta)
                conn.commit()
                conn.execute("PRAGMA wal_checkpoint(TRUNCATE);")
            ok_chk, msgs = integrity_check(tmp_path)
            if not ok_chk:
                raise RuntimeError(f"Rebuilt DB failed integrity_check: {msgs}")
            for suffix in ("-wal", "-shm"):
                side = Path(str(tmp_path) + suffix)
                if side.exists():
                    side.unlink(missing_ok=True)
            for suffix in ("-wal", "-shm"):
                old_side = Path(str(DB_PATH) + suffix)
                if old_side.exists():
                    old_side.unlink(missing_ok=True)
            os.replace(str(tmp_path), str(DB_PATH))
            reset_init_cache()
            init_db()
            return {"ok": True, "source": str(src), "stats": get_stats()}
        except Exception:
            for suffix in ("", "-wal", "-shm"):
                p = Path(str(tmp_path) + suffix)
                if p.exists():
                    try:
                        p.unlink()
                    except OSError:
                        pass
            raise


def backup_db(backups_dir: Path | None = None) -> dict:
    """Create a verified SQLite online backup in backups_dir, prune excess copies, and export snapshot."""
    target_dir = backups_dir if backups_dir is not None else BACKUPS_DIR
    with _DB_LOCK:
        init_db()
        target_dir.mkdir(parents=True, exist_ok=True)
        stamp = dt.datetime.now(dt.UTC).strftime("%Y%m%d_%H%M%S")
        db_name = f"aibo_{stamp}.db"
        db_dest = target_dir / db_name
        with get_connection() as src_conn:
            with sqlite3.connect(str(db_dest), factory=_AutoCloseConnection) as dst_conn:
                src_conn.backup(dst_conn)
        old_dbs = sorted(target_dir.glob("aibo_*.db"), key=lambda p: p.stat().st_mtime, reverse=True)
        for old in old_dbs[MAX_BACKUPS:]:
            try:
                old.unlink()
            except OSError:
                pass
        export_snapshot()
        return {"filename": db_name, "path": f"data/backups/{db_name}", "snapshotPath": "data/aibo_snapshot.json"}


if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser(description="Aibo SQLite database verification & snapshot tool")
    parser.add_argument("--verify", action="store_true", help="Initialize DB, run integrity check, and export snapshot")
    args = parser.parse_args()
    if args.verify:
        init_db()
        with get_connection() as _c:
            integrity = _c.execute("PRAGMA integrity_check;").fetchone()[0]
            if integrity != "ok":
                raise SystemExit(f"SQLite integrity check failed: {integrity}")
        snap_path = export_snapshot()
        print(json.dumps({"ok": True, "integrity": integrity, "stats": get_stats(), "snapshot": str(snap_path)}, indent=2))
