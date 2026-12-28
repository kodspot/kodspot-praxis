// Reads the PostgreSQL catalog and fails if any table breaks the tenancy rules of ADR-0002.
import { afterAll, describe, expect, it } from 'vitest';
import { sql } from '../src/index.ts';
import { appDb, closeDbs } from './helpers.ts';

afterAll(closeDbs);

// Tables with no tenant: the global permission list and dbmate's own bookkeeping.
const GLOBAL_TABLES = new Set(['permissions', 'schema_migrations']);

interface TableRow {
  name: string;
  rls: boolean;
  forced: boolean;
  tenant_id_not_null: boolean | null;
  tenant_default: string | null;
  policies:
    | {
        name: string;
        roles: string[];
        cmd: string;
        permissive: boolean;
        using: string;
        check: string | null;
      }[]
    | null;
}

describe('catalog', () => {
  it('gives every tenant table tenant_id, forced row-level security and only the tenant policy', async () => {
    const { rows } = await sql<TableRow>`
      select c.relname as name, c.relrowsecurity as rls, c.relforcerowsecurity as forced,
        (select a.attnotnull from pg_attribute a
          where a.attrelid = c.oid and a.attname = 'tenant_id' and not a.attisdropped) as tenant_id_not_null,
        (select pg_get_expr(d.adbin, d.adrelid) from pg_attrdef d
          join pg_attribute a on a.attrelid = d.adrelid and a.attnum = d.adnum
          where d.adrelid = c.oid and a.attname = 'tenant_id') as tenant_default,
        (select json_agg(json_build_object(
            'name', p.polname,
            'roles', (select coalesce(array_agg(r.rolname order by r.rolname), '{}') from pg_roles r where r.oid = any(p.polroles)),
            'cmd', p.polcmd, 'permissive', p.polpermissive,
            'using', pg_get_expr(p.polqual, p.polrelid), 'check', pg_get_expr(p.polwithcheck, p.polrelid)))
          from pg_policy p where p.polrelid = c.oid) as policies
      from pg_class c
      where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p')
      order by c.relname`.execute(appDb);

    expect(rows.length).toBeGreaterThan(15);
    const problems: string[] = [];
    for (const t of rows) {
      if (GLOBAL_TABLES.has(t.name)) continue;
      if (!t.rls || !t.forced)
        problems.push(`${t.name}: row-level security not enabled and forced`);
      const tenantColumn = t.name === 'tenants' ? 'id' : 'tenant_id';
      if (t.name !== 'tenants') {
        if (!t.tenant_id_not_null) problems.push(`${t.name}: no not-null tenant_id`);
        if (t.tenant_default !== 'current_tenant_id()') {
          problems.push(`${t.name}: tenant_id does not default to current_tenant_id()`);
        }
      }
      const expected = `(${tenantColumn} = current_tenant_id())`;
      const policies = t.policies ?? [];
      const ok =
        policies.length === 1 &&
        policies[0]?.name === 'tenant_isolation' &&
        policies[0].permissive &&
        policies[0].cmd === '*' &&
        policies[0].roles.join() === 'praxis_app' &&
        policies[0].using === expected &&
        (t.name === 'tenants' || policies[0].check === expected);
      if (!ok) problems.push(`${t.name}: missing or unexpected policy ${JSON.stringify(policies)}`);
    }
    expect(problems).toEqual([]);
  });

  it('makes every reference between tenant tables include tenant_id', async () => {
    const { rows } = await sql<{
      name: string;
      from_table: string;
      to_table: string;
      cols: string[];
    }>`
      select con.conname as name, c.relname as from_table, rc.relname as to_table,
        (select array_agg(a.attname::text) from pg_attribute a
          where a.attrelid = con.conrelid and a.attnum = any(con.conkey)) as cols
      from pg_constraint con
      join pg_class c on c.oid = con.conrelid
      join pg_class rc on rc.oid = con.confrelid
      where con.contype = 'f' and c.relnamespace = 'public'::regnamespace`.execute(appDb);

    const withoutTenant = rows.filter(
      (fk) => !['tenants', 'permissions'].includes(fk.to_table) && !fk.cols.includes('tenant_id'),
    );
    expect(rows.length).toBeGreaterThan(10);
    expect(withoutTenant.map((fk) => `${fk.from_table}.${fk.name}`)).toEqual([]);
  });

  it('keeps the app role inside the rules', async () => {
    const { rows } = await sql<{ check: string; ok: boolean }>`
      select * from (values
        ('app role cannot bypass row-level security',
          not (select rolbypassrls or rolsuper from pg_roles where rolname = 'praxis_app')),
        ('app role cannot read migration bookkeeping',
          not has_table_privilege('praxis_app', 'public.schema_migrations', 'select')),
        ('app role cannot create or change colleges',
          not has_table_privilege('praxis_app', 'public.tenants', 'insert, update, delete')),
        ('app role cannot change domains',
          not has_table_privilege('praxis_app', 'public.tenant_domains', 'insert, update, delete')),
        ('app role cannot change the permission list',
          not has_table_privilege('praxis_app', 'public.permissions', 'insert, update, delete')),
        ('audit log is append-only for the app',
          not has_table_privilege('praxis_app', 'public.audit_log', 'update, delete')),
        ('consent ledger is append-only for the app',
          not has_table_privilege('praxis_app', 'public.consent_entries', 'update, delete')),
        ('status history is append-only for the app',
          not has_table_privilege('praxis_app', 'public.status_events', 'update, delete')),
        ('app role cannot change the schema',
          not has_schema_privilege('praxis_app', 'public', 'create')),
        -- The super-admin role passes row-level security, so the ledgers are guarded by grants
        -- (review, 6 Dec 2026).
        ('consent ledger is append-only for the platform role',
          not has_table_privilege('praxis_platform', 'public.consent_entries', 'update, delete')),
        ('status history is append-only for the platform role',
          not has_table_privilege('praxis_platform', 'public.status_events', 'update, delete')),
        ('audit log is append-only for the platform role',
          not has_table_privilege('praxis_platform', 'public.audit_log', 'update, delete')),
        -- The stores' register and a function's issued versions and updates are only added to;
        -- a function is cancelled, never deleted, so its versions cannot go with it (audit A80).
        ('stores register is append-only for the app and the platform role',
          not has_table_privilege('praxis_app', 'public.stock_entries', 'update, delete')
          and not has_table_privilege('praxis_app', 'public.stock_bills', 'update, delete')
          and not has_table_privilege('praxis_platform', 'public.stock_entries', 'update, delete')
          and not has_table_privilege('praxis_platform', 'public.stock_bills', 'update, delete')),
        ('issued function versions are append-only for the app and the platform role',
          not has_table_privilege('praxis_app', 'public.function_versions', 'update, delete')
          and not has_table_privilege('praxis_platform', 'public.function_versions', 'update, delete')
          -- Only the signed mark may change, by a grant on its two columns.
          and not has_column_privilege('praxis_app', 'public.function_versions', 'snapshot', 'update')),
        ('function updates are append-only for the app and the platform role',
          not has_table_privilege('praxis_app', 'public.function_updates', 'update, delete')
          and not has_table_privilege('praxis_platform', 'public.function_updates', 'update, delete')),
        ('no role deletes a function',
          not has_table_privilege('praxis_app', 'public.functions', 'delete')
          and not has_table_privilege('praxis_platform', 'public.functions', 'delete')),
        ('no role reads what the erasure archive holds',
          not has_column_privilege('praxis_platform', 'public.erasure_archive', 'payload', 'select'))
      ) as v("check", ok)`.execute(appDb);
    expect(rows.filter((r) => !r.ok).map((r) => r.check)).toEqual([]);
  });
});
