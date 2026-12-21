-- migrate:up

-- The least a store should keep of an ingredient (Phase 21e; Kishan, 21 Dec 2026): below it, the
-- Stores screen marks the ingredient low. In the ingredient's base unit; one per store and
-- ingredient, set by whoever keeps the store.
create table store_items (
  id uuid primary key default uuidv7(),
  tenant_id uuid not null default current_tenant_id() references tenants (id),
  store_id uuid not null,
  ingredient_id uuid not null,
  min_quantity numeric(14, 3) not null check (min_quantity > 0),
  set_by uuid not null,
  updated_at timestamptz not null default now(),
  unique (tenant_id, store_id, ingredient_id),
  foreign key (tenant_id, store_id) references stores (tenant_id, id),
  foreign key (tenant_id, ingredient_id) references ingredients (tenant_id, id),
  foreign key (tenant_id, set_by) references users (tenant_id, id)
);
call apply_tenant_policy('store_items');
create trigger set_updated_at before update on store_items
  for each row execute function set_updated_at();

-- migrate:down
drop table store_items;
