// The job queue runs as the app role, through the tenant-aware pool, with no schema rights.
import { randomUUID } from 'node:crypto';
import { afterAll, expect, it } from 'vitest';
import { createQueue, inTransaction, QUEUES, type EmailJob } from '../src/index.ts';
import { appDb, closeDbs } from './helpers.ts';

afterAll(closeDbs);

it('sends a job and a worker receives it, as the app role', async () => {
  const queue = createQueue(appDb, 'worker');
  await queue.start();
  try {
    await queue.createQueue(QUEUES.email);
    const job: EmailJob = { tenantId: randomUUID(), emailId: randomUUID() };
    const received = new Promise<EmailJob>((resolve) => {
      void queue.work<EmailJob>(QUEUES.email, { pollingIntervalSeconds: 0.5 }, async ([first]) => {
        // The queue is shared with other test files: wait for this test's own job.
        if (first?.data.emailId === job.emailId) resolve(first.data);
      });
    });
    await queue.send(QUEUES.email, job);
    expect(await received).toEqual(job);
  } finally {
    await queue.stop({ graceful: false });
  }
});

it('drops a job sent inside a transaction that rolls back', async () => {
  const queue = createQueue(appDb, 'sender');
  await queue.start();
  try {
    await queue.createQueue(QUEUES.email);
    const marker = randomUUID();
    await appDb
      .transaction()
      .execute(async (trx) => {
        await queue.send(
          QUEUES.email,
          { tenantId: marker, emailId: marker },
          { db: inTransaction(trx) },
        );
        throw new Error('roll back');
      })
      .catch(() => undefined);
    const jobs = await queue.findJobs<EmailJob>(QUEUES.email, { data: { tenantId: marker } });
    expect(jobs).toEqual([]);
  } finally {
    await queue.stop({ graceful: false });
  }
});
