// People and permissions (J1): list, add, edit, batch changes, invites, grants and CSV import.
import { endResetLinks, setPassword } from '@praxis/auth';
import {
  inTransaction,
  QUEUES,
  sql,
  writeAudit,
  writeAudits,
  type AuditEntry,
  type Db,
  type Queue,
} from '@praxis/db';
import { AVATAR_KEYS, can, GRANTABLE, normalizeUrn, type RequestUser } from '@praxis/shared';
import type { Storage } from '@praxis/storage';
import { z } from 'zod';
import { parseCsv } from '../csv.ts';
import {
  conflicts,
  endInvites,
  Urn,
  erasureNear,
  requireOpenBatch,
  isMinor,
  NewPersonInput,
  onboard,
  oneTimePassword,
  queueInvite,
  collegeToday,
  visibleTo,
} from '../people.ts';
import { pictureOf, picturesOf } from '../pictures.ts';
import { isStudent, Modes, Profile, profileModes, readProfile, shown } from '../profiles.ts';
import { sendPhoto } from './pictures.ts';
import { HttpError, requireRecentCheck, uniqueOr409, type Router } from '../routes.ts';
import { isPrincipal, principalRefused } from './removal.ts';

const PersonView = z.object({
  id: z.string(),
  name: z.string(),
  email: z.string(),
  urn: z.string().nullable(),
  roles: z.array(z.string()),
  status: z.string(),
  minor: z.boolean(),
  batch: z.object({ id: z.string(), name: z.string() }).nullable(),
  /** The newest invite email's delivery state, if one was sent. */
  invite: z.string().nullable(),
  /** When a deletion in its grace becomes erasure (J12.2). */
  deletionScheduledFor: z.string().nullable(),
  /** What they show: their photo (by id, also its version) or avatar, as allowed and consented. */
  picture: z.object({ avatar: z.enum(AVATAR_KEYS).nullable(), photoId: z.string().nullable() }),
});

const IdParams = z.object({ id: z.uuid() });
const ImportBody = z.object({ csv: z.string().min(1).max(900_000) });

const notFound = () => new HttpError(404, 'not_found', 'There is no such person.');

async function findPerson(db: Db, user: RequestUser, id: string) {
  const person = await visibleTo(db, user)
    .select(['users.id', 'users.status', 'users.email', 'users.urn'])
    .where('users.id', '=', id)
    // An erased person is an empty record: nothing is written back onto it.
    .where('users.status', '!=', 'erased')
    .executeTakeFirst();
  if (!person) throw notFound();
  return person;
}

/** Who teaches the person's current batch: the people.read rule checks it. */
async function teachersOf(db: Db, userId: string): Promise<string[]> {
  const rows = await db
    .selectFrom('batch_members as s')
    .innerJoin('batch_members as f', (j) =>
      j.onRef('f.batch_id', '=', 's.batch_id').onRef('f.tenant_id', '=', 's.tenant_id'),
    )
    .select('f.user_id')
    .where('s.user_id', '=', userId)
    .where('s.member_kind', '=', 'student')
    .where('s.left_on', 'is', null)
    .where('f.member_kind', '=', 'faculty')
    .where('f.left_on', 'is', null)
    .execute();
  return rows.map((r) => r.user_id);
}

async function rolesOf(db: Db, userId: string): Promise<string[]> {
  const rows = await db
    .selectFrom('user_roles')
    .innerJoin('roles', (j) =>
      j
        .onRef('roles.id', '=', 'user_roles.role_id')
        .onRef('roles.tenant_id', '=', 'user_roles.tenant_id'),
    )
    .select('roles.key')
    .where('user_roles.user_id', '=', userId)
    .execute();
  return rows.map((r) => r.key);
}

/**
 * At most this many people in one answer, and the answer says when there are more: staff lists
 * are capped against bulk reading (SECURITY.md section 7). The screen searches for the rest.
 */
export const PEOPLE_CAP = 200;

