-- migrate:up

-- Phase 13 (ASVS V6.5.1): an authenticator code is taken once. The auth library accepts the code
-- for the current 30-second step and one either side, and remembers none of them, so a code seen
-- over a shoulder would work again for up to 90 seconds. Each code that passes is kept here, as
-- its SHA-256 with the person's id, for a few minutes; the primary key lets only one of two
-- requests with the same code through.
create table auth_code_uses (
  tenant_id uuid not null default current_tenant_id() references tenants (id),
  user_id uuid not null,
  code_hash bytea not null check (length(code_hash) = 32),
  used_at timestamptz not null default now(),
  primary key (tenant_id, user_id, code_hash),
  foreign key (tenant_id, user_id) references users (tenant_id, id) on delete cascade
);
call apply_tenant_policy('auth_code_uses');

-- migrate:down
drop table if exists auth_code_uses;
