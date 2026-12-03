-- migrate:up

-- Tables owned by the auth library (Better Auth 1.7, ADR-0005), renamed with the auth_ prefix and
-- snake_case columns. packages/auth maps the library's field names onto these columns.
-- Ids are made by the database.

create table auth_sessions (
  id uuid primary key default uuidv7(),
  tenant_id uuid not null default current_tenant_id() references tenants (id),
  user_id uuid not null,
  token text not null unique,
  expires_at timestamptz not null,
  ip_address text,
  user_agent text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- Ours: the last request seen, for the per-role idle timeout, and the last passkey or second
  -- factor check, for the re-check before sensitive staff actions.
  last_seen_at timestamptz not null default now(),
  last_strong_auth_at timestamptz,
  unique (tenant_id, id),
  foreign key (tenant_id, user_id) references users (tenant_id, id) on delete cascade
);
create index auth_sessions_user on auth_sessions (tenant_id, user_id);
call apply_tenant_policy('auth_sessions');

create table auth_accounts (
  id uuid primary key default uuidv7(),
  tenant_id uuid not null default current_tenant_id() references tenants (id),
  user_id uuid not null,
  account_id text not null,
  provider_id text not null,
  password text,
  access_token text,
  refresh_token text,
  id_token text,
  access_token_expires_at timestamptz,
  refresh_token_expires_at timestamptz,
  scope text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, id),
  foreign key (tenant_id, user_id) references users (tenant_id, id) on delete cascade
);
create index auth_accounts_user on auth_accounts (tenant_id, user_id);
call apply_tenant_policy('auth_accounts');

-- Short-lived tokens: password reset, second-factor challenges, passkey challenges.
create table auth_verifications (
  id uuid primary key default uuidv7(),
  tenant_id uuid not null default current_tenant_id() references tenants (id),
  identifier text not null,
  value text not null,
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, id)
);
create index auth_verifications_identifier on auth_verifications (tenant_id, identifier);
call apply_tenant_policy('auth_verifications');

create table auth_two_factors (
  id uuid primary key default uuidv7(),
  tenant_id uuid not null default current_tenant_id() references tenants (id),
  user_id uuid not null,
  secret text not null, -- encrypted by the auth library
  backup_codes text not null, -- encrypted by the auth library
  verified boolean not null default true,
  failed_verification_count integer not null default 0,
  locked_until timestamptz,
  unique (tenant_id, id),
  foreign key (tenant_id, user_id) references users (tenant_id, id) on delete cascade
);
create index auth_two_factors_user on auth_two_factors (tenant_id, user_id);
call apply_tenant_policy('auth_two_factors');

create table auth_passkeys (
  id uuid primary key default uuidv7(),
  tenant_id uuid not null default current_tenant_id() references tenants (id),
  user_id uuid not null,
  name text,
  public_key text not null,
  credential_id text not null,
  -- shortcut: integer, not the 32-bit unsigned WebAuthn allows; passkeys report 0 and security keys
  -- count slowly. Widen it if a key ever reports more than 2,147,483,647.
  counter integer not null,
  device_type text not null,
  backed_up boolean not null,
  transports text,
  aaguid text,
  created_at timestamptz default now(),
  unique (tenant_id, id),
  unique (tenant_id, credential_id),
  foreign key (tenant_id, user_id) references users (tenant_id, id) on delete cascade
);
create index auth_passkeys_user on auth_passkeys (tenant_id, user_id);
call apply_tenant_policy('auth_passkeys');

-- Ours: failed sign-ins per email, for delays and the temporary lock (SECURITY.md section 6).
-- Keyed by a hash of the email so attempts on unknown emails are tracked too, without the address.
create table auth_sign_in_attempts (
  tenant_id uuid not null default current_tenant_id() references tenants (id),
  email_hash bytea not null,
  window_started_at timestamptz not null,
  window_failures integer not null,
  consecutive_failures integer not null,
  locked_until timestamptz,
  primary key (tenant_id, email_hash)
);
call apply_tenant_policy('auth_sign_in_attempts');

-- migrate:down
drop table auth_sign_in_attempts;
drop table auth_passkeys;
drop table auth_two_factors;
drop table auth_verifications;
drop table auth_accounts;
drop table auth_sessions;
