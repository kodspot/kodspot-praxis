// The background worker (ADR-0014): runs queued jobs, each inside its college's tenant context.
import {
  createDb,
  requireRlsRole,
  createQueue,
  ensureQueues,
  QUEUES,
  resetTokenKey,
  runWithTenant,
  vapidKeys,
  type EmailJob,
  type PdfJob,
  type PushJob,
  type BundleJob,
  log,
} from '@praxis/db';
import { parseWorkerEnv } from '@praxis/shared';
import { createTransport } from 'nodemailer';
import { z } from 'zod';
import { storageFor } from '@praxis/storage';
import { markFailed, sendEmail, type Mailer } from './email.ts';
import { mailHeaders, transportOptions } from './mail-transport.ts';
import { markExportFailed, renderExport } from './journal.ts';
import { pushNotifications, sendWithFetch } from './push.ts';
import { collegeIds, runRetention } from './erasure.ts';
import { buildBundle, markBundleFailed } from './bundle.ts';
import { auditChainNightly } from './audit.ts';

// Job payloads are input like any other: checked before use (SECURITY.md section 6).
const EmailJobData = z.object({
  tenantId: z.uuid(),
  emailId: z.uuid(),
  token: z.base64url().max(200).optional(),
});
const PdfJobData = z.object({ tenantId: z.uuid(), exportId: z.uuid() });
const PushJobData = z.union([
  z.object({ tenantId: z.uuid(), announcementId: z.uuid() }),
  z.object({ tenantId: z.uuid(), notificationIds: z.array(z.uuid()).min(1).max(500) }),
]);
const BundleJobData = z.object({ tenantId: z.uuid(), requestId: z.uuid() });

const env = parseWorkerEnv(process.env);
const db = createDb(env.DATABASE_URL_APP, { max: 4 });
// Every job runs inside one college by row-level security: never on a role that skips it (audit A79).
await requireRlsRole(db);
const transport = createTransport(transportOptions(env));
const mailer: Mailer = {
  db,
  transport,
  from: env.mail.from,
  headers: mailHeaders(env),
  origin: (host) =>
    env.APP_ENV === 'local' ? `http://${host}:${env.APP_PUBLIC_PORT ?? 5173}` : `https://${host}`,
  resetKey: resetTokenKey(env),
  refuseReserved: env.APP_ENV === 'prod',
};

const queue = createQueue(db, 'worker');
queue.on('error', (error) => log.error(`Queue error: ${error.message}`));
await queue.start();
await ensureQueues(queue);
await queue.work<EmailJob, unknown, { includeMetadata: true }>(
  QUEUES.email,
  { includeMetadata: true },
  async ([job]) => {
    if (!job) return;
    const parsed = EmailJobData.safeParse(job.data);
    if (!parsed.success) {
      // Never valid, so never retried.
      log.error(`Email job ${job.id} has a bad payload; dropped.`);
      return;
    }
    const { tenantId, emailId, token } = parsed.data;
    await runWithTenant(tenantId, async () => {
      try {
        await sendEmail(mailer, emailId, token);
      } catch (error) {
        log.error(`Email ${emailId} not sent (try ${job.retryCount + 1}).`);
        if (job.retryCount >= job.retryLimit) await markFailed(db, emailId);
        throw error;
      }
    });
  },
);
// A folder on the PC, S3 Mumbai on dev and prod (ADR-0017).
const storage = storageFor(env);
// `pnpm stack:up` puts Typst in .local/typst on the PC; the image has it on the PATH.
const typst =
  process.env.TYPST_BIN ??
  (env.APP_ENV === 'local'
    ? `.local/typst/${process.platform === 'win32' ? 'typst.exe' : 'typst'}`
    : 'typst');
