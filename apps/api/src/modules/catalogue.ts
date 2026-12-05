// The catalogue (J2): units, ingredients with aliases, dishes with their default lines. Everyone
// reads it; the principal, or a professor with the grant, edits it (catalogue.edit). Nothing is
// deleted: an item is archived (J2.5). Every change is audited (J2.7).
import { recordStatus, writeAudit, type Db } from '@praxis/db';
import { ITEM_STATUS, normalizeName } from '@praxis/shared';
import { z } from 'zod';
import {
  createIngredient,
  DishInput,
  dishView,
  duplicate,
  IngredientInput,
  lockNames,
  nameClash,
  namesOf,
  saveDish,
} from '../catalogue.ts';
import { HttpError, type Router } from '../routes.ts';

const IdParams = z.object({ id: z.uuid() });
const ListQuery = z.object({
  q: z.string().trim().max(120).optional(),
  archived: z.literal('include').optional(),
});
const Created = z.object({ id: z.string() });
const Ok = z.object({ ok: z.literal(true) });
const StatusBody = z.object({ status: z.enum([ITEM_STATUS.active, ITEM_STATUS.archived]) });

const UnitView = z.object({
  id: z.string(),
  code: z.string(),
  name: z.string(),
  dimension: z.string(),
});
const IngredientView = z.object({
  id: z.string(),
  name: z.string(),
  aliases: z.array(z.string()),
  defaultUnitId: z.string(),
  category: z.string().nullable(),
  status: z.string(),
  /** Active dishes that use it: shown before archiving. */
  usedBy: z.number(),
});
const DishSummary = z.object({
  id: z.string(),
  code: z.string(),
  name: z.string(),
  basePax: z.number(),
  status: z.string(),
  lines: z.number(),
});
const DishView = z.object({
  id: z.string(),
  code: z.string(),
  name: z.string(),
  basePax: z.number(),
  cookingTimeMin: z.number().nullable(),
  temperatureC: z.number().nullable(),
  portionSize: z.number().nullable(),
  portionUnitId: z.string().nullable(),
  status: z.string(),
  lines: z.array(
    z.object({
      ingredientId: z.string(),
      ingredientName: z.string(),
      ingredientArchived: z.boolean(),
      quantity: z.number(),
      unitId: z.string(),
      unitCode: z.string(),
      miseEnPlace: z.string().nullable(),
    }),
  ),
});

const like = (text: string) => `%${text.replaceAll(/[\\%_]/g, (c) => `\\${c}`)}%`;

