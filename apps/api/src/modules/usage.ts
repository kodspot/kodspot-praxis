// What the stores could not count yet, and the conversions that let them (Phase 21d; Kishan,
// 21 Dec 2026). A line of a submitted sheet is not counted while its ingredient is free text, or
// it is in a unit of another kind (pieces of onion, kept by weight) with no conversion. The list
// shows ingredients and how many sheets, never a student. Setting a conversion counts the
// waiting lines at once.
import { sql, writeAudit, type Db } from '@praxis/db';
import { can, ITEM_STATUS, suggestConversion } from '@praxis/shared';
import { z } from 'zod';
import { HttpError, type Router } from '../routes.ts';
import { setting } from '../settings.ts';
import { syncAfter, type Team } from '../stock-usage.ts';

const DIMENSIONS = ['mass', 'volume', 'count'] as const;
/** How far back the list and a new conversion look: a term's practicals. */
const LOOK_BACK_DAYS = 120;

const invalid = (path: string, message: string) =>
  new HttpError(400, 'invalid_request', message, [{ path, message }]);

/** Practicals that draw from this store: its labs, and for the main store any other. */
function drawsFrom(storeId: string, isDefault: boolean) {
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

export function registerUsage(router: Router, db: Db): void {
  router.guarded({
    method: 'GET',
    url: '/api/stores/:id/uncounted',
    permission: 'stores.read',
    params: z.object({ id: z.uuid() }),
    response: z.array(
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
      }),
    ),
    handler: async ({ user, params }) => {
      if (!(await setting(db, 'stores.enabled'))) return [];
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
        order by 5 desc, 2
        limit 200`.execute(db);
      return rows.rows.map((r) => ({
        ingredientId: r.ingredient_id,
        name: r.name,
        fromDimension: r.from_dimension,
        ownDimension: r.own_dimension,
        sheets: r.sheets,
        suggestion:
          r.from_dimension && r.own_dimension
            ? suggestConversion(r.name, r.from_dimension, r.own_dimension)
            : null,
      }));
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
  // waiting for it are counted at once.
  router.guarded({
    method: 'PUT',
    url: '/api/ingredients/:id/conversions',
    permission: 'stores.manage',
    params: z.object({ id: z.uuid() }),
    body: z.object({
      fromDimension: z.enum(DIMENSIONS),
      factor: z.number().positive().max(100_000).multipleOf(0.000001),
    }),
    response: z.object({ counted: z.number() }),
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
        const before = await trx
          .selectFrom('ingredient_conversions')
          .select(sql<string>`factor::text`.as('factor'))
          .where('ingredient_id', '=', ingredient.id)
          .where('from_dimension', '=', body.fromDimension)
          .executeTakeFirst();
        await trx
          .insertInto('ingredient_conversions')
          .values({
            ingredient_id: ingredient.id,
            from_dimension: body.fromDimension,
            factor,
            set_by: user.id,
          })
          .onConflict((oc) =>
            oc.columns(['tenant_id', 'ingredient_id', 'from_dimension']).doUpdateSet({
              factor,
              set_by: user.id,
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
      // Every team whose submitted sheets use it in that kind, since the stores were on: counted again.
      const since = await countFrom(db);
      const teams = await db
        .selectFrom('record_ingredient_lines as l')
        .innerJoin('work_records as r', 'r.id', 'l.record_id')
        .innerJoin('activity_sessions as s', 's.id', 'r.session_id')
        .innerJoin('units as u', 'u.id', 'l.unit_id')
        .select(['r.session_id', 'r.dish_id', 'r.team_no'])
        .distinct()
        .where('l.ingredient_id', '=', ingredient.id)
        .where('u.dimension', '=', body.fromDimension)
        .where('l.removed_at', 'is', null)
        .where('r.kind', '=', 'food_production')
        .where('r.submitted_at', 'is not', null)
        .where('s.scheduled_on', '>=', since)
        .execute();
      const list: Team[] = teams.map((t) => ({
        sessionId: t.session_id,
        dishId: t.dish_id,
        teamNo: t.team_no,
      }));
      await syncAfter(db, list);
      return { counted: list.length };
    },
  });
}
