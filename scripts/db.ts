// Local database tasks (ADR-0015).
//   new <name>  create an empty migration
//   migrate     apply migrations (the servers' own runner, packages/db/src/migrate.ts), dump packages/db/schema.sql, regenerate packages/db/src/types.ts
//   rollback    undo the last migration, then dump and regenerate
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import {
  createDb,
  syncDefaultCourses,
  syncDefaultUnits,
  syncPermissions,
  syncSystemRoles,
} from '@praxis/db';
import { migrateUp } from '@praxis/db/migrate';
import { DEFAULT_COURSES, DEFAULT_ROLES, PERMISSIONS, DEFAULT_UNITS } from '@praxis/shared';
import { resolveBinary } from 'dbmate';
import { addPgToPath, loadLocalEnv, need, repo, run } from './local.ts';
import { withoutDatedPartitions } from './schema-dump.ts';

const migrationsDir = join(repo, 'packages', 'db', 'migrations');
const schemaFile = join(repo, 'packages', 'db', 'schema.sql');
const typesFile = join(repo, 'packages', 'db', 'src', 'types.ts');

export function dbmate(url: string, ...args: string[]): void {
  run(resolveBinary(), [
    '--url',
    url,
    '--migrations-dir',
    migrationsDir,
    '--schema-file',
    schemaFile,
    ...args,
  ]);
}

function generateTypes(url: string): void {
  const require = createRequire(import.meta.url);
  const pkg = require.resolve('kysely-codegen/package.json');
  run(process.execPath, [
    join(dirname(pkg), 'dist', 'cli', 'bin.js'),
    '--dialect',
    'postgres',
    '--url',
    url,
    '--out-file',
    typesFile,
    '--date-parser',
    'string',
    // Our tables only: not dbmate's bookkeeping, not pg-boss's own schema.
    '--include-pattern',
    'public.*',
    '--exclude-pattern',
    'public.schema_migrations',
  ]);
}

if (import.meta.main) {
  loadLocalEnv();
  addPgToPath();
  const owner = new URL(need('DATABASE_URL_OWNER'));
  owner.searchParams.set('sslmode', 'disable'); // the local server has no TLS
  const url = owner.toString();
  const [command, name] = process.argv.slice(2);
  // dbmate writes the dump itself; pg-boss's dated partitions are taken out after it.
  const tidyDump = () =>
    writeFileSync(schemaFile, withoutDatedPartitions(readFileSync(schemaFile, 'utf8')));
  if (command === 'new' && name) dbmate(url, 'new', name);
  else if (command === 'migrate') {
    await migrateUp(url, migrationsDir);
    dbmate(url, 'dump');
    tidyDump();
    const ownerDb = createDb(url, { max: 1 });
    await syncPermissions(ownerDb, PERMISSIONS)
      .then(() => syncSystemRoles(ownerDb, DEFAULT_ROLES))
      .then(() => syncDefaultUnits(ownerDb, DEFAULT_UNITS))
      .then(() => syncDefaultCourses(ownerDb, DEFAULT_COURSES))
      .finally(() => ownerDb.destroy());
    generateTypes(url);
  } else if (command === 'rollback') {
    dbmate(url, 'rollback');
    tidyDump();
    generateTypes(url);
  } else throw new Error('Usage: node scripts/db.ts new <name> | migrate | rollback');
}
