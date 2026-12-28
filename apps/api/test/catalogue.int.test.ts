// Journey J2, the catalogue (SPEC.md section 5), through the API and the bulk import.
import { randomBytes } from 'node:crypto';
import { runWithTenant, verifyAuditChain } from '@praxis/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { importCatalogue } from '../src/catalogue-import.ts';
import { DishInput, lockNames, saveDish } from '../src/catalogue.ts';
import {
  closeDbs,
  db,
  newCollege,
  newPerson,
  platformDb,
  signIn,
  startApp,
  strongSession,
  type College,
  type Person,
  type TestApp,
} from './helpers.ts';

let app: TestApp;
let a: College;
let b: College;
let principal: Person;
let boss: string;
let units: Record<string, string>;

const call = (method: 'GET' | 'POST' | 'PATCH', url: string, cookie: string, payload?: object) =>
  app.inject(a.host, { method, url, cookie, ...(payload ? { payload } : {}) });

const tag = () => randomBytes(4).toString('hex');
/** The version of a dish a save is made from (audit A23). */
const versionOf = async (id: string) =>
  (await call('GET', `/api/catalogue/dishes/${id}`, boss)).json<{ updatedAt: string }>().updatedAt;

const auditActions = (entityId: string) =>
  runWithTenant(a.id, () =>
    db
      .selectFrom('audit_log')
      .select('action')
      .where('entity_id', '=', entityId)
      .orderBy('seq')
      .execute()
      .then((rows) => rows.map((r) => r.action)),
  );

async function addIngredient(name: string, aliases: string[] = [], unit = 'g') {
  const response = await call('POST', '/api/catalogue/ingredients', boss, {
    name,
    aliases,
    defaultUnitId: units[unit],
  });
  return { response, id: response.json<{ id?: string }>().id ?? '' };
}

beforeAll(async () => {
  app = await startApp();
  [a, b] = await Promise.all([newCollege(), newCollege()]);
  principal = await newPerson(a, 'principal');
  boss = await strongSession(app, a, principal);
  const listed = (await call('GET', '/api/catalogue/units', boss)).json<
    { id: string; code: string }[]
  >();
  units = Object.fromEntries(listed.map((u) => [u.code, u.id]));
});
afterAll(async () => {
  await app.close();
  await closeDbs();
});

describe('J2.1: ingredients', () => {
  it('gives a new college the default units', () => {
    expect(Object.keys(units)).toEqual(expect.arrayContaining(['g', 'kg', 'ml', 'l', 'tsp', 'pc']));
  });

  it('adds an ingredient with aliases and finds it by any alias, whatever the case', async () => {
    const name = `Cumin seeds ${tag()}`;
    const alias = `jeera-${tag()}`;
    const { response, id } = await addIngredient(name, [alias.toUpperCase(), ' zeera  whole ']);
    expect(response.statusCode).toBe(200);
    const found = (
      await call('GET', `/api/catalogue/ingredients?q=${alias.slice(0, 9)}`, boss)
    ).json<{ id: string; name: string; aliases: string[] }[]>();
    expect(found).toEqual([expect.objectContaining({ id, name, aliases: [alias, 'zeera whole'] })]);
    expect(await auditActions(id)).toEqual(['ingredient.created']);
  });

  it('refuses a duplicate name or alias, ignoring case, and names the existing item', async () => {
    const name = `Turmeric ${tag()}`;
    const alias = `haldi-${tag()}`;
    await addIngredient(name, [alias]);
    const sameName = await addIngredient(`  ${name.toUpperCase()} `);
    expect(sameName.response.statusCode).toBe(409);
    expect(sameName.response.json().message).toContain(name);
    // Under a different name, but using the alias; and the other way round.
    const sameAlias = await addIngredient(`Yellow root ${tag()}`, [alias.toUpperCase()]);
    expect(sameAlias.response.json()).toMatchObject({ error: 'duplicate' });
    const aliasAsName = await addIngredient(alias);
    expect(aliasAsName.response.json().message).toContain(name);
  });

  it('lets two people add the same new name at once only once', async () => {
    const name = `Race ${tag()}`;
    const both = await Promise.all([addIngredient(name), addIngredient(name.toLowerCase())]);
    expect(both.map((r) => r.response.statusCode).toSorted((x, y) => x - y)).toEqual([200, 409]);
  });
});

describe('J2.2 to J2.5: dishes', () => {
  it('adds a dish with its default lines, edits it, and archives an ingredient it uses', async () => {
    const rice = await addIngredient(`Basmati rice ${tag()}`);
    const ghee = await addIngredient(`Ghee ${tag()}`, [], 'ml');
    const code = `JR-${tag()}`;
    const dish = {
      code,
      name: 'Jeera rice',
      basePax: 4,
      cookingTimeMin: 25,
      temperatureC: 100,
      portionSize: 150,
      portionUnitId: units.g,
      lines: [
        { ingredientId: rice.id, quantity: 250, unitId: units.g, miseEnPlace: 'washed, soaked' },
        { ingredientId: ghee.id, quantity: 30, unitId: units.ml },
      ],
    };
    const made = await call('POST', '/api/catalogue/dishes', boss, dish);
    expect(made.statusCode).toBe(200);
    const { id } = made.json<{ id: string }>();
    const read = (await call('GET', `/api/catalogue/dishes/${id}`, boss)).json();
    expect(read).toMatchObject({
      // Kept in capitals (audit A52).
      code: code.toUpperCase(),
      basePax: 4,
      portionSize: 150,
      lines: [
        { ingredientId: rice.id, quantity: 250, unitCode: 'g', miseEnPlace: 'washed, soaked' },
        { ingredientId: ghee.id, quantity: 30, unitCode: 'ml', miseEnPlace: null },
      ],
    });
    expect((await call('POST', '/api/catalogue/dishes', boss, dish)).json().issues).toEqual([
      { path: 'code', message: 'A dish already has this code.' },
    ]);

    // Archiving an ingredient keeps it in the dish, hides it from the list, and refuses it for a
    // new dish (J2.5). Nothing is ever deleted.
    const archived = await call('POST', `/api/catalogue/ingredients/${ghee.id}/status`, boss, {
      status: 'archived',
    });
    expect(archived.statusCode).toBe(200);
    const listed = (await call('GET', '/api/catalogue/ingredients', boss)).json<{ id: string }[]>();
    expect(listed.map((i) => i.id)).not.toContain(ghee.id);
    const kept = (await call('GET', `/api/catalogue/dishes/${id}`, boss)).json<{
      lines: { ingredientId: string; ingredientArchived: boolean }[];
    }>();
    expect(kept.lines[1]).toMatchObject({ ingredientId: ghee.id, ingredientArchived: true });
    // Saving the dish again with the archived line still works; a new dish cannot use it.
    const edited = await call('PATCH', `/api/catalogue/dishes/${id}`, boss, {
      ...dish,
      basePax: 6,
      updatedAt: await versionOf(id),
    });
    expect(edited.statusCode).toBe(200);
    const fresh = await call('POST', '/api/catalogue/dishes', boss, {
      ...dish,
      code: `N-${tag()}`,
    });
    expect(fresh.json().issues).toEqual([
      { path: 'lines.1.ingredientId', message: 'This ingredient is archived.' },
    ]);
    expect(await auditActions(id)).toEqual(['dish.created', 'dish.updated']);
    expect(await auditActions(ghee.id)).toEqual(['ingredient.created', 'ingredient.archived']);
  });

  it("refuses another college's ingredient or unit in a dish", async () => {
    const theirs = await runWithTenant(b.id, async () => {
      const unit = await db
        .selectFrom('units')
        .select('id')
        .where('code', '=', 'g')
        .executeTakeFirstOrThrow();
      const ingredient = await db
        .insertInto('ingredients')
        .values({ name: 'Theirs', normalized_name: `theirs ${tag()}`, default_unit_id: unit.id })
        .returning('id')
        .executeTakeFirstOrThrow();
      return { unitId: unit.id, ingredientId: ingredient.id };
    });
    const made = await call('POST', '/api/catalogue/dishes', boss, {
      code: `X-${tag()}`,
      name: 'Cross-college',
      basePax: 2,
      lines: [{ ingredientId: theirs.ingredientId, quantity: 1, unitId: theirs.unitId }],
    });
    expect(made.statusCode).toBe(409);
    expect(made.json().issues.map((i: { path: string }) => i.path)).toEqual([
      'lines.0.ingredientId',
      'lines.0.unitId',
    ]);
  });
});

