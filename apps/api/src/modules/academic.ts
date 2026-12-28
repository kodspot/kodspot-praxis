// The college's academic structure (J1): programmes, batches, terms, subjects, and who teaches
// which batch. Everyone with academic.read sees it; academic.manage changes it.
import { recordStatus, sql, writeAudit, type Db, type JsonObject } from '@praxis/db';
import {
  can,
  ITEM_STATUS,
  SESSION_STATUS,
  setResourceRule,
  type RequestUser,
} from '@praxis/shared';
import { z } from 'zod';
import { HttpError, requireRecentCheck, type Router } from '../routes.ts';
import { collegeToday, erasureNear } from '../people.ts';
import { syncAfter, teamsOf } from '../stock-usage.ts';

// A professor sees the batches they teach; academic.manage (the principal) sees every batch.
setResourceRule(
  'academic.read',
  (user, batch) =>
    user.permissions.has('academic.manage') ||
    (Array.isArray(batch.facultyIds) && batch.facultyIds.includes(user.id)),
);

/** A programme's or subject's code, in capitals: "bhm" and "BHM" are one code (audit A52). */
const Code = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9-]{1,20}$/, 'Letters, digits and dashes, up to 20')
  .transform((code) => code.toUpperCase());
const Semester = z.number().int().min(1).max(12);
/** A day from 2000 to 2100: `z.iso.date()` alone lets year 0000 through to a 500 from Postgres. */
const Day = z.iso
  .date()
  .refine((d) => d >= '2000-01-01' && d <= '2100-12-31', 'Use a date from 2000 to 2100.');

const Structure = z.object({
  programmes: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      code: z.string(),
      durationSemesters: z.number(),
      batches: z.array(
        z.object({
          id: z.string(),
          name: z.string(),
          startYear: z.number(),
          courseEndsOn: z.string(),
          students: z.number(),
          faculty: z.array(z.object({ userId: z.string(), name: z.string() })),
          terms: z.array(
            z.object({
              id: z.string(),
              semesterNo: z.number(),
              startsOn: z.string(),
              endsOn: z.string(),
            }),
          ),
        }),
      ),
      subjects: z.array(
        z.object({ id: z.string(), code: z.string(), name: z.string(), semesterNo: z.number() }),
      ),
    }),
  ),
});

/** A unique-constraint violation becomes a 409 the form can show; anything else is rethrown. */
async function unique<T>(work: Promise<T>, message: string, path: string): Promise<T> {
  try {
    return await work;
  } catch (error) {
    if (Reflect.get(Object(error), 'code') === '23505')
      throw new HttpError(409, 'conflict', message, [{ path, message }]);
    throw error;
  }
}

/**
 * Refuses a code another programme, or another subject of the programme, holds in any case: one
 * kept before codes were in capitals may differ only in case (audit A52). The unique key catches
 * two new ones at once.
 */
async function refuseTakenCode(
  trx: Db,
  message: string,
  code: string,
  exceptId?: string,
  programmeId?: string,
): Promise<void> {
  const other = exceptId ?? '00000000-0000-0000-0000-000000000000';
  const taken =
    programmeId === undefined
      ? await trx
          .selectFrom('programmes')
          .select('id')
          .where(sql<string>`upper(code)`, '=', code)
          .where('id', '!=', other)
          .executeTakeFirst()
      : await trx
          .selectFrom('subjects')
          .select('id')
          .where('programme_id', '=', programmeId)
          .where(sql<string>`upper(code)`, '=', code)
          .where('id', '!=', other)
          .executeTakeFirst();
  if (taken) throw new HttpError(409, 'conflict', message, [{ path: 'code', message }]);
}

/** A code sent back as shown (the form shows the stored one, the API reads capitals) while another
 * holds its capital form, both kept before codes were in capitals: it stays (review of A52). */
async function codeToKeep(trx: Db, table: 'programmes' | 'subjects', id: string, stored: string) {
  const twin = await trx
    .selectFrom(table)
    .select('id')
    .where(sql<string>`upper(code)`, '=', stored.toUpperCase())
    .where('id', '!=', id)
    .executeTakeFirst();
  return twin ? stored : stored.toUpperCase();
}

const dishIssue = (message: string) =>
  new HttpError(400, 'invalid_request', message, [{ path: 'dishIds', message }]);

async function created(
  db: Db,
  user: RequestUser,
  action: string,
  entityType: string,
  id: string,
  requestId: string,
) {
  await writeAudit(db, { actorId: user.id, action, entityType, entityId: id, requestId });
}

