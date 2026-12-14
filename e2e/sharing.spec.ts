// Journey J9 in the browser (PLAN.md Phase 10 QA script): a student shares a reviewed dish. Locked
// until they turn sharing on; then the composer shows the exact picture and a caption that fits the
// platform. Where the browser cannot share files the picture is saved and the caption copied; where
// it can, the share sheet gets the picture and the caption is on the clipboard. An unreviewed record
// cannot be shared. (Real Instagram and WhatsApp on real phones: Phase 0B.)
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

/** A submitted record of the student's, with one photo made in the browser. */
async function submittedRecord(pupil: Page, sessionId: string, dishId: string): Promise<string> {
  const id = idOf(await api(pupil, 'POST', '/api/records', { sessionId, dishId }));
  await pupil.evaluate(async (recordId) => {
    const canvas = document.createElement('canvas');
    canvas.width = 1200;
    canvas.height = 900;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('no canvas');
    ctx.fillStyle = '#c8783c';
    ctx.fillRect(0, 0, 1200, 900);
    ctx.fillStyle = '#f2d39a';
    ctx.beginPath();
    ctx.arc(600, 450, 300, 0, Math.PI * 2);
    ctx.fill();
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
  await api(pupil, 'PATCH', `/api/records/${id}`, { method: 'Ferment, spread thin, crisp.' });
  await api(pupil, 'POST', `/api/records/${id}/submit`, {});
  return id;
}

test('a student shares a reviewed dish with a caption that fits the platform', async ({
  browser,
  request,
  baseURL,
}) => {
  test.slow();
  const base = String(baseURL);
  const t = tag();
  const [principal, professor, student] = await Promise.all([
    makePerson(request, base, 'principal'),
    makePerson(request, base, 'professor'),
    makePerson(request, base, 'student'),
  ]);
  const boss = await (await browser.newContext()).newPage();
  await staff(boss, principal);
  const units: unknown = await api(boss, 'GET', '/api/catalogue/units');
  const grams = idOf(
    (Array.isArray(units) ? units : []).find((u) => Reflect.get(Object(u), 'code') === 'g'),
  );
  const ingredientId = idOf(
    await api(boss, 'POST', '/api/catalogue/ingredients', {
      name: `Idli rice ${t}`,
      defaultUnitId: grams,
    }),
  );
  const dishName = `Masala dosa ${t}`;
  const dishId = idOf(
    await api(boss, 'POST', '/api/catalogue/dishes', {
      code: `D-${t}`,
      name: dishName,
      basePax: 4,
      lines: [{ ingredientId, quantity: 200, unitId: grams }],
    }),
  );
  const programmeId = idOf(
    await api(boss, 'POST', '/api/academic/programmes', {
      name: `Programme ${t}`,
      code: `S-${t}`,
      durationSemesters: 6,
    }),
  );
  const batchId = idOf(
    await api(boss, 'POST', '/api/academic/batches', {
      programmeId,
      name: `Share ${t}`,
      startYear: 2026,
      courseEndsOn: '2029-05-31',
    }),
  );
  await api(boss, 'POST', `/api/academic/batches/${batchId}/faculty`, { userId: professor.id });
  await api(boss, 'POST', `/api/people/${student.id}/batch`, { batchId });
  // Two labs today: one record each (a student keeps one record per dish in a session).
  const lab = async (startTime: string) => {
    const id = idOf(
      await api(boss, 'POST', '/api/sessions', {
        kind: 'kitchen_lab',
        batchId,
        scheduledOn: today(),
        startTime,
        dishIds: [dishId],
      }),
    );
    await api(boss, 'POST', `/api/sessions/${id}/upload-window`, { minutes: 120 });
    return id;
  };
  // Both start now: a practical's dishes are picked within 30 minutes of its start (Phase 15e).
  const sessionId = await lab(startNow());
  const laterId = await lab(startNow());

  // Copying the caption needs the clipboard; where it can, the browser shares files.
  const context = await browser.newContext({ permissions: ['clipboard-read', 'clipboard-write'] });
  const pupil = await context.newPage();
  await signIn(pupil, student);
  await expect(pupil.getByRole('heading', { name: /Good to see you/ })).toBeVisible();
  const recordId = await submittedRecord(pupil, sessionId, dishId);
  const unreviewed = await submittedRecord(pupil, laterId, dishId);
  const teacher = await (await browser.newContext()).newPage();
  await staff(teacher, professor);
  await api(teacher, 'POST', `/api/records/${recordId}/review/sign-off`, {
    rating: 4,
    marksAwarded: 8,
    feedback: 'Thin and crisp.',
  });

  // Locked until the student turns sharing on (J9.3).
  await pupil.goto(`/records/${recordId}`);
  await pupil.getByRole('button', { name: 'Share' }).click();
  await expect(pupil.getByText(/Turn on sharing in your privacy choices/)).toBeVisible();
  await expect(pupil.getByRole('button', { name: 'Open privacy choices' })).toBeVisible();
  await api(pupil, 'POST', '/api/me/privacy/consents', { purpose: 'social_sharing', on: true });

  // The composer: the exact picture, and a caption that fits Threads (J9.1).
  await pupil.reload();
  await expect(pupil.getByTestId('share-preview')).toBeVisible({ timeout: 15_000 });
  await expect(pupil.getByText(/college’s name is on the picture/)).toBeVisible();
  await pupil.getByRole('button', { name: 'Pass' }).click();
  await pupil.getByLabel('Where').selectOption('threads');
  await pupil.getByLabel('Your words').fill('Crisp edges, soft middle #breakfast');
  // One topic tag on Threads: the student's own, so none is added.
  await expect(pupil.getByTestId('caption')).toHaveText('Crisp edges, soft middle #breakfast');
  await expect(pupil.getByText(/of 500 characters · 1 of 1 hashtags/)).toBeVisible();
  await expect(pupil.getByTestId('share-preview')).toBeVisible({ timeout: 15_000 });
  await expectAccessible(pupil);

  // No file sharing here: the picture is saved and the caption copied (J9.2), and it is logged.
  await pupil.evaluate(() => {
    Reflect.deleteProperty(Navigator.prototype, 'canShare');
    Reflect.deleteProperty(Navigator.prototype, 'share');
  });
  const logged = pupil.waitForResponse(
    (r) => r.url().endsWith(`/api/records/${recordId}/share/log`) && r.status() === 200,
  );
  const [download] = await Promise.all([
    pupil.waitForEvent('download'),
    pupil.getByRole('button', { name: 'Share', exact: true }).last().click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/^masala-dosa-.*-threads\.jpg$/);
  await logged;
  await expect(pupil.getByText(/Picture saved, and the caption copied/)).toBeVisible();
  expect(await pupil.evaluate(() => navigator.clipboard.readText())).toBe(
    'Crisp edges, soft middle #breakfast',
  );

  // Where the browser shares files, the share sheet gets the picture itself.
  await pupil.evaluate(() => {
    Object.defineProperty(Navigator.prototype, 'canShare', {
      configurable: true,
      value: () => true,
    });
    Object.defineProperty(Navigator.prototype, 'share', {
      configurable: true,
      value: async (data: ShareData) => {
        sessionStorage.setItem(
          'shared',
          JSON.stringify((data.files ?? []).map((f) => ({ type: f.type, size: f.size }))),
        );
      },
    });
  });
  await pupil.getByLabel('Where').selectOption('instagram_feed');
  await expect(pupil.getByTestId('share-preview')).toBeVisible({ timeout: 15_000 });
  await pupil.getByRole('button', { name: 'Share', exact: true }).last().click();
  await expect(pupil.getByText(/^Shared\./)).toBeVisible();
  const shared: unknown = JSON.parse(
    (await pupil.evaluate(() => sessionStorage.getItem('shared'))) ?? '[]',
  );
  expect(Array.isArray(shared) ? shared.length : 0).toBe(1);
  const file: unknown = Array.isArray(shared) ? shared[0] : undefined;
  expect(Reflect.get(Object(file), 'type')).toBe('image/jpeg');
  expect(Number(Reflect.get(Object(file), 'size'))).toBeGreaterThan(10_000);
  // Windows keeps line breaks on its clipboard as CR LF.
  const copied = await pupil.evaluate(() => navigator.clipboard.readText());
  expect(copied.replaceAll('\r\n', '\n')).toMatch(
    /^Crisp edges, soft middle #breakfast\n\n#MasalaDosa/,
  );

  // A record no professor has reviewed cannot be shared (J9.4).
  await pupil.goto(`/records/${unreviewed}/share`);
  await expect(pupil.getByText(/only records a professor has reviewed/)).toBeVisible();
});
