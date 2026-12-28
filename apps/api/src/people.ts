// Adding people (J1.1 to J1.3): shared by the single add and the CSV import, so both apply the same
// rules, audit and onboarding.
import { randomBytes } from 'node:crypto';
import { createPerson } from '@praxis/auth';
import {
  inTransaction,
  QUEUES,
  runWithTenant,
  setting,
  sql,
  writeAudit,
  type AuditActor,
  type AuditEntry,
  type Db,
  type Queue,
} from '@praxis/db';
import { normalizeUrn, setResourceRule, USER_STATUS, type RequestUser } from '@praxis/shared';
import { z } from 'zod';
import { assignRole } from './colleges.ts';
import { todayIn } from './modules/sessions.ts';
import { HttpError, uniqueOr409 } from './routes.ts';

const PersonName = z.string().trim().min(1).max(200);
const PersonEmail = z
  .email()
  .max(254)
  .transform((e) => e.toLowerCase());

/** A URN in one form (audit A10): case, spaces and pasted look-alikes do not make a second one. */
export const Urn = z.string().transform(normalizeUrn).pipe(z.string().min(1).max(40));

// A student's URN and date of birth may wait (Kishan, 15 Dec 2026): the principal adds the URN
// later, and a student with no date of birth is asked for it once at first sign-in.
export const NewPersonInput = z
  .object({
    name: PersonName,
    email: PersonEmail,
    role: z.enum(['student', 'professor', 'stores_manager', 'chef']),
    urn: Urn.optional(),
    dateOfBirth: z.iso
      .date()
      .refine((d) => d >= '1900-01-01' && d <= '2100-12-31', 'Use a date from 1900 to 2100.')
      .optional(),
    batchId: z.uuid().optional(),
    /** An emailed single-use link, or a one-time password shown once to the principal. */
    onboarding: z.enum(['invite', 'password']).default('invite'),
  })
  .refine((p) => p.batchId === undefined || p.role !== 'stores_manager', {
    // A Stores Manager never sees a batch (SPEC J3.11; review, 21 Dec 2026).
    path: ['batchId'],
    message: 'A Stores Manager is not in a batch. Leave the batch empty.',
  })
  .refine((p) => p.batchId === undefined || p.role !== 'chef', {
    // Nor does a chef (SPEC J13.2).
    path: ['batchId'],
    message: 'A chef is not in a batch. Leave the batch empty.',
  });
export type NewPersonInput = z.output<typeof NewPersonInput>;

/** Under 18 on the given day ('YYYY-MM-DD' strings compare in date order). */
export function isMinor(dateOfBirth: string, today: string): boolean {
  const [y, m, d] = dateOfBirth.split('-').map(Number);
  const adult = `${String((y ?? 0) + 18).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  return adult > today;
}

/**
 * Today at the college, by its own time zone, never the server's UTC day: until 05:30 in India UTC
 * is still the day before, so a parent letter dated today was refused as "in the future" and a
 * batch change was dated yesterday (found 6 Dec 2026). Reads the college's own row (row-level
 * security), so it works anywhere in a request or job.
 */
export async function collegeToday(db: Db, now = new Date()): Promise<string> {
  const { timezone } = await db.selectFrom('tenants').select('timezone').executeTakeFirstOrThrow();
  return todayIn(timezone, now);
}

/** Warnings go out this many days before the erasure (worker/retention.ts). */
export const RETENTION_WARNING_DAYS = 30;

/**
 * The day a batch's students would be erased, when that erasure is already being warned of (or
 * past): a course end there is either a typo or a finished course (audit A1). Null when far off.
 */
export async function erasureNear(db: Db, courseEndsOn: string): Promise<string | null> {
  const after = await setting(db, 'retention.after_course_days');
  const erasedOn = new Date(Date.parse(`${courseEndsOn}T00:00:00Z`) + after * 86_400_000);
  const warnFrom = new Date(erasedOn.getTime() - RETENTION_WARNING_DAYS * 86_400_000);
  return warnFrom.toISOString().slice(0, 10) > (await collegeToday(db))
    ? null
    : erasedOn.toISOString().slice(0, 10);
}

/**
 * A student joins only a batch whose records are not near their erasure: added to a finished
 * course, or one whose end was mistyped, they would be warned at once and erased a month later
 * (audit A1). The course end is corrected first, under Academic, where it is confirmed.
 */
export async function requireOpenBatch(db: Db, batchId: string): Promise<void> {
  const batch = await db
    .selectFrom('batches')
    .select(['name', sql<string>`course_ends_on::text`.as('ends')])
    .where('id', '=', batchId)
    .executeTakeFirst();
  if (!batch) return;
  const day = await erasureNear(db, batch.ends);
  if (day)
    throw new HttpError(
      409,
      'batch_ending',
      `${batch.name}'s course ends on ${batch.ends}, so a student added to it would be erased on ${day}. Check its course end under Academic first.`,
      [{ path: 'batchId', message: 'Check its course end under Academic first.' }],
    );
}

