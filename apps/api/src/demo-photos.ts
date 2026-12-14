// Free photos (CC0) on the demo college's records, so the photo wall, records and journal have
// pictures (Kishan, 14 Dec 2026: "Free stock photos"). Only a demo college; run again, it adds
// nothing. The files, their creators and sources: apps/api/demo-photos/CREDITS.md (CC0 needs no
// credit, so the app's rows name no one: no real personal data in a college's data).
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { sql, writeAudit, type Db } from '@praxis/db';
import { uuidv7 } from '@praxis/shared';
import { keyFor, thumbKey, type Storage } from '@praxis/storage';
import { preparePhoto } from './photo-prepare.ts';

/** Only dishes the demo cooks and a photo truly shows: a wrong dish's photo is worse than none. */
export const DEMO_PHOTOS = [
  { dish: 'Dal tadka', file: 'dal.jpg' },
  { dish: 'Palak paneer', file: 'paneer.jpg' },
  // A vegetable biryani: rice with peas and carrot, as the demo's pulao.
  { dish: 'Vegetable pulao', file: 'biryani.jpg' },
] as const;
const CREDIT = 'Demo photo (CC0)';
const PHOTO_DIR = join(import.meta.dirname, '..', 'demo-photos');

export async function fillDemoPhotos(db: Db, storage: Storage): Promise<number> {
  const tenant = await db
    .selectFrom('tenants')
    .select(['id', 'slug'])
    .where('id', '=', sql<string>`current_tenant_id()`)
    .executeTakeFirstOrThrow();
  if (!tenant.slug.endsWith('demo'))
    throw new Error(`Only a demo college gets demo photos; "${tenant.slug}" is not one.`);

  // Compressed as any upload is: EXIF gone, the app's sizes.
  const photos = [];
  for (const p of DEMO_PHOTOS) {
    const clean = await preparePhoto(await readFile(join(PHOTO_DIR, p.file)));
    if (!clean.ok) throw new Error(`${p.file}: ${clean.reason}`);
    photos.push({ ...p, photo: clean.photo, thumb: clean.thumb });
  }

  const records = await db
    .selectFrom('work_records as r')
    .select(['r.id', 'r.student_id', 'r.dish_name'])
    .where('r.dish_name', 'in', [...new Set(DEMO_PHOTOS.map((p) => p.dish))])
    .where((eb) =>
      eb.not(
        eb.exists(
          eb
            .selectFrom('media as m')
            .select('m.id')
            .whereRef('m.entity_id', '=', 'r.id')
            .where('m.kind', '=', 'dish_photo'),
        ),
      ),
    )
    .orderBy('r.id')
    .execute();

  let added = 0;
  for (const record of records) {
    const choices = photos.filter((p) => p.dish === record.dish_name);
    const chosen = choices[added % choices.length];
    if (!chosen) continue;
    const id = uuidv7();
    const key = keyFor('dish_photo', tenant.id, id, 'screen');
    const small = thumbKey(key);
    await storage.put(key, chosen.photo.bytes);
    if (small) await storage.put(small, chosen.thumb.bytes);
    await db
      .insertInto('media')
      .values({
        id,
        kind: 'dish_photo',
        owner_user_id: record.student_id,
        entity_type: 'work_record',
        entity_id: record.id,
        object_key: key,
        content_type: 'image/jpeg',
        byte_size: chosen.photo.bytes.length,
        sha256: createHash('sha256').update(chosen.photo.bytes).digest(),
        status: 'ready',
        credit_text: CREDIT,
        variants: sql`${JSON.stringify({
          screen: { width: chosen.photo.width, height: chosen.photo.height },
          thumb: { width: chosen.thumb.width, height: chosen.thumb.height },
        })}::jsonb`,
      })
      .execute();
    added += 1;
  }
  await writeAudit(db, {
    actorKind: 'platform',
    action: 'demo.photos',
    entityType: 'tenant',
    after: { added },
  });
  return added;
}
