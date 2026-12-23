// Functions in the browser (Phase 23a): the principal turns the module on, plans a function from
// the paper prospectus's fields, sends and permits it; a change of date goes back for permission,
// and a withdrawn permission says plainly that it is not permitted. (Who may do what, numbering,
// clashes and the other college are proved in apps/api/test/functions.int.test.ts.)
import {
  expect,
  expectAccessible,
  makePerson,
  pageApi as api,
  staffWithPasskey as staff,
  tag,
  test,
} from './support.ts';

test.skip(({ browserName }) => browserName !== 'chromium', 'Staff sign in with a virtual passkey');

test('the principal turns Functions on, plans one, permits it and withdraws the permission', async ({
  page,
  request,
  baseURL,
}) => {
  const t = tag();
  const principal = await makePerson(request, String(baseURL), 'principal');
  await staff(page, principal);
  // The college is shared by every test: its own setting comes back at the end.
  const before = await api(page, 'GET', '/api/settings/functions');
  try {
    await api(page, 'PUT', '/api/settings/functions', { enabled: false });
    await page.goto('/settings');
    const card = page.getByRole('heading', { name: 'Functions', exact: true }).locator('..');
    await expect(card.getByRole('switch', { name: 'Use Functions' })).not.toBeChecked();
    await card.getByRole('switch', { name: 'Use Functions' }).click();
    await expect(card.getByRole('switch', { name: 'Use Functions' })).toBeChecked();

    await page.goto('/functions');
    await page.getByRole('button', { name: 'New function' }).click();
    await page.getByLabel('Nature of the function').fill(`Lunch ${t}`);
    await page.getByRole('button', { name: 'Save as a draft' }).click();

    // A draft cannot go to the principal until the paper's main fields are there.
    await expect(page.getByRole('heading', { name: `Lunch ${t}` })).toBeVisible();
    await expect(page.getByText('Before it goes to the principal, add')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Send to the principal' })).toBeDisabled();
    await expectAccessible(page);

    await page.getByLabel('Name of the booking party').fill('Synthetic Traders');
    await page.getByLabel('Date of the function').fill('2031-05-23');
    await page.getByLabel('Starts').fill('12:30');
    await page.getByLabel('Ends').fill('14:00');
    await page.getByLabel('Venue in words').fill('Basic Training Restaurant');
    await page.getByLabel('Guests, at most').fill('20');
    await page.getByLabel('Menu', { exact: true }).fill('Lemon coriander soup\nJeera rice');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(
      page.getByRole('heading', { name: `Lunch ${t} · Synthetic Traders` }),
    ).toBeVisible();

    await page.getByRole('button', { name: 'Send to the principal' }).click();
    await expect(page.getByText('The principal has been asked.')).toBeVisible();
    await page.getByRole('button', { name: 'Permit', exact: true }).click();
    await expect(page.getByText('The principal has permitted it.')).toBeVisible();

    // The date is what was permitted: changing it asks the principal again.
    await page.getByLabel('Date of the function').fill('2031-05-24');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByText('Changed since it was permitted: date.')).toBeVisible();
    await page.getByRole('button', { name: 'Permit', exact: true }).click();
    await expect(page.getByText('The principal has permitted it.')).toBeVisible();

    // Withdrawn: no one is left thinking it is still permitted.
    await page.getByRole('button', { name: 'Withdraw the permission' }).click();
    const sheet = page.getByRole('dialog');
    await sheet.getByLabel('Reason').fill('The inspection is that day.');
    await expectAccessible(page);
    await sheet.getByRole('button', { name: 'Confirm' }).click();
    await expect(page.getByText('it is not permitted. Do not go on with it')).toBeVisible();
    await expect(page.getByText('The inspection is that day.')).toBeVisible();

    // The list shows it by its day, with where it stands.
    await page.goto('/functions');
    const row = page.getByRole('listitem').filter({ hasText: `Lunch ${t}` });
    await expect(row).toContainText('Permission withdrawn');
    await expect(row).toContainText('12:30–14:00');
    await expectAccessible(page);
  } finally {
    await api(page, 'PUT', '/api/settings/functions', {
      enabled: Reflect.get(Object(before), 'enabled') === true,
    });
  }
});
