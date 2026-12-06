// Mounts the auth library at /api/auth/* for the college of the request's host.
import { createHmac } from 'node:crypto';
import { handleAuthRequest, type Auth } from '@praxis/auth';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { gateFor, type GateError, type Router } from '../routes.ts';

/** The header in which we hand the auth library the client IP we trust. Never taken from the client. */
export const CLIENT_IP_HEADER = 'x-praxis-client-ip';

// Only the endpoints the app uses. The library's others (update-user, list-sessions, revoking,
// account linking) answer 404: they would sit outside the route registry and the audit log.
const ALLOWED = new Set([
  'POST /api/auth/sign-in/email',
  'POST /api/auth/sign-out',
  'POST /api/auth/change-password',
  // Reset by email (J1.10). Not the library's GET /reset-password/:token: our link carries the
  // token in the fragment (/reset#token), and the page posts it.
  'POST /api/auth/request-password-reset',
  'POST /api/auth/reset-password',
  'POST /api/auth/two-factor/enable',
  'POST /api/auth/two-factor/verify-totp',
  'POST /api/auth/two-factor/verify-backup-code',
  'GET /api/auth/passkey/generate-register-options',
  'POST /api/auth/passkey/verify-registration',
  'GET /api/auth/passkey/generate-authenticate-options',
  'POST /api/auth/passkey/verify-authentication',
  // The security screen lists a person's passkeys; removing one needs the 10-minute check.
  'GET /api/auth/passkey/list-user-passkeys',
  'POST /api/auth/passkey/delete-passkey',
]);

// While a forced step is pending, only what completes it, and signing out.
const DURING_GATE: Record<GateError, ReadonlySet<string>> = {
  password_change_required: new Set(['POST /api/auth/change-password', 'POST /api/auth/sign-out']),
  mfa_enrolment_required: new Set([
    'POST /api/auth/two-factor/enable',
    'POST /api/auth/two-factor/verify-totp',
    'GET /api/auth/passkey/generate-register-options',
    'POST /api/auth/passkey/verify-registration',
    'POST /api/auth/sign-out',
  ]),
  mfa_step_up_required: new Set([
    'POST /api/auth/two-factor/verify-totp',
    'POST /api/auth/two-factor/verify-backup-code',
    'GET /api/auth/passkey/generate-authenticate-options',
    'POST /api/auth/passkey/verify-authentication',
    'POST /api/auth/sign-out',
  ]),
};

export interface AuthRouteDeps {
  authFor: (req: FastifyRequest) => Auth;
  originOf: (req: FastifyRequest) => string;
  clientIp: (req: FastifyRequest) => string;
  /** Keys the email in sign-in log lines: the same person counts together, the address never shows. */
  logKey: string;
}

/** The steps of signing in that the operator counts (ASVS V16.3.1): each is one log line. */
const SIGN_IN_STEPS = new Set([
  'POST /api/auth/sign-in/email',
  'POST /api/auth/two-factor/verify-totp',
  'POST /api/auth/two-factor/verify-backup-code',
  'POST /api/auth/passkey/verify-authentication',
  'POST /api/auth/change-password',
  'POST /api/auth/request-password-reset',
  'POST /api/auth/reset-password',
]);

const textAt = (value: unknown, key: string): string | undefined => {
  const found: unknown =
    typeof value === 'object' && value !== null ? Reflect.get(value, key) : undefined;
  return typeof found === 'string' && found ? found : undefined;
};

/** One line per sign-in step: where, its answer, the library's reason, and who, if known. */
function logStep(req: FastifyRequest, endpoint: string, status: number, text: string, key: string) {
  let answer: unknown;
  try {
    answer = JSON.parse(text);
  } catch {
    answer = undefined;
  }
  const email = textAt(req.body, 'email');
  const userId = textAt(
    typeof answer === 'object' && answer !== null ? Reflect.get(answer, 'user') : undefined,
    'id',
  );
  const reason = status >= 400 ? textAt(answer, 'code') : undefined;
  const line = {
    event: 'sign_in',
    endpoint,
    status,
    ...(reason ? { reason } : {}),
    ...(userId ? { userId } : {}),
    ...(email
      ? {
          emailKey: createHmac('sha256', key)
            .update(`log:email:${email.trim().toLowerCase()}`)
            .digest('hex')
            .slice(0, 16),
        }
      : {}),
  };
  if (status >= 400) req.log.warn(line, 'sign-in step refused');
  else req.log.info(line, 'sign-in step passed');
}

export function registerAuth(router: Router, deps: AuthRouteDeps): void {
  router.open({
    method: ['GET', 'POST'],
    url: '/api/auth/*',
    handler: async ({ req, reply, getUser }) => {
      const url = `${deps.originOf(req)}${req.url}`;
      // The path as the library will route it: the URL parser resolves "..", so check that one.
      const endpoint = `${req.method} ${new URL(url).pathname}`;
      if (!ALLOWED.has(endpoint)) return reply.code(404).send({ error: 'not_found' });
      // Our own session rules run first, so a session past its per-role limit is gone before the
      // library sees it.
      const user = await getUser();
      const gate = user ? gateFor(user) : null;
      if (gate && !DURING_GATE[gate.error].has(endpoint)) return reply.code(403).send(gate);
      const response = await handleAuthRequest(deps.authFor(req), {
        method: req.method,
        url,
        headers: { ...req.headers, [CLIENT_IP_HEADER]: deps.clientIp(req) },
        body: req.body,
      });
      const text = await response.text();
      if (SIGN_IN_STEPS.has(endpoint)) logStep(req, endpoint, response.status, text, deps.logKey);
      return sendResponse(reply, response, text);
    },
  });
}

async function sendResponse(
  reply: FastifyReply,
  response: Response,
  text: string,
): Promise<FastifyReply> {
  reply.code(response.status);
  response.headers.forEach((value, name) => {
    if (name !== 'set-cookie' && name !== 'content-length') reply.header(name, value);
  });
  for (const cookie of response.headers.getSetCookie()) reply.header('set-cookie', cookie);
  return reply.send(text);
}
