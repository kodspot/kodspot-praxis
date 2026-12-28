// Review and marking (J7). A professor works through the submitted records of the batches they
// teach: a rating, marks out of the college's maximum, the chef's feedback and a sign-off, or a
// return to the student with a note. Changing a signed-off review needs a fresh passkey or code
// check and a reason (J7.5). What students see of their reviews is the principal's setting, applied
// here, in the API (J7.3). Each person's inbox lives here too.
import { recordStatus, sql, writeAudit, type Db } from '@praxis/db';
import {
  ASSESSMENT_STATUS,
  can,
  RECORD_STATUS,
  SESSION_STATUS,
  setResourceRule,
  type RequestUser,
} from '@praxis/shared';
import { z } from 'zod';
import { STRONG_AUTH_WINDOW_MS } from '@praxis/auth';
import { HttpError, type Router } from '../routes.ts';
import { setSettings, setting } from '../settings.ts';
import { syncAfter } from '../stock-usage.ts';
import { batchMembers } from './sessions.ts';

setResourceRule(
  'records.review',
  (user, record) =>
    user.permissions.has('academic.manage') ||
    (Array.isArray(record.facultyIds) && record.facultyIds.includes(user.id)),
);

const PAGE = 50;
const INBOX_PAGE = 30;
const IdParams = z.object({ id: z.uuid() });
const notFound = () => new HttpError(404, 'not_found', 'There is no such record.');
const invalid = (path: string, message: string) =>
  new HttpError(400, 'invalid_request', message, [{ path, message }]);
const num = (value: string | number | null) => (value === null ? null : Number(value));

/** A review as its reader may see it. For the student, hidden parts are absent, not empty. */
export const ReviewView = z.object({
  status: z.enum(['draft', 'signed_off']),
  rating: z.number().int().nullable().optional(),
  marksAwarded: z.number().nullable().optional(),
  marksMax: z.number().nullable().optional(),
  feedback: z.string(),
  signedOffAt: z.string().nullable(),
  signoffName: z.string().nullable(),
  version: z.number(),
});
type Review = z.input<typeof ReviewView>;

/** What a student may see of a signed-off review: the college can hide each, or mark nothing (J7.3, J7.4). */
export async function studentSees(db: Db): Promise<{ rating: boolean; marks: boolean }> {
  const [enabled, showRating, showMarks] = await Promise.all([
    setting(db, 'marking.enabled'),
    setting(db, 'marking.show_rating'),
    setting(db, 'marking.show_marks'),
  ]);
  return { rating: enabled && showRating, marks: enabled && showMarks };
}

/**
 * The review of a record for whoever reads it. Staff see all of it, drafts too. The student sees
 * only a signed-off review, without the rating or the marks when the college hides them or marking
 * is off (J7.3, J7.4).
 */
export async function reviewOf(
  db: Db,
  recordId: string,
  forStudent: boolean,
): Promise<Review | null> {
  const a = await db
    .selectFrom('assessments')
    .selectAll()
    .where('record_id', '=', recordId)
    .executeTakeFirst();
  if (!a) return null;
  if (forStudent && a.status !== ASSESSMENT_STATUS.signedOff) return null;
  const sees = forStudent ? await studentSees(db) : { rating: true, marks: true };
  return {
    status: a.status === ASSESSMENT_STATUS.signedOff ? 'signed_off' : 'draft',
    feedback: a.feedback,
    signedOffAt: a.signed_off_at?.toISOString() ?? null,
    signoffName: a.signoff_name,
    version: a.version,
    ...(sees.rating ? { rating: a.rating } : {}),
    ...(sees.marks ? { marksAwarded: num(a.marks_awarded), marksMax: num(a.marks_max) } : {}),
  };
}

