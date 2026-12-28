// What a practical used, in the stores (Phase 21d; Kishan, 21 Dec 2026). A team of a dish of a
// practical is worked out again whenever one of its sheets is submitted or returned, a student
// moves team, or the practical is cancelled or moved to another lab: for each ingredient, the
// middle value of the submitted sheets that list it, in the ingredient's base unit; the difference
// from what is already recorded for the team is one new `used` entry. So the register only grows,
// a resubmitted sheet replaces its earlier usage, and a team cooking together counts once. Lines
// that cannot be counted (free text, or a unit of another kind with no conversion yet) are left out
// until they can be; the Stores screen lists them. What changes after the fact follows ADR-0033.
import { log, sql, type Db } from '@praxis/db';
import {
  fromMilli,
  median,
  milli,
  SESSION_STATUS,
  toBase,
  valueOut,
  type StockLevel,
} from '@praxis/shared';
import { setting } from './settings.ts';
import { defaultStore } from './modules/stores.ts';

export interface Team {
  sessionId: string;
  dishId: string;
  teamNo: number;
}

/** The store a practical draws from: its lab's store, else the college's main store. */
export async function storeOfSession(trx: Db, sessionId: string): Promise<string> {
  const row = await sql<{ id: string | null }>`
    select coalesce(
      (select st.id from activity_sessions s
         join labs l on l.id = s.lab_id
         join stores st on st.id = l.store_id and st.status = 'active'
       where s.id = ${sessionId}),
      (select id from stores where is_default)) as id`.execute(trx);
  return row.rows[0]?.id ?? (await defaultStore(trx));
}

/**
 * The store a new team of a practical draws from: the one its other teams drew from, so a practical
 * draws from one store, and its lab's store now when it drew from that one too (a practical being
 * moved to another lab); never a store archived meanwhile (audit A75). With none, its lab's store.
 */
async function practicalStore(trx: Db, sessionId: string): Promise<string> {
  const now = await storeOfSession(trx, sessionId);
  const drawn = (
    await sql<{ store_id: string }>`
      select e.store_id from stock_entries e join stores st on st.id = e.store_id
      where e.kind = 'used' and e.session_id = ${sessionId} and st.status = 'active'
      group by e.store_id having sum(e.quantity) <> 0
      order by min(e.created_at), e.store_id`.execute(trx)
  ).rows.map((r) => r.store_id);
  return drawn.length === 0 || drawn.includes(now) ? now : (drawn[0] ?? now);
}

/**
 * The first day whose practicals the stores count: the day they were first turned on, whether they
 * are switched on now or not (audit A16); '' when they never were. A college that turned them on
 * before this setting existed has none: the day its main store was made, while they are on.
 */
export async function countingFrom(trx: Db): Promise<string> {
  const from = await setting(trx, 'stores.counted_from');
  if (from) return from;
  if (!(await setting(trx, 'stores.enabled'))) return '';
  return (
    (
      await sql<{ on: string }>`
        select (s.created_at at time zone t.timezone)::date::text as on
        from stores s join tenants t on t.id = s.tenant_id
        where s.is_default`.execute(trx)
    ).rows[0]?.on ?? ''
  );
}

/**
 * The earliest count of the shelf of an ingredient in a store made since a practical started, and
 * not undone: it already took in what the practical used (audit A7). Counts made by a person only.
 */
async function countSince(
  trx: Db,
  storeId: string,
  ingredientId: string,
  startsAt: Date,
): Promise<string | null> {
  const row = await sql<{ on: string }>`
    select to_char(c.created_at at time zone t.timezone, 'FMDD Mon YYYY') as on
    from stock_entries c join tenants t on t.id = c.tenant_id
    where c.store_id = ${storeId} and c.ingredient_id = ${ingredientId}
      and c.kind = 'count' and c.created_by is not null and c.created_at >= ${startsAt}
      and not exists (select 1 from stock_entries u where u.corrects_id = c.id)
    order by c.created_at, c.id
    limit 1`.execute(trx);
  return row.rows[0]?.on ?? null;
}

/**
 * The most of one ingredient a sheet is taken at, per guest it cooks for, in thousandths of the
 * base unit: ten kilograms or litres, or a hundred pieces (audit A2); and for an ingredient on the
 * dish's recipe, also no more than RECIPE_TIMES the recipe for the sheet's guests. More is a slip
 * (kg for g is a thousand times) or worse: such a line is not taken from the store and waits in
 * "Not counted yet" until the sheet is returned and corrected. Kept in step with the uncounted
 * list in modules/usage.ts.
 */
/**
 * Fifty leaves room for what a recipe leaves out, such as oil for deep frying when the recipe lists
 * the oil absorbed, or salt for pasta water (review).
 */
export const RECIPE_TIMES = 50n;

