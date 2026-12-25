#!/bin/sh
# Runs in the `backup` container (same image, data volume mounted read-only).
# Every day at BACKUP_HOUR (UTC): full base backup, then keep only the last
# WALG_RETAIN_FULL full backups (and the WAL needed by them).
set -eu
if [ -z "${WALG_S3_PREFIX:-}${WALG_FILE_PREFIX:-}" ]; then echo "set WALG_S3_PREFIX (s3://bucket/path) to enable backups" >&2; exit 1; fi
BACKUP_HOUR="${BACKUP_HOUR:-23}"   # 23:00 UTC = 02:30 Tehran
RETAIN="${WALG_RETAIN_FULL:-7}"

# Each step only runs when the one before worked. (`set -e` does not help here: the shell
# ignores it inside a function called as `backup || …`.) Old backups are only deleted after
# a new one was stored.
backup() {
  echo "$(date -u +%FT%TZ) backup-push start"
  wal-g backup-push "${PGDATA:-/var/lib/postgresql/data}" &&
    wal-g delete retain FULL "$RETAIN" --confirm &&
    wal-g backup-list &&
    echo "$(date -u +%FT%TZ) backup-push done" &&
    heartbeat
}

# Uptime Kuma "push" monitor: called only after a good backup, so it alerts both when a
# backup fails and when this container is not running at all.
heartbeat() {
  [ -z "${BACKUP_HEARTBEAT_URL:-}" ] && return 0
  curl -fsS -m 20 -o /dev/null "$BACKUP_HEARTBEAT_URL" || echo "$(date -u +%FT%TZ) heartbeat failed (the backup itself is fine)" >&2
}

# One backup right away when the backups are empty, so PITR works from day one.
if ! wal-g backup-list 2>/dev/null | grep -q base_; then backup; fi

while true; do
  now=$(date -u +%s)
  next=$(date -u -d "today ${BACKUP_HOUR}:00" +%s)
  [ "$next" -le "$now" ] && next=$(date -u -d "tomorrow ${BACKUP_HOUR}:00" +%s)
  sleep $((next - now))
  backup || echo "$(date -u +%FT%TZ) BACKUP FAILED" >&2
done