/** A record as review needs it, or a 404 for anyone who may not review it (J7.6). */
async function forReview(db: Db, user: RequestUser, id: string) {
  const record = await db
    .selectFrom('work_records as r')
    .innerJoin('activity_sessions as s', 's.id', 'r.session_id')
    .select([
      'r.id',
      'r.student_id',
      'r.session_id',
      'r.status',
      'r.dish_name',
      'r.return_note',
      'r.returned_at',
      's.batch_id',
    ])
    .where('r.id', '=', id)
    .executeTakeFirst();
  if (!record) throw notFound();
  const { facultyIds } = await batchMembers(db, record.batch_id);
  if (!can(user, 'records.review', { studentId: record.student_id, facultyIds })) throw notFound();
  return record;
}

async function marking(db: Db) {
  const [enabled, marksMax] = await Promise.all([
    setting(db, 'marking.enabled'),
    setting(db, 'marking.marks_max'),
  ]);
  return { enabled, marksMax };
}

const Marks = z.object({
  rating: z.number().int().min(1).max(5).nullable().default(null),
  marksAwarded: z.number().min(0).max(1000).multipleOf(0.5).nullable().default(null),
  feedback: z.string().trim().max(4000).default(''),
  /** The review's version the panel started from; null when it showed none (audit A25). Left out,
   * not checked: an app from before it sends none. */
  version: z.number().int().min(1).nullable().optional(),
});
type MarksInput = z.infer<typeof Marks>;
type Stored = {
  id: string;
  version: number;
  rating: number | null;
  marks_awarded: string | number | null;
  marks_max: string | number | null;
};

/** A save from an older copy of the review than the one stored is refused (audit A25). */
function checkVersion(body: MarksInput, old: Stored | undefined) {
  if (body.version === undefined) return;
  if ((old?.version ?? null) !== body.version)
    throw new HttpError(
      409,
      'stale',
      'Someone changed this review since you opened it. Here it is as it is now.',
    );
}

/**
 * Marks within the college's rules: none while marking is off (J7.4), never over the maximum. A
 * review already marked keeps the scale it was marked on, and keeps its rating and marks while
 * marking is off (audit A9): today's settings never rewrite an earlier mark. Signing a draft off
 * with marking off stores none: whoever signs does not see the marks the draft holds.
 */
async function checkMarks(db: Db, body: MarksInput, old: Stored | undefined, signOff = false) {
  const rules = await marking(db);
  if (!rules.enabled) {
    if (body.rating !== null) throw invalid('rating', 'Marking is off: give feedback only.');
    if (body.marksAwarded !== null)
      throw invalid('marksAwarded', 'Marking is off: give feedback only.');
    if (signOff) return { rating: null, marksAwarded: null, marksMax: null };
    return {
      rating: old?.rating ?? null,
      marksAwarded: num(old?.marks_awarded ?? null),
      marksMax: num(old?.marks_max ?? null),
    };
  }
  const scale = num(old?.marks_max ?? null) ?? rules.marksMax;
  if (body.marksAwarded !== null && body.marksAwarded > scale)
    throw invalid('marksAwarded', `Marks go up to ${scale}.`);
  return {
    rating: body.rating,
    marksAwarded: body.marksAwarded,
    marksMax: body.marksAwarded === null ? null : scale,
  };
}

/** What the audit log keeps of a review: values only, never a name (PRIVACY.md section 7). */
const snapshot = (a: {
  rating: number | null;
  marks_awarded: string | number | null;
  marks_max: string | number | null;
  feedback: string;
  signed_off_at?: Date | null;
}) => ({
  rating: a.rating,
  marksAwarded: num(a.marks_awarded),
  marksMax: num(a.marks_max),
  feedback: a.feedback,
  ...(a.signed_off_at === undefined ? {} : { signedOffAt: a.signed_off_at?.toISOString() ?? null }),
});

/**
 * Signing marks off needs the professor to have confirmed it is them (a passkey, which is their
 * fingerprint, face or screen lock, or an authenticator code): once when marking starts, then again
 * only after 10 minutes without a sign-off, and at least every 2 hours (ADR-0018). Someone at an
 * unattended screen cannot sign off; a professor marking a class is asked once.
 */
