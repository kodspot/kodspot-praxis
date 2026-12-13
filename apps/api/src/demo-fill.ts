// Fills a demo college with a fictional academy (Kishan, 9 Dec 2026): catalogue, programmes,
// batches, subjects, professors, students, and three weeks of sessions with records, reviews and
// attendance, so every screen and the dashboard have something to show. Only a college whose
// slug ends in "demo", and only an empty one. The fictional people get no email and cannot sign
// in; the two real addresses given (Kishan's own) get invites, as anyone added by the principal.
import { createHash, randomBytes } from 'node:crypto';
import { createPerson } from '@praxis/auth';
import { sql, writeAudit, type Db, type Queue } from '@praxis/db';
import type { RequestUser } from '@praxis/shared';
import { createIngredient, saveDish } from './catalogue.ts';
import { assignRole } from './colleges.ts';
import { DISHES, INGREDIENTS, PROFESSORS, PROGRAMMES, SESSIONS, STUDENTS } from './demo-data.ts';
import { todayIn } from './modules/sessions.ts';
import { isMinor, NewPersonInput, onboard } from './people.ts';

const DAY = 24 * 60 * 60_000;
const PLATFORM = { actorKind: 'platform' } as const;
const FEEDBACK = [
  'Good mise en place and a clean station. Watch the seasoning at the end.',
  'Well cooked and neatly plated. Write the method in your own words, step by step.',
  'Right consistency. Portioning was uneven: weigh each portion.',
  'Good flavour. Hygiene: tie your hair back and change the cloth between tasks.',
  'Excellent work: timing, texture and presentation all on point.',
  'Slightly overcooked. Note the cooking time you actually used.',
];

/** The same academy every time: a fixed seed, not Math.random. */
function seeded(seed: number) {
  let state = seed;
  return () => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return state / 2_147_483_648;
  };
}

const addDays = (day: string, days: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);

export interface DemoReport {
  ingredients: number;
  dishes: number;
  professors: number;
  students: number;
  sessions: number;
  records: number;
  invited: string[];
}

