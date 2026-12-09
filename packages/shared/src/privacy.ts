// Consent purposes and the privacy notice (PRIVACY.md section 4, DATA_MODEL consent_entries).

/** The notice everyone accepts at first sign-in. A new version asks everyone again. */
// 2026-12-09: profiles (gender, phone, a guardian's contact, blood group) added to the notice.
export const NOTICE_VERSION = '2026-12-09';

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
