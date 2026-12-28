// The super-admin CLI (RUNBOOK section 9). Never in request code.
//   pnpm admin tenant:create --name "…" --short-name "…" --slug kle --host praxis.kodspot.app
//                            [--app-name "…"] [--principal-email principal@college.edu --principal-name "…"]
//   pnpm admin catalogue:import --host praxis.kodspot.app [--ingredients ingredients.csv]
//                               [--dishes dishes.csv] [--dry-run] [--update]
//   pnpm admin demo:reset --host praxis-demo.kodspot.app [--confirm]
//   pnpm admin demo:fill --host praxis-demo.kodspot.app [--professor-email …] [--student-email …]
//   pnpm admin stores:recount --host praxis.kodspot.app [--apply]
//   pnpm admin account:lock --host praxis.kodspot.app --email … --reason "…"
//   pnpm admin account:reopen --host praxis.kodspot.app --email … --reason "…"
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { createPerson } from '@praxis/auth';
import {
  createDb,
  createQueue,
  requireRlsRole,
  runWithTenant,
  sql,
  writeAudit,
  type Db,
} from '@praxis/db';
import { showQuantity } from '@praxis/shared';
import { storageFor } from '@praxis/storage';
import { importCatalogue } from './catalogue-import.ts';
import { recountStores } from './stock-usage.ts';
import { fillAcademy, masked, resetDemo } from './demo-refresh.ts';
import { lockAccount, reopenAccount } from './incident.ts';
import { invitePrincipal, PrincipalInput } from './people.ts';
import { assignRole, createCollege } from './colleges.ts';

const local = join(import.meta.dirname, '..', '..', '..', '.env.local');
if (!process.env.APP_ENV && existsSync(local)) process.loadEnvFile(local);

const [command, ...rest] = process.argv.slice(2);
/** A quantity of the stores, whatever its sign, as people read it. */
const amount = (q: bigint, dimension: string) => showQuantity(q < 0n ? -q : q, dimension);

/**
 * The app role's connection, refused if its role skips row-level security: these commands rely
 * on it to keep each statement inside one college (audit A79).
 */
async function appConnection(url: string, max: number): Promise<Db> {
  const appDb = createDb(url, { max });
  try {
    await requireRlsRole(appDb);
  } catch (error) {
    await appDb.destroy();
    throw error;
  }
  return appDb;
}

if (command === 'catalogue:import') {
  // A college's own data: the app role under row-level security, in that college's context.
  const appUrl = process.env.DATABASE_URL_APP;
  if (!appUrl) throw new Error('DATABASE_URL_APP is not set');
  const { values } = parseArgs({
    args: rest,
    options: {
      host: { type: 'string' },
      ingredients: { type: 'string' },
      dishes: { type: 'string' },
      'dry-run': { type: 'boolean', default: false },
      update: { type: 'boolean', default: false },
    },
  });
  if (!values.host || (!values.ingredients && !values.dishes))
    throw new Error('--host and at least one of --ingredients or --dishes are required');
  const appDb = await appConnection(appUrl, 2);
  try {
    const { rows } = await sql<{
      id: string | null;
    }>`select resolve_tenant(${values.host.toLowerCase()}) as id`.execute(appDb);
    const tenantId = rows[0]?.id;
    if (!tenantId) throw new Error(`There is no college at ${values.host}.`);
    const files = {
      ...(values.ingredients ? { ingredients: readFileSync(values.ingredients, 'utf8') } : {}),
      ...(values.dishes ? { dishes: readFileSync(values.dishes, 'utf8') } : {}),
    };
    const report = await runWithTenant(tenantId, () =>
      importCatalogue(appDb, files, values['dry-run'], { update: values.update }),
    );
    console.log(`${report.dryRun ? 'Dry run, nothing kept' : 'Imported'}:`);
    console.log(
      `  ingredients: ${report.ingredients.created} new, ${report.ingredients.updated} updated, ${report.ingredients.existing} already there`,
    );
    console.log(
      `  dishes: ${report.dishes.created} new, ${report.dishes.updated} updated, ${report.dishes.existing} already there`,
    );
    for (const p of report.problems) console.log(`  ${p.file} row ${p.line}: ${p.message}`);
    process.exitCode = report.problems.length > 0 ? 1 : 0;
  } finally {
    await appDb.destroy();
  }
  process.exit();
}

