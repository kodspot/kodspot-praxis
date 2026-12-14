// The looks a person can choose for their own device (Appearance), and the design preview at
// /dev/ui. Each key matches a theme in packages/ui/src/styles.css. Mise is the college's default;
// a choice is kept in this browser only and changes nothing for anyone else.

export const THEMES = [
  {
    key: 'mise',
    name: 'Mise',
    from: 'Praxis default',
    feel: 'A calm chef’s journal: warm paper, ink and paprika, serif headlines and soft motion.',
    fonts: 'Fraunces and Instrument Sans',
    defaultMode: 'light',
  },
  {
    key: 'liquid',
    name: 'Liquid',
    from: 'After Apple’s Liquid Glass',
    feel: 'Translucent layered glass with a bright edge, the system typeface, large soft corners and a gentle spring.',
    fonts: 'The phone’s own typeface',
    defaultMode: 'light',
  },
  {
    key: 'expressive',
    name: 'Expressive',
    from: 'After Google’s Material 3 Expressive',
    feel: 'Vivid tonal colour, big rounded shapes, bold type and a lively spring.',
    fonts: 'Bricolage Grotesque and Manrope',
    defaultMode: 'light',
  },
  {
    key: 'midnight',
    name: 'Midnight',
    from: 'After Linear and Raycast',
    feel: 'At its best in dark: near-black, crisp type, hairline borders, one indigo accent with a soft glow, quick motion.',
    fonts: 'Instrument Sans',
    defaultMode: 'dark',
  },
  {
    key: 'mono',
    name: 'Mono',
    from: 'After Vercel’s Geist',
    feel: 'Black and white, sharp small corners, hairlines instead of shadows. Nothing but the information.',
    fonts: 'Instrument Sans',
    defaultMode: 'light',
  },
  {
    key: 'aurora',
    name: 'Aurora',
    from: 'After Stripe',
    feel: 'A soft colour mesh behind clear frosted cards, deep navy type and a violet accent.',
    fonts: 'Manrope and Instrument Sans',
    defaultMode: 'light',
  },
  {
    key: 'saffron',
    name: 'Saffron',
    from: 'Our own, for an Indian kitchen',
    feel: 'Frosted glass over a saffron, marigold and curry-leaf glow, serif headlines and a warm spring.',
    fonts: 'Fraunces and Manrope',
    defaultMode: 'light',
  },
  {
    key: 'bento',
    name: 'Bento',
    from: 'Our own, playful',
    feel: 'Cream paper, black outlines, hard offset shadows, hot orange and a bouncy spring.',
    fonts: 'Bricolage Grotesque and Instrument Sans',
    defaultMode: 'light',
  },
  {
    key: 'nordic',
    name: 'Nordic',
    from: 'Our own, calm',
    feel: 'Sage and sand, airy rounded cards, quiet shadows and slow motion that never bounces.',
    fonts: 'Manrope',
    defaultMode: 'light',
  },
  {
    key: 'pass',
    name: 'Pass',
    from: 'Praxis, the kitchen pass',
    feel: 'Dark first, one electric accent, oversized type, pills and snappy motion.',
    fonts: 'Bricolage Grotesque and Instrument Sans',
    defaultMode: 'dark',
  },
  {
    key: 'glass',
    name: 'Glasshouse',
    from: 'Praxis, food colour',
    feel: 'Translucent sheets over tomato, turmeric and basil, and a floating tab bar.',
    fonts: 'Manrope',
    defaultMode: 'light',
  },
] as const;

export type ThemeKey = (typeof THEMES)[number]['key'];
/** Light, dark, or the phone's own setting. */
export type ModeChoice = 'light' | 'dark' | 'auto';

const THEME_KEY = 'praxis.direction';
/** Set when a theme card is chosen (Phase 15h): a theme kept by a light or dark choice alone is not. */
const OWN_KEY = 'praxis.ownLook';
/** The college's default look, kept so the next visit opens in it before the server answers. */
const COLLEGE_KEY = 'praxis.collegeDirection';
const MODE_KEY = 'praxis.mode';

export const isTheme = (value: unknown): value is ThemeKey => THEMES.some((t) => t.key === value);
const isMode = (value: unknown): value is ModeChoice =>
  value === 'light' || value === 'dark' || value === 'auto';

/** Storage that may throw (a browser that blocks site data) or be missing: the default look then. */
function stored(key: string): string | null {
  try {
    return globalThis.localStorage?.getItem(key) ?? null;
  } catch {
    return null;
  }
}
function store(key: string, value: string): void {
  try {
    globalThis.localStorage?.setItem(key, value);
  } catch {
    // The look still applies for this visit.
  }
}

export function savedLook(): { theme: ThemeKey; mode: ModeChoice } {
  const theme = stored(THEME_KEY);
  const mode = stored(MODE_KEY);
  const college = stored(COLLEGE_KEY);
  const own = hasOwnLook();
  // Nothing chosen: the college's look (else Mise), and the device's own light or dark setting,
  // as public/theme.js reads it.
  return {
    theme: own && isTheme(theme) ? theme : isTheme(college) ? college : 'mise',
    mode: isMode(mode) ? mode : 'auto',
  };
}

/**
 * Whether this device has a look of its own, rather than the college's. Before Phase 15h a light
 * or dark choice also kept "mise": that alone is not a choice of look.
 */
export const hasOwnLook = () => {
  const theme = stored(THEME_KEY);
  return isTheme(theme) && (theme !== 'mise' || stored(OWN_KEY) === '1');
};

/** The college's default look (Phase 15h): kept, and shown at once where no look was chosen. */
export function rememberCollegeLook(theme: string | undefined): void {
  if (!isTheme(theme)) return;
  store(COLLEGE_KEY, theme);
  if (!hasOwnLook()) applyLook(theme, savedLook().mode);
}

/** Sent on window when the look on the page changes, so Appearance's cards keep in step. */
export const LOOK_CHANGED = 'praxis:look';

const darkQuery = () => globalThis.matchMedia?.('(prefers-color-scheme: dark)');
let following: MediaQueryList | undefined;
const show = (mode: 'light' | 'dark') => {
  document.documentElement.dataset.mode = mode;
  globalThis.dispatchEvent(new Event(LOOK_CHANGED));
};
const showDevice = () => show(darkQuery()?.matches ? 'dark' : 'light');
/** The device changed: follow it, unless light or dark was chosen since, as in another tab. */
const follow = () => {
  if (savedLook().mode === 'auto') showDevice();
};

/** Puts a look on the page now; "auto" follows the phone's light or dark setting as it changes. */
export function applyLook(theme: ThemeKey, mode: ModeChoice): void {
  document.documentElement.dataset.direction = theme;
  following?.removeEventListener('change', follow);
  following = mode === 'auto' ? darkQuery() : undefined;
  following?.addEventListener('change', follow);
  if (mode === 'auto') showDevice();
  else show(mode);
}

/** Chooses a look for this device: applied at once and kept for the next visit. */
export function chooseLook(theme: ThemeKey, mode: ModeChoice): void {
  store(THEME_KEY, theme);
  store(OWN_KEY, '1');
  store(MODE_KEY, mode);
  applyLook(theme, mode);
}

/** Light, dark or the device's own setting, for this device: the look itself stays as it is. */
export function chooseMode(mode: ModeChoice): void {
  store(MODE_KEY, mode);
  applyLook(savedLook().theme, mode);
}
