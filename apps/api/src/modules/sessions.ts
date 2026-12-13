// Lab sessions (J3): one class activity for one batch on one day, with its menu of up to 40 dishes
// by course (Phase 15d), in a lab, from a start to an end, published now, later, or kept a draft.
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
import { HttpError, uniqueOr409, type Router } from '../routes.ts';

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
const MAX_DISHES = 40;
const DAY_MS = 86_400_000;
const PAGE = 100;
// Two years back, so last year's session for the same semester can be found and copied.
const PAST_DAYS = 730;

const DishIds = z
  .array(z.uuid())
  .max(MAX_DISHES, `At most ${MAX_DISHES} dishes`)
  .refine((list) => new Set(list).size === list.length, 'A dish is on the menu twice');
const Time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'A time such as 09:30');
/** A dish on the menu (Phase 15d): its course, its own pax, its team size, a note for this day. */
const Item = z.object({
  dishId: z.uuid(),
  /** Left out, the dish's own course. */
  courseId: z.uuid().nullable().optional(),
  pax: z.number().int().min(1).max(500).nullable().default(null),
  teamSize: z.number().int().min(1).max(40).default(3),
  note: z.string().trim().max(2000).nullable().default(null),
});
const Items = z
  .array(Item)
  .max(MAX_DISHES, `At most ${MAX_DISHES} dishes`)
  .refine(
    (list) => new Set(list.map((i) => i.dishId)).size === list.length,
    'A dish is on the menu twice',
  );
export const LabDay = z.iso
  .date()
  .refine((day) => day >= '2000-01-01' && day <= '2100-12-31', 'A day between 2000 and 2100');
const Changes = z
  .object({
    subjectId: z.uuid().nullable().default(null),
    scheduledOn: LabDay,
    startTime: Time,
    /** Phase 15d; left out, the practical has no set end. */
    endTime: Time.nullable().default(null),
    uploadWindowMinutes: z.number().int().min(30).max(1440).default(180),
    allowAlternateDish: z.boolean().default(false),
    /** The menu as dishes only (before Phase 15d), or as items. */
    dishIds: DishIds.optional(),
    items: Items.optional(),
    labId: z.uuid().nullable().default(null),
    /** Pax for the whole practical; a dish may have its own. */
    pax: z.number().int().min(1).max(500).nullable().default(null),
    /** now: students see it at once; at: from publishAt; draft: only staff see it. */
    publish: z.enum(['now', 'at', 'draft']).default('now'),
    publishAt: z.iso.datetime().optional(),
    /** The planner was told of a clash in the lab or for the batch, and books anyway. */
    bookAnyway: z.boolean().default(false),
  })
  .refine((c) => c.endTime === null || c.endTime > c.startTime, {
    path: ['endTime'],
    message: 'The end comes after the start.',
  })
  .refine((c) => c.publish !== 'at' || c.publishAt !== undefined, {
    path: ['publishAt'],
    message: 'Choose when students see it.',
  })
  .refine((c) => c.dishIds === undefined || c.items === undefined, {
    path: ['items'],
    message: 'Send the menu once.',
  });
