// Attendance with the camera (acceptance, 14 Dec 2026): the student's phone reads the professor's
// rotating code through its camera, not by typing the digits. Chromium is given a video file as
// its camera, made from a screenshot of the code on the professor's screen, so the whole way runs:
// camera, the code reader (the browser's own, or the bundled one where it has none), the server.
import { writeFileSync } from 'node:fs';
import { chromium } from '@playwright/test';
import sharp from 'sharp';
import {
  expect,
  test,
  idOf,
  makePerson,
  pageApi as api,
  signIn,
  staffWithPasskey as staff,
  tag,
  awayFromNow,
  todayInCollege as today,
} from './support.ts';

test.skip(({ browserName }) => browserName !== 'chromium', 'A camera from a file is Chromium’s');

const W = 640;
const H = 480;

/** One frame of YUV 4:2:0 video: the picture in grey, centred on white. Chromium loops it. */
async function cameraFile(path: string, png: Buffer | null): Promise<void> {
  const side = 420;
  const grey = png
    ? await sharp(png)
        .resize(side, side, { fit: 'contain', background: '#fff' })
        .greyscale()
        .raw()
        .toBuffer()
    : Buffer.alloc(side * side, 255);
  const y = Buffer.alloc(W * H, 255);
  const top = (H - side) / 2;
  const left = (W - side) / 2;
  for (let row = 0; row < side; row += 1)
    grey.copy(y, (top + row) * W + left, row * side, (row + 1) * side);
  const chroma = Buffer.alloc((W / 2) * (H / 2) * 2, 128);
  writeFileSync(
    path,
    Buffer.concat([
      Buffer.from(`YUV4MPEG2 W${W} H${H} F10:1 Ip A1:1 C420jpeg\nFRAME\n`),
      y,
      chroma,
    ]),
  );
}

test('a student is marked present by pointing the camera at the code', async ({
  browser,
  request,
  baseURL,
}, testInfo) => {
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
      code: `C-${t}`,
      durationSemesters: 6,
    }),
  );
  const batchId = idOf(
    await api(boss, 'POST', '/api/academic/batches', {
      programmeId,
      name: `Camera ${t}`,
      startYear: 2026,
      courseEndsOn: '2029-05-31',
    }),
  );
  await api(boss, 'POST', `/api/academic/batches/${batchId}/faculty`, { userId: professor.id });
  await api(boss, 'POST', `/api/people/${student.id}/batch`, { batchId });
  const sessionId = idOf(
    await api(boss, 'POST', '/api/sessions', {
      kind: 'outside_activity',
      batchId,
      scheduledOn: today(),
      startTime: awayFromNow(),
      dishIds: [],
    }),
  );

  const teacher = await (await browser.newContext()).newPage();
  await staff(teacher, professor);
  await teacher.goto(`/sessions/${sessionId}/attendance`);
  await teacher.getByRole('button', { name: 'Open attendance' }).click();
  await expect(teacher.getByTestId('typed-code')).toHaveText(/^\d{6}$/);

  // The student's phone: a browser whose camera plays the file below.
  const file = testInfo.outputPath('camera.y4m');
  await cameraFile(file, null);
  const phone = await chromium.launch({
    args: [
      '--use-fake-ui-for-media-stream',
      '--use-fake-device-for-media-stream',
      `--use-file-for-fake-video-capture=${file}`,
    ],
  });
  try {
    const pupil = await (
      await phone.newContext({ baseURL: base, permissions: ['camera'] })
    ).newPage();
    await signIn(pupil, student);
    await expect(pupil.getByRole('heading', { name: /Good to see you/ })).toBeVisible();
    await pupil.getByRole('link', { name: 'Attendance' }).first().click();
    await pupil.getByRole('button', { name: 'Set up this phone' }).click();
    await expect(pupil.getByRole('button', { name: 'Scan the code' })).toBeVisible();

    // The camera sees the code on the professor's screen now (a code lives 10 seconds).
    const code = teacher.getByRole('img', {
      name: 'Students scan this code. It changes every 5 seconds.',
    });
    await cameraFile(file, await code.screenshot());
    await pupil.getByRole('button', { name: 'Scan the code' }).click();
    await expect(pupil.getByText(/You are marked present at/)).toBeVisible({ timeout: 15_000 });
    // Read, not typed: the professor sees no "typed" note against the student.
    await expect(pupil.getByText('You typed the digits; your professor sees that.')).toHaveCount(0);
    await expect(teacher.getByRole('status').filter({ hasText: '1 of 1 present' })).toBeVisible({
      timeout: 10_000,
    });
  } finally {
    await phone.close();
  }
});
