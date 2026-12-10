#!/usr/bin/env python3
"""
Aibo — Dynamic Automation & MCP Setup Utility (Zero Hardcoded User Paths)

Configures:
  1. Antigravity / agy MCP Server (~/.gemini/config/mcp_config.json)
  2. Antigravity Scheduled Automation (~/.gemini/config/sidecars/aibo-research-loop/sidecar.json)
     - Strictly follows Antigravity automation safety rules: NEVER modifies user_config.json
       to auto-enable the sidecar. User enables "Aibo Research Queue Runner" in the Automations
       dashboard when ready.
  3. Optional macOS LaunchAgent (~/Library/LaunchAgents/com.aibo.research-worker.plist)
     invoking official unmodified `agy -p` via scripts/research_worker.py (opt-in only).

Usage:
  python3 scripts/setup_automation.py --status
  python3 scripts/setup_automation.py --install-mcp --install-sidecar
  python3 scripts/setup_automation.py --install-launchd [--interval-sec 900]
  python3 scripts/setup_automation.py --uninstall-launchd
"""

from __future__ import annotations

import argparse
import json
import os
import plistlib
import shutil
import subprocess
import sys
from pathlib import Path
from typing import Any

SCRIPT_DIR = Path(__file__).resolve().parent
APP_DIR = SCRIPT_DIR.parent
SIDECAR_ID = "aibo-research-loop"
SIDECAR_DISPLAY_NAME = "Aibo Research Queue Runner"
LAUNCHD_LABEL = "com.aibo.research-worker"

MCP_PERMISSION_GRANTS = [
    "mcp(aibo/aibo_list_research_queue)",
    "mcp(aibo/aibo_claim_next_research_job)",
    "mcp(aibo/aibo_heartbeat_research_job)",
    "mcp(aibo/aibo_enqueue_research_job)",
    "mcp(aibo/aibo_submit_research_result)",
    "mcp(aibo/aibo_fail_research_job)",
    "mcp(aibo/aibo_get_self_graph)",
    "mcp(aibo/aibo_search_workspace)",
    "mcp(aibo/aibo_get_opportunity_context)",
    "mcp(aibo/aibo_get_thoughts)",
    "mcp(aibo/aibo_get_patterns_and_graveyard)",
    "mcp(aibo/aibo_preview_research_findings)",
    "mcp(aibo/aibo_upsert_evidence_or_bet)",
    "mcp(aibo/vos_get_capabilities)",
    "mcp(aibo/vos_query_ideas)",
    "mcp(aibo/vos_get_idea_dossier)",
    "mcp(aibo/vos_log_belief_update)",
    "mcp(aibo/vos_log_buyer_signal)",
]


def detect_iana_timezone() -> str:
    """Resolve host IANA timezone dynamically (never hardcoded)."""
    env_tz = str(os.environ.get("TZ") or "").strip()
    if env_tz and "/" in env_tz and not env_tz.startswith(":"):
        return env_tz
    try:
        real = os.path.realpath("/etc/localtime")
        marker = "/zoneinfo/"
        if marker in real:
            tz = real.split(marker, 1)[1].strip("/")
            if tz:
                return tz
    except OSError:
        pass
    return "UTC"


def _find_bin(name: str) -> str | None:
    found = shutil.which(name)
    if found:
        return found
    home = Path.home()
    for p in (home / ".local" / "bin" / name, home / ".bun" / "bin" / name, Path("/opt/homebrew/bin") / name, Path("/usr/local/bin") / name):
        if p.is_file() and os.access(p, os.X_OK):
            return str(p)
    return None


def _mcp_config_path() -> Path:
    return Path.home() / ".gemini" / "config" / "mcp_config.json"


def _sidecar_json_path() -> Path:
    return Path.home() / ".gemini" / "config" / "sidecars" / SIDECAR_ID / "sidecar.json"


def _launchd_plist_path() -> Path:
    return Path.home() / "Library" / "LaunchAgents" / f"{LAUNCHD_LABEL}.plist"


def _read_json_safe(path: Path) -> dict[str, Any]:
    if not path.is_file():
        return {}
    raw = path.read_text(encoding="utf-8").strip()
    if not raw:
        return {}
    try:
        obj = json.loads(raw)
        return obj if isinstance(obj, dict) else {}
    except json.JSONDecodeError:
        return {}


