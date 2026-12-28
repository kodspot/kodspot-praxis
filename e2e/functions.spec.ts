// Functions in the browser (Phase 23a): the principal turns the module on, plans a function from
// the paper prospectus's fields, sends and permits it; a change of date goes back for permission,
// and a withdrawn permission says plainly that it is not permitted. (Who may do what, numbering,
// clashes and the other college are proved in apps/api/test/functions.int.test.ts.)
import type { Page } from '@playwright/test';
import {
  choose,
  expect,
  expectAccessible,
  makePerson,
  pageApi as api,
  signIn,
  staffWithPasskey as staff,
  tag,
  test,
  todayInCollege,
} from './support.ts';

/** A line the Catalogue does not have, written on the menu as it is. */
async function writeOnMenu(page: Page, line: string) {
  await page.getByRole('button', { name: 'Add dishes', exact: true }).click();
  const panel = page.getByRole('dialog');
  await panel.getByLabel('Search dishes').fill(line);
  await panel.getByRole('button', { name: `Write “${line}” on this menu only` }).click();
  await expect(panel).toHaveCount(0);
}

test.skip(({ browserName }) => browserName !== 'chromium', 'Staff sign in with a virtual passkey');

test('the principal turns Banquet orders on, plans one, permits it and withdraws the permission', async ({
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
    const card = page.getByRole('heading', { name: 'Banquet orders', exact: true }).locator('..');
    await expect(card.getByRole('switch', { name: 'Use Banquet orders' })).not.toBeChecked();
    await card.getByRole('switch', { name: 'Use Banquet orders' }).click();
    await expect(card.getByRole('switch', { name: 'Use Banquet orders' })).toBeChecked();

    await page.goto('/functions');
    await page.getByRole('button', { name: 'New banquet order' }).click();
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
    await page.getByLabel('Name of the place').fill('Basic Training Restaurant');
    await page.getByLabel('Number of guests expected').fill('20');
    for (const line of [`Lemon soup ${t}`, `Jeera rice ${t}`]) await writeOnMenu(page, line);
    await expect(page.getByText(`Jeera rice ${t}`, { exact: true })).toBeVisible();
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
    await page.getByRole('tab', { name: 'History' }).click();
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

// Phase 23b: the team. The planner sees who is on a function and what the menu needs; a student
// put on it reads their own page, with nothing of the customer, and says they have read it.
test('a student put on a banquet order reads their duty and nothing of the customer', async ({
  page,
  browser,
  request,
  baseURL,
}) => {
  const t = tag();
  const base = String(baseURL);
  const [principal, student] = await Promise.all([
    makePerson(request, base, 'principal'),
    makePerson(request, base, 'student'),
  ]);
  await staff(page, principal);
  const before = await api(page, 'GET', '/api/settings/functions');
  try {
    await api(page, 'PUT', '/api/settings/functions', { enabled: true });
    const plan = {
      nature: `Dinner ${t}`,
      partyName: 'Synthetic Traders',
      billTo: null,
      bookedBy: null,
      partyMobile: '9876543210',
      idCopyCollected: false,
      paymentMode: null,
      pricePaise: 35000,
      heldOn: '2031-06-10',
      startTime: '19:00',
      endTime: '21:00',
      bookedOn: null,
      labId: null,
      venue: 'Basic Training Restaurant',
      seating: null,
      paxMin: null,
      paxMax: 30,
      service: 'Buffet',
      vips: null,
      specialArrangements: null,
      entranceExit: null,
      visitorBook: null,
      flowers: null,
      otherArrangements: null,
      note: null,
      menu: [`Unlisted dish ${t}`],
    };
    const made = await api(page, 'POST', '/api/functions', plan);
    const id = String(Reflect.get(Object(made), 'id'));
    const duties: unknown = await api(page, 'GET', '/api/functions/duties');
    const service = (Array.isArray(duties) ? duties : []).find(
      (d: unknown) => Reflect.get(Object(d), 'name') === 'Service',
    );
    await api(page, 'PUT', `/api/functions/${id}/team/${student.id}`, {
      dutyId: String(Reflect.get(Object(service), 'id')),
    });

    // The planner: the team with the student's duty, and what the menu needs.
    await page.goto(`/functions/${id}`);
    await page.getByRole('tab', { name: 'Team (1)' }).click();
    await expect(page.getByText('Not read since the last change')).toBeVisible();
    await expect(page.getByLabel('Duty of Synthetic Tester')).toHaveText('Service');
    await expectAccessible(page);
    await page.getByRole('tab', { name: 'What it needs' }).click();
    await expect(
      page.getByText(`Not in the Catalogue, so not estimated: Unlisted dish ${t}.`),
    ).toBeVisible();
    await expectAccessible(page);

    // The student: Functions is in their menu, the page is theirs, and it is provisional.
    const pupil = await (await browser.newContext()).newPage();
    await signIn(pupil, student);
    // Signed in before going on: the sign-in page is gone.
    await expect(pupil.getByRole('heading', { name: 'Sign in' })).toHaveCount(0);
    await pupil.goto(`/functions/${id}`);
    await expect(pupil.getByRole('heading', { name: `Dinner ${t}` })).toBeVisible();
    await expect(pupil.getByText('Your duty: Service')).toBeVisible();
    await expect(pupil.getByText('Provisional', { exact: true })).toBeVisible();
    await expect(pupil.getByText('Synthetic Traders')).toHaveCount(0);
    await expect(pupil.getByText('9876543210')).toHaveCount(0);
    await expectAccessible(pupil);
    // The plan changes while they read: they are shown the new one, to read before they say so.
    const read = await api(page, 'GET', `/api/functions/${id}`);
    await api(page, 'PUT', `/api/functions/${id}`, {
      ...plan,
      venue: 'Lawn behind the hostel',
      updatedAt: Reflect.get(Object(read), 'updatedAt'),
    });
    await pupil.getByRole('button', { name: 'I have read this' }).click();
    await expect(pupil.getByText(/has changed since you opened it/)).toBeVisible();
    await expect(pupil.getByText('Lawn behind the hostel', { exact: true })).toBeVisible();
    await expect(pupil.getByText(/^Now: .*Lawn behind the hostel/)).toBeVisible();
    await pupil.getByRole('button', { name: 'I have read this' }).click();
    await expect(pupil.getByText('You have read it as it is now.')).toBeVisible();
    await pupil.goto('/functions');
    await expect(pupil.getByRole('listitem').filter({ hasText: `Dinner ${t}` })).toContainText(
      'Your duty: Service',
    );

    // The planner sees that it was read.
    await page.reload();
    await page.getByRole('tab', { name: 'Team (1)' }).click();
    await expect(page.getByText('Has read it')).toBeVisible();
  } finally {
    await api(page, 'PUT', '/api/settings/functions', {
      enabled: Reflect.get(Object(before), 'enabled') === true,
    });
  }
});

// No duty is offered first when someone is put on: "In charge" headed the list and was given by
// mistake (the check on live dev, 24 Dec 2026).
test('putting someone on a banquet order waits for a duty to be chosen', async ({
  page,
  request,
  baseURL,
}) => {
  const t = tag();
  const principal = await makePerson(request, String(baseURL), 'principal');
  await staff(page, principal);
  const before = await api(page, 'GET', '/api/settings/functions');
  try {
    await api(page, 'PUT', '/api/settings/functions', { enabled: true });
    await page.goto('/functions');
    await page.getByRole('button', { name: 'New banquet order' }).click();
    await page.getByLabel('Nature of the function').fill(`Supper ${t}`);
    await page.getByRole('button', { name: 'Save as a draft' }).click();
    await page.getByRole('tab', { name: 'Team' }).click();
    await page.getByLabel('Name or URN').fill('Synthetic');
    const put = page.getByRole('button', { name: 'Put on' }).first();
    await expect(put).toBeDisabled();
    await choose(page.getByLabel('Duty', { exact: true }), { label: 'Service' });
    await put.click();
    await expect(page.getByRole('tab', { name: 'Team (1)' })).toBeVisible();
    await expect(page.getByLabel(/^Duty of /)).toHaveText('Service');
  } finally {
    await api(page, 'PUT', '/api/settings/functions', {
      enabled: Reflect.get(Object(before), 'enabled') === true,
    });
  }
});

// Phase 23c: the prospectus. The plan is issued as a numbered version, printed from it, and the
// signed copy is ticked on that version.
test('the planner issues a version of the prospectus, prints it and ticks the signed copy', async ({
  page,
  request,
  baseURL,
}) => {
  const t = tag();
  const principal = await makePerson(request, String(baseURL), 'principal');
  await staff(page, principal);
  const before = await api(page, 'GET', '/api/settings/functions');
  try {
    await api(page, 'PUT', '/api/settings/functions', { enabled: true });
    const made = await api(page, 'POST', '/api/functions', {
      nature: `Banquet ${t}`,
      partyName: 'Synthetic Traders',
      billTo: null,
      bookedBy: null,
      partyMobile: null,
      idCopyCollected: false,
      paymentMode: null,
      pricePaise: null,
      heldOn: '2031-07-15',
      startTime: '19:00',
      endTime: '21:00',
      bookedOn: null,
      labId: null,
      venue: 'Basic Training Restaurant',
      seating: null,
      paxMin: null,
      paxMax: 40,
      service: null,
      vips: null,
      specialArrangements: null,
      entranceExit: null,
      visitorBook: null,
      flowers: null,
      otherArrangements: null,
      note: null,
      menu: ['Veg biryani'],
    });
    const id = String(Reflect.get(Object(made), 'id'));
    await page.goto(`/functions/${id}`);
    await page.getByRole('tab', { name: 'Prospectus' }).click();
    await expect(page.getByText('No version is issued yet.')).toBeVisible();
    // Not permitted yet: nothing to issue, only the working plan to print.
    await expect(page.getByRole('button', { name: 'Issue version 1' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Send to the principal' }).click();
    await page.getByRole('button', { name: 'Permit', exact: true }).click();
    await page.getByRole('button', { name: 'Issue version 1' }).click();
    await expect(page.getByText('Version 1 is the plan as it is now.')).toBeVisible();
    await expect(page.getByText('In force')).toBeVisible();
    await expect(page.getByText('Version 1 is not signed yet.')).toBeVisible();
    await expectAccessible(page);

    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Print Version 1' }).click();
    expect((await download).suggestedFilename()).toMatch(/^prospectus-.*-v1\.pdf$/);

    await page.getByRole('switch', { name: 'Signed copy of version 1 is on file' }).click();
    await expect(page.getByText(/^Ticked /)).toBeVisible();
    await expect(page.getByText('Version 1 is not signed yet.')).toHaveCount(0);
  } finally {
    await api(page, 'PUT', '/api/settings/functions', {
      enabled: Reflect.get(Object(before), 'enabled') === true,
    });
  }
});

// Phase 23d and 23e: the function is completed person by person, shows in the register, and is
// in the student's own record of functions.
test('a banquet order is completed person by person, registered, and in the student’s record', async ({
  page,
  browser,
  request,
  baseURL,
}) => {
  const t = tag();
  const base = String(baseURL);
  const [principal, student] = await Promise.all([
    makePerson(request, base, 'principal'),
    makePerson(request, base, 'student'),
  ]);
  await staff(page, principal);
  const before = await api(page, 'GET', '/api/settings/functions');
  try {
    await api(page, 'PUT', '/api/settings/functions', { enabled: true });
    const made = await api(page, 'POST', '/api/functions', {
      nature: `Tea ${t}`,
      partyName: 'Synthetic Traders',
      billTo: null,
      bookedBy: null,
      partyMobile: null,
      idCopyCollected: false,
      paymentMode: null,
      pricePaise: null,
      // Held today, in the college's own day.
      heldOn: todayInCollege(),
      startTime: '10:00',
      endTime: '11:00',
      bookedOn: null,
      labId: null,
      venue: 'Basic Training Restaurant',
      seating: null,
      paxMin: null,
      paxMax: 12,
      service: null,
      vips: null,
      specialArrangements: null,
      entranceExit: null,
      visitorBook: null,
      flowers: null,
      otherArrangements: null,
      note: null,
      menu: [],
    });
    const id = String(Reflect.get(Object(made), 'id'));
    const duties: unknown = await api(page, 'GET', '/api/functions/duties');
    const service = (Array.isArray(duties) ? duties : []).find(
      (d: unknown) => Reflect.get(Object(d), 'name') === 'Service',
    );
    await api(page, 'PUT', `/api/functions/${id}/team/${student.id}`, {
      dutyId: String(Reflect.get(Object(service), 'id')),
    });
    await page.goto(`/functions/${id}`);
    await page.getByRole('button', { name: 'Send to the principal' }).click();
    await page.getByRole('button', { name: 'Permit', exact: true }).click();
    await expect(page.getByText('The principal has permitted it.')).toBeVisible();

    // No one has worked until it is said: the button waits for each person.
    await page.getByRole('tab', { name: 'Complete' }).click();
    await expect(page.getByText('1 person is not said yet.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Complete the banquet order' })).toBeDisabled();
    await expectAccessible(page);
    await page.getByRole('button', { name: 'Mark the rest as worked' }).click();
    await page.getByLabel('Guests who came').fill('11');
    await page.getByRole('button', { name: 'Complete the banquet order' }).click();
    await expect(page.getByText('This banquet order is completed.')).toBeVisible();

    // The register of this month has it, with its paper.
    await page.goto('/functions');
    await page.getByRole('tab', { name: 'Register' }).click();
    const row = page.getByRole('listitem').filter({ hasText: `Tea ${t}` });
    await expect(row).toContainText('Completed');
    await expect(row).toContainText('11');
    await expectAccessible(page);
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Print the register' }).click();
    expect((await download).suggestedFilename()).toMatch(/^register-of-banquet-orders-.*\.pdf$/);
    await page.getByRole('tab', { name: 'Reports' }).click();
    await expect(page.getByRole('heading', { name: 'Students' })).toBeVisible();

    // The student finds it in their own records.
    const pupil = await (await browser.newContext()).newPage();
    await signIn(pupil, student);
    await expect(pupil.getByRole('heading', { name: 'Sign in' })).toHaveCount(0);
    await pupil.goto('/records');
    await expect(pupil.getByRole('heading', { name: 'Banquet orders' })).toBeVisible();
    await expect(pupil.getByText(`Tea ${t}`)).toBeVisible();
    await expect(pupil.getByText('Service · 1 hour')).toBeVisible();
    await expectAccessible(pupil);
  } finally {
    await api(page, 'PUT', '/api/settings/functions', {
      enabled: Reflect.get(Object(before), 'enabled') === true,
    });
  }
});

const idOf = (made: unknown) => String(Reflect.get(Object(made), 'id'));

// Audit A45 and A69: what is typed on the Plan tab outlives a look at another tab and a colleague's
// save, and is never sent to the principal unsaved; taking someone off the team asks first.
test('an unsaved plan survives the tabs and a colleague’s save; taking off asks first', async ({
  page,
  request,
  baseURL,
}) => {
  const t = tag();
  const base = String(baseURL);
  const [principal, student] = await Promise.all([
    makePerson(request, base, 'principal'),
    makePerson(request, base, 'student'),
  ]);
  await staff(page, principal);
  const before = await api(page, 'GET', '/api/settings/functions');
  try {
    await api(page, 'PUT', '/api/settings/functions', { enabled: true });
    const plan = {
      nature: `Brunch ${t}`,
      partyName: 'Synthetic Traders',
      billTo: null,
      bookedBy: null,
      partyMobile: null,
      idCopyCollected: false,
      paymentMode: null,
      pricePaise: null,
      heldOn: '2031-08-12',
      startTime: '10:00',
      endTime: '12:00',
      bookedOn: null,
      labId: null,
      venue: 'Basic Training Restaurant',
      seating: null,
      paxMin: null,
      paxMax: 25,
      service: null,
      vips: null,
      specialArrangements: null,
      entranceExit: null,
      visitorBook: null,
      flowers: null,
      otherArrangements: null,
      note: null,
      menu: ['Masala dosa'],
    };
    const id = idOf(await api(page, 'POST', '/api/functions', plan));
    const duties: unknown = await api(page, 'GET', '/api/functions/duties');
    const service = (Array.isArray(duties) ? duties : []).find(
      (d: unknown) => Reflect.get(Object(d), 'name') === 'Service',
    );
    await api(page, 'PUT', `/api/functions/${id}/team/${student.id}`, {
      dutyId: String(Reflect.get(Object(service), 'id')),
    });

    await page.goto(`/functions/${id}`);
    await page.getByLabel('Seating plan').fill('Round tables of eight');
    // Unsaved: the principal would be sent the copy without it.
    await expect(page.getByRole('button', { name: 'Send to the principal' })).toBeDisabled();
    await expect(page.getByText('Save the changes before you send it.')).toBeVisible();

    // A tap on Take off asks first; keeping them on changes nothing.
    await page.getByRole('tab', { name: 'Team (1)' }).click();
    await page.getByRole('button', { name: 'Take off Synthetic Tester' }).click();
    await page.getByRole('button', { name: 'Keep them on' }).click();
    await expect(page.getByRole('tab', { name: 'Team (1)' })).toBeVisible();
    await page.getByRole('button', { name: 'Take off Synthetic Tester' }).click();
    await page.getByRole('button', { name: 'Take Synthetic Tester off and tell them' }).click();
    await expect(page.getByText('No one is on this banquet order yet.')).toBeVisible();

    // Back on the plan, what was typed is still there.
    await page.getByRole('tab', { name: 'Plan' }).click();
    await expect(page.getByLabel('Seating plan')).toHaveValue('Round tables of eight');

    // A colleague saves meanwhile: the save is refused as stale, and the page lays what was
    // typed over the colleague's copy, keeping both.
    const read = await api(page, 'GET', `/api/functions/${id}`);
    await api(page, 'PUT', `/api/functions/${id}`, {
      ...plan,
      service: 'Plated',
      updatedAt: Reflect.get(Object(read), 'updatedAt'),
    });
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByText('This banquet order changed since you began.')).toBeVisible();
    await expect(page.getByLabel('Seating plan')).toHaveValue('Round tables of eight');
    await expect(page.getByLabel('Type of service')).toHaveValue('Plated');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Send to the principal' })).toBeEnabled();
    await page.reload();
    await expect(page.getByLabel('Seating plan')).toHaveValue('Round tables of eight');
    await expect(page.getByLabel('Type of service')).toHaveValue('Plated');

    // A space the server trims: once saved, nothing is left unsaved (review of A45).
    await page.getByLabel('Name of the place').fill('Basic Training Restaurant ');
    await expect(page.getByText('You have changes that are not saved.')).toBeVisible();
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByText('You have changes that are not saved.')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Send to the principal' })).toBeEnabled();

    // A colleague's save that changes no field still says the function moved on (review of A45).
    await page.getByRole('button', { name: 'Note', exact: true }).click();
    await page.getByLabel('Note', { exact: true }).fill('Bring the banner.');
    const now = await api(page, 'GET', `/api/functions/${id}`);
    await api(page, 'PUT', `/api/functions/${id}`, {
      ...plan,
      seating: 'Round tables of eight',
      service: 'Plated',
      updatedAt: Reflect.get(Object(now), 'updatedAt'),
    });
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByText('This banquet order changed since you began.')).toBeVisible();
    await expect(page.getByLabel('Note', { exact: true })).toHaveValue('Bring the banner.');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Send to the principal' })).toBeEnabled();
  } finally {
    await api(page, 'PUT', '/api/settings/functions', {
      enabled: Reflect.get(Object(before), 'enabled') === true,
    });
  }
});

// Phase 24: the menu is chosen from the Catalogue, and the stores give out what it needs. (Whose
// store, the averages and what is refused are proved in apps/api/test/function-menu-stores.int.test.ts.)
test('a menu is chosen from the Catalogue and a store gives out what it needs', async ({
  page,
  request,
  baseURL,
}) => {
  // Two screens and two sheets, each checked for accessibility.
  test.slow();
  const t = tag();
  const principal = await makePerson(request, String(baseURL), 'principal');
  await staff(page, principal);
  const [functionsBefore, storesBefore] = [
    await api(page, 'GET', '/api/settings/functions'),
    await api(page, 'GET', '/api/settings/stores'),
  ];
  try {
    await api(page, 'PUT', '/api/settings/functions', { enabled: true });
    await api(page, 'PUT', '/api/settings/stores', { enabled: true });
    const units: unknown = await api(page, 'GET', '/api/catalogue/units');
    const unit = (code: string) =>
      idOf(
        (Array.isArray(units) ? units : []).find((u) => Reflect.get(Object(u), 'code') === code),
      );
    // Ghee rice: 500 g of basmati for 10.
    const rice = idOf(
      await api(page, 'POST', '/api/catalogue/ingredients', {
        name: `Basmati ${t}`,
        defaultUnitId: unit('kg'),
      }),
    );
    await api(page, 'POST', '/api/catalogue/dishes', {
      code: `GR-${t}`,
      name: `Ghee rice ${t}`,
      basePax: 10,
      method: 'Wash, soak and boil the rice.',
      lines: [{ ingredientId: rice, quantity: 500, unitId: unit('g') }],
    });
    // Ghee is in the store too, though not on the menu: given out by hand.
    const ghee = idOf(
      await api(page, 'POST', '/api/catalogue/ingredients', {
        name: `Ghee ${t}`,
        defaultUnitId: unit('kg'),
      }),
    );
    const storeId = idOf(await api(page, 'POST', '/api/stores', { name: `Banquet store ${t}` }));
    await api(page, 'POST', `/api/stores/${storeId}/receipts`, {
      receivedOn: todayInCollege(),
      lines: [
        { ingredientId: rice, quantity: 2, unitId: unit('kg'), pricePaise: 20000 },
        { ingredientId: ghee, quantity: 1, unitId: unit('kg'), pricePaise: 60000 },
      ],
    });
    const id = idOf(
      await api(page, 'POST', '/api/functions', {
        nature: `Banquet lunch ${t}`,
        partyName: 'Synthetic Traders',
        billTo: null,
        bookedBy: null,
        partyMobile: '9876543210',
        idCopyCollected: false,
        paymentMode: null,
        pricePaise: 35000,
        heldOn: todayInCollege(),
        startTime: '12:30',
        endTime: '14:00',
        bookedOn: null,
        labId: null,
        venue: 'Basic Training Restaurant',
        seating: null,
        paxMin: null,
        paxMax: 20,
        service: 'Buffet',
        vips: null,
        specialArrangements: null,
        entranceExit: null,
        visitorBook: null,
        flowers: null,
        otherArrangements: null,
        note: null,
        menu: [],
      }),
    );

    // The planner builds the menu: a dish of the Catalogue for 10 of the 20 guests, and a line in words.
    await page.goto(`/functions/${id}`);
    await page.getByRole('button', { name: 'Add dishes', exact: true }).click();
    const panel = page.getByRole('dialog');
    await panel.getByLabel('Search dishes').fill(`Ghee rice ${t}`);
    await panel.getByText(`Ghee rice ${t}`, { exact: true }).click();
    await expectAccessible(page);
    await panel.getByRole('button', { name: 'Add 1 dish' }).click();
    await writeOnMenu(page, 'Welcome drink');
    await expect(page.getByText('Not in the Catalogue', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: `Change Ghee rice ${t}` }).click();
    const change = page.getByRole('dialog');
    await change.getByRole('switch', { name: 'For all the guests (20)' }).click();
    await change.getByLabel('How many guests it is for').fill('10');
    await expectAccessible(page);
    await change.getByRole('button', { name: 'Done' }).click();
    await expect(page.getByText('for 10', { exact: true })).toBeVisible();
    await expect(
      page.getByText('2 lines for all 20 guests except 1 with its own number'),
    ).toBeVisible();
    // A line's words emptied by mistake stay as they were.
    await page.getByRole('button', { name: 'Change Welcome drink' }).click();
    await change.getByLabel('On the menu as').press('End');
    for (const _ of 'Welcome drink') await change.getByLabel('On the menu as').press('Backspace');
    await change.getByRole('button', { name: 'Done' }).click();
    await expect(page.getByText('Welcome drink', { exact: true })).toBeVisible();
    // Closing the sheet saved nothing: the function's own Save does.
    await expect(page.getByText('You have changes that are not saved.')).toBeVisible();
    // Fewer guests than the line's own number is said, not quietly changed.
    await page.getByLabel('Number of guests expected').fill('8');
    await expect(page.getByText('for 10: more than the 8 guests')).toBeVisible();
    await page.getByLabel('Number of guests expected').fill('20');
    await expectAccessible(page);
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await page.getByRole('tab', { name: 'What it needs' }).click();
    const need = page.getByRole('row').filter({ hasText: `Basmati ${t}` });
    await expect(need).toContainText('500 g');
    await expect(
      page.getByText('Not in the Catalogue, so not estimated: Welcome drink.'),
    ).toBeVisible();
    await expect(page.getByText('The stores have given out nothing for it yet.')).toBeVisible();

    await api(page, 'POST', `/api/functions/${id}/send`, {});
    const read = await api(page, 'GET', `/api/functions/${id}`);
    await api(page, 'POST', `/api/functions/${id}/decide`, {
      decision: 'permit',
      updatedAt: Reflect.get(Object(read), 'updatedAt'),
    });

    // Whoever keeps the store sees what it needs against the shelf, and gives it out.
    await page.goto('/stores');
    await choose(page.getByLabel('Store'), { label: `Banquet store ${t}` });
    await page.getByText(/^Banquet orders \(\d+\)$/).click();
    const item = page.getByRole('listitem').filter({ hasText: `Banquet lunch ${t}` });
    const line = item.getByRole('row').filter({ hasText: `Basmati ${t}` });
    await expect(line).toContainText('500 g');
    await expect(line).toContainText('2 kg');
    await item.getByRole('button', { name: /^Give out/ }).click();
    const sheet = page.getByRole('dialog');
    await expect(sheet.getByLabel(/^Quantity/)).toHaveValue('500');
    await expectAccessible(page);
    // A quantity written with a comma stops the sheet, never quietly left out while the other
    // lines are recorded (audit A72).
    await sheet.getByRole('button', { name: 'Add an ingredient' }).click();
    await choose(sheet.getByLabel('Ingredient'), { label: `Ghee ${t}` });
    await sheet.getByLabel(`Quantity: Ghee ${t}`).fill('200');
    await sheet.getByLabel(`Quantity: Basmati ${t}`).fill('1,500');
    await expect(
      sheet.getByText('Write a number, such as 1500 or 1.5, without commas.'),
    ).toBeVisible();
    await expect(sheet.getByRole('button', { name: 'Record' })).toBeDisabled();
    await sheet.getByLabel(`Quantity: Ghee ${t}`).fill('');
    await sheet.getByLabel(`Quantity: Basmati ${t}`).fill('600');
    await sheet.getByRole('button', { name: 'Record' }).click();
    // The stock list is drawn again with everything in the Catalogue: slow where it is long.
    await expect(page.getByText('1 item given out.')).toBeVisible({ timeout: 30_000 });
    await expect(line).toContainText('600 g');
    await expect(line).toContainText('1.4 kg');

    // 100 g comes back unused.
    await item.getByRole('button', { name: /^Take back/ }).click();
    await page
      .getByRole('dialog')
      .getByLabel(/^Quantity/)
      .fill('100');
    await page.getByRole('dialog').getByRole('button', { name: 'Record' }).click();
    await expect(page.getByText('1 item taken back.')).toBeVisible({ timeout: 30_000 });
    await expect(line).toContainText('1.5 kg');
    await expectAccessible(page);

    // The planner reads what it cost: 500 g at ₹100 a kg.
    await page.goto(`/functions/${id}`);
    await page.getByRole('tab', { name: 'What it needs' }).click();
    await expect(
      page.getByText('Given out by the stores so far, less what came back: ₹50.00'),
    ).toBeVisible();
  } finally {
    await api(page, 'PUT', '/api/settings/functions', {
      enabled: Reflect.get(Object(functionsBefore), 'enabled') === true,
    });
    await api(page, 'PUT', '/api/settings/stores', {
      enabled: Reflect.get(Object(storesBefore), 'enabled') === true,
    });
  }
});

// Phase 25 (Kishan's walk-through, 28 Dec 2026): a professor with 30 functions a month writes less
// each time. The customer who comes again, the pickers in the app's own style, the arrangements
// added as needed, and a new function from an earlier one. (What is offered to whom, and what a
// copy leaves out, are proved in apps/api/test/functions.int.test.ts.)
test('a second booking is quicker than the first, and leaving asks before it loses anything', async ({
  page,
  request,
  baseURL,
  hasTouch,
}) => {
  test.slow();
  const t = tag();
  const principal = await makePerson(request, String(baseURL), 'principal');
  await staff(page, principal);
  const before = await api(page, 'GET', '/api/settings/functions');
  try {
    await api(page, 'PUT', '/api/settings/functions', { enabled: true });
    await page.goto('/functions/new');
    await page.getByLabel('Nature of the function').click();
    await page.getByRole('option', { name: 'Birthday party' }).click();
    await expect(page.getByLabel('Nature of the function')).toHaveValue('Birthday party');
    const party = `Synthetic Traders ${t}`;
    await page.getByLabel('Name of the booking party').fill(party);
    // The same person booked it and pays: written once, and a correction follows.
    await page.getByRole('button', { name: 'Same as the booking party' }).first().click();
    await page.getByRole('button', { name: 'Same as the booking party' }).click();
    // Emptied and written again, letter by letter: what said the same name still follows.
    await page.getByLabel('Name of the booking party').fill('');
    await page.getByLabel('Name of the booking party').pressSequentially(`${party} Ltd`);
    await expect(page.getByLabel('Booked by (contact person)')).toHaveValue(`${party} Ltd`);
    await expect(page.getByLabel('Name and address for the bill')).toHaveValue(`${party} Ltd`);
    // Escape closes a list; it never empties a field.
    await page.getByLabel('Nature of the function').press('Escape');
    await page.getByLabel('Nature of the function').press('Escape');
    await expect(page.getByLabel('Nature of the function')).toHaveValue('Birthday party');
    await page.getByLabel('Mobile number of the contact person').fill('98765 43210');
    // Words where a number belongs are said at once.
    await page.getByLabel('Number of guests expected').fill('about 50');
    await expect(page.getByText('Write a number only, such as 100.')).toBeVisible();
    await page.getByLabel('Number of guests expected').fill('100');
    await page.getByLabel('Price of the menu per head').fill('1,350');
    await expect(page.getByText(/for each of 100 guests is ₹1,35,000/)).toBeVisible();

    // The date and the time, in the app's own pickers: the keyboard and the pointer.
    const day = page.getByLabel('Date of the function');
    await day.fill('2031-05-23');
    // A finger on the field opens the same calendar, not the phone's own.
    if (hasTouch) await day.tap({ force: true });
    else await page.getByRole('button', { name: 'Open the calendar' }).first().click();
    await expect(page.getByRole('button', { name: 'Friday, 23 May 2031' })).toBeFocused();
    await expectAccessible(page);
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('PageDown');
    await expect(page.getByRole('button', { name: 'Monday, 30 June 2031' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(day).toHaveValue('2031-06-30');
    await page.getByRole('button', { name: 'Open the clock' }).first().click();
    await page.getByRole('button', { name: '12 pm', exact: true }).click();
    await expectAccessible(page);
    await page.getByRole('button', { name: ':30', exact: true }).click();
    await expect(page.getByLabel('Starts')).toHaveValue('12:30');

    // An arrangement is there when it is asked for.
    await expect(page.getByLabel('Flower arrangements')).toHaveCount(0);
    await page.getByRole('button', { name: 'Flower arrangements' }).click();
    await page.getByLabel('Flower arrangements').fill('Marigold at the door');
    await expectAccessible(page);

    // Leaving with it unsaved asks; staying loses nothing.
    await page.getByRole('button', { name: 'Back to banquet orders' }).click();
    await page.getByRole('button', { name: 'Stay and keep editing' }).click();
    await expect(page.getByLabel('Flower arrangements')).toHaveValue('Marigold at the door');
    await page.getByRole('button', { name: 'Save as a draft' }).click();
    await expect(
      page.getByRole('heading', { name: `Birthday party · ${party} Ltd` }),
    ).toBeVisible();

    // They come again: found by name, and what was known is filled in.
    await page.goto('/functions/new');
    await page.getByLabel('Name of the booking party').fill(party);
    // Gone on before the names came: the list does not open over the next field.
    const names = page.waitForResponse(/\/api\/functions\/customers/);
    await page.getByLabel('Mobile number of the contact person').focus();
    await names;
    await expect(page.getByRole('heading', { name: 'New banquet order' })).toBeVisible();
    await expect(page.getByRole('option')).toHaveCount(0);
    await page.getByLabel('Name of the booking party').click();
    await page.getByRole('option', { name: `${party} Ltd` }).click();
    await expect(page.getByLabel('Mobile number of the contact person')).toHaveValue('9876543210');
    await expect(page.getByLabel('Name and address for the bill')).toHaveValue(`${party} Ltd`);
    await expect(page.getByText('were filled from their last banquet order')).toBeVisible();
    // The wrong one was picked: nothing of them stays under another name.
    await page.getByLabel('Name of the booking party').fill('Synthetic Bakers');
    await expect(page.getByLabel('Mobile number of the contact person')).toHaveValue('');
    await expect(page.getByLabel('Name and address for the bill')).toHaveValue('');
    await expect(page.getByLabel('Booked by (contact person)')).toHaveValue('');

    // Someone else wants the same party: started from that one, with nothing of its customer.
    await page.getByRole('button', { name: 'Start from an earlier banquet order' }).click();
    const sheet = page.getByRole('dialog');
    await sheet.getByLabel('Find it by customer, kind or number').fill(party);
    await sheet.getByRole('button', { name: new RegExp(party) }).click();
    await expectAccessible(page);
    // The form behind has something in it: said before a new draft is made, not after.
    await expect(sheet.getByText('What you wrote on the open form is not saved.')).toBeVisible();
    await sheet.getByRole('button', { name: 'For another customer' }).click();
    await expect(page.getByRole('heading', { name: 'Birthday party', exact: true })).toBeVisible();
    await expect(page.getByLabel('Number of guests expected')).toHaveValue('100');
    await expect(page.getByLabel('Flower arrangements')).toHaveValue('Marigold at the door');
    await expect(page.getByLabel('Name of the booking party')).toHaveValue('');
    await expect(page.getByLabel('Mobile number of the contact person')).toHaveValue('');
    // Filled in and saved, the details are this function's own: a corrected name keeps them.
    await page.getByLabel('Name of the booking party').fill(party);
    await page.getByRole('option', { name: `${party} Ltd` }).click();
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByText('You have changes that are not saved.')).toHaveCount(0);
    await page.getByLabel('Name of the booking party').press('End');
    await page.getByLabel('Name of the booking party').pressSequentially(' of Pune');
    await expect(page.getByLabel('Mobile number of the contact person')).toHaveValue('9876543210');
    await expect(page.getByLabel('Name and address for the bill')).toHaveValue(
      `${party} Ltd of Pune`,
    );
  } finally {
    await api(page, 'PUT', '/api/settings/functions', {
      enabled: Reflect.get(Object(before), 'enabled') === true,
    });
  }
});
