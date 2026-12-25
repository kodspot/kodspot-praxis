// The catalogue (J2): units, ingredients with aliases, dishes with their default lines. Everyone
// reads it; the principal, or a professor with the grant, edits it (catalogue.edit). Nothing is
// deleted: an item is archived (J2.5). Every change is audited (J2.7).
import { recordStatus, sql, writeAudit, type Db, type JsonObject } from '@praxis/db';
import { ITEM_STATUS, MAX_PRICE_PAISE, normalizeName, roundPack } from '@praxis/shared';
import { z } from 'zod';
import {
  createIngredient,
  DishInput,
  dishView,
  IngredientInput,
  lockNames,
  saveDish,
  updateIngredient,
} from '../catalogue.ts';
import { importCatalogue } from '../catalogue-import.ts';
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
  /** To the dimension's base unit (g, ml or piece): costing converts with it. */
  toBaseFactor: z.number(),
});
/** The college's rate for an ingredient: a price for a pack, as "₹95 for 200 g" (Phase 15b). */
const RateView = z.object({
  pricePaise: z.number(),
  quantity: z.number(),
  unitId: z.string(),
  setAt: z.string(),
});
const RateInput = z.object({
  pricePaise: z.number().int().min(0).max(MAX_PRICE_PAISE),
  quantity: z.number().min(0.001).max(999_999).transform(roundPack),
  unitId: z.uuid(),
});
const IngredientView = z.object({
  id: z.string(),
  name: z.string(),
  aliases: z.array(z.string()),
  defaultUnitId: z.string(),
  category: z.string().nullable(),
  /** ingredient, or material for activities (ADR-0028). */
  kind: z.string(),
  status: z.string(),
  /** Active dishes that use it: shown before archiving. */
  usedBy: z.number(),
  /** The college's current rate, the newest set; none yet is null. */
  rate: RateView.nullable(),
});
/** How far a dish's recipe is from ready (Phase 15c). */
const RECIPE = ['complete', 'no_lines', 'no_method'] as const;
const DishSummary = z.object({
  id: z.string(),
  code: z.string(),
  name: z.string(),
  basePax: z.number(),
  /** dish, or activity (ADR-0028). */
  kind: z.string(),
  status: z.string(),
  lines: z.number(),
  courseId: z.string().nullable(),
  /** complete, or what is missing first: its ingredients, or its method. An activity needs only
   * its procedure: its materials are optional. */
  recipe: z.enum(RECIPE),
  /** Its ingredients that have no college rate yet. */
  unrated: z.number(),
});
/** A college's course, in serving order; a child names its parent (Phase 15c). */
const CourseView = z.object({
  id: z.string(),
  key: z.string().nullable(),
  name: z.string(),
  parentId: z.string().nullable(),
  position: z.number(),
  /** A course the college does not offer is shown; the planner refuses its dishes (Phase 15d). */
  isOffered: z.boolean(),
});
const DishView = z.object({
  id: z.string(),
  code: z.string(),
  name: z.string(),
  basePax: z.number(),
  kind: z.string(),
  cookingTimeMin: z.number().nullable(),
  temperatureC: z.number().nullable(),
  portionSize: z.number().nullable(),
  portionUnitId: z.string().nullable(),
  status: z.string(),
  courseId: z.string().nullable(),
  method: z.string(),
  prepTimeMin: z.number().nullable(),
  /** The version a save is made from: one changed since is refused (audit A23). */
  updatedAt: z.string(),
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

// The catalogue in Excel: the screen reads the workbook and sends each sheet as CSV text.
const ImportBody = z
  .object({
    ingredients: z.string().max(400_000).optional(),
    dishes: z.string().max(500_000).optional(),
    /** Bring items already there in line with the file, instead of leaving them. */
    update: z.boolean(),
  })
  .refine((b) => b.ingredients || b.dishes, 'Choose a file with an Ingredients or Dishes sheet.');
const Counts = z.object({ created: z.number(), updated: z.number(), existing: z.number() });
const ImportResult = z.object({
  dryRun: z.boolean(),
  ingredients: Counts,
  dishes: Counts,
  problems: z.array(
    z.object({ file: z.enum(['ingredients', 'dishes']), line: z.number(), message: z.string() }),
  ),
});
/** The active catalogue, by name and unit code, in the columns the import reads. */
const CatalogueExport = z.object({
  ingredients: z.array(
    z.object({
      name: z.string(),
      aliases: z.array(z.string()),
      unit: z.string(),
      category: z.string().nullable(),
      kind: z.string(),
    }),
  ),
  dishes: z.array(
    z.object({
      code: z.string(),
      name: z.string(),
      basePax: z.number(),
      cookingTimeMin: z.number().nullable(),
      temperatureC: z.number().nullable(),
      portionSize: z.number().nullable(),
      portionUnit: z.string().nullable(),
      kind: z.string(),
      lines: z.array(
        z.object({
          ingredient: z.string(),
          quantity: z.number(),
          unit: z.string(),
          miseEnPlace: z.string().nullable(),
        }),
      ),
    }),
  ),
});

const invalid = (path: string, message: string) =>
  new HttpError(400, 'invalid_request', message, [{ path, message }]);

/**
 * The college's rates in the kind of unit each ingredient is kept in: one set before its unit
 * changed to another kind (per kg, now counted in pieces) is no rate (audit A62).
 */
const sameKindRate = sql<boolean>`exists (
  select 1 from units pu, ingredients ri join units du on du.id = ri.default_unit_id
  where pu.id = ingredient_rates.pack_unit_id and ri.id = ingredient_rates.ingredient_id
    and pu.dimension = du.dimension)`;

/** Each ingredient's current college rate: the newest one set, of its kind of unit. */
export async function currentRates(db: Db): Promise<Map<string, z.infer<typeof RateView>>> {
  const rows = await db
    .selectFrom('ingredient_rates')
    .distinctOn('ingredient_id')
    .select(['ingredient_id', 'price_paise', 'pack_quantity', 'pack_unit_id', 'created_at'])
    .where(sameKindRate)
    .orderBy('ingredient_id')
    .orderBy('created_at', 'desc')
    .orderBy('id', 'desc')
    .execute();
  return new Map(
    rows.map((r) => [
      r.ingredient_id,
      {
        pricePaise: r.price_paise,
        quantity: Number(r.pack_quantity),
        unitId: r.pack_unit_id,
        setAt: r.created_at.toISOString(),
      },
    ]),
  );
}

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
        .select(['id', 'code', 'name', 'dimension', 'to_base_factor'])
        .orderBy('dimension')
        .orderBy('to_base_factor')
        .orderBy('code')
        .execute()
        .then((rows) =>
          rows.map(({ to_base_factor, ...u }) => ({ ...u, toBaseFactor: Number(to_base_factor) })),
        ),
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
        'ingredients.kind',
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
      const [found, rates] = await Promise.all([
        rows.orderBy('ingredients.normalized_name').execute(),
        currentRates(db),
      ]);
      return found.map((r) => ({
        rate: rates.get(r.id) ?? null,
        id: r.id,
        name: r.name,
        aliases: r.aliases,
        defaultUnitId: r.default_unit_id,
        category: r.category,
        kind: r.kind,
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
      await db
        .transaction()
        .execute((trx) =>
          updateIngredient(trx, { actorId: user.id, requestId: req.id }, params.id, body),
        );
      return { ok: true as const };
    },
  });

  // A new college rate (Phase 15b): added, never changed, so the earlier ones stay as history. A
  // sheet copies the rate it uses, so a new one changes no sheet.
  router.guarded({
    method: 'POST',
    url: '/api/catalogue/ingredients/:id/rates',
    permission: 'catalogue.edit',
    params: IdParams,
    body: RateInput,
    response: Created,
    handler: async ({ user, params, body, req }) =>
      db.transaction().execute(async (trx) => {
        const item = await trx
          .selectFrom('ingredients as i')
          .innerJoin('units as d', 'd.id', 'i.default_unit_id')
          .select(['i.id', 'd.dimension'])
          .where('i.id', '=', params.id)
          .executeTakeFirst();
        if (!item) throw new HttpError(404, 'not_found', 'There is no such ingredient.');
        const unit = await trx
          .selectFrom('units')
          .select('dimension')
          .where('id', '=', body.unitId)
          .executeTakeFirst();
        if (!unit) throw invalid('unitId', 'There is no such unit.');
        // A rate per kg for something counted in pieces could never cost a line.
        if (unit.dimension !== item.dimension)
          throw invalid('unitId', 'Give the rate in a unit of the same kind as the ingredient.');
        const { id } = await trx
          .insertInto('ingredient_rates')
          .values({
            ingredient_id: item.id,
            price_paise: body.pricePaise,
            pack_quantity: body.quantity,
            pack_unit_id: body.unitId,
            set_by: user.id,
          })
          .returning('id')
          .executeTakeFirstOrThrow();
        await writeAudit(trx, {
          actorId: user.id,
          action: 'ingredient.rate_set',
          entityType: 'ingredient',
          entityId: item.id,
          after: body,
          requestId: req.id,
        });
        return { id };
      }),
  });

  // Every rate the college has set for an ingredient, newest first, and who set it.
  router.guarded({
    method: 'GET',
    url: '/api/catalogue/ingredients/:id/rates',
    permission: 'catalogue.edit',
    params: IdParams,
    response: z.array(RateView.extend({ setBy: z.string() })),
    handler: async ({ params }) => {
      const rows = await db
        .selectFrom('ingredient_rates as r')
        .innerJoin('users as u', 'u.id', 'r.set_by')
        .select(['r.price_paise', 'r.pack_quantity', 'r.pack_unit_id', 'r.created_at', 'u.name'])
        .where('r.ingredient_id', '=', params.id)
        .orderBy('r.created_at', 'desc')
        .orderBy('r.id', 'desc')
        .limit(200)
        .execute();
      return rows.map((r) => ({
        pricePaise: r.price_paise,
        quantity: Number(r.pack_quantity),
        unitId: r.pack_unit_id,
        setAt: r.created_at.toISOString(),
        setBy: r.name,
      }));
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
        'dishes.kind',
        'dishes.status',
        'dishes.course_id',
        'dishes.method',
        eb
          .selectFrom('dish_ingredients')
          .select((e) => e.fn.countAll<string>().as('n'))
          .whereRef('dish_ingredients.dish_id', '=', 'dishes.id')
          .as('lines'),
        eb
          .selectFrom('dish_ingredients')
          .select((e) => e.fn.countAll<string>().as('n'))
          .whereRef('dish_ingredients.dish_id', '=', 'dishes.id')
          .where((e) =>
            e.not(
              e.exists(
                e
                  .selectFrom('ingredient_rates')
                  .select('ingredient_rates.id')
                  .whereRef('ingredient_rates.ingredient_id', '=', 'dish_ingredients.ingredient_id')
                  .where(sameKindRate),
              ),
            ),
          )
          .as('unrated'),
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
        kind: r.kind,
        status: r.status,
        lines: Number(r.lines ?? 0),
        courseId: r.course_id,
        recipe:
          Number(r.lines ?? 0) === 0 && r.kind !== 'activity'
            ? ('no_lines' as const)
            : r.method.trim() === ''
              ? ('no_method' as const)
              : ('complete' as const),
        unrated: Number(r.unrated ?? 0),
      }));
    },
  });

  // The college's courses, top ones in serving order, each followed by those below it.
  router.guarded({
    method: 'GET',
    url: '/api/catalogue/courses',
    permission: 'catalogue.read',
    response: z.array(CourseView),
    handler: async () => {
      const rows = await db
        .selectFrom('courses')
        .select(['id', 'key', 'name', 'parent_id', 'position', 'is_offered'])
        .orderBy('position')
        .execute();
      const top = rows.filter((c) => c.parent_id === null);
      return top.flatMap((t) =>
        [t, ...rows.filter((c) => c.parent_id === t.id)].map((c) => ({
          id: c.id,
          key: c.key,
          name: c.name,
          parentId: c.parent_id,
          position: c.position,
          isOffered: c.is_offered,
        })),
      );
    },
  });

  registerCourses(router, db);

  // Every saved version of a dish's recipe, newest first, and who saved it (Phase 15c).
  router.guarded({
    method: 'GET',
    url: '/api/catalogue/dishes/:id/revisions',
    permission: 'catalogue.edit',
    params: IdParams,
    response: z.array(
      z.object({
        at: z.string(),
        by: z.string().nullable(),
        lines: z.number(),
        method: z.boolean(),
      }),
    ),
    handler: async ({ params }) => {
      const rows = await db
        .selectFrom('dish_revisions as r')
        .leftJoin('users as u', 'u.id', 'r.changed_by')
        .select(['r.created_at', 'u.name', 'r.snapshot'])
        .where('r.dish_id', '=', params.id)
        .orderBy('r.created_at', 'desc')
        .orderBy('r.id', 'desc')
        .limit(100)
        .execute();
      return rows.map((r) => {
        const snap: unknown = typeof r.snapshot === 'string' ? JSON.parse(r.snapshot) : r.snapshot;
        const lines: unknown = snap && typeof snap === 'object' ? Reflect.get(snap, 'lines') : null;
        const method: unknown = snap && typeof snap === 'object' ? Reflect.get(snap, 'method') : '';
        return {
          at: r.created_at.toISOString(),
          by: r.name,
          lines: Array.isArray(lines) ? lines.length : 0,
          method: typeof method === 'string' && method.trim() !== '',
        };
      });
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

  // The whole recipe, saved. `updatedAt` is the copy the person was looking at: a save by someone
  // else since is never overwritten unseen (audit A23). The answer is the new version.
  router.guarded({
    method: 'PATCH',
    url: '/api/catalogue/dishes/:id',
    permission: 'catalogue.edit',
    params: IdParams,
    body: DishInput.safeExtend({ updatedAt: z.iso.datetime() }),
    response: z.object({ ok: z.literal(true), updatedAt: z.string() }),
    handler: async ({ user, params, body, req }) => {
      const { updatedAt, ...dish } = body;
      const saved = await db.transaction().execute(async (trx) => {
        // The catalogue's lock before the dish's row, as an import takes them, so a save and an
        // import never wait on each other in a circle.
        await lockNames(trx);
        const before = await trx
          .selectFrom('dishes')
          .select('updated_at')
          .where('id', '=', params.id)
          .forUpdate()
          .executeTakeFirst();
        if (!before) throw new HttpError(404, 'not_found', 'There is no such dish.');
        if (new Date(before.updated_at).toISOString() !== updatedAt)
          throw new HttpError(
            409,
            'stale',
            'Someone else changed this recipe while you had it open. Close it and open it again, then make your change.',
          );
        await saveDish(trx, { actorId: user.id, requestId: req.id }, dish, params.id);
        return trx
          .selectFrom('dishes')
          .select('updated_at')
          .where('id', '=', params.id)
          .executeTakeFirstOrThrow();
      });
      return { ok: true as const, updatedAt: new Date(saved.updated_at).toISOString() };
    },
  });

  // The check is a dry run: everything is done, then rolled back, so it writes nothing.
  router.guarded({
    method: 'POST',
    url: '/api/catalogue/import/check',
    permission: 'catalogue.edit',
    rateLimit: { max: 30, timeWindow: '1 hour', per: 'session' },
    body: ImportBody,
    response: ImportResult,
    handler: async ({ user, body, req }) =>
      importCatalogue(db, body, true, {
        actor: { actorId: user.id, requestId: req.id },
        update: body.update,
      }),
  });

  // A bulk change to the whole catalogue: it needs a fresh passkey or code, like the people import.
  router.guarded({
    method: 'POST',
    url: '/api/catalogue/import',
    permission: 'catalogue.edit',
    recentCheck: true,
    rateLimit: { max: 10, timeWindow: '1 hour', per: 'session' },
    body: ImportBody,
    response: ImportResult,
    handler: async ({ user, body, req }) =>
      importCatalogue(db, body, false, {
        actor: { actorId: user.id, requestId: req.id },
        update: body.update,
      }),
  });

  router.guarded({
    method: 'GET',
    url: '/api/catalogue/export',
    permission: 'catalogue.read',
    response: CatalogueExport,
    handler: async () => {
      const [ingredients, dishes, lines] = await Promise.all([
        db
          .selectFrom('ingredients')
          .innerJoin('units', 'units.id', 'ingredients.default_unit_id')
          .select([
            'ingredients.name',
            'ingredients.aliases',
            'units.code',
            'ingredients.category',
            'ingredients.kind',
          ])
          .where('ingredients.status', '=', ITEM_STATUS.active)
          .orderBy('ingredients.normalized_name')
          .execute(),
        db
          .selectFrom('dishes')
          .leftJoin('units', 'units.id', 'dishes.portion_unit_id')
          .select([
            'dishes.id',
            'dishes.code',
            'dishes.name',
            'dishes.base_pax',
            'dishes.cooking_time_min',
            'dishes.temperature_c',
            'dishes.portion_size',
            'dishes.kind',
            'units.code as portion_unit',
          ])
          .where('dishes.status', '=', ITEM_STATUS.active)
          .orderBy('dishes.name')
          .execute(),
        db
          .selectFrom('dish_ingredients')
          .innerJoin('dishes', 'dishes.id', 'dish_ingredients.dish_id')
          .innerJoin('ingredients', 'ingredients.id', 'dish_ingredients.ingredient_id')
          .innerJoin('units', 'units.id', 'dish_ingredients.unit_id')
          .select([
            'dish_ingredients.dish_id',
            'ingredients.name',
            'dish_ingredients.quantity',
            'units.code',
            'dish_ingredients.mise_en_place',
          ])
          .where('dishes.status', '=', ITEM_STATUS.active)
          .orderBy('dish_ingredients.dish_id')
          .orderBy('dish_ingredients.position')
          .execute(),
      ]);
      const linesOf = Map.groupBy(lines, (l) => l.dish_id);
      return {
        ingredients: ingredients.map((i) => ({
          name: i.name,
          aliases: i.aliases,
          unit: i.code,
          category: i.category,
          kind: i.kind,
        })),
        dishes: dishes.map((d) => ({
          code: d.code,
          name: d.name,
          basePax: d.base_pax,
          cookingTimeMin: d.cooking_time_min,
          temperatureC: d.temperature_c,
          portionSize: d.portion_size === null ? null : Number(d.portion_size),
          portionUnit: d.portion_unit,
          kind: d.kind,
          lines: (linesOf.get(d.id) ?? []).map((l) => ({
            ingredient: l.name,
            quantity: Number(l.quantity),
            unit: l.code,
            miseEnPlace: l.mise_en_place,
          })),
        })),
      };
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

const CourseName = z.string().trim().min(1).max(60);
const inUseCourse = () =>
  new HttpError(
    409,
    'in_use',
    'Dishes or practicals use this course: move them to another course, or switch it off.',
  );

/** Two courses side by side may not share a name (ignoring case and spaces). */
const sameName = async (trx: Db, name: string, parentId: string | null, except?: string) => {
  let query = trx
    .selectFrom('courses')
    .select(['id', 'name'])
    .where(
      parentId === null ? sql<boolean>`parent_id is null` : sql<boolean>`parent_id = ${parentId}`,
    );
  if (except) query = query.where('id', '<>', except);
  const siblings = await query.execute();
  if (siblings.some((c) => normalizeName(c.name) === normalizeName(name)))
    throw new HttpError(409, 'conflict', 'A course here already has this name.', [
      { path: 'name', message: 'A course here already has this name.' },
    ]);
};
const audit = (
  trx: Db,
  user: { id: string },
  action: string,
  id: string,
  requestId: string,
  change: { before?: JsonObject; after?: JsonObject } = {},
) =>
  writeAudit(trx, {
    actorId: user.id,
    action,
    entityType: 'course',
    entityId: id,
    requestId,
    ...change,
  });

/**
 * The college's courses (Kishan, 15 Dec 2026): the principal adds, renames, reorders and stops
 * offering them; each change after a fresh check, since every dish and menu hangs on them. A
 * default course (it has a key) is never removed, because the sync after each migration would
 * bring it back: it is switched off instead. A course of the college's own goes only while no
 * dish, menu or course below it uses it.
 */
function registerCourses(router: Router, db: Db): void {
  router.guarded({
    method: 'POST',
    url: '/api/catalogue/courses',
    permission: 'catalogue.courses',
    recentCheck: true,
    body: z.object({ name: CourseName, parentId: z.uuid().nullable().default(null) }),
    response: Created,
    handler: async ({ user, body, req }) =>
      db.transaction().execute(async (trx) => {
        if (body.parentId) {
          const parent = await trx
            .selectFrom('courses')
            .select('parent_id')
            .where('id', '=', body.parentId)
            .executeTakeFirst();
          // One level below a course at most (DATA_MODEL: courses).
          if (!parent || parent.parent_id !== null)
            throw new HttpError(400, 'invalid_request', 'Choose a main course.', [
              { path: 'parentId', message: 'Choose a main course.' },
            ]);
        }
        await sameName(trx, body.name, body.parentId);
        const last = await trx
          .selectFrom('courses')
          .select((eb) => eb.fn.max('position').as('n'))
          .executeTakeFirst();
        const row = await trx
          .insertInto('courses')
          .values({
            name: body.name,
            parent_id: body.parentId,
            position: Math.min(10_000, (last?.n ?? 0) + 10),
          })
          .returning('id')
          .executeTakeFirstOrThrow();
        await audit(trx, user, 'course.created', row.id, req.id, {
          after: { name: body.name, parentId: body.parentId },
        });
        return row;
      }),
  });

  router.guarded({
    method: 'PATCH',
    url: '/api/catalogue/courses/:id',
    permission: 'catalogue.courses',
    recentCheck: true,
    params: IdParams,
    body: z.object({ name: CourseName, isOffered: z.boolean() }).partial(),
    response: Ok,
    handler: async ({ user, params, body, req }) =>
      db.transaction().execute(async (trx) => {
        const before = await trx
          .selectFrom('courses')
          .select(['name', 'is_offered', 'parent_id'])
          .where('id', '=', params.id)
          .executeTakeFirst();
        if (!before) throw new HttpError(404, 'not_found', 'There is no such course.');
        if (body.name === undefined && body.isOffered === undefined)
          throw new HttpError(400, 'invalid_request', 'Nothing to change.');
        if (body.name !== undefined) await sameName(trx, body.name, before.parent_id, params.id);
        await trx
          .updateTable('courses')
          .set({
            ...(body.name !== undefined ? { name: body.name } : {}),
            ...(body.isOffered !== undefined ? { is_offered: body.isOffered } : {}),
          })
          .where('id', '=', params.id)
          .execute();
        await audit(trx, user, 'course.updated', params.id, req.id, {
          before: { name: before.name, isOffered: before.is_offered },
          after: body,
        });
        return { ok: true as const };
      }),
  });

  // One place up or down among the courses beside it: swaps positions with that neighbour.
  router.guarded({
    method: 'POST',
    url: '/api/catalogue/courses/:id/move',
    permission: 'catalogue.courses',
    recentCheck: true,
    params: IdParams,
    body: z.object({ direction: z.enum(['up', 'down']) }),
    response: Ok,
    handler: async ({ user, params, body, req }) =>
      db.transaction().execute(async (trx) => {
        const course = await trx
          .selectFrom('courses')
          .select(['id', 'parent_id', 'position'])
          .where('id', '=', params.id)
          .executeTakeFirst();
        if (!course) throw new HttpError(404, 'not_found', 'There is no such course.');
        const siblings = await trx
          .selectFrom('courses')
          .select(['id', 'position'])
          .where(
            course.parent_id === null
              ? sql<boolean>`parent_id is null`
              : sql<boolean>`parent_id = ${course.parent_id}`,
          )
          .orderBy('position')
          .orderBy('id')
          .execute();
        const at = siblings.findIndex((c) => c.id === course.id);
        const other = siblings[body.direction === 'up' ? at - 1 : at + 1];
        if (!other) return { ok: true as const };
        // Positions may tie (older rows): renumber the siblings in their new order.
        const order = siblings.map((c) => c.id);
        order.splice(at, 1);
        order.splice(siblings.indexOf(other), 0, course.id);
        const base = Math.min(...siblings.map((c) => c.position));
        for (const [i, id] of order.entries())
          await trx
            .updateTable('courses')
            .set({ position: Math.min(10_000, base + i * 10) })
            .where('id', '=', id)
            .execute();
        await audit(trx, user, 'course.moved', course.id, req.id, {
          after: { direction: body.direction },
        });
        return { ok: true as const };
      }),
  });

  router.guarded({
    method: 'POST',
    url: '/api/catalogue/courses/:id/remove',
    permission: 'catalogue.courses',
    recentCheck: true,
    params: IdParams,
    response: Ok,
    handler: async ({ user, params, req }) =>
      db.transaction().execute(async (trx) => {
        const course = await trx
          .selectFrom('courses')
          .select(['key', 'name'])
          .where('id', '=', params.id)
          .executeTakeFirst();
        if (!course) throw new HttpError(404, 'not_found', 'There is no such course.');
        if (course.key !== null)
          throw new HttpError(
            409,
            'in_use',
            'A course Praxis starts with is switched off, not removed.',
          );
        const [dish, menu, child] = await Promise.all([
          trx
            .selectFrom('dishes')
            .select('id')
            .where('course_id', '=', params.id)
            .executeTakeFirst(),
          trx
            .selectFrom('session_items')
            .select('id')
            .where('course_id', '=', params.id)
            .executeTakeFirst(),
          trx
            .selectFrom('courses')
            .select('id')
            .where('parent_id', '=', params.id)
            .executeTakeFirst(),
        ]);
        if (dish || menu || child) throw inUseCourse();
        try {
          await trx.deleteFrom('courses').where('id', '=', params.id).execute();
        } catch (error) {
          // A dish or menu took the course between the check and the delete.
          if (Reflect.get(Object(error), 'code') === '23503') throw inUseCourse();
          throw error;
        }
        await audit(trx, user, 'course.removed', params.id, req.id, {
          before: { name: course.name },
        });
        return { ok: true as const };
      }),
  });
}
