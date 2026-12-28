// Attendance by a rotating QR code (J6, SPEC D15). A student sets up one phone: a key made on the
// phone that cannot leave it. The professor opens a window for a session; their screen shows a code
// that changes every 5 seconds. The student's app scans it and signs the scan with the phone's key;
// the server checks the code by its own clock, the phone, and that the student is in the class, and
// marks them present. The professor's roster updates live. Options (the college's settings): a recent
// fingerprint, face or screen-lock check, a location check that keeps only inside or outside, and a
// selfie for students who consent. A professor corrects an entry by hand with a reason.
import {
  createHash,
  createHmac,
  createPublicKey,
  randomBytes,
  timingSafeEqual,
  verify,
} from 'node:crypto';
import { STRONG_AUTH_WINDOW_MS } from '@praxis/auth';
import {
  recordStatus,
  seal,
  sealingKey,
  setSettings,
  setting,
  sql,
  unseal,
  writeAudit,
  type Db,
} from '@praxis/db';
import {
  ATTENDANCE_STATUS,
  can,
  codeMatches,
  parsePoster,
  parseQr,
  SESSION_STATUS,
  setResourceRule,
  attendanceCode,
  STEP_SECONDS,
  stepAt,
  uuidv7,
  type AttendanceStatus,
  type RequestUser,
} from '@praxis/shared';
import { cleanJpeg, keyFor, type Storage } from '@praxis/storage';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { HttpError, type Router } from '../routes.ts';
import { privacyState } from './privacy.ts';
import { batchMembers, labNow, todayIn, zoneFor } from './sessions.ts';

setResourceRule(
  'attendance.manage',
  (user, batch) =>
    user.permissions.has('academic.manage') ||
    (Array.isArray(batch.facultyIds) && batch.facultyIds.includes(user.id)),
);

const IdParams = z.object({ id: z.uuid() });
const ROSTER_EVERY_MS = 2000;
/**
 * Live rosters one person may hold open at once, in this process: each reads the database every
 * 2 seconds, so a reconnect loop or a stolen cookie must not open hundreds (audit A39). A new one
 * past this ends the oldest. Two screens of the same lab still fit.
 */
const STREAMS_PER_PERSON = 4;
// shortcut: counted in this process only; one API process per environment today.
const liveStreams = new Map<string, AbortController[]>();
const SELFIE_PIXELS = 4_000_000;
const SCANS_PER_MINUTE = 10;
const SELFIE_DAYS = 7;
const REBOUND_DAYS = 7;
/** A phone set up this recently is marked on the roster with its date (audit A31). */
const NEW_DEVICE_DAYS = 14;
const notFound = () => new HttpError(404, 'not_found', 'There is no such session.');
const noSelfie = () => new HttpError(404, 'not_found', 'There is no selfie for this entry.');
const refuse = (status: number, code: string, message: string) =>
  new HttpError(status, code, message);

export const PublicKey = z.object({
  kty: z.literal('EC'),
  crv: z.literal('P-256'),
  x: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  y: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
});
const base64url = (bytes: Buffer) => bytes.toString('base64url');
/** RFC 7638: the key's thumbprint, the same on the phone and here. */
export const thumbprint = (key: z.infer<typeof PublicKey>) =>
  base64url(
    createHash('sha256')
      .update(JSON.stringify({ crv: key.crv, kty: key.kty, x: key.x, y: key.y }))
      .digest(),
  );

/** The key that seals window secrets at rest (ADR-0008). The PC falls back to AUTH_SECRET. */
export const windowKey = (env: { AUTH_SECRET: string; DATA_ENCRYPTION_KEY?: string | undefined }) =>
  sealingKey(env, 'attendance-window-secret');

/** The window's secret, or null. One sealed under an earlier key (a rotated DATA_ENCRYPTION_KEY)
 * cannot be opened: the window is closed, so it can be opened again and blocks nothing else. */
// A lab's screen (Phase 15g): its one-time pairing code and its token, both kept hashed.
const PAIR_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const PAIR_MINUTES = 15;
/** Wrong codes tried in a college while a pairing code waits, before it is locked (audit A57). */
const PAIR_FAILURES = 1000;
/** Wrong codes one address may try in 15 minutes: alone it cannot lock a code (review of A57). */
const PAIR_WRONG_PER_ADDRESS = 50;
const PAIR_WRONG_MS = 15 * 60_000;
const hashOf = (text: string) => createHash('sha256').update(text).digest();
/** 8 letters and digits, none that read alike (0 and O, 1 and I and L). */
function pairCode(): string {
  // Rejection keeps each letter equally likely: 248 is the largest multiple of 31 below 256.
  let out = '';
  while (out.length < 8)
    for (const b of randomBytes(16))
      if (b < 248 && out.length < 8) out += PAIR_ALPHABET[b % PAIR_ALPHABET.length];
  return out;
}
const labCookie = (secure: boolean) => (secure ? '__Host-praxis.lab' : 'praxis.lab');
/** The lab screen's token from the request's cookies: on https only the __Host- one. */
function labToken(cookie: string | undefined, secure: boolean): string | null {
  for (const part of (cookie ?? '').split(';')) {
    const [name = '', ...rest] = part.trim().split('=');
    if (name === labCookie(secure)) return rest.join('=') || null;
  }
  return null;
}
const notPaired = () => new HttpError(401, 'not_paired', 'This screen is not paired with a lab.');
/** A new token a minute; the one before it still works this long, for a request on its way. */
const ROTATE_MS = 60_000;
const GRACE_MS = 30_000;
/** Replaced tokens and offers remembered, to know a copied cookie when it comes back. */
const SPENT_KEPT = 50;
/** How often the current token's use is written down, and how long unused it counts as quiet. */
const USED_EVERY_MS = 15_000;
const QUIET_MS = 90_000;
const screenInUse = () =>
  new HttpError(
    409,
    'screen_in_use',
    'This screen is showing on another device. It carries on here once that one stops.',
  );
const SWITCHED_OFF = {
  revoked_at: sql<Date>`now()`,
  token_hash: null,
  prev_token_hash: null,
  next_token_hash: null,
  next_offered_at: null,
  spent_token_hashes: sql<Buffer[]>`'{}'`,
};

const screenRow = (r: {
  id: string;
  name: string;
  paired_at: Date | null;
  pair_expires_at: Date | null;
  last_seen_at: Date | null;
  revoked_at: Date | null;
}) => ({
  id: r.id,
  name: r.name,
  paired: r.paired_at !== null,
  pairExpiresAt: r.pair_expires_at?.toISOString() ?? null,
  lastSeenAt: r.last_seen_at?.toISOString() ?? null,
  revoked: r.revoked_at !== null,
});

async function secretOf(
  db: Db,
  key: Buffer,
  w: { id: string; secret_encrypted: Buffer | null },
): Promise<Buffer | null> {
  if (!w.secret_encrypted) return null;
  try {
    return unseal(key, w.id, w.secret_encrypted);
  } catch {
    await db
      .updateTable('attendance_windows')
      .set({ closed_at: new Date(), secret_encrypted: null })
      .where('id', '=', w.id)
      .execute();
    return null;
  }
}

/** Clears the secret of every window past its time, so it lives no longer than the window. */
async function closeExpired(db: Db): Promise<void> {
  await db
    .updateTable('attendance_windows')
    .set((eb) => ({ closed_at: eb.ref('closes_at'), secret_encrypted: null }))
    .where('closed_at', 'is', null)
    .where('closes_at', '<=', new Date())
    .execute();
}

// shortcut: counts in this process only; one API process per environment today. Move to Postgres
// or Valkey with a second API instance (ARCHITECTURE.md scale path).
const scans = new Map<string, { start: number; count: number }>();
/** SECURITY.md section 6: 10 scans a minute per student, however many sessions they sign in. */
function scanAllowed(key: string, now: number): boolean {
  const seen = scans.get(key);
  if (!seen || now - seen.start >= 60_000) {
    if (scans.size > 10_000) scans.clear();
    scans.set(key, { start: now, count: 1 });
    return true;
  }
  seen.count += 1;
  return seen.count <= SCANS_PER_MINUTE;
}

const rad = (d: number) => (d * Math.PI) / 180;

/** Metres between two points on the Earth. */
function distance(a: { latitude: number; longitude: number }, b: typeof a): number {
  const dLat = rad(b.latitude - a.latitude);
  const dLon = rad(b.longitude - a.longitude);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(dLon / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.sqrt(h));
}

const Options = z.object({
  userVerification: z.boolean().default(false),
  location: z.boolean().default(false),
  selfie: z.boolean().default(false),
});

