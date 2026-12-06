#!/usr/bin/env bash
# The super-admin CLI on the VM (RUNBOOK section 9), in the image that runs now, with the platform
# role's credentials from admin.env, which no long-running container holds.
#   sudo infra/admin.sh dev|prod tenant:create --name … --host …
set -euo pipefail
env="${1:?usage: admin.sh dev|prod <command> [options]}"
shift
[[ "$env" == dev || "$env" == prod ]] || { echo "dev or prod" >&2; exit 1; }
dir="/opt/praxis/$env"
image="$(docker inspect "praxis-$env-api-1" --format '{{.Config.Image}}')"
export PRAXIS_ENV="$env" PRAXIS_IMAGE="$image"
docker compose --project-directory "$dir" -f "$dir/compose.yaml" --profile admin run --rm --no-deps admin "$@"
