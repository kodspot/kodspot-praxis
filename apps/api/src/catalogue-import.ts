// The catalogue bulk import (J2.6), from the super-admin CLI or from the Catalogue screen (Excel
// or CSV, Kishan 9 Dec 2026), inside the college's tenant context. It validates every row, offers a
// dry run (everything is done, then rolled back), and is idempotent: an ingredient or dish already
// there is left alone, or, with `update`, brought in line with the file (an export edited and
// imported back next year).
//
// Ingredients file columns: name, aliases (separated by ;), unit, category
// Dishes file columns, one row per ingredient line: dish_code, dish_name, base_pax,
//   cooking_time_min, temperature_c, portion_size, portion_unit, ingredient, quantity, unit,
//   mise_en_place. The dish's own details are read from its first row.
import { createHash } from 'node:crypto';
import { sql, writeAudits, type AuditEntry, type Db } from '@praxis/db';
import {
  createIngredient,
  dishView,
  DishInput,
  IngredientInput,
  lockNames,
  nameClash,
  namesOf,
  saveDish,
  updateIngredient,
} from './catalogue.ts';
import { parseCsv } from './csv.ts';
import { HttpError } from './routes.ts';

export interface ImportProblem {
  file: 'ingredients' | 'dishes';
  line: number;
  message: string;
}

export interface ImportReport {
  dryRun: boolean;
  /** Already there and unchanged; with `update`, `updated` counts those brought in line. */
  ingredients: { created: number; updated: number; existing: number };
  dishes: { created: number; updated: number; existing: number };
  problems: ImportProblem[];
}

