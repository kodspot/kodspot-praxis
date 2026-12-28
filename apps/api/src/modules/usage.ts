// What the stores could not count yet, and the conversions that let them (Phase 21d; Kishan,
// 21 Dec 2026). A line of a submitted sheet is not counted while its ingredient is free text, or
// it is in a unit of another kind (pieces of onion, kept by weight) with no conversion. The list
// shows ingredients and how many sheets, never a student. Setting a conversion counts the
// waiting lines at once.
import { sql, writeAudit, type Db } from '@praxis/db';
import {
  can,
  fromMilli,
  ITEM_STATUS,
  milli,
  scale,
  suggestConversion,
  toBase,
} from '@praxis/shared';
import { z } from 'zod';
import { HttpError, type Router } from '../routes.ts';
import { setting } from '../settings.ts';
import { PER_GUEST_LIMIT, RECIPE_TIMES, syncAfter } from '../stock-usage.ts';
import { todayIn } from './sessions.ts';

const DIMENSIONS = ['mass', 'volume', 'count', 'bunch', 'sprig', 'pinch'] as const;
/** How far back the list and a new conversion look: a term's practicals. */
const LOOK_BACK_DAYS = 120;
/**
 * About how many teams one request counts for a new weight, whole practicals' days at a time: a
 * request stays a few seconds however many sheets wait (audit A74).
 */
const ROUND_TEAMS = 200;
/** Rows of each kind the "Not counted yet" list holds; past it the answer says so (audit A73). */
const LIST_CAP = 200;

const invalid = (path: string, message: string) =>
  new HttpError(400, 'invalid_request', message, [{ path, message }]);

/** Practicals that draw from this store: its labs, and for the main store any other. */
export function drawsFrom(storeId: string, isDefault: boolean) {
  return sql<boolean>`(
    exists (select 1 from labs l join stores st on st.id = l.store_id
            where l.id = s.lab_id and st.id = ${storeId} and st.status = 'active')
    or (${isDefault} and not exists (
      select 1 from labs l join stores st on st.id = l.store_id
      where l.id = s.lab_id and st.status = 'active')))`;
}

/** The first day counted: the later of 120 days ago and the day the stores were turned on. */
async function countFrom(db: Db): Promise<string> {
  const ago = new Date(Date.now() - LOOK_BACK_DAYS * 86_400_000).toISOString().slice(0, 10);
  const from = await setting(db, 'stores.counted_from');
  return from > ago ? from : ago;
}

/**
 * Counts the submitted sheets that wait for an ingredient's weight, one round at a time (audit
 * A74): the newest practicals' days first, whole days, until the round has about `round` teams.
 * Where it stopped stays on the weight (`pending_before`), so the next round, or the next press of
 * "Count them", goes on from there; with nothing left the mark goes.
 */
