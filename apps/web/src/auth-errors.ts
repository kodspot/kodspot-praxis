// What a refused code means to the person. Pure, so it is unit-tested.
import { t } from './messages.ts';

/** The sign-in attempt behind the code step has ended: too many wrong codes, or 10 minutes passed. */
export const RESTART = new Set(['TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE', 'INVALID_TWO_FACTOR_COOKIE']);

/** What to say when a code or backup code is refused. */
export function codeError(failure: { code?: string | undefined; status?: number }): string {
  if (failure.code === 'CODES_PAUSED' || failure.code === 'ACCOUNT_TEMPORARILY_LOCKED')
    return t.signIn.codesPaused;
  if (failure.code && RESTART.has(failure.code)) return t.signIn.again;
  if (failure.code === 'INVALID_BACKUP_CODE') return t.signIn.backupFailed;
  if (failure.code === 'CODE_ALREADY_USED') return t.signIn.codeUsed;
  // A 429 with no code of ours: the network as a whole sent too many requests.
  if (failure.status === 429) return t.signIn.busy;
  return t.signIn.codeFailed;
}
