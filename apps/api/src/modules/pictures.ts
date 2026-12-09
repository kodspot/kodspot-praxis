// Pictures (Kishan, 9 Dec 2026): a person picks an avatar or sends a photo of themselves, as the
// principal allows; the photo needs its own consent (privacy.ts) and is checked each time it is
// shown (pictures.ts). Someone else's photo is read through People (people.ts).
import { createHash } from 'node:crypto';
import { writeAudit, type Db } from '@praxis/db';
import { AVATAR_KEYS, PICTURE_MODES, uuidv7 } from '@praxis/shared';
import { keyFor, type Storage } from '@praxis/storage';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { PhotoBusy, preparePhoto } from '../photo-prepare.ts';
import { avatarsOffered, pictureMode, pictureOf, photosOffered, squareOf } from '../pictures.ts';
import { HttpError, type Router } from '../routes.ts';
import { setSettings } from '../settings.ts';
import { privacyState } from './privacy.ts';

const PictureView = z.object({
  mode: z.enum(PICTURE_MODES),
  /** The avatar chosen, kept even while the college shows photos only. */
  avatar: z.enum(AVATAR_KEYS).nullable(),
  /** The photo kept, shown or not. */
  hasPhoto: z.boolean(),
  /** What others see now. */
  shown: z.object({ avatar: z.enum(AVATAR_KEYS).nullable(), photoId: z.string().nullable() }),
  /** The photo's own consent (PRIVACY.md section 4): locked for a student under 18 without a
   * parent's letter that covers it. */
  consent: z.object({ on: z.boolean(), locked: z.boolean() }),
});

const unavailable = () =>
  new HttpError(503, 'storage_unavailable', 'Photos are not set up on this server yet.');

/** Sends a kept photo's bytes, checked by the caller; the id is its version. */
export async function sendPhoto(
  db: Db,
  storage: Storage | undefined,
  photoId: string,
  req: FastifyRequest,
  reply: FastifyReply,
) {
  if (!storage) throw unavailable();
  const media = await db
    .selectFrom('media')
    .select('object_key')
    .where('id', '=', photoId)
    .executeTakeFirst();
  if (!media) throw new HttpError(404, 'not_found', 'There is no photo.');
  const etag = `"${photoId}"`;
  reply.header('cache-control', 'private, no-cache');
  reply.header('etag', etag);
  if (req.headers['if-none-match'] === etag) return reply.code(304).send();
  const bytes = await storage.get(media.object_key);
  if (!bytes) throw new HttpError(404, 'not_found', 'There is no photo.');
  return reply.header('content-type', 'image/jpeg').send(bytes);
}

/** Every kept photo of a person goes: the rows in the transaction, the files after it. */
async function dropPhotos(trx: Db, userId: string): Promise<string[]> {
  const old = await trx
    .deleteFrom('media')
    .where('kind', '=', 'profile_photo')
    .where('owner_user_id', '=', userId)
    .returning('object_key')
    .execute();
  return old.map((m) => m.object_key);
}

