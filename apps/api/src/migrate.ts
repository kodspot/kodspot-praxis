// Brings a server's database up to the image's schema, run by the deploy before the new image starts
// (RUNBOOK section 6). The same steps as `pnpm db:migrate`, without the local extras (schema dump,
// type generation), so dev and prod never miss a permission a release adds.
//   1. With DATABASE_URL_SUPERUSER set: create or update the three roles and the database (safe to repeat).
//   2. dbmate up as the owner role.
//   3. Sync permissions, the system roles and the default units.
// Values are read from the environment and never printed.
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  createDb,
  syncDefaultCourses,
  syncDefaultUnits,
  syncPermissions,
  syncSystemRoles,
} from '@praxis/db';
import { ensureCluster } from '@praxis/db/cluster';
import { DEFAULT_COURSES, DEFAULT_ROLES, DEFAULT_UNITS, PERMISSIONS } from '@praxis/shared';
import { resolveBinary } from 'dbmate';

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

// --no-dump-schema: the image is read-only and the schema file is the repository's job.
execFileSync(
  resolveBinary(),
  ['--url', ownerUrl, '--migrations-dir', migrationsDir, '--no-dump-schema', '--wait', 'up'],
  { stdio: 'inherit' },
);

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