/** A session as attendance needs it, and the right to manage it (J6, batch scope). */
async function sessionFor(db: Db, user: RequestUser, id: string) {
  const session = await db
    .selectFrom('activity_sessions as s')
    .innerJoin('batches as b', 'b.id', 's.batch_id')
    .select([
      's.id',
      's.kind',
      's.batch_id',
      's.scheduled_on',
      's.starts_at',
      's.lab_id',
      'b.name as batch_name',
    ])
    .where('s.id', '=', id)
    // A cancelled session is not found by anyone, here as in the sessions module.
    .where('s.status', '!=', SESSION_STATUS.archived)
    .executeTakeFirst();
  if (!session) throw notFound();
  const members = await batchMembers(db, session.batch_id);
  if (!can(user, 'attendance.manage', { facultyIds: members.facultyIds })) throw notFound();
  // Its students are those in the batch on its day, as the dashboard counts them: one moved out
  // since can still be corrected, one who joined since is not on an old roster (audit A26).
  // One moved out on the day itself stays on the roster of a practical they were marked in.
  const students = await db
    .selectFrom('batch_members')
    .select('user_id')
    .distinct()
    .where('batch_id', '=', session.batch_id)
    .where('member_kind', '=', 'student')
    .where('joined_on', '<=', session.scheduled_on)
    .where((eb) =>
      eb.or([
        eb('left_on', 'is', null),
        eb('left_on', '>', session.scheduled_on),
        eb.and([
          eb('left_on', '=', session.scheduled_on),
          eb.exists(
            eb
              .selectFrom('attendance_entries as e')
              .select('e.id')
              .where('e.session_id', '=', session.id)
              .whereRef('e.student_id', '=', 'batch_members.user_id'),
          ),
        ]),
      ]),
    )
    .execute();
  return {
    ...session,
    members: { facultyIds: members.facultyIds, studentIds: students.map((s) => s.user_id) },
  };
}

const WindowView = z.object({
  id: z.string(),
  sessionId: z.string(),
  /** For the professor's screen to make the codes; base64url. */
  secret: z.string(),
  stepSeconds: z.number(),
  serverTime: z.number(),
  closesAt: z.string(),
  options: Options,
});

function windowView(
  w: {
    id: string;
    session_id: string;
    step_seconds: number;
    closes_at: Date;
    options: unknown;
  },
  secret: Buffer,
): z.input<typeof WindowView> {
  return {
    id: w.id,
    sessionId: w.session_id,
    secret: base64url(secret),
    stepSeconds: w.step_seconds,
    serverTime: Date.now(),
    closesAt: w.closes_at.toISOString(),
    options: Options.parse(w.options ?? {}),
  };
}

const EntryView = z.object({
  id: z.string(),
  studentId: z.string(),
  status: z.string(),
  method: z.string(),
  markedAt: z.string(),
  flags: z.array(z.string()),
  isUserVerified: z.boolean(),
  locationResult: z.string().nullable(),
  hasSelfie: z.boolean(),
  correctionReason: z.string().nullable(),
});

async function entriesOf(db: Db, sessionId: string): Promise<z.input<typeof EntryView>[]> {
  const rows = await db
    .selectFrom('attendance_entries')
    .selectAll()
    .where('session_id', '=', sessionId)
    .execute();
  return rows.map((e) => ({
    id: e.id,
    studentId: e.student_id,
    status: e.status,
    method: e.method,
    markedAt: e.marked_at.toISOString(),
    flags: e.flags,
    isUserVerified: e.is_user_verified,
    locationResult: e.location_result,
    hasSelfie: e.selfie_media_id !== null,
    correctionReason: e.correction_reason,
  }));
}

/** A poster opens a practical's attendance 15 minutes before its start; 15 after it, scans are late. */
const POSTER_EARLY_MS = 15 * 60_000;
const POSTER_LATE_MS = 15 * 60_000;
const opens = (r: { starts_at: Date }) => r.starts_at.getTime() - POSTER_EARLY_MS;
/**
 * A poster's code never changes, so a poster scan signs a moment the server gave (review): the
 * phone's signature is good for 2 minutes, for this student only, and cannot be kept and replayed.
 */
const CHALLENGE_MS = 2 * 60_000;
const challengeProof = (key: Buffer, user: { tenantId: string; id: string }, at: number) =>
  createHmac('sha256', key)
    .update(`poster-scan|${user.tenantId}|${user.id}|${at}`)
    .digest('base64url');

/**
 * The practical a scan of a lab's poster is for (ADR-0027): this student's, in that lab, today,
 * from 15 minutes before its start until its end; of two that follow each other, the one whose
 * start is nearest. Present until 15 minutes after the start, late after that. Refused with a plain
 * reason: the poster replaced, another class's, too early, closed by hand, or none now.
 */
async function posterTarget(db: Db, userId: string, code: string, zone: string, now: number) {
  const lab = await db
    .selectFrom('labs')
    .select(['id', 'name', 'status'])
    .where('poster_code', '=', code)
    .executeTakeFirst();
  if (!lab || lab.status !== 'active')
    throw refuse(
      404,
      'unknown_poster',
      'This poster is no longer in use. Scan the new one in the lab, or ask your professor.',
    );
  const today = await db
    .selectFrom('activity_sessions as s')
    .select([
      's.id',
      's.starts_at',
      sql<Date>`coalesce(s.ends_at, s.starts_at + make_interval(mins => s.upload_window_minutes::int))`.as(
        'ends_at',
      ),
      (eb) =>
        eb
          .exists(
            eb
              .selectFrom('batch_members as m')
              .select('m.user_id')
              .whereRef('m.batch_id', '=', 's.batch_id')
              .where('m.user_id', '=', userId)
              .where('m.member_kind', '=', 'student')
              .where('m.left_on', 'is', null),
          )
          .as('mine'),
    ])
    .where('s.lab_id', '=', lab.id)
    .where('s.status', '!=', SESSION_STATUS.archived)
    .where('s.published_at', '<=', sql<Date>`now()`)
    .where('s.scheduled_on', '=', todayIn(zone))
    .execute();
  const isOpen = (r: { starts_at: Date; ends_at: Date }) =>
    now >= opens(r) && now < r.ends_at.getTime();
  const mine = today.filter((r) => r.mine);
  const session = mine
    .filter(isOpen)
    .toSorted(
      (x, y) => Math.abs(now - x.starts_at.getTime()) - Math.abs(now - y.starts_at.getTime()),
    )[0];
  if (!session) {
    const later = mine
      .filter((r) => opens(r) > now)
      .toSorted((x, y) => x.starts_at.getTime() - y.starts_at.getTime())[0];
    if (later) {
      const time = new Date(opens(later)).toLocaleTimeString('en-IN', {
        hour: 'numeric',
        minute: '2-digit',
        timeZone: zone,
      });
      throw refuse(
        409,
        'too_early',
        `Attendance for your practical in ${lab.name} opens at ${time}.`,
      );
    }
    if (today.some((r) => !r.mine && isOpen(r)))
      throw refuse(403, 'not_in_class', `The practical in ${lab.name} now is for another class.`);
    throw refuse(404, 'no_practical', `You have no practical in ${lab.name} now.`);
  }
  // Closed by the professor's hand (not by its own time): the poster does not open it again.
  // The latest window decides: closed early by the professor and not opened again (review).
  const latest = await db
    .selectFrom('attendance_windows')
    .select(['closed_at', 'closes_at'])
    .where('session_id', '=', session.id)
    .orderBy('opened_at', 'desc')
    .executeTakeFirst();
  if (latest?.closed_at && latest.closed_at < latest.closes_at)
    throw refuse(409, 'closed', 'Attendance for this class is closed.');
  const [userVerification, location, selfie] = await Promise.all([
    setting(db, 'attendance.user_verification'),
    setting(db, 'attendance.location'),
    setting(db, 'attendance.selfie'),
  ]);
  return {
    sessionId: session.id,
    windowId: null,
    status:
      now <= session.starts_at.getTime() + POSTER_LATE_MS
        ? ATTENDANCE_STATUS.present
        : ATTENDANCE_STATUS.late,
    method: 'poster' as const,
    options: Options.parse({ userVerification, location, selfie }),
  };
}

/**
 * Closes a student's open phone request once their phone changed another way (set up after a
 * release, or released): its staff notices are marked read. In the caller's transaction.
 */
export async function closePhoneRequest(trx: Db, studentId: string): Promise<void> {
  const closed = await trx
    .updateTable('device_change_requests')
    .set({ status: 'replaced', decided_at: new Date() })
    .where('user_id', '=', studentId)
    .where('status', '=', 'pending')
    .returning('id')
    .execute();
  if (closed.length > 0)
    await trx
      .updateTable('notifications')
      .set({ read_at: new Date() })
      .where('type', '=', 'device_change_requested')
      .where(
        'link',
        'in',
        closed.map((r) => `/phone-requests/${r.id}`),
      )
      .where('read_at', 'is', null)
      .execute();
}

/** A student's attendance phone is the principal's, or a professor's of one of their batches. */
export async function mayManagePhone(db: Db, user: RequestUser, studentId: string) {
  if (user.permissions.has('academic.manage') && user.permissions.has('attendance.manage'))
    return true;
  const batches = await db
    .selectFrom('batch_members')
    .select('batch_id')
    .where('user_id', '=', studentId)
    .where('member_kind', '=', 'student')
    .where('left_on', 'is', null)
    .execute();
  for (const b of batches)
    if (
      can(user, 'attendance.manage', {
        facultyIds: (await batchMembers(db, b.batch_id)).facultyIds,
      })
    )
      return true;
  return false;
}

