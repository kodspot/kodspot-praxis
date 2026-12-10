#!/usr/bin/env bash
# Releases one commit to one environment, as root on the VM (ADR-0016). Run only through the SSM
# documents in infra/ssm/, which first fetch the commit's scripts into /opt/praxis/releases/<commit>:
#   release.sh dev <commit> ghcr.io/kodspot/kodspot-praxis@sha256:<digest>
#   release.sh prod <commit>
# Dev deploys the image CI built from the commit; only when that deploy succeeds is the commit
# recorded in /opt/praxis/released/. Prod deploys only a recorded image, so prod runs exactly what
# passed on dev; images stay in the registry, so an older version can always be deployed again.
set -euo pipefail
exec </dev/null
env="${1:-}"
sha="${2:-}"
root=/opt/praxis
[[ "$env" == dev || "$env" == prod ]] || { echo "usage: release.sh dev|prod <commit> [image]" >&2; exit 2; }
[[ "$sha" =~ ^[0-9a-f]{40}$ ]] || { echo "the commit must be a full 40-character hash" >&2; exit 2; }
here="$(cd "$(dirname "$0")/.." && pwd)"

if [[ "$env" == dev ]]; then
  image="${3:-}"
  [[ "$image" =~ ^ghcr\.io/kodspot/kodspot-praxis@sha256:[0-9a-f]{64}$ ]] ||
    { echo "dev needs the image CI built, by digest" >&2; exit 2; }
  bash "$here/infra/deploy.sh" dev "$image"
  mkdir -p "$root/released"
  echo "$image" >"$root/released/$sha"
  # The backup timer and the admin script run from /opt/praxis/src: it follows what dev runs.
  if [[ -d "$root/src" && ! -L "$root/src" ]]; then
    rm -rf "$root/src.old"
    mv "$root/src" "$root/src.old"
  fi
  ln -sfn "$here" "$root/src"
else
  [[ -s "$root/released/$sha" ]] ||
    { echo "dev never deployed $sha successfully: release it to dev first" >&2; exit 1; }
  image="$(cat "$root/released/$sha")"
  # What prod ran before, for the incident runbook's rollback.
  docker inspect praxis-prod-api-1 --format '{{.Config.Image}}' >"$root/prod/previous-image" 2>/dev/null || true
  bash "$here/infra/deploy.sh" prod "$image"
fi

# Keep the five newest release folders (and the one src points at), and the ten newest images
# plus whatever runs; any other version can be pulled again from the registry by its digest.
current="$(readlink -f "$root/src" || true)"
mapfile -t folders < <(ls -1t "$root/releases" | grep -E '^[0-9a-f]{40}$' || true)
for old in "${folders[@]:5}"; do
  [[ "$root/releases/$old" == "$current" ]] || rm -rf "${root:?}/releases/$old"
done
running="$(docker ps --format '{{.Image}}')"
mapfile -t images < <(docker image ls --digests --format '{{.CreatedAt}}|{{.Repository}}@{{.Digest}}' \
  ghcr.io/kodspot/kodspot-praxis | sort -r | cut -d'|' -f2 || true)
for old in "${images[@]:10}"; do
  grep -qxF "$old" <<<"$running" || docker image rm "$old" >/dev/null 2>&1 || true
done
# Build leftovers more than a week old: only the database image is ever built here, and the first
# days' app builds had left 18 GB (cleared 10 Dec 2026).
docker builder prune -af --filter until=168h >/dev/null 2>&1 || true
echo "released $sha to $env"