export async function fillDemo(
  db: Db,
  queue: Queue,
  options: { professorEmail?: string; studentEmail?: string; now?: Date },
): Promise<DemoReport> {
  const now = options.now ?? new Date();
  const random = seeded(20_261_209);
  const feedback = () => FEEDBACK[Math.floor(random() * FEEDBACK.length)] ?? FEEDBACK[0] ?? '';

  return db.transaction().execute(async (trx) => {
    const tenant = await trx
      .selectFrom('tenants')
      .select(['id', 'slug', 'timezone'])
      .where('id', '=', sql<string>`current_tenant_id()`)
      .executeTakeFirstOrThrow();
    if (!tenant.slug.endsWith('demo'))
      throw new Error(`Only a demo college is filled; "${tenant.slug}" is not one.`);
    const filled = await trx.selectFrom('programmes').select('id').executeTakeFirst();
    if (filled) throw new Error('This college has programmes already: it is filled, or real.');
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
      email: principal.email,
      name: principal.name,
      roles: ['principal'],
      permissions: new Set(),
      mustChangePassword: false,
      mfaStepUpRequired: false,
      mfaEnrolmentRequired: false,
      strongAuthAt: null,
      sessionId: 'demo-fill',
    };

    // The catalogue, through its own rules.
    const units = new Map(
      (await trx.selectFrom('units').select(['id', 'code']).execute()).map((u) => [u.code, u.id]),
    );
    const ingredientIds = new Map<string, string>();
    for (const [name, unit, category, aliases] of INGREDIENTS) {
      const unitId = units.get(unit);
      if (!unitId) throw new Error(`No unit ${unit}`);
      const { id } = await createIngredient(trx, PLATFORM, {
        name,
        aliases,
        defaultUnitId: unitId,
        category,
      });
      ingredientIds.set(name, id);
    }
    const dishes = new Map<
      string,
      {
        id: string;
        name: string;
        pax: number;
        minutes: number;
        temperature: number | null;
        lines: {
          ingredientId: string;
          name: string;
          quantity: number;
          unitId: string;
          mise: string | null;
        }[];
      }
    >();
    for (const [code, name, pax, minutes, temperature, lines] of DISHES) {
      const resolved = lines.map(([ingredient, quantity, unit, mise]) => ({
        ingredientId: ingredientIds.get(ingredient) ?? '',
        name: ingredient,
        quantity,
        unitId: units.get(unit) ?? '',
        mise: mise ?? null,
      }));
      const { id } = await saveDish(trx, PLATFORM, {
        code,
        name,
        basePax: pax,
        cookingTimeMin: minutes,
        temperatureC: temperature,
        portionSize: null,
        portionUnitId: null,
        lines: resolved.map((l) => ({
          ingredientId: l.ingredientId,
          quantity: l.quantity,
          unitId: l.unitId,
          miseEnPlace: l.mise,
        })),
      });
      dishes.set(code, { id, name, pax, minutes, temperature, lines: resolved });
    }

    // Programmes, batches with their current term, and subjects.
    const batches = new Map<string, { id: string; termId: string; semester: number }>();
    const subjects = new Map<string, string>();
    for (const [code, name, semesters, batchList, subjectList] of PROGRAMMES) {
      const programme = await trx
        .insertInto('programmes')
        .values({ code, name, duration_semesters: semesters })
        .returning('id')
        .executeTakeFirstOrThrow();
      for (const [batchName, startYear, endsOn, semester] of batchList) {
        const batch = await trx
          .insertInto('batches')
          .values({
            programme_id: programme.id,
            name: batchName,
            start_year: startYear,
            course_ends_on: endsOn,
          })
          .returning('id')
          .executeTakeFirstOrThrow();
        const term = await trx
          .insertInto('terms')
          .values({
            batch_id: batch.id,
            semester_no: semester,
            // Around the fill day, whenever that is: every session falls inside its term.
            starts_on: addDays(today, -120),
            ends_on: addDays(today, 45),
          })
          .returning('id')
          .executeTakeFirstOrThrow();
        batches.set(batchName, { id: batch.id, termId: term.id, semester });
      }
      for (const [subjectCode, semester, subjectName] of subjectList) {
        const subject = await trx
          .insertInto('subjects')
          .values({
            programme_id: programme.id,
            semester_no: semester,
            code: subjectCode,
            name: subjectName,
          })
          .returning('id')
          .executeTakeFirstOrThrow();
        subjects.set(subjectCode, subject.id);
      }
    }
    const batchOf = (name: string) => {
      const batch = batches.get(name);
      if (!batch) throw new Error(`No batch ${name}`);
      return batch;
    };

    // People. The fictional ones: active, a password no one knows, no email ever sent.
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
    const teachers = new Map<string, { id: string; name: string }>(); // "batch|subject" → teacher
    for (const [name, local, teaching] of PROFESSORS) {
      const id = await fictional(name, `${local}@${tenant.slug}.example.com`, 'professor');
      const placed = new Set<string>();
      for (const [batchName, subjectCode] of teaching) {
        teachers.set(`${batchName}|${subjectCode}`, { id, name });
        // One teaching place per batch: a second subject in the same batch shares it.
        if (placed.has(batchName)) continue;
        placed.add(batchName);
        await trx
          .insertInto('batch_members')
          .values({
            batch_id: batchOf(batchName).id,
            user_id: id,
            member_kind: 'faculty',
            subject_id: subjects.get(subjectCode) ?? null,
            joined_on: addDays(today, -60),
          })
          .execute();
      }
    }
    const studentsOf = new Map<string, string[]>();
    const nameOf = new Map<string, string>();
    let urnNo = 0;
    for (const [batchName, prefix, list] of STUDENTS) {
      for (const [name, born] of list) {
        urnNo += 1;
        const id = await fictional(
          name,
          `${name.toLowerCase().replaceAll(' ', '.')}@${tenant.slug}.example.com`,
          'student',
          {
            urn: `${prefix}${String(urnNo).padStart(3, '0')}`,
            // Kept only while the person is under 18 (DATA_MODEL section 8).
            ...(isMinor(born, today) ? { dateOfBirth: born } : {}),
          },
        );
        await trx
          .insertInto('batch_members')
          .values({
            batch_id: batchOf(batchName).id,
            user_id: id,
            member_kind: 'student',
            joined_on: addDays(today, -60),
          })
          .execute();
        studentsOf.set(batchName, [...(studentsOf.get(batchName) ?? []), id]);
        nameOf.set(id, name);
      }
    }

    // The two real ones, invited by email, as the principal would: a professor of the 2025–29
    // batch, and a student in it with the same history as the others.
    const invited: string[] = [];
    const realBatch = 'BHM 2025–29';
    if (options.professorEmail) {
      const { id } = await onboard(
        trx,
        queue,
        actor,
        NewPersonInput.parse({
          name: 'Demo Professor',
          email: options.professorEmail.trim(),
          role: 'professor',
          onboarding: 'invite',
        }),
        'demo-fill',
        PLATFORM,
      );
      // One teaching place per batch (the database allows no more); the first subject is named.
      await trx
        .insertInto('batch_members')
        .values({
          batch_id: batchOf(realBatch).id,
          user_id: id,
          member_kind: 'faculty',
          subject_id: subjects.get('BHM301') ?? null,
          joined_on: addDays(today, -60),
        })
        .execute();
      invited.push(options.professorEmail);
    }
    if (options.studentEmail) {
      const { id } = await onboard(
        trx,
        queue,
        actor,
        NewPersonInput.parse({
          name: 'Demo Student',
          email: options.studentEmail.trim(),
          role: 'student',
          urn: 'BHM25DEMO',
          dateOfBirth: '2006-05-05',
          batchId: batchOf(realBatch).id,
          onboarding: 'invite',
        }),
        'demo-fill',
        PLATFORM,
      );
      await trx
        .updateTable('batch_members')
        .set({ joined_on: addDays(today, -60) })
        .where('user_id', '=', id)
        .execute();
      studentsOf.set(realBatch, [...(studentsOf.get(realBatch) ?? []), id]);
      nameOf.set(id, 'Demo Student');
      invited.push(options.studentEmail);
    }

    // Sessions: those past are held (attendance taken) and written up; the rest are planned.
    let records = 0;
    const sheets = new Map<string, number>();
    for (const [batchName, subjectCode, offset, time, dishCodes] of SESSIONS) {
      const batch = batchOf(batchName);
      const day = addDays(today, offset);
      // The time of day in the college's own time zone.
      const { at: startsAt } = (
        await sql<{
          at: Date;
        }>`select (${day}::date + ${time}::time) at time zone ${tenant.timezone} as at`.execute(trx)
      ).rows[0] ?? { at: new Date(`${day}T${time}:00Z`) };
      const teacher = teachers.get(`${batchName}|${subjectCode}`) ?? [...teachers.values()][0];
      if (!teacher) throw new Error('No professor');
      const session = await trx
        .insertInto('activity_sessions')
        .values({
          kind: 'kitchen_lab',
          batch_id: batch.id,
          subject_id: subjects.get(subjectCode) ?? null,
          term_id: batch.termId,
          scheduled_on: day,
          starts_at: startsAt,
          created_by: teacher.id,
        })
        .returning(['id', 'upload_window_minutes'])
        .executeTakeFirstOrThrow();
      for (const [position, code] of dishCodes.entries())
        await trx
          .insertInto('session_items')
          .values({ session_id: session.id, dish_id: dishes.get(code)?.id ?? '', position })
          .execute();
      if (startsAt.getTime() + 3 * 60 * 60_000 > now.getTime()) continue; // not held yet

      const closes = new Date(startsAt.getTime() + 10 * 60_000);
      const uploadCloses = startsAt.getTime() + session.upload_window_minutes * 60_000;
      const window = await trx
        .insertInto('attendance_windows')
        .values({
          session_id: session.id,
          opened_by: teacher.id,
          opened_at: startsAt,
          closes_at: closes,
          closed_at: closes,
          secret_encrypted: null,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      const age = (now.getTime() - startsAt.getTime()) / DAY;
      for (const student of studentsOf.get(batchName) ?? []) {
        const roll = random();
        if (roll < 0.08) continue; // absent: no entry
        // As the app writes it: a scan is present; late or excused is the professor's
        // correction afterwards, with its reason, in the history and the audit log.
        const markedAt = new Date(startsAt.getTime() + Math.floor(random() * 8) * 60_000);
        const correction =
          roll < 0.12
            ? { to: 'late' as const, reason: 'Came in after the window closed.' }
            : roll < 0.14
              ? { to: 'excused' as const, reason: 'Medical note given to the department.' }
              : null;
        const entry = await trx
          .insertInto('attendance_entries')
          .values({
            session_id: session.id,
            window_id: window.id,
            student_id: student,
            status: correction?.to ?? 'present',
            method: 'scan',
            marked_at: markedAt,
            ...(correction
              ? { corrected_by: teacher.id, correction_reason: correction.reason }
              : {}),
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
            actor_id: student,
            at: markedAt,
          })
          .execute();
        if (correction) {
          await trx
            .insertInto('status_events')
            .values({
              entity_type: 'attendance_entry',
              entity_id: entry.id,
              from_status: 'present',
              to_status: correction.to,
              actor_id: teacher.id,
              reason: correction.reason,
              at: new Date(closes.getTime() + 30 * 60_000),
            })
            .execute();
          await writeAudit(trx, {
            ...PLATFORM,
            action: 'attendance.corrected',
            entityType: 'attendance_entry',
            entityId: entry.id,
            after: { status: correction.to, reason: correction.reason },
          });
          if (correction.to === 'excused') continue; // not there to cook
        }
        for (const code of dishCodes) {
          const dish = dishes.get(code);
          if (!dish) continue;
          const outcome = random();
          // Older sessions are mostly reviewed; the last week's mostly waiting.
          const status =
            outcome < (age > 7 ? 0.05 : 0.15)
              ? 'draft'
              : outcome < (age > 7 ? 0.2 : 0.6)
                ? 'submitted'
                : 'reviewed';
          const sheet = (sheets.get(student) ?? 0) + 1;
          sheets.set(student, sheet);
          // Most within the upload window; about one in ten after it, flagged late.
          const minutesAfter = random() < 0.9 ? 30 + random() * 140 : 200 + random() * 1300;
          const submittedAt =
            status === 'draft'
              ? null
              : new Date(
                  Math.min(now.getTime() - 60_000, startsAt.getTime() + minutesAfter * 60_000),
                );
          const record = await trx
            .insertInto('work_records')
            .values({
              session_id: session.id,
              student_id: student,
              dish_id: dish.id,
              sheet_no: sheet,
              record_on: day,
              semester_no: batch.semester,
              base_pax: dish.pax,
              pax: dish.pax,
              dish_name: dish.name,
              cooking_time_min: dish.minutes,
              temperature_c: dish.temperature,
              method: `Mise en place first, then ${dish.name.toLowerCase()} cooked as demonstrated, tasted and corrected for seasoning, plated hot.`,
              status,
              submitted_at: submittedAt,
              // The student's own sign-off, as submitting writes it.
              signoff_name: submittedAt ? (nameOf.get(student) ?? null) : null,
              is_late: submittedAt !== null && submittedAt.getTime() > uploadCloses,
            })
            .returning('id')
            .executeTakeFirstOrThrow();
          await trx
            .insertInto('record_ingredient_lines')
            .values(
              dish.lines.map((l, position) => ({
                record_id: record.id,
                ingredient_id: l.ingredientId,
                ingredient_name: l.name,
                quantity: l.quantity,
                base_quantity: l.quantity,
                base_unit_id: l.unitId,
                unit_id: l.unitId,
                mise_en_place: l.mise,
                position,
              })),
            )
            .execute();
          records += 1;
          if (!submittedAt) continue;
          // The history the app writes on submission, at the time it happened (append-only).
          await trx
            .insertInto('status_events')
            .values({
              entity_type: 'work_record',
              entity_id: record.id,
              from_status: 'draft',
              to_status: 'submitted',
              actor_id: student,
              at: submittedAt,
            })
            .execute();
          if (status !== 'reviewed') continue;
          const signedAt = new Date(
            Math.min(now.getTime() - 60_000, submittedAt.getTime() + (1 + random() * 3) * DAY),
          );
          const assessment = await trx
            .insertInto('assessments')
            .values({
              record_id: record.id,
              assessor_id: teacher.id,
              rating: 3 + Math.floor(random() * 3),
              marks_awarded: 6 + Math.floor(random() * 5),
              marks_max: 10,
              feedback: feedback(),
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
    }

    const report: DemoReport = {
      ingredients: INGREDIENTS.length,
      dishes: DISHES.length,
      professors: PROFESSORS.length,
      students: STUDENTS.reduce((n, [, , list]) => n + list.length, 0),
      sessions: SESSIONS.length,
      records,
      invited,
    };
    await writeAudit(trx, {
      actorKind: 'platform',
      action: 'demo.filled',
      entityType: 'tenant',
      after: { ...report, invited: invited.length },
    });
    return report;
  });
}

/** For the report: which address got an invite, without printing it whole. */
export const masked = (email: string) =>
  `${email.slice(0, 3)}…@${email.split('@')[1] ?? ''} (${createHash('sha256').update(email).digest('hex').slice(0, 6)})`;
