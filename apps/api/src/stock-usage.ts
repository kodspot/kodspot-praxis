// What a practical used, in the stores (Phase 21d; Kishan, 21 Dec 2026). A team of a dish of a
// practical is worked out again whenever one of its sheets is submitted or a student moves team:
// for each ingredient, the middle value of the submitted sheets that list it, in the ingredient's
// base unit; the difference from what is already recorded for the team is one new `used` entry.
// So the register only grows, a resubmitted sheet replaces its earlier usage, and a team cooking
// together counts once. Lines that cannot be counted (free text, or a unit of another kind with no
// conversion yet) are left out until they can be; the Stores screen lists them.
import { log, sql, type Db } from '@praxis/db';
import { fromMilli, median, milli, toBase, valueOut, type StockLevel } from '@praxis/shared';
import { setting } from './settings.ts';
import { defaultStore } from './modules/stores.ts';

export interface Team {
  sessionId: string;
  dishId: string;
  teamNo: number;
}

/** The store a practical draws from: its lab's store, else the college's main store. */
export async function storeOfSession(trx: Db, sessionId: string): Promise<string> {
  const row = await trx
    .selectFrom('activity_sessions as s')
    .leftJoin('labs as l', 'l.id', 's.lab_id')
    .leftJoin('stores as st', (join) =>
      join.onRef('st.id', '=', 'l.store_id').on('st.status', '=', 'active'),
    )
    .select('st.id')
    .where('s.id', '=', sessionId)
    .executeTakeFirst();
  return row?.id ?? (await defaultStore(trx));
}

/**
 * The most of one ingredient a sheet is taken at, per guest it cooks for, in thousandths of the
 * base unit: a kilogram or a litre, or ten pieces (audit A2). More is a slip (kg for g) or worse:
 * it is not taken from the store, and waits in "Not counted yet" for the keeper, who counts the
 * shelf instead. Kept in step with the uncounted list in modules/usage.ts.
 */
export const PER_GUEST_LIMIT: Record<string, bigint> = {
  mass: 1_000_000n,
  volume: 1_000_000n,
  count: 10_000n,
  bunch: 10_000n,
  sprig: 10_000n,
  pinch: 10_000n,
};

/** Each counted sheet's quantity of each ingredient it can be counted for, in base units. */
async function teamQuantities(trx: Db, team: Team): Promise<Map<string, bigint[]>> {
  const lines = await trx
    .selectFrom('record_ingredient_lines as l')
    .innerJoin('work_records as r', 'r.id', 'l.record_id')
    .innerJoin('ingredients as i', 'i.id', 'l.ingredient_id')
    .innerJoin('units as own', 'own.id', 'i.default_unit_id')
    .innerJoin('units as u', 'u.id', 'l.unit_id')
    .leftJoin('ingredient_conversions as c', (join) =>
      join.onRef('c.ingredient_id', '=', 'i.id').onRef('c.from_dimension', '=', 'u.dimension'),
    )
    .select([
      'r.id as record',
      'r.pax',
      'i.id as ingredient',
      sql<string>`l.quantity::text`.as('quantity'),
      sql<string>`u.to_base_factor::text`.as('unit_factor'),
      'u.dimension as unit_dimension',
      'own.dimension as own_dimension',
      sql<string | null>`c.factor::text`.as('conversion'),
    ])
    .where('r.session_id', '=', team.sessionId)
    .where('r.dish_id', '=', team.dishId)
    .where('r.team_no', '=', team.teamNo)
    // Food only: an activity's materials are not used up (Kishan, 21 Dec 2026).
    .where('r.kind', '=', 'food_production')
    .where('r.submitted_at', 'is not', null)
    .where('l.removed_at', 'is', null)
    .where('l.quantity', 'is not', null)
    .where('i.kind', '=', 'ingredient')
    .execute();
  const perSheet = new Map<string, Map<string, bigint>>();
  const limits = new Map<string, bigint>();
  for (const l of lines) {
    if (l.quantity === null) continue;
    const inUnitBase = toBase(milli(l.quantity), l.unit_factor);
    let base: bigint;
    if (l.unit_dimension === l.own_dimension) base = inUnitBase;
    else if (l.conversion !== null) base = toBase(inUnitBase, l.conversion);
    else continue;
    const sheet = perSheet.get(l.ingredient) ?? new Map<string, bigint>();
    sheet.set(l.record, (sheet.get(l.record) ?? 0n) + base);
    perSheet.set(l.ingredient, sheet);
    limits.set(
      `${l.record}|${l.ingredient}`,
      (PER_GUEST_LIMIT[l.own_dimension] ?? 0n) * BigInt(l.pax),
    );
  }
  return new Map(
    [...perSheet].map(([ingredient, sheets]) => [
      ingredient,
      [...sheets]
        .filter(([record, quantity]) => quantity <= (limits.get(`${record}|${ingredient}`) ?? 0n))
        .map(([, quantity]) => quantity),
    ]),
  );
}

