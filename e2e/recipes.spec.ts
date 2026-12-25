// Phase 15c in the browser: the principal gives a dish its course and the college's standard
// method; the catalogue says the recipe is ready; a student's new sheet shows the method as its
// reference, and the student starts their own from it.
import {
  expect,
  test,
  expectAccessible,
  idOf,
  makePerson,
  pageApi as api,
  signIn,
  staffWithPasskey as staff,
  tag,
  nowInCollege as startNow,
  todayInCollege as today,
  choose,
} from './support.ts';

test.skip(({ browserName }) => browserName !== 'chromium', 'Staff sign in with a virtual passkey');

test('a dish gets its course and method; a student starts from the reference method', async ({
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
  const grams =
    (Array.isArray(listed) ? listed : [])
      .map((u: unknown) => ({ id: idOf(u), code: String(Reflect.get(Object(u), 'code') ?? '') }))
      .find((u) => u.code === 'g')?.id ?? '';
  const tomato = idOf(
    await api(boss, 'POST', '/api/catalogue/ingredients', {
      name: `Tomato ${t}`,
      defaultUnitId: grams,
    }),
  );
  const dishName = `Cream of tomato ${t}`;
  const code = `CT-${t}`;
  const dishId = idOf(
    await api(boss, 'POST', '/api/catalogue/dishes', {
      code,
      name: dishName,
      basePax: 10,
      lines: [{ ingredientId: tomato, quantity: 1000, unitId: grams }],
    }),
  );

  // On the catalogue the dish lacks its method; the principal gives it a course and the method.
  await boss.goto('/catalogue');
  const row = boss.getByRole('button', { name: new RegExp(code, 'i') });
  await expect(row).toContainText('Method missing');
  await row.click();
  const sheet = boss.getByRole('dialog');
  await choose(sheet.getByLabel('Course'), { label: 'Soup' });
  await sheet.getByLabel('Preparation time (minutes)').fill('20');
  const method = 'Roast the tomatoes. Blend and strain. Finish with cream.';
  await sheet.getByLabel('Standard method').fill(method);
  await expectAccessible(boss);
  await sheet.getByRole('button', { name: 'Save' }).click();
  // An existing dish stays open after saving, and says so.
  await expect(sheet.getByText('Saved.')).toBeVisible();
  await boss.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
  await expect(row).toContainText('Recipe ready');
  await expect(row).toContainText('Soup');

  // The student's new sheet shows it as the reference, open while they have written nothing.
  const programmeId = idOf(
    await api(boss, 'POST', '/api/academic/programmes', {
      name: `Programme ${t}`,
      code: `P-${t}`,
      durationSemesters: 6,
    }),
  );
  const batchId = idOf(
    await api(boss, 'POST', '/api/academic/batches', {
      programmeId,
      name: `Lab ${t}`,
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
  const pupil = await newPage();
  await signIn(pupil, student);
  await pupil.getByRole('button', { name: `Open ${dishName}` }).click();
  await expect(pupil.getByText(method)).toBeVisible();
  await expect(pupil.getByLabel('Method')).toHaveValue('');
  await pupil.getByRole('button', { name: 'Start from the reference method' }).click();
  await expect(pupil.getByLabel('Method')).toHaveValue(method);
  await expect(pupil.getByRole('status').filter({ hasText: /^Saved$/ })).toBeVisible();

  // Written over, the reference asks before it replaces the student's own words.
  await pupil.getByLabel('Method').fill('My own steps.');
  await pupil.getByRole('button', { name: 'Start from the reference method' }).click();
  await pupil.getByRole('button', { name: 'Keep mine' }).click();
  await expect(pupil.getByLabel('Method')).toHaveValue('My own steps.');
  await expectAccessible(pupil);
});