async function markingConfirmed(db: Db, user: RequestUser): Promise<boolean> {
  const checkedAt = user.strongAuthAt?.getTime() ?? 0;
  const now = Date.now();
  if (now - checkedAt < STRONG_AUTH_WINDOW_MS) return true;
  if (!user.strongAuthAt || now - checkedAt >= MARKING_RUN_MS) return false;
  const recent = await db
    .selectFrom('assessments')
    .select('id')
    .where('assessor_id', '=', user.id)
    .where('signed_off_at', '>', new Date(now - STRONG_AUTH_WINDOW_MS))
    .where('signed_off_at', '>', user.strongAuthAt)
    .limit(1)
    .executeTakeFirst();
  return recent !== undefined;
}
const MARKING_RUN_MS = 2 * 60 * 60_000;

async function notify(
  trx: Db,
  entry: {
    userId: string;
    type: 'record_reviewed' | 'record_returned';
    title: string;
    body: string;
    recordId: string;
  },
) {
  await trx
    .insertInto('notifications')
    .values({
      user_id: entry.userId,
      type: entry.type,
      title: entry.title.slice(0, 200),
      body: entry.body.slice(0, 2000),
      link: `/records/${entry.recordId}`,
    })
    .execute();
}

/** "<instant>|<id>" of the last row of the page before. Both halves checked, as in sessions.ts. */
const Cursor = z
  .string()
  .max(100)
  .transform((value, ctx) => {
    const [at = '', id = ''] = value.split('|');
    if (
      !z.iso.datetime().safeParse(at).success ||
      !(at >= '2000-01-01T00:00:00.000Z' && at < '2101-01-02T00:00:00.000Z') ||
      Number.isNaN(Date.parse(at)) ||
      !z.uuid().safeParse(id).success
    ) {
      ctx.addIssue({ code: 'custom', message: 'Not a position in this list' });
      return z.NEVER;
    }
    return { at: new Date(at), id };
  });
// The queue's filter lists (SECURITY.md section 6: staff lists are capped). Past it, the screen says so.
const FILTER_CAP = 500;

