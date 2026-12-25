// The operator's steps for a taken-over account (INCIDENT_RUNBOOK section 3), as the admin CLI
// runs them: inside one college only, every way back in closed while the account stays blocked,
// a new one-time password, audited; then reopened.
import { runWithTenant } from '@praxis/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { lockAccount, reopenAccount } from '../src/incident.ts';
import {
  closeDbs,
  db,
  newCollege,
  newPerson,
  platformDb,
  signIn,
  strongSession,
  startApp,
  type College,
  type TestApp,
} from './helpers.ts';

let app: TestApp;
let a: College;
let b: College;

beforeAll(async () => {
  app = await startApp();
  [a, b] = await Promise.all([newCollege(), newCollege()]);
});
afterAll(async () => {
  await app.close();
  await closeDbs();
});

/** A passkey and an authenticator, as an attacker would have added them. */
async function factors(college: College, userId: string) {
  await platformDb
    .insertInto('auth_passkeys')
    .values({
      tenant_id: college.id,
      user_id: userId,
      public_key: 'unused',
      credential_id: `cred-${userId}`,
      counter: 0,
      device_type: 'singleDevice',
      backed_up: false,
    })
    .execute();
  await platformDb
    .insertInto('auth_two_factors')
    .values({ tenant_id: college.id, user_id: userId, secret: 'unused', backup_codes: 'unused' })
    .execute();
}

const left = (college: College, userId: string) =>
  runWithTenant(college.id, async () => ({
    status: (
      await db
        .selectFrom('users')
        .select('status')
        .where('id', '=', userId)
        .executeTakeFirstOrThrow()
    ).status,
    sessions: (
      await db.selectFrom('auth_sessions').select('id').where('user_id', '=', userId).execute()
    ).length,
    passkeys: (
      await db.selectFrom('auth_passkeys').select('id').where('user_id', '=', userId).execute()
    ).length,
    factors: (
      await db.selectFrom('auth_two_factors').select('id').where('user_id', '=', userId).execute()
    ).length,
  }));

describe('a taken-over account', () => {
  it('is locked inside its college: blocked, every session and factor gone, a new password; then reopened', async () => {
    const email = `taken-${Date.now()}@example.com`;
    const victim = await newPerson(a, 'professor', { email });
    // The same address at another college is another person, and is not touched.
    const namesake = await newPerson(b, 'professor', { email });
    await Promise.all([factors(a, victim.id), factors(b, namesake.id)]);
    expect((await signIn(app, a, victim)).response.statusCode).toBe(200);
    expect((await signIn(app, b, namesake)).response.statusCode).toBe(200);

    const { oneTimePassword } = await lockAccount(db, a.host, email, 'Password phished');
    expect(await left(a, victim.id)).toEqual({
      status: 'blocked',
      sessions: 0,
      passkeys: 0,
      factors: 0,
    });
    expect(await left(b, namesake.id)).toEqual({
      status: 'active',
      sessions: 1,
      passkeys: 1,
      factors: 1,
    });
    // Neither the phished password nor the new one opens it while it is blocked.
    expect((await signIn(app, a, victim)).response.statusCode).not.toBe(200);
    expect(
      (await signIn(app, a, { email, password: oneTimePassword })).response.statusCode,
    ).not.toBe(200);

    await reopenAccount(db, a.host, email, 'Secured after the incident');
    expect((await left(a, victim.id)).status).toBe('active');
    // Reopened: the old password stays dead; the new one works and must be changed at once.
    expect((await signIn(app, a, victim)).response.statusCode).not.toBe(200);
    const fresh = await signIn(app, a, { email, password: oneTimePassword });
    expect(fresh.response.statusCode).toBe(200);
    const must = await runWithTenant(a.id, () =>
      db
        .selectFrom('users')
        .select('must_change_password')
        .where('id', '=', victim.id)
        .executeTakeFirstOrThrow(),
    );
    expect(must.must_change_password).toBe(true);

    // Both steps are in the college's audit log, by the operator, with ids only.
    const audit = await runWithTenant(a.id, () =>
      db
        .selectFrom('audit_log')
        .select(['action', 'actor_kind', 'after'])
        .where('entity_id', '=', victim.id)
        .where('action', 'in', ['person.locked_by_operator', 'person.reopened_by_operator'])
        .orderBy('seq')
        .execute(),
    );
    expect(audit.map((r) => [r.action, r.actor_kind])).toEqual([
      ['person.locked_by_operator', 'platform'],
      ['person.reopened_by_operator', 'platform'],
    ]);
    expect(JSON.stringify(audit)).not.toContain(email);
  });

  it('a staff member whose authenticator app was locked away signs in again after reopening, and sets up a second step afresh (review, 9 Dec 2026)', async () => {
    const email = `app-${Date.now()}@example.com`;
    const staff = await newPerson(a, 'professor', { email });
    // A real authenticator app, set up through the API as the person would.
    await strongSession(app, a, staff);
    const { oneTimePassword } = await lockAccount(db, a.host, email, 'Phone stolen');
    await reopenAccount(db, a.host, email, 'Secured after the incident');
    const fresh = await signIn(app, a, { email, password: oneTimePassword });
    expect(fresh.response.statusCode).toBe(200);
    // A session, not a second step asking for an app the lock removed.
    const me = await app.inject(a.host, { method: 'GET', url: '/api/me', cookie: fresh.cookie });
    expect(me.statusCode).toBe(200);
    expect(me.json<{ mfaEnrolmentRequired: boolean }>().mfaEnrolmentRequired).toBe(true);
  });

  it('lifts a pause someone else put on the email while it was locked (audit A27)', async () => {
    const victim = await newPerson(a, 'student');
    const { oneTimePassword } = await lockAccount(db, a.host, victim.email, 'Phished');
    for (let i = 0; i < 6; i++)
      await signIn(app, a, { email: victim.email, password: 'wrong-password-x' });
    expect(
      (await signIn(app, a, { email: victim.email, password: oneTimePassword })).response
        .statusCode,
    ).toBe(429);
    await reopenAccount(db, a.host, victim.email, 'Secured after the incident');
    expect(
      (await signIn(app, a, { email: victim.email, password: oneTimePassword })).response
        .statusCode,
    ).toBe(200);
  });

  it('refuses an unknown college or person, changing nothing', async () => {
    await expect(
      lockAccount(db, 'nowhere.test.localhost', 'x@example.com', 'test'),
    ).rejects.toThrow(/no college/);
    await expect(lockAccount(db, a.host, 'nobody@example.com', 'test')).rejects.toThrow(
      /no such person/,
    );
  });
});
