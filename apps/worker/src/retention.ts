// Retention at course end (PRIVACY.md section 7, Rule 8(2)). A student's records are kept until
// `retention.after_course_days` after the latest course end of their batches. They are warned 30
// days before (inbox and email) and again 48 hours before, and erased no sooner than 30 days after
// the first warning and 48 hours after the second, however late the first came (a mistyped course
// end must not erase anyone at short notice): through the same erasure as a deletion
// (erasePerson). Not while their own request for their data is open, or its bundle is being made
// or still to be downloaded: the warnings tell them to ask (Rule 8(2)). A course end moved later
// starts the warnings over. Each step waits until the last warning's email was sent: a failed or
// lost one is given again, once, as a first warning, the erasure 30 days after it (audit A87); when
// that round's email fails too, the warnings in the app stand alone (Kishan, 28 Dec 2026). Staff,
// and students in no batch, are not touched.
import {
  inTransaction,
  log,
  QUEUES,
  recordStatus,
  rightsManagers,
  setting,
  writeAudit,
  type Db,
  type Queue,
} from '@praxis/db';
import { RIGHTS_STATUS, USER_STATUS } from '@praxis/shared';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** Still in the college's hands: blocked people are kept to their date like anyone else. */
const KEPT = [USER_STATUS.active, USER_STATUS.invited, USER_STATUS.blocked];

const day = (at: number) =>
  new Intl.DateTimeFormat('en-IN', { dateStyle: 'long', timeZone: 'Asia/Kolkata' }).format(at);

export interface Planned {
  /** When the records may go: a year (the setting) after the course ended. */
  end: number;
  stage: number;
  warnedAt: number | null;
}

/**
 * What a notice of an erasure adds while the college holds erased data in the locked archive
 * (PRIVACY.md section 7): people are told that a copy stays, and for how long.
 */
export async function heldNote(db: Db): Promise<string> {
  const days = await setting(db, 'erasure.statutory_hold_days');
  return days > 0
    ? ` A locked copy that no one at your college can open is kept for ${days} days after that, then erased.`
    : '';
}

/** Every student kept for a course, with the date their records may go. */
async function students(db: Db): Promise<(Planned & { id: string; status: string })[]> {
  const afterDays = await setting(db, 'retention.after_course_days');
  const rows = await db
    .selectFrom('users as u')
    .innerJoin('batch_members as m', (join) =>
      join
        .onRef('m.user_id', '=', 'u.id')
        .onRef('m.tenant_id', '=', 'u.tenant_id')
        .on('m.member_kind', '=', 'student'),
    )
    .innerJoin('batches as b', (join) =>
      join.onRef('b.id', '=', 'm.batch_id').onRef('b.tenant_id', '=', 'm.tenant_id'),
    )
    .select((eb) => [
      'u.id',
      'u.status',
      'u.retention_stage',
      'u.retention_warned_at',
      eb.fn.max('b.course_ends_on').as('course_end'),
    ])
    .where('u.status', 'in', KEPT)
    .groupBy(['u.id', 'u.status', 'u.retention_stage', 'u.retention_warned_at'])
    .execute();
  return rows.map((r) => ({
    id: r.id,
    status: r.status,
    stage: r.retention_stage,
    warnedAt: r.retention_warned_at?.getTime() ?? null,
    end: Date.parse(`${r.course_end}T00:00:00Z`) + afterDays * DAY,
  }));
}

/** The day they will be told it happens: never before 48 hours after a second warning. */
export const erasureDay = (p: { end: number }, earliest: number) => day(Math.max(p.end, earliest));

/** The date in a person's warning email, read again when the email is sent. */
export async function plannedErasure(db: Db, userId: string, now: number): Promise<string | null> {
  const found = (await students(db)).find((s) => s.id === userId);
  if (!found || found.stage === 0) return null;
  const warned = found.warnedAt ?? now;
  return erasureDay(found, found.stage === 1 ? warned + NOTICE : warned + 2 * DAY);
}

/** The least notice: 30 days from the first warning to the erasure. */
const NOTICE = 30 * DAY;