export function registerMarking(router: Router, db: Db): void {
  // The queue (J7.1): records waiting for review, or reviewed, of the batches this person teaches.
  router.guarded({
    method: 'GET',
    url: '/api/reviews',
    permission: 'records.review',
    query: z.object({
      status: z.enum(['to_review', 'reviewed']).default('to_review'),
      sessionId: z.uuid().optional(),
      dishId: z.uuid().optional(),
      studentId: z.uuid().optional(),
      cursor: Cursor.optional(),
    }),
    response: z.object({
      items: z.array(
        z.object({
          id: z.string(),
          studentId: z.string(),
          studentName: z.string(),
          urn: z.string().nullable(),
          dishName: z.string(),
          sessionId: z.string(),
          scheduledOn: z.string(),
          sheetNo: z.number(),
          submittedAt: z.string().nullable(),
          isLate: z.boolean(),
          review: z
            .object({
              status: z.string(),
              rating: z.number().nullable(),
              marksAwarded: z.number().nullable(),
              marksMax: z.number().nullable(),
            })
            .nullable(),
        }),
      ),
      next: z.string().nullable(),
      marking: z.object({ enabled: z.boolean(), marksMax: z.number() }),
    }),
    handler: async ({ user, query }) => {
      const waiting = query.status === 'to_review';
      const rows = await scoped(db, user)
        .leftJoin('assessments as a', 'a.record_id', 'r.id')
        .innerJoin('users as u', 'u.id', 'r.student_id')
        .select([
          'r.id',
          'r.student_id',
          'u.name as student_name',
          'u.urn',
          'r.dish_name',
          'r.session_id',
          's.scheduled_on',
          'r.sheet_no',
          'r.submitted_at',
          'r.is_late',
          'a.status as review_status',
          'a.rating',
          'a.marks_awarded',
          'a.marks_max',
        ])
        .where('r.status', '=', waiting ? RECORD_STATUS.submitted : RECORD_STATUS.reviewed)
        .$if(query.sessionId !== undefined, (q) =>
          q.where('r.session_id', '=', query.sessionId ?? ''),
        )
        .$if(query.dishId !== undefined, (q) => q.where('r.dish_id', '=', query.dishId ?? ''))
        .$if(query.studentId !== undefined, (q) =>
          q.where('r.student_id', '=', query.studentId ?? ''),
        )
        // Waiting: the oldest first. Reviewed: the latest first.
        .$if(query.cursor !== undefined, (q) =>
          q.where(
            sql<boolean>`(r.submitted_at, r.id) ${sql.raw(waiting ? '>' : '<')} (${query.cursor?.at ?? null}, ${query.cursor?.id ?? null})`,
          ),
        )
        .orderBy('r.submitted_at', waiting ? 'asc' : 'desc')
        .orderBy('r.id', waiting ? 'asc' : 'desc')
        .limit(PAGE + 1)
        .execute();
      const page = rows.slice(0, PAGE);
      const last = page.at(-1);
      return {
        items: page.map((r) => ({
          id: r.id,
          studentId: r.student_id,
          studentName: r.student_name,
          urn: r.urn,
          dishName: r.dish_name,
          sessionId: r.session_id,
          scheduledOn: r.scheduled_on,
          sheetNo: r.sheet_no,
          submittedAt: r.submitted_at?.toISOString() ?? null,
          isLate: r.is_late,
          review: r.review_status
            ? {
                status: r.review_status,
                rating: r.rating,
                marksAwarded: num(r.marks_awarded),
                marksMax: num(r.marks_max),
              }
            : null,
        })),
        next:
          rows.length > PAGE && last?.submitted_at
            ? `${last.submitted_at.toISOString()}|${last.id}`
            : null,
        marking: await marking(db),
      };
    },
  });

  // What the queue can be filtered by: every session, dish and student with a record in it.
  router.guarded({
    method: 'GET',
    url: '/api/reviews/filters',
    permission: 'records.review',
    response: z.object({
      sessions: z.array(
        z.object({ id: z.string(), scheduledOn: z.string(), batchName: z.string() }),
      ),
      dishes: z.array(z.object({ id: z.string(), name: z.string() })),
      students: z.array(z.object({ id: z.string(), name: z.string() })),
      /** A list reached the cap: the latest sessions and the first names and dishes are listed. */
      capped: z.boolean(),
    }),
    handler: async ({ user }) => {
      const inQueue = () =>
        scoped(db, user).where('r.status', 'in', [RECORD_STATUS.submitted, RECORD_STATUS.reviewed]);
      const [sessions, dishes, students] = await Promise.all([
        inQueue()
          .innerJoin('batches as b', 'b.id', 's.batch_id')
          .select(['s.id', 's.scheduled_on', 'b.name'])
          .distinct()
          .orderBy('s.scheduled_on', 'desc')
          .limit(FILTER_CAP + 1)
          .execute(),
        inQueue()
          .select(['r.dish_id', 'r.dish_name'])
          .distinct()
          .orderBy('r.dish_name')
          .limit(FILTER_CAP + 1)
          .execute(),
        inQueue()
          .innerJoin('users as u', 'u.id', 'r.student_id')
          .select(['u.id', 'u.name'])
          .distinct()
          .orderBy('u.name')
          .limit(FILTER_CAP + 1)
          .execute(),
      ]);
      const capped = [sessions, dishes, students].some((list) => list.length > FILTER_CAP);
      return {
        capped,
        sessions: sessions.slice(0, FILTER_CAP).map((s) => ({
          id: s.id,
          scheduledOn: s.scheduled_on,
          batchName: s.name,
        })),
        // A dish renamed between sessions shows once per name it had.
        dishes: dishes.slice(0, FILTER_CAP).map((d) => ({ id: d.dish_id, name: d.dish_name })),
        students: students.slice(0, FILTER_CAP),
      };
    },
  });

  // The review of one record, for the review panel.
  router.guarded({
    method: 'GET',
    url: '/api/records/:id/review',
    permission: 'records.review',
    params: IdParams,
    response: z.object({
      review: ReviewView.nullable(),
      marking: z.object({ enabled: z.boolean(), marksMax: z.number() }),
      returnNote: z.string().nullable(),
      returnedAt: z.string().nullable(),
    }),
    handler: async ({ user, params }) => {
      const record = await forReview(db, user, params.id);
      return {
        review: await reviewOf(db, record.id, false),
        marking: await marking(db),
        returnNote: record.return_note,
        returnedAt: record.returned_at?.toISOString() ?? null,
      };
    },
  });

  // Saves a draft review, or signs it off (J7.2). Signing off needs the professor's confirmation
  // (markingConfirmed). A signed-off review changes only through /amend, with a fresh check.
  for (const signOff of [false, true])
    router.guarded({
      method: signOff ? 'POST' : 'PUT',
      url: signOff ? '/api/records/:id/review/sign-off' : '/api/records/:id/review',
      permission: 'records.review',
      params: IdParams,
      body: Marks,
      response: ReviewView,
      handler: async ({ user, params, body, req }) => {
        const record = await forReview(db, user, params.id);
        if (signOff && !(await markingConfirmed(db, user)))
          throw new HttpError(
            403,
            'recent_check_required',
            'Confirm with your passkey or authenticator code first.',
          );
        await db.transaction().execute(async (trx) => {
          const current = await trx
            .selectFrom('work_records')
            .select('status')
            .where('id', '=', record.id)
            .forUpdate()
            .executeTakeFirstOrThrow();
          if (current.status === RECORD_STATUS.draft)
            throw new HttpError(409, 'not_submitted', 'This record is not submitted yet.');
          const old = await trx
            .selectFrom('assessments')
            .select(['id', 'version', 'status', 'rating', 'marks_awarded', 'marks_max', 'feedback'])
            .where('record_id', '=', record.id)
            .forUpdate()
            .executeTakeFirst();
          if (old?.status === ASSESSMENT_STATUS.signedOff)
            throw new HttpError(
              409,
              'signed_off',
              'This review is signed off. Change it with a reason instead.',
            );
          checkVersion(body, old);
          const marks = await checkMarks(trx, body, old, signOff);
          const values = {
            assessor_id: user.id,
            rating: marks.rating,
            marks_awarded: marks.marksAwarded,
            marks_max: marks.marksMax,
            feedback: body.feedback,
            ...(signOff
              ? {
                  status: ASSESSMENT_STATUS.signedOff,
                  signed_off_at: new Date(),
                  signoff_name: user.name.slice(0, 120),
                }
              : {}),
          };
          const saved = await trx
            .insertInto('assessments')
            .values({ record_id: record.id, ...values })
            // Every save is a new version, so a panel opened before it can tell (audit A25).
            .onConflict((oc) =>
              oc
                .columns(['tenant_id', 'record_id'])
                .doUpdateSet((eb) => ({ ...values, version: eb('assessments.version', '+', 1) })),
            )
            .returning('id')
            .executeTakeFirstOrThrow();
          if (!signOff) {
            // A draft's marks are audited too: two professors of a batch can both work on it.
            await writeAudit(trx, {
              actorId: user.id,
              action: 'review.draft_saved',
              entityType: 'work_record',
              entityId: record.id,
              ...(old ? { before: snapshot(old) } : {}),
              after: snapshot({
                rating: marks.rating,
                marks_awarded: marks.marksAwarded,
                marks_max: marks.marksMax,
                feedback: body.feedback,
              }),
              requestId: req.id,
            });
            return;
          }
          await recordStatus(trx, {
            entityType: 'assessment',
            entityId: saved.id,
            from: old?.status ?? null,
            to: ASSESSMENT_STATUS.signedOff,
            actorId: user.id,
          });
          await trx
            .updateTable('work_records')
            .set({ status: RECORD_STATUS.reviewed })
            .where('id', '=', record.id)
            .execute();
          await recordStatus(trx, {
            entityType: 'work_record',
            entityId: record.id,
            from: RECORD_STATUS.submitted,
            to: RECORD_STATUS.reviewed,
            actorId: user.id,
          });
          await writeAudit(trx, {
            actorId: user.id,
            action: 'review.signed_off',
            entityType: 'work_record',
            entityId: record.id,
            after: {
              rating: marks.rating,
              marksAwarded: marks.marksAwarded,
              marksMax: marks.marksMax,
              feedback: body.feedback,
            },
            requestId: req.id,
          });
          await notify(trx, {
            userId: record.student_id,
            type: 'record_reviewed',
            title: `Your ${record.dish_name} record was reviewed`,
            body: body.feedback,
            recordId: record.id,
          });
        });
        const review = await reviewOf(db, record.id, false);
        if (!review) throw notFound();
        return review;
      },
    });

  // Changes a signed-off review (J7.5): a fresh check, a reason, the old and new values audited.
  router.guarded({
    method: 'POST',
    url: '/api/records/:id/review/amend',
    permission: 'records.review',
    recentCheck: true,
    params: IdParams,
    body: Marks.extend({ reason: z.string().trim().min(3).max(500) }),
    response: ReviewView,
    handler: async ({ user, params, body, req }) => {
      const record = await forReview(db, user, params.id);
      await db.transaction().execute(async (trx) => {
        await trx
          .selectFrom('work_records')
          .select('id')
          .where('id', '=', record.id)
          .forUpdate()
          .executeTakeFirstOrThrow();
        const old = await trx
          .selectFrom('assessments')
          .selectAll()
          .where('record_id', '=', record.id)
          .forUpdate()
          .executeTakeFirst();
        if (old?.status !== ASSESSMENT_STATUS.signedOff)
          throw new HttpError(409, 'not_signed_off', 'This review is not signed off yet.');
        checkVersion(body, old);
        const marks = await checkMarks(trx, body, old);
        const changed = await trx
          .updateTable('assessments')
          .set((eb) => ({
            assessor_id: user.id,
            rating: marks.rating,
            marks_awarded: marks.marksAwarded,
            marks_max: marks.marksMax,
            feedback: body.feedback,
            signed_off_at: new Date(),
            signoff_name: user.name.slice(0, 120),
            version: eb('version', '+', 1),
          }))
          .where('id', '=', old.id)
          .returningAll()
          .executeTakeFirstOrThrow();
        await writeAudit(trx, {
          actorId: user.id,
          action: 'review.changed',
          entityType: 'work_record',
          entityId: record.id,
          before: snapshot(old),
          after: { ...snapshot(changed), reason: body.reason },
          requestId: req.id,
        });
        await notify(trx, {
          userId: record.student_id,
          type: 'record_reviewed',
          title: `The review of your ${record.dish_name} record changed`,
          body: body.feedback,
          recordId: record.id,
        });
      });
      const review = await reviewOf(db, record.id, false);
      if (!review) throw notFound();
      return review;
    },
  });

  // Returns a submitted record for correction (J7.7): back to draft, with a note for the student.
  router.guarded({
    method: 'POST',
    url: '/api/records/:id/return',
    permission: 'records.review',
    params: IdParams,
    body: z.object({ note: z.string().trim().min(1).max(2000) }),
    response: z.object({ status: z.string() }),
    handler: async ({ user, params, body, req }) => {
      const record = await forReview(db, user, params.id);
      const team = await db.transaction().execute(async (trx) => {
        // Held as a cancellation holds it. The student could not correct a cancelled practical's
        // sheet, and what it took from the stores would go back though it was cooked (ADR-0033).
        const session = await trx
          .selectFrom('activity_sessions')
          .select('status')
          .where('id', '=', record.session_id)
          .forShare()
          .executeTakeFirst();
        if (session?.status === SESSION_STATUS.archived)
          throw new HttpError(
            409,
            'cancelled',
            'This practical was cancelled, so its sheets cannot be sent back for correction.',
          );
        const current = await trx
          .selectFrom('work_records')
          .select(['status', 'method', 'notes', 'session_id', 'dish_id', 'team_no'])
          .where('id', '=', record.id)
          .forUpdate()
          .executeTakeFirstOrThrow();
        if (current.status !== RECORD_STATUS.submitted)
          throw new HttpError(
            409,
            'not_submitted',
            current.status === RECORD_STATUS.reviewed
              ? 'This record is reviewed. Change the review instead.'
              : 'This record is not submitted.',
          );
        await trx
          .updateTable('work_records')
          .set({
            status: RECORD_STATUS.draft,
            return_note: body.note,
            returned_at: new Date(),
            submitted_at: null,
            signoff_name: null,
          })
          .where('id', '=', record.id)
          .execute();
        // The text as it was returned stays readable after the student changes it.
        await trx
          .insertInto('record_revisions')
          .values(
            (['method', 'notes'] as const).map((section) => ({
              record_id: record.id,
              section,
              content: current[section],
              reason: 'returned',
            })),
          )
          .execute();
        await recordStatus(trx, {
          entityType: 'work_record',
          entityId: record.id,
          from: RECORD_STATUS.submitted,
          to: RECORD_STATUS.draft,
          actorId: user.id,
          reason: 'returned',
        });
        await writeAudit(trx, {
          actorId: user.id,
          action: 'record.returned',
          entityType: 'work_record',
          entityId: record.id,
          before: { status: RECORD_STATUS.submitted },
          after: { status: RECORD_STATUS.draft, note: body.note },
          requestId: req.id,
        });
        await notify(trx, {
          userId: record.student_id,
          type: 'record_returned',
          title: `Your ${record.dish_name} record came back for correction`,
          body: body.note,
          recordId: record.id,
        });
        return { sessionId: current.session_id, dishId: current.dish_id, teamNo: current.team_no };
      });
      // A returned sheet counts again only when it is submitted again: its team's usage is worked
      // out without it meanwhile (audit A54).
      await syncAfter(db, [team]);
      return { status: RECORD_STATUS.draft };
    },
  });

  // The inbox: the person's own notifications, newest first.
  router.guarded({
    method: 'GET',
    url: '/api/notifications',
    permission: 'profile.read',
    query: z.object({ cursor: Cursor.optional() }),
    response: z.object({
      items: z.array(
        z.object({
          id: z.string(),
          type: z.string(),
          title: z.string(),
          body: z.string(),
          link: z.string().nullable(),
          createdAt: z.string(),
          readAt: z.string().nullable(),
        }),
      ),
      unread: z.number(),
      next: z.string().nullable(),
    }),
    handler: async ({ user, query }) => {
      const [rows, unread] = await Promise.all([
        db
          .selectFrom('notifications')
          .selectAll()
          .where('user_id', '=', user.id)
          .$if(query.cursor !== undefined, (q) =>
            q.where(
              sql<boolean>`(created_at, id) < (${query.cursor?.at ?? null}, ${query.cursor?.id ?? null})`,
            ),
          )
          .orderBy('created_at', 'desc')
          .orderBy('id', 'desc')
          .limit(INBOX_PAGE + 1)
          .execute(),
        db
          .selectFrom('notifications')
          .select((eb) => eb.fn.countAll<string>().as('n'))
          .where('user_id', '=', user.id)
          .where('read_at', 'is', null)
          .executeTakeFirstOrThrow(),
      ]);
      const page = rows.slice(0, INBOX_PAGE);
      const last = page.at(-1);
      return {
        items: page.map((n) => ({
          id: n.id,
          type: n.type,
          title: n.title,
          body: n.body,
          link: n.link,
          createdAt: n.created_at.toISOString(),
          readAt: n.read_at?.toISOString() ?? null,
        })),
        unread: Number(unread.n),
        next:
          rows.length > INBOX_PAGE && last ? `${last.created_at.toISOString()}|${last.id}` : null,
      };
    },
  });

  router.guarded({
    method: 'POST',
    url: '/api/notifications/:id/read',
    permission: 'profile.read',
    params: IdParams,
    response: z.object({ ok: z.boolean() }),
    handler: async ({ user, params }) => {
      const done = await db
        .updateTable('notifications')
        .set({ read_at: new Date() })
        .where('id', '=', params.id)
        .where('user_id', '=', user.id)
        .where('read_at', 'is', null)
        .executeTakeFirst();
      return { ok: done.numUpdatedRows > 0n };
    },
  });

  router.guarded({
    method: 'POST',
    url: '/api/notifications/read-all',
    permission: 'profile.read',
    response: z.object({ ok: z.boolean() }),
    handler: async ({ user }) => {
      await db
        .updateTable('notifications')
        .set({ read_at: new Date() })
        .where('user_id', '=', user.id)
        .where('read_at', 'is', null)
        .execute();
      return { ok: true };
    },
  });

  // The principal's marking settings (J7.3, J7.4).
  const MarkingSettings = z.object({
    enabled: z.boolean(),
    showRating: z.boolean(),
    showMarks: z.boolean(),
    marksMax: z.number().int().min(1).max(1000),
  });
  const readSettings = async () => {
    const [enabled, showRating, showMarks, marksMax] = await Promise.all([
      setting(db, 'marking.enabled'),
      setting(db, 'marking.show_rating'),
      setting(db, 'marking.show_marks'),
      setting(db, 'marking.marks_max'),
    ]);
    return { enabled, showRating, showMarks, marksMax };
  };
  router.guarded({
    method: 'GET',
    url: '/api/settings/marking',
    permission: 'settings.manage',
    response: MarkingSettings,
    handler: () => readSettings(),
  });
  router.guarded({
    method: 'PUT',
    url: '/api/settings/marking',
    permission: 'settings.manage',
    body: MarkingSettings,
    response: MarkingSettings,
    handler: async ({ user, body, req }) => {
      const before = await readSettings();
      await db.transaction().execute(async (trx) => {
        await setSettings(trx, user.id, {
          'marking.enabled': body.enabled,
          'marking.show_rating': body.showRating,
          'marking.show_marks': body.showMarks,
          'marking.marks_max': body.marksMax,
        });
        await writeAudit(trx, {
          actorId: user.id,
          action: 'settings.marking_changed',
          entityType: 'tenant_settings',
          before,
          after: body,
          requestId: req.id,
        });
      });
      return readSettings();
    },
  });
}

/** Records of the batches this person teaches (all of them with academic.manage), as "r" and "s". */
function scoped(db: Db, user: RequestUser) {
  return db
    .selectFrom('work_records as r')
    .innerJoin('activity_sessions as s', 's.id', 'r.session_id')
    .$if(!user.permissions.has('academic.manage'), (q) =>
      q.where((eb) =>
        eb.exists(
          eb
            .selectFrom('batch_members as m')
            .select('m.user_id')
            .whereRef('m.batch_id', '=', 's.batch_id')
            .where('m.user_id', '=', user.id)
            .where('m.member_kind', '=', 'faculty')
            .where('m.left_on', 'is', null),
        ),
      ),
    );
}
