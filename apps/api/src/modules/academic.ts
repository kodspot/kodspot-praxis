// The college's academic structure (J1): programmes, batches, terms, subjects, and who teaches
// which batch. Everyone with academic.read sees it; academic.manage changes it.
import { writeAudit, type Db, type JsonObject } from '@praxis/db';
import { can, ITEM_STATUS, setResourceRule, type RequestUser } from '@praxis/shared';
import { z } from 'zod';
import { HttpError, type Router } from '../routes.ts';
import { collegeToday } from '../people.ts';

// A professor sees the batches they teach; academic.manage (the principal) sees every batch.
setResourceRule(
  'academic.read',
  (user, batch) =>
    user.permissions.has('academic.manage') ||
    (Array.isArray(batch.facultyIds) && batch.facultyIds.includes(user.id)),
);

const Code = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9-]{1,20}$/, 'Letters, digits and dashes, up to 20');
const Semester = z.number().int().min(1).max(12);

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
          'A programme already has this code.',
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
      courseEndsOn: z.iso.date(),
    }),
    response: Created,
    handler: async ({ user, body, req }) =>
      db.transaction().execute(async (trx) => {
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
          'This programme already has a batch with this name.',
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
        startsOn: z.iso.date(),
        endsOn: z.iso.date(),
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
          'This programme already has a subject with this code.',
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
        await unique(
          trx
            .updateTable('programmes')
            .set({
              ...(body.name !== undefined ? { name: body.name } : {}),
              ...(body.code !== undefined ? { code: body.code } : {}),
              ...(body.durationSemesters !== undefined
                ? { duration_semesters: body.durationSemesters }
                : {}),
            })
            .where('id', '=', params.id)
            .execute(),
          'A programme already has this code.',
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
        await trx
          .updateTable('subjects')
          .set({ status: 'archived' })
          .where('programme_id', '=', params.id)
          .execute();
        await changed(
          trx,
          user,
          'programme.archived',
          'programme',
          params.id,
          undefined,
          undefined,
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
        courseEndsOn: z.iso.date(),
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
        if (Object.keys(body).length === 0) throw nothingToChange();
        await unique(
          trx
            .updateTable('batches')
            .set({
              ...(body.name !== undefined ? { name: body.name } : {}),
              ...(body.startYear !== undefined ? { start_year: body.startYear } : {}),
              ...(body.courseEndsOn !== undefined ? { course_ends_on: body.courseEndsOn } : {}),
            })
            .where('id', '=', params.id)
            .execute(),
          'This programme already has a batch with this name.',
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
          body,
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
    handler: async ({ user, params, req }) =>
      db.transaction().execute(async (trx) => {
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
        await changed(
          trx,
          user,
          'batch.archived',
          'batch',
          params.id,
          undefined,
          undefined,
          req.id,
        );
        return ok;
      }),
  });

  router.guarded({
    method: 'PATCH',
    url: '/api/academic/terms/:id',
    permission: 'academic.manage',
    params: Id,
    body: z.object({ startsOn: z.iso.date(), endsOn: z.iso.date() }).partial(),
    response: Ok,
    handler: async ({ user, params, body, req }) =>
      db.transaction().execute(async (trx) => {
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
        await trx
          .updateTable('terms')
          .set({ starts_on: startsOn, ends_on: endsOn })
          .where('id', '=', params.id)
          .execute();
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
          .returning(['batch_id', 'semester_no'])
          .executeTakeFirst();
        if (!row) throw new HttpError(404, 'not_found', 'There is no such semester.');
        await changed(
          trx,
          user,
          'term.removed',
          'term',
          params.id,
          { batchId: row.batch_id, semesterNo: row.semester_no },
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
        await unique(
          trx
            .updateTable('subjects')
            .set({
              ...(body.name !== undefined ? { name: body.name } : {}),
              ...(body.code !== undefined ? { code: body.code } : {}),
              ...(body.semesterNo !== undefined ? { semester_no: body.semesterNo } : {}),
            })
            .where('id', '=', params.id)
            .execute(),
          'This programme already has a subject with this code.',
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
