// Synthetic data for local development (`pnpm db:seed`). Never run against prod.
// Two colleges, so isolation can be tried by hand: demo.localhost and demo-b.localhost.
// Local only: one synthetic person per role, with passwords written to .local/seed-accounts.txt.
import { randomBytes } from 'node:crypto';
import { appendFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { createPerson } from '@praxis/auth';
import { createDb, runWithTenant, sql } from '@praxis/db';
import type { RoleKey } from '@praxis/shared';
import { assignRole, createCollege } from '../apps/api/src/colleges.ts';
import { loadLocalEnv, localDir, need } from './local.ts';

loadLocalEnv();
if (need('APP_ENV') !== 'local') throw new Error('The seed runs only locally.');

const COLLEGES = [
  {
    slug: 'demo',
    name: 'Demo College of Hotel Management',
    shortName: 'Demo College',
    host: 'demo.localhost',
  },
  { slug: 'demo-b', name: 'Second Demo College', shortName: 'Demo B', host: 'demo-b.localhost' },
];
const PEOPLE: { role: RoleKey; name: string }[] = [
  { role: 'principal', name: 'Demo Principal' },
  { role: 'professor', name: 'Demo Professor' },
  { role: 'student', name: 'Demo Student' },
];

const db = createDb(need('DATABASE_URL_PLATFORM'), { max: 2 });
const accounts = join(localDir, 'seed-accounts.txt');
mkdirSync(localDir, { recursive: true });
try {
  for (const college of COLLEGES) {
    const existing = await db
      .selectFrom('tenants')
      .select('id')
      .where('slug', '=', college.slug)
      .executeTakeFirst();
    const tenantId =
      existing?.id ??
      (await createCollege(db, {
        name: college.name,
        shortName: college.shortName,
        slug: college.slug,
        hosts: [college.host],
      }));
    for (const person of PEOPLE) {
      const email = `${person.role}@${college.slug}.example.com`;
      const made = await runWithTenant(tenantId, async () => {
        // The platform role sees every college, so filter by this one.
        const found = await db
          .selectFrom('users')
          .select('id')
          .where('tenant_id', '=', sql<string>`current_tenant_id()`)
          .where('email', '=', email)
          .executeTakeFirst();
        if (found) return false;
        const password = randomBytes(12).toString('base64url');
        const { id } = await createPerson(db, {
          email,
          name: person.name,
          password,
          mustChangePassword: false,
        });
        await assignRole(db, id, person.role);
        appendFileSync(accounts, `http://${college.host}:5173  ${email}  ${password}\n`, {
          mode: 0o600,
        });
        return true;
      });
      if (made) console.log(`Seeded ${email}`);
    }
  }
  console.log(`Synthetic sign-ins are in ${accounts}.`);
} finally {
  await db.destroy();
}
