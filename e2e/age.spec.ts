// The age question (Kishan, 15 Dec 2026): a student added without a date of birth is asked once,
// after the privacy notice, and can answer with the date or "I am 18 or over".
import { expect, test, expectAccessible, makePerson, signIn } from './support.ts';

test('a student added without a date of birth answers once, then reaches the app', async ({
  page,
  request,
  baseURL,
}) => {
  const student = await makePerson(request, String(baseURL), 'student', { ageConfirmed: false });
  await signIn(page, student);
  await expect(page.getByRole('heading', { name: 'Your date of birth' })).toBeVisible();
  await expectAccessible(page);
  await page.getByRole('button', { name: 'I am 18 or over' }).click();
  await expect(page.getByRole('heading', { name: 'Your date of birth' })).toBeHidden();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Your date of birth' })).toHaveCount(0);
});
