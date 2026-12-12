#!/usr/bin/env bash
# Pull an extra model into our own Ollama container.
#   bash infra/scripts/pull-model.sh qwen3:8b
set -euo pipefail

MODEL="${1:?Usage: pull-model.sh <model:tag>   e.g. qwen3:1.7b}"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"

docker compose --env-file "${ROOT}/.env" -f "${ROOT}/infra/docker-compose.yml" \
  exec ollama ollama pull "$MODEL"

echo "✅ ${MODEL} ready. Default banane ke liye .env mein OLLAMA_CHAT_MODEL=${MODEL} set karo aur 'pnpm stack:up' chalao."
