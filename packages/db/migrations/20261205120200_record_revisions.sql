-- migrate:up

-- Phase 5 (ADR-0004 rule 4): when two devices change the same text section, the newest edit wins
-- and the other is kept here, recoverable. Phase 7 adds returns to the student.
create table record_revisions (
  id uuid primary key default uuidv7(),
  tenant_id uuid not null default current_tenant_id() references tenants (id),
  record_id uuid not null,
  section text not null check (section in ('method', 'notes')),
  content text not null check (length(content) <= 20000),
  reason text not null check (reason in ('conflict')),
  created_at timestamptz not null default now(),
  unique (tenant_id, id),
  foreign key (tenant_id, record_id) references work_records (tenant_id, id) on delete cascade
);
create index record_revisions_record on record_revisions (tenant_id, record_id, created_at);
call apply_tenant_policy('record_revisions');

-- migrate:down
drop table record_revisions;
