-- migrate:up

-- Phase 10 (J9): sharing a dish. DATA_MODEL.md section 4 (Showcase, exports, sharing).

-- One share, logged when the student's phone reports the picture shared or saved (J9.5). The
-- caption is never stored, and the picture is made on request and not kept. The platform is
-- checked against the platform rules in packages/shared (data), so a new one needs no migration.
create table share_events (
  id uuid primary key default uuidv7(),
  tenant_id uuid not null default current_tenant_id() references tenants (id),
  user_id uuid not null,
  record_id uuid not null,
  platform text not null check (platform ~ '^[a-z_]{1,40}$'),
  template_key text not null check (template_key in ('mise', 'pass', 'glasshouse')),
  method text not null check (method in ('native', 'download')),
  -- Whether the student chose to show their name on the picture.
  with_name boolean not null,
  created_at timestamptz not null default now(),
  unique (tenant_id, id),
  foreign key (tenant_id, user_id) references users (tenant_id, id) on delete cascade,
  foreign key (tenant_id, record_id) references work_records (tenant_id, id) on delete cascade
);
create index share_events_user on share_events (tenant_id, user_id, created_at desc);
call apply_tenant_policy('share_events');

-- migrate:down
drop table share_events;
