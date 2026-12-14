// Phase 15b in the browser: the principal sets a college rate; a new sheet copies it; the student
// types their own rate and marks a line that needs no price; the sheet's cost adds up, survives a
// reload, and shows as saved once submitted.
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
import { editLine, expectLine, ingredientRow } from './ingredient-table.ts';

test.skip(({ browserName }) => browserName !== 'chromium', 'Staff sign in with a virtual passkey');

test('a sheet is costed from the college rate and the student’s own rates', async ({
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
  const units = (Array.isArray(listed) ? listed : []).map((u: unknown) => ({
    id: idOf(u),
    code: String(Reflect.get(Object(u), 'code') ?? ''),
  }));
  const unit = (code: string) => units.find((u) => u.code === code)?.id ?? '';
  const ingredient = async (name: string, code: string) =>
    idOf(
      await api(boss, 'POST', '/api/catalogue/ingredients', { name, defaultUnitId: unit(code) }),
    );
  const rice = `Rice ${t}`;
  const ghee = `Ghee ${t}`;
  const salt = `Salt ${t}`;
  const [riceId, gheeId, saltId] = await Promise.all([
    ingredient(rice, 'g'),
    ingredient(ghee, 'ml'),
    ingredient(salt, 'g'),
  ]);
  const dishName = `Jeera rice ${t}`;
  const dishId = idOf(
    await api(boss, 'POST', '/api/catalogue/dishes', {
      code: `JR-${t}`,
      name: dishName,
      basePax: 4,
      lines: [
        { ingredientId: riceId, quantity: 250, unitId: unit('g') },
        { ingredientId: gheeId, quantity: 30, unitId: unit('ml') },
        { ingredientId: saltId, quantity: 5, unitId: unit('g') },
      ],
    }),
  );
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

  // The principal sets the college's rate for rice on the catalogue screen: ₹120 a kg.
  await boss.goto('/catalogue');
  await boss.getByRole('tab', { name: 'Ingredients' }).click();
  await boss.getByRole('searchbox').fill(rice);
  await boss.getByRole('button', { name: new RegExp(rice) }).click();
  const sheet = boss.getByRole('dialog');
  await expect(sheet.getByText('No college rate yet')).toBeVisible();
  await sheet.getByLabel('Price (₹)', { exact: true }).fill('120');
  await sheet.getByLabel('For', { exact: true }).fill('1');
  await sheet.getByLabel('Unit', { exact: true }).selectOption({ label: 'kg' });
  await sheet.getByRole('button', { name: 'Set the college rate' }).click();
  await expect(sheet.getByText('College rate saved.')).toBeVisible();

  // The student's new sheet copies it: 250 g at ₹120 a kg is ₹30.00.
  const pupil = await newPage();
  await signIn(pupil, student);
  await pupil.getByRole('button', { name: `Open ${dishName}` }).click();
  await expectLine(pupil, 1, rice, '250 g');
  await expect(ingredientRow(pupil, 1)).toContainText('₹30.00');
  await expect(ingredientRow(pupil, 2)).toContainText('No rate');

  // Ghee at the student's own Blinkit price: ₹650 a litre, 30 ml is ₹19.50.
  await ingredientRow(pupil, 2).click();
  const editor = pupil.getByRole('dialog');
  await editor.getByLabel('Price (₹)', { exact: true }).fill('650');
  await editor.getByLabel('For', { exact: true }).fill('1');
  await editor.getByLabel('Pack unit').selectOption({ label: 'l' });
  await editor.getByRole('radio', { name: 'Blinkit' }).click();
  await expect(editor.getByText('₹19.50')).toBeVisible();
  await editor.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(ingredientRow(pupil, 2)).toContainText('₹19.50');

  // Salt needs no price of its own.
  await ingredientRow(pupil, 3).click();
  await editor.getByRole('switch', { name: /No price needed/ }).click();
  await editor.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(ingredientRow(pupil, 3)).toContainText('No price');

  // The sheet's cost: ₹49.50, ₹12.38 a portion at 4 pax, and nothing missing.
  const cost = pupil.getByRole('region', { name: 'Cost of the ingredients' });
  await expect(cost).toContainText('₹49.50');
  await expect(cost).toContainText('₹12.38');
  await expect(cost).toContainText('Every ingredient is costed; one needs no price.');
  await expect(pupil.getByRole('status').filter({ hasText: /^Saved$/ })).toBeVisible();

  // Worked out on the server the same way: a fresh load shows the same.
  await pupil.reload();
  await expect(ingredientRow(pupil, 2)).toContainText('₹19.50');
  await expect(cost).toContainText('₹49.50');

  // A quantity changed by hand changes the amount: 300 g of rice is ₹36.00.
  await editLine(pupil, 1, { quantity: '300' });
  await expect(ingredientRow(pupil, 1)).toContainText('₹36.00');
  await expect(cost).toContainText('₹55.50');

  // Submitted, the sheet shows the amounts as saved.
  await pupil.getByLabel('Method').fill('Wash, cook, temper.');
  await expect(pupil.getByRole('status').filter({ hasText: /^Saved$/ })).toBeVisible();
  await pupil.getByRole('button', { name: 'Submit', exact: true }).click();
  await pupil.getByRole('dialog').getByRole('button', { name: 'Submit and sign off' }).click();
  await expect(pupil.getByText('This record is submitted')).toBeVisible();
  await expect(pupil.getByRole('region', { name: 'Cost of the ingredients' })).toContainText(
    '₹55.50',
  );
  await expect(pupil.getByText(/₹650\.00 for 1 l · Blinkit/)).toBeVisible();

  // Handed in, Today offers to see it, not to continue it (acceptance, 14 Dec 2026).
  await pupil.getByRole('link', { name: 'Today' }).first().click();
  await expect(pupil.getByRole('button', { name: `See your ${dishName}` })).toBeVisible();
  await expect(pupil.getByRole('button', { name: `Continue ${dishName}` })).toHaveCount(0);
});