export const PER_GUEST_LIMIT: Record<string, bigint> = {
  mass: 10_000_000n,
  volume: 10_000_000n,
  count: 100_000n,
  bunch: 100_000n,
  sprig: 100_000n,
  pinch: 100_000n,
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
  // What the dish's own recipe uses of each ingredient, in its base unit, and for how many.
  const recipe = await trx
    .selectFrom('dish_ingredients as di')
    .innerJoin('dishes as d', 'd.id', 'di.dish_id')
    .innerJoin('ingredients as i', 'i.id', 'di.ingredient_id')
    .innerJoin('units as own', 'own.id', 'i.default_unit_id')
    .innerJoin('units as u', 'u.id', 'di.unit_id')
    .leftJoin('ingredient_conversions as c', (join) =>
      join.onRef('c.ingredient_id', '=', 'i.id').onRef('c.from_dimension', '=', 'u.dimension'),
    )
    .select([
      'i.id as ingredient',
      'd.base_pax',
      sql<string>`di.quantity::text`.as('quantity'),
      sql<string>`u.to_base_factor::text`.as('unit_factor'),
      'u.dimension as unit_dimension',
      'own.dimension as own_dimension',
      sql<string | null>`c.factor::text`.as('conversion'),
    ])
    .where('di.dish_id', '=', team.dishId)
    .execute();
  const recipeOf = new Map<string, { base: bigint; pax: number }>();
  for (const r of recipe) {
    const inUnit = toBase(milli(r.quantity), r.unit_factor);
    const base =
      r.unit_dimension === r.own_dimension
        ? inUnit
        : r.conversion === null
          ? null
          : toBase(inUnit, r.conversion);
    if (base === null || base <= 0n) continue;
    const one = recipeOf.get(r.ingredient) ?? { base: 0n, pax: r.base_pax };
    one.base += base;
    recipeOf.set(r.ingredient, one);
  }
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
    // The least of: so much a guest, and so many times the recipe for this sheet's guests.
    const ceiling = (PER_GUEST_LIMIT[l.own_dimension] ?? 0n) * BigInt(l.pax);
    const own = recipeOf.get(l.ingredient);
    const fromRecipe = own ? (own.base * RECIPE_TIMES * BigInt(l.pax)) / BigInt(own.pax) : null;
    limits.set(
      `${l.record}|${l.ingredient}`,
      fromRecipe !== null && fromRecipe < ceiling ? fromRecipe : ceiling,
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

/** The stock of one ingredient in one store, read under the store's lock. */
export async function levelOf(trx: Db, storeId: string, ingredientId: string): Promise<StockLevel> {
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
    // The newest delivery not undone, by its bill's date (a bill entered late is not the newest,
    // audit A19): its cost is the average when the store is empty.
    trx
      .selectFrom('stock_entries as e')
      .innerJoin('stock_bills as b', 'b.id', 'e.bill_id')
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
      .orderBy('b.received_on', 'desc')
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
 * store involved, in one order, so it never waits on another change in a circle. With `move`, the
 * team's usage goes to the store of the practical's lab now: the practical was moved to another
 * lab (audit A18).
 */
export async function syncTeamUsage(trx: Db, team: Team, move = false): Promise<void> {
  // A practical cooked before the stores were first turned on is never counted.
  const countedFrom = await countingFrom(trx);
  if (countedFrom === '') return;
  // One sync of a team at a time, before anything is read: two at once cannot both post the same
  // difference (review, 21 Dec 2026). Only this takes team locks, always before store locks.
  await sql`select pg_advisory_xact_lock(hashtext(${`usage:${team.sessionId}:${team.dishId}:${team.teamNo}`}))`.execute(
    trx,
  );
  // A team that lost a counted sheet when its student was erased keeps what was recorded: its
  // usage can no longer be worked out from its sheets (audit A17).
  const kept = await trx
    .selectFrom('kept_team_usage')
    .select('team_no')
    .where('session_id', '=', team.sessionId)
    .where('dish_id', '=', team.dishId)
    .where('team_no', '=', team.teamNo)
    .executeTakeFirst();
  if (kept) return;
  const session = await trx
    .selectFrom('activity_sessions')
    .select([
      sql<string>`scheduled_on::text`.as('on'),
      'starts_at',
      'status',
      // Cancelled before it started: nothing was cooked (review of A15).
      sql<boolean>`exists (select 1 from status_events e
        where e.entity_type = 'activity_session' and e.entity_id = activity_sessions.id
          and e.to_status = ${SESSION_STATUS.archived} and e.at < activity_sessions.starts_at)`.as(
        'cancelledEarly',
      ),
    ])
    .where('id', '=', team.sessionId)
    .executeTakeFirst();
  if (!session || session.on < countedFrom) return;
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
  // what was already used (review), nor does archiving the store. A new team uses the store its
  // practical draws from. A sheet returned and submitted again goes back to the store it drew
  // from, though the return left its usage there at nothing, unless the practical itself was moved
  // to another lab since (ADR-0033, rules 5 and 6).
  const lastUsed = async () =>
    recorded.length === 0
      ? undefined
      : (
          await trx
            .selectFrom('stock_entries as e')
            .select('e.store_id')
            .where('e.kind', '=', 'used')
            .where('e.session_id', '=', team.sessionId)
            .where('e.dish_id', '=', team.dishId)
            .where('e.team_no', '=', team.teamNo)
            .where(
              sql<boolean>`not exists (select 1 from audit_log l
                where l.entity_id = ${team.sessionId} and l.action = 'session.updated'
                  and l.at >= e.created_at
                  and l.before->>'labId' is distinct from l.after->>'labId')`,
            )
            .orderBy('e.created_at', 'desc')
            .orderBy('e.id', 'desc')
            .limit(1)
            .executeTakeFirst()
        )?.store_id;
  const store = move
    ? await storeOfSession(trx, team.sessionId)
    : (recorded.find((r) => milli(r.quantity) !== 0n)?.store_id ??
      (await lastUsed()) ??
      (await practicalStore(trx, team.sessionId)));
  const stores = [...new Set([store, ...recorded.map((r) => r.store_id)])].toSorted();
  for (const id of stores)
    await sql`select pg_advisory_xact_lock(hashtext(${`stock:${id}`}))`.execute(trx);
  // Each ingredient's unit kind is held before it is read: a change of it to another kind at the
  // same moment waits for this, or this sees it (audit A76; as the register's own entries do).
  const involved = await trx
    .selectFrom('record_ingredient_lines as l')
    .innerJoin('work_records as r', 'r.id', 'l.record_id')
    .select('l.ingredient_id')
    .distinct()
    .where('r.session_id', '=', team.sessionId)
    .where('r.dish_id', '=', team.dishId)
    .where('r.team_no', '=', team.teamNo)
    .where('r.submitted_at', 'is not', null)
    .execute();
  const ingredients = [
    ...new Set([
      ...involved.flatMap((l) => (l.ingredient_id ? [l.ingredient_id] : [])),
      ...recorded.map((r) => r.ingredient_id),
    ]),
  ].toSorted();
  if (ingredients.length > 0)
    await trx
      .selectFrom('ingredients')
      .select('id')
      .where('id', 'in', ingredients)
      .orderBy('id')
      .forKeyShare()
      .execute();
  // Read under the locks: the sheets as they are, and the team's usage now. A practical cancelled
  // before its start used nothing: what its sheets took goes back (audit A15). One cancelled once
  // it had started was cooked: its usage stays.
  const target = new Map(
    session.status === SESSION_STATUS.archived && session.cancelledEarly
      ? []
      : [...(await teamQuantities(trx, team))]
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
    const out = valueOut(level, change < 0n ? -change : change);
    const value = change < 0n ? -out : out;
    const practical = { session_id: team.sessionId, dish_id: team.dishId, team_no: team.teamNo };
    await trx
      .insertInto('stock_entries')
      .values({
        store_id: storeId,
        ingredient_id: ingredientId,
        kind: 'used',
        quantity: fromMilli(change),
        value_paise: String(value),
        ...practical,
        created_by: null,
      })
      .execute();
    // A count of the shelf made since the practical started already took this in: the count's
    // share of it puts the stock back as counted, at the same value, so nothing is taken twice
    // (audit A7). What the practical used stays recorded.
    const counted = await countSince(trx, storeId, ingredientId, session.starts_at);
    if (counted)
      await trx
        .insertInto('stock_entries')
        .values({
          store_id: storeId,
          ingredient_id: ingredientId,
          kind: 'count',
          quantity: fromMilli(-change),
          value_paise: String(-value),
          reason: `Already in the shelf count of ${counted}`,
          ...practical,
          created_by: null,
        })
        .execute();
  }
}

/**
 * The same in its own transaction, after the change that called for it is saved: a problem with
 * the stores is logged (the health check counts errors) and never undoes a student's submission.
 * Answers how many teams could not be counted.
 */
export async function syncAfter(db: Db, teams: readonly Team[], move = false): Promise<number> {
  let failed = 0;
  for (const team of teams) {
    // A deadlock or a busy pool passes: tried again a little later, three times in all. The sync
    // is the same however often it runs.
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        await db.transaction().execute((trx) => syncTeamUsage(trx, team, move));
        break;
      } catch (error) {
        if (attempt === 3) {
          failed += 1;
          log.error(
            `Stores: usage of a practical not recorded (session ${team.sessionId}): ${error instanceof Error ? error.message : 'error'}`,
          );
        } else await new Promise((done) => setTimeout(done, attempt * 500));
      }
    }
  }
  return failed;
}

/**
 * Every team of a practical, those that drew from the stores first: a practical moved to another
 * lab is seen to draw from the new store as soon as one team is moved. Teams of any sheet, and
 * teams that only drew (their sheets returned or gone).
 */
export async function teamsOf(db: Db, sessionId: string): Promise<Team[]> {
  const rows = await sql<{ dish_id: string; team_no: number }>`
    select dish_id, team_no from (
      select dish_id, team_no, false as drew from work_records where session_id = ${sessionId}
      union all
      select dish_id, team_no, true from stock_entries where kind = 'used' and session_id = ${sessionId}
    ) t
    group by dish_id, team_no
    order by bool_or(drew) desc, dish_id, team_no`.execute(db);
  return rows.rows.map((r) => ({ sessionId, dishId: r.dish_id, teamNo: r.team_no }));
}

/** One ingredient of one store whose stock a recount changes. */
export interface Recounted {
  store: string;
  ingredient: string;
  dimension: string;
  /** The change of what the practicals used, in thousandths of the base unit: positive is less. */
  change: bigint;
  /** The change of the stock: the usage change, less what a count of the shelf already took in. */
  stock: bigint;
  /** A count of the shelf made since a practical it changes already took (some of) it in: the
   * stock stays as counted for that part (audit A7). */
  countedSince: boolean;
}

/**
 * Every team of a submitted food sheet, and every team that drew from the stores, counted again
 * under today's rules: what one wrote is recorded, what it should not have taken is given back
 * (admin stores:recount, after the audit of 25 Dec 2026). Only the differences are written, so a
 * second run writes nothing. Each team is one short transaction, as a submission is, so no store is
 * held for long; without `apply` each is rolled back and the run only says what would change. A
 * change a count of the shelf already took in leaves the stock as counted (ADR-0033). `done` is
 * told how many teams were finished, also when the run stops part way.
 */
export async function recountStores(
  db: Db,
  apply = false,
  done: (teams: number, of: number) => void = () => {},
): Promise<{ enabled: boolean; teams: number; changes: Recounted[] }> {
  if ((await countingFrom(db)) === '') return { enabled: false, teams: 0, changes: [] };
  const teams = (
    await sql<{ sessionId: string; dishId: string; teamNo: number }>`
      select session_id as "sessionId", dish_id as "dishId", team_no as "teamNo"
      from work_records where kind = 'food_production' and submitted_at is not null
      union
      select session_id, dish_id, team_no from stock_entries where kind = 'used'`.execute(db)
  ).rows;
  const totals = new Map<
    string,
    { store: string; ingredient: string; change: bigint; stock: bigint; counted: boolean }
  >();
  const rollback = new Error('dry run');
  let finished = 0;
  for (const team of teams) {
    try {
      await db.transaction().execute(async (trx) => {
        await syncTeamUsage(trx, team);
        // What this transaction wrote for this team: its rows carry the transaction's now().
        const wrote = await sql<{
          store_id: string;
          ingredient_id: string;
          kind: string;
          quantity: string;
        }>`
          select e.store_id, e.ingredient_id, e.kind, e.quantity::text as quantity
          from stock_entries e
          where e.created_at = now()
            and e.session_id = ${team.sessionId} and e.dish_id = ${team.dishId} and e.team_no = ${team.teamNo}`.execute(
          trx,
        );
        for (const w of wrote.rows) {
          const key = `${w.store_id}|${w.ingredient_id}`;
          const one = totals.get(key) ?? {
            store: w.store_id,
            ingredient: w.ingredient_id,
            change: 0n,
            stock: 0n,
            counted: false,
          };
          if (w.kind === 'used') one.change += milli(w.quantity);
          else one.counted = true;
          one.stock += milli(w.quantity);
          totals.set(key, one);
        }
        if (!apply) throw rollback;
      });
    } catch (error) {
      if (error !== rollback) throw error;
    }
    finished += 1;
    done(finished, teams.length);
  }
  const moved = [...totals.values()].filter((x) => x.change !== 0n || x.stock !== 0n);
  const changes: Recounted[] = [];
  for (const m of moved) {
    const row = await sql<{ store: string; ingredient: string; dimension: string }>`
      select st.name as store, i.name as ingredient, u.dimension
      from stores st, ingredients i join units u on u.id = i.default_unit_id
      where st.id = ${m.store} and i.id = ${m.ingredient}`.execute(db);
    const r = row.rows[0];
    if (r)
      changes.push({
        store: r.store,
        ingredient: r.ingredient,
        dimension: r.dimension,
        change: m.change,
        stock: m.stock,
        countedSince: m.counted,
      });
  }
  changes.sort(
    (x, y) => x.store.localeCompare(y.store) || x.ingredient.localeCompare(y.ingredient),
  );
  return { enabled: true, teams: finished, changes };
}
