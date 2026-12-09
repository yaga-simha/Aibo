#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
PORT="${VOS_PORT:-8790}"
(sleep 1 && open "http://127.0.0.1:${PORT}/") &
python3 server.py --port "$PORT"