const NewSession = Changes.and(
  z.object({
    kind: z.enum(KINDS),
    batchId: z.uuid(),
    /** Copying a past session (J3.3): the planner starts from its menu. */
    copiedFromSessionId: z.uuid().optional(),
  }),
);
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
  /** Phase 15d. */
  labId: z.string().nullable(),
  labName: z.string().nullable(),
  endTime: z.string().nullable(),
  endsAt: z.string().nullable(),
  pax: z.number().nullable(),
  /** draft (staff only), scheduled (students from publishedAt), published. */
  publishState: z.enum(['draft', 'scheduled', 'published']),
  publishedAt: z.string().nullable(),
  labClashAccepted: z.boolean(),
  /** The menu with what the planner set for each dish, in order. */
  items: z.array(
    z.object({
      dishId: z.string(),
      courseId: z.string().nullable(),
      pax: z.number().nullable(),
      teamSize: z.number(),
      note: z.string().nullable(),
    }),
  ),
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
    .leftJoin('labs as l', 'l.id', 's.lab_id')
    .select([
      's.lab_id',
      'l.name as lab_name',
      's.ends_at',
      sql<string | null>`to_char(s.ends_at at time zone ${zone}, 'HH24:MI')`.as('end_time'),
      's.pax',
      's.published_at',
      's.lab_clash_accepted',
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
          .select([
            'i.session_id',
            'd.id',
            'd.code',
            'd.name',
            'd.status',
            'i.course_id',
            'i.pax',
            'i.team_size',
            'i.note',
          ])
          .where('i.session_id', 'in', sessionIds)
          .orderBy('i.position')
          .execute(),
  ]);
  const now = Date.now();
  const published = (r: SessionRow) => r.published_at !== null && r.published_at.getTime() <= now;
  return (
    rows
      .filter((r) => can(user, 'sessions.read', { ...members.get(r.batch_id) }))
      // A draft, or one scheduled for later, is for the staff who plan it (Phase 15d).
      .filter((r) => published(r) || can(user, 'sessions.manage', { ...members.get(r.batch_id) }))
      .map((r) => {
        const menuOfThis = menu.filter((d) => d.session_id === r.id);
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
          dishes: menuOfThis.map((d) => ({
            id: d.id,
            code: d.code,
            name: d.name,
            archived: d.status === ITEM_STATUS.archived,
          })),
          canManage: can(user, 'sessions.manage', { ...members.get(r.batch_id) }),
          labId: r.lab_id,
          labName: r.lab_name,
          endTime: r.end_time,
          endsAt: r.ends_at?.toISOString() ?? null,
          pax: r.pax,
          publishState:
            r.published_at === null
              ? ('draft' as const)
              : published(r)
                ? ('published' as const)
                : ('scheduled' as const),
          publishedAt: r.published_at?.toISOString() ?? null,
          labClashAccepted: r.lab_clash_accepted,
          items: menuOfThis.map((d) => ({
            dishId: d.id,
            courseId: d.course_id,
            pax: d.pax,
            teamSize: d.team_size,
            note: d.note,
          })),
        };
      })
  );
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

type MenuItem = z.output<typeof Item>;

/** The menu as items, whichever way it was sent. */
const menuOf = (input: ChangesInput): MenuItem[] =>
  input.items ??
  (input.dishIds ?? []).map((dishId) => ({ dishId, pax: null, teamSize: 3, note: null }));

/**
 * Checks the subject, the lab and the menu against the batch and the kind, and finds the term that
 * covers the day. Archived dishes are refused unless they are already on this session; so is a
 * dish in a course the college does not offer (Phase 15d). Returns each dish's course on the menu.
 */
