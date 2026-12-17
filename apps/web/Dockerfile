# Sahu AI web (Next.js standalone). Build context = repo root:
#   docker build -f apps/web/Dockerfile .
# Multi-arch friendly (amd64 PC + arm64 Oracle Free VM).

ARG NODE_IMAGE=node:24-alpine
ARG PNPM_VERSION=12.10.1

# ── deps: install workspace dependencies (cached unless lockfile/manifests change)
FROM ${NODE_IMAGE} AS deps
ARG PNPM_VERSION
RUN npm install -g pnpm@${PNPM_VERSION}
WORKDIR /repo
COPY pnpm-workspace.yaml package.json pnpm-lock.yaml ./
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/
RUN pnpm install --frozen-lockfile

# ── build
FROM deps AS build
ENV NEXT_TELEMETRY_DISABLED=1 \
    NEXT_STANDALONE=1
COPY tsconfig.base.json ./
COPY packages/shared packages/shared
COPY apps/web apps/web
RUN pnpm --filter @sahu/web build

# ── run: only the standalone server + static assets, non-root
FROM ${NODE_IMAGE} AS run
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    # Docker sets HOSTNAME to the container id; Next's standalone server binds to it.
    HOSTNAME=0.0.0.0

COPY --from=build --chown=node:node /repo/apps/web/.next/standalone ./
COPY --from=build --chown=node:node /repo/apps/web/.next/static ./apps/web/.next/static
COPY --from=build --chown=node:node /repo/apps/web/public ./apps/web/public
# SQL migrations, applied on startup by instrumentation.ts (read from disk, so not traced into standalone).
COPY --from=build --chown=node:node /repo/apps/web/drizzle ./apps/web/drizzle
# Eval questions for Admin → Evals (read from disk too).
COPY --chown=node:node evals/cases ./evals/cases
COPY --chown=node:node training/data/eval_set.jsonl ./training/data/eval_set.jsonl

# Phase 4: uploaded documents live on a volume here (owned by node, never served as static files).
RUN mkdir -p /data/uploads && chown node:node /data/uploads && chmod 700 /data/uploads

USER node
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -qO- "http://127.0.0.1:3000/api/health?live=1" >/dev/null || exit 1
CMD ["node", "apps/web/server.js"]
