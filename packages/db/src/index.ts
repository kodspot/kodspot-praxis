import { log } from './log.ts';
import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash } from 'node:crypto';
import { Kysely, PostgresDialect, sql } from 'kysely';
import { Client, Pool, types, type PoolClient } from 'pg';
import type { DB, JsonObject } from './types.ts';

export { sql, type Insertable, type Selectable, type Transaction, type Updateable } from 'kysely';
export type { DB, JsonObject } from './types.ts';
export type Db = Kysely<DB>;

/** How a single-use token (an invite link) is stored: its SHA-256, never the token. */
export const hashToken = (token: string): Buffer => createHash('sha256').update(token).digest();

// Dates stay 'YYYY-MM-DD' strings. Parsing them into a JS Date shifts them by the local time zone.
types.setTypeParser(types.builtins.DATE, (value) => value);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const tenantContext = new AsyncLocalStorage<string>();

/**
 * Runs fn with a tenant in context. Every query inside it, including the auth library's,
 * sees only that tenant's rows. Background jobs must wrap their work in this.
 */
export function runWithTenant<T>(tenantId: string, fn: () => T): T {
  if (!UUID.test(tenantId)) throw new Error('runWithTenant needs a tenant id');
  return tenantContext.run(tenantId, fn);
}

export function currentTenantId(): string | undefined {
  return tenantContext.getStore();
}

/**
 * pg answers a query of several statements with one result each, and Kysely reads a single one:
 * pg-boss's upkeep sends BEGIN; ...; COMMIT in one query and reads the rows of every statement, so
 * every pass failed (found by the VM's health check, 10 Dec 2026). The client a connection hands out
 * joins them, without a command, so Kysely does not take the joined rows for a bare COMMIT.
 */
function allRows(client: PoolClient): PoolClient {
  return new Proxy(client, {
    get(target, key) {
      const value: unknown = Reflect.get(target, key, target);
      if (typeof value !== 'function') return value;
      if (key !== 'query') return value.bind(target);
      return (...args: unknown[]) => {
        const result: unknown = Reflect.apply(value, target, args);
        return result instanceof Promise ? result.then(joinResults) : result;
      };
    },
  });
}

function joinResults(result: unknown): unknown {
  if (!Array.isArray(result)) return result;
  return { rows: result.flatMap((one: unknown) => Reflect.get(Object(one), 'rows') ?? []) };
}

/** The app's connection skips row-level security: nothing may run on it. */
export class RlsRoleError extends Error {
  constructor() {
    super(
      'The app connection skips row-level security (a superuser or BYPASSRLS role): refusing to run. Connect as the app role (RUNBOOK).',
    );
  }
}

/**
 * Refuses a connection whose role skips row-level security, a superuser's or one with BYPASSRLS:
 * tenant isolation rests on the API, the worker and the admin commands connecting as the app role,
 * and an owner's address pasted into the wrong setting would show every college to everyone, or
 * let a demo reset delete another college's records (audit A79). Run before serving or changing
 * anything.
 */
export async function requireRlsRole(db: Db): Promise<void> {
  const { rows } = await sql<{
    skips: boolean;
  }>`select rolsuper or rolbypassrls as skips from pg_roles where rolname = current_user`.execute(
    db,
  );
  if (rows[0]?.skips !== false) throw new RlsRoleError();
}

/**
 * The tenant-aware database (ADR-0002). Every connection checkout sets app.tenant_id from the
 * context, or clears it, so row-level security applies to every query. With no tenant in
 * context, tenant tables return no rows. Nothing else in the codebase may open a connection.
 */
