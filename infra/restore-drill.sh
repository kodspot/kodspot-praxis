#!/usr/bin/env bash
# The restore drill (RUNBOOK section 7, ADR-0009): restores an environment's backups into a
# throwaway database that nothing can reach (no published port, archiving off so it never writes
# to the backup bucket), up to a point marked on the live database, compares the two, prints a
# short report and destroys the copy. Row counts and times only; no personal data is printed.
#   sudo infra/restore-drill.sh dev|prod
set -euo pipefail
env="${1:?usage: restore-drill.sh dev|prod}"
[[ "$env" == dev || "$env" == prod ]] || { echo "dev or prod" >&2; exit 1; }
dir="/opt/praxis/$env"
# The image the live database runs.
image="$(docker inspect "praxis-$env-db-1" --format '{{.Config.Image}}')"
name="praxis-drill-$env-$$"
volume="$name-data"
trap 'docker rm -f "$name" >/dev/null 2>&1 || true; docker volume rm "$volume" >/dev/null 2>&1 || true' EXIT

read -r -d '' QUERY <<'SQL' || true
select (select count(*) from tenants) || ' colleges, ' ||
       (select count(*) from users) || ' people, ' ||
       (select count(*) from audit_log) || ' audit entries'
SQL
live_sql() { docker exec -u postgres "praxis-$env-db-1" psql -d "$1" -Atc "$2"; }

# Mark a point: count, take the position just after it, then close that WAL segment so it is
# archived. The restore stops exactly at that point, so the copy must equal the count even if the
# live database keeps changing. (pg_switch_wal's own answer points past the closed segment, which
# recovery could only reach with the next one.)
live="$(live_sql praxis "$QUERY")"
lsn="$(live_sql postgres 'select pg_current_wal_lsn()')"
live_sql postgres 'select pg_switch_wal()' >/dev/null
segment="$(live_sql postgres "select pg_walfile_name('$lsn')")"
for _ in $(seq 1 60); do
  archived="$(live_sql postgres 'select coalesce(last_archived_wal, $$$$) from pg_stat_archiver')"
  [[ "$archived" > "$segment" || "$archived" == "$segment" ]] && break
  sleep 5
done
[[ "$archived" > "$segment" || "$archived" == "$segment" ]] || { echo "Result: FAIL (WAL $segment not archived)"; exit 1; }
started=$(date +%s)

docker volume create "$volume" >/dev/null
docker run -d --name "$name" --env-file "$dir/backup.env" -v "$volume:/var/lib/postgresql" \
  --cgroup-parent "praxis-$env.slice" --memory 512m -u postgres "$image" sleep infinity >/dev/null
drill() { docker exec "$name" "$@"; }
drill bash -c 'mkdir -p "$PGBACKREST_PG1_PATH" && chmod 700 "$PGBACKREST_PG1_PATH"'
drill pgbackrest restore --type=lsn --target="$lsn" --target-action=promote --log-level-console=error
drill bash -c 'pg_ctl -D "$PGBACKREST_PG1_PATH" -l /tmp/drill.log -w -t 600 start \
  -o "-c archive_mode=off -c listen_addresses=" >/dev/null' || true # a failed start is read below
recovered=no
for _ in $(seq 1 120); do
  if [[ "$(drill psql -d postgres -Atc 'select pg_is_in_recovery()' 2>/dev/null)" == f ]]; then recovered=yes; break; fi
  # A server that stopped (a failed recovery) will not recover: say so now, not in 10 minutes.
  drill bash -c 'pg_ctl -D "$PGBACKREST_PG1_PATH" status' >/dev/null 2>&1 || break
  sleep 5
done
if [[ "$recovered" != yes ]]; then
  echo "Result: FAIL (not recovered after 10 minutes). The restored server's last log lines:"
  drill tail -8 /tmp/drill.log || true
  exit 1
fi
restored="$(drill psql -d praxis -Atc "$QUERY")"
checksums="$(drill psql -d postgres -Atc "select coalesce(sum(checksum_failures), 0) from pg_stat_database")"
backup="$(drill pgbackrest info --output=json | grep -o '"label":"[^"]*"' | tail -1 | cut -d'"' -f4)"
took=$(( $(date +%s) - started ))

echo "Restore drill, $env, $(date -u +%Y-%m-%dT%H:%MZ)"
echo "  Newest backup:   $backup, replayed to $lsn"
echo "  Live database:   $live"
echo "  Restored copy:   $restored"
echo "  Checksum errors: $checksums"
echo "  Took:            ${took}s"
if [[ "$restored" == "$live" && "$checksums" == 0 ]]; then
  echo "  Result:          PASS"
else
  echo "  Result:          FAIL"
  exit 1
fi
