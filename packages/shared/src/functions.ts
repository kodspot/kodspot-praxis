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
}

const same = (a: string | null, b: string | null) =>
  (a ?? '').trim().toLowerCase() === (b ?? '').trim().toLowerCase();

/**
 * The terms that differ from what was permitted (Kishan, 24 Dec 2026): the date, the times, the
 * venue, the price, the kind of function, and more guests than were permitted. Fewer guests, the
 * menu, the team and the arrangements never need the principal again.
 */
export function changedTerms(permitted: PermittedTerms, now: PermittedTerms): string[] {
  const changed: string[] = [];
  if (permitted.heldOn !== now.heldOn) changed.push('date');
  if (permitted.startTime !== now.startTime || permitted.endTime !== now.endTime)
    changed.push('time');
  if (permitted.labId !== now.labId || !same(permitted.venue, now.venue)) changed.push('venue');
  if (permitted.pricePaise !== now.pricePaise) changed.push('price');
  if (!same(permitted.nature, now.nature)) changed.push('kind of function');
  if ((now.paxMax ?? 0) > (permitted.paxMax ?? 0)) changed.push('guests');
  return changed;
}

/** "KLEGSHMCT/2026/007", or "2026/007" while the college has set no prefix. */
export function functionNumber(prefix: string, year: number, seq: number): string {
  const tail = `${year}/${String(seq).padStart(3, '0')}`;
  const head = prefix.trim().replace(/\/+$/, '');
  return head ? `${head}/${tail}` : tail;
}
