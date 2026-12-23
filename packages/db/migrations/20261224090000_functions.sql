-- migrate:up

-- A function (Phase 23a; Kishan, 24 Dec 2026): a lunch, meeting or party the college caters for a
-- customer, planned by a professor and permitted by the principal. The digital form of the paper
-- "Banquet Event Order / Function Prospectus". Not a practical: it belongs to no batch. The
-- customer never signs in; what is kept of them is the booking party's name, billing address and
-- mobile, seen only by those who plan functions and the principal. A function is cancelled, never
-- deleted, so the register has no gaps.
create table functions (
  id uuid primary key default uuidv7(),
  tenant_id uuid not null default current_tenant_id() references tenants (id),
  -- The prospectus number: one run per college and year, given when the function is made.
  number_year int not null check (number_year between 2000 and 2999),
  number_seq int not null check (number_seq > 0),
  status text not null default 'draft' check (status in
    ('draft', 'awaiting', 'permitted', 'refused', 'withdrawn', 'completed', 'cancelled')),
  -- 4. Nature of the function: the college's own words (meeting, lunch, birthday party).
  nature text not null check (length(nature) between 1 and 80),
  -- 1, 2, 16, 17: the booking party. Personal data of someone outside the college.
  party_name text check (length(party_name) <= 120),
  bill_to text check (length(bill_to) <= 500),
  booked_by text check (length(booked_by) <= 120),
  party_mobile text check (party_mobile ~ '^\+?[0-9]{7,15}$'),
  -- The paper asks for a copy of an ID card; only that it was collected is kept, never the copy.
  id_copy_collected boolean not null default false,
  -- 3, 12.
  payment_mode text check (length(payment_mode) <= 80),
  price_paise int check (price_paise between 0 and 100000000),
  -- 5, 6, 7.
  held_on date,
  starts_at timestamptz,
  ends_at timestamptz,
  booked_on date,
  -- 8. One of the college's labs, or a place in words (an outside venue).
  lab_id uuid,
  venue text check (length(venue) <= 120),
  lab_clash_accepted boolean not null default false,
  -- 9, 10, 14, 15.
  seating text check (length(seating) <= 120),
  pax_min int check (pax_min between 1 and 10000),
  pax_max int check (pax_max between 1 and 10000),
  service text check (length(service) <= 120),
  vips text check (length(vips) <= 500),
  -- 13 and the rows under it.
  special_arrangements text check (length(special_arrangements) <= 1000),
  entrance_exit text check (length(entrance_exit) <= 500),
  visitor_book text check (length(visitor_book) <= 500),
  flowers text check (length(flowers) <= 500),
  other_arrangements text check (length(other_arrangements) <= 1000),
  note text check (length(note) <= 2000),
  -- Who plans it now, and who made it.
  in_charge_id uuid not null,
  created_by uuid not null,
  -- What the principal permitted: the date, times, venue, price, kind and most guests as they
  -- were then. A later change to any of them needs the principal again; null, never permitted, or
  -- the permission was refused or withdrawn.
  permitted jsonb,
  permitted_by uuid,
  permitted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, number_year, number_seq),
  check (ends_at is null or starts_at is null or ends_at > starts_at),
  check (pax_min is null or pax_max is null or pax_min <= pax_max),
  foreign key (tenant_id, lab_id) references labs (tenant_id, id),
  foreign key (tenant_id, in_charge_id) references users (tenant_id, id),
  foreign key (tenant_id, created_by) references users (tenant_id, id),
  foreign key (tenant_id, permitted_by) references users (tenant_id, id)
);
create index functions_day on functions (tenant_id, held_on);
create index functions_lab on functions (tenant_id, lab_id, starts_at) where lab_id is not null;
call apply_tenant_policy('functions');
create trigger set_updated_at before update on functions
  for each row execute function set_updated_at();

-- 11. The menu, in serving order, replaced as a whole. A line is a name as the professor wrote it;
-- `dish_id` links it to the Catalogue once it is matched (Phase 23b), so its recipe can be scaled.
create table function_items (
  id uuid primary key default uuidv7(),
  tenant_id uuid not null default current_tenant_id() references tenants (id),
  function_id uuid not null,
  position int not null check (position between 0 and 79),
  name text not null check (length(name) between 1 and 120),
  dish_id uuid,
  created_at timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, function_id, position),
  foreign key (tenant_id, function_id) references functions (tenant_id, id) on delete cascade,
  foreign key (tenant_id, dish_id) references dishes (tenant_id, id)
);
call apply_tenant_policy('function_items');

-- The Chef role, for every college there already is (as the Stores Manager was added).
insert into roles (tenant_id, key, name, is_system)
select t.tenant_id, 'chef', 'Chef', true
from (select distinct tenant_id from roles where key = 'principal' and is_system) t
where not exists (
  select 1 from roles r where r.tenant_id = t.tenant_id and r.key = 'chef'
);

alter table notifications drop constraint notifications_type_check;
alter table notifications add constraint notifications_type_check
  check (type in ('record_reviewed', 'record_returned', 'export_ready', 'export_failed',
    'announcement', 'rights_raised', 'rights_updated', 'rights_due', 'retention_warning',
    'device_change_requested', 'device_change_decided',
    'function_awaiting', 'function_decided'));

-- migrate:down
-- Rollback note: someone whose only role was Chef is left with no role, and so can do nothing
-- until the principal removes them or gives them another.
delete from notifications where type in ('function_awaiting', 'function_decided');
alter table notifications drop constraint notifications_type_check;
alter table notifications add constraint notifications_type_check
  check (type in ('record_reviewed', 'record_returned', 'export_ready', 'export_failed',
    'announcement', 'rights_raised', 'rights_updated', 'rights_due', 'retention_warning',
    'device_change_requested', 'device_change_decided'));
delete from status_events where entity_type = 'function';
delete from tenant_settings where key like 'functions.%';
delete from user_permission_grants where permission_key like 'functions.%';
delete from role_permissions where permission_key like 'functions.%';
delete from user_roles where role_id in (select id from roles where key = 'chef' and is_system);
delete from roles where key = 'chef' and is_system;
drop table function_items;
drop table functions;