async function checkChanges(
  trx: Db,
  kind: (typeof KINDS)[number],
  programmeId: string,
  batchId: string,
  input: ChangesInput,
  keep: ReadonlySet<string> = new Set(),
  keepSubject: string | null = null,
  keepLab: string | null = null,
): Promise<{ termId: string | null; courses: Map<string, string | null> }> {
  const menu = menuOf(input);
  if (kind === 'outside_activity' && menu.length > 0)
    throw invalid('dishIds', 'An outside activity has no dishes.');
  // A draft may wait for its menu; a practical students see needs one.
  if (kind === 'kitchen_lab' && menu.length === 0 && input.publish !== 'draft')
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
  if (input.labId) {
    const lab = await trx
      .selectFrom('labs')
      .select('status')
      .where('id', '=', input.labId)
      .executeTakeFirst();
    if (!lab || (lab.status !== ITEM_STATUS.active && input.labId !== keepLab))
      throw invalid('labId', 'There is no such lab.');
  }
  const courses = new Map<string, string | null>();
  if (menu.length > 0) {
    const dishes = await trx
      .selectFrom('dishes')
      .select(['id', 'name', 'status', 'course_id'])
      .where(
        'id',
        'in',
        menu.map((i) => i.dishId),
      )
      .execute();
    if (dishes.length !== menu.length)
      throw invalid('dishIds', 'A dish on the menu is not in the catalogue.');
    const archived = dishes.find((d) => d.status === ITEM_STATUS.archived && !keep.has(d.id));
    if (archived) throw invalid('dishIds', `“${archived.name}” is archived. Choose another dish.`);
    const all = await trx
      .selectFrom('courses')
      .select(['id', 'name', 'parent_id', 'is_offered'])
      .execute();
    const byId = new Map(all.map((c) => [c.id, c]));
    for (const [i, item] of menu.entries()) {
      const dish = dishes.find((d) => d.id === item.dishId);
      const courseId = item.courseId === undefined ? (dish?.course_id ?? null) : item.courseId;
      const course = courseId ? byId.get(courseId) : undefined;
      if (courseId && !course) throw invalid(`items.${i}.courseId`, 'There is no such course.');
      const parent = course?.parent_id ? byId.get(course.parent_id) : undefined;
      // Shown as the syllabus has it, never on a menu here: on every way in (Kishan, 13 Dec 2026).
      if (course && (!course.is_offered || parent?.is_offered === false))
        throw invalid(
          `items.${i}.dishId`,
          `“${dish?.name ?? ''}” is in ${parent ? `${parent.name} · ` : ''}${course.name}, which this college does not offer.`,
        );
      courses.set(item.dishId, courseId);
    }
  }
  const term = await trx
    .selectFrom('terms')
    .select('id')
    .where('batch_id', '=', batchId)
    .where('starts_on', '<=', input.scheduledOn)
    .where('ends_on', '>=', input.scheduledOn)
    .executeTakeFirst();
  return { termId: term?.id ?? null, courses };
}

async function saveMenu(
  trx: Db,
  sessionId: string,
  menu: MenuItem[],
  courses: ReadonlyMap<string, string | null>,
): Promise<void> {
  await trx.deleteFrom('session_items').where('session_id', '=', sessionId).execute();
  if (menu.length > 0) {
    await trx
      .insertInto('session_items')
      .values(
        menu.map((item, position) => ({
          session_id: sessionId,
          dish_id: item.dishId,
          position,
          course_id: courses.get(item.dishId) ?? null,
          pax: item.pax,
          team_size: item.teamSize,
          note: item.note || null,
        })),
      )
      .execute();
  }
}

const startsAt = (input: ChangesInput, zone: string) =>
  sql<Date>`(${input.scheduledOn}::date + ${input.startTime}::time) at time zone ${zone}`;
const endsAt = (input: ChangesInput, zone: string) =>
  input.endTime === null
    ? null
    : sql<Date>`(${input.scheduledOn}::date + ${input.endTime}::time) at time zone ${zone}`;
/** When students see it: now, the time chosen (now if already gone), or not yet (a draft). */
const publishedAt = (input: ChangesInput) =>
  input.publish === 'draft'
    ? null
    : input.publish === 'at' && input.publishAt
      ? sql<Date>`greatest(${new Date(input.publishAt)}::timestamptz, now())`
      : sql<Date>`now()`;

/**
 * Other practicals at the same time in the same lab (Phase 15d). A practical with no set end runs
 * for its photo window. A warning, not a refusal: the planner may book anyway.
 */