if (command === 'stores:recount') {
  // Every submitted sheet's usage counted again under today's rules (audit of 25 Dec 2026): a sheet
  // above the limit gives back what it took, and a line resolved from a request before that
  // release is taken at last. Without --apply nothing is kept: it lists what would change. Only
  // differences are written, so running it again changes nothing. The app role, in that college's
  // context, audited.
  const appUrl = process.env.DATABASE_URL_APP;
  if (!appUrl) throw new Error('DATABASE_URL_APP is not set');
  const { values } = parseArgs({
    args: rest,
    options: { host: { type: 'string' }, apply: { type: 'boolean', default: false } },
  });
  if (!values.host) throw new Error('--host is required');
  const appDb = await appConnection(appUrl, 2);
  try {
    const { rows } = await sql<{
      id: string | null;
    }>`select resolve_tenant(${values.host.toLowerCase()}) as id`.execute(appDb);
    const tenantId = rows[0]?.id;
    if (!tenantId) throw new Error(`There is no college at ${values.host}.`);
    const apply = values.apply;
    const report = await runWithTenant(tenantId, async () => {
      // Audited also when it stops part way, saying so: what was finished stays (each team
      // commits alone), and running it again finishes the rest. A failure to write the entry is
      // printed and never hides why the run stopped (review).
      let finished = 0;
      let of = 0;
      let changes: number | null = null;
      try {
        const done = await recountStores(appDb, apply, (n, total) => {
          finished = n;
          of = total;
        });
        changes = done.changes.length;
        return done;
      } finally {
        if (apply)
          await writeAudit(appDb, {
            actorKind: 'platform',
            action: 'stores.recounted',
            entityType: 'tenant',
            entityId: tenantId,
            after: { teams: finished, of, stopped: changes === null, changes },
          }).catch((error: unknown) => {
            console.error(
              `The recount's audit entry was not written: ${error instanceof Error ? error.message : 'error'}`,
            );
          });
      }
    });
    if (!report.enabled)
      console.log('The stores were never turned on at this college: nothing to recount.');
    else {
      console.log(
        `${apply ? 'Recounted' : 'Dry run, nothing kept'}: ${report.teams} teams of submitted sheets; ${report.changes.length} items change.`,
      );
      for (const c of report.changes)
        console.log(
          `  ${c.store}: ${c.ingredient} ${c.stock === 0n ? 'stock unchanged' : `${c.stock > 0n ? 'back to the store' : 'taken'} ${amount(c.stock, c.dimension)}`}${c.countedSince ? `  (the practicals used ${amount(c.change, c.dimension)} ${c.change > 0n ? 'less' : 'more'}; a shelf count since already took part or all of it in)` : ''}`,
        );
      if (!apply && report.changes.length > 0) console.log('Run again with --apply to keep it.');
    }
  } finally {
    await appDb.destroy();
  }
  process.exit();
}

if (command === 'demo:reset' || command === 'demo:fill') {
  // A demo college refreshed (demo-refresh.ts): the app role, in that college's context. Run in
  // the api container on the VM, which holds the files bucket's settings (RUNBOOK).
  const appUrl = process.env.DATABASE_URL_APP;
  if (!appUrl) throw new Error('DATABASE_URL_APP is not set');
  const { values } = parseArgs({
    args: rest,
    options: {
      host: { type: 'string' },
      confirm: { type: 'boolean' },
      'professor-email': { type: 'string' },
      'student-email': { type: 'string' },
    },
  });
  if (!values.host) throw new Error('--host is required');
  // No guessing: without APP_ENV there is no storage, and a reset with files refuses to run.
  const appEnv = process.env.APP_ENV;
  const storage = appEnv ? storageFor({ ...process.env, APP_ENV: appEnv }) : undefined;
  const appDb = await appConnection(appUrl, 2);
  const queue = createQueue(appDb, 'sender');
  try {
    await queue.start();
    const { rows } = await sql<{
      id: string | null;
    }>`select resolve_tenant(${values.host.toLowerCase()}) as id`.execute(appDb);
    const tenantId = rows[0]?.id;
    if (!tenantId) throw new Error(`There is no college at ${values.host}.`);
    if (command === 'demo:reset') {
      // A dry run unless --confirm: it says what would go, and changes nothing.
      const { counts, files, notRemoved } = await runWithTenant(tenantId, () =>
        resetDemo(appDb, storage, { dryRun: !values.confirm }),
      );
      console.log(values.confirm ? 'Removed:' : 'Would remove (dry run; add --confirm):');
      for (const [table, n] of Object.entries(counts)) if (n > 0) console.log(`  ${table}: ${n}`);
      console.log(`  files: ${files - notRemoved.length}`);
      if (notRemoved.length > 0) {
        console.log(`Not removed (${notRemoved.length}); remove them from the bucket by hand:`);
        for (const key of notRemoved) console.log(`  ${key}`);
      }
    } else {
      if (!storage) throw new Error('File storage is not set up here: photos need it.');
      const report = await runWithTenant(tenantId, () =>
        fillAcademy(appDb, queue, storage, {
          ...(values['professor-email'] ? { professorEmail: values['professor-email'] } : {}),
          ...(values['student-email'] ? { studentEmail: values['student-email'] } : {}),
        }),
      );
      console.log(
        `Filled: ${report.students} students, ${report.dishes} dishes, ${report.activities} activities, ${report.practicals} practicals, ${report.records} records, ${report.photos} photos.`,
      );
      for (const email of report.invited) console.log(`  Invite sent to ${masked(email)}`);
    }
  } finally {
    await queue.stop({ graceful: true });
    await appDb.destroy();
  }
  process.exit();
}

