// Words for Appearance: a look for this device. Loaded with that screen.
import type { ModeChoice } from './themes.ts';

export const ap = {
  title: 'Appearance',
  /** The principal's choice of the college's look (Phase 15h). */
  college: {
    title: 'The college’s look',
    lead: 'What everyone sees until they choose a look of their own on their device. Your own choice above is for this device only.',
    label: 'Default look',
    save: 'Save the college’s look',
    saved: 'Saved. Everyone who has not chosen a look sees it from their next visit.',
  },
  lead: 'Choose how Praxis looks on this device. It changes every screen at once, for you only.',
  mode: 'Light or dark',
  modes: {
    light: 'Light',
    dark: 'Dark',
    auto: 'Same as this device',
  } satisfies Record<ModeChoice, string>,
  themes: 'Theme',
  inUse: 'In use',
  sample: 'Lemon rice',
  sampleLine: 'Sheet 12 · Today',
  sampleAction: 'Submit',
  sampleBadge: 'Reviewed',
  defaultNote:
    'Until you choose a theme, you see the college’s look. Any choice here stays on this device only.',
  preview: 'See every theme on sample screens, phone and laptop',
};
