// Health checks, the start-up bootstrap for the web app, and the signed-in person's own view.
import { sql, writeAudit, type Db } from '@praxis/db';
import type { RequestUser } from '@praxis/shared';
import { z } from 'zod';
import { collegeToday, isMinor } from '../people.ts';
import { pictureOf } from '../pictures.ts';
import { missingFor } from '../profiles.ts';
import { HttpError, type Router } from '../routes.ts';
import { setSettings, setting } from '../settings.ts';
import { noticeAccepted } from './privacy.ts';

export const MeView = z.object({
  id: z.string(),
  name: z.string(),
  email: z.string(),
  roles: z.array(z.string()),
  permissions: z.array(z.string()),
  mustChangePassword: z.boolean(),
  mfaEnrolmentRequired: z.boolean(),
  mfaStepUpRequired: z.boolean(),
  /** An authenticator app is set up, so Security shows it instead of offering it again. */
  authenticatorApp: z.boolean(),
  /** The privacy notice is not accepted yet: shown before anything else after sign-in. */
  noticeRequired: z.boolean(),
  /** Profile groups the college requires that this person has not filled in: asked next. */
  profileMissing: z.array(z.string()),
  /** A student added without a date of birth answers once: their date, or 18 or over (Phase 17c). */
  ageRequired: z.boolean(),
  /** What the person shows (Kishan, 9 Dec 2026): their photo by id, or avatar, or neither. */
  picture: z.object({ avatar: z.string().nullable(), photoId: z.string().nullable() }),
});

export async function meView(db: Db, user: RequestUser): Promise<z.input<typeof MeView>> {
  const row = await db
    .selectFrom('users')
    .select(['two_factor_enabled', 'age_confirmed_at'])
    .where('id', '=', user.id)
    .executeTakeFirstOrThrow();
  return {
    ...user,
    permissions: [...user.permissions].toSorted(),
    noticeRequired: !(await noticeAccepted(db, user.id)),
    profileMissing: await missingFor(db, user.id, user.roles),
    ageRequired: user.roles.includes('student') && row.age_confirmed_at === null,
    picture: await pictureOf(db, user.id),
    authenticatorApp: row.two_factor_enabled,
  };
}

const DeviceSession = z.object({
  id: z.string(),
  userAgent: z.string().nullable(),
  lastActiveAt: z.string(),
  current: z.boolean(),
});

const Bootstrap = z.object({
  tenant: z.object({
    name: z.string(),
    shortName: z.string(),
    appName: z.string(),
    accentColor: z.string().nullable(),
    /** The logo's id, to show and cache it by; null shows the monogram (ADR-0030). */
    logoId: z.string().nullable(),
  }),
  user: MeView.nullable(),
  /**
   * The design preview at /dev/ui: wherever dev tools are, and on a demo college, so a college can
   * see every theme on sample screens (Kishan, 10 Dec 2026). It shows synthetic content only.
   */
  designPreview: z.boolean(),
  /** A demo college (slug ending in "demo"): its mark says so (Kishan, 14 Dec 2026). */
  demo: z.boolean(),
  /** Turnstile's public site key for sign-in and reset requests; null where it is off (the PC). */
  captchaSiteKey: z.string().nullable(),
  /** The college's look for anyone who has not chosen one (Phase 15h). */
  defaultTheme: z.string(),
});
/** A theme's key: the web knows the themes; here, the shape only (it only names a CSS look). */
const ThemeKey = z.string().regex(/^[a-z]{2,20}$/, 'A theme of the app');

/** Dev tools, or a demo college: its slug ends in "demo", the rule demo:fill keeps too. */
export const showsDesignPreview = (devTools: boolean, slug: string): boolean =>
  devTools || slug.endsWith('demo');

