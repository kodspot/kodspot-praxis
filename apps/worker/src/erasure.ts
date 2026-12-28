// Erasure and the nightly retention (J12.3, PRIVACY.md section 7, ADR-0021). A deleted person is
// erased when their 15 days of grace end: their identity is wiped to an empty tombstone, and their
// records, photos, attendance, consents, devices and sign-ins are deleted; a staff member's name
// leaves the reviews they signed. Audit rows stay, pointing at the tombstone, and the erasure is
// audited itself. With `erasure.statutory_hold_days` above 0 (the cautious reading of Rule 8(3)),
// the data first goes to the locked archive, which the app can neither read nor show, and is
// erased for good when the hold ends. Files always go through the archive's purge, which removes
// the file before its row, so a failure leaves something to try again the next night.
import {
  currentTenantId,
  recordStatus,
  setting,
  sql,
  writeAudit,
  type Db,
  type Queue,
} from '@praxis/db';
import { purposeState } from '@praxis/shared';
import { mediaFileKeys, type Storage } from '@praxis/storage';
import { expireBundles } from './bundle.ts';
import { rightsNightly } from './rights.ts';
import { courseEndNightly } from './retention.ts';

/** The functions a person was put on: their duty, and what was confirmed of their work. */
const functionLog = (db: Db, userId: string) =>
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
      'a.confirmed_at',
      'a.created_at',
    ])
    .where('a.user_id', '=', userId)
    .execute();

export interface RetentionDeps {
  db: Db;
  storage: Storage | undefined;
  /** For the course-end warning emails; without it, the inbox entries only. */
  queue?: Queue | undefined;
}

const DAY = 86_400_000;
const ERASED_NAME = 'Erased person';
/** What stays of the words in an erased person's rights requests. */
const ERASED_TEXT = 'Erased with the person.';
/** Kept through the hold: the dish photos and parent-letter scans. Selfies and journal files go at
 * once whatever the hold (they have short lives of their own). */
const HELD_KINDS = new Set(['dish_photo', 'consent_scan']);

/** Removes files. Without storage there is no way to, and the caller keeps its rows. */
async function removeFiles(storage: Storage | undefined, keys: string[]): Promise<void> {
  if (keys.length === 0) return;
  if (!storage) throw new Error('No file storage on this server: the files cannot be removed');
  for (const key of keys) await storage.remove(key);
}

/**
 * Erases one person whose deletion is due, in the current college, in one transaction: a failure
 * leaves them untouched for the next night. Their files are listed in the archive for the purge.
 */