/** Problems with a new person that only the database can tell: duplicates, unknown batch. */
export async function conflicts(
  db: Db,
  p: { email?: string | undefined; urn?: string | undefined; batchId?: string | undefined },
): Promise<{ path: string; message: string }[]> {
  const [byEmail, byUrn, batch] = await Promise.all([
    p.email
      ? db.selectFrom('users').select('id').where('email', '=', p.email).executeTakeFirst()
      : undefined,
    p.urn
      ? db
          .selectFrom('users')
          .select('id')
          // In one form on both sides: a URN kept before the rule may not be (migration of 25 Dec).
          .where(
            sql<string>`upper(regexp_replace(normalize(urn, NFKC), '[[:space:]\u200B-\u200D\u2060\uFEFF]', '', 'g'))`,
            '=',
            normalizeUrn(p.urn),
          )
          .executeTakeFirst()
      : undefined,
    p.batchId
      ? db
          .selectFrom('batches')
          .select('id')
          .where('id', '=', p.batchId)
          .where('status', '=', 'active')
          .executeTakeFirst()
      : undefined,
  ]);
  const issues: { path: string; message: string }[] = [];
  if (byEmail)
    issues.push({ path: 'email', message: 'Someone in this college already has this email.' });
  if (byUrn) issues.push({ path: 'urn', message: 'Someone in this college already has this URN.' });
  if (p.batchId && !batch) issues.push({ path: 'batchId', message: 'There is no such batch.' });
  return issues;
}

export interface Onboarded {
  id: string;
  /** Only for onboarding 'password': shown once, never stored in clear. */
  oneTimePassword?: string;
}

/** A one-time password: 20 characters, about 120 bits, easy to read out. */
export const oneTimePassword = (): string => randomBytes(15).toString('base64url');

/**
 * Adds a person in the tenant in context, inside the caller's transaction: the user, role, batch,
 * audit entries and, for an invite, the email row and its job, all kept or none.
 */
export async function onboard(
  trx: Db,
  queue: Queue,
  actor: RequestUser,
  p: NewPersonInput,
  requestId: string,
  /** Who the audit names, where not the actor: the operator's tools say so ({ actorKind:
   * 'platform' }); the actor still requests the invite (`requested_by`). */
  auditAs?: AuditActor,
  /** A bulk caller's list: the entries go there, for one writeAudits at the end, so the college's
   * audit chain lock is not held while the rest are added (audit A91). Written at once otherwise. */
  audits?: AuditEntry[],
): Promise<Onboarded> {
  const note = (entry: AuditEntry) => (audits ? void audits.push(entry) : writeAudit(trx, entry));
  const issues = await conflicts(trx, p);
  if (issues.length > 0)
    throw new HttpError(409, 'conflict', 'Check the highlighted fields.', issues);
  const minor = p.dateOfBirth !== undefined && isMinor(p.dateOfBirth, await collegeToday(trx));
  const password = p.onboarding === 'password' ? oneTimePassword() : undefined;
  const { id } = await uniqueOr409(
    createPerson(trx, {
      email: p.email,
      name: p.name,
      urn: p.urn,
      // Kept only while the person is under 18 (DATA_MODEL section 8).
      dateOfBirth: minor ? p.dateOfBirth : undefined,
      password,
      mustChangePassword: true,
      status: 'invited',
      ageConfirmed: p.role !== 'student' || p.dateOfBirth !== undefined,
    }),
  );
  await assignRole(trx, id, p.role);
  const audit = {
    ...(auditAs ?? { actorId: actor.id }),
    entityType: 'user',
    entityId: id,
    requestId,
  };
  // The role only: whether someone is a minor is not kept in the append-only log.
  await note({ ...audit, action: 'person.created', after: { role: p.role } });
  if (p.batchId) {
    if (p.role === 'student') await requireOpenBatch(trx, p.batchId);
    await trx
      .insertInto('batch_members')
      .values({
        batch_id: p.batchId,
        user_id: id,
        member_kind: p.role === 'student' ? 'student' : 'faculty',
        joined_on: await collegeToday(trx),
      })
      .execute();
    await note({ ...audit, action: 'batch.joined', after: { batchId: p.batchId } });
  }
  if (password) {
    await note({ ...audit, action: 'password.one_time_set' });
    return { id, oneTimePassword: password };
  }
  await queueInvite(trx, queue, actor, id, requestId, auditAs, audits);
  return { id };
}

/** Queues an invite email in the caller's transaction: the job exists only if it commits. */
export async function queueInvite(
  trx: Db,
  queue: Queue,
  /** Who asked for it, in which college: a person of the college, or the person themself. */
  actor: Pick<RequestUser, 'id' | 'tenantId'>,
  userId: string,
  requestId: string,
  auditAs?: AuditActor,
  /** As for onboard(): a bulk caller's list. */
  audits?: AuditEntry[],
): Promise<void> {
  const email = await trx
    .insertInto('email_messages')
    .values({ user_id: userId, requested_by: actor.id, template: 'invite' })
    .returning('id')
    .executeTakeFirstOrThrow();
  await queue.send(
    QUEUES.email,
    { tenantId: actor.tenantId, emailId: email.id },
    { db: inTransaction(trx) },
  );
  const entry: AuditEntry = {
    ...(auditAs ?? { actorId: actor.id }),
    action: 'invite.queued',
    entityType: 'user',
    entityId: userId,
    requestId,
  };
  if (audits) audits.push(entry);
  else await writeAudit(trx, entry);
}