export function registerAcademic(router: Router, db: Db): void {
  router.guarded({
    method: 'GET',
    url: '/api/academic',
    permission: 'academic.read',
    response: Structure,
    handler: async ({ user }) => {
      const [programmes, batches, terms, subjects, members] = await Promise.all([
        db
          .selectFrom('programmes')
          .selectAll()
          .where('status', '=', 'active')
          .orderBy('name')
          .execute(),
        db
          .selectFrom('batches')
          .selectAll()
          .where('status', '=', 'active')
          .orderBy('start_year', 'desc')
          .execute(),
        db.selectFrom('terms').selectAll().orderBy('semester_no').execute(),
        db
          .selectFrom('subjects')
          .selectAll()
          .where('status', '=', 'active')
          .orderBy('semester_no')
          .execute(),
        db
          .selectFrom('batch_members')
          .innerJoin('users', 'users.id', 'batch_members.user_id')
          .select(['batch_members.batch_id', 'batch_members.member_kind', 'users.id', 'users.name'])
          .where('batch_members.left_on', 'is', null)
          .execute(),
      ]);
      // Each batch is checked with can(): a professor keeps only the batches they teach, and only
      // the programmes those batches belong to.
      const facultyOf = (batchId: string) =>
        members
          .filter((m) => m.batch_id === batchId && m.member_kind === 'faculty')
          .map((m) => m.id);
      const visible = batches.filter((b) =>
        can(user, 'academic.read', { batchId: b.id, facultyIds: facultyOf(b.id) }),
      );
      const manage = user.permissions.has('academic.manage');
      return {
        programmes: programmes
          .filter((p) => manage || visible.some((b) => b.programme_id === p.id))
          .map((p) => ({
            id: p.id,
            name: p.name,
            code: p.code,
            durationSemesters: p.duration_semesters,
            batches: visible
              .filter((b) => b.programme_id === p.id)
              .map((b) => ({
                id: b.id,
                name: b.name,
                startYear: b.start_year,
                courseEndsOn: b.course_ends_on,
                students: members.filter((m) => m.batch_id === b.id && m.member_kind === 'student')
                  .length,
                faculty: members
                  .filter((m) => m.batch_id === b.id && m.member_kind === 'faculty')
                  .map((m) => ({ userId: m.id, name: m.name })),
                terms: terms
                  .filter((t) => t.batch_id === b.id)
                  .map((t) => ({
                    id: t.id,
                    semesterNo: t.semester_no,
                    startsOn: t.starts_on,
                    endsOn: t.ends_on,
                  })),
              })),
            subjects: subjects
              .filter((s) => s.programme_id === p.id)
              .map((s) => ({ id: s.id, code: s.code, name: s.name, semesterNo: s.semester_no })),
          })),
      };
    },
  });

  const Created = z.object({ id: z.string() });

  router.guarded({
    method: 'POST',
    url: '/api/academic/programmes',
    permission: 'academic.manage',
    body: z.object({
      name: z.string().trim().min(1).max(120),
      code: Code,
      durationSemesters: Semester,
    }),
    response: Created,
    handler: async ({ user, body, req }) =>
      db.transaction().execute(async (trx) => {
        await refuseTakenCode(
          trx,
          'A programme, perhaps one removed earlier, already has this code.',
          body.code,
        );
        const row = await unique(
          trx
            .insertInto('programmes')
            .values({
              name: body.name,
              code: body.code,
              duration_semesters: body.durationSemesters,
            })
            .returning('id')
            .executeTakeFirstOrThrow(),
          'A programme, perhaps one removed earlier, already has this code.',
          'code',
        );
        await created(trx, user, 'programme.created', 'programme', row.id, req.id);
        return row;
      }),
  });

  router.guarded({
    method: 'POST',
    url: '/api/academic/batches',
    permission: 'academic.manage',
    body: z.object({
      programmeId: z.uuid(),
      name: z.string().trim().min(1).max(80),
      startYear: z.number().int().min(2000).max(2100),
      courseEndsOn: Day,
      /** Yes to a course end whose erasure is already near: a finished course entered late. */
      confirmRetention: z.literal(true).optional(),
    }),
    response: Created,
    handler: async ({ user, body, req }) =>
      db.transaction().execute(async (trx) => {
        const programme = await trx
          .selectFrom('programmes')
          .select('id')
          .where('id', '=', body.programmeId)
          .where('status', '=', 'active')
          .executeTakeFirst();
        if (!programme) throw new HttpError(404, 'not_found', 'There is no such programme.');
        if (body.courseEndsOn < `${body.startYear}-01-01`) throw endsTooEarly();
        // A typo here would erase every student later added (audit A1): asked once more.
        const erasedOn = body.confirmRetention ? null : await erasureNear(trx, body.courseEndsOn);
        if (erasedOn)
          throw new HttpError(
            409,
            'confirm_retention',
            `With this course end, the records of students in this batch are erased on ${erasedOn}, and no student can be added to it. Check the date; if it is right, confirm it.`,
            [{ path: 'courseEndsOn', message: `Records would be erased on ${erasedOn}.` }],
          );
        const row = await unique(
          trx
            .insertInto('batches')
            .values({
              programme_id: body.programmeId,
              name: body.name,
              start_year: body.startYear,
              course_ends_on: body.courseEndsOn,
            })
            .returning('id')
            .executeTakeFirstOrThrow(),
          'A batch of this programme, perhaps one removed earlier, already has this name.',
          'name',
        );
        await created(trx, user, 'batch.created', 'batch', row.id, req.id);
        return row;
      }),
  });

  router.guarded({
    method: 'POST',
    url: '/api/academic/terms',
    permission: 'academic.manage',
    body: z
      .object({
        batchId: z.uuid(),
        semesterNo: Semester,
        startsOn: Day,
        endsOn: Day,
      })
      .refine((t) => t.endsOn > t.startsOn, { path: ['endsOn'], message: 'Ends after it starts.' }),
    response: Created,
    handler: async ({ user, body, req }) =>
      db.transaction().execute(async (trx) => {
        const batch = await trx
          .selectFrom('batches')
          .select('programme_id')
          .where('id', '=', body.batchId)
          .where('status', '=', 'active')
          .forUpdate()
          .executeTakeFirst();
        if (!batch) throw new HttpError(404, 'not_found', 'There is no such batch.');
        await checkSemester(trx, batch.programme_id, body.semesterNo);
        const row = await unique(
          trx
            .insertInto('terms')
            .values({
              batch_id: body.batchId,
              semester_no: body.semesterNo,
              starts_on: body.startsOn,
              ends_on: body.endsOn,
            })
            .returning('id')
            .executeTakeFirstOrThrow(),
          'This batch already has this semester.',
          'semesterNo',
        );
        await refuseOverlap(trx, body.batchId, body.startsOn, body.endsOn, row.id);
        await refile(trx, row.id, body.batchId, body.startsOn, body.endsOn);
        await created(trx, user, 'term.created', 'term', row.id, req.id);
        return row;
      }),
  });

  router.guarded({
    method: 'POST',
    url: '/api/academic/subjects',
    permission: 'academic.manage',
    body: z.object({
      programmeId: z.uuid(),
      semesterNo: Semester,
      code: Code,
      name: z.string().trim().min(1).max(120),
    }),
    response: Created,
    handler: async ({ user, body, req }) =>
      db.transaction().execute(async (trx) => {
        await checkSemester(trx, body.programmeId, body.semesterNo);
        await refuseTakenCode(
          trx,
          'A subject of this programme, perhaps one removed earlier, already has this code.',
          body.code,
          undefined,
          body.programmeId,
        );
        const row = await unique(
          trx
            .insertInto('subjects')
            .values({
              programme_id: body.programmeId,
              semester_no: body.semesterNo,
              code: body.code,
              name: body.name,
            })
            .returning('id')
            .executeTakeFirstOrThrow(),
          'A subject of this programme, perhaps one removed earlier, already has this code.',
          'code',
        );
        await created(trx, user, 'subject.created', 'subject', row.id, req.id);
        return row;
      }),
  });

  registerChanges(router, db);

  router.guarded({
    method: 'POST',
    url: '/api/academic/batches/:id/faculty',
    permission: 'academic.manage',
    // Teaching a batch opens its students' records to the teacher: a permission change.
    recentCheck: true,
    params: z.object({ id: z.uuid() }),
    body: z.object({ userId: z.uuid(), subjectId: z.uuid().optional() }),
    response: z.object({ ok: z.literal(true) }),
    handler: async ({ user, params, body, req }) => {
      const teaches = await db
        .selectFrom('user_roles')
        .innerJoin('roles', (j) =>
          j
            .onRef('roles.id', '=', 'user_roles.role_id')
            .onRef('roles.tenant_id', '=', 'user_roles.tenant_id'),
        )
        .select('user_roles.id')
        .where('user_roles.user_id', '=', body.userId)
        .where('roles.key', 'in', ['professor', 'principal'])
        .executeTakeFirst();
      if (!teaches) throw new HttpError(400, 'not_staff', 'Only staff can teach a batch.');
      await db.transaction().execute(async (trx) => {
        await unique(
          trx
            .insertInto('batch_members')
            .values({
              batch_id: params.id,
              user_id: body.userId,
              member_kind: 'faculty',
              subject_id: body.subjectId ?? null,
              joined_on: await collegeToday(trx),
            })
            .execute(),
          'This person already teaches this batch.',
          'userId',
        );
        await writeAudit(trx, {
          actorId: user.id,
          action: 'faculty.assigned',
          entityType: 'batch',
          entityId: params.id,
          after: { userId: body.userId, subjectId: body.subjectId ?? null },
          requestId: req.id,
        });
      });
      return { ok: true as const };
    },
  });

  // A subject's syllabus dishes (J3): dish names only, so everyone who reads the catalogue sees it.
  const SubjectParams = z.object({ id: z.uuid() });
  const Syllabus = z.object({
    dishes: z.array(
      z.object({ id: z.string(), code: z.string(), name: z.string(), archived: z.boolean() }),
    ),
  });
  const syllabusOf = async (subjectId: string) => {
    const rows = await db
      .selectFrom('syllabus_items as i')
      .innerJoin('dishes as d', 'd.id', 'i.dish_id')
      .select(['d.id', 'd.code', 'd.name', 'd.status'])
      .where('i.subject_id', '=', subjectId)
      .orderBy('i.position')
      .execute();
    return rows.map((d) => ({
      id: d.id,
      code: d.code,
      name: d.name,
      archived: d.status === ITEM_STATUS.archived,
    }));
  };

  router.guarded({
    method: 'GET',
    url: '/api/academic/subjects/:id/syllabus',
    permission: 'catalogue.read',
    params: SubjectParams,
    response: Syllabus,
    handler: async ({ params }) => {
      const subject = await db
        .selectFrom('subjects')
        .select('id')
        .where('id', '=', params.id)
        .executeTakeFirst();
      if (!subject) throw new HttpError(404, 'not_found', 'There is no such subject.');
      return { dishes: await syllabusOf(subject.id) };
    },
  });

  // Replaced as a whole. An archived dish stays only if it was already there.
  router.guarded({
    method: 'PUT',
    url: '/api/academic/subjects/:id/syllabus',
    permission: 'academic.manage',
    params: SubjectParams,
    body: z.object({
      dishIds: z
        .array(z.uuid())
        .max(500)
        .refine((list) => new Set(list).size === list.length, 'A dish is listed twice'),
      /** The list as the principal read it, in order (audit A64): one changed since is not undone. */
      was: z.array(z.uuid()).max(500).optional(),
    }),
    response: z.object({ ok: z.literal(true) }),
    handler: async ({ user, params, body, req }) => {
      await db.transaction().execute(async (trx) => {
        const subject = await trx
          .selectFrom('subjects')
          .select('id')
          .where('id', '=', params.id)
          .forUpdate()
          .executeTakeFirst();
        if (!subject) throw new HttpError(404, 'not_found', 'There is no such subject.');
        const before = await trx
          .selectFrom('syllabus_items')
          .select('dish_id')
          .where('subject_id', '=', subject.id)
          .orderBy('position')
          .execute();
        if (body.was && body.was.join() !== before.map((r) => r.dish_id).join())
          throw new HttpError(
            409,
            'stale',
            'Someone else changed this syllabus while you had it open. Save again to put your list in its place, or close it and open it again to see theirs.',
          );
        const had = new Set(before.map((r) => r.dish_id));
        if (body.dishIds.length > 0) {
          const dishes = await trx
            .selectFrom('dishes')
            .select(['id', 'name', 'status'])
            .where('id', 'in', body.dishIds)
            .execute();
          if (dishes.length !== body.dishIds.length)
            throw dishIssue('A dish on the list is not in the catalogue.');
          const archived = dishes.find((d) => d.status === ITEM_STATUS.archived && !had.has(d.id));
          if (archived) throw dishIssue(`“${archived.name}” is archived. Choose another dish.`);
        }
        await trx.deleteFrom('syllabus_items').where('subject_id', '=', subject.id).execute();
        if (body.dishIds.length > 0) {
          await trx
            .insertInto('syllabus_items')
            .values(
              body.dishIds.map((dishId, position) => ({
                subject_id: subject.id,
                dish_id: dishId,
                position,
              })),
            )
            .execute();
        }
        await writeAudit(trx, {
          actorId: user.id,
          action: 'syllabus.updated',
          entityType: 'subject',
          entityId: subject.id,
          before: { dishIds: before.map((r) => r.dish_id) },
          after: { dishIds: body.dishIds },
          requestId: req.id,
        });
      });
      return { ok: true as const };
    },
  });

  // Taking a teacher off a batch closes their membership; the history stays.
  router.guarded({
    method: 'POST',
    url: '/api/academic/batches/:id/faculty/:userId/remove',
    permission: 'academic.manage',
    params: z.object({ id: z.uuid(), userId: z.uuid() }),
    response: z.object({ ok: z.literal(true) }),
    handler: async ({ user, params, req }) => {
      await db.transaction().execute(async (trx) => {
        const closed = await trx
          .updateTable('batch_members')
          .set({ left_on: await collegeToday(trx) })
          .where('batch_id', '=', params.id)
          .where('user_id', '=', params.userId)
          .where('member_kind', '=', 'faculty')
          .where('left_on', 'is', null)
          .returning('id')
          .executeTakeFirst();
        if (!closed)
          throw new HttpError(404, 'not_found', 'This person does not teach this batch.');
        await writeAudit(trx, {
          actorId: user.id,
          action: 'faculty.removed',
          entityType: 'batch',
          entityId: params.id,
          after: { userId: params.userId },
          requestId: req.id,
        });
      });
      return { ok: true as const };
    },
  });
}

