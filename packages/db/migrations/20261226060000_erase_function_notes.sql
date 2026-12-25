-- migrate:up

-- A planner's note on a function is free text and may name a student (audit A48). The updates are
-- append-only for the app; erasure is the one time a note changes: those naming a person being
-- deleted, by full name or URN as a whole word in any case, are blanked, in the current college
-- only. The function's owner bypasses row-level security, so it scopes itself.
create function erase_function_notes(person uuid) returns integer
  language plpgsql security definer
  set search_path = public, pg_temp
  as $$
declare
  who record;
  blanked integer;
begin
  select name, urn into who from users
  where id = person and tenant_id = current_tenant_id() and status = 'deletion_pending';
  if not found then
    raise exception 'erase_function_notes: not a person being deleted in this college';
  end if;
  -- Words only, spaced, lower case: so 'Asha Rao,' matches 'asha  rao' and 'Ashar' does not.
  update function_updates u set body = 'Erased with the person.'
  where u.tenant_id = current_tenant_id() and u.kind = 'note'
    and exists (
      select 1 from unnest(array[who.name, who.urn]) as n(v)
      where btrim(regexp_replace(lower(coalesce(n.v, '')), '[^[:alnum:]]+', ' ', 'g')) <> ''
        and position(
          ' ' || btrim(regexp_replace(lower(n.v), '[^[:alnum:]]+', ' ', 'g')) || ' '
          in ' ' || regexp_replace(lower(u.body), '[^[:alnum:]]+', ' ', 'g') || ' '
        ) > 0
    );
  get diagnostics blanked = row_count;
  return blanked;
end $$;
revoke execute on function erase_function_notes(uuid) from public;
grant execute on function erase_function_notes(uuid) to praxis_app;

-- migrate:down
drop function if exists erase_function_notes(uuid);
