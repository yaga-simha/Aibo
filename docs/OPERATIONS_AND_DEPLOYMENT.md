# Aibo — Live Site Operations, State Recovery & Deployment Runbook

This guide covers production-ready operation, process supervision, reverse-proxy hardening, and automated recovery from invalid states for **Aibo (Partner #1)**.

---

## 1. Environment Variables & Runtime Configuration

| Variable | Default | Purpose |
| :--- | :--- | :--- |
| `AIBO_HOST` | `127.0.0.1` | Bind interface for `server.py` (keep loopback unless behind an authenticated TLS reverse proxy). |
| `AIBO_PORT` / `VOS_PORT` | `8790` | HTTP port for UI, REST API, SSE `/api/events`, and Streamable HTTP `POST /mcp`. |
| `AIBO_DATA_DIR` | `./data` | Persistent data directory for `aibo.db`, `aibo_snapshot.json`, `backups/`, `quarantine/`, and `hygiene_report.json` (set to `/data` in Docker). |
| `AIBO_BRIDGE_DIR` | `./research_bridge` | Research queue outbox/inbox directory (set to `/data/research_bridge` in Docker). |
| `AIBO_MCP_TOKEN` | *(unset)* | When set, `POST /mcp` enforces `Authorization: Bearer <token>` (`401` otherwise). |
| `AIBO_CACHE_TTL_SEC` | `1800` | In-memory SWR cache TTL in seconds (`cache_store.py`). |
| `AIBO_MAX_BODY_BYTES` | `10485760` | Maximum JSON request body size (10 MB; returns `413 Payload Too Large` above cap). |
| `VOS_QUIET_LOGS` | `0` | Set to `1` to suppress per-request HTTP access logs. |
| `AIBO_AGY_MODEL` | *(auto)* | Optional override for Antigravity CLI (`agy -p`) model selection. |
| `AIBO_HOST_RAM_GB` | *(auto)* | Optional host RAM override for Local Gemma profile selection (`compact_16gb`, `balanced_24gb`, `full_32gb_plus`). |

---

## 2. Security & Performance Architecture (Release Hardening)

- **Strict Static Asset Allowlist:** `server.py` serves only approved web UI assets (`index.html`, `style.css`, `styles/*.css`, frontend `*.js`, `favicon.*`, `assets/*`, `docs/screenshots/*`, `meta/*.json`, `data/seed_data.json`, `data/sample_decision_seed.json`). Requests for `data/aibo.db`, `data/backups/*`, `.git/*`, `*.py`, `scripts/*`, `tests/*`, or `research_bridge/*` return `404`.
- **Standard Security Headers:** Every response sets `X-Content-Type-Options: nosniff`, `X-Frame-Options: SAMEORIGIN`, and `Referrer-Policy: same-origin`.
- **HTTP Caching & Compression:**
  - Read-heavy REST routes (`/api/state`, `/api/decision/state`, `/api/resources`, `/api/clusters`, `/api/patterns`, `/api/meta`, `/api/capabilities`) are backed by `cache_store.ServerCache` (pre-serialized JSON + pre-compressed `gzip` bytes + `ETag`/`304 Not Modified`), invalidated immediately on any mutating write.
  - Static `.html`/`.js`/`.css`/`.svg`/`.json` assets return `Cache-Control: no-cache` + strong `ETag` + `304` + `gzip`, enabling browser conditional caching and bfcache without stale asset traps.
- **Shared SSE Broadcaster:** `/api/events` uses a single shared DB version watcher thread regardless of how many browser tabs are open, plus immediate wakeup on in-process writes.
- **Graceful Shutdown:** `server.py` traps `SIGTERM` and `SIGINT`, stops background threads, and runs `PRAGMA wal_checkpoint(PASSIVE)` before exiting.
- **Probes:**
  - Liveness: `GET /api/health` (returns `200` with `version`, `pid`, `uptimeSec`, `stats`, and `cache` telemetry).
  - Readiness: `GET /api/ready` (returns `200` when `meta/*.json` and SQLite `PRAGMA integrity_check` pass; `503` if degraded).

---

## 3. Process Lifecycle & Deployment Templates

### 3.1 Built-in Process Controller (`scripts/aibo_ctl.sh`)
```bash
./scripts/aibo_ctl.sh start --daemon        # Start in background, rotate log, wait for /api/ready
./scripts/aibo_ctl.sh status                # Check PID and /api/ready
./scripts/aibo_ctl.sh health                # Run full 10-point doctor audit + HTTP check
./scripts/aibo_ctl.sh logs 100              # Tail last 100 lines of data/aibo.log
./scripts/aibo_ctl.sh restart               # Graceful SIGTERM stop + daemon start
./scripts/aibo_ctl.sh stop                  # Graceful SIGTERM stop (with 8s timeout)
./scripts/aibo_ctl.sh recover-and-restart   # Stop -> aibo_ops recover -> restart -> verify /api/ready
```

### 3.2 Linux `systemd` Service Unit (Example)
```ini
[Unit]
Description=Aibo Entrepreneur Decision OS
After=network.target

[Service]
Type=simple
WorkingDirectory=/opt/aibo
Environment="AIBO_HOST=127.0.0.1"
Environment="AIBO_PORT=8790"
Environment="AIBO_MCP_TOKEN=change-me-strong-token"
ExecStart=/usr/bin/python3 /opt/aibo/server.py
Restart=on-failure
RestartSec=3
TimeoutStopSec=15

[Install]
WantedBy=multi-user.target
```

### 3.3 macOS `launchd` User Agent (Example)
Save to `~/Library/LaunchAgents/com.aibo.server.plist` (replace `<AIBO_DIR>` with your clone path):
```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>com.aibo.server</string>
  <key>WorkingDirectory</key><string><AIBO_DIR></string>
  <key>ProgramArguments</key>
  <array>
    <string>/usr/bin/env</string>
    <string>python3</string>
    <string><AIBO_DIR>/server.py</string>
  </array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>StandardOutPath</key><string><AIBO_DIR>/data/aibo.log</string>
  <key>StandardErrorPath</key><string><AIBO_DIR>/data/aibo.log</string>
</dict>
</plist>
```

### 3.4 Reverse Proxy with TLS & Authentication (Caddy Example)
Never bind port `8790` directly to `0.0.0.0` on an untrusted network. Put Caddy or Nginx in front:
```caddyfile
aibo.example.com {
    basic_auth {
        founder $2a$14$REPLACE_WITH_CADDY_HASH_PASSWORD
    }
    reverse_proxy 127.0.0.1:8790 {
        flush_interval -1
    }
}
```
(`flush_interval -1` keeps SSE `/api/events` streaming without buffering.)

### 3.5 Ultra-Compact Container Image (`Dockerfile` — Docker & Podman)
Aibo ships with a zero-dependency `python:3.13-alpine` OCI image (2.82 MB / 84-file build context via allowlist `.dockerignore`, stripped of unused stdlib/pip/C-header bloat) that stores all mutable state on `/data` (`AIBO_DATA_DIR=/data`, `AIBO_BRIDGE_DIR=/data/research_bridge`). By default it runs open and zero-friction for personal host usage; cloud-grade auth & security hardening will be layered behind a feature flag later.

**Docker:**
```bash
# Recommended (persists SQLite DB in named volume aibo_data)
docker compose up -d --build

# Or build & run directly
docker build -t aibo:1.1.0 .
docker run -d --name aibo -p 127.0.0.1:8790:8790 -v aibo_data:/data aibo:1.1.0
```

**Podman (macOS & Linux rootless):**
```bash
# macOS one-time VM setup
podman machine init --cpus 2 --memory 2048 --disk-size 20
podman machine start

# Build (--format docker preserves the HEALTHCHECK metadata)
podman build --format docker -t aibo:1.1.0 .

# Run with a named volume (recommended — /data 10001:10001 ownership works automatically)
podman run -d --name aibo -p 127.0.0.1:8790:8790 -v aibo_data:/data aibo:1.1.0

# Or run with a host bind mount in rootless Podman (maps host UID to 10001; :Z for SELinux)
podman run -d --name aibo -p 127.0.0.1:8790:8790 \
  --userns=keep-id:uid=10001,gid=10001 \
  -v ./aibo_data:/data:Z aibo:1.1.0

# Verify build, healthcheck, MCP, restart persistence & clean SIGTERM end-to-end
./scripts/container_smoke_test.sh

# Health & Live-Site Ops inside the running container (docker or podman)
podman healthcheck run aibo
podman exec aibo python3 scripts/aibo_ops.py doctor
podman exec aibo python3 scripts/aibo_ops.py db-maintain --keep 30
```

On Linux, you can also install the rootless Podman Quadlet unit at `deploy/aibo.container` into `~/.config/containers/systemd/` and run `systemctl --user daemon-reload && systemctl --user enable --now aibo.service`.

---

## 4. Live-Site Incident & State Recovery Playbooks (`scripts/aibo_ops.py`)

All recovery commands follow a **quarantine-first, non-destructive** contract: damaged files are moved to `data/quarantine/<timestamp>/` before any repair or restore, and every mutation is logged in `agent_runs`.

### 4.1 Diagnose Any Issue (Read-Only 10-Point Audit)
```bash
python3 scripts/aibo_ops.py doctor                  # Exit 0=healthy, 1=degraded, 2=critical
python3 scripts/aibo_ops.py doctor --json           # Machine-readable JSON output
python3 scripts/aibo_ops.py doctor --skip-http      # Offline DB/filesystem audit only
```

### 4.2 Automated Recovery from Invalid State
Preview first with `--dry-run`, then execute:
```bash
python3 scripts/aibo_ops.py recover --dry-run
python3 scripts/aibo_ops.py recover
```
What `recover` repairs automatically:
- **Corrupted/truncated `data/aibo.db`:** Quarantines damaged DB + `-wal`/`-shm` and restores from the newest integrity-verified backup in `data/backups/` (or rebuilds from `data/aibo_snapshot.json` if no valid `.db` backup exists).
- **Schema/index drift:** Runs `db.init_db()` to restore missing tables, additive columns, and indexes.
- **Orphaned join/resource rows & status divergence:** Cleans broken FK join rows, prunes unreferenced `resources`, and aligns `review_status='dismissed'` on killed opportunities without deleting user data.
- **Stuck research jobs & workers:** Reclaims expired job leases, resets stale `worker_heartbeats` stuck in `running`, and removes unlocked stale `data/.research_worker.lock`.
- **Outbox/JSON drift:** Quarantines orphaned `.md` files in `research_bridge/outbox/`, regenerates missing queued prompts + `QUEUE_INDEX.md`, and repairs corrupt `research/research_cursor.json` or `data/hygiene_report.json`.

### 4.3 One-Command Incident Recovery + Restart
```bash
./scripts/aibo_ctl.sh recover-and-restart
```

### 4.4 Point-in-Time Rollback / Restore
```bash
python3 scripts/aibo_ops.py restore --list
python3 scripts/aibo_ops.py restore --from latest-backup --dry-run
python3 scripts/aibo_ops.py restore --from latest-backup
python3 scripts/aibo_ops.py restore --from snapshot
python3 scripts/aibo_ops.py restore --from data/backups/aibo_YYYYMMDD_HHMMSS.db
```

### 4.5 Research Queue & Failed Inbox Triage
```bash
python3 scripts/aibo_ops.py queue-repair --reclaim-leases
python3 scripts/aibo_ops.py queue-repair --force-all-running
python3 scripts/aibo_ops.py queue-repair --requeue-dead-letters
python3 scripts/aibo_ops.py queue-repair --retry-failed-inbox
python3 scripts/aibo_ops.py queue-repair --sync-outbox
```

### 4.6 Periodic DB Maintenance (WAL Compaction & Backup Hygiene)
```bash
python3 scripts/aibo_ops.py db-maintain --keep 30
python3 scripts/aibo_ops.py db-maintain --vacuum --keep 30
```

### 4.7 Export Incident Diagnostic Bundle
```bash
python3 scripts/aibo_ops.py bundle --json
# Writes sanitized report to data/ops_bundles/aibo_diag_<timestamp>.json
```

---

## 5. Pre-Release Verification Checklist

```bash
python3 scripts/check_meta_coherence.py
node tests/test_engine_parity.mjs
python3 -W default -m unittest discover -s tests -v
node tests/test_ui_contracts.mjs
python3 scripts/aibo_mcp.py --self-test
python3 scripts/research_worker.py --self-test
python3 scripts/aibo_ops.py doctor --skip-http
./scripts/verify_and_backup.sh
```
