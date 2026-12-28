// Rights requests (PRIVACY.md section 6): a person raises one and follows it; the principal is told,
// answers within 90 days, and is warned at 60 and 80; only the principal raises one for someone or
// answers; nothing crosses colleges; the record of an answered request is kept a year, also after
// the person is erased; every step is audited and in the status history, without what was written.
import { runWithTenant } from '@praxis/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { erasePerson, runRetention } from '../../worker/src/erasure.ts';
import { rightsNightly } from '../../worker/src/rights.ts';
import {
  closeDbs,
  db,
  newCollege,
  newPerson,
  platformDb,
  signIn,
  startApp,
  strongSession,
  type College,
  type Person,
  type TestApp,
} from './helpers.ts';

let app: TestApp;
let a: College;
let b: College;
let principal: Person;
let boss: string;

const DAY = 86_400_000;
type Method = 'GET' | 'POST';
const call = (method: Method, url: string, cookie: string, payload?: object, host = a.host) =>
  app.inject(host, { method, url, cookie, ...(payload ? { payload } : {}) });

interface View {
  id: string;
  type: string;
  status: string;
  person: { id: string };
  onBehalf: boolean;
  dueAt: string;
  resolution: string | null;
  resolvedAt: string | null;
}
const list = async (cookie: string, host = a.host) =>
  (await call('GET', '/api/rights', cookie, undefined, host)).json<{
    items: View[];
    capped: boolean;
  }>().items;
const inbox = (userId: string, type: string) =>
  runWithTenant(a.id, () =>
    db
      .selectFrom('notifications')
      .select(['title', 'body', 'link'])
      .where('user_id', '=', userId)
      .where('type', '=', type)
      .orderBy('id')
      .execute(),
  );
/** The principal's due-date warnings, oldest first. */
const due = async () => (await inbox(principal.id, 'rights_due')).map((n) => n.title);
const raise = async (cookie: string, payload: object) =>
  call('POST', '/api/rights', cookie, payload);

beforeAll(async () => {
  app = await startApp();
  [a, b] = await Promise.all([newCollege(), newCollege()]);
  principal = await newPerson(a, 'principal');
  boss = await strongSession(app, a, principal);
});
afterAll(async () => {
  await app.close();
  await closeDbs();
});

