// The answer to an access request (PRIVACY.md section 6): a zip with data.json, what Praxis keeps
// about the person, and their files: dish photos, journal PDFs, selfies and parent-letter scans.
// Their own data only. Left out on purpose: sign-in secrets (password, passkey keys, codes, session
// tokens, push addresses), the audit log of staff actions, a professor's unsigned drafts, marks the
// college does not show its students (J7.3), and other people's data. Made when the principal asks;
// kept 7 days, then the nightly job removes the file (expireBundles).
import { createHash } from 'node:crypto';
import { setting, sql, type Db } from '@praxis/db';
import { USER_STATUS, uuidv7 } from '@praxis/shared';
import { keyFor, type Storage } from '@praxis/storage';
import { strToU8, Zip, ZipDeflate, ZipPassThrough } from 'fflate';

export const BUNDLE_DAYS = 7;
/** A bundle still being made after this long lost its job: it may be asked for again. */
export const STUCK_MS = 30 * 60_000;
const DAY = 86_400_000;

export interface BundleDeps {
  db: Db;
  storage: Storage | undefined;
}

const FOLDER: Record<string, string> = {
  dish_photo: 'photos',
  pdf_export: 'journals',
  selfie: 'selfies',
  consent_scan: 'letters',
  profile_photo: 'profile-photo',
};

/**
 * The zip as it is made: the person's files one at a time, then data.json listing them (audit
 * A32). Only one file and the zip's next bytes are held at once, whatever the person keeps.
 */
async function* zipOf(
  storage: Storage,
  files: { id: string; kind: string; object_key: string; created_at: Date }[],
  data: object,
): AsyncGenerator<Uint8Array> {
  const out: Uint8Array[] = [];
  let failed: Error | null = null;
  const zip = new Zip((error, chunk) => {
    if (error) failed = error;
    else out.push(chunk);
  });
  const add = (entry: ZipPassThrough | ZipDeflate, bytes: Uint8Array) => {
    zip.add(entry);
    entry.push(bytes, true);
  };
  const listed: { path: string; kind: string; createdAt: string }[] = [];
  for (const file of files) {
    const bytes = await storage.get(file.object_key);
    if (!bytes) continue;
    const path = `${FOLDER[file.kind] ?? 'files'}/${file.id}.${file.kind === 'pdf_export' ? 'pdf' : 'jpg'}`;
    // Photos and PDFs are compressed already.
    add(new ZipPassThrough(path), bytes);
    listed.push({ path, kind: file.kind, createdAt: file.created_at.toISOString() });
    if (failed) throw failed;
    yield* out.splice(0);
  }
  add(
    new ZipDeflate('data.json'),
    strToU8(JSON.stringify({ ...data, files: listed }, readable, 2)),
  );
  zip.end();
  if (failed) throw failed;
  yield* out.splice(0);
}

/** Bytes and Buffers never go into the JSON (hashes, keys): only what a person can read. */
const readable = (_key: string, value: unknown) =>
  Buffer.isBuffer(value) || (value instanceof Object && 'type' in value && value.type === 'Buffer')
    ? undefined
    : value;

