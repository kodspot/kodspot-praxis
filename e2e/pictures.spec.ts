// Pictures (Kishan, 9 Dec 2026): a student picks an avatar, then consents to and adds a photo of
// themselves; the principal sees it in People; withdrawing consent takes the photo away at once.
import sharp from 'sharp';
import { expect, expectAccessible, makePerson, signIn, staffWithPasskey, test } from './support.ts';

test.skip(({ browserName }) => browserName !== 'chromium', 'Staff sign in with a virtual passkey');

async function openProfile(page: import('@playwright/test').Page) {
  for (const button of await page.getByRole('button', { name: /^Your account/ }).all()) {
    if (await button.isVisible()) {
      await button.click();
      break;
    }
  }
  await page.getByRole('dialog').getByRole('link', { name: 'Profile' }).click();
  await expect(page.getByRole('heading', { name: 'Your picture' })).toBeVisible();
}

test('a student picks an avatar, adds a photo with consent, and takes it away again', async ({
  page,
  browser,
  request,
  baseURL,
}) => {
  test.slow();
  const student = await makePerson(request, String(baseURL), 'student');
  const phone = await (await browser.newContext({ baseURL: String(baseURL) })).newPage();
  try {
    await signIn(phone, student);
    await expect(phone.getByRole('heading', { name: /Good to see you/ })).toBeVisible();
    await openProfile(phone);

    const curry = phone.getByRole('button', { name: 'Curry' });
    await curry.click();
    await expect(curry).toHaveAttribute('aria-pressed', 'true');
    await expect(phone.getByText('Saved.')).toBeVisible();

    // A photo needs the student's own consent first.
    await expect(phone.getByRole('button', { name: 'Choose a photo' })).toHaveCount(0);
    await phone.getByRole('switch', { name: 'I agree to show a photo of me' }).click();
    const photo = await sharp({
      create: { width: 1200, height: 900, channels: 3, background: '#b52' },
    })
      .jpeg()
      .toBuffer();
    await phone.locator('input[type="file"]').setInputFiles({
      name: 'me.jpg',
      mimeType: 'image/jpeg',
      buffer: photo,
    });
    const shown = phone.getByRole('main').locator('img[src^="/api/me/picture/photo"]');
    await expect(shown).toBeVisible();
    await expectAccessible(phone);

    // The principal sees it beside the student's name.
    const principal = await makePerson(request, String(baseURL), 'principal');
    await staffWithPasskey(page, principal);
    await page.goto('/people');
    await page.getByLabel('Search by name, email or URN').fill(student.email);
    const row = page.getByRole('button', { name: student.email });
    await expect(row.locator('img[src*="/photo?v="]')).toBeVisible();

    // Consent withdrawn: the photo goes at once, the avatar shows again.
    await phone.getByRole('switch', { name: 'I agree to show a photo of me' }).click();
    await expect(phone.locator('img[src^="/api/me/picture/photo"]')).toHaveCount(0);
    await expect(phone.getByRole('main').getByText('🍛').first()).toBeVisible();
    await page.reload();
    await page.getByLabel('Search by name, email or URN').fill(student.email);
    await expect(page.getByRole('button', { name: student.email }).locator('img')).toHaveCount(0);
  } finally {
    await phone.context().close();
  }
});
