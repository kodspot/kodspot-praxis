// Correcting and removing the academic structure (Kishan, 15 Dec 2026), through the API.
import { randomBytes } from 'node:crypto';
import { runWithTenant } from '@praxis/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  closeDbs,
  db,
  newCollege,
  newPerson,
  strongSession,
  type College,
  type TestApp,
  startApp,
} from './helpers.ts';

let app: TestApp;
let a: College;
let boss: string;
let professor: string;

const call = (method: 'GET' | 'POST' | 'PATCH', url: string, cookie: string, payload?: object) =>
  app.inject(a.host, { method, url, cookie, ...(payload ? { payload } : {}) });
const id = async (response: ReturnType<typeof call>) => (await response).json<{ id: string }>().id;
const actions = (entityId: string) =>
  runWithTenant(a.id, async () =>
    (
      await db
        .selectFrom('audit_log')
        .select(['action', 'before'])
        .where('entity_id', '=', entityId)
        .orderBy('seq')
        .execute()
    ).map((r) => r.action),
  );

beforeAll(async () => {
  app = await startApp();
  a = await newCollege();
  boss = await strongSession(app, a, await newPerson(a, 'principal'));
  professor = await strongSession(app, a, await newPerson(a, 'professor'));
});
afterAll(async () => {
  await app.close();
  await closeDbs();
});

async function structure() {
  const programmeId = await id(
    call('POST', '/api/academic/programmes', boss, {
      name: 'Diploma',
      code: `D${randomBytes(3).toString('hex')}`,
      durationSemesters: 4,
    }),
  );
  const batchId = await id(
    call('POST', '/api/academic/batches', boss, {
      programmeId,
      name: '2026',
      startYear: 2026,
      courseEndsOn: '2028-05-31',
    }),
  );
  return { programmeId, batchId };
}

