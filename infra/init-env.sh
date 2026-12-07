#!/usr/bin/env bash
# Creates the secret files of one environment on the VM, once: random passwords and keys, written
# root-only and never printed (RUNBOOK section 8). Running it again keeps every existing value, so
# it is safe to repeat; it only adds what is missing.
#   sudo infra/init-env.sh dev|prod
set -euo pipefail
env="${1:?usage: init-env.sh dev|prod}"
[[ "$env" == dev || "$env" == prod ]] || { echo "dev or prod" >&2; exit 1; }
dir="/opt/praxis/$env"
install -d -m 700 "$dir"
umask 077

rand() { openssl rand -base64 48 | tr -d '/+=\n' | head -c "${1:-40}"; }

# Adds KEY=value to a file unless KEY is already there.
put() {
  local file="$dir/$1" key="$2" value="$3"
  touch "$file"
  grep -q "^$key=" "$file" || printf '%s=%s\n' "$key" "$value" >>"$file"
}
get() { grep "^$2=" "$dir/$1" | head -1 | cut -d= -f2-; }

# The database container: the superuser and the three role passwords (ADR-0002).
put db.env POSTGRES_PASSWORD "$(rand)"
put db.env PRAXIS_OWNER_PASSWORD "$(rand)"
put db.env PRAXIS_APP_PASSWORD "$(rand)"
put db.env PRAXIS_PLATFORM_PASSWORD "$(rand)"
put db.env DATABASE_URL_SUPERUSER "postgres://postgres:$(get db.env POSTGRES_PASSWORD)@db:5432/postgres?sslmode=disable"
put db.env DATABASE_URL_OWNER "postgres://praxis_owner:$(get db.env PRAXIS_OWNER_PASSWORD)@db:5432/praxis?sslmode=disable"

# pgBackRest (RUNBOOK section 7): adds to the bucket settings written with the backup key. The cipher
# pass makes the backups unreadable without it: Kishan keeps a copy outside the VM (section 8).
put backup.env PGBACKREST_STANZA praxis
put backup.env PGBACKREST_PG1_PATH /var/lib/postgresql/18/docker
put backup.env PGBACKREST_REPO1_PATH "/$env"
put backup.env PGBACKREST_REPO1_RETENTION_FULL_TYPE time
# Erased data must leave the backups within 35 days (PRIVACY section 7). pgBackRest keeps the newest
# full backup older than the retention, fulls come weekly, expiry runs after the nightly backup and
# the bucket keeps deleted objects 7 more days: 19 + 7 + 1 + 7 + 1 = 35.
put backup.env PGBACKREST_REPO1_RETENTION_FULL 19
# If the bucket cannot be reached, WAL waiting on the shared disk is capped: past the cap it is
# dropped with a warning (a gap in point-in-time restore) instead of filling the disk under prod.
put backup.env PGBACKREST_ARCHIVE_PUSH_QUEUE_MAX "$([[ "$env" == dev ]] && echo 2GiB || echo 4GiB)"
put backup.env PGBACKREST_REPO1_CIPHER_TYPE aes-256-cbc
put backup.env PGBACKREST_REPO1_CIPHER_PASS "$(rand 64)"
put backup.env PGBACKREST_COMPRESS_TYPE zst
put backup.env PGBACKREST_LOG_LEVEL_CONSOLE warn

# The app and the worker.
put app.env APP_ENV "$env"
put app.env APP_BASE_DOMAIN kodspot.app
put app.env LOG_LEVEL info
put app.env DATABASE_URL_APP "postgres://praxis_app:$(get db.env PRAXIS_APP_PASSWORD)@db:5432/praxis?sslmode=disable"
# The platform role bypasses row-level security: its URL lives only in admin.env, for infra/admin.sh.
put admin.env DATABASE_URL_PLATFORM "postgres://praxis_platform:$(get db.env PRAXIS_PLATFORM_PASSWORD)@db:5432/praxis?sslmode=disable"
sed -i '/^DATABASE_URL_PLATFORM=/d' "$dir/app.env"
put app.env AUTH_SECRET "$(rand 64)"
put app.env DATA_ENCRYPTION_KEY "$(rand 64)"
if [[ "$env" == dev ]]; then
  # Cloudflare's published test keys: always pass. The app refuses them in prod.
  put app.env TURNSTILE_SITE_KEY 1x00000000000000000000AA
  put app.env TURNSTILE_SECRET_KEY 1x0000000000000000000000000000000AA
  put app.env TEST_API_SECRET "$(rand 64)"
  # Dev mail goes to Mailpit, which accepts any login.
  put mail.env SMTP_HOST mailpit
  put mail.env SMTP_PORT 1025
  put mail.env SMTP_USER dev
  put mail.env SMTP_PASSWORD dev
  put mail.env MAIL_FROM 'Praxis dev <no-reply@kodspot.app>'
fi
if [[ "$env" == prod ]]; then
  # TURNSTILE_* come from the Cloudflare widget; the SES login was written into mail.env with the key.
  put mail.env SES_CONFIGURATION_SET praxis-transactional
fi

chmod 600 "$dir"/*.env
echo "Secret files for $env are in place in $dir (values not shown)."
for f in "$dir"/*.env; do echo "  $(basename "$f"): $(grep -c '=' "$f") values"; done
