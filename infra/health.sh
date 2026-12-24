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

# Counted over 16 minutes, before the pause below, so back-to-back runs leave no gap between them.
# pino's levels 50 and 60 are errors: a few can be a bad request's bad luck, a burst is a fault.
count() { docker logs --since 16m "praxis-prod-$1-1" 2>&1 | grep -c -- "$2"; }
errors=$(($(count api '"level":[56]0') + $(count worker '"level":[56]0')))
((errors < 5)) || problems+=("prod: $errors errors logged in 16 minutes")
# The nightly audit chain check (SECURITY.md section 6): one break is one too many.
broken="$(count worker 'AUDIT CHAIN BROKEN')"
((broken == 0)) || problems+=("prod: audit chain broken ($broken)")
# Refused sign-in steps across every college: a burst is someone guessing.
refused="$(count api 'sign-in step refused')"
((refused < 50)) || problems+=("prod: $refused sign-in steps refused in 16 minutes")

# The copies of the containers' logs that deploy.sh keeps go after 400 days, whether or not a
# release comes (SECURITY.md section 13; review of audit A12).
find /opt/praxis/prod/logs /opt/praxis/dev/logs -name '*.log.gz' -mtime +400 -delete 2>/dev/null || true

# One line per fault, "key|text": a fault counts only if its key is still there after a pause.
services() {
  local env svc state
  for env in prod dev; do
    for svc in db api worker cloudflared; do
      state="$(docker inspect -f '{{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}{{end}}' \
        "praxis-$env-$svc-1" 2>/dev/null)" || state=missing
      state="${state% }" # no health check of its own: the status alone
      [[ "$state" =~ ^running(\ healthy)?$ ]] || echo "$env $svc|$env $svc: $state"
    done
    docker exec "praxis-$env-api-1" node -e \
      "fetch('http://127.0.0.1:3000/readyz').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))" \
      >/dev/null 2>&1 || echo "$env readyz|$env: /readyz does not answer"
  done
}
first="$(services)"
if [[ -n "$first" ]]; then
  # A deploy or a reboot settles within this: only what is still wrong after it is a fault.
  sleep "${PRAXIS_HEALTH_RECHECK_SECONDS:-90}"
  second="$(services)"
  while IFS='|' read -r key text; do
    grep -q "^$key|" <<<"$first" && problems+=("$text")
  done <<<"$second"
fi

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
