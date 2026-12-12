#!/usr/bin/env bash
# Prints Sahu AI's /api/health report. Exit code 0 = ok/degraded, 1 = down/unreachable.
#   bash infra/scripts/healthcheck.sh                 # http://localhost:3000
#   bash infra/scripts/healthcheck.sh https://my.url  # any deployment
#   DEEP=1 bash infra/scripts/healthcheck.sh          # also runs a real SearXNG search
set -euo pipefail

BASE="${1:-http://localhost:3000}"
URL="${BASE%/}/api/health"
[[ "${DEEP:-}" == "1" ]] && URL="${URL}?deep=1"

body="$(curl -sS --max-time 20 "$URL")" || { echo "❌ ${URL} tak nahi pahunch paaye"; exit 1; }

if command -v jq >/dev/null 2>&1; then
  echo "$body" | jq -r '"Overall: \(.status)", (.checks[] | "  \(if .status=="ok" then "🟢" elif .status=="warn" then "🟡" elif .status=="skip" then "⚪" else "🔴" end) \(.name) (\(.latencyMs)ms) — \(.detail // "")")'
else
  echo "$body"
fi

echo "$body" | grep -q '"status":"down"' && exit 1 || exit 0