export function createDb(
  connectionString: string,
  options: { max?: number; statementTimeoutMs?: number } = {},
): Db {
  const pool = new Pool({
    connectionString,
    max: options.max ?? 10,
    // A query stuck past this is cancelled, so a few slow ones cannot hold every connection.
    ...(options.statementTimeoutMs ? { statement_timeout: options.statementTimeoutMs } : {}),
  });
  // An idle connection that drops (database restart) reports here; unhandled, it ends the process.
  pool.on('error', (error) => log.error(`Idle database connection failed: ${error.message}`));
  // One wrapper per pooled client, so Kysely knows a client again when the pool hands it back.
  const wrapped = new WeakMap<PoolClient, PoolClient>();
  return new Kysely<DB>({
    dialect: new PostgresDialect({
      pool: {
        // Kysely uses these to open a side connection that cancels a running query.
        Client,
        options: pool.options,
        async connect() {
          let client: PoolClient;
          // A query of several statements that failed half way (pg-boss's upkeep can) leaves its
          // connection inside a failed transaction (25P02): it is dropped, and the next one taken.
          // Each try drops one such connection, so the tries end.
          for (let tries = 1; ; tries++) {
            client = await pool.connect();
            try {
              await client.query("select set_config('app.tenant_id', $1, false)", [
                tenantContext.getStore() ?? '',
              ]);
              break;
            } catch (error) {
              client.release(error instanceof Error ? error : true);
              const failedTransaction = Reflect.get(Object(error), 'code') === '25P02';
              if (!failedTransaction || tries > (options.max ?? 10)) throw error;
            }
          }
          let each = wrapped.get(client);
          if (!each) {
            each = allRows(client);
            wrapped.set(client, each);
          }
          return each;
        },
        end: () => pool.end(),
      },
    }),
  });
}

/** Who acted: a person of the college must be named; platform tools and jobs name no one. */
export type AuditActor =
  { actorKind?: 'user'; actorId: string } | { actorKind: 'platform' | 'system'; actorId?: never };

export type AuditEntry = AuditActor & AuditFields;

interface AuditFields {
  /** For example person.created or role.assigned. */
  action: string;
  entityType: string;
  entityId?: string;
  before?: JsonObject;
  after?: JsonObject;
  requestId?: string;
  /** Only where no tenant is in context yet, such as while creating the college. */
  tenantId?: string;
}

/**
 * Appends to the college's hash-chained audit log (DATA_MODEL.md section 7). Pass the transaction
 * that makes the change, so both are kept or neither. Never put personal data in before or after.
 */
export async function writeAudit(db: Db, entry: AuditEntry): Promise<void> {
  await writeAudits(db, [entry]);
}

/**
 * Appends several entries in order, a few hundred per statement. A bulk change gathers its entries
 * and writes them at the end, so the college's chain lock (taken by the first entry, held to
 * commit) is held for moments, not for the whole change.
 */
export async function writeAudits(db: Db, entries: AuditEntry[]): Promise<void> {
  for (let i = 0; i < entries.length; i += 500) {
    await db
      .insertInto('audit_log')
      .values(
        entries.slice(i, i + 500).map((entry) => ({
          ...(entry.tenantId ? { tenant_id: entry.tenantId } : {}),
          actor_kind: entry.actorKind ?? 'user',
          actor_id: entry.actorId ?? null,
          action: entry.action,
          entity_type: entry.entityType,
          entity_id: entry.entityId ?? null,
          before: entry.before ?? null,
          after: entry.after ?? null,
          request_id: entry.requestId ?? null,
        })),
      )
      .execute();
  }
}

/**
 * Records a status change in the one status history (DATA_MODEL.md section 6), in the caller's
 * transaction. The caller changes the status itself and calls this only if it really changed.
 */
export async function recordStatus(
  db: Db,
  entry: {
    entityType: string;
    entityId: string;
    from: string | null;
    to: string;
    actorId?: string;
    reason?: string;
  },
): Promise<void> {
  await db
    .insertInto('status_events')
    .values({
      entity_type: entry.entityType,
      entity_id: entry.entityId,
      from_status: entry.from,
      to_status: entry.to,
      actor_id: entry.actorId ?? null,
      reason: entry.reason ?? null,
    })
    .execute();
}

/** Upserts the permission keys the code knows. Runs as the owner after migrations. */
export async function syncPermissions(
  db: Db,
  permissions: Record<string, { module: string; description: string }>,
): Promise<void> {
  const rows = Object.entries(permissions).map(([key, p]) => ({ key, ...p }));
  if (rows.length === 0) return;
  await db
    .insertInto('permissions')
    .values(rows)
    .onConflict((oc) =>
      oc.column('key').doUpdateSet((eb) => ({
        module: eb.ref('excluded.module'),
        description: eb.ref('excluded.description'),
      })),
    )
    .execute();
}
export {
  createQueue,
  ensureQueues,
  inTransaction,
  QUEUES,
  type EmailJob,
  type PdfJob,
  type PushJob,
  type BundleJob,
  type Queue,
  type TenantJob,
} from './queue.ts';

