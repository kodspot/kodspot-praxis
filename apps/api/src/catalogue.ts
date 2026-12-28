// Catalogue rules (J2), shared by the routes and the bulk import, so both apply the same checks
// and write the same audit entries.
import { sql, writeAudit, type AuditActor, type AuditEntry, type Db } from '@praxis/db';
import { ITEM_STATUS, normalizeName } from '@praxis/shared';
import { z } from 'zod';
import { HttpError, uniqueOr409 } from './routes.ts';

// Normalising can lengthen a name (NFKC turns one character into several): the stored, compared
// form must fit the column too.
const Name = z
  .string()
  .trim()
  .min(1)
  .max(120)
  .refine((name) => normalizeName(name).length <= 120, 'Too long');

export const IngredientInput = z.object({
  name: Name,
  aliases: z.array(Name).max(20).optional(),
  defaultUnitId: z.uuid(),
  category: z.string().trim().min(1).max(60).nullable().optional(),
  /** An ingredient for dishes, or a material for activities (ADR-0028). Changed only while no
   * dish or activity uses it. */
  kind: z.enum(['ingredient', 'material']).optional(),
});
export type IngredientInput = z.output<typeof IngredientInput>;

const Line = z.object({
  ingredientId: z.uuid(),
  // numeric(12,3): anything smaller would round to zero.
  quantity: z
    .number('Give a quantity.')
    .min(0.001, 'Give a quantity above zero.')
    .max(999_999, 'At most 999999.'),
  unitId: z.uuid(),
  miseEnPlace: z.string().trim().min(1).max(200).nullable().optional(),
});

export const DishInput = z
  .object({
    // In capitals: "ind-01" and "IND-01" are one code (audit A52).
    code: z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9-]{1,20}$/, 'Letters, digits and dashes, up to 20')
      .transform((code) => code.toUpperCase()),
    name: Name,
    basePax: z.number().int().min(1).max(500),
    cookingTimeMin: z.number().int().min(0).max(1440).nullable().optional(),
    temperatureC: z.number().int().min(-40).max(400).nullable().optional(),
    // numeric(10,2): anything smaller would round to zero.
    portionSize: z.number().min(0.01).max(99_999).nullable().optional(),
    portionUnitId: z.uuid().nullable().optional(),
    lines: z.array(Line).max(200),
    /** A dish, or an activity (ADR-0028): set when added, kept after. Left out: a dish. */
    kind: z.enum(['dish', 'activity']).optional(),
    /** Phase 15c. Left out (as the Excel import does), what the dish has stays. */
    courseId: z.uuid().nullable().optional(),
    /** The college's standard method: the reference a sheet copies when made. */
    method: z.string().max(20_000).optional(),
    prepTimeMin: z.number().int().min(0).max(1440).nullable().optional(),
  })
  .refine((d) => (d.portionSize == null) === (d.portionUnitId == null), {
    path: ['portionUnitId'],
    message: 'Give the portion size and its unit together.',
  });
export type DishInput = z.output<typeof DishInput>;

/** The name and aliases in compared form, the name first, without repeats. */
export function namesOf(name: string, aliases: readonly string[] = []): string[] {
  const main = normalizeName(name);
  return [main, ...new Set(aliases.map(normalizeName).filter((a) => a !== '' && a !== main))];
}

/**
 * One catalogue name or dish code change at a time per college: taken before the duplicate check,
 * so two people adding "jeera" at the same moment cannot both pass it, and an import never meets a
 * dish being saved at that moment (audit A97). Held until the transaction ends.
 */
export async function lockNames(trx: Db): Promise<void> {
  await sql`select pg_advisory_xact_lock(hashtextextended('catalogue:' || current_tenant_id()::text, 0))`.execute(
    trx,
  );
}

/** An ingredient that already uses any of these names, as its name or an alias (J2.1). */
export function nameClash(db: Db, names: string[], exceptId?: string) {
  let query = db
    .selectFrom('ingredients')
    .select(['id', 'name', 'status'])
    .where(sql<boolean>`(normalized_name = any(${names}::text[]) or aliases && ${names}::text[])`);
  if (exceptId) query = query.where('id', '!=', exceptId);
  return query.orderBy('status').executeTakeFirst();
}

