-- migrate:up

-- Phase 3 (J3): lab sessions and syllabus dishes. DATA_MODEL.md sections 4 (Syllabus) and 5
-- (Sessions and records). A session is one class activity for one batch on one day.

-- The dishes a subject covers. A session that allows another dish lets students pick from these.
create table syllabus_items (
  id uuid primary key default uuidv7(),
  tenant_id uuid not null default current_tenant_id() references tenants (id),
  subject_id uuid not null,
  dish_id uuid not null,
  position smallint not null check (position between 0 and 499),
  unique (tenant_id, id),
  unique (tenant_id, subject_id, dish_id),
  foreign key (tenant_id, subject_id) references subjects (tenant_id, id) on delete cascade,
  foreign key (tenant_id, dish_id) references dishes (tenant_id, id)
);
call apply_tenant_policy('syllabus_items');

create table activity_sessions (
  id uuid primary key default uuidv7(),
  tenant_id uuid not null default current_tenant_id() references tenants (id),
  kind text not null check (kind in ('kitchen_lab', 'outside_activity')),
  batch_id uuid not null,
  subject_id uuid,
  -- The batch's term that covers the day, when one is set up.
  term_id uuid,
  -- The day in the college's time zone, and the start as an instant.
  scheduled_on date not null,
  starts_at timestamptz not null,
  upload_window_minutes smallint not null default 180
    check (upload_window_minutes between 30 and 1440),
  allow_alternate_dish boolean not null default false,
  copied_from_session_id uuid,
  status text not null default 'open' check (status in ('draft', 'open', 'closed', 'archived')),
  created_by uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, id),
  foreign key (tenant_id, batch_id) references batches (tenant_id, id),
  foreign key (tenant_id, subject_id) references subjects (tenant_id, id),
  foreign key (tenant_id, term_id) references terms (tenant_id, id),
  foreign key (tenant_id, copied_from_session_id) references activity_sessions (tenant_id, id),
  foreign key (tenant_id, created_by) references users (tenant_id, id),
  -- Students pick another dish from the subject's syllabus, so there must be a subject.
  check (not allow_alternate_dish or subject_id is not null)
);
create index activity_sessions_batch_day on activity_sessions (tenant_id, batch_id, scheduled_on);
create index activity_sessions_day on activity_sessions (tenant_id, scheduled_on);
create trigger set_updated_at before update on activity_sessions
  for each row execute function set_updated_at();
call apply_tenant_policy('activity_sessions');

-- The session's menu. Replaced as a whole when the session is edited.
create table session_items (
  id uuid primary key default uuidv7(),
  tenant_id uuid not null default current_tenant_id() references tenants (id),
  session_id uuid not null,
  dish_id uuid not null,
  position smallint not null check (position between 0 and 5),
  unique (tenant_id, id),
  unique (tenant_id, session_id, dish_id),
  unique (tenant_id, session_id, position),
  foreign key (tenant_id, session_id) references activity_sessions (tenant_id, id)
    on delete cascade,
  foreign key (tenant_id, dish_id) references dishes (tenant_id, id)
);
call apply_tenant_policy('session_items');

-- migrate:down
drop table session_items;
drop table activity_sessions;
drop table syllabus_items;
