#!/usr/bin/env bash
# Sahu AI database backup (build prompt §10: nightly pg_dump with 7-day rotation).
#
#   bash infra/scripts/backup.sh            # backup now into ./backups (repo root)
#   BACKUP_DIR=/mnt/disk/sahu bash infra/scripts/backup.sh
#   KEEP_DAYS=14 bash infra/scripts/backup.sh
#
# Works two ways:
#   1) Docker stack running → pg_dump inside the `postgres` container (no client needed on the host)
#   2) Otherwise            → local `pg_dump` with DATABASE_URL from .env (native Postgres)
#
# Output: backups/sahu-YYYYmmdd-HHMMSS.dump (pg_dump custom format, compressed).
# Restore: see "Restore" at the bottom of this file.
#
# Nightly on Linux (crontab -e):
#   15 3 * * * cd /path/to/sahu-ai && bash infra/scripts/backup.sh >> backups/backup.log 2>&1
# Windows: Task Scheduler → "bash.exe" with arguments: -c "cd '/e/path/to/sahu-ai' && bash infra/scripts/backup.sh"
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
BACKUP_DIR="${BACKUP_DIR:-${ROOT}/backups}"
KEEP_DAYS="${KEEP_DAYS:-7}"
STAMP="$(date +%Y%m%d-%H%M%S)"
OUT="${BACKUP_DIR}/sahu-${STAMP}.dump"
COMPOSE=(docker compose --env-file "${ROOT}/.env" -f "${ROOT}/infra/docker-compose.yml")

mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR" 2>/dev/null || true # dumps contain every user's chats
umask 077

# Reads one KEY=value from .env without executing the file.
env_value() { grep -E "^$1=" "${ROOT}/.env" 2>/dev/null | tail -n1 | cut -d= -f2- || true; }

# Is the Docker stack's postgres running? Bounded by a timeout: a stuck Docker
# daemon must not hang a nightly job forever (we then fall back to local pg_dump).
docker_postgres_running() {
  command -v docker >/dev/null 2>&1 || return 1
  local t=()
  command -v timeout >/dev/null 2>&1 && t=(timeout 20)
  "${t[@]}" docker info >/dev/null 2>&1 || return 1
  "${t[@]}" "${COMPOSE[@]}" ps --status running --services 2>/dev/null | grep -qx postgres
}

if docker_postgres_running; then
  user="$(env_value POSTGRES_USER)"; db="$(env_value POSTGRES_DB)"
  echo "[backup] dumping via the Docker postgres container → ${OUT}"
  "${COMPOSE[@]}" exec -T postgres pg_dump -U "${user:-sahu}" -d "${db:-sahu}" -Fc >"$OUT"
else
  url="${DATABASE_URL:-$(env_value DATABASE_URL)}"
  if [[ "$url" == pglite:* ]]; then
    # Embedded database (no Postgres server). Copying the folder while the app runs can give a broken copy.
    dir="${url#pglite:}"; [[ "$dir" = /* || "$dir" =~ ^[A-Za-z]: ]] || dir="${ROOT}/apps/web/${dir#./}"
    if [[ -f "${dir}.lock" ]]; then
      echo "[backup] The app is running with the embedded database (${url})." >&2
      echo "[backup] Download a consistent backup while it runs: /admin → Overview → 'Download a database backup'," >&2
      echo "[backup] or stop the app and run this script again to archive the folder." >&2
      exit 1
    fi
    OUT="${BACKUP_DIR}/sahu-${STAMP}.pglite.tar.gz"
    echo "[backup] archiving the embedded database folder → ${OUT}"
    tar -czf "$OUT" -C "$(dirname "$dir")" "$(basename "$dir")"
    echo "[backup] ✅ $(du -h "$OUT" | cut -f1) written"
    deleted=$(find "$BACKUP_DIR" -maxdepth 1 -name 'sahu-*.pglite.tar.gz' -type f -mtime "+${KEEP_DAYS}" -print -delete | wc -l)
    echo "[backup] rotation: removed ${deleted} backup(s) older than ${KEEP_DAYS} days"
    exit 0
  fi
  if [[ -z "$url" ]]; then
    echo "[backup] ❌ No running Docker postgres and no DATABASE_URL — nothing to back up." >&2
    exit 1
  fi
  if ! command -v pg_dump >/dev/null 2>&1; then
    echo "[backup] ❌ pg_dump not found. Install the PostgreSQL client tools (same major version as the server)." >&2
    exit 1
  fi
  echo "[backup] dumping via local pg_dump → ${OUT}"
  pg_dump --dbname="$url" -Fc >"$OUT"
fi

# A real dump is never tiny; an empty file means pg_dump failed quietly.
size=$(wc -c <"$OUT")
if [[ "$size" -lt 1024 ]]; then
  echo "[backup] ❌ dump is only ${size} bytes — something went wrong; keeping old backups." >&2
  rm -f "$OUT"
  exit 1
fi
echo "[backup] ✅ $(du -h "$OUT" | cut -f1) written"

# Rotation: delete dumps older than KEEP_DAYS days (only our own files).
deleted=$(find "$BACKUP_DIR" -maxdepth 1 -name 'sahu-*.dump' -type f -mtime "+${KEEP_DAYS}" -print -delete | wc -l)
echo "[backup] rotation: removed ${deleted} backup(s) older than ${KEEP_DAYS} days"

# ── Restore ──────────────────────────────────────────────────────────────────
# Docker:  docker compose --env-file .env -f infra/docker-compose.yml exec -T postgres \
#            pg_restore -U sahu -d sahu --clean --if-exists < backups/sahu-YYYYmmdd-HHMMSS.dump
# Native:  pg_restore --dbname="$DATABASE_URL" --clean --if-exists backups/sahu-YYYYmmdd-HHMMSS.dump
# Stop the web app first so nobody writes during the restore.