/** Everything Praxis keeps about the person, as plain values, and the files to add. */
export async function collect(db: Db, personId: string, now: Date) {
  const person = await db
    .selectFrom('users')
    .select(['id', 'name', 'email', 'urn', 'date_of_birth', 'minor_until', 'status', 'created_at'])
    .where('id', '=', personId)
    .executeTakeFirstOrThrow();
  const records = await db
    .selectFrom('work_records as r')
    .select([
      'r.id',
      'r.record_on',
      // A dish's sheet or an activity's (ADR-0028).
      'r.kind',
      'r.dish_name',
      'r.sheet_no',
      'r.semester_no',
      'r.pax',
      'r.cooking_time_min',
      'r.temperature_c',
      'r.method',
      'r.notes',
      'r.yield_portions',
      'r.status',
      'r.submitted_at',
      'r.is_late',
      'r.signoff_name',
      'r.return_note',
      'r.created_at',
    ])
    .where('r.student_id', '=', personId)
    .orderBy('r.record_on')
    .execute();
  const recordIds = records.map((r) => r.id);
  const [lines, assessments] = recordIds.length
    ? await Promise.all([
        db
          .selectFrom('record_ingredient_lines as l')
          .leftJoin('units as u', (join) =>
            join.onRef('u.id', '=', 'l.unit_id').onRef('u.tenant_id', '=', 'l.tenant_id'),
          )
          .leftJoin('units as ru', (join) =>
            join.onRef('ru.id', '=', 'l.rate_unit_id').onRef('ru.tenant_id', '=', 'l.tenant_id'),
          )
          .select([
            'l.record_id',
            'l.ingredient_name',
            'l.quantity',
            'u.code as unit',
            'l.mise_en_place',
            // The prices the student found are theirs too (Phase 15b).
            'l.rate_price_paise',
            'l.rate_quantity',
            'ru.code as rate_unit',
            'l.rate_source',
            'l.is_unpriced',
            'l.amount_paise',
          ])
          .where('l.record_id', 'in', recordIds)
          .where('l.removed_at', 'is', null)
          .execute(),
        // Signed off only: a draft is the professor's work, not yet given to the student (J7).
        db
          .selectFrom('assessments')
          .select([
            'record_id',
            'rating',
            'marks_awarded',
            'marks_max',
            'feedback',
            'signed_off_at',
            'signoff_name',
          ])
          .where('record_id', 'in', recordIds)
          .where('status', '=', 'signed_off')
          .execute(),
      ])
    : [[], []];
  const [
    roles,
    batches,
    attendance,
    consent,
    shares,
    journals,
    notifications,
    requests,
    signIns,
    emails,
    revisions,
    ingredientRequests,
    devices,
    phoneRequests,
    functions,
    pushes,
    passkeys,
    grants,
    picks,
    stores,
    functionsRun,
    functionNotes,
    marking,
  ] = await Promise.all([
    db
      .selectFrom('user_roles as ur')
      .innerJoin('roles as ro', (join) =>
        join.onRef('ro.id', '=', 'ur.role_id').onRef('ro.tenant_id', '=', 'ur.tenant_id'),
      )
      .select(['ro.name', 'ur.valid_until'])
      .where('ur.user_id', '=', personId)
      .execute(),
    db
      .selectFrom('batch_members as m')
      .innerJoin('batches as b', (join) =>
        join.onRef('b.id', '=', 'm.batch_id').onRef('b.tenant_id', '=', 'm.tenant_id'),
      )
      .select(['b.name', 'm.member_kind', 'm.joined_on', 'm.left_on'])
      .where('m.user_id', '=', personId)
      .execute(),
    db
      .selectFrom('attendance_entries as a')
      .innerJoin('activity_sessions as s', (join) =>
        join.onRef('s.id', '=', 'a.session_id').onRef('s.tenant_id', '=', 'a.tenant_id'),
      )
      .select([
        's.scheduled_on',
        'a.status',
        'a.method',
        'a.marked_at',
        'a.is_user_verified',
        'a.location_result',
        'a.flags',
        'a.correction_reason',
      ])
      .where('a.student_id', '=', personId)
      .orderBy('s.scheduled_on')
      .execute(),
    db
      .selectFrom('consent_entries')
      .select([
        'purpose_key',
        'action',
        'given_by',
        'method',
        'notice_version',
        'letter_on',
        'is_letter_verified',
        'created_at',
      ])
      .where('user_id', '=', personId)
      .orderBy('created_at')
      .execute(),
    db
      .selectFrom('share_events')
      .select(['record_id', 'platform', 'template_key', 'method', 'with_name', 'created_at'])
      .where('user_id', '=', personId)
      .execute(),
    db
      .selectFrom('pdf_exports')
      .select(['id', 'template_key', 'status', 'page_count', 'created_at', 'expires_at'])
      .where('user_id', '=', personId)
      .execute(),
    db
      .selectFrom('notifications')
      .select(['type', 'title', 'body', 'created_at', 'read_at'])
      .where('user_id', '=', personId)
      .orderBy('created_at')
      .execute(),
    db
      .selectFrom('rights_requests')
      .select(['type', 'details', 'status', 'created_at', 'due_at', 'resolution', 'resolved_at'])
      .where('user_id', '=', personId)
      .execute(),
    // Where they signed in: never the token.
    db
      .selectFrom('auth_sessions')
      .select(['created_at', 'last_seen_at', 'expires_at', 'ip_address', 'user_agent'])
      .where('user_id', '=', personId)
      .execute(),
    db
      .selectFrom('email_messages')
      .select(['template', 'status', 'sent_at', 'created_at'])
      .where('user_id', '=', personId)
      .execute(),
    // Earlier text of their method and notes, kept after a conflict or a return.
    recordIds.length
      ? db
          .selectFrom('record_revisions')
          .select(['record_id', 'section', 'content', 'reason', 'created_at'])
          .where('record_id', 'in', recordIds)
          .execute()
      : [],
    db
      .selectFrom('ingredient_requests')
      .select(['name', 'status', 'note', 'created_at', 'resolved_at'])
      .where('requested_by', '=', personId)
      .execute(),
    // The phone they bound for attendance: its key's thumbprint, not the key.
    db
      .selectFrom('user_devices')
      .select(['key_thumbprint', 'bound_at', 'revoked_at'])
      .where('user_id', '=', personId)
      .execute(),
    // Their requests to change that phone (Phase 17d): the thumbprint, never the key.
    db
      .selectFrom('device_change_requests')
      .select(['key_thumbprint', 'status', 'requested_at', 'decided_at'])
      .where('user_id', '=', personId)
      .execute(),
    // The functions they were put on (Phase 23): the duty, and what was confirmed of their work.
    // Nothing of the customer who booked.
    db
      .selectFrom('function_assignments as a')
      .innerJoin('functions as f', 'f.id', 'a.function_id')
      .innerJoin('function_duties as d', 'd.id', 'a.duty_id')
      .select([
        'f.nature',
        'f.held_on',
        'f.status',
        sql<string>`coalesce(a.duty_name, d.name)`.as('duty'),
        'a.outcome',
        'a.hours',
      ])
      .where('a.user_id', '=', personId)
      .execute(),
    // That a browser takes their notifications: never its push address or keys.
    db
      .selectFrom('push_subscriptions')
      .select(['created_at', 'last_pushed_at'])
      .where('user_id', '=', personId)
      .execute(),
    db
      .selectFrom('auth_passkeys')
      .select(['name', 'device_type', 'backed_up', 'created_at'])
      .where('user_id', '=', personId)
      .execute(),
    db
      .selectFrom('user_permission_grants')
      .select(['permission_key', 'effect', 'valid_until', 'revoked_at', 'created_at'])
      .where('user_id', '=', personId)
      .execute(),
    recordIds.length
      ? db
          .selectFrom('showcase_picks')
          .select(['record_id', 'caption', 'created_at'])
          .where('record_id', 'in', recordIds)
          .execute()
      : [],
    // Staff (Phases 21 to 24, audit A100): the stores they keep, the functions they are in charge
    // of or planned, and the notes they wrote on one. Nothing of the customer who booked.
    db
      .selectFrom('store_managers as m')
      .innerJoin('stores as s', (join) =>
        join.onRef('s.id', '=', 'm.store_id').onRef('s.tenant_id', '=', 'm.tenant_id'),
      )
      .select(['s.name', 'm.created_at'])
      .where('m.user_id', '=', personId)
      .execute(),
    db
      .selectFrom('functions')
      .select((eb) => [
        'number_prefix',
        'number_year',
        'number_seq',
        'nature',
        'held_on',
        'status',
        eb('in_charge_id', '=', personId).as('in_charge'),
        eb('created_by', '=', personId).as('planned'),
      ])
      .where((eb) => eb.or([eb('in_charge_id', '=', personId), eb('created_by', '=', personId)]))
      .orderBy('created_at')
      .execute(),
    db
      .selectFrom('function_updates as u')
      .innerJoin('functions as f', (join) =>
        join.onRef('f.id', '=', 'u.function_id').onRef('f.tenant_id', '=', 'u.tenant_id'),
      )
      .select(['f.number_year', 'f.number_seq', 'f.nature', 'u.kind', 'u.body', 'u.created_at'])
      .where('u.author_id', '=', personId)
      .orderBy('u.created_at')
      .execute(),
    // What the college shows its students of a review (J7.3, J7.4): the bundle shows no more.
    Promise.all([
      setting(db, 'marking.enabled'),
      setting(db, 'marking.show_rating'),
      setting(db, 'marking.show_marks'),
    ]),
  ]);
  const [marksOn, showRating, showMarks] = marking;
  const shown = ({
    record_id: _record,
    rating,
    marks_awarded: awarded,
    marks_max: max,
    ...review
  }: (typeof assessments)[number]) => ({
    ...review,
    ...(marksOn && showRating ? { rating } : {}),
    ...(marksOn && showMarks ? { marks_awarded: awarded, marks_max: max } : {}),
  });
  // Their files: what they made, and the letters about them (a scan the principal uploaded).
  const scans = (
    await db
      .selectFrom('consent_entries')
      .select('scan_media_id')
      .where('user_id', '=', personId)
      .where('scan_media_id', 'is not', null)
      .execute()
  ).flatMap((c) => (c.scan_media_id ? [c.scan_media_id] : []));
  const files = await db
    .selectFrom('media')
    .select(['id', 'kind', 'object_key', 'created_at', 'delete_after'])
    .where('status', '=', 'ready')
    .where((eb) =>
      eb.or([
        eb.and([
          eb('owner_user_id', '=', personId),
          eb('kind', 'in', ['dish_photo', 'pdf_export', 'selfie', 'profile_photo']),
        ]),
        ...(scans.length ? [eb('id', 'in', scans)] : []),
      ]),
    )
    .where((eb) => eb.or([eb('delete_after', 'is', null), eb('delete_after', '>', now)]))
    .execute();
  // Everything kept, a field the college no longer asks for included.
  const profile = await db
    .selectFrom('user_profiles')
    .select([
      'gender',
      'phone',
      'guardian_name',
      'guardian_relation',
      'guardian_phone',
      'blood_group',
      'avatar',
      'updated_at',
    ])
    .where('user_id', '=', personId)
    .executeTakeFirst();
  const data = {
    madeAt: now.toISOString(),
    about:
      'What Praxis keeps about you in this college, and your files. Left out on purpose: sign-in secrets (password, passkey keys, codes, session tokens, push addresses), the log of staff actions, reviews not yet signed off, marks your college does not show students, and other people’s data (except the parent’s or guardian’s contact you gave in your profile).',
    person,
    profile: profile ?? null,
    roles,
    batches,
    records: records.map((r) => ({
      ...r,
      ingredients: lines.filter((l) => l.record_id === r.id).map(({ record_id: _id, ...l }) => l),
      assessment: (() => {
        const review = assessments.find((a) => a.record_id === r.id);
        return review ? shown(review) : null;
      })(),
      showcase: picks.filter((p) => p.record_id === r.id).map(({ record_id: _id, ...p }) => p),
    })),
    attendance,
    consent,
    shares,
    journals,
    notifications,
    rightsRequests: requests,
    signIns,
    emails,
    revisions,
    ingredientRequests,
    devices,
    phoneRequests,
    functions,
    stores,
    functionsRun,
    functionNotes,
    notificationBrowsers: pushes,
    passkeys,
    grants,
  };
  return { data, files };
}