def get_automation_status() -> dict[str, Any]:
    """Return sanitized readiness status (zero raw user home paths exposed)."""
    mcp_obj = _read_json_safe(_mcp_config_path())
    raw_servers = mcp_obj.get("mcpServers")
    mcp_servers = raw_servers if isinstance(raw_servers, dict) else {}
    aibo_mcp_registered = "aibo" in mcp_servers

    sidecar_path = _sidecar_json_path()
    sidecar_obj = _read_json_safe(sidecar_path)
    sidecar_installed = bool(sidecar_obj and sidecar_obj.get("builtin") == "schedule")
    sidecar_cron = str((sidecar_obj.get("args") or [""])[0]) if isinstance(sidecar_obj.get("args"), list) else ""

    plist_installed = _launchd_plist_path().is_file()
    bridge_dir = Path(os.environ.get("AIBO_BRIDGE_DIR") or (APP_DIR / "research_bridge")).resolve()
    outbox_dir = bridge_dir / "outbox" / "pending"
    outbox_pending = len(list(outbox_dir.glob("*.md"))) if outbox_dir.is_dir() else 0

    return {
        "ok": True,
        "timezone": detect_iana_timezone(),
        "binaries": {
            "python3": bool(_find_bin("python3") or sys.executable),
            "agy": bool(_find_bin("agy")),
            "gemini": bool(_find_bin("gemini")),
        },
        "mcpRegistered": aibo_mcp_registered,
        "sidecar": {
            "id": SIDECAR_ID,
            "displayName": SIDECAR_DISPLAY_NAME,
            "installed": sidecar_installed,
            "schedule": sidecar_cron,
        },
        "launchd": {
            "label": LAUNCHD_LABEL,
            "installed": plist_installed,
        },
        "bridgeDir": "research_bridge",
        "outboxPendingFiles": outbox_pending,
    }