describe('J2.5: archiving', () => {
  it('records each archive and restore in the status history', async () => {
    const { id } = await addIngredient(`Saffron ${tag()}`);
    const set = (status: string) =>
      call('POST', `/api/catalogue/ingredients/${id}/status`, boss, { status });
    expect((await set('archived')).statusCode).toBe(200);
    expect((await set('active')).statusCode).toBe(200);
    expect((await set('active')).statusCode).toBe(200); // no change, no new entry
    const events = await runWithTenant(a.id, () =>
      db
        .selectFrom('status_events')
        .select(['entity_type', 'from_status', 'to_status', 'actor_id'])
        .where('entity_id', '=', id)
        .orderBy('at')
        .execute(),
    );
    expect(events).toEqual([
      {
        entity_type: 'ingredient',
        from_status: 'active',
        to_status: 'archived',
        actor_id: principal.id,
      },
      {
        entity_type: 'ingredient',
        from_status: 'archived',
        to_status: 'active',
        actor_id: principal.id,
      },
    ]);
    expect(await auditActions(id)).toEqual([
      'ingredient.created',
      'ingredient.archived',
      'ingredient.restored',
    ]);
  });
});

describe('values the columns cannot hold', () => {
  it('refuses them with the field named, rather than failing', async () => {
    // Ten characters typed, 180 once normalised.
    const long = await addIngredient('ﷺ'.repeat(10));
    expect(long.response.statusCode).toBe(400);
    expect(long.response.json().issues[0].path).toBe('name');
    const { id: salt } = await addIngredient(`Salt ${tag()}`);
    const dish = (overrides: object) =>
      call('POST', '/api/catalogue/dishes', boss, {
        code: `L-${tag()}`,
        name: 'Limits',
        basePax: 2,
        lines: [{ ingredientId: salt, quantity: 1, unitId: units.g }],
        ...overrides,
      });
    const tiny = await dish({ lines: [{ ingredientId: salt, quantity: 0.0004, unitId: units.g }] });
    expect(tiny.statusCode).toBe(400);
    expect(tiny.json().issues[0].path).toBe('lines.0.quantity');
    // In plain words, not the validator's (16f acceptance).
    expect(tiny.json().issues[0].message).toBe('Give a quantity above zero.');
    const portion = await dish({ portionSize: 0.004, portionUnitId: units.g });
    expect(portion.statusCode).toBe(400);
    expect(portion.json().issues[0].path).toBe('portionSize');
  });
});

describe('J2.3: who may edit', () => {
  it('lets everyone read; only the principal, or a professor with the grant, edit', async () => {
    const student = await newPerson(a, 'student');
    const professor = await newPerson(a, 'professor');
    const pupil = (await signIn(app, a, student)).cookie;
    const teacher = await strongSession(app, a, professor);
    const attempt = (cookie: string) =>
      call('POST', '/api/catalogue/ingredients', cookie, {
        name: `Salt ${tag()}`,
        defaultUnitId: units.g,
      });
    expect((await call('GET', '/api/catalogue/ingredients', pupil)).statusCode).toBe(200);
    expect((await attempt(pupil)).statusCode).toBe(403);
    // Professors edit the catalogue by default (Kishan, 14 Dec 2026), unless taken away.
    expect((await attempt(teacher)).statusCode).toBe(200);
    await call('POST', `/api/people/${professor.id}/grants`, boss, {
      permission: 'catalogue.edit',
      effect: 'deny',
    });
    expect((await attempt(teacher)).statusCode).toBe(403);
  });
});

