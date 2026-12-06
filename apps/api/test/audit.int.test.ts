// The audit log for the principal (PLAN.md Phase 13): a paged list with filters, read-only, of
// their own college only; and the chain check, which finds the first entry changed behind the
// app's back (SECURITY.md section 7: marks tampering), on demand and every night.
import { createDb, runWithTenant, sql, type Db } from '@praxis/db';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { auditChainNightly } from '../../worker/src/audit.ts';
import {
  closeDbs,
  db,
  newCollege,
  newPerson,
  signIn,
  startApp,
  strongSession,
  type College,
  type TestApp,
} from './helpers.ts';

let app: TestApp;
let a: College;
let b: College;
let boss: string;
let bossId = '';
let owner: Db;

const call = (url: string, cookie: string, host = a.host) =>
  app.inject(host, { method: 'GET', url, cookie });

/** The chain check on demand, as the principal. */
const check = async () =>
  (await call('/api/audit/check', boss)).json<{ checked: number; brokenAt: number | null }>();

interface Entry {
  seq: number;
  action: string;
  actor: { id: string; name: string } | null;
  entityId: string | null;
}

beforeAll(async () => {
  app = await startApp();
  [a, b] = await Promise.all([newCollege(), newCollege()]);
  const principal = await newPerson(a, 'principal');
  bossId = principal.id;
  boss = await strongSession(app, a, principal);
  const url = process.env.TEST_DATABASE_URL_OWNER;
  if (!url) throw new Error('TEST_DATABASE_URL_OWNER is not set');
  owner = createDb(url, { max: 1 });
});
afterAll(async () => {
  await owner.destroy();
  await app.close();
  await closeDbs();
});

/** A few entries of college A: a student gets a name each time. */
async function someEntries(count: number): Promise<string> {
  const student = await newPerson(a, 'student');
  for (let i = 0; i < count; i += 1)
    await app.inject(a.host, {
      method: 'PATCH',
      url: `/api/people/${student.id}`,
      cookie: boss,
      payload: { name: `Audited Synthetic ${i}` },
    });
  return student.id;
}

