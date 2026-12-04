// Vitest global setup for integration tests: a clean praxis_test database at the latest schema.
// Migrations go up, all the way down and up again, so every down step runs on every test run.
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { createDb, syncPermissions } from '@praxis/db';
import { PERMISSIONS } from '@praxis/shared';
import { Client } from 'pg';
import { dbmate } from './db.ts';
import { addPgToPath, loadLocalEnv, need, repo } from './local.ts';

export default async function setup(): Promise<void> {
  loadLocalEnv();
  addPgToPath();
  const url = new URL(need('TEST_DATABASE_URL_OWNER'));
  url.searchParams.set('sslmode', 'disable');
  const client = new Client({ connectionString: url.toString() });
  await client.connect();
  try {
    await client.query(
      // pgboss is the job queue's own schema, made by a migration like everything in public.
      'drop schema if exists pgboss cascade; drop schema public cascade; create schema public; grant usage on schema public to praxis_app, praxis_platform',
    );
  } finally {
    await client.end();
  }
  const migrations = readdirSync(join(repo, 'packages', 'db', 'migrations')).filter((f) =>
    f.endsWith('.sql'),
  );
  dbmate(url.toString(), '--no-dump-schema', 'up');
  for (const _ of migrations) dbmate(url.toString(), '--no-dump-schema', 'rollback');
  dbmate(url.toString(), '--no-dump-schema', 'up');
  const owner = createDb(url.toString(), { max: 1 });
  try {
    await syncPermissions(owner, PERMISSIONS);
  } finally {
    await owner.destroy();
  }
}
