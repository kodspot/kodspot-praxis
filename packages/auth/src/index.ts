export {
  createAuthFactory,
  STRONG_AUTH_WINDOW_MS,
  type Auth,
  type AuthNotice,
  type AuthOptions,
} from './auth.ts';
export {
  hashPassword,
  isBreached,
  PASSWORD_MAX,
  PASSWORD_MIN,
  verifyPassword,
} from './password.ts';
export { createPerson, endResetLinks, setPassword, type NewPerson } from './people.ts';
export { clearAttemptsOf } from './sign-in-guard.ts';
export {
  sessionExpired,
  sessionLimits,
  shouldTouch,
  STAFF_ROLES,
  type SessionLimits,
} from './session-policy.ts';
export {
  handleAuthRequest,
  lookupSession,
  signedSessionToken,
  toHeaders,
  type PlainRequest,
  type SessionLookup,
} from './http.ts';
