// Profiles (Kishan, 9 Dec 2026): each person fills in their own; the principal decides which
// fields the college asks for. Someone else's profile is read through People (people.ts).
import { writeAudit, type Db } from '@praxis/db';
import { z } from 'zod';
import {
  isStudent,
  Modes,
  Profile,
  profileModes,
  readProfile,
  saveOwnProfile,
  settingValues,
  shown,
} from '../profiles.ts';
import type { Router } from '../routes.ts';
import { setSettings } from '../settings.ts';

const ProfileView = z.object({ profile: Profile, modes: Modes, student: z.boolean() });

export function registerProfiles(router: Router, db: Db): void {
  const ownView = async (user: { id: string; roles: readonly string[] }) => {
    const [modes, profile] = await Promise.all([profileModes(db), readProfile(db, user.id)]);
    const student = isStudent(user.roles);
    return { profile: shown(modes, profile, student), modes, student };
  };

  router.guarded({
    method: 'GET',
    url: '/api/me/profile',
    permission: 'profile.read',
    response: ProfileView,
    handler: async ({ user }) => ownView(user),
  });

  router.guarded({
    method: 'PUT',
    url: '/api/me/profile',
    permission: 'profile.read',
    body: Profile,
    response: ProfileView,
    rateLimit: { max: 30, timeWindow: '1 hour', per: 'session' },
    handler: async ({ user, body, req }) => {
      await db.transaction().execute((trx) => saveOwnProfile(trx, user, body, req.id));
      return ownView(user);
    },
  });

  router.guarded({
    method: 'GET',
    url: '/api/settings/profiles',
    permission: 'settings.manage',
    response: Modes,
    handler: async () => profileModes(db),
  });

  router.guarded({
    method: 'PUT',
    url: '/api/settings/profiles',
    permission: 'settings.manage',
    body: Modes,
    response: Modes,
    handler: async ({ user, body, req }) => {
      await db.transaction().execute(async (trx) => {
        const before = await profileModes(trx);
        await setSettings(trx, user.id, settingValues(body));
        await writeAudit(trx, {
          actorId: user.id,
          action: 'settings.profiles_changed',
          entityType: 'tenant_settings',
          before,
          after: body,
          requestId: req.id,
        });
      });
      return profileModes(db);
    },
  });
}
