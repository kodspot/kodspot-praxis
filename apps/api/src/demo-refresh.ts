// Refreshing a demo college (Kishan, 14 Dec 2026): its fictional people and everything academic
// are removed, and a fresh academy is made that tells one story through the three accounts Kishan
// uses (principal, Demo Professor, Demo Student): a food practical and a service practical held,
// a combined one waiting as a draft. Only a college whose slug ends in "demo". People are kept unless
// they are fictional (an address on example.com): those become tombstones, as after an erasure,
// because the append-only status history points at them. The audit log is never touched.
import { createHash, randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createPerson } from '@praxis/auth';
import { recordStatus, requireRlsRole, sql, writeAudit, type Db, type Queue } from '@praxis/db';
import { fromMilli, lineCost, milli, toBase, uuidv7, type RequestUser } from '@praxis/shared';
import { keyFor, mediaFileKeys, thumbKey, type Storage } from '@praxis/storage';
import { createIngredient, saveDish } from './catalogue.ts';
import { assignRole } from './colleges.ts';
import {
  ACTIVITIES,
  DISHES,
  FEEDBACK,
  INGREDIENTS,
  LABS,
  MATERIALS,
  PRACTICALS,
  PROFESSORS,
  PROGRAMME,
  STUDENTS,
} from './demo-academy.ts';
import { todayIn } from './modules/sessions.ts';
import { defaultStore } from './modules/stores.ts';
import { setSettings } from './settings.ts';
import { syncTeamUsage } from './stock-usage.ts';
import { isMinor, NewPersonInput, onboard } from './people.ts';
import { preparePhoto } from './photo-prepare.ts';

const DAY = 24 * 60 * 60_000;
const PLATFORM = { actorKind: 'platform' } as const;
const FICTIONAL = '%.example.com';
const PHOTO_DIR = join(import.meta.dirname, '..', 'demo-photos');
/** Item code → the photos that truly show it (CREDITS.md). */
const PHOTOS: Record<string, readonly string[]> = {
  'IND-02': ['veg-cutlet.jpg'],
  'IND-05': ['chapati.jpg'],
  'IND-06': ['peas-pulao.jpg'],
  'IND-07': ['dal.jpg'],
  'IND-11': ['gajar-halwa.jpg'],
  'SVC-01': ['cutlery.jpg', 'table-set.jpg'],
  'SVC-02': ['napkins.jpg'],
  'SVC-03': ['chairs.jpg'],
  'SVC-04': ['banquet.jpg'],
};
const CREDIT = 'Demo photo (CC0)';

const addDays = (day: string, days: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);

/** The same academy every time: a fixed seed, not Math.random. */
function seeded(seed: number) {
  let state = seed;
  return () => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return state / 2_147_483_648;
  };
}

async function demoTenant(db: Db) {
  const tenant = await db
    .selectFrom('tenants')
    .select(['id', 'slug', 'timezone'])
    .where('id', '=', sql<string>`current_tenant_id()`)
    .executeTakeFirstOrThrow();
  if (!tenant.slug.endsWith('demo'))
    throw new Error(`Only a demo college is refreshed; "${tenant.slug}" is not one.`);
  return tenant;
}

/**
 * Removes the demo college's fictional people and its academic world, in the order their links
 * need. With dryRun, counts what would go and changes nothing. Files are deleted only after the
 * database change is committed.
 */