async function levelOf(trx: Db, storeId: string, ingredientId: string): Promise<StockLevel> {
  const [sums, last] = await Promise.all([
    trx
      .selectFrom('stock_entries')
      .select([
        sql<string>`coalesce(sum(quantity), 0)::text`.as('quantity'),
        sql<string>`coalesce(sum(value_paise), 0)::text`.as('value'),
      ])
      .where('store_id', '=', storeId)
      .where('ingredient_id', '=', ingredientId)
      .executeTakeFirstOrThrow(),
    trx
      .selectFrom('stock_entries as e')
      .select([sql<string>`e.quantity::text`.as('quantity'), 'e.price_paise'])
      .where('e.store_id', '=', storeId)
      .where('e.ingredient_id', '=', ingredientId)
      .where('e.kind', '=', 'received')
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
      .orderBy('e.created_at', 'desc')
      .orderBy('e.id', 'desc')
      .limit(1)
      .executeTakeFirst(),
  ]);
  return {
    quantity: milli(sums.quantity),
    valuePaise: BigInt(sums.value),
    ...(last && last.price_paise !== null
      ? { lastReceipt: { quantity: milli(last.quantity), pricePaise: BigInt(last.price_paise) } }
      : {}),
  };
}

/**
 * Records a team's usage as it is now, inside the caller's transaction. Takes the lock of every
 * store involved, in one order, so it never waits on another change in a circle.
 */
