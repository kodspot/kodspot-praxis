// Brings a server's database up to the image's schema, run by the deploy before the new image starts
// (RUNBOOK section 6). The same steps as `pnpm db:migrate`, without the local extras (schema dump,
// type generation), so dev and prod never miss a permission a release adds.
//   1. With DATABASE_URL_SUPERUSER set: create or update the three roles and the database (safe to repeat).
//   2. The migrations not run yet, as the owner role (packages/db/src/migrate.ts: no dbmate here,
//      so the image carries no Go program).
//   3. Sync permissions, the system roles and the default units.
// Values are read from the environment and never printed.
import { fileURLToPath } from 'node:url';
import {
  createDb,
  syncDefaultCourses,
  syncDefaultUnits,
  syncPermissions,
  syncSystemRoles,
} from '@praxis/db';
import { ensureCluster } from '@praxis/db/cluster';
import { failureReport, migrateUp } from '@praxis/db/migrate';
import { DEFAULT_COURSES, DEFAULT_ROLES, DEFAULT_UNITS, PERMISSIONS } from '@praxis/shared';

const migrationsDir = fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url));

function need(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

const ownerUrl = need('DATABASE_URL_OWNER');
const database = new URL(ownerUrl).pathname.slice(1);

const superuserUrl = process.env.DATABASE_URL_SUPERUSER;
if (superuserUrl) {
  await ensureCluster(
    superuserUrl,
    {
      owner: need('PRAXIS_OWNER_PASSWORD'),
      app: need('PRAXIS_APP_PASSWORD'),
      platform: need('PRAXIS_PLATFORM_PASSWORD'),
    },
    [database],
  );
  console.log(`Roles and database "${database}" are in place.`);
}

const applied = await migrateUp(ownerUrl, migrationsDir).catch((error: unknown) => {
  // Message and code only: the error's detail names the row it failed on (audit A13).
  console.error(failureReport(error));
  process.exit(1);
});
console.log(applied.length ? `Applied: ${applied.join(', ')}` : 'No new migration.');

const ownerDb = createDb(ownerUrl, { max: 1 });
try {
  await syncPermissions(ownerDb, PERMISSIONS);
  await syncSystemRoles(ownerDb, DEFAULT_ROLES);
  await syncDefaultUnits(ownerDb, DEFAULT_UNITS);
  await syncDefaultCourses(ownerDb, DEFAULT_COURSES);
} finally {
  await ownerDb.destroy();
}
console.log('Migrations and syncs are done.');