export async function resetDemo(
  db: Db,
  storage: Storage | undefined,
  options: { dryRun: boolean },
): Promise<{ counts: Record<string, number>; files: number; notRemoved: string[] }> {
  // Its deletes have no college filter of their own: row-level security is what keeps them in
  // the demo college (audit A79).
  await requireRlsRole(db);
  const counts: Record<string, number> = {};
  let keys: string[] = [];
  class DryRun extends Error {}
  try {
    await db.transaction().execute(async (trx) => {
      await demoTenant(trx);
      const fictional = trx.selectFrom('users').select('id').where('email', 'like', FICTIONAL);
      // Every file of a record, a selfie, an export or a share: deleted with its row.
      const media = await trx
        .selectFrom('media')
        .select(['object_key', 'kind'])
        .where('kind', 'in', ['dish_photo', 'selfie', 'pdf_export', 'share_image'])
        .execute();
      keys = media.flatMap((m) => mediaFileKeys(m.object_key));
      // Rows without their files' removal would leave the files with nothing that lists them.
      if (!options.dryRun && keys.length > 0 && !storage)
        throw new Error('No file storage here: run it in the api container (RUNBOOK).');
      const drop = async (table: string, run: () => Promise<{ numDeletedRows: bigint }[]>) => {
        const result = await run();
        counts[table] = (counts[table] ?? 0) + Number(result[0]?.numDeletedRows ?? 0);
      };
      // The stores' register points at sessions, dishes and ingredients; append-only, so a function
      // of its own clears it, in a demo college only, before any of them goes (Phase 21c, 21d).
      const cleared = await sql<{ n: number }>`select clear_demo_stock() as n`.execute(trx);
      counts.stock_entries = cleared.rows[0]?.n ?? 0;
      // The demo's functions point at its labs, dishes and people: they go first, taking their
      // menus, teams, updates and issued versions with them, and then the duties (audit A49). No
      // role may delete a function: a function of its own does, in a demo college only (A80).
      const functions = await sql<{ n: number }>`select clear_demo_functions() as n`.execute(trx);
      counts.functions = functions.rows[0]?.n ?? 0;
      await drop('function_duties', () => trx.deleteFrom('function_duties').execute());
      await drop('kept_team_usage', () => trx.deleteFrom('kept_team_usage').execute());
      await drop('showcase_picks', () => trx.deleteFrom('showcase_picks').execute());
      await drop('share_events', () => trx.deleteFrom('share_events').execute());
      await drop('pdf_export_items', () => trx.deleteFrom('pdf_export_items').execute());
      await drop('pdf_exports', () => trx.deleteFrom('pdf_exports').execute());
      await drop('assessment_components', () => trx.deleteFrom('assessment_components').execute());
      await drop('assessments', () => trx.deleteFrom('assessments').execute());
      await drop('record_revisions', () => trx.deleteFrom('record_revisions').execute());
      await drop('record_ingredient_lines', () =>
        trx.deleteFrom('record_ingredient_lines').execute(),
      );
      await drop('ingredient_requests', () => trx.deleteFrom('ingredient_requests').execute());
      await drop('media', () =>
        trx
          .deleteFrom('media')
          .where('kind', 'in', ['dish_photo', 'selfie', 'pdf_export', 'share_image'])
          .execute(),
      );
      await drop('work_records', () => trx.deleteFrom('work_records').execute());
      await drop('attendance_entries', () => trx.deleteFrom('attendance_entries').execute());
      await drop('attendance_windows', () => trx.deleteFrom('attendance_windows').execute());
      await drop('lab_screens', () => trx.deleteFrom('lab_screens').execute());
      await drop('session_items', () => trx.deleteFrom('session_items').execute());
      await drop('activity_sessions', () => trx.deleteFrom('activity_sessions').execute());
      await drop('syllabus_items', () => trx.deleteFrom('syllabus_items').execute());
      await drop('notifications', () => trx.deleteFrom('notifications').execute());
      await drop('announcements', () => trx.deleteFrom('announcements').execute());
      await drop('batch_members', () => trx.deleteFrom('batch_members').execute());
      await drop('terms', () => trx.deleteFrom('terms').execute());
      await drop('subjects', () => trx.deleteFrom('subjects').execute());
      await drop('batches', () => trx.deleteFrom('batches').execute());
      await drop('programmes', () => trx.deleteFrom('programmes').execute());
      await drop('labs', () => trx.deleteFrom('labs').execute());
      await drop('dish_revisions', () => trx.deleteFrom('dish_revisions').execute());
      await drop('dish_ingredients', () => trx.deleteFrom('dish_ingredients').execute());
      await drop('dishes', () => trx.deleteFrom('dishes').execute());
      await drop('store_items', () => trx.deleteFrom('store_items').execute());
      await drop('ingredient_conversions', () =>
        trx.deleteFrom('ingredient_conversions').execute(),
      );
      await drop('ingredient_rates', () => trx.deleteFrom('ingredient_rates').execute());
      await drop('ingredients', () => trx.deleteFrom('ingredients').execute());
      await drop('import_runs', () => trx.deleteFrom('import_runs').execute());
      // The status history is append-only for every role: it stays, pointing at ids that are gone
      // or at the tombstones below, as after a person's erasure.
      // The fictional people, and what is theirs only, as erasure removes it (erasure.ts).
      const people = await trx
        .selectFrom('users')
        .select(['id', 'email', 'status'])
        .where('email', 'like', FICTIONAL)
        .execute();
      for (const person of people) {
        // The ledger's one narrow eraser takes only a person being deleted.
        await trx
          .updateTable('users')
          .set({ status: 'deletion_pending' })
          .where('id', '=', person.id)
          .execute();
        await sql`select erase_consent_entries(${person.id})`.execute(trx);
        await trx
          .deleteFrom('auth_verifications')
          .where((eb) => eb.or([eb('identifier', '=', person.email), eb('value', '=', person.id)]))
          .execute();
        await trx
          .deleteFrom('auth_sign_in_attempts')
          .where(
            'email_hash',
            '=',
            sql<Buffer>`sha256(convert_to(lower(btrim(${person.email})), 'UTF8'))`,
          )
          .execute();
        await recordStatus(trx, {
          entityType: 'user',
          entityId: person.id,
          from: person.status,
          to: 'erased',
        });
      }
      for (const table of [
        'device_change_requests',
        'user_devices',
        'push_subscriptions',
        'rights_requests',
        'invites',
        'email_messages',
        'user_profiles',
        'user_permission_grants',
        'user_roles',
        'auth_sessions',
        'auth_accounts',
        'auth_passkeys',
        'auth_two_factors',
        'auth_code_uses',
      ] as const)
        await drop(table, () => trx.deleteFrom(table).where('user_id', 'in', fictional).execute());
      // The fictional people become tombstones, as an erasure leaves them: no name, no address.
      const gone = await trx
        .updateTable('users')
        .set((eb) => ({
          name: 'Erased person',
          email: sql<string>`'erased-' || ${eb.ref('id')}::text || '@erased.invalid'`,
          urn: null,
          date_of_birth: null,
          image: null,
          two_factor_enabled: false,
          status: 'erased',
          deletion_scheduled_for: null,
          retention_stage: 0,
          retention_warned_at: null,
        }))
        .where('email', 'like', FICTIONAL)
        .executeTakeFirst();
      counts.users = Number(gone.numUpdatedRows);
      if (options.dryRun) throw new DryRun();
      await writeAudit(trx, {
        ...PLATFORM,
        action: 'demo.reset',
        entityType: 'tenant',
        after: { users: counts.users ?? 0, records: counts.work_records ?? 0, files: keys.length },
      });
    });
  } catch (error) {
    if (!(error instanceof DryRun)) throw error;
    return { counts, files: keys.length, notRemoved: [] };
  }
  // The rows are gone: a file that fails is reported (its key names no one) and removed by hand.
  const notRemoved: string[] = [];
  for (const key of keys) {
    try {
      await storage?.remove(key);
    } catch {
      notRemoved.push(key);
    }
  }
  return { counts, files: keys.length, notRemoved };
}

