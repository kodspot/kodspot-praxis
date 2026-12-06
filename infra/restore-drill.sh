#!/usr/bin/env bash
# The restore drill (RUNBOOK section 7, ADR-0009): restores an environment's newest backup into a
# throwaway database that nothing can reach (no published port, archiving off so it never writes
# to the backup bucket), compares it with the live database, prints a short report and destroys
# the copy. Row counts and times only; no personal data is printed.
#   sudo infra/restore-drill.sh dev|prod
set -euo pipefail
env="${1:?usage: restore-drill.sh dev|prod}"
[[ "$env" == dev || "$env" == prod ]] || { echo "dev or prod" >&2; exit 1; }
dir="/opt/praxis/$env"
image="praxis-db:18.7-pgbackrest-2.60.1"
name="praxis-drill-$env-$$"
volume="$name-data"
trap 'docker rm -f "$name" >/dev/null 2>&1 || true; docker volume rm "$volume" >/dev/null 2>&1 || true' EXIT

# The same question, asked of the live database and of the restored copy.
read -r -d '' QUERY <<'SQL' || true
select (select count(*) from tenants) || ' colleges, ' ||
       (select count(*) from users) || ' people, ' ||
       (select count(*) from audit_log) || ' audit entries'
SQL

live_db() { docker exec -u postgres "praxis-$env-db-1" psql -d praxis -Atc "$1"; }
# Everything the live database holds was written before this moment, so a complete restore
# must hold at least as much.
docker exec -u postgres "praxis-$env-db-1" psql -d postgres -Atc 'select pg_switch_wal()' >/dev/null
sleep 5
live="$(live_db "$QUERY")"
started=$(date +%s)

docker volume create "$volume" >/dev/null
docker run -d --name "$name" --env-file "$dir/backup.env" -v "$volume:/var/lib/postgresql" \
  --cgroup-parent "praxis-$env.slice" --memory 512m -u postgres "$image" sleep infinity >/dev/null
drill() { docker exec "$name" "$@"; }
drill bash -c 'mkdir -p "$PGBACKREST_PG1_PATH" && chmod 700 "$PGBACKREST_PG1_PATH"'
drill pgbackrest restore --log-level-console=warn
drill bash -c 'pg_ctl -D "$PGBACKREST_PG1_PATH" -l /tmp/drill.log -w -t 600 start \
  -o "-c archive_mode=off -c listen_addresses=" >/dev/null'
for _ in $(seq 1 120); do
  [[ "$(drill psql -d postgres -Atc 'select pg_is_in_recovery()')" == f ]] && break
  sleep 5
done
restored="$(drill psql -d praxis -Atc "$QUERY")"
checksums="$(drill psql -d postgres -Atc "select coalesce(sum(checksum_failures), 0) from pg_stat_database")"
backup="$(drill pgbackrest info --output=json | grep -o '"label":"[^"]*"' | tail -1 | cut -d'"' -f4)"
took=$(( $(date +%s) - started ))

echo "Restore drill, $env, $(date -u +%Y-%m-%dT%H:%MZ)"
echo "  Newest backup:   $backup"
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
