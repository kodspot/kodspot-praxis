#!/usr/bin/env bash
# Installs the nightly backup timer for an environment (RUNBOOK section 7).
#   sudo infra/install-timers.sh dev|prod
set -euo pipefail
env="${1:?usage: install-timers.sh dev|prod}"
[[ "$env" == dev || "$env" == prod ]] || { echo "dev or prod" >&2; exit 1; }
here="$(cd "$(dirname "$0")" && pwd)"
install -m 644 "$here/praxis-backup@.service" "$here/praxis-backup@.timer" /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now "praxis-backup@$env.timer"
systemctl list-timers "praxis-backup@$env.timer" --no-pager | sed -n '1,2p'
