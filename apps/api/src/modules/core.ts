// Health checks, the start-up bootstrap for the web app, and the signed-in person's own view.
import { sql, type Db } from '@praxis/db';
import type { RequestUser } from '@praxis/shared';
import { z } from 'zod';
import type { Router } from '../routes.ts';

export const MeView = z.object({
  id: z.string(),
  name: z.string(),
  email: z.string(),
  roles: z.array(z.string()),
  permissions: z.array(z.string()),
  mustChangePassword: z.boolean(),
  mfaEnrolmentRequired: z.boolean(),
  mfaStepUpRequired: z.boolean(),
});

export function meView(user: RequestUser): z.input<typeof MeView> {
  return { ...user, permissions: [...user.permissions].toSorted() };
}

const Bootstrap = z.object({
  tenant: z.object({
    name: z.string(),
    shortName: z.string(),
    appName: z.string(),
    accentColor: z.string().nullable(),
  }),
  user: MeView.nullable(),
  /** The design preview at /dev/ui. Never in prod. */
  devTools: z.boolean(),
});

export function registerCore(router: Router, db: Db, version: string, devTools: boolean): void {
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
    response: Bootstrap,
    handler: async ({ req, getUser }) => {
      const user = await getUser();
      const tenant = req.tenant;
      if (!tenant) throw new Error('bootstrap without a tenant');
      return { tenant, user: user ? meView(user) : null, devTools };
    },
  });

  router.guarded({
    method: 'GET',
    url: '/api/me',
    permission: 'profile.read',
    allowDuring: ['password_change', 'mfa'],
    response: MeView,
    handler: async ({ user }) => meView(user),
  });
}
