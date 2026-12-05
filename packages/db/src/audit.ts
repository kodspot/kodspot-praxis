// The audit log's chain check (SECURITY.md section 7). Each entry's hash covers the previous hash
// and the entry itself (audit_row_text, the same function the insert trigger uses), so an entry
// changed or removed behind the app's back breaks the chain from that point. In the college in
// context: row-level security keeps it to that college's chain.
import { sql } from 'kysely';
import type { Db } from './index.ts';

export interface ChainCheck {
  /** How many entries were checked. */
  checked: number;
  /** The first entry whose hash, link or number does not follow, or null when the chain holds. */
  brokenAt: number | null;
}

export async function verifyAuditChain(db: Db): Promise<ChainCheck> {
  const { rows } = await sql<{ checked: string; broken: string | null }>`
    with ordered as (
      select a.seq, a.hash, a.prev_hash,
        lag(a.hash) over w as previous,
        row_number() over w as n,
        sha256(coalesce(lag(a.hash) over w, ''::bytea) || convert_to(audit_row_text(a), 'UTF8'))
          as expected
      from audit_log a
      window w as (order by a.seq)
    )
    select count(*) as checked,
      min(seq) filter (
        where hash <> expected or prev_hash is distinct from previous or seq <> n
      ) as broken
    from ordered`.execute(db);
  const row = rows[0];
  return {
    checked: Number(row?.checked ?? 0),
    brokenAt: row?.broken === null || row?.broken === undefined ? null : Number(row.broken),
  };
}
