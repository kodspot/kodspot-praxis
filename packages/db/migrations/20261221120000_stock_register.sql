-- migrate:up

-- A store's register (Phase 21c; Kishan, 21 Dec 2026): what came in, what was wasted, what a count
-- found. Every change of stock is one entry, only ever added; a mistake is put right by a
-- correction entry, so the history always adds up. The stock of an ingredient in a store is the
-- sum of its entries, in the ingredient's base unit (grams, millilitres or pieces), and its value
-- the sum of their values, in paise. The practicals' usage joins with Phase 21d.

-- One delivery: the bill it came with. Optional details, as a small college may have no bill.
create table stock_bills (
  id uuid primary key default uuidv7(),
  tenant_id uuid not null default current_tenant_id() references tenants (id),
  store_id uuid not null,
  received_on date not null,
  supplier text check (length(supplier) between 1 and 120),
  bill_no text check (length(bill_no) between 1 and 60),
  created_by uuid not null,
  created_at timestamptz not null default now(),
  unique (tenant_id, id),
  foreign key (tenant_id, store_id) references stores (tenant_id, id),
  foreign key (tenant_id, created_by) references users (tenant_id, id)
);
call apply_tenant_policy('stock_bills');
revoke update, delete on stock_bills from praxis_app;

create table stock_entries (
  id uuid primary key default uuidv7(),
  tenant_id uuid not null default current_tenant_id() references tenants (id),
  store_id uuid not null,
  ingredient_id uuid not null,
  kind text not null check (kind in ('received', 'wastage', 'count', 'correction')),
  -- The change of stock, signed, in the ingredient's base unit.
  quantity numeric(14, 3) not null,
  -- The change of the stock's value, signed, in paise: what was paid for a delivery, the
  -- weighted average for anything going out.
  value_paise bigint not null,
  -- As the person typed it: "2 kg", and for a delivery what the line cost.
  entered_quantity numeric(12, 3),
  entered_unit_id uuid,
  price_paise bigint check (price_paise between 0 and 1000000000),
  bill_id uuid,
  -- A correction says which entry it undoes; an entry is undone at most once.
  corrects_id uuid,
  reason text check (length(reason) between 1 and 300),
  created_by uuid not null,
  created_at timestamptz not null default now(),
  unique (tenant_id, id),
  foreign key (tenant_id, store_id) references stores (tenant_id, id),
  foreign key (tenant_id, ingredient_id) references ingredients (tenant_id, id),
  foreign key (tenant_id, entered_unit_id) references units (tenant_id, id),
  foreign key (tenant_id, bill_id) references stock_bills (tenant_id, id),
  foreign key (tenant_id, corrects_id) references stock_entries (tenant_id, id),
  foreign key (tenant_id, created_by) references users (tenant_id, id),
  check (kind <> 'received' or (quantity > 0 and price_paise is not null and bill_id is not null)),
  check (kind <> 'wastage' or (quantity < 0 and reason is not null)),
  check (kind <> 'correction' or (corrects_id is not null and reason is not null)),
  check ((kind = 'correction') = (corrects_id is not null))
);
create index stock_entries_item on stock_entries (tenant_id, store_id, ingredient_id, created_at);
create unique index stock_entries_corrected_once on stock_entries (tenant_id, corrects_id)
  where corrects_id is not null;
call apply_tenant_policy('stock_entries');
revoke update, delete on stock_entries from praxis_app;

-- The register is append-only for the app. Refreshing a demo college (demo:reset) is the one time
-- it goes: only in the current college, and only a demo one. The owner bypasses row-level
-- security, so the function scopes itself.
create function clear_demo_stock() returns integer
  language plpgsql security definer
  set search_path = public, pg_temp
  as $$
declare
  removed integer;
begin
  if not exists (select 1 from tenants where id = current_tenant_id() and slug like '%demo') then
    raise exception 'clear_demo_stock: only a demo college';
  end if;
  delete from stock_entries where tenant_id = current_tenant_id();
  get diagnostics removed = row_count;
  delete from stock_bills where tenant_id = current_tenant_id();
  return removed;
end $$;
revoke execute on function clear_demo_stock() from public;
grant execute on function clear_demo_stock() to praxis_app;

-- migrate:down
drop function clear_demo_stock();
drop table stock_entries;
drop table stock_bills;