describe('J1.15 academic corrections', () => {
  it('keeps every semester inside its programme', async () => {
    const { programmeId, batchId } = await structure();
    const subject = await call('POST', '/api/academic/subjects', boss, {
      programmeId,
      semesterNo: 5,
      code: 'X1',
      name: 'Too far',
    });
    expect(subject.statusCode).toBe(400);
    expect(subject.json<{ issues: { path: string }[] }>().issues[0]?.path).toBe('semesterNo');
    const term = await call('POST', '/api/academic/terms', boss, {
      batchId,
      semesterNo: 5,
      startsOn: '2026-06-01',
      endsOn: '2026-11-30',
    });
    expect(term.statusCode).toBe(400);
  });

  it('edits a programme, refusing fewer semesters than are in use, with the old values audited', async () => {
    const { programmeId } = await structure();
    await call('POST', '/api/academic/subjects', boss, {
      programmeId,
      semesterNo: 3,
      code: 'S3',
      name: 'Third',
    });
    const fewer = await call('PATCH', `/api/academic/programmes/${programmeId}`, boss, {
      durationSemesters: 2,
    });
    expect(fewer.statusCode).toBe(400);
    expect(fewer.json<{ issues: { message: string }[] }>().issues[0]?.message).toContain('3');
    const renamed = await call('PATCH', `/api/academic/programmes/${programmeId}`, boss, {
      name: 'Diploma in Food Production',
      durationSemesters: 3,
    });
    expect(renamed.statusCode).toBe(200);
    expect(await actions(programmeId)).toEqual(['programme.created', 'programme.updated']);
  });

  it('changes a semester’s dates, and removes it while no practical uses it', async () => {
    const { batchId } = await structure();
    const termId = await id(
      call('POST', '/api/academic/terms', boss, {
        batchId,
        semesterNo: 1,
        startsOn: '2026-06-01',
        endsOn: '2026-11-30',
      }),
    );
    const backwards = await call('PATCH', `/api/academic/terms/${termId}`, boss, {
      endsOn: '2026-05-01',
    });
    expect(backwards.statusCode).toBe(400);
    const moved = await call('PATCH', `/api/academic/terms/${termId}`, boss, {
      endsOn: '2026-12-15',
    });
    expect(moved.statusCode).toBe(200);
    expect((await call('POST', `/api/academic/terms/${termId}/remove`, boss)).statusCode).toBe(200);
    expect(await actions(termId)).toEqual(['term.created', 'term.updated', 'term.removed']);
  });

  it('archives a batch only once its students are elsewhere, and a programme only once its batches are gone', async () => {
    const { programmeId, batchId } = await structure();
    const added = await call('POST', '/api/people', boss, {
      name: 'Synthetic Student',
      email: `${randomBytes(6).toString('hex')}@example.com`,
      role: 'student',
      urn: `U${randomBytes(4).toString('hex')}`,
      dateOfBirth: '2000-01-01',
      batchId,
    });
    expect(added.statusCode).toBe(200);
    expect(
      (await call('POST', `/api/academic/programmes/${programmeId}/archive`, boss)).statusCode,
    ).toBe(409);
    expect((await call('POST', `/api/academic/batches/${batchId}/archive`, boss)).statusCode).toBe(
      409,
    );
    const other = await id(
      call('POST', '/api/academic/batches', boss, {
        programmeId,
        name: '2027',
        startYear: 2027,
        courseEndsOn: '2029-05-31',
      }),
    );
    const moved = await call('POST', `/api/people/${added.json<{ id: string }>().id}/batch`, boss, {
      batchId: other,
    });
    expect(moved.statusCode).toBe(200);
    expect((await call('POST', `/api/academic/batches/${batchId}/archive`, boss)).statusCode).toBe(
      200,
    );
    const listed = (await call('GET', '/api/academic', boss)).json<{
      programmes: { id: string; batches: { id: string }[] }[];
    }>();
    const batches = listed.programmes.find((p) => p.id === programmeId)?.batches.map((b) => b.id);
    expect(batches).toEqual([other]);
  });

  it('renames and archives a subject', async () => {
    const { programmeId } = await structure();
    const subjectId = await id(
      call('POST', '/api/academic/subjects', boss, {
        programmeId,
        semesterNo: 1,
        code: 'FP1',
        name: 'Food Prodn',
      }),
    );
    const renamed = await call('PATCH', `/api/academic/subjects/${subjectId}`, boss, {
      name: 'Food Production',
    });
    expect(renamed.statusCode).toBe(200);
    expect(
      (await call('POST', `/api/academic/subjects/${subjectId}/archive`, boss)).statusCode,
    ).toBe(200);
    expect(await actions(subjectId)).toEqual([
      'subject.created',
      'subject.updated',
      'subject.archived',
    ]);
  });

  it('refuses all of it to a professor', async () => {
    const { programmeId, batchId } = await structure();
    for (const [method, url] of [
      ['PATCH', `/api/academic/programmes/${programmeId}`],
      ['POST', `/api/academic/programmes/${programmeId}/archive`],
      ['PATCH', `/api/academic/batches/${batchId}`],
      ['POST', `/api/academic/batches/${batchId}/archive`],
    ] as const)
      expect((await call(method, url, professor, { name: 'Mine' })).statusCode).toBe(403);
  });
});

const sessionTerm = (sessionId: string) =>
  runWithTenant(
    a.id,
    async () =>
      (
        await db
          .selectFrom('activity_sessions')
          .select('term_id')
          .where('id', '=', sessionId)
          .executeTakeFirstOrThrow()
      ).term_id,
  );
const auditOf = (entityId: string, action: string) =>
  runWithTenant(a.id, () =>
    db
      .selectFrom('audit_log')
      .select(['before', 'after'])
      .where('entity_id', '=', entityId)
      .where('action', '=', action)
      .executeTakeFirstOrThrow(),
  );
const daysAgo = (days: number) =>
  new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
const addStudent = (batchId: string) =>
  call('POST', '/api/people', boss, {
    name: 'Synthetic Student',
    email: `${randomBytes(6).toString('hex')}@example.com`,
    role: 'student',
    urn: `U${randomBytes(4).toString('hex')}`,
    dateOfBirth: '2000-01-01',
    batchId,
  });

