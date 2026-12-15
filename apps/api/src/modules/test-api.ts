// Dev and local only (TEST_PLAN.md section 3): end-to-end runs make their own synthetic people in
// the college of the request's host. Guarded by TEST_API_SECRET; the env schema refuses that
// secret when APP_ENV=prod, and app.ts registers this module only outside prod.
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { createPerson } from '@praxis/auth';
import type { Db } from '@praxis/db';
import { NOTICE_VERSION, ROLE_KEYS } from '@praxis/shared';
import { z } from 'zod';
import { assignRole } from '../colleges.ts';
import type { Router } from '../routes.ts';

const digest = (value: string) => createHash('sha256').update(value).digest();

export function registerTestApi(router: Router, db: Db, secret: string): void {
  router.open({
    method: 'POST',
    url: '/api/test/people',
    body: z.object({
      role: z.enum(ROLE_KEYS).exclude(['super_admin']),
      mustChangePassword: z.boolean().default(false),
      /** Most flows test something else; the notice itself is tested on its own. */
      noticeAccepted: z.boolean().default(true),
      /** False: added without a date of birth, so asked their age at first sign-in (Phase 17c). */
      ageConfirmed: z.boolean().default(true),
    }),
    handler: async ({ req, reply, body }) => {
      const given = req.headers['x-test-api-secret'];
      // Compare digests, so the comparison takes the same time whatever the input length.
      if (typeof given !== 'string' || !timingSafeEqual(digest(given), digest(secret))) {
        return reply.code(404).send({ error: 'not_found' });
      }
      const email = `test-${randomUUID()}@example.com`;
      const password = randomBytes(18).toString('base64url');
      const person = await createPerson(db, {
        email,
        name: 'Synthetic Tester',
        password,
        mustChangePassword: body.mustChangePassword,
        ageConfirmed: body.ageConfirmed,
      });
      await assignRole(db, person.id, body.role);
      if (body.noticeAccepted) {
        await db
          .insertInto('consent_entries')
          .values({
            user_id: person.id,
            purpose_key: 'privacy_notice',
            action: 'given',
            given_by: 'self',
            method: 'in_app',
            notice_version: NOTICE_VERSION,
          })
          .execute();
      }
      return { id: person.id, email, password };
    },
  });
}
