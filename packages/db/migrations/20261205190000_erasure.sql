-- migrate:up

-- Phase 12 (J12): block, delete and erasure. PRIVACY.md section 7.

-- The locked archive for the cautious reading of DPDP Rule 8(3) (`erasure.statutory_hold_days`
-- above 0): an erased person's data waits here until `erase_after`, then is erased for good. No
-- screen and no role of the app can read it: the app may add a row and delete it when its time
-- comes, and see only which person and when, never `payload`.
create table erasure_archive (
  id uuid primary key default uuidv7(),
  tenant_id uuid not null default current_tenant_id() references tenants (id),
  user_id uuid not null,
  erase_after timestamptz not null,
  payload jsonb not null,
  -- Files kept until then: their keys hold ids only, never names.
  object_keys text[] not null default '{}'::text[],
  created_at timestamptz not null default now(),
  unique (tenant_id, id),
  foreign key (tenant_id, user_id) references users (tenant_id, id)
);
create index erasure_archive_due on erasure_archive (tenant_id, erase_after);
call apply_tenant_policy('erasure_archive');
revoke select, update on erasure_archive from praxis_app;
grant select (id, tenant_id, user_id, erase_after, object_keys, created_at) on erasure_archive
  to praxis_app;

-- The colleges the nightly retention job works through, suspended ones too: suspension stops
-- access, not the duty to erase. Ids only: the app role sees only its own college in `tenants`,
-- and this is the one way to learn the others exist.
create function college_ids() returns setof uuid
  language sql stable security definer
  set search_path = public, pg_temp
  as $$
    select id from tenants where kind = 'college'
  $$;
revoke execute on function college_ids() from public;
grant execute on function college_ids() to praxis_app;

-- The consent ledger is append-only for the app (it is the proof of consent). Erasure is the one
-- time a person's entries go (PRIVACY.md section 7): only for someone being deleted, in the
-- current college. The function's owner bypasses row-level security, so it scopes itself.
create function erase_consent_entries(person uuid) returns integer
  language plpgsql security definer
  set search_path = public, pg_temp
  as $$
declare
  removed integer;
begin
  if not exists (
    select 1 from users
    where id = person and tenant_id = current_tenant_id() and status = 'deletion_pending'
  ) then
    raise exception 'erase_consent_entries: not a person being deleted in this college';
  end if;
  delete from consent_entries where user_id = person and tenant_id = current_tenant_id();
  get diagnostics removed = row_count;
  return removed;
end $$;
revoke execute on function erase_consent_entries(uuid) from public;
grant execute on function erase_consent_entries(uuid) to praxis_app;

-- How many people one person blocked or deleted lately (J12.4), without reading the whole log.
create index audit_log_actor_recent on audit_log (tenant_id, actor_id, at);

-- migrate:down
drop index if exists audit_log_actor_recent;
drop function if exists erase_consent_entries(uuid);
drop function if exists college_ids();
drop function if exists active_tenant_ids();
drop table erasure_archive;
