-- migrate:up

-- Phase 7 (J8): a student's journal export, the records in it, and the inbox entries that say it
-- is ready or failed. The file itself is a media row of kind pdf_export (ADR-0017), kept 30 days.
create table pdf_exports (
  id uuid primary key default uuidv7(),
  tenant_id uuid not null default current_tenant_id() references tenants (id),
  user_id uuid not null,
  template_key text not null check (template_key in ('mise', 'pass', 'glasshouse')),
  options jsonb not null default '{}'::jsonb,
  status text not null default 'queued'
    check (status in ('queued', 'rendering', 'ready', 'failed', 'expired')),
  media_id uuid,
  sha256 bytea check (length(sha256) = 32),
  page_count integer check (page_count > 0),
  byte_size bigint check (byte_size > 0),
  -- Why it failed, in words the student can act on. Never a stack trace.
  error text check (length(error) <= 300),
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, id),
  foreign key (tenant_id, user_id) references users (tenant_id, id),
  foreign key (tenant_id, media_id) references media (tenant_id, id),
  check ((status = 'ready') = (media_id is not null and expires_at is not null))
);
create index pdf_exports_user on pdf_exports (tenant_id, user_id, created_at desc);
create trigger set_updated_at before update on pdf_exports
  for each row execute function set_updated_at();
call apply_tenant_policy('pdf_exports');

create table pdf_export_items (
  tenant_id uuid not null default current_tenant_id() references tenants (id),
  export_id uuid not null,
  record_id uuid not null,
  position smallint not null check (position between 0 and 99),
  primary key (tenant_id, export_id, record_id),
  unique (tenant_id, export_id, position),
  foreign key (tenant_id, export_id) references pdf_exports (tenant_id, id) on delete cascade,
  foreign key (tenant_id, record_id) references work_records (tenant_id, id) on delete cascade
);
call apply_tenant_policy('pdf_export_items');

alter table notifications drop constraint notifications_type_check;
alter table notifications add constraint notifications_type_check
  check (type in ('record_reviewed', 'record_returned', 'export_ready', 'export_failed'));

-- migrate:down
delete from notifications where type in ('export_ready', 'export_failed');
alter table notifications drop constraint notifications_type_check;
alter table notifications add constraint notifications_type_check
  check (type in ('record_reviewed', 'record_returned'));
drop table pdf_export_items;
drop table pdf_exports;
