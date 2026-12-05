// The nightly chain check (SECURITY.md section 7: "chain verification job"). A broken chain is
// logged as an error with ids only, for the operator's alerts: not told to the principal, who could
// be the one who changed it.
import { currentTenantId, verifyAuditChain, type ChainCheck, type Db } from '@praxis/db';

export async function auditChainNightly(db: Db): Promise<ChainCheck> {
  const result = await verifyAuditChain(db);
  // The head, every night, into the logs (kept 400 days outside the database): a later rewrite of
  // the chain, or a cut from its end, cannot match what was logged.
  if (result.head) {
    console.log(
      `AUDIT CHAIN HEAD college=${currentTenantId() ?? 'unknown'} seq=${result.head.seq} hash=${result.head.hash}`,
    );
  }
  if (result.brokenAt !== null) {
    console.error(
      `AUDIT CHAIN BROKEN college=${currentTenantId() ?? 'unknown'} at=${result.brokenAt} of=${result.checked}`,
    );
  }
  return result;
}