export function duplicate(existing: { name: string; status: string }): HttpError {
  const message =
    existing.status === ITEM_STATUS.archived
      ? `Already in the catalogue as “${existing.name}” (archived). Restore that one instead.`
      : `Already in the catalogue as “${existing.name}”.`;
  return new HttpError(409, 'duplicate', message, [{ path: 'name', message }]);
}

type Audit = AuditActor & {
  requestId?: string;
  /** The import gathers its entries here and writes them together at its end. */
  collect?: AuditEntry[];
};

/** Writes the audit entry, or hands it to the import that gathers them. */
async function audit(
  trx: Db,
  { collect, ...actor }: Audit,
  entry: Pick<AuditEntry, 'action' | 'entityType' | 'entityId' | 'before' | 'after'>,
): Promise<void> {
  const full: AuditEntry = { ...actor, ...entry };
  if (collect) collect.push(full);
  else await writeAudit(trx, full);
}

/**
 * Changes an ingredient in the caller's transaction: name, aliases, default unit or category.
 * Refuses a name or alias another ingredient holds, and an unknown unit. Shared by the screen and
 * the import, so both keep the same rules.
 */
export async function updateIngredient(
  trx: Db,
  actor: Audit,
  id: string,
  input: Partial<IngredientInput>,
): Promise<void> {
  await lockNames(trx);
  const current = await trx
    .selectFrom('ingredients')
    .select(['name', 'aliases', 'default_unit_id', 'category', 'kind'])
    // No row lock: lockNames already lets one change through at a time, and a lock here would
    // hold up students' record lines that use this ingredient for the rest of an import.
    .where('id', '=', id)
    .executeTakeFirst();
  if (!current) throw new HttpError(404, 'not_found', 'There is no such ingredient.');
  const name = input.name ?? current.name;
  const names = namesOf(name, input.aliases ?? current.aliases);
  const clash = await nameClash(trx, names, id);
  if (clash) throw duplicate(clash);
  // A wrong kind is put right while nothing uses the item; after that its lines would mismatch.
  if (input.kind && input.kind !== current.kind) {
    const used = await trx
      .selectFrom('dish_ingredients')
      .select('id')
      .where('ingredient_id', '=', id)
      .executeTakeFirst();
    if (used)
      throw new HttpError(
        409,
        'conflict',
        'It is on a dish or an activity: its kind cannot change.',
        [{ path: 'kind', message: 'Take it off every dish and activity first.' }],
      );
  }
  if (input.defaultUnitId) {
    const unit = await trx
      .selectFrom('units')
      .select('id')
      .where('id', '=', input.defaultUnitId)
      .executeTakeFirst();
    if (!unit)
      throw new HttpError(409, 'conflict', 'There is no such unit.', [
        { path: 'defaultUnitId', message: 'There is no such unit.' },
      ]);
  }
  // Stock is kept in the kind of the ingredient's unit (Phase 21c): once a store has recorded any,
  // the kind may not change, or "1000 g" would read as "1000 pieces" (review, 21 Dec 2026).
  const kindChange = input.kind !== undefined && input.kind !== current.kind;
  const unitChange =
    input.defaultUnitId !== undefined && input.defaultUnitId !== current.default_unit_id;
  if (kindChange || unitChange) {
    const kinds = await trx
      .selectFrom('units')
      .select(['id', 'dimension'])
      .where('id', 'in', [current.default_unit_id, input.defaultUnitId ?? current.default_unit_id])
      .execute();
    const dimension = (unitId: string) => kinds.find((u) => u.id === unitId)?.dimension;
    const otherKind =
      kindChange ||
      dimension(current.default_unit_id) !==
        dimension(input.defaultUnitId ?? current.default_unit_id);
    if (otherKind) {
      // Held, so a store's first delivery of it at the same moment sees the change, or this sees
      // the delivery (review, 21 Dec 2026).
      await trx.selectFrom('ingredients').select('id').where('id', '=', id).forUpdate().execute();
      // A store's minimum and what one of its pieces or spoons weighs are kept in the present
      // kind too: 2 kg would read as 2000 pieces (audit A62).
      const [stocked, minimum, weight] = await Promise.all([
        trx
          .selectFrom('stock_entries')
          .select('id')
          .where('ingredient_id', '=', id)
          .executeTakeFirst(),
        trx
          .selectFrom('store_items')
          .select('id')
          .where('ingredient_id', '=', id)
          .executeTakeFirst(),
        trx
          .selectFrom('ingredient_conversions')
          .select('id')
          .where('ingredient_id', '=', id)
          .executeTakeFirst(),
      ]);
      const kept = stocked
        ? 'A store has recorded stock of it'
        : minimum
          ? 'A store keeps a minimum of it'
          : weight
            ? 'A store has set what one of its pieces or spoons weighs'
            : null;
      if (kept)
        throw new HttpError(
          409,
          'in_stock',
          `${kept} by its present unit: its unit cannot change to another kind.`,
          [
            {
              path: kindChange ? 'kind' : 'defaultUnitId',
              message: minimum
                ? 'Clear its minimum in Stores first, or use a unit of the same kind (g and kg, ml and l).'
                : 'Use a unit of the same kind (g and kg, ml and l), or a new ingredient.',
            },
          ],
        );
    }
  }
  const after = {
    name,
    aliases: names.slice(1),
    kind: input.kind ?? current.kind,
    defaultUnitId: input.defaultUnitId ?? current.default_unit_id,
    category: input.category === undefined ? current.category : input.category,
  };
  await trx
    .updateTable('ingredients')
    .set({
      name,
      normalized_name: names[0] ?? '',
      aliases: after.aliases,
      default_unit_id: after.defaultUnitId,
      category: after.category,
      kind: after.kind,
    })
    .where('id', '=', id)
    .execute();
  await audit(trx, actor, {
    action: 'ingredient.updated',
    entityType: 'ingredient',
    entityId: id,
    // The unit and the category too: a change of either is a change of the catalogue (audit A62).
    before: {
      name: current.name,
      aliases: current.aliases,
      kind: current.kind,
      defaultUnitId: current.default_unit_id,
      category: current.category,
    },
    after,
  });
}

