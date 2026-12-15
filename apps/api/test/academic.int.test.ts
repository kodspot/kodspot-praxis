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

describe('academic corrections', () => {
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