export async function syncTeamUsage(trx: Db, team: Team): Promise<void> {
  if (!(await setting(trx, 'stores.enabled'))) return;
  // One sync of a team at a time, before anything is read: two at once cannot both post the same
  // difference (review, 21 Dec 2026). Only this takes team locks, always before store locks.
  await sql`select pg_advisory_xact_lock(hashtext(${`usage:${team.sessionId}:${team.dishId}:${team.teamNo}`}))`.execute(
    trx,
  );
  // A practical cooked before the stores were turned on is never counted.
  // A college that turned the stores on before this setting existed has none: the day its main
  // store was made, when they were first turned on (review of 21d).
  const countedFrom =
    (await setting(trx, 'stores.counted_from')) ||
    ((
      await sql<{ on: string }>`
        select (s.created_at at time zone t.timezone)::date::text as on
        from stores s join tenants t on t.id = s.tenant_id
        where s.is_default`.execute(trx)
    ).rows[0]?.on ??
      '');
  const day = await trx
    .selectFrom('activity_sessions')
    .select(sql<string>`scheduled_on::text`.as('on'))
    .where('id', '=', team.sessionId)
    .executeTakeFirst();
  if (!day || (countedFrom !== '' && day.on < countedFrom)) return;
  // What is recorded for this team so far, by store and ingredient (used entries are negative).
  const recorded = await trx
    .selectFrom('stock_entries')
    .select(['store_id', 'ingredient_id', sql<string>`sum(quantity)::text`.as('quantity')])
    .where('kind', '=', 'used')
    .where('session_id', '=', team.sessionId)
    .where('dish_id', '=', team.dishId)
    .where('team_no', '=', team.teamNo)
    .groupBy(['store_id', 'ingredient_id'])
    .execute();
  // A team keeps the store its food came from: a lab later given another store does not move
  // what was already used (review).
  // A practical draws from one store: a new team of it uses the store its other teams drew from.
  const store =
    recorded.find((r) => milli(r.quantity) !== 0n)?.store_id ??
    (
      await trx
        .selectFrom('stock_entries')
        .select('store_id')
        .where('kind', '=', 'used')
        .where('session_id', '=', team.sessionId)
        .orderBy('created_at')
        .orderBy('id')
        .limit(1)
        .executeTakeFirst()
    )?.store_id ??
    (await storeOfSession(trx, team.sessionId));
  const stores = [...new Set([store, ...recorded.map((r) => r.store_id)])].toSorted();
  for (const id of stores)
    await sql`select pg_advisory_xact_lock(hashtext(${`stock:${id}`}))`.execute(trx);
  // Read under the locks: the sheets as they are, and the team's usage now.
  const target = new Map(
    [...(await teamQuantities(trx, team))]
      // Every sheet of the team over the limit for it: nothing is taken (audit A2).
      .filter(([, values]) => values.length > 0)
      .map(([ingredient, values]) => [ingredient, median(values)]),
  );
  const now = await trx
    .selectFrom('stock_entries')
    .select(['store_id', 'ingredient_id', sql<string>`sum(quantity)::text`.as('quantity')])
    .where('kind', '=', 'used')
    .where('session_id', '=', team.sessionId)
    .where('dish_id', '=', team.dishId)
    .where('team_no', '=', team.teamNo)
    .groupBy(['store_id', 'ingredient_id'])
    .execute();
  const wanted = new Map<string, bigint>();
  for (const [ingredient, used] of target) wanted.set(`${store}|${ingredient}`, -used);
  for (const r of now) {
    const key = `${r.store_id}|${r.ingredient_id}`;
    if (!wanted.has(key)) wanted.set(key, 0n);
  }
  const already = new Map(now.map((r) => [`${r.store_id}|${r.ingredient_id}`, milli(r.quantity)]));
  for (const [key, want] of [...wanted].toSorted(([x], [y]) => x.localeCompare(y))) {
    const change = want - (already.get(key) ?? 0n);
    if (change === 0n) continue;
    const [storeId = '', ingredientId = ''] = key.split('|');
    const level = await levelOf(trx, storeId, ingredientId);
    // Going out at the average; coming back (a smaller usage) at the same average.
    const value = valueOut(level, change < 0n ? -change : change);
    await trx
      .insertInto('stock_entries')
      .values({
        store_id: storeId,
        ingredient_id: ingredientId,
        kind: 'used',
        quantity: fromMilli(change),
        value_paise: String(change < 0n ? -value : value),
        session_id: team.sessionId,
        dish_id: team.dishId,
        team_no: team.teamNo,
        created_by: null,
      })
      .execute();
  }
}

/**
 * The same in its own transaction, after the change that called for it is saved: a problem with
 * the stores is logged (the health check counts errors) and never undoes a student's submission.
 */
export async function syncAfter(db: Db, teams: readonly Team[]): Promise<void> {
  for (const team of teams) {
    // A deadlock or a busy pool passes: tried again a little later, three times in all. The sync
    // is the same however often it runs.
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        await db.transaction().execute((trx) => syncTeamUsage(trx, team));
        break;
      } catch (error) {
        if (attempt === 3)
          log.error(
            `Stores: usage of a practical not recorded (session ${team.sessionId}): ${error instanceof Error ? error.message : 'error'}`,
          );
        else await new Promise((done) => setTimeout(done, attempt * 500));
      }
    }
  }
}
