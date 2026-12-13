// Reading a pasted menu (Phase 15d; Kishan, 13 Dec 2026): the way a professor writes it in a
// message, "Course: dish, dish", one course a line. Rule-based and on the phone: nothing is sent
// anywhere to be read. The planner shows what it read before anything is added.
import { normalizeName } from '@praxis/shared';

export interface PasteCourse {
  id: string;
  key: string | null;
  isOffered: boolean;
}
export interface PasteDish {
  id: string;
  name: string;
  courseId: string | null;
  recipe: 'complete' | 'no_lines' | 'no_method';
}

export type PasteStatus = 'ready' | 'no_recipe' | 'new' | 'not_offered' | 'no_course';

export interface PastedItem {
  /** As the catalogue names it, or as typed for a new dish. */
  name: string;
  dishId: string | null;
  courseId: string | null;
  status: PasteStatus;
  /** What was typed, when a common misspelling was put right. */
  fixedFrom: string | null;
}

export interface PastedMenu {
  /** YYYY-MM-DD, when the text gave a date such as 30/11/2026. */
  date: string | null;
  pax: number | null;
  items: PastedItem[];
}

// Words that name a course, by the default course keys; the first that fits wins.
const COURSE_WORDS: [string, string][] = [
  ['non-veg', 'main_nonveg'],
  ['non veg', 'main_nonveg'],
  ['nonveg', 'main_nonveg'],
  ['main course', 'main_veg'],
  ['indian bread', 'indian_breads'],
  ['bread', 'indian_breads'],
  ['roti', 'indian_breads'],
  ['biryani', 'rice'],
  ['rice', 'rice'],
  ['soup', 'soup'],
  ['starter', 'starter'],
  ['appeti', 'appetiser'],
  ['salad', 'salad'],
  ['pickle', 'pickle'],
  ['achar', 'pickle'],
  ['papad', 'papad'],
  ['raita', 'raitha'],
  ['raitha', 'raitha'],
  ['curd', 'curds'],
  ['sweet', 'dessert'],
  ['dessert', 'dessert'],
  ['dal', 'dal'],
  ['hot beverage', 'beverages_hot'],
  ['tea', 'beverages_hot'],
  ['coffee', 'beverages_hot'],
  ['mocktail', 'beverages_cold'],
  ['cold beverage', 'beverages_cold'],
  ['cocktail', 'beverages_alcoholic'],
  ['beer', 'beverages_alcoholic'],
  ['wine', 'beverages_alcoholic'],
];
// Common slips in typed menus.
const SPELLING: [RegExp, string][] = [
  [/\bbeatroot\b/i, 'beetroot'],
  [/\bchappati\b/i, 'chapati'],
  [/\bpulav\b/i, 'pulao'],
  [/\bdaal\b/i, 'dal'],
];

/** Whether `word` starts a word in `text` (so "tea" is in "masala tea", not in "steamed"). */
function startsAWord(text: string, word: string): boolean {
  for (let at = text.indexOf(word); at !== -1; at = text.indexOf(word, at + 1)) {
    const before = at === 0 ? ' ' : (text[at - 1] ?? ' ');
    if (!/[a-z0-9]/.test(before)) return true;
  }
  return false;
}

function courseKeyOf(text: string): string | null {
  const words = text.toLowerCase();
  return COURSE_WORDS.find(([w]) => startsAWord(words, w))?.[1] ?? null;
}

/** 30/11/2026 or 30-11-2026 as 2026-11-30; null when it is not a real day. */
function dayOf(text: string): string | null {
  const m = /(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})/.exec(text);
  if (!m) return null;
  const [, d = '', mo = '', y = ''] = m;
  const iso = `${y}-${mo.padStart(2, '0')}-${d.padStart(2, '0')}`;
  const at = new Date(`${iso}T00:00:00Z`);
  return Number.isNaN(at.getTime()) || at.toISOString().slice(0, 10) !== iso ? null : iso;
}

export function readMenu(
  text: string,
  courses: readonly PasteCourse[],
  dishes: readonly PasteDish[],
): PastedMenu {
  const courseByKey = new Map(courses.flatMap((c) => (c.key ? [[c.key, c] as const] : [])));
  const offered = new Map(courses.map((c) => [c.id, c.isOffered]));
  const dishByName = new Map(dishes.map((d) => [normalizeName(d.name), d]));
  let date: string | null = null;
  let pax: number | null = null;
  const items: PastedItem[] = [];
  const seen = new Set<string>();
  for (const raw of text.split(/\r?\n/)) {
    // A bullet or a number in front is not part of the line.
    const line = raw.replace(/^\s*(\d+[.)]|[-•*])\s*/, '').trim();
    if (!line) continue;
    if (/^date\b/i.test(line)) {
      date = dayOf(line);
      continue;
    }
    if (/^pax\b/i.test(line)) {
      const n = Number.parseInt(line.replace(/\D+/g, ''), 10);
      pax = n >= 1 && n <= 500 ? n : null;
      continue;
    }
    const colon = line.indexOf(':');
    const label = colon > 0 ? line.slice(0, colon) : null;
    const rest = colon > 0 ? line.slice(colon + 1) : line;
    const labelKey = label ? courseKeyOf(label) : null;
    for (const piece of rest.split(/[,+]/)) {
      let name = piece.trim();
      if (!name) continue;
      let fixedFrom: string | null = null;
      for (const [wrong, right] of SPELLING) {
        if (wrong.test(name)) {
          fixedFrom ??= name;
          name = name.replace(wrong, right);
        }
      }
      const known = dishByName.get(normalizeName(name));
      const key = normalizeName(known?.name ?? name);
      if (seen.has(key)) continue;
      seen.add(key);
      // The line's course word first, then the dish's own course, then a word in its name.
      const byKey = (k: string | null) => (k ? (courseByKey.get(k)?.id ?? null) : null);
      const courseId = labelKey ? byKey(labelKey) : (known?.courseId ?? byKey(courseKeyOf(name)));
      // The dish's own course counts too: a cocktail is not offered on the soup line.
      const status: PasteStatus =
        (courseId && offered.get(courseId) === false) ||
        (known?.courseId && offered.get(known.courseId) === false)
          ? 'not_offered'
          : !courseId
            ? 'no_course'
            : !known
              ? 'new'
              : known.recipe === 'complete'
                ? 'ready'
                : 'no_recipe';
      items.push({
        name: known?.name ?? name.charAt(0).toUpperCase() + name.slice(1),
        dishId: known?.id ?? null,
        courseId,
        status,
        fixedFrom,
      });
    }
  }
  return { date, pax, items };
}
