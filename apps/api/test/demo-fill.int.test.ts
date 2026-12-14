// The demo college's fictional academy (Kishan, 9 Dec 2026): only a demo college, only once,
// invites only for the real addresses given, and every screen with something to show.
import { randomUUID } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createQueue, ensureQueues, runWithTenant, type Queue } from '@praxis/db';
import { createDiskStorage, thumbKey } from '@praxis/storage';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createCollege } from '../src/colleges.ts';
import { fillDemo } from '../src/demo-fill.ts';
import { DEMO_PHOTOS, fillDemoPhotos } from '../src/demo-photos.ts';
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

  // Review of 0B-t, round 1: the history as the app writes it.
  it('writes records, attendance and reviews as the app would', async () => {
    const id = await demoCollege();
    const now = new Date('2026-12-09T12:00:00Z');
    await runWithTenant(id, () =>
      fillDemo(db, queue, { studentEmail: 'real.student@mail.test', now }),
    );
    await runWithTenant(id, async () => {
      // A record's sign-off is its student's own; most come in within the upload window.
      const sent = await db
        .selectFrom('work_records as r')
        .innerJoin('users as u', 'u.id', 'r.student_id')
        .select(['r.signoff_name', 'u.name', 'r.is_late', 'r.cooking_time_min'])
        .where('r.submitted_at', 'is not', null)
        .execute();
      expect(sent.every((r) => r.signoff_name === r.name)).toBe(true);
      expect(sent.every((r) => r.cooking_time_min !== null)).toBe(true);
      const late = sent.filter((r) => r.is_late).length;
      expect(late).toBeGreaterThan(0);
      expect(late).toBeLessThan(sent.length / 4);
      // Every entry began as a scan; late and excused are corrections, with a reason.
      const entries = await db
        .selectFrom('attendance_entries as e')
        .select([
          'e.id',
          'e.status',
          'e.corrected_by',
          'e.correction_reason',
          (eb) =>
            eb
              .selectFrom('status_events as s')
              .select((x) => x.fn.countAll<string>().as('n'))
              .whereRef('s.entity_id', '=', 'e.id')
              .as('events'),
        ])
        .execute();
      for (const e of entries) {
        const corrected = e.status !== 'present';
        expect(Number(e.events)).toBe(corrected ? 2 : 1);
        expect(e.corrected_by !== null).toBe(corrected);
        expect(e.correction_reason !== null).toBe(corrected);
      }
      expect(entries.some((e) => e.status === 'late')).toBe(true);
      // Every sign-off is in the assessment's history.
      const unsigned = await db
        .selectFrom('assessments as a')
        .select('a.id')
        .where((eb) =>
          eb.not(
            eb.exists(
              eb
                .selectFrom('status_events as s')
                .select('s.id')
                .whereRef('s.entity_id', '=', 'a.id')
                .where('s.to_status', '=', 'signed_off'),
            ),
          ),
        )
        .execute();
      expect(unsigned).toEqual([]);
      // The operator's tool is named in the audit log, not the principal.
      const created = await db
        .selectFrom('audit_log')
        .select('actor_kind')
        .where('action', 'in', ['person.created', 'invite.queued'])
        .execute();
      expect(created.map((r) => r.actor_kind)).toEqual(['platform', 'platform']);
    });
  });

  it('dates its terms around the fill day, so a later fill still puts every session in its term', async () => {
    const id = await demoCollege();
    await runWithTenant(id, () => fillDemo(db, queue, { now: new Date('2027-03-15T06:00:00Z') }));
    const outside = await runWithTenant(id, () =>
      db
        .selectFrom('activity_sessions as s')
        .innerJoin('terms as t', 't.id', 's.term_id')
        .select('s.id')
        .where((eb) =>
          eb.or([
            eb('s.scheduled_on', '<', eb.ref('t.starts_on')),
            eb('s.scheduled_on', '>', eb.ref('t.ends_on')),
          ]),
        )
        .execute(),
    );
    expect(outside).toEqual([]);
  });

  it('refuses an address that is not one', async () => {
    const id = await demoCollege();
    await expect(
      runWithTenant(id, () => fillDemo(db, queue, { professorEmail: 'not an address' })),
    ).rejects.toThrow(/email/i);
  });
});

describe('demo photos (Kishan, 14 Dec 2026: free stock photos)', () => {
  it('refuses a college that is not a demo', async () => {
    const real = await newCollege();
    const storage = createDiskStorage(await mkdtemp(join(tmpdir(), 'praxis-files-')));
    await expect(runWithTenant(real.id, () => fillDemoPhotos(db, storage))).rejects.toThrow(
      /Only a demo college/,
    );
  });

  it('puts a credited photo on each record of a dish it shows, once', async () => {
    const id = await demoCollege();
    await runWithTenant(id, () => fillDemo(db, queue, { now: new Date('2026-12-09T12:00:00Z') }));
    const storage = createDiskStorage(await mkdtemp(join(tmpdir(), 'praxis-files-')));
    const added = await runWithTenant(id, () => fillDemoPhotos(db, storage));
    const photos = await runWithTenant(id, () =>
      db
        .selectFrom('media as m')
        .innerJoin('work_records as r', 'r.id', 'm.entity_id')
        .select([
          'm.object_key',
          'm.status',
          'm.credit_text',
          'm.owner_user_id',
          'r.student_id',
          'r.dish_name',
        ])
        .where('m.kind', '=', 'dish_photo')
        .execute(),
    );
    expect(added).toBeGreaterThan(0);
    expect(photos).toHaveLength(added);
    const dishes = new Set<string>(DEMO_PHOTOS.map((p) => p.dish));
    for (const p of photos) {
      expect(p.status).toBe('ready');
      expect(p.credit_text).toBe('Demo photo (CC0)');
      expect(p.owner_user_id).toBe(p.student_id);
      expect(dishes.has(p.dish_name)).toBe(true);
      expect((await storage.get(p.object_key))?.length).toBeGreaterThan(1000);
      expect(await storage.get(thumbKey(p.object_key) ?? '')).not.toBeNull();
    }
    // Again: nothing more.
    expect(await runWithTenant(id, () => fillDemoPhotos(db, storage))).toBe(0);
  });
});
