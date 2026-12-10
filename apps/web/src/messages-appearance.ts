// Words for Appearance: a look for this device. Loaded with that screen.
import type { ModeChoice } from './themes.ts';

export const ap = {
  title: 'Appearance',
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
  defaultNote: 'Mise is the college’s own look. Any other choice stays on this device only.',
  preview: 'See every theme on sample screens, phone and laptop',
};