export interface AcademyReport {
  students: number;
  dishes: number;
  activities: number;
  practicals: number;
  records: number;
  photos: number;
  invited: string[];
  /** The main store in use (Phase 21): deliveries, practicals' usage, items below their minimum. */
  stock: { received: number; used: number; low: number };
}

/**
 * Makes the academy in an emptied demo college. The two real addresses given are the accounts
 * Kishan already uses: kept as they are (sign-in, passkeys) and put in the batch; new ones are
 * invited, as the principal would.
 */
export async function fillAcademy(
  db: Db,
  queue: Queue,
  storage: Storage | undefined,
  options: { professorEmail?: string; studentEmail?: string; now?: Date },
): Promise<AcademyReport> {
  await requireRlsRole(db);
  const now = options.now ?? new Date();
  const random = seeded(20_261_214);
  const pick = <T>(list: readonly T[]): T => {
    const item = list[Math.floor(random() * list.length)] ?? list[0];
    if (item === undefined) throw new Error('empty list');
    return item;
  };
  // Photos compressed once, as any upload is.
  const prepared = new Map<
    string,
    { photo: Buffer; thumb: Buffer; w: number; h: number; tw: number; th: number }
  >();
  if (storage)
    for (const file of new Set(Object.values(PHOTOS).flat())) {
      const clean = await preparePhoto(await readFile(join(PHOTO_DIR, file)));
      if (!clean.ok) throw new Error(`${file}: ${clean.reason}`);
      prepared.set(file, {
        photo: clean.photo.bytes,
        thumb: clean.thumb.bytes,
        w: clean.photo.width,
        h: clean.photo.height,
        tw: clean.thumb.width,
        th: clean.thumb.height,
      });
    }
  const files: { key: string; bytes: Buffer }[] = [];

  const report = await db.transaction().execute(async (trx) => {
    const tenant = await demoTenant(trx);
    if (await trx.selectFrom('programmes').select('id').executeTakeFirst())
      throw new Error('This college has programmes: reset it first.');
    const today = todayIn(tenant.timezone, now);
    const principal = await trx
      .selectFrom('users')
      .innerJoin('user_roles', 'user_roles.user_id', 'users.id')
      .innerJoin('roles', 'roles.id', 'user_roles.role_id')
      .select(['users.id', 'users.name', 'users.email'])
      .where('roles.key', '=', 'principal')
      .where('users.status', '=', 'active')
      .orderBy('users.created_at')
      .executeTakeFirst();
    if (!principal) throw new Error('The college needs its principal first.');
    const actor: RequestUser = {
      id: principal.id,
      tenantId: tenant.id,
      name: principal.name,
      email: principal.email,
      roles: ['principal'],
      permissions: new Set(),
      mustChangePassword: false,
      mfaStepUpRequired: false,
      mfaEnrolmentRequired: false,
      strongAuthAt: null,
      passkeyAuthAt: null,
      sessionId: 'demo-fill',
    };

    // The catalogue: ingredients with the college's rates, materials, dishes, activities.
    const units = new Map(
      (
        await trx
          .selectFrom('units')
          .select(['id', 'code', 'dimension', 'to_base_factor'])
          .execute()
      ).map((u) => [u.code, u]),
    );
    const unitId = (code: string) => {
      const u = units.get(code);
      if (!u) throw new Error(`No unit ${code}`);
      return u.id;
    };
    const costUnits = new Map(
      [...units.values()].map((u) => [
        u.id,
        { dimension: u.dimension, toBaseFactor: Number(u.to_base_factor) },
      ]),
    );
    const items = new Map<
      string,
      { id: string; rate: { pricePaise: number; quantity: number; unitId: string } | null }
    >();
    for (const [name, unit, category, aliases, rate] of INGREDIENTS) {
      const { id } = await createIngredient(trx, PLATFORM, {
        name,
        aliases: [...aliases],
        defaultUnitId: unitId(unit),
        category,
        kind: 'ingredient',
      });
      const r = rate ? { pricePaise: rate[0], quantity: rate[1], unitId: unitId(rate[2]) } : null;
      if (r)
        await trx
          .insertInto('ingredient_rates')
          .values({
            ingredient_id: id,
            price_paise: r.pricePaise,
            pack_quantity: r.quantity,
            pack_unit_id: r.unitId,
            set_by: principal.id,
          })
          .execute();
      items.set(name, { id, rate: r });
    }
    for (const [name, unit, category] of MATERIALS) {
      const { id } = await createIngredient(trx, PLATFORM, {
        name,
        defaultUnitId: unitId(unit),
        category,
        kind: 'material',
      });
      items.set(name, { id, rate: null });
    }
    const courses = new Map(
      (await trx.selectFrom('courses').select(['id', 'key']).execute()).map((c) => [c.key, c.id]),
    );
    const itemOf = (name: string) => {
      const found = items.get(name);
      if (!found) throw new Error(`No catalogue item ${name}`);
      return found;
    };
    type Made = {
      id: string;
      code: string;
      name: string;
      kind: 'dish' | 'activity';
      pax: number;
      minutes: number | null;
      temperature: number | null;
      method: string;
      lines: { name: string; id: string; quantity: number; unitId: string; mise: string | null }[];
    };
    const made = new Map<string, Made>();
    for (const d of DISHES) {
      const lines = d.lines.map(([name, quantity, unit, mise]) => ({
        name,
        id: itemOf(name).id,
        quantity,
        unitId: unitId(unit),
        mise,
      }));
      const { id } = await saveDish(trx, PLATFORM, {
        kind: 'dish',
        code: d.code,
        name: d.name,
        basePax: d.pax,
        cookingTimeMin: d.minutes,
        temperatureC: d.temperature,
        prepTimeMin: d.prep,
        courseId: courses.get(d.course) ?? null,
        method: d.method,
        lines: lines.map((l) => ({
          ingredientId: l.id,
          quantity: l.quantity,
          unitId: l.unitId,
          miseEnPlace: l.mise,
        })),
      });
      made.set(d.code, {
        id,
        code: d.code,
        name: d.name,
        kind: 'dish',
        pax: d.pax,
        minutes: d.minutes,
        temperature: d.temperature,
        method: d.method,
        lines,
      });
    }
    for (const a of ACTIVITIES) {
      const lines = a.lines.map(([name, quantity, unit]) => ({
        name,
        id: itemOf(name).id,
        quantity,
        unitId: unitId(unit),
        mise: null,
      }));
      const { id } = await saveDish(trx, PLATFORM, {
        kind: 'activity',
        code: a.code,
        name: a.name,
        basePax: a.covers,
        prepTimeMin: a.prep,
        courseId: courses.get('service') ?? null,
        method: a.method,
        lines: lines.map((l) => ({ ingredientId: l.id, quantity: l.quantity, unitId: l.unitId })),
      });
      made.set(a.code, {
        id,
        code: a.code,
        name: a.name,
        kind: 'activity',
        pax: a.covers,
        minutes: null,
        temperature: null,
        method: a.method,
        lines,
      });
    }
    const madeOf = (code: string) => {
      const m = made.get(code);
      if (!m) throw new Error(`No item ${code}`);
      return m;
    };

    // The programme, its batch and term, subjects and labs.
    const programme = await trx
      .insertInto('programmes')
      .values({
        code: PROGRAMME.code,
        name: PROGRAMME.name,
        duration_semesters: PROGRAMME.semesters,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    const batch = await trx
      .insertInto('batches')
      .values({
        programme_id: programme.id,
        name: PROGRAMME.batch.name,
        start_year: PROGRAMME.batch.startYear,
        course_ends_on: PROGRAMME.batch.endsOn,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    const term = await trx
      .insertInto('terms')
      .values({
        batch_id: batch.id,
        semester_no: PROGRAMME.batch.semester,
        starts_on: addDays(today, -120),
        ends_on: addDays(today, 60),
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    const subjects = new Map<string, string>();
    for (const [code, semester, name] of PROGRAMME.subjects) {
      const s = await trx
        .insertInto('subjects')
        .values({ programme_id: programme.id, semester_no: semester, code, name })
        .returning('id')
        .executeTakeFirstOrThrow();
      subjects.set(code, s.id);
    }
    const labs = new Map<string, string>();
    for (const name of LABS) {
      const lab = await trx
        .insertInto('labs')
        .values({ name })
        .returning('id')
        .executeTakeFirstOrThrow();
      labs.set(name, lab.id);
    }

    // People. The fictional ones: a password no one knows, an example.com address, never mailed.
    const fictional = async (
      name: string,
      email: string,
      role: 'professor' | 'student',
      extra = {},
    ) => {
      const { id } = await createPerson(trx, {
        email,
        name,
        password: randomBytes(24).toString('base64url'),
        mustChangePassword: true,
        status: 'active',
        ...extra,
      });
      await assignRole(trx, id, role);
      return id;
    };
    const joined = addDays(today, -90);
    const teacherOf = new Map<string, { id: string; name: string }>();
    for (const [name, local, subject] of PROFESSORS) {
      const id = await fictional(name, `${local}@${tenant.slug}.example.com`, 'professor');
      teacherOf.set(subject, { id, name });
    }
    const students: { id: string; name: string }[] = [];
    for (const [i, [name, born]] of STUDENTS.entries()) {
      const id = await fictional(
        name,
        `${name.toLowerCase().replaceAll(' ', '.')}@${tenant.slug}.example.com`,
        'student',
        {
          urn: `BHM25${String(i + 1).padStart(3, '0')}`,
          // Kept only while the person is under 18 (DATA_MODEL section 8).
          ...(isMinor(born, today) ? { dateOfBirth: born } : {}),
        },
      );
      students.push({ id, name });
    }
    // The accounts Kishan uses: kept as they are when they exist (their sign-in and passkeys),
    // otherwise invited.
    const invited: string[] = [];
    const real = async (email: string | undefined, role: 'professor' | 'student', name: string) => {
      if (!email) return null;
      const found = await trx
        .selectFrom('users')
        .select(['id', 'name'])
        .where(sql<boolean>`lower(email) = lower(${email.trim()})`)
        .executeTakeFirst();
      if (found) {
        // A failed insert would abort the transaction, so look before giving the role.
        const has = await trx
          .selectFrom('user_roles')
          .innerJoin('roles', 'roles.id', 'user_roles.role_id')
          .select('user_roles.user_id')
          .where('user_roles.user_id', '=', found.id)
          .where('roles.key', '=', role)
          .executeTakeFirst();
        if (!has) await assignRole(trx, found.id, role);
        return found;
      }
      const { id } = await onboard(
        trx,
        queue,
        actor,
        NewPersonInput.parse({
          name,
          email: email.trim(),
          role,
          onboarding: 'invite',
          ...(role === 'student' ? { urn: 'BHM25DEMO', dateOfBirth: '2006-05-05' } : {}),
        }),
        'demo-fill',
        PLATFORM,
      );
      invited.push(email);
      return { id, name };
    };
    const demoProfessor = await real(options.professorEmail, 'professor', 'Demo Professor');
    const demoStudent = await real(options.studentEmail, 'student', 'Demo Student');
    // Teaching places: one per professor in the batch, with the subject they teach.
    const faculty = [
      ...[...teacherOf.entries()].map(([subject, t]) => ({ id: t.id, subject })),
      ...(demoProfessor ? [{ id: demoProfessor.id, subject: 'BHM301' }] : []),
    ];
    for (const f of faculty)
      await trx
        .insertInto('batch_members')
        .values({
          batch_id: batch.id,
          user_id: f.id,
          member_kind: 'faculty',
          subject_id: subjects.get(f.subject) ?? null,
          joined_on: joined,
        })
        .execute();
    if (demoStudent) students.unshift(demoStudent);
    for (const s of students)
      await trx
        .insertInto('batch_members')
        .values({ batch_id: batch.id, user_id: s.id, member_kind: 'student', joined_on: joined })
        .execute();

    // The practicals: two held (attendance, sheets, reviews, photos), one a draft to plan with.
    let records = 0;
    let photos = 0;
    const sheets = new Map<string, number>();
    for (const p of PRACTICALS) {
      const teacher = (p.key === 'food' ? demoProfessor : null) ?? teacherOf.get(p.subject);
      if (!teacher) throw new Error(`No professor for ${p.subject}`);
      const day = addDays(today, p.days);
      const at = (
        await sql<{
          at: Date;
        }>`select (${day}::date + ${p.time}::time) at time zone ${tenant.timezone} as at`.execute(
          trx,
        )
      ).rows[0]?.at;
      if (!at) throw new Error('No start');
      const session = await trx
        .insertInto('activity_sessions')
        .values({
          kind: 'kitchen_lab',
          batch_id: batch.id,
          subject_id: subjects.get(p.subject) ?? null,
          term_id: term.id,
          lab_id: labs.get(p.lab) ?? null,
          scheduled_on: day,
          starts_at: at,
          ends_at: new Date(at.getTime() + 3 * 60 * 60_000),
          created_by: teacher.id,
          // The combined one is a draft: dated and published by Kishan for his rehearsal or meeting.
          ...(p.held
            ? { published_at: new Date(at.getTime() - 2 * DAY) }
            : { published_at: null, status: 'draft' }),
        })
        .returning(['id', 'upload_window_minutes'])
        .executeTakeFirstOrThrow();
      for (const [position, [code, team]] of p.items.entries())
        await trx
          .insertInto('session_items')
          .values({
            session_id: session.id,
            dish_id: madeOf(code).id,
            position,
            team_size: team,
            course_id: null,
          })
          .execute();
      if (!p.held) continue;

      // Who came: the demo student always; a few others absent; two late, corrected by hand.
      const others = students.filter((s) => s.id !== demoStudent?.id);
      const absent = new Set(
        others
          .map((s) => ({ s, r: random() }))
          .toSorted((x, y) => x.r - y.r)
          .slice(0, p.absent)
          .map((x) => x.s.id),
      );
      const present = students.filter((s) => !absent.has(s.id));
      const closes = new Date(at.getTime() + 15 * 60_000);
      const window = await trx
        .insertInto('attendance_windows')
        .values({
          session_id: session.id,
          opened_by: teacher.id,
          opened_at: at,
          closes_at: closes,
          closed_at: closes,
          secret_encrypted: null,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      // As the app writes it: a scan inside the window is present; late is the professor's
      // correction afterwards, with its reason, in the history and the audit log.
      const lateReason = 'Came in after the window closed.';
      for (const [n, s] of present.entries()) {
        const late = n === present.length - 1 || n === present.length - 2;
        const markedAt = new Date(at.getTime() + Math.floor(random() * 10) * 60_000);
        const entry = await trx
          .insertInto('attendance_entries')
          .values({
            session_id: session.id,
            window_id: window.id,
            student_id: s.id,
            status: late ? 'late' : 'present',
            method: 'scan',
            marked_at: markedAt,
            ...(late ? { corrected_by: teacher.id, correction_reason: lateReason } : {}),
          })
          .returning('id')
          .executeTakeFirstOrThrow();
        await trx
          .insertInto('status_events')
          .values({
            entity_type: 'attendance_entry',
            entity_id: entry.id,
            from_status: null,
            to_status: 'present',
            actor_id: s.id,
            at: markedAt,
          })
          .execute();
        if (!late) continue;
        await trx
          .insertInto('status_events')
          .values({
            entity_type: 'attendance_entry',
            entity_id: entry.id,
            from_status: 'present',
            to_status: 'late',
            actor_id: teacher.id,
            reason: lateReason,
            at: new Date(closes.getTime() + 30 * 60_000),
          })
          .execute();
        await writeAudit(trx, {
          ...PLATFORM,
          action: 'attendance.corrected',
          entityType: 'attendance_entry',
          entityId: entry.id,
          after: { status: 'late', reason: lateReason },
        });
      }

      // Each present student on one item, the places as planned; the demo student on the first
      // item with photos (dal tadka, a formal table setup).
      const places = p.items.flatMap(([code, team]) => Array.from({ length: team }, () => code));
      const demoCode = p.key === 'food' ? 'IND-07' : 'SVC-01';
      const order = [...present].toSorted((x, y) =>
        x.id === demoStudent?.id ? -1 : y.id === demoStudent?.id ? 1 : 0,
      );
      const taken = new Map<string, number>();
      for (const [n, s] of order.entries()) {
        const code =
          s.id === demoStudent?.id
            ? demoCode
            : (places[n] ?? places[n % places.length] ?? demoCode);
        taken.set(code, (taken.get(code) ?? 0) + 1);
        const item = madeOf(code);
        const activity = item.kind === 'activity';
        const sheet = (sheets.get(s.id) ?? 0) + 1;
        sheets.set(s.id, sheet);
        // Most reviewed; a few still waiting for the professor.
        const waiting = s.id !== demoStudent?.id && random() < 0.15;
        const submittedAt = new Date(at.getTime() + (90 + random() * 90) * 60_000);
        const record = await trx
          .insertInto('work_records')
          .values({
            kind: activity ? 'activity' : 'food_production',
            session_id: session.id,
            student_id: s.id,
            dish_id: item.id,
            sheet_no: sheet,
            record_on: day,
            semester_no: PROGRAMME.batch.semester,
            base_pax: item.pax,
            pax: item.pax,
            dish_name: item.name,
            cooking_time_min: item.minutes,
            temperature_c: item.temperature,
            reference_method: item.method,
            method: item.method,
            notes: activity
              ? 'Checked every cover against the standard before the guests were seated.'
              : '',
            status: waiting ? 'submitted' : 'reviewed',
            submitted_at: submittedAt,
            signoff_name: s.name,
          })
          .returning('id')
          .executeTakeFirstOrThrow();
        await trx
          .insertInto('record_ingredient_lines')
          .values(
            item.lines.map((l, position) => {
              // The college's rate copied onto each food line, and its amount, as the app does.
              const rate = activity ? null : itemOf(l.name).rate;
              const cost = rate
                ? lineCost(
                    { quantity: l.quantity, unitId: l.unitId, rate, unpriced: false },
                    costUnits,
                  )
                : null;
              return {
                record_id: record.id,
                ingredient_id: l.id,
                ingredient_name: l.name,
                quantity: l.quantity,
                base_quantity: l.quantity,
                base_unit_id: l.unitId,
                unit_id: l.unitId,
                mise_en_place: l.mise,
                position,
                ...(rate
                  ? {
                      rate_price_paise: rate.pricePaise,
                      rate_quantity: rate.quantity,
                      rate_unit_id: rate.unitId,
                      rate_source: 'college',
                      amount_paise: cost?.kind === 'costed' ? cost.paise : null,
                    }
                  : {}),
              };
            }),
          )
          .execute();
        records += 1;
        await trx
          .insertInto('status_events')
          .values({
            entity_type: 'work_record',
            entity_id: record.id,
            from_status: 'draft',
            to_status: 'submitted',
            actor_id: s.id,
            at: submittedAt,
          })
          .execute();
        // Photos on the items they truly show, as uploaded by the student.
        const shots = PHOTOS[code] ?? [];
        const shot = shots[(taken.get(code) ?? 1) % Math.max(shots.length, 1)];
        const image = shot ? prepared.get(shot) : undefined;
        if (image) {
          const mediaId = uuidv7();
          const key = keyFor('dish_photo', tenant.id, mediaId, 'screen');
          files.push({ key, bytes: image.photo });
          const small = thumbKey(key);
          if (small) files.push({ key: small, bytes: image.thumb });
          await trx
            .insertInto('media')
            .values({
              id: mediaId,
              kind: 'dish_photo',
              owner_user_id: s.id,
              entity_type: 'work_record',
              entity_id: record.id,
              object_key: key,
              content_type: 'image/jpeg',
              byte_size: image.photo.length,
              sha256: createHash('sha256').update(image.photo).digest(),
              status: 'ready',
              credit_text: CREDIT,
              captured_at: new Date(at.getTime() + 80 * 60_000),
              variants: sql`${JSON.stringify({ screen: { width: image.w, height: image.h }, thumb: { width: image.tw, height: image.th } })}::jsonb`,
            })
            .execute();
          photos += 1;
        }
        if (waiting) continue;
        const signedAt = new Date(
          Math.min(now.getTime() - 60_000, submittedAt.getTime() + (1 + random()) * DAY),
        );
        const isDemo = s.id === demoStudent?.id;
        const assessment = await trx
          .insertInto('assessments')
          .values({
            record_id: record.id,
            assessor_id: teacher.id,
            rating: isDemo ? 4 : 3 + Math.floor(random() * 3),
            marks_awarded: isDemo ? 8.5 : 6 + Math.floor(random() * 9) / 2,
            marks_max: 10,
            feedback: pick(activity ? FEEDBACK.activity : FEEDBACK.dish),
            status: 'signed_off',
            signed_off_at: signedAt,
            signoff_name: teacher.name,
          })
          .returning('id')
          .executeTakeFirstOrThrow();
        await trx
          .insertInto('status_events')
          .values([
            {
              entity_type: 'assessment',
              entity_id: assessment.id,
              from_status: null,
              to_status: 'signed_off',
              actor_id: teacher.id,
              at: signedAt,
            },
            {
              entity_type: 'work_record',
              entity_id: record.id,
              from_status: 'submitted',
              to_status: 'reviewed',
              actor_id: teacher.id,
              at: signedAt,
            },
          ])
          .execute();
      }
    }

    // The stores in use (Phase 21; Kishan, 22 Dec 2026): a delivery before the first practical,
    // what the held practicals used (worked out by the app's own counting, team by team), a
    // wastage, a second delivery today at a higher price, and three items below their minimum.
    const stock = await stockTheStore(trx, {
      today,
      timezone: tenant.timezone,
      principalId: principal.id,
      units,
      items,
    });

    const result: AcademyReport = {
      stock,
      students: students.length,
      dishes: DISHES.length,
      activities: ACTIVITIES.length,
      practicals: PRACTICALS.length,
      records,
      photos,
      invited,
    };
    await writeAudit(trx, {
      ...PLATFORM,
      action: 'demo.filled',
      entityType: 'tenant',
      after: {
        ...result,
        invited: invited.length,
        // The settings the fill turned on, as the principal's own change would be audited (review).
        settings: {
          storesEnabled: true,
          countedFrom: addDays(today, -14),
          defaultRate: 'store',
        },
      },
    });
    return result;
  });
  // Files after the rows are committed; a failure leaves rows whose photo does not load.
  if (storage) for (const f of files) await storage.put(f.key, f.bytes);
  return report;
}

/** For the report: which address got an invite, without printing it whole. */
export const masked = (email: string) =>
  `${email.slice(0, 3)}…@${email.split('@')[1] ?? ''} (${createHash('sha256').update(email).digest('hex').slice(0, 6)})`;

/** A delivery's pack: a kilo or a litre, or a dozen pieces. */
const pack = (dimension: string) =>
  dimension === 'mass' || dimension === 'volume' ? milli(1000) : milli(12);

/** The demo's main store, filled after its practicals (Phase 21). */
async function stockTheStore(
  trx: Db,
  o: {
    today: string;
    timezone: string;
    principalId: string;
    units: Map<string, { id: string; code: string; dimension: string; to_base_factor: string }>;
    items: Map<
      string,
      { id: string; rate: { pricePaise: number; quantity: number; unitId: string } | null }
    >;
  },
): Promise<AcademyReport['stock']> {
  const byId = new Map([...o.units.values()].map((u) => [u.id, u]));
  // Counted from before the first practical; students start with what the store paid.
  await setSettings(trx, o.principalId, {
    'stores.enabled': true,
    'stores.counted_from': addDays(o.today, -14),
    'costing.default_rate': 'store',
  });
  const store = await defaultStore(trx);
  const at = async (day: string, time: string) =>
    (
      await sql<{
        at: Date;
      }>`select (${day}::date + ${time}::time) at time zone ${o.timezone} as at`.execute(trx)
    ).rows[0]?.at ?? new Date();
  // What the held practicals' sheets list, in each ingredient's base unit: the first delivery
  // brings about that much, in whole packs, so the store has enough with some to spare.
  const listed = await sql<{
    ingredient: string;
    quantity: string;
    factor: string;
    own: string;
    dimension: string;
  }>`
    select l.ingredient_id as ingredient, sum(l.quantity)::text as quantity,
           u.to_base_factor::text as factor, own.dimension as own, u.dimension
    from record_ingredient_lines l
    join work_records r on r.id = l.record_id
    join ingredients i on i.id = l.ingredient_id
    join units own on own.id = i.default_unit_id
    join units u on u.id = l.unit_id
    where r.kind = 'food_production' and r.submitted_at is not null and i.kind = 'ingredient'
    group by 1, 3, 4, 5`.execute(trx);
  const need = new Map<string, bigint>();
  for (const r of listed.rows) {
    if (r.own !== r.dimension) continue;
    need.set(r.ingredient, (need.get(r.ingredient) ?? 0n) + toBase(milli(r.quantity), r.factor));
  }
  const priceOf = (
    rate: { pricePaise: number; quantity: number; unitId: string },
    base: bigint,
  ) => {
    const unit = byId.get(rate.unitId);
    const per = toBase(milli(rate.quantity), unit?.to_base_factor ?? '1');
    return Number((BigInt(rate.pricePaise) * base + per / 2n) / per);
  };
  const deliver = async (
    day: string,
    supplier: string,
    billNo: string,
    lines: { id: string; base: bigint; paise: number }[],
  ) => {
    const when = await at(day, '09:00');
    const bill = await trx
      .insertInto('stock_bills')
      .values({
        store_id: store,
        received_on: day,
        supplier,
        bill_no: billNo,
        created_by: o.principalId,
        created_at: when,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    for (const l of lines) {
      await trx
        .insertInto('stock_entries')
        .values({
          store_id: store,
          ingredient_id: l.id,
          kind: 'received',
          quantity: fromMilli(l.base),
          value_paise: String(l.paise),
          entered_quantity: fromMilli(l.base),
          entered_unit_id: itemUnit(l.id) || null,
          price_paise: String(l.paise),
          bill_id: bill.id,
          created_by: o.principalId,
          created_at: when,
        })
        .execute();
    }
    return lines.length;
  };
  // Each ingredient's own base unit, for what is typed on the bill.
  const own = new Map(
    (
      await trx
        .selectFrom('ingredients as i')
        .innerJoin('units as u', 'u.id', 'i.default_unit_id')
        .select(['i.id', 'u.dimension'])
        .execute()
    ).map((r) => [r.id, r.dimension]),
  );
  const baseUnit = new Map(
    ['mass', 'volume', 'count', 'bunch', 'sprig', 'pinch'].map((d) => [
      d,
      [...o.units.values()].find(
        (u) =>
          u.dimension === d &&
          Number(u.to_base_factor) === 1 &&
          ['g', 'ml', 'pc', 'bunch', 'sprig', 'pinch'].includes(u.code),
      )?.id ?? '',
    ]),
  );
  const itemUnit = (id: string) => baseUnit.get(own.get(id) ?? 'mass') ?? '';
  const first: { id: string; base: bigint; paise: number }[] = [];
  for (const { id, rate } of o.items.values()) {
    const wanted = need.get(id);
    // Every ingredient the practicals use comes in, so none goes below zero; one with no rate in
    // the catalogue at the price a small grocer asks for a pack (₹40).
    if (!wanted) continue;
    const size = pack(own.get(id) ?? 'mass');
    // Twice what the sheets list, in whole packs.
    const base = ((wanted * 2n + size - 1n) / size) * size;
    first.push({ id, base, paise: rate ? priceOf(rate, base) : Number((4000n * base) / size) });
  }
  let received = await deliver(
    addDays(o.today, -12),
    'Belagavi Wholesale Traders',
    'BWT-2291',
    first,
  );
  // What the held practicals used: the app's own counting, team by team.
  const teams = await trx
    .selectFrom('work_records')
    .select(['session_id', 'dish_id', 'team_no'])
    .distinct()
    .where('kind', '=', 'food_production')
    .where('submitted_at', 'is not', null)
    .execute();
  for (const t of teams)
    await syncTeamUsage(trx, { sessionId: t.session_id, dishId: t.dish_id, teamNo: t.team_no });
  // Today: tomatoes bruised in the heat, and a second delivery of two items at a higher price.
  const tomato = o.items.get('Tomato')?.id;
  const level = async (id: string) =>
    milli(
      (
        await trx
          .selectFrom('stock_entries')
          .select(sql<string>`coalesce(sum(quantity), 0)::text`.as('q'))
          .where('store_id', '=', store)
          .where('ingredient_id', '=', id)
          .executeTakeFirstOrThrow()
      ).q,
    );
  const valueOf = async (id: string) =>
    BigInt(
      (
        await trx
          .selectFrom('stock_entries')
          .select(sql<string>`coalesce(sum(value_paise), 0)::text`.as('v'))
          .where('store_id', '=', store)
          .where('ingredient_id', '=', id)
          .executeTakeFirstOrThrow()
      ).v,
    );
  if (tomato) {
    const q = await level(tomato);
    const out = milli(500);
    if (q > out) {
      const v = await valueOf(tomato);
      await trx
        .insertInto('stock_entries')
        .values({
          store_id: store,
          ingredient_id: tomato,
          kind: 'wastage',
          quantity: fromMilli(-out),
          value_paise: String(-((v * out + q / 2n) / q)),
          entered_quantity: '500.000',
          entered_unit_id: itemUnit(tomato),
          reason: 'Bruised in the heat',
          created_by: o.principalId,
        })
        .execute();
    }
  }
  const again = ['Onion', 'Potato']
    .map((name) => o.items.get(name))
    .filter(
      (x): x is { id: string; rate: { pricePaise: number; quantity: number; unitId: string } } =>
        !!x?.rate,
    )
    .map((x) => {
      const base = milli(5000);
      return { id: x.id, base, paise: Math.round(priceOf(x.rate, base) * 1.1) };
    });
  received += await deliver(o.today, 'Belagavi Wholesale Traders', 'BWT-2318', again);
  // Three of the most used, set to keep more than is left: marked low.
  const used = [...need].toSorted(([, x], [, y]) => (x > y ? -1 : x < y ? 1 : 0)).slice(0, 3);
  for (const [id] of used) {
    const left = await level(id);
    await trx
      .insertInto('store_items')
      .values({
        store_id: store,
        ingredient_id: id,
        min_quantity: fromMilli((left > 0n ? left : 0n) + pack(own.get(id) ?? 'mass')),
        set_by: o.principalId,
      })
      .execute();
  }
  const usedEntries = await trx
    .selectFrom('stock_entries')
    .select(sql<number>`count(*)::int`.as('n'))
    .where('kind', '=', 'used')
    .executeTakeFirstOrThrow();
  return { received, used: usedEntries.n, low: used.length };
}
