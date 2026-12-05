-- migrate:up

-- Phase 6 (J7): a professor's review of a submitted record, its parts (empty until rubrics), the
-- note when a record is returned for correction, and each person's inbox. DATA_MODEL.md section 5.

-- One review per record. Changing it after sign-off needs a re-check and a reason; the audit log
-- holds the old and new values (J7.5).
create table assessments (
  id uuid primary key default uuidv7(),
  tenant_id uuid not null default current_tenant_id() references tenants (id),
  record_id uuid not null,
  assessor_id uuid not null,
  rating smallint check (rating between 1 and 5),
  marks_awarded numeric(6, 2) check (marks_awarded >= 0),
  marks_max numeric(6, 2) check (marks_max > 0),
  feedback text not null default '' check (length(feedback) <= 4000),
  status text not null default 'draft' check (status in ('draft', 'signed_off')),
  signed_off_at timestamptz,
  signoff_name text check (length(signoff_name) between 1 and 120),
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, record_id),
  foreign key (tenant_id, record_id) references work_records (tenant_id, id),
  foreign key (tenant_id, assessor_id) references users (tenant_id, id),
  check ((marks_awarded is null) or (marks_max is not null and marks_awarded <= marks_max)),
  check ((status = 'signed_off') = (signed_off_at is not null and signoff_name is not null))
);
create trigger set_updated_at before update on assessments
  for each row execute function set_updated_at();
call apply_tenant_policy('assessments');

-- Parts of a review. Empty today; rubric rows later (DATA_MODEL.md section 9).
create table assessment_components (
  id uuid primary key default uuidv7(),
  tenant_id uuid not null default current_tenant_id() references tenants (id),
  assessment_id uuid not null,
  label text not null check (length(label) between 1 and 120),
  marks_awarded numeric(6, 2) check (marks_awarded >= 0),
  marks_max numeric(6, 2) check (marks_max > 0),
  comment text check (length(comment) <= 2000),
  position smallint not null default 0,
  created_at timestamptz not null default now(),
  unique (tenant_id, id),
  foreign key (tenant_id, assessment_id) references assessments (tenant_id, id) on delete cascade
);
call apply_tenant_policy('assessment_components');

-- Returned for correction (J7.7): back to draft, with the professor's note for the student.
alter table work_records
  add column return_note text check (length(return_note) between 1 and 2000),
  add column returned_at timestamptz;

-- Each person's inbox. A read receipt is read_at on the row. Announcements (Phase 10) add the
-- foreign key for source_announcement_id.
create table notifications (
  id uuid primary key default uuidv7(),
  tenant_id uuid not null default current_tenant_id() references tenants (id),
  user_id uuid not null,
  type text not null check (type in ('record_reviewed', 'record_returned')),
  title text not null check (length(title) between 1 and 200),
  body text not null default '' check (length(body) <= 2000),
  link text check (link ~ '^/[A-Za-z0-9/_-]{0,200}$'),
  source_announcement_id uuid,
  pushed_at timestamptz,
  read_at timestamptz,
  created_at timestamptz not null default now(),
  unique (tenant_id, id),
  foreign key (tenant_id, user_id) references users (tenant_id, id)
);
create index notifications_user on notifications (tenant_id, user_id, created_at desc);
call apply_tenant_policy('notifications');

-- migrate:down
drop table notifications;
alter table work_records drop column returned_at, drop column return_note;
drop table assessment_components;
drop table assessments;