export function registerCore(
  router: Router,
  db: Db,
  version: string,
  devTools: boolean,
  captchaSiteKey: string | null,
): void {
  router.open({
    method: 'GET',
    url: '/healthz',
    noTenant: true,
    handler: async () => ({ ok: true }),
  });

  router.open({
    method: 'GET',
    url: '/readyz',
    noTenant: true,
    handler: async ({ reply }) => {
      try {
        await sql`select 1`.execute(db);
        return { ok: true };
      } catch {
        return reply.code(503).send({ ok: false });
      }
    },
  });

  router.open({
    method: 'GET',
    url: '/version',
    noTenant: true,
    handler: async () => ({ version }),
  });

  router.open({
    method: 'GET',
    url: '/api/bootstrap',
    // Its own count, not the API's: every phone on the campus's one address loads the app with it,
    // and a flood of other requests from there must not stop the app loading (audit A28). A
    // session keeps the usual 300.
    rateLimit: { max: 300, signedOutMax: 6_000, timeWindow: '1 minute', per: 'session' },
    response: Bootstrap,
    handler: async ({ req, getUser }) => {
      const user = await getUser();
      const tenant = req.tenant;
      if (!tenant) throw new Error('bootstrap without a tenant');
      const designPreview = showsDesignPreview(devTools, tenant.slug);
      return {
        tenant,
        user: user ? await meView(db, user) : null,
        designPreview,
        demo: tenant.slug.endsWith('demo'),
        captchaSiteKey,
        defaultTheme: await setting(db, 'appearance.default_theme'),
      };
    },
  });

  // The principal chooses the college's default look (Kishan, 13 Dec 2026); audited.
  router.guarded({
    method: 'PUT',
    url: '/api/settings/appearance',
    permission: 'settings.manage',
    body: z.object({ defaultTheme: ThemeKey }),
    response: z.object({ defaultTheme: z.string() }),
    handler: async ({ user, body, req }) => {
      const before = { defaultTheme: await setting(db, 'appearance.default_theme') };
      await db.transaction().execute(async (trx) => {
        await setSettings(trx, user.id, { 'appearance.default_theme': body.defaultTheme });
        await writeAudit(trx, {
          actorId: user.id,
          action: 'settings.appearance_changed',
          entityType: 'tenant_settings',
          before,
          after: body,
          requestId: req.id,
        });
      });
      return { defaultTheme: body.defaultTheme };
    },
  });

  router.guarded({
    method: 'GET',
    url: '/api/me',
    permission: 'profile.read',
    allowDuring: ['password_change', 'mfa'],
    response: MeView,
    handler: async ({ user }) => meView(db, user),
  });

  // The once-only age question (Kishan, 15 Dec 2026): a date of birth, kept only while they are
  // under 18, or their word that they are 18 or over. Afterwards only the principal changes it.
  router.guarded({
    method: 'POST',
    url: '/api/me/age',
    permission: 'profile.read',
    body: z
      .object({
        dateOfBirth: z.iso
          .date()
          .refine((d) => d >= '1900-01-01' && d <= '2100-12-31', 'Use a date from 1900 to 2100.')
          .optional(),
        adult: z.literal(true).optional(),
      })
      .refine((b) => (b.dateOfBirth === undefined) !== (b.adult === undefined), {
        path: ['dateOfBirth'],
        message: 'Give your date of birth, or say you are 18 or over.',
      }),
    response: z.object({ ok: z.literal(true) }),
    handler: async ({ user, body, req }) => {
      await db.transaction().execute(async (trx) => {
        const today = await collegeToday(trx);
        if (body.dateOfBirth && body.dateOfBirth > today)
          throw new HttpError(400, 'invalid_request', 'This date is in the future.', [
            { path: 'dateOfBirth', message: 'This date is in the future.' },
          ]);
        const minor = body.dateOfBirth !== undefined && isMinor(body.dateOfBirth, today);
        const done = await trx
          .updateTable('users')
          .set({
            age_confirmed_at: new Date(),
            ...(minor ? { date_of_birth: body.dateOfBirth } : {}),
          })
          .where('id', '=', user.id)
          .where('age_confirmed_at', 'is', null)
          .returning('id')
          .executeTakeFirst();
        if (!done)
          throw new HttpError(
            409,
            'already_answered',
            'Already answered: ask your principal to change it.',
          );
        // The answer itself is not kept in the append-only log, as with a minor's date of birth.
        await writeAudit(trx, {
          actorId: user.id,
          action: 'age.confirmed',
          entityType: 'user',
          entityId: user.id,
          requestId: req.id,
        });
      });
      return { ok: true as const };
    },
  });

  // Where the person is signed in (SECURITY.md section 3). Ids only: never a token or an IP.
  router.guarded({
    method: 'GET',
    url: '/api/me/sessions',
    permission: 'profile.read',
    response: z.array(DeviceSession),
    handler: async ({ user }) => {
      const rows = await db
        .selectFrom('auth_sessions')
        .select(['id', 'user_agent', 'last_seen_at'])
        .where('user_id', '=', user.id)
        .where('expires_at', '>', new Date())
        .orderBy('last_seen_at', 'desc')
        .execute();
      return rows.map((r) => ({
        id: r.id,
        userAgent: r.user_agent,
        lastActiveAt: r.last_seen_at.toISOString(),
        current: r.id === user.sessionId,
      }));
    },
  });

  // One chosen session of the person's own (ASVS V7.5.2). This one ends by signing out.
  router.guarded({
    method: 'POST',
    url: '/api/me/sessions/:id/sign-out',
    permission: 'profile.read',
    params: z.object({ id: z.uuid() }),
    response: z.object({ ok: z.literal(true) }),
    handler: async ({ user, params }) => {
      if (params.id === user.sessionId)
        throw new HttpError(400, 'current_session', 'Sign out to end this session.');
      const result = await db
        .deleteFrom('auth_sessions')
        .where('id', '=', params.id)
        .where('user_id', '=', user.id)
        .executeTakeFirst();
      if (Number(result.numDeletedRows) === 0)
        throw new HttpError(404, 'not_found', 'There is no such session.');
      return { ok: true as const };
    },
  });

  router.guarded({
    method: 'POST',
    url: '/api/me/sessions/sign-out-others',
    permission: 'profile.read',
    response: z.object({ ended: z.number() }),
    handler: async ({ user }) => {
      const result = await db
        .deleteFrom('auth_sessions')
        .where('user_id', '=', user.id)
        .where('id', '!=', user.sessionId)
        .executeTakeFirst();
      return { ended: Number(result.numDeletedRows) };
    },
  });
}
