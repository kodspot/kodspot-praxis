// The principal's dashboard (Kishan, 9 Dec 2026): where the college stands, in one answer. Counts
// and rates only, worked out in the database; the one list of names is students whose attendance
// needs a word, for the principal who already sees everyone (reports.read).
import { sql, type Db } from '@praxis/db';
import { ATTENDANCE_STATUS, RECORD_STATUS } from '@praxis/shared';
import { z } from 'zod';
import { todayIn } from './sessions.ts';
import type { Router } from '../routes.ts';

const DAY = 24 * 60 * 60_000;
/** Below this share of sessions attended, a student is listed for a word. */
export const LOW_ATTENDANCE = 0.75;
/** A student is listed only after this many sessions: one missed class is not a pattern. */
const MIN_SESSIONS = 4;
/** At most this many students are named; the total says how many more. */
const LOW_SHOWN = 20;
/** A submitted record waiting longer than this is overdue for review. */
const REVIEW_DAYS = 7;

const Dashboard = z.object({
  today: z.string(),
  people: z.object({
    students: z.object({ active: z.number(), invited: z.number() }),
    professors: z.object({ active: z.number(), invited: z.number() }),
    /** Invited people whose invite email failed, bounced or was marked as spam. */
    inviteProblems: z.number(),
  }),
  batches: z.number(),
  sessionsToday: z.number(),
  records: z.object({
    submittedThisWeek: z.number(),
    /** The last 8 weeks, Monday first, oldest first; this week last. */
    weeks: z.array(z.object({ weekOf: z.string(), submitted: z.number() })),
    waiting: z.number(),
    overdue: z.number(),
    oldestWaitDays: z.number().nullable(),
    /** Median days from submission to sign-off, for reviews signed off in the last 30 days. */
    reviewDaysMedian: z.number().nullable(),
  }),
  attendance: z.object({
    /** Share of expected attendances made in the last 30 days; excused ones left out. */
    rate: z.number().nullable(),
    byBatch: z.array(
      z.object({
        batchId: z.string(),
        name: z.string(),
        rate: z.number().nullable(),
        sessions: z.number(),
      }),
    ),
    low: z.array(
      z.object({
        id: z.string(),
        name: z.string(),
        batch: z.string(),
        rate: z.number(),
        sessions: z.number(),
      }),
    ),
    /** How many are under the line, named or not. */
    lowTotal: z.number(),
  }),
  /** The dishes cooked most in the last 90 days. */
  dishes: z.array(z.object({ name: z.string(), records: z.number() })),
});

const addDays = (day: string, days: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);

