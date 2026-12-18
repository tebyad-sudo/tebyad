#!/bin/sh
# archive_command for Postgres: push one WAL segment with WAL-G.
# Without WALG_S3_PREFIX (local dev) it reports success and keeps nothing,
# so WAL files never pile up on disk.
set -eu
[ -z "${WALG_S3_PREFIX:-}${WALG_FILE_PREFIX:-}" ] && exit 0
exec wal-g wal-push "$1"
