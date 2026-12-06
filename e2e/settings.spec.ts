// The principal's attendance and showcase settings in the browser. (Who may change them, the rules
// on the place, and the audit entry are proved in apps/api/test.)
import {
  expect,
  expectAccessible,
  makePerson,
  pageApi as api,
  staffWithPasskey as staff,
  test,
} from './support.ts';

test.skip(({ browserName }) => browserName !== 'chromium', 'Staff sign in with a virtual passkey');

test('the principal sets how attendance is taken and how much a batch may show', async ({
  page,
  request,
  baseURL,
}) => {
  const principal = await makePerson(request, String(baseURL), 'principal');
  await staff(page, principal);
  // The college is shared by every test: its own settings come back at the end.
  const before = await api(page, 'GET', '/api/settings/attendance');
  try {
    await page.goto('/settings');
    const attendance = page.getByRole('heading', { name: 'Attendance' }).locator('..');
    await attendance.getByLabel('A window stays open for (minutes)').fill('12');
    await attendance.getByRole('switch', { name: 'Check the phone is at the college' }).click();
    // Without a place the server says what is missing, beside the field.
    await attendance.getByLabel('Latitude').fill('0');
    await attendance.getByLabel('Longitude').fill('0');
    await attendance.getByRole('button', { name: 'Save' }).click();
    await expect(attendance.getByText("Set the college's place.")).toBeVisible();
    await expectAccessible(page);

    await attendance.getByLabel('Latitude').fill('15.8497');
    await attendance.getByLabel('Longitude').fill('74.4977');
    await attendance.getByLabel('Within (metres)').fill('250');
    await attendance.getByRole('button', { name: 'Save' }).click();
    await expect(attendance.getByText('Saved.')).toBeVisible();
    expect(await api(page, 'GET', '/api/settings/attendance')).toMatchObject({
      windowMinutes: 12,
      location: true,
      latitude: 15.8497,
      longitude: 74.4977,
      radiusM: 250,
    });

    const showcase = page.getByRole('heading', { name: 'Showcase' }).locator('..');
    await showcase.getByLabel('Records of one dish a batch may show').fill('4');
    await showcase.getByRole('button', { name: 'Save' }).click();
    await expect(showcase.getByText('Saved.')).toBeVisible();
    expect(await api(page, 'GET', '/api/settings/showcase')).toEqual({ picksPerDish: 4 });
    await expectAccessible(page);

    // Still there after a reload.
    await page.reload();
    await expect(
      page
        .getByRole('heading', { name: 'Attendance' })
        .locator('..')
        .getByLabel('A window stays open for (minutes)'),
    ).toHaveValue('12');
  } finally {
    await api(page, 'PUT', '/api/settings/attendance', Object(before));
    await api(page, 'PUT', '/api/settings/showcase', { picksPerDish: 3 });
  }
});
