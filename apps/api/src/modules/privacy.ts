// The privacy centre (J1.8, PRIVACY.md section 4): the notice at first sign-in, a switch per
// optional purpose, and the principal's record of a parent letter for a student under 18.
// consent_entries is append-only: every change is a new entry, the newest one counts.
import { writeAudit, type Db } from '@praxis/db';
import { NOTICE_VERSION, OPTIONAL_PURPOSES, type RequestUser } from '@praxis/shared';
import { z } from 'zod';
import { collegeToday, visibleTo } from '../people.ts';
import { HttpError, type Router } from '../routes.ts';

const Purpose = z.enum(OPTIONAL_PURPOSES);

const PrivacyView = z.object({
  noticeVersion: z.string(),
  noticeAccepted: z.boolean(),
  minor: z.boolean(),
  purposes: z.array(z.object({ key: z.string(), on: z.boolean(), locked: z.boolean() })),
});

export async function noticeAccepted(db: Db, userId: string): Promise<boolean> {
  const row = await db
    .selectFrom('consent_entries')
    .select('id')
    .where('user_id', '=', userId)
    .where('purpose_key', '=', 'privacy_notice')
    .where('action', '=', 'given')
    .where('notice_version', '=', NOTICE_VERSION)
    .executeTakeFirst();
  return !!row;
}

/**
 * One purpose's state from its entries, oldest first. For a minor both must allow it: the parent
 * (letter) and the student, whose own switch-off stands whatever later letters say. For an adult,
 * their own newest choice decides. The one rule, for the privacy screen and for pictures.
 */
export function purposeState(
  entries: readonly { action: string; given_by: string }[],
  minor: boolean,
): { on: boolean; locked: boolean } {
  const parent = entries.filter((e) => e.given_by === 'parent').at(-1);
  const self = entries.filter((e) => e.given_by === 'self').at(-1);
  if (!minor) return { on: self?.action === 'given', locked: false };
  const locked = parent?.action !== 'given';
  return { on: !locked && self?.action !== 'withdrawn', locked };
}

/** The person's choices after a change. Without selfie consent their selfies are due for deletion
 * now, for the retention job (PRIVACY.md section 2: withdrawal takes effect at once); without
 * photo consent, their profile photo stops showing at once and goes the same way. */
async function expireWithdrawn(db: Db, userId: string): Promise<z.input<typeof PrivacyView>> {
  const state = await privacyState(db, userId);
  if (!state.purposes.find((p) => p.key === 'profile_photo')?.on) {
    await db
      .updateTable('media')
      .set({ status: 'deleted', delete_after: new Date() })
      .where('kind', '=', 'profile_photo')
      .where('owner_user_id', '=', userId)
      .where('status', '!=', 'deleted')
      .execute();
  }
  if (!state.purposes.find((p) => p.key === 'selfie_attendance')?.on) {
    const now = new Date();
    await db
      .updateTable('media')
      .set({ delete_after: now })
      .where('kind', '=', 'selfie')
      .where('owner_user_id', '=', userId)
      .where((eb) => eb.or([eb('delete_after', 'is', null), eb('delete_after', '>', now)]))
      .execute();
  }
  return state;
}

/** Each purpose is on when its newest entry gives consent; for a minor, only once a parent has. */
export async function privacyState(db: Db, userId: string): Promise<z.input<typeof PrivacyView>> {
  const [person, entries, accepted, day] = await Promise.all([
    db.selectFrom('users').select('minor_until').where('id', '=', userId).executeTakeFirstOrThrow(),
    db
      .selectFrom('consent_entries')
      .select(['purpose_key', 'action', 'given_by'])
      .where('user_id', '=', userId)
      .orderBy('created_at')
      .orderBy('id')
      .execute(),
    noticeAccepted(db, userId),
    collegeToday(db),
  ]);
  const minor = person.minor_until !== null && person.minor_until > day;
  return {
    noticeVersion: NOTICE_VERSION,
    noticeAccepted: accepted,
    minor,
    purposes: OPTIONAL_PURPOSES.map((key) => ({
      key,
      ...purposeState(
        entries.filter((e) => e.purpose_key === key),
        minor,
      ),
    })),
  };
}

