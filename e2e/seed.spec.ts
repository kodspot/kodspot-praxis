// The seed for Playwright's planner and generator agents: a synthetic student, signed in, at home.
// It also runs with the suite as a quick smoke test.
import { expect, test } from '@playwright/test';
import { makePerson, signIn } from './support.ts';

test('seed: a synthetic student signed in at home', async ({ page, request, baseURL }) => {
  const student = await makePerson(request, String(baseURL), 'student');
  await signIn(page, student);
  await expect(page.getByRole('heading', { name: /Good to see you/ })).toBeVisible();
});