export async function countWaiting(
  db: Db,
  ingredientId: string,
  fromDimension: string,
  round = ROUND_TEAMS,
): Promise<{ counted: number; left: number }> {
  const conversion = await db
    .selectFrom('ingredient_conversions')
    .select(sql<string | null>`pending_before::text`.as('before'))
    .where('ingredient_id', '=', ingredientId)
    .where('from_dimension', '=', fromDimension)
    .executeTakeFirst();
  const before = conversion?.before;
  if (!before) return { counted: 0, left: 0 };
  const since = await countFrom(db);
  const waiting = (from: string) => sql`
    from record_ingredient_lines l
    join work_records r on r.id = l.record_id
    join activity_sessions s on s.id = r.session_id
    join units u on u.id = l.unit_id
    where l.ingredient_id = ${ingredientId} and u.dimension = ${fromDimension}
      and l.removed_at is null and r.kind = 'food_production' and r.submitted_at is not null
      and s.scheduled_on >= ${from}::date and s.scheduled_on < ${before}::date`;
  const days = (
    await sql<{ on: string; teams: number }>`
      select s.scheduled_on::text as on,
             count(distinct (r.session_id, r.dish_id, r.team_no))::int as teams
      ${waiting(since)}
      group by 1 order by 1 desc`.execute(db)
  ).rows;
  let taken = 0;
  let teams = 0;
  while (taken < days.length && teams < round) teams += days[taken++]?.teams ?? 0;
  const oldest = days[taken - 1]?.on;
  const list =
    oldest === undefined
      ? []
      : (
          await sql<{ session_id: string; dish_id: string; team_no: number }>`
            select distinct r.session_id, r.dish_id, r.team_no ${waiting(oldest)}`.execute(db)
        ).rows;
  const failed = await syncAfter(
    db,
    list.map((t) => ({ sessionId: t.session_id, dishId: t.dish_id, teamNo: t.team_no })),
  );
  const rest = days.slice(taken);
  const left = failed + rest.reduce((n, d) => n + d.teams, 0);
  // Some could not be counted: the weight stays where it was, so the next press takes them again.
  if (failed > 0) return { counted: list.length - failed, left };
  // Unless the weight was set again meanwhile: that one starts over.
  await db
    .updateTable('ingredient_conversions')
    .set({ pending_before: rest.length > 0 ? (oldest ?? null) : null })
    .where('ingredient_id', '=', ingredientId)
    .where('from_dimension', '=', fromDimension)
    .where(sql<boolean>`pending_before = ${before}::date`)
    .execute();
  return { counted: list.length, left };
}

