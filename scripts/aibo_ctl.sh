#!/usr/bin/env bash
# Aibo — Live Site Process Control & Watchdog Script (macOS & Linux)
# Usage:
#   ./scripts/aibo_ctl.sh start [--daemon]
#   ./scripts/aibo_ctl.sh stop
#   ./scripts/aibo_ctl.sh restart
#   ./scripts/aibo_ctl.sh status
#   ./scripts/aibo_ctl.sh health
#   ./scripts/aibo_ctl.sh logs [lines]
#   ./scripts/aibo_ctl.sh recover-and-restart

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

HOST="${AIBO_HOST:-127.0.0.1}"
PORT="${AIBO_PORT:-${VOS_PORT:-8790}}"
PID_FILE="$ROOT_DIR/data/aibo.pid"
LOG_FILE="$ROOT_DIR/data/aibo.log"
MAX_LOG_BYTES=$((10 * 1024 * 1024))

mkdir -p "$ROOT_DIR/data"

is_pid_running() {
  local pid="$1"
  [[ -n "$pid" ]] && kill -0 "$pid" 2>/dev/null
}

read_pid() {
  if [[ -f "$PID_FILE" ]]; then
    tr -d '[:space:]' < "$PID_FILE"
  fi
}

rotate_log_if_needed() {
  if [[ -f "$LOG_FILE" ]]; then
    local sz
    sz="$(wc -c < "$LOG_FILE" | tr -d '[:space:]')"
    if [[ "$sz" -gt "$MAX_LOG_BYTES" ]]; then
      mv "$LOG_FILE" "${LOG_FILE}.1"
    fi
  fi
}

wait_for_ready() {
  local attempts=25
  local i
  for ((i = 1; i <= attempts; i++)); do
    if curl -fsS --max-time 2 "http://${HOST}:${PORT}/api/ready" >/dev/null 2>&1; then
      return 0
    fi
    sleep 0.4
  done
  return 1
}

cmd_start() {
  local daemon_mode="0"
  if [[ "${1:-}" == "--daemon" ]]; then
    daemon_mode="1"
  fi

  local existing_pid
  existing_pid="$(read_pid || true)"
  if [[ -n "$existing_pid" ]] && is_pid_running "$existing_pid"; then
    echo "Aibo is already running (PID $existing_pid) on http://${HOST}:${PORT}/"
    return 0
  fi
  rm -f "$PID_FILE"

  if [[ "$daemon_mode" == "1" ]]; then
    rotate_log_if_needed
    nohup python3 "$ROOT_DIR/server.py" --host "$HOST" --port "$PORT" >> "$LOG_FILE" 2>&1 &
    local new_pid=$!
    echo "$new_pid" > "$PID_FILE"
    if wait_for_ready; then
      echo "Aibo started in background (PID $new_pid) at http://${HOST}:${PORT}/"
      return 0
    else
      echo "ERROR: Aibo (PID $new_pid) did not become ready on http://${HOST}:${PORT}/api/ready" >&2
      tail -n 30 "$LOG_FILE" >&2 || true
      return 1
    fi
  else
    exec python3 "$ROOT_DIR/server.py" --host "$HOST" --port "$PORT"
  fi
}

cmd_stop() {
  local pid
  pid="$(read_pid || true)"
  if [[ -z "$pid" ]] || ! is_pid_running "$pid"; then
    rm -f "$PID_FILE"
    echo "Aibo is not running."
    return 0
  fi

  echo "Stopping Aibo (PID $pid) with SIGTERM..."
  kill -TERM "$pid" 2>/dev/null || true
  local i
  for ((i = 1; i <= 20; i++)); do
    if ! is_pid_running "$pid"; then
      rm -f "$PID_FILE"
      echo "Aibo stopped cleanly."
      return 0
    fi
    sleep 0.4
  done

  echo "Aibo did not exit after 8s; sending SIGKILL to PID $pid..." >&2
  kill -KILL "$pid" 2>/dev/null || true
  rm -f "$PID_FILE"
  echo "Aibo force-stopped."
}

cmd_status() {
  local pid
  pid="$(read_pid || true)"
  if [[ -n "$pid" ]] && is_pid_running "$pid"; then
    echo "Process: RUNNING (PID $pid)"
  else
    echo "Process: STOPPED"
  fi
  if curl -fsS --max-time 2 "http://${HOST}:${PORT}/api/ready" >/dev/null 2>&1; then
    echo "Readiness: READY (http://${HOST}:${PORT}/api/ready)"
  else
    echo "Readiness: NOT READY (http://${HOST}:${PORT}/api/ready)"
    return 1
  fi
}

cmd_health() {
  python3 "$ROOT_DIR/scripts/aibo_ops.py" doctor --host "$HOST" --port "$PORT"
}

cmd_logs() {
  local lines="${1:-80}"
  if [[ ! -f "$LOG_FILE" ]]; then
    echo "No log file at $LOG_FILE yet."
    return 0
  fi
  tail -n "$lines" "$LOG_FILE"
}

cmd_recover_and_restart() {
  echo "== Aibo Live-Site Recovery & Restart =="
  cmd_stop || true
  python3 "$ROOT_DIR/scripts/aibo_ops.py" recover
  cmd_start --daemon
  python3 "$ROOT_DIR/scripts/aibo_ops.py" doctor --host "$HOST" --port "$PORT" --require-http
}

case "${1:-}" in
  start)
    shift
    cmd_start "${1:-}"
    ;;
  stop)
    cmd_stop
    ;;
  restart)
    cmd_stop
    cmd_start --daemon
    ;;
  status)
    cmd_status
    ;;
  health)
    cmd_health
    ;;
  logs)
    shift
    cmd_logs "${1:-80}"
    ;;
  recover-and-restart)
    cmd_recover_and_restart
    ;;
  *)
    echo "Usage: $0 {start [--daemon]|stop|restart|status|health|logs [lines]|recover-and-restart}" >&2
    exit 2
    ;;
esac
