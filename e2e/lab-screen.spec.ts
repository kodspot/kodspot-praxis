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

test('a lab’s screen shows the code of the practical under way in that lab, by itself', async ({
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
      name: `Lab ${t}`,
      startYear: 2026,
      courseEndsOn: '2029-05-31',
    }),
  );
  await api(head, 'POST', `/api/academic/batches/${batchId}/faculty`, { userId: professor.id });
  await api(head, 'POST', `/api/people/${student.id}/batch`, { batchId });
  const labId = idOf(await api(head, 'POST', '/api/labs', { name: `Kitchen ${t}` }));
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
  // The lab's computer, signed in once, opens the lab's screen and is left alone.
  const screen = await (await browser.newContext()).newPage();
  await staff(screen, professor);
  await screen.goto(`/labs/${labId}/screen`);
  await expect(screen.getByTestId('typed-code')).toHaveText(/^\d{6}$/);
  await expect(screen.getByRole('status')).toHaveText('0 of 1 here');
  // No way from a lab's screen into the staff app (SECURITY.md, "Lab screen").
  await expect(screen.getByRole('button', { name: 'Leave the lab screen' })).toHaveCount(0);
  await expectAccessible(screen);
});
