-- migrate:up

-- An issued version of a function's prospectus (Phase 23c; Kishan, 24 Dec 2026): the working plan
-- stays open to change, and "Issue" freezes it as a numbered version. A prospectus is printed from
-- a version, so a paper that was printed or signed is never changed under its number; a later
-- change is the next version. `snapshot` is the paper's fields as they were, with staff as ids
-- (never names: a version outlives the people in it) and no team. The signed-copy tick names the
-- version it was put on. The app may add a version and set the tick, nothing else.
create table function_versions (
  id uuid primary key default uuidv7(),
  tenant_id uuid not null default current_tenant_id() references tenants (id),
  function_id uuid not null,
  version_no int not null check (version_no between 1 and 999),
  snapshot jsonb not null,
  issued_by uuid not null,
  issued_at timestamptz not null default now(),
  signed_at timestamptz,
  signed_by uuid,
  unique (tenant_id, id),
  unique (tenant_id, function_id, version_no),
  check ((signed_at is null) = (signed_by is null)),
  foreign key (tenant_id, function_id) references functions (tenant_id, id) on delete cascade,
  foreign key (tenant_id, issued_by) references users (tenant_id, id),
  foreign key (tenant_id, signed_by) references users (tenant_id, id)
);
call apply_tenant_policy('function_versions');
revoke update, delete on function_versions from praxis_app;
grant update (signed_at, signed_by) on function_versions to praxis_app;

-- migrate:down
delete from tenant_settings where key = 'functions.print_notes';
drop table function_versions;
