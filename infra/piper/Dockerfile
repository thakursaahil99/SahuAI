# Sahu AI — Piper text-to-speech behind a tiny Node HTTP wrapper (server.mjs). Phase 7.
# Piper: rhasspy/piper 2023.11.14-2 (MIT, the last MIT release; it bundles espeak-ng, GPL-3.0,
# which runs unmodified as part of the piper process — see LICENSES.md "Copyleft notes").
FROM node:24-bookworm-slim

ARG TARGETARCH
ARG PIPER_VERSION=2023.11.14-2
ARG PIPER_SHA256_AMD64=a50cb45f355b7af1f6d758c1b360717877ba0a398cc8cbe6d2a7a3a26e225992
ARG PIPER_SHA256_ARM64=fea0fd2d87c54dbc7078d0f878289f404bd4d6eea6e7444a77835d1537ab88eb
# Space-separated voice names. Default: public-domain English only. A Hindi voice is NOT
# included because no permissively licensed Hindi Piper voice exists (LICENSES.md → Voices).
ARG PIPER_VOICES="en_US-ljspeech-medium"

RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates curl \
 && rm -rf /var/lib/apt/lists/*

RUN set -eu; \
    case "$TARGETARCH" in \
      amd64) ARCH=x86_64; SHA="$PIPER_SHA256_AMD64" ;; \
      arm64) ARCH=aarch64; SHA="$PIPER_SHA256_ARM64" ;; \
      *) echo "unsupported architecture: $TARGETARCH" >&2; exit 1 ;; \
    esac; \
    curl -fsSL -o /tmp/piper.tgz "https://github.com/rhasspy/piper/releases/download/${PIPER_VERSION}/piper_linux_${ARCH}.tar.gz"; \
    echo "$SHA  /tmp/piper.tgz" | sha256sum -c -; \
    tar -xzf /tmp/piper.tgz -C /opt; \
    rm /tmp/piper.tgz

WORKDIR /app
COPY server.mjs download-voice.sh ./
RUN for v in $PIPER_VOICES; do sh ./download-voice.sh "$v" /voices; done \
 && mkdir -p /tmp/piper && chown -R node:node /voices /tmp/piper

USER node
ENV PIPER_BIN=/opt/piper/piper VOICES_DIR=/voices TMP_DIR=/tmp/piper HOST=0.0.0.0 PORT=5002
EXPOSE 5002
HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:5002/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "/app/server.mjs"]