/** The Monday of the week holding this day. */
const mondayOf = (day: string) =>
  addDays(day, -((new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7));

const ratio = (made: number, expected: number) =>
  expected > 0 ? Math.round((made / expected) * 1000) / 1000 : null;

export async function dashboard(db: Db, now = new Date()): Promise<z.input<typeof Dashboard>> {
  // One connection, the queries in turn: a dashboard never holds several of the pool's few
  // connections, which every college and every attendance scan shares.
  return db.connection().execute(async (c) => {
    const { timezone } = await c.selectFrom('tenants').select('timezone').executeTakeFirstOrThrow();
    const today = todayIn(timezone, now);
    const firstWeek = addDays(mondayOf(today), -49);
    const monthAgo = addDays(today, -29);

    const people = await sql<{ role: string; status: string; n: string }>`
      select r.key as role, u.status, count(distinct u.id) as n
      from users u
      join user_roles ur on ur.user_id = u.id and ur.tenant_id = u.tenant_id
      join roles r on r.id = ur.role_id and r.tenant_id = ur.tenant_id
      where r.key in ('student', 'professor') and u.status in ('active', 'invited')
      group by r.key, u.status`.execute(c);
    const invites = await sql<{ n: string }>`
      select count(*) as n from users u
      where u.status = 'invited'
        and (select m.status from email_messages m
             where m.user_id = u.id and m.template = 'invite'
             order by m.created_at desc limit 1) in ('failed', 'bounced', 'complained')`.execute(c);
    const batches = await c
      .selectFrom('batches')
      .select((eb) => eb.fn.countAll<string>().as('n'))
      .where('status', '=', 'active')
      .executeTakeFirstOrThrow();
    const sessionsToday = await c
      .selectFrom('activity_sessions')
      .select((eb) => eb.fn.countAll<string>().as('n'))
      .where('scheduled_on', '=', today)
      .where('status', '!=', 'archived')
      .executeTakeFirstOrThrow();
    // Each submission when it happened, from the status history: a record returned and sent
    // again later does not rewrite the week it was first sent in (it counts again when resent).
    const weeks = await sql<{ week: string; n: string }>`
      select to_char(date_trunc('week', (at at time zone ${timezone}))::date, 'YYYY-MM-DD') as week,
             count(*) as n
      from status_events
      where entity_type = 'work_record' and to_status = ${RECORD_STATUS.submitted}
        and (at at time zone ${timezone})::date >= ${firstWeek}::date
        -- Records that still exist: an erased person's, or a refreshed demo's, are gone.
        and entity_id in (select id from work_records)
      group by 1`.execute(c);
    const waiting = await sql<{ n: string; overdue: string; oldest: Date | null }>`
      select count(*) as n,
             count(*) filter (where submitted_at < ${new Date(now.getTime() - REVIEW_DAYS * DAY)})
               as overdue,
             min(submitted_at) as oldest
      from work_records where status = ${RECORD_STATUS.submitted}`.execute(c);
    // From the last submission to the first sign-off, both from the status history: amending a
    // signed-off review later moves neither (reviewed is written once).
    const review = await sql<{ median: number | null }>`
      select percentile_cont(0.5) within group (
               order by extract(epoch from (rv.at - sb.at)) / 86400) as median
      from status_events rv
      cross join lateral (
        select max(s.at) as at from status_events s
        where s.entity_type = 'work_record' and s.entity_id = rv.entity_id
          and s.to_status = ${RECORD_STATUS.submitted} and s.at <= rv.at
      ) sb
      where rv.entity_type = 'work_record' and rv.to_status = ${RECORD_STATUS.reviewed}
        and rv.entity_id in (select id from work_records)
        and rv.at >= ${new Date(now.getTime() - 30 * DAY)} and sb.at is not null`.execute(c);
    // Sessions whose attendance is taken: a closed window, or entries marked by hand; never one
    // whose window is still open, nor one its lab's poster still marks (until its end, unless
    // closed by hand, as posterTarget decides): those not yet scanned are not absent yet.
    const held = sql`
      select s.id, s.batch_id, s.scheduled_on from activity_sessions s
      where s.scheduled_on between ${monthAgo}::date and ${today}::date
        and s.status != 'archived'
        and not exists (select 1 from attendance_windows w
                        where w.session_id = s.id and w.tenant_id = s.tenant_id
                          and w.closed_at is null and w.closes_at > ${now})
        and not (
          ${now} < coalesce(s.ends_at,
                            s.starts_at + make_interval(mins => s.upload_window_minutes::int))
          and exists (select 1 from labs l
                      where l.id = s.lab_id and l.tenant_id = s.tenant_id
                        and l.status = 'active' and l.poster_code is not null)
          and not coalesce((select w.closed_at < w.closes_at from attendance_windows w
                            where w.session_id = s.id and w.tenant_id = s.tenant_id
                            order by w.opened_at desc limit 1), false))
        and (exists (select 1 from attendance_windows w
                     where w.session_id = s.id and w.tenant_id = s.tenant_id)
             or exists (select 1 from attendance_entries e
                        where e.session_id = s.id and e.tenant_id = s.tenant_id))`;
    // Every student a held session expected (in the batch on its day), and what each did: a
    // student with no entry was not there.
    const attendance = await sql<{
      batch_id: string;
      batch: string;
      user_id: string;
      name: string;
      expected: string;
      attended: string;
      excused: string;
    }>`
      with held as (${held})
      select h.batch_id, b.name as batch, u.id as user_id, u.name,
             count(*) as expected,
             count(*) filter (where e.status in (${ATTENDANCE_STATUS.present}, ${ATTENDANCE_STATUS.late}))
               as attended,
             count(*) filter (where e.status = ${ATTENDANCE_STATUS.excused}) as excused
      from held h
      join batches b on b.id = h.batch_id
      join batch_members m on m.batch_id = h.batch_id and m.member_kind = 'student'
        and m.joined_on <= h.scheduled_on
      join users u on u.id = m.user_id and u.status in ('active', 'invited')
      left join attendance_entries e on e.session_id = h.id and e.student_id = u.id
      -- One moved out that same day counts where they were marked, as on its roster.
      where m.left_on is null or m.left_on > h.scheduled_on
        or (m.left_on = h.scheduled_on and e.id is not null)
      group by h.batch_id, b.name, u.id, u.name`.execute(c);
    const sessionsPerBatch = await sql<{ batch_id: string; n: string }>`
      with held as (${held})
      select batch_id, count(*) as n from held group by batch_id`.execute(c);
    const dishes = await sql<{ name: string; n: string }>`
      select d.name, count(*) as n
      from work_records r join dishes d on d.id = r.dish_id and d.tenant_id = r.tenant_id
      where r.record_on >= ${addDays(today, -89)}::date
      group by d.id, d.name order by n desc, d.name limit 5`.execute(c);

    const count = (role: string, status: string) =>
      Number(people.rows.find((r) => r.role === role && r.status === status)?.n ?? 0);
    const byWeek = new Map(weeks.rows.map((w) => [w.week, Number(w.n)]));
    const weekList = Array.from({ length: 8 }, (_, i) => {
      const weekOf = addDays(firstWeek, i * 7);
      return { weekOf, submitted: byWeek.get(weekOf) ?? 0 };
    });
    const oldest = waiting.rows[0]?.oldest;
    const median = review.rows[0]?.median ?? null;

    const rows = attendance.rows.map((r) => ({
      ...r,
      countable: Number(r.expected) - Number(r.excused),
      made: Number(r.attended),
    }));
    const batchesSeen = new Map<string, { name: string; made: number; countable: number }>();
    // Per student across batches: one who moved batch this month is one person, not two.
    const perStudent = new Map<string, { name: string; made: number; countable: number }>();
    for (const r of rows) {
      const batch = batchesSeen.get(r.batch_id) ?? { name: r.batch, made: 0, countable: 0 };
      batch.made += r.made;
      batch.countable += r.countable;
      batchesSeen.set(r.batch_id, batch);
      const student = perStudent.get(r.user_id) ?? { name: r.name, made: 0, countable: 0 };
      student.made += r.made;
      student.countable += r.countable;
      perStudent.set(r.user_id, student);
    }
    const lowAll = [...perStudent.entries()].filter(
      ([, s]) => s.countable >= MIN_SESSIONS && s.made / s.countable < LOW_ATTENDANCE,
    );
    // Named by the batch they are in now.
    const current = lowAll.length
      ? await c
          .selectFrom('batch_members as m')
          .innerJoin('batches as b', 'b.id', 'm.batch_id')
          .select(['m.user_id', 'b.name'])
          .where('m.member_kind', '=', 'student')
          .where('m.left_on', 'is', null)
          .where(
            'm.user_id',
            'in',
            lowAll.map(([id]) => id),
          )
          .execute()
      : [];
    const total = rows.reduce(
      (sum, r) => ({ made: sum.made + r.made, countable: sum.countable + r.countable }),
      { made: 0, countable: 0 },
    );

    return {
      today,
      people: {
        students: { active: count('student', 'active'), invited: count('student', 'invited') },
        professors: {
          active: count('professor', 'active'),
          invited: count('professor', 'invited'),
        },
        inviteProblems: Number(invites.rows[0]?.n ?? 0),
      },
      batches: Number(batches.n),
      sessionsToday: Number(sessionsToday.n),
      records: {
        submittedThisWeek: weekList.at(-1)?.submitted ?? 0,
        weeks: weekList,
        waiting: Number(waiting.rows[0]?.n ?? 0),
        overdue: Number(waiting.rows[0]?.overdue ?? 0),
        oldestWaitDays: oldest ? Math.floor((now.getTime() - oldest.getTime()) / DAY) : null,
        reviewDaysMedian: median === null ? null : Math.round(median * 10) / 10,
      },
      attendance: {
        rate: ratio(total.made, total.countable),
        byBatch: [...batchesSeen.entries()]
          .map(([batchId, b]) => ({
            batchId,
            name: b.name,
            rate: ratio(b.made, b.countable),
            sessions: Number(sessionsPerBatch.rows.find((r) => r.batch_id === batchId)?.n ?? 0),
          }))
          .toSorted((x, y) => x.name.localeCompare(y.name)),
        low: lowAll
          .map(([id, s]) => ({
            id,
            name: s.name,
            batch: current.find((m) => m.user_id === id)?.name ?? '',
            rate: ratio(s.made, s.countable) ?? 0,
            sessions: s.countable,
          }))
          .toSorted((x, y) => x.rate - y.rate || x.name.localeCompare(y.name))
          .slice(0, LOW_SHOWN),
        lowTotal: lowAll.length,
      },
      dishes: dishes.rows.map((d) => ({ name: d.name, records: Number(d.n) })),
    };
  });
}

export function registerDashboard(router: Router, db: Db): void {
  router.guarded({
    method: 'GET',
    url: '/api/dashboard',
    permission: 'reports.read',
    response: Dashboard,
    handler: async () => dashboard(db),
  });
}
