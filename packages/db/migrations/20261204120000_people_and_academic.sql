-- migrate:up

-- Phase 1 (J1): the college's academic structure, batch membership with history, invites and
-- the delivery record of emails. DATA_MODEL.md sections 4 and 8.

create table programmes (
  id uuid primary key default uuidv7(),
  tenant_id uuid not null default current_tenant_id() references tenants (id),
  name text not null check (length(name) between 1 and 120),
  code text not null check (code ~ '^[A-Za-z0-9-]{1,20}$'),
  duration_semesters smallint not null check (duration_semesters between 1 and 12),
  status text not null default 'active' check (status in ('active', 'archived')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, code)
);
create trigger set_updated_at before update on programmes
  for each row execute function set_updated_at();
call apply_tenant_policy('programmes');

create table batches (
  id uuid primary key default uuidv7(),
  tenant_id uuid not null default current_tenant_id() references tenants (id),
  programme_id uuid not null,
  name text not null check (length(name) between 1 and 80),
  start_year smallint not null check (start_year between 2000 and 2100),
  course_ends_on date not null,
  status text not null default 'active' check (status in ('active', 'archived')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, programme_id, name),
  foreign key (tenant_id, programme_id) references programmes (tenant_id, id)
);
create trigger set_updated_at before update on batches
  for each row execute function set_updated_at();
call apply_tenant_policy('batches');

create table terms (
  id uuid primary key default uuidv7(),
  tenant_id uuid not null default current_tenant_id() references tenants (id),
  batch_id uuid not null,
  semester_no smallint not null check (semester_no between 1 and 12),
  starts_on date not null,
  ends_on date not null,
  unique (tenant_id, id),
  unique (tenant_id, batch_id, semester_no),
  foreign key (tenant_id, batch_id) references batches (tenant_id, id),
  check (ends_on > starts_on)
);
call apply_tenant_policy('terms');

create table subjects (
  id uuid primary key default uuidv7(),
  tenant_id uuid not null default current_tenant_id() references tenants (id),
  programme_id uuid not null,
  semester_no smallint not null check (semester_no between 1 and 12),
  code text not null check (code ~ '^[A-Za-z0-9-]{1,20}$'),
  name text not null check (length(name) between 1 and 120),
  status text not null default 'active' check (status in ('active', 'archived')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, programme_id, code),
  foreign key (tenant_id, programme_id) references programmes (tenant_id, id)
);
create trigger set_updated_at before update on subjects
  for each row execute function set_updated_at();
call apply_tenant_policy('subjects');

-- Who belongs to a batch. Changing a student's batch closes the old row (left_on) and opens a new
-- one, so the history is kept (J1.4).
create table batch_members (
  id uuid primary key default uuidv7(),
  tenant_id uuid not null default current_tenant_id() references tenants (id),
  batch_id uuid not null,
  user_id uuid not null,
  member_kind text not null check (member_kind in ('student', 'faculty')),
  subject_id uuid,
  joined_on date not null default current_date,
  left_on date,
  created_at timestamptz not null default now(),
  unique (tenant_id, id),
  foreign key (tenant_id, batch_id) references batches (tenant_id, id),
  foreign key (tenant_id, user_id) references users (tenant_id, id) on delete cascade,
  foreign key (tenant_id, subject_id) references subjects (tenant_id, id),
  check (left_on is null or left_on >= joined_on)
);
-- A student is in at most one batch at a time.
create unique index batch_members_one_current_batch on batch_members (tenant_id, user_id)
  where member_kind = 'student' and left_on is null;
create index batch_members_current on batch_members (tenant_id, batch_id) where left_on is null;
call apply_tenant_policy('batch_members');

-- A single-use invite link (J1.2). Only a hash of the token is stored.
create table invites (
  id uuid primary key default uuidv7(),
  tenant_id uuid not null default current_tenant_id() references tenants (id),
  user_id uuid not null,
  token_hash bytea not null unique check (length(token_hash) = 32),
  expires_at timestamptz not null,
  used_at timestamptz,
  created_by uuid not null,
  created_at timestamptz not null default now(),
  unique (tenant_id, id),
  foreign key (tenant_id, user_id) references users (tenant_id, id) on delete cascade,
  foreign key (tenant_id, created_by) references users (tenant_id, id)
);
create index invites_user on invites (tenant_id, user_id);
call apply_tenant_policy('invites');

-- Delivery state of each email. No body is stored.
create table email_messages (
  id uuid primary key default uuidv7(),
  tenant_id uuid not null default current_tenant_id() references tenants (id),
  user_id uuid,
  -- Who asked for it (for an invite, who invited); null for mail the system sends by itself.
  requested_by uuid,
  template text not null check (template ~ '^[a-z_]+$'),
  status text not null default 'queued'
    check (status in ('queued', 'sent', 'failed', 'bounced', 'complained')),
  provider_message_id text,
  error text check (length(error) <= 500),
  sent_at timestamptz,
  bounced_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, id),
  foreign key (tenant_id, user_id) references users (tenant_id, id),
  foreign key (tenant_id, requested_by) references users (tenant_id, id)
);
create index email_messages_user on email_messages (tenant_id, user_id);
create trigger set_updated_at before update on email_messages
  for each row execute function set_updated_at();
call apply_tenant_policy('email_messages');

-- migrate:down
drop table email_messages;
drop table invites;
drop table batch_members;
drop table subjects;
drop table terms;
drop table batches;
drop table programmes;
