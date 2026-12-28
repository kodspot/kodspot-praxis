// Functions (Phase 23a; Kishan, 24 Dec 2026): the lunches, meetings and parties the college
// caters for a customer. A professor the principal allows plans one (the paper "Function
// Prospectus", every field of it), the principal permits or refuses it, and may withdraw the
// permission. A change to what was permitted (date, time, venue, price, kind, more guests) goes
// back to the principal; the menu and the arrangements never do. Not a practical: no batch.
// Only those who plan functions and the principal read one here; the chef and the students put on
// a function come with the team (Phase 23b). The customer never signs in.
import { recordStatus, sql, writeAudit, type Db, type Queue } from '@praxis/db';
import {
  can,
  changedTerms,
  FUNCTION_STATUS,
  functionNumber,
  ITEM_STATUS,
  SESSION_STATUS,
  type PermissionKey,
  type PermittedTerms,
  type RequestUser,
} from '@praxis/shared';
import { z } from 'zod';
import { effectivePermissions } from '../request-user.ts';
import {
  addUpdate,
  membership,
  Needs,
  needsOf,
  notify,
  registerFunctionTeam,
  teamIds,
  TeamMember,
  teamOf,
  Update,
  updatesOf,
} from './function-team.ts';
import { HttpError, type Router } from '../routes.ts';
import { setSettings, setting } from '../settings.ts';
import { todayIn } from './sessions.ts';

const S = FUNCTION_STATUS;
const IdParams = z.object({ id: z.uuid() });
const invalid = (path: string, message: string) =>
  new HttpError(400, 'invalid_request', message, [{ path, message }]);
const notFound = () => new HttpError(404, 'not_found', 'There is no such banquet order.');
const OFF = 'Banquet orders are not in use at your college.';

const Day = z.iso
  .date()
  .refine((d) => d >= '2000-01-01' && d <= '2100-12-31', 'Use a date from 2000 to 2100.');
const Time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Write the time as 12:30.');
/** A line of the form: empty means not given. */
const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .transform((v) => v || null);
const Pax = z.number().int().min(1).max(10_000).nullable();
/**
 * A line of the menu (Phase 24): a dish chosen from the Catalogue (`dishId`, whose name it takes),
 * or words. Its course, and for how many guests it is cooked when that is not all of them. A bare
 * string is a line in words.
 */
const MenuLine = z.union([
  z
    .string()
    .trim()
    .min(1)
    .max(120)
    .transform((name) => ({ name, dishId: null, courseId: null, pax: null })),
  z.object({
    name: z.string().trim().min(1).max(120),
    dishId: z.uuid().nullable().default(null),
    courseId: z.uuid().nullable().default(null),
    pax: Pax.default(null),
  }),
]);
type MenuLine = z.output<typeof MenuLine>;
/** A menu line as the screens read it, with its course's name. */
const MenuLineView = z.object({
  name: z.string(),
  dishId: z.string().nullable(),
  courseId: z.string().nullable(),
  course: z.string().nullable(),
  pax: z.number().nullable(),
});
const Reason = z.string().trim().min(3).max(500);

const Changes = z
  .object({
    nature: z.string().trim().min(1).max(80),
    partyName: text(120),
    billTo: text(500),
    bookedBy: text(120),
    partyMobile: z
      .string()
      .nullable()
      .transform((v) => v?.replace(/[\s-]/g, '') || null)
      .refine((v) => v === null || /^\+?[0-9]{7,15}$/.test(v), {
        message: 'Write the mobile number in digits, such as 9876543210.',
      }),
    idCopyCollected: z.boolean(),
    paymentMode: text(80),
    /** The price of the menu per head. */
    pricePaise: z.number().int().min(0).max(100_000_000).nullable(),
    heldOn: Day.nullable(),
    startTime: Time.nullable(),
    endTime: Time.nullable(),
    bookedOn: Day.nullable(),
    labId: z.uuid().nullable(),
    venue: text(120),
    seating: text(120),
    paxMin: Pax,
    paxMax: Pax,
    service: text(120),
    vips: text(500),
    specialArrangements: text(1000),
    entranceExit: text(500),
    visitorBook: text(500),
    flowers: text(500),
    otherArrangements: text(1000),
    note: text(2000),
    /** The menu in serving order, one dish a line. */
    menu: z.array(MenuLine).max(80),
    /** Who plans it: left out, whoever makes it, or whoever has it now. */
    inChargeId: z.uuid().optional(),
    /** Told of a clash in the lab, and booking anyway. */
    bookAnyway: z.boolean().default(false),
  })
  .superRefine((f, ctx) => {
    const issue = (path: string, message: string) =>
      ctx.addIssue({ code: 'custom', path: [path], message });
    if (f.labId && f.venue) issue('venue', 'Choose a lab or write a place, not both.');
    if (f.startTime && !f.heldOn) issue('heldOn', 'Give the date of the function with its time.');
    if (f.endTime && !f.startTime) issue('startTime', 'Give the time the banquet order starts.');
    // shortcut: a function ends on the day it starts; one past midnight needs a second date field.
    if (f.startTime && f.endTime && f.endTime <= f.startTime)
      issue('endTime', 'The end time must be after the start time.');
    if (f.paxMin !== null && f.paxMax !== null && f.paxMin > f.paxMax)
      issue('paxMax', 'The most guests cannot be fewer than the least.');
  });
type Changes = z.output<typeof Changes>;

const Terms = z.object({
  heldOn: z.string().nullable(),
  startTime: z.string().nullable(),
  endTime: z.string().nullable(),
  labId: z.string().nullable(),
  venue: z.string().nullable(),
  pricePaise: z.number().nullable(),
  nature: z.string(),
  paxMax: z.number().nullable(),
  partyName: z.string().nullable().optional(),
});

const Summary = z.object({
  id: z.string(),
  number: z.string(),
  status: z.string(),
  nature: z.string(),
  partyName: z.string().nullable(),
  heldOn: z.string().nullable(),
  startTime: z.string().nullable(),
  endTime: z.string().nullable(),
  place: z.string().nullable(),
  paxMin: z.number().nullable(),
  paxMax: z.number().nullable(),
  inCharge: z.string(),
  /** Permitted before, and a change to what was permitted now waits for the principal. */
  changeWaiting: z.boolean(),
  /** The reader's own duty, where the list is of the functions they are put on. */
  myDuty: z.string().nullable(),
});

/**
 * What someone put on a function reads: when, where, the menu, their duty and who else is on it.
 * Never the booking party, the bill, the price, the VIPs or the planners' note. Staff also read
 * the arrangements; the kitchen duties also read what the menu needs, without its cost.
 */
const MemberView = z.object({
  as: z.literal('member'),
  id: z.string(),
  number: z.string(),
  status: z.string(),
  changeWaiting: z.boolean(),
  nature: z.string(),
  heldOn: z.string().nullable(),
  startTime: z.string().nullable(),
  endTime: z.string().nullable(),
  place: z.string().nullable(),
  paxMin: z.number().nullable(),
  paxMax: z.number().nullable(),
  seating: z.string().nullable(),
  service: z.string().nullable(),
  menu: z.array(z.string()),
  menuLines: z.array(MenuLineView),
  inCharge: z.string(),
  myDuty: z.string(),
  seen: z.boolean(),
  /** When the date, time, venue or menu last changed: what "I have read it" answers to. */
  changedAt: z.string(),
  arrangements: z
    .object({
      special: z.string().nullable(),
      entranceExit: z.string().nullable(),
      visitorBook: z.string().nullable(),
      flowers: z.string().nullable(),
      others: z.string().nullable(),
    })
    .nullable(),
  team: z.array(z.object({ name: z.string(), duty: z.string(), student: z.boolean() })),
  updates: z.array(Update),
  /** Older updates were left out: only the newest are shown (audit A47). */
  updatesCapped: z.boolean(),
  needs: Needs.nullable(),
});

