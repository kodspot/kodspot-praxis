-- migrate:up

-- Every permission key the code knows (ADR-0003). Global: no tenant_id. Synced from
-- packages/shared after migrations. The app role may only read it.
create table permissions (
  key text primary key check (key ~ '^[a-z][a-z_]*(\.[a-z][a-z_]*)+$'),
  module text not null,
  description text not null
);
revoke insert, update, delete on permissions from praxis_app;

-- Roles per college: principal, professor, student, later more.
create table roles (
  id uuid primary key default uuidv7(),
  tenant_id uuid not null default current_tenant_id() references tenants (id),
  key text not null check (key ~ '^[a-z][a-z_]{1,39}$'),
  name text not null check (length(name) between 1 and 60),
  is_system boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, key)
);
create trigger set_updated_at before update on roles
  for each row execute function set_updated_at();
call apply_tenant_policy('roles');

create table role_permissions (
  tenant_id uuid not null default current_tenant_id() references tenants (id),
  role_id uuid not null,
  permission_key text not null references permissions (key),
  primary key (tenant_id, role_id, permission_key),
  foreign key (tenant_id, role_id) references roles (tenant_id, id) on delete cascade
);
call apply_tenant_policy('role_permissions');

-- Who holds which role, optionally scoped (for example to one batch) and optionally until a date.
create table user_roles (
  id uuid primary key default uuidv7(),
  tenant_id uuid not null default current_tenant_id() references tenants (id),
  user_id uuid not null,
  role_id uuid not null,
  scope_type text check (scope_type in ('batch')),
  scope_id uuid,
  valid_until timestamptz,
  created_at timestamptz not null default now(),
  unique (tenant_id, id),
  unique nulls not distinct (tenant_id, user_id, role_id, scope_type, scope_id),
  foreign key (tenant_id, user_id) references users (tenant_id, id) on delete cascade,
  foreign key (tenant_id, role_id) references roles (tenant_id, id),
  check ((scope_type is null) = (scope_id is null))
);
call apply_tenant_policy('user_roles');

-- Per-person allow or deny on one permission, such as catalogue editing for one professor.
create table user_permission_grants (
  id uuid primary key default uuidv7(),
  tenant_id uuid not null default current_tenant_id() references tenants (id),
  user_id uuid not null,
  permission_key text not null references permissions (key),
  effect text not null check (effect in ('allow', 'deny')),
  granted_by uuid not null,
  valid_until timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  unique (tenant_id, id),
  foreign key (tenant_id, user_id) references users (tenant_id, id) on delete cascade,
  foreign key (tenant_id, granted_by) references users (tenant_id, id)
);
create index user_permission_grants_user on user_permission_grants (tenant_id, user_id);
call apply_tenant_policy('user_permission_grants');

-- migrate:down
drop table user_permission_grants;
drop table user_roles;
drop table role_permissions;
drop table roles;
drop table permissions;
