// What one journal takes (the API's limits, apps/api/src/modules/journal.ts): records, and photos,
// since every photo of a journal is decoded at once when it is made (audit A33).
export const MAX_RECORDS = 100;
export const MAX_PHOTOS = 120;

/** The records chosen at first, and by "Choose as many as fit": in order, while both fit. */
export function firstThatFit(choices: readonly { id: string; photos: number }[]): Set<string> {
  const chosen = new Set<string>();
  let photos = 0;
  for (const c of choices) {
    if (chosen.size >= MAX_RECORDS || photos + c.photos > MAX_PHOTOS) break;
    chosen.add(c.id);
    photos += c.photos;
  }
  return chosen;
}
