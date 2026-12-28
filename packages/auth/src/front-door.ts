// Checks made before a request reaches the auth library, whose per-address limits count every
// request they see. A whole college shares one address, so a request that cannot succeed must not
// use those limits up for everyone (audit A28): a sign-in or reset request is let in only with a
// Turnstile token Cloudflare passed, and a code or a password change only with a cookie the library
// signed, counted per that cookie (SECURITY.md section 6).
import { isTurnstileTestKey } from '@praxis/shared';
import { signedCookie } from './http.ts';
import { consume } from './rate-window.ts';

const HUMAN_PATHS = new Set(['/api/auth/sign-in/email', '/api/auth/request-password-reset']);
const CODE_PREFIX = '/api/auth/two-factor/';
const CHANGE_PATH = '/api/auth/change-password';
const SITEVERIFY = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
const VERIFY_TIMEOUT_MS = 10_000;
/** Code requests one session, or one sign-in between password and code, may make in 15 minutes. */
const CODE_RULE = { window: 900, max: 30 };
/** Password changes one session may try in 15 minutes: each tries the current password. */
const CHANGE_RULE = { window: 900, max: 30 };

export interface FrontDoorOptions {
  secret: string;
  turnstile?: { secretKey: string; verifyUrl?: string | undefined } | undefined;
  clientIpHeader: string;
}

const answer = (
  status: number,
  code: string,
  message: string,
  headers: Record<string, string> = {},
) =>
  new Response(JSON.stringify({ code, message }), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });

const tooMany = (retryAfter: number) =>
  answer(429, 'TOO_MANY_REQUESTS', 'Too many requests. Please try again later.', {
    'x-retry-after': String(retryAfter),
  });

/** Cloudflare's answer on a token, as the auth library's captcha plugin read it. */
async function checkHuman(
  turnstile: NonNullable<FrontDoorOptions['turnstile']>,
  hostname: string,
  token: string | null,
  remoteIp: string | null,
): Promise<Response | null> {
  if (!token) return answer(400, 'MISSING_RESPONSE', 'Missing CAPTCHA response');
  let verdict: unknown;
  try {
    const response = await fetch(turnstile.verifyUrl ?? SITEVERIFY, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        secret: turnstile.secretKey,
        response: token,
        ...(remoteIp ? { remoteip: remoteIp } : {}),
      }),
      signal: AbortSignal.timeout(VERIFY_TIMEOUT_MS),
    });
    verdict = await response.json();
  } catch {
    return answer(503, 'CAPTCHA_UNAVAILABLE', 'Something went wrong. Try again in a moment.');
  }
  // Cloudflare's test keys always answer example.com, so the host is not checked with them;
  // prod refuses those keys at start-up (env.ts).
  const said = (key: string): unknown =>
    typeof verdict === 'object' && verdict !== null ? Reflect.get(verdict, key) : undefined;
  const hostOk = isTurnstileTestKey(turnstile.secretKey) || said('hostname') === hostname;
  if (said('success') !== true || !hostOk)
    return answer(403, 'VERIFICATION_FAILED', 'Captcha verification failed');
  return null;
}

/** A refusal to send instead of passing the request on, or null to pass it on. */
export async function frontDoor(
  o: FrontDoorOptions,
  hostname: string,
  request: Request,
): Promise<Response | null> {
  if (request.method !== 'POST') return null;
  const path = new URL(request.url).pathname;
  if (o.turnstile && HUMAN_PATHS.has(path))
    return checkHuman(
      o.turnstile,
      hostname,
      request.headers.get('x-captcha-response'),
      request.headers.get(o.clientIpHeader),
    );
  const cookies = request.headers.get('cookie') ?? undefined;
  if (path === CHANGE_PATH) {
    const session = signedCookie(cookies, 'session_token', o.secret);
    if (!session) return answer(401, 'UNAUTHORIZED', 'Unauthorized');
    const { allowed, retryAfter } = await consume(`change:${session}`, CHANGE_RULE);
    if (!allowed) return tooMany(retryAfter ?? CHANGE_RULE.window);
  }
  if (path.startsWith(CODE_PREFIX)) {
    const holder =
      signedCookie(cookies, 'session_token', o.secret) ??
      signedCookie(cookies, 'two_factor', o.secret);
    // The library would refuse it too: no session, and no sign-in waiting for its code.
    if (!holder) return answer(401, 'INVALID_TWO_FACTOR_COOKIE', 'Invalid two factor cookie');
    const { allowed, retryAfter } = await consume(`code:${holder}|${path}`, CODE_RULE);
    if (!allowed) return tooMany(retryAfter ?? CODE_RULE.window);
  }
  return null;
}