export function registerPeople(
  router: Router,
  db: Db,
  queue: Queue,
  storage: Storage | undefined,
): void {
  router.guarded({
    method: 'GET',
    url: '/api/people',
    permission: 'people.read',
    query: z.object({
      q: z.string().trim().max(100).optional(),
      /** One role key, or several joined by commas. */
      role: z.string().max(100).optional(),
    }),
    response: z.object({ items: z.array(PersonView), capped: z.boolean() }),
    handler: async ({ user, query }) => {
      let rows = visibleTo(db, user).select((eb) => [
        'users.id',
        'users.name',
        'users.email',
        'users.urn',
        'users.status',
        'users.minor_until',
        'users.deletion_scheduled_for',
        sql<string[]>`coalesce((select array_agg(r.key order by r.key) from user_roles ur
          join roles r on r.id = ur.role_id and r.tenant_id = ur.tenant_id
          where ur.user_id = users.id), '{}')`.as('roles'),
        sql<{
          id: string;
          name: string;
        } | null>`(select json_build_object('id', b.id, 'name', b.name)
          from batch_members bm join batches b on b.id = bm.batch_id and b.tenant_id = bm.tenant_id
          where bm.user_id = users.id and bm.member_kind = 'student' and bm.left_on is null)`.as(
          'batch',
        ),
        eb
          .selectFrom('email_messages')
          .select('email_messages.status')
          .whereRef('email_messages.user_id', '=', 'users.id')
          .where('email_messages.template', '=', 'invite')
          .orderBy('email_messages.created_at', 'desc')
          .limit(1)
          .as('invite'),
        // Who teaches the person's current batch: the people.read rule checks it.
        sql<string[]>`coalesce((select array_agg(f.user_id) from batch_members s
          join batch_members f on f.batch_id = s.batch_id and f.tenant_id = s.tenant_id
          where s.user_id = users.id and s.member_kind = 'student' and s.left_on is null
            and f.member_kind = 'faculty' and f.left_on is null), '{}')`.as('teacher_ids'),
      ]);
      if (query.q) {
        const like = `%${query.q.replaceAll(/[\\%_]/g, (c) => `\\${c}`)}%`;
        rows = rows.where((eb) =>
          eb.or([
            eb('users.name', 'ilike', like),
            eb('users.email', 'ilike', like),
            eb('users.urn', 'ilike', like),
          ]),
        );
      }
      // In the query, before the cap: filtered after it, people past the cap were lost without a
      // word (found 5 Dec 2026).
      if (query.role) {
        const keys = query.role.split(',');
        rows = rows.where((eb) =>
          eb.exists(
            eb
              .selectFrom('user_roles as ur')
              .innerJoin('roles as r', (join) =>
                join.onRef('r.id', '=', 'ur.role_id').onRef('r.tenant_id', '=', 'ur.tenant_id'),
              )
              .select('ur.user_id')
              .whereRef('ur.user_id', '=', 'users.id')
              .where('r.key', 'in', keys),
          ),
        );
      }
      const found = await rows
        .where('users.status', '!=', 'erased')
        .orderBy('users.name')
        .orderBy('users.id')
        .limit(PEOPLE_CAP + 1)
        .execute();
      const day = await collegeToday(db);
      const allowed = found
        .slice(0, PEOPLE_CAP)
        .filter((r) => can(user, 'people.read', { id: r.id, teacherIds: r.teacher_ids }));
      const pictures = await picturesOf(
        db,
        allowed.map((r) => r.id),
      );
      const items = allowed.map(({ teacher_ids: _teachers, ...r }) => ({
        ...r,
        minor: r.minor_until !== null && r.minor_until > day,
        invite: r.invite ?? null,
        deletionScheduledFor: r.deletion_scheduled_for?.toISOString() ?? null,
        picture: pictures.get(r.id) ?? { avatar: null, photoId: null },
      }));
      return { items, capped: found.length > PEOPLE_CAP };
    },
  });

  // A person's profile, for whoever may see that person (the principal; a professor, the students
  // they teach), without what the college does not ask for.
  router.guarded({
    method: 'GET',
    url: '/api/people/:id/profile',
    permission: 'people.read',
    params: IdParams,
    response: z.object({ profile: Profile, modes: Modes, student: z.boolean() }),
    handler: async ({ user, params }) => {
      const person = await findPerson(db, user, params.id);
      if (!can(user, 'people.read', { id: person.id, teacherIds: await teachersOf(db, person.id) }))
        throw notFound();
      const [modes, profile, roles] = await Promise.all([
        profileModes(db),
        readProfile(db, person.id),
        rolesOf(db, person.id),
      ]);
      const student = isStudent(roles);
      return { profile: shown(modes, profile, student), modes, student };
    },
  });

  // A person's photo, for whoever may see them, while it is allowed and consented.
  router.guarded({
    method: 'GET',
    url: '/api/people/:id/photo',
    permission: 'people.read',
    params: IdParams,
    handler: async ({ user, params, reply }) => {
      const person = await findPerson(db, user, params.id);
      if (!can(user, 'people.read', { id: person.id, teacherIds: await teachersOf(db, person.id) }))
        throw notFound();
      const { photoId } = await pictureOf(db, person.id);
      if (!photoId) throw new HttpError(404, 'not_found', 'There is no photo.');
      return sendPhoto(db, storage, photoId, reply);
    },
  });

  router.guarded({
    method: 'POST',
    url: '/api/people',
    permission: 'people.manage',
    body: NewPersonInput,
    response: z.object({ id: z.string(), oneTimePassword: z.string().optional() }),
    handler: async ({ user, body, req }) => {
      // Putting a professor on a batch opens its students' records to them, as the faculty
      // route does: the same fresh check.
      if (body.role === 'professor' && body.batchId) requireRecentCheck(user);
      return db.transaction().execute((trx) => onboard(trx, queue, user, body, req.id));
    },
  });

  router.guarded({
    method: 'PATCH',
    url: '/api/people/:id',
    permission: 'people.manage',
    params: IdParams,
    body: z
      .object({
        name: z.string().trim().min(1).max(200),
        email: z
          .email()
          .max(254)
          .transform((e) => e.toLowerCase()),
        urn: Urn.nullable(),
        dateOfBirth: z.iso.date().nullable(),
      })
      .partial(),
    response: z.object({ ok: z.literal(true) }),
    handler: async ({ user, params, body, req }) => {
      const person = await findPerson(db, user, params.id);
      const emailChanges = body.email !== undefined && body.email !== person.email;
      // A new email would let a reset link take another principal's account (audit A56).
      if (emailChanges && params.id !== user.id && (await isPrincipal(db, params.id)))
        throw principalRefused();
      // A new email decides where sign-in links go, and a date of birth decides the minor lock:
      // both are sensitive changes.
      if (emailChanges || body.dateOfBirth !== undefined) requireRecentCheck(user);
      const issues = await conflicts(db, {
        email: body.email !== person.email ? body.email : undefined,
        urn: body.urn && body.urn !== person.urn ? body.urn : undefined,
      });
      if (issues.length > 0)
        throw new HttpError(409, 'conflict', 'Check the highlighted fields.', issues);
      const changes = {
        ...(body.name === undefined ? {} : { name: body.name }),
        ...(body.email === undefined ? {} : { email: body.email }),
        ...(body.urn === undefined ? {} : { urn: body.urn }),
        // Kept only while the person is under 18.
        ...(body.dateOfBirth === undefined
          ? {}
          : {
              date_of_birth:
                body.dateOfBirth && isMinor(body.dateOfBirth, await collegeToday(db))
                  ? body.dateOfBirth
                  : null,
              // A date given by the principal answers the first sign-in question too.
              ...(body.dateOfBirth ? { age_confirmed_at: new Date() } : {}),
            }),
      };
      if (Object.keys(changes).length === 0) return { ok: true as const };
      await db.transaction().execute(async (trx) => {
        await uniqueOr409(
          trx.updateTable('users').set(changes).where('id', '=', params.id).execute(),
        );
        // Links mailed to the old address stop working: invites, and reset links (review, 5 Dec 2026).
        if (emailChanges) {
          await endInvites(trx, params.id);
          await endResetLinks(trx, params.id);
        }
        // Field names only: the audit log holds no personal data.
        await writeAudit(trx, {
          actorId: user.id,
          action: 'person.updated',
          entityType: 'user',
          entityId: params.id,
          after: { fields: Object.keys(body) },
          requestId: req.id,
        });
      });
      return { ok: true as const };
    },
  });

  router.guarded({
    method: 'POST',
    url: '/api/people/:id/batch',
    permission: 'people.manage',
    params: IdParams,
    body: z.object({ batchId: z.uuid() }),
    response: z.object({ ok: z.literal(true) }),
    handler: async ({ user, params, body, req }) => {
      await findPerson(db, user, params.id);
      if (!(await rolesOf(db, params.id)).includes('student'))
        throw new HttpError(400, 'not_a_student', 'Only students change batch here.');
      const batch = await db
        .selectFrom('batches')
        .select('id')
        .where('id', '=', body.batchId)
        .where('status', '=', 'active')
        .executeTakeFirst();
      if (!batch)
        throw new HttpError(409, 'conflict', 'There is no such batch.', [
          { path: 'batchId', message: 'There is no such batch.' },
        ]);
      await db.transaction().execute(async (trx) => {
        const current = await trx
          .selectFrom('batch_members')
          .select(['id', 'batch_id'])
          .where('user_id', '=', params.id)
          .where('member_kind', '=', 'student')
          .where('left_on', 'is', null)
          .forUpdate()
          .executeTakeFirst();
        if (current?.batch_id === body.batchId) return;
        // Back into a batch they were in: its course end already counts for their records, so
        // putting a mistaken move right is never refused (review).
        const before = await trx
          .selectFrom('batch_members')
          .select('id')
          .where('user_id', '=', params.id)
          .where('batch_id', '=', body.batchId)
          .where('member_kind', '=', 'student')
          .executeTakeFirst();
        if (!before) await requireOpenBatch(trx, body.batchId);
        // History is kept: the old membership is closed, not changed (J1.4).
        if (current) {
          await trx
            .updateTable('batch_members')
            .set({ left_on: await collegeToday(trx) })
            .where('id', '=', current.id)
            .execute();
        }
        await trx
          .insertInto('batch_members')
          .values({
            batch_id: body.batchId,
            user_id: params.id,
            member_kind: 'student',
            joined_on: await collegeToday(trx),
          })
          .execute();
        await writeAudit(trx, {
          actorId: user.id,
          action: 'batch.changed',
          entityType: 'user',
          entityId: params.id,
          before: { batchId: current?.batch_id ?? null },
          after: { batchId: body.batchId },
          requestId: req.id,
        });
      });
      return { ok: true as const };
    },
  });

  router.guarded({
    method: 'POST',
    url: '/api/people/:id/invite',
    permission: 'people.manage',
    params: IdParams,
    response: z.object({ ok: z.literal(true) }),
    handler: async ({ user, params, req }) => {
      const person = await findPerson(db, user, params.id);
      // An active person has their own password: a new one goes through the one-time password,
      // which needs the fresh check, never through a link to a possibly changed address.
      if (person.status !== 'invited')
        throw new HttpError(
          409,
          'already_active',
          'This person has already set their password. Make a one-time password instead.',
        );
      await db.transaction().execute((trx) => queueInvite(trx, queue, user, params.id, req.id));
      return { ok: true as const };
    },
  });

  // Signs a person out everywhere without blocking them or replacing their password
  // (ASVS V7.4.5): a phone lost, a session left open. They sign in again as usual.
  router.guarded({
    method: 'POST',
    url: '/api/people/:id/sessions/end',
    permission: 'people.manage',
    recentCheck: true,
    params: IdParams,
    response: z.object({ ended: z.number() }),
    handler: async ({ user, params, req }) => {
      await findPerson(db, user, params.id);
      if (params.id !== user.id && (await isPrincipal(db, params.id))) throw principalRefused();
      return db.transaction().execute(async (trx) => {
        const result = await trx
          .deleteFrom('auth_sessions')
          .where('user_id', '=', params.id)
          .where('id', '!=', user.sessionId)
          .executeTakeFirst();
        const ended = Number(result.numDeletedRows);
        await writeAudit(trx, {
          actorId: user.id,
          action: 'person.sessions_ended',
          entityType: 'user',
          entityId: params.id,
          after: { ended },
          requestId: req.id,
        });
        return { ended };
      });
    },
  });

  router.guarded({
    method: 'POST',
    url: '/api/people/:id/one-time-password',
    permission: 'people.manage',
    recentCheck: true,
    params: IdParams,
    response: z.object({ oneTimePassword: z.string() }),
    handler: async ({ user, params, req }) => {
      const person = await findPerson(db, user, params.id);
      if (params.id !== user.id && (await isPrincipal(db, params.id))) throw principalRefused();
      if (person.status !== 'invited' && person.status !== 'active')
        throw new HttpError(409, 'inactive', 'This account is blocked or being deleted.');
      const password = oneTimePassword();
      await db.transaction().execute(async (trx) => {
        // The person's row first: an invite email being sent right now holds it, so this waits
        // and then ends that link too. Invite emails still queued are called off.
        await trx
          .updateTable('users')
          .set({ must_change_password: true })
          .where('id', '=', params.id)
          .execute();
        await trx
          .updateTable('email_messages')
          .set({ status: 'failed', error: 'replaced by a one-time password' })
          .where('user_id', '=', params.id)
          .where('template', '=', 'invite')
          .where('status', '=', 'queued')
          .execute();
        await endInvites(trx, params.id);
        await endResetLinks(trx, params.id);
        await setPassword(trx, params.id, password);
        await trx.deleteFrom('auth_sessions').where('user_id', '=', params.id).execute();
        if (person.status === 'active') {
          // Their own password is replaced: they are told, as for any password change.
          const email = await trx
            .insertInto('email_messages')
            .values({ user_id: params.id, requested_by: user.id, template: 'password_changed' })
            .returning('id')
            .executeTakeFirstOrThrow();
          await queue.send(
            QUEUES.email,
            { tenantId: user.tenantId, emailId: email.id },
            { db: inTransaction(trx) },
          );
        }
        await writeAudit(trx, {
          actorId: user.id,
          action: 'password.one_time_set',
          entityType: 'user',
          entityId: params.id,
          requestId: req.id,
        });
      });
      return { oneTimePassword: password };
    },
  });

  // A professor's, chef's or any other person's lost second step (Kishan, 28 Dec 2026): their
  // passkeys, authenticator app and backup codes go, they are signed out and told by email, and
  // staff set up a new one at the next sign-in. Their password stays.
  router.guarded({
    method: 'POST',
    url: '/api/people/:id/second-step/reset',
    permission: 'people.manage',
    recentCheck: true,
    params: IdParams,
    response: z.object({ ok: z.literal(true) }),
    handler: async ({ user, params, req }) => {
      const person = await findPerson(db, user, params.id);
      // Their own is changed under Security, where the one they have is asked for.
      if (params.id === user.id)
        throw new HttpError(409, 'own', 'Change your own second step under Security.');
      if (await isPrincipal(db, params.id)) throw principalRefused();
      if (person.status !== 'active')
        throw new HttpError(409, 'inactive', 'This account is not active.');
      await db.transaction().execute(async (trx) => {
        await trx
          .updateTable('users')
          .set({ two_factor_enabled: false })
          .where('id', '=', params.id)
          .execute();
        for (const table of [
          'auth_passkeys',
          'auth_two_factors',
          'auth_code_uses',
          'auth_sessions',
        ] as const)
          await trx.deleteFrom(table).where('user_id', '=', params.id).execute();
        const email = await trx
          .insertInto('email_messages')
          .values({ user_id: params.id, requested_by: user.id, template: 'second_step_reset' })
          .returning('id')
          .executeTakeFirstOrThrow();
        await queue.send(
          QUEUES.email,
          { tenantId: user.tenantId, emailId: email.id },
          { db: inTransaction(trx) },
        );
        await writeAudit(trx, {
          actorId: user.id,
          action: 'person.second_step_reset',
          entityType: 'user',
          entityId: params.id,
          requestId: req.id,
        });
      });
      return { ok: true as const };
    },
  });

  registerGrants(router, db);
  registerImport(router, db, queue);
}

