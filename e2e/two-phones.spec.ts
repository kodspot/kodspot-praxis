// Journey J5.6 with two phones on one record (ADR-0004 rule 5, PLAN.md Phase 5 QA step "edit the
// same record in two browsers"): a line removed on one stays removed when the other, which still
// shows it, saves; edits to other lines survive; a line added on one appears on the other. Text saved
// on both (rule 4): the newest is kept and the other can be read and put back.
import { type Page } from '@playwright/test';
import {
  expect,
  test,
  idOf,
  makePerson,
  pageApi as api,
  signIn,
  staffWithPasskey as staff,
  tag,
  nowInCollege as startNow,
  todayInCollege as today,
} from './support.ts';
import {
  addLine,
  editLine,
  expectLine,
  expectLineName,
  ingredientRow,
} from './ingredient-table.ts';

test('two phones edit one record and neither loses the other’s work', async ({
  browser,
  request,
  baseURL,
}) => {
  test.slow();
  const base = String(baseURL);
  const t = tag();
  const newPage = async () => (await browser.newContext()).newPage();
  const [principal, student] = await Promise.all([
    makePerson(request, base, 'principal'),
    makePerson(request, base, 'student'),
  ]);

  const boss = await newPage();
  await staff(boss, principal);
  const listed = await api(boss, 'GET', '/api/catalogue/units');
  const grams = idOf(
    (Array.isArray(listed) ? listed : []).find(
      (u: unknown) => Reflect.get(Object(u), 'code') === 'g',
    ),
  );
  const [rice, dal, salt, ghee] = [`Rice ${t}`, `Dal ${t}`, `Salt ${t}`, `Ghee ${t}`];
  const ids = [];
  for (const name of [rice, dal, salt, ghee])
    ids.push(
      idOf(await api(boss, 'POST', '/api/catalogue/ingredients', { name, defaultUnitId: grams })),
    );
  const dishName = `Khichdi ${t}`;
  const dishId = idOf(
    await api(boss, 'POST', '/api/catalogue/dishes', {
      code: `T-${t}`,
      name: dishName,
      basePax: 4,
      lines: ids.slice(0, 3).map((ingredientId, i) => ({
        ingredientId,
        quantity: [200, 100, 5][i],
        unitId: grams,
      })),
    }),
  );
  const programmeId = idOf(
    await api(boss, 'POST', '/api/academic/programmes', {
      name: `Programme ${t}`,
      code: `W-${t}`,
      durationSemesters: 6,
    }),
  );
  const batchId = idOf(
    await api(boss, 'POST', '/api/academic/batches', {
      programmeId,
      name: `Two phones ${t}`,
      startYear: 2026,
      courseEndsOn: '2029-05-31',
    }),
  );
  await api(boss, 'POST', `/api/people/${student.id}/batch`, { batchId });
  await api(boss, 'POST', '/api/sessions', {
    kind: 'kitchen_lab',
    batchId,
    scheduledOn: today(),
    startTime: startNow(),
    dishIds: [dishId],
  });

  // The same student on two phones, both showing the three lines.
  const a = await newPage();
  await signIn(a, student);
  await a.getByRole('button', { name: `Open ${dishName}` }).click();
  await expectLineName(a, 3, salt);
  const recordId = a.url().split('/').at(-1) ?? '';
  const b = await newPage();
  await signIn(b, student);
  await b.getByRole('button', { name: `Continue ${dishName}` }).click();
  await expectLineName(b, 3, salt);

  const onServer = async (page: Page) => {
    const lines = Reflect.get(Object(await api(page, 'GET', `/api/records/${recordId}`)), 'lines');
    return (Array.isArray(lines) ? lines : []).map(
      (l: unknown) =>
        `${String(Reflect.get(Object(l), 'ingredientName'))} ${String(Reflect.get(Object(l), 'quantity'))}`,
    );
  };

  // Phone A removes the dal.
  await ingredientRow(a, 2).click();
  await a.getByRole('dialog').getByRole('button', { name: 'Remove ingredient 2' }).click();
  await a.getByRole('dialog').getByRole('button', { name: 'Remove', exact: true }).click();
  await expect.poll(() => onServer(a)).toEqual([`${rice} 200`, `${salt} 5`]);

  // Phone B still shows it and changes the salt: the salt saves, and the dal goes on B too.
  await editLine(b, 3, { quantity: '7' });
  await expectLine(b, 2, salt, '7 g');
  await expect(ingredientRow(b, 3)).toHaveCount(0);
  await expect.poll(() => onServer(b)).toEqual([`${rice} 200`, `${salt} 7`]);

  // Phone B adds ghee. Phone A, which has not seen it, changes the rice: both stay, and A shows
  // the ghee after its save.
  await addLine(b, { name: ghee, quantity: '10' });
  await expect.poll(() => onServer(b)).toEqual([`${rice} 200`, `${salt} 7`, `${ghee} 10`]);
  await editLine(a, 1, { quantity: '250' });
  await expectLineName(a, 3, ghee);
  await expect.poll(() => onServer(a)).toEqual([`${rice} 250`, `${salt} 7`, `${ghee} 10`]);

  // Saving again from either phone changes nothing that the other did.
  await editLine(b, 3, { quantity: '12' });
  await expect.poll(() => onServer(b)).toEqual([`${rice} 250`, `${salt} 7`, `${ghee} 12`]);

  // The method written in full on phone B, then a short one on phone A, which never saw it: A's
  // text is kept, and B's can be read and put back on A (audit A22).
  const method = async (page: Page) =>
    String(Reflect.get(Object(await api(page, 'GET', `/api/records/${recordId}`)), 'method'));
  const full = `Soak the rice and dal, cook together, temper with ghee ${t}.`;
  await b.getByLabel('Method').fill(full);
  await expect.poll(() => method(b)).toBe(full);
  await a.getByLabel('Method').fill('Short.');
  await expect(a.getByText('This record was also changed on another device.')).toBeVisible();
  await expect.poll(() => method(a)).toBe('Short.');
  await expect(a.getByRole('heading', { name: 'Earlier versions' })).toBeVisible();
  await a.getByText('Replaced when another device saved').click();
  await expect(a.getByText(full)).toBeVisible();
  await a.getByRole('button', { name: 'Put this text back' }).click();
  await expect(a.getByLabel('Method')).toHaveValue(full);
  await expect.poll(() => method(a)).toBe(full);
  // The short one is kept in its turn.
  await expect(a.getByText('Replaced when you put back an earlier version')).toBeVisible();

  // Typed while a text is being put back: the screen and the server both end on what was typed.
  const typed = `Typed meanwhile ${t}.`;
  await a.route('**/restore', async (route) => {
    await a.getByLabel('Method').fill(typed);
    await route.continue();
  });
  const short = a.locator('details', { hasText: 'Replaced when you put back an earlier version' });
  await short.locator('summary').click();
  await short.getByRole('button', { name: 'Put this text back' }).click();
  await expect.poll(() => method(a)).toBe(typed);
  await expect(a.getByLabel('Method')).toHaveValue(typed);
});
