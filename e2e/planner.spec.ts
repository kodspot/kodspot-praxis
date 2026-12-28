// The practical planner (Phase 15d) in the browser: a dish a professor makes from the dish panel
// lands in its course, its recipe opens from its badge, the dish's own pax, team size and note are
// kept, and a practical published at a later time is saved as scheduled.
import {
  expect,
  test,
  expectAccessible,
  idOf,
  makePerson,
  pageApi as api,
  staffWithPasskey as staff,
  tag,
  choose,
} from './support.ts';

test.skip(({ browserName }) => browserName !== 'chromium', 'Staff sign in with a virtual passkey');

const dayIn = (offset: number) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(
    new Date(Date.now() + offset * 86_400_000),
  );

test('a professor builds a menu course by course and publishes it later', async ({
  browser,
  request,
  baseURL,
}) => {
  test.slow();
  const t = tag();
  const [principal, professor] = await Promise.all([
    makePerson(request, String(baseURL), 'principal'),
    makePerson(request, String(baseURL), 'professor'),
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
      name: `Pastry ${t}`,
      startYear: 2026,
      courseEndsOn: '2029-05-31',
    }),
  );
  await api(head, 'POST', `/api/academic/batches/${batchId}/faculty`, { userId: professor.id });
  await api(head, 'POST', '/api/labs', { name: `Pastry lab ${t}` });
  // A catalogue dish with no course of its own (as many are before a college sorts them).
  await api(head, 'POST', '/api/catalogue/dishes', {
    code: `HAL-${t}`,
    name: `Halwa ${t}`,
    basePax: 4,
    lines: [],
  });

  // The professor plans it: they see only their own batches' practicals. Their laptop's clock is
  // set to another zone: the publish time is the college's all the same (audit A60).
  const boss = await (await browser.newContext({ timezoneId: 'America/New_York' })).newPage();
  await staff(boss, professor);

  await boss.goto('/sessions/new');
  await expect(boss.getByRole('heading', { name: 'When and where' })).toBeVisible();
  // A programme's code is kept in capitals (audit A52).
  await choose(boss.getByLabel('Batch'), { label: `P-${t.toUpperCase()} · Pastry ${t}` });
  await boss.getByLabel('Day', { exact: true }).fill(dayIn(2));
  await boss.getByRole('radio', { name: `Pastry lab ${t}` }).click();

  // A dish the catalogue does not have yet is made from the panel, in the course it was opened for.
  await boss.getByRole('button', { name: 'Dessert', exact: true }).click();
  const panel = boss.getByRole('dialog');
  await panel.getByLabel('Search dishes').fill(`Kheer ${t}`);
  await expect(panel.getByText('No dish matches. Create it below.')).toBeVisible();
  await panel.getByRole('button', { name: `Create “Kheer ${t}”` }).click();
  await expect(panel).toBeHidden();
  const dessert = boss.getByRole('region', { name: 'Dessert' });
  await expect(dessert.getByText(`Kheer ${t}`, { exact: true })).toBeVisible();

  // A dish with no course, found under "All courses", goes in the course the panel was opened for,
  // not under "No course" (acceptance, 14 Dec 2026).
  await dessert.getByRole('button', { name: 'Add dishes to Dessert' }).click();
  const more = boss.getByRole('dialog');
  await more.getByRole('tab', { name: 'All courses' }).click();
  await more.getByLabel('Search dishes').fill(`Halwa ${t}`);
  await more.getByRole('checkbox', { name: new RegExp(`Halwa ${t}`) }).check();
  await more.getByRole('button', { name: 'Add 1 dish' }).click();
  await expect(more).toBeHidden();
  await expect(dessert.getByText(`Halwa ${t}`, { exact: true })).toBeVisible();
  await expect(boss.getByRole('region', { name: 'No course' })).toHaveCount(0);

  // Its recipe is completed from its badge, without leaving the planner.
  await dessert
    .getByRole('button', { name: `No recipe yet: open the recipe of Kheer ${t}` })
    .click();
  const recipe = boss.getByRole('dialog');
  await expect(recipe.getByRole('heading', { name: `Kheer ${t}` })).toBeVisible();
  await boss.keyboard.press('Escape');
  await expect(recipe).toBeHidden();

  // The dish's own pax, a bigger team and a note for this practical.
  await boss.getByLabel(`Pax for Kheer ${t}`).fill('12');
  await boss.getByRole('button', { name: `Bigger team for Kheer ${t}` }).click();
  await boss.getByRole('button', { name: `Add a note for Kheer ${t}` }).click();
  const note = boss.getByLabel(`Note for Kheer ${t} (this practical only)`);
  await note.fill('Use full-cream milk.');

  // Saved now, seen by students from tomorrow morning.
  await boss.getByRole('radio', { name: /Publish at a time/ }).click();
  await boss.getByLabel('Publish at').fill(`${dayIn(1)}T08:00`);
  await expectAccessible(boss);
  await boss.getByRole('button', { name: 'Schedule' }).click();
  await expect(boss.getByRole('heading', { name: 'Sessions', exact: true })).toBeVisible();
  const row = boss.getByRole('button', { name: new RegExp(`Pastry ${t}`) });
  await expect(row).toContainText('Scheduled');

  // Opened again, it is as it was left.
  await row.click();
  await expect(boss.getByLabel(`Pax for Kheer ${t}`)).toHaveValue('12');
  await expect(note).toHaveValue('Use full-cream milk.');
  await expect(boss.getByRole('region', { name: 'Dessert' })).toContainText('Team4');
  await expect(boss.getByRole('radio', { name: /Publish at a time/ })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await expect(boss.getByLabel('Publish at')).toHaveValue(`${dayIn(1)}T08:00`);
  const id = /\/sessions\/([0-9a-f-]{36})/.exec(boss.url())?.[1] ?? '';
  const stored = await api(head, 'GET', `/api/sessions/${id}`);
  // 08:00 in Kolkata, whatever the laptop's zone.
  expect(Reflect.get(Object(stored), 'publishedAt')).toBe(`${dayIn(1)}T02:30:00.000Z`);

  // Audit A24: the principal saves a change while the professor has it open. The professor's save
  // is refused with what they typed kept, and taken when made again.
  await api(head, 'PATCH', `/api/sessions/${id}`, {
    scheduledOn: dayIn(2),
    startTime: '09:30',
    pax: 30,
  });
  // The professor's Wi-Fi drops and comes back: the app reads the practical again in the
  // background, and the form's own copy still decides (review of A24).
  const reread = boss.waitForResponse(
    (r) => r.request().method() === 'GET' && r.url().endsWith(`/api/sessions/${id}`),
  );
  await boss.context().setOffline(true);
  await boss.context().setOffline(false);
  await reread;
  await note.fill('Use full-cream milk, warmed.');
  await boss.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(boss.getByText(/Someone else saved this practical/)).toBeVisible();
  await expect(note).toHaveValue('Use full-cream milk, warmed.');
  await boss.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(boss.getByText('Saved.')).toBeVisible();
});