const GrantView = z.object({
  id: z.string(),
  permission: z.string(),
  /** allow adds the permission; deny takes away one the person's role gives. */
  effect: z.enum(['allow', 'deny']),
  validUntil: z.string().nullable(),
  revokedAt: z.string().nullable(),
  createdAt: z.string(),
});

function registerGrants(router: Router, db: Db): void {
  router.guarded({
    method: 'GET',
    url: '/api/people/:id/grants',
    permission: 'permissions.manage',
    params: IdParams,
    response: z.array(GrantView),
    handler: async ({ user, params }) => {
      await findPerson(db, user, params.id);
      const rows = await db
        .selectFrom('user_permission_grants')
        .select(['id', 'permission_key', 'effect', 'valid_until', 'revoked_at', 'created_at'])
        .where('user_id', '=', params.id)
        .orderBy('created_at', 'desc')
        .execute();
      return rows.map((r) => ({
        id: r.id,
        permission: r.permission_key,
        effect: r.effect === 'deny' ? ('deny' as const) : ('allow' as const),
        validUntil: r.valid_until?.toISOString() ?? null,
        revokedAt: r.revoked_at?.toISOString() ?? null,
        createdAt: r.created_at.toISOString(),
      }));
    },
  });

  router.guarded({
    method: 'POST',
    url: '/api/people/:id/grants',
    permission: 'permissions.manage',
    recentCheck: true,
    params: IdParams,
    body: z.object({
      permission: z.string().refine((p) => GRANTABLE.some((g) => g === p), 'Not grantable'),
      validUntil: z.iso.datetime().optional(),
      /** deny takes the permission away from this person though their role gives it. Required:
       * a screen from before deny existed must fail, not do the opposite of what it shows. */
      effect: z.enum(['allow', 'deny']),
    }),
    response: z.object({ id: z.string() }),
    handler: async ({ user, params, body, req }) => {
      await findPerson(db, user, params.id);
      if (!(await rolesOf(db, params.id)).includes('professor'))
        throw new HttpError(400, 'not_staff', 'Only professors can be given this.');
      return db.transaction().execute(async (trx) => {
        const active = await trx
          .selectFrom('user_permission_grants')
          .select(['id', 'effect'])
          .where('user_id', '=', params.id)
          .where('permission_key', '=', body.permission)
          .where('revoked_at', 'is', null)
          .where((eb) => eb.or([eb('valid_until', 'is', null), eb('valid_until', '>', new Date())]))
          .execute();
        if (active.some((g) => g.effect === body.effect))
          throw new HttpError(409, 'already_granted', 'This person already has it.');
        // One answer per person and permission: the opposite one, if any, ends now, and is audited.
        if (active.length > 0) {
          await trx
            .updateTable('user_permission_grants')
            .set({ revoked_at: new Date() })
            .where(
              'id',
              'in',
              active.map((g) => g.id),
            )
            .execute();
          for (const ended of active)
            await writeAudit(trx, {
              actorId: user.id,
              action: 'grant.revoked',
              entityType: 'user',
              entityId: params.id,
              before: { permission: body.permission, effect: ended.effect, grantId: ended.id },
              requestId: req.id,
            });
        }
        const grant = await trx
          .insertInto('user_permission_grants')
          .values({
            user_id: params.id,
            permission_key: body.permission,
            effect: body.effect,
            granted_by: user.id,
            valid_until: body.validUntil ? new Date(body.validUntil) : null,
          })
          .returning('id')
          .executeTakeFirstOrThrow();
        await writeAudit(trx, {
          actorId: user.id,
          action: 'grant.added',
          entityType: 'user',
          entityId: params.id,
          after: {
            permission: body.permission,
            effect: body.effect,
            validUntil: body.validUntil ?? null,
          },
          requestId: req.id,
        });
        return { id: grant.id };
      });
    },
  });

  router.guarded({
    method: 'POST',
    url: '/api/people/:id/grants/:grantId/revoke',
    permission: 'permissions.manage',
    recentCheck: true,
    params: z.object({ id: z.uuid(), grantId: z.uuid() }),
    response: z.object({ ok: z.literal(true) }),
    handler: async ({ user, params, req }) => {
      await db.transaction().execute(async (trx) => {
        const revoked = await trx
          .updateTable('user_permission_grants')
          .set({ revoked_at: new Date() })
          .where('id', '=', params.grantId)
          .where('user_id', '=', params.id)
          .where('revoked_at', 'is', null)
          .returning(['permission_key', 'effect'])
          .executeTakeFirst();
        if (!revoked) throw new HttpError(404, 'not_found', 'There is no such grant.');
        await writeAudit(trx, {
          actorId: user.id,
          action: 'grant.revoked',
          entityType: 'user',
          entityId: params.id,
          // Revoking a deny gives the permission back; revoking an allow takes it away.
          before: { permission: revoked.permission_key, effect: revoked.effect },
          requestId: req.id,
        });
      });
      return { ok: true as const };
    },
  });
}

