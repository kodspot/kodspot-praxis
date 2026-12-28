// A demo college refreshed (Kishan, 14 Dec 2026): only a demo college; the reset removes the
// fictional people and the academic world and keeps the real accounts and the audit log; the fill
// tells one story through the three accounts Kishan uses.
import { randomUUID } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createQueue, ensureQueues, requireRlsRole, runWithTenant, type Queue } from '@praxis/db';
import { createDiskStorage, thumbKey } from '@praxis/storage';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createCollege } from '../src/colleges.ts';
import { fillAcademy, resetDemo } from '../src/demo-refresh.ts';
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
  const principal = await newPerson({ id, host }, 'principal');
  return { id, host, principal };
}
const storageDir = async () => createDiskStorage(await mkdtemp(join(tmpdir(), 'praxis-files-')));

describe('refreshing a demo college', () => {
  it('refuses a college that is not a demo', async () => {
    const real = await newCollege();
    await newPerson(real, 'principal');
    await expect(
      runWithTenant(real.id, () => resetDemo(db, undefined, { dryRun: true })),
    ).rejects.toThrow(/Only a demo college/);
    await expect(
      runWithTenant(real.id, () => fillAcademy(db, queue, undefined, {})),
    ).rejects.toThrow(/Only a demo college/);
  });

  it('refuses a connection that skips row-level security, before deleting anything (audit A79)', async () => {
    const { id } = await demoCollege();
    // The platform role bypasses row-level security, as an owner's or a superuser's would.
    await expect(
      runWithTenant(id, () => resetDemo(platformDb, undefined, { dryRun: true })),
    ).rejects.toThrow(/row-level security/);
    await expect(
      runWithTenant(id, () => fillAcademy(platformDb, queue, undefined, {})),
    ).rejects.toThrow(/row-level security/);
    await expect(requireRlsRole(platformDb)).rejects.toThrow(/row-level security/);
    await expect(requireRlsRole(db)).resolves.toBeUndefined();
  });

  it('fills one academy around the real accounts: two practicals held, one a draft, photos on what they show', async () => {
    const { id } = await demoCollege();
    const storage = await storageDir();
    const now = new Date('2026-12-14T06:00:00Z');
    const report = await runWithTenant(id, () =>
      fillAcademy(db, queue, storage, {
        professorEmail: 'real.professor@mail.test',
        studentEmail: 'real.student@mail.test',
        now,
      }),
    );
    // The stores in use (Phase 21): a delivery, the held practicals' usage counted by the app's
    // own code, a wastage, a second delivery and three items below their minimum.
    expect(report.stock).toMatchObject({ received: expect.any(Number), low: 3 });
    expect(report.stock.received).toBeGreaterThan(10);
    expect(report.stock.used).toBeGreaterThan(0);
    const kinds = await runWithTenant(id, () =>
      db
        .selectFrom('stock_entries')
        .select(['kind', (eb) => eb.fn.countAll<string>().as('n')])
        .groupBy('kind')
        .execute(),
    );
    expect(Object.fromEntries(kinds.map((k) => [k.kind, Number(k.n)]))).toMatchObject({
      received: report.stock.received,
      used: report.stock.used,
      wastage: 1,
    });
    // Every ingredient's stock and value stay at or above zero after the practicals.
    const levels = await runWithTenant(id, () =>
      db
        .selectFrom('stock_entries')
        .select([
          'ingredient_id',
          (eb) => eb.fn.sum<string>('quantity').as('q'),
          (eb) => eb.fn.sum<string>('value_paise').as('v'),
        ])
        .groupBy('ingredient_id')
        .execute(),
    );
    for (const l of levels) {
      expect(Number(l.q)).toBeGreaterThanOrEqual(0);
      expect(Number(l.v)).toBeGreaterThanOrEqual(0);
    }
    const settings = await runWithTenant(id, () =>
      db
        .selectFrom('tenant_settings')
        .select(['key', 'value'])
        .where('key', 'like', '%.%')
        .execute(),
    );
    const value = (key: string) => settings.find((x) => x.key === key)?.value;
    expect(value('stores.enabled')).toBe(true);
    expect(value('costing.default_rate')).toBe('store');
    expect(report).toMatchObject({ students: 26, dishes: 11, activities: 6, practicals: 3 });
    expect(report.records).toBeGreaterThan(40);
    expect(report.photos).toBeGreaterThan(10);
    const story = await runWithTenant(id, () =>
      db
        .selectFrom('work_records as r')
        .innerJoin('users as u', 'u.id', 'r.student_id')
        .select(['r.kind', 'r.dish_name', 'r.status'])
        .where('u.email', '=', 'real.student@mail.test')
        .orderBy('r.record_on')
        .execute(),
    );
    // The demo student's own history: a dish and an activity, both reviewed.
    expect(story).toEqual([
      { kind: 'food_production', dish_name: 'Dal tadka', status: 'reviewed' },
      { kind: 'activity', dish_name: 'Formal table setup', status: 'reviewed' },
    ]);
    const sessions = await runWithTenant(id, () =>
      db
        .selectFrom('activity_sessions')
        .select(['status', 'published_at', 'lab_id'])
        .orderBy('starts_at')
        .execute(),
    );
    expect(sessions.map((s) => s.status)).toEqual(['open', 'open', 'draft']);
    expect(sessions[2]?.published_at).toBeNull();
    expect(sessions.every((s) => s.lab_id !== null)).toBe(true);
    // Food lines costed from the college's rates; activity lines never.
    const lines = await runWithTenant(id, () =>
      db
        .selectFrom('record_ingredient_lines as l')
        .innerJoin('work_records as r', 'r.id', 'l.record_id')
        .select(['r.kind', 'l.amount_paise'])
        .execute(),
    );
    expect(lines.some((l) => l.kind === 'food_production' && (l.amount_paise ?? 0) > 0)).toBe(true);
    expect(lines.filter((l) => l.kind === 'activity').every((l) => l.amount_paise === null)).toBe(
      true,
    );
    const photo = await runWithTenant(id, () =>
      db
        .selectFrom('media')
        .select(['object_key', 'credit_text'])
        .where('kind', '=', 'dish_photo')
        .executeTakeFirstOrThrow(),
    );
    expect(photo.credit_text).toBe('Demo photo (CC0)');
    expect((await storage.get(photo.object_key))?.length).toBeGreaterThan(1000);
    // The dashboard has numbers to show.
    const view = await runWithTenant(id, () => dashboard(db, now));
    expect(view.people.students.active).toBeGreaterThan(20);
  });

  // Review of 0B-t and 16e: the history as the app writes it.
  it('writes records, attendance, reviews, photos and invites as the app would', async () => {
    const { id } = await demoCollege();
    const storage = await storageDir();
    const now = new Date('2026-12-14T06:00:00Z');
    await runWithTenant(id, () =>
      fillAcademy(db, queue, storage, {
        professorEmail: 'Real.Professor@mail.test',
        studentEmail: 'real.student@mail.test',
        now,
      }),
    );
    await runWithTenant(id, async () => {
      // A record's sign-off is its student's own.
      const sent = await db
        .selectFrom('work_records as r')
        .innerJoin('users as u', 'u.id', 'r.student_id')
        .select(['r.signoff_name', 'u.name'])
        .where('r.submitted_at', 'is not', null)
        .execute();
      expect(sent.length).toBeGreaterThan(0);
      expect(sent.every((r) => r.signoff_name === r.name)).toBe(true);
      // Every entry began as a scan inside its window; late is a correction, with a reason.
      const entries = await db
        .selectFrom('attendance_entries as e')
        .innerJoin('attendance_windows as w', 'w.id', 'e.window_id')
        .select([
          'e.id',
          'e.status',
          'e.corrected_by',
          'e.correction_reason',
          'e.marked_at',
          'w.closes_at',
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
        expect(e.marked_at.getTime()).toBeLessThanOrEqual(e.closes_at.getTime());
      }
      expect(entries.some((e) => e.status === 'late')).toBe(true);
      const corrections = await db
        .selectFrom('audit_log')
        .select('actor_kind')
        .where('action', '=', 'attendance.corrected')
        .execute();
      expect(corrections.length).toBe(entries.filter((e) => e.status === 'late').length);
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
      // Every held practical falls inside its term.
      const outside = await db
        .selectFrom('activity_sessions as s')
        .innerJoin('terms as t', 't.id', 's.term_id')
        .select('s.id')
        .where((eb) =>
          eb.or([
            eb('s.scheduled_on', '<', eb.ref('t.starts_on')),
            eb('s.scheduled_on', '>', eb.ref('t.ends_on')),
          ]),
        )
        .execute();
      expect(outside).toEqual([]);
      // A date of birth is kept only while the person is under 18.
      const births = await db
        .selectFrom('users')
        .select('date_of_birth')
        .where('date_of_birth', 'is not', null)
        .execute();
      const eighteenYearsAgo = new Date(now);
      eighteenYearsAgo.setUTCFullYear(now.getUTCFullYear() - 18);
      for (const b of births)
        expect(new Date(String(b.date_of_birth)).getTime()).toBeGreaterThan(
          eighteenYearsAgo.getTime(),
        );
      // Each photo is its student's, with its thumbnail stored.
      const photos = await db
        .selectFrom('media as m')
        .innerJoin('work_records as r', 'r.id', 'm.entity_id')
        .select(['m.object_key', 'm.owner_user_id', 'r.student_id'])
        .where('m.kind', '=', 'dish_photo')
        .execute();
      for (const p of photos) {
        expect(p.owner_user_id).toBe(p.student_id);
        expect(await storage.get(thumbKey(p.object_key) ?? '')).not.toBeNull();
      }
      // Only the two real addresses are invited, by the operator's tool, not the principal.
      const emails = await db
        .selectFrom('email_messages')
        .innerJoin('users', 'users.id', 'email_messages.user_id')
        .select(['users.email', 'email_messages.template'])
        .execute();
      expect(emails.toSorted((x, y) => x.email.localeCompare(y.email))).toEqual([
        { email: 'real.professor@mail.test', template: 'invite' },
        { email: 'real.student@mail.test', template: 'invite' },
      ]);
      const created = await db
        .selectFrom('audit_log')
        .select('actor_kind')
        .where('action', 'in', ['person.created', 'invite.queued'])
        .execute();
      expect(created.length).toBeGreaterThan(0);
      expect(created.every((r) => r.actor_kind === 'platform')).toBe(true);
    });
    // A second fill is refused while the academy is there.
    await expect(runWithTenant(id, () => fillAcademy(db, queue, storage, { now }))).rejects.toThrow(
      /reset it first/,
    );
  });

  it('refuses an address that is not one', async () => {
    const { id } = await demoCollege();
    const storage = await storageDir();
    await expect(
      runWithTenant(id, () =>
        fillAcademy(db, queue, storage, { professorEmail: 'not an address' }),
      ),
    ).rejects.toThrow(/email/i);
  });

  it('resets: a dry run changes nothing; then the fictional world goes, the real accounts and the audit log stay', async () => {
    const { id, principal } = await demoCollege();
    const storage = await storageDir();
    // Another college beside it, with its own example.com people and records: never touched.
    const other = await newCollege();
    const otherPerson = await newPerson(other, 'student');
    await runWithTenant(other.id, () =>
      db
        .updateTable('users')
        .set({ email: `someone@${other.id.slice(0, 8)}.example.com` })
        .where('id', '=', otherPerson.id)
        .execute(),
    );
    await runWithTenant(id, () =>
      fillAcademy(db, queue, storage, { studentEmail: 'kept.student@mail.test' }),
    );
    // The kept student's passkey and session: they must survive.
    const kept = await runWithTenant(id, async () => {
      const u = await db
        .selectFrom('users')
        .select('id')
        .where('email', '=', 'kept.student@mail.test')
        .executeTakeFirstOrThrow();
      await db
        .insertInto('auth_passkeys')
        .values({
          user_id: u.id,
          public_key: 'pk',
          credential_id: `cred-${randomUUID()}`,
          counter: 0,
          device_type: 'singleDevice',
          backed_up: false,
        })
        .execute();
      await db
        .insertInto('auth_sessions')
        .values({
          user_id: u.id,
          token: randomUUID(),
          expires_at: new Date(Date.now() + 86_400_000),
        })
        .execute();
      return u.id;
    });
    // The stores in use (Phase 21c, 21d): a delivery, a practical's usage and a conversion point at
    // the ingredients, sessions and dishes the reset removes (review, 21 Dec 2026).
    await runWithTenant(id, async () => {
      // The main store the fill made (one per college).
      const store = await db
        .selectFrom('stores')
        .select('id')
        .where('is_default', '=', true)
        .executeTakeFirstOrThrow();
      const line = await db
        .selectFrom('record_ingredient_lines as l')
        .innerJoin('work_records as r', 'r.id', 'l.record_id')
        .select(['l.ingredient_id', 'r.session_id', 'r.dish_id', 'r.team_no'])
        .where('l.ingredient_id', 'is not', null)
        // One without the fill's own minimum, so the minimum below is new (review).
        .where((eb) =>
          eb.not(
            eb.exists(
              eb
                .selectFrom('store_items as m')
                .select('m.id')
                .whereRef('m.ingredient_id', '=', 'l.ingredient_id'),
            ),
          ),
        )
        .orderBy('l.id')
        .executeTakeFirstOrThrow();
      const ingredient = line.ingredient_id ?? '';
      const bill = await db
        .insertInto('stock_bills')
        .values({ store_id: store.id, received_on: '2026-12-01', created_by: principal.id })
        .returning('id')
        .executeTakeFirstOrThrow();
      await db
        .insertInto('stock_entries')
        .values([
          {
            store_id: store.id,
            ingredient_id: ingredient,
            kind: 'received',
            quantity: '1000.000',
            value_paise: '5000',
            price_paise: '5000',
            bill_id: bill.id,
            created_by: principal.id,
          },
          {
            store_id: store.id,
            ingredient_id: ingredient,
            kind: 'used',
            quantity: '-100.000',
            value_paise: '-500',
            session_id: line.session_id,
            dish_id: line.dish_id,
            team_no: line.team_no,
          },
        ])
        .execute();
      await db
        .insertInto('store_items')
        .values({
          store_id: store.id,
          ingredient_id: ingredient,
          min_quantity: '500.000',
          set_by: principal.id,
        })
        .execute();
      await db
        .insertInto('ingredient_conversions')
        .values({
          ingredient_id: ingredient,
          from_dimension: 'count',
          factor: '50',
          set_by: principal.id,
        })
        .execute();
      // A function in one of its labs, with a catalogue dish on the menu, a fictional person on
      // its team, a note and an issued version: the reset clears them before the labs and dishes (audit A49).
      const lab = await db.selectFrom('labs').select('id').executeTakeFirstOrThrow();
      const fn = await db
        .insertInto('functions')
        .values({
          number_year: 2026,
          number_seq: 1,
          nature: 'Lunch',
          lab_id: lab.id,
          in_charge_id: principal.id,
          created_by: principal.id,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      await db
        .insertInto('function_items')
        .values({ function_id: fn.id, position: 0, name: 'A dish', dish_id: line.dish_id })
        .execute();
      const duty = await db
        .insertInto('function_duties')
        .values({ name: 'Service' })
        .returning('id')
        .executeTakeFirstOrThrow();
      const someone = await db
        .selectFrom('users')
        .select('id')
        .where('email', 'like', '%@example.com')
        .executeTakeFirstOrThrow();
      await db
        .insertInto('function_assignments')
        .values({
          function_id: fn.id,
          user_id: someone.id,
          duty_id: duty.id,
          added_by: principal.id,
        })
        .execute();
      await db
        .insertInto('function_updates')
        .values({ function_id: fn.id, kind: 'note', body: 'A demo note', author_id: principal.id })
        .execute();
      await db
        .insertInto('function_versions')
        .values({ function_id: fn.id, version_no: 1, snapshot: '{}', issued_by: principal.id })
        .execute();
    });
    const photoKey = await runWithTenant(id, () =>
      db
        .selectFrom('media')
        .select('object_key')
        .where('kind', '=', 'dish_photo')
        .executeTakeFirstOrThrow(),
    ).then((m) => m.object_key);
    const erased = () =>
      runWithTenant(id, () =>
        db.selectFrom('users').select('id').where('status', '=', 'erased').execute(),
      ).then((r) => r.length);
    const count = (table: 'users' | 'work_records' | 'audit_log') =>
      runWithTenant(id, () =>
        db
          .selectFrom(table)
          .select((eb) => eb.fn.countAll<string>().as('n'))
          .executeTakeFirstOrThrow(),
      ).then((r) => Number(r.n));
    const before = {
      users: await count('users'),
      records: await count('work_records'),
      audit: await count('audit_log'),
    };
    const stockBefore = await runWithTenant(id, () =>
      db
        .selectFrom('stock_entries')
        .select((eb) => eb.fn.countAll<string>().as('n'))
        .executeTakeFirstOrThrow(),
    ).then((r) => Number(r.n));
    expect(stockBefore).toBeGreaterThan(2);
    const dry = await runWithTenant(id, () => resetDemo(db, storage, { dryRun: true }));
    expect(dry.counts.work_records).toBe(before.records);
    expect(dry.files).toBeGreaterThan(0);
    expect(await count('work_records')).toBe(before.records);
    expect(await count('users')).toBe(before.users);
    expect(await count('audit_log')).toBe(before.audit);
    expect(await erased()).toBe(0);
    expect(await storage.get(photoKey)).not.toBeNull();
    // With files to remove and no storage to remove them from, nothing is done.
    await expect(
      runWithTenant(id, () => resetDemo(db, undefined, { dryRun: false })),
    ).rejects.toThrow(/No file storage/);
    expect(await count('work_records')).toBe(before.records);
    const done = await runWithTenant(id, () => resetDemo(db, storage, { dryRun: false }));
    expect(done.notRemoved).toEqual([]);
    expect(await count('work_records')).toBe(0);
    expect(await storage.get(photoKey)).toBeNull();
    // The register went with them, through its own function: every entry, the fill's and the two above.
    expect(done.counts.stock_entries).toBe(stockBefore);
    // The demo's functions and their duties went too, with their menus, teams and notes.
    expect(done.counts).toMatchObject({ functions: 1, function_duties: 1 });
    expect(
      await runWithTenant(id, () =>
        Promise.all([
          db.selectFrom('functions').select('id').execute(),
          db.selectFrom('function_updates').select('id').execute(),
          db.selectFrom('function_assignments').select('id').execute(),
          db.selectFrom('function_versions').select('id').execute(),
        ]),
      ),
    ).toEqual([[], [], [], []]);
    // Removed records no longer count on the dashboard.
    const view = await runWithTenant(id, () => dashboard(db, new Date()));
    expect(view.records.weeks.reduce((sum, w) => sum + w.submitted, 0)).toBe(0);
    // The fictional people are tombstones, as after an erasure; the real accounts are as they were.
    const left = await runWithTenant(id, () =>
      db.selectFrom('users').select('email').where('status', '!=', 'erased').execute(),
    );
    expect(left.map((u) => u.email).toSorted()).toEqual(
      [principal.email, 'kept.student@mail.test'].toSorted(),
    );
    const tombstones = await runWithTenant(id, () =>
      db.selectFrom('users').select(['name', 'email']).where('status', '=', 'erased').execute(),
    );
    expect(tombstones.length).toBeGreaterThan(25);
    expect(
      tombstones.every((u) => u.name === 'Erased person' && u.email.endsWith('@erased.invalid')),
    ).toBe(true);
    expect(await count('audit_log')).toBeGreaterThan(before.audit);
    const keptAuth = await runWithTenant(id, async () => ({
      passkeys: await db
        .selectFrom('auth_passkeys')
        .select('id')
        .where('user_id', '=', kept)
        .execute(),
      sessions: await db
        .selectFrom('auth_sessions')
        .select('id')
        .where('user_id', '=', kept)
        .execute(),
    }));
    expect(keptAuth.passkeys).toHaveLength(1);
    expect(keptAuth.sessions).toHaveLength(1);
    // Each tombstone's history says so.
    const tombEvents = await runWithTenant(id, () =>
      db
        .selectFrom('status_events')
        .select('id')
        .where('entity_type', '=', 'user')
        .where('to_status', '=', 'erased')
        .execute(),
    );
    expect(tombEvents.length).toBe(tombstones.length);
    // The other college is as it was.
    const otherNow = await runWithTenant(other.id, () =>
      db
        .selectFrom('users')
        .select(['status', 'email'])
        .where('id', '=', otherPerson.id)
        .executeTakeFirstOrThrow(),
    );
    expect(otherNow.status).not.toBe('erased');
    expect(otherNow.email.endsWith('.example.com')).toBe(true);
    // And filled again, around the same accounts.
    const again = await runWithTenant(id, () =>
      fillAcademy(db, queue, storage, { studentEmail: 'kept.student@mail.test' }),
    );
    expect(again.invited).toEqual([]);
  });
});