/**
 * Whom a person may see: everyone with people.manage (the principal); otherwise themselves and the
 * students of the batches they currently teach (SECURITY.md section 4).
 */
// The record-level rule behind visibleTo(), checked with can() on each person a list returns.
setResourceRule(
  'people.read',
  (user, person) =>
    user.permissions.has('people.manage') ||
    person.id === user.id ||
    (Array.isArray(person.teacherIds) && person.teacherIds.includes(user.id)),
);

/**
 * Ends a person's unused invite links: after an email fix or a one-time password. An ended link
 * expires at its creation time, so even an accept already under way (whose clock started before
 * this) finds it expired when it claims it.
 */
export async function endInvites(trx: Db, userId: string): Promise<void> {
  await trx
    .updateTable('invites')
    .set((eb) => ({ expires_at: eb.ref('created_at') }))
    .where('user_id', '=', userId)
    .where('used_at', 'is', null)
    .where('expires_at', '>', new Date())
    .execute();
}

export function visibleTo(db: Db, user: RequestUser) {
  const base = db.selectFrom('users');
  if (user.permissions.has('people.manage')) return base;
  return base.where((eb) =>
    eb.or([
      eb('users.id', '=', user.id),
      eb.exists(
        eb
          .selectFrom('batch_members as s')
          .innerJoin('batch_members as f', 'f.batch_id', 's.batch_id')
          .select('s.id')
          .whereRef('s.user_id', '=', 'users.id')
          .where('s.member_kind', '=', 'student')
          .where('s.left_on', 'is', null)
          .where('f.member_kind', '=', 'faculty')
          .where('f.left_on', 'is', null)
          .where('f.user_id', '=', user.id),
      ),
    ]),
  );
}

/** A college principal's name and address, checked as anyone's: before anything is made. */
export const PrincipalInput = z.object({ name: PersonName, email: PersonEmail });

/**
 * A college's principal, by email (tenant:create --invite-principal, principal:invite): they choose
 * their own password from the link, so no password is ever made, shown or kept by anyone else.
 * Asked again while they are still invited, a new invite goes out: the way back from an expired or
 * lost link, or a college whose principal was never added. There is no one to ask for the invite,
 * so the principal is its requester; the audit names the operator. Returns the principal's id.
 */
export async function invitePrincipal(
  db: Db,
  queue: Queue,
  tenantId: string,
  input: { email: string; name: string },
  /** Add a second principal on purpose (Kishan, 16 Dec 2026); never by a mistyped address. */
  another = false,
): Promise<string> {
  const p = PrincipalInput.parse(input);
  const platform: AuditActor = { actorKind: 'platform' };
  return runWithTenant(tenantId, () =>
    db.transaction().execute(async (trx) => {
      const existing = await trx
        .selectFrom('users as u')
        .leftJoin('user_roles as ur', 'ur.user_id', 'u.id')
        .leftJoin('roles as r', 'r.id', 'ur.role_id')
        .select(['u.id', 'u.status', 'r.key as role'])
        .where('u.email', '=', p.email)
        .execute();
      const [first] = existing;
      if (first) {
        if (!existing.some((row) => row.role === 'principal'))
          throw new Error("This address belongs to someone who is not this college's principal.");
        if (first.status !== 'invited')
          throw new Error('This principal has already chosen a password: nothing to send.');
        await queueInvite(
          trx,
          queue,
          { id: first.id, tenantId },
          first.id,
          'principal-invite',
          platform,
        );
        return first.id;
      }
      // A college has one principal here: a mistyped address must not make a second one, whose
      // mailbox would then hold the key to every student's records.
      const principal = await trx
        .selectFrom('users as u')
        .innerJoin('user_roles as ur', 'ur.user_id', 'u.id')
        .innerJoin('roles as r', 'r.id', 'ur.role_id')
        .select('u.id')
        .where('r.key', '=', 'principal')
        .where('u.status', '!=', USER_STATUS.erased)
        .executeTakeFirst();
      if (principal && !another)
        throw new Error(
          'This college already has a principal; to send theirs again, use their address, or add --another for a second principal.',
        );
      const { id } = await createPerson(trx, {
        email: p.email,
        name: p.name,
        mustChangePassword: true,
        status: 'invited',
      });
      await assignRole(trx, id, 'principal');
      await writeAudit(trx, {
        ...platform,
        action: 'person.created',
        entityType: 'user',
        entityId: id,
      });
      await writeAudit(trx, {
        ...platform,
        action: 'role.assigned',
        entityType: 'user',
        entityId: id,
        after: { role: 'principal' },
      });
      await queueInvite(trx, queue, { id, tenantId }, id, 'tenant-create', platform);
      return id;
    }),
  );
}