const semesterIssue = (max: number) =>
  new HttpError(400, 'invalid_request', `This programme has ${max} semesters.`, [
    { path: 'semesterNo', message: `Choose a semester from 1 to ${max}.` },
  ]);

/** A semester must exist in its programme: 1 to the programme's number of semesters. */
export async function checkSemester(db: Db, programmeId: string, semesterNo: number) {
  const programme = await db
    .selectFrom('programmes')
    .select('duration_semesters')
    .where('id', '=', programmeId)
    .where('status', '=', 'active')
    .executeTakeFirst();
  if (!programme) throw new HttpError(404, 'not_found', 'There is no such programme.');
  if (semesterNo > programme.duration_semesters) throw semesterIssue(programme.duration_semesters);
}

const endsTooEarly = () =>
  new HttpError(400, 'invalid_request', 'The course ends before the batch starts.', [
    { path: 'courseEndsOn', message: 'The course ends before the batch starts.' },
  ]);

/**
 * A practical belongs to the semester whose dates hold its day: after a semester's dates are set
 * or changed, the batch's practicals on those dates are filed under it, and its practicals now
 * outside them are not. Sheets already made keep the semester they were made in.
 */
async function refile(db: Db, termId: string, batchId: string, startsOn: string, endsOn: string) {
  await db
    .updateTable('activity_sessions')
    .set({ term_id: null })
    .where('term_id', '=', termId)
    .where((eb) => eb.or([eb('scheduled_on', '<', startsOn), eb('scheduled_on', '>', endsOn)]))
    .execute();
  // Every practical of the batch with no semester goes to whichever of its semesters holds the day,
  // so one taken out of this semester lands in a neighbour whose dates cover it.
  // Semesters written before overlaps were refused may share a day: the later one has it, as the
  // planner decides (audit A29).
  await sql`
    update activity_sessions s set term_id = (
      select t.id from terms t
      where t.batch_id = s.batch_id and s.scheduled_on between t.starts_on and t.ends_on
      order by t.starts_on desc limit 1)
    where s.batch_id = ${batchId} and s.term_id is null
      and exists (select 1 from terms t
        where t.batch_id = s.batch_id and s.scheduled_on between t.starts_on and t.ends_on)`.execute(
    db,
  );
}