const View = Summary.extend({
  as: z.literal('planner'),
  /** For each menu line, whether it is a dish of the Catalogue (its recipe can be scaled). */
  inCatalogue: z.array(z.boolean()),
  menuLines: z.array(MenuLineView),
  /** What the stores gave out for it, less what came back (Phase 24); null while the stores are off. */
  issuedPaise: z.number().nullable(),
  team: z.array(TeamMember),
  /** The reader is on the team themselves: whether they have read it as it is now. */
  mySeen: z.boolean().nullable(),
  /** When the date, time, venue or menu last changed: what "I have read it" answers to. */
  changedAt: z.string(),
  updates: z.array(Update),
  /** Older updates were left out: only the newest are shown (audit A47). */
  updatesCapped: z.boolean(),
  needs: Needs.nullable(),
  /** How many guests came: said when the function is completed (Phase 23d). */
  actualPax: z.number().nullable(),
  billTo: z.string().nullable(),
  bookedBy: z.string().nullable(),
  partyMobile: z.string().nullable(),
  idCopyCollected: z.boolean(),
  paymentMode: z.string().nullable(),
  pricePaise: z.number().nullable(),
  bookedOn: z.string().nullable(),
  labId: z.string().nullable(),
  venue: z.string().nullable(),
  labClashAccepted: z.boolean(),
  seating: z.string().nullable(),
  service: z.string().nullable(),
  vips: z.string().nullable(),
  specialArrangements: z.string().nullable(),
  entranceExit: z.string().nullable(),
  visitorBook: z.string().nullable(),
  flowers: z.string().nullable(),
  otherArrangements: z.string().nullable(),
  note: z.string().nullable(),
  menu: z.array(z.string()),
  inChargeId: z.string(),
  /** What the principal permitted, while that permission stands. */
  permitted: Terms.nullable(),
  permittedBy: z.string().nullable(),
  permittedAt: z.string().nullable(),
  /** The permitted terms that have changed since: what the principal is asked about. */
  changed: z.array(z.string()),
  /** What must be filled in before it can go to the principal. */
  missing: z.array(z.string()),
  updatedAt: z.string(),
  history: z.array(
    z.object({
      from: z.string().nullable(),
      to: z.string(),
      by: z.string().nullable(),
      reason: z.string().nullable(),
      at: z.string(),
    }),
  ),
  may: z.object({
    edit: z.boolean(),
    send: z.boolean(),
    decide: z.boolean(),
    withdraw: z.boolean(),
    cancel: z.boolean(),
    /** Completed: someone left off can be put on with what they did, or taken off (audit A43). */
    correct: z.boolean(),
  }),
});

/** Those who plan functions, and the principal who permits them. */
export const sees = (user: RequestUser) =>
  can(user, 'functions.manage') || can(user, 'functions.permit');
/** The most functions one list shows; the register (Phase 23e) reads any period in full. */
const LIST_CAP = 300;
const OVER: readonly string[] = [S.completed, S.cancelled];
const NOT_BOOKED: readonly string[] = [S.cancelled, S.refused, S.withdrawn];

export const zoneOf = async (db: Db) =>
  (await db.selectFrom('tenants').select('timezone').executeTakeFirstOrThrow()).timezone;
const at = (day: string | null, time: string | null, zone: string) =>
  day && time ? sql<Date>`(${day}::date + ${time}::time) at time zone ${zone}` : null;

export function rows(db: Db, zone: string) {
  return db
    .selectFrom('functions as f')
    .leftJoin('labs as l', 'l.id', 'f.lab_id')
    .innerJoin('users as ic', 'ic.id', 'f.in_charge_id')
    .leftJoin('users as pb', 'pb.id', 'f.permitted_by')
    .selectAll('f')
    .select([
      'l.name as lab_name',
      'ic.name as in_charge_name',
      'pb.name as permitted_by_name',
      sql<string | null>`to_char(f.starts_at at time zone ${zone}, 'HH24:MI')`.as('start_time'),
      sql<string | null>`to_char(f.ends_at at time zone ${zone}, 'HH24:MI')`.as('end_time'),
    ]);
}
export type Row = Awaited<ReturnType<ReturnType<typeof rows>['executeTakeFirstOrThrow']>>;

const termsOf = (r: Row): PermittedTerms => ({
  heldOn: r.held_on,
  startTime: r.start_time,
  endTime: r.end_time,
  labId: r.lab_id,
  venue: r.venue,
  pricePaise: r.price_paise,
  nature: r.nature,
  paxMax: r.pax_max,
  partyName: r.party_name,
});
const permittedOf = (r: Row): PermittedTerms | null => Terms.safeParse(r.permitted).data ?? null;

/** What the paper cannot go to the Registrar without. */
function missingOf(r: Row): string[] {
  return [
    r.party_name ? null : 'the name of the booking party',
    r.held_on ? null : 'the date',
    r.start_time && r.end_time ? null : 'the timings',
    r.lab_id || r.venue ? null : 'the venue',
    r.pax_max ? null : 'how many guests are expected',
  ].filter((x) => x !== null);
}

const summary = (r: Row, prefix: string, myDuty: string | null = null) => ({
  myDuty,
  id: r.id,
  number: functionNumber(r.number_prefix, r.number_year, r.number_seq),
  status: r.status,
  nature: r.nature,
  partyName: r.party_name,
  heldOn: r.held_on,
  startTime: r.start_time,
  endTime: r.end_time,
  place: r.lab_name ?? r.venue,
  paxMin: r.pax_min,
  paxMax: r.pax_max,
  inCharge: r.in_charge_name,
  changeWaiting: r.status === S.awaiting && r.permitted !== null,
});

/** Other bookings of the lab at that time: practicals and functions. A warning, as the planner's. */
async function clashesWith(
  trx: Db,
  zone: string,
  f: Pick<Changes, 'labId' | 'heldOn' | 'startTime' | 'endTime'>,
  exceptId: string | null,
): Promise<{ id: string; message: string }[]> {
  const start = at(f.heldOn, f.startTime, zone);
  const end = at(f.heldOn, f.endTime, zone);
  if (!f.labId || !start || !end) return [];
  // The planner's own lock: a practical and a function booked at one moment see each other.
  await sql`select pg_advisory_xact_lock(hashtext(${`lab:${f.labId}`}))`.execute(trx);
  const [practicals, functions] = await Promise.all([
    trx
      .selectFrom('activity_sessions as s')
      .innerJoin('batches as b', 'b.id', 's.batch_id')
      .select([
        's.id',
        'b.name as batch',
        sql<string>`to_char(s.starts_at at time zone ${zone}, 'HH24:MI')`.as('from'),
        sql<string>`to_char(coalesce(s.ends_at, s.starts_at + make_interval(mins => s.upload_window_minutes::int)) at time zone ${zone}, 'HH24:MI')`.as(
          'to',
        ),
      ])
      .where('s.status', '!=', SESSION_STATUS.archived)
      .where('b.status', '=', ITEM_STATUS.active)
      .where('s.lab_id', '=', f.labId)
      .where(sql<boolean>`s.starts_at < ${end}`)
      .where(
        sql<boolean>`${start} < coalesce(s.ends_at, s.starts_at + make_interval(mins => s.upload_window_minutes::int))`,
      )
      .orderBy('s.starts_at')
      .limit(5)
      .execute(),
    trx
      .selectFrom('functions as o')
      .select([
        'o.id',
        'o.nature',
        sql<string>`to_char(o.starts_at at time zone ${zone}, 'HH24:MI')`.as('from'),
        sql<string>`to_char(o.ends_at at time zone ${zone}, 'HH24:MI')`.as('to'),
      ])
      .where('o.status', 'not in', NOT_BOOKED)
      .$if(exceptId !== null, (q) => q.where('o.id', '!=', exceptId ?? ''))
      .where('o.lab_id', '=', f.labId)
      .where(sql<boolean>`o.starts_at < ${end}`)
      .where(sql<boolean>`${start} < o.ends_at`)
      .orderBy('o.starts_at')
      .limit(5)
      .execute(),
  ]);
  return [
    ...practicals.map((p) => ({
      id: p.id,
      message: `The lab has a practical of ${p.batch} from ${p.from} to ${p.to}.`,
    })),
    ...functions.map((o) => ({
      id: o.id,
      message: `The lab has another banquet order (${o.nature}) from ${o.from} to ${o.to}.`,
    })),
  ];
}

/** Two texts are the same one when these are equal, whatever their case or spacing. */
const tidy = (words: string) => words.trim().replace(/\s+/g, ' ').toLowerCase();

