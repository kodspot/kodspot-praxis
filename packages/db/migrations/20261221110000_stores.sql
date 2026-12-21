-- migrate:up

-- A college's stores (Phase 21b; Kishan, 21 Dec 2026): where ingredients are kept, who manages
-- each, and which store a lab's practicals draw from. One store is the default: a lab with no
-- store of its own, and a practical with no lab, use it. A store is archived, never deleted.
create table stores (
  id uuid primary key default uuidv7(),
  tenant_id uuid not null default current_tenant_id() references tenants (id),
  name text not null check (length(name) between 1 and 80),
  is_default boolean not null default false,
  status text not null default 'active' check (status in ('active', 'archived')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, id),
  -- The default store is always in use.
  check (not is_default or status = 'active')
);
create unique index stores_one_default on stores (tenant_id) where is_default;
create unique index stores_name on stores (tenant_id, lower(name)) where status = 'active';
call apply_tenant_policy('stores');
create trigger set_updated_at before update on stores
  for each row execute function set_updated_at();

-- Who manages a store, beside the principal: any number of people per store.
create table store_managers (
  id uuid primary key default uuidv7(),
  tenant_id uuid not null default current_tenant_id() references tenants (id),
  store_id uuid not null,
  user_id uuid not null,
  added_by uuid not null,
  created_at timestamptz not null default now(),
  unique (tenant_id, store_id, user_id),
  foreign key (tenant_id, store_id) references stores (tenant_id, id) on delete cascade,
  foreign key (tenant_id, user_id) references users (tenant_id, id),
  foreign key (tenant_id, added_by) references users (tenant_id, id)
);
create index store_managers_user on store_managers (tenant_id, user_id);
call apply_tenant_policy('store_managers');

-- The store a lab's practicals draw from; null, the college's default store.
alter table labs add column store_id uuid;
alter table labs add constraint labs_store_fkey
  foreign key (tenant_id, store_id) references stores (tenant_id, id);

-- The Stores Manager role, for every college there already is: a college gets its roles when it is
-- made, so one made before today has no such role to give. (The role's permissions are synced
-- after the migrations, as for every role.)
insert into roles (tenant_id, key, name, is_system)
select t.tenant_id, 'stores_manager', 'Stores Manager', true
from (select distinct tenant_id from roles where key = 'principal' and is_system) t
where not exists (
  select 1 from roles r where r.tenant_id = t.tenant_id and r.key = 'stores_manager'
);

-- migrate:down
delete from user_roles where role_id in (select id from roles where key = 'stores_manager' and is_system);
delete from roles where key = 'stores_manager' and is_system;
alter table labs drop column store_id;
drop table store_managers;
drop table stores;