/**
 * A day belongs to one semester (audit A29): dates sharing a day with another semester of the
 * batch are refused, so a practical and its sheets never get an arbitrary one. The caller holds
 * the batch's row, so two semesters dated at once cannot both pass.
 */
async function refuseOverlap(
  db: Db,
  batchId: string,
  startsOn: string,
  endsOn: string,
  exceptId?: string,
): Promise<void> {
  const other = await db
    .selectFrom('terms')
    .select(['semester_no', 'starts_on', 'ends_on'])
    .where('batch_id', '=', batchId)
    .where('starts_on', '<=', endsOn)
    .where('ends_on', '>=', startsOn)
    .$if(exceptId !== undefined, (q) => q.where('id', '!=', exceptId ?? ''))
    .orderBy('starts_on')
    .executeTakeFirst();
  if (!other) return;
  const message = `Semester ${other.semester_no} runs from ${other.starts_on} to ${other.ends_on}, and a day belongs to one semester. Start a semester the day after the one before ends.`;
  throw new HttpError(400, 'invalid_request', message, [
    { path: other.starts_on <= startsOn ? 'startsOn' : 'endsOn', message },
  ]);
}

/**
 * A new course end that puts the batch's students within the erasure warning, or past their
 * erasure, is refused unless the principal says yes knowing it: a typo there would erase records.
 */
