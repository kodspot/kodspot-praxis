#!/bin/sh
# Runs once, when the data directory is first created.
# Creates the three roles of ADR-0002 and a second database for integration tests.
set -eu

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" \
  -v owner_pw="$PRAXIS_OWNER_PASSWORD" \
  -v app_pw="$PRAXIS_APP_PASSWORD" \
  -v platform_pw="$PRAXIS_PLATFORM_PASSWORD" <<'SQL'
create role praxis_owner login password :'owner_pw';
create role praxis_app login password :'app_pw' nobypassrls;
create role praxis_platform login password :'platform_pw' nobypassrls;

alter database praxis owner to praxis_owner;
create database praxis_test owner praxis_owner;

revoke all on database praxis, praxis_test from public;
grant connect on database praxis, praxis_test to praxis_app, praxis_platform;
SQL

# The public schema belongs to the owner role in both databases, so only migrations can change it.
for db in praxis praxis_test; do
  psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$db" \
    -c 'alter schema public owner to praxis_owner'
done