/** The form's columns, as stored. */
const columns = (f: Changes, zone: string) => ({
  nature: f.nature,
  party_name: f.partyName,
  bill_to: f.billTo,
  booked_by: f.bookedBy,
  party_mobile: f.partyMobile,
  id_copy_collected: f.idCopyCollected,
  payment_mode: f.paymentMode,
  price_paise: f.pricePaise,
  held_on: f.heldOn,
  starts_at: at(f.heldOn, f.startTime, zone),
  ends_at: at(f.heldOn, f.endTime, zone),
  booked_on: f.bookedOn,
  lab_id: f.labId,
  venue: f.venue,
  seating: f.seating,
  pax_min: f.paxMin,
  pax_max: f.paxMax,
  service: f.service,
  vips: f.vips,
  special_arrangements: f.specialArrangements,
  entrance_exit: f.entranceExit,
  visitor_book: f.visitorBook,
  flowers: f.flowers,
  other_arrangements: f.otherArrangements,
  note: f.note,
});

/**
 * Everyone who holds a permission now: by a role or the principal's grant, unless a grant takes it
 * away (as effectivePermissions works it out for one person). One query, however many people.
 */
async function holders(
  db: Db,
  permission: PermissionKey,
  statuses: string[] = ['active'],
): Promise<{ id: string; name: string }[]> {
  const now = new Date();
  return db
    .selectFrom('users as u')
    .select(['u.id', 'u.name'])
    .where('u.status', 'in', statuses)
    .where((eb) => {
      const grant = (effect: string) =>
        eb.exists(
          eb
            .selectFrom('user_permission_grants as g')
            .select('g.id')
            .whereRef('g.user_id', '=', 'u.id')
            .where('g.permission_key', '=', permission)
            .where('g.effect', '=', effect)
            .where('g.revoked_at', 'is', null)
            .where((e) => e.or([e('g.valid_until', 'is', null), e('g.valid_until', '>', now)])),
        );
      return eb.and([
        eb.or([
          eb.exists(
            eb
              .selectFrom('user_roles as ur')
              .innerJoin('role_permissions as rp', 'rp.role_id', 'ur.role_id')
              .select('ur.id')
              .whereRef('ur.user_id', '=', 'u.id')
              .where('rp.permission_key', '=', permission)
              .where((e) => e.or([e('ur.valid_until', 'is', null), e('ur.valid_until', '>', now)])),
          ),
          grant('allow'),
        ]),
        eb.not(grant('deny')),
      ]);
    })
    .orderBy('u.name')
    .execute();
}
/** Whoever may permit a function. */
const permitters = async (trx: Db) => (await holders(trx, 'functions.permit')).map((u) => u.id);

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "23-May-2031": a day as the screens write it (apps/web/src/dates.ts), months spelled here. */
const dayShort = (day: string): string => {
  const [y, m, d] = day.split('-');
  return `${d}-${MONTHS[Number(m) - 1]}-${y}`;
};

/** A function's length in hours, to the half hour: what a person worked unless said otherwise. */
export const lengthOf = (r: Row): number =>
  r.starts_at && r.ends_at
    ? Math.min(
        24,
        Math.round(
          ((new Date(r.ends_at).getTime() - new Date(r.starts_at).getTime()) / 3_600_000) * 2,
        ) / 2,
      )
    : 0;

/** "Lunch on 23-May-2031 (KLE/2026/004)": what an inbox entry says of a function. */
export const named = (r: Row) =>
  `${r.nature}${r.held_on ? ` on ${dayShort(r.held_on)}` : ''} (${functionNumber(r.number_prefix, r.number_year, r.number_seq)})`;

/** Where a person put on it stands: provisional until the principal has permitted it. */
const standingOf = (r: Row): string =>
  r.status === S.permitted || (r.status === S.awaiting && r.permitted !== null)
    ? 'It is confirmed.'
    : r.status === S.draft || r.status === S.awaiting
      ? 'It is provisional until the principal permits it.'
      : '';

/** "23-May-2031, 12:30–14:00, Lawn": what the team is told when any of it changes. */
const whenWhere = (r: Row): string =>
  [
    r.held_on ? dayShort(r.held_on) : 'no date yet',
    r.start_time ? `${r.start_time}${r.end_time ? `–${r.end_time}` : ''}` : null,
    r.lab_name ?? r.venue,
  ]
    .filter(Boolean)
    .join(', ');

/** The menu in serving order: course by course as the college serves them, then as written. */
export const menuOf = async (db: Db, functionId: string) => {
  const found = await db
    .selectFrom('function_items as i')
    .leftJoin('courses as c', 'c.id', 'i.course_id')
    .leftJoin('courses as top', 'top.id', 'c.parent_id')
    .select(['i.name', 'i.dish_id', 'i.course_id', 'c.name as course', 'i.pax'])
    .where('i.function_id', '=', functionId)
    // A course below another sits with it, after the course itself.
    .orderBy(sql`coalesce(top.position, c.position)`, sql`asc nulls last`)
    .orderBy(sql`case when top.id is null then -1 else c.position end`)
    .orderBy('i.position')
    .execute();
  return found.map((i) => ({
    name: i.name,
    dishId: i.dish_id,
    courseId: i.course_id,
    course: i.course,
    pax: i.pax,
  }));
};

const memberView = async (
  db: Db,
  r: Row,
  prefix: string,
  me: { duty: string; is_kitchen: boolean; seen_at: Date | null; is_student: boolean },
) => {
  const [items, team, { updates, capped }, needs] = await Promise.all([
    menuOf(db, r.id),
    teamOf(db, r.id, new Date(r.changed_at)),
    updatesOf(db, r.id, me.is_kitchen ? 'kitchen' : 'team'),
    me.is_kitchen ? needsOf(db, r.id, r.pax_max, false) : null,
  ]);
  return {
    as: 'member' as const,
    id: r.id,
    number: functionNumber(r.number_prefix, r.number_year, r.number_seq),
    status: r.status,
    changeWaiting: r.status === S.awaiting && r.permitted !== null,
    nature: r.nature,
    heldOn: r.held_on,
    startTime: r.start_time,
    endTime: r.end_time,
    place: r.lab_name ?? r.venue,
    paxMin: r.pax_min,
    paxMax: r.pax_max,
    seating: r.seating,
    service: r.service,
    menu: items.map((i) => i.name),
    menuLines: items,
    inCharge: r.in_charge_name,
    myDuty: me.duty,
    seen: me.seen_at !== null && new Date(me.seen_at) >= new Date(r.changed_at),
    changedAt: new Date(r.changed_at).toISOString(),
    // Free text that may name a guest: for staff, not for students.
    arrangements: me.is_student
      ? null
      : {
          special: r.special_arrangements,
          entranceExit: r.entrance_exit,
          visitorBook: r.visitor_book,
          flowers: r.flowers,
          others: r.other_arrangements,
        },
    team: team.map((m) => ({ name: m.name, duty: m.duty, student: m.student })),
    updates,
    updatesCapped: capped,
    needs,
  };
};