/** Their own request for their data, not yet answered, or its bundle not yet taken: wait. */
async function asking(db: Db, userId: string, now: Date): Promise<boolean> {
  const open = await db
    .selectFrom('rights_requests')
    .select('id')
    .where('user_id', '=', userId)
    .where('type', '=', 'access')
    .where((eb) =>
      eb.or([
        eb('status', 'in', [RIGHTS_STATUS.open, RIGHTS_STATUS.inProgress]),
        eb('bundle_status', '=', 'pending'),
        eb.and([eb('bundle_status', '=', 'ready'), eb('bundle_expires_at', '>', now)]),
        // Failed: the principal has 30 days to make it again; never held for ever.
        eb.and([
          eb('bundle_status', '=', 'failed'),
          eb('updated_at', '>', new Date(now.getTime() - 30 * DAY)),
        ]),
      ]),
    )
    .limit(1)
    .executeTakeFirst();
  return open !== undefined;
}

/** An email's retries last about half an hour: one still waiting after this was lost (review). */
const EMAIL_LOST = 3 * DAY;

/**
 * What became of the person's latest warning email (audit A87): sent (a bounce or complaint means
 * it went), still being sent, given up on (not sent, in the second round already: an address that
 * takes no email must not keep the records for ever), or not sent (failed after its retries, no longer there, or still
 * waiting days on, its job lost). One that went less than two days ago counts as still being sent:
 * the 48 hours are the student's from when it went, give or take the hour its retries take.
 */
async function lastWarning(
  db: Db,
  { id: userId, end }: { id: string; end: number },
  now: Date,
): Promise<'sent' | 'sending' | 'not_sent' | 'given_up'> {
  const email = await db
    .selectFrom('email_messages')
    .select(['status', 'created_at', 'sent_at'])
    .where('user_id', '=', userId)
    .where('template', 'in', ['retention_first', 'retention_last'])
    .orderBy('created_at', 'desc')
    .orderBy('id', 'desc')
    .limit(1)
    .executeTakeFirst();
  if (email?.status === 'queued')
    if (now.getTime() - email.created_at.getTime() <= EMAIL_LOST) return 'sending';
  if (!email || email.status === 'failed' || email.status === 'queued') {
    // Only this course end's rounds, which begin 30 days before it: a warning given for an earlier
    // date, since corrected, is not one of them (review of Phase 26).
    const rounds = await db
      .selectFrom('email_messages')
      .select((eb) => eb.fn.countAll<string>().as('n'))
      .where('user_id', '=', userId)
      .where('template', '=', 'retention_first')
      .where('created_at', '>=', new Date(end - 30 * DAY))
      .executeTakeFirstOrThrow();
    return Number(rounds.n) >= 2 ? 'given_up' : 'not_sent';
  }
  const went = (email.sent_at ?? email.created_at).getTime();
  return now.getTime() - went < 2 * DAY - HOUR ? 'sending' : 'sent';
}