export function registerAttendance(
  router: Router,
  db: Db,
  storage: Storage | undefined,
  key: Buffer,
  /** Served over https (dev and prod): a lab screen's cookie is then __Host- only. */
  secureCookies = false,
  /** The caller's address as the app reads it (Cloudflare's header behind the tunnel). */
  clientIp: (req: FastifyRequest) => string = (req) => req.ip,
): void {
  // The principal's attendance settings (J6, SPEC D15): how long a window stays open, and the
  // three options a scan is checked against. The location check needs the college's place.
  // What is stored, as it is: the answer is never refused for a value set before these rules.
  const StoredAttendanceSettings = z.object({
    windowMinutes: z.number(),
    autoMinutes: z.number(),
    userVerification: z.boolean(),
    location: z.boolean(),
    latitude: z.number(),
    longitude: z.number(),
    radiusM: z.number(),
    selfie: z.boolean(),
  });
  const AttendanceSettings = z
    .object({
      windowMinutes: z.number().int().min(1).max(120),
      /** Phase 15g; left out (a screen from before), it stays as it is. */
      autoMinutes: z.number().int().min(0).max(60).optional(),
      userVerification: z.boolean(),
      location: z.boolean(),
      latitude: z.number().min(-90).max(90),
      longitude: z.number().min(-180).max(180),
      radiusM: z.number().int().min(0).max(5000),
      selfie: z.boolean(),
    })
    .superRefine((s, ctx) => {
      if (!s.location) return;
      if (s.radiusM < 50)
        ctx.addIssue({ code: 'custom', path: ['radiusM'], message: 'At least 50 metres.' });
      if (s.latitude === 0 && s.longitude === 0)
        ctx.addIssue({ code: 'custom', path: ['latitude'], message: "Set the college's place." });
    });
  const readSettings = async () => {
    const [
      windowMinutes,
      autoMinutes,
      userVerification,
      location,
      latitude,
      longitude,
      radiusM,
      selfie,
    ] = await Promise.all([
      setting(db, 'attendance.window_minutes'),
      setting(db, 'attendance.auto_minutes'),
      setting(db, 'attendance.user_verification'),
      setting(db, 'attendance.location'),
      setting(db, 'attendance.latitude'),
      setting(db, 'attendance.longitude'),
      setting(db, 'attendance.radius_m'),
      setting(db, 'attendance.selfie'),
    ]);
    return {
      windowMinutes,
      autoMinutes,
      userVerification,
      location,
      latitude,
      longitude,
      radiusM,
      selfie,
    };
  };
  router.guarded({
    method: 'GET',
    url: '/api/settings/attendance',
    permission: 'settings.manage',
    response: StoredAttendanceSettings,
    handler: () => readSettings(),
  });
  router.guarded({
    method: 'PUT',
    url: '/api/settings/attendance',
    permission: 'settings.manage',
    body: AttendanceSettings,
    response: StoredAttendanceSettings,
    handler: async ({ user, body, req }) => {
      const before = await readSettings();
      // Four decimals (about 11 metres): enough for a check of 50 metres or more, and not a
      // person's exact spot if the button was pressed away from the college. The audit entry
      // holds the same.
      const saved = {
        ...body,
        autoMinutes: body.autoMinutes ?? before.autoMinutes,
        latitude: Math.round(body.latitude * 1e4) / 1e4,
        longitude: Math.round(body.longitude * 1e4) / 1e4,
      };
      await db.transaction().execute(async (trx) => {
        await setSettings(trx, user.id, {
          'attendance.window_minutes': saved.windowMinutes,
          'attendance.auto_minutes': saved.autoMinutes,
          'attendance.user_verification': saved.userVerification,
          'attendance.location': saved.location,
          'attendance.latitude': saved.latitude,
          'attendance.longitude': saved.longitude,
          'attendance.radius_m': saved.radiusM,
          'attendance.selfie': saved.selfie,
        });
        await writeAudit(trx, {
          actorId: user.id,
          action: 'settings.attendance_changed',
          entityType: 'tenant_settings',
          before,
          after: saved,
          requestId: req.id,
        });
      });
      return readSettings();
    },
  });

  // The student's phone (J6.4): whether this account has one set up, and whether it is this one.
  router.guarded({
    method: 'GET',
    url: '/api/attendance/device',
    permission: 'attendance.scan',
    response: z.object({
      bound: z.boolean(),
      thumbprint: z.string().nullable(),
      boundAt: z.string().nullable(),
      userVerification: z.boolean(),
      verifiedRecently: z.boolean(),
      /** What the college asks for at a scan, so the phone asks only when it is needed. */
      location: z.boolean(),
      selfie: z.boolean(),
      /** The thumbprint of the phone this student asked to change to, while it waits (17d). */
      requestedThumbprint: z.string().nullable(),
    }),
    handler: async ({ user }) => {
      const [device, requested] = await Promise.all([
        db
          .selectFrom('user_devices')
          .select(['key_thumbprint', 'bound_at'])
          .where('user_id', '=', user.id)
          .where('revoked_at', 'is', null)
          .executeTakeFirst(),
        db
          .selectFrom('device_change_requests')
          .select('key_thumbprint')
          .where('user_id', '=', user.id)
          .where('status', '=', 'pending')
          .executeTakeFirst(),
      ]);
      return {
        bound: !!device,
        thumbprint: device?.key_thumbprint ?? null,
        boundAt: device?.bound_at.toISOString() ?? null,
        userVerification: await setting(db, 'attendance.user_verification'),
        location: await setting(db, 'attendance.location'),
        selfie: await setting(db, 'attendance.selfie'),
        verifiedRecently:
          !!user.passkeyAuthAt && Date.now() - user.passkeyAuthAt.getTime() < STRONG_AUTH_WINDOW_MS,
        requestedThumbprint: requested?.key_thumbprint ?? null,
      };
    },
  });

  // Sets up this phone for the student. One phone per student and one student per phone; a second
  // phone needs the first released by a professor or the principal.
  router.guarded({
    method: 'POST',
    url: '/api/attendance/device',
    permission: 'attendance.scan',
    rateLimit: { max: 10, timeWindow: '1 hour', per: 'session' },
    body: z.object({ publicKey: PublicKey }),
    response: z.object({ thumbprint: z.string(), boundAt: z.string() }),
    handler: async ({ user, body, req }) => {
      try {
        createPublicKey({ key: body.publicKey, format: 'jwk' });
      } catch {
        throw new HttpError(400, 'invalid_request', 'This is not a usable key.');
      }
      const print = thumbprint(body.publicKey);
      return db.transaction().execute(async (trx) => {
        const mine = await trx
          .selectFrom('user_devices')
          .select(['key_thumbprint', 'bound_at'])
          .where('user_id', '=', user.id)
          .where('revoked_at', 'is', null)
          .forUpdate()
          .executeTakeFirst();
        if (mine?.key_thumbprint === print)
          return { thumbprint: print, boundAt: mine.bound_at.toISOString() };
        if (mine)
          throw refuse(
            409,
            'already_bound',
            'Your account is set up on another phone. Ask your professor to release it first.',
          );
        const taken = await trx
          .selectFrom('user_devices')
          .select('id')
          .where('key_thumbprint', '=', print)
          .where('revoked_at', 'is', null)
          .executeTakeFirst();
        if (taken) throw refuse(409, 'device_taken', 'This phone is set up for another student.');
        const row = await trx
          .insertInto('user_devices')
          .values({
            user_id: user.id,
            public_key: JSON.stringify(body.publicKey),
            key_thumbprint: print,
          })
          .returning(['id', 'bound_at'])
          .executeTakeFirstOrThrow();
        await closePhoneRequest(trx, user.id);
        await writeAudit(trx, {
          actorId: user.id,
          action: 'device.bound',
          entityType: 'user_device',
          entityId: row.id,
          requestId: req.id,
        });
        return { thumbprint: print, boundAt: row.bound_at.toISOString() };
      });
    },
  });

  // Releases a student's phone (a lost or new one), so they can set up another. Audited.
  router.guarded({
    method: 'POST',
    url: '/api/people/:id/device/release',
    permission: 'attendance.manage',
    params: IdParams,
    body: z.object({ reason: z.string().trim().min(3).max(500) }),
    response: z.object({ released: z.boolean() }),
    handler: async ({ user, params, body, req }) => {
      if (!(await mayManagePhone(db, user, params.id)))
        throw new HttpError(404, 'not_found', 'There is no such student.');
      return db.transaction().execute(async (trx) => {
        const released = await trx
          .updateTable('user_devices')
          .set({ revoked_at: new Date(), revoked_by: user.id })
          .where('user_id', '=', params.id)
          .where('revoked_at', 'is', null)
          .returning('id')
          .executeTakeFirst();
        await closePhoneRequest(trx, params.id);
        if (released)
          await writeAudit(trx, {
            actorId: user.id,
            action: 'device.released',
            entityType: 'user_device',
            entityId: released.id,
            after: { reason: body.reason },
            requestId: req.id,
          });
        return { released: !!released };
      });
    },
  });

  /**
   * Opens the session's window (J6.1), or gives back the one already open. Around the start
   * (Phase 15g) a window stays open until the set time after it, or for its own minutes if that is
   * later; at any other time, for its own minutes. "auto" is a screen opening it by itself: only
   * around the start by the server's clock, and only once, so a window closed early stays closed.
   */
  async function openFor(
    /** Null when a lab's own screen opens it: the window then names the screen (ADR-0026). */
    user: { id: string } | null,
    session: { id: string; starts_at: Date },
    requestId: string,
    auto: boolean,
    labScreenId?: string,
  ) {
    // A window past its time is closed before a new one opens.
    await closeExpired(db);
    const open = await db
      .selectFrom('attendance_windows')
      .selectAll()
      .where('session_id', '=', session.id)
      .where('closed_at', 'is', null)
      .executeTakeFirst();
    const current = open ? await secretOf(db, key, open) : null;
    if (open && current) return { row: open, secret: current };
    const [minutes, autoMinutes, userVerification, location, selfie] = await Promise.all([
      setting(db, 'attendance.window_minutes'),
      setting(db, 'attendance.auto_minutes'),
      setting(db, 'attendance.user_verification'),
      setting(db, 'attendance.location'),
      setting(db, 'attendance.selfie'),
    ]);
    const now = Date.now();
    const from = session.starts_at.getTime() - autoMinutes * 60_000;
    const until = session.starts_at.getTime() + autoMinutes * 60_000;
    const around = autoMinutes > 0 && now >= from && now < until;
    if (auto) {
      if (!around)
        throw new HttpError(409, 'not_now', 'Attendance opens by itself only around the start.');
      // Opened around this start, or closed by hand in it (closed before its time): either way the
      // professor has had their say. A window that ran out at its time does not count.
      const before = await db
        .selectFrom('attendance_windows')
        .select('id')
        .where('session_id', '=', session.id)
        .where((eb) =>
          eb.or([
            eb('opened_at', '>=', new Date(from)),
            eb.and([
              eb('closed_at', '>=', new Date(from)),
              eb('closed_at', '<', eb.ref('closes_at')),
            ]),
          ]),
        )
        .executeTakeFirst();
      if (before)
        throw new HttpError(
          409,
          'already_opened',
          'Attendance was opened around this start already. Open it again by hand.',
        );
    }
    const own = now + Math.max(1, minutes) * 60_000;
    const closesAt = new Date(around && !auto ? Math.max(until, own) : around ? until : own);
    const secret = randomBytes(32);
    return db
      .transaction()
      .execute(async (trx) => {
        const id = uuidv7();
        const row = await trx
          .insertInto('attendance_windows')
          .values({
            id,
            session_id: session.id,
            opened_by: user?.id ?? null,
            lab_screen_id: labScreenId ?? null,
            closes_at: closesAt,
            secret_encrypted: seal(key, id, secret),
            step_seconds: STEP_SECONDS,
            options: JSON.stringify({ userVerification, location, selfie }),
          })
          .returningAll()
          .executeTakeFirstOrThrow();
        const details = {
          action: 'attendance.window_opened',
          entityType: 'activity_session',
          entityId: session.id,
          after: {
            windowId: row.id,
            minutes,
            around,
            auto,
            ...(labScreenId ? { labScreenId } : {}),
          },
          requestId,
        };
        // A lab's screen is no person: the entry is the system's, naming the screen.
        await writeAudit(
          trx,
          user ? { ...details, actorId: user.id } : { ...details, actorKind: 'system' },
        );
        return { row, secret };
      })
      .catch(async (error: unknown) => {
        // Another professor of the class opened it a moment before: theirs is the window.
        if (Reflect.get(Object(error), 'code') !== '23505') throw error;
        const theirs = await db
          .selectFrom('attendance_windows')
          .selectAll()
          .where('session_id', '=', session.id)
          .where('closed_at', 'is', null)
          .executeTakeFirstOrThrow();
        const theirSecret = await secretOf(db, key, theirs);
        if (!theirSecret) throw error;
        return { row: theirs, secret: theirSecret };
      });
  }

  /**
   * What a lab screen shows of a session (Phase 15g): the code the server makes for this step and
   * the counts; never the window's secret, nor anyone's name.
   */
  const ScreenView = z.object({
    batchName: z.string(),
    scheduledOn: z.string(),
    /** The lab it is in, so a lab's screen can follow the lab all day (Phase 15g). */
    labId: z.string().nullable(),
    serverTime: z.number(),
    autoOpensAt: z.string().nullable(),
    autoClosesAt: z.string().nullable(),
    window: z.object({ closesAt: z.string(), qr: z.string(), typed: z.string() }).nullable(),
    present: z.number(),
    total: z.number(),
  });
  async function screenOf(session: {
    id: string;
    starts_at: Date;
    batch_name: string;
    scheduled_on: string;
    lab_id: string | null;
    members: { studentIds: string[] };
  }): Promise<z.input<typeof ScreenView>> {
    const open = await db
      .selectFrom('attendance_windows')
      .selectAll()
      .where('session_id', '=', session.id)
      .where('closed_at', 'is', null)
      .executeTakeFirst();
    const secret = open ? await secretOf(db, key, open) : null;
    const code =
      open && secret
        ? await attendanceCode(
            new Uint8Array(secret),
            open.id,
            stepAt(Date.now(), open.step_seconds),
          )
        : null;
    const [autoMinutes, entries] = await Promise.all([
      setting(db, 'attendance.auto_minutes'),
      entriesOf(db, session.id),
    ]);
    const around = (sign: number) =>
      autoMinutes > 0
        ? new Date(session.starts_at.getTime() + sign * autoMinutes * 60_000).toISOString()
        : null;
    return {
      batchName: session.batch_name,
      scheduledOn: session.scheduled_on,
      labId: session.lab_id,
      serverTime: Date.now(),
      autoOpensAt: around(-1),
      autoClosesAt: around(1),
      window:
        open && code
          ? { closesAt: open.closes_at.toISOString(), qr: code.qr, typed: code.typed }
          : null,
      present: entries.filter(
        (e) => e.status === ATTENDANCE_STATUS.present || e.status === ATTENDANCE_STATUS.late,
      ).length,
      total: session.members.studentIds.length,
    };
  }

  router.guarded({
    method: 'POST',
    url: '/api/sessions/:id/attendance/window',
    permission: 'attendance.manage',
    params: IdParams,
    query: z.object({ auto: z.literal('1').optional() }),
    response: WindowView,
    handler: async ({ user, params, query, req }) => {
      const session = await sessionFor(db, user, params.id);
      const { row, secret } = await openFor(user, session, req.id, query.auto === '1');
      return windowView(row, secret);
    },
  });

  // The lab screen (Phase 15g): the code made by the server, and how many are here; never the
  // window's secret, nor anyone's name, so a screen in the lab holds nothing to forward. Each call
  // opens the window by itself around the start (once), or by hand with open=1.
  router.guarded({
    method: 'POST',
    url: '/api/sessions/:id/attendance/screen',
    permission: 'attendance.manage',
    params: IdParams,
    query: z.object({ open: z.literal('1').optional() }),
    response: ScreenView,
    handler: async ({ user, params, query, req }) => {
      const session = await sessionFor(db, user, params.id);
      try {
        await openFor(user, session, req.id, query.open !== '1');
      } catch (error) {
        // Not around the start, or opened once already: the screen shows it closed.
        if (!(error instanceof HttpError) || error.status !== 409) throw error;
      }
      return screenOf(session);
    },
  });

  // ---- A lab's screen (Phase 15g; Kishan, 14 Dec 2026: a display-only sign-in) ----
  /** Host-only, HttpOnly, never sent to another site; about 400 days (browsers' cap). */
  const setLabCookie = (reply: FastifyReply, token: string) =>
    reply.header(
      'set-cookie',
      `${labCookie(secureCookies)}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=34560000${secureCookies ? '; Secure' : ''}`,
    );
  // The principal registers a screen for a lab and gets a one-time code; the lab's device enters
  // it once and from then on shows that lab's code and head count, with a token of its own that
  // opens nothing else. No staff account stays signed in on a shared computer.
  const LabScreenView = z.object({
    id: z.string(),
    name: z.string(),
    paired: z.boolean(),
    pairExpiresAt: z.string().nullable(),
    lastSeenAt: z.string().nullable(),
    revoked: z.boolean(),
  });
  router.guarded({
    method: 'GET',
    url: '/api/labs/:id/screens',
    permission: 'academic.manage',
    params: IdParams,
    response: z.array(LabScreenView),
    handler: async ({ params }) =>
      (
        await db
          .selectFrom('lab_screens')
          .select(['id', 'name', 'paired_at', 'pair_expires_at', 'last_seen_at', 'revoked_at'])
          .where('lab_id', '=', params.id)
          .orderBy('created_at')
          .execute()
      ).map(screenRow),
  });
  router.guarded({
    method: 'POST',
    url: '/api/labs/:id/screens',
    permission: 'academic.manage',
    params: IdParams,
    body: z.object({ name: z.string().trim().min(1).max(80) }),
    response: z.object({ id: z.string(), pairCode: z.string(), pairExpiresAt: z.string() }),
    handler: async ({ user, params, body, req }) => {
      const lab = await db
        .selectFrom('labs')
        .select('status')
        .where('id', '=', params.id)
        .executeTakeFirst();
      if (!lab || lab.status !== 'active')
        throw new HttpError(404, 'not_found', 'There is no such lab.');
      const code = pairCode();
      const expires = new Date(Date.now() + PAIR_MINUTES * 60_000);
      return db.transaction().execute(async (trx) => {
        const { id } = await trx
          .insertInto('lab_screens')
          .values({
            lab_id: params.id,
            name: body.name,
            pair_code_hash: hashOf(code),
            pair_expires_at: expires,
            created_by: user.id,
          })
          .returning('id')
          .executeTakeFirstOrThrow();
        await writeAudit(trx, {
          actorId: user.id,
          action: 'lab_screen.created',
          entityType: 'lab_screen',
          entityId: id,
          after: { labId: params.id, name: body.name },
          requestId: req.id,
        });
        return {
          id,
          pairCode: `${code.slice(0, 4)}-${code.slice(4)}`,
          pairExpiresAt: expires.toISOString(),
        };
      });
    },
  });
  router.guarded({
    method: 'POST',
    url: '/api/lab-screens/:id/revoke',
    permission: 'academic.manage',
    params: IdParams,
    response: z.object({ ok: z.literal(true) }),
    handler: async ({ user, params, req }) => {
      await db.transaction().execute(async (trx) => {
        const done = await trx
          .updateTable('lab_screens')
          .set({ ...SWITCHED_OFF, pair_code_hash: null, pair_expires_at: null })
          .where('id', '=', params.id)
          .where('revoked_at', 'is', null)
          .returning('id')
          .executeTakeFirst();
        if (!done) throw new HttpError(404, 'not_found', 'There is no such screen.');
        await writeAudit(trx, {
          actorId: user.id,
          action: 'lab_screen.revoked',
          entityType: 'lab_screen',
          entityId: params.id,
          requestId: req.id,
        });
      });
      return { ok: true as const };
    },
  });

  // The device enters the code once (no staff account). A code is 8 letters and digits from 31
  // (31^8, about 8.5e11) and lives 15 minutes. Every wrong code tried in the college counts against
  // each code waiting there, which is locked at 1,000.
  // The right code is checked first and always pairs unless its code was locked, so a student on
  // the campus's shared address cannot use up the principal's tries (audit A57). Wrong codes are
  // counted 50 in 15 minutes per address; past that they are refused uncounted, so one address
  // alone cannot lock a code while it lives (review of A57). The API's own limit then bounds its
  // guesses: about 18,000 in a code's life, a 1 in 47 million chance.
  // shortcut: counted in this process, as the app's rate limits are; a second API instance needs a
  // shared store.
  const wrongTries = new Map<string, { count: number; until: number }>();
  router.open({
    method: 'POST',
    url: '/api/lab-screen/pair',
    body: z.object({ code: z.string().max(20) }),
    response: z.object({ labName: z.string(), name: z.string() }),
    handler: async ({ body, req, reply }) => {
      const code = body.code.toUpperCase().replace(/[^A-Z0-9]/g, '');
      const token = randomBytes(32).toString('base64url');
      const paired = await db.transaction().execute(async (trx) => {
        const row = await trx
          .updateTable('lab_screens')
          .set({
            token_hash: hashOf(token),
            pair_code_hash: null,
            pair_expires_at: null,
            paired_at: new Date(),
            last_seen_at: new Date(),
            rotated_at: new Date(),
          })
          .where('pair_code_hash', '=', hashOf(code))
          .where('pair_expires_at', '>', new Date())
          .where('revoked_at', 'is', null)
          .where('pair_failures', '<', PAIR_FAILURES)
          .returning(['id', 'lab_id', 'name'])
          .executeTakeFirst();
        if (!row) return null;
        // By the device itself: no person is signed in to it.
        await writeAudit(trx, {
          actorKind: 'system',
          action: 'lab_screen.paired',
          entityType: 'lab_screen',
          entityId: row.id,
          requestId: req.id,
        });
        return row;
      });
      if (!paired) {
        const now = Date.now();
        const address = clientIp(req);
        if (wrongTries.size > 10_000)
          for (const [held, entry] of wrongTries) if (entry.until <= now) wrongTries.delete(held);
        const tries = wrongTries.get(address);
        const current =
          tries && tries.until > now ? tries : { count: 0, until: now + PAIR_WRONG_MS };
        if (current.count >= PAIR_WRONG_PER_ADDRESS)
          throw new HttpError(
            429,
            'rate_limited',
            'Too many wrong codes were tried from here. Check the code on the principal’s screen, or wait 15 minutes.',
          );
        wrongTries.set(address, { count: current.count + 1, until: current.until });
        // Each code waiting in this college counts the wrong try; a locked one says so.
        const counted = await db
          .updateTable('lab_screens')
          .set((eb) => ({ pair_failures: eb('pair_failures', '+', 1) }))
          .where('pair_code_hash', 'is not', null)
          .where('pair_expires_at', '>', new Date())
          .where('revoked_at', 'is', null)
          .returning('pair_code_hash')
          .execute();
        if (counted.some((c) => c.pair_code_hash?.equals(hashOf(code))))
          throw new HttpError(
            409,
            'code_locked',
            'Too many wrong codes were tried while this one waited. Ask the principal for a new screen code.',
          );
        throw new HttpError(400, 'invalid_code', 'That code is not right, or it has expired.');
      }
      const lab = await db
        .selectFrom('labs')
        .select('name')
        .where('id', '=', paired.lab_id)
        .executeTakeFirstOrThrow();
      setLabCookie(reply, token);
      return { labName: lab.name, name: paired.name };
    },
  });

  // What the lab's device shows now: that lab's current practical's code and counts (opening its
  // attendance by itself around the start, once), or when the next one starts.
  router.open({
    method: 'POST',
    url: '/api/lab-screen/now',
    response: z.object({
      labName: z.string(),
      name: z.string(),
      nextStartsAt: z.string().nullable(),
      screen: ScreenView.nullable(),
    }),
    handler: async ({ req, reply }) => {
      const token = labToken(req.headers.cookie, secureCookies);
      if (!token) throw notPaired();
      const hash = hashOf(token);
      const device = await db
        .selectFrom('lab_screens as d')
        .innerJoin('labs as l', 'l.id', 'd.lab_id')
        .select([
          'd.id',
          'd.lab_id',
          'd.name',
          'd.last_seen_at',
          'd.rotated_at',
          'd.token_hash',
          'd.prev_token_hash',
          'd.next_token_hash',
          'd.next_offered_at',
          'd.token_used_at',
          'l.name as lab_name',
          'l.status as lab_status',
        ])
        .where('d.revoked_at', 'is', null)
        .where((eb) =>
          eb.or([
            eb('d.token_hash', '=', hash),
            eb('d.next_token_hash', '=', hash),
            eb('d.prev_token_hash', '=', hash),
            sql<boolean>`${hash} = any(d.spent_token_hashes)`,
          ]),
        )
        .executeTakeFirst();
      if (!device) throw notPaired();
      const now = Date.now();
      const is = (stored: Buffer | null) => stored?.equals(hash) ?? false;
      const previous = is(device.prev_token_hash);
      const inGrace = previous && now - (device.rotated_at?.getTime() ?? 0) <= GRACE_MS;
      if (!is(device.token_hash) && !is(device.next_token_hash) && !previous) {
        // A spent token (one replaced twice, or an offer replaced) came back: two devices hold this
        // screen's cookie. The screen is switched off; the principal pairs it again (ADR-0026).
        await db.transaction().execute(async (trx) => {
          await trx
            .updateTable('lab_screens')
            .set(SWITCHED_OFF)
            .where('id', '=', device.id)
            .execute();
          await writeAudit(trx, {
            actorKind: 'system',
            action: 'lab_screen.cloned',
            entityType: 'lab_screen',
            entityId: device.id,
            requestId: req.id,
          });
        });
        throw notPaired();
      }
      // An archived lab holds no practicals: its screens show nothing until it is restored.
      if (device.lab_status !== 'active') throw notPaired();
      if (previous && !inGrace) {
        // The token before the current one, late. A browser restarting after a power cut can come
        // back with it (it writes cookies to disk every 30 seconds or so). While the current token
        // is in use, this is a second device: refused, nothing switched off. Once the current one
        // has gone quiet, this is the screen again, and the token it dropped is spent: if that
        // comes back, two devices held the screen.
        if (device.token_used_at && now - device.token_used_at.getTime() <= QUIET_MS)
          throw screenInUse();
        const taken = await db.transaction().execute(async (trx) => {
          const row = await trx
            .updateTable('lab_screens')
            .set({
              token_hash: hash,
              prev_token_hash: null,
              spent_token_hashes: sql`(array_remove(array[token_hash, next_token_hash], null)
                || spent_token_hashes)[1:${sql.lit(SPENT_KEPT)}]`,
              next_token_hash: null,
              next_offered_at: null,
              rotated_at: null,
              token_used_at: new Date(),
              last_seen_at: new Date(),
            })
            .where('id', '=', device.id)
            .where('prev_token_hash', '=', hash)
            .returning('id')
            .executeTakeFirst();
          if (row)
            await writeAudit(trx, {
              actorKind: 'system',
              action: 'lab_screen.fell_back',
              entityType: 'lab_screen',
              entityId: device.id,
              requestId: req.id,
            });
          return row;
        });
        if (!taken) throw screenInUse();
      } else if (is(device.next_token_hash)) {
        // The device has the offered token: it takes over, and the old one is spent.
        await db
          .updateTable('lab_screens')
          .set({
            token_hash: sql`next_token_hash`,
            prev_token_hash: sql`token_hash`,
            spent_token_hashes: sql`(array_prepend(token_hash, spent_token_hashes))[1:${sql.lit(SPENT_KEPT)}]`,
            next_token_hash: null,
            next_offered_at: null,
            rotated_at: new Date(),
            token_used_at: new Date(),
            last_seen_at: new Date(),
          })
          .where('id', '=', device.id)
          .where('next_token_hash', '=', hash)
          .execute();
      } else if (
        is(device.token_hash) &&
        now - (device.rotated_at?.getTime() ?? 0) > ROTATE_MS &&
        (!device.next_offered_at || now - device.next_offered_at.getTime() > GRACE_MS)
      ) {
        // Time for a new token: offered, not yet in force. An offer not taken up in time (its answer
        // was lost) is replaced, and spent.
        const next = randomBytes(32).toString('base64url');
        const offered = await db
          .updateTable('lab_screens')
          .set({
            next_token_hash: hashOf(next),
            next_offered_at: new Date(),
            token_used_at: new Date(),
            spent_token_hashes: sql`case when next_token_hash is null then spent_token_hashes
              else (array_prepend(next_token_hash, spent_token_hashes))[1:${sql.lit(SPENT_KEPT)}] end`,
            last_seen_at: new Date(),
          })
          .where('id', '=', device.id)
          .where('token_hash', '=', hash)
          // Only the offer this request saw: two requests at once make one offer, not two.
          .where((eb) =>
            device.next_token_hash
              ? eb('next_token_hash', '=', device.next_token_hash)
              : eb('next_token_hash', 'is', null),
          )
          .returning('id')
          .executeTakeFirst();
        if (offered) setLabCookie(reply, next);
      } else if (
        is(device.token_hash) &&
        (!device.token_used_at || now - device.token_used_at.getTime() > USED_EVERY_MS)
      )
        await db
          .updateTable('lab_screens')
          .set({ token_used_at: new Date(), last_seen_at: new Date() })
          .where('id', '=', device.id)
          .execute();
      const { current, nextStartsAt } = await labNow(db, device.lab_id, zoneFor(req));
      if (!current)
        return {
          labName: device.lab_name,
          name: device.name,
          nextStartsAt: nextStartsAt?.toISOString() ?? null,
          screen: null,
        };
      const session = await db
        .selectFrom('activity_sessions as s')
        .innerJoin('batches as b', 'b.id', 's.batch_id')
        .select([
          's.id',
          's.starts_at',
          's.scheduled_on',
          's.lab_id',
          's.batch_id',
          'b.name as batch_name',
        ])
        .where('s.id', '=', current.id)
        .executeTakeFirstOrThrow();
      try {
        // Opened by itself, by this screen (no person).
        await openFor(null, session, req.id, true, device.id);
      } catch (error) {
        if (!(error instanceof HttpError) || error.status !== 409) throw error;
      }
      const members = await batchMembers(db, session.batch_id);
      return {
        labName: device.lab_name,
        name: device.name,
        nextStartsAt: null,
        screen: await screenOf({ ...session, members }),
      };
    },
  });

  // Closes a window: scans are refused from now on (J6.5), and its secret is gone.
  router.guarded({
    method: 'POST',
    url: '/api/attendance/windows/:id/close',
    permission: 'attendance.manage',
    params: IdParams,
    response: z.object({ closed: z.boolean() }),
    handler: async ({ user, params, req }) => {
      const w = await db
        .selectFrom('attendance_windows')
        .select(['id', 'session_id'])
        .where('id', '=', params.id)
        .executeTakeFirst();
      if (!w) throw new HttpError(404, 'not_found', 'There is no such window.');
      await sessionFor(db, user, w.session_id);
      const closed = await db
        .updateTable('attendance_windows')
        .set({ closed_at: new Date(), secret_encrypted: null })
        .where('id', '=', w.id)
        .where('closed_at', 'is', null)
        .returning('id')
        .executeTakeFirst();
      if (closed)
        await writeAudit(db, {
          actorId: user.id,
          action: 'attendance.window_closed',
          entityType: 'activity_session',
          entityId: w.session_id,
          after: { windowId: w.id },
          requestId: req.id,
        });
      return { closed: !!closed };
    },
  });

  // The session's roster: every student of the batch, with their entry, and the open window.
  router.guarded({
    method: 'GET',
    url: '/api/sessions/:id/attendance',
    permission: 'attendance.manage',
    params: IdParams,
    response: z.object({
      session: z.object({
        id: z.string(),
        kind: z.string(),
        scheduledOn: z.string(),
        batchName: z.string(),
        startsAt: z.string(),
        /** When attendance opens and closes by itself (Phase 15g); null when it does not. */
        autoOpensAt: z.string().nullable(),
        autoClosesAt: z.string().nullable(),
      }),
      window: WindowView.nullable(),
      /** The server's clock: the page opens attendance by itself by it, not by its own. */
      serverTime: z.number(),
      students: z.array(
        z.object({
          id: z.string(),
          name: z.string(),
          urn: z.string().nullable(),
          /** When their attendance phone was set up, if in the last 14 days: a new browser key. */
          newDeviceSince: z.string().nullable(),
        }),
      ),
      entries: z.array(EntryView),
    }),
    handler: async ({ user, params }) => {
      const session = await sessionFor(db, user, params.id);
      await closeExpired(db);
      const auto = await setting(db, 'attendance.auto_minutes');
      const around = (sign: number) =>
        auto > 0
          ? new Date(session.starts_at.getTime() + sign * auto * 60_000).toISOString()
          : null;
      const [open, students, entries] = await Promise.all([
        db
          .selectFrom('attendance_windows')
          .selectAll()
          .where('session_id', '=', session.id)
          .where('closed_at', 'is', null)
          .executeTakeFirst(),
        session.members.studentIds.length === 0
          ? []
          : db
              .selectFrom('users as u')
              .leftJoin('user_devices as d', (j) =>
                j
                  .onRef('d.user_id', '=', 'u.id')
                  .on('d.revoked_at', 'is', null)
                  .on('d.bound_at', '>', new Date(Date.now() - NEW_DEVICE_DAYS * 86_400_000)),
              )
              .select(['u.id', 'u.name', 'u.urn', 'd.bound_at'])
              .where('u.id', 'in', session.members.studentIds)
              .orderBy('u.name')
              .execute(),
        entriesOf(db, session.id),
      ]);
      const secret = open ? await secretOf(db, key, open) : null;
      return {
        session: {
          id: session.id,
          kind: session.kind,
          scheduledOn: session.scheduled_on,
          batchName: session.batch_name,
          startsAt: session.starts_at.toISOString(),
          autoOpensAt: around(-1),
          autoClosesAt: around(1),
        },
        window: open && secret ? windowView(open, secret) : null,
        serverTime: Date.now(),
        students: students.map((s) => ({
          id: s.id,
          name: s.name,
          urn: s.urn,
          newDeviceSince: s.bound_at?.toISOString() ?? null,
        })),
        entries,
      };
    },
  });

  // The live roster (J6.2): the session's entries as server-sent events while the window is open.
  router.guarded({
    method: 'GET',
    url: '/api/attendance/windows/:id/stream',
    permission: 'attendance.manage',
    params: IdParams,
    handler: async ({ user, params, reply, req }) => {
      const w = await db
        .selectFrom('attendance_windows')
        .select(['id', 'session_id'])
        .where('id', '=', params.id)
        .executeTakeFirst();
      if (!w) throw new HttpError(404, 'not_found', 'There is no such window.');
      await sessionFor(db, user, w.session_id);
      reply.hijack();
      reply.raw.writeHead(200, {
        'content-type': 'text/event-stream',
        'cache-control': 'no-store',
        connection: 'keep-alive',
        // Cloudflare and other proxies pass events through at once.
        'x-accel-buffering': 'no',
      });
      // The professor closed the screen or lost the connection, or opened too many others.
      const ended = new AbortController();
      req.raw.on('close', () => ended.abort());
      const held = liveStreams.get(user.id) ?? [];
      while (held.length >= STREAMS_PER_PERSON) held.shift()?.abort();
      held.push(ended);
      liveStreams.set(user.id, held);
      let last = '';
      try {
        while (!ended.signal.aborted) {
          const [entries, state] = await Promise.all([
            entriesOf(db, w.session_id),
            db
              .selectFrom('attendance_windows')
              .select(['closed_at', 'closes_at'])
              .where('id', '=', w.id)
              .executeTakeFirstOrThrow(),
          ]);
          const payload = JSON.stringify(entries);
          if (payload !== last) {
            reply.raw.write(`event: roster\ndata: ${payload}\n\n`);
            last = payload;
          } else reply.raw.write(': still here\n\n');
          if (state.closed_at || state.closes_at.getTime() <= Date.now()) {
            reply.raw.write('event: closed\ndata: {}\n\n');
            break;
          }
          await new Promise((done) => setTimeout(done, ROSTER_EVERY_MS));
        }
      } catch (error) {
        // The screen sees the stream end and reconnects. Not the error itself: a database
        // error's message and detail can quote values.
        req.log.error(
          {
            windowId: w.id,
            reason: error instanceof Error ? error.name : 'error',
            db: {
              code: Reflect.get(Object(error), 'code'),
              constraint: Reflect.get(Object(error), 'constraint'),
              table: Reflect.get(Object(error), 'table'),
            },
          },
          'attendance roster stream failed',
        );
      } finally {
        const left = (liveStreams.get(user.id) ?? []).filter((c) => c !== ended);
        if (left.length > 0) liveStreams.set(user.id, left);
        else liveStreams.delete(user.id);
        reply.raw.end();
      }
      return reply;
    },
  });

  // The moment a poster scan signs (ADR-0027), from the server's clock, for this student only.
  router.guarded({
    method: 'GET',
    url: '/api/attendance/challenge',
    permission: 'attendance.scan',
    rateLimit: { max: 30, timeWindow: '1 minute', per: 'session' },
    response: z.object({ at: z.number(), proof: z.string() }),
    handler: async ({ user }) => {
      const at = Date.now();
      return { at, proof: challengeProof(key, user, at) };
    },
  });

  // A scan (J6.2 to J6.5, J6.7, J6.8). The answer says plainly what to do when it is refused.
  router.guarded({
    method: 'POST',
    url: '/api/attendance/scan',
    permission: 'attendance.scan',
    // SECURITY.md section 6: 10 a minute per student.
    rateLimit: { max: 10, timeWindow: '1 minute', per: 'session' },
    body: z.object({
      /** The QR code's text, or the six digits under it. */
      code: z.string().trim().min(6).max(120),
      thumbprint: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
      /** ECDSA P-256 over "<code>|<signedAt>", raw r and s, base64url. */
      signature: z.string().regex(/^[A-Za-z0-9_-]{86}$/),
      signedAt: z.number().int(),
      /** For a lab's poster: the server's proof of `signedAt` (GET /api/attendance/challenge). */
      challenge: z
        .string()
        .regex(/^[A-Za-z0-9_-]{43}$/)
        .optional(),
      /** Used once to decide inside or outside, never kept (J6.8). */
      location: z
        .object({
          latitude: z.number().min(-90).max(90),
          longitude: z.number().min(-180).max(180),
          accuracy: z.number().min(0).max(100_000),
        })
        .optional(),
      /** A JPEG, base64, when the college asks for a selfie (J6.7). */
      selfie: z.string().max(700_000).optional(),
    }),
    response: z.object({
      status: z.string(),
      markedAt: z.string(),
      flags: z.array(z.string()),
      already: z.boolean(),
    }),
    handler: async ({ user, body, req }) => {
      const now = Date.now();
      if (!scanAllowed(`${user.tenantId}:${user.id}`, now))
        throw refuse(429, 'too_many', 'Too many scans. Wait a minute, then scan the code again.');
      await closeExpired(db);
      // The window the code belongs to: named in the QR code, or for typed digits, one open for a
      // class of this student's.
      // A lab's printed poster (ADR-0027) names the lab; the server finds the practical. Otherwise
      // the code is a window's rotating one, from its QR code or typed.
      const poster = parsePoster(body.code);
      const parsed = poster ? null : parseQr(body.code);
      let target: {
        sessionId: string;
        windowId: string | null;
        status: AttendanceStatus;
        method: 'scan' | 'poster';
        options: z.infer<typeof Options>;
      };
      if (poster) target = await posterTarget(db, user.id, poster, zoneFor(req), now);
      else {
        const candidates = await db
          .selectFrom('attendance_windows as w')
          .innerJoin('activity_sessions as s', 's.id', 'w.session_id')
          .select([
            'w.id',
            'w.session_id',
            'w.secret_encrypted',
            'w.step_seconds',
            'w.closed_at',
            'w.closes_at',
            'w.options',
            's.batch_id',
          ])
          // Never for a cancelled session, even if a window slipped in as it was cancelled.
          .where('s.status', '!=', SESSION_STATUS.archived)
          .$if(parsed !== null, (q) => q.where('w.id', '=', parsed?.windowId ?? ''))
          .$if(parsed === null, (q) =>
            q
              .where('w.closed_at', 'is', null)
              .where((eb) =>
                eb.exists(
                  eb
                    .selectFrom('batch_members as m')
                    .select('m.user_id')
                    .whereRef('m.batch_id', '=', 's.batch_id')
                    .where('m.user_id', '=', user.id)
                    .where('m.member_kind', '=', 'student')
                    .where('m.left_on', 'is', null),
                ),
              ),
          )
          .execute();
        if (
          parsed &&
          candidates[0] &&
          (candidates[0].closed_at || candidates[0].closes_at.getTime() <= now)
        )
          throw refuse(409, 'closed', 'Attendance for this class is closed.');
        let found: (typeof candidates)[number] | undefined;
        for (const w of candidates) {
          if (w.closed_at || w.closes_at.getTime() <= now) continue;
          const secret = await secretOf(db, key, w);
          if (!secret) continue;
          if (await codeMatches(body.code, new Uint8Array(secret), w.id, now, w.step_seconds)) {
            found = w;
            break;
          }
        }
        if (!found)
          throw refuse(
            400,
            'bad_code',
            'This code has expired or is not your class’s. Scan the code on the screen now.',
          );
        const members = await batchMembers(db, found.batch_id);
        if (!members.studentIds.includes(user.id))
          throw refuse(403, 'not_in_class', 'This attendance is for another class.');
        target = {
          sessionId: found.session_id,
          windowId: found.id,
          status: ATTENDANCE_STATUS.present,
          method: 'scan',
          options: Options.parse(found.options ?? {}),
        };
      }

      // The phone (J6.4): the one this student set up, proving it with its key.
      const [mine, owner] = await Promise.all([
        db
          .selectFrom('user_devices')
          .select(['id', 'public_key', 'key_thumbprint', 'bound_at'])
          .where('user_id', '=', user.id)
          .where('revoked_at', 'is', null)
          .executeTakeFirst(),
        db
          .selectFrom('user_devices')
          .select('user_id')
          .where('key_thumbprint', '=', body.thumbprint)
          .where('revoked_at', 'is', null)
          .executeTakeFirst(),
      ]);
      if (owner && owner.user_id !== user.id)
        throw refuse(409, 'device_taken', 'This phone is set up for another student.');
      if (!mine) throw refuse(409, 'no_device', 'Set up this phone for attendance first.');
      if (mine.key_thumbprint !== body.thumbprint)
        throw refuse(409, 'wrong_device', 'Scan from the phone you set up for attendance.');
      // signedAt is the phone's clock and is not trusted (CLAUDE.md); the code's 10 seconds bound
      // how long a signed scan is any use. A poster's code does not change, so there signedAt must
      // be a moment the server gave this student, less than 2 minutes ago.
      if (poster) {
        const expected = Buffer.from(challengeProof(key, user, body.signedAt));
        const given = Buffer.from(body.challenge ?? '');
        if (
          given.length !== expected.length ||
          !timingSafeEqual(given, expected) ||
          now - body.signedAt < 0 ||
          now - body.signedAt > CHALLENGE_MS
        )
          throw refuse(400, 'stale_scan', 'This scan took too long. Scan the poster again.');
      }
      const signed = verify(
        'sha256',
        Buffer.from(`${body.code}|${body.signedAt}`),
        {
          key: createPublicKey({ key: PublicKey.parse(mine.public_key), format: 'jwk' }),
          dsaEncoding: 'ieee-p1363',
        },
        Buffer.from(body.signature, 'base64url'),
      );
      if (!signed)
        throw refuse(400, 'bad_signature', 'This phone could not prove it is the one set up.');

      // The college's options for this window, each a flag when it is not met.
      const options = target.options;
      const flags: string[] = [];
      const verified =
        !!user.passkeyAuthAt && now - user.passkeyAuthAt.getTime() < STRONG_AUTH_WINDOW_MS;
      if (options.userVerification && !verified) flags.push('not_verified');
      // Six digits are easy to pass on by message; the professor sees which scans were typed.
      if (!parsed && !poster) flags.push('typed_code');
      const consent =
        options.location || options.selfie
          ? new Map((await privacyState(db, user.id)).purposes.map((p) => [p.key, p.on]))
          : new Map<string, boolean>();
      let locationResult: 'inside' | 'outside' | 'unknown' | null = null;
      if (options.location) {
        const [latitude, longitude, radius] = await Promise.all([
          setting(db, 'attendance.latitude'),
          setting(db, 'attendance.longitude'),
          setting(db, 'attendance.radius_m'),
        ]);
        locationResult =
          consent.get('location_check') && body.location && radius > 0
            ? distance(body.location, { latitude, longitude }) <=
              radius + Math.min(body.location.accuracy, 100)
              ? 'inside'
              : 'outside'
            : 'unknown';
        if (locationResult !== 'inside') flags.push(`location_${locationResult}`);
      }
      const wantsSelfie = options.selfie && consent.get('selfie_attendance') === true;
      if (options.selfie && !wantsSelfie) flags.push('no_selfie_consent');
      // Checked before the entry is written, so a photo that cannot be kept is flagged, not lost.
      const selfie =
        wantsSelfie && body.selfie && storage
          ? cleanJpeg(Buffer.from(body.selfie, 'base64'), SELFIE_PIXELS)
          : null;
      if (wantsSelfie && !selfie?.ok) flags.push('no_selfie');
      const released = await db
        .selectFrom('user_devices')
        .select('id')
        .where('user_id', '=', user.id)
        .where('revoked_at', 'is not', null)
        .executeTakeFirst();
      if (released && now - mine.bound_at.getTime() < REBOUND_DAYS * 86_400_000)
        flags.push('device_rebound');

      // Once per student and session: a second scan changes nothing (J6.3).
      const entry = await db.transaction().execute(async (trx) => {
        const inserted = await trx
          .insertInto('attendance_entries')
          .values({
            session_id: target.sessionId,
            window_id: target.windowId,
            student_id: user.id,
            status: target.status,
            method: target.method,
            device_id: mine.id,
            is_user_verified: verified,
            location_result: locationResult,
            flags,
          })
          .onConflict((oc) => oc.columns(['tenant_id', 'session_id', 'student_id']).doNothing())
          .returning(['id', 'status', 'marked_at', 'flags'])
          .executeTakeFirst();
        if (!inserted) return null;
        await recordStatus(trx, {
          entityType: 'attendance_entry',
          entityId: inserted.id,
          from: null,
          to: target.status,
          actorId: user.id,
        });
        return inserted;
      });
      if (!entry) {
        const existing = await db
          .selectFrom('attendance_entries')
          .select(['status', 'marked_at', 'flags'])
          .where('session_id', '=', target.sessionId)
          .where('student_id', '=', user.id)
          .executeTakeFirstOrThrow();
        return {
          status: existing.status,
          markedAt: existing.marked_at.toISOString(),
          flags: existing.flags,
          already: true,
        };
      }
      // The selfie, kept 7 days (PRIVACY.md section 7), only for a new entry and with consent.
      let finalFlags = entry.flags;
      if (selfie?.ok && storage) {
        const mediaId = uuidv7();
        const objectKey = keyFor('selfie', user.tenantId, mediaId, 'screen');
        try {
          await storage.put(objectKey, selfie.bytes);
          await db.transaction().execute(async (trx) => {
            await trx
              .insertInto('media')
              .values({
                id: mediaId,
                kind: 'selfie',
                owner_user_id: user.id,
                entity_type: 'attendance_entry',
                entity_id: entry.id,
                object_key: objectKey,
                content_type: 'image/jpeg',
                byte_size: selfie.bytes.length,
                sha256: createHash('sha256').update(selfie.bytes).digest(),
                status: 'ready',
                delete_after: new Date(now + SELFIE_DAYS * 86_400_000),
              })
              .execute();
            await trx
              .updateTable('attendance_entries')
              .set({ selfie_media_id: mediaId })
              .where('id', '=', entry.id)
              .execute();
          });
        } catch (error) {
          // The student stays marked; the professor sees the photo is missing.
          // Not the error itself: a database error's message and detail can quote values.
          req.log.error(
            {
              entryId: entry.id,
              reason: error instanceof Error ? error.name : 'error',
              db: { code: Reflect.get(Object(error), 'code') },
            },
            'selfie not stored',
          );
          // A failed commit may still have been applied: then the selfie is kept (review of A92).
          const held = await db
            .selectFrom('attendance_entries')
            .select('selfie_media_id')
            .where('id', '=', entry.id)
            .executeTakeFirst()
            .then(
              (row) => row?.selfie_media_id ?? null,
              () => undefined,
            );
          if (held !== mediaId) {
            // A file with no row is found by nothing that cleans up (audit A93): it goes now,
            // unless the row cannot be read to tell.
            if (held !== undefined)
              await storage.remove(objectKey).catch(() => {
                req.log.error({ entryId: entry.id }, 'selfie file not removed');
              });
            finalFlags = [...entry.flags, 'no_selfie'];
            await db
              .updateTable('attendance_entries')
              .set({ flags: finalFlags })
              .where('id', '=', entry.id)
              .execute();
          }
        }
      }
      return {
        status: entry.status,
        markedAt: entry.marked_at.toISOString(),
        flags: finalFlags,
        already: false,
      };
    },
  });

  // A professor's correction by hand, with a reason (J6.6): audited, and in the entry's history.
  router.guarded({
    method: 'PUT',
    url: '/api/sessions/:id/attendance/:studentId',
    permission: 'attendance.manage',
    params: z.object({ id: z.uuid(), studentId: z.uuid() }),
    body: z.object({
      status: z.enum([
        ATTENDANCE_STATUS.present,
        ATTENDANCE_STATUS.absent,
        ATTENDANCE_STATUS.late,
        ATTENDANCE_STATUS.excused,
      ]),
      reason: z.string().trim().min(3).max(500),
    }),
    response: EntryView,
    handler: async ({ user, params, body, req }) => {
      const session = await sessionFor(db, user, params.id);
      if (!session.members.studentIds.includes(params.studentId))
        throw new HttpError(404, 'not_found', 'This student is not in the class.');
      await db.transaction().execute(async (trx) => {
        const old = await trx
          .selectFrom('attendance_entries')
          .select(['id', 'status'])
          .where('session_id', '=', session.id)
          .where('student_id', '=', params.studentId)
          .forUpdate()
          .executeTakeFirst();
        const changes = {
          status: body.status,
          corrected_by: user.id,
          correction_reason: body.reason,
        };
        const row = old
          ? await trx
              .updateTable('attendance_entries')
              .set(changes)
              .where('id', '=', old.id)
              .returning('id')
              .executeTakeFirstOrThrow()
          : await trx
              .insertInto('attendance_entries')
              .values({
                ...changes,
                session_id: session.id,
                student_id: params.studentId,
                method: 'manual',
              })
              // A scan landed after the read above: correct that entry (review, 6 Dec 2026).
              .onConflict((oc) =>
                oc.columns(['tenant_id', 'session_id', 'student_id']).doUpdateSet(changes),
              )
              .returning(['id', sql<string | null>`old.status`.as('was')])
              .executeTakeFirstOrThrow();
        const was = old?.status ?? ('was' in row && typeof row.was === 'string' ? row.was : null);
        await recordStatus(trx, {
          entityType: 'attendance_entry',
          entityId: row.id,
          from: was,
          to: body.status,
          actorId: user.id,
          reason: body.reason,
        });
        await writeAudit(trx, {
          actorId: user.id,
          action: 'attendance.corrected',
          entityType: 'attendance_entry',
          entityId: row.id,
          ...(was ? { before: { status: was } } : {}),
          after: { status: body.status, reason: body.reason },
          requestId: req.id,
        });
      });
      const entry = (await entriesOf(db, session.id)).find((e) => e.studentId === params.studentId);
      if (!entry) throw notFound();
      return entry;
    },
  });

  // An entry's history (J6.6): every change, who made it and why.
  router.guarded({
    method: 'GET',
    url: '/api/attendance/entries/:id/history',
    permission: 'attendance.manage',
    params: IdParams,
    response: z.object({
      history: z.array(
        z.object({
          from: z.string().nullable(),
          to: z.string(),
          by: z.string().nullable(),
          reason: z.string().nullable(),
          at: z.string(),
        }),
      ),
    }),
    handler: async ({ user, params }) => {
      const entry = await db
        .selectFrom('attendance_entries')
        .select(['id', 'session_id'])
        .where('id', '=', params.id)
        .executeTakeFirst();
      if (!entry) throw new HttpError(404, 'not_found', 'There is no such entry.');
      await sessionFor(db, user, entry.session_id);
      const rows = await db
        .selectFrom('status_events as e')
        .leftJoin('users as u', 'u.id', 'e.actor_id')
        .select(['e.from_status', 'e.to_status', 'u.name', 'e.reason', 'e.at'])
        .where('e.entity_type', '=', 'attendance_entry')
        .where('e.entity_id', '=', entry.id)
        .orderBy('e.at')
        .execute();
      return {
        history: rows.map((r) => ({
          from: r.from_status,
          to: r.to_status,
          by: r.name,
          reason: r.reason,
          at: r.at.toISOString(),
        })),
      };
    },
  });

  // An entry's selfie (J6.7), for the class's professors and the principal, until it is deleted
  // after 7 days. Each view is audited; nothing is cached.
  router.guarded({
    method: 'GET',
    url: '/api/attendance/entries/:id/selfie',
    permission: 'attendance.manage',
    params: IdParams,
    handler: async ({ user, params, req, reply }) => {
      const entry = await db
        .selectFrom('attendance_entries as e')
        .leftJoin('media as m', 'm.id', 'e.selfie_media_id')
        .select([
          'e.id',
          'e.session_id',
          'e.student_id',
          'm.object_key',
          'm.status',
          'm.delete_after',
        ])
        .where('e.id', '=', params.id)
        .executeTakeFirst();
      if (!entry) throw noSelfie();
      await sessionFor(db, user, entry.session_id);
      if (
        !storage ||
        !entry.object_key ||
        entry.status !== 'ready' ||
        (entry.delete_after && entry.delete_after.getTime() <= Date.now())
      )
        throw noSelfie();
      // Withdrawn consent hides it at once (PRIVACY.md section 2), whoever withdrew it.
      const consent = (await privacyState(db, entry.student_id)).purposes.find(
        (p) => p.key === 'selfie_attendance',
      );
      if (!consent?.on) throw noSelfie();
      const bytes = await storage.get(entry.object_key);
      if (!bytes) throw noSelfie();
      await writeAudit(db, {
        actorId: user.id,
        action: 'attendance.selfie_viewed',
        entityType: 'attendance_entry',
        entityId: entry.id,
        requestId: req.id,
      });
      return reply
        .header('cache-control', 'private, no-store')
        .header('content-type', 'image/jpeg')
        .send(bytes);
    },
  });
}