def install_mcp() -> dict[str, Any]:
    """Register `aibo` stdio MCP server in ~/.gemini/config/mcp_config.json (and via agy mcp add if available)."""
    py_bin = _find_bin("python3") or sys.executable
    mcp_script = str((APP_DIR / "scripts" / "aibo_mcp.py").resolve())

    cfg_path = _mcp_config_path()
    cfg_path.parent.mkdir(parents=True, exist_ok=True)
    existing = _read_json_safe(cfg_path)
    raw_servers = existing.get("mcpServers")
    servers = raw_servers if isinstance(raw_servers, dict) else {}
    servers["aibo"] = {
        "command": py_bin,
        "args": [mcp_script, "--actor", "antigravity"],
    }
    existing["mcpServers"] = servers
    cfg_path.write_text(json.dumps(existing, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    agy_bin = _find_bin("agy")
    agy_registered = False
    if agy_bin:
        try:
            proc = subprocess.run(
                [agy_bin, "mcp", "add", "aibo", py_bin, mcp_script, "--actor", "antigravity"],
                capture_output=True,
                text=True,
                timeout=15,
                check=False,
            )
            agy_registered = proc.returncode == 0
        except Exception:
            agy_registered = False

    return {
        "ok": True,
        "mcpConfigUpdated": True,
        "agyCliRegistered": agy_registered,
        "serverName": "aibo",
    }


def install_sidecar(cron_expr: str = "0 * * * *", timezone: str | None = None) -> dict[str, Any]:
    """Write ~/.gemini/config/sidecars/aibo-research-loop/sidecar.json without auto-enabling user_config.json."""
    tz = str(timezone or detect_iana_timezone()).strip()
    clean_cron = str(cron_expr or "0 * * * *").strip()
    schedule_str = clean_cron if clean_cron.startswith(("CRON_TZ=", "TZ=")) else f"CRON_TZ={tz} {clean_cron}"

    prompt = (
        "You are Aibo's scheduled autonomous research runner. "
        "Step 1: Call mcp tool aibo_claim_next_research_job("
        "worker_id='antigravity-sidecar', runner_type='antigravity_sidecar', actor='antigravity', "
        "allowed_targets=['antigravity', 'any'], run_autopilot_if_empty=true). "
        "Step 2: If claimed is false, reply 'Queue empty — idle.' and stop immediately. "
        "Step 3: If claimed is true, follow the returned mcpPrompt rigorously: send a heartbeat, "
        "consult Aibo mid-research (aibo_get_self_graph, aibo_search_workspace, aibo_get_opportunity_context, "
        "aibo_get_patterns_and_graveyard) passing job_id, run grounded web research seeking disconfirming "
        "evidence first with real primary source URLs, dry-run via aibo_preview_research_findings, and commit "
        "via aibo_submit_research_result (or aibo_fail_research_job if blocked). Process at most 1 job per run."
    )

    sidecar_obj = {
        "builtin": "schedule",
        "args": [
            schedule_str,
            "agentapi",
            "new-conversation",
            "--",
            prompt,
        ],
        "restart_policy": "always",
        "display_name": SIDECAR_DISPLAY_NAME,
        "description": (
            f"Runs on schedule ({schedule_str}), checks Aibo's Antigravity research lane via MCP "
            "(leaving Gemini App outbox jobs untouched), performs grounded web research with mid-research "
            "Aibo consultation, and auto-commits structured findings."
        ),
        "agent_permissions": {
            "access_grants": MCP_PERMISSION_GRANTS,
        },
    }

    dest = _sidecar_json_path()
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_text(json.dumps(sidecar_obj, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    return {
        "ok": True,
        "sidecarId": SIDECAR_ID,
        "displayName": SIDECAR_DISPLAY_NAME,
        "schedule": schedule_str,
        "note": "Created sidecar config. Enable 'Aibo Research Queue Runner' in the Automations dashboard (sidecar://dashboard).",
    }


def install_launchd(interval_sec: int = 900) -> dict[str, Any]:
    """Install opt-in macOS LaunchAgent running research_worker.py --once --autopilot --runner agy."""
    py_bin = _find_bin("python3") or sys.executable
    worker_script = str((APP_DIR / "scripts" / "research_worker.py").resolve())
    home = Path.home()
    log_path = home / "Library" / "Logs" / "aibo-research-worker.log"
    log_path.parent.mkdir(parents=True, exist_ok=True)

    path_parts = [
        "/opt/homebrew/bin",
        "/usr/local/bin",
        str(home / ".local" / "bin"),
        str(home / ".bun" / "bin"),
        "/usr/bin",
        "/bin",
    ]
    plist_obj = {
        "Label": LAUNCHD_LABEL,
        "ProgramArguments": [
            py_bin,
            worker_script,
            "--once",
            "--autopilot",
            "--runner",
            "agy",
            "--allowed-targets",
            "antigravity,any",
        ],
        "WorkingDirectory": str(APP_DIR.resolve()),
        "StartInterval": max(60, int(interval_sec or 900)),
        "RunAtLoad": False,
        "StandardOutPath": str(log_path),
        "StandardErrorPath": str(log_path),
        "EnvironmentVariables": {
            "PATH": ":".join(path_parts),
        },
    }
    plist_path = _launchd_plist_path()
    plist_path.parent.mkdir(parents=True, exist_ok=True)
    with open(plist_path, "wb") as fh:
        plistlib.dump(plist_obj, fh)

    uid = os.getuid()
    subprocess.run(["launchctl", "bootout", f"gui/{uid}", str(plist_path)], capture_output=True, check=False)
    boot = subprocess.run(["launchctl", "bootstrap", f"gui/{uid}", str(plist_path)], capture_output=True, text=True, check=False)
    return {
        "ok": boot.returncode == 0,
        "label": LAUNCHD_LABEL,
        "intervalSeconds": max(60, int(interval_sec or 900)),
        "loaded": boot.returncode == 0,
        "stderr": (boot.stderr or "").strip(),
    }


def uninstall_launchd() -> dict[str, Any]:
    plist_path = _launchd_plist_path()
    uid = os.getuid()
    if plist_path.is_file():
        subprocess.run(["launchctl", "bootout", f"gui/{uid}", str(plist_path)], capture_output=True, check=False)
        try:
            plist_path.unlink()
        except OSError:
            pass
        return {"ok": True, "removed": True, "label": LAUNCHD_LABEL}
    return {"ok": True, "removed": False, "label": LAUNCHD_LABEL}


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Configure Aibo MCP Server, Antigravity Scheduled Automation, and optional LaunchAgent.")
    parser.add_argument("--status", action="store_true", help="Print sanitized automation readiness status JSON.")
    parser.add_argument("--install-mcp", action="store_true", help="Register Aibo stdio MCP server in ~/.gemini/config/mcp_config.json and agy.")
    parser.add_argument("--install-sidecar", action="store_true", help="Install Antigravity Scheduled Automation sidecar (hourly default, not auto-enabled).")
    parser.add_argument("--cron", default="0 * * * *", help="5-field cron schedule for Antigravity sidecar (default: '0 * * * *' hourly).")
    parser.add_argument("--timezone", default="", help="Optional IANA timezone override (default: host timezone).")
    parser.add_argument("--install-launchd", action="store_true", help="Opt-in: install macOS LaunchAgent for agy worker.")
    parser.add_argument("--uninstall-launchd", action="store_true", help="Remove macOS LaunchAgent.")
    parser.add_argument("--interval-sec", type=int, default=900, help="LaunchAgent StartInterval in seconds (default: 900).")
    args = parser.parse_args(argv)

    results: dict[str, Any] = {"ok": True}
    did_action = False
    if args.install_mcp:
        results["mcp"] = install_mcp()
        did_action = True
    if args.install_sidecar:
        results["sidecar"] = install_sidecar(cron_expr=args.cron, timezone=args.timezone or None)
        did_action = True
    if args.install_launchd:
        results["launchd"] = install_launchd(interval_sec=args.interval_sec)
        did_action = True
    if args.uninstall_launchd:
        results["launchd"] = uninstall_launchd()
        did_action = True
    if args.status or not did_action:
        results["status"] = get_automation_status()

    print(json.dumps(results, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