export function registerUsage(router: Router, db: Db): void {
  router.guarded({
    method: 'GET',
    url: '/api/stores/:id/uncounted',
    permission: 'stores.read',
    params: z.object({ id: z.uuid() }),
    response: z.object({
      items: z.array(
        z.object({
          /** null: written by a student, not in the catalogue yet. */
          ingredientId: z.string().nullable(),
          name: z.string(),
          /** The kind it is used in, and the kind it is kept in; null for free text. */
          fromDimension: z.string().nullable(),
          ownDimension: z.string().nullable(),
          /** How many submitted sheets have such a line. */
          sheets: z.number(),
          /** A usual weight, offered, never applied alone. */
          suggestion: z.number().nullable(),
          /** More than a sheet could have used (audit A2): count the shelf instead. */
          tooMuch: z.boolean(),
          /** Its weight is set and the sheets are still being counted, a round at a time (audit
           * A74): `suggestion` is the weight set, and saving it again goes on. */
          counting: z.boolean(),
        }),
      ),
      /** A list was longer than it holds (audit A73): the screen says so. */
      capped: z.boolean(),
    }),
    handler: async ({ user, params }) => {
      if (!(await setting(db, 'stores.enabled'))) return { items: [], capped: false };
      const store = await db
        .selectFrom('stores')
        .select(['id', 'is_default', 'status'])
        .where('id', '=', params.id)
        .executeTakeFirst();
      if (!store || (store.status !== ITEM_STATUS.active && !can(user, 'settings.manage')))
        throw new HttpError(404, 'not_found', 'There is no such store.');
      const since = await countFrom(db);
      const rows = await sql<{
        ingredient_id: string | null;
        name: string;
        from_dimension: string | null;
        own_dimension: string | null;
        sheets: number;
      }>`
        select l.ingredient_id,
               coalesce(i.name, l.ingredient_name) as name,
               case when i.id is null then null else u.dimension end as from_dimension,
               own.dimension as own_dimension,
               count(distinct r.id)::int as sheets
        from record_ingredient_lines l
        join work_records r on r.id = l.record_id
        join activity_sessions s on s.id = r.session_id
        left join ingredients i on i.id = l.ingredient_id
        left join units own on own.id = i.default_unit_id
        left join units u on u.id = l.unit_id
        left join ingredient_conversions c
          on c.ingredient_id = i.id and c.from_dimension = u.dimension
        where r.kind = 'food_production'
          and r.submitted_at is not null
          and s.scheduled_on >= ${since}
          and l.removed_at is null
          and l.quantity is not null
          and (i.id is null or i.kind = 'ingredient')
          and ${drawsFrom(store.id, store.is_default)}
          and (i.id is null or (u.dimension <> own.dimension and c.id is null))
        group by 1, 2, 3, 4
        -- What a weight would count first: typed names, however many, never push it out (audit A73).
        order by (l.ingredient_id is null), 5 desc, 2
        limit ${LIST_CAP + 1}`.execute(db);
      // Sheets that put more of an ingredient than the limit per guest (stock-usage.ts): not taken.
      const over = await sql<{ ingredient_id: string; name: string; sheets: number }>`
        select x.ingredient_id, x.name, count(*)::int as sheets
        from (
          select l.ingredient_id, i.name, r.id
          from record_ingredient_lines l
          join work_records r on r.id = l.record_id
          join activity_sessions s on s.id = r.session_id
          join ingredients i on i.id = l.ingredient_id
          join units own on own.id = i.default_unit_id
          join units u on u.id = l.unit_id
          left join ingredient_conversions c
            on c.ingredient_id = i.id and c.from_dimension = u.dimension
          where r.kind = 'food_production'
            and r.submitted_at is not null
            and s.scheduled_on >= ${since}
            and l.removed_at is null
            and l.quantity is not null
            and i.kind = 'ingredient'
            and (u.dimension = own.dimension or c.id is not null)
            and ${drawsFrom(store.id, store.is_default)}
          group by l.ingredient_id, i.name, r.id, r.pax, r.dish_id, own.dimension
          -- The least of so much a guest and so many times the dish's recipe for these guests
          -- (stock-usage.ts teamQuantities: kept in step).
          having sum(l.quantity * u.to_base_factor
                     * case when u.dimension = own.dimension then 1 else c.factor end)
                 > least(
                     max(r.pax) * case when own.dimension in ('mass', 'volume') then ${Number(PER_GUEST_LIMIT.mass) / 1000}::numeric else ${Number(PER_GUEST_LIMIT.count) / 1000}::numeric end,
                     (select ${Number(RECIPE_TIMES)}::numeric * sum(di.quantity * du.to_base_factor
                               * case when du.dimension = own.dimension then 1 else dc.factor end)
                             * max(r.pax) / max(d.base_pax)
                      from dish_ingredients di
                      join dishes d on d.id = di.dish_id
                      join units du on du.id = di.unit_id
                      left join ingredient_conversions dc
                        on dc.ingredient_id = di.ingredient_id and dc.from_dimension = du.dimension
                      where di.dish_id = r.dish_id and di.ingredient_id = l.ingredient_id
                        and (du.dimension = own.dimension or dc.id is not null)))
        ) x
        group by 1, 2
        order by 3 desc, 2
        limit ${LIST_CAP + 1}`.execute(db);
      // A weight set whose sheets are still being counted, a round at a time (audit A74): the
      // sheets of the practicals before where the last round stopped.
      const counting = await sql<{
        ingredient_id: string;
        name: string;
        from_dimension: string;
        own_dimension: string;
        factor: string;
        sheets: number;
      }>`
        select c.ingredient_id, i.name, c.from_dimension, own.dimension as own_dimension,
               c.factor::text as factor, count(distinct r.id)::int as sheets
        from ingredient_conversions c
        join ingredients i on i.id = c.ingredient_id
        join units own on own.id = i.default_unit_id
        join record_ingredient_lines l on l.ingredient_id = c.ingredient_id
        join units u on u.id = l.unit_id and u.dimension = c.from_dimension
        join work_records r on r.id = l.record_id
        join activity_sessions s on s.id = r.session_id
        where c.pending_before is not null
          and r.kind = 'food_production'
          and r.submitted_at is not null
          and l.removed_at is null
          and s.scheduled_on >= ${since}
          and s.scheduled_on < c.pending_before
          and ${drawsFrom(store.id, store.is_default)}
        group by 1, 2, 3, 4, 5
        order by 6 desc, 2
        limit ${LIST_CAP + 1}`.execute(db);
      const lists = [over.rows, rows.rows, counting.rows];
      const capped = lists.some((list) => list.length > LIST_CAP);
      for (const list of lists) list.splice(LIST_CAP);
      const items = [
        ...over.rows.map((r) => ({
          ingredientId: r.ingredient_id,
          name: r.name,
          fromDimension: null,
          ownDimension: null,
          sheets: r.sheets,
          suggestion: null,
          tooMuch: true,
          counting: false,
        })),
        ...rows.rows.map((r) => ({
          ingredientId: r.ingredient_id,
          name: r.name,
          fromDimension: r.from_dimension,
          ownDimension: r.own_dimension,
          sheets: r.sheets,
          suggestion:
            r.from_dimension && r.own_dimension
              ? suggestConversion(r.name, r.from_dimension, r.own_dimension)
              : null,
          tooMuch: false,
          counting: false,
        })),
        ...counting.rows.map((r) => ({
          ingredientId: r.ingredient_id,
          name: r.name,
          fromDimension: r.from_dimension,
          ownDimension: r.own_dimension,
          sheets: r.sheets,
          suggestion: Number(r.factor),
          tooMuch: false,
          counting: true,
        })),
      ];
      return { items, capped };
    },
  });

  router.guarded({
    method: 'GET',
    url: '/api/ingredients/:id/conversions',
    permission: 'stores.read',
    params: z.object({ id: z.uuid() }),
    response: z.array(z.object({ fromDimension: z.string(), factor: z.number() })),
    handler: async ({ params }) =>
      (
        await db
          .selectFrom('ingredient_conversions')
          .select(['from_dimension', sql<string>`factor::text`.as('factor')])
          .where('ingredient_id', '=', params.id)
          .orderBy('from_dimension')
          .execute()
      ).map((c) => ({ fromDimension: c.from_dimension, factor: Number(c.factor) })),
  });

  // "1 piece of onion is 100 g": for the whole college, by anyone who keeps a store. The lines
  // waiting for it are counted at once, a round at a time when there are many (audit A74): the
  // answer says how many teams were counted and how many still wait for the next press.
  router.guarded({
    method: 'PUT',
    url: '/api/ingredients/:id/conversions',
    permission: 'stores.manage',
    // Each press counts up to a round of teams: enough for a keeper, never a flood (audit A74).
    rateLimit: { max: 60, timeWindow: '1 hour', per: 'session' },
    params: z.object({ id: z.uuid() }),
    body: z.object({
      fromDimension: z.enum(DIMENSIONS),
      factor: z.number().positive().max(100_000).multipleOf(0.000001),
    }),
    response: z.object({ counted: z.number(), left: z.number() }),
    handler: async ({ user, params, body, req }) => {
      const ingredient = await db
        .selectFrom('ingredients as i')
        .innerJoin('units as u', 'u.id', 'i.default_unit_id')
        .select(['i.id', 'i.kind', 'u.dimension'])
        .where('i.id', '=', params.id)
        .executeTakeFirst();
      if (!ingredient || ingredient.kind !== 'ingredient')
        throw new HttpError(404, 'not_found', 'There is no such ingredient.');
      if (ingredient.dimension === body.fromDimension)
        throw invalid('fromDimension', 'It is already kept in that kind of unit.');
      const factor = body.factor.toFixed(6);
      await db.transaction().execute(async (trx) => {
        // Held, as a store's entries hold it: a change of its unit to another kind at the same
        // moment waits for this, or this sees it (audit A62).
        const now = await trx
          .selectFrom('ingredients as i')
          .innerJoin('units as u', 'u.id', 'i.default_unit_id')
          .select('u.dimension')
          .where('i.id', '=', ingredient.id)
          .forKeyShare('i')
          .executeTakeFirst();
        if (now?.dimension !== ingredient.dimension)
          throw invalid(
            'fromDimension',
            'This ingredient has just changed in the catalogue. Check it and try again.',
          );
        const before = await trx
          .selectFrom('ingredient_conversions')
          .select([
            sql<string>`factor::text`.as('factor'),
            sql<string | null>`pending_before::text`.as('pending'),
          ])
          .where('ingredient_id', '=', ingredient.id)
          .where('from_dimension', '=', body.fromDimension)
          .forUpdate()
          .executeTakeFirst();
        // The same weight while sheets still wait goes on where the last round stopped; a new one,
        // or the same once all are counted, counts every waiting sheet again, newest first.
        const pending =
          before?.factor === factor && before.pending !== null ? before.pending : 'infinity';
        await trx
          .insertInto('ingredient_conversions')
          .values({
            ingredient_id: ingredient.id,
            from_dimension: body.fromDimension,
            factor,
            set_by: user.id,
            pending_before: pending,
          })
          .onConflict((oc) =>
            oc.columns(['tenant_id', 'ingredient_id', 'from_dimension']).doUpdateSet({
              factor,
              set_by: user.id,
              pending_before: pending,
            }),
          )
          .execute();
        await writeAudit(trx, {
          actorId: user.id,
          action: 'ingredient.conversion_set',
          entityType: 'ingredient',
          entityId: ingredient.id,
          ...(before
            ? { before: { fromDimension: body.fromDimension, factor: before.factor } }
            : {}),
          after: { fromDimension: body.fromDimension, factor },
          requestId: req.id,
        });
      });
      // Every team whose submitted sheets use it in that kind, since the stores were on: counted
      // again, a round at a time.
      return countWaiting(db, ingredient.id, body.fromDimension);
    },
  });

  // The practicals of the next days that draw from this store, and about how much of each
  // ingredient their menus need (Phase 21e): each dish once, at the practical's pax, from its
  // recipe. An estimate, said as one: who cooks separately, and what students change, is not
  // known before the day. No student is named; a batch only by its name.
  router.guarded({
    method: 'GET',
    url: '/api/stores/:id/upcoming',
    permission: 'stores.read',
    params: z.object({ id: z.uuid() }),
    query: z.object({ days: z.coerce.number().int().min(1).max(14).default(7) }),
    response: z.object({
      practicals: z.array(
        z.object({
          on: z.string(),
          startTime: z.string(),
          lab: z.string().nullable(),
          batch: z.string(),
          dishes: z.array(z.string()),
          /** Dishes on the menu with no recipe to estimate from. */
          notEstimated: z.array(z.string()),
        }),
      ),
      /** Ingredients a recipe uses in a unit of another kind with no conversion: not in the estimate. */
      notEstimated: z.array(z.string()),
      needs: z.array(
        z.object({
          ingredientId: z.string(),
          name: z.string(),
          dimension: z.string(),
          /** About how much the menus need, and what is in this store, in the base unit. */
          need: z.string(),
          inStock: z.string(),
        }),
      ),
    }),
    handler: async ({ user, params, query }) => {
      if (!(await setting(db, 'stores.enabled')))
        return { practicals: [], notEstimated: [], needs: [] };
      const store = await db
        .selectFrom('stores')
        .select(['id', 'is_default', 'status'])
        .where('id', '=', params.id)
        .executeTakeFirst();
      if (!store || (store.status !== ITEM_STATUS.active && !can(user, 'settings.manage')))
        throw new HttpError(404, 'not_found', 'There is no such store.');
      const zone = (await db.selectFrom('tenants').select('timezone').executeTakeFirstOrThrow())
        .timezone;
      const from = todayIn(zone);
      // "The next 7 days" is today and the 6 after it (review).
      const to = todayIn(zone, new Date(Date.now() + (query.days - 1) * 86_400_000));
      const sessions = await sql<{
        id: string;
        on: string;
        start: string;
        lab: string | null;
        batch: string;
        pax: number | null;
      }>`
        select s.id, s.scheduled_on::text as on, to_char(s.starts_at at time zone ${zone}, 'HH24:MI') as start,
               l.name as lab, b.name as batch, s.pax
        from activity_sessions s
        join batches b on b.id = s.batch_id
        left join labs l on l.id = s.lab_id
        where s.status <> 'archived'
          and b.status = 'active'
          and s.kind = 'kitchen_lab'
          and s.scheduled_on between ${from}::date and ${to}::date
          and ${drawsFrom(store.id, store.is_default)}
        order by s.starts_at`.execute(db);
      const ids = sessions.rows.map((s) => s.id);
      if (ids.length === 0) return { practicals: [], notEstimated: [], needs: [] };
      const [menu, lines] = await Promise.all([
        db
          .selectFrom('session_items as i')
          .innerJoin('dishes as d', 'd.id', 'i.dish_id')
          .select(['i.session_id', 'i.dish_id', 'i.pax', 'd.name', 'd.base_pax', 'd.kind'])
          .where('i.session_id', 'in', ids)
          .orderBy('i.position')
          .execute(),
        db
          .selectFrom('dish_ingredients as di')
          .innerJoin('session_items as i', 'i.dish_id', 'di.dish_id')
          .innerJoin('ingredients as g', 'g.id', 'di.ingredient_id')
          .innerJoin('units as own', 'own.id', 'g.default_unit_id')
          .innerJoin('units as u', 'u.id', 'di.unit_id')
          .leftJoin('ingredient_conversions as c', (join) =>
            join
              .onRef('c.ingredient_id', '=', 'g.id')
              .onRef('c.from_dimension', '=', 'u.dimension'),
          )
          .select([
            'i.session_id',
            'di.dish_id',
            'g.id as ingredient',
            'g.name',
            'own.dimension',
            'u.dimension as unit_dimension',
            sql<string>`di.quantity::text`.as('quantity'),
            sql<string>`u.to_base_factor::text`.as('factor'),
            sql<string | null>`c.factor::text`.as('conversion'),
          ])
          .where('i.session_id', 'in', ids)
          .where('g.kind', '=', 'ingredient')
          .execute(),
      ]);
      const paxOf = new Map(sessions.rows.map((s) => [s.id, s.pax]));
      const need = new Map<string, { name: string; dimension: string; quantity: bigint }>();
      const unconverted = new Set<string>();
      for (const l of lines) {
        const item = menu.find((m) => m.session_id === l.session_id && m.dish_id === l.dish_id);
        if (!item || item.kind !== 'dish') continue;
        let base = toBase(milli(l.quantity), l.factor);
        if (l.unit_dimension !== l.dimension) {
          // Said, not left out quietly: the estimate would be too low (review).
          if (l.conversion === null) {
            unconverted.add(l.name);
            continue;
          }
          base = toBase(base, l.conversion);
        }
        const pax = item.pax ?? paxOf.get(l.session_id) ?? item.base_pax;
        const one = need.get(l.ingredient) ?? {
          name: l.name,
          dimension: l.dimension,
          quantity: 0n,
        };
        one.quantity += scale(base, pax, item.base_pax);
        need.set(l.ingredient, one);
      }
      const stock = new Map(
        (
          await db
            .selectFrom('stock_entries')
            .select(['ingredient_id', sql<string>`sum(quantity)::text`.as('quantity')])
            .where('store_id', '=', store.id)
            .where('ingredient_id', 'in', [...need.keys(), '00000000-0000-0000-0000-000000000000'])
            .groupBy('ingredient_id')
            .execute()
        ).map((r) => [r.ingredient_id, milli(r.quantity)]),
      );
      const withRecipe = new Set(lines.map((l) => `${l.session_id}|${l.dish_id}`));
      return {
        practicals: sessions.rows.map((s) => {
          const dishes = menu.filter((m) => m.session_id === s.id && m.kind === 'dish');
          return {
            on: s.on,
            startTime: s.start,
            lab: s.lab,
            batch: s.batch,
            dishes: dishes.map((m) => m.name),
            notEstimated: dishes
              .filter((m) => !withRecipe.has(`${s.id}|${m.dish_id}`))
              .map((m) => m.name),
          };
        }),
        notEstimated: [...unconverted].toSorted(),
        needs: [...need]
          .map(([ingredientId, n]) => ({
            ingredientId,
            name: n.name,
            dimension: n.dimension,
            need: fromMilli(n.quantity),
            inStock: fromMilli(stock.get(ingredientId) ?? 0n),
          }))
          .toSorted((x, y) => x.name.localeCompare(y.name)),
      };
    },
  });
}
