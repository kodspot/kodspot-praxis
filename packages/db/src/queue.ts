// The job queue (ADR-0014): pg-boss on the same database, through the tenant-aware pool, so
// nothing opens a connection of its own. Its schema is installed by a migration; at run time it
// only reads and writes rows. Payloads carry ids only; the worker runs each job in
// runWithTenant(payload.tenantId).
import { fromKysely, PgBoss } from 'pg-boss';
import type { Db } from './index.ts';

export const QUEUES = {
  /** Sends one email_messages row. Payload: { tenantId, emailId, token? }. */
  email: 'email-send',
  /** Renders one pdf_exports row (J8). Payload: { tenantId, exportId }. */
  pdf: 'pdf-render',
  /** Pushes one announcement to its recipients' browsers (J10.2). Payload: { tenantId, announcementId }. */
  push: 'push-send',
  /** The nightly retention (J12.3, PRIVACY.md section 7) for every college. No payload. */
  retention: 'retention-nightly',
  /** The data bundle answering one access request (PRIVACY.md section 6). Payload: { tenantId, requestId }. */
  bundle: 'rights-bundle',
} as const;

export type Queue = PgBoss;

export interface TenantJob {
  tenantId: string;
}

export interface EmailJob extends TenantJob {
  emailId: string;
  /**
   * A password-reset email only: the token, sealed for this email (sealing.ts). The one exception
   * to ids-only payloads: the database keeps just the token's hash, so the link travels here.
   */
  token?: string;
}

export interface PdfJob extends TenantJob {
  exportId: string;
}

/** An announcement to its recipients, or chosen inbox entries (Phase 17d). */
export type PushJob = TenantJob & ({ announcementId: string } | { notificationIds: string[] });

export interface BundleJob extends TenantJob {
  requestId: string;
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

/**
 * Creates every queue with its retry policy; existing queues are left as they are. The API and the
 * worker both call it at start, so sending never waits for the worker to have run once.
 */
export async function ensureQueues(boss: PgBoss): Promise<void> {
  // A mail server that is down for a while: 6 tries over about an hour.
  await boss.createQueue(QUEUES.email, { retryLimit: 5, retryDelay: 60, retryBackoff: true });
  // A render either works or fails the same way again: one retry, for a worker that restarted.
  await boss.createQueue(QUEUES.pdf, { retryLimit: 1, retryDelay: 30, expireInSeconds: 300 });
  // A push service that is busy: 4 tries over about 15 minutes; only the unsent are tried again.
  await boss.createQueue(QUEUES.push, { retryLimit: 3, retryDelay: 60, retryBackoff: true });
  // A bundle either builds or fails the same way again: one retry, for a worker that restarted.
  await boss.createQueue(QUEUES.bundle, { retryLimit: 1, retryDelay: 60, expireInSeconds: 600 });
  // A night that fails is tried twice more; each college's own failure does not stop the others.
  await boss.createQueue(QUEUES.retention, {
    retryLimit: 2,
    retryDelay: 600,
    expireInSeconds: 3600,
  });
}

/** The adapter for sending a job inside an open transaction: the job exists only if it commits. */
export { fromKysely as inTransaction } from 'pg-boss';
