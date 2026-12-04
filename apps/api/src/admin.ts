// The super-admin CLI (RUNBOOK section 9). Runs with the platform role, never in request code.
//   pnpm admin tenant:create --name "…" --short-name "…" --slug kle --host praxis.kodspot.online
//                            [--app-name "…"] [--principal-email principal@college.edu --principal-name "…"]
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { createPerson } from '@praxis/auth';
import { createDb, runWithTenant, writeAudit } from '@praxis/db';
import { assignRole, createCollege } from './colleges.ts';

const local = join(import.meta.dirname, '..', '..', '..', '.env.local');
if (!process.env.APP_ENV && existsSync(local)) process.loadEnvFile(local);

const url = process.env.DATABASE_URL_PLATFORM;
if (!url) throw new Error('DATABASE_URL_PLATFORM is not set');

const [command, ...rest] = process.argv.slice(2);
if (command !== 'tenant:create') {
  console.error(
    'Usage: pnpm admin tenant:create --name … --short-name … --slug … --host … [--principal-email …]',
  );
  process.exit(1);
}

const { values } = parseArgs({
  args: rest,
  options: {
    name: { type: 'string' },
    'short-name': { type: 'string' },
    slug: { type: 'string' },
    host: { type: 'string', multiple: true },
    'app-name': { type: 'string' },
    'principal-email': { type: 'string' },
    'principal-name': { type: 'string' },
  },
});
const { name, slug, host } = values;
const shortName = values['short-name'];
if (!name || !shortName || !slug || !host?.length)
  throw new Error('--name, --short-name, --slug and --host are required');

const db = createDb(url, { max: 2 });
try {
  const tenantId = await createCollege(db, {
    name,
    shortName,
    slug,
    hosts: host.map((h) => h.toLowerCase()),
    ...(values['app-name'] ? { appName: values['app-name'] } : {}),
  });
  console.log(`Created ${shortName} (${tenantId}) at ${host.join(', ')}.`);

  const email = values['principal-email'];
  if (email) {
    // Shown once, here only. The principal must change it at first sign-in.
    const password = randomBytes(15).toString('base64url');
    await runWithTenant(tenantId, () =>
      db.transaction().execute(async (trx) => {
        const person = await createPerson(trx, {
          email,
          name: values['principal-name'] ?? 'Principal',
          password,
        });
        await assignRole(trx, person.id, 'principal');
        // Ids only: the audit log holds no names or emails.
        await writeAudit(trx, {
          actorKind: 'platform',
          action: 'person.created',
          entityType: 'user',
          entityId: person.id,
        });
        await writeAudit(trx, {
          actorKind: 'platform',
          action: 'role.assigned',
          entityType: 'user',
          entityId: person.id,
          after: { role: 'principal' },
        });
      }),
    );
    console.log(
      `Principal ${email}: one-time password ${password} (must be changed at first sign-in).`,
    );
  }
} finally {
  await db.destroy();
}
