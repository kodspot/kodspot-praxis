// The printed journal (J8): a student picks their records and a design, the worker renders the
// PDF in the background, and the student downloads it. Only their own records (J8.5); a file lives
// 30 days and can be made again (J8.4). Rendering is apps/worker/src/journal.ts.
import { inTransaction, QUEUES, writeAudit, type Db, type Queue } from '@praxis/db';
import { RECORD_STATUS } from '@praxis/shared';
import type { Storage } from '@praxis/storage';
import { z } from 'zod';
import { HttpError, type Router } from '../routes.ts';

export const TEMPLATES = ['mise', 'pass', 'glasshouse'] as const;
const MAX_RECORDS = 100;
const LIST = 50;
const IdParams = z.object({ id: z.uuid() });
const notFound = () => new HttpError(404, 'not_found', 'There is no such export.');

const STATUSES = ['queued', 'rendering', 'ready', 'failed', 'expired'] as const;
const ExportView = z.object({
  id: z.string(),
  template: z.string(),
  status: z.enum(STATUSES),
  records: z.number(),
  pageCount: z.number().nullable(),
  byteSize: z.number().nullable(),
  error: z.string().nullable(),
  createdAt: z.string(),
  expiresAt: z.string().nullable(),
});

/** A ready file past its 30 days counts as expired, whether or not the clean-up has run. */
const statusOf = (status: string, expiresAt: Date | null) =>
  status === 'ready' && expiresAt && expiresAt.getTime() <= Date.now()
    ? 'expired'
    : (STATUSES.find((s) => s === status) ?? 'failed');

