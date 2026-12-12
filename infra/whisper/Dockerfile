# Sahu AI — whisper.cpp server (MIT) with a checksum-verified model download. Phase 7.
# The upstream image already contains whisper-server; we only add our start script.
ARG WHISPER_IMAGE=ghcr.io/ggml-org/whisper.cpp:main
FROM ${WHISPER_IMAGE}
COPY start.sh /usr/local/bin/sahu-whisper-start.sh
RUN chmod 0755 /usr/local/bin/sahu-whisper-start.sh && mkdir -p /models
VOLUME ["/models"]
EXPOSE 8080
HEALTHCHECK --interval=15s --timeout=5s --start-period=15m --retries=5 \
  CMD curl -fsS http://127.0.0.1:8080/health >/dev/null || exit 1
ENTRYPOINT ["bash", "/usr/local/bin/sahu-whisper-start.sh"]