async function findStudent(db: Db, user: RequestUser, id: string) {
  const person = await visibleTo(db, user)
    .select(['users.id', 'users.minor_until'])
    .where('users.id', '=', id)
    .executeTakeFirst();
  if (!person) throw new HttpError(404, 'not_found', 'There is no such person.');
  return person;
}

export function registerPrivacy(router: Router, db: Db): void {
  router.guarded({
    method: 'GET',
    url: '/api/me/privacy',
    permission: 'profile.read',
    response: PrivacyView,
    handler: async ({ user }) => privacyState(db, user.id),
  });

  router.guarded({
    method: 'POST',
    url: '/api/me/privacy/notice',
    permission: 'profile.read',
    response: z.object({ ok: z.literal(true) }),
    handler: async ({ user }) => {
      if (!(await noticeAccepted(db, user.id))) {
        await db
          .insertInto('consent_entries')
          .values({
            user_id: user.id,
            purpose_key: 'privacy_notice',
            action: 'given',
            given_by: 'self',
            method: 'in_app',
            notice_version: NOTICE_VERSION,
          })
          .execute();
      }
      return { ok: true as const };
    },
  });

  router.guarded({
    method: 'POST',
    url: '/api/me/privacy/consents',
    permission: 'profile.read',
    body: z.object({ purpose: Purpose, on: z.boolean() }),
    response: PrivacyView,
    handler: async ({ user, body }) => {
      const state = await privacyState(db, user.id);
      // Withdrawing always works at once; giving needs the purpose unlocked.
      if (body.on && state.purposes.find((p) => p.key === body.purpose)?.locked) {
        throw new HttpError(
          403,
          'consent_locked',
          'Your college needs a letter from your parent before this can be switched on.',
        );
      }
      await db
        .insertInto('consent_entries')
        .values({
          user_id: user.id,
          purpose_key: body.purpose,
          action: body.on ? 'given' : 'withdrawn',
          given_by: 'self',
          method: 'in_app',
          notice_version: NOTICE_VERSION,
        })
        .execute();
      return expireWithdrawn(db, user.id);
    },
  });

  router.guarded({
    method: 'GET',
    url: '/api/people/:id/privacy',
    permission: 'consent.record',
    params: z.object({ id: z.uuid() }),
    response: PrivacyView,
    handler: async ({ user, params }) => {
      await findStudent(db, user, params.id);
      return privacyState(db, params.id);
    },
  });

  router.guarded({
    method: 'POST',
    url: '/api/people/:id/parent-letter',
    permission: 'consent.record',
    params: z.object({ id: z.uuid() }),
    body: z.object({
      letterOn: z.iso.date(),
      /** The principal checked the letter against the admission record. */
      verified: z.literal(true),
      purposes: z.array(z.object({ purpose: Purpose, given: z.boolean() })).min(1),
    }),
    response: PrivacyView,
    handler: async ({ user, params, body, req }) => {
      const student = await findStudent(db, user, params.id);
      const day = await collegeToday(db);
      if (!student.minor_until || student.minor_until <= day)
        throw new HttpError(400, 'not_a_minor', 'Parent letters are only for students under 18.');
      if (body.letterOn > day)
        throw new HttpError(400, 'future_letter', 'The letter date cannot be in the future.');
      // Every purpose the letter names is recorded, with its date and the principal's check: the
      // letter is a fact even where it repeats an earlier one. A student's own switch-off still
      // stands (privacyState).
      await db.transaction().execute(async (trx) => {
        await trx
          .insertInto('consent_entries')
          .values(
            body.purposes.map((p) => ({
              user_id: params.id,
              purpose_key: p.purpose,
              action: p.given ? ('given' as const) : ('withdrawn' as const),
              given_by: 'parent' as const,
              method: 'paper_letter' as const,
              notice_version: NOTICE_VERSION,
              recorded_by: user.id,
              letter_on: body.letterOn,
              is_letter_verified: true,
            })),
          )
          .execute();
        await writeAudit(trx, {
          actorId: user.id,
          action: 'consent.letter_recorded',
          entityType: 'user',
          entityId: params.id,
          after: Object.fromEntries(body.purposes.map((p) => [p.purpose, p.given])),
          requestId: req.id,
        });
      });
      return expireWithdrawn(db, params.id);
    },
  });
}