/**
 * Makes the bundle for one access request, if it is still asked for. Runs inside the college's
 * tenant context. The person is told in their inbox.
 */
export async function buildBundle(
  deps: BundleDeps,
  tenantId: string,
  requestId: string,
  now = new Date(),
): Promise<'ready' | 'skipped'> {
  const { db, storage } = deps;
  const request = await db
    .selectFrom('rights_requests')
    .select(['user_id', 'type', 'bundle_status'])
    .where('id', '=', requestId)
    .executeTakeFirst();
  if (request?.type !== 'access' || request.bundle_status !== 'pending') return 'skipped';
  if (!storage) throw new Error('No file storage on this server: the bundle cannot be kept');
  const { data, files } = await collect(db, request.user_id, now);
  const mediaId = uuidv7();
  const key = keyFor('data_export', tenantId, mediaId, 'bundle');
  // Written as it is made, its size and hash counted on the way.
  const hash = createHash('sha256');
  let size = 0;
  async function* counted(chunks: AsyncIterable<Uint8Array>) {
    for await (const chunk of chunks) {
      hash.update(chunk);
      size += chunk.length;
      yield chunk;
    }
  }
  try {
    await storage.putStream(key, counted(zipOf(storage, files, data)));
  } catch (error) {
    await storage.remove(key).catch(() => undefined);
    throw error;
  }
  const sha256 = hash.digest();
  const expires = new Date(now.getTime() + BUNDLE_DAYS * DAY);
  const kept = await db
    .transaction()
    .execute(async (trx) => {
      // A photo taken down while this was made: the take-down waits on these locks, then ends the
      // bundle; one taken down first sends this back to be made again (audit A35), as a journal is.
      const photos = files.filter((f) => f.kind === 'dish_photo').map((f) => f.id);
      if (photos.length > 0) {
        const still = await trx
          .selectFrom('media')
          .select('id')
          .where('id', 'in', photos)
          .where('status', '=', 'ready')
          .forShare()
          .execute();
        if (still.length < photos.length) throw new Error('photo gone');
      }
      // A journal that printed such a photo is past its day from the take-down on. Asked after the
      // photos, the order a take-down locks them in.
      const journals = files.filter((f) => f.kind === 'pdf_export').map((f) => f.id);
      if (journals.length > 0) {
        const still = await trx
          .selectFrom('media')
          .select('id')
          .where('id', 'in', journals)
          .where((eb) =>
            eb.or([eb('delete_after', 'is', null), eb('delete_after', '>', new Date())]),
          )
          .forShare()
          .execute();
        if (still.length < journals.length) throw new Error('photo gone');
      }
      await trx
        .insertInto('media')
        .values({
          id: mediaId,
          kind: 'data_export',
          owner_user_id: request.user_id,
          entity_type: 'rights_request',
          entity_id: requestId,
          object_key: key,
          content_type: 'application/zip',
          byte_size: size,
          sha256,
          status: 'ready',
          delete_after: expires,
        })
        .execute();
      const claimed = await trx
        .updateTable('rights_requests')
        .set({ bundle_status: 'ready', bundle_media_id: mediaId, bundle_expires_at: expires })
        .where('id', '=', requestId)
        .where('bundle_status', '=', 'pending')
        .returning('id')
        .executeTakeFirst();
      if (!claimed) throw new Error('called off');
      const person = await trx
        .selectFrom('users')
        .select('status')
        .where('id', '=', request.user_id)
        .executeTakeFirst();
      if (person?.status === USER_STATUS.active) {
        await trx
          .insertInto('notifications')
          .values({
            user_id: request.user_id,
            type: 'export_ready',
            title: 'Your data is ready to download',
            body: `It stays for ${BUNDLE_DAYS} days, under Privacy.`,
            link: '/privacy',
          })
          .execute();
      }
      return true;
    })
    .catch(async (error: unknown) => {
      // Not kept (called off while it was made, or the write failed): its file goes too.
      await storage.remove(key).catch(() => undefined);
      if (error instanceof Error && error.message === 'called off') return false;
      if (error instanceof Error && error.message === 'photo gone') return 'again' as const;
      throw error;
    });
  if (kept === 'again') return await buildBundle(deps, tenantId, requestId);
  return kept ? 'ready' : 'skipped';
}