describe('rights requests', () => {
  it('a student raises one and follows it; the principal is told, answers, and the student sees the answer', async () => {
    const student = await newPerson(a, 'student');
    const { cookie } = await signIn(app, a, student);
    const raised = await raise(cookie, {
      type: 'access',
      details: 'Please send me a copy of everything you keep about me.',
    });
    expect(raised.statusCode).toBe(200);
    const { id, dueAt } = raised.json<{ id: string; dueAt: string }>();
    expect(Math.round((Date.parse(dueAt) - Date.now()) / DAY)).toBe(90);

    // The principal is told, without the student's name or words.
    const told = await inbox(principal.id, 'rights_raised');
    expect(told).toEqual([
      {
        title: 'A new access request',
        body: expect.stringMatching(/^Answer it by /),
        link: '/rights',
      },
    ]);
    expect(JSON.stringify(told)).not.toContain('Synthetic');

    expect((await list(cookie)).map((r) => [r.id, r.status, r.onBehalf])).toEqual([
      [id, 'open', false],
    ]);
    expect((await list(boss)).map((r) => r.id)).toContain(id);

    const status = (payload: object) => call('POST', `/api/rights/${id}/status`, boss, payload);
    expect((await status({ status: 'in_progress' })).statusCode).toBe(200);
    // Closing says what was done.
    const bare = await status({ status: 'resolved' });
    expect(bare.statusCode).toBe(400);
    expect(bare.json().issues).toEqual([
      { path: 'resolution', message: 'Say what was done, or why not.' },
    ]);
    expect(
      (await status({ status: 'resolved', resolution: 'Sent the bundle on 5 December.' }))
        .statusCode,
    ).toBe(200);
    expect((await status({ status: 'rejected', resolution: 'Changed my mind.' })).statusCode).toBe(
      409,
    );

    const [answered] = await list(cookie);
    expect(answered).toMatchObject({
      status: 'resolved',
      resolution: 'Sent the bundle on 5 December.',
      resolvedAt: expect.any(String),
    });
    expect((await inbox(student.id, 'rights_updated')).map((n) => n.title)).toEqual([
      'Your access request is being handled',
      'Your access request is answered',
    ]);

    const history = await runWithTenant(a.id, () =>
      db
        .selectFrom('status_events')
        .select(['from_status', 'to_status'])
        .where('entity_id', '=', id)
        .orderBy('at')
        .execute(),
    );
    expect(history).toEqual([
      { from_status: null, to_status: 'open' },
      { from_status: 'open', to_status: 'in_progress' },
      { from_status: 'in_progress', to_status: 'resolved' },
    ]);
    const audit = await runWithTenant(a.id, () =>
      db
        .selectFrom('audit_log')
        .select(['action', 'before', 'after'])
        .where('entity_id', '=', id)
        .orderBy('seq')
        .execute(),
    );
    expect(audit.map((e) => e.action)).toEqual([
      'rights.raised',
      'rights.status_changed',
      'rights.status_changed',
    ]);
    // Ids and statuses only: never what the person wrote, nor the answer.
    expect(JSON.stringify(audit)).not.toMatch(/everything you keep|Sent the bundle/);
  });

  it('only the principal raises one for someone, or answers; each person sees only their own', async () => {
    const [student, other, professor] = await Promise.all([
      newPerson(a, 'student'),
      newPerson(a, 'student'),
      newPerson(a, 'professor'),
    ]);
    const pupil = (await signIn(app, a, student)).cookie;
    const teacher = await strongSession(app, a, professor);
    expect(
      (
        await raise(pupil, {
          type: 'grievance',
          details: 'About someone else entirely.',
          personId: other.id,
        })
      ).statusCode,
    ).toBe(403);
    const mine = await raise(pupil, { type: 'correction', details: 'My URN is spelled wrong.' });
    const { id } = mine.json<{ id: string }>();

    // For a parent: the principal raises it on the other student's behalf.
    const forOther = await raise(boss, {
      type: 'erasure',
      details: 'The parent asks for the account to be erased.',
      personId: other.id,
    });
    expect(forOther.statusCode).toBe(200);
    const otherCookie = (await signIn(app, a, other)).cookie;
    expect((await list(otherCookie)).map((r) => [r.type, r.onBehalf])).toEqual([['erasure', true]]);
    expect((await list(pupil)).map((r) => r.id)).toEqual([id]);
    expect(await list(teacher)).toEqual([]);

    expect(
      (await call('POST', `/api/rights/${id}/status`, teacher, { status: 'in_progress' }))
        .statusCode,
    ).toBe(403);
    expect(
      (await call('POST', `/api/rights/${id}/status`, pupil, { status: 'in_progress' })).statusCode,
    ).toBe(403);
    // Too short to act on.
    expect((await raise(pupil, { type: 'access', details: 'Data?' })).statusCode).toBe(400);
  });

  it('never crosses colleges', async () => {
    const student = await newPerson(a, 'student');
    const { id } = (
      await raise((await signIn(app, a, student)).cookie, {
        type: 'access',
        details: 'Please send me a copy of my data.',
      })
    ).json<{ id: string }>();
    const theirBoss = await strongSession(app, b, await newPerson(b, 'principal'));
    expect((await list(theirBoss, b.host)).map((r) => r.id)).not.toContain(id);
    expect(
      (await call('POST', `/api/rights/${id}/status`, theirBoss, { status: 'in_progress' }, b.host))
        .statusCode,
    ).toBe(404);
    // Nor for someone in another college.
    const outsider = await newPerson(b, 'student');
    expect(
      (
        await raise(boss, {
          type: 'access',
          details: 'For someone in another college.',
          personId: outsider.id,
        })
      ).statusCode,
    ).toBe(404);
  });

  it('warns the principal at 60 days and at 80, once each, and deletes an answered request a year after', async () => {
    const student = await newPerson(a, 'student');
    const { id } = (
      await raise((await signIn(app, a, student)).cookie, {
        type: 'grievance',
        details: 'The lab session was cancelled twice without notice.',
      })
    ).json<{ id: string }>();
    const age = (days: number) =>
      platformDb
        .updateTable('rights_requests')
        .set({ created_at: new Date(Date.now() - days * DAY) })
        .where('id', '=', id)
        .execute();
    const night = () => runWithTenant(a.id, () => rightsNightly(db, new Date()));
    const before = (await due()).length;

    await age(59);
    expect(await night()).toBe(0);
    await age(61);
    const stamp = async () =>
      (
        await platformDb
          .selectFrom('rights_requests')
          .select('updated_at')
          .where('id', '=', id)
          .executeTakeFirstOrThrow()
      ).updated_at.getTime();
    const touched = await stamp();
    // Past the millisecond of the last change, so a later stamp can be told apart (CI, 6 Dec 2026).
    await new Promise((done) => setTimeout(done, 5));
    expect(await night()).toBe(1);
    // The row says when it last changed, the warning too (review, 5 Dec 2026).
    expect(await stamp()).toBeGreaterThan(touched);
    expect(await night()).toBe(0);
    await age(81);
    expect(await night()).toBe(1);
    expect(await night()).toBe(0);
    expect((await due()).slice(before)).toEqual([
      'A rights request is due in 30 days',
      'A rights request is due in 10 days',
    ]);

    // Answered: kept a year after it closed, then gone.
    await call('POST', `/api/rights/${id}/status`, boss, {
      status: 'resolved',
      resolution: 'Spoke to the professor; the schedule is fixed.',
    });
    const closedAgo = (days: number) =>
      platformDb
        .updateTable('rights_requests')
        .set({ resolved_at: new Date(Date.now() - days * DAY) })
        .where('id', '=', id)
        .execute();
    const exists = async () =>
      (await platformDb.selectFrom('rights_requests').select('id').where('id', '=', id).execute())
        .length;
    await closedAgo(364);
    await night();
    expect(await exists()).toBe(1);
    await closedAgo(366);
    await night();
    expect(await exists()).toBe(0);
  });

  it("keeps the record of a person's request when they are erased", async () => {
    const student = await newPerson(a, 'student');
    const { id } = (
      await raise((await signIn(app, a, student)).cookie, {
        type: 'erasure',
        details: 'Please delete my account when I leave.',
      })
    ).json<{ id: string }>();
    await runWithTenant(a.id, () =>
      db
        .updateTable('users')
        .set({ status: 'deletion_pending', deletion_scheduled_for: new Date() })
        .where('id', '=', student.id)
        .execute(),
    );
    const erased = await runWithTenant(a.id, () =>
      erasePerson({ db, storage: app.storage }, student.id, new Date()),
    );
    expect(erased).toBe('erased');
    const [kept] = await list(boss).then((items) => items.filter((r) => r.id === id));
    expect(kept).toMatchObject({ type: 'erasure', person: { id: student.id } });
    // What they wrote goes with them; the record that they asked stays (review, 5 Dec 2026).
    expect(JSON.stringify(kept)).not.toContain('Please delete my account');
    // They are told nothing more: they are gone.
    await call('POST', `/api/rights/${id}/status`, boss, {
      status: 'resolved',
      resolution: 'Erased on the date asked.',
    });
    expect(await inbox(student.id, 'rights_updated')).toEqual([]);
    const [answered] = await list(boss).then((items) => items.filter((r) => r.id === id));
    expect(answered?.resolution).toBe('Erased on the date asked.');
  });

  it("does not keep an erased person's unanswered request for ever (review, 5 Dec 2026)", async () => {
    const student = await newPerson(a, 'student');
    const { id } = (
      await raise((await signIn(app, a, student)).cookie, {
        type: 'grievance',
        details: 'Nobody answered my earlier complaint.',
      })
    ).json<{ id: string }>();
    await runWithTenant(a.id, async () => {
      await db
        .updateTable('users')
        .set({ status: 'deletion_pending', deletion_scheduled_for: new Date() })
        .where('id', '=', student.id)
        .execute();
      await erasePerson({ db, storage: app.storage }, student.id, new Date());
    });
    const raisedAgo = (days: number) =>
      platformDb
        .updateTable('rights_requests')
        .set({ created_at: new Date(Date.now() - days * DAY), warned_days: 80 })
        .where('id', '=', id)
        .execute();
    const exists = async () =>
      (await platformDb.selectFrom('rights_requests').select('id').where('id', '=', id).execute())
        .length;
    // Its 90 days and a year: kept until then, as the record it was asked.
    await raisedAgo(454);
    await runWithTenant(a.id, () => rightsNightly(db, new Date()));
    expect(await exists()).toBe(1);
    await raisedAgo(456);
    await runWithTenant(a.id, () => rightsNightly(db, new Date()));
    expect(await exists()).toBe(0);
  });

  it("keeps an erased person's late-answered request its full year after the answer (review round 2)", async () => {
    const student = await newPerson(a, 'student');
    const { id } = (
      await raise((await signIn(app, a, student)).cookie, {
        type: 'correction',
        details: 'My date of birth is wrong on my profile.',
      })
    ).json<{ id: string }>();
    await runWithTenant(a.id, async () => {
      await db
        .updateTable('users')
        .set({ status: 'deletion_pending', deletion_scheduled_for: new Date() })
        .where('id', '=', student.id)
        .execute();
      await erasePerson({ db, storage: app.storage }, student.id, new Date());
    });
    await call('POST', `/api/rights/${id}/status`, boss, {
      status: 'resolved',
      resolution: 'Corrected before the account went.',
    });
    // Raised 456 days ago, answered late on day 300: its year after the answer is not up.
    await platformDb
      .updateTable('rights_requests')
      .set({
        created_at: new Date(Date.now() - 456 * DAY),
        resolved_at: new Date(Date.now() - 156 * DAY),
      })
      .where('id', '=', id)
      .execute();
    await runWithTenant(a.id, () => rightsNightly(db, new Date()));
    const kept = await platformDb
      .selectFrom('rights_requests')
      .select('id')
      .where('id', '=', id)
      .execute();
    expect(kept).toHaveLength(1);
  });

  it('warns even when another part of the night fails (review, 5 Dec 2026)', async () => {
    const student = await newPerson(a, 'student');
    const { id } = (
      await raise((await signIn(app, a, student)).cookie, {
        type: 'access',
        details: 'Please send me a copy of my data.',
      })
    ).json<{ id: string }>();
    await platformDb
      .updateTable('rights_requests')
      .set({ created_at: new Date(Date.now() - 61 * DAY) })
      .where('id', '=', id)
      .execute();
    // An archived file due tonight, and no storage: that part of the night throws.
    await platformDb
      .insertInto('erasure_archive')
      .values({
        tenant_id: a.id,
        user_id: student.id,
        erase_after: new Date(Date.now() - DAY),
        payload: JSON.stringify({}),
        object_keys: ['photos/synthetic/missing.jpg'],
      })
      .execute();
    const before = (await due()).length;
    await expect(
      runWithTenant(a.id, () => runRetention({ db, storage: undefined }, new Date())),
    ).rejects.toThrow(/No file storage/);
    expect((await due()).slice(before)).toEqual(['A rights request is due in 30 days']);
    await platformDb.deleteFrom('erasure_archive').where('user_id', '=', student.id).execute();
  });

  it('tells only those who can answer: not a principal whose role has ended (review, 5 Dec 2026)', async () => {
    const former = await newPerson(a, 'principal');
    await platformDb
      .updateTable('user_roles')
      .set({ valid_until: new Date(Date.now() - DAY) })
      .where('user_id', '=', former.id)
      .execute();
    const student = await newPerson(a, 'student');
    await raise((await signIn(app, a, student)).cookie, {
      type: 'grievance',
      details: 'The canteen menu ignores the lab timings.',
    });
    expect(await inbox(former.id, 'rights_raised')).toEqual([]);
    expect((await inbox(principal.id, 'rights_raised')).length).toBeGreaterThan(0);
  });

  it("shows the principal their own requests apart from the college's (review, 5 Dec 2026)", async () => {
    const own = await raise(boss, {
      type: 'access',
      details: 'As a member of staff, I want my own data.',
    });
    const { id } = own.json<{ id: string }>();
    const mine = (await call('GET', '/api/rights?mine=true', boss)).json<{
      items: View[];
      capped: boolean;
    }>();
    expect(mine.items.map((r) => r.id)).toEqual([id]);
    expect(mine.capped).toBe(false);
  });
});

describe('requests raised (audit A88)', () => {
  it('counts a person’s requests however often they sign in again', async () => {
    const student = await newPerson(a, 'student');
    const first = (await signIn(app, a, student)).cookie;
    const ask = (cookie: string) =>
      raise(cookie, { type: 'access', details: 'Please send me everything you hold on me.' });
    for (let i = 0; i < 10; i++) expect((await ask(first)).statusCode).toBe(200);
    const again = (await signIn(app, a, student)).cookie;
    const refused = await ask(again);
    expect(refused.statusCode).toBe(429);
    // The principal recording requests made on paper is not held to it.
    await runWithTenant(a.id, () =>
      db
        .insertInto('rights_requests')
        .values(
          Array.from({ length: 10 }, () => ({
            user_id: student.id,
            raised_by: principal.id,
            type: 'access' as const,
            details: 'Asked on paper at the office.',
            due_at: new Date(Date.now() + 90 * DAY),
          })),
        )
        .execute(),
    );
    const paper = await raise(boss, {
      type: 'access',
      details: 'Asked on paper at the office.',
      personId: student.id,
    });
    expect(paper.statusCode).toBe(200);
  });
});
