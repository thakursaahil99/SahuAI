#!/bin/sh
# Downloads one Piper voice (<name>.onnx + <name>.onnx.json) from rhasspy/piper-voices.
#   sh download-voice.sh en_US-ljspeech-medium /voices
# CHECK THE VOICE'S LICENSE FIRST (its MODEL_CARD): many Piper voices are non-commercial.
# See LICENSES.md → "Voices". Voices we checked have pinned checksums below.
set -eu
NAME="$1"
DEST="${2:-./voices}"
LANG_CODE=$(echo "$NAME" | cut -d- -f1)        # en_US
SPEAKER=$(echo "$NAME" | cut -d- -f2)          # ljspeech
QUALITY=$(echo "$NAME" | cut -d- -f3)          # medium
FAMILY=$(echo "$LANG_CODE" | cut -d_ -f1)      # en
[ -n "$SPEAKER" ] && [ -n "$QUALITY" ] || { echo "voice name must look like en_US-ljspeech-medium" >&2; exit 1; }
BASE="https://huggingface.co/rhasspy/piper-voices/resolve/main/$FAMILY/$LANG_CODE/$SPEAKER/$QUALITY/$NAME"

case "$NAME" in
  en_US-ljspeech-medium)  # LJ Speech: public domain
    SHA_ONNX=6f52a751e2349abe7a76735eb09dc1875298c77ea2342ffd2fef79ff81b87f22
    SHA_JSON=141d612cc0a95ed7efc1ca936b845c2364967f2e9217c5dbfcf69fc4d6c65860 ;;
  *) SHA_ONNX=""; SHA_JSON=""; echo "[piper] note: no pinned checksum for $NAME — check its license and source yourself" >&2 ;;
esac

mkdir -p "$DEST"
for ext in onnx onnx.json; do
  curl -fsSL --retry 3 -o "$DEST/$NAME.$ext.part" "$BASE.$ext"
done
if [ -n "$SHA_ONNX" ]; then
  echo "$SHA_ONNX  $DEST/$NAME.onnx.part" | sha256sum -c -
  echo "$SHA_JSON  $DEST/$NAME.onnx.json.part" | sha256sum -c -
fi
mv "$DEST/$NAME.onnx.part" "$DEST/$NAME.onnx"
mv "$DEST/$NAME.onnx.json.part" "$DEST/$NAME.onnx.json"
echo "[piper] voice ready: $NAME"
