// A student's URN in one form (audit A10, 25 Dec 2026): "kle21 bhm001", "KLE21BHM001" and a
// copy with a zero-width space or full-width letters pasted from a spreadsheet are one URN, as an
// email in any case is one address. Kept in step with the same rule in SQL (apps/api/src/people.ts, the migration of 25 Dec 2026).

/** Letters as their plain form, every kind of space and invisible mark out, in capitals. */
export function normalizeUrn(urn: string): string {
  return urn
    .normalize('NFKC')
    .replaceAll(/[\s\u200B-\u200D\u2060\uFEFF]/gu, '')
    .toUpperCase();
}
