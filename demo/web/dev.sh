#!/usr/bin/env bash
# Starts the full local demo stack: Argus service + protected demo site.
# Usage: ./dev.sh   (Ctrl-C stops both)
set -euo pipefail
cd "$(dirname "$0")/../.."

ARGUS_PORT="${ARGUS_PORT:-8788}"
DEMO_PORT="${DEMO_PORT:-5174}"

export ARGUS_MASTER_KEY="${ARGUS_MASTER_KEY:-ASNFZ4mrze8BI0VniavN7w5cUYr6LwN9gUhykbpT1zo}"
export ARGUS_SITEKEY="${ARGUS_SITEKEY:-ark_live_demo}"
export ARGUS_SITE_SECRET="${ARGUS_SITE_SECRET:-ars_live_demo_2f8a1c9e4b7d6a05e3c1f09b7a2d4e6c}"
export ARGUS_KID="${ARGUS_KID:-k_2026_01}"
export ARGUS_ALLOWED_ORIGINS="http://localhost:${DEMO_PORT},http://127.0.0.1:${DEMO_PORT}"
export ARGUS_PUBLIC_URL="http://localhost:${ARGUS_PORT}"
export PORT="${ARGUS_PORT}"
export ARGUS_POW_BITS="${ARGUS_POW_BITS:-14}"
export ARGUS_WIDGET_DIR="$(pwd)/sdks/web/dist"
export ARGUS_TEST_MODE="${ARGUS_TEST_MODE:-1}"

echo "Building packages..."
pnpm --filter @argus-lib/captcha-core build >/dev/null
pnpm --filter @argus-lib/captcha-web build >/dev/null
pnpm --filter @argus-lib/captcha-server build >/dev/null

echo "Starting Argus service on :${ARGUS_PORT} ..."
node server/dist/main.js &
ARGUS_PID=$!

echo "Starting demo site on :${DEMO_PORT} ..."
(
  cd demo/web
  ARGUS_SITE_SECRET="$ARGUS_SITE_SECRET" \
  ARGUS_PUBLIC_URL="$ARGUS_PUBLIC_URL" \
  DEMO_PORT="$DEMO_PORT" \
  node server.js
) &
DEMO_PID=$!

trap 'kill $ARGUS_PID $DEMO_PID 2>/dev/null' INT TERM EXIT
echo "Ready: open http://localhost:${DEMO_PORT}"
echo "  Argus service: ${ARGUS_PUBLIC_URL}"
wait
