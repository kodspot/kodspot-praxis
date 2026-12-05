// Journey J2, the catalogue (SPEC.md section 5), through the API and the bulk import.
import { randomBytes } from 'node:crypto';
import { runWithTenant } from '@praxis/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { importCatalogue } from '../src/catalogue-import.ts';
import {
  closeDbs,
  db,
  newCollege,
  newPerson,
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
      code,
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
    expect((await attempt(teacher)).statusCode).toBe(403);
    await call('POST', `/api/people/${professor.id}/grants`, boss, {
      permission: 'catalogue.edit',
    });
    expect((await attempt(teacher)).statusCode).toBe(200);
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
          await db.selectFrom('dishes').select('id').where('code', 'like', `%-${t}`).execute()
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
