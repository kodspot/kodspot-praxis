#!/usr/bin/env bash
# Installs the nightly backup timer for an environment, and the VM's health check (RUNBOOK section 7).
#   sudo infra/install-timers.sh dev|prod
set -euo pipefail
env="${1:?usage: install-timers.sh dev|prod}"
[[ "$env" == dev || "$env" == prod ]] || { echo "dev or prod" >&2; exit 1; }
here="$(cd "$(dirname "$0")" && pwd)"
install -m 644 "$here/praxis-backup@.service" "$here/praxis-backup@.timer" \
  "$here/praxis-health.service" "$here/praxis-health.timer" /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now "praxis-backup@$env.timer"
systemctl enable --now praxis-health.timer
systemctl list-timers "praxis-backup@$env.timer" praxis-health.timer --no-pager | sed -n '1,3p'
