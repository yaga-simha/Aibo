#!/usr/bin/env bash
# End-to-end container build & live smoke test for Aibo (auto-detects podman or docker).
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

ENGINE="${CONTAINER_ENGINE:-}"
if [[ -z "$ENGINE" ]]; then
  if command -v podman >/dev/null 2>&1; then
    ENGINE="podman"
  elif command -v docker >/dev/null 2>&1; then
    ENGINE="docker"
  else
    echo "ERROR: Neither podman nor docker was found on PATH." >&2
    exit 1
  fi
fi

IMAGE_TAG="${AIBO_IMAGE_TAG:-aibo:1.1.0}"
CONTAINER_NAME="aibo-smoke-$$"
VOLUME_NAME="aibo_smoke_data_$$"
HOST_PORT="${AIBO_SMOKE_PORT:-18790}"

cleanup() {
  "$ENGINE" rm -f "$CONTAINER_NAME" >/dev/null 2>&1 || true
  "$ENGINE" volume rm -f "$VOLUME_NAME" >/dev/null 2>&1 || true
}
trap cleanup EXIT

echo "== Building $IMAGE_TAG with $ENGINE =="
if [[ "$ENGINE" == "podman" ]]; then
  "$ENGINE" build --format docker -t "$IMAGE_TAG" .
else
  "$ENGINE" build -t "$IMAGE_TAG" .
fi

echo "== Image Size =="
"$ENGINE" images "$IMAGE_TAG"
GZ_BYTES=$("$ENGINE" save "$IMAGE_TAG" | gzip -9 | wc -c | tr -d ' ')
echo "Compressed .tar.gz size: $GZ_BYTES bytes ($((GZ_BYTES / 1024 / 1024)) MB)"

echo "== Starting ephemeral smoke container on 127.0.0.1:$HOST_PORT =="
"$ENGINE" run -d --name "$CONTAINER_NAME" \
  -p "127.0.0.1:${HOST_PORT}:8790" \
  -v "${VOLUME_NAME}:/data" \
  "$IMAGE_TAG" >/dev/null

BASE_URL="http://127.0.0.1:${HOST_PORT}"
for _ in $(seq 1 40); do
  if curl -fsS "${BASE_URL}/api/ready" >/dev/null 2>&1; then
    break
  fi
  sleep 0.25
done

assert_contains() {
  local label="$1"
  local haystack="$2"
  local needle="$3"
  if ! grep -qF -- "$needle" <<< "$haystack"; then
    echo "ERROR: ${label} did not contain expected substring: ${needle}" >&2
    exit 1
  fi
}

echo "== Checking HTTP, Static Assets, Wiki Docs, Seeding & MCP =="
assert_contains "/api/ready" "$(curl -fsS "${BASE_URL}/api/ready")" '"ready":true'
assert_contains "/api/health" "$(curl -fsS "${BASE_URL}/api/health")" '"version":"1.1.0"'
assert_contains "/" "$(curl -fsS "${BASE_URL}/")" "Aibo"
assert_contains "/styles/tokens.css" "$(curl -fsS "${BASE_URL}/styles/tokens.css")" "--text-2xs"
assert_contains "/app.js (gzip)" "$(curl -fsS -H "Accept-Encoding: gzip" "${BASE_URL}/app.js" | gunzip)" "VentureEngine"
assert_contains "/meta/capabilities.json" "$(curl -fsS "${BASE_URL}/meta/capabilities.json")" '"version"'
assert_contains "/assets/aibo_logo.svg" "$(curl -fsS "${BASE_URL}/assets/aibo_logo.svg")" "<svg"
assert_contains "/api/docs" "$(curl -fsS "${BASE_URL}/api/docs")" '"exists":true'

curl -fsS -X POST "${BASE_URL}/api/decision/seed-sample" \
  -H "Content-Type: application/json" -d '{}' >/dev/null
assert_contains "/api/state (seeded)" "$(curl -fsS "${BASE_URL}/api/state")" "opp-soc2-drift"

MCP_RESP="$(curl -fsS -X POST "${BASE_URL}/mcp" \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"server/discover"}')"
assert_contains "/mcp server/discover" "$MCP_RESP" '"2026-07-28"'

echo "== Checking Healthcheck & In-Container LSO Doctor =="
if [[ "$ENGINE" == "podman" ]]; then
  "$ENGINE" healthcheck run "$CONTAINER_NAME"
fi
DOCTOR_OUT="$("$ENGINE" exec "$CONTAINER_NAME" python3 scripts/aibo_ops.py doctor --json)"
assert_contains "aibo_ops doctor" "$DOCTOR_OUT" '"status": "healthy"'

echo "== Verifying Volume Persistence Across Restart & Clean SIGTERM =="
"$ENGINE" restart "$CONTAINER_NAME" >/dev/null
for _ in $(seq 1 40); do
  if curl -fsS "${BASE_URL}/api/ready" >/dev/null 2>&1; then
    break
  fi
  sleep 0.25
done
assert_contains "/api/state (post-restart)" "$(curl -fsS "${BASE_URL}/api/state")" "opp-soc2-drift"

"$ENGINE" stop "$CONTAINER_NAME" >/dev/null
EXIT_CODE=$("$ENGINE" inspect "$CONTAINER_NAME" --format '{{.State.ExitCode}}')
if [[ "$EXIT_CODE" != "0" ]]; then
  echo "ERROR: Expected clean SIGTERM exit 0, got $EXIT_CODE" >&2
  "$ENGINE" logs "$CONTAINER_NAME" >&2 || true
  exit 1
fi

echo "ALL CONTAINER SMOKE CHECKS PASSED ($ENGINE · $IMAGE_TAG · clean exit 0)"
