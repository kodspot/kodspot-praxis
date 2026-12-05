// Sharing a dish (J9): each platform's image size and caption rules, as data (CLAUDE.md: platform
// rules are data). A change on a platform is a one-line edit here. Where a platform publishes a hard
// limit it is used; where it has none, the number is the usual advice. Checked on SHARE_RULES_CHECKED.

export const SHARE_RULES_CHECKED = '2026-12-05';

export const SHARE_SIZES = {
  feed: { width: 1080, height: 1350 },
  story: { width: 1080, height: 1920 },
} as const;
export type ShareSize = keyof typeof SHARE_SIZES;

/** The three card designs, matching the app's and the journal's directions. */
export const SHARE_TEMPLATES = ['mise', 'pass', 'glasshouse'] as const;
export type ShareTemplate = (typeof SHARE_TEMPLATES)[number];

interface PlatformRules {
  name: string;
  size: ShareSize;
  /** Characters in the caption, hashtags included. */
  maxChars: number;
  maxHashtags: number;
  /** Shown in the composer: where the caption goes on that platform. */
  tip: string;
}

export const SHARE_PLATFORM_KEYS = [
  'instagram_feed',
  'instagram_story',
  'whatsapp_status',
  'threads',
  'x',
  'linkedin',
  'facebook',
] as const;
export type SharePlatform = (typeof SHARE_PLATFORM_KEYS)[number];

export const SHARE_PLATFORMS: Record<SharePlatform, PlatformRules> = {
  // Caption 2,200; 5 hashtags since December 2025. A shared photo arrives without its text.
  instagram_feed: {
    name: 'Instagram post',
    size: 'feed',
    maxChars: 2200,
    maxHashtags: 5,
    tip: 'Instagram does not take the text with the photo: paste the caption when it asks.',
  },
  // A story has no caption field; kept short for a text sticker.
  instagram_story: {
    name: 'Instagram story',
    size: 'story',
    maxChars: 250,
    maxHashtags: 3,
    tip: 'Add the caption as text on the story: it is on your clipboard.',
  },
  // 700 is reported for status captions but not published by WhatsApp: unconfirmed.
  whatsapp_status: {
    name: 'WhatsApp status',
    size: 'story',
    maxChars: 700,
    maxHashtags: 3,
    tip: 'Paste the caption under the photo before posting your status.',
  },
  // 500 characters and one topic tag (Meta's Threads documentation).
  threads: {
    name: 'Threads',
    size: 'feed',
    maxChars: 500,
    maxHashtags: 1,
    tip: 'Threads shows one topic tag; the caption is on your clipboard.',
  },
  // 280 for accounts without Premium; no hashtag cap, two is the usual advice.
  x: {
    name: 'X',
    size: 'feed',
    maxChars: 280,
    maxHashtags: 2,
    tip: 'Paste the caption into the post.',
  },
  linkedin: {
    name: 'LinkedIn',
    size: 'feed',
    maxChars: 3000,
    maxHashtags: 5,
    tip: 'Paste the caption into the post.',
  },
  // 63,206 is widely reported, not published by Meta.
  facebook: {
    name: 'Facebook',
    size: 'feed',
    maxChars: 63_206,
    maxHashtags: 5,
    tip: 'Paste the caption into the post.',
  },
};

// Marks (\p{M}) too: Indian scripts write vowels as combining marks.
const TAG_IN_TEXT = /#[\p{L}\p{M}\p{N}_]+/gu;
/**
 * Characters as the strictest platform counts them (X): one up to U+10FF (Latin, Greek, Cyrillic,
 * the Indian scripts), two above it (an emoji, "…", ✨, CJK). Never less than UTF-16 units or code
 * points, so it is safe for the platforms that count those.
 */
export function captionLength(text: string): number {
  let length = 0;
  for (const character of text) length += (character.codePointAt(0) ?? 0) <= 0x10ff ? 1 : 2;
  return length;
}

/** The longest start of the text that fits, cut only between whole characters (an emoji, a
 * Devanagari conjunct). */
function fitting(text: string, max: number): string {
  let kept = '';
  let used = 0;
  // Made here, not on import: a module that does work when loaded stays in every bundle.
  for (const { segment } of new Intl.Segmenter('en', { granularity: 'grapheme' }).segment(text)) {
    const size = captionLength(segment);
    if (used + size > max) break;
    kept += segment;
    used += size;
  }
  return kept;
}

/** "masala dosa (South Indian)" → "#MasalaDosaSouthIndian"; null when nothing is left. */
export function hashtag(words: string): string | null {
  const tag = words
    .split(/[^\p{L}\p{M}\p{N}]+/u)
    .filter(Boolean)
    .map((w) => w.charAt(0).toLocaleUpperCase('en-IN') + w.slice(1))
    .join('');
  // Threads' topic tags stop at 50; the others allow more.
  return tag ? `#${fitting(tag, 50)}` : null;
}

/** The suggested hashtags for a dish, most specific first. The college only when it may be named. */
export function shareHashtags(dish: string, college: string | null): string[] {
  const tags = [
    hashtag(dish),
    college ? hashtag(college) : null,
    '#FoodProduction',
    '#HotelManagement',
    '#ChefInTraining',
  ].filter((t): t is string => t !== null);
  const seen = new Set<string>();
  return tags.filter((t) => {
    const key = t.toLocaleLowerCase('en-IN');
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export interface Caption {
  caption: string;
  length: number;
  /** Hashtags in the whole caption, the student's own included. */
  hashtags: number;
  /** The student's own text had to be cut to fit. */
  trimmed: boolean;
  /** The student's own text already has more hashtags than the platform takes. */
  tooManyHashtags: boolean;
}

/**
 * The student's text and as many suggested hashtags as the platform takes after any they typed,
 * cut to the platform's length with an ellipsis if it must be.
 */
export function buildCaption(platform: SharePlatform, text: string, suggested: string[]): Caption {
  const rules = SHARE_PLATFORMS[platform];
  const body = text.trim();
  const own = body.match(TAG_IN_TEXT) ?? [];
  const ownKeys = new Set(own.map((t) => t.toLocaleLowerCase('en-IN')));
  const room = Math.max(0, rules.maxHashtags - own.length);
  const tags = suggested.filter((t) => !ownKeys.has(t.toLocaleLowerCase('en-IN'))).slice(0, room);
  const tail = tags.length > 0 ? `${body ? '\n\n' : ''}${tags.join(' ')}` : '';
  const space = rules.maxChars - captionLength(tail);
  let kept = body;
  let trimmed = false;
  if (captionLength(body) > space) {
    // Room for the ellipsis, which counts 2 on X.
    kept = `${fitting(body, Math.max(0, space - captionLength('…'))).trimEnd()}…`;
    trimmed = true;
  }
  const caption = `${kept}${tail}`;
  return {
    caption,
    length: captionLength(caption),
    hashtags: own.length + tags.length,
    trimmed,
    tooManyHashtags: own.length > rules.maxHashtags,
  };
}
