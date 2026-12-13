-- migrate:up

-- Costing (Phase 15b; Kishan, 13 Dec 2026). Money is integer paise (DATA_MODEL rule 1).

-- The college's rate for an ingredient: a price for a pack ("₹95 for 200 g"). Rows are only ever
-- added, so earlier rates stay as history; the newest is the one in use. A sheet line copies the
-- rate it uses, so a new college rate never changes a sheet.
create table ingredient_rates (
  id uuid primary key default uuidv7(),
  tenant_id uuid not null default current_tenant_id() references tenants (id),
  ingredient_id uuid not null,
  price_paise integer not null check (price_paise between 0 and 100000000),
  pack_quantity numeric(12, 3) not null check (pack_quantity > 0 and pack_quantity <= 999999),
  pack_unit_id uuid not null,
  set_by uuid not null,
  created_at timestamptz not null default now(),
  unique (tenant_id, id),
  foreign key (tenant_id, ingredient_id) references ingredients (tenant_id, id) on delete cascade,
  foreign key (tenant_id, pack_unit_id) references units (tenant_id, id),
  foreign key (tenant_id, set_by) references users (tenant_id, id)
);
create index ingredient_rates_newest on ingredient_rates (tenant_id, ingredient_id, created_at desc);
call apply_tenant_policy('ingredient_rates');

-- A sheet line's own rate, where it came from, and its amount as last saved.
alter table record_ingredient_lines
  add column rate_price_paise integer check (rate_price_paise between 0 and 100000000),
  add column rate_quantity numeric(12, 3) check (rate_quantity > 0 and rate_quantity <= 999999),
  add column rate_unit_id uuid,
  add column rate_source text check (rate_source in ('college', 'blinkit', 'market', 'shop', 'other')),
  add column is_unpriced boolean not null default false,
  add column amount_paise integer check (amount_paise between 0 and 1000000000),
  add constraint record_ingredient_lines_tenant_id_rate_unit_id_fkey
    foreign key (tenant_id, rate_unit_id) references units (tenant_id, id),
  add constraint record_ingredient_lines_rate_whole check (
    (rate_price_paise is null) = (rate_quantity is null)
    and (rate_price_paise is null) = (rate_unit_id is null)
    and (rate_price_paise is null) = (rate_source is null)
  );

-- The costing a sheet was worked out with (COSTING_VERSION in packages/shared).
alter table work_records add column costing_version smallint not null default 1;

-- migrate:down
alter table work_records drop column costing_version;
alter table record_ingredient_lines
  drop column amount_paise,
  drop column is_unpriced,
  drop column rate_source,
  drop column rate_unit_id,
  drop column rate_quantity,
  drop column rate_price_paise;
drop table ingredient_rates;
