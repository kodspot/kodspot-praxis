-- migrate:up

-- Phase 11 (J11): the showcase. DATA_MODEL.md section 4 (Showcase, exports, sharing).

-- A reviewed record a professor or the principal chose as one of the best of its dish in its batch
-- (J11.1). Later students cooking the dish see its photos and the caption, never the rest of the
-- record (J11.5); the student's name only while they consent (J11.3, read each time). Removing the
-- pick deletes the row; erasing the record removes it with it (J11.4).
create table showcase_picks (
  id uuid primary key default uuidv7(),
  tenant_id uuid not null default current_tenant_id() references tenants (id),
  record_id uuid not null,
  dish_id uuid not null,
  source_batch_id uuid not null,
  picked_by uuid not null,
  caption text check (length(caption) between 1 and 200),
  position smallint not null check (position between 1 and 50),
  created_at timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, record_id),
  foreign key (tenant_id, record_id) references work_records (tenant_id, id) on delete cascade,
  foreign key (tenant_id, dish_id) references dishes (tenant_id, id),
  foreign key (tenant_id, source_batch_id) references batches (tenant_id, id),
  foreign key (tenant_id, picked_by) references users (tenant_id, id)
);
create index showcase_picks_dish on showcase_picks (tenant_id, dish_id, source_batch_id, position);
call apply_tenant_policy('showcase_picks');

-- migrate:down
drop table showcase_picks;
