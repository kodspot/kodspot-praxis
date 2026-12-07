#!/usr/bin/env bash
# The super-admin CLI on the VM (RUNBOOK section 9), in the image that runs now, with the platform
# role's credentials from admin.env, which no long-running container holds.
#   sudo infra/admin.sh dev|prod tenant:create --name … --host …
# Files a command reads are given as /import/<name>: the folder it is run from is mounted there,
# read-only.
#   cd ~/import && sudo /opt/praxis/src/infra/admin.sh prod catalogue:import --host … \
#     --ingredients /import/ingredients.csv --dishes /import/dishes.csv --dry-run
set -euo pipefail
env="${1:?usage: admin.sh dev|prod <command> [options]}"
shift
[[ "$env" == dev || "$env" == prod ]] || { echo "dev or prod" >&2; exit 1; }
dir="/opt/praxis/$env"
image="$(docker inspect "praxis-$env-api-1" --format '{{.Config.Image}}')"
export PRAXIS_ENV="$env" PRAXIS_IMAGE="$image"
PRAXIS_DB_IMAGE="$(docker inspect "praxis-$env-db-1" --format '{{.Config.Image}}')"
export PRAXIS_DB_IMAGE
docker compose --project-directory "$dir" -f "$dir/compose.yaml" --profile admin run --rm --no-deps \
  -v "$PWD:/import:ro" admin "$@"
