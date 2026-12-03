// The browser side of auth. The web app imports this, never the library itself (ADR-0005).
// Same origin as the page: each college's host talks to its own /api/auth.
import { passkeyClient } from '@better-auth/passkey/client';
import { createAuthClient } from 'better-auth/client';
import { twoFactorClient } from 'better-auth/client/plugins';

export const authClient = createAuthClient({
  basePath: '/api/auth',
  plugins: [twoFactorClient(), passkeyClient()],
});

export type AuthClient = typeof authClient;
