// Journey J5.6 with two phones on one record (ADR-0004 rule 5, PLAN.md Phase 5 QA step "edit the
// same record in two browsers"): a line removed on one stays removed when the other, which still
// shows it, saves; edits to other lines survive; a line added on one appears on the other.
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
  todayInCollege as today,
} from './support.ts';

test.skip(({ browserName }) => browserName !== 'chromium', 'Staff sign in with a virtual passkey');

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
    startTime: '09:30',
    dishIds: [dishId],
  });

  // The same student on two phones, both showing the three lines.
  const a = await newPage();
  await signIn(a, student);
  await a.getByRole('button', { name: `Open ${dishName}` }).click();
  await expect(a.getByLabel('Ingredient 3', { exact: true })).toHaveValue(salt);
  const recordId = a.url().split('/').at(-1) ?? '';
  const b = await newPage();
  await signIn(b, student);
  await b.getByRole('button', { name: `Continue ${dishName}` }).click();
  await expect(b.getByLabel('Ingredient 3', { exact: true })).toHaveValue(salt);

  const onServer = async (page: Page) => {
    const lines = Reflect.get(Object(await api(page, 'GET', `/api/records/${recordId}`)), 'lines');
    return (Array.isArray(lines) ? lines : []).map(
      (l: unknown) =>
        `${String(Reflect.get(Object(l), 'ingredientName'))} ${String(Reflect.get(Object(l), 'quantity'))}`,
    );
  };

  // Phone A removes the dal.
  await a.getByRole('button', { name: 'Remove ingredient 2' }).click();
  await expect.poll(() => onServer(a)).toEqual([`${rice} 200`, `${salt} 5`]);

  // Phone B still shows it and changes the salt: the salt saves, and the dal goes on B too.
  await b.getByLabel('Quantity').nth(2).fill('7');
  await expect(b.getByLabel('Ingredient 2', { exact: true })).toHaveValue(salt);
  await expect(b.getByLabel('Ingredient 3', { exact: true })).toHaveCount(0);
  await expect(b.getByLabel('Quantity').nth(1)).toHaveValue('7');
  await expect.poll(() => onServer(b)).toEqual([`${rice} 200`, `${salt} 7`]);

  // Phone B adds ghee. Phone A, which has not seen it, changes the rice: both stay, and A shows
  // the ghee after its save.
  await b.getByRole('button', { name: 'Add an ingredient' }).click();
  await b.getByLabel('Ingredient 3', { exact: true }).fill(ghee);
  await b.getByLabel('Quantity').nth(2).fill('10');
  await expect.poll(() => onServer(b)).toEqual([`${rice} 200`, `${salt} 7`, `${ghee} 10`]);
  await a.getByLabel('Quantity').first().fill('250');
  await expect(a.getByLabel('Ingredient 3', { exact: true })).toHaveValue(ghee);
  await expect.poll(() => onServer(a)).toEqual([`${rice} 250`, `${salt} 7`, `${ghee} 10`]);

  // Saving again from either phone changes nothing that the other did.
  await b.getByLabel('Quantity').nth(2).fill('12');
  await expect.poll(() => onServer(b)).toEqual([`${rice} 250`, `${salt} 7`, `${ghee} 12`]);
});
