// Sharing a dish (J9). A student shares a picture of their own record's dish: the card is made here
// on request and not kept; their phone shares it, or saves it, and copies the caption. Sharing
// needs the student's consent, and for a student under 18 a parent's letter (J9.3). By default only
// reviewed work can be shared, and the card names the college only on reviewed work (J9.4). Each
// share is logged with its platform and design; the caption never reaches the server (J9.5).
import { setSettings, setting, writeAudit, type Db } from '@praxis/db';
import {
  can,
  RECORD_STATUS,
  setResourceRule,
  SHARE_PLATFORM_KEYS,
  SHARE_PLATFORMS,
  SHARE_TEMPLATES,
  shareHashtags,
  type RequestUser,
} from '@praxis/shared';
import type { Storage } from '@praxis/storage';
import { z } from 'zod';
import { collegeToday } from '../people.ts';
import { HttpError, type Router } from '../routes.ts';
import { askerGone, CardsBusy, renderCard } from '../share-card.ts';
import { privacyState } from './privacy.ts';

const IdParams = z.object({ id: z.uuid() });

// A student shares their own records only.
setResourceRule('records.share', (user, record) => record.studentId === user.id);

const NAME_MINOR = 'Your name stays off the picture until you are 18.';

/** The line above the dish on the card: a dish's sheet or an activity's (ADR-0028). */
const KIND_LABEL: Record<string, string> = {
  food_production: 'Food production',
  activity: 'Activity',
};

/** Why a record cannot be shared, or null when it can. The screen explains each. */
const BLOCKS = ['consent', 'parent_letter', 'not_submitted', 'not_reviewed', 'no_photo'] as const;
type Block = (typeof BLOCKS)[number];
const MESSAGES: Record<Block, string> = {
  consent: 'Turn on sharing in your privacy choices first.',
  parent_letter: 'Sharing needs a letter from your parent, recorded by your college.',
  not_submitted: 'Submit this record first.',
  not_reviewed: 'Your college shares only records a professor has reviewed.',
  no_photo: 'Add a photo of the dish first.',
};

const dateOf = (day: string) =>
  new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeZone: 'UTC' }).format(
    new Date(`${day}T00:00:00Z`),
  );

/** The student's own record as sharing needs it, and whether it may be shared now. */
async function shareable(db: Db, user: RequestUser, id: string) {
  const record = await db
    .selectFrom('work_records')
    .select(['id', 'student_id', 'dish_name', 'record_on', 'status', 'kind'])
    .where('id', '=', id)
    .executeTakeFirst();
  if (!record || !can(user, 'records.share', { studentId: record.student_id }))
    throw new HttpError(404, 'not_found', 'There is no such record.');
  const [privacy, person, today, reviewedOnly, photos] = await Promise.all([
    privacyState(db, user.id),
    db
      .selectFrom('users')
      .select(['minor_until', 'age_confirmed_at'])
      .where('id', '=', user.id)
      .executeTakeFirstOrThrow(),
    collegeToday(db),
    setting(db, 'sharing.reviewed_only'),
    db
      .selectFrom('media')
      .select(['id', 'object_key'])
      .where('kind', '=', 'dish_photo')
      .where('entity_type', '=', 'work_record')
      .where('entity_id', '=', record.id)
      .where('status', '=', 'ready')
      .orderBy('created_at')
      .execute(),
  ]);
  const consent = privacy.purposes.find((p) => p.key === 'social_sharing');
  const reviewed = record.status === RECORD_STATUS.reviewed;
  let block: Block | null = null;
  if (consent?.locked) block = 'parent_letter';
  else if (!consent?.on) block = 'consent';
  else if (record.status === RECORD_STATUS.draft) block = 'not_submitted';
  else if (reviewedOnly && !reviewed) block = 'not_reviewed';
  else if (photos.length === 0) block = 'no_photo';
  // Never the name of a student under 18, whether or not the college asks for a parent's letter:
  // a letter agrees to the dish and the college on the picture, not the name (audit A78).
  // Nor before the age question is answered: until then nobody knows.
  const minor =
    person.age_confirmed_at === null || (person.minor_until !== null && person.minor_until > today);
  return { record, reviewed, photos, block, nameAllowed: !minor };
}

function refuse(block: Block): HttpError {
  return new HttpError(403, `share_${block}`, MESSAGES[block]);
}

