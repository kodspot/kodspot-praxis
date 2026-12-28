// Consent purposes and the privacy notice (PRIVACY.md section 4, DATA_MODEL consent_entries).

/** The notice everyone accepts at first sign-in. A new version asks everyone again. */
// 2026-12-09: profiles (gender, phone, a guardian's contact, blood group) added to the notice.
// 2026-12-28: the parent's letter is said as the college's choice, which it is (ADR-0029).
export const NOTICE_VERSION = '2026-12-28';

/**
 * Optional purposes, each with its own consent. For a student under 18 each stays locked until
 * the principal records a parent letter that covers it (J1.8).
 */
export const OPTIONAL_PURPOSES = [
  'social_sharing',
  'showcase_name',
  'selfie_attendance',
  'location_check',
  // A photo of the person as their picture (Kishan, 9 Dec 2026).
  'profile_photo',
] as const;
export type OptionalPurpose = (typeof OPTIONAL_PURPOSES)[number];

/**
 * One purpose's state from its entries, oldest first (PRIVACY.md section 4). For a minor both must
 * allow it: the parent (letter) and the student, whose own switch-off stands whatever later
 * letters say. For an adult, their own newest choice decides. The one rule, for the privacy
 * screen, for pictures, and for the nightly job.
 */
export function purposeState(
  entries: readonly { action: string; given_by: string }[],
  minor: boolean,
): { on: boolean; locked: boolean } {
  const parent = entries.filter((e) => e.given_by === 'parent').at(-1);
  const self = entries.filter((e) => e.given_by === 'self').at(-1);
  if (!minor) return { on: self?.action === 'given', locked: false };
  const locked = parent?.action !== 'given';
  return { on: !locked && self?.action !== 'withdrawn', locked };
}
