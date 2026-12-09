// The demo college's fictional academy (Kishan, 9 Dec 2026): only a demo college, only once,
// invites only for the real addresses given, and every screen with something to show.
import { randomUUID } from 'node:crypto';
import { createQueue, ensureQueues, runWithTenant, type Queue } from '@praxis/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createCollege } from '../src/colleges.ts';
import { fillDemo } from '../src/demo-fill.ts';
import { dashboard } from '../src/modules/dashboard.ts';
import { closeDbs, db, newCollege, newPerson, platformDb } from './helpers.ts';

let queue: Queue;

beforeAll(async () => {
  queue = createQueue(db, 'sender');
  await queue.start();
  await ensureQueues(queue);
});
afterAll(async () => {
  await queue.stop({ graceful: true });
  await closeDbs();
});

async function demoCollege() {
  const slug = `d-${randomUUID().slice(0, 8)}-demo`;
  const host = `${slug}.test.localhost`;
  const id = await createCollege(platformDb, {
    name: `Synthetic ${slug}`,
    shortName: slug,
    slug,
    hosts: [host],
  });
  await newPerson({ id, host }, 'principal');
  return id;
}

describe('filling a demo college', () => {
  it('refuses a college that is not a demo', async () => {
    const real = await newCollege();
    await newPerson(real, 'principal');
    await expect(runWithTenant(real.id, () => fillDemo(db, queue, {}))).rejects.toThrow(
      /Only a demo college/,
    );
  });

  it('fills one academy, invites only the real addresses, and refuses a second fill', async () => {
    const id = await demoCollege();
    const now = new Date('2026-12-09T12:00:00Z');
    const report = await runWithTenant(id, () =>
      fillDemo(db, queue, {
        professorEmail: 'Real.Professor@mail.test',
        studentEmail: 'real.student@mail.test',
        now,
      }),
    );
    expect(report).toMatchObject({
      ingredients: 61,
      dishes: 14,
      professors: 8,
      students: 36,
      sessions: 14,
      invited: ['Real.Professor@mail.test', 'real.student@mail.test'],
    });
    expect(report.records).toBeGreaterThan(100);

    const emails = await runWithTenant(id, () =>
      db
        .selectFrom('email_messages')
        .innerJoin('users', 'users.id', 'email_messages.user_id')
        .select(['users.email', 'email_messages.template'])
        .execute(),
    );
    expect(emails.toSorted((x, y) => x.email.localeCompare(y.email))).toEqual([
      { email: 'real.professor@mail.test', template: 'invite' },
      { email: 'real.student@mail.test', template: 'invite' },
    ]);
    // Dates of birth only for those still under 18 on the day.
    const births = await runWithTenant(id, () =>
      db
        .selectFrom('users')
        .select('date_of_birth')
        .where('date_of_birth', 'is not', null)
        .execute(),
    );
    expect(births.length).toBeGreaterThan(0);
    expect(births.length).toBeLessThan(36);

    // The dashboard has a story to tell.
    const view = await runWithTenant(id, () => dashboard(db, now));
    expect(view.people.students.active).toBe(36);
    expect(view.records.weeks.reduce((sum, w) => sum + w.submitted, 0)).toBeGreaterThan(50);
    expect(view.records.waiting).toBeGreaterThan(0);
    expect(view.attendance.rate).toBeGreaterThan(0.8);
    expect(view.dishes.length).toBe(5);

    await expect(runWithTenant(id, () => fillDemo(db, queue, { now }))).rejects.toThrow(
      /programmes already/,
    );
  });
});
