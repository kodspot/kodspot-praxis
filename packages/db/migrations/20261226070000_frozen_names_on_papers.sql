-- migrate:up

-- A past function's papers and a journal sheet say what was so at the time (audit A65).

-- The duty a person worked under, kept when their work is confirmed: a duty renamed later does
-- not rewrite anyone's record of functions. Those confirmed already keep the name of today.
alter table function_assignments
  add column duty_name text check (length(duty_name) between 1 and 60);
update function_assignments a set duty_name = d.name
from function_duties d
where d.tenant_id = a.tenant_id and d.id = a.duty_id and a.confirmed_at is not null;

-- The practical's menu as it was when the sheet was submitted, for the printed journal. Dish
-- names, no person. Null on sheets submitted before: they print the menu of today.
alter table work_records add column menu_names text[];

-- An issued prospectus version now keeps the names of the staff it shows (in charge, permitted
-- by, issued by) with their ids. Versions are written once by the app; erasure is the one time a
-- name in them changes: the name of a person being deleted becomes 'Erased person', in the current
-- college only. The function's owner bypasses row-level security, so it scopes itself.
create function erase_function_version_names(person uuid) returns integer
  language plpgsql security definer
  set search_path = public, pg_temp
  as $$
declare
  renamed integer;
begin
  perform 1 from users
  where id = person and tenant_id = current_tenant_id() and status = 'deletion_pending';
  if not found then
    raise exception 'erase_function_version_names: not a person being deleted in this college';
  end if;
  update function_versions v set snapshot = v.snapshot
    || case when v.snapshot ->> 'inChargeId' = person::text
         then '{"inChargeName": "Erased person"}'::jsonb else '{}'::jsonb end
    || case when v.snapshot ->> 'permittedBy' = person::text
         then '{"permittedByName": "Erased person"}'::jsonb else '{}'::jsonb end
    || case when v.issued_by = person
         then '{"issuedByName": "Erased person"}'::jsonb else '{}'::jsonb end
  where v.tenant_id = current_tenant_id()
    and (v.issued_by = person
      or v.snapshot ->> 'inChargeId' = person::text
      or v.snapshot ->> 'permittedBy' = person::text);
  get diagnostics renamed = row_count;
  return renamed;
end $$;
revoke execute on function erase_function_version_names(uuid) from public;
grant execute on function erase_function_version_names(uuid) to praxis_app;

-- migrate:down
drop function if exists erase_function_version_names(uuid);
alter table work_records drop column if exists menu_names;
alter table function_assignments drop column if exists duty_name;
