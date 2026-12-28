-- migrate:up

-- Erasing a person blanked every planner's note that held their name or URN as a word (audit A48).
-- A one-word name ("Rose") or a URN of a few digits ("12") is also an ordinary word or a quantity, so
-- unrelated notes went with it. Only a name of two words or more, and a URN of four characters or
-- with a letter in it, is looked for now.
create or replace function erase_function_notes(person uuid) returns integer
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
      select 1 from unnest(array[
        case when btrim(who.name) ~ '[[:alnum:]][^[:alnum:]]+[[:alnum:]]' then who.name end,
        case when length(regexp_replace(who.urn, '[^[:alnum:]]+', '', 'g')) >= 4
          or who.urn ~ '[[:alpha:]]' then who.urn end
      ]) as n(v)
      where btrim(regexp_replace(lower(coalesce(n.v, '')), '[^[:alnum:]]+', ' ', 'g')) <> ''
        and position(
          ' ' || btrim(regexp_replace(lower(n.v), '[^[:alnum:]]+', ' ', 'g')) || ' '
          in ' ' || regexp_replace(lower(u.body), '[^[:alnum:]]+', ' ', 'g') || ' '
        ) > 0
    );
  get diagnostics blanked = row_count;
  return blanked;
end $$;

-- migrate:down
create or replace function erase_function_notes(person uuid) returns integer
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
