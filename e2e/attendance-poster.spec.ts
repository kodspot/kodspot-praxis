// A lab's printed attendance poster (Kishan, 14 Dec 2026; ADR-0027): the principal prints it once
// from Academic, and a student who opens its address (as a phone's own camera does) is marked for
// the practical held in that lab now, with no screen in the lab and nothing for the professor to do.
import { readFileSync } from 'node:fs';
import { extractText, getDocumentProxy } from 'unpdf';
import {
  expect,
  test,
  idOf,
  makePerson,
  nowInCollege,
  pageApi as api,
  signIn,
  staffWithPasskey as staff,
  tag,
  todayInCollege as today,
} from './support.ts';

test.skip(({ browserName }) => browserName !== 'chromium', 'Staff sign in with a virtual passkey');

test('a student is marked present by the lab’s printed poster, with no screen in the lab', async ({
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
  const programmeId = idOf(
    await api(boss, 'POST', '/api/academic/programmes', {
      name: `Programme ${t}`,
      code: `PP-${t}`,
      durationSemesters: 6,
    }),
  );
  const batchId = idOf(
    await api(boss, 'POST', '/api/academic/batches', {
      programmeId,
      name: `Poster ${t}`,
      startYear: 2026,
      courseEndsOn: '2029-05-31',
    }),
  );
  await api(boss, 'POST', `/api/academic/batches/${batchId}/faculty`, { userId: professor.id });
  await api(boss, 'POST', `/api/people/${student.id}/batch`, { batchId });
  const labId = idOf(await api(boss, 'POST', '/api/labs', { name: `Kitchen ${t}` }));
  const sessionId = idOf(
    await api(boss, 'POST', '/api/sessions', {
      kind: 'outside_activity',
      batchId,
      labId,
      scheduledOn: today(),
      startTime: nowInCollege(-2),
      dishIds: [],
    }),
  );

  // The principal prints the poster from Academic.
  await boss.goto('/academic');
  const [download] = await Promise.all([
    boss.waitForEvent('download'),
    boss.getByRole('button', { name: `Print poster of Kitchen ${t}` }).click(),
  ]);
  expect(download.suggestedFilename()).toBe(`attendance-poster-Kitchen ${t}.pdf`);
  const pdf = await getDocumentProxy(new Uint8Array(readFileSync(await download.path())));
  const { text } = await extractText(pdf, { mergePages: true });
  expect(pdf.numPages).toBe(1);
  expect(text).toContain(`Kitchen ${t}`);
  const code = /\/scan\/([A-Za-z0-9_-]{22})/.exec(text)?.[1] ?? '';
  expect(code).toHaveLength(22);

  // The student's phone opens the poster's address, as its camera would.
  const pupil = await (await browser.newContext()).newPage();
  await signIn(pupil, student);
  await expect(pupil.getByRole('heading', { name: /Good to see you/ })).toBeVisible();
  await pupil.goto(`/scan/${code}`);
  await pupil.getByRole('button', { name: 'Set up this phone' }).click();
  // The college asks for fingerprint or face first, so the student marks themselves by a tap.
  await expect(pupil.getByRole('heading', { name: 'The lab’s poster' })).toBeVisible();
  await pupil.getByRole('button', { name: 'Mark me present' }).first().click();
  await expect(pupil.getByText(/You are marked present at/)).toBeVisible();
  await pupil.getByRole('button', { name: 'Go to today’s practical' }).click();
  await expect(pupil.getByRole('heading', { name: /Good to see you/ })).toBeVisible();
  // A poster no longer in use is refused, and the professor's code is still a way in (16f).
  await pupil.goto(`/scan/${'A'.repeat(22)}`);
  await expect(pupil.getByRole('heading', { name: 'The lab’s poster' })).toBeVisible();
  await pupil.getByRole('button', { name: 'Mark me present' }).first().click();
  await pupil.getByRole('button', { name: 'Scan your professor’s code instead' }).click();
  await expect(pupil.getByLabel('Or type the six digits under the code')).toBeVisible();

  // The professor sees it, with no screen and nothing opened by hand.
  const teacher = await (await browser.newContext()).newPage();
  await staff(teacher, professor);
  await teacher.goto(`/sessions/${sessionId}/attendance`);
  await expect(teacher.getByRole('status').filter({ hasText: '1 of 1 present' })).toBeVisible();
});
