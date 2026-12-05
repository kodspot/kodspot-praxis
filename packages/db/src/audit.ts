// The audit log's chain check (SECURITY.md section 7). Each entry's hash covers the previous hash
// and the entry itself (audit_row_text, the same function the insert trigger uses), so an entry
// changed or removed behind the app's back breaks the chain from that point. Its limit: the hash
// has no key, so someone with the database owner's rights could rewrite every hash after a change,
// or cut the newest entries, and the chain would hold; the head logged each night (worker) is what
// shows that later. In the college in context: row-level security keeps it to that college's
// chain.
import { sql } from 'kysely';
import type { Db } from './index.ts';

export interface ChainCheck {
  /** How many entries were checked. */
  checked: number;
  /** The first entry whose hash, link or number does not follow, or null when the chain holds. */
  brokenAt: number | null;
  /** The newest entry: its number and hash, as hex. Null for an empty log. */
  head: { seq: number; hash: string } | null;
}

export async function verifyAuditChain(db: Db): Promise<ChainCheck> {
  const { rows } = await sql<{
    checked: string;
    broken: string | null;
    head_seq: string | null;
    head_hash: string | null;
  }>`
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
      ) as broken,
      max(seq) as head_seq,
      (select encode(hash, 'hex') from ordered order by seq desc limit 1) as head_hash
    from ordered`.execute(db);
  const row = rows[0];
  return {
    checked: Number(row?.checked ?? 0),
    brokenAt: row?.broken === null || row?.broken === undefined ? null : Number(row.broken),
    head:
      row?.head_seq && row.head_hash ? { seq: Number(row.head_seq), hash: row.head_hash } : null,
  };
}