describe('J2.6: bulk import', () => {
  it('validates, offers a dry run, and creates nothing the second time', async () => {
    const t = tag();
    const ingredients = [
      'name,aliases,unit,category',
      `Onion ${t},pyaz ${t};kanda ${t},g,vegetable`,
      `Oil ${t},,ml,`,
      `Bad unit ${t},,handful,`,
    ].join('\n');
    const dishes = [
      'dish_code,dish_name,base_pax,cooking_time_min,ingredient,quantity,unit,mise_en_place',
      `ON-${t},Fried onion,4,10,PYAZ ${t},200,g,sliced`,
      `ON-${t},,,,Oil ${t},50,ml,`,
      `BAD-${t},Broken dish,2,,Unknown thing ${t},1,g,`,
      // Not a number, and smaller than the column holds: reported, never dropped or a crash.
      `TIME-${t},Timed dish,4,25 min,Oil ${t},10,ml,`,
      `TINY-${t},Tiny dish,2,,Oil ${t},0.0004,ml,`,
    ].join('\n');
    const counts = () =>
      runWithTenant(a.id, async () => ({
        ingredients: (
          await db.selectFrom('ingredients').select('id').where('name', 'like', `% ${t}`).execute()
        ).length,
        dishes: (
          await db
            .selectFrom('dishes')
            .select('id')
            .where('code', 'like', `%-${t.toUpperCase()}`)
            .execute()
        ).length,
      }));
    const run = (dryRun: boolean) =>
      runWithTenant(a.id, () => importCatalogue(db, { ingredients, dishes }, dryRun));

    const dry = await run(true);
    expect(dry).toMatchObject({
      ingredients: { created: 2, existing: 0 },
      dishes: { created: 1, existing: 0 },
    });
    expect(dry.problems).toEqual([
      { file: 'ingredients', line: 4, message: expect.stringContaining('Unknown unit') },
      { file: 'dishes', line: 4, message: expect.stringContaining('Unknown ingredient') },
      { file: 'dishes', line: 5, message: expect.stringContaining('cookingTimeMin') },
      { file: 'dishes', line: 6, message: expect.stringContaining('lines.0.quantity') },
    ]);
    expect(await counts()).toEqual({ ingredients: 0, dishes: 0 });

    expect(await run(false)).toMatchObject({
      ingredients: { created: 2, existing: 0 },
      dishes: { created: 1, existing: 0 },
    });
    expect(await counts()).toEqual({ ingredients: 2, dishes: 1 });
    // The dish found its ingredient through an alias, in another case.
    const second = await run(false);
    expect(second).toMatchObject({
      ingredients: { created: 0, existing: 2 },
      dishes: { created: 0, existing: 1 },
    });
    expect(await counts()).toEqual({ ingredients: 2, dishes: 1 });

    const runs = await runWithTenant(a.id, () =>
      db.selectFrom('import_runs').select('status').orderBy('id').execute(),
    );
    expect(runs.map((r) => r.status)).toEqual(['dry_run', 'done', 'done']);
  });
});

describe('the whole catalogue (found 5 Dec 2026)', () => {
  it('lists every active ingredient and dish past 2,000: a phone offline keeps them all', async () => {
    const c = await newCollege();
    const { cookie } = await signIn(app, c, await newPerson(c, 'student'));
    // Names that sort first, then one that sorts last: a cut by name would lose the last.
    const many = Array.from(
      { length: 2001 },
      (_, i) => `Aaa synthetic ${String(i).padStart(4, '0')}`,
    );
    await runWithTenant(c.id, async () => {
      const grams = await db
        .selectFrom('units')
        .select('id')
        .where('code', '=', 'g')
        .executeTakeFirstOrThrow();
      await db
        .insertInto('ingredients')
        .values(
          [...many, 'Zz last'].map((name) => ({
            name,
            normalized_name: name.toLowerCase(),
            default_unit_id: grams.id,
          })),
        )
        .execute();
      await db
        .insertInto('dishes')
        .values([...many, 'Zz last'].map((name, i) => ({ code: `S-${i}`, name, base_pax: 4 })))
        .execute();
    });
    for (const list of ['ingredients', 'dishes']) {
      const found = await app.inject(c.host, {
        method: 'GET',
        url: `/api/catalogue/${list}`,
        cookie,
      });
      const names = found.json<{ name: string }[]>().map((item) => item.name);
      expect(names).toHaveLength(2002);
      expect(names.at(-1)).toBe('Zz last');
    }
  });
});

