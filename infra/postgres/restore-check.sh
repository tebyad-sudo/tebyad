#!/bin/sh
# Restore test (architecture row 21: monthly). Runs inside a throwaway container
# with an EMPTY data directory: fetches the latest base backup, replays WAL to the
# end of the archive, starts Postgres and runs sanity checks. Never touches the live DB.
#   docker compose --profile backup run --rm restore-check
set -eu
if [ -z "${WALG_S3_PREFIX:-}${WALG_FILE_PREFIX:-}" ]; then echo "set WALG_S3_PREFIX" >&2; exit 1; fi
PGDATA="${PGDATA:-/var/lib/postgresql/data}"
DB="${POSTGRES_DB:-tebyad}"
USER_NAME="${POSTGRES_USER:-tebyad}"

if [ -n "$(ls -A "$PGDATA" 2>/dev/null)" ]; then echo "PGDATA is not empty, refusing" >&2; exit 1; fi
start=$(date +%s)
echo "== fetching latest base backup"
wal-g backup-fetch "$PGDATA" LATEST
touch "$PGDATA/recovery.signal"
cat >> "$PGDATA/postgresql.auto.conf" <<CONF
restore_command = 'wal-g wal-fetch %f %p'
recovery_target_action = 'promote'
archive_mode = off
CONF
chown -R postgres:postgres "$PGDATA"; chmod 700 "$PGDATA"

echo "== replaying WAL"
gosu postgres pg_ctl -D "$PGDATA" -w -t 3600 -o "-c listen_addresses=''" start
waited=0
until gosu postgres psql -U "$USER_NAME" -d "$DB" -Atc "SELECT NOT pg_is_in_recovery()" 2>/dev/null | grep -q t; do
  sleep 2; waited=$((waited + 2))
  if [ "$waited" -ge "${RESTORE_TIMEOUT_SECONDS:-3600}" ]; then echo "RESTORE FAILED: still in recovery after ${waited}s" >&2; exit 1; fi
done

echo "== sanity checks"
gosu postgres psql -v ON_ERROR_STOP=1 -d "$DB" -U "$USER_NAME" <<'SQL'
SELECT 'users' AS t, count(*) FROM users
UNION ALL SELECT 'payments', count(*) FROM payments
UNION ALL SELECT 'ledger_entries', count(*) FROM ledger_entries
UNION ALL SELECT 'clinical_articles', count(*) FROM clinical_articles;
-- Every ledger transaction must still balance after restore.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM ledger_entries GROUP BY transaction_id HAVING sum(amount_rial) <> 0) THEN
    RAISE EXCEPTION 'unbalanced ledger after restore';
  END IF;
END $$;
SELECT max(created_at) AS newest_audit_log FROM audit_logs;
SQL
gosu postgres pg_ctl -D "$PGDATA" -m fast stop
echo "== RESTORE OK in $(( $(date +%s) - start ))s"
