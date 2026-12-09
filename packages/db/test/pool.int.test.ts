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

it('lets one transaction take its own, longer limit (the audit chain check)', async () => {
  const done = await quick.transaction().execute(async (trx) => {
    await sql`set local statement_timeout = '5s'`.execute(trx);
    await sql`select pg_sleep(0.3)`.execute(trx);
    return true;
  });
  expect(done).toBe(true);
  // And the pool's own limit is back afterwards.
  await expect(sql`select pg_sleep(1)`.execute(quick)).rejects.toMatchObject({ code: '57014' });
});

it('returns the rows of every statement of a query that holds several (pg-boss upkeep, 10 Dec 2026)', async () => {
  const { rows } = await sql
    .raw<{ n: number }>('begin; select 1 as n; select 2 as n; commit;')
    .execute(quick);
  expect(rows).toEqual([{ n: 1 }, { n: 2 }]);
  // And a single statement as before.
  expect((await sql<{ n: number }>`select ${3}::int as n`.execute(quick)).rows).toEqual([{ n: 3 }]);
});

it('drops a connection a failed query left inside its transaction, and the next query works (review, 10 Dec 2026)', async () => {
  // A query of several statements that fails half way leaves its connection in a failed
  // transaction: pg-boss's upkeep can do that. The next query on the pool must not inherit it.
  await expect(sql.raw('begin; select 1 / 0; commit;').execute(quick)).rejects.toMatchObject({
    code: '22012',
  });
  expect((await sql<{ one: number }>`select 1 as one`.execute(quick)).rows).toEqual([{ one: 1 }]);
});
