// Mounts the auth library at /api/auth/* for the college of the request's host.
import { handleAuthRequest, type Auth } from '@praxis/auth';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Router } from '../routes.ts';

/** The header in which we hand the auth library the client IP we trust. Never taken from the client. */
export const CLIENT_IP_HEADER = 'x-praxis-client-ip';

export interface AuthRouteDeps {
  authFor: (req: FastifyRequest) => Auth;
  originOf: (req: FastifyRequest) => string;
  clientIp: (req: FastifyRequest) => string;
}

export function registerAuth(router: Router, deps: AuthRouteDeps): void {
  router.open({
    method: ['GET', 'POST'],
    url: '/api/auth/*',
    handler: async ({ req, reply, getUser }) => {
      // Our own session rules run first, so a session past its per-role limit is gone before the
      // library sees it.
      await getUser();
      const response = await handleAuthRequest(deps.authFor(req), {
        method: req.method,
        url: `${deps.originOf(req)}${req.url}`,
        headers: { ...req.headers, [CLIENT_IP_HEADER]: deps.clientIp(req) },
        body: req.body,
      });
      return sendResponse(reply, response);
    },
  });
}

async function sendResponse(reply: FastifyReply, response: Response): Promise<FastifyReply> {
  reply.code(response.status);
  response.headers.forEach((value, name) => {
    if (name !== 'set-cookie' && name !== 'content-length') reply.header(name, value);
  });
  for (const cookie of response.headers.getSetCookie()) reply.header('set-cookie', cookie);
  return reply.send(await response.text());
}