describe('the catalogue in Excel (Kishan, 9 Dec 2026)', () => {
  type Report = {
    ingredients: { created: number; updated: number; existing: number };
    dishes: { created: number; updated: number; existing: number };
    problems: { file: string; line: number; message: string }[];
  };
  type Export = {
    ingredients: {
      name: string;
      aliases: string[];
      unit: string;
      category: string | null;
      kind: string;
    }[];
    dishes: {
      code: string;
      name: string;
      basePax: number;
      cookingTimeMin: number | null;
      temperatureC: number | null;
      portionSize: number | null;
      portionUnit: string | null;
      kind: string;
      lines: { ingredient: string; quantity: number; unit: string; miseEnPlace: string | null }[];
    }[];
  };
  // What the screen sends after reading the workbook: each sheet as CSV text.
  const asCsv = (exported: Export, only: (name: string) => boolean) => ({
    ingredients: [
      'Name,Aliases,Unit,Category',
      ...exported.ingredients
        .filter((i) => only(i.name))
        .map((i) => [i.name, i.aliases.join(';'), i.unit, i.category ?? ''].join(',')),
    ].join('\n'),
    dishes: [
      'Dish code,Dish name,Base pax,Cooking time min,Temperature C,Portion size,Portion unit,Ingredient,Quantity,Unit,Mise en place',
      ...exported.dishes
        .filter((d) => only(d.name))
        .flatMap((d) =>
          d.lines.map((l, n) =>
            [
              d.code,
              n === 0 ? d.name : '',
              n === 0 ? d.basePax : '',
              n === 0 ? (d.cookingTimeMin ?? '') : '',
              n === 0 ? (d.temperatureC ?? '') : '',
              n === 0 ? (d.portionSize ?? '') : '',
              n === 0 ? (d.portionUnit ?? '') : '',
              l.ingredient,
              l.quantity,
              l.unit,
              l.miseEnPlace ?? '',
            ].join(','),
          ),
        ),
    ].join('\n'),
  });

  it('checks, imports, exports, and brings edited rows back in line only when asked', async () => {
    const t = tag();
    const files = {
      ingredients: [
        'Name,Aliases,Unit,Category',
        `Rice ${t},chawal ${t},g,grain`,
        `Ghee ${t},,ml,dairy`,
      ].join('\n'),
      dishes: [
        'Dish code,Dish name,Base pax,Cooking time min,Temperature C,Portion size,Portion unit,Ingredient,Quantity,Unit,Mise en place',
        `JR-${t},Jeera rice ${t},4,20,,150,g,Chawal ${t},300,g,washed`,
        `JR-${t},,,,,,,Ghee ${t},20,ml,`,
      ].join('\n'),
    };

    const checked = await call('POST', '/api/catalogue/import/check', boss, {
      ...files,
      update: false,
    });
    expect(checked.statusCode).toBe(200);
    expect(checked.json<Report>()).toMatchObject({
      ingredients: { created: 2, updated: 0, existing: 0 },
      dishes: { created: 1, updated: 0, existing: 0 },
      problems: [],
    });
    const done = await call('POST', '/api/catalogue/import', boss, { ...files, update: false });
    expect(done.statusCode).toBe(200);
    expect(done.json<Report>().dishes.created).toBe(1);

    // The export holds what was imported, in the same columns, so it goes back in unchanged.
    const exported = (await call('GET', '/api/catalogue/export', boss)).json<Export>();
    const rice = exported.dishes.find((d) => d.code === `JR-${t.toUpperCase()}`);
    expect(rice).toEqual({
      code: `JR-${t.toUpperCase()}`,
      name: `Jeera rice ${t}`,
      basePax: 4,
      cookingTimeMin: 20,
      temperatureC: null,
      portionSize: 150,
      portionUnit: 'g',
      kind: 'dish',
      lines: [
        { ingredient: `Rice ${t}`, quantity: 300, unit: 'g', miseEnPlace: 'washed' },
        { ingredient: `Ghee ${t}`, quantity: 20, unit: 'ml', miseEnPlace: null },
      ],
    });
    const mine = (name: string) => name.endsWith(t);
    const again = await call('POST', '/api/catalogue/import/check', boss, {
      ...asCsv(exported, mine),
      update: true,
    });
    expect(again.json<Report>()).toMatchObject({
      ingredients: { created: 0, updated: 0, existing: 2 },
      dishes: { created: 0, updated: 0, existing: 1 },
      problems: [],
    });

    // Next year: more rice, a new alias. Left alone without "update", brought in line with it.
    const edited: Export = {
      ingredients: exported.ingredients.map((i) =>
        i.name === `Rice ${t}` ? { ...i, aliases: [...i.aliases, `basmati ${t}`] } : i,
      ),
      dishes: exported.dishes.map((d) =>
        d.code === `JR-${t.toUpperCase()}`
          ? { ...d, basePax: 8, lines: d.lines.map((l) => ({ ...l, quantity: l.quantity * 2 })) }
          : d,
      ),
    };
    const leftAlone = await call('POST', '/api/catalogue/import', boss, {
      ...asCsv(edited, mine),
      update: false,
    });
    expect(leftAlone.json<Report>()).toMatchObject({
      ingredients: { created: 0, updated: 0, existing: 2 },
      dishes: { created: 0, updated: 0, existing: 1 },
    });
    const updated = await call('POST', '/api/catalogue/import', boss, {
      ...asCsv(edited, mine),
      update: true,
    });
    expect(updated.json<Report>()).toMatchObject({
      ingredients: { created: 0, updated: 1, existing: 1 },
      dishes: { created: 0, updated: 1, existing: 0 },
      problems: [],
    });
    const after = (await call('GET', '/api/catalogue/export', boss)).json<Export>();
    expect(after.dishes.find((d) => d.code === `JR-${t.toUpperCase()}`)).toMatchObject({
      basePax: 8,
      lines: [{ quantity: 600 }, { quantity: 40 }],
    });
    expect(after.ingredients.find((i) => i.name === `Rice ${t}`)?.aliases).toEqual([
      `chawal ${t}`,
      `basmati ${t}`,
    ]);
    // Each change is audited as if made on the screen, by the person who imported.
    const dishId = (await call('GET', `/api/catalogue/dishes?q=JR-${t}`, boss)).json<
      { id: string }[]
    >()[0]?.id;
    expect(await auditActions(dishId ?? '')).toEqual(['dish.created', 'dish.updated']);
  });

  it('refuses a file without its columns, plainly, and keeps another college out', async () => {
    const missing = await call('POST', '/api/catalogue/import/check', boss, {
      ingredients: 'Title,Unit\nSalt,g',
      update: false,
    });
    expect(missing.statusCode).toBe(400);
    expect(missing.json<{ message: string }>().message).toContain('name');

    // College B has its own ingredient; A's export never shows it.
    const other = await strongSession(app, b, await newPerson(b, 'principal'));
    const theirName = `Saffron ${tag()}`;
    const bUnits = (
      await app.inject(b.host, { method: 'GET', url: '/api/catalogue/units', cookie: other })
    ).json<{ id: string; code: string }[]>();
    const added = await app.inject(b.host, {
      method: 'POST',
      url: '/api/catalogue/ingredients',
      cookie: other,
      payload: { name: theirName, defaultUnitId: bUnits.find((u) => u.code === 'g')?.id },
    });
    expect(added.statusCode).toBe(200);
    const exportOf = async (host: string, cookie: string) =>
      (await app.inject(host, { method: 'GET', url: '/api/catalogue/export', cookie }))
        .json<Export>()
        .ingredients.map((i) => i.name);
    expect(await exportOf(b.host, other)).toContain(theirName);
    expect(await exportOf(a.host, boss)).not.toContain(theirName);
  });

  // Review of 0B-o, round 1.
  it('in update mode, refuses a sheet missing a column rather than emptying that field', async () => {
    const t = tag();
    await call('POST', '/api/catalogue/import', boss, {
      ingredients: `Name,Aliases,Unit,Category
Lentils ${t},dal ${t},g,pulse`,
      dishes: [
        'Dish code,Dish name,Base pax,Cooking time min,Temperature C,Portion size,Portion unit,Ingredient,Quantity,Unit,Mise en place',
        `DAL-${t},Dal ${t},4,30,,,,Lentils ${t},250,g,washed`,
      ].join('\n'),
      update: false,
    });
    // An AI tool left out the Ingredient column, and Aliases: both named, nothing changed.
    const partial = await call('POST', '/api/catalogue/import', boss, {
      ingredients: `Name,Unit,Category
Lentils ${t},g,pulse`,
      dishes: `Dish code,Dish name,Base pax,Quantity,Unit
DAL-${t},Dal ${t},6,250,g`,
      update: true,
    });
    expect(partial.statusCode).toBe(400);
    expect(partial.json<{ message: string }>().message).toContain('aliases');
    const dishesOnly = await call('POST', '/api/catalogue/import/check', boss, {
      dishes: `Dish code,Dish name,Base pax,Quantity,Unit
DAL-${t},Dal ${t},6,250,g`,
      update: false,
    });
    expect(dishesOnly.statusCode).toBe(400);
    expect(dishesOnly.json<{ message: string }>().message).toContain('ingredient');
    const after = (await call('GET', '/api/catalogue/export', boss)).json<Export>();
    expect(after.dishes.find((d) => d.code === `DAL-${t.toUpperCase()}`)).toMatchObject({
      basePax: 4,
      lines: [{ ingredient: `Lentils ${t}`, quantity: 250, miseEnPlace: 'washed' }],
    });
    expect(after.ingredients.find((i) => i.name === `Lentils ${t}`)?.aliases).toEqual([`dal ${t}`]);
  });

  it('counts a value the database rounds as unchanged, and applies a change of case', async () => {
    const t = tag();
    const header =
      'Dish code,Dish name,Base pax,Cooking time min,Temperature C,Portion size,Portion unit,Ingredient,Quantity,Unit,Mise en place';
    // What a formula such as =0.1*3 gives.
    const dish = `${header}
TEA-${t},Tea ${t},2,,,0.333333,cup,Tea leaves ${t},0.30000000000000004,g,`;
    const ingredients = `Name,Aliases,Unit,Category
Tea leaves ${t},,g,`;
    await call('POST', '/api/catalogue/import', boss, { ingredients, dishes: dish, update: false });
    const again = await call('POST', '/api/catalogue/import/check', boss, {
      ingredients,
      dishes: dish,
      update: true,
    });
    expect(again.json<Report>()).toMatchObject({
      ingredients: { updated: 0, existing: 1 },
      dishes: { updated: 0, existing: 1 },
    });
    const renamed = await call('POST', '/api/catalogue/import', boss, {
      ingredients: `Name,Aliases,Unit,Category
TEA LEAVES ${t},,g,`,
      update: true,
    });
    expect(renamed.json<Report>().ingredients).toEqual({ created: 0, updated: 1, existing: 0 });
    const names = (await call('GET', '/api/catalogue/export', boss))
      .json<Export>()
      .ingredients.map((i) => i.name);
    expect(names).toContain(`TEA LEAVES ${t}`);
  });

  it('writes no audit entry for a check, and keeps the audit chain whole after an import', async () => {
    const t = tag();
    const entries = () =>
      runWithTenant(a.id, async () =>
        Number(
          (
            await db
              .selectFrom('audit_log')
              .select((eb) => eb.fn.countAll<string>().as('n'))
              .executeTakeFirstOrThrow()
          ).n,
        ),
      );
    const files = {
      ingredients: `Name,Aliases,Unit,Category
Mace ${t},,g,spice
Nutmeg ${t},jaiphal ${t},g,spice`,
      update: false,
    };
    const before = await entries();
    expect((await call('POST', '/api/catalogue/import/check', boss, files)).statusCode).toBe(200);
    expect(await entries()).toBe(before);
    expect((await call('POST', '/api/catalogue/import', boss, files)).statusCode).toBe(200);
    // Two ingredient.created entries and the import's own, written together at the end.
    expect(await entries()).toBe(before + 3);
    const check = await runWithTenant(a.id, () =>
      db.transaction().execute((trx) => verifyAuditChain(trx)),
    );
    expect(check.brokenAt).toBeNull();
  });

  it('lets only editors import, and the import itself needs a fresh passkey or code', async () => {
    const files = { ingredients: `Name,Unit\nCardamom ${tag()},g`, update: false };
    const pupil = (await signIn(app, a, await newPerson(a, 'student'))).cookie;
    expect((await call('POST', '/api/catalogue/import/check', pupil, files)).statusCode).toBe(403);
    expect((await call('POST', '/api/catalogue/import', pupil, files)).statusCode).toBe(403);
    // An editor whose passkey or code was checked over 10 minutes ago may check, not import.
    const professor = await newPerson(a, 'professor');
    const stale = await strongSession(app, a, professor);
    await call('POST', `/api/people/${professor.id}/grants`, boss, {
      permission: 'catalogue.edit',
      effect: 'allow',
    });
    await platformDb
      .updateTable('auth_sessions')
      .set({ last_strong_auth_at: new Date(Date.now() - 11 * 60_000) })
      .where('user_id', '=', professor.id)
      .execute();
    expect((await call('POST', '/api/catalogue/import/check', stale, files)).statusCode).toBe(200);
    const unconfirmed = await call('POST', '/api/catalogue/import', stale, files);
    expect(unconfirmed.statusCode).toBe(403);
    expect(unconfirmed.json<{ error: string }>().error).toBe('recent_check_required');
  });
});

