#!/bin/sh
# One-shot model bootstrap, run by the `ollama-pull` compose service.
# Talks to the `ollama` service through OLLAMA_HOST.
set -eu

CHAT="${OLLAMA_CHAT_MODEL:-qwen3:4b}"
EMBED="${OLLAMA_EMBED_MODEL:-nomic-embed-text}"

echo "[ollama-init] waiting for ollama at ${OLLAMA_HOST} ..."
tries=0
until ollama list >/dev/null 2>&1; do
  tries=$((tries + 1))
  if [ "$tries" -gt 60 ]; then
    echo "[ollama-init] ollama did not come up after 2 minutes" >&2
    exit 1
  fi
  sleep 2
done

for model in "$CHAT" "$EMBED"; do
  case "$model" in
    sahu-*|sahu:*)
      # Our own fine-tuned model (Phase 5) is not on the Ollama registry: it is
      # imported from a GGUF with training/scripts/import-to-ollama.mjs.
      if ollama show "$model" >/dev/null 2>&1; then
        echo "[ollama-init] ${model} already imported ✅"
      else
        echo "[ollama-init] ${model} nahi mila — ye pull nahi hota. GGUF import karo (training/README.md)." >&2
        echo "[ollama-init] tab tak OLLAMA_CHAT_MODEL=qwen3:4b rakho." >&2
        exit 1
      fi
      ;;
    *)
      echo "[ollama-init] pulling ${model} (pehli baar time lagega) ..."
      ollama pull "$model"
      ;;
  esac
done

# Load the chat model into RAM now (server has OLLAMA_KEEP_ALIVE=-1), so the
# first real user message is not slow. Output is thrown away.
echo "[ollama-init] warming up ${CHAT} ..."
if ollama run "$CHAT" "Reply with just OK. /no_think" >/dev/null 2>&1; then
  echo "[ollama-init] ${CHAT} loaded"
else
  echo "[ollama-init] warm-up failed (non-fatal) — model will load on first request"
fi

echo "[ollama-init] done ✅"
ollama list
