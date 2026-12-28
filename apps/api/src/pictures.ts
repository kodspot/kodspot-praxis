// Pictures (Kishan, 9 Dec 2026): an avatar from a fixed set, or a photo of the person, as the
// principal allows (`profile.picture`). A photo shows only while its consent holds: for a student
// under 18 their parent's letter too (PRIVACY.md section 4). Checked each time it is shown, so a
// photo goes from every screen the moment consent lapses (a withdrawal, or an 18th birthday the
// student has not yet consented on).
import type { Db } from '@praxis/db';
import {
  isAvatarKey,
  isPictureMode,
  purposeState,
  type AvatarKey,
  type PictureMode,
} from '@praxis/shared';
import sharp from 'sharp';
import { collegeToday } from './people.ts';
import { setting } from './settings.ts';

/** A profile photo is kept as one square this size: enough for any avatar on any screen. */
export const PHOTO_SIDE = 512;

export async function pictureMode(db: Db): Promise<PictureMode> {
  const value = await setting(db, 'profile.picture');
  return isPictureMode(value) ? value : 'avatars_and_photo';
}

export const avatarsOffered = (mode: PictureMode) => mode !== 'photo';
export const photosOffered = (mode: PictureMode) => mode !== 'avatars';

export interface Picture {
  avatar: AvatarKey | null;
  /** The photo to show, by its media id (also its version), or null. */
  photoId: string | null;
}

/** Whether each person's photo consent holds today, by the one rule of the privacy screen. */
async function photoConsents(db: Db, userIds: readonly string[]): Promise<Set<string>> {
  if (userIds.length === 0) return new Set();
  const [entries, people, day] = await Promise.all([
    // Each person's newest entry from themselves and from a parent: all purposeState reads.
    db
      .selectFrom('consent_entries')
      .distinctOn(['user_id', 'given_by'])
      .select(['user_id', 'action', 'given_by'])
      .where('purpose_key', '=', 'profile_photo')
      .where('user_id', 'in', userIds)
      .orderBy('user_id')
      .orderBy('given_by')
      .orderBy('created_at', 'desc')
      .orderBy('id', 'desc')
      .execute(),
    db.selectFrom('users').select(['id', 'minor_until']).where('id', 'in', userIds).execute(),
    collegeToday(db),
  ]);
  const letterNeeded = await setting(db, 'privacy.minor_parent_letter');
  const consenting = new Set<string>();
  for (const person of people) {
    const minor = letterNeeded && person.minor_until !== null && person.minor_until > day;
    const mine = entries.filter((e) => e.user_id === person.id);
    if (purposeState(mine, minor).on) consenting.add(person.id);
  }
  return consenting;
}

/** The people's kept profile photos. A photo's row is about its person (entity 'user'), so the
 * media index by entity finds it; by owner alone every file of the college was read (audit A98). */
export const readyProfilePhotos = (db: Db, userIds: readonly string[]) =>
  db
    .selectFrom('media')
    .select(['id', 'owner_user_id'])
    .where('entity_type', '=', 'user')
    .where('entity_id', 'in', userIds)
    .where('kind', '=', 'profile_photo')
    .where('status', '=', 'ready')
    .where('owner_user_id', 'in', userIds);

/** What each person shows: their photo where allowed and consented, else their avatar where
 * avatars are offered, else nothing (the screen shows initials). */
export async function picturesOf(
  db: Db,
  userIds: readonly string[],
): Promise<Map<string, Picture>> {
  const pictures = new Map<string, Picture>(
    userIds.map((id) => [id, { avatar: null, photoId: null }]),
  );
  if (userIds.length === 0) return pictures;
  const mode = await pictureMode(db);
  const [avatars, photos] = await Promise.all([
    avatarsOffered(mode)
      ? db
          .selectFrom('user_profiles')
          .select(['user_id', 'avatar'])
          .where('user_id', 'in', userIds)
          .where('avatar', 'is not', null)
          .execute()
      : [],
    photosOffered(mode) ? readyProfilePhotos(db, userIds).execute() : [],
  ]);
  for (const a of avatars) {
    const picture = pictures.get(a.user_id);
    if (picture && isAvatarKey(a.avatar)) picture.avatar = a.avatar;
  }
  const consenting = await photoConsents(
    db,
    photos.flatMap((p) => (p.owner_user_id ? [p.owner_user_id] : [])),
  );
  for (const p of photos) {
    const picture = p.owner_user_id ? pictures.get(p.owner_user_id) : undefined;
    if (picture && p.owner_user_id && consenting.has(p.owner_user_id)) picture.photoId = p.id;
  }
  return pictures;
}

export async function pictureOf(db: Db, userId: string): Promise<Picture> {
  return (await picturesOf(db, [userId])).get(userId) ?? { avatar: null, photoId: null };
}

/** The kept square, from a photo already cleaned and shrunk by the photo queue. */
export async function squareOf(photo: Buffer): Promise<Buffer> {
  return sharp(photo)
    .resize({ width: PHOTO_SIDE, height: PHOTO_SIDE, fit: 'cover', position: 'attention' })
    .jpeg({ quality: 80, mozjpeg: true })
    .toBuffer();
}
