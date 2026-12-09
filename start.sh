#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
PORT="${VOS_PORT:-8790}"
python3 server.py --port "$PORT"
