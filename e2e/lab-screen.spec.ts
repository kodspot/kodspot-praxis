// The lab screen (Phase 15g) in the browser: around a practical's start, attendance opens by
// itself, the code is big, and the screen counts who is here without naming them; closed early, it
// stays closed.
import {
  expect,
  test,
  expectAccessible,
  idOf,
  makePerson,
  nowInCollege as startNow,
  pageApi as api,
  staffWithPasskey as staff,
  tag,
  todayInCollege as today,
} from './support.ts';

test.skip(({ browserName }) => browserName !== 'chromium', 'Staff sign in with a virtual passkey');

test('attendance opens by itself on the lab screen around the start', async ({
  browser,
  request,
  baseURL,
}) => {
  test.slow();
  const t = tag();
  const base = String(baseURL);
  const [principal, professor, student] = await Promise.all([
    makePerson(request, base, 'principal'),
    makePerson(request, base, 'professor'),
    makePerson(request, base, 'student'),
  ]);
  const head = await (await browser.newContext()).newPage();
  await staff(head, principal);
  const programmeId = idOf(
    await api(head, 'POST', '/api/academic/programmes', {
      name: `Programme ${t}`,
      code: `P-${t}`,
      durationSemesters: 6,
    }),
  );
  const batchId = idOf(
    await api(head, 'POST', '/api/academic/batches', {
      programmeId,
      name: `Screen ${t}`,
      startYear: 2026,
      courseEndsOn: '2029-05-31',
    }),
  );
  await api(head, 'POST', `/api/academic/batches/${batchId}/faculty`, { userId: professor.id });
  await api(head, 'POST', `/api/people/${student.id}/batch`, { batchId });
  // An outside activity: the professor's phone at the venue is its screen.
  const sessionId = idOf(
    await api(head, 'POST', '/api/sessions', {
      kind: 'outside_activity',
      batchId,
      scheduledOn: today(),
      startTime: startNow(),
      dishIds: [],
    }),
  );

  const teacher = await (await browser.newContext()).newPage();
  await staff(teacher, professor);
  await teacher.goto(`/sessions/${sessionId}/attendance`);
  await teacher.getByRole('button', { name: 'Lab screen' }).click();
  await expect(teacher.getByRole('heading', { name: 'Attendance', level: 1 })).toBeVisible();
  // Nobody pressed "Open attendance": it opened by itself, until 15 minutes after the start.
  await expect(teacher.getByTestId('typed-code')).toHaveText(/^\d{6}$/);
  await expect(teacher.getByRole('status')).toHaveText('0 of 1 here');
  await expect(teacher.getByText(/^Open until /)).toBeVisible();
  // How many, never who: the test's people are all named so.
  await expect(teacher.getByText('Synthetic Tester')).toHaveCount(0);
  await expectAccessible(teacher);
  await teacher.getByRole('button', { name: 'Leave the lab screen' }).click();
  // Closed early by the professor, it stays closed: not reopened by itself (review, 14 Dec 2026).
  await teacher.getByRole('button', { name: 'Close attendance' }).click();
  await expect(teacher.getByText('Attendance is closed.')).toBeVisible();
  await teacher.waitForTimeout(6_000);
  await teacher.reload();
  await expect(teacher.getByText('Attendance is closed.')).toBeVisible();
  await expect(teacher.getByRole('button', { name: 'Close attendance' })).toHaveCount(0);
});

test('a lab’s own screen, paired once with no staff account, shows the code by itself (Kishan, 14 Dec 2026)', async ({
  browser,
  request,
  baseURL,
}) => {
  test.slow();
  const t = tag();
  const base = String(baseURL);
  const [principal, student] = await Promise.all([
    makePerson(request, base, 'principal'),
    makePerson(request, base, 'student'),
  ]);
  const head = await (await browser.newContext()).newPage();
  await staff(head, principal);
  const programmeId = idOf(
    await api(head, 'POST', '/api/academic/programmes', {
      name: `Programme ${t}`,
      code: `P-${t}`,
      durationSemesters: 6,
    }),
  );
  const batchId = idOf(
    await api(head, 'POST', '/api/academic/batches', {
      programmeId,
      name: `Lab ${t}`,
      startYear: 2026,
      courseEndsOn: '2029-05-31',
    }),
  );
  await api(head, 'POST', `/api/people/${student.id}/batch`, { batchId });

  // The principal adds the lab and a screen for it, on Academic.
  await head.goto('/academic');
  const labs = head.getByRole('heading', { name: 'Labs' }).locator('..');
  await labs.getByLabel('A new lab').fill(`Kitchen ${t}`);
  await labs.getByRole('button', { name: 'Add lab' }).click();
  await head.getByRole('button', { name: `Screens of Kitchen ${t}` }).click();
  const sheet = head.getByRole('dialog');
  await sheet.getByLabel('Name of the screen (for you)').fill('Wall tablet');
  await sheet.getByRole('button', { name: 'Add a screen' }).click();
  const code = (await sheet.locator('.font-mono').textContent())?.trim() ?? '';
  expect(code).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  await expectAccessible(head);

  // The lab's device: no one signed in. It pairs once with the code.
  const device = await (await browser.newContext()).newPage();
  await device.goto('/lab-screen');
  await device.getByLabel('Pairing code').fill(code);
  await device.getByRole('button', { name: 'Pair this screen' }).click();
  await expect(device.getByRole('heading', { name: `Kitchen ${t}: attendance` })).toBeVisible();
  await expect(device.getByText('Nothing more in this lab today.')).toBeVisible();

  // A practical in the lab now: the device shows its code by itself, and the count.
  const allLabs = await api(head, 'GET', '/api/labs');
  const labId = idOf(
    (Array.isArray(allLabs) ? allLabs : []).find(
      (l) => Reflect.get(Object(l), 'name') === `Kitchen ${t}`,
    ),
  );
  const dishId = idOf(
    await api(head, 'POST', '/api/catalogue/dishes', {
      code: `KH-${t}`,
      name: `Khichdi ${t}`,
      basePax: 4,
      lines: [],
    }),
  );
  await api(head, 'POST', '/api/sessions', {
    kind: 'kitchen_lab',
    batchId,
    labId,
    scheduledOn: today(),
    startTime: startNow(),
    dishIds: [dishId],
  });
  await device.reload();
  await expect(device.getByTestId('typed-code')).toHaveText(/^\d{6}$/);
  await expect(device.getByRole('status')).toHaveText('0 of 1 here');
  await expect(device.getByText('Synthetic Tester')).toHaveCount(0);
  await expectAccessible(device);

  // Switched off by the principal, the device asks for a code again.
  await sheet.getByRole('button', { name: 'Switch off Wall tablet' }).click();
  // By itself, at its next question: the pairing form under the plain title, not the lab's.
  await expect(device.getByLabel('Pairing code')).toBeVisible({ timeout: 10_000 });
  await expect(device.getByRole('heading', { level: 1 })).toHaveText('Attendance');
});
