// A professor takes a dish photo down from a signed-off record (SECURITY.md section 7, audit A35):
// with a reason, from the record's page; the photo goes, and the student reads why in their inbox.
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
} from './support.ts';

test.skip(({ browserName }) => browserName !== 'chromium', 'Staff sign in with a virtual passkey');

/** A submitted record with one photo made in the browser. */
async function submittedRecord(page: Page, sessionId: string, dishId: string): Promise<string> {
  const id = idOf(await api(page, 'POST', '/api/records', { sessionId, dishId }));
  await page.evaluate(async (recordId) => {
    const canvas = document.createElement('canvas');
    canvas.width = 800;
    canvas.height = 600;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('no canvas');
    ctx.fillStyle = '#5a8f3c';
    ctx.fillRect(0, 0, 800, 600);
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/jpeg', 0.85));
    if (!blob) throw new Error('no photo');
    const asked: unknown = await (
      await fetch(`/api/records/${recordId}/photos`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ byteSize: blob.size, clientId: crypto.randomUUID(), credit: '' }),
      })
    ).json();
    const mediaId = String(Reflect.get(Object(asked), 'mediaId'));
    const upload = String(Reflect.get(Object(Reflect.get(Object(asked), 'upload')), 'url'));
    await fetch(upload, { method: 'PUT', headers: { 'content-type': 'image/jpeg' }, body: blob });
    await fetch(`/api/media/${mediaId}/uploaded`, { method: 'POST' });
  }, id);
  await api(page, 'PATCH', `/api/records/${id}`, { method: 'Blanch, then sauté.' });
  await api(page, 'POST', `/api/records/${id}/submit`, {});
  return id;
}

test('a professor takes a photo down with a reason, and the student is told', async ({
  browser,
  request,
  baseURL,
}) => {
  test.slow();
  const base = String(baseURL);
  const t = tag();
  const newPage = async () => (await browser.newContext()).newPage();
  const [principal, professor, student] = await Promise.all([
    makePerson(request, base, 'principal'),
    makePerson(request, base, 'professor'),
    makePerson(request, base, 'student'),
  ]);
  const boss = await newPage();
  await staff(boss, principal);
  const units: unknown = await api(boss, 'GET', '/api/catalogue/units');
  const grams = idOf(
    (Array.isArray(units) ? units : []).find((u) => Reflect.get(Object(u), 'code') === 'g'),
  );
  const ingredientId = idOf(
    await api(boss, 'POST', '/api/catalogue/ingredients', {
      name: `Beans ${t}`,
      defaultUnitId: grams,
    }),
  );
  const dishId = idOf(
    await api(boss, 'POST', '/api/catalogue/dishes', {
      code: `TD-${t}`,
      name: `Beans poriyal ${t}`,
      basePax: 4,
      lines: [{ ingredientId, quantity: 300, unitId: grams }],
    }),
  );
  const programmeId = idOf(
    await api(boss, 'POST', '/api/academic/programmes', {
      name: `Programme ${t}`,
      code: `TD-${t}`,
      durationSemesters: 6,
    }),
  );
  const batchId = idOf(
    await api(boss, 'POST', '/api/academic/batches', {
      programmeId,
      name: `Batch ${t}`,
      startYear: 2026,
      courseEndsOn: '2029-05-31',
    }),
  );
  await api(boss, 'POST', `/api/academic/batches/${batchId}/faculty`, { userId: professor.id });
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
  await api(boss, 'POST', `/api/sessions/${sessionId}/upload-window`, { minutes: 120 });

  const pupil = await newPage();
  await signIn(pupil, student);
  await expect(pupil.getByRole('heading', { name: /Good to see you/ })).toBeVisible();
  const recordId = await submittedRecord(pupil, sessionId, dishId);
  const teacher = await newPage();
  await staff(teacher, professor);
  await api(teacher, 'POST', `/api/records/${recordId}/review/sign-off`, {
    rating: 4,
    marksAwarded: 8,
    feedback: 'Even colour.',
  });

  await teacher.goto(`/records/${recordId}`);
  await expect(teacher.getByRole('heading', { name: 'Photos' })).toBeVisible();
  const card = teacher.getByRole('heading', { name: 'Take a photo down' }).locator('..');
  const button = card.getByRole('button', { name: 'Take it down' });
  // A reason first.
  await expect(button).toBeDisabled();
  await card.getByLabel('Reason').fill('A classmate’s face is in the picture.');
  await expectAccessible(teacher);
  await button.click();
  await expect(card.getByText('The photo was taken down, and the student told why.')).toBeVisible();
  await expect(teacher.getByRole('heading', { name: 'Photos' })).toHaveCount(0);

  // The student reads why.
  const inbox: unknown = await api(pupil, 'GET', '/api/notifications');
  const items: unknown = Reflect.get(Object(inbox), 'items');
  expect(Array.isArray(items) ? items : []).toContainEqual(
    expect.objectContaining({
      type: 'photo_taken_down',
      body: 'A classmate’s face is in the picture.',
    }),
  );
  // A student sees no such card on their own record.
  await pupil.goto(`/records/${recordId}`);
  await expect(pupil.getByRole('heading', { name: `Beans poriyal ${t}` })).toBeVisible();
  await expect(pupil.getByRole('heading', { name: 'Take a photo down' })).toHaveCount(0);
});
