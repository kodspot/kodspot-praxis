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
  -- Once paired: the device's token (hashed).
  token_hash bytea unique,
  created_by uuid not null,
  created_at timestamptz not null default now(),
  paired_at timestamptz,
  last_seen_at timestamptz,
  revoked_at timestamptz,
  updated_at timestamptz not null default now(),
  unique (tenant_id, id),
  foreign key (tenant_id, lab_id) references labs (tenant_id, id),
  foreign key (tenant_id, created_by) references users (tenant_id, id),
  check (revoked_at is null or token_hash is null)
);
create index lab_screens_lab on lab_screens (tenant_id, lab_id);
call apply_tenant_policy('lab_screens');
create trigger set_updated_at before update on lab_screens
  for each row execute function set_updated_at();

-- migrate:down
drop table lab_screens;
