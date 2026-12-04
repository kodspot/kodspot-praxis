// The background worker (ADR-0014): runs queued jobs, each inside its college's tenant context.
import {
  createDb,
  createQueue,
  ensureQueues,
  QUEUES,
  runWithTenant,
  type EmailJob,
} from '@praxis/db';
import { parseWorkerEnv } from '@praxis/shared';
import { createTransport } from 'nodemailer';
import { markFailed, sendEmail, type Mailer } from './email.ts';

const env = parseWorkerEnv(process.env);
const db = createDb(env.DATABASE_URL_APP, { max: 4 });
const transport = createTransport({
  host: env.mail.host,
  port: env.mail.port,
  secure: env.mail.port === 465,
  // Mailpit on the PC speaks plain SMTP; SES must use TLS.
  requireTLS: env.APP_ENV !== 'local',
  ...(env.mail.auth ? { auth: env.mail.auth } : {}),
});
const mailer: Mailer = {
  db,
  transport,
  from: env.mail.from,
  origin: (host) =>
    env.APP_ENV === 'local' ? `http://${host}:${env.APP_PUBLIC_PORT ?? 5173}` : `https://${host}`,
};

// shortcut: plain console lines with ids only; moves to the API's JSON logger in Phase 0B.
const queue = createQueue(db, 'worker');
queue.on('error', (error) => console.error(`Queue error: ${error.message}`));
await queue.start();
await ensureQueues(queue);
await queue.work<EmailJob, unknown, { includeMetadata: true }>(
  QUEUES.email,
  { includeMetadata: true },
  async ([job]) => {
    if (!job) return;
    const { tenantId, emailId } = job.data;
    await runWithTenant(tenantId, async () => {
      try {
        await sendEmail(mailer, emailId);
      } catch (error) {
        console.error(`Email ${emailId} not sent (try ${job.retryCount + 1}).`);
        if (job.retryCount >= job.retryLimit) await markFailed(db, emailId);
        throw error;
      }
    });
  },
);
console.log('Worker running.');

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    void queue
      .stop({ graceful: true })
      .then(() => transport.close())
      .then(() => db.destroy());
  });
}