const view = async (trx: Db, user: RequestUser, r: Row, prefix: string) => {
  const [items, history, team, { updates, capped }, needs, issuedPaise] = await Promise.all([
    menuOf(trx, r.id),
    trx
      .selectFrom('status_events as e')
      .leftJoin('users as u', 'u.id', 'e.actor_id')
      .select(['e.from_status', 'e.to_status', 'u.name', 'e.reason', 'e.at'])
      .where('e.entity_type', '=', 'function')
      .where('e.entity_id', '=', r.id)
      .orderBy('e.at')
      .execute(),
    teamOf(trx, r.id, new Date(r.changed_at)),
    updatesOf(trx, r.id, 'planner'),
    // The cost is for those who plan; the principal permits with it in view.
    needsOf(trx, r.id, r.pax_max, true),
    issuedTo(trx, r.id),
  ]);
  const permitted = permittedOf(r);
  const manage = can(user, 'functions.manage');
  const permit = can(user, 'functions.permit');
  const open = !OVER.includes(r.status);
  return {
    ...summary(r, prefix),
    as: 'planner' as const,
    inCatalogue: items.map((i) => i.dishId !== null),
    menuLines: items,
    issuedPaise,
    team: team.map(({ kitchen: _kitchen, ...m }) => m),
    mySeen: team.find((m) => m.userId === user.id)?.seen ?? null,
    changedAt: new Date(r.changed_at).toISOString(),
    updates,
    updatesCapped: capped,
    needs,
    actualPax: r.actual_pax,
    billTo: r.bill_to,
    bookedBy: r.booked_by,
    partyMobile: r.party_mobile,
    idCopyCollected: r.id_copy_collected,
    paymentMode: r.payment_mode,
    pricePaise: r.price_paise,
    bookedOn: r.booked_on,
    labId: r.lab_id,
    venue: r.venue,
    labClashAccepted: r.lab_clash_accepted,
    seating: r.seating,
    service: r.service,
    vips: r.vips,
    specialArrangements: r.special_arrangements,
    entranceExit: r.entrance_exit,
    visitorBook: r.visitor_book,
    flowers: r.flowers,
    otherArrangements: r.other_arrangements,
    note: r.note,
    menu: items.map((i) => i.name),
    inChargeId: r.in_charge_id,
    permitted,
    permittedBy: permitted ? r.permitted_by_name : null,
    permittedAt: permitted && r.permitted_at ? new Date(r.permitted_at).toISOString() : null,
    changed: permitted ? changedTerms(permitted, termsOf(r)) : [],
    missing: missingOf(r),
    updatedAt: new Date(r.updated_at).toISOString(),
    history: history.map((h) => ({
      from: h.from_status,
      to: h.to_status,
      by: h.name,
      reason: h.reason,
      at: new Date(h.at).toISOString(),
    })),
    may: {
      edit: manage && open,
      send: manage && [S.draft, S.refused, S.withdrawn].some((s) => s === r.status),
      decide: permit && r.status === S.awaiting,
      withdraw: permit && (r.status === S.permitted || (r.status === S.awaiting && !!permitted)),
      cancel: manage && open,
      correct: manage && r.status === S.completed,
    },
  };
};

const reread = (trx: Db, zone: string, id: string) =>
  rows(trx, zone).where('f.id', '=', id).executeTakeFirstOrThrow();

/**
 * The menu, replaced. A line chosen from the Catalogue keeps its dish and takes the dish's name;
 * a line in words that names a dish of the Catalogue is linked to it (Phase 23b). A line with no
 * course takes its dish's.
 */
const replaceMenu = async (trx: Db, functionId: string, menu: MenuLine[]) => {
  await trx.deleteFrom('function_items').where('function_id', '=', functionId).execute();
  if (menu.length === 0) return;
  const dishIds = [...new Set(menu.flatMap((m) => (m.dishId ? [m.dishId] : [])))];
  const courseIds = [...new Set(menu.flatMap((m) => (m.courseId ? [m.courseId] : [])))];
  // The college's own only (row-level security): another college's id is not found.
  const [dishes, courses] = await Promise.all([
    dishIds.length === 0
      ? []
      : trx
          .selectFrom('dishes')
          .select(['id', 'name'])
          .where('id', 'in', dishIds)
          .where('kind', '=', 'dish')
          .execute(),
    courseIds.length === 0
      ? []
      : trx.selectFrom('courses').select('id').where('id', 'in', courseIds).execute(),
  ]);
  const dishName = new Map(dishes.map((d) => [d.id, d.name]));
  const course = new Set(courses.map((c) => c.id));
  for (const [i, line] of menu.entries()) {
    if (line.dishId && !dishName.has(line.dishId))
      throw invalid(`menu.${i}`, `${line.name} is not a dish of your Catalogue.`);
    if (line.courseId && !course.has(line.courseId))
      throw invalid(`menu.${i}`, `Choose a course of your college for ${line.name}.`);
  }
  await trx
    .insertInto('function_items')
    .values(
      menu.map((line, position) => ({
        function_id: functionId,
        position,
        name: (line.dishId && dishName.get(line.dishId)?.slice(0, 120)) || line.name,
        dish_id: line.dishId,
        course_id: line.courseId,
        pax: line.pax,
      })),
    )
    .execute();
  // By name, whatever its case or spacing; the college's own dishes only (row-level security).
  await sql`
    update function_items i set dish_id = (
      select d.id from dishes d
      where d.kind = 'dish' and d.status = 'active'
        and lower(regexp_replace(btrim(d.name), '[[:space:]]+', ' ', 'g'))
          = lower(regexp_replace(btrim(i.name), '[[:space:]]+', ' ', 'g'))
      order by d.id limit 1)
    where i.function_id = ${functionId} and i.dish_id is null`.execute(trx);
  await sql`
    update function_items i set course_id = d.course_id
    from dishes d
    where i.function_id = ${functionId} and d.id = i.dish_id and i.course_id is null`.execute(trx);
};

/**
 * The menu as one string: two are the same menu when these are equal. Read as the menu is shown,
 * course by course, and by the course a line has or its dish gives it: so a menu saved again in
 * the order it was read, or a line written before courses taking its dish's, is no change (review).
 */
const menuKey = async (trx: Db, functionId: string) =>
  JSON.stringify(
    await trx
      .selectFrom('function_items as i')
      .leftJoin('dishes as d', 'd.id', 'i.dish_id')
      .leftJoin('courses as c', (join) =>
        join.on(sql<boolean>`c.id = coalesce(i.course_id, d.course_id)`),
      )
      .leftJoin('courses as top', 'top.id', 'c.parent_id')
      .select(['i.name', 'i.dish_id', 'c.id as course', 'i.pax'])
      .where('i.function_id', '=', functionId)
      .orderBy(sql`coalesce(top.position, c.position)`, sql`asc nulls last`)
      .orderBy(sql`case when top.id is null then -1 else c.position end`)
      .orderBy('i.position')
      .execute(),
  );

/**
 * What the stores gave out for a function, less what came back, in paise; null while the stores
 * are off. An issue undone by a correction is not counted.
 */
export const issuedTo = async (db: Db, functionId: string): Promise<number | null> => {
  if (!(await setting(db, 'stores.enabled'))) return null;
  const { paise } = await db
    .selectFrom('stock_entries as e')
    .select(sql<string>`coalesce(-sum(e.value_paise), 0)::text`.as('paise'))
    .where('e.function_id', '=', functionId)
    .where((eb) =>
      eb.not(
        eb.exists(
          eb.selectFrom('stock_entries as c').select('c.id').whereRef('c.corrects_id', '=', 'e.id'),
        ),
      ),
    )
    .executeTakeFirstOrThrow();
  return Number(paise);
};

/** Whoever keeps a store in use, while the stores are on: told what a function will draw. */
const storeKeepers = async (trx: Db): Promise<string[]> => {
  if (!(await setting(trx, 'stores.enabled'))) return [];
  const found = await trx
    .selectFrom('store_managers as m')
    .innerJoin('stores as s', 's.id', 'm.store_id')
    .innerJoin('users as u', 'u.id', 'm.user_id')
    .select('m.user_id')
    .where('s.status', '=', 'active')
    .where('u.status', '=', 'active')
    .distinct()
    .execute();
  return found.map((m) => m.user_id);
};

const wrongStep = (message: string) => new HttpError(409, 'conflict', message);

const planners = (row: Row) => Promise.resolve([row.in_charge_id, row.created_by]);

/** Changed since the principal read it. */
const stale = () =>
  new HttpError(
    409,
    'stale',
    'This banquet order was changed while you had it open. Read it again, then decide.',
  );

