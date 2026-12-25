#!/usr/bin/env bash
# Deploys one image to one environment on the VM (ADR-0016). Called by the deploy workflow through
# SSM, or by hand while the pipeline is being built:
#   sudo infra/deploy.sh dev|prod <image>
# <image> is a registry digest (ghcr.io/kodspot/kodspot-praxis@sha256:…) or a local tag.
# Steps: put the Compose file in place, start the database, run the migrations (the `migrate`
# service), start the app, and wait until every service is healthy. A failed migration stops the
# deploy before the new app starts, and the old app keeps running. A new version whose API does not
# become healthy is replaced by the one that ran before, and the deploy fails.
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

# Replacing a container deletes its logs: each one's is kept first, compressed and root-only, for
# 400 days (SECURITY.md section 13; audit A12). Between deploys Docker keeps up to 100 MB a service.
keep_logs() {
  (
    umask 077
    mkdir -p "$dir/logs"
    for s in api worker; do
      c="praxis-$env-$s-1"
      docker inspect "$c" >/dev/null 2>&1 || continue
      docker logs --timestamps "$c" 2>&1 | gzip >"$dir/logs/$s-$(date -u +%Y%m%dT%H%M%SZ).log.gz" || true
    done
    find "$dir/logs" -name '*.log.gz' -mtime +400 -delete || true
  )
}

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
# What runs now, to return to if the new version does not start.
previous="$(docker inspect "praxis-$env-api-1" --format '{{.Config.Image}}' 2>/dev/null || true)"
# Its output stays on the VM, root-only: a failed migration names the row it failed on, and what
# this script prints ends in the Actions log of a public repository (audit A13).
if ! (umask 077; compose run --rm --no-deps -T migrate >"$dir/migrate.log" 2>&1); then
  echo "The migration failed; the release stops before the new version starts. Its output: $dir/migrate.log" >&2
  exit 1
fi
grep -E '^(Applied|No new migration|Migrations and syncs are done)' "$dir/migrate.log" || true
keep_logs
# --no-deps: the database is up and migrated; the one-shot migrate service is not started again.
# Three minutes to become healthy: a version that keeps restarting must not hold the deploy open.
if ! compose up -d --wait --wait-timeout 180 --no-deps --remove-orphans "${services[@]}"; then
  # Its last lines stay on the VM, root-only: request lines carry client addresses, and what this
  # script prints ends in the Actions log of a public repository.
  (umask 077; compose logs --no-log-prefix --tail 50 api >"$dir/failed-start.log" 2>&1 || true)
  echo "$image did not become healthy. Its last log lines: $dir/failed-start.log" >&2
  if [[ -n "$previous" && "$previous" != "$image" ]]; then
    # Migrations are backward compatible for one release (ADR-0016), so the version before runs
    # on the schema as it is now. The deploy still fails: this commit is not recorded as released.
    echo "Returning $env to $previous." >&2
    keep_logs
    if PRAXIS_IMAGE="$previous" compose up -d --wait --wait-timeout 180 --no-deps "${services[@]}"; then
      echo "$env is back on $previous." >&2
    else
      echo "$env did NOT come back on $previous: act now (docs/INCIDENT_RUNBOOK.md, the site is down)." >&2
    fi
  fi
  exit 1
fi
echo "$env runs $image"
