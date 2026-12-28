-- migrate:up

-- What the practicals used, when something changes after the fact (audit of 24 Dec 2026; ADR-0033).

-- A7: a sheet that comes in after a count of the shelf. The count already took in the food that
-- left, so the practical's usage is recorded and, beside it, the count's share of it: a `count`
-- entry of the opposite quantity and value, made by no person, that names the practical and, in
-- its reason, the count. The stock and its value stay as the count left them, and what the
-- practical used (its `used` entries) is still whole.
alter table stock_entries
  drop constraint stock_entries_by_check,
  drop constraint stock_entries_used_check,
  -- Only what follows a practical's sheets is made by no person.
  add constraint stock_entries_by_check check ((created_by is null) = (session_id is not null)),
  -- A practical is named whole (its session, dish and team), or not at all.
  add constraint stock_entries_practical_check
    check ((session_id is null) = (dish_id is null) and (session_id is null) = (team_no is null)),
  -- What a practical used always names it; a count's share of it names it and says which count.
  add constraint stock_entries_used_check
    check ((kind = 'used' and session_id is not null)
           or (kind = 'count' and (session_id is null or reason is not null))
           or (kind not in ('used', 'count') and session_id is null));

-- A17: a team that lost a counted sheet when its student was erased keeps what the stores recorded
-- for it, since its usage can no longer be worked out from its sheets: no later count of its
-- sheets changes it, and no new team takes its number. Written by the erasure; it names the
-- practical, the dish and the team's number, never a person.
create table kept_team_usage (
  tenant_id uuid not null default current_tenant_id() references tenants (id),
  session_id uuid not null,
  dish_id uuid not null,
  team_no smallint not null,
  created_at timestamptz not null default now(),
  primary key (tenant_id, session_id, dish_id, team_no),
  foreign key (tenant_id, session_id) references activity_sessions (tenant_id, id),
  foreign key (tenant_id, dish_id) references dishes (tenant_id, id)
);
call apply_tenant_policy('kept_team_usage');
revoke update on kept_team_usage from praxis_app;

-- migrate:down
-- The kept shares of erased students go, but the used entries made from them stay: after a down,
-- count every shelf that had one again.
drop table kept_team_usage;
delete from stock_entries where kind = 'count' and session_id is not null;
alter table stock_entries
  drop constraint stock_entries_used_check,
  drop constraint stock_entries_practical_check,
  drop constraint stock_entries_by_check,
  add constraint stock_entries_used_check
    check ((kind = 'used') = (session_id is not null and dish_id is not null and team_no is not null)),
  add constraint stock_entries_by_check check ((kind = 'used') = (created_by is null));