if (command === 'account:lock' || command === 'account:reopen') {
  // A taken-over account (INCIDENT_RUNBOOK section 3): the app role, in that college's context.
  const appUrl = process.env.DATABASE_URL_APP;
  if (!appUrl) throw new Error('DATABASE_URL_APP is not set');
  const { values } = parseArgs({
    args: rest,
    options: { host: { type: 'string' }, email: { type: 'string' }, reason: { type: 'string' } },
  });
  if (!values.host || !values.email || !values.reason)
    throw new Error('--host, --email and --reason are required');
  const appDb = await appConnection(appUrl, 2);
  try {
    if (command === 'account:lock') {
      const { oneTimePassword } = await lockAccount(
        appDb,
        values.host,
        values.email,
        values.reason,
      );
      // Shown once, here only, for the person; it works only after account:reopen or an unblock.
      console.log(`Locked. One-time password for the person: ${oneTimePassword}`);
    } else {
      await reopenAccount(appDb, values.host, values.email, values.reason);
      console.log('Reopened. The person signs in with the one-time password and sets their own.');
    }
  } finally {
    await appDb.destroy();
  }
  process.exit();
}

/** Invites a college's principal by email: the app role, in that college's context. */
async function invite(
  tenantId: string,
  principal: { email: string; name: string },
  another = false,
): Promise<void> {
  const appUrl = process.env.DATABASE_URL_APP;
  if (!appUrl) throw new Error('DATABASE_URL_APP is not set');
  const appDb = await appConnection(appUrl, 2);
  const queue = createQueue(appDb, 'sender');
  try {
    await queue.start();
    await invitePrincipal(appDb, queue, tenantId, principal, another);
    console.log(
      `Principal invited: ${masked(principal.email)} (the email asks them to choose a password).`,
    );
  } finally {
    await queue.stop({ graceful: true });
    await appDb.destroy();
  }
}

if (command === 'principal:invite') {
  // The way back: a college whose principal was never added, or whose invite expired or bounced.
  const { values } = parseArgs({
    args: rest,
    options: {
      host: { type: 'string' },
      email: { type: 'string' },
      name: { type: 'string' },
      // A second principal, asked for in words, never by a typo.
      another: { type: 'boolean' },
    },
  });
  if (!values.host || !values.email) throw new Error('--host and --email are required');
  const principal = PrincipalInput.parse({ email: values.email, name: values.name ?? 'Principal' });
  const appUrl = process.env.DATABASE_URL_APP;
  if (!appUrl) throw new Error('DATABASE_URL_APP is not set');
  const lookup = await appConnection(appUrl, 1);
  let tenantId: string | null | undefined;
  try {
    const { rows } = await sql<{
      id: string | null;
    }>`select resolve_tenant(${values.host.toLowerCase()}) as id`.execute(lookup);
    tenantId = rows[0]?.id;
  } finally {
    await lookup.destroy();
  }
  if (!tenantId) throw new Error(`There is no college at ${values.host}.`);
  await invite(tenantId, principal, values.another === true);
  process.exit();
}

const url = process.env.DATABASE_URL_PLATFORM;
if (!url) throw new Error('DATABASE_URL_PLATFORM is not set');

if (command !== 'tenant:create') {
  console.error(
    'Usage: pnpm admin tenant:create … [--invite-principal] | principal:invite --host … --email … [--name …] [--another] | catalogue:import --host … [--ingredients …] [--dishes …] [--dry-run] [--update] | demo:reset --host … [--confirm] | demo:fill --host … [--professor-email …] [--student-email …] | account:lock|account:reopen --host … --email … --reason … | stores:recount --host … [--apply]',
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
    /** Email the principal an invite to choose their own password, instead of printing one. */
    'invite-principal': { type: 'boolean' },
  },
});
const { name, slug, host } = values;
const shortName = values['short-name'];
if (!name || !shortName || !slug || !host?.length)
  throw new Error('--name, --short-name, --slug and --host are required');
// Everything the principal needs is checked before the college is made, so a typo cannot leave a
// college without its principal (principal:invite is the way back if the invite itself fails).
if (values['invite-principal'] && !values['principal-email'])
  throw new Error('--invite-principal needs --principal-email');
const principal = values['principal-email']
  ? PrincipalInput.parse({
      email: values['principal-email'],
      name: values['principal-name'] ?? 'Principal',
    })
  : undefined;
if (values['invite-principal'] && !process.env.DATABASE_URL_APP)
  throw new Error('DATABASE_URL_APP is not set');
// A printed password would pass through the operator's screen: on prod only a demo college gets one.
if (
  principal &&
  !values['invite-principal'] &&
  process.env.APP_ENV === 'prod' &&
  !slug.endsWith('demo')
)
  throw new Error('On prod a real principal is invited: add --invite-principal.');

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

  const email = principal?.email;
  if (principal && values['invite-principal']) {
    // A real principal: the invite email, nothing secret printed (people.ts invitePrincipal).
    await invite(tenantId, principal);
  } else if (email) {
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
