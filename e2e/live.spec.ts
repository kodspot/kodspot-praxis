// The professor's live view (Phase 15f) in the browser: from today's card to who is on which
// dish, and a student with no dish put on one.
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
  todayInCollege,
  choose,
} from './support.ts';

test.skip(({ browserName }) => browserName !== 'chromium', 'Staff sign in with a virtual passkey');

test('a professor watches a practical live and puts a student on a dish', async ({
  browser,
  request,
  baseURL,
}) => {
  test.slow();
  const t = tag();
  const base = String(baseURL);
  const [principal, professor, cook, late] = await Promise.all([
    makePerson(request, base, 'principal'),
    makePerson(request, base, 'professor'),
    makePerson(request, base, 'student'),
    makePerson(request, base, 'student'),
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
      name: `Live ${t}`,
      startYear: 2026,
      courseEndsOn: '2029-05-31',
    }),
  );
  await api(head, 'POST', `/api/academic/batches/${batchId}/faculty`, { userId: professor.id });
  for (const student of [cook, late])
    await api(head, 'POST', `/api/people/${student.id}/batch`, { batchId });
  const dish = async (name: string) =>
    idOf(
      await api(head, 'POST', '/api/catalogue/dishes', {
        code: `${name.slice(0, 3).toUpperCase()}-${t}`,
        name: `${name} ${t}`,
        basePax: 4,
        lines: [],
      }),
    );
  const [pulao, raita] = [await dish('Pulao'), await dish('Raita')];
  await api(head, 'POST', '/api/sessions', {
    kind: 'kitchen_lab',
    batchId,
    scheduledOn: todayInCollege(),
    startTime: startNow(),
    items: [
      { dishId: pulao, teamSize: 2 },
      { dishId: raita, teamSize: 1 },
    ],
  });
  // A draft for today too: students do not see it, so it has no live view (review, 14 Dec 2026).
  await api(head, 'POST', '/api/sessions', {
    kind: 'kitchen_lab',
    batchId,
    scheduledOn: todayInCollege(),
    startTime: startNow(),
    publish: 'draft',
    dishIds: [],
  });
  const pupil = await (await browser.newContext()).newPage();
  await signIn(pupil, cook);
  await pupil.getByRole('button', { name: `Open Pulao ${t}` }).click();
  await expect(pupil).toHaveURL(/\/records\//);
  // A photo of the pulao, for the photo wall (Phase 15h).
  const jpeg = await pupil.evaluate(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 640;
    canvas.height = 480;
    const context = canvas.getContext('2d');
    if (context) {
      context.fillStyle = '#d9a441';
      context.fillRect(0, 0, 640, 480);
    }
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/jpeg', 0.9));
    return Array.from(new Uint8Array((await blob?.arrayBuffer()) ?? new ArrayBuffer(0)));
  });
  await pupil.locator('input[type="file"]').setInputFiles({
    name: 'pulao.jpg',
    mimeType: 'image/jpeg',
    buffer: Buffer.from(jpeg),
  });
  await expect(pupil.getByRole('img', { name: 'Photo 1' })).toBeVisible();

  // The professor goes from today's card to the live view.
  const teacher = await (await browser.newContext()).newPage();
  await staff(teacher, professor);
  await expect(teacher.getByRole('button', { name: 'Live view' })).toHaveCount(1);
  await teacher.getByRole('button', { name: 'Live view' }).click();
  await expect(teacher.getByRole('heading', { name: 'Live view' })).toBeVisible();
  const pulaoCard = teacher.getByRole('region', { name: `Pulao ${t}` });
  const raitaCard = teacher.getByRole('region', { name: `Raita ${t}` });
  await expect(pulaoCard).toContainText('1 of 2 places');
  await expect(pulaoCard.getByRole('button', { name: /’s sheet$/ })).toHaveCount(1);
  await expect(pulaoCard).toContainText('Writing');
  await expect(raitaCard).toContainText('Nobody yet.');
  await expectAccessible(teacher);

  // The student with no dish is put on the raita.
  await choose(teacher.getByRole('combobox'), { label: `Raita ${t} · 0 of 1 place` });
  await teacher.getByRole('button', { name: /^Put on the dish: / }).click();
  await expect(teacher.getByText('Every student is on a dish.')).toBeVisible();
  await expect(raitaCard).toContainText('1 of 1 place');
  await expect(raitaCard.getByRole('button', { name: /’s sheet$/ })).toHaveCount(1);

  // The photo wall: the pulao's photo with its student, by course; it opens the sheet.
  await teacher.getByRole('tab', { name: 'Photo wall' }).click();
  const photo = teacher.getByRole('button', {
    name: new RegExp(`^Pulao ${t} by .+: open the sheet$`),
  });
  await expect(photo).toHaveCount(1);
  await expect
    .poll(() => photo.locator('img').evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBeGreaterThan(0);
  await expectAccessible(teacher);
  await photo.click();
  await expect(teacher).toHaveURL(/\/records\//);

  // The professor's Dashboard shows the photo with its student, and it opens the sheet (J1.18).
  await teacher.goto('/');
  const latest = teacher.getByRole('region', { name: 'Latest from the kitchens' });
  const tile = latest.getByRole('link', { name: new RegExp(`^Pulao ${t}`) });
  await expect(tile).toHaveCount(1);
  await expectAccessible(teacher);
  await tile.click();
  await expect(teacher).toHaveURL(/\/records\//);
});
