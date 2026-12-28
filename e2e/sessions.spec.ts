// Journey J3 in the browser: a professor plans a practical in a lab for the batch they teach, pastes
// a menu of the most dishes a practical takes (40), and copies it to another day; that batch's
// students see it on their home screen today, and another batch's students do not. A draft stays
// with staff.
import { randomBytes } from 'node:crypto';
import { type Page } from '@playwright/test';
import {
  expect,
  test,
  addVirtualAuthenticator,
  expectAccessible,
  makePerson,
  signIn,
  type TestPerson,
  choose,
  expectOptions,
} from './support.ts';

test.skip(({ browserName }) => browserName !== 'chromium', 'Staff sign in with a virtual passkey');

const tag = () => randomBytes(3).toString('hex');
// The test college keeps the default time zone.
const dayIn = (offset: number) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(
    new Date(Date.now() + offset * 86_400_000),
  );

/** Staff sign in and add a passkey, which also counts as a fresh check for sensitive actions. */
async function staff(page: Page, person: TestPerson) {
  await addVirtualAuthenticator(page);
  await signIn(page, person);
  await page.getByRole('button', { name: 'Add a passkey' }).click();
  await expect(page.getByRole('heading', { name: /Good to see you/ })).toBeVisible();
}

/** A call the signed-in page makes itself: same origin, its own cookies. Returns the new id. */
async function post(page: Page, path: string, data: object): Promise<string> {
  const result = await page.evaluate(
    async ([url, body]) => {
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      return { status: response.status, text: await response.text() };
    },
    [path, data] as const,
  );
  expect(result.status, result.text).toBe(200);
  const parsed: unknown = JSON.parse(result.text);
  return String(Reflect.get(Object(parsed), 'id') ?? '');
}

