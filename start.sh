#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
HOST="${AIBO_HOST:-127.0.0.1}"
PORT="${AIBO_PORT:-${VOS_PORT:-8790}}"
exec python3 server.py --host "$HOST" --port "$PORT"
