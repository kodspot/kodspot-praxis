// Journey J11 in the browser (PLAN.md Phase 11 QA script): a professor picks dishes for the
// showcase, three allowed and the fourth refused; a student of a later batch cooking the dish sees
// them on their record, unnamed; a name shows once its student agrees and goes when they withdraw;
// the showcased record's own address stays closed to that student.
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
    ctx.fillStyle = '#d9a441';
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
  await api(page, 'PATCH', `/api/records/${id}`, { method: 'Laminate, fold, rest.' });
  await api(page, 'POST', `/api/records/${id}/submit`, {});
  return id;
}

test('the best of a dish reaches a later batch, named only with consent', async ({
  browser,
  request,
  baseURL,
}) => {
  test.slow();
  const base = String(baseURL);
  const t = tag();
  const newPage = async () => (await browser.newContext()).newPage();
  const [principal, professor, ...people] = await Promise.all([
    makePerson(request, base, 'principal'),
    makePerson(request, base, 'professor'),
    makePerson(request, base, 'student'),
    makePerson(request, base, 'student'),
    makePerson(request, base, 'student'),
    makePerson(request, base, 'student'),
    makePerson(request, base, 'student'),
  ]);
  const earlier = people.slice(0, 4);
  const later = people[4];
  if (!later) throw new Error('no student');
  const boss = await newPage();
  await staff(boss, principal);
  const units: unknown = await api(boss, 'GET', '/api/catalogue/units');
  const grams = idOf(
    (Array.isArray(units) ? units : []).find((u) => Reflect.get(Object(u), 'code') === 'g'),
  );
  const ingredientId = idOf(
    await api(boss, 'POST', '/api/catalogue/ingredients', {
      name: `Butter ${t}`,
      defaultUnitId: grams,
    }),
  );
  const dishId = idOf(
    await api(boss, 'POST', '/api/catalogue/dishes', {
      code: `CR-${t}`,
      name: `Croissant ${t}`,
      basePax: 4,
      lines: [{ ingredientId, quantity: 250, unitId: grams }],
    }),
  );
  const batch = async (name: string, startYear: number) => {
    const programmeId = idOf(
      await api(boss, 'POST', '/api/academic/programmes', {
        name: `Programme ${name}`,
        code: `${name.slice(0, 2)}-${t}`,
        durationSemesters: 6,
      }),
    );
    return idOf(
      await api(boss, 'POST', '/api/academic/batches', {
        programmeId,
        name: `${name} ${t}`,
        startYear,
        courseEndsOn: `${startYear + 3}-05-31`,
      }),
    );
  };
  const oldBatch = await batch('Old', 2025);
  const newBatch = await batch('New', 2026);
  await api(boss, 'POST', `/api/academic/batches/${oldBatch}/faculty`, { userId: professor.id });
  for (const person of earlier)
    await api(boss, 'POST', `/api/people/${person.id}/batch`, { batchId: oldBatch });
  await api(boss, 'POST', `/api/people/${later.id}/batch`, { batchId: newBatch });
  const lab = async (batchId: string) => {
    const id = idOf(
      await api(boss, 'POST', '/api/sessions', {
        kind: 'kitchen_lab',
        batchId,
        scheduledOn: today(),
        startTime: startNow(),
        dishIds: [dishId],
      }),
    );
    await api(boss, 'POST', `/api/sessions/${id}/upload-window`, { minutes: 120 });
    return id;
  };
  const oldLab = await lab(oldBatch);
  const newLab = await lab(newBatch);

  // Four reviewed records in the earlier batch.
  const teacher = await newPage();
  await staff(teacher, professor);
  const records: { id: string; page: Page }[] = [];
  for (const person of earlier) {
    const page = await newPage();
    await signIn(page, person);
    await expect(page.getByRole('heading', { name: /Good to see you/ })).toBeVisible();
    const id = await submittedRecord(page, oldLab, dishId);
    await api(teacher, 'POST', `/api/records/${id}/review/sign-off`, {
      rating: 5,
      marksAwarded: 9,
      feedback: 'Clean layers.',
    });
    records.push({ id, page });
  }
  const [first, second, third, fourth] = records;
  if (!first || !second || !third || !fourth) throw new Error('records missing');

  // The professor picks one from the review screen, with a caption; two more the same way.
  await teacher.goto(`/reviews/${first.id}`);
  const card = teacher.getByRole('heading', { name: 'Showcase' }).locator('..');
  await expect(card).toContainText('0 of 3 for this dish in this batch');
  await card.getByLabel('Caption (optional)').fill('Honeycomb inside, shatter outside');
  await card.getByRole('button', { name: 'Add to showcase' }).click();
  await expect(card.getByText('In the showcase.')).toBeVisible();
  await expectAccessible(teacher);
  // The principal picks from the record's own page (they review nothing themselves).
  await boss.goto(`/records/${second.id}`);
  const principalCard = boss.getByRole('heading', { name: 'Showcase' }).locator('..');
  await expect(principalCard).toContainText('1 of 3 for this dish in this batch');
  await principalCard.getByRole('button', { name: 'Add to showcase' }).click();
  await expect(principalCard.getByText('In the showcase.')).toBeVisible();
  await api(teacher, 'POST', `/api/records/${third.id}/showcase`, {});
  // The fourth: the batch has its three.
  await teacher.goto(`/reviews/${fourth.id}`);
  await expect(teacher.getByText(/showcase for the dish is full/)).toBeVisible();
  await expect(teacher.getByRole('button', { name: 'Add to showcase' })).toBeDisabled();

  // A later batch's student, cooking the dish, sees the three on their record, unnamed.
  const pupil = await newPage();
  await signIn(pupil, later);
  await expect(pupil.getByRole('heading', { name: /Good to see you/ })).toBeVisible();
  const own = idOf(await api(pupil, 'POST', '/api/records', { sessionId: newLab, dishId }));
  await pupil.goto(`/records/${own}`);
  const strip = pupil.getByTestId('showcase-strip');
  await expect(strip.getByRole('listitem')).toHaveCount(3);
  await expect(strip).toContainText('Honeycomb inside, shatter outside');
  await expect(strip).not.toContainText(/^by /);
  await expect(strip.getByText(/by Synthetic/)).toHaveCount(0);
  await expectAccessible(pupil);

  // Named once its student agrees; unnamed again when they withdraw.
  await api(first.page, 'POST', '/api/me/privacy/consents', { purpose: 'showcase_name', on: true });
  await pupil.reload();
  await expect(strip.getByText(/^by .* · /)).toHaveCount(1);
  await api(first.page, 'POST', '/api/me/privacy/consents', {
    purpose: 'showcase_name',
    on: false,
  });
  await pupil.reload();
  await expect(strip.getByRole('listitem')).toHaveCount(3);
  await expect(strip.getByText(/^by .* · /)).toHaveCount(0);

  // The showcased record itself stays closed to them.
  await pupil.goto(`/records/${first.id}`);
  await expect(pupil.getByText(/There is no such record/)).toBeVisible();
});