export interface ImportOptions {
  /** Who imports: the operator (CLI) by default, or the signed-in person. */
  actor?: { actorKind: 'platform' } | { actorId: string; requestId?: string };
  /** Bring existing ingredients and dishes in line with the file instead of leaving them. */
  update?: boolean;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** As the database keeps it: quantities to 3 places, portion sizes to 2. */
const rounded = (n: number | null | undefined, places: number) =>
  n === null || n === undefined ? null : Math.round(n * 10 ** places) / 10 ** places;

// `kind` is optional on both sheets (ADR-0028): left out, an ingredient and a dish.
const INGREDIENT_COLUMNS = ['name', 'aliases', 'unit', 'category'];
const DISH_COLUMNS = [
  'dish_code',
  'dish_name',
  'base_pax',
  'cooking_time_min',
  'temperature_c',
  'portion_size',
  'portion_unit',
  'ingredient',
  'quantity',
  'unit',
  'mise_en_place',
];
/** Rows per sheet: a whole college's catalogue, and a run that ends in seconds. */
export const MAX_ROWS = 5000;

/** A dish in one fixed shape, from the catalogue or from the file, so an unchanged one compares equal. */
const shape = (d: {
  name: string;
  basePax: number;
  cookingTimeMin?: number | null;
  temperatureC?: number | null;
  portionSize?: number | null;
  portionUnitId?: string | null;
  lines: { ingredientId: string; quantity: number; unitId: string; miseEnPlace?: string | null }[];
}) => ({
  name: d.name,
  basePax: d.basePax,
  cookingTimeMin: d.cookingTimeMin ?? null,
  temperatureC: d.temperatureC ?? null,
  portionSize: rounded(d.portionSize, 2),
  portionUnitId: d.portionUnitId ?? null,
  lines: d.lines.map((l) => [
    l.ingredientId,
    rounded(l.quantity, 3),
    l.unitId,
    l.miseEnPlace ?? null,
  ]),
});

/** Rows as objects keyed by the header names, each with its spreadsheet row number. */
function table(csv: string, required: string[], file: ImportProblem['file']) {
  const [first, ...records] = parseCsv(csv);
  const header = (first?.cells ?? []).map((h) => h.trim().toLowerCase().replaceAll(' ', '_'));
  const missing = required.filter((c) => !header.includes(c));
  if (records.length > MAX_ROWS)
    throw new HttpError(
      400,
      'bad_file',
      `The ${file} sheet has more than ${MAX_ROWS} rows. Split it into two files between two dishes, keeping all the rows of a dish in the same file, and import each.`,
    );
  if (missing.length > 0)
    throw new HttpError(
      400,
      'bad_file',
      `The ${file} sheet needs these columns in its first row: ${missing.join(', ')}.`,
    );
  return records.map((r) => ({
    line: r.line,
    get: (column: string) => (r.cells[header.indexOf(column)] ?? '').trim(),
  }));
}

const numberOr = (text: string): number | null => (text === '' ? null : Number(text));

class RolledBack extends Error {}

export async function importCatalogue(
  db: Db,
  files: { ingredients?: string; dishes?: string },
  dryRun: boolean,
  options: ImportOptions = {},
): Promise<ImportReport> {
  const actor = options.actor ?? ({ actorKind: 'platform' } as const);
  const startedBy = 'actorId' in actor ? actor.actorId : null;
  // Entries are gathered and written at the end (none for a dry run): the first one locks the
  // college's audit chain until commit, and every other audited write in the college waits.
  const collected: AuditEntry[] = [];
  const ACTOR = { ...actor, collect: collected };
  const report: ImportReport = {
    dryRun,
    ingredients: { created: 0, updated: 0, existing: 0 },
    dishes: { created: 0, updated: 0, existing: 0 },
    problems: [],
  };
  const problem = (file: ImportProblem['file'], line: number, error: unknown) =>
    report.problems.push({
      file,
      line,
      message:
        error instanceof HttpError
          ? error.issues.map((i) => i.message).join(' ') || error.message
          : error instanceof Error
            ? error.message
            : String(error),
    });

  const work = async (trx: Db) => {
    const units = new Map(
      (await trx.selectFrom('units').select(['id', 'code']).execute()).map((u) => [u.code, u.id]),
    );

    for (const row of files.ingredients
      ? table(
          files.ingredients,
          options.update ? INGREDIENT_COLUMNS : ['name', 'unit'],
          'ingredients',
        )
      : []) {
      const unitId = units.get(row.get('unit').toLowerCase());
      const parsed = IngredientInput.safeParse({
        name: row.get('name'),
        aliases: row
          .get('aliases')
          .split(';')
          .map((a) => a.trim())
          .filter(Boolean),
        defaultUnitId: unitId,
        category: row.get('category') || null,
        kind: row.get('kind').toLowerCase() || undefined,
      });
      if (!unitId) {
        problem('ingredients', row.line, new Error(`Unknown unit “${row.get('unit')}”.`));
        continue;
      }
      if (!parsed.success) {
        problem('ingredients', row.line, new Error(parsed.error.issues[0]?.message ?? 'Bad row.'));
        continue;
      }
      // The same name is "already there"; an alias that belongs to a different item is a problem.
      const names = namesOf(parsed.data.name, parsed.data.aliases);
      const clash = await nameClash(trx, names);
      if (clash && namesOf(clash.name)[0] === names[0]) {
        if (!options.update) {
          report.ingredients.existing++;
          continue;
        }
        const current = await trx
          .selectFrom('ingredients')
          .select(['name', 'aliases', 'default_unit_id', 'category', 'kind'])
          .where('id', '=', clash.id)
          .executeTakeFirstOrThrow();
        const wanted = {
          name: parsed.data.name,
          aliases: names.slice(1),
          default_unit_id: parsed.data.defaultUnitId,
          category: parsed.data.category ?? null,
          kind: parsed.data.kind ?? current.kind,
        };
        if (same(current, wanted)) {
          report.ingredients.existing++;
          continue;
        }
        try {
          await updateIngredient(trx, ACTOR, clash.id, parsed.data);
          report.ingredients.updated++;
        } catch (error) {
          if (!(error instanceof HttpError)) throw error;
          problem('ingredients', row.line, error);
        }
        continue;
      }
      try {
        // Refusals (a duplicate within the file) are checked before any write, so they leave the
        // transaction usable; anything else stops the whole import.
        await createIngredient(trx, ACTOR, parsed.data);
        report.ingredients.created++;
      } catch (error) {
        if (!(error instanceof HttpError)) throw error;
        problem('ingredients', row.line, error);
      }
    }

    const dishRows = files.dishes
      ? // With `update` every column is needed: a missing one would empty that field everywhere.
        table(
          files.dishes,
          options.update
            ? DISH_COLUMNS
            : ['dish_code', 'dish_name', 'base_pax', 'ingredient', 'quantity', 'unit'],
          'dishes',
        )
      : [];
    // Held before any dish is looked up: a dish being saved at this moment is waited for and then
    // found, never met by the insert, which would end the whole import (audit A97).
    if (dishRows.length > 0) await lockNames(trx);
    // A code in one form, as the catalogue keeps it: "ind-01" is the dish IND-01 (audit A52).
    const byCode = new Map<string, typeof dishRows>();
    for (const row of dishRows) {
      const code = row.get('dish_code').toUpperCase();
      byCode.set(code, [...(byCode.get(code) ?? []), row]);
    }
    for (const [code, rows] of byCode) {
      const first = rows[0];
      if (!first) continue;
      const exists = await trx
        .selectFrom('dishes')
        .select('id')
        .where(sql<string>`upper(code)`, '=', code)
        .executeTakeFirst();
      if (exists && !options.update) {
        report.dishes.existing++;
        continue;
      }
      let bad = false;
      const lines = [];
      for (const row of rows) {
        if (!row.get('ingredient')) continue; // a dish row with no ingredient line
        const found = await nameClash(trx, namesOf(row.get('ingredient')));
        const unitId = units.get(row.get('unit').toLowerCase());
        const quantity = numberOr(row.get('quantity'));
        if (!found)
          problem('dishes', row.line, new Error(`Unknown ingredient “${row.get('ingredient')}”.`));
        if (!unitId) problem('dishes', row.line, new Error(`Unknown unit “${row.get('unit')}”.`));
        if (!quantity)
          problem('dishes', row.line, new Error('The quantity must be a number above 0.'));
        if (!found || !unitId || !quantity) {
          bad = true;
          continue;
        }
        lines.push({
          ingredientId: found.id,
          quantity,
          unitId,
          miseEnPlace: row.get('mise_en_place') || null,
        });
      }
      const portionUnit = first.get('portion_unit').toLowerCase();
      const parsed = DishInput.safeParse({
        code,
        name: first.get('dish_name'),
        basePax: numberOr(first.get('base_pax')),
        cookingTimeMin: numberOr(first.get('cooking_time_min')),
        temperatureC: numberOr(first.get('temperature_c')),
        portionSize: numberOr(first.get('portion_size')),
        portionUnitId: portionUnit ? (units.get(portionUnit) ?? 'unknown') : null,
        kind: first.get('kind').toLowerCase() || undefined,
        lines,
      });
      if (!parsed.success) {
        for (const issue of parsed.error.issues)
          problem('dishes', first.line, new Error(`${issue.path.join('.')}: ${issue.message}`));
        continue;
      }
      if (bad) continue; // a dish with a bad line is not created half-made
      try {
        if (exists) {
          const now = await dishView(trx, exists.id);
          if (!now) throw new Error('The dish disappeared during the import.');
          // A kind is kept: a row that says otherwise is a problem, not a silent skip.
          if (parsed.data.kind && parsed.data.kind !== now.kind) {
            problem(
              'dishes',
              first.line,
              new Error(`“${now.name}” is a ${now.kind}: its kind cannot change.`),
            );
            continue;
          }
          if (same(shape(now), shape(parsed.data))) {
            report.dishes.existing++;
            continue;
          }
          await saveDish(trx, ACTOR, parsed.data, exists.id);
          report.dishes.updated++;
        } else {
          await saveDish(trx, ACTOR, parsed.data);
          report.dishes.created++;
        }
      } catch (error) {
        if (!(error instanceof HttpError)) throw error;
        problem('dishes', first.line, error);
      }
    }

    if (dryRun) throw new RolledBack();
    collected.push({
      ...actor,
      action: 'catalogue.imported',
      entityType: 'tenant',
      after: {
        ingredients: report.ingredients.created,
        dishes: report.dishes.created,
        updated: report.ingredients.updated + report.dishes.updated,
        problems: report.problems.length,
      },
    });
    await writeAudits(trx, collected);
  };

  let failed = false;
  try {
    await db.transaction().execute(work);
  } catch (error) {
    if (!(error instanceof RolledBack)) {
      failed = true;
      throw error;
    }
  } finally {
    // Bookkeeping survives a dry run's rollback: written outside the import's transaction.
    await db
      .insertInto('import_runs')
      .values({
        kind: 'catalogue',
        file_sha256: createHash('sha256')
          .update(files.ingredients ?? '')
          .update('\n--\n')
          .update(files.dishes ?? '')
          .digest(),
        status: failed ? 'failed' : dryRun ? 'dry_run' : 'done',
        stats: { ingredients: report.ingredients, dishes: report.dishes },
        started_by: startedBy,
        errors: JSON.stringify(report.problems.slice(0, 500)),
      })
      .execute();
  }
  return report;
}