async function clashesWith(
  trx: Db,
  zone: string,
  input: ChangesInput,
  batchId: string,
  exceptId: string | null,
): Promise<string[]> {
  if (!input.labId) return [];
  const start = startsAt(input, zone);
  const end =
    endsAt(input, zone) ??
    sql<Date>`${start} + make_interval(mins => ${input.uploadWindowMinutes}::int)`;
  const rows = await trx
    .selectFrom('activity_sessions as s')
    .innerJoin('batches as b', 'b.id', 's.batch_id')
    .leftJoin('labs as l', 'l.id', 's.lab_id')
    .leftJoin('users as u', 'u.id', 's.created_by')
    .select([
      'l.name as lab',
      'b.name as batch',
      'u.name as by',
      sql<boolean>`s.batch_id = ${batchId}`.as('same_batch'),
      sql<string>`to_char(s.starts_at at time zone ${zone}, 'HH24:MI')`.as('from'),
      sql<string>`to_char(coalesce(s.ends_at, s.starts_at + make_interval(mins => s.upload_window_minutes::int)) at time zone ${zone}, 'HH24:MI')`.as(
        'to',
      ),
    ])
    .where('s.status', '!=', SESSION_STATUS.archived)
    .$if(exceptId !== null, (q) => q.where('s.id', '!=', exceptId ?? ''))
    .where('s.lab_id', '=', input.labId)
    .where(sql<boolean>`s.starts_at < ${end}`)
    .where(
      sql<boolean>`${start} < coalesce(s.ends_at, s.starts_at + make_interval(mins => s.upload_window_minutes::int))`,
    )
    .orderBy('s.starts_at')
    .limit(5)
    .execute();
  return rows.map((r) =>
    r.same_batch
      ? `${r.batch} already has a practical from ${r.from} to ${r.to}${r.lab ? ` in ${r.lab}` : ''}.`
      : `${r.lab ?? 'The lab'} is booked from ${r.from} to ${r.to} for ${r.batch}${r.by ? ` (${r.by})` : ''}.`,
  );
}

