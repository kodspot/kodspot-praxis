#!/usr/bin/env bash
# One backup of an environment's database to its S3 bucket (RUNBOOK section 7). Run nightly by the
# praxis-backup timer (infra/backup.timer): a full backup on Sundays, a differential otherwise;
# pgBackRest drops what is past retention. Prints pgBackRest's summary, never a secret.
#   sudo infra/backup.sh dev|prod [full|diff|incr]
set -euo pipefail
env="${1:?usage: backup.sh dev|prod [full|diff|incr]}"
[[ "$env" == dev || "$env" == prod ]] || { echo "dev or prod" >&2; exit 1; }
type="${2:-$([[ "$(date +%u)" == 7 ]] && echo full || echo diff)}"
docker exec -u postgres "praxis-$env-db-1" pgbackrest backup --type="$type"
docker exec -u postgres "praxis-$env-db-1" pgbackrest info --output=text | sed -n '1,12p'
