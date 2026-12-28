// Journey J5.6 and J5.7 in the browser, on the production build (only it has the service worker):
// a student opens a record, loses the network, reloads, edits, adds an ingredient and a photo and
// submits; the screen says what waits on the phone; back online, everything reaches the server once.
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
  choose,
} from './support.ts';
import { editLine, expectLine, ingredientRow } from './ingredient-table.ts';

test('a record is edited, photographed and submitted offline, then syncs once', async ({
  browser,
  request,
  baseURL,
  browserName,
}) => {
  test.slow();
  // Playwright's WebKit contexts are private sessions, which cannot keep a photo (a Blob) in
  // IndexedDB; Safari outside private browsing can. So the photo runs on Chromium only.
  const photo = browserName === 'chromium';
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
  const dal = `Moong dal ${t}`;
  await api(boss, 'POST', '/api/catalogue/ingredients', { name: dal, defaultUnitId: grams });
  const dishName = `Khichdi ${t}`;
  const dishId = idOf(
    await api(boss, 'POST', '/api/catalogue/dishes', {
      code: `K-${t}`,
      name: dishName,
      basePax: 4,
      lines: [{ ingredientId: rice, quantity: 200, unitId: grams }],
    }),
  );
  const programmeId = idOf(
    await api(boss, 'POST', '/api/academic/programmes', {
      name: `Programme ${t}`,
      code: `O-${t}`,
      durationSemesters: 6,
    }),
  );
  const batchId = idOf(
    await api(boss, 'POST', '/api/academic/batches', {
      programmeId,
      name: `Offline ${t}`,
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
      dishIds: [dishId],
    }),
  );
  await api(boss, 'POST', `/api/sessions/${sessionId}/upload-window`, { minutes: 240 });

  // Online: the student opens the dish, so the phone has the record and the app.
  const context = await browser.newContext();
  const pupil = await context.newPage();
  await signIn(pupil, student);
  await pupil.getByRole('button', { name: `Open ${dishName}` }).click();
  await expect(ingredientRow(pupil, 1)).toHaveAccessibleName(
    new RegExp(`^Ingredient 1: Rice ${t}(\\s|$)`),
  );
  await pupil.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await pupil.reload();
  await expect
    .poll(() => pupil.evaluate(() => navigator.serviceWorker.controller !== null))
    .toBe(true);
  await expect(ingredientRow(pupil, 1)).toHaveAccessibleName(
    new RegExp(`^Ingredient 1: Rice ${t}(\\s|$)`),
  );
  const recordId = pupil.url().split('/').at(-1) ?? '';

  // A quantity without its unit never reaches the table: the editor refuses it.
  const keptHere = pupil
    .getByRole('status')
    .filter({ hasText: 'No connection: saved on this phone' });
  await ingredientRow(pupil, 1).click();
  const editor = pupil.getByRole('dialog');
  await choose(editor.getByLabel('Unit', { exact: true }), { label: 'No unit' });
  await editor.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(editor.getByText('Choose the unit for this quantity.')).toBeVisible();
  await editor.getByRole('button', { name: 'Cancel' }).click();
  await editor.getByRole('button', { name: 'Leave them' }).click();
  await expect(editor).toBeHidden();
  // A change made offline is on this phone.
  await context.setOffline(true);
  await editLine(pupil, 1, { mise: 'rinsed twice' });
  await expect(keptHere).toBeVisible();
  // The row says so too.
  await expect(ingredientRow(pupil, 1)).toContainText('On this phone, not sent yet');

  // Offline, after a reload: the record opens from the phone and takes changes.
  await pupil.reload();
  await expectLine(pupil, 1, `Rice ${t}`, '200 g');
  await expect(ingredientRow(pupil, 1)).toContainText('rinsed twice');
  await editLine(pupil, 1, { quantity: '260' });
  // A new line, made on the phone with its own id: it reaches the server once, however often sent.
  await pupil.getByRole('button', { name: 'Add an ingredient' }).click();
  await editor.getByLabel('Ingredient', { exact: true }).fill(dal);
  // Still working past the 1.5 s a first change may wait (J4.8), as anyone offline does.
  await pupil.waitForTimeout(1_600);
  await editor.getByLabel('Quantity').fill('100');
  await editor.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(editor).toBeHidden();
  await expect(keptHere).toBeVisible();
  // Said only once it is true: closing the app right after loses nothing (found 10 Dec 2026).
  const kept = await pupil.evaluate(
    () =>
      new Promise<string>((done, failed) => {
        const opening = indexedDB.open('praxis-offline');
        opening.addEventListener('error', () => failed(new Error('no store')));
        opening.addEventListener('success', () => {
          const all = opening.result.transaction('outbox').objectStore('outbox').getAll();
          all.addEventListener('success', () => done(JSON.stringify(all.result)));
        });
      }),
  );
  expect(kept).toContain(`"ingredientName":"${dal}","quantity":100`);

  if (photo) {
    // A photo waits on the phone too.
    const jpeg = await pupil.evaluate(async () => {
      const canvas = document.createElement('canvas');
      canvas.width = 320;
      canvas.height = 240;
      const context2d = canvas.getContext('2d');
      if (context2d) {
        context2d.fillStyle = '#4a8';
        context2d.fillRect(0, 0, 320, 240);
      }
      const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/jpeg', 0.9));
      return Array.from(new Uint8Array((await blob?.arrayBuffer()) ?? new ArrayBuffer(0)));
    });
    await pupil.locator('input[type="file"]').setInputFiles({
      name: 'khichdi.jpg',
      mimeType: 'image/jpeg',
      buffer: Buffer.from(jpeg),
    });
    await expect(pupil.getByText('Waiting to upload')).toBeVisible();
  }
  await expect(pupil.getByText('You are offline.')).toBeVisible();
  await expect(pupil.getByText(photo ? '1 change, 1 photo' : '1 change')).toBeVisible();

  // A phone that refuses the write as it commits, as a full one does, is never called saved.
  await pupil.evaluate(() => {
    // oxlint-disable-next-line typescript/unbound-method -- called with its own store just below
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (value: unknown, key?: IDBValidKey) {
      const writing = put.call(this, value, key);
      writing.addEventListener('success', () => this.transaction.abort());
      return writing;
    };
  });
  await pupil.getByLabel('Method').fill('Never reaches this phone.');
  await expect(pupil.getByRole('status').filter({ hasText: 'Not saved.' })).toBeVisible();

  // Still there after another offline reload: nothing lives only in memory.
  await pupil.reload();
  await expectLine(pupil, 1, `Rice ${t}`, '260 g');
  await expectLine(pupil, 2, dal, '100 g');
  if (photo) await expect(pupil.getByText('Waiting to upload')).toBeVisible();

  // Submitting offline waits on the phone.
  await pupil.getByLabel('Method').fill('Rinse, cook with dal, temper.');
  await pupil.getByRole('button', { name: 'Submit', exact: true }).click();
  await pupil.getByRole('dialog').getByRole('button', { name: 'Submit and sign off' }).click();
  await expect(pupil.getByText('Submit waits on this phone')).toBeVisible();

  // Signing out now would delete what waits: the student is told, and stays.
  await pupil.getByRole('link', { name: 'Today' }).first().click();
  await pupil.getByRole('button', { name: 'Sign out' }).click();
  await expect(
    pupil.getByRole('alert').filter({ hasText: 'Work is still on this phone' }),
  ).toBeVisible();
  await pupil.getByRole('button', { name: 'Stay signed in' }).click();
  await pupil.goBack();
  await expectLine(pupil, 1, `Rice ${t}`, '260 g');

  // Back online: everything goes, once.
  await context.setOffline(false);
  await expect(pupil.getByText(/Signed off by Synthetic Tester on/)).toBeVisible({
    timeout: 20_000,
  });
  const saved = await api(pupil, 'GET', `/api/records/${recordId}`);
  const lines = Reflect.get(Object(saved), 'lines');
  const photos = Reflect.get(Object(saved), 'photos');
  expect(Reflect.get(Object(saved), 'status')).toBe('submitted');
  expect(Reflect.get(Object(saved), 'method')).toBe('Rinse, cook with dal, temper.');
  expect(Array.isArray(lines) ? Reflect.get(Object(lines[0]), 'quantity') : null).toBe(260);
  expect(Array.isArray(lines) ? lines.length : -1).toBe(2);
  expect(Array.isArray(lines) ? Reflect.get(Object(lines[1]), 'ingredientName') : null).toBe(dal);
  expect(Array.isArray(lines) ? Reflect.get(Object(lines[1]), 'quantity') : null).toBe(100);
  expect(Array.isArray(photos) ? photos.length : -1).toBe(photo ? 1 : 0);
  await expect(pupil.getByText('You are offline.')).toHaveCount(0);
});

