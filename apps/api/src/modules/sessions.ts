// Lab sessions (J3): one class activity for one batch on one day, with its menu of 1 to 6 dishes.
// A professor plans and sees the batches they teach, a student sees their own batch, and whoever
// runs the academic structure (academic.manage, the principal) sees every batch. Every change is
// audited with ids only.
import { recordStatus, sql, writeAudit, type Db } from '@praxis/db';
import {
  can,
  ITEM_STATUS,
  SESSION_STATUS,
  setResourceRule,
  type RequestUser,
} from '@praxis/shared';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { HttpError, type Router } from '../routes.ts';

interface Members {
  facultyIds: string[];
  studentIds: string[];
}

const ids = (resource: Record<string, unknown>, key: keyof Members): unknown[] => {
  const value = resource[key];
  return Array.isArray(value) ? value : [];
};

setResourceRule(
  'sessions.read',
  (user, batch) =>
    user.permissions.has('academic.manage') ||
    ids(batch, 'facultyIds').includes(user.id) ||
    ids(batch, 'studentIds').includes(user.id),
);
setResourceRule(
  'sessions.manage',
  (user, batch) =>
    user.permissions.has('academic.manage') || ids(batch, 'facultyIds').includes(user.id),
);

const KINDS = ['kitchen_lab', 'outside_activity'] as const;
const MAX_DISHES = 6;
const DAY_MS = 86_400_000;
const PAGE = 100;
// Two years back, so last year's session for the same semester can be found and copied.
const PAST_DAYS = 730;

const DishIds = z
  .array(z.uuid())
  .max(MAX_DISHES, `At most ${MAX_DISHES} dishes`)
  .refine((list) => new Set(list).size === list.length, 'A dish is on the menu twice');
export const LabDay = z.iso
  .date()
  .refine((day) => day >= '2000-01-01' && day <= '2100-12-31', 'A day between 2000 and 2100');
const Changes = z.object({
  subjectId: z.uuid().nullable().default(null),
  scheduledOn: LabDay,
  startTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'A time such as 09:30'),
  uploadWindowMinutes: z.number().int().min(30).max(1440).default(180),
  allowAlternateDish: z.boolean().default(false),
  dishIds: DishIds,
});
const NewSession = Changes.extend({
  kind: z.enum(KINDS),
  batchId: z.uuid(),
  /** Copying a past session (J3.3): the planner starts from its menu. */
  copiedFromSessionId: z.uuid().optional(),
});
type ChangesInput = z.infer<typeof Changes>;

