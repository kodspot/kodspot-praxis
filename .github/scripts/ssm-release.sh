#!/usr/bin/env bash
# Releases a commit to dev or prod through AWS Systems Manager, from a deploy workflow that has
# assumed its OIDC role (no SSH, no stored keys). The VM fetches the commit and runs
# infra/release.sh, and this waits for the result and prints it.
#   INSTANCE_ID=… .github/scripts/ssm-release.sh dev|prod <commit>
set -euo pipefail
env="${1:-}"
sha="${2:-}"
: "${INSTANCE_ID:?INSTANCE_ID is not set}"
[[ "$env" == dev || "$env" == prod ]] || { echo "dev or prod" >&2; exit 2; }
[[ "$sha" =~ ^[0-9a-f]{40}$ ]] || { echo "a full commit hash" >&2; exit 2; }

# shortcut: the VM downloads the public repository's archive; when the repository becomes private,
# the VM needs a read-only token for it (RUNBOOK section 6).
remote="set -euo pipefail
mkdir -p /opt/praxis/releases
d=/opt/praxis/releases/$sha
if [ ! -d \"\$d\" ]; then
  t=\$(mktemp -d /opt/praxis/releases/.fetch-XXXXXX)
  curl -fsSL --retry 3 https://codeload.github.com/kodspot/kodspot-praxis/tar.gz/$sha | tar -xz -C \"\$t\" --strip-components=1
  mv \"\$t\" \"\$d\"
fi
bash \"\$d/infra/release.sh\" $env $sha"
# SSM runs commands with sh: the script goes base64-encoded into bash, which also spares quoting.
script="echo $(printf '%s' "$remote" | base64 -w0) | base64 -d | bash"
jq -n --arg c "$script" '{commands: [$c], executionTimeout: ["1800"]}' >"$RUNNER_TEMP/params.json"
id="$(aws ssm send-command --instance-ids "$INSTANCE_ID" --document-name AWS-RunShellScript \
  --comment "release $env ${sha:0:12}" --timeout-seconds 600 \
  --parameters "file://$RUNNER_TEMP/params.json" --query Command.CommandId --output text)"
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
