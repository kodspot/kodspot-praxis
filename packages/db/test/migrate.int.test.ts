// The servers' migration runner (packages/db/src/migrate.ts). The test database itself was built
// by it (scripts/int-setup.ts), so every other integration test also runs on its work.
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Client } from 'pg';
import { expect, it } from 'vitest';
import { migrateUp } from '../src/migrate.ts';
import { testUrl } from './helpers.ts';

const dir = fileURLToPath(new URL('../migrations/', import.meta.url));
const url = new URL(testUrl('TEST_DATABASE_URL_OWNER'));
url.searchParams.set('sslmode', 'disable');

it('has recorded every migration file once, and a second run applies nothing', async () => {
  const versions = readdirSync(dir)
    .filter((name) => name.endsWith('.sql'))
    .map((name) => /^\d+/.exec(name)?.[0] ?? '')
    .toSorted();
  const client = new Client({ connectionString: url.toString() });
  await client.connect();
  try {
    const recorded = async () =>
      (
        await client.query<{ version: string }>(
          'select version from public.schema_migrations order by version',
        )
      ).rows.map((row) => row.version);
    expect(await recorded()).toEqual(versions);
    expect(await migrateUp(url.toString(), dir)).toEqual([]);
    expect(await recorded()).toEqual(versions);
  } finally {
    await client.end();
  }
});
