// The showcase (J11). A professor of the batch, or the principal, picks the best reviewed records of
// a dish (up to 3 a batch by default). Students of other batches cooking that dish see the picks'
// photos and captions on their record, never the rest of the record (J11.5). The student's name
// shows only while they consent, read each time, so withdrawing hides it at once (J11.3, J11.4).
import { setting, sql, writeAudit, type Db } from '@praxis/db';
import { can, RECORD_STATUS, setResourceRule, type RequestUser } from '@praxis/shared';
import type { Storage } from '@praxis/storage';
import { z } from 'zod';
import { HttpError, type Router } from '../routes.ts';
import { privacyState } from './privacy.ts';
import { batchMembers } from './sessions.ts';

const IdParams = z.object({ id: z.uuid() });
const notFound = () => new HttpError(404, 'not_found', 'There is no such record.');

// The principal for every batch; a professor for the batches they teach.
setResourceRule(
  'showcase.pick',
  (user, batch) =>
    user.permissions.has('academic.manage') ||
    (Array.isArray(batch.facultyIds) && batch.facultyIds.includes(user.id)),
);

/** A record as picking needs it, if this person may pick from its batch. */
async function pickable(db: Db, user: RequestUser, id: string) {
  const record = await db
    .selectFrom('work_records as r')
    .innerJoin('activity_sessions as s', 's.id', 'r.session_id')
    .select(['r.id', 'r.dish_id', 'r.status', 's.batch_id'])
    .where('r.id', '=', id)
    .executeTakeFirst();
  if (!record) throw notFound();
  const { facultyIds } = await batchMembers(db, record.batch_id);
  if (!can(user, 'showcase.pick', { facultyIds })) throw notFound();
  return record;
}

const ready = (db: Db, recordId: string) =>
  db
    .selectFrom('media')
    .select('id')
    .where('kind', '=', 'dish_photo')
    .where('entity_type', '=', 'work_record')
    .where('entity_id', '=', recordId)
    .where('status', '=', 'ready')
    .orderBy('created_at')
    .execute();