export function registerPictures(router: Router, db: Db, storage: Storage | undefined): void {
  const view = async (userId: string): Promise<z.input<typeof PictureView>> => {
    const [mode, profile, photo, shown, privacy] = await Promise.all([
      pictureMode(db),
      db
        .selectFrom('user_profiles')
        .select('avatar')
        .where('user_id', '=', userId)
        .executeTakeFirst(),
      db
        .selectFrom('media')
        .select('id')
        .where('kind', '=', 'profile_photo')
        .where('owner_user_id', '=', userId)
        .where('status', '=', 'ready')
        .executeTakeFirst(),
      pictureOf(db, userId),
      privacyState(db, userId),
    ]);
    const consent = privacy.purposes.find((p) => p.key === 'profile_photo');
    const avatar = AVATAR_KEYS.find((k) => k === profile?.avatar) ?? null;
    return {
      mode,
      avatar,
      hasPhoto: !!photo,
      shown,
      consent: { on: consent?.on ?? false, locked: consent?.locked ?? true },
    };
  };
  const removeFiles = async (keys: string[]) => {
    for (const key of keys) await storage?.remove(key);
  };

  router.guarded({
    method: 'GET',
    url: '/api/me/picture',
    permission: 'profile.read',
    response: PictureView,
    handler: async ({ user }) => view(user.id),
  });

  router.guarded({
    method: 'PUT',
    url: '/api/me/picture/avatar',
    permission: 'profile.read',
    body: z.object({ avatar: z.enum(AVATAR_KEYS).nullable() }),
    response: PictureView,
    rateLimit: { max: 60, timeWindow: '1 hour', per: 'session' },
    handler: async ({ user, body, req }) => {
      if (!avatarsOffered(await pictureMode(db)))
        throw new HttpError(409, 'not_offered', 'Your college uses photos, not avatars.');
      await db.transaction().execute(async (trx) => {
        await trx
          .insertInto('user_profiles')
          .values({ user_id: user.id, avatar: body.avatar })
          .onConflict((oc) =>
            oc.columns(['tenant_id', 'user_id']).doUpdateSet({ avatar: body.avatar }),
          )
          .execute();
        await writeAudit(trx, {
          actorId: user.id,
          action: 'picture.avatar_changed',
          entityType: 'user',
          entityId: user.id,
          after: { avatar: body.avatar },
          requestId: req.id,
        });
      });
      return view(user.id);
    },
  });

  // A photo of the person, made small on the phone and sent as base64 JPEG, as a selfie is. The
  // server decodes it again (no metadata survives) and keeps one square.
  router.guarded({
    method: 'PUT',
    url: '/api/me/picture/photo',
    permission: 'profile.read',
    body: z.object({ jpeg: z.string().min(1).max(700_000) }),
    response: PictureView,
    rateLimit: { max: 20, timeWindow: '1 hour', per: 'session' },
    handler: async ({ user, body, req }) => {
      if (!storage) throw unavailable();
      if (!photosOffered(await pictureMode(db)))
        throw new HttpError(409, 'not_offered', 'Your college uses avatars, not photos.');
      const consent = (await privacyState(db, user.id)).purposes.find(
        (p) => p.key === 'profile_photo',
      );
      if (!consent?.on)
        throw new HttpError(
          403,
          'consent_required',
          consent?.locked
            ? 'Your college needs a letter from your parent before you can add a photo.'
            : 'Turn on your consent for a profile photo first.',
        );
      const prepared = await preparePhoto(Buffer.from(body.jpeg, 'base64')).catch(
        (error: unknown) => {
          if (error instanceof PhotoBusy)
            throw new HttpError(503, 'busy', 'Busy with other photos. Try again in a moment.');
          throw error;
        },
      );
      if (!prepared.ok)
        throw new HttpError(400, 'bad_photo', 'This photo could not be read. Try another one.');
      const square = await squareOf(prepared.photo.bytes);
      const id = uuidv7();
      const key = keyFor('profile_photo', user.tenantId, id, 'photo');
      await storage.put(key, square);
      let old: string[] = [];
      try {
        old = await db.transaction().execute(async (trx) => {
          const dropped = await dropPhotos(trx, user.id);
          await trx
            .insertInto('media')
            .values({
              id,
              kind: 'profile_photo',
              owner_user_id: user.id,
              entity_type: 'user',
              entity_id: user.id,
              object_key: key,
              content_type: 'image/jpeg',
              byte_size: square.length,
              sha256: createHash('sha256').update(square).digest(),
              status: 'ready',
            })
            .execute();
          await writeAudit(trx, {
            actorId: user.id,
            action: 'picture.photo_set',
            entityType: 'media',
            entityId: id,
            requestId: req.id,
          });
          return dropped;
        });
      } catch (error) {
        await removeFiles([key]);
        throw error;
      }
      await removeFiles(old);
      return view(user.id);
    },
  });

  router.guarded({
    method: 'POST',
    url: '/api/me/picture/photo/remove',
    permission: 'profile.read',
    response: PictureView,
    handler: async ({ user, req }) => {
      const old = await db.transaction().execute(async (trx) => {
        const dropped = await dropPhotos(trx, user.id);
        if (dropped.length > 0)
          await writeAudit(trx, {
            actorId: user.id,
            action: 'picture.photo_removed',
            entityType: 'user',
            entityId: user.id,
            requestId: req.id,
          });
        return dropped;
      });
      await removeFiles(old);
      return view(user.id);
    },
  });

  // The person's own photo, while it is shown.
  router.guarded({
    method: 'GET',
    url: '/api/me/picture/photo',
    permission: 'profile.read',
    handler: async ({ user, req, reply }) => {
      const { photoId } = await pictureOf(db, user.id);
      if (!photoId) throw new HttpError(404, 'not_found', 'There is no photo.');
      return sendPhoto(db, storage, photoId, req, reply);
    },
  });

  router.guarded({
    method: 'GET',
    url: '/api/settings/pictures',
    permission: 'settings.manage',
    response: z.object({ mode: z.enum(PICTURE_MODES) }),
    handler: async () => ({ mode: await pictureMode(db) }),
  });

  router.guarded({
    method: 'PUT',
    url: '/api/settings/pictures',
    permission: 'settings.manage',
    body: z.object({ mode: z.enum(PICTURE_MODES) }),
    response: z.object({ mode: z.enum(PICTURE_MODES) }),
    handler: async ({ user, body, req }) => {
      await db.transaction().execute(async (trx) => {
        const before = await pictureMode(trx);
        await setSettings(trx, user.id, { 'profile.picture': body.mode });
        await writeAudit(trx, {
          actorId: user.id,
          action: 'settings.pictures_changed',
          entityType: 'tenant_settings',
          before: { mode: before },
          after: body,
          requestId: req.id,
        });
      });
      return { mode: await pictureMode(db) };
    },
  });
}
