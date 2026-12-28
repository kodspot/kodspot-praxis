// Dish photos on a record (J5.3, J5.4). A photo is a media row: made with an upload address, the
// bytes go there, then the server compresses them (photo-prepare.ts) into the photo and a small
// copy for lists, with no metadata at all (no EXIF, no GPS). The address is a signed route here, on the PC and on S3 alike: the
// app writes the bytes to storage, and the browser never talks to S3 (ADR-0017 amendment).
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import {
  inTransaction,
  QUEUES,
  recordStatus,
  sql,
  writeAudit,
  type Db,
  type Queue,
} from '@praxis/db';
import {
  can,
  hasPermission,
  RECORD_STATUS,
  SESSION_STATUS,
  uuidv7,
  type RequestUser,
} from '@praxis/shared';
import { incomingKey, keyFor, mediaFileKeys, thumbKey, type Storage } from '@praxis/storage';
import { z } from 'zod';
import { PhotoBusy, preparePhotoFrom, type Prepared } from '../photo-prepare.ts';
import { HttpError, type Router } from '../routes.ts';
import { batchMembers, uploadClosesAt } from './sessions.ts';

// A phone that compresses (most) sends well under 2 MB; an old one that cannot sends the camera's
// original, which the server compresses (photo-prepare.ts).
export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;
const MAX_BYTES = MAX_UPLOAD_BYTES;
export const UPLOAD_ROUTE = '/api/media/:id/content';
const UPLOAD_MS = 15 * 60_000;
const SETTING = 'records.photos_per_dish';
const DEFAULT_PER_DISH = 6;
const MAX_PER_DISH = 10;

const IdParams = z.object({ id: z.uuid() });
export const PhotoView = z.object({
  id: z.string(),
  credit: z.string().nullable(),
  capturedAt: z.string().nullable(),
  late: z.boolean(),
});

const notFound = () => new HttpError(404, 'not_found', 'There is no such photo.');
const unavailable = () =>
  new HttpError(503, 'storage_unavailable', 'Photos are not set up on this server yet.');

/** The record's photos that are ready, oldest first. */
export async function photosOf(db: Db, recordId: string): Promise<z.input<typeof PhotoView>[]> {
  const rows = await db
    .selectFrom('media')
    .select(['id', 'credit_text', 'captured_at', 'synced_late'])
    .where('entity_type', '=', 'work_record')
    .where('entity_id', '=', recordId)
    .where('kind', '=', 'dish_photo')
    .where('status', '=', 'ready')
    .orderBy('created_at')
    .execute();
  return rows.map((p) => ({
    id: p.id,
    credit: p.credit_text,
    capturedAt: p.captured_at?.toISOString() ?? null,
    late: p.synced_late,
  }));
}

/** The college's limit per dish (J5.3): 6 unless set, never above 10. */
async function photosPerDish(db: Db): Promise<number> {
  const row = await db
    .selectFrom('tenant_settings')
    .select('value')
    .where('key', '=', SETTING)
    .executeTakeFirst();
  const value = Number(row?.value);
  return Number.isInteger(value) && value >= 1 ? Math.min(value, MAX_PER_DISH) : DEFAULT_PER_DISH;
}

/** The record a photo belongs to, with what the access rules need; a 404 that says nothing else. */
async function recordFor(db: Db, user: RequestUser, recordId: string) {
  const record = await db
    .selectFrom('work_records as r')
    .innerJoin('activity_sessions as s', 's.id', 'r.session_id')
    .select(['r.id', 'r.student_id', 'r.status', 'r.session_id', 's.batch_id'])
    .where('r.id', '=', recordId)
    .executeTakeFirst();
  if (!record) throw new HttpError(404, 'not_found', 'There is no such record.');
  const faculty = await db
    .selectFrom('batch_members')
    .select('user_id')
    .where('batch_id', '=', record.batch_id)
    .where('member_kind', '=', 'faculty')
    .where('left_on', 'is', null)
    .execute();
  const resource = { studentId: record.student_id, facultyIds: faculty.map((f) => f.user_id) };
  if (!can(user, 'records.read', resource))
    throw new HttpError(404, 'not_found', 'There is no such record.');
  return { record, canWrite: can(user, 'records.write', resource) };
}

