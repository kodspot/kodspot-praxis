// The job queue (ADR-0014): pg-boss on the same database, through the tenant-aware pool, so
// nothing opens a connection of its own. Its schema is installed by a migration; at run time it
// only reads and writes rows. Payloads carry ids only; the worker runs each job in
// runWithTenant(payload.tenantId).
import { fromKysely, PgBoss } from 'pg-boss';
import type { Db } from './index.ts';

export const QUEUES = {
  /** Sends one email_messages row. Payload: { tenantId, emailId }. */
  email: 'email-send',
} as const;

export interface TenantJob {
  tenantId: string;
}

export interface EmailJob extends TenantJob {
  emailId: string;
}

/**
 * The API only sends jobs; the worker also processes them and runs pg-boss's maintenance.
 * Call start() before use and stop() on shutdown.
 */
export function createQueue(db: Db, role: 'sender' | 'worker'): PgBoss {
  return new PgBoss({
    db: fromKysely(db),
    schema: 'pgboss',
    migrate: false,
    createSchema: false,
    supervise: role === 'worker',
    schedule: role === 'worker',
  });
}

/** The adapter for sending a job inside an open transaction: the job exists only if it commits. */
export { fromKysely as inTransaction } from 'pg-boss';
