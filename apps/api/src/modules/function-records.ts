// What a function leaves behind (Phase 23d and 23e; Kishan, 24 Dec 2026). Closing: whoever ran
// it says of each person on the team whether they worked or did not come; nobody is "worked"
// until someone says so, and it is never attendance. That confirmed work is each person's
// function record, in their own data and on paper. Then the college's register of functions and
// each person's contribution over a period, on screen and as papers, and for the stores the
// functions to come with what their menus need.
import { recordStatus, sql, writeAudit, type Db, type Queue } from '@praxis/db';
import {
  can,
  formatRupees,
  fromMilli,
  FUNCTION_STATUS,
  functionNumber,
  milli,
  type RequestUser,
} from '@praxis/shared';
import type { Storage } from '@praxis/storage';
import { z } from 'zod';
import { visibleTo } from '../people.ts';
import { HttpError, type Router } from '../routes.ts';
import { setting } from '../settings.ts';
import { collegeFor, dayInWords, makePaper, momentInWords } from './function-papers.ts';
import { addUpdate, needsOf, notify, TEAM_CAP } from './function-team.ts';
import { lengthOf, menuOf, named as label, rows, sees, zoneOf } from './functions.ts';
import { todayIn } from './sessions.ts';

const S = FUNCTION_STATUS;
const notFound = () => new HttpError(404, 'not_found', 'There is no such banquet order.');
const invalid = (path: string, message: string) =>
  new HttpError(400, 'invalid_request', message, [{ path, message }]);
const Day = z.iso
  .date()
  .refine((d) => d >= '2000-01-01' && d <= '2100-12-31', 'Use a date from 2000 to 2100.');
const Period = z
  .object({ from: Day, to: Day })
  .refine((p) => p.from <= p.to, { path: ['to'], message: 'The period ends before it starts.' });
/** The most rows one register or report holds: more is refused, never cut short. */
const REPORT_CAP = 1000;
/** The most functions the stores' list holds; past it the answer says so (audit A46). */
const STORE_LIST_CAP = 80;

const STATUS_WORDS: Record<string, string> = {
  draft: 'Draft',
  awaiting: 'Waiting for the principal',
  permitted: 'Permitted',
  refused: 'Not permitted',
  withdrawn: 'Permission withdrawn',
  completed: 'Completed',
  cancelled: 'Cancelled',
};
const shortDay = (day: string | null) =>
  day
    ? new Date(`${day}T12:00:00Z`).toLocaleDateString('en-GB', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        timeZone: 'UTC',
      })
    : '';
/** A prospectus number that may wrap in a narrow column: a place to break after each slash. */
const wrapping = (number: string) => number.replaceAll('/', '/\u200B');
const hoursInWords = (hours: number) => String(Math.round(hours * 10) / 10);

/** The most entries one person's record lists; its totals always count them all (audit A70). */
const LOG_CAP = 500;

/** One person's confirmed work at the college's functions, newest first, with its totals. */
async function logOf(db: Db, zone: string, userId: string) {
  const totals = await db
    .selectFrom('function_assignments as a')
    .innerJoin('functions as f', 'f.id', 'a.function_id')
    .select([
      sql<number>`count(*)::int`.as('count'),
      sql<string>`coalesce(sum(a.hours), 0)::text`.as('hours'),
    ])
    .where('a.user_id', '=', userId)
    .where('f.status', '=', S.completed)
    .where('a.outcome', '=', 'worked')
    .executeTakeFirstOrThrow();
  const found = await rows(db, zone)
    .innerJoin('function_assignments as a', (join) =>
      join.onRef('a.function_id', '=', 'f.id').on('a.user_id', '=', userId),
    )
    .innerJoin('function_duties as d', 'd.id', 'a.duty_id')
    .leftJoin('users as cb', 'cb.id', 'a.confirmed_by')
    .select([
      sql<string>`coalesce(a.duty_name, d.name)`.as('duty'),
      sql<string | null>`a.hours::text`.as('hours'),
      'cb.name as confirmed_by_name',
    ])
    .where('f.status', '=', S.completed)
    .where('a.outcome', '=', 'worked')
    .orderBy('f.held_on', 'desc')
    .limit(LOG_CAP)
    .execute();
  return {
    count: totals.count,
    hours: Number(totals.hours),
    capped: totals.count > found.length,
    entries: found.map((r) => ({
      number: functionNumber(r.number_prefix, r.number_year, r.number_seq),
      nature: r.nature,
      heldOn: r.held_on,
      duty: r.duty,
      hours: r.hours === null ? 0 : Number(r.hours),
      guests: r.actual_pax ?? r.pax_max,
      confirmedBy: r.confirmed_by_name,
    })),
  };
}

