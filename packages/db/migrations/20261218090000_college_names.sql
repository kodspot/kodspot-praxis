-- migrate:up

-- The principal names their college (Kishan, 16 Dec 2026; ADR-0030): its full name and short name,
-- shown on every screen, the installed app and the printed journal. The app may not write the
-- tenants table, so this one function changes those two columns of the college in context and
-- nothing else: not its address, slug or status.
create function set_college_names(full_name text, short text) returns void
  language plpgsql security definer
  set search_path to 'public', 'pg_temp'
as $$
begin
  if current_tenant_id() is null then
    raise exception 'set_college_names: no college in context';
  end if;
  update tenants set name = full_name, short_name = short, updated_at = now()
  where id = current_tenant_id() and kind = 'college';
  if not found then
    raise exception 'set_college_names: not a college';
  end if;
end $$;
revoke all on function set_college_names(text, text) from public;
grant execute on function set_college_names(text, text) to praxis_app;

-- migrate:down
drop function set_college_names(text, text);
