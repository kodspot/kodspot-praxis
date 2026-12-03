// Starts the API. Configuration comes only from the environment and is validated first.
import { createAuthFactory } from '@praxis/auth';
import { createDb } from '@praxis/db';
import { parseEnv } from '@praxis/shared';
import { buildApp } from './app.ts';

const env = parseEnv(process.env);
const db = createDb(env.DATABASE_URL_APP);
const authFor = createAuthFactory({
  db,
  secret: env.AUTH_SECRET,
  breachCheck: true,
  turnstile: { secretKey: env.TURNSTILE_SECRET_KEY },
  clientIpHeader: 'x-praxis-client-ip',
  // shortcut: mail is not wired yet (Phase 1 adds the email job); reset links are refused until then.
  sendResetPassword: () => {
    throw new Error('Email is not set up yet');
  },
});
const { app } = await buildApp({ env, db, authFor, version: process.env.APP_VERSION ?? 'local' });

const port = Number(process.env.PORT ?? 3000);
await app.listen({ host: env.APP_ENV === 'local' ? '127.0.0.1' : '0.0.0.0', port });

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    void app.close().then(() => db.destroy());
  });
}