/** Photos whose upload is being compressed right now, in this process. */
const handling = new Set<string>();
const busy = () =>
  new HttpError(503, 'busy', 'Photos are being prepared. This one is sent again shortly.');

/** Whether a photo has its small copy (photos made before it do not). */
function hasThumb(variants: unknown): boolean {
  return typeof variants === 'object' && variants !== null && 'thumb' in variants;
}

async function mediaFor(db: Db, id: string) {
  return db
    .selectFrom('media')
    .select([
      'id',
      'entity_id',
      'owner_user_id',
      'status',
      'object_key',
      'tenant_id',
      'sha256',
      'captured_at',
      'variants',
    ])
    .where('id', '=', id)
    .where('kind', '=', 'dish_photo')
    .executeTakeFirst();
}

const windowClosed = () =>
  new HttpError(
    409,
    'window_closed',
    'Photos for this session are closed. Ask your professor to reopen them.',
  );

/** Locks the record, which must still be a draft, and gives the end of its upload window. */
async function lockedDraft(trx: Db, recordId: string, sessionId: string) {
  const locked = await trx
    .selectFrom('work_records')
    .select('status')
    .where('id', '=', recordId)
    .forUpdate()
    .executeTakeFirstOrThrow();
  if (locked.status !== RECORD_STATUS.draft)
    throw new HttpError(409, 'locked', 'This record is submitted and can no longer be changed.');
  const session = await trx
    .selectFrom('activity_sessions as s')
    .select([uploadClosesAt.as('closes'), 's.status'])
    .where('s.id', '=', sessionId)
    .executeTakeFirstOrThrow();
  // A cancelled practical's sheets stay as they were, photos too (audit A15).
  if (session.status === SESSION_STATUS.archived)
    throw new HttpError(
      409,
      'locked',
      'This practical was cancelled: its sheets stay as they were and can no longer be changed.',
    );
  return session;
}

/** A signature for a disk upload address: which media row, until when. */
function sign(secret: string, mediaId: string, expires: number): string {
  return createHmac('sha256', secret).update(`upload:${mediaId}:${expires}`).digest('base64url');
}

/**
 * Whether an upload address is ours and not expired. Checked before any byte of the body is read
 * (app.ts), so a forged one holds none of the upload budget (audit A37), and again by the route.
 */
export function uploadAddressValid(
  secret: string,
  mediaId: string,
  expires: number,
  token: string,
): boolean {
  const expected = Buffer.from(sign(secret, mediaId, expires));
  const given = Buffer.from(token);
  return (
    Number.isFinite(expires) &&
    expires >= Date.now() &&
    given.length === expected.length &&
    timingSafeEqual(given, expected)
  );
}

/**
 * Refuses a photo past the college's limit for one dish. A pending photo counts while its upload
 * address lives (from when it was last asked for); one never finished stops counting after that.
 */
async function withinLimit(trx: Db, recordId: string, now: number, except?: string) {
  const { count } = await trx
    .selectFrom('media')
    .select((eb) => eb.fn.countAll<string>().as('count'))
    .where('entity_type', '=', 'work_record')
    .where('entity_id', '=', recordId)
    .where('kind', '=', 'dish_photo')
    .$if(except !== undefined, (qb) => qb.where('id', '!=', except ?? ''))
    .where((eb) =>
      eb.or([
        eb('status', 'in', ['processing', 'ready']),
        eb.and([eb('status', '=', 'pending'), eb('created_at', '>', new Date(now - UPLOAD_MS))]),
      ]),
    )
    .executeTakeFirstOrThrow();
  const limit = await photosPerDish(trx);
  if (Number(count) >= limit)
    throw new HttpError(409, 'photo_limit', `A dish takes up to ${limit} photos.`);
}

/** How many photos the dashboard shows: a row on a laptop. */
const LATEST_PHOTOS = 8;
const LatestPhoto = z.object({
  id: z.string(),
  recordId: z.string(),
  dish: z.string(),
  student: z.string(),
  urn: z.string().nullable(),
  batch: z.string(),
  takenAt: z.string(),
});

