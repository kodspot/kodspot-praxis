-- migrate:up

-- A student on a new phone asks to mark attendance from it (Kishan, 15 Dec 2026): the request holds
-- the new phone's public key, so the principal or a professor of the student's batch who approves
-- it sets up exactly the phone that asked. One open request per student; a newer one replaces it.
create table device_change_requests (
  id uuid primary key default uuidv7(),
  tenant_id uuid not null default current_tenant_id() references tenants (id),
  user_id uuid not null,
  public_key jsonb not null,
  key_thumbprint text not null check (key_thumbprint ~ '^[A-Za-z0-9_-]{43}$'),
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'declined', 'replaced')),
  requested_at timestamptz not null default now(),
  decided_by uuid,
  decided_at timestamptz,
  updated_at timestamptz not null default now(),
  unique (tenant_id, id),
  foreign key (tenant_id, user_id) references users (tenant_id, id),
  foreign key (tenant_id, decided_by) references users (tenant_id, id),
  check ((status = 'pending') = (decided_at is null))
);
create unique index device_change_requests_one_open
  on device_change_requests (tenant_id, user_id) where status = 'pending';
call apply_tenant_policy('device_change_requests');
create trigger set_updated_at before update on device_change_requests
  for each row execute function set_updated_at();

-- Staff hear of a request, and the student of the answer, in their inbox and by push.
alter table notifications drop constraint notifications_type_check;
alter table notifications add constraint notifications_type_check
  check (type in ('record_reviewed', 'record_returned', 'export_ready', 'export_failed',
    'announcement', 'rights_raised', 'rights_updated', 'rights_due', 'retention_warning',
    'device_change_requested', 'device_change_decided'));

-- migrate:down
delete from notifications where type in ('device_change_requested', 'device_change_decided');
alter table notifications drop constraint notifications_type_check;
alter table notifications add constraint notifications_type_check
  check (type in ('record_reviewed', 'record_returned', 'export_ready', 'export_failed',
    'announcement', 'rights_raised', 'rights_updated', 'rights_due', 'retention_warning'));
drop table device_change_requests;
