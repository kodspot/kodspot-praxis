-- migrate:up

-- Phase 2 (J2): the catalogue. Units with conversions, ingredients with aliases, dishes with their
-- default lines. DATA_MODEL.md section 4 (Catalogue). Every college has its own catalogue; default
-- units are added by code (syncDefaultUnits after migrations, and when a college is created).

create table units (
  id uuid primary key default uuidv7(),
  tenant_id uuid not null default current_tenant_id() references tenants (id),
  code text not null check (code ~ '^[a-z][a-z0-9_]{0,15}$'),
  name text not null check (length(name) between 1 and 40),
  dimension text not null check (dimension in ('mass', 'volume', 'count')),
  -- How many of the dimension's base unit (g, ml, piece) one of this unit is.
  to_base_factor numeric(14, 6) not null check (to_base_factor > 0),
  created_at timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, code)
);
call apply_tenant_policy('units');

create table ingredients (
  id uuid primary key default uuidv7(),
  tenant_id uuid not null default current_tenant_id() references tenants (id),
  name text not null check (length(name) between 1 and 120),
  -- Lower case, trimmed, single spaces: the form that duplicates and searches compare.
  normalized_name text not null check (length(normalized_name) between 1 and 120),
  -- Other names for it, normalized the same way, such as "jeera" for cumin seeds.
  aliases text[] not null default '{}' check (cardinality(aliases) <= 20),
  default_unit_id uuid not null,
  category text check (length(category) between 1 and 60),
  status text not null default 'active' check (status in ('active', 'archived')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, normalized_name),
  foreign key (tenant_id, default_unit_id) references units (tenant_id, id)
);
create index ingredients_aliases on ingredients using gin (aliases);
create trigger set_updated_at before update on ingredients
  for each row execute function set_updated_at();
call apply_tenant_policy('ingredients');

create table dishes (
  id uuid primary key default uuidv7(),
  tenant_id uuid not null default current_tenant_id() references tenants (id),
  code text not null check (code ~ '^[A-Za-z0-9-]{1,20}$'),
  name text not null check (length(name) between 1 and 120),
  base_pax smallint not null check (base_pax between 1 and 500),
  cooking_time_min smallint check (cooking_time_min between 0 and 1440),
  temperature_c smallint check (temperature_c between -40 and 400),
  portion_size numeric(10, 2) check (portion_size > 0),
  portion_unit_id uuid,
  status text not null default 'active' check (status in ('active', 'archived')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, code),
  foreign key (tenant_id, portion_unit_id) references units (tenant_id, id),
  check ((portion_size is null) = (portion_unit_id is null))
);
create trigger set_updated_at before update on dishes
  for each row execute function set_updated_at();
call apply_tenant_policy('dishes');

-- A dish's default lines. Records copy them when made (Phase 4), so editing a dish never changes a
-- student's record (J2.4). Lines are replaced as a whole when a dish is edited.
create table dish_ingredients (
  id uuid primary key default uuidv7(),
  tenant_id uuid not null default current_tenant_id() references tenants (id),
  dish_id uuid not null,
  ingredient_id uuid not null,
  quantity numeric(12, 3) not null check (quantity > 0),
  unit_id uuid not null,
  mise_en_place text check (length(mise_en_place) between 1 and 200),
  position smallint not null check (position between 0 and 199),
  unique (tenant_id, id),
  unique (tenant_id, dish_id, position),
  foreign key (tenant_id, dish_id) references dishes (tenant_id, id) on delete cascade,
  foreign key (tenant_id, ingredient_id) references ingredients (tenant_id, id),
  foreign key (tenant_id, unit_id) references units (tenant_id, id)
);
create index dish_ingredients_ingredient on dish_ingredients (tenant_id, ingredient_id);
call apply_tenant_policy('dish_ingredients');

-- Bookkeeping for bulk imports (J2.6): what was run, on which file, with what result.
create table import_runs (
  id uuid primary key default uuidv7(),
  tenant_id uuid not null default current_tenant_id() references tenants (id),
  kind text not null check (kind in ('catalogue')),
  file_sha256 bytea not null check (length(file_sha256) = 32),
  status text not null check (status in ('dry_run', 'done', 'failed')),
  stats jsonb not null default '{}',
  -- Row numbers and messages. Catalogue files hold no personal data.
  errors jsonb not null default '[]',
  -- The person who ran it; null when run from the super-admin tools.
  started_by uuid,
  created_at timestamptz not null default now(),
  unique (tenant_id, id),
  foreign key (tenant_id, started_by) references users (tenant_id, id)
);
call apply_tenant_policy('import_runs');

-- migrate:down
drop table import_runs;
drop table dish_ingredients;
drop table dishes;
drop table ingredients;
drop table units;