const ImportRow = z.object({
  line: z.number(),
  status: z.enum(['new', 'exists', 'error']),
  name: z.string(),
  problems: z.array(z.string()),
  /** Imported anyway, with something to add later (Kishan, 15 Dec 2026). */
  warnings: z.array(z.string()),
});
const ImportReport = z.object({
  rows: z.array(ImportRow),
  created: z.number(),
  existing: z.number(),
  errors: z.number(),
});
type ImportRow = z.output<typeof ImportRow>;

const COLUMNS = ['name', 'email', 'urn', 'date_of_birth', 'programme', 'batch', 'role'] as const;
/** The spreadsheet's own column names, for problems that name the cell. */
const COLUMN_LABELS: Record<string, string> = {
  name: 'Name',
  email: 'Email',
  urn: 'URN',
  dateOfBirth: 'Date of birth',
  batchId: 'Batch',
};
// One import runs in one transaction that holds the college's audit lock: the people it adds are
// kept to a class list. The file itself may be longer: an exported list of the whole college with
// new people added at its end (rows already here cost one lookup between them).
const MAX_ROWS = 5000;
const MAX_NEW = 1000;
const counted = (n: number) => n.toLocaleString('en-US');

/** Reads and checks every row. Nothing is written. */
async function checkImport(db: Db, csv: string) {
  const [first, ...records] = parseCsv(csv);
  const header = first?.cells ?? [];
  if (records.length > MAX_ROWS)
    throw new HttpError(
      400,
      'too_many_rows',
      `Import at most ${counted(MAX_ROWS)} rows at a time.`,
    );
  const index = new Map(header.map((h, i) => [h.trim().toLowerCase().replaceAll(' ', '_'), i]));
  const missing = ['name', 'email'].filter((c) => !index.has(c));
  if (missing.length > 0)
    throw new HttpError(
      400,
      'bad_header',
      `The first row must name the columns: ${COLUMNS.join(', ')}.`,
    );
  const cell = (line: string[], column: (typeof COLUMNS)[number]) => {
    const i = index.get(column);
    return i === undefined ? '' : (line[i] ?? '').trim();
  };
  const batches = await db
    .selectFrom('batches')
    .innerJoin('programmes', 'programmes.id', 'batches.programme_id')
    .select([
      'batches.id',
      'batches.name',
      'programmes.code',
      sql<string>`batches.course_ends_on::text`.as('ends'),
    ])
    .where('batches.status', '=', 'active')
    .execute();
  // A batch near its students' erasure takes no new student (audit A1).
  const ending = new Map<string, string>();
  for (const b of batches) {
    const day = await erasureNear(db, b.ends);
    if (day) ending.set(b.id, day);
  }
  // Everyone the file names who is already here, in one query.
  const named = [
    ...new Set(records.map((r) => cell(r.cells, 'email').toLowerCase()).filter(Boolean)),
  ];
  const here = new Set(
    named.length === 0
      ? []
      : (await db.selectFrom('users').select('email').where('email', 'in', named).execute()).map(
          (u) => u.email,
        ),
  );
  const seen = new Set<string>();
  const rows: (ImportRow & { input?: NewPersonInput })[] = [];
  for (const [n, record] of records.entries()) {
    const line = record.cells;
    const problems: string[] = [];
    const batchName = cell(line, 'batch').toLowerCase();
    const programme = cell(line, 'programme').toLowerCase();
    const matching = batchName
      ? batches.filter(
          (b) =>
            b.name.toLowerCase() === batchName &&
            (!programme || b.code.toLowerCase() === programme),
        )
      : [];
    if (batchName && matching.length === 0)
      problems.push('Batch: there is no such batch. Check its name, and the programme code.');
    if (matching.length > 1)
      problems.push('Programme: more than one programme has this batch. Add the programme code.');
    const parsed = NewPersonInput.safeParse({
      name: cell(line, 'name'),
      email: cell(line, 'email'),
      role: cell(line, 'role').toLowerCase() || 'student',
      urn: cell(line, 'urn') || undefined,
      dateOfBirth: cell(line, 'date_of_birth') || undefined,
      batchId: matching.length === 1 ? matching[0]?.id : undefined,
      onboarding: 'invite',
    });
    // Each problem names its column, so the principal knows which cell to fix (Kishan, 15 Dec 2026).
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        const field = String(issue.path[0] ?? '');
        problems.push(
          field === 'dateOfBirth'
            ? 'Date of birth: write it as YYYY-MM-DD, for example 2008-05-14, or leave it empty.'
            : field === 'role'
              ? 'Role: write student, professor, stores_manager or chef.'
              : `${COLUMN_LABELS[field] ?? field}: ${issue.message}`,
        );
      }
    }
    const closing =
      parsed.success && parsed.data.role === 'student' && parsed.data.batchId
        ? ending.get(parsed.data.batchId)
        : undefined;
    if (closing)
      problems.push(
        `Batch: its course end means this student would be erased on ${closing}. Check its course end under Academic first.`,
      );
    const warnings: string[] = [];
    if (parsed.success && parsed.data.role === 'student') {
      if (!parsed.data.urn) warnings.push('URN is empty: add it later on the person’s sheet.');
      if (!parsed.data.dateOfBirth)
        warnings.push('Date of birth is empty: the student is asked for it at first sign-in.');
    }
    const email = cell(line, 'email').toLowerCase();
    const key = (parsed.success ? parsed.data.email : email) || `#${n}`;
    const urn = normalizeUrn(cell(line, 'urn'));
    const repeated = seen.has(key) || (urn !== '' && seen.has(`urn:${urn}`));
    seen.add(key);
    if (urn) seen.add(`urn:${urn}`);
    const row = { line: record.line, name: cell(line, 'name'), problems, warnings };
    if (repeated) {
      rows.push({
        ...row,
        status: 'error',
        problems: [...problems, 'Email or URN: this person is in the file twice.'],
      });
      continue;
    }
    // Someone already here is left as they are, whatever else the row says: an exported list
    // (no dates of birth) with new people added at its end comes back without a red row each.
    if (here.has(email)) {
      rows.push({ ...row, status: 'exists', problems: [], warnings: [] });
      continue;
    }
    if (problems.length > 0 || !parsed.success) {
      rows.push({ ...row, status: 'error' });
      continue;
    }
    const clashes = await conflicts(db, { email: parsed.data.email, urn: parsed.data.urn });
    const sameEmail = clashes.some((c) => c.path === 'email');
    if (sameEmail) rows.push({ ...row, status: 'exists' });
    else if (clashes.length > 0)
      rows.push({
        ...row,
        status: 'error',
        problems: ['URN: someone else in the college has it.'],
      });
    else rows.push({ ...row, status: 'new', input: parsed.data });
  }
  if (rows.filter((r) => r.status === 'new').length > MAX_NEW)
    throw new HttpError(
      400,
      'too_many_rows',
      `Import at most ${counted(MAX_NEW)} new people at a time: put the rest in a second file.`,
    );
  return rows;
}

