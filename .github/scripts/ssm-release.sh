#!/usr/bin/env bash
# Releases a commit through AWS Systems Manager, from a deploy workflow that has assumed its OIDC
# role (no SSH, no stored keys). Each role may run only its own document (infra/ssm/), whose
# parameters AWS checks against a pattern; this waits for the result and prints it.
#   INSTANCE_ID=… ssm-release.sh dev <commit> <image by digest>
#   INSTANCE_ID=… ssm-release.sh prod <commit>
set -euo pipefail
env="${1:-}"
sha="${2:-}"
image="${3:-}"
: "${INSTANCE_ID:?INSTANCE_ID is not set}"
[[ "$sha" =~ ^[0-9a-f]{40}$ ]] || { echo "a full commit hash" >&2; exit 2; }
case "$env" in
  dev)
    [[ "$image" =~ ^ghcr\.io/kodspot/kodspot-praxis@sha256:[0-9a-f]{64}$ ]] || { echo "an image by digest" >&2; exit 2; }
    doc=Praxis-Release-Dev
    params="$(jq -n --arg c "$sha" --arg i "$image" '{commit: [$c], image: [$i]}')"
    ;;
  prod)
    doc=Praxis-Release-Prod
    params="$(jq -n --arg c "$sha" '{commit: [$c]}')"
    ;;
  *) echo "dev or prod" >&2; exit 2 ;;
esac
file="$(mktemp)"
echo "$params" >"$file"
id="$(aws ssm send-command --instance-ids "$INSTANCE_ID" --document-name "$doc" \
  --comment "release $env ${sha:0:12}" --timeout-seconds 600 \
  --parameters "file://$file" --query Command.CommandId --output text)"
echo "SSM command $id"
status=Pending
for _ in $(seq 1 200); do
  sleep 10
  status="$(aws ssm get-command-invocation --command-id "$id" --instance-id "$INSTANCE_ID" \
    --query Status --output text 2>/dev/null || echo Pending)"
  [[ "$status" =~ ^(Pending|InProgress|Delayed)$ ]] || break
done
aws ssm get-command-invocation --command-id "$id" --instance-id "$INSTANCE_ID" \
  --query '[StandardOutputContent, StandardErrorContent]' --output text
echo "status: $status"
[[ "$status" == Success ]]
