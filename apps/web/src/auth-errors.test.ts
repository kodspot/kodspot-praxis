import { expect, it } from 'vitest';
import { codeError, RESTART } from './auth-errors.ts';
import { t } from './messages.ts';

it('tells a locked, an ended, a used and a busy code step apart', () => {
  expect(codeError({ code: 'ACCOUNT_TEMPORARILY_LOCKED', status: 429 })).toBe(t.signIn.codesPaused);
  expect(codeError({ code: 'CODES_PAUSED', status: 429 })).toBe(t.signIn.codesPaused);
  expect(codeError({ code: 'INVALID_TWO_FACTOR_COOKIE', status: 401 })).toBe(t.signIn.again);
  expect(codeError({ code: 'TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE' })).toBe(t.signIn.again);
  expect(codeError({ code: 'INVALID_BACKUP_CODE', status: 401 })).toBe(t.signIn.backupFailed);
  expect(codeError({ code: 'CODE_ALREADY_USED', status: 401 })).toBe(t.signIn.codeUsed);
  expect(codeError({ status: 429 })).toBe(t.signIn.busy);
  expect(codeError({ code: 'INVALID_CODE', status: 401 })).toBe(t.signIn.codeFailed);
  expect(RESTART.has('INVALID_TWO_FACTOR_COOKIE')).toBe(true);
});