await queue.work<PdfJob, unknown, { includeMetadata: true }>(
  QUEUES.pdf,
  { includeMetadata: true },
  async ([job]) => {
    if (!job) return;
    const parsed = PdfJobData.safeParse(job.data);
    if (!parsed.success) {
      log.error(`PDF job ${job.id} has a bad payload; dropped.`);
      return;
    }
    const { tenantId, exportId } = parsed.data;
    await runWithTenant(tenantId, async () => {
      try {
        if (!storage) throw new Error('No file storage on this server yet');
        await renderExport({ db, storage, typst, tenantId }, exportId);
      } catch (error) {
        log.error(`Journal ${exportId} not made (try ${job.retryCount + 1}).`);
        if (job.retryCount >= job.retryLimit) await markExportFailed(db, exportId);
        throw error;
      }
    });
  },
);
await queue.work<BundleJob, unknown, { includeMetadata: true }>(
  QUEUES.bundle,
  { includeMetadata: true },
  async ([job]) => {
    if (!job) return;
    const parsed = BundleJobData.safeParse(job.data);
    if (!parsed.success) {
      log.error(`Bundle job ${job.id} has a bad payload; dropped.`);
      return;
    }
    const { tenantId, requestId } = parsed.data;
    await runWithTenant(tenantId, async () => {
      try {
        await buildBundle({ db, storage }, tenantId, requestId);
      } catch (error) {
        log.error(`Bundle for request ${requestId} not made (try ${job.retryCount + 1}).`);
        if (job.retryCount >= job.retryLimit) await markBundleFailed(db, requestId);
        throw error;
      }
    });
  },
);
const vapid = vapidKeys(env);
await queue.work<PushJob, unknown, { includeMetadata: true }>(
  QUEUES.push,
  { includeMetadata: true },
  async ([job]) => {
    if (!job) return;
    const parsed = PushJobData.safeParse(job.data);
    if (!parsed.success) {
      log.error(`Push job ${job.id} has a bad payload; dropped.`);
      return;
    }
    // No keys outside the PC: push is off and the inbox carries the announcement (ADR-0019).
    if (!vapid) return;
    const { tenantId, ...target } = parsed.data;
    await runWithTenant(tenantId, async () => {
      try {
        await pushNotifications({ db, vapid, send: sendWithFetch }, target);
      } catch (error) {
        log.error(`Push job ${job.id} not delivered to everyone (try ${job.retryCount + 1}).`);
        throw error;
      }
    });
  },
);
// The nightly retention: 03:00 in India (21:30 UTC), college by college.
await queue.schedule(QUEUES.retention, '30 21 * * *', {}, { tz: 'UTC' });
await queue.work(QUEUES.retention, async () => {
  const failed: string[] = [];
  for (const tenantId of await collegeIds(db)) {
    try {
      // The chain first: retention writes audit entries, and a broken chain must be seen as is. On
      // its own: a failure here never skips the college's retention.
      await runWithTenant(tenantId, () => auditChainNightly(db)).catch((error: unknown) => {
        log.error(
          `Audit chain check for ${tenantId} failed: ${error instanceof Error ? error.name : 'error'}`,
        );
      });
      const report = await runWithTenant(tenantId, () =>
        runRetention({ db, storage, queue }, new Date()),
      );
      log.info(`Retention for ${tenantId}: ${JSON.stringify(report)}`);
    } catch (error) {
      failed.push(tenantId);
      // Each failed step by name and database code, never its message (it can quote values).
      const steps = error instanceof AggregateError ? error.errors : [error];
      const what = steps.map((e: unknown) =>
        [e instanceof Error ? e.name : 'error', Reflect.get(Object(e), 'code')]
          .filter(Boolean)
          .join(' '),
      );
      log.error(`Retention for ${tenantId} failed: ${what.join(', ')}`);
    }
  }
  if (failed.length > 0) throw new Error(`Retention failed for ${failed.length} colleges`);
});
log.info('Worker running.');

// A deploy stops the worker: jobs running get 80 s to finish, inside the 90 s compose gives the
// container before it kills it (infra/compose.yaml stop_grace_period; audit A86).
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    void queue
      .stop({ graceful: true, timeout: 80_000 })
      .then(() => transport.close())
      .then(() => db.destroy());
  });
}