async function checkRetention(db: Db, batchId: string, courseEndsOn: string, confirmed: boolean) {
  const day = await erasureNear(db, courseEndsOn);
  if (!day || confirmed) return;
  const students = await db
    .selectFrom('batch_members')
    .select((eb) => eb.fn.count<string>('user_id').distinct().as('n'))
    .where('batch_id', '=', batchId)
    .where('member_kind', '=', 'student')
    .executeTakeFirst();
  const n = Number(students?.n ?? 0);
  if (n === 0) return;
  throw new HttpError(
    409,
    'confirm_retention',
    `With this course end, the records of ${n} ${n === 1 ? 'student' : 'students'} are erased on ${day}, and they are warned now. Check the date; if it is right, confirm it.`,
    [
      {
        path: 'courseEndsOn',
        message: `Records of ${n} ${n === 1 ? 'student' : 'students'} would be erased on ${day}.`,
      },
    ],
  );
}

const Id = z.object({ id: z.uuid() });
const Ok = z.object({ ok: z.literal(true) });
const ok = { ok: true as const };
const nothingToChange = () => new HttpError(400, 'invalid_request', 'Nothing to change.');
const inUse = (message: string) => new HttpError(409, 'in_use', message);

async function changed(
  db: Db,
  user: RequestUser,
  action: string,
  entityType: string,
  entityId: string,
  before: JsonObject | undefined,
  after: JsonObject | undefined,
  requestId: string,
) {
  await writeAudit(db, {
    actorId: user.id,
    action,
    entityType,
    entityId,
    ...(before ? { before } : {}),
    ...(after ? { after } : {}),
    requestId,
  });
}