const summary = (rows: ImportRow[], created: number) => ({
  rows: rows.map(({ line, status, name, problems, warnings }) => ({
    line,
    status,
    name,
    problems,
    warnings,
  })),
  created,
  existing: rows.filter((r) => r.status === 'exists').length,
  errors: rows.filter((r) => r.status === 'error').length,
});

const ExportRow = z.object({
  name: z.string(),
  email: z.string().nullable(),
  urn: z.string().nullable(),
  programme: z.string().nullable(),
  batch: z.string().nullable(),
  role: z.string(),
  status: z.string(),
});

function registerImport(router: Router, db: Db, queue: Queue): void {
  // The college's list in the import's columns, for the principal's own records (Kishan, 9 Dec
  // 2026). A data export: a fresh check, and audited. Dates of birth are never in it.
  router.guarded({
    method: 'POST',
    url: '/api/people/export',
    permission: 'people.manage',
    recentCheck: true,
    rateLimit: { max: 10, timeWindow: '1 hour', per: 'session' },
    response: z.object({ people: z.array(ExportRow) }),
    handler: async ({ user, req }) =>
      db.transaction().execute(async (trx) => {
        const found = await visibleTo(trx, user)
          .select([
            'users.name',
            'users.email',
            'users.urn',
            'users.status',
            sql<string[]>`coalesce((select array_agg(r.key order by r.key) from user_roles ur
              join roles r on r.id = ur.role_id and r.tenant_id = ur.tenant_id
              where ur.user_id = users.id), '{}')`.as('roles'),
            sql<{ batch: string; programme: string } | null>`(select json_build_object(
                'batch', b.name, 'programme', p.code)
              from batch_members bm
              join batches b on b.id = bm.batch_id and b.tenant_id = bm.tenant_id
              join programmes p on p.id = b.programme_id and p.tenant_id = b.tenant_id
              where bm.user_id = users.id and bm.member_kind = 'student' and bm.left_on is null)`.as(
              'place',
            ),
          ])
          .where('users.status', '!=', 'erased')
          .orderBy('users.name')
          .orderBy('users.id')
          .execute();
        await writeAudit(trx, {
          actorId: user.id,
          action: 'people.exported',
          entityType: 'tenant',
          entityId: user.tenantId,
          after: { count: found.length },
          requestId: req.id,
        });
        return {
          people: found.map((r) => ({
            name: r.name,
            email: r.email,
            urn: r.urn,
            programme: r.place?.programme ?? null,
            batch: r.place?.batch ?? null,
            role: r.roles.join(', '),
            status: r.status,
          })),
        };
      }),
  });

  // The check writes nothing, so it needs no re-check; the import itself is a bulk action.
  router.guarded({
    method: 'POST',
    url: '/api/people/import/check',
    permission: 'people.manage',
    body: ImportBody,
    response: ImportReport,
    handler: async ({ body }) => summary(await checkImport(db, body.csv), 0),
  });

  router.guarded({
    method: 'POST',
    url: '/api/people/import',
    permission: 'people.manage',
    recentCheck: true,
    body: ImportBody,
    response: ImportReport,
    handler: async ({ user, body, req }) =>
      db.transaction().execute(async (trx) => {
        // Checked again inside the transaction: a second run of the same file finds everyone.
        const rows = await checkImport(trx, body.csv);
        let created = 0;
        // Written together at the end: the college's audit chain lock is held for moments, not
        // for the whole import (audit A91).
        const audits: AuditEntry[] = [];
        for (const row of rows) {
          if (!row.input) continue;
          await onboard(trx, queue, user, row.input, req.id, undefined, audits);
          created++;
        }
        const report = summary(rows, created);
        audits.push({
          actorId: user.id,
          action: 'people.imported',
          entityType: 'tenant',
          entityId: user.tenantId,
          after: { created, existing: report.existing, errors: report.errors },
          requestId: req.id,
        });
        await writeAudits(trx, audits);
        return report;
      }),
  });
}
