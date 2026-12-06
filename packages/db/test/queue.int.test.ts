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
      // The queue is shared with other test files, whose emails no worker sends here: hundreds can
      // wait ahead of this test's job in a full run. Taken 100 at a time, and every one looked at.
      void queue.work<EmailJob>(
        QUEUES.email,
        { pollingIntervalSeconds: 0.5, batchSize: 100 },
        async (jobs) => {
          const mine = jobs.find((j) => j.data.emailId === job.emailId);
          if (mine) resolve(mine.data);
        },
      );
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