describe('Phase 15c: recipes', () => {
  interface Course {
    id: string;
    key: string | null;
    name: string;
    parentId: string | null;
    isOffered: boolean;
  }
  interface Summary {
    id: string;
    recipe: string;
    unrated: number;
    courseId: string | null;
  }
  const courses = async () => (await call('GET', '/api/catalogue/courses', boss)).json<Course[]>();
  const summary = async (id: string) =>
    (await call('GET', '/api/catalogue/dishes?archived=include', boss))
      .json<Summary[]>()
      .find((d) => d.id === id);

  it('gives a new college the Indian courses in serving order, alcoholic beverages not offered', async () => {
    const list = await courses();
    expect(list.map((c) => c.key)).toEqual([
      'appetiser',
      'soup',
      'salad',
      'pickle',
      'papad',
      'raitha',
      'starter',
      'indian_breads',
      'main_veg',
      'main_nonveg',
      'rice',
      'dal',
      'curds',
      'dessert',
      'beverages',
      'beverages_hot',
      'beverages_cold',
      'beverages_alcoholic',
      // Activities that are not cooking (ADR-0028).
      'service',
    ]);
    const beverages = list.find((c) => c.key === 'beverages');
    expect(list.filter((c) => c.parentId === beverages?.id).map((c) => c.key)).toEqual([
      'beverages_hot',
      'beverages_cold',
      'beverages_alcoholic',
    ]);
    expect(list.find((c) => c.key === 'beverages_alcoholic')?.isOffered).toBe(false);
    expect(list.filter((c) => !c.isOffered)).toHaveLength(1);
  });

  it('keeps a course, a method and a preparation time; says what a recipe lacks; keeps every version', async () => {
    const soup = (await courses()).find((c) => c.key === 'soup');
    const tomato = await addIngredient(`Tomato ${tag()}`);
    const cream = await addIngredient(`Cream ${tag()}`, [], 'ml');
    const lines = [
      { ingredientId: tomato.id, quantity: 1000, unitId: units.g },
      { ingredientId: cream.id, quantity: 100, unitId: units.ml },
    ];
    const created = await call('POST', '/api/catalogue/dishes', boss, {
      code: `CT-${tag()}`,
      name: `Cream of tomato ${tag()}`,
      basePax: 10,
      courseId: soup?.id,
      prepTimeMin: 20,
      lines: [],
    });
    expect(created.statusCode).toBe(200);
    const { id } = created.json<{ id: string }>();
    expect(await summary(id)).toMatchObject({ recipe: 'no_lines', courseId: soup?.id });
    const base = { code: `CT-${tag()}`, name: `Cream of tomato ${tag()}`, basePax: 10, lines };
    expect(
      (
        await call('PATCH', `/api/catalogue/dishes/${id}`, boss, {
          ...base,
          updatedAt: await versionOf(id),
        })
      ).statusCode,
    ).toBe(200);
    // Saved without a course or method (as the Excel import does): what the dish had stays.
    expect(await summary(id)).toMatchObject({
      recipe: 'no_method',
      courseId: soup?.id,
      unrated: 2,
    });
    const method = 'Roast the tomatoes. Blend, strain, finish with cream.';
    expect(
      (
        await call('PATCH', `/api/catalogue/dishes/${id}`, boss, {
          ...base,
          method,
          updatedAt: await versionOf(id),
        })
      ).statusCode,
    ).toBe(200);
    await call('POST', `/api/catalogue/ingredients/${tomato.id}/rates`, boss, {
      pricePaise: 4000,
      quantity: 1,
      unitId: units.kg,
    });
    expect(await summary(id)).toMatchObject({ recipe: 'complete', unrated: 1 });
    const dish = (await call('GET', `/api/catalogue/dishes/${id}`, boss)).json<{
      method: string;
      prepTimeMin: number | null;
    }>();
    expect(dish).toMatchObject({ method, prepTimeMin: 20 });
    const history = (await call('GET', `/api/catalogue/dishes/${id}/revisions`, boss)).json<
      { by: string | null; lines: number; method: boolean }[]
    >();
    expect(history.map((h) => [h.lines, h.method])).toEqual([
      [2, true],
      [2, false],
      [0, false],
    ]);
    expect(history[0]?.by).toBeTruthy();
    // A course of another college, or none at all, is refused.
    const other = await call('PATCH', `/api/catalogue/dishes/${id}`, boss, {
      ...base,
      courseId: '00000000-0000-7000-8000-000000000000',
      updatedAt: await versionOf(id),
    });
    expect(other.statusCode).toBe(400);
  });
});

