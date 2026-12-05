// Rights requests at night (PRIVACY.md section 6): the principal is warned when an open request
// reaches 60 days, and again at 80, ahead of the 90-day limit; each warning goes once. An answered
// request is kept a year after it closed, as the record that it was answered, then deleted.
import { tellRightsManagers, type Db } from '@praxis/db';
import { RIGHTS_STATUS, USER_STATUS } from '@praxis/shared';

const DAY = 86_400_000;

const day = (date: Date) =>
  new Intl.DateTimeFormat('en-IN', { dateStyle: 'long', timeZone: 'Asia/Kolkata' }).format(date);

/** Returns how many warnings went out. Runs inside the college's tenant context. */
export async function rightsNightly(db: Db, now: Date): Promise<number> {
  const open = await db
    .selectFrom('rights_requests')
    .select(['id', 'created_at', 'due_at', 'warned_days'])
    .where('status', 'in', [RIGHTS_STATUS.open, RIGHTS_STATUS.inProgress])
    .where('warned_days', '<', 80)
    .where('created_at', '<=', new Date(now.getTime() - 60 * DAY))
    .execute();
  let warned = 0;
  for (const request of open) {
    const age = (now.getTime() - request.created_at.getTime()) / DAY;
    const stage = age >= 80 ? 80 : 60;
    if (stage <= request.warned_days) continue;
    await db.transaction().execute(async (trx) => {
      // Claimed first: a second run the same night finds it warned and sends nothing.
      const claimed = await trx
        .updateTable('rights_requests')
        .set({ warned_days: stage })
        .where('id', '=', request.id)
        .where('warned_days', '<', stage)
        .returning('id')
        .executeTakeFirst();
      if (!claimed) return;
      await tellRightsManagers(trx, {
        type: 'rights_due',
        title:
          stage === 80
            ? 'A rights request is due in 10 days'
            : 'A rights request is due in 30 days',
        body: `Answer it by ${day(request.due_at)}.`,
      });
      warned += 1;
    });
  }
  await db
    .deleteFrom('rights_requests')
    .where('status', 'in', [RIGHTS_STATUS.resolved, RIGHTS_STATUS.rejected])
    .where('resolved_at', '<=', new Date(now.getTime() - 365 * DAY))
    .execute();
  // An erased person's request never answered: kept its 90 days and a year, as the record that it
  // was asked, then gone; no one is left to answer.
  await db
    .deleteFrom('rights_requests')
    .where('status', 'in', [RIGHTS_STATUS.open, RIGHTS_STATUS.inProgress])
    .where('created_at', '<=', new Date(now.getTime() - (90 + 365) * DAY))
    .where('user_id', 'in', (eb) =>
      eb.selectFrom('users').select('id').where('status', '=', USER_STATUS.erased),
    )
    .execute();
  return warned;
}
