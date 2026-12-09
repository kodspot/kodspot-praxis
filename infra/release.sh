#!/usr/bin/env bash
# Releases one commit to one environment, as root on the VM (ADR-0016). The deploy workflow (or the
# operator) runs it through AWS Systems Manager, after fetching the commit into
# /opt/praxis/releases/<commit> (.github/scripts/ssm-release.sh):
#   bash /opt/praxis/releases/<commit>/infra/release.sh dev|prod <commit>
# Dev builds that commit's image here. Prod deploys only an image dev already built from the same
# commit, so prod runs exactly what was tested on dev.
set -euo pipefail
exec </dev/null
env="${1:-}"
sha="${2:-}"
[[ "$env" == dev || "$env" == prod ]] || { echo "usage: release.sh dev|prod <commit>" >&2; exit 2; }
[[ "$sha" =~ ^[0-9a-f]{40}$ ]] || { echo "the commit must be a full 40-character hash" >&2; exit 2; }
here="$(cd "$(dirname "$0")/.." && pwd)"
root=/opt/praxis
image="praxis:$sha"

if [[ "$env" == dev ]]; then
  docker image inspect "$image" >/dev/null 2>&1 || docker build -q -t "$image" "$here" >/dev/null
  # The backup timer and the admin script run from /opt/praxis/src: it follows what dev runs.
  if [[ -d "$root/src" && ! -L "$root/src" ]]; then
    rm -rf "$root/src.old"
    mv "$root/src" "$root/src.old"
  fi
  ln -sfn "$here" "$root/src"
else
  docker image inspect "$image" >/dev/null 2>&1 ||
    { echo "$image was never built: release this commit to dev first" >&2; exit 1; }
fi

bash "$here/infra/deploy.sh" "$env" "$image"

# Keep the five newest release folders, and the ten newest images plus whatever runs.
running="$(docker ps --format '{{.Image}}')"
mapfile -t folders < <(find "$root/releases" -mindepth 1 -maxdepth 1 -type d -regextype egrep \
  -regex '.*/[0-9a-f]{40}' -printf '%T@ %f\n' | sort -rn | cut -d' ' -f2)
for old in "${folders[@]:5}"; do
  [[ "$root/releases/$old" == "$(readlink -f "$root/src")" ]] || rm -rf "${root:?}/releases/$old"
done
mapfile -t images < <(docker image ls praxis --format '{{.CreatedAt}}|{{.Tag}}' | sort -r | cut -d'|' -f2 |
  grep -E '^[0-9a-f]{40}$' || true)
for old in "${images[@]:10}"; do
  grep -qx "praxis:$old" <<<"$running" || docker image rm -f "praxis:$old" >/dev/null 2>&1 || true
done
echo "released $sha to $env"
