// The audit log, for the principal (PLAN.md Phase 13; SECURITY.md section 4: audit view). Read-only:
// newest first, a page at a time, by action, person or record; and the chain check on demand. Some
// entries keep free text (a reason, a note, feedback, a caption) that may name someone, an erased
// person too, and the log cannot forget it: the view shows ids, dates, numbers and short codes
// (statuses, field names) and puts "(text)" for any other text (review, 6 Dec 2026).
import { sql, verifyAuditChain, type Db } from '@praxis/db';
import { z } from 'zod';
import type { Router } from '../routes.ts';

const PAGE = 50;

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** A date, a moment, or a time of day such as a session's start ("09:30"). */
const DATE = /^(\d{4}-\d{2}-\d{2}(T[\d:.]+(Z|[+-]\d{2}:\d{2})?)?|\d{2}:\d{2}(:\d{2})?)$/;
/** A status, a role, a field's name: one word, no spaces, no capital first. */
const CODE = /^[a-z][a-zA-Z0-9_.]{0,39}$/;

/** Keys whose value is someone's words, whatever its shape: one lowercase word can be a name. */
const WORDS = new Set([
  'reason',
  'note',
  'returnNote',
  'feedback',
  'caption',
  'details',
  'resolution',
  'comment',
  'title',
]);

/** The entry's values with every free text replaced: what the view may show. */
export function withoutText(value: unknown): unknown {
  if (typeof value === 'string')
    return ID.test(value) || DATE.test(value) || CODE.test(value) ? value : '(text)';
  if (Array.isArray(value)) return value.map(withoutText);
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value).map(([key, v]) => [
        key,
        WORDS.has(key) && typeof v === 'string' ? '(text)' : withoutText(v),
      ]),
    );
  return value;
}

const Entry = z.object({
  seq: z.number(),
  at: z.string(),
  actorKind: z.enum(['user', 'platform', 'system']),
  actor: z.object({ id: z.string(), name: z.string() }).nullable(),
  action: z.string(),
  entityType: z.string(),
  entityId: z.string().nullable(),
  before: z.unknown(),
  after: z.unknown(),
});

export function registerAudit(router: Router, db: Db): void {
  router.guarded({
    method: 'GET',
    url: '/api/audit',
    permission: 'audit.read',
    query: z.object({
      /** The start of an action's name: "person." finds every change to people. */
      action: z
        .string()
        .trim()
        .regex(/^[a-z_.]{1,80}$/)
        .optional(),
      actor: z.uuid().optional(),
      entity: z.uuid().optional(),
      /** The seq of the last entry of the page before. */
      cursor: z
        .string()
        .regex(/^\d{1,18}$/)
        .optional(),
      limit: z.coerce.number().int().min(1).max(100).optional(),
    }),
    response: z.object({ items: z.array(Entry), nextCursor: z.string().nullable() }),
    handler: async ({ query }) => {
      const limit = query.limit ?? PAGE;
      let rows = db
        .selectFrom('audit_log as a')
        .leftJoin('users as u', (join) =>
          join.onRef('u.id', '=', 'a.actor_id').onRef('u.tenant_id', '=', 'a.tenant_id'),
        )
        .select([
          'a.seq',
          'a.at',
          'a.actor_kind',
          'a.actor_id',
          'u.name',
          'a.action',
          'a.entity_type',
          'a.entity_id',
          'a.before',
          'a.after',
        ]);
      if (query.action) {
        // Its own text, never a pattern: "_" and "." are plain letters here.
        const prefix = query.action.replaceAll('_', String.raw`\_`);
        rows = rows.where('a.action', 'like', `${prefix}%`);
      }
      if (query.actor) rows = rows.where('a.actor_id', '=', query.actor);
      if (query.entity) rows = rows.where('a.entity_id', '=', query.entity);
      if (query.cursor) rows = rows.where('a.seq', '<', query.cursor);
      const found = await rows
        .orderBy('a.seq', 'desc')
        .limit(limit + 1)
        .execute();
      const page = found.slice(0, limit);
      return {
        items: page.map((r) => ({
          seq: Number(r.seq),
          at: r.at.toISOString(),
          actorKind: z.enum(['user', 'platform', 'system']).parse(r.actor_kind),
          actor: r.actor_id ? { id: r.actor_id, name: r.name ?? '' } : null,
          action: r.action,
          entityType: r.entity_type,
          entityId: r.entity_id,
          before: withoutText(r.before),
          after: withoutText(r.after),
        })),
        nextCursor: found.length > limit ? (page.at(-1)?.seq ?? null) : null,
      };
    },
  });

  // The whole chain, read and hashed again: a heavy read, so a few times an hour at most.
  router.guarded({
    method: 'GET',
    url: '/api/audit/check',
    permission: 'audit.read',
    rateLimit: { max: 6, timeWindow: '1 hour', per: 'session' },
    response: z.object({ checked: z.number(), brokenAt: z.number().nullable() }),
    // One statement over the whole log: its own time limit, not the API's 15 seconds.
    handler: async () =>
      db.transaction().execute(async (trx) => {
        await sql`set local statement_timeout = '120s'`.execute(trx);
        return verifyAuditChain(trx);
      }),
  });
}