/**
 * Corrections and removal (Kishan, 15 Dec 2026: one typo used to be permanent). Removing a
 * programme, batch or subject archives it, so practicals and records that name it keep it; a
 * semester's dates are deleted only while no practical uses them.
 */
function registerChanges(router: Router, db: Db): void {
  router.guarded({
    method: 'PATCH',
    url: '/api/academic/programmes/:id',
    permission: 'academic.manage',
    params: Id,
    body: z
      .object({
        name: z.string().trim().min(1).max(120),
        code: Code,
        durationSemesters: Semester,
      })
      .partial(),
    response: Ok,
    handler: async ({ user, params, body, req }) =>
      db.transaction().execute(async (trx) => {
        const before = await trx
          .selectFrom('programmes')
          .select(['id', 'name', 'code', 'duration_semesters'])
          .where('id', '=', params.id)
          .where('status', '=', 'active')
          .executeTakeFirst();
        if (!before) throw new HttpError(404, 'not_found', 'There is no such programme.');
        if (Object.keys(body).length === 0) throw nothingToChange();
        if (body.durationSemesters !== undefined) {
          // Fewer semesters than a subject or a batch's semester already uses is refused.
          const [subject, term] = await Promise.all([
            trx
              .selectFrom('subjects')
              .select((eb) => eb.fn.max('semester_no').as('n'))
              .where('programme_id', '=', params.id)
              .where('status', '=', 'active')
              .executeTakeFirst(),
            trx
              .selectFrom('terms')
              .innerJoin('batches', 'batches.id', 'terms.batch_id')
              .select((eb) => eb.fn.max('terms.semester_no').as('n'))
              .where('batches.programme_id', '=', params.id)
              .executeTakeFirst(),
          ]);
          const used = Math.max(subject?.n ?? 0, term?.n ?? 0);
          if (body.durationSemesters < used)
            throw new HttpError(400, 'invalid_request', 'Semesters in use.', [
              {
                path: 'durationSemesters',
                message: `Semester ${used} is in use by a subject or a batch: keep at least ${used}.`,
              },
            ]);
        }
        const asShown = body.code === before.code.toUpperCase();
        const code = asShown
          ? await codeToKeep(trx, 'programmes', params.id, before.code)
          : body.code;
        if (code !== undefined && !asShown)
          await refuseTakenCode(
            trx,
            'A programme, perhaps one removed earlier, already has this code.',
            code,
            params.id,
          );
        await unique(
          trx
            .updateTable('programmes')
            .set({
              ...(body.name !== undefined ? { name: body.name } : {}),
              ...(code !== undefined ? { code } : {}),
              ...(body.durationSemesters !== undefined
                ? { duration_semesters: body.durationSemesters }
                : {}),
            })
            .where('id', '=', params.id)
            .execute(),
          'A programme, perhaps one removed earlier, already has this code.',
          'code',
        );
        await changed(
          trx,
          user,
          'programme.updated',
          'programme',
          params.id,
          {
            name: before.name,
            code: before.code,
            durationSemesters: before.duration_semesters,
          },
          body,
          req.id,
        );
        return ok;
      }),
  });

  router.guarded({
    method: 'POST',
    url: '/api/academic/programmes/:id/archive',
    permission: 'academic.manage',
    params: Id,
    response: Ok,
    handler: async ({ user, params, req }) =>
      db.transaction().execute(async (trx) => {
        const batch = await trx
          .selectFrom('batches')
          .select('id')
          .where('programme_id', '=', params.id)
          .where('status', '=', 'active')
          .executeTakeFirst();
        if (batch) throw inUse('Remove the programme’s batches first.');
        const row = await trx
          .updateTable('programmes')
          .set({ status: 'archived' })
          .where('id', '=', params.id)
          .where('status', '=', 'active')
          .returning('id')
          .executeTakeFirst();
        if (!row) throw new HttpError(404, 'not_found', 'There is no such programme.');
        const subjects = await trx
          .updateTable('subjects')
          .set({ status: 'archived' })
          .where('programme_id', '=', params.id)
          .where('status', '=', 'active')
          .returning('id')
          .execute();
        await changed(
          trx,
          user,
          'programme.archived',
          'programme',
          params.id,
          undefined,
          { subjectIds: subjects.map((x) => x.id) },
          req.id,
        );
        return ok;
      }),
  });

  router.guarded({
    method: 'PATCH',
    url: '/api/academic/batches/:id',
    permission: 'academic.manage',
    params: Id,
    body: z
      .object({
        name: z.string().trim().min(1).max(80),
        startYear: z.number().int().min(2000).max(2100),
        // The course end decides how long records are kept (DATA_MODEL section 8): audited.
        courseEndsOn: Day,
        /** Yes to a course end that brings students' records near their erasure. */
        confirmRetention: z.literal(true),
      })
      .partial(),
    response: Ok,
    handler: async ({ user, params, body, req }) =>
      db.transaction().execute(async (trx) => {
        const before = await trx
          .selectFrom('batches')
          .select(['name', 'start_year', 'course_ends_on'])
          .where('id', '=', params.id)
          .where('status', '=', 'active')
          .executeTakeFirst();
        if (!before) throw new HttpError(404, 'not_found', 'There is no such batch.');
        const { confirmRetention, ...change } = body;
        if (Object.keys(change).length === 0) throw nothingToChange();
        const startYear = change.startYear ?? before.start_year;
        const endsOn = change.courseEndsOn ?? before.course_ends_on;
        if (endsOn < `${startYear}-01-01`) throw endsTooEarly();
        if (change.courseEndsOn !== undefined && change.courseEndsOn !== before.course_ends_on) {
          // The course end decides when students' records are erased (worker/retention.ts).
          requireRecentCheck(user);
          await checkRetention(trx, params.id, change.courseEndsOn, confirmRetention === true);
        }
        await unique(
          trx
            .updateTable('batches')
            .set({
              ...(change.name !== undefined ? { name: change.name } : {}),
              ...(change.startYear !== undefined ? { start_year: change.startYear } : {}),
              ...(change.courseEndsOn !== undefined ? { course_ends_on: change.courseEndsOn } : {}),
            })
            .where('id', '=', params.id)
            .execute(),
          'A batch of this programme, perhaps one removed earlier, already has this name.',
          'name',
        );
        await changed(
          trx,
          user,
          'batch.updated',
          'batch',
          params.id,
          {
            name: before.name,
            startYear: before.start_year,
            courseEndsOn: before.course_ends_on,
          },
          change,
          req.id,
        );
        return ok;
      }),
  });

  router.guarded({
    method: 'POST',
    url: '/api/academic/batches/:id/archive',
    permission: 'academic.manage',
    params: Id,
    response: Ok,
    handler: async ({ user, params, req }) => {
      const cancelled = await db.transaction().execute(async (trx) => {
        const student = await trx
          .selectFrom('batch_members')
          .select('id')
          .where('batch_id', '=', params.id)
          .where('member_kind', '=', 'student')
          .where('left_on', 'is', null)
          .executeTakeFirst();
        if (student) throw inUse('Move its students to another batch first.');
        const row = await trx
          .updateTable('batches')
          .set({ status: 'archived' })
          .where('id', '=', params.id)
          .where('status', '=', 'active')
          .returning('id')
          .executeTakeFirst();
        if (!row) throw new HttpError(404, 'not_found', 'There is no such batch.');
        // Its teachers stop teaching it; the history stays.
        await trx
          .updateTable('batch_members')
          .set({ left_on: await collegeToday(trx) })
          .where('batch_id', '=', params.id)
          .where('left_on', 'is', null)
          .execute();
        // Its practicals still to come are cancelled, as a planner would: they would hold labs and
        // count in the stores' estimate with no teacher left to cancel them (audit A58).
        const sessions = await trx
          .selectFrom('activity_sessions')
          .select(['id', 'status'])
          .where('batch_id', '=', params.id)
          .where('status', '!=', SESSION_STATUS.archived)
          .where('starts_at', '>', sql<Date>`now()`)
          .forUpdate()
          .execute();
        for (const s of sessions)
          await recordStatus(trx, {
            entityType: 'activity_session',
            entityId: s.id,
            from: s.status,
            to: SESSION_STATUS.archived,
            actorId: user.id,
            reason: 'batch_removed',
          });
        if (sessions.length > 0) {
          const ids = sessions.map((s) => s.id);
          await trx
            .updateTable('activity_sessions')
            .set({ status: SESSION_STATUS.archived })
            .where('id', 'in', ids)
            .execute();
          await trx
            .updateTable('attendance_windows')
            .set({ closed_at: new Date(), secret_encrypted: null })
            .where('session_id', 'in', ids)
            .where('closed_at', 'is', null)
            .execute();
        }
        await changed(
          trx,
          user,
          'batch.archived',
          'batch',
          params.id,
          undefined,
          sessions.length > 0 ? { cancelledSessionIds: sessions.map((s) => s.id) } : undefined,
          req.id,
        );
        return sessions;
      });
      for (const s of cancelled) await syncAfter(db, await teamsOf(db, s.id));
      return ok;
    },
  });

  router.guarded({
    method: 'PATCH',
    url: '/api/academic/terms/:id',
    permission: 'academic.manage',
    params: Id,
    body: z.object({ startsOn: Day, endsOn: Day }).partial(),
    response: Ok,
    handler: async ({ user, params, body, req }) =>
      db.transaction().execute(async (trx) => {
        const found = await trx
          .selectFrom('terms')
          .select('batch_id')
          .where('id', '=', params.id)
          .executeTakeFirst();
        if (!found) throw new HttpError(404, 'not_found', 'There is no such semester.');
        // The batch's row first, as adding a semester takes it, then this semester's dates.
        await trx
          .selectFrom('batches')
          .select('id')
          .where('id', '=', found.batch_id)
          .forUpdate()
          .execute();
        const before = await trx
          .selectFrom('terms')
          .select(['starts_on', 'ends_on'])
          .where('id', '=', params.id)
          .executeTakeFirst();
        if (!before) throw new HttpError(404, 'not_found', 'There is no such semester.');
        const startsOn = body.startsOn ?? before.starts_on;
        const endsOn = body.endsOn ?? before.ends_on;
        if (endsOn <= startsOn)
          throw new HttpError(400, 'invalid_request', 'Ends after it starts.', [
            { path: 'endsOn', message: 'Ends after it starts.' },
          ]);
        await refuseOverlap(trx, found.batch_id, startsOn, endsOn, params.id);
        const term = await trx
          .updateTable('terms')
          .set({ starts_on: startsOn, ends_on: endsOn })
          .where('id', '=', params.id)
          .returning(['id', 'batch_id'])
          .executeTakeFirstOrThrow();
        await refile(trx, term.id, term.batch_id, startsOn, endsOn);
        await changed(
          trx,
          user,
          'term.updated',
          'term',
          params.id,
          { startsOn: before.starts_on, endsOn: before.ends_on },
          { startsOn, endsOn },
          req.id,
        );
        return ok;
      }),
  });

  router.guarded({
    method: 'POST',
    url: '/api/academic/terms/:id/remove',
    permission: 'academic.manage',
    params: Id,
    response: Ok,
    handler: async ({ user, params, req }) =>
      db.transaction().execute(async (trx) => {
        const used = await trx
          .selectFrom('activity_sessions')
          .select('id')
          .where('term_id', '=', params.id)
          .executeTakeFirst();
        if (used) throw inUse('Practicals belong to this semester: change its dates instead.');
        const row = await trx
          .deleteFrom('terms')
          .where('id', '=', params.id)
          .returning(['batch_id', 'semester_no', 'starts_on', 'ends_on'])
          .executeTakeFirst();
        if (!row) throw new HttpError(404, 'not_found', 'There is no such semester.');
        await changed(
          trx,
          user,
          'term.removed',
          'term',
          params.id,
          {
            batchId: row.batch_id,
            semesterNo: row.semester_no,
            startsOn: row.starts_on,
            endsOn: row.ends_on,
          },
          undefined,
          req.id,
        );
        return ok;
      }),
  });

  router.guarded({
    method: 'PATCH',
    url: '/api/academic/subjects/:id',
    permission: 'academic.manage',
    params: Id,
    body: z
      .object({ name: z.string().trim().min(1).max(120), code: Code, semesterNo: Semester })
      .partial(),
    response: Ok,
    handler: async ({ user, params, body, req }) =>
      db.transaction().execute(async (trx) => {
        const before = await trx
          .selectFrom('subjects')
          .select(['programme_id', 'name', 'code', 'semester_no'])
          .where('id', '=', params.id)
          .where('status', '=', 'active')
          .executeTakeFirst();
        if (!before) throw new HttpError(404, 'not_found', 'There is no such subject.');
        if (Object.keys(body).length === 0) throw nothingToChange();
        if (body.semesterNo !== undefined)
          await checkSemester(trx, before.programme_id, body.semesterNo);
        const asShown = body.code === before.code.toUpperCase();
        const code = asShown
          ? await codeToKeep(trx, 'subjects', params.id, before.code)
          : body.code;
        if (code !== undefined && !asShown)
          await refuseTakenCode(
            trx,
            'A subject of this programme, perhaps one removed earlier, already has this code.',
            code,
            params.id,
            before.programme_id,
          );
        await unique(
          trx
            .updateTable('subjects')
            .set({
              ...(body.name !== undefined ? { name: body.name } : {}),
              ...(code !== undefined ? { code } : {}),
              ...(body.semesterNo !== undefined ? { semester_no: body.semesterNo } : {}),
            })
            .where('id', '=', params.id)
            .execute(),
          'A subject of this programme, perhaps one removed earlier, already has this code.',
          'code',
        );
        await changed(
          trx,
          user,
          'subject.updated',
          'subject',
          params.id,
          { name: before.name, code: before.code, semesterNo: before.semester_no },
          body,
          req.id,
        );
        return ok;
      }),
  });

  router.guarded({
    method: 'POST',
    url: '/api/academic/subjects/:id/archive',
    permission: 'academic.manage',
    params: Id,
    response: Ok,
    handler: async ({ user, params, req }) =>
      db.transaction().execute(async (trx) => {
        const row = await trx
          .updateTable('subjects')
          .set({ status: 'archived' })
          .where('id', '=', params.id)
          .where('status', '=', 'active')
          .returning('id')
          .executeTakeFirst();
        if (!row) throw new HttpError(404, 'not_found', 'There is no such subject.');
        await changed(
          trx,
          user,
          'subject.archived',
          'subject',
          params.id,
          undefined,
          undefined,
          req.id,
        );
        return ok;
      }),
  });
}