export function registerSharing(
  router: Router,
  db: Db,
  storage: Storage | undefined,
  typst: string | undefined,
): void {
  // The principal's choice (J9.4): only reviewed work, or submitted work too (never naming the
  // college on it).
  const SharingSettings = z.object({ reviewedOnly: z.boolean() });
  router.guarded({
    method: 'GET',
    url: '/api/settings/sharing',
    permission: 'settings.manage',
    response: SharingSettings,
    handler: async () => ({ reviewedOnly: await setting(db, 'sharing.reviewed_only') }),
  });
  router.guarded({
    method: 'PUT',
    url: '/api/settings/sharing',
    permission: 'settings.manage',
    body: SharingSettings,
    response: SharingSettings,
    handler: async ({ user, body, req }) => {
      const before = { reviewedOnly: await setting(db, 'sharing.reviewed_only') };
      await db.transaction().execute(async (trx) => {
        await setSettings(trx, user.id, { 'sharing.reviewed_only': body.reviewedOnly });
        await writeAudit(trx, {
          actorId: user.id,
          action: 'settings.sharing_changed',
          entityType: 'tenant_settings',
          before,
          after: body,
          requestId: req.id,
        });
      });
      return { reviewedOnly: await setting(db, 'sharing.reviewed_only') };
    },
  });

  // What the composer needs, or why the record cannot be shared yet (J9.3, J9.4).
  router.guarded({
    method: 'GET',
    url: '/api/records/:id/share',
    permission: 'records.share',
    params: IdParams,
    response: z.object({
      record: z.object({ id: z.string(), dish: z.string(), date: z.string() }),
      block: z.enum(BLOCKS).nullable(),
      message: z.string().nullable(),
      photos: z.array(z.object({ id: z.string() })),
      /** Whether the card and the hashtags may name the college. */
      collegeShown: z.boolean(),
      /** Whether the student may put their name on it: not under 18 (the letter does not cover it). */
      nameAllowed: z.boolean(),
      hashtags: z.array(z.string()),
      available: z.boolean(),
    }),
    handler: async ({ user, params, req }) => {
      const { record, reviewed, photos, block, nameAllowed } = await shareable(db, user, params.id);
      const college = reviewed ? (req.tenant?.name ?? null) : null;
      return {
        record: { id: record.id, dish: record.dish_name, date: dateOf(record.record_on) },
        block,
        message: block ? MESSAGES[block] : null,
        photos: photos.map((p) => ({ id: p.id })),
        collegeShown: college !== null,
        nameAllowed,
        hashtags: shareHashtags(record.dish_name, college),
        available: !!storage && !!typst,
      };
    },
  });

  // The card itself (J9.1): exactly the picture that will be shared. Never cached.
  router.guarded({
    method: 'POST',
    url: '/api/records/:id/share/card',
    permission: 'records.share',
    params: IdParams,
    // Each change in the composer makes a new preview.
    rateLimit: { max: 120, timeWindow: '1 hour', per: 'session' },
    body: z.object({
      photoId: z.uuid(),
      template: z.enum(SHARE_TEMPLATES),
      platform: z.enum(SHARE_PLATFORM_KEYS),
      withName: z.boolean(),
    }),
    handler: async ({ user, params, body, req, reply }) => {
      if (!storage || !typst)
        throw new HttpError(503, 'unavailable', 'Sharing is not set up on this server yet.');
      // The connection closed before an answer: a newer choice in the composer cancelled this one.
      const gone = askerGone(reply);
      const { record, reviewed, photos, block, nameAllowed } = await shareable(db, user, params.id);
      if (block) throw refuse(block);
      if (body.withName && !nameAllowed) throw new HttpError(403, 'share_name_minor', NAME_MINOR);
      const photo = photos.find((p) => p.id === body.photoId);
      if (!photo) throw new HttpError(400, 'invalid_request', 'This photo is not on this record.');
      let card: Buffer | null;
      try {
        card = await renderCard(
          typst,
          {
            template: body.template,
            size: SHARE_PLATFORMS[body.platform].size,
            dish: record.dish_name,
            kind: KIND_LABEL[record.kind] ?? 'Food production',
            date: dateOf(record.record_on),
            college: reviewed ? (req.tenant?.name ?? null) : null,
            student: body.withName ? user.name : null,
          },
          async () => {
            const bytes = await storage.get(photo.object_key);
            if (!bytes) throw new HttpError(409, 'gone', 'This photo is no longer here.');
            return bytes;
          },
          gone,
        );
      } catch (error) {
        if (error instanceof CardsBusy)
          throw new HttpError(503, 'busy', 'Many pictures are being made. Try again in a moment.');
        throw error;
      }
      if (!card) return reply.code(204).send();
      return reply
        .header('cache-control', 'private, no-store')
        .header('content-type', 'image/jpeg')
        .send(card);
    },
  });

  // A share, once the phone reports it shared or saved (J9.5). No caption is sent or kept.
  router.guarded({
    method: 'POST',
    url: '/api/records/:id/share/log',
    permission: 'records.share',
    params: IdParams,
    rateLimit: { max: 60, timeWindow: '1 hour', per: 'session' },
    body: z.object({
      platform: z.enum(SHARE_PLATFORM_KEYS),
      template: z.enum(SHARE_TEMPLATES),
      method: z.enum(['native', 'download']),
      withName: z.boolean(),
    }),
    response: z.object({ ok: z.literal(true) }),
    handler: async ({ user, params, body }) => {
      const { record, block, nameAllowed } = await shareable(db, user, params.id);
      if (block) throw refuse(block);
      if (body.withName && !nameAllowed) throw new HttpError(403, 'share_name_minor', NAME_MINOR);
      await db
        .insertInto('share_events')
        .values({
          user_id: user.id,
          record_id: record.id,
          platform: body.platform,
          template_key: body.template,
          method: body.method,
          with_name: body.withName,
        })
        .execute();
      return { ok: true as const };
    },
  });
}
