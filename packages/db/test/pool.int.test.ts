// The pool's own limits: a query stuck past the statement time limit is cancelled (13k).
import { afterAll, expect, it } from 'vitest';
import { createDb, sql } from '../src/index.ts';
import { testUrl } from './helpers.ts';

const quick = createDb(testUrl('TEST_DATABASE_URL_APP'), { max: 1, statementTimeoutMs: 100 });
afterAll(() => quick.destroy());

it('cancels a query that runs past the statement time limit, and keeps the connection usable', async () => {
  await expect(sql`select pg_sleep(1)`.execute(quick)).rejects.toMatchObject({ code: '57014' });
  const { rows } = await sql<{ one: number }>`select 1 as one`.execute(quick);
  expect(rows).toEqual([{ one: 1 }]);
});
