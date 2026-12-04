-- migrate:up

-- Phase 4 (J4): a student's record for one dish in one session, its ingredient lines, and
-- requests for ingredients the catalogue lacks. DATA_MODEL.md section 5 (Sessions and records).

create table work_records (
  id uuid primary key default uuidv7(),
  tenant_id uuid not null default current_tenant_id() references tenants (id),
  kind text not null default 'food_production' check (kind in ('food_production')),
  session_id uuid not null,
  student_id uuid not null,
  dish_id uuid not null,
  -- The student's own running number, as on the paper sheet.
  sheet_no integer not null check (sheet_no > 0),
  record_on date not null,
  semester_no smallint check (semester_no between 1 and 12),
  -- The dish's base pax when the record was made: what scaling starts from.
  base_pax smallint not null check (base_pax between 1 and 500),
  pax smallint not null check (pax between 1 and 500),
  cooking_time_min smallint check (cooking_time_min between 0 and 1440),
  temperature_c smallint check (temperature_c between -40 and 400),
  dish_name text not null check (length(dish_name) between 1 and 120),
  method text not null default '' check (length(method) <= 20000),
  notes text not null default '' check (length(notes) <= 4000),
  yield_portions smallint check (yield_portions between 0 and 5000),
  portion_size numeric(10, 2) check (portion_size > 0),
  portion_unit_id uuid,
  status text not null default 'draft' check (status in ('draft', 'submitted', 'reviewed')),
  submitted_at timestamptz,
  signoff_name text check (length(signoff_name) between 1 and 120),
  is_late boolean not null default false,
  -- Section versions for the sync rules of ADR-0004.
  header_version integer not null default 1,
  lines_version integer not null default 1,
  method_version integer not null default 1,
  notes_version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, student_id, session_id, dish_id),
  unique (tenant_id, student_id, sheet_no),
  foreign key (tenant_id, session_id) references activity_sessions (tenant_id, id),
  foreign key (tenant_id, student_id) references users (tenant_id, id),
  foreign key (tenant_id, dish_id) references dishes (tenant_id, id),
  foreign key (tenant_id, portion_unit_id) references units (tenant_id, id),
  check ((portion_size is null) = (portion_unit_id is null))
);
create index work_records_session on work_records (tenant_id, session_id);
create trigger set_updated_at before update on work_records
  for each row execute function set_updated_at();
call apply_tenant_policy('work_records');

-- A student's request for an ingredient the catalogue lacks (J4.4).
create table ingredient_requests (
  id uuid primary key default uuidv7(),
  tenant_id uuid not null default current_tenant_id() references tenants (id),
  requested_by uuid not null,
  name text not null check (length(name) between 1 and 120),
  normalized_name text not null check (length(normalized_name) between 1 and 120),
  status text not null default 'open' check (status in ('open', 'approved', 'rejected', 'merged')),
  resolved_by uuid,
  resolved_ingredient_id uuid,
  resolved_at timestamptz,
  note text check (length(note) <= 500),
  created_at timestamptz not null default now(),
  unique (tenant_id, id),
  foreign key (tenant_id, requested_by) references users (tenant_id, id),
  foreign key (tenant_id, resolved_by) references users (tenant_id, id),
  foreign key (tenant_id, resolved_ingredient_id) references ingredients (tenant_id, id),
  check ((status = 'open') = (resolved_at is null))
);
-- One open request per name in a college: a second student's request joins the first.
create unique index ingredient_requests_one_open on ingredient_requests (tenant_id, normalized_name)
  where status = 'open';
call apply_tenant_policy('ingredient_requests');

create table record_ingredient_lines (
  id uuid primary key default uuidv7(),
  tenant_id uuid not null default current_tenant_id() references tenants (id),
  record_id uuid not null,
  -- Empty while the ingredient is free text: typed, or waiting on a request.
  ingredient_id uuid,
  ingredient_name text not null check (length(ingredient_name) between 1 and 120),
  request_id uuid,
  quantity numeric(12, 3) check (quantity > 0),
  unit_id uuid,
  -- The dish's quantity at its base pax: scaling starts from it. Empty for lines the student added.
  base_quantity numeric(12, 3) check (base_quantity > 0),
  mise_en_place text check (length(mise_en_place) <= 200),
  position integer not null check (position >= 0),
  -- The student changed the quantity by hand: scaling leaves it alone.
  is_manual boolean not null default false,
  version integer not null default 1,
  removed_at timestamptz,
  unique (tenant_id, id),
  foreign key (tenant_id, record_id) references work_records (tenant_id, id) on delete cascade,
  foreign key (tenant_id, ingredient_id) references ingredients (tenant_id, id),
  -- Retention may delete a decided request; the line keeps its text.
  foreign key (tenant_id, request_id) references ingredient_requests (tenant_id, id)
    on delete set null (request_id),
  foreign key (tenant_id, unit_id) references units (tenant_id, id),
  -- Quantities are a number and a unit (DATA_MODEL.md section 1).
  check (quantity is null or unit_id is not null)
);
create index record_lines_record on record_ingredient_lines (tenant_id, record_id, position);
create index record_lines_request on record_ingredient_lines (tenant_id, request_id)
  where request_id is not null;
call apply_tenant_policy('record_ingredient_lines');

-- migrate:down
drop table record_ingredient_lines;
drop table ingredient_requests;
drop table work_records;