const material = async (name: string) => {
  const response = await call('POST', '/api/catalogue/ingredients', boss, {
    name,
    defaultUnitId: units.pc,
    kind: 'material',
  });
  return response.json<{ id: string }>().id;
};

describe('Phase 16b: activities and materials (Kishan, 14 Dec 2026; ADR-0028)', () => {
  it('keeps an activity with a procedure and materials, never cooked, and complete without them', async () => {
    const t = tag();
    const plate = await material(`Dinner plate ${t}`);
    const made = await call('POST', '/api/catalogue/dishes', boss, {
      kind: 'activity',
      code: `TS-${t}`,
      name: `Table setup ${t}`,
      basePax: 4,
      cookingTimeMin: 20,
      temperatureC: 180,
      method: 'Lay the cloth, then the plates one inch from the edge.',
      lines: [{ ingredientId: plate, quantity: 4, unitId: units.pc }],
    });
    expect(made.statusCode).toBe(200);
    const id = made.json<{ id: string }>().id;
    const view = (await call('GET', `/api/catalogue/dishes/${id}`, boss)).json<{
      kind: string;
      cookingTimeMin: number | null;
      temperatureC: number | null;
      lines: unknown[];
    }>();
    expect(view).toMatchObject({ kind: 'activity', cookingTimeMin: null, temperatureC: null });
    expect(view.lines).toHaveLength(1);
    // With no materials, a written procedure is enough.
    const bare = await call('POST', '/api/catalogue/dishes', boss, {
      kind: 'activity',
      code: `NF-${t}`,
      name: `Napkin fold ${t}`,
      basePax: 1,
      method: 'Fold into a bishop’s mitre.',
      lines: [],
    });
    const listed = (await call('GET', '/api/catalogue/dishes', boss)).json<
      { id: string; kind: string; recipe: string }[]
    >();
    expect(listed.find((d) => d.id === bare.json<{ id: string }>().id)).toMatchObject({
      kind: 'activity',
      recipe: 'complete',
    });
    const materials = (await call('GET', '/api/catalogue/ingredients', boss)).json<
      { id: string; kind: string }[]
    >();
    expect(materials.find((i) => i.id === plate)?.kind).toBe('material');
  });

  it('keeps ingredients for dishes and materials for activities, and a kind once set', async () => {
    const t = tag();
    const plate = await material(`Quarter plate ${t}`);
    const rice = (await addIngredient(`Rice ${t}`)).id;
    const dishWithPlate = await call('POST', '/api/catalogue/dishes', boss, {
      code: `D-${t}`,
      name: `Rice ${t}`,
      basePax: 4,
      lines: [{ ingredientId: plate, quantity: 1, unitId: units.pc }],
    });
    expect(dishWithPlate.statusCode).toBe(409);
    const activityWithRice = await call('POST', '/api/catalogue/dishes', boss, {
      kind: 'activity',
      code: `A-${t}`,
      name: `Buffet ${t}`,
      basePax: 4,
      lines: [{ ingredientId: rice, quantity: 100, unitId: units.g }],
    });
    expect(activityWithRice.statusCode).toBe(409);
    const dish = (
      await call('POST', '/api/catalogue/dishes', boss, {
        code: `K-${t}`,
        name: `Kheer ${t}`,
        basePax: 4,
        lines: [],
      })
    ).json<{ id: string }>().id;
    const changed = await call('PATCH', `/api/catalogue/dishes/${dish}`, boss, {
      kind: 'activity',
      code: `K-${t}`,
      name: `Kheer ${t}`,
      basePax: 4,
      lines: [],
      updatedAt: await versionOf(dish),
    });
    expect(changed.statusCode).toBe(409);
  });

  it('brings activities and materials in and out of Excel with their kind, and corrects a kind not yet used (J2.6, J2.10)', async () => {
    const t = tag();
    const files = {
      ingredients: ['Name,Aliases,Unit,Category,Kind', `Napkin ${t},,pc,linen,material`].join('\n'),
      dishes: [
        'Dish code,Dish name,Base pax,Cooking time min,Temperature C,Portion size,Portion unit,Ingredient,Quantity,Unit,Mise en place,Kind',
        `NF-${t},Napkin fold ${t},4,,,,,Napkin ${t},4,pc,,activity`,
      ].join('\n'),
    };
    const done = await call('POST', '/api/catalogue/import', boss, { ...files, update: false });
    expect(done.json<{ problems: unknown[] }>().problems).toEqual([]);
    const exported = (await call('GET', '/api/catalogue/export', boss)).json<{
      ingredients: { name: string; kind: string }[];
      dishes: { code: string; kind: string }[];
    }>();
    expect(exported.ingredients.find((i) => i.name === `Napkin ${t}`)?.kind).toBe('material');
    expect(exported.dishes.find((d) => d.code === `NF-${t.toUpperCase()}`)?.kind).toBe('activity');
    // The same code as a dish: a problem row, never a silent change of kind.
    const asDish = await call('POST', '/api/catalogue/import/check', boss, {
      dishes: files.dishes.replace(',activity', ',dish'),
      update: true,
    });
    expect(asDish.json<{ problems: { message: string }[] }>().problems[0]?.message).toMatch(
      /cannot change/,
    );
    // A material added as an ingredient by mistake is put right while nothing uses it.
    const wrong = (
      await call('POST', '/api/catalogue/ingredients', boss, {
        name: `Wine glass ${t}`,
        defaultUnitId: units.pc,
      })
    ).json<{ id: string }>().id;
    expect(
      (await call('PATCH', `/api/catalogue/ingredients/${wrong}`, boss, { kind: 'material' }))
        .statusCode,
    ).toBe(200);
    // Once on an activity, it stays what it is.
    await call('POST', '/api/catalogue/dishes', boss, {
      kind: 'activity',
      code: `GL-${t}`,
      name: `Glassware ${t}`,
      basePax: 4,
      lines: [{ ingredientId: wrong, quantity: 4, unitId: units.pc }],
    });
    expect(
      (await call('PATCH', `/api/catalogue/ingredients/${wrong}`, boss, { kind: 'ingredient' }))
        .statusCode,
    ).toBe(409);
  });
});