test('a method saved online counts when the sheet is submitted offline (review of A20)', async ({
  browser,
  request,
  baseURL,
}) => {
  const base = String(baseURL);
  const t = tag();
  const [principal, student] = await Promise.all([
    makePerson(request, base, 'principal'),
    makePerson(request, base, 'student'),
  ]);
  const boss = await (await browser.newContext()).newPage();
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
  const dishName = `Pulao ${t}`;
  const dishId = idOf(
    await api(boss, 'POST', '/api/catalogue/dishes', {
      code: `P-${t}`,
      name: dishName,
      basePax: 4,
      lines: [{ ingredientId: rice, quantity: 200, unitId: grams }],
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
      name: `Method ${t}`,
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
      dishIds: [dishId],
    }),
  );
  await api(boss, 'POST', `/api/sessions/${sessionId}/upload-window`, { minutes: 240 });

  const context = await browser.newContext();
  const pupil = await context.newPage();
  await signIn(pupil, student);
  await pupil.getByRole('button', { name: `Open ${dishName}` }).click();
  await expect(ingredientRow(pupil, 1)).toHaveAccessibleName(
    new RegExp(`^Ingredient 1: Rice ${t}(\\s|$)`),
  );
  // The method is written and saved while online.
  const saving = pupil.waitForResponse(
    (r) => r.request().method() === 'PATCH' && r.url().includes('/api/records/') && r.ok(),
  );
  await pupil.getByLabel('Method').fill('Wash, fry, simmer.');
  await saving;
  await expect(pupil.getByRole('status').filter({ hasText: 'Saved' })).toBeVisible();
  // The wifi drops; the sheet is submitted from the phone without the method typed again.
  await context.setOffline(true);
  await pupil.getByRole('button', { name: 'Submit', exact: true }).click();
  await pupil.getByRole('dialog').getByRole('button', { name: 'Submit and sign off' }).click();
  await expect(pupil.getByText('Submit waits on this phone')).toBeVisible();
  await expect(pupil.getByText('Write the method before submitting.')).toHaveCount(0);
  await context.setOffline(false);
});
