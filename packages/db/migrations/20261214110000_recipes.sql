-- migrate:up

-- Recipes (Phase 15c; Kishan, 13 and 14 Dec 2026).

-- A college's courses, in the order a menu is served: the Indian sequence by default, with one
-- level below (Beverages: hot, cold non-alcoholic, cold alcoholic). A course a college does not
-- offer stays visible, as the syllabus has it, and takes no dish on a menu. Defaults carry a key
-- so the sync after each migration adds what a college is missing and never changes the rest.
create table courses (
  id uuid primary key default uuidv7(),
  tenant_id uuid not null default current_tenant_id() references tenants (id),
  key text check (key ~ '^[a-z][a-z0-9_]{0,40}$'),
  name text not null check (length(name) between 1 and 60),
  parent_id uuid,
  position smallint not null check (position between 0 and 10000),
  is_offered boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, key),
  foreign key (tenant_id, parent_id) references courses (tenant_id, id),
  check (parent_id is null or parent_id <> id)
);
call apply_tenant_policy('courses');
create trigger set_updated_at before update on courses
  for each row execute function set_updated_at();

-- A dish's course, its standard method and preparation time. The method is the college's
-- reference: a sheet copies it when made, and the student writes their own beside it.
alter table dishes
  add column course_id uuid,
  add column method text not null default '' check (length(method) <= 20000),
  add column prep_time_min smallint check (prep_time_min between 0 and 1440),
  add constraint dishes_tenant_id_course_id_fkey
    foreign key (tenant_id, course_id) references courses (tenant_id, id);

-- Every saved version of a dish, as it was saved: who changed a shared recipe, and when.
create table dish_revisions (
  id uuid primary key default uuidv7(),
  tenant_id uuid not null default current_tenant_id() references tenants (id),
  dish_id uuid not null,
  -- Null when the change came from the platform (an import run by KodSpot), not a person.
  changed_by uuid,
  snapshot jsonb not null,
  created_at timestamptz not null default now(),
  unique (tenant_id, id),
  foreign key (tenant_id, dish_id) references dishes (tenant_id, id) on delete cascade,
  foreign key (tenant_id, changed_by) references users (tenant_id, id)
);
create index dish_revisions_dish on dish_revisions (tenant_id, dish_id, created_at desc);
call apply_tenant_policy('dish_revisions');

-- The reference method as it was when the sheet was made: a later edit of the dish changes no
-- sheet (J2.4).
alter table work_records
  add column reference_method text not null default '' check (length(reference_method) <= 20000);

-- migrate:down
alter table work_records drop column reference_method;
drop table dish_revisions;
alter table dishes
  drop constraint dishes_tenant_id_course_id_fkey,
  drop column prep_time_min,
  drop column method,
  drop column course_id;
drop table courses;
