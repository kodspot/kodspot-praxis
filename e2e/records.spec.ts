// Journey J4 in the browser: a student opens today's dish and gets a filled sheet, changes pax after
// editing one line by hand, requests a missing ingredient that the principal then adds, and the
// record saves itself; another student cannot open it.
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
import { addLine, editLine, expectLine, ingredientRow } from './ingredient-table.ts';

test('a student fills a sheet from the catalogue, rescales it and requests an ingredient', async ({
  browser,
  request,
  baseURL,
  browserName,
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
  const sessionId = idOf(
    await api(boss, 'POST', '/api/sessions', {
      kind: 'kitchen_lab',
      batchId,
      scheduledOn: today(),
      startTime: startNow(),
      dishIds: [dishId],
    }),
  );
  // Photos are taken whatever the time of day the tests run.
  await api(boss, 'POST', `/api/sessions/${sessionId}/upload-window`, { minutes: 240 });

  // The student opens the dish from the home screen: a filled sheet.
  const pupil = await newPage();
  await signIn(pupil, student);
  await pupil.getByRole('button', { name: `Open ${dishName}` }).click();
  await expect(pupil.getByRole('heading', { name: dishName })).toBeVisible();
  await expectLine(pupil, 1, `Rice ${t}`, '250 g');

  // Ghee by hand, then pax several times: rice scales, ghee keeps its value and is marked.
  await editLine(pupil, 2, { quantity: '45' });
  for (let i = 0; i < 4; i++) await pupil.getByRole('button', { name: 'More people' }).click();
  await expect(pupil.getByLabel('Pax')).toHaveValue('8');
  // Once the pax is saved, so are the rows that follow it.
  await expect(pupil.getByRole('status').filter({ hasText: /^Saved$/ })).toBeVisible();
  await expect(ingredientRow(pupil, 1)).toContainText('Saved');
  await expect(ingredientRow(pupil, 1)).not.toContainText('Not saved');
  await expectLine(pupil, 1, `Rice ${t}`, '500 g');
  await expectLine(pupil, 2, `Ghee ${t}`, '45 ml');
  await expect(pupil.getByText(/^Changed by you/)).toHaveCount(1);

  // A missing ingredient becomes a request.
  const missing = `Kasuri methi ${t}`;
  await pupil.getByRole('button', { name: 'Add an ingredient' }).click();
  const editor = pupil.getByRole('dialog');
  await editor.getByLabel('Ingredient', { exact: true }).fill(missing);
  await editor.getByLabel('Quantity').fill('2');
  // A quantity needs its unit before the line saves.
  await editor.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(editor.getByText('Choose the unit for this quantity.')).toBeVisible();
  await expectAccessible(pupil);
  await choose(editor.getByLabel('Unit', { exact: true }), { label: 'g' });
  await editor.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(editor).toBeHidden();
  await expectLine(pupil, 4, missing, '2 g');
  await expect(pupil.getByText('Requested: waiting for the catalogue')).toBeVisible();
  await expect(pupil.getByRole('status').filter({ hasText: 'Saved' })).toBeVisible();
  await expectAccessible(pupil);

  // Retyping a requested name asks again under the new name; the old request leaves the queue.
  const first = `Ajwain ${t}`;
  const second = `Carom seeds ${t}`;
  // Saving a name not in the catalogue asks the catalogue for it.
  await addLine(pupil, { name: first, quantity: '1', unit: 'g' });
  await expect(pupil.getByText('Requested: waiting for the catalogue')).toHaveCount(2);
  await editLine(pupil, 5, { name: second });
  await expect(pupil.getByText('Requested: waiting for the catalogue')).toHaveCount(2);
  await expect(pupil.getByRole('status').filter({ hasText: 'Saved' })).toBeVisible();
  const queued = JSON.stringify(await api(boss, 'GET', '/api/ingredient-requests'));
  expect(queued).toContain(second);
  expect(queued).not.toContain(first);
  await ingredientRow(pupil, 5).click();
  await pupil.getByRole('dialog').getByRole('button', { name: 'Remove ingredient 5' }).click();
  await pupil.getByRole('dialog').getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(ingredientRow(pupil, 5)).toHaveCount(0);
  await expect(pupil.getByRole('status').filter({ hasText: 'Saved' })).toBeVisible();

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

  // Clearing a name to retype it keeps what is typed, even after a pause while saves run.
  await ingredientRow(pupil, 1).click();
  const name1 = pupil.getByRole('dialog').getByLabel('Ingredient', { exact: true });
  await name1.fill('');
  await pupil.waitForTimeout(1800);
  await name1.pressSequentially(`Rice ${t}`);
  await expect(name1).toHaveValue(`Rice ${t}`);
  await pupil.getByRole('dialog').getByRole('button', { name: 'Save', exact: true }).click();
  await expectLine(pupil, 1, `Rice ${t}`, '500 g');

  // Leaving inside the app straight after a change saves it first, and opening the record
  // again shows the saved sheet, not the one first loaded.
  const url = pupil.url();
  await editLine(pupil, 3, { quantity: '9' });
  await pupil.getByRole('link', { name: 'Today' }).first().click();
  await pupil.getByRole('button', { name: `Continue ${dishName}` }).click();
  await expectLine(pupil, 3, `Salt ${t}`, '9 g');
  await expect(pupil.getByLabel('Method')).toHaveValue('Rinse the rice twice.');
  await expectLine(pupil, 4, missing, '2 g');

  // Saved on the server: a fresh load shows the same sheet.
  await pupil.reload();
  await expect(pupil.getByLabel('Pax')).toHaveValue('8');
  await expectLine(pupil, 2, `Ghee ${t}`, '45 ml');
  await expect(pupil.getByLabel('Temperature (°C)')).toHaveValue('180');
  await expectLine(pupil, 4, missing, '2 g');

  // The principal adds it to the catalogue from the queue; the line links to it.
  await boss.goto('/catalogue');
  await boss.getByRole('tab', { name: 'Requests' }).click();
  await boss.getByRole('button', { name: new RegExp(missing) }).click();
  const sheet = boss.getByRole('dialog');
  await sheet.getByLabel('Name', { exact: true }).fill(`Dried fenugreek ${t}`);
  await sheet.getByRole('button', { name: 'Add to the catalogue' }).click();
  await expect(sheet).toBeHidden();
  await pupil.reload();
  await expectLine(pupil, 4, `Dried fenugreek ${t}`, '2 g');

  // "Use suggested" takes the recipe's quantity back, and the line follows the pax again.
  await ingredientRow(pupil, 3).click();
  await pupil.getByRole('dialog').getByRole('button', { name: 'Use suggested' }).click();
  await pupil.getByRole('dialog').getByRole('button', { name: 'Save', exact: true }).click();
  await expectLine(pupil, 3, `Salt ${t}`, '10 g');
  await expect(pupil.getByRole('status').filter({ hasText: 'Saved' })).toBeVisible();
  await pupil.getByRole('button', { name: 'More people' }).click();
  await expectLine(pupil, 3, `Salt ${t}`, '11.25 g');
  await expect(pupil.getByText(/^Changed by you/)).toHaveCount(1);
  await expect(pupil.getByText('Requested: waiting for the catalogue')).toHaveCount(0);

  // Another student of the same batch cannot open it.
  const peer = await newPage();
  await signIn(peer, other);
  await expect(peer.getByRole('heading', { name: /Good to see you/ })).toBeVisible();
  await peer.goto(url);
  await expect(peer.getByText('There is no such record, or it is not yours to see.')).toBeVisible();

  // Spelling help on the phone, and AI help that says why it is unavailable (J5.2).
  const method = pupil.getByLabel('Method');
  await method.fill('Wash the rice and recieve it in a bowl.');
  await pupil.getByRole('button', { name: 'Check spelling and grammar' }).click();
  await pupil.getByRole('button', { name: 'Use “receive”' }).click({ timeout: 60_000 });
  await expect(method).toHaveValue('Wash the rice and receive it in a bowl.');
  await pupil.getByRole('button', { name: 'Improve my method' }).click();
  await expect(
    pupil.getByText('AI help is not available at your college right now.'),
  ).toBeVisible();
  // With a suggestion (the answer faked here), the changed words are marked and the student
  // chooses a version.
  await pupil.route('**/api/records/*/improve', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        improved: 'Wash the rice twice and receive it in a bowl.',
        remaining: 4,
      }),
    }),
  );
  await pupil.getByRole('button', { name: 'Improve my method' }).click();
  const compare = pupil.getByRole('dialog');
  await expect(compare.locator('ins').first()).toHaveText(/twice/);
  await compare.getByRole('button', { name: 'Keep mine' }).click();
  await expect(method).toHaveValue('Wash the rice and receive it in a bowl.');
  await pupil.unroute('**/api/records/*/improve');

  // Playwright's WebKit contexts are private sessions, which cannot keep a photo (a Blob) in
  // IndexedDB; Safari outside private browsing can. So the photo steps run on Chromium only.
  if (browserName === 'chromium') {
    // A photo from the camera, with a GPS position in it: prepared on the phone and stored without
    // EXIF or GPS (J5.3).
    const jpeg = await pupil.evaluate(async () => {
      const canvas = document.createElement('canvas');
      canvas.width = 640;
      canvas.height = 480;
      const context = canvas.getContext('2d');
      if (context) {
        context.fillStyle = '#c84';
        context.fillRect(0, 0, 640, 480);
      }
      const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/jpeg', 0.9));
      return Array.from(new Uint8Array((await blob?.arrayBuffer()) ?? new ArrayBuffer(0)));
    });
    const gps = Buffer.from('Exif\0\0GPSLatitude 15.85 N GPSLongitude 74.50 E', 'latin1');
    const app1 = Buffer.concat([Buffer.from([0xff, 0xe1, 0, gps.length + 2]), gps]);
    const camera = Buffer.concat([Buffer.from(jpeg.slice(0, 2)), app1, Buffer.from(jpeg.slice(2))]);
    await pupil.getByLabel('Courtesy credit (optional)').fill('Chef Asha');
    await pupil.locator('input[type="file"]').setInputFiles({
      name: 'dal.jpg',
      mimeType: 'image/jpeg',
      buffer: camera,
    });
    const photo = pupil.getByRole('img', { name: 'Photo 1' });
    await expect(photo).toBeVisible();
    await expect(pupil.getByText('Chef Asha', { exact: true })).toBeVisible();
    const storedHasGps = await pupil.evaluate(async () => {
      const src = document.querySelector('img[alt="Photo 1"]')?.getAttribute('src') ?? '';
      const bytes = new Uint8Array(await (await fetch(src)).arrayBuffer());
      return new TextDecoder('latin1').decode(bytes).includes('GPS');
    });
    expect(storedHasGps).toBe(false);

    // A server without file storage (dev and prod until Phase 0B) says so: the photo is set aside
    // with that reason, not kept waiting, and the record can still be submitted.
    await pupil.route('**/api/records/*/photos', (route) =>
      route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({
          error: 'storage_unavailable',
          message: 'Photos are not set up on this server yet.',
        }),
      }),
    );
    await pupil.locator('input[type="file"]').setInputFiles({
      name: 'second.jpg',
      mimeType: 'image/jpeg',
      buffer: Buffer.from(jpeg),
    });
    await expect(pupil.getByText('Photos are not set up on this server yet.')).toBeVisible();
    await pupil.unroute('**/api/records/*/photos');
  }

  // Submitting signs the record off and locks it (J5.5).
  await pupil.getByRole('button', { name: 'Submit', exact: true }).click();
  const confirm = pupil.getByRole('dialog');
  await expect(confirm.getByText(/signed off as Synthetic Tester/)).toBeVisible();
  await confirm.getByRole('button', { name: 'Submit and sign off' }).click();
  await expect(pupil.getByText(/Signed off by Synthetic Tester on/)).toBeVisible();
  await expect(pupil.getByRole('button', { name: 'Add an ingredient' })).toHaveCount(0);
  // A locked record reads as a sheet: its date as a date, and no handles that suggest dragging
  // lines (Kishan, 9 Dec 2026).
  await expect(pupil.getByText(/^Date: \d{2}-[A-Z][a-z]{2}-\d{4}$/)).toBeVisible();
  await expect(pupil.locator('.lucide-grip-vertical')).toHaveCount(0);
  await expectAccessible(pupil);

  if (browserName === 'chromium') {
    // A photo that reached the server after the window closed says so on the record, for the
    // professor to weigh (ADR-0004 rule 9; review, 6 Dec 2026).
    const recordApi = /\/api\/records\/[0-9a-f-]{36}$/;
    // Read in the page: the test runner cannot reach the dev server by the college's host name.
    const shown: unknown = await pupil.evaluate(async (id) => {
      const response = await fetch(`/api/records/${id}`);
      const body: unknown = await response.json();
      return body;
    }, recordId);
    const photos: unknown = Reflect.get(Object(shown), 'photos');
    await pupil.route(recordApi, (route) =>
      route.fulfill({
        json: {
          ...Object(shown),
          photos: Array.isArray(photos)
            ? photos.map((p: unknown) => ({ ...Object(p), late: true }))
            : [],
        },
      }),
    );
    await pupil.reload();
    await expect(pupil.getByText('Sent after the photo window closed: Photo 1')).toBeVisible();
    await pupil.unroute(recordApi);
  }
});

test('an address that is not an id asks the server for nothing of that name (ASVS V1.2.2)', async ({
  page,
  request,
  baseURL,
}) => {
  const student = await makePerson(request, String(baseURL), 'student');
  await signIn(page, student);
  await expect(page.getByRole('heading', { name: /Good to see you/ })).toBeVisible();
  const asked: string[] = [];
  page.on('request', (r) => {
    if (new URL(r.url()).pathname.startsWith('/api/records/'))
      asked.push(new URL(r.url()).pathname);
  });
  await page.goto('/records/me%3Fx=1');
  await expect(page.getByText('There is no such record, or it is not yours to see.')).toBeVisible();
  expect(asked.every((path) => /^\/api\/records\/[0-9a-f-]{36}(\/|$)/.test(path))).toBe(true);
});