test('a professor plans and copies a lab; only that batch sees it today', async ({
  browser,
  request,
  baseURL,
}) => {
  test.slow();
  const base = String(baseURL);
  const t = tag();
  const newPage = async () => (await browser.newContext()).newPage();
  const [principal, professor, mine, theirs] = await Promise.all([
    makePerson(request, base, 'principal'),
    makePerson(request, base, 'professor'),
    makePerson(request, base, 'student'),
    makePerson(request, base, 'student'),
  ]);

  // The principal sets up two batches, a lab, 40 dishes, who teaches and who studies where.
  const boss = await newPage();
  await staff(boss, principal);
  const programmeId = await post(boss, '/api/academic/programmes', {
    name: `Programme ${t}`,
    code: `P-${t}`,
    durationSemesters: 6,
  });
  const batch = (name: string) =>
    post(boss, '/api/academic/batches', {
      programmeId,
      name,
      startYear: 2026,
      courseEndsOn: '2029-05-31',
    });
  const taught = await batch(`Lab ${t} A`);
  const other = await batch(`Lab ${t} B`);
  const dishNames = Array.from({ length: 40 }, (_, i) => `Dal ${t} ${i + 1}`);
  for (const [i, name] of dishNames.entries())
    await post(boss, '/api/catalogue/dishes', { code: `D${i}-${t}`, name, basePax: 4, lines: [] });
  await post(boss, '/api/labs', { name: `Kitchen ${t}` });
  await post(boss, `/api/academic/batches/${taught}/faculty`, { userId: professor.id });
  await post(boss, `/api/people/${mine.id}/batch`, { batchId: taught });
  await post(boss, `/api/people/${theirs.id}/batch`, { batchId: other });

  // The principal lists a subject's syllabus dishes on the academic screen.
  await post(boss, '/api/academic/subjects', {
    programmeId,
    semesterNo: 1,
    code: `S-${t}`,
    name: `Food production ${t}`,
  });
  await boss.goto('/academic');
  await boss
    .getByRole('listitem')
    .filter({ hasText: `S-${t} ` })
    .getByRole('button', { name: 'Syllabus dishes' })
    .click();
  const syllabus = boss.getByRole('dialog');
  await syllabus.getByRole('button', { name: 'Add a dish' }).click();
  // Codes are kept in capitals (audit A52).
  await choose(syllabus.getByLabel('Dish 1'), {
    label: `${dishNames[0]} · D0-${t.toUpperCase()}`,
  });
  await syllabus.getByRole('button', { name: 'Save' }).click();
  await expect(syllabus.getByText('Saved.')).toBeVisible();
  await expectAccessible(boss);

  // The professor has nothing today and plans a lab.
  // A phone whose own date is often a day behind the college's: the planner must use the
  // college's day (found on CI, 14 Dec 2026).
  const teacher = await (await browser.newContext({ timezoneId: 'Pacific/Pago_Pago' })).newPage();
  await staff(teacher, professor);
  await expect(teacher.getByText('No session today')).toBeVisible();
  await teacher.getByRole('button', { name: 'Open sessions' }).click();
  await expect(teacher.getByRole('heading', { name: 'Sessions', exact: true })).toBeVisible();
  await teacher.getByRole('button', { name: 'Plan a session' }).first().click();
  await expect(teacher.getByRole('heading', { name: 'When and where' })).toBeVisible();
  // Only the batch they teach is offered.
  await expectOptions(teacher.getByLabel('Batch'), [`P-${t.toUpperCase()} · Lab ${t} A`]);
  await teacher.getByLabel('Day', { exact: true }).fill(dayIn(0));
  await teacher.getByLabel('Starts at').fill('09:30');
  await teacher.getByRole('radio', { name: `Kitchen ${t}` }).click();
  // The menu as the professor writes it, one course a line.
  await teacher.getByLabel('Menu text').fill(`Main course: ${dishNames.join(', ')}`);
  await teacher.getByRole('button', { name: 'Add 40 dishes to the menu' }).click();
  await expect(teacher.getByText('40 dishes in 1 course').first()).toBeVisible();
  // A 41st dish cannot be added.
  await expect(
    teacher.getByRole('button', { name: 'Add dishes to Main course · Veg' }),
  ).toBeDisabled();
  await expect(teacher.getByRole('button', { name: 'Soup', exact: true })).toBeDisabled();
  await expectAccessible(teacher);
  await teacher.getByRole('button', { name: 'Publish now', exact: true }).click();
  await expect(teacher.getByRole('heading', { name: 'Sessions', exact: true })).toBeVisible();

  // Copied to tomorrow with its menu (J3.3).
  const row = teacher.getByRole('button', { name: new RegExp(`Lab ${t} A`) });
  await expect(row).toHaveCount(1);
  await row.click();
  await teacher.getByRole('button', { name: 'Copy to another batch or day' }).click();
  await expect(teacher.getByRole('heading', { name: 'Copy a practical' })).toBeVisible();
  await expect(teacher.getByText('40 dishes in 1 course').first()).toBeVisible();
  await teacher.getByLabel('Day', { exact: true }).fill(dayIn(1));
  await teacher.getByRole('button', { name: 'Publish now', exact: true }).click();
  await expect(row).toHaveCount(2);

  // A draft for later today, with no lab and no menu yet, is for staff only.
  await teacher.getByRole('button', { name: 'Plan a session' }).first().click();
  await expect(teacher.getByRole('heading', { name: 'When and where' })).toBeVisible();
  await teacher.getByLabel('Starts at').fill('15:00');
  await teacher.getByRole('radio', { name: /Keep as a draft/ }).click();
  await teacher.getByRole('button', { name: 'Save draft' }).click();
  await expect(row).toHaveCount(3);

  // That batch's student sees today's lab; the other batch's student does not (J3.2).
  const pupil = await newPage();
  await signIn(pupil, mine);
  await expect(pupil.getByRole('heading', { name: 'Kitchen lab' })).toHaveCount(1);
  await expect(pupil.getByText(dishNames[0] ?? '', { exact: true })).toBeVisible();
  await expectAccessible(pupil);
  const outsider = await newPage();
  await signIn(outsider, theirs);
  await expect(outsider.getByText('No lab today')).toBeVisible();
  await expect(outsider.getByText(dishNames[0] ?? '')).toHaveCount(0);
});