export function registerJournal(
  router: Router,
  db: Db,
  queue: Queue,
  storage: Storage | undefined,
): void {
  // The records a student can put in a journal: their own, submitted or reviewed.
  router.guarded({
    method: 'GET',
    url: '/api/journal/records',
    permission: 'journal.export',
    response: z.object({
      records: z.array(
        z.object({
          id: z.string(),
          sheetNo: z.number(),
          dishName: z.string(),
          recordOn: z.string(),
          status: z.string(),
          photos: z.number(),
        }),
      ),
    }),
    handler: async ({ user }) => {
      const rows = await db
        .selectFrom('work_records as r')
        .select((eb) => [
          'r.id',
          'r.sheet_no',
          'r.dish_name',
          'r.record_on',
          'r.status',
          eb
            .selectFrom('media as m')
            .select((m) => m.fn.countAll<string>().as('n'))
            .whereRef('m.entity_id', '=', 'r.id')
            .where('m.kind', '=', 'dish_photo')
            .where('m.status', '=', 'ready')
            .as('photos'),
        ])
        .where('r.student_id', '=', user.id)
        .where('r.status', 'in', [RECORD_STATUS.submitted, RECORD_STATUS.reviewed])
        .orderBy('r.sheet_no')
        .execute();
      return {
        records: rows.map((r) => ({
          id: r.id,
          sheetNo: r.sheet_no,
          dishName: r.dish_name,
          recordOn: r.record_on,
          status: r.status,
          photos: Number(r.photos ?? 0),
        })),
      };
    },
  });

  // Starts an export (J8.1). The records go in the order given.
  router.guarded({
    method: 'POST',
    url: '/api/journal/exports',
    permission: 'journal.export',
    // A render is the heaviest thing the worker does: a few an hour is plenty.
    rateLimit: { max: 10, timeWindow: '1 hour', per: 'session' },
    body: z.object({
      template: z.enum(TEMPLATES),
      recordIds: z
        .array(z.uuid())
        .min(1)
        .max(MAX_RECORDS)
        .refine((ids) => new Set(ids).size === ids.length, 'A record is listed twice.'),
    }),
    response: ExportView,
    handler: async ({ user, body, req }) => {
      if (!storage)
        throw new HttpError(
          503,
          'storage_unavailable',
          'Journals are not set up on this server yet.',
        );
      // Only the student's own, submitted or reviewed (J8.5). A record that is not is refused by
      // name, without saying whose it is.
      const own = await db
        .selectFrom('work_records')
        .select('id')
        .where('id', 'in', body.recordIds)
        .where('student_id', '=', user.id)
        .where('status', 'in', [RECORD_STATUS.submitted, RECORD_STATUS.reviewed])
        .execute();
      const ownIds = new Set(own.map((r) => r.id));
      const bad = body.recordIds.findIndex((id) => !ownIds.has(id));
      if (bad >= 0)
        throw new HttpError(
          400,
          'invalid_request',
          'Only your own submitted records go in a journal.',
          [{ path: `recordIds.${bad}`, message: 'Not one of your submitted records.' }],
        );
      const created = await db.transaction().execute(async (trx) => {
        const row = await trx
          .insertInto('pdf_exports')
          .values({ user_id: user.id, template_key: body.template })
          .returningAll()
          .executeTakeFirstOrThrow();
        await trx
          .insertInto('pdf_export_items')
          .values(
            body.recordIds.map((recordId, position) => ({
              export_id: row.id,
              record_id: recordId,
              position,
            })),
          )
          .execute();
        await queue.send(
          QUEUES.pdf,
          { tenantId: user.tenantId, exportId: row.id },
          { db: inTransaction(trx) },
        );
        await writeAudit(trx, {
          actorId: user.id,
          action: 'journal.export_requested',
          entityType: 'pdf_export',
          entityId: row.id,
          after: { template: body.template, records: body.recordIds.length },
          requestId: req.id,
        });
        return row;
      });
      return view(created, body.recordIds.length);
    },
  });

  // The student's exports, newest first (J8.4).
  router.guarded({
    method: 'GET',
    url: '/api/journal/exports',
    permission: 'journal.export',
    response: z.object({ exports: z.array(ExportView) }),
    handler: async ({ user }) => {
      const rows = await db
        .selectFrom('pdf_exports as e')
        .selectAll('e')
        .select((eb) =>
          eb
            .selectFrom('pdf_export_items as i')
            .select((i) => i.fn.countAll<string>().as('n'))
            .whereRef('i.export_id', '=', 'e.id')
            .as('records'),
        )
        .where('e.user_id', '=', user.id)
        .orderBy('e.created_at', 'desc')
        .limit(LIST)
        .execute();
      return { exports: rows.map((r) => view(r, Number(r.records ?? 0))) };
    },
  });

  // The file, to the student whose export it is. On S3 (Phase 0B) this becomes a redirect to a
  // presigned address that lives five minutes.
  router.guarded({
    method: 'GET',
    url: '/api/journal/exports/:id/file',
    permission: 'journal.export',
    params: IdParams,
    handler: async ({ user, params, reply }) => {
      if (!storage)
        throw new HttpError(
          503,
          'storage_unavailable',
          'Journals are not set up on this server yet.',
        );
      const row = await db
        .selectFrom('pdf_exports as e')
        .innerJoin('media as m', 'm.id', 'e.media_id')
        .select(['e.status', 'e.expires_at', 'e.created_at', 'm.object_key'])
        .where('e.id', '=', params.id)
        .where('e.user_id', '=', user.id)
        .executeTakeFirst();
      if (!row) throw notFound();
      if (statusOf(row.status, row.expires_at) !== 'ready')
        throw new HttpError(
          410,
          'expired',
          'This file has expired. Make it again from your journal.',
        );
      const bytes = await storage.get(row.object_key);
      if (!bytes)
        throw new HttpError(
          410,
          'expired',
          'This file has expired. Make it again from your journal.',
        );
      const day = row.created_at.toISOString().slice(0, 10);
      return reply
        .header('content-type', 'application/pdf')
        .header('content-disposition', `attachment; filename="journal-${day}.pdf"`)
        .header('cache-control', 'private, no-store')
        .send(bytes);
    },
  });

  // Makes a failed or expired export again, with the same records and design (J8.4).
  router.guarded({
    method: 'POST',
    url: '/api/journal/exports/:id/again',
    permission: 'journal.export',
    rateLimit: { max: 10, timeWindow: '1 hour', per: 'session' },
    params: IdParams,
    response: ExportView,
    handler: async ({ user, params, req }) => {
      const updated = await db.transaction().execute(async (trx) => {
        const row = await trx
          .selectFrom('pdf_exports')
          .selectAll()
          .where('id', '=', params.id)
          .where('user_id', '=', user.id)
          .forUpdate()
          .executeTakeFirst();
        if (!row) throw notFound();
        const status = statusOf(row.status, row.expires_at);
        if (status !== 'failed' && status !== 'expired')
          throw new HttpError(409, 'not_needed', 'This journal is ready or still being made.');
        const again = await trx
          .updateTable('pdf_exports')
          .set({ status: 'queued', error: null, media_id: null, expires_at: null })
          .where('id', '=', row.id)
          .returningAll()
          .executeTakeFirstOrThrow();
        await queue.send(
          QUEUES.pdf,
          { tenantId: user.tenantId, exportId: row.id },
          { db: inTransaction(trx) },
        );
        await writeAudit(trx, {
          actorId: user.id,
          action: 'journal.export_requested',
          entityType: 'pdf_export',
          entityId: row.id,
          after: { again: true },
          requestId: req.id,
        });
        return again;
      });
      const { n } = await db
        .selectFrom('pdf_export_items')
        .select((eb) => eb.fn.countAll<string>().as('n'))
        .where('export_id', '=', updated.id)
        .executeTakeFirstOrThrow();
      return view(updated, Number(n));
    },
  });
}

function view(
  row: {
    id: string;
    template_key: string;
    status: string;
    page_count: number | null;
    byte_size: string | number | null;
    error: string | null;
    created_at: Date;
    expires_at: Date | null;
  },
  records: number,
): z.input<typeof ExportView> {
  return {
    id: row.id,
    template: row.template_key,
    status: statusOf(row.status, row.expires_at),
    records,
    pageCount: row.page_count,
    byteSize: row.byte_size === null ? null : Number(row.byte_size),
    error: row.error,
    createdAt: row.created_at.toISOString(),
    expiresAt: row.expires_at?.toISOString() ?? null,
  };
}
