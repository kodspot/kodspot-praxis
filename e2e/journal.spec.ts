// Journey J8 in the browser: a student chooses their records and a design, the worker makes the
// journal in the background, and the student downloads the PDF from the list of their journals.
import {
  expect,
  test,
  expectAccessible,
  idOf,
  makePerson,
  openFromNav,
  pageApi as api,
  signIn,
  staffWithPasskey as staff,
  tag,
  nowInCollege as startNow,
  todayInCollege as today,
} from './support.ts';

test.skip(({ browserName }) => browserName !== 'chromium', 'Staff sign in with a virtual passkey');

test('a student makes their journal in a design of their choice and downloads it', async ({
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
  const rice = idOf(
    await api(boss, 'POST', '/api/catalogue/ingredients', {
      name: `Rice ${t}`,
      defaultUnitId: grams,
    }),
  );
  const dishName = `Lemon rice ${t}`;
  const dishId = idOf(
    await api(boss, 'POST', '/api/catalogue/dishes', {
      code: `L-${t}`,
      name: dishName,
      basePax: 4,
      lines: [{ ingredientId: rice, quantity: 200, unitId: grams }],
    }),
  );
  const programmeId = idOf(
    await api(boss, 'POST', '/api/academic/programmes', {
      name: `Programme ${t}`,
      code: `J-${t}`,
      durationSemesters: 6,
    }),
  );
  const batchId = idOf(
    await api(boss, 'POST', '/api/academic/batches', {
      programmeId,
      name: `Journal ${t}`,
      startYear: 2026,
      courseEndsOn: '2029-05-31',
    }),
  );
  await api(boss, 'POST', `/api/people/${student.id}/batch`, { batchId });

  const pupil = await newPage();
  await signIn(pupil, student);
  await expect(pupil.getByRole('heading', { name: /Good to see you/ })).toBeVisible();
  for (let i = 0; i < 2; i++) {
    const sessionId = idOf(
      await api(boss, 'POST', '/api/sessions', {
        kind: 'kitchen_lab',
        batchId,
        scheduledOn: today(),
        startTime: startNow(),
        dishIds: [dishId],
      }),
    );
    const id = idOf(await api(pupil, 'POST', '/api/records', { sessionId, dishId }));
    await api(pupil, 'PATCH', `/api/records/${id}`, {
      method: `Cook the rice, then temper (${i}).`,
    });
    await api(pupil, 'POST', `/api/records/${id}/submit`, {});
  }

  // Both records are chosen; the student picks a design and starts the journal.
  await openFromNav(pupil, 'Journal');
  await expect(pupil.getByRole('heading', { name: 'My journal' })).toBeVisible();
  await expect(pupil.getByText('2 records chosen')).toBeVisible();
  // One journal's limits, photos too (audit A33).
  await expect(
    pupil.getByText(/0 photos · up to 100 records and 120 photos in one journal/),
  ).toBeVisible();
  await expectAccessible(pupil);
  await pupil.getByText('Pass', { exact: true }).click();
  await pupil.getByRole('button', { name: 'Make my journal' }).click();

  // The worker makes it; the list says when it is ready.
  await expect(pupil.getByRole('status').filter({ hasText: 'Ready' })).toBeVisible({
    timeout: 60_000,
  });
  const [download] = await Promise.all([
    pupil.waitForEvent('download'),
    pupil.getByRole('link', { name: 'Download' }).first().click(),
  ]);
  const path = await download.path();
  const { readFile } = await import('node:fs/promises');
  const bytes = await readFile(path);
  expect(bytes.subarray(0, 5).toString('latin1')).toBe('%PDF-');
  expect(download.suggestedFilename()).toMatch(/^journal-\d{4}-\d{2}-\d{2}\.pdf$/);
  await expect(pupil.getByText(/2 records · \d+ pages/)).toBeVisible();
});