export function registerShowcase(router: Router, db: Db, storage: Storage | undefined): void {
  // For the review screen: whether this record is picked, and how many of its dish its batch has.
  router.guarded({
    method: 'GET',
    url: '/api/records/:id/showcase',
    permission: 'showcase.pick',
    params: IdParams,
    response: z.object({
      eligible: z.boolean(),
      picked: z.boolean(),
      caption: z.string().nullable(),
      count: z.number(),
      max: z.number(),
    }),
    handler: async ({ user, params }) => {
      const record = await pickable(db, user, params.id);
      const [mine, count, max] = await Promise.all([
        db
          .selectFrom('showcase_picks')
          .select('caption')
          .where('record_id', '=', record.id)
          .executeTakeFirst(),
        db
          .selectFrom('showcase_picks')
          .select((eb) => eb.fn.countAll<string>().as('n'))
          .where('dish_id', '=', record.dish_id)
          .where('source_batch_id', '=', record.batch_id)
          .executeTakeFirstOrThrow(),
        setting(db, 'showcase.picks_per_dish'),
      ]);
      return {
        eligible: record.status === RECORD_STATUS.reviewed,
        picked: !!mine,
        caption: mine?.caption ?? null,
        count: Number(count.n),
        max,
      };
    },
  });

  // Picks a reviewed record (J11.1), within the batch's limit for the dish.
  router.guarded({
    method: 'POST',
    url: '/api/records/:id/showcase',
    permission: 'showcase.pick',
    params: IdParams,
    body: z.object({ caption: z.string().trim().max(200).optional() }),
    response: z.object({ ok: z.literal(true) }),
    handler: async ({ user, params, body, req }) => {
      const record = await pickable(db, user, params.id);
      if (record.status !== RECORD_STATUS.reviewed)
        throw new HttpError(409, 'not_reviewed', 'Only a reviewed record can be showcased.');
      const max = await setting(db, 'showcase.picks_per_dish');
      await db.transaction().execute(async (trx) => {
        // One pick at a time per dish and batch, so two professors cannot pass the limit together.
        await sql`select pg_advisory_xact_lock(hashtextextended(${`showcase:${record.dish_id}:${record.batch_id}`}, 0))`.execute(
          trx,
        );
        const picks = await trx
          .selectFrom('showcase_picks')
          .select(['record_id', 'position'])
          .where('dish_id', '=', record.dish_id)
          .where('source_batch_id', '=', record.batch_id)
          .execute();
        const caption = body.caption || null;
        const current = await trx
          .selectFrom('showcase_picks')
          .select(['id', 'caption'])
          .where('record_id', '=', record.id)
          .executeTakeFirst();
        if (current) {
          if (current.caption === caption) return;
          await trx
            .updateTable('showcase_picks')
            .set({ caption })
            .where('id', '=', current.id)
            .execute();
          await writeAudit(trx, {
            actorId: user.id,
            action: 'showcase.caption_changed',
            entityType: 'work_record',
            entityId: record.id,
            before: { caption: current.caption },
            after: { caption },
            requestId: req.id,
          });
          return;
        }
        if (picks.length >= max)
          throw new HttpError(
            409,
            'showcase_full',
            `This batch already has ${max} of this dish in the showcase. Remove one first.`,
          );
        const pick = await trx
          .insertInto('showcase_picks')
          .values({
            record_id: record.id,
            dish_id: record.dish_id,
            source_batch_id: record.batch_id,
            picked_by: user.id,
            caption,
            position: Math.max(0, ...picks.map((p) => p.position)) + 1,
          })
          .returning('id')
          .executeTakeFirstOrThrow();
        await writeAudit(trx, {
          actorId: user.id,
          action: 'showcase.picked',
          entityType: 'work_record',
          entityId: record.id,
          after: { pickId: pick.id, caption },
          requestId: req.id,
        });
      });
      return { ok: true as const };
    },
  });

  router.guarded({
    method: 'POST',
    url: '/api/records/:id/showcase/remove',
    permission: 'showcase.pick',
    params: IdParams,
    response: z.object({ ok: z.literal(true) }),
    handler: async ({ user, params, req }) => {
      const record = await pickable(db, user, params.id);
      const removed = await db
        .deleteFrom('showcase_picks')
        .where('record_id', '=', record.id)
        .returning('id')
        .executeTakeFirst();
      if (removed)
        await writeAudit(db, {
          actorId: user.id,
          action: 'showcase.removed',
          entityType: 'work_record',
          entityId: record.id,
          requestId: req.id,
        });
      return { ok: true as const };
    },
  });

  // The showcase of a dish (J11.2): picks from other batches than the viewer's own. Photos and the
  // caption only; the name only while its student consents (J11.3).
  router.guarded({
    method: 'GET',
    url: '/api/dishes/:id/showcase',
    permission: 'sessions.read',
    params: IdParams,
    response: z.object({
      picks: z.array(
        z.object({
          id: z.string(),
          caption: z.string().nullable(),
          name: z.string().nullable(),
          batch: z.string(),
          photos: z.array(z.string()),
        }),
      ),
    }),
    handler: async ({ user, params }) => {
      const own = await db
        .selectFrom('batch_members')
        .select('batch_id')
        .where('user_id', '=', user.id)
        .where('left_on', 'is', null)
        .execute();
      const rows = await db
        .selectFrom('showcase_picks as p')
        .innerJoin('work_records as r', 'r.id', 'p.record_id')
        .innerJoin('batches as b', 'b.id', 'p.source_batch_id')
        .innerJoin('users as u', 'u.id', 'r.student_id')
        .select(['p.id', 'p.caption', 'p.record_id', 'r.student_id', 'u.name', 'b.name as batch'])
        .where('p.dish_id', '=', params.id)
        // Still reviewed, and still a person here (a blocked or leaving one shows unnamed).
        .where('r.status', '=', RECORD_STATUS.reviewed)
        .$if(own.length > 0, (q) =>
          q.where(
            'p.source_batch_id',
            'not in',
            own.map((b) => b.batch_id),
          ),
        )
        .orderBy('b.start_year', 'desc')
        .orderBy('p.position')
        .execute();
      const picks = await Promise.all(
        rows.map(async (row) => {
          const [privacy, photos] = await Promise.all([
            privacyState(db, row.student_id),
            ready(db, row.record_id),
          ]);
          const named = privacy.purposes.find((p) => p.key === 'showcase_name')?.on === true;
          return {
            id: row.id,
            caption: row.caption,
            name: named ? row.name : null,
            batch: row.batch,
            photos: photos.map((m) => m.id),
          };
        }),
      );
      return { picks: picks.filter((p) => p.photos.length > 0) };
    },
  });

  // A showcased photo: only a ready photo of a picked record, whoever may see the showcase. The
  // record itself stays closed to them (J11.5).
  router.guarded({
    method: 'GET',
    url: '/api/showcase/:id/photos/:mediaId',
    permission: 'sessions.read',
    params: z.object({ id: z.uuid(), mediaId: z.uuid() }),
    handler: async ({ params, req, reply }) => {
      if (!storage) throw new HttpError(503, 'unavailable', 'Photos are not set up yet.');
      const media = await db
        .selectFrom('showcase_picks as p')
        .innerJoin('work_records as r', 'r.id', 'p.record_id')
        .innerJoin('media as m', (join) =>
          join.onRef('m.entity_id', '=', 'p.record_id').on('m.entity_type', '=', 'work_record'),
        )
        .select(['m.object_key', 'm.sha256'])
        .where('p.id', '=', params.id)
        .where('m.id', '=', params.mediaId)
        .where('m.kind', '=', 'dish_photo')
        .where('m.status', '=', 'ready')
        .where('r.status', '=', RECORD_STATUS.reviewed)
        .executeTakeFirst();
      if (!media) throw new HttpError(404, 'not_found', 'There is no such photo.');
      const etag = media.sha256 ? `"${media.sha256.toString('hex')}"` : undefined;
      reply.header('cache-control', 'private, no-cache');
      if (etag) reply.header('etag', etag);
      if (etag && req.headers['if-none-match'] === etag) return reply.code(304).send();
      const bytes = await storage.get(media.object_key);
      if (!bytes) throw new HttpError(404, 'not_found', 'There is no such photo.');
      return reply.header('content-type', 'image/jpeg').send(bytes);
    },
  });
}
