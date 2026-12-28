// Functions (Phase 23): what the principal's permission covers, and the prospectus number.

/** What a permission was given for: a later change to any of these needs the principal again. */
export interface PermittedTerms {
  heldOn: string | null;
  startTime: string | null;
  endTime: string | null;
  labId: string | null;
  venue: string | null;
  pricePaise: number | null;
  nature: string;
  paxMax: number | null;
  /** The booking party. A permission given before audit A42 did not keep it: then not compared. */
  partyName?: string | null;
}

const same = (a: string | null, b: string | null) =>
  (a ?? '').trim().toLowerCase() === (b ?? '').trim().toLowerCase();

/**
 * The terms that differ from what was permitted (Kishan, 24 Dec 2026): the date, the times, the
 * venue, the price, the kind of function, more guests than were permitted (or no limit at all) and
 * the booking party (audit A42). Fewer guests, the menu, the team and the arrangements never need
 * the principal again.
 */
export function changedTerms(permitted: PermittedTerms, now: PermittedTerms): string[] {
  const changed: string[] = [];
  if (permitted.heldOn !== now.heldOn) changed.push('date');
  if (permitted.startTime !== now.startTime || permitted.endTime !== now.endTime)
    changed.push('time');
  if (permitted.labId !== now.labId || !same(permitted.venue, now.venue)) changed.push('venue');
  if (permitted.pricePaise !== now.pricePaise) changed.push('price');
  if (!same(permitted.nature, now.nature)) changed.push('kind of function');
  if (now.paxMax === null ? permitted.paxMax !== null : now.paxMax > (permitted.paxMax ?? 0))
    changed.push('guests');
  if (permitted.partyName !== undefined && !same(permitted.partyName, now.partyName ?? null))
    changed.push('booking party');
  return changed;
}

/** "KLEGSHMCT/2026/007", or "2026/007" while the college has set no prefix. */
export function functionNumber(prefix: string, year: number, seq: number): string {
  const tail = `${year}/${String(seq).padStart(3, '0')}`;
  const head = prefix.trim().replace(/\/+$/, '');
  return head ? `${head}/${tail}` : tail;
}

/**
 * What is written across a printed prospectus so it is never taken for a standing permission
 * (Phase 23c): nothing only on the latest issued version of a function whose permission stands,
 * issued under that same permission.
 * `stands`: permitted, completed, or permitted with a change waiting for the principal.
 */
export function prospectusStamp(
  status: string,
  stands: boolean,
  printing: { version: number; latest: number; samePermission: boolean } | null,
): string | null {
  if (status === 'cancelled') return 'CANCELLED';
  if (status === 'withdrawn') return 'PERMISSION WITHDRAWN';
  if (status === 'refused') return 'NOT PERMITTED';
  if (!stands) return 'DRAFT';
  if (!printing) return 'NOT ISSUED';
  if (printing.version < printing.latest) return `REPLACED BY VERSION ${printing.latest}`;
  // Issued before the permission that stands now: withdrawn and given again, or given for changed
  // terms. The paper cites a permission that is no longer the one in force (review, 24 Dec 2026).
  return printing.samePermission ? null : 'ISSUED UNDER AN EARLIER PERMISSION';
}
