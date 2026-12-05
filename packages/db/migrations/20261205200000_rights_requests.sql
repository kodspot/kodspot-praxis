-- migrate:up

-- Phase 13: rights requests (PRIVACY.md section 6, DATA_MODEL.md section 4).

-- A person's request to see, correct or erase their data, or a grievance. Raised by the person, or
-- by the principal on their behalf (say, for a parent). Answered within 90 days (Rule 14(3)): the
-- principal is warned at 60 and at 80. Kept a year after it is resolved or rejected, as the record
-- that it was answered; erasing the person keeps it, pointing at their tombstone.
create table rights_requests (
  id uuid primary key default uuidv7(),
  tenant_id uuid not null default current_tenant_id() references tenants (id),
  user_id uuid not null,
  raised_by uuid not null,
  type text not null check (type in ('access', 'correction', 'erasure', 'grievance')),
  details text not null check (length(details) between 10 and 2000),
  status text not null default 'open'
    check (status in ('open', 'in_progress', 'resolved', 'rejected')),
  due_at timestamptz not null,
  -- The last overdue warning sent to the principal: 0 (none yet), 60 or 80 days.
  warned_days smallint not null default 0 check (warned_days in (0, 60, 80)),
  handled_by uuid,
  resolution text check (length(resolution) between 3 and 2000),
  resolved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, id),
  -- Closed means answered: when, and what was done.
  check ((status in ('resolved', 'rejected')) = (resolved_at is not null and resolution is not null)),
  foreign key (tenant_id, user_id) references users (tenant_id, id),
  foreign key (tenant_id, raised_by) references users (tenant_id, id),
  foreign key (tenant_id, handled_by) references users (tenant_id, id)
);
create index rights_requests_person on rights_requests (tenant_id, user_id, created_at);
create index rights_requests_open on rights_requests (tenant_id, status, due_at);
create trigger set_updated_at before update on rights_requests
  for each row execute function set_updated_at();
call apply_tenant_policy('rights_requests');

-- The person is told when their request moves; the principal when one is raised or nears its date.
alter table notifications drop constraint notifications_type_check;
alter table notifications add constraint notifications_type_check
  check (type in ('record_reviewed', 'record_returned', 'export_ready', 'export_failed',
    'announcement', 'rights_raised', 'rights_updated', 'rights_due'));

-- migrate:down
delete from notifications where type in ('rights_raised', 'rights_updated', 'rights_due');
alter table notifications drop constraint notifications_type_check;
alter table notifications add constraint notifications_type_check
  check (type in ('record_reviewed', 'record_returned', 'export_ready', 'export_failed',
    'announcement'));
drop table if exists rights_requests;
