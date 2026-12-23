-- migrate:up

-- The duties people do at a function (Phase 23b; Kishan, 24 Dec 2026): the college's own list,
-- kept inside Functions. A kitchen duty (chef, kitchen) is told of menu changes and sees what the
-- menu needs. Archived, never deleted: a past function keeps the duty it names.
create table function_duties (
  id uuid primary key default uuidv7(),
  tenant_id uuid not null default current_tenant_id() references tenants (id),
  name text not null check (length(name) between 1 and 60),
  is_kitchen boolean not null default false,
  position int not null default 0,
  status text not null default 'active' check (status in ('active', 'archived')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, id)
);
create unique index function_duties_name on function_duties (tenant_id, lower(name))
  where status = 'active';
call apply_tenant_policy('function_duties');
create trigger set_updated_at before update on function_duties
  for each row execute function set_updated_at();

-- Who is put on a function, staff or student, each with one duty. `seen_at` is when the person
-- last said they have read it; the planner compares it with `functions.changed_at`. The last four
-- columns are the closing (Phase 23d): whether the person worked or did not come, for how many
-- hours, and who confirmed it. Nothing here is attendance: it never counts towards a percentage.
create table function_assignments (
  id uuid primary key default uuidv7(),
  tenant_id uuid not null default current_tenant_id() references tenants (id),
  function_id uuid not null,
  user_id uuid not null,
  duty_id uuid not null,
  added_by uuid not null,
  seen_at timestamptz,
  outcome text check (outcome in ('worked', 'absent')),
  hours numeric(4, 1) check (hours between 0 and 24),
  confirmed_by uuid,
  confirmed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, function_id, user_id),
  check ((outcome is null) = (confirmed_at is null)),
  foreign key (tenant_id, function_id) references functions (tenant_id, id) on delete cascade,
  foreign key (tenant_id, user_id) references users (tenant_id, id),
  foreign key (tenant_id, duty_id) references function_duties (tenant_id, id),
  foreign key (tenant_id, added_by) references users (tenant_id, id),
  foreign key (tenant_id, confirmed_by) references users (tenant_id, id)
);
create index function_assignments_user on function_assignments (tenant_id, user_id);
call apply_tenant_policy('function_assignments');
create trigger set_updated_at before update on function_assignments
  for each row execute function set_updated_at();

-- What happened to a function's plan, newest last: a change the server wrote down ('terms': date,
-- time or venue; 'menu'; 'team', which names no one) or a short note a planner typed ('note').
-- `audience` is who reads it beside the planners: no one else, the kitchen duties, or the whole
-- team. Only added.
create table function_updates (
  id uuid primary key default uuidv7(),
  tenant_id uuid not null default current_tenant_id() references tenants (id),
  function_id uuid not null,
  kind text not null check (kind in ('terms', 'menu', 'team', 'note')),
  body text not null check (length(body) between 1 and 500),
  audience text not null default 'planners' check (audience in ('planners', 'kitchen', 'team')),
  author_id uuid,
  created_at timestamptz not null default now(),
  unique (tenant_id, id),
  foreign key (tenant_id, function_id) references functions (tenant_id, id) on delete cascade,
  foreign key (tenant_id, author_id) references users (tenant_id, id)
);
create index function_updates_function on function_updates (tenant_id, function_id, created_at);
call apply_tenant_policy('function_updates');
revoke update, delete on function_updates from praxis_app;

-- When the date, time, venue or menu last changed (what the team must read again), and how many
-- guests came (set at closing, Phase 23d).
alter table functions add column changed_at timestamptz not null default now();
alter table functions add column actual_pax int check (actual_pax between 0 and 10000);

alter table notifications drop constraint notifications_type_check;
alter table notifications add constraint notifications_type_check
  check (type in ('record_reviewed', 'record_returned', 'export_ready', 'export_failed',
    'announcement', 'rights_raised', 'rights_updated', 'rights_due', 'retention_warning',
    'device_change_requested', 'device_change_decided',
    'function_awaiting', 'function_decided', 'function_assigned', 'function_changed'));

-- migrate:down
delete from notifications where type in ('function_assigned', 'function_changed');
alter table notifications drop constraint notifications_type_check;
alter table notifications add constraint notifications_type_check
  check (type in ('record_reviewed', 'record_returned', 'export_ready', 'export_failed',
    'announcement', 'rights_raised', 'rights_updated', 'rights_due', 'retention_warning',
    'device_change_requested', 'device_change_decided',
    'function_awaiting', 'function_decided'));
alter table functions drop column actual_pax;
alter table functions drop column changed_at;
drop table function_updates;
drop table function_assignments;
drop table function_duties;