export function registerFunctions(router: Router, db: Db, queue: Queue): void {
  /** A module that is off answers 404 and shows nowhere (SPEC section 6). */
  const requireOn = async () => {
    if (!(await setting(db, 'functions.enabled'))) throw new HttpError(404, 'not_found', OFF);
  };

  /** Inbox entries, pushed by the same transaction's job. They name no customer. */
  const tell = (
    trx: Db,
    tenantId: string,
    userIds: string[],
    entry: Parameters<typeof notify>[4],
  ) => notify(trx, queue, tenantId, userIds, entry);

  /** The function, held for a change. Someone who may not see functions is told there is none. */
  const held = async (trx: Db, user: RequestUser, zone: string, id: string) => {
    await requireOn();
    if (!sees(user)) throw notFound();
    const row = await rows(trx, zone).where('f.id', '=', id).forUpdate('f').executeTakeFirst();
    if (!row) throw notFound();
    return row;
  };

  registerFunctionTeam(router, db, queue, {
    requireOn,
    sees,
    held: async (trx, user, id) => {
      const row = await held(trx, user, await zoneOf(db), id);
      return {
        id: row.id,
        status: row.status,
        label: named(row),
        standing: standingOf(row),
        length: lengthOf(row),
      };
    },
  });

  /** Whoever is given a function to plan must be allowed to plan functions. */
  const requirePlanner = async (id: string) => {
    const person = await db
      .selectFrom('users')
      .select('id')
      .where('id', '=', id)
      .where('status', 'in', ['active', 'invited'])
      .executeTakeFirst();
    if (!person || !(await effectivePermissions(db, id, new Date())).has('functions.manage'))
      throw invalid('inChargeId', 'Choose someone who is allowed to plan banquet orders.');
  };

  // --- The module's switch (the principal's Settings) and its own set-up (Functions → Setup).
  const Switch = z.object({ enabled: z.boolean() });
  router.guarded({
    method: 'GET',
    url: '/api/settings/functions',
    permission: 'settings.manage',
    response: Switch,
    handler: async () => ({ enabled: await setting(db, 'functions.enabled') }),
  });
  router.guarded({
    method: 'PUT',
    url: '/api/settings/functions',
    permission: 'settings.manage',
    body: Switch,
    response: Switch,
    handler: async ({ user, body, req }) => {
      const before = { enabled: await setting(db, 'functions.enabled') };
      await db.transaction().execute(async (trx) => {
        await setSettings(trx, user.id, { 'functions.enabled': body.enabled });
        await writeAudit(trx, {
          actorId: user.id,
          action: 'settings.functions_changed',
          entityType: 'tenant_settings',
          before,
          after: body,
          requestId: req.id,
        });
      });
      return body;
    },
  });

  const Setup = z.object({
    numberPrefix: z
      .string()
      .trim()
      .max(40)
      .regex(/^[A-Za-z0-9 ./-]*$/, 'Use letters, digits, spaces, dots, dashes and slashes.'),
    /** The lines printed at the foot of every prospectus, one a line (Phase 23c). */
    printNotes: z.string().trim().max(600).optional(),
  });
  router.guarded({
    method: 'GET',
    url: '/api/functions/setup',
    permission: 'functions.read',
    response: Setup.extend({ example: z.string(), mayChange: z.boolean() }),
    handler: async ({ user }) => {
      await requireOn();
      if (!sees(user)) throw notFound();
      const numberPrefix = await setting(db, 'functions.number_prefix');
      const year = Number(todayIn(await zoneOf(db)).slice(0, 4));
      return {
        numberPrefix,
        printNotes: await setting(db, 'functions.print_notes'),
        example: functionNumber(numberPrefix, year, 1),
        mayChange: can(user, 'settings.manage'),
      };
    },
  });
  router.guarded({
    method: 'PUT',
    url: '/api/functions/setup',
    permission: 'settings.manage',
    body: Setup,
    response: z.object({ ok: z.literal(true) }),
    handler: async ({ user, body, req }) => {
      await requireOn();
      const before = {
        numberPrefix: await setting(db, 'functions.number_prefix'),
        printNotes: await setting(db, 'functions.print_notes'),
      };
      await db.transaction().execute(async (trx) => {
        await setSettings(trx, user.id, { 'functions.number_prefix': body.numberPrefix });
        // Left out, the notes stay as they are.
        if (body.printNotes !== undefined)
          await setSettings(trx, user.id, { 'functions.print_notes': body.printNotes });
        await writeAudit(trx, {
          actorId: user.id,
          action: 'settings.functions_changed',
          entityType: 'tenant_settings',
          before,
          after: body,
          requestId: req.id,
        });
      });
      return { ok: true as const };
    },
  });

  // --- What helps the next form (Phase 25). Both read the functions already kept: nothing more is
  // stored about a customer, and what is taken off a function is no longer offered.
  const TEXTS = [
    'nature',
    'payment_mode',
    'venue',
    'seating',
    'service',
    'special_arrangements',
    'entrance_exit',
    'visitor_book',
    'flowers',
    'other_arrangements',
  ] as const;
  const Offers = z.array(z.string());
  router.guarded({
    method: 'GET',
    url: '/api/functions/suggestions',
    permission: 'functions.manage',
    response: z.object({
      nature: Offers,
      paymentMode: Offers,
      venue: Offers,
      seating: Offers,
      service: Offers,
      specialArrangements: Offers,
      entranceExit: Offers,
      visitorBook: Offers,
      flowers: Offers,
      otherArrangements: Offers,
    }),
    handler: async () => {
      await requireOn();
      const past = await db
        .selectFrom('functions')
        .select([...TEXTS, 'party_name'])
        .orderBy('created_at', 'desc')
        .limit(500)
        .execute();
      /** The college's own words, most used first; one spelling of each, the latest. */
      const offer = (key: (typeof TEXTS)[number], most: number) => {
        const seen = new Map<string, { words: string; uses: number; parties: Set<string> }>();
        for (const f of past) {
          const words = f[key]?.trim();
          if (!words) continue;
          const one = seen.get(tidy(words)) ?? { words, uses: 0, parties: new Set<string>() };
          one.uses += 1;
          if (f.party_name) one.parties.add(tidy(f.party_name));
          seen.set(tidy(words), one);
        }
        return (
          [...seen.values()]
            // A text used for one customer only may be about that customer: it is offered once two
            // have had it. How a room is laid out or served is about none, so once is enough.
            .filter((o) => key === 'seating' || key === 'service' || o.parties.size > 1)
            .toSorted((x, y) => y.uses - x.uses)
            .slice(0, most)
            .map((o) => o.words)
        );
      };
      return {
        nature: offer('nature', 12),
        paymentMode: offer('payment_mode', 12),
        venue: offer('venue', 12),
        seating: offer('seating', 12),
        service: offer('service', 12),
        specialArrangements: offer('special_arrangements', 3),
        entranceExit: offer('entrance_exit', 3),
        visitorBook: offer('visitor_book', 3),
        flowers: offer('flowers', 3),
        otherArrangements: offer('other_arrangements', 3),
      };
    },
  });

  // A customer who comes again: how their latest function named them, so it is not typed twice.
  router.guarded({
    // A POST only to keep the name out of the address, which logs outside ours keep.
    method: 'POST',
    url: '/api/functions/customers',
    permission: 'functions.manage',
    body: z.object({ q: z.string().trim().min(2).max(120) }),
    response: z.array(
      z.object({
        partyName: z.string(),
        billTo: z.string().nullable(),
        bookedBy: z.string().nullable(),
        partyMobile: z.string().nullable(),
        paymentMode: z.string().nullable(),
        nature: z.string(),
        heldOn: z.string().nullable(),
      }),
    ),
    handler: async ({ body }) => {
      await requireOn();
      const found = await db
        .selectFrom('functions')
        .select([
          'party_name',
          'bill_to',
          'booked_by',
          'party_mobile',
          'payment_mode',
          'nature',
          'held_on',
        ])
        .where(sql<boolean>`strpos(lower(party_name), lower(${body.q})) > 0`)
        .orderBy('created_at', 'desc')
        .limit(200)
        .execute();
      const latest = new Map<string, (typeof found)[number]>();
      for (const f of found) {
        const name = tidy(f.party_name ?? '');
        if (name && !latest.has(name)) latest.set(name, f);
      }
      return [...latest.values()].slice(0, 8).map((f) => ({
        partyName: f.party_name ?? '',
        billTo: f.bill_to,
        bookedBy: f.booked_by,
        partyMobile: f.party_mobile,
        paymentMode: f.payment_mode,
        nature: f.nature,
        heldOn: f.held_on,
      }));
    },
  });

  // --- Reading.
  // Whether the college uses functions at all (for the menu), and the list: what is to come (and
  // what has no date yet), or what is past.
  router.guarded({
    method: 'GET',
    url: '/api/functions',
    permission: 'functions.read',
    query: z.object({ when: z.enum(['coming', 'past']).default('coming') }),
    response: z.object({
      enabled: z.boolean(),
      mayPlan: z.boolean(),
      /** Whether Functions belongs in this person's menu: it is on, and they plan or are on one. */
      show: z.boolean(),
      functions: z.array(Summary),
      /** There are more than the list holds: the oldest (past) or the furthest (coming) are left out. */
      capped: z.boolean(),
    }),
    handler: async ({ user, query }) => {
      const enabled = await setting(db, 'functions.enabled');
      const mayPlan = can(user, 'functions.manage');
      if (!enabled) return { enabled, mayPlan, show: false, functions: [], capped: false };
      const zone = await zoneOf(db);
      const today = todayIn(zone);
      const prefix = await setting(db, 'functions.number_prefix');
      if (!sees(user)) {
        // Someone on the team: the functions they are put on, without the booking party.
        const mine = await rows(db, zone)
          .innerJoin('function_assignments as me', (join) =>
            join.onRef('me.function_id', '=', 'f.id').on('me.user_id', '=', user.id),
          )
          .innerJoin('function_duties as md', 'md.id', 'me.duty_id')
          .select('md.name as my_duty')
          .$if(query.when === 'past', (q) =>
            q.where('f.held_on', '<', today).orderBy('f.held_on', 'desc'),
          )
          .$if(query.when !== 'past', (q) =>
            q
              .where((eb) => eb.or([eb('f.held_on', '>=', today), eb('f.held_on', 'is', null)]))
              .orderBy(sql`f.held_on asc nulls first`)
              .orderBy('f.starts_at'),
          )
          .limit(LIST_CAP + 1)
          .execute();
        const any =
          mine.length > 0 ||
          (await db
            .selectFrom('function_assignments')
            .select('id')
            .where('user_id', '=', user.id)
            .limit(1)
            .executeTakeFirst()) !== undefined;
        return {
          enabled,
          mayPlan,
          show: any,
          functions: mine
            .slice(0, LIST_CAP)
            .map((r) => ({ ...summary(r, prefix, r.my_duty), partyName: null })),
          capped: mine.length > LIST_CAP,
        };
      }
      const found =
        query.when === 'past'
          ? await rows(db, zone)
              .where('f.held_on', '<', today)
              .orderBy('f.held_on', 'desc')
              .orderBy('f.starts_at', 'desc')
              .limit(LIST_CAP + 1)
              .execute()
          : await rows(db, zone)
              .where((eb) => eb.or([eb('f.held_on', '>=', today), eb('f.held_on', 'is', null)]))
              .orderBy(sql`f.held_on asc nulls first`)
              .orderBy('f.starts_at')
              .limit(LIST_CAP + 1)
              .execute();
      return {
        enabled,
        mayPlan,
        show: true,
        functions: found.slice(0, LIST_CAP).map((r) => summary(r, prefix)),
        capped: found.length > LIST_CAP,
      };
    },
  });

  // Who may be given a function to plan: for the form's "In charge".
  router.guarded({
    method: 'GET',
    url: '/api/functions/planners',
    permission: 'functions.manage',
    response: z.array(z.object({ id: z.string(), name: z.string() })),
    handler: async () => {
      await requireOn();
      return holders(db, 'functions.manage', ['active', 'invited']);
    },
  });

  router.guarded({
    method: 'GET',
    url: '/api/functions/:id',
    permission: 'functions.read',
    params: IdParams,
    response: z.discriminatedUnion('as', [View, MemberView]),
    handler: async ({ user, params }) => {
      await requireOn();
      const zone = await zoneOf(db);
      const row = await rows(db, zone).where('f.id', '=', params.id).executeTakeFirst();
      if (!row) throw notFound();
      const prefix = await setting(db, 'functions.number_prefix');
      if (sees(user)) return view(db, user, row, prefix);
      // Not a planner: only someone on its team reads it, and only the team's part of it.
      const me = await membership(db, user.id, row.id);
      if (!me) throw notFound();
      return memberView(db, row, prefix, me);
    },
  });

  // --- Planning.
  router.guarded({
    method: 'POST',
    url: '/api/functions',
    permission: 'functions.manage',
    body: Changes,
    response: z.object({ id: z.string() }),
    handler: async ({ user, body, req }) => {
      await requireOn();
      const inChargeId = body.inChargeId ?? user.id;
      if (inChargeId !== user.id) await requirePlanner(inChargeId);
      const zone = await zoneOf(db);
      return db.transaction().execute(async (trx) => {
        await requireLab(trx, body.labId, null);
        const clashes = await clashesWith(trx, zone, body, null);
        refuseClash(clashes, body.bookAnyway);
        // One number at a time per college, so two functions made at once get two numbers.
        await sql`select pg_advisory_xact_lock(hashtext('functions:number:' || current_tenant_id()::text))`.execute(
          trx,
        );
        const year = Number(todayIn(zone).slice(0, 4));
        const { next } = await trx
          .selectFrom('functions')
          .select(sql<number>`coalesce(max(number_seq), 0) + 1`.as('next'))
          .where('number_year', '=', year)
          .executeTakeFirstOrThrow();
        const { id } = await trx
          .insertInto('functions')
          .values({
            ...columns(body, zone),
            number_year: year,
            number_seq: next,
            // The number is kept as given: a later prefix never renumbers its papers (audit A40).
            number_prefix: await setting(trx, 'functions.number_prefix'),
            lab_clash_accepted: clashes.length > 0,
            in_charge_id: inChargeId,
            created_by: user.id,
          })
          .returning('id')
          .executeTakeFirstOrThrow();
        await replaceMenu(trx, id, body.menu);
        await recordStatus(trx, {
          entityType: 'function',
          entityId: id,
          from: null,
          to: S.draft,
          actorId: user.id,
        });
        await writeAudit(trx, {
          actorId: user.id,
          action: 'function.created',
          entityType: 'function',
          entityId: id,
          // The booking party is personal data: the audit log, kept for good, names none of it.
          after: { number: `${year}/${next}`, bookedOver: clashes.map((c) => c.id) },
          requestId: req.id,
        });
        return { id };
      });
    },
  });

  // The whole form, saved. `updatedAt` is the copy the person was looking at: someone else's
  // later save is never overwritten unseen.
  router.guarded({
    method: 'PUT',
    url: '/api/functions/:id',
    permission: 'functions.manage',
    params: IdParams,
    body: Changes.safeExtend({ updatedAt: z.iso.datetime() }),
    response: z.object({ status: z.string() }),
    handler: async ({ user, params, body, req }) => {
      const zone = await zoneOf(db);
      return db.transaction().execute(async (trx) => {
        const before = await held(trx, user, zone, params.id);
        if (OVER.includes(before.status))
          throw new HttpError(
            409,
            'conflict',
            'This banquet order is over: it can no longer be changed.',
          );
        if (new Date(before.updated_at).toISOString() !== body.updatedAt)
          throw new HttpError(
            409,
            'stale',
            'Someone else changed this banquet order while you had it open. Open it again, then make your change.',
          );
        if (body.inChargeId && body.inChargeId !== before.in_charge_id)
          await requirePlanner(body.inChargeId);
        await requireLab(trx, body.labId, before.lab_id);
        const clashes = await clashesWith(trx, zone, body, before.id);
        refuseClash(clashes, body.bookAnyway);
        await trx
          .updateTable('functions')
          .set({
            ...columns(body, zone),
            lab_clash_accepted: clashes.length > 0,
            in_charge_id: body.inChargeId ?? before.in_charge_id,
          })
          .where('id', '=', before.id)
          .execute();
        const menuBefore = await menuKey(trx, before.id);
        await replaceMenu(trx, before.id, body.menu);
        const menuAfter = await menuKey(trx, before.id);
        const after = await reread(trx, zone, before.id);
        const fields = [
          ...fieldsChanged(before, after),
          ...(menuBefore === menuAfter ? [] : ['menu']),
        ];
        // What was permitted has changed: back to the principal. Put back as it was permitted,
        // the permission stands again.
        const permitted = permittedOf(after);
        const changed = permitted ? changedTerms(permitted, termsOf(after)) : [];
        const status =
          after.status === S.permitted && changed.length > 0
            ? S.awaiting
            : after.status === S.awaiting && permitted && changed.length === 0
              ? S.permitted
              : after.status;
        if (status !== after.status) {
          await trx.updateTable('functions').set({ status }).where('id', '=', after.id).execute();
          await recordStatus(trx, {
            entityType: 'function',
            entityId: after.id,
            from: after.status,
            to: status,
            actorId: user.id,
            reason:
              status === S.awaiting
                ? `Changed after it was permitted: ${changed.join(', ')}.`
                : 'Put back as it was permitted.',
          });
          if (status === S.awaiting)
            await tell(
              trx,
              user.tenantId,
              (await permitters(trx)).filter((p) => p !== user.id),
              {
                type: 'function_awaiting',
                title: 'A permitted banquet order has changed',
                body: `${named(after)}: ${changed.join(', ')}. It waits for your permission again.`,
                link: `/functions/${after.id}`,
              },
            );
        }
        const termsMoved = ['held_on', 'starts_at', 'ends_at', 'lab_id', 'venue'].some((k) =>
          fields.includes(k),
        );
        const menuMoved = fields.includes('menu');
        if (termsMoved || menuMoved) {
          await trx
            .updateTable('functions')
            .set({ changed_at: new Date() })
            .where('id', '=', after.id)
            .execute();
          if (termsMoved)
            await addUpdate(
              trx,
              after.id,
              { kind: 'terms', body: `Now: ${whenWhere(after)}.`, audience: 'team' },
              user.id,
            );
          if (menuMoved)
            await addUpdate(
              trx,
              after.id,
              { kind: 'menu', body: 'The menu has changed.', audience: 'team' },
              user.id,
            );
          // The date, time or venue concerns everyone on it; the menu alone, the kitchen.
          await notify(
            trx,
            queue,
            user.tenantId,
            (await teamIds(trx, after.id, !termsMoved)).filter((p) => p !== user.id),
            {
              type: 'function_changed',
              title: termsMoved
                ? 'The date, time or venue of your banquet order has changed'
                : 'The menu of your banquet order has changed',
              body: `${named(after)}. Now: ${whenWhere(after)}.`,
              link: `/functions/${after.id}`,
            },
          );
        }
        // Who is billed, how to reach them, how they pay and who is in charge keep the permission,
        // but the principal hears of it (audit A42): by name of the field, never its value.
        const booking = (
          [
            ['bill_to', 'who is billed'],
            ['party_mobile', 'the mobile number'],
            ['payment_mode', 'the payment mode'],
            ['in_charge_id', 'who is in charge'],
          ] as const
        )
          .filter(([k]) => fields.includes(k))
          .map(([, words]) => words);
        if (permitted && booking.length > 0)
          await tell(
            trx,
            user.tenantId,
            (await permitters(trx)).filter((p) => p !== user.id),
            {
              type: 'function_changed',
              title: 'A permitted banquet order’s booking details have changed',
              body: `${named(after)}: ${booking.join(', ')}. The permission stands.`,
              link: `/functions/${after.id}`,
            },
          );
        // The stores hear of what changes their part: the menu or the guests of a function whose
        // permission stands. Never the customer.
        if (permitted && (menuMoved || fields.includes('pax_max')))
          await tell(
            trx,
            user.tenantId,
            (await storeKeepers(trx)).filter((p) => p !== user.id),
            {
              type: 'function_changed',
              title: 'What a banquet order needs from the stores has changed',
              body: `${named(after)}: ${menuMoved ? 'its menu' : 'its guests'} changed.`,
              link: '/stores',
            },
          );
        await writeAudit(trx, {
          actorId: user.id,
          action: 'function.changed',
          entityType: 'function',
          entityId: after.id,
          // Which fields changed, by name: never the booking party's details themselves.
          before: { status: before.status },
          after: { status, fields, bookedOver: clashes.map((c) => c.id) },
          requestId: req.id,
        });
        return { status };
      });
    },
  });

  /** One step of a function's life, with its history, audit entry and who is told. */
  const step = async (
    user: RequestUser,
    requestId: string,
    id: string,
    move: (row: Row, trx: Db, zone: string) => Step | Promise<Step>,
  ) => {
    const zone = await zoneOf(db);
    return db.transaction().execute(async (trx) => {
      const row = await held(trx, user, zone, id);
      const next = await move(row, trx, zone);
      await trx
        .updateTable('functions')
        .set({ status: next.to, ...next.set })
        .where('id', '=', row.id)
        .execute();
      await recordStatus(trx, {
        entityType: 'function',
        entityId: row.id,
        from: row.status,
        to: next.to,
        actorId: user.id,
        ...(next.reason ? { reason: next.reason } : {}),
      });
      let told: string[] = [];
      if (next.tell) {
        const { to, type, title } = await next.tell(trx, row);
        told = to;
        await tell(
          trx,
          user.tenantId,
          to.filter((p) => p !== user.id),
          {
            type,
            title,
            // The reason is free text and may name the customer: it stays in the function's
            // history, which only planners and the principal read (review, 24 Dec 2026).
            body: `${named(row)}${next.reason ? '. The reason is on the banquet order.' : ''}`,
            link: `/functions/${row.id}`,
          },
        );
      }
      const teamTitle =
        next.to === S.permitted && row.permitted === null
          ? 'Your place on a banquet order is confirmed'
          : next.to === S.refused || next.to === S.withdrawn
            ? 'A banquet order you are on is not permitted for now'
            : next.to === S.cancelled
              ? 'A banquet order you are on is cancelled'
              : null;
      if (teamTitle)
        await notify(
          trx,
          queue,
          user.tenantId,
          (await teamIds(trx, row.id)).filter((p) => p !== user.id && !told.includes(p)),
          {
            type: 'function_changed',
            title: teamTitle,
            body: named(row),
            link: `/functions/${row.id}`,
          },
        );
      const storesTitle =
        next.to === S.permitted && row.permitted === null
          ? 'A banquet order is permitted: see what it needs from the stores'
          : row.permitted !== null &&
              [S.refused, S.withdrawn, S.cancelled].some((s) => s === next.to)
            ? 'A banquet order is off: nothing more is to be issued for it'
            : null;
      if (storesTitle)
        await tell(
          trx,
          user.tenantId,
          (await storeKeepers(trx)).filter((p) => p !== user.id),
          {
            type: 'function_changed',
            title: storesTitle,
            body: named(row),
            link: '/stores',
          },
        );
      await writeAudit(trx, {
        actorId: user.id,
        action: `function.${next.to}`,
        entityType: 'function',
        entityId: row.id,
        before: { status: row.status },
        after: { status: next.to },
        requestId,
      });
      return { status: next.to };
    });
  };
  const Stepped = z.object({ status: z.string() });

  router.guarded({
    method: 'POST',
    url: '/api/functions/:id/send',
    permission: 'functions.manage',
    params: IdParams,
    body: z.object({ bookAnyway: z.boolean().default(false) }).optional(),
    response: Stepped,
    handler: ({ user, params, body, req }) =>
      step(user, req.id, params.id, async (row, trx, zone) => {
        if (![S.draft, S.refused, S.withdrawn].some((s) => s === row.status))
          throw wrongStep('This banquet order has already been sent to the principal.');
        const missing = missingOf(row);
        if (missing.length > 0)
          throw invalid('missing', `Before it goes to the principal, add ${missing.join(', ')}.`);
        const clashes = row.lab_clash_accepted
          ? []
          : await clashesWith(
              trx,
              zone,
              {
                labId: row.lab_id,
                heldOn: row.held_on,
                startTime: row.start_time,
                endTime: row.end_time,
              },
              row.id,
            );
        refuseClash(clashes, body?.bookAnyway ?? false);
        if (clashes.length > 0)
          await trx
            .updateTable('functions')
            .set({ lab_clash_accepted: true })
            .where('id', '=', row.id)
            .execute();
        return {
          to: S.awaiting,
          tell: async () => ({
            to: await permitters(trx),
            type: 'function_awaiting',
            title: 'A banquet order waits for your permission',
          }),
        };
      }),
  });

  router.guarded({
    method: 'POST',
    url: '/api/functions/:id/decide',
    permission: 'functions.permit',
    params: IdParams,
    body: z.discriminatedUnion('decision', [
      // `updatedAt` is the copy the principal read: terms changed since are never permitted unseen.
      z.object({ decision: z.literal('permit'), updatedAt: z.iso.datetime() }),
      z.object({ decision: z.literal('refuse'), reason: Reason }),
    ]),
    response: Stepped,
    handler: ({ user, params, body, req }) =>
      step(user, req.id, params.id, (row) => {
        if (row.status !== S.awaiting)
          throw wrongStep('This banquet order is not waiting for a decision.');
        if (body.decision === 'permit') {
          if (new Date(row.updated_at).toISOString() !== body.updatedAt) throw stale();
          const missing = missingOf(row);
          if (missing.length > 0)
            throw invalid('missing', `It cannot be permitted without ${missing.join(', ')}.`);
        }
        return body.decision === 'permit'
          ? {
              to: S.permitted,
              set: {
                permitted: JSON.stringify(termsOf(row)),
                permitted_by: user.id,
                permitted_at: new Date(),
              },
              tell: async () => ({
                to: await planners(row),
                type: 'function_decided',
                title: 'Your banquet order is permitted',
              }),
            }
          : {
              // Refusing a change to a permitted function ends the earlier permission too: no one
              // works on from terms the principal has said no to.
              to: S.refused,
              reason: body.reason,
              set: { permitted: null, permitted_by: null, permitted_at: null },
              tell: async () => ({
                to: await planners(row),
                type: 'function_decided',
                title: 'Your banquet order is not permitted',
              }),
            };
      }),
  });

  router.guarded({
    method: 'POST',
    url: '/api/functions/:id/withdraw',
    permission: 'functions.permit',
    params: IdParams,
    body: z.object({ reason: Reason }),
    response: Stepped,
    handler: ({ user, params, body, req }) =>
      step(user, req.id, params.id, (row) => {
        if (!(row.status === S.permitted || (row.status === S.awaiting && row.permitted !== null)))
          throw wrongStep('This banquet order has no permission to withdraw.');
        return {
          to: S.withdrawn,
          reason: body.reason,
          set: { permitted: null, permitted_by: null, permitted_at: null },
          tell: async () => ({
            to: await planners(row),
            type: 'function_decided',
            title: 'The permission for your banquet order is withdrawn',
          }),
        };
      }),
  });

  router.guarded({
    method: 'POST',
    url: '/api/functions/:id/cancel',
    permission: 'functions.manage',
    params: IdParams,
    body: z.object({ reason: Reason }),
    response: Stepped,
    handler: ({ user, params, body, req }) =>
      step(user, req.id, params.id, (row) => {
        if (OVER.includes(row.status)) throw wrongStep('This banquet order is already over.');
        return {
          to: S.cancelled,
          reason: body.reason,
          set: { permitted: null, permitted_by: null, permitted_at: null },
          // The principal hears of it only if it had reached them.
          ...(row.status === S.draft
            ? {}
            : {
                tell: async (trx: Db) => ({
                  to: [...(await permitters(trx)), ...(await planners(row))],
                  type: 'function_decided' as const,
                  title: 'A banquet order is cancelled',
                }),
              }),
        };
      }),
  });

  // A past function as the start of a new one: its menu, guests, price and arrangements, never its
  // date, its permission or its ID tick. For another customer, nothing of the first: not the party,
  // the bill, the contact, the VIPs, the note, nor the two lines written for anything at all.
  router.guarded({
    method: 'POST',
    url: '/api/functions/:id/copy',
    permission: 'functions.manage',
    params: IdParams,
    // Left out, the customer comes too, as before there was a choice.
    body: z.object({ keepCustomer: z.boolean().default(true) }).optional(),
    response: z.object({ id: z.string() }),
    handler: async ({ user, params, body, req }) => {
      const zone = await zoneOf(db);
      const keep = body?.keepCustomer ?? true;
      return db.transaction().execute(async (trx) => {
        const from = await held(trx, user, zone, params.id);
        await sql`select pg_advisory_xact_lock(hashtext('functions:number:' || current_tenant_id()::text))`.execute(
          trx,
        );
        const year = Number(todayIn(zone).slice(0, 4));
        const { next } = await trx
          .selectFrom('functions')
          .select(sql<number>`coalesce(max(number_seq), 0) + 1`.as('next'))
          .where('number_year', '=', year)
          .executeTakeFirstOrThrow();
        // A lab since archived is not offered again: the planner chooses the venue (audit A67).
        const labInUse =
          from.lab_id !== null &&
          (await trx
            .selectFrom('labs')
            .select('id')
            .where('id', '=', from.lab_id)
            .where('status', '=', 'active')
            .executeTakeFirst()) !== undefined;
        const { id } = await trx
          .insertInto('functions')
          .values({
            number_year: year,
            number_seq: next,
            // The number is kept as given: a later prefix never renumbers its papers (audit A40).
            number_prefix: await setting(trx, 'functions.number_prefix'),
            nature: from.nature,
            party_name: keep ? from.party_name : null,
            bill_to: keep ? from.bill_to : null,
            booked_by: keep ? from.booked_by : null,
            party_mobile: keep ? from.party_mobile : null,
            payment_mode: keep ? from.payment_mode : null,
            price_paise: from.price_paise,
            lab_id: labInUse ? from.lab_id : null,
            venue: from.venue,
            seating: from.seating,
            pax_min: from.pax_min,
            pax_max: from.pax_max,
            service: from.service,
            vips: keep ? from.vips : null,
            special_arrangements: keep ? from.special_arrangements : null,
            entrance_exit: from.entrance_exit,
            visitor_book: from.visitor_book,
            flowers: from.flowers,
            other_arrangements: keep ? from.other_arrangements : null,
            note: keep ? from.note : null,
            in_charge_id: user.id,
            created_by: user.id,
          })
          .returning('id')
          .executeTakeFirstOrThrow();
        await trx
          .insertInto('function_items')
          .columns(['function_id', 'position', 'name', 'dish_id', 'course_id', 'pax'])
          .expression((eb) =>
            eb
              .selectFrom('function_items')
              .select([
                sql<string>`${id}::uuid`.as('function_id'),
                'position',
                'name',
                'dish_id',
                'course_id',
                'pax',
              ])
              .where('function_id', '=', from.id),
          )
          .execute();
        await recordStatus(trx, {
          entityType: 'function',
          entityId: id,
          from: null,
          to: S.draft,
          actorId: user.id,
        });
        await writeAudit(trx, {
          actorId: user.id,
          action: 'function.created',
          entityType: 'function',
          entityId: id,
          after: { number: `${year}/${next}`, copiedFrom: from.id },
          requestId: req.id,
        });
        return { id };
      });
    },
  });
}

