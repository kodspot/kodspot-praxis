// Lab sessions (J3): one class activity for one batch on one day, with its menu of up to 40 dishes
// by course (Phase 15d), in a lab, from a start to an end, published now, later, or kept a draft.
// A professor plans and sees the batches they teach, a student sees their own batch, and whoever
// runs the academic structure (academic.manage, the principal) sees every batch. Every change is
// audited with ids only.
import { recordStatus, sql, writeAudit, type Db } from '@praxis/db';
import {
  can,
  FUNCTION_STATUS,
  ITEM_STATUS,
  RECORD_STATUS,
  SESSION_STATUS,
  setResourceRule,
  type RequestUser,
} from '@praxis/shared';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { alreadySaved, HttpError, uniqueOr409, type Router } from '../routes.ts';
import { setSettings, setting } from '../settings.ts';
import { syncAfter, teamsOf } from '../stock-usage.ts';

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
  /** The most students who cook it together; null, no limit (a menu sent as dishes only). */
  teamSize: z.number().int().min(1).max(40).nullable().default(3),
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
const Fields = {
  subjectId: z.uuid().nullable().default(null),
  scheduledOn: LabDay,
  startTime: Time,
  uploadWindowMinutes: z.number().int().min(30).max(1440).default(180),
  allowAlternateDish: z.boolean().default(false),
  /** The menu as dishes only (before Phase 15d), or as items. */
  dishIds: DishIds.optional(),
  items: Items.optional(),
  /** The college's own time, as a datetime-local field gives it (audit A60); or an instant in UTC. */
  publishAt: z.iso
    .datetime({ local: true })
    .refine((at) => at >= '2000-01-01' && at < '2101-01-01', 'A time between 2000 and 2100')
    .optional(),
  /** The planner was told of a clash in the lab, and books anyway. */
  bookAnyway: z.boolean().default(false),
};
// Phase 15d. A new practical takes the defaults; a change keeps what it leaves out.
const EndTime = Time.nullable();
const LabId = z.uuid().nullable();
/** Pax for the whole practical; a dish may have its own. */
const Pax = z.number().int().min(1).max(500).nullable();
/** now: students see it at once; at: from publishAt; draft: only staff see it. */
const Publish = z.enum(['now', 'at', 'draft']);
const menuOnce = (c: { dishIds?: unknown; items?: unknown }) =>
  c.dishIds === undefined || c.items === undefined;
const once = { path: ['items'], message: 'Send the menu once.' };
const Changes = z
  .object({
    ...Fields,
    endTime: EndTime.default(null),
    labId: LabId.default(null),
    pax: Pax.default(null),
    publish: Publish.default('now'),
  })
  .refine(menuOnce, once);
const Change = z
  .object({
    ...Fields,
    endTime: EndTime.optional(),
    labId: LabId.optional(),
    pax: Pax.optional(),
    publish: Publish.optional(),
    /** The copy the planner read (audit A24): a change saved since is never overwritten unseen. */
    updatedAt: z.iso.datetime().optional(),
  })
  .refine(menuOnce, once);
const NewSession = Changes.and(
  z.object({
    kind: z.enum(KINDS),
    batchId: z.uuid(),
    /** Copying a past session (J3.3): the planner starts from its menu. */
    copiedFromSessionId: z.uuid().optional(),
    /** Made when the planner opens: sent again after a lost answer, it is planned once (A77). */
    clientId: z.uuid().optional(),
  }),
);
type ChangesInput = z.infer<typeof Changes>;