/** Adds any default unit a college is missing (by code), in every college. Never removes one. */
export async function syncDefaultUnits(
  db: Db,
  units: readonly { code: string; name: string; dimension: string; toBase: number }[],
): Promise<void> {
  await sql`
    insert into units (tenant_id, code, name, dimension, to_base_factor)
    select t.id, u.code, u.name, u.dimension, u.factor
    from tenants t cross join unnest(
      ${units.map((u) => u.code)}::text[], ${units.map((u) => u.name)}::text[],
      ${units.map((u) => u.dimension)}::text[], ${units.map((u) => u.toBase)}::numeric[]
    ) as u(code, name, dimension, factor)
    on conflict (tenant_id, code) do nothing`.execute(db);
}

/**
 * Adds any default course a college is missing (by key), in every college: the top ones first,
 * then those below them. Never changes or removes one, so a college's own names, order and
 * "offered" choices stay.
 */
export async function syncDefaultCourses(
  db: Db,
  courses: readonly { key: string; name: string; parent?: string; offered?: boolean }[],
): Promise<void> {
  const rows = courses.map((c, i) => ({ ...c, position: (i + 1) * 10 }));
  for (const level of [rows.filter((c) => !c.parent), rows.filter((c) => c.parent)]) {
    if (level.length === 0) continue;
    await sql`
      insert into courses (tenant_id, key, name, position, is_offered, parent_id)
      select t.id, c.key, c.name, c.position, c.offered,
             (select p.id from courses p where p.tenant_id = t.id and p.key = c.parent)
      from tenants t cross join unnest(
        ${level.map((c) => c.key)}::text[], ${level.map((c) => c.name)}::text[],
        ${level.map((c) => c.position)}::int[], ${level.map((c) => c.offered !== false)}::boolean[],
        ${level.map((c) => c.parent ?? null)}::text[]
      ) as c(key, name, position, offered, parent)
      on conflict (tenant_id, key) do nothing`.execute(db);
  }
}

/**
 * Makes each built-in role hold exactly its default permissions, in every college: what is missing
 * is added and what the default no longer lists is removed, so taking a permission away in code
 * takes it away everywhere (audit A82). No route changes a built-in role; one person's exceptions
 * are grants (user_permission_grants), which this leaves alone. Runs as the owner after
 * migrations, with syncPermissions(). It runs before the new API starts, and a failed start goes
 * back to the version before: a key that version still asks for leaves the defaults one release
 * after the code stops using it, unless taking the right away is the point (ADR-0016).
 */
export async function syncSystemRoles(
  db: Db,
  defaults: Record<string, { permissions: readonly string[] }>,
): Promise<void> {
  for (const [key, role] of Object.entries(defaults)) {
    const keys = [...role.permissions];
    await sql`
      delete from role_permissions rp using roles r
      where rp.tenant_id = r.tenant_id and rp.role_id = r.id and r.key = ${key} and r.is_system
        and rp.permission_key <> all(${keys}::text[])`.execute(db);
    if (keys.length === 0) continue;
    await sql`
      insert into role_permissions (tenant_id, role_id, permission_key)
      select r.tenant_id, r.id, p.key
      from roles r cross join unnest(${keys}::text[]) as p(key)
      where r.key = ${key} and r.is_system
      on conflict do nothing`.execute(db);
  }
}
export { SETTING_DEFAULTS, setSettings, setting, type SettingKey } from './settings.ts';
export { isP256Point, vapidKeys, type VapidKeys } from './push.ts';
export { resetTokenKey, seal, sealingKey, unseal } from './sealing.ts';
export { log } from './log.ts';
export { rightsManagers, tellRightsManagers } from './rights.ts';
export { verifyAuditChain, type ChainCheck } from './audit.ts';