describe('J1.15 corrections that touch other data', () => {
  it('refuses a course end before the batch starts or outside 2000 to 2100', async () => {
    const { batchId } = await structure();
    const early = await call('PATCH', `/api/academic/batches/${batchId}`, boss, {
      courseEndsOn: '2025-05-31',
    });
    expect(early.statusCode).toBe(400);
    const ancient = await call('PATCH', `/api/academic/batches/${batchId}`, boss, {
      courseEndsOn: '0000-01-01',
    });
    expect(ancient.statusCode).toBe(400);
  });

  it('asks to confirm a course end that would bring students near the erasure of their records', async () => {
    const { batchId } = await structure();
    expect((await addStudent(batchId)).statusCode).toBe(200);
    const change = { startYear: 2020, courseEndsOn: daysAgo(400) };
    const asked = await call('PATCH', `/api/academic/batches/${batchId}`, boss, change);
    expect(asked.statusCode).toBe(409);
    expect(asked.json<{ error: string; message: string }>()).toMatchObject({
      error: 'confirm_retention',
      message: expect.stringContaining('1 student'),
    });
    const confirmed = await call('PATCH', `/api/academic/batches/${batchId}`, boss, {
      ...change,
      confirmRetention: true,
    });
    expect(confirmed.statusCode).toBe(200);
    expect(await auditOf(batchId, 'batch.updated')).toMatchObject({
      before: { courseEndsOn: '2028-05-31', startYear: 2026 },
      after: change,
    });
  });

  it('asks to confirm a new batch whose course end starts the erasure, and adds no student to such a batch (audit A1)', async () => {
    const { programmeId } = await structure();
    const ended = {
      programmeId,
      name: `Old ${randomBytes(3).toString('hex')}`,
      startYear: 2020,
      courseEndsOn: daysAgo(400),
    };
    const asked = await call('POST', '/api/academic/batches', boss, ended);
    expect(asked.statusCode).toBe(409);
    expect(asked.json<{ error: string }>().error).toBe('confirm_retention');
    const made = await call('POST', '/api/academic/batches', boss, {
      ...ended,
      confirmRetention: true,
    });
    expect(made.statusCode).toBe(200);
    const oldBatch = made.json<{ id: string }>().id;
    // A student is never added to it, by hand, by a move or by an import.
    const added = await addStudent(oldBatch);
    expect(added.statusCode).toBe(409);
    expect(added.json<{ error: string; message: string }>()).toMatchObject({
      error: 'batch_ending',
      message: expect.stringContaining('Check its course end'),
    });
    const { batchId } = await structure();
    const student = (await addStudent(batchId)).json<{ id: string }>().id;
    const moved = await call('POST', `/api/people/${student}/batch`, boss, { batchId: oldBatch });
    expect(moved.statusCode).toBe(409);
    const code = await runWithTenant(
      a.id,
      async () =>
        (
          await db
            .selectFrom('programmes')
            .select('code')
            .where('id', '=', programmeId)
            .executeTakeFirstOrThrow()
        ).code,
    );
    const csv = [
      'name,email,urn,date_of_birth,programme,batch',
      `Synthetic Late,${randomBytes(5).toString('hex')}@example.com,U${randomBytes(4).toString('hex')},2000-01-01,${code},${ended.name}`,
    ].join('\n');
    const check = await call('POST', '/api/people/import/check', boss, { csv });
    expect(check.json<{ rows: { status: string; problems: string[] }[] }>().rows[0]).toMatchObject({
      status: 'error',
      problems: [expect.stringContaining('Check its course end')],
    });
    // A batch whose course end is far off takes students as before.
    expect((await addStudent(batchId)).statusCode).toBe(200);
    // A student moved out of a batch by mistake can be put back, whatever its course end (review).
    await runWithTenant(a.id, () =>
      db
        .insertInto('batch_members')
        .values({
          batch_id: oldBatch,
          user_id: student,
          member_kind: 'student',
          joined_on: daysAgo(30),
          left_on: daysAgo(1),
        })
        .execute(),
    );
    expect(
      (await call('POST', `/api/people/${student}/batch`, boss, { batchId: oldBatch })).statusCode,
    ).toBe(200);
  });

  it('files practicals under a semester by its dates, and keeps the dates while a practical belongs to them', async () => {
    const { batchId } = await structure();
    const planned = await call('POST', '/api/sessions', boss, {
      kind: 'kitchen_lab',
      batchId,
      scheduledOn: '2026-07-01',
      startTime: '09:30',
      publish: 'draft',
    });
    expect(planned.statusCode).toBe(200);
    const sessionId = planned.json<{ id: string }>().id;
    expect(await sessionTerm(sessionId)).toBeNull();
    const termId = await id(
      call('POST', '/api/academic/terms', boss, {
        batchId,
        semesterNo: 1,
        startsOn: '2026-06-01',
        endsOn: '2026-11-30',
      }),
    );
    expect(await sessionTerm(sessionId)).toBe(termId);
    expect((await call('POST', `/api/academic/terms/${termId}/remove`, boss)).statusCode).toBe(409);
    await call('PATCH', `/api/academic/terms/${termId}`, boss, { startsOn: '2026-08-01' });
    expect(await sessionTerm(sessionId)).toBeNull();
    await call('PATCH', `/api/academic/terms/${termId}`, boss, { startsOn: '2026-06-01' });
    expect(await sessionTerm(sessionId)).toBe(termId);
  });

  it('J1.15 moves a practical to the neighbouring semester whose dates now hold its day', async () => {
    const { batchId } = await structure();
    const term = (semesterNo: number, startsOn: string, endsOn: string) =>
      id(call('POST', '/api/academic/terms', boss, { batchId, semesterNo, startsOn, endsOn }));
    const first = await term(1, '2026-06-01', '2026-12-31');
    const second = await term(2, '2027-01-01', '2027-05-31');
    const planned = await call('POST', '/api/sessions', boss, {
      kind: 'kitchen_lab',
      batchId,
      scheduledOn: '2026-12-10',
      startTime: '09:30',
      publish: 'draft',
    });
    const sessionId = planned.json<{ id: string }>().id;
    expect(await sessionTerm(sessionId)).toBe(first);
    // Dates that share a day with the first semester are refused (audit A29): the first is
    // shortened, then the second starts earlier.
    const overlap = await call('PATCH', `/api/academic/terms/${second}`, boss, {
      startsOn: '2026-12-01',
    });
    expect(overlap.statusCode).toBe(400);
    expect(await sessionTerm(sessionId)).toBe(first);
    await call('PATCH', `/api/academic/terms/${first}`, boss, { endsOn: '2026-11-30' });
    expect(await sessionTerm(sessionId)).toBeNull();
    await call('PATCH', `/api/academic/terms/${second}`, boss, { startsOn: '2026-12-01' });
    expect(await sessionTerm(sessionId)).toBe(second);
  });

  it('audit A29: refuses a semester sharing a day with another of the batch', async () => {
    const { batchId } = await structure();
    const term = (semesterNo: number, startsOn: string, endsOn: string) =>
      call('POST', '/api/academic/terms', boss, { batchId, semesterNo, startsOn, endsOn });
    const first = await term(1, '2026-06-01', '2026-11-30');
    expect(first.statusCode).toBe(200);
    // "Ends 30 Nov, starts 30 Nov": the 30th would belong to both.
    const shared = await term(2, '2026-11-30', '2027-04-30');
    expect(shared.statusCode).toBe(400);
    expect(shared.json<{ issues: { path: string }[] }>().issues[0]?.path).toBe('startsOn');
    expect((await term(2, '2026-12-01', '2027-04-30')).statusCode).toBe(200);
    const stretched = await call(
      'PATCH',
      `/api/academic/terms/${first.json<{ id: string }>().id}`,
      boss,
      { endsOn: '2026-12-01' },
    );
    expect(stretched.statusCode).toBe(400);
  });

  it('audit A64: refuses a syllabus made from a copy someone else changed since', async () => {
    const { programmeId } = await structure();
    const subjectId = await id(
      call('POST', '/api/academic/subjects', boss, {
        programmeId,
        semesterNo: 1,
        code: `S${randomBytes(2).toString('hex')}`,
        name: 'Syllabus',
      }),
    );
    const dish = async () =>
      id(
        call('POST', '/api/catalogue/dishes', boss, {
          code: `D-${randomBytes(3).toString('hex')}`,
          name: `Dish ${randomBytes(3).toString('hex')}`,
          basePax: 4,
          lines: [],
        }),
      );
    const [soup, bread] = [await dish(), await dish()];
    const put = (dishIds: string[], was: string[]) =>
      app.inject(a.host, {
        method: 'PUT',
        url: `/api/academic/subjects/${subjectId}/syllabus`,
        cookie: boss,
        payload: { dishIds, was },
      });
    expect((await put([soup], [])).statusCode).toBe(200);
    const stale = await put([bread], []);
    expect(stale.statusCode).toBe(409);
    expect(stale.json<{ error: string }>().error).toBe('stale');
    expect((await put([soup, bread], [soup])).statusCode).toBe(200);
  });

  it('archives a programme with its subjects, recorded, and then adds no batch under it', async () => {
    const { programmeId, batchId } = await structure();
    const subjectId = await id(
      call('POST', '/api/academic/subjects', boss, {
        programmeId,
        semesterNo: 1,
        code: 'A1',
        name: 'First',
      }),
    );
    expect((await call('POST', `/api/academic/batches/${batchId}/archive`, boss)).statusCode).toBe(
      200,
    );
    expect(
      (await call('POST', `/api/academic/programmes/${programmeId}/archive`, boss)).statusCode,
    ).toBe(200);
    expect(await auditOf(programmeId, 'programme.archived')).toMatchObject({
      after: { subjectIds: [subjectId] },
    });
    const late = await call('POST', '/api/academic/batches', boss, {
      programmeId,
      name: '2030',
      startYear: 2030,
      courseEndsOn: '2032-05-31',
    });
    expect(late.statusCode).toBe(404);
  });

  it('closes the teachers’ memberships when a batch is archived', async () => {
    const { batchId } = await structure();
    const teacher = await newPerson(a, 'professor');
    expect(
      (await call('POST', `/api/academic/batches/${batchId}/faculty`, boss, { userId: teacher.id }))
        .statusCode,
    ).toBe(200);
    expect((await call('POST', `/api/academic/batches/${batchId}/archive`, boss)).statusCode).toBe(
      200,
    );
    const open = await runWithTenant(a.id, () =>
      db
        .selectFrom('batch_members')
        .select('id')
        .where('batch_id', '=', batchId)
        .where('left_on', 'is', null)
        .execute(),
    );
    expect(open).toEqual([]);
  });

  it('audits a programme’s old values', async () => {
    const { programmeId } = await structure();
    await call('PATCH', `/api/academic/programmes/${programmeId}`, boss, { name: 'Renamed' });
    expect(await auditOf(programmeId, 'programme.updated')).toMatchObject({
      before: { name: 'Diploma', durationSemesters: 4 },
      after: { name: 'Renamed' },
    });
  });

  it('refuses a professor the semester and subject changes too', async () => {
    const { programmeId, batchId } = await structure();
    const termId = await id(
      call('POST', '/api/academic/terms', boss, {
        batchId,
        semesterNo: 1,
        startsOn: '2026-06-01',
        endsOn: '2026-11-30',
      }),
    );
    const subjectId = await id(
      call('POST', '/api/academic/subjects', boss, {
        programmeId,
        semesterNo: 1,
        code: 'P1',
        name: 'First',
      }),
    );
    for (const [method, url] of [
      ['PATCH', `/api/academic/terms/${termId}`],
      ['POST', `/api/academic/terms/${termId}/remove`],
      ['PATCH', `/api/academic/subjects/${subjectId}`],
      ['POST', `/api/academic/subjects/${subjectId}/archive`],
    ] as const)
      expect((await call(method, url, professor, { name: 'Mine' })).statusCode).toBe(403);
  });
});