export function registerSessions(router: Router, db: Db): void {
  // The college's labs (Phase 15d): everyone who plans or attends a practical reads them; the
  // principal (academic.manage) adds, renames and archives them. A lab is never deleted.
  const LabView = z.object({ id: z.string(), name: z.string(), status: z.string() });
  router.guarded({
    method: 'GET',
    url: '/api/labs',
    permission: 'sessions.read',
    query: z.object({ archived: z.literal('include').optional() }),
    response: z.array(LabView),
    handler: async ({ query }) =>
      db
        .selectFrom('labs')
        .select(['id', 'name', 'status'])
        .$if(!query.archived, (q) => q.where('status', '=', ITEM_STATUS.active))
        .orderBy('name')
        .execute(),
  });
  const LabName = z.string().trim().min(1).max(80);
  router.guarded({
    method: 'POST',
    url: '/api/labs',
    permission: 'academic.manage',
    body: z.object({ name: LabName }),
    response: z.object({ id: z.string() }),
    handler: async ({ user, body, req }) =>
      db.transaction().execute(async (trx) => {
        const { id } = await uniqueOr409(
          trx.insertInto('labs').values({ name: body.name }).returning('id').executeTakeFirst(),
          'A lab already has this name.',
          'name',
        ).then((row) => {
          if (!row) throw new Error('lab not made');
          return row;
        });
        await writeAudit(trx, {
          actorId: user.id,
          action: 'lab.created',
          entityType: 'lab',
          entityId: id,
          after: { name: body.name },
          requestId: req.id,
        });
        return { id };
      }),
  });
  router.guarded({
    method: 'PATCH',
    url: '/api/labs/:id',
    permission: 'academic.manage',
    params: IdParams,
    body: z
      .object({
        name: LabName.optional(),
        status: z.enum([ITEM_STATUS.active, ITEM_STATUS.archived]).optional(),
      })
      .refine((b) => b.name !== undefined || b.status !== undefined, 'Nothing to change'),
    response: Ok,
    handler: async ({ user, params, body, req }) => {
      await db.transaction().execute(async (trx) => {
        const before = await trx
          .selectFrom('labs')
          .select(['name', 'status'])
          .where('id', '=', params.id)
          .executeTakeFirst();
        if (!before) throw new HttpError(404, 'not_found', 'There is no such lab.');
        await uniqueOr409(
          trx
            .updateTable('labs')
            .set({
              ...(body.name === undefined ? {} : { name: body.name }),
              ...(body.status === undefined ? {} : { status: body.status }),
            })
            .where('id', '=', params.id)
            .returning('id')
            .executeTakeFirst(),
          'A lab already has this name.',
          'name',
        );
        await writeAudit(trx, {
          actorId: user.id,
          action: 'lab.updated',
          entityType: 'lab',
          entityId: params.id,
          before,
          after: body,
          requestId: req.id,
        });
      });
      return { ok: true as const };
    },
  });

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
        const { termId, courses } = await checkChanges(
          trx,
          body.kind,
          batch.programme_id,
          batch.id,
          body,
        );
        const clashes = await clashesWith(trx, zone, body, batch.id, null);
        if (clashes.length > 0 && !body.bookAnyway)
          throw new HttpError(
            409,
            'clash',
            clashes.join(' '),
            clashes.map((message) => ({ path: 'labId', message })),
          );
        const { id } = await trx
          .insertInto('activity_sessions')
          .values({
            kind: body.kind,
            batch_id: batch.id,
            subject_id: body.subjectId,
            term_id: termId,
            scheduled_on: body.scheduledOn,
            starts_at: startsAt(body, zone),
            ends_at: endsAt(body, zone),
            upload_window_minutes: body.uploadWindowMinutes,
            allow_alternate_dish: body.allowAlternateDish,
            copied_from_session_id: body.copiedFromSessionId ?? null,
            created_by: user.id,
            lab_id: body.labId,
            pax: body.pax,
            published_at: publishedAt(body),
            lab_clash_accepted: clashes.length > 0,
          })
          .returning('id')
          .executeTakeFirstOrThrow();
        await saveMenu(trx, id, menuOf(body), courses);
        await writeAudit(trx, {
          actorId: user.id,
          action: 'session.created',
          entityType: 'activity_session',
          entityId: id,
          after: {
            kind: body.kind,
            batchId: batch.id,
            scheduledOn: body.scheduledOn,
            dishIds: menuOf(body).map((i) => i.dishId),
            copiedFromSessionId: body.copiedFromSessionId ?? null,
            labId: body.labId,
            publish: body.publish,
            bookedAnyway: clashes,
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
        const { termId, courses } = await checkChanges(
          trx,
          session.kind,
          batch.programme_id,
          session.batchId,
          body,
          new Set(session.dishes.map((d) => d.id)),
          session.subjectId,
          session.labId,
        );
        // A dish students have started stays on the menu: their sheets belong to it (Phase 15d).
        const kept = new Set(menuOf(body).map((i) => i.dishId));
        const removed = session.dishes.filter((d) => !kept.has(d.id));
        if (removed.length > 0) {
          const started = await trx
            .selectFrom('work_records')
            .select('dish_id')
            .where('session_id', '=', session.id)
            .where(
              'dish_id',
              'in',
              removed.map((d) => d.id),
            )
            .executeTakeFirst();
          const dish = removed.find((d) => d.id === started?.dish_id);
          if (dish)
            throw invalid(
              'dishIds',
              `Students have started “${dish.name}”: it stays on the menu. Put another dish beside it instead.`,
            );
        }
        const clashes = await clashesWith(trx, zone, body, session.batchId, session.id);
        if (clashes.length > 0 && !body.bookAnyway)
          throw new HttpError(
            409,
            'clash',
            clashes.join(' '),
            clashes.map((message) => ({ path: 'labId', message })),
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
            ends_at: endsAt(body, zone),
            upload_window_minutes: body.uploadWindowMinutes,
            allow_alternate_dish: body.allowAlternateDish,
            lab_id: body.labId,
            pax: body.pax,
            // Published stays published; a draft or a scheduled one takes the planner's choice.
            ...(session.publishState === 'published' && body.publish !== 'draft'
              ? {}
              : { published_at: publishedAt(body) }),
            lab_clash_accepted: clashes.length > 0,
          })
          .where('id', '=', session.id)
          .where('status', '!=', SESSION_STATUS.archived)
          .returning('id')
          .executeTakeFirst();
        if (!changed) throw notFound();
        await saveMenu(trx, session.id, menuOf(body), courses);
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
            dishIds: menuOf(body).map((i) => i.dishId),
            labId: body.labId,
            endTime: body.endTime,
            pax: body.pax,
            publish: body.publish,
            bookedAnyway: clashes,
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
