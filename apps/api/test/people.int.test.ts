// Journey J1, people and permissions (SPEC.md section 5), through the API.
import { randomBytes } from 'node:crypto';
import { hashToken, QUEUES, runWithTenant, sql, type EmailJob } from '@praxis/db';
import { DEFAULT_ROLES } from '@praxis/shared';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { invitePrincipal } from '../src/people.ts';
import { todayIn } from '../src/modules/sessions.ts';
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
let principal: Person;
let boss: string; // the principal's session, past MFA
let batchId: string;
let otherBatchId: string;

const call = (method: 'GET' | 'POST' | 'PATCH', url: string, cookie: string, payload?: object) =>
  app.inject(a.host, { method, url, cookie, ...(payload ? { payload } : {}) });

const yearsAgo = (years: number, days = 0) => {
  const d = new Date();
  d.setUTCFullYear(d.getUTCFullYear() - years);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

const auditActions = (entityId: string) =>
  runWithTenant(a.id, () =>
    db
      .selectFrom('audit_log')
      .select('action')
      .where('entity_id', '=', entityId)
      .orderBy('seq')
      .execute()
      .then((rows) => rows.map((r) => r.action)),
  );

beforeAll(async () => {
  app = await startApp();
  a = await newCollege();
  principal = await newPerson(a, 'principal');
  boss = await strongSession(app, a, principal);
  // These tests prove the parent-letter rule (J1.8), which is a college setting since Phase 17c.
  const letter = await app.inject(a.host, {
    method: 'PUT',
    url: '/api/settings/minors',
    cookie: boss,
    payload: { parentLetter: true },
  });
  if (letter.statusCode !== 200) throw new Error(`Setting failed: ${letter.body}`);
  const programme = await call('POST', '/api/academic/programmes', boss, {
    name: 'Bachelor of Hotel Management',
    code: 'BHM',
    durationSemesters: 8,
  });
  const programmeId = programme.json<{ id: string }>().id;
  const made = await Promise.all(
    ['2026 A', '2026 B'].map((name) =>
      call('POST', '/api/academic/batches', boss, {
        programmeId,
        name,
        startYear: 2026,
        courseEndsOn: '2030-05-31',
      }),
    ),
  );
  [batchId = '', otherBatchId = ''] = made.map((r) => r.json<{ id: string }>().id);
});
afterAll(async () => {
  await app.close();
  await closeDbs();
});

const student = (overrides: object = {}) => ({
  name: 'Asha Synthetic',
  email: `${randomBytes(6).toString('hex')}@example.com`,
  role: 'student',
  urn: `URN-${randomBytes(4).toString('hex')}`,
  dateOfBirth: yearsAgo(19),
  batchId,
  ...overrides,
});

describe('J1.1 and J1.2: adding people', () => {
  it('adds a student with an emailed invite, audited, the job queued with the email row', async () => {
    const added = await call('POST', '/api/people', boss, student());
    expect(added.statusCode).toBe(200);
    const { id } = added.json<{ id: string; oneTimePassword?: string }>();
    expect(added.json().oneTimePassword).toBeUndefined();

    const people = (await call('GET', '/api/people', boss)).json<{
      items: {
        id: string;
        roles: string[];
        status: string;
        batch: { id: string } | null;
        invite: string;
      }[];
    }>().items;
    expect(people.find((p) => p.id === id)).toMatchObject({
      roles: ['student'],
      status: 'invited',
      batch: { id: batchId },
      invite: 'queued',
    });
    const email = await runWithTenant(a.id, () =>
      db
        .selectFrom('email_messages')
        .select(['id', 'requested_by', 'template'])
        .where('user_id', '=', id)
        .executeTakeFirstOrThrow(),
    );
    expect(email).toMatchObject({ requested_by: principal.id, template: 'invite' });
    const jobs = await app.queue.findJobs<EmailJob>(QUEUES.email, { data: { emailId: email.id } });
    expect(jobs.map((j) => j.data)).toEqual([{ tenantId: a.id, emailId: email.id }]);
    expect(await auditActions(id)).toEqual(['person.created', 'batch.joined', 'invite.queued']);
  });

  it('adds a professor with a one-time password shown once; the first sign-in forces a new one', async () => {
    const email = `${randomBytes(6).toString('hex')}@example.com`;
    const added = await call('POST', '/api/people', boss, {
      name: 'Ravi Synthetic',
      email,
      role: 'professor',
      onboarding: 'password',
    });
    const { oneTimePassword } = added.json<{ oneTimePassword: string }>();
    expect(oneTimePassword).toHaveLength(20);
    const first = await signIn(app, a, { email, password: oneTimePassword });
    expect(first.response.statusCode).toBe(200);
    const me = await call('GET', '/api/me', first.cookie);
    expect(me.json()).toMatchObject({ mustChangePassword: true, roles: ['professor'] });
  });

  it('refuses a duplicate email or URN and an unknown batch; takes a student without a date of birth or URN', async () => {
    const first = student();
    await call('POST', '/api/people', boss, first);
    const again = await call(
      'POST',
      '/api/people',
      boss,
      student({ email: first.email, urn: first.urn }),
    );
    expect(again.statusCode).toBe(409);
    expect(
      again
        .json()
        .issues.map((i: { path: string }) => i.path)
        .toSorted(),
    ).toEqual(['email', 'urn']);
    // Both may wait (Kishan, 15 Dec 2026): the student is asked their age at first sign-in.
    const noBirth = await call(
      'POST',
      '/api/people',
      boss,
      student({ dateOfBirth: undefined, urn: undefined }),
    );
    expect(noBirth.statusCode).toBe(200);
    const asked = await runWithTenant(a.id, () =>
      db
        .selectFrom('users')
        .select(['age_confirmed_at', 'urn'])
        .where('id', '=', noBirth.json<{ id: string }>().id)
        .executeTakeFirstOrThrow(),
    );
    expect(asked).toEqual({ age_confirmed_at: null, urn: null });
    const noBatch = await call(
      'POST',
      '/api/people',
      boss,
      student({ batchId: '00000000-0000-7000-8000-000000000000' }),
    );
    expect(noBatch.json().issues).toEqual([
      { path: 'batchId', message: 'There is no such batch.' },
    ]);
  });

  it('takes a URN in one form: its case, spaces and look-alike characters do not make a second student (audit A10)', async () => {
    const base = `KLE${Date.now() % 1_000_000}BHM`;
    const made = await call(
      'POST',
      '/api/people',
      boss,
      student({ urn: ` ${base.toLowerCase().slice(0, 5)} ${base.toLowerCase().slice(5)} ` }),
    );
    expect(made.statusCode).toBe(200);
    const stored = await runWithTenant(a.id, () =>
      db
        .selectFrom('users')
        .select('urn')
        .where('id', '=', made.json<{ id: string }>().id)
        .executeTakeFirstOrThrow(),
    );
    expect(stored.urn).toBe(base);
    // Full-width letters, a zero-width space, lower case: the same URN.
    for (const urn of [
      base.toLowerCase(),
      `${base.slice(0, 3)}\u200b${base.slice(3)}`,
      base.replace('K', 'Ｋ'),
    ]) {
      const again = await call('POST', '/api/people', boss, student({ urn }));
      expect(again.statusCode).toBe(409);
      expect(again.json<{ issues: { path: string }[] }>().issues.map((i) => i.path)).toContain(
        'urn',
      );
    }
    const csv = [
      'name,email,urn,date_of_birth',
      `Synthetic Twin,twin-${Date.now()}@example.com,${base.toLowerCase()},2000-01-01`,
    ].join('\n');
    const check = await call('POST', '/api/people/import/check', boss, { csv });
    expect(check.json<{ rows: { status: string }[] }>().rows[0]?.status).not.toBe('new');
  });

  it('lets an invite link set the first password once; no forced change afterwards', async () => {
    const details = student();
    const { id } = (await call('POST', '/api/people', boss, details)).json<{ id: string }>();
    // Stands in for the worker, which makes the token and emails it (tested in apps/worker).
    const token = randomBytes(32).toString('base64url');
    await runWithTenant(a.id, () =>
      db
        .insertInto('invites')
        .values({
          user_id: id,
          token_hash: hashToken(token),
          expires_at: new Date(Date.now() + 86_400_000),
          created_by: principal.id,
        })
        .execute(),
    );
    const password = 'a-chosen-password-2026';
    const accepted = await call('POST', '/api/invites/accept', '', { token, password });
    expect(accepted.json()).toEqual({ email: details.email });
    const again = await call('POST', '/api/invites/accept', '', {
      token,
      password: 'another-password-1',
    });
    expect(again.json().error).toBe('invite_invalid');
    const session = await signIn(app, a, { email: details.email, password });
    expect((await call('GET', '/api/me', session.cookie)).json().mustChangePassword).toBe(false);
    expect(await auditActions(id)).toContain('invite.accepted');
  });

  it('refuses an expired invite link', async () => {
    const { id } = (await call('POST', '/api/people', boss, student())).json<{ id: string }>();
    const token = randomBytes(32).toString('base64url');
    await runWithTenant(a.id, () =>
      db
        .insertInto('invites')
        .values({
          user_id: id,
          token_hash: hashToken(token),
          expires_at: new Date(Date.now() - 1000),
          created_by: principal.id,
        })
        .execute(),
    );
    const late = await call('POST', '/api/invites/accept', '', {
      token,
      password: 'a-chosen-password-2026',
    });
    expect(late.statusCode).toBe(400);
    expect(late.json().error).toBe('invite_invalid');
  });
});

describe('J1.3: CSV import', () => {
  it('reports every problem per row, and a second run of the same file creates no one', async () => {
    const taken = student();
    await call('POST', '/api/people', boss, taken);
    const fresh = student();
    const csv = [
      'Name,Email,URN,Date of birth,Programme,Batch',
      `${fresh.name},${fresh.email},${fresh.urn},${fresh.dateOfBirth},BHM,2026 A`,
      `Bad Email,not-an-email,URN-x1,${yearsAgo(19)},BHM,2026 A`,
      `Dup Urn,dup-${fresh.email},${taken.urn},${yearsAgo(19)},BHM,2026 A`,
      `No Batch,nb-${fresh.email},URN-x2,${yearsAgo(19)},BHM,2031 Z`,
      `Blank Day,nd-${fresh.email},URN-x3,,BHM,2026 A`,
      `No Urn,nu-${fresh.email},,${yearsAgo(19)},BHM,2026 A`,
      `,nn-${fresh.email},URN-x4,${yearsAgo(19)},BHM,2026 A`,
    ].join('\n');
    const check = await call('POST', '/api/people/import/check', boss, { csv });
    const report = check.json<{
      rows: { line: number; status: string; problems: string[]; warnings: string[] }[];
    }>();
    // Each problem names its column; a blank URN or date of birth is a warning, not a refusal
    // (Kishan, 15 Dec 2026).
    expect(report.rows.map((r) => [r.line, r.status, r.problems, r.warnings])).toEqual([
      [2, 'new', [], []],
      [3, 'error', ['Email: Enter a valid email address.'], []],
      [4, 'error', ['URN: someone else in the college has it.'], []],
      [5, 'error', ['Batch: there is no such batch. Check its name, and the programme code.'], []],
      [6, 'new', [], ['Date of birth is empty: the student is asked for it at first sign-in.']],
      [7, 'new', [], ['URN is empty: add it later on the person’s sheet.']],
      [8, 'error', ['Name: Required.'], []],
    ]);
    const first = await call('POST', '/api/people/import', boss, { csv });
    expect(first.json()).toMatchObject({ created: 3, existing: 0, errors: 4 });
    const second = await call('POST', '/api/people/import', boss, { csv });
    expect(second.json()).toMatchObject({ created: 0, existing: 3, errors: 4 });
  });

  it('needs a passkey or code check from the last 10 minutes to import', async () => {
    await platformDb
      .updateTable('auth_sessions')
      .set({ last_strong_auth_at: new Date(Date.now() - 11 * 60_000) })
      .where('user_id', '=', principal.id)
      .execute();
    try {
      const stale = await call('POST', '/api/people/import', boss, {
        csv: 'name,email\nX,x@example.com',
      });
      expect(stale.statusCode).toBe(403);
      expect(stale.json().error).toBe('recent_check_required');
    } finally {
      await platformDb
        .updateTable('auth_sessions')
        .set({ last_strong_auth_at: new Date() })
        .where('user_id', '=', principal.id)
        .execute();
    }
  });
});

const exportList = (cookie: string) => call('POST', '/api/people/export', cookie);

describe('people in Excel (Kishan, 9 Dec 2026)', () => {
  type Exported = {
    people: {
      name: string;
      email: string;
      urn: string | null;
      programme: string | null;
      batch: string | null;
      role: string;
      status: string;
    }[];
  };

  it('exports the college list in the import columns, without dates of birth, and audits it', async () => {
    const learner = student();
    const teacher = { name: 'Ravi Synthetic', email: `t-${learner.email}`, role: 'professor' };
    await call('POST', '/api/people', boss, learner);
    await call('POST', '/api/people', boss, teacher);
    const response = await exportList(boss);
    expect(response.statusCode).toBe(200);
    const { people } = response.json<Exported>();
    expect(people.find((x) => x.email === learner.email)).toEqual({
      name: learner.name,
      email: learner.email,
      // Kept in one form, in capitals (audit A10).
      urn: learner.urn.toUpperCase(),
      programme: 'BHM',
      batch: '2026 A',
      role: 'student',
      status: 'invited',
    });
    expect(people.find((x) => x.email === teacher.email)).toMatchObject({
      role: 'professor',
      batch: null,
    });
    expect(JSON.stringify(people)).not.toMatch(/date|birth|minor/i);
    const audited = await runWithTenant(a.id, () =>
      db
        .selectFrom('audit_log')
        .select(['after'])
        .where('action', '=', 'people.exported')
        .orderBy('seq', 'desc')
        .executeTakeFirstOrThrow(),
    );
    expect(audited.after).toEqual({ count: people.length });
  });

  it('takes the exported list back as "already here", with new rows added at its end', async () => {
    const { people } = (await exportList(boss)).json<Exported>();
    const fresh = student();
    const csv = [
      'Name,Email,URN,Programme,Batch,Role,Status',
      ...people.map((x) =>
        [x.name, x.email, x.urn ?? '', x.programme ?? '', x.batch ?? '', x.role, x.status].join(
          ',',
        ),
      ),
      `${fresh.name},${fresh.email},${fresh.urn},BHM,2026 A,student,`,
    ].join('\n');
    // The new row needs its date of birth; everyone already here does not.
    const check = (
      await call('POST', '/api/people/import/check', boss, {
        csv: csv
          .replace('Status', 'Status,Date of birth')
          .replace(/,student,$/, `,student,,${fresh.dateOfBirth}`),
      })
    ).json<{ existing: number; errors: number; rows: { status: string }[] }>();
    expect(check).toMatchObject({ existing: people.length, errors: 0 });
    expect(check.rows.at(-1)?.status).toBe('new');
  });

  // Review of 0B-p, round 1.
  it('marks a person repeated in the file, new or already here, and a repeated URN', async () => {
    const here = student();
    await call('POST', '/api/people', boss, here);
    const fresh = student();
    const other = student({ urn: fresh.urn });
    const row = (x: ReturnType<typeof student>) =>
      `${x.name},${x.email},${x.urn},${x.dateOfBirth},BHM,2026 A`;
    const csv = [
      'Name,Email,URN,Date of birth,Programme,Batch',
      row(fresh),
      row(fresh),
      row(here),
      row(here),
      row(other),
    ].join('\n');
    const report = (await call('POST', '/api/people/import/check', boss, { csv })).json<{
      rows: { line: number; status: string; problems: string[] }[];
    }>();
    expect(report.rows.map((r) => [r.line, r.status, r.problems])).toEqual([
      [2, 'new', []],
      [3, 'error', ['Email or URN: this person is in the file twice.']],
      [4, 'exists', []],
      [5, 'error', ['Email or URN: this person is in the file twice.']],
      [6, 'error', ['Email or URN: this person is in the file twice.']],
    ]);
  });

  it('takes back a list longer than 1,000 rows, and caps only the new people', async () => {
    const header = 'Name,Email,URN,Date of birth,Programme,Batch';
    // 1,001 rows of someone already here: once "already here", then repeated.
    const long = [
      header,
      ...Array.from({ length: 1001 }, () => `Principal Synthetic,${principal.email},,,,`),
    ];
    const check = await call('POST', '/api/people/import/check', boss, { csv: long.join('\n') });
    expect(check.statusCode).toBe(200);
    expect(check.json()).toMatchObject({ existing: 1, errors: 1000 });

    const many = [
      header,
      ...Array.from({ length: 1001 }, (_, i) => {
        const x = student({ urn: `URN-many-${i}-${randomBytes(3).toString('hex')}` });
        return `${x.name},${x.email},${x.urn},${x.dateOfBirth},BHM,2026 A`;
      }),
    ];
    const tooMany = await call('POST', '/api/people/import/check', boss, { csv: many.join('\n') });
    expect(tooMany.statusCode).toBe(400);
    expect(tooMany.json<{ message: string }>().message).toContain('1,000 new people');

    const huge = [header, ...Array.from({ length: 5001 }, () => 'X,x@example.com,,,,')];
    const refused = await call('POST', '/api/people/import/check', boss, { csv: huge.join('\n') });
    expect(refused.statusCode).toBe(400);
    expect(refused.json<{ message: string }>().message).toContain('5,000 rows');
  });

  it('lets only the principal export, after a fresh passkey or code check, and only their college', async () => {
    const professor = await newPerson(a, 'professor');
    const teacher = await strongSession(app, a, professor);
    expect((await exportList(teacher)).statusCode).toBe(403);

    const b = await newCollege();
    const theirs = await newPerson(b, 'student');
    const ours = (await exportList(boss)).json<Exported>().people.map((x) => x.email);
    expect(ours).not.toContain(theirs.email);

    await platformDb
      .updateTable('auth_sessions')
      .set({ last_strong_auth_at: new Date(Date.now() - 11 * 60_000) })
      .where('user_id', '=', principal.id)
      .execute();
    try {
      const stale = await exportList(boss);
      expect(stale.statusCode).toBe(403);
      expect(stale.json().error).toBe('recent_check_required');
    } finally {
      await platformDb
        .updateTable('auth_sessions')
        .set({ last_strong_auth_at: new Date() })
        .where('user_id', '=', principal.id)
        .execute();
    }
  });
});

describe('J1.4: batch changes', () => {
  it('moves a student to another batch and keeps the history', async () => {
    const { id } = (await call('POST', '/api/people', boss, student())).json<{ id: string }>();
    const moved = await call('POST', `/api/people/${id}/batch`, boss, { batchId: otherBatchId });
    expect(moved.statusCode).toBe(200);
    const history = await runWithTenant(a.id, () =>
      db
        .selectFrom('batch_members')
        .select(['batch_id', 'left_on'])
        .where('user_id', '=', id)
        .orderBy('created_at')
        .execute(),
    );
    expect(history.map((h) => [h.batch_id, h.left_on !== null])).toEqual([
      [batchId, true],
      [otherBatchId, false],
    ]);
    expect(await auditActions(id)).toContain('batch.changed');
  });
});

describe('J1.5 and J1.6: professors', () => {
  it('a professor edits the catalogue by default; taking it away and giving it back take effect at once', async () => {
    const professor = await newPerson(a, 'professor');
    const session = await strongSession(app, a, professor);
    const permissions = async () =>
      (await call('GET', '/api/me', session)).json<{ permissions: string[] }>().permissions;
    expect(await permissions()).toContain('catalogue.edit');
    const denied = await call('POST', `/api/people/${professor.id}/grants`, boss, {
      permission: 'catalogue.edit',
      effect: 'deny',
    });
    expect(denied.statusCode).toBe(200);
    expect(await permissions()).not.toContain('catalogue.edit');
    // The same answer twice is refused; it is already so.
    expect(
      (
        await call('POST', `/api/people/${professor.id}/grants`, boss, {
          permission: 'catalogue.edit',
          effect: 'deny',
        })
      ).statusCode,
    ).toBe(409);
    const { id: grantId } = denied.json<{ id: string }>();
    await call('POST', `/api/people/${professor.id}/grants/${grantId}/revoke`, boss);
    expect(await permissions()).toContain('catalogue.edit');
    expect(await auditActions(professor.id)).toEqual(['grant.added', 'grant.revoked']);
  });

  it('one answer per professor: a deny ends an allow, both audited; a grant must say which', async () => {
    const professor = await newPerson(a, 'professor');
    const grant = (body: object) =>
      call('POST', `/api/people/${professor.id}/grants`, boss, {
        permission: 'catalogue.edit',
        ...body,
      });
    // A screen from before deny existed sends no effect: refused, never taken as allow.
    expect((await grant({})).statusCode).toBe(400);
    expect((await grant({ effect: 'allow' })).statusCode).toBe(200);
    expect((await grant({ effect: 'deny' })).statusCode).toBe(200);
    const grants = (await call('GET', `/api/people/${professor.id}/grants`, boss)).json<
      { effect: string; revokedAt: string | null }[]
    >();
    expect(grants.map((g) => [g.effect, g.revokedAt === null])).toEqual([
      ['deny', true],
      ['allow', false],
    ]);
    expect(await auditActions(professor.id)).toEqual([
      'grant.added',
      'grant.revoked',
      'grant.added',
    ]);
  });

  it('a professor cannot add people, and sees only the students of their own batches', async () => {
    const professor = await newPerson(a, 'professor');
    const session = await strongSession(app, a, professor);
    const refused = await call('POST', '/api/people', session, student());
    expect(refused.statusCode).toBe(403);

    const mine = (await call('POST', '/api/people', boss, student())).json<{ id: string }>();
    const notMine = (
      await call('POST', '/api/people', boss, student({ batchId: otherBatchId }))
    ).json<{
      id: string;
    }>();
    await call('POST', `/api/academic/batches/${batchId}/faculty`, boss, { userId: professor.id });
    const seen = (await call('GET', '/api/people', session))
      .json<{ items: { id: string }[] }>()
      .items.map((p) => p.id);
    expect(seen).toContain(mine.id);
    expect(seen).toContain(professor.id);
    expect(seen).not.toContain(notMine.id);
    expect(seen).not.toContain(principal.id);
  });
});

describe('J1.8: students under 18', () => {
  it('marks a minor, keeps the date of birth only for minors, and locks optional consent until a parent letter', async () => {
    const minor = student({ dateOfBirth: yearsAgo(17), onboarding: 'password' });
    const adult = student({ dateOfBirth: yearsAgo(18, -1) });
    const { id, oneTimePassword } = (await call('POST', '/api/people', boss, minor)).json<{
      id: string;
      oneTimePassword: string;
    }>();
    const grown = (await call('POST', '/api/people', boss, adult)).json<{ id: string }>();
    const stored = await runWithTenant(a.id, () =>
      db
        .selectFrom('users')
        .select(['id', 'date_of_birth'])
        .where('id', 'in', [id, grown.id])
        .execute(),
    );
    expect(stored.find((s) => s.id === id)?.date_of_birth).toBe(minor.dateOfBirth);
    expect(stored.find((s) => s.id === grown.id)?.date_of_birth).toBeNull();
    const people = (await call('GET', '/api/people', boss)).json<{
      items: { id: string; minor: boolean }[];
    }>().items;
    expect(people.find((p) => p.id === id)?.minor).toBe(true);
    expect(people.find((p) => p.id === grown.id)?.minor).toBe(false);

    // The student, signed in, cannot switch on sharing.
    const { cookie } = await signIn(app, a, { email: minor.email, password: oneTimePassword });
    await call('POST', '/api/auth/change-password', cookie, {
      currentPassword: oneTimePassword,
      newPassword: 'the-students-own-password',
    });
    const own = await signIn(app, a, { email: minor.email, password: 'the-students-own-password' });
    const locked = await call('POST', '/api/me/privacy/consents', own.cookie, {
      purpose: 'social_sharing',
      on: true,
    });
    expect(locked.statusCode).toBe(403);
    expect(locked.json().error).toBe('consent_locked');

    const letter = await call('POST', `/api/people/${id}/parent-letter`, boss, {
      letterOn: yearsAgo(0),
      verified: true,
      purposes: [{ purpose: 'social_sharing', given: true }],
    });
    expect(letter.json().purposes).toContainEqual({
      key: 'social_sharing',
      on: true,
      locked: false,
      parentGiven: true,
    });
    const privacy = (await call('GET', '/api/me/privacy', own.cookie)).json<{
      minor: boolean;
      purposes: { key: string; locked: boolean }[];
    }>();
    expect(privacy.minor).toBe(true);
    expect(privacy.purposes.find((p) => p.key === 'showcase_name')?.locked).toBe(true);
    // Withdrawing always works.
    const off = await call('POST', '/api/me/privacy/consents', own.cookie, {
      purpose: 'social_sharing',
      on: false,
    });
    expect(off.json().purposes).toContainEqual({
      key: 'social_sharing',
      on: false,
      locked: false,
      parentGiven: true,
    });
    expect(await auditActions(id)).toContain('consent.letter_recorded');
  });
});

describe('privacy notice', () => {
  it('is asked for once per notice version', async () => {
    const someone = await newPerson(a, 'student');
    const { cookie } = await signIn(app, a, someone);
    expect((await call('GET', '/api/me', cookie)).json().noticeRequired).toBe(true);
    await call('POST', '/api/me/privacy/notice', cookie);
    expect((await call('GET', '/api/me', cookie)).json().noticeRequired).toBe(false);
  });
});

describe('review fixes', () => {
  it('shows a professor only the batches they teach', async () => {
    const professor = await newPerson(a, 'professor');
    const session = await strongSession(app, a, professor);
    const seen = async () =>
      (await call('GET', '/api/academic', session))
        .json<{ programmes: { batches: { id: string }[] }[] }>()
        .programmes.flatMap((pr) => pr.batches.map((b) => b.id));
    expect(await seen()).toEqual([]);
    await call('POST', `/api/academic/batches/${batchId}/faculty`, boss, { userId: professor.id });
    expect(await seen()).toEqual([batchId]);
    const again = await call('POST', `/api/academic/batches/${batchId}/faculty`, boss, {
      userId: professor.id,
    });
    expect(again.statusCode).toBe(409);
    await call('POST', `/api/academic/batches/${batchId}/faculty/${professor.id}/remove`, boss);
    expect(await seen()).toEqual([]);
  });

  it('sends invite links only to people who have not set a password, and ends old links when the email changes', async () => {
    // Someone who set their own password cannot be sent a link.
    const active = await newPerson(a, 'student');
    const resend = await call('POST', `/api/people/${active.id}/invite`, boss);
    expect(resend.json().error).toBe('already_active');
    const sneaky = randomBytes(32).toString('base64url');
    await runWithTenant(a.id, () =>
      db
        .insertInto('invites')
        .values({
          user_id: active.id,
          token_hash: hashToken(sneaky),
          expires_at: new Date(Date.now() + 86_400_000),
          created_by: principal.id,
        })
        .execute(),
    );
    const takeover = await call('POST', '/api/invites/accept', '', {
      token: sneaky,
      password: 'a-taken-over-password',
    });
    expect(takeover.json().error).toBe('invite_invalid');

    // An invited person's link stops working once their email is corrected.
    const { id } = (await call('POST', '/api/people', boss, student())).json<{ id: string }>();
    const token = randomBytes(32).toString('base64url');
    await runWithTenant(a.id, () =>
      db
        .insertInto('invites')
        .values({
          user_id: id,
          token_hash: hashToken(token),
          expires_at: new Date(Date.now() + 86_400_000),
          created_by: principal.id,
        })
        .execute(),
    );
    const fixed = await call('PATCH', `/api/people/${id}`, boss, {
      email: `fixed-${randomBytes(4).toString('hex')}@example.com`,
    });
    expect(fixed.statusCode).toBe(200);
    // Ended at its creation time, so even an accept already under way finds it expired.
    const ended = await runWithTenant(a.id, () =>
      db
        .selectFrom('invites')
        .select(['created_at', 'expires_at'])
        .where('token_hash', '=', hashToken(token))
        .executeTakeFirstOrThrow(),
    );
    expect(ended.expires_at.getTime()).toBe(ended.created_at.getTime());
    const old = await call('POST', '/api/invites/accept', '', {
      token,
      password: 'a-chosen-password-2026',
    });
    expect(old.json().error).toBe('invite_invalid');
  });

  it('needs a fresh check to change an email or date of birth, or to put a teacher on a batch, but not for a name', async () => {
    const { id } = (await call('POST', '/api/people', boss, student())).json<{ id: string }>();
    const teacher = await newPerson(a, 'professor');
    await platformDb
      .updateTable('auth_sessions')
      .set({ last_strong_auth_at: new Date(Date.now() - 11 * 60_000) })
      .where('user_id', '=', principal.id)
      .execute();
    try {
      const email = await call('PATCH', `/api/people/${id}`, boss, {
        email: `late-${randomBytes(4).toString('hex')}@example.com`,
      });
      expect(email.json().error).toBe('recent_check_required');
      const birth = await call('PATCH', `/api/people/${id}`, boss, { dateOfBirth: yearsAgo(19) });
      expect(birth.json().error).toBe('recent_check_required');
      const assign = await call('POST', `/api/academic/batches/${batchId}/faculty`, boss, {
        userId: teacher.id,
      });
      expect(assign.json().error).toBe('recent_check_required');
      const withBatch = await call('POST', '/api/people', boss, {
        name: 'Ravi Synthetic',
        email: `${randomBytes(6).toString('hex')}@example.com`,
        role: 'professor',
        batchId,
      });
      expect(withBatch.json().error).toBe('recent_check_required');
      expect(
        (await call('PATCH', `/api/people/${id}`, boss, { name: 'Renamed Synthetic' })).statusCode,
      ).toBe(200);
    } finally {
      await platformDb
        .updateTable('auth_sessions')
        .set({ last_strong_auth_at: new Date() })
        .where('user_id', '=', principal.id)
        .execute();
    }
  });

  it('ends reset links already sent when the email changes or a one-time password is given (review, 5 Dec 2026)', async () => {
    /** A reset link emailed to this person now, as the auth library made it. */
    const resetLink = async (person: { id: string; email: string }) => {
      await app.inject(a.host, {
        method: 'POST',
        url: '/api/auth/request-password-reset',
        payload: { email: person.email },
      });
      await app.noticesQueued();
      const notice = app.notices.findLast(
        (n) => n.kind === 'password_reset' && n.userId === person.id,
      );
      if (notice?.kind !== 'password_reset') throw new Error('no reset link');
      return notice.token;
    };
    const use = (token: string) =>
      app.inject(a.host, {
        method: 'POST',
        url: '/api/auth/reset-password',
        payload: { token, newPassword: `taken-over-${randomBytes(6).toString('hex')}` },
      });

    // The old mailbox keeps a link: once the email is fixed, it no longer works.
    const moved = await newPerson(a, 'student');
    const old = await resetLink(moved);
    const fixed = await call('PATCH', `/api/people/${moved.id}`, boss, {
      email: `fixed-${randomBytes(4).toString('hex')}@example.com`,
    });
    expect(fixed.statusCode).toBe(200);
    expect((await use(old)).statusCode).toBe(400);

    const replaced = await newPerson(a, 'student');
    const earlier = await resetLink(replaced);
    expect(
      (await call('POST', `/api/people/${replaced.id}/one-time-password`, boss)).statusCode,
    ).toBe(200);
    expect((await use(earlier)).statusCode).toBe(400);
  });

  it('caps the list at 200 and says so; the role filter and the search reach past the cap (found 5 Dec 2026)', async () => {
    const c = await newCollege();
    const head = await strongSession(app, c, await newPerson(c, 'principal'));
    const t = randomBytes(3).toString('hex');
    // 2,001 people whose names sort first, then a student whose name sorts after them.
    await runWithTenant(c.id, () =>
      db
        .insertInto('users')
        .values(
          Array.from({ length: 2001 }, (_, i) => ({
            email: `aaa-${i}-${t}@example.com`,
            name: `Aaa Synthetic ${String(i).padStart(4, '0')}`,
          })),
        )
        .execute(),
    );
    const last = await newPerson(c, 'student');
    const list = (url: string) =>
      app
        .inject(c.host, { method: 'GET', url, cookie: head })
        .then((r) => r.json<{ items: { id: string }[]; capped: boolean }>())
        .then(({ items, capped }) => ({ ids: items.map((person) => person.id), capped }));
    const all = await list('/api/people');
    expect(all.ids).toHaveLength(200);
    expect(all.capped).toBe(true);
    expect(await list('/api/people?role=student')).toEqual({ ids: [last.id], capped: false });
    expect(await list(`/api/people?q=${encodeURIComponent(last.email)}`)).toEqual({
      ids: [last.id],
      capped: false,
    });
    // Several roles at once, as the teacher picker asks.
    expect((await list('/api/people?role=professor,student')).ids).toEqual([last.id]);
  });

  it('tells an active person that a one-time password replaced theirs', async () => {
    const pupil = await newPerson(a, 'student');
    expect((await call('POST', `/api/people/${pupil.id}/one-time-password`, boss)).statusCode).toBe(
      200,
    );
    const emails = await runWithTenant(a.id, () =>
      db
        .selectFrom('email_messages')
        .select(['id', 'template', 'requested_by'])
        .where('user_id', '=', pupil.id)
        .execute(),
    );
    expect(emails).toMatchObject([{ template: 'password_changed', requested_by: principal.id }]);
    const jobs = await app.queue.findJobs<EmailJob>(QUEUES.email, {
      data: { emailId: emails[0]?.id ?? '' },
    });
    expect(jobs).toHaveLength(1);
  });

  it('ends a working link with a one-time password, and records each change to active', async () => {
    const statusEvents = (userId: string) =>
      runWithTenant(a.id, () =>
        db
          .selectFrom('status_events')
          .select(['from_status', 'to_status'])
          .where('entity_id', '=', userId)
          .execute(),
      );
    // A one-time password ends the person's unused link.
    const details = student();
    const { id } = (await call('POST', '/api/people', boss, details)).json<{ id: string }>();
    const token = randomBytes(32).toString('base64url');
    await runWithTenant(a.id, () =>
      db
        .insertInto('invites')
        .values({
          user_id: id,
          token_hash: hashToken(token),
          expires_at: new Date(Date.now() + 86_400_000),
          created_by: principal.id,
        })
        .execute(),
    );
    const made = await call('POST', `/api/people/${id}/one-time-password`, boss);
    // The invite email still waiting to be sent is called off: it would have made a new link.
    const queued = await runWithTenant(a.id, () =>
      db.selectFrom('email_messages').select('status').where('user_id', '=', id).execute(),
    );
    expect(queued.map((q) => q.status)).toEqual(['failed']);
    const { oneTimePassword } = made.json<{ oneTimePassword: string }>();
    const stale = await call('POST', '/api/invites/accept', '', {
      token,
      password: 'a-chosen-password-2026',
    });
    expect(stale.json().error).toBe('invite_invalid');
    // Setting their own password makes them active, recorded in the status history.
    const { cookie } = await signIn(app, a, { email: details.email, password: oneTimePassword });
    await call('POST', '/api/auth/change-password', cookie, {
      currentPassword: oneTimePassword,
      newPassword: 'the-persons-own-password',
    });
    expect(await statusEvents(id)).toEqual([{ from_status: 'invited', to_status: 'active' }]);

    // Accepting an invite does the same.
    const invited = student();
    const other = (await call('POST', '/api/people', boss, invited)).json<{ id: string }>();
    const link = randomBytes(32).toString('base64url');
    await runWithTenant(a.id, () =>
      db
        .insertInto('invites')
        .values({
          user_id: other.id,
          token_hash: hashToken(link),
          expires_at: new Date(Date.now() + 86_400_000),
          created_by: principal.id,
        })
        .execute(),
    );
    await call('POST', '/api/invites/accept', '', {
      token: link,
      password: 'a-chosen-password-2026',
    });
    expect(await statusEvents(other.id)).toEqual([{ from_status: 'invited', to_status: 'active' }]);
  });

  it("keeps a student's own switch-off when a later parent letter comes in", async () => {
    const minor = student({ dateOfBirth: yearsAgo(16), onboarding: 'password' });
    const { id, oneTimePassword } = (await call('POST', '/api/people', boss, minor)).json<{
      id: string;
      oneTimePassword: string;
    }>();
    const letter = (purposes: { purpose: string; given: boolean }[]) =>
      call('POST', `/api/people/${id}/parent-letter`, boss, {
        letterOn: yearsAgo(0),
        verified: true,
        purposes,
      });
    await letter([{ purpose: 'social_sharing', given: true }]);
    const { cookie } = await signIn(app, a, { email: minor.email, password: oneTimePassword });
    await call('POST', '/api/auth/change-password', cookie, {
      currentPassword: oneTimePassword,
      newPassword: 'the-students-own-password',
    });
    const own = await signIn(app, a, { email: minor.email, password: 'the-students-own-password' });
    await call('POST', '/api/me/privacy/consents', own.cookie, {
      purpose: 'social_sharing',
      on: false,
    });
    const second = await letter([
      { purpose: 'social_sharing', given: true },
      { purpose: 'location_check', given: true },
    ]);
    const purposes = second.json<{ purposes: { key: string; on: boolean; locked: boolean }[] }>()
      .purposes;
    expect(purposes).toContainEqual({
      key: 'social_sharing',
      on: false,
      locked: false,
      parentGiven: true,
    });
    expect(purposes).toContainEqual({
      key: 'location_check',
      on: true,
      locked: false,
      parentGiven: true,
    });
    // Each letter is recorded in full, also where it repeats the one before, and audited.
    const entries = await runWithTenant(a.id, () =>
      db
        .selectFrom('consent_entries')
        .select('purpose_key')
        .where('user_id', '=', id)
        .where('given_by', '=', 'parent')
        .execute(),
    );
    expect(entries.map((e) => e.purpose_key).toSorted()).toEqual([
      'location_check',
      'social_sharing',
      'social_sharing',
    ]);
    const letters = (await auditActions(id)).filter((x) => x === 'consent.letter_recorded');
    expect(letters).toHaveLength(2);
  });

  it('refuses every guarded route to a role that lacks its permission', async () => {
    const pupil = await newPerson(a, 'student');
    const professor = await newPerson(a, 'professor');
    const sessions = {
      student: (await signIn(app, a, pupil)).cookie,
      professor: await strongSession(app, a, professor),
    } as const;
    const guarded = app.router.registered.flatMap((r) =>
      'permission' in r.access ? [{ ...r, permission: r.access.permission }] : [],
    );
    expect(guarded.length).toBeGreaterThan(10);
    for (const role of ['student', 'professor'] as const) {
      const held = new Set<string>(DEFAULT_ROLES[role].permissions);
      for (const route of guarded) {
        if (held.has(route.permission)) continue;
        const url = route.url.replaceAll(/:\w+/g, '00000000-0000-7000-8000-000000000000');
        for (const method of [route.method].flat()) {
          const response = await app.inject(a.host, {
            method,
            url,
            cookie: sessions[role],
            ...(method === 'GET' ? {} : { payload: {} }),
          });
          expect(response.json().error, `${role} ${method} ${route.url}`).toBe('forbidden');
        }
      }
    }
  });
});

describe("the college's own day (found 6 Dec 2026)", () => {
  afterEach(() => vi.useRealTimers());

  it("dates a batch and accepts a parent letter by the college's day, just after its midnight", async () => {
    // The most recent 00:10 in India: 18:40 UTC, when the server's UTC day is still the day before.
    const at = new Date();
    at.setUTCHours(18, 40, 0, 0);
    if (at.getTime() > Date.now()) at.setUTCDate(at.getUTCDate() - 1);
    const collegeDay = todayIn('Asia/Kolkata', at);
    expect(collegeDay).not.toBe(at.toISOString().slice(0, 10));
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(at);

    const added = await call('POST', '/api/people', boss, student({ dateOfBirth: yearsAgo(16) }));
    expect(added.statusCode).toBe(200);
    const { id } = added.json<{ id: string }>();
    const joined = await runWithTenant(a.id, () =>
      db
        .selectFrom('batch_members')
        .select('joined_on')
        .where('user_id', '=', id)
        .executeTakeFirstOrThrow(),
    );
    expect(joined.joined_on).toBe(collegeDay);
    const letter = await call('POST', `/api/people/${id}/parent-letter`, boss, {
      letterOn: collegeDay,
      verified: true,
      purposes: [{ purpose: 'social_sharing', given: true }],
    });
    expect(letter.statusCode).toBe(200);
  });
});

describe('input a route does not expect (ASVS V15.3, 6 Dec 2026)', () => {
  it('drops fields a route does not declare, and refuses __proto__ and a repeated parameter', async () => {
    const added = await call('POST', '/api/people', boss, student());
    const { id } = added.json<{ id: string }>();
    const row = () =>
      runWithTenant(a.id, () =>
        db
          .selectFrom('users')
          .select(['name', 'status', 'must_change_password'])
          .where('id', '=', id)
          .executeTakeFirstOrThrow(),
      );
    const before = await row();
    // Only the declared field changes: status, role, college and flags sent alongside are dropped.
    const sneaky = await call('PATCH', `/api/people/${id}`, boss, {
      name: 'Asha Renamed',
      status: 'blocked',
      roles: ['principal'],
      tenantId: randomBytes(16).toString('hex'),
      mustChangePassword: !before.must_change_password,
    });
    expect(sneaky.statusCode).toBe(200);
    expect(await row()).toEqual({ ...before, name: 'Asha Renamed' });
    const people = (await call('GET', '/api/people', boss)).json<{
      items: { id: string; roles: string[] }[];
    }>();
    expect(people.items.find((p) => p.id === id)?.roles).toEqual(['student']);

    // A body that tries to reach the object prototype is refused before any handler.
    const poisoned = await app.inject(a.host, {
      method: 'PATCH',
      url: `/api/people/${id}`,
      cookie: boss,
      headers: { 'content-type': 'application/json' },
      payload: '{"name":"Asha","__proto__":{"admin":true}}',
    });
    expect(poisoned.statusCode).toBe(400);
    expect(({} as Record<string, unknown>).admin).toBeUndefined();

    // One parameter given twice is not quietly read as either value.
    const twice = await call('GET', '/api/people?q=Asha&q=Renamed', boss);
    expect(twice.statusCode).toBe(400);
  });
});

describe('the principal ends a person’s sessions (ASVS V7.4.5)', () => {
  it('signs them out everywhere without blocking them, after a fresh check, audited', async () => {
    const person = await newPerson(a, 'student');
    const [phone, laptop] = await Promise.all([signIn(app, a, person), signIn(app, a, person)]);
    const me = (cookie: string) => app.inject(a.host, { method: 'GET', url: '/api/me', cookie });
    expect((await me(phone.cookie)).statusCode).toBe(200);

    const ended = await call('POST', `/api/people/${person.id}/sessions/end`, boss);
    expect(ended.json()).toEqual({ ended: 2 });
    expect((await me(phone.cookie)).statusCode).toBe(401);
    expect((await me(laptop.cookie)).statusCode).toBe(401);
    expect(await auditActions(person.id)).toContain('person.sessions_ended');
    // Not blocked: they sign in again with their own password.
    expect((await signIn(app, a, person)).response.statusCode).toBe(200);

    // The fresh check is needed: with the principal's 11 minutes old, nothing ends.
    const again = await signIn(app, a, person);
    await platformDb
      .updateTable('auth_sessions')
      .set({ last_strong_auth_at: new Date(Date.now() - 11 * 60_000) })
      .where('user_id', '=', principal.id)
      .execute();
    try {
      const late = await call('POST', `/api/people/${person.id}/sessions/end`, boss);
      expect(late.json<{ error: string }>().error).toBe('recent_check_required');
      expect((await me(again.cookie)).statusCode).toBe(200);
    } finally {
      await platformDb
        .updateTable('auth_sessions')
        .set({ last_strong_auth_at: new Date() })
        .where('user_id', '=', principal.id)
        .execute();
    }
    // A professor may not.
    const professor = await newPerson(a, 'professor');
    const session = await strongSession(app, a, professor);
    expect((await call('POST', `/api/people/${person.id}/sessions/end`, session)).statusCode).toBe(
      403,
    );
  });
});

describe('an operation that fails part-way (ASVS V2.3.3)', () => {
  it('leaves nothing behind: no person, no invite, no audit entry', async () => {
    const input = student();
    const started = new Date();
    const failing = vi.spyOn(app.queue, 'send').mockRejectedValueOnce(new Error('queue down'));
    try {
      const added = await call('POST', '/api/people', boss, input);
      expect(added.statusCode).toBe(500);
    } finally {
      failing.mockRestore();
    }
    const left = await platformDb
      .selectFrom('users')
      .select('id')
      .where('email', '=', input.email)
      .execute();
    expect(left).toEqual([]);
    const audited = await runWithTenant(a.id, () =>
      db
        .selectFrom('audit_log')
        .select('id')
        .where('action', '=', 'person.created')
        .where('at', '>', started)
        .execute(),
    );
    expect(audited).toEqual([]);
    // The same person can be added once the queue is back.
    expect((await call('POST', '/api/people', boss, input)).statusCode).toBe(200);
  });
});

describe("a new college's first principal, invited by email (tenant:create --invite-principal, 10 Dec 2026)", () => {
  it('is invited to choose their own password: no password is ever made, shown or kept', async () => {
    const college = await newCollege();
    const email = `Principal-${randomBytes(4).toString('hex')}@Example.com`;
    const id = await invitePrincipal(db, app.queue, college.id, { email, name: 'Meera Synthetic' });
    const [person, roles, password, invite, audit] = await runWithTenant(college.id, () =>
      Promise.all([
        db
          .selectFrom('users')
          .select(['email', 'name', 'status'])
          .where('id', '=', id)
          .executeTakeFirstOrThrow(),
        db
          .selectFrom('user_roles as ur')
          .innerJoin('roles as r', 'r.id', 'ur.role_id')
          .select('r.key')
          .where('ur.user_id', '=', id)
          .execute(),
        db
          .selectFrom('auth_accounts')
          .select('password')
          .where('user_id', '=', id)
          .where('password', 'is not', null)
          .execute(),
        db
          .selectFrom('email_messages')
          .select(['template', 'status', 'requested_by'])
          .where('user_id', '=', id)
          .execute(),
        db
          .selectFrom('audit_log')
          .select(['action', 'actor_kind'])
          .where('entity_id', '=', id)
          .orderBy('seq')
          .execute(),
      ]),
    );
    expect(person).toEqual({
      email: email.toLowerCase(),
      name: 'Meera Synthetic',
      status: 'invited',
    });
    expect(roles.map((r) => r.key)).toEqual(['principal']);
    expect(password).toEqual([]);
    expect(invite).toEqual([{ template: 'invite', status: 'queued', requested_by: id }]);
    // The worker finds the email in the right college.
    const emailId = await runWithTenant(college.id, () =>
      db
        .selectFrom('email_messages')
        .select('id')
        .where('user_id', '=', id)
        .executeTakeFirstOrThrow()
        .then((r) => r.id),
    );
    const jobs = await app.queue.findJobs<EmailJob>(QUEUES.email, { data: { emailId } });
    expect(jobs.map((j) => j.data)).toEqual([{ tenantId: college.id, emailId }]);
    // The operator acted, never a person of the college.
    expect(audit).toEqual([
      { action: 'person.created', actor_kind: 'platform' },
      { action: 'role.assigned', actor_kind: 'platform' },
      { action: 'invite.queued', actor_kind: 'platform' },
    ]);
  });

  it('sends the principal a new invite while they have not chosen a password: the way back (principal:invite)', async () => {
    const college = await newCollege();
    const email = `principal-${randomBytes(4).toString('hex')}@example.com`;
    const id = await invitePrincipal(db, app.queue, college.id, { email, name: 'Meera Synthetic' });
    expect(
      await invitePrincipal(db, app.queue, college.id, { email, name: 'Meera Synthetic' }),
    ).toBe(id);
    const [people, invites] = await runWithTenant(college.id, () =>
      Promise.all([
        db.selectFrom('users').select('id').execute(),
        db.selectFrom('email_messages').select('id').where('user_id', '=', id).execute(),
      ]),
    );
    expect(people).toEqual([{ id }]);
    expect(invites).toHaveLength(2);
  });

  it('refuses a principal who has already chosen a password, and an address that is someone else’s', async () => {
    const college = await newCollege();
    const active = await newPerson(college, 'principal');
    await expect(
      invitePrincipal(db, app.queue, college.id, { email: active.email, name: 'X' }),
    ).rejects.toThrow(/already chosen/);
    const pupil = await newPerson(college, 'student');
    await expect(
      invitePrincipal(db, app.queue, college.id, { email: pupil.email, name: 'X' }),
    ).rejects.toThrow(/not this college's principal/);
  });

  it('never adds a second principal: a mistyped address for a college that has one is refused (review, 10 Dec 2026)', async () => {
    const college = await newCollege();
    await newPerson(college, 'principal');
    const typo = `principa1-${randomBytes(4).toString('hex')}@example.com`;
    await expect(
      invitePrincipal(db, app.queue, college.id, { email: typo, name: 'X' }),
    ).rejects.toThrow(/already has a principal/);
    const found = await runWithTenant(college.id, () =>
      db.selectFrom('users').select('id').where('email', '=', typo).execute(),
    );
    expect(found).toEqual([]);
    // Asked for in words (--another), a second principal is added and invited (16 Dec 2026).
    const second = await invitePrincipal(
      db,
      app.queue,
      college.id,
      { email: typo, name: 'Second' },
      true,
    );
    const roles = await runWithTenant(college.id, () =>
      db
        .selectFrom('user_roles as ur')
        .innerJoin('roles as r', 'r.id', 'ur.role_id')
        .select('r.key')
        .where('ur.user_id', '=', second)
        .execute(),
    );
    expect(roles.map((r) => r.key)).toEqual(['principal']);
  });

  it('refuses an address that is not one, and changes nothing', async () => {
    const college = await newCollege();
    await expect(
      invitePrincipal(db, app.queue, college.id, { email: 'not an address', name: 'X' }),
    ).rejects.toThrow(/email/i);
    const people = await runWithTenant(college.id, () =>
      db.selectFrom('users').select('id').execute(),
    );
    expect(people).toEqual([]);
  });
});

describe('a large import and the audit chain (audit A91)', () => {
  it('adds every person before taking the college’s audit lock, and audits each of them', async () => {
    const rows = Array.from({ length: 3 }, () => student());
    const csv = [
      'Name,Email,URN,Date of birth,Programme,Batch',
      ...rows.map((r) => `${r.name},${r.email},${r.urn},${r.dateOfBirth},BHM,2026 A`),
    ].join('\n');
    // Each invite is queued while its person is added: is the chain lock held at that moment?
    const held: boolean[] = [];
    const send = app.queue.send.bind(app.queue);
    const tryLock = sql<{
      got: boolean;
    }>`select pg_try_advisory_xact_lock(hashtextextended(${`audit_log:${a.id}`}, 0)) as got`;
    const spy = vi.spyOn(app.queue, 'send').mockImplementation(async (...args) => {
      const tried = await platformDb.transaction().execute((trx) => tryLock.execute(trx));
      const free = tried.rows[0]?.got;
      held.push(!free);
      return send(...args);
    });
    try {
      const done = await call('POST', '/api/people/import', boss, { csv });
      expect(done.json()).toMatchObject({ created: 3 });
    } finally {
      spy.mockRestore();
    }
    expect(held).toEqual([false, false, false]);
    const people = await runWithTenant(a.id, () =>
      db
        .selectFrom('users')
        .select('id')
        .where(
          'email',
          'in',
          rows.map((r) => r.email),
        )
        .execute(),
    );
    for (const { id } of people)
      expect(await auditActions(id)).toEqual(['person.created', 'batch.joined', 'invite.queued']);
  });
});

describe('A lost second step (Kishan, 28 Dec 2026)', () => {
  it('is reset by the principal: the old one ends, they are signed out and told, and set up a new one', async () => {
    // A session of their own: a test above may have moved the clock on.
    const head = await strongSession(app, a, await newPerson(a, 'principal'));
    const chef = await newPerson(a, 'professor');
    const theirs = await strongSession(app, a, chef);
    const other = await newPerson(a, 'professor');
    const others = await strongSession(app, a, other);
    const url = `/api/people/${chef.id}/second-step/reset`;
    // A professor cannot, not even for a colleague.
    expect((await call('POST', url, others)).statusCode).toBe(403);
    expect((await call('GET', '/api/me', theirs)).statusCode).toBe(200);

    expect((await call('POST', url, head)).statusCode).toBe(200);
    expect((await call('GET', '/api/me', theirs)).statusCode).toBe(401);
    // The password is the same, and staff must set up a new second step before anything else.
    const { cookie } = await signIn(app, a, chef);
    expect((await call('GET', '/api/me', cookie)).json()).toMatchObject({
      mfaEnrolmentRequired: true,
      mfaStepUpRequired: false,
    });
    expect((await call('GET', '/api/functions', cookie)).statusCode).toBe(403);
    const left = await runWithTenant(a.id, async () => ({
      factors: await db
        .selectFrom('auth_two_factors')
        .select('user_id')
        .where('user_id', 'in', [chef.id, other.id])
        .execute(),
      emails: await db
        .selectFrom('email_messages')
        .select('template')
        .where('user_id', '=', chef.id)
        .execute(),
    }));
    // Only theirs: a colleague's stays.
    expect(left.factors).toEqual([{ user_id: other.id }]);
    expect(left.emails).toEqual([{ template: 'second_step_reset' }]);
    expect(await auditActions(chef.id)).toContain('person.second_step_reset');
  });

  it('is never reset for oneself this way, nor in another college', async () => {
    const me = await newPerson(a, 'principal');
    const head = await strongSession(app, a, me);
    expect((await call('POST', `/api/people/${me.id}/second-step/reset`, head)).json().error).toBe(
      'own',
    );
    const stranger = await newPerson(await newCollege(), 'professor');
    expect(
      (await call('POST', `/api/people/${stranger.id}/second-step/reset`, head)).statusCode,
    ).toBe(404);
  });
});