export async function erasePerson(
  deps: RetentionDeps,
  userId: string,
  now: Date,
): Promise<'erased' | 'not_due'> {
  const { db } = deps;
  const holdDays = await setting(db, 'erasure.statutory_hold_days');
  return db.transaction().execute(async (trx) => {
    const person = await trx
      .selectFrom('users')
      .selectAll()
      .where('id', '=', userId)
      .where('status', '=', 'deletion_pending')
      .where('deletion_scheduled_for', '<=', now)
      .forUpdate()
      .executeTakeFirst();
    if (!person) return 'not_due';
    const records = await trx
      .selectFrom('work_records')
      .selectAll()
      .where('student_id', '=', userId)
      .execute();
    const recordIds = records.map((r) => r.id);
    const consents = await trx
      .selectFrom('consent_entries')
      .selectAll()
      .where('user_id', '=', userId)
      .execute();
    const scanIds = consents.map((c) => c.scan_media_id).filter((id): id is string => id !== null);
    const media = await trx
      .selectFrom('media')
      .select(['id', 'kind', 'object_key'])
      .where((eb) =>
        eb.or([
          eb('owner_user_id', '=', userId),
          ...(scanIds.length ? [eb('id', 'in', scanIds)] : []),
        ]),
      )
      .execute();
    const held = media
      .filter((m) => HELD_KINDS.has(m.kind))
      .flatMap((m) => mediaFileKeys(m.object_key));
    const shortLived = media
      .filter((m) => !HELD_KINDS.has(m.kind))
      .flatMap((m) => mediaFileKeys(m.object_key));
    if (holdDays > 0) {
      // The locked archive: written, never read by the app (only its date and file keys are).
      const [lines, assessments, attendance] = await Promise.all([
        recordIds.length
          ? trx
              .selectFrom('record_ingredient_lines')
              .selectAll()
              .where('record_id', 'in', recordIds)
              .execute()
          : [],
        recordIds.length
          ? trx.selectFrom('assessments').selectAll().where('record_id', 'in', recordIds).execute()
          : [],
        trx.selectFrom('attendance_entries').selectAll().where('student_id', '=', userId).execute(),
      ]);
      // The functions they were put on, and what was confirmed of their work (Phase 23).
      const functions = await functionLog(trx, userId);
      await trx
        .insertInto('erasure_archive')
        .values({
          user_id: userId,
          erase_after: new Date(now.getTime() + holdDays * DAY),
          payload: JSON.stringify({
            person: {
              name: person.name,
              email: person.email,
              urn: person.urn,
              dateOfBirth: person.date_of_birth,
            },
            records,
            lines,
            assessments,
            attendance,
            functions,
            consents,
          }),
          object_keys: held,
        })
        .execute();
    }
    // Files to go now: the purge tonight removes them, and tries again if it cannot.
    const goNow = holdDays > 0 ? shortLived : [...shortLived, ...held];
    if (goNow.length)
      await trx
        .insertInto('erasure_archive')
        .values({ user_id: userId, erase_after: now, payload: '{}', object_keys: goNow })
        .execute();

    // What hangs off their records first (assessments do not cascade); the records take their
    // lines, revisions, export items, share events and showcase picks with them.
    if (recordIds.length) {
      // A team whose usage the stores counted with one of these sheets keeps what was recorded:
      // without the sheet it can no longer be worked out again (audit A17). No person in it. Each
      // team's own lock first, as the API's count of a team takes it, so no count of it at the same
      // moment sees the sheet gone and the team not yet kept.
      await sql`
        select pg_advisory_xact_lock(hashtext('usage:' || t.session_id || ':' || t.dish_id || ':' || t.team_no))
        from (select distinct session_id, dish_id, team_no from work_records
              where student_id = ${userId} and kind = 'food_production' and submitted_at is not null
              order by 1, 2, 3) t`.execute(trx);
      await sql`
        insert into kept_team_usage (session_id, dish_id, team_no)
        select distinct r.session_id, r.dish_id, r.team_no from work_records r
        where r.student_id = ${userId} and r.kind = 'food_production' and r.submitted_at is not null
          and exists (select 1 from stock_entries e
                      where e.kind = 'used' and e.session_id = r.session_id
                        and e.dish_id = r.dish_id and e.team_no = r.team_no)
        on conflict do nothing`.execute(trx);
      await trx.deleteFrom('assessments').where('record_id', 'in', recordIds).execute();
      await trx.deleteFrom('work_records').where('id', 'in', recordIds).execute();
    }
    // A staff member's name leaves the reviews they signed (the sign-off keeps its date).
    await trx
      .updateTable('assessments')
      .set({ signoff_name: ERASED_NAME })
      .where('assessor_id', '=', userId)
      .where('signoff_name', 'is not', null)
      .execute();
    // Their rights requests stay as the record that they asked and were answered (kind, dates,
    // status); what was written in them, which may name them, goes (review, 5 Dec 2026).
    await trx
      .updateTable('rights_requests')
      .set((eb) => ({
        details: ERASED_TEXT,
        resolution: eb.case().when('resolution', 'is', null).then(null).else(ERASED_TEXT).end(),
        // A data bundle goes with their other files (below); the request lets go of it first.
        bundle_status: eb.case().when('bundle_status', 'is', null).then(null).else('expired').end(),
        bundle_media_id: null,
        bundle_expires_at: null,
      }))
      .where('user_id', '=', userId)
      .execute();
    await trx.deleteFrom('attendance_entries').where('student_id', '=', userId).execute();
    await trx.deleteFrom('function_assignments').where('user_id', '=', userId).execute();
    // A planner's note naming them, by name or URN, is blanked through its one narrow function: the
    // updates are append-only for the app (audit A48). Before the tombstone takes their name.
    await sql`select erase_function_notes(${userId})`.execute(trx);
    // A staff member's name leaves the prospectus versions issued with it (audit A65), through its
    // one narrow function: versions are written once by the app. The paper keeps its date.
    await sql`select erase_function_version_names(${userId})`.execute(trx);
    await trx.deleteFrom('pdf_exports').where('user_id', '=', userId).execute();
    // The ledger is append-only for the app; erasure goes through its one narrow function. Before
    // the media: an entry may point at a parent-letter scan.
    await sql`select erase_consent_entries(${userId})`.execute(trx);
    if (media.length)
      await trx
        .deleteFrom('media')
        .where(
          'id',
          'in',
          media.map((m) => m.id),
        )
        .execute();
    // Their phone requests, and the staff notices of them (Phase 17d).
    const asked = await trx
      .deleteFrom('device_change_requests')
      .where('user_id', '=', userId)
      .returning('id')
      .execute();
    if (asked.length > 0)
      await trx
        .deleteFrom('notifications')
        .where('type', '=', 'device_change_requested')
        .where(
          'link',
          'in',
          asked.map((r) => `/phone-requests/${r.id}`),
        )
        .execute();
    await trx.deleteFrom('user_devices').where('user_id', '=', userId).execute();
    await trx.deleteFrom('push_subscriptions').where('user_id', '=', userId).execute();
    await trx.deleteFrom('auth_sessions').where('user_id', '=', userId).execute();
    await trx.deleteFrom('auth_accounts').where('user_id', '=', userId).execute();
    await trx.deleteFrom('auth_passkeys').where('user_id', '=', userId).execute();
    await trx.deleteFrom('auth_two_factors').where('user_id', '=', userId).execute();
    await trx.deleteFrom('auth_code_uses').where('user_id', '=', userId).execute();
    // Verifications name the person by address, or carry their id (a reset token).
    await trx
      .deleteFrom('auth_verifications')
      .where((eb) => eb.or([eb('identifier', '=', person.email), eb('value', '=', userId)]))
      .execute();
    await trx.deleteFrom('notifications').where('user_id', '=', userId).execute();
    await trx.deleteFrom('batch_members').where('user_id', '=', userId).execute();
    await trx.deleteFrom('user_roles').where('user_id', '=', userId).execute();
    await trx.deleteFrom('user_permission_grants').where('user_id', '=', userId).execute();
    // Gender, phone, a guardian's contact, blood group: nothing a hold needs.
    await trx.deleteFrom('user_profiles').where('user_id', '=', userId).execute();
    await trx.deleteFrom('invites').where('user_id', '=', userId).execute();
    await trx.deleteFrom('email_messages').where('user_id', '=', userId).execute();
    // The sign-in counter is keyed by a plain hash of the address: anyone with it could confirm
    // the person was here (review, 6 Dec 2026). Same hash as sign-in-guard's emailHash.
    await trx
      .deleteFrom('auth_sign_in_attempts')
      .where(
        'email_hash',
        '=',
        sql<Buffer>`sha256(convert_to(lower(btrim(${person.email})), 'UTF8'))`,
      )
      .execute();
    // The tombstone: no name, no address, nothing that says who it was.
    await trx
      .updateTable('users')
      .set({
        name: ERASED_NAME,
        email: `erased-${userId}@erased.invalid`,
        urn: null,
        date_of_birth: null,
        image: null,
        two_factor_enabled: false,
        status: 'erased',
        deletion_scheduled_for: null,
        retention_stage: 0,
        retention_warned_at: null,
        last_processed_at: now,
      })
      .where('id', '=', userId)
      .execute();
    await recordStatus(trx, {
      entityType: 'user',
      entityId: userId,
      from: 'deletion_pending',
      to: 'erased',
    });
    await writeAudit(trx, {
      actorKind: 'system',
      action: 'person.erased',
      entityType: 'user',
      entityId: userId,
      after: { holdDays },
    });
    return 'erased';
  });
}

