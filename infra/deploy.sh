#!/usr/bin/env bash
# Deploys one image to one environment on the VM (ADR-0016). Called by the deploy workflow through
# SSM, or by hand while the pipeline is being built:
#   sudo infra/deploy.sh dev|prod <image>
# <image> is a registry digest (ghcr.io/kodspot/kodspot-praxis@sha256:…) or a local tag.
# Steps: put the Compose file in place, start the database, run the migrations (the `migrate`
# service), start the app, and wait until every service is healthy. A failed migration stops the
# deploy before the new app starts, and the old app keeps running.
set -euo pipefail
# It never reads input: docker compose would otherwise swallow the input of whatever called it.
exec </dev/null
env="${1:?usage: deploy.sh dev|prod <image>}"
image="${2:?usage: deploy.sh dev|prod <image>}"
[[ "$env" == dev || "$env" == prod ]] || { echo "dev or prod" >&2; exit 1; }
dir="/opt/praxis/$env"
here="$(cd "$(dirname "$0")" && pwd)"

for f in db.env backup.env app.env admin.env storage.env mail.env; do
  [[ -s "$dir/$f" ]] || { echo "$dir/$f is missing: run infra/init-env.sh $env and add the keys" >&2; exit 1; }
done
install -m 600 "$here/compose.yaml" "$dir/compose.yaml"

# One slice per environment (ADR-0009). Dev: at most one of the two CPUs and 1.5 GB in all.
slice="/etc/systemd/system/praxis-$env.slice"
if [[ ! -s "$slice" ]]; then
  if [[ "$env" == dev ]]; then limits="CPUQuota=100%
MemoryMax=1536M"; else limits="CPUWeight=200"; fi
  printf '[Unit]
Description=KodSpot Praxis %s

[Slice]
%b
' "$env" "$limits" >"$slice"
  systemctl daemon-reload
fi

profiles=() services=(api worker)
[[ "$env" == dev ]] && profiles+=(--profile dev) services+=(mailpit)
# The Tunnel starts once its token is in place (RUNBOOK section 4).
[[ -s "$dir/tunnel.env" ]] && profiles+=(--profile tunnel) services+=(cloudflared)

export PRAXIS_ENV="$env" PRAXIS_IMAGE="$image"
if [[ "$env" == prod ]]; then
  export PRAXIS_DB_MEM=1024m PRAXIS_API_MEM=512m PRAXIS_WORKER_MEM=768m
fi
compose() { docker compose --project-directory "$dir" -f "$dir/compose.yaml" "${profiles[@]}" "$@"; }

# The database image with pgBackRest, tagged by its Dockerfile's content and built here when new.
export PRAXIS_DB_IMAGE="praxis-db:$(sha256sum "$here/db/Dockerfile" | cut -c1-12)"
docker image inspect "$PRAXIS_DB_IMAGE" >/dev/null 2>&1   || docker build -q -t "$PRAXIS_DB_IMAGE" "$here/db" >/dev/null

[[ "$image" == *@sha256:* ]] && compose pull --quiet api
compose up -d --wait db
# The backup stanza: created once, checked every deploy (WAL reaches the bucket).
compose exec -T -u postgres db pgbackrest stanza-create
compose exec -T -u postgres db pgbackrest check
if [[ "$env" == prod ]]; then
  # Prod migrates only after a backup it can be restored from: down steps never run in prod.
  compose exec -T -u postgres db pgbackrest backup --type=incr
fi
compose run --rm --no-deps -T migrate
# --no-deps: the database is up and migrated; the one-shot migrate service is not started again.
compose up -d --wait --no-deps --remove-orphans "${services[@]}"
echo "$env runs $image"
