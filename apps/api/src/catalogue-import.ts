// The catalogue bulk import (J2.6), run from the super-admin CLI inside the college's tenant
// context. It validates every row, offers a dry run (everything is done, then rolled back), and is
// idempotent: an ingredient or dish that is already there is left alone.
//
// Ingredients file columns: name, aliases (separated by ;), unit, category
// Dishes file columns, one row per ingredient line: dish_code, dish_name, base_pax,
//   cooking_time_min, temperature_c, portion_size, portion_unit, ingredient, quantity, unit,
//   mise_en_place. The dish's own details are read from its first row.
import { createHash } from 'node:crypto';
import { writeAudit, type Db } from '@praxis/db';
import {
  createIngredient,
  DishInput,
  IngredientInput,
  nameClash,
  namesOf,
  saveDish,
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
  ingredients: { created: number; existing: number };
  dishes: { created: number; existing: number };
  problems: ImportProblem[];
}

const ACTOR = { actorKind: 'platform' } as const;

/** Rows as objects keyed by the header names, each with its spreadsheet row number. */
function table(csv: string, required: string[], file: ImportProblem['file']) {
  const [first, ...records] = parseCsv(csv);
  const header = (first?.cells ?? []).map((h) => h.trim().toLowerCase().replaceAll(' ', '_'));
  const missing = required.filter((c) => !header.includes(c));
  if (missing.length > 0)
    throw new Error(
      `The ${file} file needs these columns in its first row: ${missing.join(', ')}.`,
    );
  return records.map((r) => ({
    line: r.line,
    get: (column: string) => (r.cells[header.indexOf(column)] ?? '').trim(),
  }));
}

const numberOr = (text: string): number | null | undefined =>
  text === '' ? null : Number.isFinite(Number(text)) ? Number(text) : undefined;

class RolledBack extends Error {}

export async function importCatalogue(
  db: Db,
  files: { ingredients?: string; dishes?: string },
  dryRun: boolean,
): Promise<ImportReport> {
  const report: ImportReport = {
    dryRun,
    ingredients: { created: 0, existing: 0 },
    dishes: { created: 0, existing: 0 },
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
      ? table(files.ingredients, ['name', 'unit'], 'ingredients')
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
        report.ingredients.existing++;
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
      ? table(files.dishes, ['dish_code', 'dish_name', 'base_pax'], 'dishes')
      : [];
    const byCode = new Map<string, typeof dishRows>();
    for (const row of dishRows) {
      const code = row.get('dish_code');
      byCode.set(code, [...(byCode.get(code) ?? []), row]);
    }
    for (const [code, rows] of byCode) {
      const first = rows[0];
      if (!first) continue;
      const exists = await trx
        .selectFrom('dishes')
        .select('id')
        .where('code', '=', code)
        .executeTakeFirst();
      if (exists) {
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
        lines,
      });
      if (!parsed.success) {
        for (const issue of parsed.error.issues)
          problem('dishes', first.line, new Error(`${issue.path.join('.')}: ${issue.message}`));
        continue;
      }
      if (bad) continue; // a dish with a bad line is not created half-made
      try {
        await saveDish(trx, ACTOR, parsed.data);
        report.dishes.created++;
      } catch (error) {
        if (!(error instanceof HttpError)) throw error;
        problem('dishes', first.line, error);
      }
    }

    await writeAudit(trx, {
      ...ACTOR,
      action: 'catalogue.imported',
      entityType: 'tenant',
      after: {
        ingredients: report.ingredients.created,
        dishes: report.dishes.created,
        problems: report.problems.length,
      },
    });
    if (dryRun) throw new RolledBack();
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
        errors: JSON.stringify(report.problems.slice(0, 500)),
      })
      .execute();
  }
  return report;
}
