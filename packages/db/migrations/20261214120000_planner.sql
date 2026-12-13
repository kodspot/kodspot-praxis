-- migrate:up

-- The practical planner (Phase 15d; Kishan, 13 and 14 Dec 2026).

-- A college's labs: a practical is held in one, and two practicals in one lab at the same time are
-- a clash the planner warns about.
create table labs (
  id uuid primary key default uuidv7(),
  tenant_id uuid not null default current_tenant_id() references tenants (id),
  name text not null check (length(name) between 1 and 80),
  status text not null default 'active' check (status in ('active', 'archived')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, id)
);
create unique index labs_name on labs (tenant_id, lower(name));
call apply_tenant_policy('labs');
create trigger set_updated_at before update on labs
  for each row execute function set_updated_at();

-- A practical's lab, its end, its pax, and when students see it: null is a draft only staff see
-- (its status is draft too), a time to come is scheduled, a time gone is published. A session made
-- by anything that does not choose (the demo fill, older code) is published at once. A clash in
-- the lab that the planner was told to book anyway is recorded.
alter table activity_sessions
  add column lab_id uuid,
  add column ends_at timestamptz,
  add column pax smallint check (pax between 1 and 500),
  add column published_at timestamptz default now(),
  add column lab_clash_accepted boolean not null default false,
  add constraint activity_sessions_tenant_id_lab_id_fkey
    foreign key (tenant_id, lab_id) references labs (tenant_id, id),
  add constraint activity_sessions_ends_after_start check (ends_at is null or ends_at > starts_at);
-- Every session made so far was seen by its students the moment it was made.
update activity_sessions set published_at = created_at;
create index activity_sessions_lab_time on activity_sessions (tenant_id, lab_id, starts_at)
  where lab_id is not null and status <> 'archived';

-- A menu of up to 40 dishes, each in a course, with its own pax if it differs from the
-- practical's, the most students who may cook it together (null: no limit, as every menu had
-- before; the planner sets one), and a note for this practical only.
alter table session_items
  drop constraint session_items_position_check,
  add constraint session_items_position_check check (position between 0 and 39),
  add column course_id uuid,
  add column pax smallint check (pax between 1 and 500),
  add column team_size smallint check (team_size between 1 and 40),
  add column note text check (length(note) <= 2000),
  add constraint session_items_tenant_id_course_id_fkey
    foreign key (tenant_id, course_id) references courses (tenant_id, id);
update session_items i set course_id = d.course_id from dishes d where d.id = i.dish_id;

-- migrate:down
-- Rollback note: a menu longer than six dishes keeps its rows; the six-dish check is put back
-- without checking them (NOT VALID), so nothing is deleted. Drafts and practicals scheduled for
-- later become visible to their students at once (their status is put back to open).
update activity_sessions set status = 'open' where status = 'draft';
alter table session_items
  drop constraint session_items_tenant_id_course_id_fkey,
  drop column note,
  drop column team_size,
  drop column pax,
  drop column course_id,
  drop constraint session_items_position_check;
alter table session_items
  add constraint session_items_position_check check (position between 0 and 5) not valid;
drop index activity_sessions_lab_time;
alter table activity_sessions
  drop constraint activity_sessions_ends_after_start,
  drop constraint activity_sessions_tenant_id_lab_id_fkey,
  drop column lab_clash_accepted,
  drop column published_at,
  drop column pax,
  drop column ends_at,
  drop column lab_id;
drop table labs;
