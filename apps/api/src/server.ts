// Starts the API. Configuration comes only from the environment and is validated first.
import { createAuthFactory } from '@praxis/auth';
import {
  createDb,
  createQueue,
  ensureQueues,
  requireRlsRole,
  resetTokenKey,
  RlsRoleError,
  log,
} from '@praxis/db';
import { parseEnv } from '@praxis/shared';
import { storageFor } from '@praxis/storage';
import { buildApp } from './app.ts';
import { authNotices } from './auth-notices.ts';
import { anthropicProvider } from './writing.ts';

const env = parseEnv(process.env);
const storage = storageFor(env);
// 15 seconds for any one query: answers wait on these, and the nightly work runs in the worker.
const db = createDb(env.DATABASE_URL_APP, { statementTimeoutMs: 15_000 });
const queue = createQueue(db, 'sender');
queue.on('error', (error) => log.error(`Queue error: ${error.message}`));
const notices = authNotices(db, queue, resetTokenKey(env));
const authFor = createAuthFactory({
  db,
  secret: env.AUTH_SECRET,
  breachCheck: true,
  // Off on the PC: Cloudflare's test keys still call Cloudflare on every sign-in. On in dev and prod.
  turnstile: env.APP_ENV === 'local' ? undefined : { secretKey: env.TURNSTILE_SECRET_KEY },
  clientIpHeader: 'x-praxis-client-ip',
  notify: (notice) => void notices(notice),
});
/**
 * Every request runs inside one college by row-level security: a role that skips it would show
 * every college to everyone, so the API does not run on one (audit A79).
 */
let roleChecked = false;
async function checkRole(): Promise<void> {
  try {
    await requireRlsRole(db);
    roleChecked = true;
  } catch (error) {
    if (!(error instanceof RlsRoleError)) throw error;
    log.error(error.message);
    process.exit(1);
  }
}
// Before serving, when the database answers; if it does not yet, the start below checks first,
// and until then no college is served.
await checkRole().catch(() => undefined);
// Started in the background, retrying: if the database is down when the API starts, the API still
// answers health checks (and /readyz says the database is down) instead of crashing in a loop.
// Until it is up, a request that queues an email fails, as any database write would.
void (async () => {
  for (let attempt = 1; ; attempt++) {
    try {
      await checkRole();
      await queue.start();
      await ensureQueues(queue);
      return;
    } catch (error) {
      log.error(
        `Job queue not started (try ${attempt}): ${error instanceof Error ? error.message : 'error'}`,
      );
      await new Promise((done) => setTimeout(done, Math.min(30_000, attempt * 2_000)));
    }
  }
})();
const { app } = await buildApp({
  env,
  db,
  roleChecked: () => roleChecked,
  authFor,
  queue,
  breachCheck: true,
  version: process.env.APP_VERSION ?? 'local',
  ...(process.env.WEB_DIST ? { webDist: process.env.WEB_DIST } : {}),
  ...(env.ANTHROPIC_API_KEY ? { writing: anthropicProvider(env.ANTHROPIC_API_KEY) } : {}),
  // A folder on the PC, S3 Mumbai on dev and prod (ADR-0017).
  ...(storage ? { storage } : {}),
  // Share cards (J9): `pnpm stack:up` puts Typst in .local/typst on the PC; the image has it on the PATH.
  typst:
    process.env.TYPST_BIN ??
    (env.APP_ENV === 'local'
      ? `.local/typst/${process.platform === 'win32' ? 'typst.exe' : 'typst'}`
      : 'typst'),
});

const port = Number(process.env.PORT ?? 3000);
await app.listen({ host: env.APP_ENV === 'local' ? '127.0.0.1' : '0.0.0.0', port });

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    void app
      .close()
      .then(() => queue.stop({ graceful: true }))
      .then(() => db.destroy());
  });
}
