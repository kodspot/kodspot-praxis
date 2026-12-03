import { expect, it } from 'vitest';
import { pushesToMain } from './guard-push.ts';

const sha = 'a'.repeat(40);

it('refuses a push to main from any local branch, including a delete', () => {
  expect(pushesToMain(`refs/heads/main ${sha} refs/heads/main ${sha}\n`)).toBe(true);
  expect(pushesToMain(`refs/heads/phase-1 ${sha} refs/heads/main ${sha}\n`)).toBe(true);
  expect(pushesToMain(`(delete) ${'0'.repeat(40)} refs/heads/main ${sha}\n`)).toBe(true);
});

it('allows feature branches, release tags and an empty push', () => {
  expect(pushesToMain(`refs/heads/phase-1 ${sha} refs/heads/phase-1 ${sha}\n`)).toBe(false);
  expect(pushesToMain(`refs/tags/v1.0.0 ${sha} refs/tags/v1.0.0 ${sha}\n`)).toBe(false);
  expect(pushesToMain(`refs/heads/x ${sha} refs/heads/maintenance ${sha}\n`)).toBe(false);
  expect(pushesToMain('')).toBe(false);
});
