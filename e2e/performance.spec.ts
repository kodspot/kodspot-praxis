// The performance budget (DESIGN_SYSTEM.md section 8), measured on the production build the
// students get: the first load's script, the largest paint on a slow 4G phone, and the editor's
// answer with the CPU slowed four times like a mid-range phone. The development build is several
// times slower and is not what ships.
import { gzipSync } from 'node:zlib';
import {
  expect,
  test,
  idOf,
  makePerson,
  pageApi as api,
  signIn,
  staffWithPasskey as staff,
  tag,
  nowInCollege as startNow,
  todayInCollege as today,
} from './support.ts';
import { ingredientRow } from './ingredient-table.ts';

test.skip(({ browserName }) => browserName !== 'chromium', 'Staff sign in with a virtual passkey');

test('the first load is 170 KB of script or less, compressed', async ({ request, baseURL }) => {
  // Node does not resolve *.localhost as browsers do: the loopback address, the college by Host.
  const get = (path: string) => {
    const url = new URL(path, String(baseURL));
    const host = url.host;
    if (url.hostname.endsWith('.localhost')) url.hostname = '127.0.0.1';
    return request.get(url.href, { headers: { host } });
  };
  const html = await (await get('/')).text();
  // Every script the page asks for before it runs: its own tags and their preloads.
  const scripts = new Set(
    [
      ...html.matchAll(
        /<(?:script[^>]*\ssrc|link[^>]*rel="modulepreload"[^>]*\shref)="([^"]+\.js)"/g,
      ),
    ].map((m) => m[1] ?? ''),
  );
  // Not measured by halves: the preloads are found too, and each one answers as a script, not as
  // the page a missing path would get (review, 6 Dec 2026).
  expect(html).toMatch(/rel="modulepreload"/);
  expect(scripts.size).toBe(
    (html.match(/<script[^>]*\ssrc=/g) ?? []).length +
      (html.match(/rel="modulepreload"/g) ?? []).length,
  );
  let bytes = 0;
  for (const src of scripts) {
    const response = await get(src);
    expect(response.status(), src).toBe(200);
    expect(response.headers()['content-type'], src).toContain('javascript');
    bytes += gzipSync(await response.body(), { level: 9 }).length;
  }
  expect(Math.round(bytes / 102.4) / 10).toBeLessThanOrEqual(170);
});

test('the built app keeps to its own security policy, and asks for its install card with the sign-in cookie', async ({
  page,
  request,
  baseURL,
}) => {
  const blocked: string[] = [];
  page.on('console', (m) => {
    if (m.text().includes('Content Security Policy')) blocked.push(m.text().slice(0, 120));
  });
  const principal = await makePerson(request, String(baseURL), 'principal');
  await staff(page, principal);
  await page.goto('/catalogue');
  await expect(page.locator('h1')).toBeVisible();
  // A font inlined by the build is a data: URL, which the policy refuses (Kishan, 7 Dec 2026).
  expect(blocked).toEqual([]);
  // Behind Cloudflare Access on dev, a manifest fetched without cookies is sent to the login page,
  // and the app cannot be installed.
  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute(
    'crossorigin',
    'use-credentials',
  );
});

test('the sign-in page shows its largest content within 2.5 s on a slow 4G phone', async ({
  page,
  browser,
  baseURL,
}) => {
  // A server answers its first visits slowly while it warms up, as a student's never does: warm
  // it from another browser profile, so this page still comes with nothing cached.
  const warm = await browser.newContext({ baseURL: String(baseURL) });
  await (await warm.newPage()).goto('/');
  await warm.close();
  // Lighthouse's mobile settings: 150 ms round trips, 1.6 Mbit/s down, the CPU four times slower.
  const devtools = await page.context().newCDPSession(page);
  await devtools.send('Network.enable');
  await devtools.send('Network.emulateNetworkConditions', {
    offline: false,
    latency: 150,
    downloadThroughput: (1.6 * 1024 * 1024) / 8,
    uploadThroughput: (750 * 1024) / 8,
  });
  await devtools.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  const largest = await page.evaluate(
    () =>
      new Promise<number>((resolve) => {
        new PerformanceObserver((list) =>
          resolve(list.getEntries().at(-1)?.startTime ?? Infinity),
        ).observe({ type: 'largest-contentful-paint', buffered: true });
      }),
  );
  test.info().annotations.push({ type: 'largest paint', description: `${Math.round(largest)} ms` });
  expect(largest).toBeLessThan(2500);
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
    startTime: startNow(),
    dishIds: [dishId],
  });

  const pupil = await newPage();
  await signIn(pupil, student);
  await pupil.getByRole('button', { name: `Open ${dishName}` }).click();
  await expect(ingredientRow(pupil, 60)).toBeVisible();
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
  await ingredientRow(pupil, 31).click();
  const editor = pupil.getByRole('dialog');
  await editor.getByLabel('Quantity').fill('');
  await editor.getByLabel('Quantity').pressSequentially('123');
  await editor.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(editor).toBeHidden();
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