const Dish = z.object({
  id: z.string(),
  code: z.string(),
  name: z.string(),
  archived: z.boolean(),
  /** A dish or an activity (ADR-0028): the student's screen names it so. */
  kind: z.enum(['dish', 'activity']),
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
  /** publishedAt in the college's time, as a datetime-local field takes it (audit A60). */
  publishAtLocal: z.string().nullable(),
  /** The version a change sends back (audit A24). */
  updatedAt: z.string(),
  labClashAccepted: z.boolean(),
  /** Until when students pick their dishes (Phase 15e); null, picking never closes. */
  pickingClosesAt: z.string().nullable(),
  /** The menu with what the planner set for each dish, in order. */
  items: z.array(
    z.object({
      dishId: z.string(),
      courseId: z.string().nullable(),
      pax: z.number().nullable(),
      teamSize: z.number().nullable(),
      note: z.string().nullable(),
      /** Students on this dish: its places taken (Phase 15e). */
      taken: z.number(),
      /** Its teams so far, by number, with how many students each has (Phase 21a). No names. */
      teams: z.array(z.object({ no: z.number(), students: z.number() })),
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
      sql<string | null>`to_char(s.published_at at time zone ${zone}, 'YYYY-MM-DD"T"HH24:MI')`.as(
        'publish_at_local',
      ),
      's.updated_at',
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
  const [members, menu, onDishes, pickingMinutes] = await Promise.all([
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
            'd.kind',
            'i.course_id',
            'i.pax',
            'i.team_size',
            'i.note',
          ])
          .where('i.session_id', 'in', sessionIds)
          .orderBy('i.position')
          .execute(),
    sessionIds.length === 0
      ? []
      : db
          .selectFrom('work_records')
          .select(['session_id', 'dish_id', 'team_no', sql<number>`count(*)::int`.as('taken')])
          .where('session_id', 'in', sessionIds)
          .groupBy(['session_id', 'dish_id', 'team_no'])
          .orderBy('team_no')
          .execute(),
    setting(db, 'practical.picking_minutes'),
  ]);
  const teams = new Map<string, { no: number; students: number }[]>();
  for (const x of onDishes) {
    const key = `${x.session_id}:${x.dish_id}`;
    teams.set(key, [...(teams.get(key) ?? []), { no: x.team_no, students: x.taken }]);
  }
  const taken = new Map(
    [...teams].map(([key, list]) => [key, list.reduce((sum, one) => sum + one.students, 0)]),
  );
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
            kind: d.kind === 'activity' ? ('activity' as const) : ('dish' as const),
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
          publishAtLocal: r.publish_at_local,
          updatedAt: r.updated_at.toISOString(),
          labClashAccepted: r.lab_clash_accepted,
          pickingClosesAt:
            pickingMinutes > 0
              ? new Date(r.starts_at.getTime() + pickingMinutes * 60_000).toISOString()
              : null,
          items: menuOfThis.map((d) => ({
            dishId: d.id,
            courseId: d.course_id,
            pax: d.pax,
            teamSize: d.team_size,
            note: d.note,
            taken: taken.get(`${r.id}:${d.id}`) ?? 0,
            teams: teams.get(`${r.id}:${d.id}`) ?? [],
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
  (input.dishIds ?? []).map((dishId) => ({ dishId, pax: null, teamSize: null, note: null }));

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
  // An outside activity may have dishes the students cook there and record as in a lab (Kishan,
  // 13 Dec 2026); with none, it takes attendance only.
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
    const notOffered = (id: string | null | undefined) => {
      const course = id ? byId.get(id) : undefined;
      const parent = course?.parent_id ? byId.get(course.parent_id) : undefined;
      return course && (!course.is_offered || parent?.is_offered === false)
        ? `${parent ? `${parent.name} · ` : ''}${course.name}`
        : null;
    };
    for (const [i, item] of menu.entries()) {
      const dish = dishes.find((d) => d.id === item.dishId);
      const courseId = item.courseId === undefined ? (dish?.course_id ?? null) : item.courseId;
      if (courseId && !byId.has(courseId))
        throw invalid(`items.${i}.courseId`, 'There is no such course.');
      // Shown as the syllabus has it, never on a menu here, whichever course the menu gives it
      // (Kishan, 13 Dec 2026). A dish already on this session stays, as an archived one does.
      const refused = keep.has(item.dishId)
        ? null
        : (notOffered(courseId) ?? notOffered(dish?.course_id));
      if (refused)
        throw invalid(
          `items.${i}.dishId`,
          `“${dish?.name ?? ''}” is in ${refused}, which this college does not offer.`,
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
    // Semesters written before overlaps were refused may share a day: the later one has it, as
    // academic.ts refile() decides (audit A29).
    .orderBy('starts_on', 'desc')
    .limit(1)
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
/** The time chosen: an instant ending in Z, else the college's own clock time (audit A60). */
const publishInstant = (at: string, zone: string) =>
  at.endsWith('Z')
    ? sql<Date>`${at}::timestamptz`
    : sql<Date>`${at}::timestamp at time zone ${zone}`;
/** When students see it: now, the time chosen (now if already gone), or not yet (a draft). */
const publishedAt = (input: ChangesInput, zone: string) =>
  input.publish === 'draft'
    ? null
    : input.publish === 'at' && input.publishAt
      ? sql<Date>`greatest(${publishInstant(input.publishAt, zone)}, now())`
      : sql<Date>`now()`;

/** A practical students would first see after it starts could not be picked or scanned (A60). */
async function refuseLatePublish(trx: Db, input: ChangesInput, zone: string): Promise<void> {
  if (input.publish !== 'at' || !input.publishAt) return;
  const { rows } = await sql<{
    late: boolean;
  }>`select ${publishInstant(input.publishAt, zone)} > ${startsAt(input, zone)} as late`.execute(
    trx,
  );
  if (rows[0]?.late)
    throw invalid(
      'publishAt',
      'Students would see it only after it starts. Choose a time before the start.',
    );
}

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
): Promise<{ id: string; message: string }[]> {
  if (!input.labId) return [];
  // One lab is booked by one planner at a time, so two at the same moment cannot both miss each
  // other (review, 14 Dec 2026).
  await sql`select pg_advisory_xact_lock(hashtext(${`lab:${input.labId}`}))`.execute(trx);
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
      's.id',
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
    // A removed batch's practicals book nothing (audit A58).
    .where('b.status', '=', ITEM_STATUS.active)
    .$if(exceptId !== null, (q) => q.where('s.id', '!=', exceptId ?? ''))
    .where('s.lab_id', '=', input.labId)
    .where(sql<boolean>`s.starts_at < ${end}`)
    .where(
      sql<boolean>`${start} < coalesce(s.ends_at, s.starts_at + make_interval(mins => s.upload_window_minutes::int))`,
    )
    .orderBy('s.starts_at')
    .limit(5)
    .execute();
  // Functions booked in the lab (ADR-0032), counted as functions.ts counts them; the time only,
  // never who booked it (audit A41).
  const functions = await trx
    .selectFrom('functions as o')
    .leftJoin('labs as l', 'l.id', 'o.lab_id')
    .select([
      'o.id',
      'l.name as lab',
      sql<string>`to_char(o.starts_at at time zone ${zone}, 'HH24:MI')`.as('from'),
      sql<string>`to_char(o.ends_at at time zone ${zone}, 'HH24:MI')`.as('to'),
    ])
    .where('o.status', 'not in', [
      FUNCTION_STATUS.cancelled,
      FUNCTION_STATUS.refused,
      FUNCTION_STATUS.withdrawn,
    ])
    .where('o.lab_id', '=', input.labId)
    .where(sql<boolean>`o.starts_at < ${end}`)
    .where(sql<boolean>`${start} < o.ends_at`)
    .orderBy('o.starts_at')
    .limit(5)
    .execute();
  return [
    ...rows.map((r) => ({
      id: r.id,
      message: r.same_batch
        ? `${r.batch} already has a practical from ${r.from} to ${r.to}${r.lab ? ` in ${r.lab}` : ''}.`
        : `${r.lab ?? 'The lab'} is booked from ${r.from} to ${r.to} for ${r.batch}${r.by ? ` (${r.by})` : ''}.`,
    })),
    ...functions.map((o) => ({
      id: o.id,
      message: `${o.lab ?? 'The lab'} is booked for a function from ${o.from} to ${o.to}.`,
    })),
  ];
}

/** Told of a clash and not booking anyway: the planner's answer, the clashes in words. */
function refuseClash(clashes: { message: string }[], bookAnyway: boolean): void {
  if (clashes.length > 0 && !bookAnyway)
    throw new HttpError(
      409,
      'clash',
      clashes.map((c) => c.message).join(' '),
      clashes.map(({ message }) => ({ path: 'labId', message })),
    );
}

/**
 * Today's practical in a lab now (Phase 15g), for a lab's screen: the one whose attendance time
 * around its start covers now comes first, so the next of two back to back opens on time; then one
 * under way. With none, when the next one today starts. Published, not cancelled practicals only.
 */
export async function labNow(
  db: Db,
  labId: string,
  zone: string,
): Promise<{ current: { id: string; startsAt: Date } | null; nextStartsAt: Date | null }> {
  const auto = await setting(db, 'attendance.auto_minutes');
  const rows = await db
    .selectFrom('activity_sessions as s')
    .select([
      's.id',
      's.starts_at',
      sql<Date>`coalesce(s.ends_at, s.starts_at + make_interval(mins => s.upload_window_minutes::int))`.as(
        'ends_at',
      ),
    ])
    .where('s.lab_id', '=', labId)
    .where('s.status', '!=', SESSION_STATUS.archived)
    .where('s.published_at', '<=', sql<Date>`now()`)
    .where('s.scheduled_on', '=', todayIn(zone))
    .orderBy('s.starts_at')
    .execute();
  const now = Date.now();
  const aroundStart = rows.find(
    (r) =>
      auto > 0 &&
      now >= r.starts_at.getTime() - auto * 60_000 &&
      now < r.starts_at.getTime() + auto * 60_000,
  );
  const underWay = rows.find((r) => now >= r.starts_at.getTime() && now < r.ends_at.getTime());
  const current = aroundStart ?? underWay;
  const next = rows.find((r) => r.starts_at.getTime() > now && r.id !== current?.id);
  return {
    current: current ? { id: current.id, startsAt: current.starts_at } : null,
    nextStartsAt: current ? null : (next?.starts_at ?? null),
  };
}

/** The college's time zone for a request (its own, else India's). */
export function zoneFor(req: FastifyRequest): string {
  return zoneOf(req);
}

export function registerSessions(router: Router, db: Db): void {
  // The principal's choice (Phase 15e): how long after a practical's start students may still pick
  // a dish. 0: picking never closes.
  const PracticalSettings = z.object({ pickingMinutes: z.number().int().min(0).max(1440) });
  const readSettings = async () => ({
    pickingMinutes: await setting(db, 'practical.picking_minutes'),
  });
  router.guarded({
    method: 'GET',
    url: '/api/settings/practicals',
    permission: 'settings.manage',
    response: PracticalSettings,
    handler: () => readSettings(),
  });
  router.guarded({
    method: 'PUT',
    url: '/api/settings/practicals',
    permission: 'settings.manage',
    body: PracticalSettings,
    response: PracticalSettings,
    handler: async ({ user, body, req }) => {
      const before = await readSettings();
      await db.transaction().execute(async (trx) => {
        await setSettings(trx, user.id, { 'practical.picking_minutes': body.pickingMinutes });
        await writeAudit(trx, {
          actorId: user.id,
          action: 'settings.practicals_changed',
          entityType: 'tenant_settings',
          before,
          after: body,
          requestId: req.id,
        });
      });
      return readSettings();
    },
  });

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
        if (body.clientId) {
          // One at a time for this id, before the lab is looked at: it would clash with itself.
          await sql`select pg_advisory_xact_lock(hashtext(${`session:${body.clientId}`}))`.execute(
            trx,
          );
          const sent = await trx
            .selectFrom('activity_sessions as s')
            .select([
              's.id',
              's.batch_id',
              's.created_by',
              's.kind',
              's.lab_id',
              's.pax',
              sql<boolean>`s.starts_at = ${startsAt(body, zone)}
                and s.ends_at is not distinct from ${endsAt(body, zone)}`.as('same_time'),
              sql<string[]>`array(select dish_id::text from session_items
                where session_id = s.id order by 1)`.as('dishes'),
            ])
            .where('s.id', '=', body.clientId)
            .executeTakeFirst();
          if (sent) {
            const same =
              sent.created_by === user.id &&
              sent.batch_id === batch.id &&
              sent.kind === body.kind &&
              sent.lab_id === body.labId &&
              sent.pax === body.pax &&
              sent.same_time &&
              sent.dishes.join() ===
                menuOf(body)
                  .map((i) => i.dishId.toLowerCase())
                  .toSorted()
                  .join();
            if (!same) throw alreadySaved();
            return { id: sent.id };
          }
        }
        const { termId, courses } = await checkChanges(
          trx,
          body.kind,
          batch.programme_id,
          batch.id,
          body,
        );
        if (body.publish === 'at' && !body.publishAt)
          throw invalid('publishAt', 'Choose when students see it.');
        if (body.endTime !== null && body.endTime <= body.startTime)
          throw invalid('endTime', 'The end comes after the start.');
        await refuseLatePublish(trx, body, zone);
        const clashes = await clashesWith(trx, zone, body, batch.id, null);
        refuseClash(clashes, body.bookAnyway);
        const { id } = await trx
          .insertInto('activity_sessions')
          .values({
            ...(body.clientId ? { id: body.clientId } : {}),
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
            published_at: publishedAt(body, zone),
            // A draft is a draft in the session's status too; publishing it is in its history.
            status: body.publish === 'draft' ? SESSION_STATUS.draft : SESSION_STATUS.open,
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
            // Ids only: the clash sentences name people, and the audit log keeps for good.
            bookedOver: clashes.map((c) => c.id),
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
    body: Change,
    response: Ok,
    handler: async ({ user, params, body: change, req }) => {
      const zone = zoneOf(req);
      const session = await visibleSession(db, user, zone, params.id);
      if (!session.canManage) throw notFound();
      // Students already see it, and may have started: it stays published (J3.6).
      if (session.publishState === 'published' && change.publish && change.publish !== 'now')
        throw invalid('publish', 'Students already see this practical: it stays published.');
      // What the change leaves out stays as it is, each dish's settings included (review, 14 Dec
      // 2026): a screen from before Phase 15d sends none of them.
      const stored = new Map(session.items.map((i) => [i.dishId, i]));
      const body: ChangesInput = {
        ...change,
        endTime: change.endTime === undefined ? session.endTime : change.endTime,
        labId: change.labId === undefined ? session.labId : change.labId,
        pax: change.pax === undefined ? session.pax : change.pax,
        publish:
          change.publish ??
          (session.publishState === 'draft'
            ? 'draft'
            : session.publishState === 'scheduled'
              ? 'at'
              : 'now'),
        publishAt: change.publishAt ?? session.publishedAt ?? undefined,
        dishIds: undefined,
        items:
          change.items ??
          (change.dishIds ?? session.items.map((i) => i.dishId)).map(
            (dishId) => stored.get(dishId) ?? { dishId, pax: null, teamSize: null, note: null },
          ),
      };
      if (body.endTime !== null && body.endTime <= body.startTime)
        throw invalid('endTime', 'The end comes after the start.');
      if (body.publish === 'at' && !body.publishAt)
        throw invalid('publishAt', 'Choose when students see it.');
      const batch = await db
        .selectFrom('batches')
        .select('programme_id')
        .where('id', '=', session.batchId)
        .executeTakeFirstOrThrow();
      await db.transaction().execute(async (trx) => {
        // One change at a time, and no sheet is started on a dish while the menu is replaced.
        // Its day and semester are read here too: a change saved since the read moved them (A59).
        const { rows: locked } = await sql<{
          updated_at: Date;
          term_id: string | null;
          on: string;
        }>`select updated_at, term_id, scheduled_on::text as on from activity_sessions where id = ${session.id} for update`.execute(
          trx,
        );
        // Saved by someone else since the planner read it (audit A24); the whole form would undo it.
        if (
          change.updatedAt !== undefined &&
          locked[0]?.updated_at.toISOString() !== change.updatedAt
        )
          throw new HttpError(
            409,
            'stale',
            'Someone else saved this practical while you had it open. What you entered is still here: check it, then save again to keep it over theirs.',
          );
        if (session.publishState !== 'published') await refuseLatePublish(trx, body, zone);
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
        refuseClash(clashes, body.bookAnyway);
        const published = session.publishState === 'published';
        const status = body.publish === 'draft' ? SESSION_STATUS.draft : SESSION_STATUS.open;
        const termBefore = locked[0]?.term_id ?? null;
        const dayBefore = locked[0]?.on ?? session.scheduledOn;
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
            ...(published ? {} : { published_at: publishedAt(body, zone), status }),
            lab_clash_accepted: clashes.length > 0,
          })
          .where('id', '=', session.id)
          .where('status', '!=', SESSION_STATUS.archived)
          .returning('id')
          .executeTakeFirst();
        if (!changed) throw notFound();
        // Moved to another day: the sheets not yet submitted that still carry the old day take
        // the new one and its semester; a date the student wrote, or a signed sheet, stays (audit A59).
        let sheetsMoved = 0;
        if (body.scheduledOn !== dayBefore || termId !== termBefore) {
          const term = termId
            ? await trx
                .selectFrom('terms')
                .select('semester_no')
                .where('id', '=', termId)
                .executeTakeFirst()
            : undefined;
          const moved = await trx
            .updateTable('work_records')
            .set({ record_on: body.scheduledOn, semester_no: term?.semester_no ?? null })
            .where('session_id', '=', session.id)
            .where('status', '=', RECORD_STATUS.draft)
            .where('record_on', '=', dayBefore)
            .executeTakeFirst();
          sheetsMoved = Number(moved.numUpdatedRows);
        }
        await saveMenu(trx, session.id, menuOf(body), courses);
        if (!published && session.status !== status)
          await recordStatus(trx, {
            entityType: 'activity_session',
            entityId: session.id,
            from: session.status,
            to: status,
            actorId: user.id,
            reason:
              status === SESSION_STATUS.draft
                ? 'draft'
                : body.publish === 'at'
                  ? 'scheduled'
                  : 'published',
          });
        await writeAudit(trx, {
          actorId: user.id,
          action: 'session.updated',
          entityType: 'activity_session',
          entityId: session.id,
          before: {
            subjectId: session.subjectId,
            termId: termBefore,
            scheduledOn: dayBefore,
            startTime: session.startTime,
            uploadWindowMinutes: session.uploadWindowMinutes,
            allowAlternateDish: session.allowAlternateDish,
            dishIds: session.dishes.map((d) => d.id),
            labId: session.labId,
            endTime: session.endTime,
            pax: session.pax,
            publishState: session.publishState,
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
            bookedOver: clashes.map((c) => c.id),
            ...(sheetsMoved > 0 ? { sheetsMoved } : {}),
          },
          requestId: req.id,
        });
      });
      // It runs in another lab: every team of it draws from that lab's store, what was already
      // taken going back to the store it came from (audit A18).
      if (body.labId !== session.labId) await syncAfter(db, await teamsOf(db, session.id), true);
      return { ok: true as const };
    },
  });

  // The professor's live view of a practical (Phase 15f): who is on which dish, how far each sheet
  // has got, and who has no dish yet. For the staff who manage it; names are their own students'.
  const LiveStudent = z.object({
    studentId: z.string(),
    name: z.string(),
    /** Shown beside the name wherever staff see a student (Kishan, 15 Dec 2026). */
    urn: z.string().nullable(),
    recordId: z.string(),
    /** Which team of the dish they cook in: students with one number cooked together (Phase 21a). */
    teamNo: z.number(),
    status: z.string(),
    /** Lines with no amount that need a price: costing is not complete. */
    unpriced: z.number(),
    photos: z.number(),
    /** The ready dish photos, oldest first, for the photo wall (Phase 15h). */
    photoIds: z.array(z.string()),
    updatedAt: z.string(),
  });
  router.guarded({
    method: 'GET',
    url: '/api/sessions/:id/live',
    permission: 'sessions.manage',
    params: IdParams,
    response: z.object({
      dishes: z.array(
        z.object({
          dishId: z.string(),
          name: z.string(),
          /** Its course on this menu, for the photo wall's order (Phase 15h). */
          courseId: z.string().nullable(),
          teamSize: z.number().nullable(),
          onMenu: z.boolean(),
          students: z.array(LiveStudent),
        }),
      ),
      unplaced: z.array(
        z.object({ studentId: z.string(), name: z.string(), urn: z.string().nullable() }),
      ),
      students: z.number(),
      /** Dishes from the subject's syllabus a student may be put on, when the practical allows. */
      syllabus: z.array(z.object({ dishId: z.string(), name: z.string() })),
    }),
    handler: async ({ user, params, req }) => {
      const session = await visibleSession(db, user, zoneOf(req), params.id);
      if (!session.canManage) throw notFound();
      const [students, records, syllabus] = await Promise.all([
        db
          .selectFrom('batch_members as m')
          .innerJoin('users as u', 'u.id', 'm.user_id')
          .select(['u.id', 'u.name', 'u.urn'])
          .where('m.batch_id', '=', session.batchId)
          .where('m.member_kind', '=', 'student')
          .where('m.left_on', 'is', null)
          .orderBy('u.name')
          .execute(),
        db
          .selectFrom('work_records as r')
          .innerJoin('users as u', 'u.id', 'r.student_id')
          .select([
            'r.id',
            'r.student_id',
            'u.name',
            'u.urn',
            'r.dish_id',
            'r.dish_name',
            'r.team_no',
            'r.status',
            'r.updated_at',
            (eb) =>
              eb
                .selectFrom('record_ingredient_lines as l')
                .select(sql<number>`count(*)::int`.as('n'))
                .whereRef('l.record_id', '=', 'r.id')
                .where('l.removed_at', 'is', null)
                .where('l.amount_paise', 'is', null)
                .where('l.is_unpriced', '=', false)
                .as('unpriced'),
            (eb) =>
              eb
                .selectFrom('media as p')
                .select(
                  sql<string[]>`coalesce(array_agg(p.id order by p.created_at), '{}')`.as('ids'),
                )
                .where('p.entity_type', '=', 'work_record')
                .whereRef('p.entity_id', '=', 'r.id')
                .where('p.kind', '=', 'dish_photo')
                .where('p.status', '=', 'ready')
                .as('photo_ids'),
          ])
          .where('r.session_id', '=', session.id)
          .orderBy('u.name')
          .execute(),
        session.allowAlternateDish && session.subjectId
          ? db
              .selectFrom('syllabus_items as i')
              .innerJoin('dishes as d', 'd.id', 'i.dish_id')
              .select(['d.id', 'd.name'])
              .where('i.subject_id', '=', session.subjectId)
              .where('d.status', '=', ITEM_STATUS.active)
              .orderBy('d.name')
              .execute()
          : [],
      ]);
      const view = (r: (typeof records)[number]) => ({
        studentId: r.student_id,
        name: r.name,
        urn: r.urn,
        recordId: r.id,
        teamNo: r.team_no,
        status: r.status,
        unpriced: r.unpriced ?? 0,
        photos: (r.photo_ids ?? []).length,
        photoIds: r.photo_ids ?? [],
        updatedAt: r.updated_at.toISOString(),
      });
      const menu = new Map(session.items.map((i) => [i.dishId, i]));
      const names = new Map(session.dishes.map((d) => [d.id, d.name]));
      // The menu in order, then any dish picked from the syllabus instead.
      const others = [
        ...new Set(records.map((r) => r.dish_id).filter((id) => id !== null && !menu.has(id))),
      ];
      const placed = new Set(records.map((r) => r.student_id));
      return {
        dishes: [
          ...session.items.map((i) => ({
            dishId: i.dishId,
            name: names.get(i.dishId) ?? '',
            courseId: i.courseId,
            teamSize: i.teamSize,
            onMenu: true,
            students: records.filter((r) => r.dish_id === i.dishId).map(view),
          })),
          ...others.map((id) => ({
            dishId: id ?? '',
            name: records.find((r) => r.dish_id === id)?.dish_name ?? '',
            courseId: null,
            teamSize: null,
            onMenu: false,
            students: records.filter((r) => r.dish_id === id).map(view),
          })),
        ],
        unplaced: students
          .filter((x) => !placed.has(x.id))
          .map((x) => ({ studentId: x.id, name: x.name, urn: x.urn })),
        students: students.length,
        syllabus: syllabus
          .filter((d) => !menu.has(d.id))
          .map((d) => ({ dishId: d.id, name: d.name })),
      };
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
      // Cancelled before its start, it used nothing: what its sheets took goes back (audit A15);
      // once started, its usage stays (ADR-0033 rule 2).
      await syncAfter(db, await teamsOf(db, session.id));
      return { ok: true as const };
    },
  });
}