describe('the audit log', () => {
  it('lists the college’s entries newest first, by filter and page, for the principal only', async () => {
    const studentId = await someEntries(3);
    const first = await call(`/api/audit?entity=${studentId}`, boss);
    expect(first.statusCode).toBe(200);
    const page = first.json<{ items: Entry[]; nextCursor: string | null }>();
    expect(page.items.map((e) => e.action)).toEqual([
      'person.updated',
      'person.updated',
      'person.updated',
    ]);
    expect(page.items[0]?.actor?.name).toBeTruthy();
    expect(page.items[0]!.seq).toBeGreaterThan(page.items[2]!.seq);
    // By action, a page at a time.
    const one = (await call(`/api/audit?action=person.updated&limit=1`, boss)).json<{
      items: Entry[];
      nextCursor: string | null;
    }>();
    expect(one.items).toHaveLength(1);
    expect(one.nextCursor).not.toBeNull();
    const two = (
      await call(`/api/audit?action=person.updated&limit=1&cursor=${one.nextCursor}`, boss)
    ).json<{ items: Entry[] }>();
    expect(two.items[0]!.seq).toBeLessThan(one.items[0]!.seq);

    // Not for staff without the permission, nor students; not across colleges.
    const professor = await strongSession(app, a, await newPerson(a, 'professor'));
    expect((await call('/api/audit', professor)).statusCode).toBe(403);
    const pupil = (await signIn(app, a, await newPerson(a, 'student'))).cookie;
    expect((await call('/api/audit', pupil)).statusCode).toBe(403);
    const theirs = await strongSession(app, b, await newPerson(b, 'principal'));
    const elsewhere = (await call(`/api/audit?entity=${studentId}`, theirs, b.host)).json<{
      items: Entry[];
    }>();
    expect(elsewhere.items).toEqual([]);
  });

  it('finds an entry changed behind the app’s back, on demand and at night', async () => {
    await someEntries(2);
    const intact = await check();
    expect(intact.brokenAt).toBeNull();
    expect(intact.checked).toBeGreaterThan(2);
    expect(await runWithTenant(a.id, () => auditChainNightly(db))).toMatchObject({
      brokenAt: null,
    });

    // The owner role alone can get past the append-only trigger: someone with the database's keys.
    const victim = await owner
      .selectFrom('audit_log')
      .select('seq')
      .where('tenant_id', '=', a.id)
      .where('action', '=', 'person.updated')
      .orderBy('seq')
      .limit(1)
      .executeTakeFirstOrThrow();
    await owner.transaction().execute(async (trx) => {
      await sql`alter table audit_log disable trigger append_only`.execute(trx);
      await trx
        .updateTable('audit_log')
        .set({ after: JSON.stringify({ fields: ['marks'] }) })
        .where('tenant_id', '=', a.id)
        .where('seq', '=', victim.seq)
        .execute();
      await sql`alter table audit_log enable trigger append_only`.execute(trx);
    });
    expect((await check()).brokenAt).toBe(Number(victim.seq));
    expect(await runWithTenant(a.id, () => auditChainNightly(db))).toMatchObject({
      brokenAt: Number(victim.seq),
    });
    // The other college's chain is its own.
    expect(await runWithTenant(b.id, () => auditChainNightly(db))).toMatchObject({
      brokenAt: null,
    });
  });

  it('shows ids, dates, numbers and short codes, never free text such as a reason (review, 6 Dec 2026)', async () => {
    const student = await newPerson(a, 'student');
    const reason = 'Shared their login with a friend in Batch C';
    const blocked = await app.inject(a.host, {
      method: 'POST',
      url: `/api/people/${student.id}/block`,
      cookie: boss,
      payload: { reason },
    });
    expect(blocked.statusCode).toBe(200);
    const listed = await call(`/api/audit?entity=${student.id}&action=person.blocked`, boss);
    const body = listed.body;
    expect(body).not.toContain(reason);
    const [entry] = listed.json<{ items: { before: unknown; after: unknown }[] }>().items;
    expect(entry?.before).toEqual({ status: 'active' });
    expect(entry?.after).toMatchObject({ status: 'blocked', reason: '(text)' });
    // Even one lowercase word, which looks like a code: a reason is text whatever its shape.
    const other = await newPerson(a, 'student');
    await app.inject(a.host, {
      method: 'POST',
      url: `/api/people/${other.id}/block`,
      cookie: boss,
      payload: { reason: 'ravikumar' },
    });
    const short = await call(`/api/audit?entity=${other.id}&action=person.blocked`, boss);
    expect(short.body).not.toContain('ravikumar');
    // By who acted, too.
    const mine = (await call(`/api/audit?actor=${bossId}&entity=${student.id}`, boss)).json<{
      items: { actor: { id: string } | null }[];
    }>();
    expect(mine.items.length).toBeGreaterThan(0);
    expect(mine.items.every((e) => e.actor?.id === bossId)).toBe(true);
  });

  it('logs the last entry of each college every night, so a rewrite or a cut can be shown later (review, 6 Dec 2026)', async () => {
    const lines: string[] = [];
    const spy = vi.spyOn(console, 'log').mockImplementation((line: unknown) => {
      lines.push(String(line));
    });
    try {
      await runWithTenant(b.id, () => auditChainNightly(db));
    } finally {
      spy.mockRestore();
    }
    const head = await owner
      .selectFrom('audit_log')
      .select(['seq', 'hash'])
      .where('tenant_id', '=', b.id)
      .orderBy('seq', 'desc')
      .limit(1)
      .executeTakeFirstOrThrow();
    // One JSON line, its message as the operator's alerts read it.
    expect(lines.map((line) => Reflect.get(Object(JSON.parse(line)), 'msg'))).toContain(
      `AUDIT CHAIN HEAD college=${b.id} seq=${head.seq} hash=${head.hash.toString('hex')}`,
    );
  });
});