export function registerCatalogue(router: Router, db: Db): void {
  router.guarded({
    method: 'GET',
    url: '/api/catalogue/units',
    permission: 'catalogue.read',
    response: z.array(UnitView),
    handler: async () =>
      db
        .selectFrom('units')
        .select(['id', 'code', 'name', 'dimension'])
        .orderBy('dimension')
        .orderBy('to_base_factor')
        .orderBy('code')
        .execute(),
  });

  router.guarded({
    method: 'GET',
    url: '/api/catalogue/ingredients',
    permission: 'catalogue.read',
    query: ListQuery,
    response: z.array(IngredientView),
    handler: async ({ query }) => {
      let rows = db.selectFrom('ingredients').select((eb) => [
        'ingredients.id',
        'ingredients.name',
        'ingredients.aliases',
        'ingredients.default_unit_id',
        'ingredients.category',
        'ingredients.status',
        eb
          .selectFrom('dish_ingredients')
          .innerJoin('dishes', 'dishes.id', 'dish_ingredients.dish_id')
          .select((e) => e.fn.count<string>('dishes.id').distinct().as('n'))
          .whereRef('dish_ingredients.ingredient_id', '=', 'ingredients.id')
          .where('dishes.status', '=', ITEM_STATUS.active)
          .as('used_by'),
      ]);
      if (!query.archived) rows = rows.where('ingredients.status', '=', ITEM_STATUS.active);
      // Finds an ingredient by its name or any alias: "jeera" finds cumin seeds.
      const needle = query.q ? normalizeName(query.q) : '';
      if (needle) {
        rows = rows.where((eb) =>
          eb.or([
            eb('ingredients.normalized_name', 'like', like(needle)),
            eb(
              eb.fn<string>('array_to_string', ['ingredients.aliases', eb.val('\n')]),
              'like',
              like(needle),
            ),
          ]),
        );
      }
      // Every one: the phone keeps the whole active list for offline work (a cut at 2,000 lost
      // the rest without a word). shortcut: one answer for the whole catalogue, fine to some
      // thousands; page it if a college's catalogue outgrows that.
      const found = await rows.orderBy('ingredients.normalized_name').execute();
      return found.map((r) => ({
        id: r.id,
        name: r.name,
        aliases: r.aliases,
        defaultUnitId: r.default_unit_id,
        category: r.category,
        status: r.status,
        usedBy: Number(r.used_by ?? 0),
      }));
    },
  });

  router.guarded({
    method: 'POST',
    url: '/api/catalogue/ingredients',
    permission: 'catalogue.edit',
    body: IngredientInput,
    response: Created,
    handler: async ({ user, body, req }) =>
      db
        .transaction()
        .execute((trx) => createIngredient(trx, { actorId: user.id, requestId: req.id }, body)),
  });

  router.guarded({
    method: 'PATCH',
    url: '/api/catalogue/ingredients/:id',
    permission: 'catalogue.edit',
    params: IdParams,
    body: IngredientInput.partial(),
    response: Ok,
    handler: async ({ user, params, body, req }) => {
      await db.transaction().execute(async (trx) => {
        await lockNames(trx);
        const current = await trx
          .selectFrom('ingredients')
          .select(['name', 'aliases', 'default_unit_id', 'category'])
          .where('id', '=', params.id)
          .forUpdate()
          .executeTakeFirst();
        if (!current) throw new HttpError(404, 'not_found', 'There is no such ingredient.');
        const name = body.name ?? current.name;
        const names = namesOf(name, body.aliases ?? current.aliases);
        const clash = await nameClash(trx, names, params.id);
        if (clash) throw duplicate(clash);
        if (body.defaultUnitId) {
          const unit = await trx
            .selectFrom('units')
            .select('id')
            .where('id', '=', body.defaultUnitId)
            .executeTakeFirst();
          if (!unit)
            throw new HttpError(409, 'conflict', 'There is no such unit.', [
              { path: 'defaultUnitId', message: 'There is no such unit.' },
            ]);
        }
        await trx
          .updateTable('ingredients')
          .set({
            name,
            normalized_name: names[0] ?? '',
            aliases: names.slice(1),
            default_unit_id: body.defaultUnitId ?? current.default_unit_id,
            category: body.category === undefined ? current.category : body.category,
          })
          .where('id', '=', params.id)
          .execute();
        await writeAudit(trx, {
          actorId: user.id,
          action: 'ingredient.updated',
          entityType: 'ingredient',
          entityId: params.id,
          before: { name: current.name, aliases: current.aliases },
          after: { name, aliases: names.slice(1) },
          requestId: req.id,
        });
      });
      return { ok: true as const };
    },
  });

  router.guarded({
    method: 'GET',
    url: '/api/catalogue/dishes',
    permission: 'catalogue.read',
    query: ListQuery,
    response: z.array(DishSummary),
    handler: async ({ query }) => {
      let rows = db.selectFrom('dishes').select((eb) => [
        'dishes.id',
        'dishes.code',
        'dishes.name',
        'dishes.base_pax',
        'dishes.status',
        eb
          .selectFrom('dish_ingredients')
          .select((e) => e.fn.countAll<string>().as('n'))
          .whereRef('dish_ingredients.dish_id', '=', 'dishes.id')
          .as('lines'),
      ]);
      if (!query.archived) rows = rows.where('dishes.status', '=', ITEM_STATUS.active);
      if (query.q) {
        const pattern = like(query.q);
        rows = rows.where((eb) =>
          eb.or([eb('dishes.name', 'ilike', pattern), eb('dishes.code', 'ilike', pattern)]),
        );
      }
      // Every one, as for ingredients.
      const found = await rows.orderBy('dishes.name').execute();
      return found.map((r) => ({
        id: r.id,
        code: r.code,
        name: r.name,
        basePax: r.base_pax,
        status: r.status,
        lines: Number(r.lines ?? 0),
      }));
    },
  });

  router.guarded({
    method: 'GET',
    url: '/api/catalogue/dishes/:id',
    permission: 'catalogue.read',
    params: IdParams,
    response: DishView,
    handler: async ({ params }) => {
      const dish = await dishView(db, params.id);
      if (!dish) throw new HttpError(404, 'not_found', 'There is no such dish.');
      return dish;
    },
  });

  router.guarded({
    method: 'POST',
    url: '/api/catalogue/dishes',
    permission: 'catalogue.edit',
    body: DishInput,
    response: Created,
    handler: async ({ user, body, req }) =>
      db
        .transaction()
        .execute((trx) => saveDish(trx, { actorId: user.id, requestId: req.id }, body)),
  });

  router.guarded({
    method: 'PATCH',
    url: '/api/catalogue/dishes/:id',
    permission: 'catalogue.edit',
    params: IdParams,
    body: DishInput,
    response: Ok,
    handler: async ({ user, params, body, req }) => {
      await db
        .transaction()
        .execute((trx) => saveDish(trx, { actorId: user.id, requestId: req.id }, body, params.id));
      return { ok: true as const };
    },
  });

  // Archive and restore, the same way for both kinds. An archived item stays wherever it is
  // already used; it only stops being offered for new use.
  for (const kind of ['ingredients', 'dishes'] as const) {
    const entityType = kind === 'ingredients' ? 'ingredient' : 'dish';
    router.guarded({
      method: 'POST',
      url: `/api/catalogue/${kind}/:id/status`,
      permission: 'catalogue.edit',
      params: IdParams,
      body: StatusBody,
      response: Ok,
      handler: async ({ user, params, body, req }) => {
        await db.transaction().execute(async (trx) => {
          const current = await trx
            .selectFrom(kind)
            .select('status')
            .where('id', '=', params.id)
            .forUpdate()
            .executeTakeFirst();
          if (!current) throw new HttpError(404, 'not_found', `There is no such ${entityType}.`);
          if (current.status === body.status) return;
          await trx
            .updateTable(kind)
            .set({ status: body.status })
            .where('id', '=', params.id)
            .execute();
          await recordStatus(trx, {
            entityType,
            entityId: params.id,
            from: current.status,
            to: body.status,
            actorId: user.id,
          });
          await writeAudit(trx, {
            actorId: user.id,
            action: `${entityType}.${body.status === ITEM_STATUS.archived ? 'archived' : 'restored'}`,
            entityType,
            entityId: params.id,
            requestId: req.id,
          });
        });
        return { ok: true as const };
      },
    });
  }
}
