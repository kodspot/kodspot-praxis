// The audit log, for the principal (PLAN.md Phase 13; SECURITY.md section 4: audit view). Read-only:
// newest first, a page at a time, by action, person or record; and the chain check on demand. The
// entries hold ids and field names only (writeAudit), so this shows no one's personal data beyond
// the names of the people who acted.
import { verifyAuditChain, type Db } from '@praxis/db';
import { z } from 'zod';
import type { Router } from '../routes.ts';

const PAGE = 50;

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
          before: r.before,
          after: r.after,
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
    handler: async () => verifyAuditChain(db),
  });
}
