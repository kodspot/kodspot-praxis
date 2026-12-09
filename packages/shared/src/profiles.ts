// Profiles (Kishan, 9 Dec 2026): the optional fields a college may ask for, and how each is asked.
// The database checks the same lists (migration 20261209090017_profiles.sql).

export const FIELD_MODES = ['required', 'optional', 'hidden'] as const;
export type FieldMode = (typeof FIELD_MODES)[number];

/** Each group is required, optional or hidden as one. The guardian's contact is for students. */
export const PROFILE_GROUPS = ['gender', 'phone', 'guardian', 'bloodGroup'] as const;
export type ProfileGroup = (typeof PROFILE_GROUPS)[number];

export const GENDERS = ['female', 'male', 'other', 'prefer_not_to_say'] as const;
export const GUARDIAN_RELATIONS = ['mother', 'father', 'guardian', 'other'] as const;
/** 'unknown': a student who does not know theirs says so rather than guess (it is for emergencies). */
export const BLOOD_GROUPS = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-', 'unknown'] as const;

/** The fields of each group, as the API names them. */
export const GROUP_FIELDS = {
  gender: ['gender'],
  phone: ['phone'],
  guardian: ['guardianName', 'guardianRelation', 'guardianPhone'],
  bloodGroup: ['bloodGroup'],
} as const satisfies Record<ProfileGroup, readonly string[]>;

export const isFieldMode = (value: unknown): value is FieldMode =>
  (FIELD_MODES as readonly unknown[]).includes(value);

/**
 * How people may show themselves (Kishan, 9 Dec 2026): an avatar from the set below, a photo of
 * themselves (with its own consent), either, as the principal decides. Without one, initials.
 */
export const PICTURE_MODES = ['avatars', 'avatars_and_photo', 'photo'] as const;
export type PictureMode = (typeof PICTURE_MODES)[number];
export const isPictureMode = (value: unknown): value is PictureMode =>
  (PICTURE_MODES as readonly unknown[]).includes(value);

/** The avatars, food rather than faces: no one is shown as a gender or a skin tone. Emoji every
 * phone since 2017 draws. The database checks the same keys (20261209100327_pictures.sql). */
export const AVATAR_KEYS = [
  'curry',
  'dumpling',
  'noodles',
  'salad',
  'cake',
  'cupcake',
  'croissant',
  'pizza',
  'chilli',
  'lemon',
  'avocado',
  'doughnut',
  'cheese',
  'carrot',
  'cookie',
  'watermelon',
] as const;
export type AvatarKey = (typeof AVATAR_KEYS)[number];
export const AVATARS: Record<AvatarKey, string> = {
  curry: '🍛',
  dumpling: '🥟',
  noodles: '🍜',
  salad: '🥗',
  cake: '🍰',
  cupcake: '🧁',
  croissant: '🥐',
  pizza: '🍕',
  chilli: '🌶️',
  lemon: '🍋',
  avocado: '🥑',
  doughnut: '🍩',
  cheese: '🧀',
  carrot: '🥕',
  cookie: '🍪',
  watermelon: '🍉',
};
export const isAvatarKey = (value: unknown): value is AvatarKey =>
  (AVATAR_KEYS as readonly unknown[]).includes(value);
