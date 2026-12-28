// Journey J7 in the browser (PLAN.md Phase 6 QA script): a professor returns one record and reviews
// ten in a row (on a laptop with Ctrl + Enter, on a phone with the button); the student is told in
// the inbox and sees the return note; a review changes after sign-off with a reason; when the
// principal hides marks, the student's own network answers do not carry them; with marking off,
// a review is feedback only.
import { type Page } from '@playwright/test';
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

test('a professor reviews a class in one pass; the student sees only what the college shows', async ({
  browser,
  request,
  baseURL,
}) => {
  test.slow();
  const base = String(baseURL);
  const t = tag();
  const laptop = test.info().project.name === 'laptop';
  const newPage = async () => (await browser.newContext()).newPage();
  const [principal, professor, student] = await Promise.all([
    makePerson(request, base, 'principal'),
    makePerson(request, base, 'professor'),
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
  const dishName = `Khichdi ${t}`;
  const dishId = idOf(
    await api(boss, 'POST', '/api/catalogue/dishes', {
      code: `R-${t}`,
      name: dishName,
      basePax: 4,
      lines: [{ ingredientId: rice, quantity: 200, unitId: grams }],
    }),
  );
  const programmeId = idOf(
    await api(boss, 'POST', '/api/academic/programmes', {
      name: `Programme ${t}`,
      code: `V-${t}`,
      durationSemesters: 6,
    }),
  );
  const batchId = idOf(
    await api(boss, 'POST', '/api/academic/batches', {
      programmeId,
      name: `Review ${t}`,
      startYear: 2026,
      courseEndsOn: '2029-05-31',
    }),
  );
  await api(boss, 'POST', `/api/academic/batches/${batchId}/faculty`, { userId: professor.id });
  await api(boss, 'POST', `/api/people/${student.id}/batch`, { batchId });

  // Eleven records written and submitted: one to return, ten to review.
  const pupil = await newPage();
  await signIn(pupil, student);
  await expect(pupil.getByRole('heading', { name: /Good to see you/ })).toBeVisible();
  const records: string[] = [];
  for (let i = 0; i < 11; i++) {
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
    await api(pupil, 'PATCH', `/api/records/${id}`, { method: `Rinse, cook, temper (${i}).` });
    await api(pupil, 'POST', `/api/records/${id}/submit`, {});
    records.push(id);
  }

  // The professor opens the queue: the oldest first.
  const teacher = await newPage();
  await staff(teacher, professor);
  await teacher.getByRole('link', { name: 'Reviews' }).first().click();
  await expect(teacher.getByRole('button', { name: /Sheet/ })).toHaveCount(11);
  await expectAccessible(teacher);
  await teacher.getByRole('button', { name: /Sheet 1\b/ }).click();

  // The first goes back to the student with a note; the next opens.
  await expect(teacher.getByRole('heading', { name: 'Your review' })).toBeVisible();
  // What is typed while a draft is being saved stays, and the next save takes it.
  const held = Promise.withResolvers<void>();
  await teacher.route('**/review', async (route) => {
    if (route.request().method() === 'PUT') await held.promise;
    await route.continue();
  });
  const words = teacher.getByLabel("Chef's feedback");
  await words.fill('Good');
  await teacher.getByRole('button', { name: 'Save draft' }).click();
  await words.fill('Good, and tidy');
  held.resolve();
  await expect(teacher.getByText('Saved as a draft.')).toBeVisible();
  await expect(words).toHaveValue('Good, and tidy');
  await teacher.unroute('**/review');
  await teacher.getByRole('button', { name: 'Save draft' }).click();
  await expect
    .poll(async () =>
      JSON.stringify(await api(teacher, 'GET', `/api/records/${records[0]}/review`)),
    )
    .toContain('Good, and tidy');
  await teacher.getByRole('button', { name: 'Return for correction' }).click();
  const sheet = teacher.getByRole('dialog');
  await sheet.getByLabel('Note for the student').fill('Add the tempering step.');
  // Ctrl + Enter in the note does not sign the record off: it is returned, as the inbox shows below.
  await sheet.getByLabel('Note for the student').press('Control+Enter');
  await sheet.getByRole('button', { name: 'Return to the student' }).click();
  await expect(teacher).toHaveURL(new RegExp(`/reviews/${records[1]}$`));
  await expectAccessible(teacher);

  // Ten in a row.
  for (let i = 1; i <= 10; i++) {
    await expect(teacher).toHaveURL(new RegExp(`/reviews/${records[i]}$`));
    await expect(teacher.getByText(`Rinse, cook, temper (${i}).`)).toBeVisible();
    await choose(teacher.getByLabel('Rating'), '4');
    await teacher.getByLabel('Marks out of 10').fill('8');
    const feedback = teacher.getByLabel("Chef's feedback");
    await feedback.fill(`Good work ${i}.`);
    if (laptop) await feedback.press('Control+Enter');
    else await teacher.getByRole('button', { name: 'Sign off and open the next' }).click();
  }
  await expect(teacher).toHaveURL(/\/reviews$/);
  await expect(teacher.getByText('Nothing to review')).toBeVisible();

  // The student hears of both, and sees the note on the returned record.
  await pupil.goto('/inbox');
  await expect(pupil.getByText(`Your ${dishName} record came back for correction`)).toBeVisible();
  await expect(pupil.getByText(`Your ${dishName} record was reviewed`)).toHaveCount(10);
  await expectAccessible(pupil);
  await pupil.getByText(`Your ${dishName} record came back for correction`).click();
  await expect(pupil).toHaveURL(new RegExp(`/records/${records[0]}$`));
  await expect(pupil.getByText('Add the tempering step.')).toBeVisible();
  await expect(pupil.getByLabel('Method')).toBeEditable();

  // A signed-off review changes with a reason.
  await teacher.getByRole('tab', { name: 'Reviewed' }).click();
  await teacher.getByRole('button', { name: /Sheet 11\b/ }).click();
  await teacher.getByRole('button', { name: 'Change the review' }).click();
  await teacher.getByLabel('Marks out of 10').fill('9');
  await teacher.getByLabel('Why it changes').fill('Recounted the garnish');
  await teacher.getByRole('button', { name: 'Save the change' }).click();
  await expect(teacher.getByText('Marks: 9 out of 10')).toBeVisible();

  // The principal hides marks: the student's own answers no longer carry them.
  try {
    await boss.goto('/settings');
    // The marking card: Settings has a Save for each card.
    const marking = boss.getByRole('heading', { name: 'Marking' }).locator('..');
    await boss.getByRole('switch', { name: 'Students see their marks' }).click();
    await marking.getByRole('button', { name: 'Save' }).click();
    await expect(marking.getByText('Saved.')).toBeVisible();
    await expectAccessible(boss);
    const reviewed = records[10] ?? '';
    const answer = pupil.waitForResponse((r) => r.url().endsWith(`/api/records/${reviewed}`));
    await pupil.goto(`/records/${reviewed}`);
    const body = await (await answer).text();
    expect(body).not.toContain('marksAwarded');
    expect(body).not.toContain('marksMax');
    await expect(pupil.getByText('Rating: 4 of 5')).toBeVisible();
    await expect(pupil.getByText('Good work 10.')).toBeVisible();
    await expect(pupil.getByText(/^Marks:/)).toHaveCount(0);

    // With marking off, a review is feedback only.
    await boss.getByRole('switch', { name: 'Ratings and marks' }).click();
    await marking.getByRole('button', { name: 'Save' }).click();
    await expect(marking.getByText('Saved.')).toBeVisible();
    await teacher.reload();
    await teacher.getByRole('button', { name: 'Change the review' }).click();
    await expect(
      teacher.getByText('Marking is off at your college: give feedback only.'),
    ).toBeVisible();
    await expect(teacher.getByLabel('Rating')).toHaveCount(0);
  } finally {
    await resetMarking(boss);
  }
});

/** Leaves the college as the next test expects it. */
async function resetMarking(page: Page) {
  await api(page, 'PUT', '/api/settings/marking', {
    enabled: true,
    showRating: true,
    showMarks: true,
    marksMax: 10,
  });
}
