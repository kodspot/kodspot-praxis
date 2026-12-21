-- migrate:up

-- What the practicals used (Phase 21d; Kishan, 21 Dec 2026). When a sheet is submitted, its team's
-- usage is worked out again: for each ingredient, the middle value of the team's submitted sheets,
-- in the ingredient's base unit. The difference from what was already recorded for that team is
-- one new `used` entry, so the register still only grows and a resubmitted sheet replaces its
-- earlier usage. A `used` entry names the practical, the dish and the team, never a person: the
-- Stores Manager sees no students.
alter table stock_entries
  add column session_id uuid,
  add column dish_id uuid,
  add column team_no smallint,
  alter column created_by drop not null,
  drop constraint stock_entries_kind_check,
  add constraint stock_entries_kind_check
    check (kind in ('received', 'wastage', 'count', 'correction', 'used')),
  add constraint stock_entries_used_check
    check ((kind = 'used') = (session_id is not null and dish_id is not null and team_no is not null)),
  add constraint stock_entries_by_check check ((kind = 'used') = (created_by is null)),
  add constraint stock_entries_session_fkey
    foreign key (tenant_id, session_id) references activity_sessions (tenant_id, id),
  add constraint stock_entries_dish_fkey
    foreign key (tenant_id, dish_id) references dishes (tenant_id, id);
create index stock_entries_team on stock_entries (tenant_id, session_id, dish_id, team_no)
  where kind = 'used';

-- How an ingredient kept by weight is used by the piece or the spoon (Phase 21d): "1 piece of onion
-- is 100 g". `factor` is the ingredient's own base unit (g, ml or a piece) in one base unit of the
-- other kind (one piece, one ml, one g). Set by whoever keeps a store; one per ingredient and kind.
create table ingredient_conversions (
  id uuid primary key default uuidv7(),
  tenant_id uuid not null default current_tenant_id() references tenants (id),
  ingredient_id uuid not null,
  from_dimension text not null check (from_dimension in ('mass', 'volume', 'count')),
  factor numeric(14, 6) not null check (factor > 0 and factor <= 100000),
  set_by uuid not null,
  updated_at timestamptz not null default now(),
  unique (tenant_id, ingredient_id, from_dimension),
  foreign key (tenant_id, ingredient_id) references ingredients (tenant_id, id),
  foreign key (tenant_id, set_by) references users (tenant_id, id)
);
call apply_tenant_policy('ingredient_conversions');
create trigger set_updated_at before update on ingredient_conversions
  for each row execute function set_updated_at();

-- migrate:down
drop table ingredient_conversions;
delete from stock_entries where kind = 'used';
drop index stock_entries_team;
alter table stock_entries
  drop constraint stock_entries_dish_fkey,
  drop constraint stock_entries_session_fkey,
  drop constraint stock_entries_by_check,
  drop constraint stock_entries_used_check,
  drop constraint stock_entries_kind_check,
  add constraint stock_entries_kind_check
    check (kind in ('received', 'wastage', 'count', 'correction')),
  alter column created_by set not null,
  drop column team_no,
  drop column dish_id,
  drop column session_id;
