// Retention at course end (PRIVACY.md section 7, Rule 8(2)). A student's records are kept until
// `retention.after_course_days` after the latest course end of their batches. They are warned 30
// days before (inbox and email), again at least 48 hours before and never on the same night as the
// first, and erased no sooner than 48 hours after the second warning: through the same erasure as
// a deletion (erasePerson). A course end moved later starts the warnings over. Staff, and students
// in no batch, are not touched here.
import {
  inTransaction,
  QUEUES,
  recordStatus,
  setting,
  writeAudit,
  type Db,
  type Queue,
} from '@praxis/db';
import { USER_STATUS } from '@praxis/shared';

const DAY = 86_400_000;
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
  return erasureDay(found, found.stage === 1 ? now + 3 * DAY : (found.warnedAt ?? now) + 2 * DAY);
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
        body: 'A year after your course ended, your lab records, photos, marks and attendance go. To keep a copy, ask for your data under Privacy before then.',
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
  let due = 0;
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
      await warn(db, queue, tenantId, person, 1, erasureDay(person, at + 3 * DAY), now);
      warned += 1;
    } else if (person.stage === 1) {
      // The second at 48 hours before, and never the same night as the first.
      if (at >= person.end - 2 * DAY && at >= (person.warnedAt ?? at) + DAY) {
        await warn(db, queue, tenantId, person, 2, erasureDay(person, at + 2 * DAY), now);
        warned += 1;
      }
    } else if (at >= Math.max(person.end, (person.warnedAt ?? at) + 2 * DAY)) {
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
  return { warned, due };
}
