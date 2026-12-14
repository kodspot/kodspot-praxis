-- migrate:up

-- A lab's screen (Phase 15g; Kishan, 15 Dec 2026): a device in the lab, paired once with a code the
-- principal makes, that shows only that lab's attendance code and head count. It has no staff
-- account: its own token, kept here hashed, opens nothing else. The principal can switch it off.
create table lab_screens (
  id uuid primary key default uuidv7(),
  tenant_id uuid not null default current_tenant_id() references tenants (id),
  lab_id uuid not null,
  name text not null check (length(name) between 1 and 80),
  -- Until paired: the one-time code (hashed) and when it stops working.
  pair_code_hash bytea,
  pair_expires_at timestamptz,
  -- Once paired: the device's token (hashed). A new one is offered every minute and takes over only
  -- when the device sends it back, so a lost answer costs nothing; the one it replaced is accepted a
  -- moment more for a request already on its way. A spent token coming back means two devices hold
  -- the cookie: the screen is switched off (ADR-0026).
  token_hash bytea unique,
  prev_token_hash bytea,
  rotated_at timestamptz,
  next_token_hash bytea,
  next_offered_at timestamptz,
  -- When the current token was last used: a device that fell back to the token before it (a
  -- browser restarting from its cookie file) is a copy only while the current one is in use.
  token_used_at timestamptz,
  spent_token_hashes bytea[] not null default '{}',
  created_by uuid not null,
  created_at timestamptz not null default now(),
  paired_at timestamptz,
  last_seen_at timestamptz,
  revoked_at timestamptz,
  updated_at timestamptz not null default now(),
  unique (tenant_id, id),
  foreign key (tenant_id, lab_id) references labs (tenant_id, id),
  foreign key (tenant_id, created_by) references users (tenant_id, id),
  check (
    revoked_at is null
    or (token_hash is null and prev_token_hash is null and next_token_hash is null)
  )
);
create index lab_screens_lab on lab_screens (tenant_id, lab_id);
call apply_tenant_policy('lab_screens');
create trigger set_updated_at before update on lab_screens
  for each row execute function set_updated_at();

-- A window a lab's screen opened by itself names the screen, not a person.
alter table attendance_windows
  alter column opened_by drop not null,
  add column lab_screen_id uuid,
  add constraint attendance_windows_tenant_id_lab_screen_id_fkey
    foreign key (tenant_id, lab_screen_id) references lab_screens (tenant_id, id),
  add constraint attendance_windows_opened_by_someone
    check (opened_by is not null or lab_screen_id is not null);

-- migrate:down
-- Rollback note: a window opened by a screen takes the screen's registrant as its opener.
update attendance_windows w set opened_by = d.created_by
  from lab_screens d where d.id = w.lab_screen_id and w.opened_by is null;
alter table attendance_windows
  drop constraint attendance_windows_opened_by_someone,
  drop constraint attendance_windows_tenant_id_lab_screen_id_fkey,
  drop column lab_screen_id,
  alter column opened_by set not null;
drop table lab_screens;