const Dish = z.object({
  id: z.string(),
  code: z.string(),
  name: z.string(),
  archived: z.boolean(),
});
const Summary = z.object({
  id: z.string(),
  kind: z.enum(KINDS),
  batchId: z.string(),
  batchName: z.string(),
  subjectId: z.string().nullable(),
  subjectName: z.string().nullable(),
  scheduledOn: z.string(),
  startTime: z.string(),
  startsAt: z.string(),
  uploadWindowMinutes: z.number(),
  /** When photos stop being accepted: the window after the start, or later if extended. */
  uploadClosesAt: z.string(),
  allowAlternateDish: z.boolean(),
  copiedFromSessionId: z.string().nullable(),
  status: z.string(),
  dishes: z.array(Dish),
  canManage: z.boolean(),
});
const IdParams = z.object({ id: z.uuid() });
/** "<start instant>_<id>" of the last row of the page before. Both halves checked here. */
const Cursor = z
  .string()
  .max(80)
  .transform((text, ctx) => {
    const [at = '', id = ''] = text.split('_');
    // Within the lab-day window: every real start is, and older instants can carry offsets with
    // seconds (India before 1942) that the driver writes in a form Postgres refuses.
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
const Ok = z.object({ ok: z.literal(true) });

/** The college's time zone: "today" and start times are the college's, by the server's clock. */
function zoneOf(req: FastifyRequest): string {
  if (!req.tenant) throw new Error('sessions need a college');
  return req.tenant.timezone;
}

export function todayIn(zone: string, now = new Date()): string {
  // en-CA formats as YYYY-MM-DD.
  return new Intl.DateTimeFormat('en-CA', { timeZone: zone }).format(now);
}

const addDays = (day: string, days: number) =>
  new Date(Date.parse(day) + days * DAY_MS).toISOString().slice(0, 10);

const invalid = (path: string, message: string) =>
  new HttpError(400, 'invalid_request', message, [{ path, message }]);
const notFound = () => new HttpError(404, 'not_found', 'There is no such session.');

async function membersOf(db: Db, batchIds: string[]): Promise<Map<string, Members>> {
  const map = new Map<string, Members>();
  if (batchIds.length === 0) return map;
  const rows = await db
    .selectFrom('batch_members')
    .select(['batch_id', 'user_id', 'member_kind'])
    .where('batch_id', 'in', [...new Set(batchIds)])
    .where('left_on', 'is', null)
    .execute();
  for (const id of batchIds) map.set(id, { facultyIds: [], studentIds: [] });
  for (const r of rows) {
    const m = map.get(r.batch_id);
    if (m) (r.member_kind === 'faculty' ? m.facultyIds : m.studentIds).push(r.user_id);
  }
  return map;
}

export async function batchMembers(db: Db, batchId: string): Promise<Members> {
  return (await membersOf(db, [batchId])).get(batchId) ?? { facultyIds: [], studentIds: [] };
}

/** The end of a session's photo upload window (J5.4), as SQL over activity_sessions as "s". */
export const uploadClosesAt = sql<Date>`greatest(s.starts_at + make_interval(mins => s.upload_window_minutes::int), coalesce(s.upload_extended_until, '-infinity'::timestamptz))`;

function sessionsQuery(db: Db, zone: string) {
  return db
    .selectFrom('activity_sessions as s')
    .innerJoin('batches as b', 'b.id', 's.batch_id')
    .leftJoin('subjects as sub', 'sub.id', 's.subject_id')
    .select([
      's.id',
      's.kind',
      's.batch_id',
      'b.name as batch_name',
      's.subject_id',
      'sub.name as subject_name',
      's.scheduled_on',
      's.starts_at',
      sql<string>`to_char(s.starts_at at time zone ${zone}, 'HH24:MI')`.as('start_time'),
      's.upload_window_minutes',
      uploadClosesAt.as('upload_closes_at'),
      's.allow_alternate_dish',
      's.copied_from_session_id',
      's.status',
    ]);
}
type SessionRow = Awaited<ReturnType<ReturnType<typeof sessionsQuery>['executeTakeFirstOrThrow']>>;

async function present(
  db: Db,
  user: RequestUser,
  rows: SessionRow[],
): Promise<z.input<typeof Summary>[]> {
  const sessionIds = rows.map((r) => r.id);
  const [members, menu] = await Promise.all([
    membersOf(
      db,
      rows.map((r) => r.batch_id),
    ),
    sessionIds.length === 0
      ? []
      : db
          .selectFrom('session_items as i')
          .innerJoin('dishes as d', 'd.id', 'i.dish_id')
          .select(['i.session_id', 'd.id', 'd.code', 'd.name', 'd.status'])
          .where('i.session_id', 'in', sessionIds)
          .orderBy('i.position')
          .execute(),
  ]);
  return rows
    .filter((r) => can(user, 'sessions.read', { ...members.get(r.batch_id) }))
    .map((r) => {
      if (r.kind !== 'kitchen_lab' && r.kind !== 'outside_activity')
        throw new Error('unknown session kind');
      return {
        id: r.id,
        kind: r.kind,
        batchId: r.batch_id,
        batchName: r.batch_name,
        subjectId: r.subject_id,
        subjectName: r.subject_name,
        scheduledOn: r.scheduled_on,
        startTime: r.start_time,
        startsAt: r.starts_at.toISOString(),
        uploadWindowMinutes: r.upload_window_minutes,
        uploadClosesAt: r.upload_closes_at.toISOString(),
        allowAlternateDish: r.allow_alternate_dish,
        copiedFromSessionId: r.copied_from_session_id,
        status: r.status,
        dishes: menu
          .filter((d) => d.session_id === r.id)
          .map((d) => ({
            id: d.id,
            code: d.code,
            name: d.name,
            archived: d.status === ITEM_STATUS.archived,
          })),
        canManage: can(user, 'sessions.manage', { ...members.get(r.batch_id) }),
      };
    });
}

/** A session the user may see, or a 404 that does not say whether it exists. */
async function visibleSession(db: Db, user: RequestUser, zone: string, id: string) {
  const row = await sessionsQuery(db, zone)
    .where('s.id', '=', id)
    .where('s.status', '!=', SESSION_STATUS.archived)
    .executeTakeFirst();
  if (!row) throw notFound();
  const [shown] = await present(db, user, [row]);
  if (!shown) throw notFound();
  return shown;
}

/**
 * Checks the subject and the menu against the batch and the kind, and finds the term that covers
 * the day. Archived dishes are refused unless they are already on this session.
 */
async function checkChanges(
  trx: Db,
  kind: (typeof KINDS)[number],
  programmeId: string,
  batchId: string,
  input: ChangesInput,
  keep: ReadonlySet<string> = new Set(),
  keepSubject: string | null = null,
): Promise<{ termId: string | null }> {
  if (kind === 'outside_activity' && input.dishIds.length > 0)
    throw invalid('dishIds', 'An outside activity has no dishes.');
  if (kind === 'kitchen_lab' && input.dishIds.length === 0)
    throw invalid('dishIds', 'Add at least one dish.');
  if (input.allowAlternateDish && !input.subjectId)
    throw invalid('subjectId', 'Choose the subject whose syllabus students may pick from.');
  if (input.subjectId) {
    const subject = await trx
      .selectFrom('subjects')
      .select(['programme_id', 'status'])
      .where('id', '=', input.subjectId)
      .executeTakeFirst();
    const usable =
      subject?.programme_id === programmeId &&
      (subject.status === ITEM_STATUS.active || input.subjectId === keepSubject);
    if (!usable)
      throw invalid('subjectId', 'This subject is not taught in this batch’s programme.');
  }
  if (input.dishIds.length > 0) {
    const dishes = await trx
      .selectFrom('dishes')
      .select(['id', 'name', 'status'])
      .where('id', 'in', input.dishIds)
      .execute();
    if (dishes.length !== input.dishIds.length)
      throw invalid('dishIds', 'A dish on the menu is not in the catalogue.');
    const archived = dishes.find((d) => d.status === ITEM_STATUS.archived && !keep.has(d.id));
    if (archived) throw invalid('dishIds', `“${archived.name}” is archived. Choose another dish.`);
  }
  const term = await trx
    .selectFrom('terms')
    .select('id')
    .where('batch_id', '=', batchId)
    .where('starts_on', '<=', input.scheduledOn)
    .where('ends_on', '>=', input.scheduledOn)
    .executeTakeFirst();
  return { termId: term?.id ?? null };
}

async function saveMenu(trx: Db, sessionId: string, dishIds: string[]): Promise<void> {
  await trx.deleteFrom('session_items').where('session_id', '=', sessionId).execute();
  if (dishIds.length > 0) {
    await trx
      .insertInto('session_items')
      .values(
        dishIds.map((dishId, position) => ({ session_id: sessionId, dish_id: dishId, position })),
      )
      .execute();
  }
}

const startsAt = (input: ChangesInput, zone: string) =>
  sql<Date>`(${input.scheduledOn}::date + ${input.startTime}::time) at time zone ${zone}`;

export function registerSessions(router: Router, db: Db): void {
  // Today's sessions (the home screen), the coming 60 days, or the past year.
  router.guarded({
    method: 'GET',
    url: '/api/sessions',
    permission: 'sessions.read',
    query: z.object({
      range: z.enum(['today', 'upcoming', 'past']).default('today'),
      /** From the last page's nextCursor. */
      cursor: Cursor.optional(),
    }),
    response: z.object({
      today: z.string(),
      sessions: z.array(Summary),
      nextCursor: z.string().nullable(),
    }),
    handler: async ({ user, query, req }) => {
      const zone = zoneOf(req);
      const today = todayIn(zone);
      const [from, to] =
        query.range === 'today'
          ? [today, today]
          : query.range === 'upcoming'
            ? [today, addDays(today, 60)]
            : [addDays(today, -PAST_DAYS), addDays(today, -1)];
      const past = query.range === 'past';
      const rows = await sessionsQuery(db, zone)
        .where('s.status', '!=', SESSION_STATUS.archived)
        .where('s.scheduled_on', '>=', from)
        .where('s.scheduled_on', '<=', to)
        // Narrowed in SQL to the batches the person belongs to; present() checks can() on each.
        .$if(!user.permissions.has('academic.manage'), (q) =>
          q.where('s.batch_id', 'in', (eb) =>
            eb
              .selectFrom('batch_members')
              .select('batch_id')
              .where('user_id', '=', user.id)
              .where('left_on', 'is', null),
          ),
        )
        .$if(query.cursor !== undefined, (q) =>
          q.where((eb) =>
            eb(
              eb.refTuple('s.starts_at', 's.id'),
              past ? '<' : '>',
              eb.tuple(query.cursor?.at ?? new Date(0), query.cursor?.id ?? ''),
            ),
          ),
        )
        .orderBy('s.starts_at', past ? 'desc' : 'asc')
        .orderBy('s.id', past ? 'desc' : 'asc')
        .limit(PAGE + 1)
        .execute();
      const page = rows.slice(0, PAGE);
      const last = page.at(-1);
      return {
        today,
        sessions: await present(db, user, page),
        nextCursor:
          rows.length > PAGE && last ? `${last.starts_at.toISOString()}_${last.id}` : null,
      };
    },
  });

  router.guarded({
    method: 'GET',
    url: '/api/sessions/:id',
    permission: 'sessions.read',
    params: IdParams,
    response: Summary,
    handler: async ({ user, params, req }) => visibleSession(db, user, zoneOf(req), params.id),
  });

  router.guarded({
    method: 'POST',
    url: '/api/sessions',
    permission: 'sessions.manage',
    body: NewSession,
    response: z.object({ id: z.string() }),
    handler: async ({ user, body, req }) => {
      const zone = zoneOf(req);
      const batch = await db
        .selectFrom('batches')
        .select(['id', 'programme_id', 'status'])
        .where('id', '=', body.batchId)
        .executeTakeFirst();
      // A batch they do not teach looks the same as one that does not exist.
      if (!batch || !can(user, 'sessions.manage', { ...(await batchMembers(db, batch.id)) }))
        throw new HttpError(404, 'not_found', 'There is no such batch.');
      if (batch.status !== ITEM_STATUS.active) throw invalid('batchId', 'This batch is archived.');
      if (body.copiedFromSessionId) await visibleSession(db, user, zone, body.copiedFromSessionId);
      return db.transaction().execute(async (trx) => {
        const { termId } = await checkChanges(trx, body.kind, batch.programme_id, batch.id, body);
        const { id } = await trx
          .insertInto('activity_sessions')
          .values({
            kind: body.kind,
            batch_id: batch.id,
            subject_id: body.subjectId,
            term_id: termId,
            scheduled_on: body.scheduledOn,
            starts_at: startsAt(body, zone),
            upload_window_minutes: body.uploadWindowMinutes,
            allow_alternate_dish: body.allowAlternateDish,
            copied_from_session_id: body.copiedFromSessionId ?? null,
            created_by: user.id,
          })
          .returning('id')
          .executeTakeFirstOrThrow();
        await saveMenu(trx, id, body.dishIds);
        await writeAudit(trx, {
          actorId: user.id,
          action: 'session.created',
          entityType: 'activity_session',
          entityId: id,
          after: {
            kind: body.kind,
            batchId: batch.id,
            scheduledOn: body.scheduledOn,
            dishIds: body.dishIds,
            copiedFromSessionId: body.copiedFromSessionId ?? null,
          },
          requestId: req.id,
        });
        return { id };
      });
    },
  });

  // The kind and the batch stay: to change them, cancel and plan a new session.
  router.guarded({
    method: 'PATCH',
    url: '/api/sessions/:id',
    permission: 'sessions.manage',
    params: IdParams,
    body: Changes,
    response: Ok,
    handler: async ({ user, params, body, req }) => {
      const zone = zoneOf(req);
      const session = await visibleSession(db, user, zone, params.id);
      if (!session.canManage) throw notFound();
      const batch = await db
        .selectFrom('batches')
        .select('programme_id')
        .where('id', '=', session.batchId)
        .executeTakeFirstOrThrow();
      await db.transaction().execute(async (trx) => {
        const { termId } = await checkChanges(
          trx,
          session.kind,
          batch.programme_id,
          session.batchId,
          body,
          new Set(session.dishes.map((d) => d.id)),
          session.subjectId,
        );
        const { term_id: termBefore } = await trx
          .selectFrom('activity_sessions')
          .select('term_id')
          .where('id', '=', session.id)
          .executeTakeFirstOrThrow();
        // Only an open session is changed: one cancelled meanwhile is not brought back.
        const changed = await trx
          .updateTable('activity_sessions')
          .set({
            subject_id: body.subjectId,
            term_id: termId,
            scheduled_on: body.scheduledOn,
            starts_at: startsAt(body, zone),
            upload_window_minutes: body.uploadWindowMinutes,
            allow_alternate_dish: body.allowAlternateDish,
          })
          .where('id', '=', session.id)
          .where('status', '!=', SESSION_STATUS.archived)
          .returning('id')
          .executeTakeFirst();
        if (!changed) throw notFound();
        await saveMenu(trx, session.id, body.dishIds);
        await writeAudit(trx, {
          actorId: user.id,
          action: 'session.updated',
          entityType: 'activity_session',
          entityId: session.id,
          before: {
            subjectId: session.subjectId,
            termId: termBefore,
            scheduledOn: session.scheduledOn,
            startTime: session.startTime,
            uploadWindowMinutes: session.uploadWindowMinutes,
            allowAlternateDish: session.allowAlternateDish,
            dishIds: session.dishes.map((d) => d.id),
          },
          after: {
            subjectId: body.subjectId,
            termId,
            scheduledOn: body.scheduledOn,
            startTime: body.startTime,
            uploadWindowMinutes: body.uploadWindowMinutes,
            allowAlternateDish: body.allowAlternateDish,
            dishIds: body.dishIds,
          },
          requestId: req.id,
        });
      });
      return { ok: true as const };
    },
  });

  // Extends or reopens the photo upload window (J5.4): open for this many minutes from now.
  router.guarded({
    method: 'POST',
    url: '/api/sessions/:id/upload-window',
    permission: 'sessions.manage',
    params: IdParams,
    body: z.object({ minutes: z.number().int().min(15).max(1440) }),
    response: z.object({ uploadClosesAt: z.string() }),
    handler: async ({ user, params, body, req }) => {
      const session = await visibleSession(db, user, zoneOf(req), params.id);
      if (!session.canManage) throw notFound();
      return db.transaction().execute(async (trx) => {
        const changed = await trx
          .updateTable('activity_sessions as s')
          .set({
            upload_extended_until: sql<Date>`now() + make_interval(mins => ${body.minutes}::int)`,
          })
          .where('s.id', '=', session.id)
          .where('s.status', '!=', SESSION_STATUS.archived)
          .returning(uploadClosesAt.as('closes'))
          .executeTakeFirst();
        if (!changed) throw notFound();
        await writeAudit(trx, {
          actorId: user.id,
          action: 'session.upload_window_extended',
          entityType: 'activity_session',
          entityId: session.id,
          before: { uploadClosesAt: session.uploadClosesAt },
          after: { uploadClosesAt: changed.closes.toISOString(), minutes: body.minutes },
          requestId: req.id,
        });
        return { uploadClosesAt: changed.closes.toISOString() };
      });
    },
  });

  router.guarded({
    method: 'POST',
    url: '/api/sessions/:id/cancel',
    permission: 'sessions.manage',
    params: IdParams,
    response: Ok,
    handler: async ({ user, params, req }) => {
      const session = await visibleSession(db, user, zoneOf(req), params.id);
      if (!session.canManage) throw notFound();
      await db.transaction().execute(async (trx) => {
        const cancelled = await trx
          .updateTable('activity_sessions')
          .set({ status: SESSION_STATUS.archived })
          .where('id', '=', session.id)
          .where('status', '!=', SESSION_STATUS.archived)
          .returning('id')
          .executeTakeFirst();
        if (!cancelled) throw notFound();
        // An attendance window still open stops with it: no scan marks a cancelled session.
        await trx
          .updateTable('attendance_windows')
          .set({ closed_at: new Date(), secret_encrypted: null })
          .where('session_id', '=', session.id)
          .where('closed_at', 'is', null)
          .execute();
        await recordStatus(trx, {
          entityType: 'activity_session',
          entityId: session.id,
          from: session.status,
          to: SESSION_STATUS.archived,
          actorId: user.id,
          reason: 'cancelled',
        });
        await writeAudit(trx, {
          actorId: user.id,
          action: 'session.cancelled',
          entityType: 'activity_session',
          entityId: session.id,
          requestId: req.id,
        });
      });
      return { ok: true as const };
    },
  });
}