/** After the last try: the principal sees that it failed and can ask again. */
export async function markBundleFailed(db: Db, requestId: string): Promise<void> {
  await db
    .updateTable('rights_requests')
    .set({ bundle_status: 'failed' })
    .where('id', '=', requestId)
    .where('bundle_status', '=', 'pending')
    .execute();
}

/** Bundles past their 7 days: the file first, then the request lets go of it, then its row. */
export async function expireBundles(deps: BundleDeps, now: Date): Promise<number> {
  const { db, storage } = deps;
  // A bundle still being made after half an hour lost its job (a worker that stopped, a job that
  // timed out): failed, so no screen waits for ever and the principal can ask again.
  await db
    .updateTable('rights_requests')
    .set({ bundle_status: 'failed' })
    .where('bundle_status', '=', 'pending')
    .where('updated_at', '<=', new Date(now.getTime() - STUCK_MS))
    .execute();
  const due = await db
    .selectFrom('rights_requests as r')
    .innerJoin('media as m', (join) =>
      join.onRef('m.id', '=', 'r.bundle_media_id').onRef('m.tenant_id', '=', 'r.tenant_id'),
    )
    .select(['r.id', 'm.id as mediaId', 'm.object_key'])
    .where('r.bundle_expires_at', '<=', now)
    .execute();
  if (due.length && !storage) {
    throw new Error('No file storage on this server: the files cannot be removed');
  }
  for (const bundle of due) {
    await storage?.remove(bundle.object_key);
    await db.transaction().execute(async (trx) => {
      await trx
        .updateTable('rights_requests')
        .set({ bundle_status: 'expired', bundle_media_id: null, bundle_expires_at: null })
        .where('id', '=', bundle.id)
        .execute();
      await trx.deleteFrom('media').where('id', '=', bundle.mediaId).execute();
    });
  }
  return due.length;
}