describe('Audit A52: a code in one form', () => {
  it('keeps a dish code in capitals: another case is the same dish, on the screen and in an import', async () => {
    const t = tag();
    const oil = await addIngredient(`Mustard oil ${t}`, [], 'ml');
    const dish = {
      code: `ind-${t}`,
      name: `Sarson saag ${t}`,
      basePax: 4,
      lines: [{ ingredientId: oil.id, quantity: 20, unitId: units.ml }],
    };
    const made = await call('POST', '/api/catalogue/dishes', boss, dish);
    expect(made.statusCode).toBe(200);
    const id = made.json<{ id: string }>().id;
    expect((await call('GET', `/api/catalogue/dishes/${id}`, boss)).json()).toMatchObject({
      code: `IND-${t.toUpperCase()}`,
    });
    const twin = await call('POST', '/api/catalogue/dishes', boss, {
      ...dish,
      code: `IND-${t.toUpperCase()}`,
    });
    expect(twin.statusCode).toBe(409);
    // A file with the code in small letters finds the dish: no second one.
    const report = await runWithTenant(a.id, () =>
      importCatalogue(
        db,
        {
          dishes: `dish_code,dish_name,base_pax,ingredient,quantity,unit\nind-${t},Sarson saag ${t},4,Mustard oil ${t},20,ml`,
        },
        false,
      ),
    );
    expect(report.dishes).toEqual({ created: 0, updated: 0, existing: 1 });
  });

  it('refuses a code that matches, in any case, one kept before the rule', async () => {
    // A code kept as typed before codes were in capitals, beside a twin the change of 26 Dec could
    // not put in capitals: both stay, and no third is let in.
    const t = tag();
    await runWithTenant(a.id, () =>
      db
        .insertInto('dishes')
        .values({ code: `old-${t}`, name: `Old ${t}`, base_pax: 2 })
        .execute(),
    );
    const third = await call('POST', '/api/catalogue/dishes', boss, {
      code: `OLD-${t}`,
      name: `Third ${t}`,
      basePax: 2,
      lines: [],
    });
    expect(third.statusCode).toBe(409);
  });

  it('saves a dish, programme or subject of a case-only pair kept before the rule, its code untouched (review)', async () => {
    const t = tag();
    const [low] = await runWithTenant(a.id, () =>
      db
        .insertInto('dishes')
        .values([
          { code: `pair-${t}`, name: `Low ${t}`, base_pax: 2 },
          { code: `PAIR-${t.toUpperCase()}`, name: `High ${t}`, base_pax: 2 },
        ])
        .returning('id')
        .execute(),
    );
    const dishId = low?.id ?? '';
    // The form sends the code it shows, which the API puts in capitals.
    const saved = await call('PATCH', `/api/catalogue/dishes/${dishId}`, boss, {
      code: `pair-${t}`,
      name: `Low ${t}`,
      basePax: 3,
      lines: [],
      updatedAt: await versionOf(dishId),
    });
    expect(saved.statusCode).toBe(200);
    expect((await call('GET', `/api/catalogue/dishes/${dishId}`, boss)).json()).toMatchObject({
      code: `pair-${t}`,
      basePax: 3,
    });
    // A programme and a subject of such a pair, saved with their code as shown.
    const made = await call('POST', '/api/academic/programmes', boss, {
      name: `Pair programme ${t}`,
      code: `PP-${t}`,
      durationSemesters: 4,
    });
    const programmeId = made.json<{ id: string }>().id;
    const subjects = await runWithTenant(a.id, async () => {
      await db
        .insertInto('programmes')
        .values({ name: `Twin programme ${t}`, code: `pp-${t}`, duration_semesters: 4 })
        .execute();
      return db
        .insertInto('subjects')
        .values([
          { programme_id: programmeId, semester_no: 1, code: `sb-${t}`, name: `Low ${t}` },
          {
            programme_id: programmeId,
            semester_no: 1,
            code: `SB-${t.toUpperCase()}`,
            name: `High ${t}`,
          },
        ])
        .returning('id')
        .execute();
    });
    expect(
      (
        await call('PATCH', `/api/academic/programmes/${programmeId}`, boss, {
          name: `Pair programme ${t} renamed`,
          code: `PP-${t}`,
        })
      ).statusCode,
    ).toBe(200);
    expect(
      (
        await call('PATCH', `/api/academic/subjects/${subjects[0]?.id ?? ''}`, boss, {
          name: `Low ${t} renamed`,
          code: `sb-${t}`,
        })
      ).statusCode,
    ).toBe(200);
  });

  it('puts a code kept before the rule in capitals once no other holds them, a change of case alone included (review of A52)', async () => {
    const t = tag();
    const { id } = await runWithTenant(a.id, () =>
      db
        .insertInto('programmes')
        .values({ name: `Lone ${t}`, code: `lone-${t}`, duration_semesters: 4 })
        .returning('id')
        .executeTakeFirstOrThrow(),
    );
    const save = () => call('PATCH', `/api/academic/programmes/${id}`, boss, { code: `lone-${t}` });
    expect((await save()).statusCode).toBe(200);
    const { code } = await runWithTenant(a.id, () =>
      db.selectFrom('programmes').select('code').where('id', '=', id).executeTakeFirstOrThrow(),
    );
    expect(code).toBe(`LONE-${t}`.toUpperCase());
    expect((await save()).statusCode).toBe(200);
  });

  it('keeps programme and subject codes in capitals, and refuses another case of one', async () => {
    const t = tag();
    const made = await call('POST', '/api/academic/programmes', boss, {
      name: `Diploma ${t}`,
      code: `dip-${t}`,
      durationSemesters: 4,
    });
    expect(made.statusCode).toBe(200);
    const programmeId = made.json<{ id: string }>().id;
    const again = await call('POST', '/api/academic/programmes', boss, {
      name: `Another ${t}`,
      code: `DIP-${t}`,
      durationSemesters: 4,
    });
    expect(again.statusCode).toBe(409);
    const subject = { programmeId, semesterNo: 1, code: `fp-${t}`, name: `Food production ${t}` };
    expect((await call('POST', '/api/academic/subjects', boss, subject)).statusCode).toBe(200);
    expect(
      (
        await call('POST', '/api/academic/subjects', boss, {
          ...subject,
          code: `FP-${t}`,
          name: `Twin ${t}`,
        })
      ).statusCode,
    ).toBe(409);
    const programme = (await call('GET', '/api/academic', boss))
      .json<{ programmes: { id: string; code: string; subjects: { code: string }[] }[] }>()
      .programmes.find((p) => p.id === programmeId);
    expect(programme).toMatchObject({
      code: `DIP-${t.toUpperCase()}`,
      subjects: [{ code: `FP-${t.toUpperCase()}` }],
    });
  });
});