export function registerPhotos(
  router: Router,
  db: Db,
  storage: Storage | undefined,
  secret: string,
  queue: Queue,
): void {
  // Asks for a place to put one photo. Counted against the dish's limit, and only while the
  // upload window is open, or for a photo taken while it was (then flagged late).
  router.guarded({
    method: 'POST',
    url: '/api/records/:id/photos',
    permission: 'records.write',
    rateLimit: { max: 60, timeWindow: '1 hour', per: 'session' },
    params: IdParams,
    body: z.object({
      byteSize: z.number().int().min(1).max(MAX_BYTES),
      capturedAt: z.iso.datetime().optional(),
      credit: z.string().trim().max(200).optional(),
      /** Made on the device, so a photo sent again after a lost answer is the same photo. */
      clientId: z.uuid().optional(),
    }),
    response: z.object({
      mediaId: z.string(),
      upload: z.object({ url: z.string(), method: z.literal('PUT'), contentType: z.string() }),
      /** Already checked and kept: nothing more to send. */
      ready: z.boolean(),
    }),
    handler: async ({ user, params, body, req }) => {
      if (!storage) throw unavailable();
      const { record, canWrite } = await recordFor(db, user, params.id);
      if (!canWrite)
        throw new HttpError(403, 'forbidden', 'Only the student who owns a record changes it.');
      const id = body.clientId ?? uuidv7();
      const expires = Date.now() + UPLOAD_MS;
      const address = {
        url: `${UPLOAD_ROUTE.replace(':id', id)}?expires=${expires}&token=${sign(secret, id, expires)}`,
        method: 'PUT' as const,
        contentType: 'image/jpeg',
      };
      // Kept already (the answer to its upload was lost): it is on the record whatever happened
      // to the record since, so it is answered as kept before the draft is required.
      const kept = await db
        .selectFrom('media')
        .select(['owner_user_id', 'entity_id', 'status'])
        .where('id', '=', id)
        .executeTakeFirst();
      if (
        kept?.status === 'ready' &&
        kept.owner_user_id === user.id &&
        kept.entity_id === record.id
      )
        return { mediaId: id, upload: address, ready: true };
      return db.transaction().execute(async (trx) => {
        // The record is locked for the whole decision: a draft, its window, its count.
        const { closes } = await lockedDraft(trx, record.id, record.session_id);
        const now = Date.now();
        const captured = body.capturedAt ? Math.min(Date.parse(body.capturedAt), now) : now;
        // The device clock is not trusted for the deadline (ADR-0004): a capture time in the
        // future counts as now, and a photo synced late is flagged, never silently accepted.
        const insideWindow = now <= closes.getTime() || captured <= closes.getTime();
        // The same photo again (ADR-0004 rules 1 and 6): answered as before, never a second one.
        const again = await trx
          .selectFrom('media')
          .select(['owner_user_id', 'entity_id', 'status', 'created_at'])
          .where('id', '=', id)
          .forUpdate()
          .executeTakeFirst();
        if (again) {
          if (again.owner_user_id !== user.id || again.entity_id !== record.id) throw notFound();
          if (again.status === 'ready') return { mediaId: id, upload: address, ready: true };
          if (again.status !== 'pending')
            throw new HttpError(409, 'gone', 'This photo was removed or refused.');
          if (!insideWindow) throw windowClosed();
          // Its address expired, so it stopped counting: asked again, it counts again, within
          // the limit, from now.
          if (again.created_at.getTime() <= now - UPLOAD_MS) {
            await withinLimit(trx, record.id, now, id);
            await trx
              .updateTable('media')
              .set({ created_at: new Date(now) })
              .where('id', '=', id)
              .execute();
          }
          return { mediaId: id, upload: address, ready: false };
        }
        await withinLimit(trx, record.id, now);
        if (!insideWindow) throw windowClosed();
        const inserted = await trx
          .insertInto('media')
          .values({
            id,
            kind: 'dish_photo',
            owner_user_id: user.id,
            entity_type: 'work_record',
            entity_id: record.id,
            // From an id of the server's own, never the device's (audit A94): a reused id must not
            // land on a file the erasure archive still lists.
            object_key: keyFor('dish_photo', user.tenantId, uuidv7(), 'screen'),
            content_type: 'image/jpeg',
            byte_size: body.byteSize,
            credit_text: body.credit || null,
            captured_at: body.capturedAt ? new Date(captured) : null,
            synced_late: now > closes.getTime(),
          })
          .onConflict((oc) => oc.column('id').doNothing())
          .returning('id')
          .executeTakeFirst();
        // An id already used by another row (not ours, as checked above): refused, not a 500.
        if (!inserted) throw notFound();
        await writeAudit(trx, {
          actorId: user.id,
          action: 'photo.requested',
          entityType: 'media',
          entityId: id,
          after: { recordId: record.id },
          requestId: req.id,
        });
        return { mediaId: id, upload: address, ready: false };
      });
    },
  });

  // The upload address: the signature stands in for a session, for one upload that expires.
  router.open({
    method: 'PUT',
    url: UPLOAD_ROUTE,
    params: IdParams,
    query: z.object({ expires: z.coerce.number().int(), token: z.string().max(100) }),
    handler: async ({ params, query, req, reply }) => {
      if (!storage) throw unavailable();
      if (!uploadAddressValid(secret, params.id, query.expires, query.token))
        return reply
          .code(403)
          .send({ error: 'bad_upload', message: 'This upload address is not valid.' });
      const media = await mediaFor(db, params.id);
      if (!media || media.status !== 'pending') return reply.code(404).send({ error: 'not_found' });
      const body: unknown = req.body;
      if (!(body instanceof Buffer) || body.length === 0 || body.length > MAX_BYTES)
        throw new HttpError(400, 'bad_upload', 'Send one photo of at most 25 MB.');
      await storage.put(incomingKey(media.tenant_id, media.id), body);
      return { ok: true };
    },
  });

  // The upload is done: check it, keep only the picture, and show it on the record.
  router.guarded({
    method: 'POST',
    url: '/api/media/:id/uploaded',
    permission: 'records.write',
    params: IdParams,
    response: PhotoView,
    handler: async ({ user, params, req }) => {
      if (!storage) throw unavailable();
      const media = await mediaFor(db, params.id);
      if (!media || media.owner_user_id !== user.id || !media.entity_id) throw notFound();
      if (media.status === 'ready') {
        const [kept] = (await photosOf(db, media.entity_id)).filter((p) => p.id === media.id);
        if (kept) return kept;
      }
      if (media.status !== 'pending')
        throw new HttpError(409, 'gone', 'This photo was removed or refused.');
      const recordId = media.entity_id;
      const incoming = incomingKey(media.tenant_id, media.id);
      // One call per photo at a time: a repeat waits for the phone's next try.
      if (handling.has(media.id)) throw busy();
      handling.add(media.id);
      // The upload is used once, kept or refused: the original (an old phone's, with its EXIF) never
      // waits under incoming/ for the bucket's 2-day rule. A retry sends the bytes again.
      let used = false;
      const keep = async () => {
        // Loaded and compressed in its turn, before the transaction: the slow part, holding no lock.
        const clean = await preparePhotoFrom(() => storage.get(incoming)).catch(
          (error: unknown) => {
            if (error instanceof PhotoBusy) throw busy();
            throw error;
          },
        );
        if (!clean) return null;
        used = true;
        // Written before the transaction (audit A92): a slow store never holds the record's lock
        // or a pool connection. Removed again below unless the photo is kept.
        const small = thumbKey(media.object_key);
        if (clean.ok) {
          if (small) await storage.put(small, clean.thumb.bytes);
          await storage.put(media.object_key, clean.photo.bytes);
        }
        let kept = false;
        let answered = false;
        try {
          const outcome = await finish(clean);
          answered = true;
          kept = outcome === 'ready';
          return outcome;
        } finally {
          // A commit that failed may still have been applied: a photo the database holds as ready
          // keeps its files, and one that cannot be read now keeps them too (review of A92).
          const held = answered
            ? 'not kept'
            : await mediaFor(db, media.id).then(
                (row) => row?.status ?? 'gone',
                () => 'unknown',
              );
          if (clean.ok && !kept && held !== 'ready' && held !== 'unknown')
            for (const key of mediaFileKeys(media.object_key))
              // The answer is about the save, not about this file.
              await storage.remove(key).catch(() => undefined);
        }
      };
      const finish = (clean: Prepared) =>
        db.transaction().execute(async (trx) => {
          const session = await trx
            .selectFrom('work_records')
            .select('session_id')
            .where('id', '=', recordId)
            .executeTakeFirstOrThrow();
          const { closes } = await lockedDraft(trx, recordId, session.session_id);
          const current = await trx
            .selectFrom('media')
            .select('status')
            .where('id', '=', media.id)
            .forUpdate()
            .executeTakeFirstOrThrow();
          if (current.status === 'ready') return 'ready' as const;
          if (current.status !== 'pending')
            throw new HttpError(409, 'gone', 'This photo was removed or refused.');
          const now = Date.now();
          const captured = media.captured_at?.getTime() ?? now;
          const reject = async (reason: string) => {
            await trx
              .updateTable('media')
              .set({ status: 'rejected' })
              .where('id', '=', media.id)
              .execute();
            await recordStatus(trx, {
              entityType: 'media',
              entityId: media.id,
              from: 'pending',
              to: 'rejected',
              actorId: user.id,
              reason,
            });
          };
          if (!clean.ok) {
            await reject(clean.reason);
            return clean.reason;
          }
          if (now > closes.getTime() && captured > closes.getTime()) {
            await reject('window_closed');
            return 'window_closed' as const;
          }
          const { photo, thumb } = clean;
          await trx
            .updateTable('media')
            .set({
              status: 'ready',
              byte_size: photo.bytes.length,
              sha256: createHash('sha256').update(photo.bytes).digest(),
              variants: sql`${JSON.stringify({
                screen: { width: photo.width, height: photo.height },
                thumb: { width: thumb.width, height: thumb.height },
              })}::jsonb`,
              // Late is decided when the photo arrives, by the server's clock.
              synced_late: now > closes.getTime(),
            })
            .where('id', '=', media.id)
            .execute();
          await recordStatus(trx, {
            entityType: 'media',
            entityId: media.id,
            from: 'pending',
            to: 'ready',
            actorId: user.id,
          });
          await writeAudit(trx, {
            actorId: user.id,
            action: 'photo.added',
            entityType: 'media',
            entityId: media.id,
            after: { recordId },
            requestId: req.id,
          });
          return 'ready' as const;
        });
      let outcome: Awaited<ReturnType<typeof keep>>;
      try {
        outcome = await keep();
      } finally {
        handling.delete(media.id);
        if (used) await storage.remove(incoming);
      }
      if (outcome === null) {
        // Nothing uploaded: another call for the same photo may have kept it already.
        const [kept] = (await photosOf(db, recordId)).filter((p) => p.id === media.id);
        if (kept) return kept;
        throw new HttpError(400, 'not_uploaded', 'The photo has not arrived yet.');
      }
      if (outcome === 'window_closed') throw windowClosed();
      if (outcome !== 'ready')
        throw new HttpError(
          400,
          'bad_photo',
          outcome === 'too_large'
            ? 'This photo is too large.'
            : outcome === 'heic'
              ? 'This photo is in HEIC format. Set the camera to JPEG ("Most compatible"), or choose another photo.'
              : 'This file is not a photo.',
        );
      const [photo] = (await photosOf(db, media.entity_id)).filter((p) => p.id === media.id);
      if (!photo) throw notFound();
      return photo;
    },
  });

  // The newest dish photos for the staff dashboard (Kishan, 16 Dec 2026): today's come first, as
  // the newest. The principal sees the whole college; a professor, the batches they teach now.
  // Staff only (students have their own sheets), each photo checked as its record is.
  router.guarded({
    method: 'GET',
    url: '/api/photos/latest',
    permission: 'sessions.manage',
    response: z.object({ photos: z.array(LatestPhoto) }),
    handler: async ({ user }) => {
      let query = db
        .selectFrom('media as m')
        .innerJoin('work_records as r', 'r.id', 'm.entity_id')
        .innerJoin('users as u', 'u.id', 'r.student_id')
        .innerJoin('activity_sessions as s', 's.id', 'r.session_id')
        .innerJoin('batches as b', 'b.id', 's.batch_id')
        .select([
          'm.id',
          'm.created_at',
          'r.id as record_id',
          'r.student_id',
          'r.dish_name',
          'u.name',
          'u.urn',
          's.batch_id',
          'b.name as batch',
        ])
        .where('m.kind', '=', 'dish_photo')
        .where('m.status', '=', 'ready')
        .where('m.entity_type', '=', 'work_record');
      if (!user.permissions.has('academic.manage'))
        query = query.where('s.batch_id', 'in', (eb) =>
          eb
            .selectFrom('batch_members')
            .select('batch_id')
            .where('user_id', '=', user.id)
            .where('member_kind', '=', 'faculty')
            .where('left_on', 'is', null),
        );
      const rows = await query.orderBy('m.created_at', 'desc').limit(LATEST_PHOTOS).execute();
      const batches = [...new Set(rows.map((r) => r.batch_id))];
      const faculty =
        batches.length === 0
          ? []
          : await db
              .selectFrom('batch_members')
              .select(['batch_id', 'user_id'])
              .where('batch_id', 'in', batches)
              .where('member_kind', '=', 'faculty')
              .where('left_on', 'is', null)
              .execute();
      return {
        photos: rows
          .filter((r) =>
            can(user, 'records.read', {
              studentId: r.student_id,
              facultyIds: faculty.filter((f) => f.batch_id === r.batch_id).map((f) => f.user_id),
            }),
          )
          .map((r) => ({
            id: r.id,
            recordId: r.record_id,
            dish: r.dish_name,
            student: r.name,
            urn: r.urn,
            batch: r.batch,
            takenAt: r.created_at.toISOString(),
          })),
      };
    },
  });

  // A photo, for whoever may read its record. The bytes never change, so browsers may keep them.
  router.guarded({
    method: 'GET',
    url: '/api/media/:id',
    permission: 'records.read',
    params: IdParams,
    // The small copy for lists; the photo itself by default (and for photos made before it).
    query: z.object({ size: z.enum(['thumb', 'photo']).default('photo') }),
    handler: async ({ user, params, query, req, reply }) => {
      if (!storage) throw unavailable();
      const media = await mediaFor(db, params.id);
      if (!media || media.status !== 'ready' || !media.entity_id) throw notFound();
      await recordFor(db, user, media.entity_id);
      // Asked every time, so the access check always runs and a removed photo stops showing; the
      // validator spares the bytes when the browser already has them.
      const small =
        query.size === 'thumb' && hasThumb(media.variants) ? thumbKey(media.object_key) : null;
      const etag = media.sha256
        ? `"${media.sha256.toString('hex')}${small ? '-thumb' : ''}"`
        : undefined;
      reply.header('cache-control', 'private, no-cache');
      if (etag) reply.header('etag', etag);
      if (etag && req.headers['if-none-match'] === etag) return reply.code(304).send();
      const bytes = await storage.get(small ?? media.object_key);
      if (!bytes) throw notFound();
      return reply.header('content-type', 'image/jpeg').send(bytes);
    },
  });

  router.guarded({
    method: 'POST',
    url: '/api/media/:id/remove',
    permission: 'records.write',
    params: IdParams,
    response: z.object({ ok: z.literal(true) }),
    handler: async ({ user, params, req }) => {
      if (!storage) throw unavailable();
      const media = await mediaFor(db, params.id);
      if (!media || media.owner_user_id !== user.id || !media.entity_id || media.status !== 'ready')
        throw notFound();
      const recordId = media.entity_id;
      await db.transaction().execute(async (trx) => {
        const record = await trx
          .selectFrom('work_records')
          .select('status')
          .where('id', '=', recordId)
          .forUpdate()
          .executeTakeFirstOrThrow();
        if (record.status !== RECORD_STATUS.draft)
          throw new HttpError(
            409,
            'locked',
            'This record is submitted and can no longer be changed.',
          );
        await trx
          .updateTable('media')
          .set({ status: 'deleted' })
          .where('id', '=', media.id)
          .execute();
        await recordStatus(trx, {
          entityType: 'media',
          entityId: media.id,
          from: 'ready',
          to: 'deleted',
          actorId: user.id,
        });
        await writeAudit(trx, {
          actorId: user.id,
          action: 'photo.removed',
          entityType: 'media',
          entityId: media.id,
          after: { recordId },
          requestId: req.id,
        });
      });
      for (const key of mediaFileKeys(media.object_key)) await storage.remove(key);
      return { ok: true as const };
    },
  });

  // Staff take a photo down (SECURITY.md section 7, audit A35): the batch's professor or the
  // principal, on any record, signed off or not, with a reason the student reads. The files go;
  // the row stays, taken down, for the history.
  router.guarded({
    method: 'POST',
    url: '/api/media/:id/take-down',
    // records.review on the batch, or academic.manage: no one key holds both (checked below).
    permission: 'records.read',
    rateLimit: { max: 30, timeWindow: '1 hour', per: 'session' },
    params: IdParams,
    body: z.object({ reason: z.string().trim().min(3).max(500) }),
    response: z.object({ ok: z.literal(true) }),
    handler: async ({ user, params, body, req }) => {
      const principal = can(user, 'academic.manage');
      if (!principal && !hasPermission(user, 'records.review'))
        throw new HttpError(403, 'forbidden', 'You do not have permission to do this.');
      if (!storage) throw unavailable();
      const media = await mediaFor(db, params.id);
      if (!media || !media.entity_id || media.status !== 'ready') throw notFound();
      const recordId = media.entity_id;
      const record = await db
        .selectFrom('work_records as r')
        .innerJoin('activity_sessions as s', 's.id', 'r.session_id')
        .select(['r.student_id', 'r.dish_name', 's.batch_id'])
        .where('r.id', '=', recordId)
        .executeTakeFirst();
      if (!record) throw notFound();
      const { facultyIds } = await batchMembers(db, record.batch_id);
      if (!principal && !can(user, 'records.review', { studentId: record.student_id, facultyIds }))
        throw notFound();
      // The files first: a failure leaves the photo up, to be taken down again.
      for (const key of mediaFileKeys(media.object_key)) await storage.remove(key);
      await db.transaction().execute(async (trx) => {
        const taken = await trx
          .updateTable('media')
          .set({ status: 'taken_down' })
          .where('id', '=', media.id)
          .where('status', '=', 'ready')
          .executeTakeFirst();
        if (taken.numUpdatedRows === 0n) throw notFound();
        await recordStatus(trx, {
          entityType: 'media',
          entityId: media.id,
          from: 'ready',
          to: 'taken_down',
          actorId: user.id,
          reason: body.reason,
        });
        await writeAudit(trx, {
          actorId: user.id,
          action: 'photo.taken_down',
          entityType: 'media',
          entityId: media.id,
          after: { recordId, reason: body.reason },
          requestId: req.id,
        });
        // A journal that printed it can no longer be downloaded; the student makes it again. One
        // being made checks its photos under a lock before it is kept, and is made again (worker).
        const now = new Date();
        const journals = await trx
          .updateTable('pdf_exports')
          .set({ expires_at: now })
          .where('status', '=', 'ready')
          .where('expires_at', '>', now)
          .where('id', 'in', (eb) =>
            eb.selectFrom('pdf_export_items').select('export_id').where('record_id', '=', recordId),
          )
          .returning('media_id')
          .execute();
        // A bundle of the student's data, ready to download, is made again without it: they still
        // get their copy, and an erasure still waits for it (retention.ts, asking).
        const bundles = await trx
          .selectFrom('rights_requests')
          .select(['id', 'bundle_media_id'])
          .where('user_id', '=', record.student_id)
          .where('bundle_status', '=', 'ready')
          .where('bundle_expires_at', '>', now)
          .forUpdate()
          .execute();
        for (const bundle of bundles) {
          await trx
            .updateTable('rights_requests')
            .set({ bundle_status: 'pending', bundle_media_id: null, bundle_expires_at: null })
            .where('id', '=', bundle.id)
            .execute();
          await queue.send(
            QUEUES.bundle,
            { tenantId: user.tenantId, requestId: bundle.id },
            { db: inTransaction(trx) },
          );
        }
        // The old files are past their day: in no new bundle, and gone with the night's sweep.
        const files = [
          ...journals.map((j) => j.media_id),
          ...bundles.map((b) => b.bundle_media_id),
        ].filter((id) => id !== null);
        if (files.length > 0)
          await trx
            .updateTable('media')
            .set({ delete_after: now })
            .where('id', 'in', files)
            .execute();
        await trx
          .insertInto('notifications')
          .values({
            user_id: record.student_id,
            type: 'photo_taken_down',
            title: `A photo was taken off your ${record.dish_name} record`.slice(0, 200),
            body: body.reason,
            link: `/records/${recordId}`,
          })
          .execute();
      });
      return { ok: true as const };
    },
  });
}
