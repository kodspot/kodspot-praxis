// Picking dishes (Phase 15e) in the browser: today's menu by course with each dish's places; the
// last place goes to one student, who may also cook another dish; a full dish cannot be opened.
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
  todayInCollege,
} from './support.ts';

test.skip(({ browserName }) => browserName !== 'chromium', 'Staff sign in with a virtual passkey');

test('students pick dishes with places; a full dish is closed to the rest', async ({
  browser,
  request,
  baseURL,
}) => {
  test.slow();
  const t = tag();
  const base = String(baseURL);
  const [principal, first, second] = await Promise.all([
    makePerson(request, base, 'principal'),
    makePerson(request, base, 'student'),
    makePerson(request, base, 'student'),
  ]);
  const boss = await (await browser.newContext()).newPage();
  await staff(boss, principal);
  const courses = await api(boss, 'GET', '/api/catalogue/courses');
  const course = (key: string) =>
    idOf(
      (Array.isArray(courses) ? courses : []).find((c) => Reflect.get(Object(c), 'key') === key),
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
      name: `Pick ${t}`,
      startYear: 2026,
      courseEndsOn: '2029-05-31',
    }),
  );
  for (const student of [first, second])
    await api(boss, 'POST', `/api/people/${student.id}/batch`, { batchId });
  const dish = async (name: string, key: string) =>
    idOf(
      await api(boss, 'POST', '/api/catalogue/dishes', {
        code: `${name.slice(0, 3).toUpperCase()}-${t}`,
        name: `${name} ${t}`,
        basePax: 4,
        courseId: course(key),
        lines: [],
      }),
    );
  const soup = await dish('Tomato soup', 'soup');
  const kheer = await dish('Kheer', 'dessert');
  const sessionId = idOf(
    await api(boss, 'POST', '/api/sessions', {
      kind: 'kitchen_lab',
      batchId,
      scheduledOn: todayInCollege(),
      startTime: startNow(),
      items: [
        { dishId: soup, teamSize: 1 },
        { dishId: kheer, teamSize: 2 },
      ],
    }),
  );

  // The first student takes the soup's one place.
  const one = await (await browser.newContext()).newPage();
  await signIn(one, first);
  await expect(one.getByRole('region', { name: 'Soup' })).toContainText('0 of 1 place taken');
  await expect(one.getByRole('region', { name: 'Dessert' })).toContainText('0 of 2 places taken');
  await expectAccessible(one);
  await one.getByRole('button', { name: `Open Tomato soup ${t}` }).click();
  await expect(one).toHaveURL(/\/records\//);

  // The second finds it full, and takes a place on the kheer.
  const two = await (await browser.newContext()).newPage();
  await signIn(two, second);
  await expect(two.getByRole('button', { name: `Open Tomato soup ${t}` })).toBeDisabled();
  await expect(two.getByText('Its one place is taken')).toBeVisible();
  await two.getByRole('button', { name: `Open Kheer ${t}` }).click();
  await expect(two).toHaveURL(/\/records\//);

  // The first may cook the kheer too, in its last place.
  await one.goto('/');
  await expect(one.getByRole('button', { name: `Continue Tomato soup ${t}` })).toBeVisible();
  await expect(one.getByRole('region', { name: 'Dessert' })).toContainText('1 of 2 places taken');
  await one.getByRole('button', { name: `Open Kheer ${t}` }).click();
  // Someone is on it already: the student says whether they cook it together (Phase 21a).
  await expect(one.getByRole('dialog')).toContainText(`How are you cooking Kheer ${t}?`);
  await expectAccessible(one);
  await one.getByRole('button', { name: 'Together with the student already on it' }).click();
  await expect(one).toHaveURL(/\/records\//);

  // The live view shows them as one team; the principal makes one of them cook alone.
  await boss.goto(`/sessions/${sessionId}/live`);
  const card = boss.getByRole('region', { name: `Kheer ${t}` });
  await expect(card.getByText('Team 1')).toHaveCount(2);
  await card
    .getByRole('button', { name: /^Change who /u })
    .first()
    .click();
  await expect(boss.getByRole('dialog')).toContainText(
    'The stores count a team’s ingredients once.',
  );
  await expectAccessible(boss);
  await boss.getByRole('button', { name: 'Alone, separately' }).click();
  await expect(card.getByText('Cooking alone')).toHaveCount(2);
  await expect(card.getByText('Team 1')).toHaveCount(0);

  // The first opened the soup by mistake: nothing is on it, so the place goes back (audit A8).
  await one.goto('/');
  await one.getByRole('button', { name: `Continue Tomato soup ${t}` }).click();
  await one.getByRole('button', { name: 'Not cooking this? Give the place back' }).click();
  await expect(one.getByRole('region', { name: 'Soup' })).toContainText('0 of 1 place taken');
  await two.goto('/');
  await two.getByRole('button', { name: `Open Tomato soup ${t}` }).click();
  await expect(two).toHaveURL(/\/records\//);
  // The principal takes a student off a dish from the live view in the same way.
  await boss.goto(`/sessions/${sessionId}/live`);
  const soupCard = boss.getByRole('region', { name: `Tomato soup ${t}` });
  await soupCard.getByRole('button', { name: /off this dish$/u }).click();
  await expect(soupCard).toContainText('Nobody yet.');
});

// Kishan, 13 Dec 2026: food cooked at an outside activity is recorded as in a lab (Phase 15h).
test('a student records a dish cooked at an outside activity', async ({
  browser,
  request,
  baseURL,
}) => {
  const t = tag();
  const base = String(baseURL);
  const [principal, student] = await Promise.all([
    makePerson(request, base, 'principal'),
    makePerson(request, base, 'student'),
  ]);
  const boss = await (await browser.newContext()).newPage();
  await staff(boss, principal);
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
      name: `Outing ${t}`,
      startYear: 2026,
      courseEndsOn: '2029-05-31',
    }),
  );
  await api(boss, 'POST', `/api/people/${student.id}/batch`, { batchId });
  const buffet = idOf(
    await api(boss, 'POST', '/api/catalogue/dishes', {
      code: `BF-${t}`,
      name: `Buffet biryani ${t}`,
      basePax: 50,
      lines: [],
    }),
  );
  await api(boss, 'POST', '/api/sessions', {
    kind: 'outside_activity',
    batchId,
    scheduledOn: todayInCollege(),
    startTime: startNow(),
    dishIds: [buffet],
  });
  const pupil = await (await browser.newContext()).newPage();
  await signIn(pupil, student);
  await expect(pupil.getByRole('heading', { name: 'Outside activity' })).toBeVisible();
  await pupil.getByRole('button', { name: `Open Buffet biryani ${t}` }).click();
  await expect(pupil).toHaveURL(/\/records\//);
});
