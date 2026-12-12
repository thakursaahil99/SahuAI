#!/usr/bin/env bash
# Sahu AI — whisper.cpp speech-to-text server (Phase 7).
# Downloads the chosen ggml model once into the /models volume (checksum-verified), then
# serves POST /inference on :8080. Only the web app talks to it (internal Docker network).
set -euo pipefail

MODEL="${WHISPER_MODEL:-small}"
THREADS="${WHISPER_THREADS:-4}"

# SHA-256 of the official ggml models (huggingface.co/ggerganov/whisper.cpp).
case "$MODEL" in
  base)                 SHA=60ed5bc3dd14eea856493d334349b405782ddcaf0028d4b5df4088345fba2efe ;;
  small)                SHA=1be3a9b2063867b937e64e2ec7483364a79917e157fa98c5d94b5c1fffea987b ;;
  medium)               SHA=6c14d5adee5f86394037b4e4e8b59f1673b6cee10e3cf0b11bbdbee79c156208 ;;
  large-v3-turbo-q5_0)  SHA=394221709cd5ad1f40c46e6031ca61bce88931e6e088c188294c6d5a55ffa7e2 ;;
  *) echo "[whisper] unknown WHISPER_MODEL '$MODEL' (use base, small, medium or large-v3-turbo-q5_0)" >&2; exit 1 ;;
esac

FILE="/models/ggml-$MODEL.bin"
if [ ! -f "$FILE" ] || ! echo "$SHA  $FILE" | sha256sum -c --status -; then
  echo "[whisper] downloading ggml-$MODEL.bin (one time)…"
  curl -fL --retry 3 -o "$FILE.part" "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-$MODEL.bin"
  echo "$SHA  $FILE.part" | sha256sum -c - || { echo "[whisper] checksum mismatch — refusing to use the model" >&2; rm -f "$FILE.part"; exit 1; }
  mv "$FILE.part" "$FILE"
fi

echo "[whisper] serving ggml-$MODEL.bin with $THREADS threads"
# -l auto: detect the spoken language (the app asks again in Hindi if it hears Urdu).
exec whisper-server --host 0.0.0.0 --port 8080 -m "$FILE" -l auto -t "$THREADS"
