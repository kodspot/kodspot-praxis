-- migrate:up

-- The stores' register and a function's issued versions and updates are only ever added to
-- (audit A80). The app could already neither change nor remove them; the super-admin role passes
-- row-level security, so the grants guard them from it too, as for the consent ledger and the
-- status history. Erasure still blanks a name in them, through the owner's own functions.
revoke update, delete on stock_bills, stock_entries, function_versions, function_updates
  from praxis_platform;

-- A function is cancelled, never deleted, so the register has no gaps and its signed versions and
-- updates cannot go with it. Refreshing a demo college is the one time functions go: only in the
-- current college, and only a demo one. The owner bypasses row-level security, so the function
-- scopes itself.
revoke delete on functions from praxis_app, praxis_platform;

create function clear_demo_functions() returns integer
  language plpgsql security definer
  set search_path = public, pg_temp
  as $$
declare
  removed integer;
begin
  if not exists (select 1 from tenants where id = current_tenant_id() and slug like '%demo') then
    raise exception 'clear_demo_functions: only a demo college';
  end if;
  delete from functions where tenant_id = current_tenant_id();
  get diagnostics removed = row_count;
  return removed;
end $$;
revoke execute on function clear_demo_functions() from public;
grant execute on function clear_demo_functions() to praxis_app;

-- migrate:down
drop function clear_demo_functions();
grant delete on functions to praxis_app, praxis_platform;
grant update, delete on stock_bills, stock_entries, function_versions, function_updates
  to praxis_platform;