export interface RetentionReport {
  erased: number;
  archivePurged: number;
  selfies: number;
  exports: number;
  /** Rights requests nearing their 90 days, the principal warned (PRIVACY.md section 6). */
  rightsWarned: number;
  /** Access-request bundles past their 7 days, their files removed. */
  bundles: number;
  /** Students warned that their records go a year after their course ended. */
  retentionWarned: number;
  /** Students whose records were due, handed to the erasure. */
  retentionDue: number;
}

/** One night's retention for the current college (PRIVACY.md section 7). */
export async function runRetention(deps: RetentionDeps, now: Date): Promise<RetentionReport> {
  const { db } = deps;
  const report: RetentionReport = {
    erased: 0,
    archivePurged: 0,
    selfies: 0,
    exports: 0,
    rightsWarned: 0,
    bundles: 0,
    retentionWarned: 0,
    retentionDue: 0,
  };
  // A failure on one person or file is kept and the night goes on (review, 6 Dec 2026).
  const failures: unknown[] = [];
  const keepGoing = async (step: () => Promise<void>) => {
    try {
      await step();
    } catch (error) {
      failures.push(error);
    }
  };
  // First: the 90-day warnings must not wait on a file the night cannot remove (review, 5 Dec 2026).
  report.rightsWarned = await rightsNightly(db, now);

  // A year after their course ended (PRIVACY.md section 7): warned, and when due, erased below.
  const tenantId = currentTenantId();
  if (tenantId) {
    const courseEnd = await courseEndNightly(deps, tenantId, now);
    report.retentionWarned = courseEnd.warned;
    report.retentionDue = courseEnd.due;
  }

  // Deletions whose grace has ended (J12.3).
  const due = await db
    .selectFrom('users')
    .select('id')
    .where('status', '=', 'deletion_pending')
    .where('deletion_scheduled_for', '<=', now)
    .execute();
  for (const person of due)
    await keepGoing(async () => {
      if ((await erasePerson(deps, person.id, now)) === 'erased') report.erased += 1;
    });

  // The archive, when its time comes: the files first, then the row, audited.
  const archived = await db
    .selectFrom('erasure_archive')
    .select(['id', 'user_id', 'object_keys'])
    .where('erase_after', '<=', now)
    .execute();
  for (const row of archived)
    await keepGoing(async () => {
      await removeFiles(deps.storage, row.object_keys);
      await db.transaction().execute(async (trx) => {
        await trx.deleteFrom('erasure_archive').where('id', '=', row.id).execute();
        await writeAudit(trx, {
          actorKind: 'system',
          action: 'person.archive_purged',
          entityType: 'user',
          entityId: row.user_id,
          after: { files: row.object_keys.length },
        });
      });
      report.archivePurged += 1;
    });

  // The college's own day, as the API counts it (collegeToday): the night runs at 03:00 in India,
  // still yesterday in UTC (audit A99).
  const { timezone } = await db.selectFrom('tenants').select('timezone').executeTakeFirstOrThrow();
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: timezone }).format(now);

  // Profile photos whose consent no longer holds (an 18th birthday on a parent's letter alone, a
  // corrected date of birth, a withdrawal that raced an upload): they stopped showing at once, and
  // are due now, for the purge below (PRIVACY.md section 7).
  const shownPhotos = await db
    .selectFrom('media')
    .innerJoin('users', 'users.id', 'media.owner_user_id')
    .select(['media.id', 'media.owner_user_id', 'users.minor_until'])
    .where('media.kind', '=', 'profile_photo')
    .where('media.status', '=', 'ready')
    .execute();
  if (shownPhotos.length > 0) {
    const owners = [
      ...new Set(shownPhotos.flatMap((p) => (p.owner_user_id ? [p.owner_user_id] : []))),
    ];
    // Each owner's newest entry from themselves and from a parent: all purposeState reads.
    const entries = await db
      .selectFrom('consent_entries')
      .distinctOn(['user_id', 'given_by'])
      .select(['user_id', 'action', 'given_by'])
      .where('purpose_key', '=', 'profile_photo')
      .where('user_id', 'in', owners)
      .orderBy('user_id')
      .orderBy('given_by')
      .orderBy('created_at', 'desc')
      .orderBy('id', 'desc')
      .execute();
    const letterNeeded = await setting(db, 'privacy.minor_parent_letter');
    for (const photo of shownPhotos) {
      const minor = letterNeeded && photo.minor_until !== null && photo.minor_until > today;
      const mine = entries.filter((e) => e.user_id === photo.owner_user_id);
      if (purposeState(mine, minor).on) continue;
      await keepGoing(async () => {
        await db.transaction().execute(async (trx) => {
          await trx
            .updateTable('media')
            .set({ status: 'deleted', delete_after: now })
            .where('id', '=', photo.id)
            .execute();
          await recordStatus(trx, {
            entityType: 'media',
            entityId: photo.id,
            from: 'ready',
            to: 'deleted',
            reason: 'consent no longer holds',
          });
        });
      });
    }
  }

  // Selfies after their 7 days, or at once after consent was withdrawn, profile photos whose
  // consent was withdrawn, and a college's replaced or half-saved logos: the file, then the row.
  const selfies = await db
    .selectFrom('media')
    .select(['id', 'object_key'])
    .where('kind', 'in', ['selfie', 'profile_photo', 'tenant_logo'])
    .where('delete_after', '<=', now)
    .execute();
  for (const selfie of selfies)
    await keepGoing(async () => {
      await removeFiles(deps.storage, [selfie.object_key]);
      await db.deleteFrom('media').where('id', '=', selfie.id).execute();
      report.selfies += 1;
    });

  // Journal files past their 30 days: the file goes; the export can be made again.
  const exports = await db
    .selectFrom('pdf_exports as e')
    .innerJoin('media as m', 'm.id', 'e.media_id')
    .select(['e.id', 'm.id as mediaId', 'm.object_key'])
    .where('e.expires_at', '<=', now)
    .execute();
  for (const row of exports)
    await keepGoing(async () => {
      await removeFiles(deps.storage, [row.object_key]);
      await db.transaction().execute(async (trx) => {
        await trx
          .updateTable('pdf_exports')
          .set({ status: 'expired', media_id: null })
          .where('id', '=', row.id)
          // Made again since it was listed: the new file stays.
          .where('media_id', '=', row.mediaId)
          .execute();
        await trx.deleteFrom('media').where('id', '=', row.mediaId).execute();
      });
      report.exports += 1;
    });

  // A journal or bundle file no export or request points to any more, past its day: one made
  // again after it expired, before this sweep found it (audit A34). The file, then the row.
  const orphans = await db
    .selectFrom('media as m')
    .select(['m.id', 'm.object_key'])
    .where('m.kind', 'in', ['pdf_export', 'data_export'])
    .where('m.delete_after', '<=', now)
    .where((eb) =>
      eb.not(
        eb.or([
          eb.exists(
            eb.selectFrom('pdf_exports as e').select('e.id').whereRef('e.media_id', '=', 'm.id'),
          ),
          eb.exists(
            eb
              .selectFrom('rights_requests as r')
              .select('r.id')
              .whereRef('r.bundle_media_id', '=', 'm.id'),
          ),
        ]),
      ),
    )
    .execute();
  for (const orphan of orphans)
    await keepGoing(async () => {
      await removeFiles(deps.storage, [orphan.object_key]);
      await db.deleteFrom('media').where('id', '=', orphan.id).execute();
      report.exports += 1;
    });

  // Short-lived rows (PRIVACY.md section 7, DATA_MODEL.md section 8).
  const ago = (days: number) => new Date(now.getTime() - days * DAY);
  await db.deleteFrom('ai_cache').where('expires_at', '<=', now).execute();
  await db.deleteFrom('auth_verifications').where('expires_at', '<=', now).execute();
  await db.deleteFrom('email_messages').where('created_at', '<=', ago(90)).execute();
  await db.deleteFrom('auth_sessions').where('expires_at', '<=', ago(30)).execute();
  // Spent authenticator codes matter for 90 seconds; a day covers any clock.
  await db.deleteFrom('auth_code_uses').where('used_at', '<=', ago(1)).execute();
  // A failed sign-in counts for a day after the last failure or lock.
  await db
    .deleteFrom('auth_sign_in_attempts')
    .where(
      sql<boolean>`greatest(window_started_at, coalesce(locked_until, window_started_at)) <= ${ago(1)}`,
    )
    .execute();
  // A year: notices, announcements with their copies, shares; AI use 13 months (the monthly
  // budget reads the current month only).
  await db.deleteFrom('notifications').where('created_at', '<=', ago(365)).execute();
  await db
    .deleteFrom('notifications')
    .where((eb) =>
      eb(
        'source_announcement_id',
        'in',
        eb.selectFrom('announcements').select('id').where('published_at', '<=', ago(365)),
      ),
    )
    .execute();
  await db.deleteFrom('announcements').where('published_at', '<=', ago(365)).execute();
  await db.deleteFrom('share_events').where('created_at', '<=', ago(365)).execute();
  await db.deleteFrom('ai_usage').where('created_at', '<=', ago(395)).execute();
  // The date of birth only says who is a minor; at 18 it says nothing more (PRIVACY.md 5.6).
  await db
    .updateTable('users')
    .set({ date_of_birth: null })
    .where('minor_until', '<=', today)
    .execute();
  await db
    .deleteFrom('invites')
    .where((eb) => eb.or([eb('used_at', '<=', ago(30)), eb('expires_at', '<=', ago(30))]))
    .execute();
  await db
    .deleteFrom('pdf_exports')
    .where('created_at', '<=', ago(365))
    .where('media_id', 'is', null)
    .execute();
  // A year on: who ran a catalogue import; an ingredient request settled, or open and used by no
  // record (the lines that used one keep their own text).
  await db.deleteFrom('import_runs').where('created_at', '<=', ago(365)).execute();
  await db
    .deleteFrom('ingredient_requests')
    .where((eb) =>
      eb.or([
        eb('resolved_at', '<=', ago(365)),
        eb.and([
          eb('status', '=', 'open'),
          eb('created_at', '<=', ago(365)),
          eb.not(
            eb.exists(
              eb
                .selectFrom('record_ingredient_lines as l')
                .select('l.id')
                .whereRef('l.request_id', '=', 'ingredient_requests.id'),
            ),
          ),
        ]),
      ]),
    )
    .execute();
  // Windows past their time lose their secret even on a day nobody takes attendance.
  await db
    .updateTable('attendance_windows')
    .set((eb) => ({ closed_at: eb.ref('closes_at'), secret_encrypted: null }))
    .where('closed_at', 'is', null)
    .where('closes_at', '<=', now)
    .execute();
  // Last: without storage it throws, and nothing above waits on it.
  await keepGoing(async () => {
    report.bundles = await expireBundles(deps, now);
  });
  // The first failure fails the night for this college, once everything else has run.
  // Every failure is reported, not only the first: an erasure that keeps failing is a legal duty
  // missed, and must not hide behind storage being down (review, 6 Dec 2026).
  if (failures.length === 1) throw failures[0];
  if (failures.length > 1)
    throw new AggregateError(
      failures,
      `${failures.length} steps of the night failed; the first: ${failures[0] instanceof Error ? failures[0].message : 'error'}`,
    );
  return report;
}

/** Every college to run through, suspended ones too: ids only. */
export async function collegeIds(db: Db): Promise<string[]> {
  const rows = await sql<{ id: string }>`select college_ids() as id`.execute(db);
  return rows.rows.map((r) => r.id);
}