describe('Audit A97: an import while a dish is being saved', () => {
  it('waits for the dish with a code in the file, then finds it there, instead of failing whole', async () => {
    const t = tag();
    const salt = await addIngredient(`Rock salt ${t}`);
    const held = Promise.withResolvers<void>();
    const saving = Promise.withResolvers<void>();
    // A dish saved on the screen, its transaction still open when the import comes.
    const screen = runWithTenant(a.id, () =>
      db.transaction().execute(async (trx) => {
        await saveDish(
          trx,
          { actorId: principal.id },
          DishInput.parse({
            code: `RACE-${t}`,
            name: `Race dish ${t}`,
            basePax: 2,
            lines: [{ ingredientId: salt.id, quantity: 5, unitId: units.g }],
          }),
        );
        saving.resolve();
        await held.promise;
      }),
    );
    await saving.promise;
    const importing = runWithTenant(a.id, () =>
      importCatalogue(
        db,
        {
          dishes: [
            'dish_code,dish_name,base_pax,ingredient,quantity,unit',
            `RACE-${t},Race dish ${t},2,Rock salt ${t},5,g`,
            `NEXT-${t},Next dish ${t},2,Rock salt ${t},5,g`,
          ].join('\n'),
        },
        false,
      ),
    );
    // The import reaches the dish; then the screen's save ends.
    await new Promise((done) => setTimeout(done, 500));
    held.resolve();
    await screen;
    const report = await importing;
    expect(report.dishes).toEqual({ created: 1, updated: 0, existing: 1 });
    expect(report.problems).toEqual([]);
  });

  it('refuses a file with a stray quote mark, naming its row, rather than read the rest as one cell', async () => {
    const t = tag();
    const answer = await call('POST', '/api/catalogue/import/check', boss, {
      ingredients: `Name,Unit\n"Clove ${t},g\nCinnamon ${t},g`,
      update: false,
    });
    expect(answer.statusCode).toBe(400);
    expect(answer.json<{ message: string }>().message).toMatch(/^Row 2: /);
  });
});

describe('Audit A23: two people on one recipe', () => {
  it('refuses a save made from a copy someone has changed since, and answers the new version', async () => {
    const t = tag();
    const rice = await addIngredient(`Sona rice ${t}`);
    const body = {
      code: `SR-${t}`,
      name: `Steamed rice ${t}`,
      basePax: 4,
      lines: [{ ingredientId: rice.id, quantity: 250, unitId: units.g }],
    };
    const id = (await call('POST', '/api/catalogue/dishes', boss, body)).json<{ id: string }>().id;
    const read = (await call('GET', `/api/catalogue/dishes/${id}`, boss)).json<{
      updatedAt: string;
    }>();
    // One professor corrects the quantity from the copy both opened.
    const corrected = await call('PATCH', `/api/catalogue/dishes/${id}`, boss, {
      ...body,
      lines: [{ ingredientId: rice.id, quantity: 300, unitId: units.g }],
      updatedAt: read.updatedAt,
    });
    expect(corrected.statusCode).toBe(200);
    // The other saves a typo fix from the same, older copy: refused, the correction stands.
    const stale = await call('PATCH', `/api/catalogue/dishes/${id}`, boss, {
      ...body,
      name: `Steamed rice ${t}.`,
      updatedAt: read.updatedAt,
    });
    expect(stale.statusCode).toBe(409);
    expect(stale.json<{ error: string }>().error).toBe('stale');
    expect((await call('GET', `/api/catalogue/dishes/${id}`, boss)).json()).toMatchObject({
      name: `Steamed rice ${t}`,
      lines: [{ quantity: 300 }],
    });
    // A save answers the new version, so the form that made it can save again.
    const again = await call('PATCH', `/api/catalogue/dishes/${id}`, boss, {
      ...body,
      lines: [{ ingredientId: rice.id, quantity: 300, unitId: units.g }],
      name: `Steamed rice ${t}.`,
      updatedAt: corrected.json<{ updatedAt: string }>().updatedAt,
    });
    expect(again.statusCode).toBe(200);
  });

  it('waits for an import that holds the catalogue, never locking the dish first (no deadlock)', async () => {
    const t = tag();
    const rice = await addIngredient(`Kolam rice ${t}`);
    const body = {
      code: `KR-${t}`,
      name: `Kolam rice ${t}`,
      basePax: 4,
      lines: [{ ingredientId: rice.id, quantity: 250, unitId: units.g }],
    };
    const id = (await call('POST', '/api/catalogue/dishes', boss, body)).json<{ id: string }>().id;
    const updatedAt = await versionOf(id);
    // As an import does: the catalogue's lock first, then the dish.
    const held = Promise.withResolvers<void>();
    const locked = Promise.withResolvers<void>();
    const importing = runWithTenant(a.id, () =>
      db.transaction().execute(async (trx) => {
        await lockNames(trx);
        locked.resolve();
        await held.promise;
        await trx.updateTable('dishes').set({ base_pax: 8 }).where('id', '=', id).execute();
      }),
    );
    await locked.promise;
    const saving = call('PATCH', `/api/catalogue/dishes/${id}`, boss, { ...body, updatedAt });
    await new Promise((done) => setTimeout(done, 300));
    held.resolve();
    await importing;
    // The import changed the dish first: this copy is stale, said as such, and nothing failed.
    expect((await saving).statusCode).toBe(409);
  });
});