/** Adds an ingredient in the caller's transaction. Refuses a name or alias already in use. */
export async function createIngredient(
  trx: Db,
  actor: Audit,
  input: IngredientInput,
): Promise<{ id: string }> {
  await lockNames(trx);
  const names = namesOf(input.name, input.aliases);
  const clash = await nameClash(trx, names);
  if (clash) throw duplicate(clash);
  const unit = await trx
    .selectFrom('units')
    .select('id')
    .where('id', '=', input.defaultUnitId)
    .executeTakeFirst();
  if (!unit)
    throw new HttpError(409, 'conflict', 'There is no such unit.', [
      { path: 'defaultUnitId', message: 'There is no such unit.' },
    ]);
  const row = await trx
    .insertInto('ingredients')
    .values({
      name: input.name,
      normalized_name: names[0] ?? '',
      aliases: names.slice(1),
      default_unit_id: input.defaultUnitId,
      category: input.category ?? null,
      kind: input.kind ?? 'ingredient',
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  await audit(trx, actor, {
    action: 'ingredient.created',
    entityType: 'ingredient',
    entityId: row.id,
    after: { name: input.name, aliases: names.slice(1) },
  });
  return row;
}

/** Checks a dish's units and ingredients exist; a new line cannot use an archived ingredient. */
async function checkLines(
  trx: Db,
  input: DishInput,
  kind: 'dish' | 'activity',
  dishId?: string,
): Promise<void> {
  const unitIds = [
    ...new Set([
      ...input.lines.map((l) => l.unitId),
      ...(input.portionUnitId ? [input.portionUnitId] : []),
    ]),
  ];
  const ingredientIds = [...new Set(input.lines.map((l) => l.ingredientId))];
  if (input.courseId) {
    const course = await trx
      .selectFrom('courses')
      .select('id')
      .where('id', '=', input.courseId)
      .executeTakeFirst();
    if (!course)
      throw new HttpError(400, 'invalid_request', 'There is no such course.', [
        { path: 'courseId', message: 'There is no such course.' },
      ]);
  }
  const [units, ingredients, kept] = await Promise.all([
    unitIds.length > 0
      ? trx.selectFrom('units').select('id').where('id', 'in', unitIds).execute()
      : [],
    ingredientIds.length > 0
      ? trx
          .selectFrom('ingredients')
          .select(['id', 'status', 'kind'])
          .where('id', 'in', ingredientIds)
          .execute()
      : [],
    dishId
      ? trx
          .selectFrom('dish_ingredients')
          .select('ingredient_id')
          .where('dish_id', '=', dishId)
          .execute()
      : [],
  ]);
  const unitSet = new Set(units.map((u) => u.id));
  const status = new Map(ingredients.map((i) => [i.id, i.status]));
  const kinds = new Map(ingredients.map((i) => [i.id, i.kind]));
  const wanted = kind === 'activity' ? 'material' : 'ingredient';
  const already = new Set(kept.map((k) => k.ingredient_id));
  const issues: { path: string; message: string }[] = [];
  for (const [i, line] of input.lines.entries()) {
    const found = status.get(line.ingredientId);
    if (!found)
      issues.push({ path: `lines.${i}.ingredientId`, message: 'There is no such ingredient.' });
    else if (found !== ITEM_STATUS.active && !already.has(line.ingredientId))
      issues.push({ path: `lines.${i}.ingredientId`, message: 'This ingredient is archived.' });
    else if (kinds.get(line.ingredientId) !== wanted)
      issues.push({
        path: `lines.${i}.ingredientId`,
        message:
          wanted === 'material'
            ? 'An activity lists materials, not ingredients.'
            : 'A dish lists ingredients, not materials.',
      });
    if (!unitSet.has(line.unitId))
      issues.push({ path: `lines.${i}.unitId`, message: 'There is no such unit.' });
  }
  if (input.portionUnitId && !unitSet.has(input.portionUnitId))
    issues.push({ path: 'portionUnitId', message: 'There is no such unit.' });
  if (issues.length > 0)
    throw new HttpError(409, 'conflict', 'Check the highlighted fields.', issues);
}

/**
 * Adds a dish, or replaces one's details and default lines, in the caller's transaction. Records
 * copy a dish's lines when they are made, so replacing them here changes no record (J2.4).
 */
export async function saveDish(
  trx: Db,
  actor: Audit,
  input: DishInput,
  dishId?: string,
): Promise<{ id: string }> {
  await lockNames(trx);
  // The kind is set when the item is added and kept: its records are of that kind (ADR-0028).
  const stored = dishId
    ? await trx
        .selectFrom('dishes')
        .select(['kind', 'code'])
        .where('id', '=', dishId)
        .executeTakeFirst()
    : undefined;
  const kind = stored?.kind === 'activity' ? 'activity' : stored ? 'dish' : (input.kind ?? 'dish');
  if (stored && input.kind && input.kind !== kind)
    throw new HttpError(
      409,
      'conflict',
      'A dish cannot become an activity, or the other way round.',
      [{ path: 'kind', message: 'Add a new one of the other kind instead.' }],
    );
  await checkLines(trx, input, kind, dishId);
  // A code kept before codes were in capitals, sent back as shown, is kept as it is: its twin in
  // another case would refuse it in capitals (review of A52).
  const code = stored && stored.code.toUpperCase() === input.code ? stored.code : input.code;
  // Compared in one form: a code kept before codes were in capitals may differ only in case
  // (audit A52). The unique key catches two new ones at once.
  const taken = await trx
    .selectFrom('dishes')
    .select('id')
    .where(sql<string>`upper(code)`, '=', input.code)
    .$if(dishId !== undefined, (q) => q.where('id', '!=', dishId ?? ''))
    .executeTakeFirst();
  if (taken && code !== stored?.code)
    throw new HttpError(409, 'conflict', 'A dish already has this code.', [
      { path: 'code', message: 'A dish already has this code.' },
    ]);
  const activity = kind === 'activity';
  const values = {
    code,
    name: input.name,
    base_pax: input.basePax,
    kind,
    // An activity is not cooked.
    cooking_time_min: activity ? null : (input.cookingTimeMin ?? null),
    temperature_c: activity ? null : (input.temperatureC ?? null),
    portion_size: input.portionSize ?? null,
    portion_unit_id: input.portionUnitId ?? null,
    ...(input.courseId === undefined ? {} : { course_id: input.courseId }),
    ...(input.method === undefined ? {} : { method: input.method.trim() }),
    ...(input.prepTimeMin === undefined ? {} : { prep_time_min: input.prepTimeMin }),
  };
  const saved = await uniqueOr409(
    dishId
      ? trx
          .updateTable('dishes')
          .set(values)
          .where('id', '=', dishId)
          .returning('id')
          .executeTakeFirst()
      : trx.insertInto('dishes').values(values).returning('id').executeTakeFirst(),
    'A dish already has this code.',
    'code',
  );
  if (!saved) throw new HttpError(404, 'not_found', 'There is no such dish.');
  await trx.deleteFrom('dish_ingredients').where('dish_id', '=', saved.id).execute();
  if (input.lines.length > 0) {
    await trx
      .insertInto('dish_ingredients')
      .values(
        input.lines.map((line, position) => ({
          dish_id: saved.id,
          ingredient_id: line.ingredientId,
          quantity: line.quantity,
          unit_id: line.unitId,
          mise_en_place: line.miseEnPlace ?? null,
          position,
        })),
      )
      .execute();
  }
  // The recipe as saved, kept: who changed a shared recipe, and what it was (Phase 15c).
  await trx
    .insertInto('dish_revisions')
    .values({
      dish_id: saved.id,
      changed_by:
        actor.actorKind === 'platform' || actor.actorKind === 'system' ? null : actor.actorId,
      snapshot: JSON.stringify(await dishView(trx, saved.id)),
    })
    .execute();
  await audit(trx, actor, {
    action: dishId ? 'dish.updated' : 'dish.created',
    entityType: 'dish',
    entityId: saved.id,
    after: {
      code: input.code,
      name: input.name,
      basePax: input.basePax,
      lines: input.lines.length,
    },
  });
  return saved;
}

/** A dish with its default lines, in order. */
export async function dishView(db: Db, id: string) {
  const [dish, lines] = await Promise.all([
    db.selectFrom('dishes').selectAll().where('id', '=', id).executeTakeFirst(),
    db
      .selectFrom('dish_ingredients')
      .innerJoin('ingredients', 'ingredients.id', 'dish_ingredients.ingredient_id')
      .innerJoin('units', 'units.id', 'dish_ingredients.unit_id')
      .select([
        'dish_ingredients.ingredient_id',
        'ingredients.name',
        'ingredients.status',
        'dish_ingredients.quantity',
        'dish_ingredients.unit_id',
        'units.code',
        'dish_ingredients.mise_en_place',
      ])
      .where('dish_ingredients.dish_id', '=', id)
      .orderBy('dish_ingredients.position')
      .execute(),
  ]);
  if (!dish) return null;
  return {
    id: dish.id,
    code: dish.code,
    name: dish.name,
    basePax: dish.base_pax,
    kind: dish.kind,
    cookingTimeMin: dish.cooking_time_min,
    temperatureC: dish.temperature_c,
    portionSize: dish.portion_size === null ? null : Number(dish.portion_size),
    portionUnitId: dish.portion_unit_id,
    status: dish.status,
    courseId: dish.course_id,
    method: dish.method,
    prepTimeMin: dish.prep_time_min,
    /** The version a save is made from (audit A23). */
    updatedAt: new Date(dish.updated_at).toISOString(),
    lines: lines.map((l) => ({
      ingredientId: l.ingredient_id,
      ingredientName: l.name,
      ingredientArchived: l.status !== ITEM_STATUS.active,
      quantity: Number(l.quantity),
      unitId: l.unit_id,
      unitCode: l.code,
      miseEnPlace: l.mise_en_place,
    })),
  };
}