/** The form's fields that differ between two copies of a function: names only, for the audit log. */
function fieldsChanged(before: Row, after: Row): string[] {
  const keys = [
    'nature',
    'party_name',
    'bill_to',
    'booked_by',
    'party_mobile',
    'id_copy_collected',
    'payment_mode',
    'price_paise',
    'held_on',
    'starts_at',
    'ends_at',
    'booked_on',
    'lab_id',
    'venue',
    'seating',
    'pax_min',
    'pax_max',
    'service',
    'vips',
    'special_arrangements',
    'entrance_exit',
    'visitor_book',
    'flowers',
    'other_arrangements',
    'note',
    'in_charge_id',
  ] as const;
  return keys.filter((k) => String(before[k]) !== String(after[k]));
}

/** The venue's lab is one of the college's, and in use unless the function is in it already. */
async function requireLab(trx: Db, labId: string | null, present: string | null): Promise<void> {
  if (!labId || labId === present) return;
  const lab = await trx
    .selectFrom('labs')
    .select('id')
    .where('id', '=', labId)
    .where('status', '=', 'active')
    .executeTakeFirst();
  if (!lab) throw invalid('labId', 'Choose a lab that is in use.');
}

/** What one step of a function's life does: where it goes, what is set, who is told. */
interface Step {
  to: string;
  reason?: string;
  set?: { permitted: string | null; permitted_by: string | null; permitted_at: Date | null };
  tell?: (
    trx: Db,
    row: Row,
  ) => Promise<{ to: string[]; type: 'function_awaiting' | 'function_decided'; title: string }>;
}

/** Told of a clash and not booking anyway: the clashes in words, as the planner answers. */
function refuseClash(clashes: { message: string }[], bookAnyway: boolean): void {
  if (clashes.length > 0 && !bookAnyway)
    throw new HttpError(
      409,
      'clash',
      clashes.map((c) => c.message).join(' '),
      clashes.map(({ message }) => ({ path: 'labId', message })),
    );
}
