// Journey J4 in the browser: a student opens today's dish and gets a filled sheet, changes pax after
// editing one line by hand, requests a missing ingredient that the principal then adds, and the
// record saves itself; another student cannot open it.
import { randomBytes } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import {
  addVirtualAuthenticator,
  expectAccessible,
  makePerson,
  signIn,
  type TestPerson,
} from './support.ts';

test.skip(({ browserName }) => browserName !== 'chromium', 'Staff sign in with a virtual passkey');

const tag = () => randomBytes(3).toString('hex');
const today = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());

async function staff(page: Page, person: TestPerson) {
  await addVirtualAuthenticator(page);
  await signIn(page, person);
  await page.getByRole('button', { name: 'Add a passkey' }).click();
  await expect(page.getByRole('heading', { name: /Good to see you/ })).toBeVisible();
}

/** A call the signed-in page makes itself. Returns the parsed answer. */
async function api(page: Page, method: string, path: string, data?: object): Promise<unknown> {
  const result = await page.evaluate(
    async ([verb, url, body]) => {
      const response = await fetch(url, {
        method: verb,
        headers: { 'content-type': 'application/json' },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      return { status: response.status, text: await response.text() };
    },
    [method, path, data] as const,
  );
  expect(result.status, result.text).toBe(200);
  return JSON.parse(result.text);
}
const idOf = (value: unknown) => String(Reflect.get(Object(value), 'id') ?? '');

test('a student fills a sheet from the catalogue, rescales it and requests an ingredient', async ({
  browser,
  request,
  baseURL,
}) => {
  test.slow();
  const base = String(baseURL);
  const t = tag();
  const newPage = async () => (await browser.newContext()).newPage();
  const [principal, student, other] = await Promise.all([
    makePerson(request, base, 'principal'),
    makePerson(request, base, 'student'),
    makePerson(request, base, 'student'),
  ]);

  // The principal: a dish with three lines, a batch, today's lab.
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
  const rice = await ingredient(`Rice ${t}`, 'g');
  const ghee = await ingredient(`Ghee ${t}`, 'ml');
  const salt = await ingredient(`Salt ${t}`, 'g');
  const dishName = `Jeera rice ${t}`;
  const dishId = idOf(
    await api(boss, 'POST', '/api/catalogue/dishes', {
      code: `JR-${t}`,
      name: dishName,
      basePax: 4,
      lines: [
        { ingredientId: rice, quantity: 250, unitId: unit('g'), miseEnPlace: 'washed' },
        { ingredientId: ghee, quantity: 30, unitId: unit('ml') },
        { ingredientId: salt, quantity: 5, unitId: unit('g') },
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
  await api(boss, 'POST', `/api/people/${other.id}/batch`, { batchId });
  await api(boss, 'POST', '/api/sessions', {
    kind: 'kitchen_lab',
    batchId,
    scheduledOn: today(),
    startTime: '09:30',
    dishIds: [dishId],
  });

  // The student opens the dish from the home screen: a filled sheet.
  const pupil = await newPage();
  await signIn(pupil, student);
  await pupil.getByRole('button', { name: `Open ${dishName}` }).click();
  await expect(pupil.getByRole('heading', { name: dishName })).toBeVisible();
  await expect(pupil.getByLabel('Ingredient 1', { exact: true })).toHaveValue(`Rice ${t}`);
  await expect(pupil.getByLabel('Quantity').first()).toHaveValue('250');

  // Ghee by hand, then pax several times: rice scales, ghee keeps its value and is marked.
  await pupil.getByLabel('Quantity').nth(1).fill('45');
  for (let i = 0; i < 4; i++) await pupil.getByRole('button', { name: 'More people' }).click();
  await expect(pupil.getByLabel('Pax')).toHaveValue('8');
  await expect(pupil.getByLabel('Quantity').first()).toHaveValue('500');
  await expect(pupil.getByLabel('Quantity').nth(1)).toHaveValue('45');
  await expect(pupil.getByText('Changed by you: pax changes leave it alone')).toHaveCount(1);

  // A missing ingredient becomes a request.
  const missing = `Kasuri methi ${t}`;
  await pupil.getByRole('button', { name: 'Add an ingredient' }).click();
  await pupil.getByLabel('Ingredient 4', { exact: true }).fill(missing);
  await pupil.getByLabel('Quantity').nth(3).fill('2');
  // A quantity needs its unit before the table saves.
  await expect(pupil.getByText('Choose the unit for this quantity.')).toBeVisible();
  await pupil.getByLabel('Unit').nth(3).selectOption({ label: 'g' });
  await expect(pupil.getByText('Requested: waiting for the catalogue')).toBeVisible();
  await expect(pupil.getByRole('status').filter({ hasText: 'Saved' })).toBeVisible();
  await expectAccessible(pupil);

  // A value the server would refuse is held back and named; everything else still saves.
  await pupil.getByLabel('Temperature (°C)').fill('450');
  await expect(pupil.getByText('A whole number from -40 to 400.')).toBeVisible();
  await pupil.getByLabel('Method').fill('Rinse the rice twice.');
  await expect(
    pupil.getByRole('status').filter({ hasText: 'Fix the highlighted field' }),
  ).toBeVisible();
  await pupil.getByLabel('Temperature (°C)').fill('180');
  await expect(pupil.getByRole('status').filter({ hasText: 'Saved' })).toBeVisible();

  // Typing without a pause still saves within two seconds of the first change (J4.8).
  const recordId = pupil.url().split('/').at(-1) ?? '';
  const typing = pupil.getByLabel('Additional note').pressSequentially('x'.repeat(40), {
    delay: 100,
  });
  await pupil.waitForTimeout(2500);
  const notesSoFar = await pupil.evaluate(async (id) => {
    const response = await fetch(`/api/records/${id}`);
    const body: unknown = await response.json();
    return String(Reflect.get(Object(body), 'notes') ?? '');
  }, recordId);
  expect(notesSoFar.length).toBeGreaterThan(0);
  await typing;

  // Clearing a name to retype it keeps what is typed, even after a pause.
  const name1 = pupil.getByLabel('Ingredient 1', { exact: true });
  await name1.fill('');
  await pupil.waitForTimeout(1800);
  await name1.pressSequentially(`Rice ${t}`);
  await expect(name1).toHaveValue(`Rice ${t}`);

  // Leaving inside the app straight after a change saves it first, and opening the record
  // again shows the saved sheet, not the one first loaded.
  const url = pupil.url();
  await pupil.getByLabel('Quantity').nth(2).fill('9');
  await pupil.getByRole('link', { name: 'Today' }).first().click();
  await pupil.getByRole('button', { name: `Continue ${dishName}` }).click();
  await expect(pupil.getByLabel('Quantity').nth(2)).toHaveValue('9');
  await expect(pupil.getByLabel('Method')).toHaveValue('Rinse the rice twice.');
  await expect(pupil.getByLabel('Ingredient 4', { exact: true })).toHaveValue(missing);

  // Saved on the server: a fresh load shows the same sheet.
  await pupil.reload();
  await expect(pupil.getByLabel('Pax')).toHaveValue('8');
  await expect(pupil.getByLabel('Quantity').nth(1)).toHaveValue('45');
  await expect(pupil.getByLabel('Temperature (°C)')).toHaveValue('180');
  await expect(pupil.getByLabel('Ingredient 4', { exact: true })).toHaveValue(missing);

  // The principal adds it to the catalogue from the queue; the line links to it.
  await boss.goto('/catalogue');
  await boss.getByRole('tab', { name: 'Requests' }).click();
  await boss.getByRole('button', { name: new RegExp(missing) }).click();
  const sheet = boss.getByRole('dialog');
  await sheet.getByLabel('Name', { exact: true }).fill(`Dried fenugreek ${t}`);
  await sheet.getByRole('button', { name: 'Add to the catalogue' }).click();
  await expect(sheet).toBeHidden();
  await pupil.reload();
  await expect(pupil.getByLabel('Ingredient 4', { exact: true })).toHaveValue(
    `Dried fenugreek ${t}`,
  );
  await expect(pupil.getByText('Requested: waiting for the catalogue')).toHaveCount(0);

  // Another student of the same batch cannot open it.
  const peer = await newPage();
  await signIn(peer, other);
  await expect(peer.getByRole('heading', { name: /Good to see you/ })).toBeVisible();
  await peer.goto(url);
  await expect(peer.getByText('There is no such record, or it is not yours to see.')).toBeVisible();
});

test('the editor answers within 200 ms with 60 lines on a slowed phone', async ({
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
  const ingredients: string[] = [];
  for (let i = 0; i < 20; i++)
    ingredients.push(
      idOf(
        await api(boss, 'POST', '/api/catalogue/ingredients', {
          name: `Item ${t} ${i}`,
          defaultUnitId: grams,
        }),
      ),
    );
  const dishName = `Big dish ${t}`;
  const dishId = idOf(
    await api(boss, 'POST', '/api/catalogue/dishes', {
      code: `BD-${t}`,
      name: dishName,
      basePax: 4,
      lines: Array.from({ length: 60 }, (_, i) => ({
        ingredientId: ingredients[i % 20],
        quantity: 10 + i,
        unitId: grams,
        miseEnPlace: `cut ${i}`,
      })),
    }),
  );
  const programmeId = idOf(
    await api(boss, 'POST', '/api/academic/programmes', {
      name: `Programme ${t}`,
      code: `Q-${t}`,
      durationSemesters: 6,
    }),
  );
  const batchId = idOf(
    await api(boss, 'POST', '/api/academic/batches', {
      programmeId,
      name: `Big ${t}`,
      startYear: 2026,
      courseEndsOn: '2029-05-31',
    }),
  );
  await api(boss, 'POST', `/api/people/${student.id}/batch`, { batchId });
  await api(boss, 'POST', '/api/sessions', {
    kind: 'kitchen_lab',
    batchId,
    scheduledOn: today(),
    startTime: '09:30',
    dishIds: [dishId],
  });

  const pupil = await newPage();
  await signIn(pupil, student);
  await pupil.getByRole('button', { name: `Open ${dishName}` }).click();
  await expect(pupil.getByLabel('Ingredient 60', { exact: true })).toBeVisible();
  // A mid-range phone is about four times slower than this machine.
  const cdp = await pupil.context().newCDPSession(pupil);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  await pupil.evaluate(() => {
    const durations: string[] = [];
    Reflect.set(window, 'praxisDurations', durations);
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) durations.push(`${entry.duration} ${entry.name}`);
    }).observe({
      type: 'event',
      buffered: false,
      durationThreshold: 16,
    } as PerformanceObserverInit);
  });
  // Rescaling rewrites every line; typing changes one.
  for (let i = 0; i < 3; i++) await pupil.getByRole('button', { name: 'More people' }).click();
  await pupil.getByLabel('Quantity').nth(30).fill('');
  await pupil.getByLabel('Quantity').nth(30).pressSequentially('123');
  await pupil.getByLabel('Method').pressSequentially('Rinse twice.');
  await expect(pupil.getByRole('status').filter({ hasText: 'Saved' })).toBeVisible({
    timeout: 15_000,
  });
  const durations = await pupil.evaluate(() => {
    const value: unknown = Reflect.get(window, 'praxisDurations');
    return Array.isArray(value) ? value.map(String) : [];
  });
  const slowest = Math.max(...durations.map((d) => Number.parseFloat(d)));
  expect(durations.length).toBeGreaterThan(0);
  expect(slowest, durations.join(', ')).toBeLessThan(200);
});
