// The interaction budget (DESIGN_SYSTEM.md section 8: interaction to next paint under 200 ms),
// measured on the production build the students get, with the CPU slowed four times like a
// mid-range phone. The development build is several times slower and is not what ships.
import { expect, test } from '@playwright/test';
import {
  idOf,
  makePerson,
  pageApi as api,
  signIn,
  staffWithPasskey as staff,
  tag,
  todayInCollege as today,
} from './support.ts';

test.skip(({ browserName }) => browserName !== 'chromium', 'Staff sign in with a virtual passkey');

test('the editor answers within 200 ms with 60 lines on a slowed phone', async ({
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
  const ingredients: string[] = [];
  for (let i = 0; i < 20; i++)
    ingredients.push(
      idOf(
        await api(boss, 'POST', '/api/catalogue/ingredients', {
          name: `Item ${t} ${i}`,
          defaultUnitId: grams,
        }),
      ),
    );
  const dishName = `Big dish ${t}`;
  const dishId = idOf(
    await api(boss, 'POST', '/api/catalogue/dishes', {
      code: `BD-${t}`,
      name: dishName,
      basePax: 4,
      lines: Array.from({ length: 60 }, (_, i) => ({
        ingredientId: ingredients[i % 20],
        quantity: 10 + i,
        unitId: grams,
        miseEnPlace: `cut ${i}`,
      })),
    }),
  );
  const programmeId = idOf(
    await api(boss, 'POST', '/api/academic/programmes', {
      name: `Programme ${t}`,
      code: `Q-${t}`,
      durationSemesters: 6,
    }),
  );
  const batchId = idOf(
    await api(boss, 'POST', '/api/academic/batches', {
      programmeId,
      name: `Big ${t}`,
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

  const pupil = await newPage();
  await signIn(pupil, student);
  await pupil.getByRole('button', { name: `Open ${dishName}` }).click();
  await expect(pupil.getByLabel('Ingredient 60', { exact: true })).toBeVisible();
  // A mid-range phone is about four times slower than this machine.
  const cdp = await pupil.context().newCDPSession(pupil);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  await pupil.evaluate(() => {
    const durations: string[] = [];
    Reflect.set(window, 'praxisDurations', durations);
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) durations.push(`${entry.duration} ${entry.name}`);
    }).observe({
      type: 'event',
      buffered: false,
      durationThreshold: 16,
    } as PerformanceObserverInit);
  });
  // Rescaling rewrites every line; typing changes one.
  for (let i = 0; i < 3; i++) await pupil.getByRole('button', { name: 'More people' }).click();
  await pupil.getByLabel('Quantity').nth(30).fill('');
  await pupil.getByLabel('Quantity').nth(30).pressSequentially('123');
  await pupil.getByLabel('Method').pressSequentially('Rinse twice.');
  await expect(pupil.getByRole('status').filter({ hasText: 'Saved' })).toBeVisible({
    timeout: 15_000,
  });
  const durations = await pupil.evaluate(() => {
    const value: unknown = Reflect.get(window, 'praxisDurations');
    return Array.isArray(value) ? value.map(String) : [];
  });
  const slowest = Math.max(...durations.map((d) => Number.parseFloat(d)));
  expect(durations.length).toBeGreaterThan(0);
  expect(slowest, durations.join(', ')).toBeLessThan(200);
});
