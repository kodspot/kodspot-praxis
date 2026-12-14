// My records in the browser (Kishan, 9 Dec 2026): a student finds every record they started, narrows
// the list to what waits for review, and opens one.
import { readFile } from 'node:fs/promises';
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

test('a student lists their records, narrows them, and opens one (J4.9)', async ({
  browser,
  request,
  baseURL,
  isMobile,
}) => {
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
  const dish = async (name: string, code: string) =>
    idOf(
      await api(boss, 'POST', '/api/catalogue/dishes', {
        code,
        name,
        basePax: 4,
        lines: [{ ingredientId: rice, quantity: 200, unitId: grams }],
      }),
    );
  const [lemon, jeera] = [`Lemon rice ${t}`, `Jeera rice ${t}`];
  const [lemonId, jeeraId] = [await dish(lemon, `L-${t}`), await dish(jeera, `J-${t}`)];
  const programmeId = idOf(
    await api(boss, 'POST', '/api/academic/programmes', {
      name: `Programme ${t}`,
      code: `M-${t}`,
      durationSemesters: 6,
    }),
  );
  const batchId = idOf(
    await api(boss, 'POST', '/api/academic/batches', {
      programmeId,
      name: `Records ${t}`,
      startYear: 2026,
      courseEndsOn: '2029-05-31',
    }),
  );
  await api(boss, 'POST', `/api/people/${student.id}/batch`, { batchId });
  const sessionId = idOf(
    await api(boss, 'POST', '/api/sessions', {
      kind: 'kitchen_lab',
      batchId,
      scheduledOn: today(),
      startTime: startNow(),
      dishIds: [lemonId, jeeraId],
    }),
  );

  const pupil = await newPage();
  await signIn(pupil, student);
  await expect(pupil.getByRole('heading', { name: /Good to see you/ })).toBeVisible();
  // One left as a draft, one submitted.
  await api(pupil, 'POST', '/api/records', { sessionId, dishId: lemonId });
  const submitted = idOf(await api(pupil, 'POST', '/api/records', { sessionId, dishId: jeeraId }));
  await api(pupil, 'PATCH', `/api/records/${submitted}`, { method: 'Wash, cook, temper.' });
  await api(pupil, 'POST', `/api/records/${submitted}/submit`, {});

  const row = (name: string) => pupil.getByRole('button').filter({ hasText: name });
  if (isMobile) {
    // A phone's bar: Today, My records, Attendance, Inbox; Journal waits under More.
    const bar = pupil.getByRole('navigation', { name: 'Main' });
    for (const name of ['Today', 'My records', 'Attendance']) {
      await expect(bar.getByRole('link', { name, exact: true })).toBeVisible();
    }
    await expect(bar.getByRole('link', { name: /^Inbox/ })).toBeVisible();
    await expect(bar.getByRole('link', { name: 'Journal', exact: true })).toBeHidden();
    await bar.getByRole('button', { name: 'More' }).click();
    await expect(
      pupil.getByRole('dialog').getByRole('link', { name: 'Journal', exact: true }),
    ).toBeVisible();
    await pupil.keyboard.press('Escape');
  }
  await openFromNav(pupil, 'My records');
  await expect(pupil.getByRole('heading', { name: 'My records' })).toBeVisible();
  await expect(row(lemon)).toContainText('Draft');
  await expect(row(jeera)).toContainText('Submitted');
  await expectAccessible(pupil);

  // Every sheet as one editable Word file (Phase 15i): a zip whose document holds them.
  const [download] = await Promise.all([
    pupil.waitForEvent('download'),
    pupil.getByRole('button', { name: 'Download as Word' }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/^lab-records-\d{4}-\d{2}-\d{2}\.docx$/);
  const bytes = await readFile(await download.path());
  expect(bytes.subarray(0, 4)).toEqual(Buffer.from([0x50, 0x4b, 0x03, 0x04]));
  const text = bytes.toString('utf8');
  expect(text).toContain('word/document.xml');
  expect(text).toContain(jeera);
  expect(text).toContain('Wash, cook, temper.');

  await pupil.getByRole('tab', { name: 'Waiting for review' }).click();
  await expect(row(lemon)).toHaveCount(0);
  await row(jeera).click();
  await expect.poll(() => new URL(pupil.url()).pathname).toBe(`/records/${submitted}`);
});
