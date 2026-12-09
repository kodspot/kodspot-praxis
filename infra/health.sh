#!/usr/bin/env bash
# Every 15 minutes (praxis-health.timer): checks the VM and both environments, then pings the
# external monitor: plain when all is well, /fail with what is wrong. A missed ping alerts as well,
# so a VM that is down is noticed too. It sends names and counts, never a log line (RUNBOOK section 10).
#   sudo infra/health.sh
set -uo pipefail
url_file="${PRAXIS_HEALTH_URL_FILE:-/opt/praxis/vm-health.url}"
problems=()

disk="$(df --output=pcent / | tail -1 | tr -dc 0-9)"
((disk < 85)) || problems+=("disk ${disk}% full")
mem="$(awk '/^MemTotal:/ { t = $2 } /^MemAvailable:/ { a = $2 } END { print int(a * 100 / t) }' /proc/meminfo)"
((mem >= 10)) || problems+=("memory ${mem}% available")

for env in prod dev; do
  for svc in db api worker cloudflared; do
    name="praxis-$env-$svc-1"
    state="$(docker inspect -f '{{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}{{end}}' "$name" 2>/dev/null)" ||
      state=missing
    state="${state% }" # no health check of its own: the status alone
    # "starting" is a deploy in progress, not a fault.
    [[ "$state" =~ ^running(\ healthy|\ starting)?$ ]] || problems+=("$env $svc: $state")
  done
  docker exec "praxis-$env-api-1" node -e \
    "fetch('http://127.0.0.1:3000/readyz').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))" \
    >/dev/null 2>&1 || problems+=("$env: /readyz does not answer")
done

# pino's error and fatal levels. A few can be a bad request's bad luck; a burst is a fault.
errors=0
for svc in api worker; do
  n="$(docker logs --since 15m "praxis-prod-$svc-1" 2>&1 | grep -c '"level":[56]0')"
  errors=$((errors + ${n:-0}))
done
((errors < 5)) || problems+=("prod: $errors errors logged in 15 minutes")

if [[ ! -r "$url_file" ]]; then
  # Not set up yet: say what it found, alert no one.
  ((${#problems[@]} == 0)) || printf '%s\n' "${problems[@]}"
  exit 0
fi
url="$(<"$url_file")"
if ((${#problems[@]})); then
  printf '%s\n' "${problems[@]}"
  printf '%s\n' "${problems[@]}" | curl -fsS -m 10 --retry 3 -o /dev/null --data-binary @- "$url/fail"
else
  curl -fsS -m 10 --retry 3 -o /dev/null "$url"
fi
