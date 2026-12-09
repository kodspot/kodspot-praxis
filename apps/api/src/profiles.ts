// Profiles (Kishan, 9 Dec 2026): gender, phone, a parent's or guardian's contact and blood group.
// The principal makes each group required, optional or hidden (tenant_settings `profile.*`). A
// hidden group is neither asked for nor shown; what was given before is kept (DATA_MODEL.md).
import { writeAudit, type Db } from '@praxis/db';
import {
  BLOOD_GROUPS,
  GENDERS,
  GROUP_FIELDS,
  GUARDIAN_RELATIONS,
  isFieldMode,
  PROFILE_GROUPS,
  type FieldMode,
  type ProfileGroup,
} from '@praxis/shared';
import { z } from 'zod';
import { HttpError } from './routes.ts';
import { setting } from './settings.ts';

const SETTING_KEY = {
  gender: 'profile.gender',
  phone: 'profile.phone',
  guardian: 'profile.guardian',
  bloodGroup: 'profile.blood_group',
} as const satisfies Record<ProfileGroup, string>;

export type Modes = Record<ProfileGroup, FieldMode>;
export const Modes = z.object({
  gender: z.enum(['required', 'optional', 'hidden']),
  phone: z.enum(['required', 'optional', 'hidden']),
  guardian: z.enum(['required', 'optional', 'hidden']),
  bloodGroup: z.enum(['required', 'optional', 'hidden']),
});

export async function profileModes(db: Db): Promise<Modes> {
  const mode = async (group: ProfileGroup): Promise<FieldMode> => {
    const value = await setting(db, SETTING_KEY[group]);
    return isFieldMode(value) ? value : 'optional';
  };
  const [gender, phone, guardian, bloodGroup] = await Promise.all(PROFILE_GROUPS.map(mode));
  return {
    gender: gender ?? 'optional',
    phone: phone ?? 'optional',
    guardian: guardian ?? 'optional',
    bloodGroup: bloodGroup ?? 'optional',
  };
}

export const settingValues = (modes: Modes) => ({
  'profile.gender': modes.gender,
  'profile.phone': modes.phone,
  'profile.guardian': modes.guardian,
  'profile.blood_group': modes.bloodGroup,
});

// Spaces, hyphens and brackets go; what is left is digits with an optional + at the start.
const Phone = z
  .string()
  .trim()
  .transform((s) => s.replaceAll(/[\s()-]/g, ''))
  .pipe(
    z
      .string()
      .regex(/^\+?\d{7,15}$/, 'A phone number: 7 to 15 digits, with + at the start if needed.'),
  );

export const Profile = z.object({
  gender: z.enum(GENDERS).nullable(),
  phone: Phone.nullable(),
  guardianName: z.string().trim().min(1).max(200).nullable(),
  guardianRelation: z.enum(GUARDIAN_RELATIONS).nullable(),
  guardianPhone: Phone.nullable(),
  bloodGroup: z.enum(BLOOD_GROUPS).nullable(),
});
export type Profile = z.output<typeof Profile>;

const EMPTY: Profile = {
  gender: null,
  phone: null,
  guardianName: null,
  guardianRelation: null,
  guardianPhone: null,
  bloodGroup: null,
};

export async function readProfile(db: Db, userId: string): Promise<Profile> {
  const row = await db
    .selectFrom('user_profiles')
    .selectAll()
    .where('user_id', '=', userId)
    .executeTakeFirst();
  if (!row) return { ...EMPTY };
  // The database's checks hold the same lists, so the stored values parse.
  return Profile.parse({
    gender: row.gender,
    phone: row.phone,
    guardianName: row.guardian_name,
    guardianRelation: row.guardian_relation,
    guardianPhone: row.guardian_phone,
    bloodGroup: row.blood_group,
  });
}

/** Whether a group is asked of this person: not hidden, and the guardian only of students. */
export const asked = (modes: Modes, group: ProfileGroup, student: boolean) =>
  modes[group] !== 'hidden' && (group !== 'guardian' || student);

/**
 * The groups this person must still fill in before using the app. "Required" is asked of
 * students: staff may fill the same fields in, but are never stopped (the principal would be the
 * first, the moment they asked for something).
 */
export function missing(modes: Modes, profile: Profile, student: boolean): ProfileGroup[] {
  if (!student) return [];
  return PROFILE_GROUPS.filter(
    (group) =>
      asked(modes, group, student) &&
      modes[group] === 'required' &&
      GROUP_FIELDS[group].some((field) => profile[field] === null),
  );
}

/** What may be shown of a profile: groups not asked of this person read as empty. */
export function shown(modes: Modes, profile: Profile, student: boolean): Profile {
  const out = { ...profile };
  for (const group of PROFILE_GROUPS)
    if (!asked(modes, group, student)) for (const field of GROUP_FIELDS[group]) out[field] = null;
  return out;
}

export const isStudent = (roles: readonly string[]) => roles.includes('student');

export async function missingFor(db: Db, userId: string, roles: readonly string[]) {
  const [modes, profile] = await Promise.all([profileModes(db), readProfile(db, userId)]);
  return missing(modes, profile, isStudent(roles));
}

/**
 * A person changes their own profile. Groups not asked of them keep what is stored; a required
 * group must be complete. Audited with the names of the fields that changed, never their values.
 */
export async function saveOwnProfile(
  trx: Db,
  user: { id: string; roles: readonly string[] },
  input: Profile,
  requestId: string,
): Promise<void> {
  const [modes, current] = await Promise.all([profileModes(trx), readProfile(trx, user.id)]);
  const student = isStudent(user.roles);
  const next = { ...current };
  for (const group of PROFILE_GROUPS)
    if (asked(modes, group, student))
      for (const field of GROUP_FIELDS[group]) Object.assign(next, { [field]: input[field] });
  const issues = missing(modes, next, student).flatMap((group) =>
    GROUP_FIELDS[group]
      .filter((field) => next[field] === null)
      .map((field) => ({ path: field, message: 'Required by your college.' })),
  );
  if (issues.length > 0)
    throw new HttpError(400, 'invalid', 'Fill in what your college asks for.', issues);
  const changed = PROFILE_GROUPS.flatMap((g) => GROUP_FIELDS[g]).filter(
    (f) => next[f] !== current[f],
  );
  if (changed.length === 0) return;
  const row = {
    gender: next.gender,
    phone: next.phone,
    guardian_name: next.guardianName,
    guardian_relation: next.guardianRelation,
    guardian_phone: next.guardianPhone,
    blood_group: next.bloodGroup,
  };
  await trx
    .insertInto('user_profiles')
    .values({ user_id: user.id, ...row })
    .onConflict((oc) => oc.columns(['tenant_id', 'user_id']).doUpdateSet(row))
    .execute();
  await writeAudit(trx, {
    actorId: user.id,
    action: 'profile.updated',
    entityType: 'user',
    entityId: user.id,
    after: { fields: changed },
    requestId,
  });
}
