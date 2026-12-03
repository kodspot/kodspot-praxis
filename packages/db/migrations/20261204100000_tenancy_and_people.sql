-- migrate:up

-- The tenant in context. The tenant-aware pool sets app.tenant_id on every connection checkout
-- (ADR-0002). Empty or unset means no tenant, and every tenant policy then matches no rows.
create function current_tenant_id() returns uuid
  language sql stable
  as $$ select nullif(current_setting('app.tenant_id', true), '')::uuid $$;

create function set_updated_at() returns trigger
  language plpgsql
  as $$ begin new.updated_at := now(); return new; end $$;

-- The standard tenant policy for a table with a tenant_id column. The catalog test checks that
-- every tenant table has it.
create procedure apply_tenant_policy(tbl regclass)
  language plpgsql
  as $$
begin
  execute format('alter table %s enable row level security', tbl);
  execute format('alter table %s force row level security', tbl);
  execute format(
    'create policy tenant_isolation on %s to praxis_app '
    'using (tenant_id = current_tenant_id()) with check (tenant_id = current_tenant_id())', tbl);
end $$;
revoke execute on procedure apply_tenant_policy(regclass) from public;

-- Tables made by migrations are readable and writable by the app and platform roles.
-- Narrower rights are revoked table by table.
alter default privileges in schema public
  grant select, insert, update, delete on tables to praxis_app, praxis_platform;

-- Colleges. Created and changed only by the super-admin CLI (platform role).
create table tenants (
  id uuid primary key default uuidv7(),
  kind text not null default 'college' check (kind in ('college', 'platform')),
  name text not null check (length(name) between 1 and 200),
  short_name text not null check (length(short_name) between 1 and 60),
  slug text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{1,39}$'),
  status text not null default 'active' check (status in ('active', 'suspended')),
  timezone text not null default 'Asia/Kolkata',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger set_updated_at before update on tenants
  for each row execute function set_updated_at();
alter table tenants enable row level security;
alter table tenants force row level security;
create policy tenant_isolation on tenants to praxis_app using (id = current_tenant_id());
revoke insert, update, delete on tenants from praxis_app;

-- Host names that map to a college. A host is unique across all colleges.
create table tenant_domains (
  id uuid primary key default uuidv7(),
  tenant_id uuid not null default current_tenant_id() references tenants (id),
  host text not null unique
    check (host ~ '^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$'),
  is_primary boolean not null default false,
  created_at timestamptz not null default now(),
  unique (tenant_id, id)
);
create unique index tenant_domains_one_primary on tenant_domains (tenant_id) where is_primary;
call apply_tenant_policy('tenant_domains');
revoke insert, update, delete on tenant_domains from praxis_app;

-- Maps a request's host to its college before any tenant is in context. It runs as the owner,
-- which may read every college's domains, and returns only the id of an active college.
create function resolve_tenant(request_host text) returns uuid
  language sql stable security definer
  set search_path = public, pg_temp
  as $$
    select d.tenant_id
    from tenant_domains d join tenants t on t.id = d.tenant_id
    where d.host = lower(request_host) and t.status = 'active'
  $$;
revoke execute on function resolve_tenant(text) from public;
grant execute on function resolve_tenant(text) to praxis_app;

-- Every person in a college. The auth library reads and writes the columns marked "auth".
create table users (
  id uuid primary key default uuidv7(),
  tenant_id uuid not null default current_tenant_id() references tenants (id),
  email text not null check (email = lower(email) and length(email) between 3 and 254),
  name text not null check (length(name) between 1 and 200),
  urn text check (length(urn) between 1 and 40),
  -- Stored only while the person is under 18 (DATA_MODEL section 8).
  date_of_birth date,
  minor_until date generated always as ((date_of_birth + interval '18 years')::date) stored,
  status text not null default 'active'
    check (status in ('invited', 'active', 'blocked', 'deletion_pending', 'erased')),
  must_change_password boolean not null default true,
  deletion_scheduled_for timestamptz,
  last_processed_at timestamptz,
  email_verified boolean not null default false, -- auth
  image text, -- auth; never used
  two_factor_enabled boolean not null default false, -- auth, two-factor plugin
  created_at timestamptz not null default now(), -- auth
  updated_at timestamptz not null default now(), -- auth
  unique (tenant_id, id)
);
create unique index users_email_per_tenant on users (tenant_id, email);
create unique index users_urn_per_tenant on users (tenant_id, urn) where urn is not null;
create trigger set_updated_at before update on users
  for each row execute function set_updated_at();
call apply_tenant_policy('users');

-- Module toggles and every configurable default, one row per key.
create table tenant_settings (
  tenant_id uuid not null default current_tenant_id() references tenants (id),
  key text not null check (key ~ '^[a-z][a-z0-9_.]{0,99}$'),
  value jsonb not null,
  updated_by uuid,
  updated_at timestamptz not null default now(),
  primary key (tenant_id, key),
  foreign key (tenant_id, updated_by) references users (tenant_id, id)
);
create trigger set_updated_at before update on tenant_settings
  for each row execute function set_updated_at();
call apply_tenant_policy('tenant_settings');

-- migrate:down
drop table tenant_settings;
drop table users;
drop function resolve_tenant(text);
drop table tenant_domains;
drop table tenants;
alter default privileges in schema public
  revoke select, insert, update, delete on tables from praxis_app, praxis_platform;
drop procedure apply_tenant_policy(regclass);
drop function set_updated_at();
drop function current_tenant_id();
