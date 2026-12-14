// Practicals that are not cooking (Kishan, 14 Dec 2026; ADR-0028): a practical with a dish and a
// table-setup activity; the student's sheet for the activity asks for the procedure followed and
// the materials used, shows no costing, and is submitted like any sheet.
import {
  expect,
  expectAccessible,
  test,
  idOf,
  makePerson,
  nowInCollege,
  pageApi as api,
  signIn,
  staffWithPasskey as staff,
  tag,
  todayInCollege as today,
} from './support.ts';

test.skip(({ browserName }) => browserName !== 'chromium', 'Staff sign in with a virtual passkey');

test('a student records a table-setup activity beside a dish, with no costing', async ({
  browser,
  request,
  baseURL,
}) => {
  test.slow();
  const base = String(baseURL);
  const t = tag();
  const [principal, student] = await Promise.all([
    makePerson(request, base, 'principal'),
    makePerson(request, base, 'student'),
  ]);
  const boss = await (await browser.newContext()).newPage();
  await staff(boss, principal);
  const listed = await api(boss, 'GET', '/api/catalogue/units');
  const pc = (Array.isArray(listed) ? listed : [])
    .map((u: unknown) => ({ id: idOf(u), code: String(Reflect.get(Object(u), 'code') ?? '') }))
    .find((u) => u.code === 'pc')?.id;
  const plate = idOf(
    await api(boss, 'POST', '/api/catalogue/ingredients', {
      name: `Dinner plate ${t}`,
      defaultUnitId: pc,
      kind: 'material',
    }),
  );
  const activity = `Table setup ${t}`;
  const activityId = idOf(
    await api(boss, 'POST', '/api/catalogue/dishes', {
      kind: 'activity',
      code: `TS-${t}`,
      name: activity,
      basePax: 4,
      method: 'Lay the cloth, then the plates one inch from the edge.',
      lines: [{ ingredientId: plate, quantity: 4, unitId: pc }],
    }),
  );
  const dishId = idOf(
    await api(boss, 'POST', '/api/catalogue/dishes', {
      code: `PU-${t}`,
      name: `Pulao ${t}`,
      basePax: 4,
      method: 'Wash the rice.',
      lines: [],
    }),
  );
  const programmeId = idOf(
    await api(boss, 'POST', '/api/academic/programmes', {
      name: `Programme ${t}`,
      code: `AC-${t}`,
      durationSemesters: 6,
    }),
  );
  const batchId = idOf(
    await api(boss, 'POST', '/api/academic/batches', {
      programmeId,
      name: `Service ${t}`,
      startYear: 2026,
      courseEndsOn: '2029-05-31',
    }),
  );
  await api(boss, 'POST', `/api/people/${student.id}/batch`, { batchId });
  await api(boss, 'POST', '/api/sessions', {
    kind: 'kitchen_lab',
    batchId,
    scheduledOn: today(),
    startTime: nowInCollege(),
    dishIds: [dishId, activityId],
  });

  // The student takes the activity and gets its own kind of sheet.
  const pupil = await (await browser.newContext()).newPage();
  await signIn(pupil, student);
  await pupil.getByRole('button', { name: `Open ${activity}` }).click();
  await expect(pupil.getByRole('heading', { name: 'Materials used' })).toBeVisible();
  await expect(pupil.getByText(`Dinner plate ${t}`)).toBeVisible();
  await expect(pupil.getByLabel('Covers')).toHaveValue('4');
  await expect(pupil.getByLabel('Cooking time (minutes)')).toHaveCount(0);
  await expect(pupil.getByRole('region', { name: 'Cost of the ingredients' })).toHaveCount(0);
  await expectAccessible(pupil);
  await pupil
    .getByLabel('Procedure followed')
    .fill('Set four covers: cloth, plates, cutlery, glasses.');
  await pupil.getByLabel('Observations').fill('The cloth hung evenly on all sides.');
  await expect(pupil.getByRole('status').filter({ hasText: /^Saved$/ })).toBeVisible();
  await pupil.getByRole('button', { name: 'Submit', exact: true }).click();
  await pupil.getByRole('dialog').getByRole('button', { name: 'Submit and sign off' }).click();
  await expect(pupil.getByText('This record is submitted')).toBeVisible();
  await expect(pupil.getByRole('heading', { name: 'Procedure followed' })).toBeVisible();
  await expect(pupil.getByRole('heading', { name: 'Observations' })).toBeVisible();
});