async function warn(
  db: Db,
  queue: Queue | undefined,
  tenantId: string,
  person: { id: string },
  stage: 1 | 2,
  when: string,
  now: Date,
) {
  const held = await heldNote(db);
  await db.transaction().execute(async (trx) => {
    await trx
      .updateTable('users')
      // The night's own clock, as every rule here compares with it.
      .set({ retention_stage: stage, retention_warned_at: now })
      .where('id', '=', person.id)
      .execute();
    await trx
      .insertInto('notifications')
      .values({
        user_id: person.id,
        type: 'retention_warning',
        title: `Your records will be erased on ${when}`,
        body: `A year after your course ended, your lab records, photos, marks and attendance go. To keep a copy, ask for your data under Privacy before then.${held}`,
        link: '/privacy',
      })
      .execute();
    const email = await trx
      .insertInto('email_messages')
      .values({
        user_id: person.id,
        template: stage === 1 ? 'retention_first' : 'retention_last',
        created_at: now,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    if (queue)
      await queue.send(QUEUES.email, { tenantId, emailId: email.id }, { db: inTransaction(trx) });
  });
}

/** One night for the college in context. Returns how many were warned and how many go. */
export async function courseEndNightly(
  deps: { db: Db; queue?: Queue | undefined },
  tenantId: string,
  now: Date,
): Promise<{ warned: number; due: number }> {
  const { db, queue } = deps;
  const at = now.getTime();
  let warned = 0;
  let warnedFirst = 0;
  let warnedAgain = 0;
  let due = 0;
  try {
    for (const person of await students(db)) {
      if (at < person.end - 30 * DAY) {
        // Not near its date (any more: the course end may have moved): no warning stands.
        if (person.stage > 0)
          await db
            .updateTable('users')
            .set({ retention_stage: 0, retention_warned_at: null })
            .where('id', '=', person.id)
            .execute();
        continue;
      }
      if (person.stage === 0) {
        await warn(db, queue, tenantId, person, 1, erasureDay(person, at + NOTICE), now);
        warned += 1;
        warnedFirst += 1;
      } else if (person.stage === 1) {
        // The second 48 hours before the erasure, which is never sooner than 30 days after the first.
        const erasure = Math.max(person.end, (person.warnedAt ?? at) + NOTICE);
        if (at >= erasure - 2 * DAY) {
          // Only once the first warning's email went: one that failed is given again, the 30 days
          // from it (review of A87); one still being sent waits a night.
          const sent = await lastWarning(db, person, now);
          if (sent === 'sending') continue;
          if (sent === 'not_sent') {
            await warn(db, queue, tenantId, person, 1, erasureDay(person, at + NOTICE), now);
            warned += 1;
            warnedAgain += 1;
            continue;
          }
          await warn(db, queue, tenantId, person, 2, erasureDay(person, at + 2 * DAY), now);
          warned += 1;
        }
      } else if (
        at >= Math.max(person.end, (person.warnedAt ?? at) + 2 * DAY) &&
        !(await asking(db, person.id, now))
      ) {
        // Only once the latest warning email went (audit A87): one still being sent waits a night;
        // one that failed is given again as a first warning, the erasure 30 days after it.
        const sent = await lastWarning(db, person, now);
        if (sent === 'sending') continue;
        if (sent === 'not_sent') {
          await warn(db, queue, tenantId, person, 1, erasureDay(person, at + NOTICE), now);
          warned += 1;
          warnedAgain += 1;
          continue;
        }
        // Due: handed to the erasure, which runs later the same night.
        await db.transaction().execute(async (trx) => {
          await trx
            .updateTable('users')
            .set({ status: USER_STATUS.deletionPending, deletion_scheduled_for: now })
            .where('id', '=', person.id)
            .execute();
          await trx.deleteFrom('auth_sessions').where('user_id', '=', person.id).execute();
          await recordStatus(trx, {
            entityType: 'user',
            entityId: person.id,
            from: person.status,
            to: USER_STATUS.deletionPending,
            reason: 'a year after the course ended',
          });
          await writeAudit(trx, {
            actorKind: 'system',
            action: 'person.retention_due',
            entityType: 'user',
            entityId: person.id,
          });
        });
        due += 1;
      }
    }
  } finally {
    // The principal hears of it too, once a night and as a count, never names (audit A1): a course
    // end typed wrong would otherwise erase a batch with only its students told. Also when the night
    // stops part way: those already warned are not counted again (review).
    const firstWarned = warnedFirst;
    const againWarned = warnedAgain;
    // A failure here is logged, never thrown: it must not hide why the night stopped (review).
    const tell = (count: number, note: Note) =>
      tellPrincipals(db, count, note).catch((error: unknown) =>
        log.error(
          `Retention: the principal was not told of ${count} warnings: ${error instanceof Error ? error.message : 'error'}`,
        ),
      );
    if (firstWarned > 0) await tell(firstWarned, 'first');
    if (againWarned > 0) await tell(againWarned, 'again');
  }
  return { warned, due };
}

type Note = 'first' | 'again';

/** The principal's notice of a night's warnings: a count, never a name. */
async function tellPrincipals(db: Db, count: number, note: Note): Promise<void> {
  const principals = await rightsManagers(db);
  if (principals.length === 0) return;
  const one = count === 1;
  const notice =
    note === 'first'
      ? {
          title: 'Students were told their records will be erased',
          body: `${count} ${one ? 'student was' : 'students were'} told tonight that a year after their course ended, their records go in 30 days. If a course end is wrong, correct it under Academic now.`,
          link: '/academic',
        }
      : {
          title: 'Warning emails could not be sent',
          body: `${count} ${one ? 'student’s warning email' : 'students’ warning emails'} could not be sent: they were warned again, and their records go 30 days from now instead, even if the email fails again. Check their email addresses under People.`,
          link: '/people',
        };
  await db
    .insertInto('notifications')
    .values(principals.map((userId) => ({ user_id: userId, type: 'retention_warning', ...notice })))
    .execute();
}