const pdf = (reply: { header: (k: string, v: string) => unknown }, name: string) => {
  reply.header('cache-control', 'private, no-store');
  reply.header('content-type', 'application/pdf');
  reply.header('content-disposition', `attachment; filename="${name}"`);
};

export function registerFunctionRecords(
  router: Router,
  db: Db,
  queue: Queue,
  storage: Storage | undefined,
  typst: string | undefined,
): void {
  const on = () => setting(db, 'functions.enabled');
  const requireSeer = async (user: RequestUser) => {
    if (!(await on()) || !sees(user)) throw notFound();
  };

  // --- Closing a function: each person on the team, said one by one (the screen fills the rest
  // in one tap, as a deliberate act). Sent again, it corrects what was said.
  router.guarded({
    method: 'POST',
    url: '/api/functions/:id/close',
    permission: 'functions.manage',
    params: z.object({ id: z.uuid().toLowerCase() }),
    body: z.object({
      /** How many guests came. */
      actualPax: z.number().int().min(0).max(10_000).nullable(),
      people: z
        .array(
          z.object({
            userId: z.uuid().toLowerCase(),
            outcome: z.enum(['worked', 'absent']),
            /** Left out: the function's own length. */
            hours: z.number().min(0).max(24).multipleOf(0.5).optional(),
          }),
        )
        .max(TEAM_CAP),
      /** The copy the person was looking at: a later completion or correction is never undone unseen. */
      updatedAt: z.iso.datetime(),
    }),
    response: z.object({ status: z.string() }),
    handler: async ({ user, params, body, req }) => {
      await requireSeer(user);
      const zone = await zoneOf(db);
      return db.transaction().execute(async (trx) => {
        const row = await rows(trx, zone)
          .where('f.id', '=', params.id)
          .forUpdate('f')
          .executeTakeFirst();
        if (!row) throw notFound();
        if (row.status !== S.permitted && row.status !== S.completed)
          throw new HttpError(
            409,
            'conflict',
            row.status === S.awaiting && row.permitted !== null
              ? 'A change waits for the principal. Complete the banquet order once it is permitted.'
              : 'Only a banquet order the principal has permitted is completed.',
          );
        if (!row.held_on || row.held_on > todayIn(zone))
          throw new HttpError(409, 'conflict', 'This banquet order has not been held yet.');
        if (new Date(row.updated_at).toISOString() !== body.updatedAt)
          throw new HttpError(
            409,
            'stale',
            'Someone else completed or corrected this banquet order while you had it open. Open it again, then say it.',
          );
        const team = await trx
          .selectFrom('function_assignments')
          .select(['user_id', 'outcome'])
          .where('function_id', '=', row.id)
          .forUpdate()
          .execute();
        const said = new Map(body.people.map((p) => [p.userId, p]));
        if (said.size !== body.people.length) throw invalid('people', 'Each person is said once.');
        const left = team.filter((m) => !said.has(m.user_id)).length;
        // No one counts as having worked because nobody said otherwise.
        if (left > 0)
          throw invalid(
            'people',
            `Say for each person whether they worked or did not come: ${left} ${left === 1 ? 'is' : 'are'} left.`,
          );
        if (said.size !== team.length)
          throw invalid('people', 'Someone named is not on this banquet order’s team.');
        const length = lengthOf(row);
        const now = new Date();
        for (const p of body.people)
          await trx
            .updateTable('function_assignments')
            .set({
              outcome: p.outcome,
              hours: p.outcome === 'worked' ? String(p.hours ?? length) : null,
              confirmed_by: user.id,
              confirmed_at: now,
              // The duty as it is named today, kept: a later rename leaves the record (audit A65).
              duty_name: sql<string>`coalesce(duty_name, (select d.name from function_duties d
                where d.id = function_assignments.duty_id))`,
            })
            .where('function_id', '=', row.id)
            .where('user_id', '=', p.userId)
            .execute();
        await trx
          .updateTable('functions')
          .set({ status: S.completed, actual_pax: body.actualPax })
          .where('id', '=', row.id)
          .execute();
        const worked = body.people.filter((p) => p.outcome === 'worked').map((p) => p.userId);
        const absent = body.people.filter((p) => p.outcome === 'absent').map((p) => p.userId);
        if (row.status !== S.completed)
          await recordStatus(trx, {
            entityType: 'function',
            entityId: row.id,
            from: row.status,
            to: S.completed,
            actorId: user.id,
          });
        await addUpdate(
          trx,
          row.id,
          {
            kind: 'team',
            body: `${row.status === S.completed ? 'Corrected' : 'Completed'}: ${worked.length} worked, ${absent.length} did not come.`,
            audience: 'planners',
          },
          user.id,
        );
        // Told once, when their work is first confirmed: it is now in their own record.
        const before = new Map(team.map((m) => [m.user_id, m.outcome]));
        await notify(
          trx,
          queue,
          user.tenantId,
          worked.filter((id) => id !== user.id && before.get(id) !== 'worked'),
          {
            type: 'function_changed',
            title: 'Your work on a banquet order is confirmed',
            body: `${label(row)}. It is in your record of banquet orders.`,
            link: '/functions',
          },
        );
        await writeAudit(trx, {
          actorId: user.id,
          action: 'function.completed',
          entityType: 'function',
          entityId: row.id,
          before: { status: row.status },
          after: { status: S.completed, worked, absent, actualPax: body.actualPax },
          requestId: req.id,
        });
        return { status: S.completed };
      });
    },
  });

  // --- A person's record of functions: their own, or (for those who plan, the principal, and a
  // professor of the student's batch) someone else's.
  const LogQuery = z.object({ userId: z.uuid().toLowerCase().optional() });
  const whose = async (user: RequestUser, userId: string | undefined) => {
    const id = userId ?? user.id;
    if (id === user.id) return id;
    // Those who plan read anyone of the college; a professor, the students they teach.
    const seen = await (sees(user) ? db.selectFrom('users') : visibleTo(db, user))
      .select('users.id')
      .where('users.id', '=', id)
      .executeTakeFirst();
    if (!seen) throw new HttpError(404, 'not_found', 'There is no such person.');
    return id;
  };
  router.guarded({
    method: 'GET',
    url: '/api/functions/log',
    permission: 'functions.read',
    query: LogQuery,
    response: z.object({
      enabled: z.boolean(),
      /** Every function and hour confirmed, whether or not all are listed. */
      count: z.number(),
      hours: z.number(),
      /** Only the latest are listed. */
      capped: z.boolean(),
      entries: z.array(
        z.object({
          number: z.string(),
          nature: z.string(),
          heldOn: z.string().nullable(),
          duty: z.string(),
          hours: z.number(),
          guests: z.number().nullable(),
          confirmedBy: z.string().nullable(),
        }),
      ),
    }),
    handler: async ({ user, query }) => {
      // Asked for by every student's records page: off, it is simply empty.
      if (!(await on())) return { enabled: false, count: 0, hours: 0, capped: false, entries: [] };
      const id = await whose(user, query.userId);
      return { enabled: true, ...(await logOf(db, await zoneOf(db), id)) };
    },
  });
  router.guarded({
    method: 'GET',
    url: '/api/functions/log/paper',
    permission: 'functions.read',
    query: LogQuery,
    rateLimit: { max: 30, timeWindow: '1 hour', per: 'session' },
    handler: async ({ user, query, req, reply }) => {
      if (!(await on()) || !req.tenant) throw notFound();
      const id = await whose(user, query.userId);
      const zone = await zoneOf(db);
      const person = await db
        .selectFrom('users')
        .select(['name', 'urn'])
        .where('id', '=', id)
        .executeTakeFirstOrThrow();
      const { entries, count, hours, capped } = await logOf(db, zone, id);
      const college = await collegeFor(db, storage, req.tenant);
      const file = await makePaper(
        typst,
        college,
        {
          kind: 'report',
          footer: `${college.name} · printed ${momentInWords(new Date(), zone)} · Praxis`,
          title: 'Record of banquet orders',
          subtitle: `${person.name}${person.urn ? ` · URN ${person.urn}` : ''} · ${count} ${count === 1 ? 'banquet order' : 'banquet orders'}, ${hoursInWords(hours)} hours. Work confirmed by the staff in charge.${capped ? ` The latest ${entries.length} are listed.` : ''}`,
          columns: ['Date', 'Banquet order', 'No.', 'Duty', 'Hours', 'Guests', 'Confirmed by'],
          widths: [3, 4, 4, 3, 2, 2, 4],
          rows: entries.map((e) => [
            shortDay(e.heldOn),
            e.nature,
            wrapping(e.number),
            e.duty,
            hoursInWords(e.hours),
            e.guests === null ? '' : String(e.guests),
            e.confirmedBy ?? '',
          ]),
          empty: 'No work on a banquet order has been confirmed yet.',
        },
        reply,
      );
      pdf(reply, 'record-of-banquet-orders.pdf');
      return reply.send(file);
    },
  });

  // --- The register: every function of a period, whatever became of it, a line each.
  const registerRows = async (period: z.infer<typeof Period>) => {
    const zone = await zoneOf(db);
    const found = await rows(db, zone)
      .where('f.held_on', '>=', period.from)
      .where('f.held_on', '<=', period.to)
      .orderBy('f.held_on')
      .orderBy('f.starts_at')
      .orderBy(sql`f.number_year, f.number_seq`)
      .limit(REPORT_CAP + 1)
      .execute();
    if (found.length > REPORT_CAP)
      throw invalid(
        'to',
        `That period has more than ${REPORT_CAP} banquet orders. Choose a shorter one.`,
      );
    const ids = found.map((r) => r.id);
    const [versions, team, issued] = await Promise.all([
      ids.length === 0
        ? []
        : db
            .selectFrom('function_versions')
            .select([
              'function_id',
              sql<number>`max(version_no)`.as('latest'),
              sql<number | null>`max(version_no) filter (where signed_at is not null)`.as('signed'),
            ])
            .where('function_id', 'in', ids)
            .groupBy('function_id')
            .execute(),
      ids.length === 0
        ? []
        : db
            .selectFrom('function_assignments')
            .select([
              'function_id',
              sql<number>`count(*)::int`.as('people'),
              sql<number>`(count(*) filter (where outcome = 'worked'))::int`.as('worked'),
            ])
            .where('function_id', 'in', ids)
            .groupBy('function_id')
            .execute(),
      // What the stores gave out for each, less what came back (Phase 24); none while they are off.
      ids.length === 0 || !(await setting(db, 'stores.enabled'))
        ? null
        : db
            .selectFrom('stock_entries as e')
            .select(['e.function_id', sql<string>`(-sum(e.value_paise))::text`.as('paise')])
            .where('e.function_id', 'in', ids)
            .where((eb) =>
              eb.not(
                eb.exists(
                  eb
                    .selectFrom('stock_entries as c')
                    .select('c.id')
                    .whereRef('c.corrects_id', '=', 'e.id'),
                ),
              ),
            )
            .groupBy('e.function_id')
            .execute(),
    ]);
    return {
      zone,
      rows: found.map((r) => {
        const v = versions.find((x) => x.function_id === r.id);
        const t = team.find((x) => x.function_id === r.id);
        return {
          id: r.id,
          number: functionNumber(r.number_prefix, r.number_year, r.number_seq),
          heldOn: r.held_on,
          startTime: r.start_time,
          endTime: r.end_time,
          nature: r.nature,
          partyName: r.party_name,
          place: r.lab_name ?? r.venue,
          paxMax: r.pax_max,
          actualPax: r.actual_pax,
          pricePaise: r.price_paise,
          inCharge: r.in_charge_name,
          status: r.status,
          version: v?.latest ?? null,
          signedVersion: v?.signed ?? null,
          people: t?.people ?? 0,
          worked: t?.worked ?? 0,
          issuedPaise:
            issued === null ? null : Number(issued.find((x) => x.function_id === r.id)?.paise ?? 0),
        };
      }),
    };
  };
  router.guarded({
    method: 'GET',
    url: '/api/functions/register',
    permission: 'functions.read',
    query: Period,
    response: z.object({
      rows: z.array(
        z.object({
          id: z.string(),
          number: z.string(),
          heldOn: z.string().nullable(),
          startTime: z.string().nullable(),
          endTime: z.string().nullable(),
          nature: z.string(),
          partyName: z.string().nullable(),
          place: z.string().nullable(),
          paxMax: z.number().nullable(),
          actualPax: z.number().nullable(),
          pricePaise: z.number().nullable(),
          inCharge: z.string(),
          status: z.string(),
          /** The latest issued version, and the latest whose signed copy is on file. */
          version: z.number().nullable(),
          signedVersion: z.number().nullable(),
          people: z.number(),
          worked: z.number(),
          /** What the stores gave out for it, less what came back; null while the stores are off. */
          issuedPaise: z.number().nullable(),
        }),
      ),
    }),
    handler: async ({ user, query }) => {
      await requireSeer(user);
      return { rows: (await registerRows(query)).rows };
    },
  });
  router.guarded({
    method: 'GET',
    url: '/api/functions/register/paper',
    permission: 'functions.read',
    query: Period,
    rateLimit: { max: 30, timeWindow: '1 hour', per: 'session' },
    handler: async ({ user, query, req, reply }) => {
      await requireSeer(user);
      if (!req.tenant) throw notFound();
      const { zone, rows: found } = await registerRows(query);
      const college = await collegeFor(db, storage, req.tenant);
      const held = found.filter((r) => r.status === S.completed).length;
      const file = await makePaper(
        typst,
        college,
        {
          kind: 'report',
          footer: `${college.name} · printed ${momentInWords(new Date(), zone)} · Praxis`,
          title: 'Register of banquet orders',
          subtitle: `${dayInWords(query.from)} to ${dayInWords(query.to)} · ${found.length} ${found.length === 1 ? 'banquet order' : 'banquet orders'}, ${held} completed`,
          columns: [
            'No.',
            'Date',
            'Time',
            'Banquet order',
            'Booking party',
            'Venue',
            'Guests',
            'Price per head',
            'From stores',
            'In charge',
            'Status',
            'Version',
            'Signed',
          ],
          widths: [5, 4, 4, 4, 5, 4, 2, 3, 3, 4, 4, 2, 2],
          rows: found.map((r) => [
            wrapping(r.number),
            shortDay(r.heldOn),
            r.startTime ? `${r.startTime}${r.endTime ? `–${r.endTime}` : ''}` : '',
            r.nature,
            r.partyName ?? '',
            r.place ?? '',
            r.actualPax !== null
              ? String(r.actualPax)
              : r.paxMax !== null
                ? `about ${r.paxMax}`
                : '',
            r.pricePaise === null ? '' : formatRupees(r.pricePaise),
            r.issuedPaise ? formatRupees(r.issuedPaise) : '',
            r.inCharge,
            STATUS_WORDS[r.status] ?? r.status,
            r.version === null ? '' : String(r.version),
            r.signedVersion === null ? '' : `v${r.signedVersion}`,
          ]),
          empty: 'No banquet order was held in this period.',
        },
        reply,
      );
      await writeAudit(db, {
        actorId: user.id,
        action: 'function.register_printed',
        entityType: 'tenant_settings',
        after: { from: query.from, to: query.to, functions: found.length },
        requestId: req.id,
      });
      pdf(reply, `register-of-banquet-orders-${query.from}-to-${query.to}.pdf`);
      return reply.send(file);
    },
  });

  // --- Who did what over a period: for each person, the functions they worked, their hours and
  // duties, the times they did not come, and for staff the functions they were in charge of.
  const contributions = async (period: z.infer<typeof Period>) => {
    const { held } = await db
      .selectFrom('functions')
      .select(sql<number>`count(*)::int`.as('held'))
      .where('status', '=', S.completed)
      .where('held_on', '>=', period.from)
      .where('held_on', '<=', period.to)
      .executeTakeFirstOrThrow();
    if (held > REPORT_CAP)
      throw invalid(
        'to',
        `That period has more than ${REPORT_CAP} banquet orders. Choose a shorter one.`,
      );
    const [work, led] = await Promise.all([
      db
        .selectFrom('function_assignments as a')
        .innerJoin('functions as f', 'f.id', 'a.function_id')
        .innerJoin('function_duties as d', 'd.id', 'a.duty_id')
        .innerJoin('users as u', 'u.id', 'a.user_id')
        .select([
          'u.id',
          'u.name',
          'u.urn',
          sql<string>`coalesce(a.duty_name, d.name)`.as('duty'),
          'a.outcome',
          sql<string | null>`a.hours::text`.as('hours'),
          sql<
            string | null
          >`(select b.name from batch_members bm join batches b on b.id = bm.batch_id
            where bm.user_id = u.id and bm.member_kind = 'student' and bm.left_on is null limit 1)`.as(
            'batch',
          ),
          sql<boolean>`exists (select 1 from user_roles ur join roles r on r.id = ur.role_id
            where ur.user_id = u.id and r.key = 'student')`.as('student'),
        ])
        .where('f.status', '=', S.completed)
        .where('f.held_on', '>=', period.from)
        .where('f.held_on', '<=', period.to)
        .where('a.outcome', 'is not', null)
        .execute(),
      db
        .selectFrom('functions as f')
        .innerJoin('users as u', 'u.id', 'f.in_charge_id')
        .select(['u.id', 'u.name', sql<number>`count(*)::int`.as('led')])
        .where('f.status', '=', S.completed)
        .where('f.held_on', '>=', period.from)
        .where('f.held_on', '<=', period.to)
        .groupBy(['u.id', 'u.name'])
        .execute(),
    ]);
    const people = new Map<
      string,
      {
        userId: string;
        name: string;
        urn: string | null;
        batch: string | null;
        student: boolean;
        worked: number;
        hours: number;
        absent: number;
        duties: Map<string, number>;
        inChargeOf: number;
      }
    >();
    const one = (
      id: string,
      name: string,
      more: { urn: string | null; batch: string | null; student: boolean },
    ) => {
      const found = people.get(id) ?? {
        userId: id,
        name,
        ...more,
        worked: 0,
        hours: 0,
        absent: 0,
        duties: new Map<string, number>(),
        inChargeOf: 0,
      };
      people.set(id, found);
      return found;
    };
    for (const w of work) {
      const p = one(w.id, w.name, { urn: w.urn, batch: w.batch, student: w.student });
      if (w.outcome === 'worked') {
        p.worked += 1;
        p.hours += w.hours === null ? 0 : Number(w.hours);
        p.duties.set(w.duty, (p.duties.get(w.duty) ?? 0) + 1);
      } else p.absent += 1;
    }
    for (const l of led)
      one(l.id, l.name, { urn: null, batch: null, student: false }).inChargeOf = l.led;
    return [...people.values()]
      .map((p) => ({
        ...p,
        duties: [...p.duties].map(([duty, count]) => ({ duty, count })),
      }))
      .toSorted((x, y) => Number(x.student) - Number(y.student) || x.name.localeCompare(y.name));
  };
  router.guarded({
    method: 'GET',
    url: '/api/functions/contributions',
    permission: 'functions.read',
    query: Period,
    response: z.object({
      people: z.array(
        z.object({
          userId: z.string(),
          name: z.string(),
          urn: z.string().nullable(),
          batch: z.string().nullable(),
          student: z.boolean(),
          worked: z.number(),
          hours: z.number(),
          absent: z.number(),
          duties: z.array(z.object({ duty: z.string(), count: z.number() })),
          inChargeOf: z.number(),
        }),
      ),
    }),
    handler: async ({ user, query }) => {
      await requireSeer(user);
      return { people: await contributions(query) };
    },
  });
  router.guarded({
    method: 'GET',
    url: '/api/functions/contributions/paper',
    permission: 'functions.read',
    query: Period,
    rateLimit: { max: 30, timeWindow: '1 hour', per: 'session' },
    handler: async ({ user, query, req, reply }) => {
      await requireSeer(user);
      if (!req.tenant) throw notFound();
      const zone = await zoneOf(db);
      const people = await contributions(query);
      const college = await collegeFor(db, storage, req.tenant);
      const file = await makePaper(
        typst,
        college,
        {
          kind: 'report',
          footer: `${college.name} · printed ${momentInWords(new Date(), zone)} · Praxis`,
          title: 'Work on banquet orders, by person',
          subtitle: `${dayInWords(query.from)} to ${dayInWords(query.to)} · completed banquet orders only; work confirmed by the staff in charge`,
          columns: [
            'Name',
            'URN / batch',
            'Banquet orders worked',
            'Hours',
            'Duties',
            'Did not come',
            'In charge of',
          ],
          widths: [5, 5, 3, 2, 8, 2, 2],
          rows: people.map((p) => [
            p.name,
            p.student ? [p.urn, p.batch].filter(Boolean).join(' · ') : 'Staff',
            String(p.worked),
            hoursInWords(p.hours),
            p.duties.map((d) => `${d.duty} ${d.count}`).join(', '),
            p.absent ? String(p.absent) : '',
            p.inChargeOf ? String(p.inChargeOf) : '',
          ]),
          empty: 'No banquet order was completed in this period.',
        },
        reply,
      );
      await writeAudit(db, {
        actorId: user.id,
        action: 'function.report_printed',
        entityType: 'tenant_settings',
        after: { from: query.from, to: query.to, people: people.length },
        requestId: req.id,
      });
      pdf(reply, `work-on-banquet-orders-${query.from}-to-${query.to}.pdf`);
      return reply.send(file);
    },
  });

  // --- For the stores: the functions of the last week and the next two whose permission stands
  // or that were held, about what their menus need, what a store has of it, and what that store
  // has given out for each. The day, venue, kind, guests and menu; never the customer or the team.
  // A function a store still has something out for stays listed for it until a week after its
  // day: what is out after that was used, or the list would fill with every function whose food
  // was eaten and leave out the coming ones (audit A46).
  const StoreLine = z.object({
    ingredientId: z.string(),
    name: z.string(),
    dimension: z.string(),
    /** In the base unit, to 3 decimals, as text; null where it does not apply. */
    need: z.string().nullable(),
    inStock: z.string().nullable(),
    /** Given out from this store for this function, less what came back. */
    out: z.string(),
    /** The store has less than is still to give out. */
    short: z.boolean(),
  });
  router.guarded({
    method: 'GET',
    url: '/api/stores/functions',
    permission: 'stores.read',
    query: z.object({ store: z.uuid().optional() }),
    response: z.object({
      functions: z.array(
        z.object({
          id: z.string(),
          on: z.string(),
          startTime: z.string().nullable(),
          place: z.string().nullable(),
          nature: z.string(),
          pax: z.number().nullable(),
          held: z.boolean(),
          /** Its permission stands, or it was held: the store may give out for it. */
          open: z.boolean(),
          menu: z.array(z.string()),
          lines: z.array(StoreLine),
          notEstimated: z.array(z.string()),
        }),
      ),
      /** More than the list holds: the furthest ahead are left out, and the screen says so. */
      capped: z.boolean(),
    }),
    handler: async ({ user, query }) => {
      const none = { functions: [], capped: false };
      if (!(await on()) || !(await setting(db, 'stores.enabled')) || !can(user, 'stores.read'))
        return none;
      // The store as its own register shows it: one in use, or archived for the principal only.
      const store = query.store ?? null;
      if (store !== null) {
        const row = await db
          .selectFrom('stores')
          .select('status')
          .where('id', '=', store)
          .executeTakeFirst();
        if (!row || (row.status !== 'active' && !can(user, 'settings.manage')))
          throw new HttpError(404, 'not_found', 'There is no such store.');
      }
      const zone = await zoneOf(db);
      const found = await rows(db, zone)
        .where('f.held_on', '>=', todayIn(zone, new Date(Date.now() - 7 * 86_400_000)))
        .where((eb) =>
          eb.or([
            eb.and([
              eb('f.held_on', '<=', todayIn(zone, new Date(Date.now() + 13 * 86_400_000))),
              eb.or([
                eb('f.status', 'in', [S.permitted, S.completed]),
                eb.and([eb('f.status', '=', S.awaiting), eb('f.permitted', 'is not', null)]),
              ]),
            ]),
            // However far ahead and whatever became of it, while this store still has something
            // out for it: it must be able to come back (review).
            ...(store === null
              ? []
              : [
                  sql<boolean>`(select coalesce(sum(e.quantity), 0) from stock_entries e
                    where e.function_id = f.id and e.store_id = ${store}
                      and not exists (select 1 from stock_entries c where c.corrects_id = e.id)) < 0`,
                ]),
          ]),
        )
        .orderBy('f.held_on')
        .orderBy('f.starts_at')
        .limit(STORE_LIST_CAP + 1)
        .execute();
      const capped = found.length > STORE_LIST_CAP;
      found.splice(STORE_LIST_CAP);
      if (found.length === 0) return none;
      const [stock, given] = await Promise.all([
        store === null
          ? []
          : db
              .selectFrom('stock_entries')
              .select(['ingredient_id', sql<string>`sum(quantity)::text`.as('quantity')])
              .where('store_id', '=', store)
              .groupBy('ingredient_id')
              .execute(),
        store === null
          ? []
          : db
              .selectFrom('stock_entries as e')
              .innerJoin('ingredients as g', 'g.id', 'e.ingredient_id')
              .innerJoin('units as u', 'u.id', 'g.default_unit_id')
              .select([
                'e.function_id',
                'e.ingredient_id',
                'g.name',
                'u.dimension',
                sql<string>`(-sum(e.quantity))::text`.as('quantity'),
              ])
              .where('e.store_id', '=', store)
              .where(
                'e.function_id',
                'in',
                found.map((f) => f.id),
              )
              .where((eb) =>
                eb.not(
                  eb.exists(
                    eb
                      .selectFrom('stock_entries as c')
                      .select('c.id')
                      .whereRef('c.corrects_id', '=', 'e.id'),
                  ),
                ),
              )
              .groupBy(['e.function_id', 'e.ingredient_id', 'g.name', 'u.dimension'])
              .execute(),
      ]);
      const inStock = new Map(stock.map((r) => [r.ingredient_id, milli(r.quantity)]));
      const out = [];
      for (const r of found) {
        const [menu, needs] = await Promise.all([
          menuOf(db, r.id),
          needsOf(db, r.id, r.pax_max, false),
        ]);
        const mine = given.filter((g) => g.function_id === r.id);
        const lines: z.infer<typeof StoreLine>[] = (needs?.lines ?? []).map((n) => {
          const gone = milli(mine.find((g) => g.ingredient_id === n.ingredientId)?.quantity ?? '0');
          const have = store === null ? null : (inStock.get(n.ingredientId) ?? 0n);
          const left = milli(n.quantity) - gone;
          return {
            ingredientId: n.ingredientId,
            name: n.name,
            dimension: n.dimension,
            need: n.quantity,
            inStock: have === null ? null : fromMilli(have),
            out: fromMilli(gone),
            short: have !== null && left > 0n && have < left,
          };
        });
        // What went out beyond the estimate: an ingredient no recipe on the menu names.
        for (const g of mine)
          if (milli(g.quantity) !== 0n && !lines.some((l) => l.ingredientId === g.ingredient_id))
            lines.push({
              ingredientId: g.ingredient_id,
              name: g.name,
              dimension: g.dimension,
              need: null,
              inStock: fromMilli(inStock.get(g.ingredient_id) ?? 0n),
              out: g.quantity,
              short: false,
            });
        out.push({
          id: r.id,
          on: r.held_on ?? '',
          startTime: r.start_time,
          place: r.lab_name ?? r.venue,
          nature: r.nature,
          pax: r.pax_max,
          held: r.status === S.completed,
          open:
            r.status === S.permitted ||
            r.status === S.completed ||
            (r.status === S.awaiting && r.permitted !== null),
          menu: menu.map((m) => (m.pax === null ? m.name : `${m.name} (for ${m.pax})`)),
          lines,
          notEstimated: needs
            ? [...needs.notInCatalogue, ...needs.noRecipe, ...needs.notConverted]
            : [],
        });
      }
      return { functions: out, capped };
    },
  });
}
