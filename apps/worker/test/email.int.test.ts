// The email job: sends a queued row once, stores only the invite token's hash, keeps the newest
// invite link only, records failures without the address, and never crosses colleges. The auth
// emails: the reset link only with the token sealed for that email, and the change notices.
import { randomUUID } from 'node:crypto';
import { createDb, hashToken, resetTokenKey, runWithTenant, seal, type Db } from '@praxis/db';
import { createTransport, type SentMessageInfo } from 'nodemailer';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { INVITE_DAYS, sendEmail, type Mailer } from '../src/email.ts';

function testUrl(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set. Run the tests through \`pnpm test:int\`.`);
  return value;
}

const db: Db = createDb(testUrl('TEST_DATABASE_URL_APP'), { max: 2 });
const platform: Db = createDb(testUrl('TEST_DATABASE_URL_PLATFORM'), { max: 1 });
afterAll(() => Promise.all([db.destroy(), platform.destroy()]));

interface College {
  id: string;
  host: string;
  principalId: string;
  studentId: string;
}

async function college(): Promise<College> {
  const slug = `w-${randomUUID().slice(0, 8)}`;
  const host = `${slug}.test.localhost`;
  const { id } = await platform
    .insertInto('tenants')
    .values({ name: `Synthetic College ${slug}`, short_name: slug, slug })
    .returning('id')
    .executeTakeFirstOrThrow();
  await platform
    .insertInto('tenant_domains')
    .values({ tenant_id: id, host, is_primary: true })
    .execute();
  const person = (name: string) =>
    runWithTenant(id, () =>
      db
        .insertInto('users')
        .values({ email: `${randomUUID()}@example.com`, name })
        .returning('id')
        .executeTakeFirstOrThrow(),
    );
  const [principal, student] = await Promise.all([
    person('Synthetic Principal'),
    person('Asha Synthetic'),
  ]);
  return { id, host, principalId: principal.id, studentId: student.id };
}

const queueInvite = (c: College) =>
  runWithTenant(c.id, () =>
    db
      .insertInto('email_messages')
      .values({ user_id: c.studentId, requested_by: c.principalId, template: 'invite' })
      .returning('id')
      .executeTakeFirstOrThrow(),
  );

const resetKey = resetTokenKey({ AUTH_SECRET: 'w'.repeat(32) });

/** A mailer whose transport writes JSON instead of sending, and remembers every message. */
function capture(headers?: Record<string, string>): {
  mailer: Mailer;
  sent: { to: string; subject: string; text: string; headers: unknown }[];
} {
  const json = createTransport({ jsonTransport: true });
  const sent: { to: string; subject: string; text: string; headers: unknown }[] = [];
  const mailer: Mailer = {
    db,
    ...(headers ? { headers } : {}),
    from: 'Praxis <praxis@mail.localhost>',
    origin: (host) => `https://${host}`,
    resetKey,
    transport: {
      sendMail: async (message) => {
        const info: SentMessageInfo = await json.sendMail(message);
        const parsed: unknown = JSON.parse(String(info.message));
        if (typeof parsed === 'object' && parsed !== null) {
          sent.push({
            to: typeof message.to === 'string' ? message.to : JSON.stringify(message.to),
            subject: String(Reflect.get(parsed, 'subject')),
            text: String(Reflect.get(parsed, 'text')),
            headers: message.headers,
          });
        }
        return info;
      },
    },
  };
  return { mailer, sent };
}

const tokenIn = (text: string) => /\/welcome#([\w-]{43})\b/.exec(text)?.[1] ?? '';

let a: College;
let b: College;
beforeAll(async () => {
  [a, b] = await Promise.all([college(), college()]);
});

describe('invite email', () => {
  it('sends the link once and keeps only the hash of its token', async () => {
    const { mailer, sent } = capture();
    const { id } = await queueInvite(a);
    await runWithTenant(a.id, () => sendEmail(mailer, id));
    await runWithTenant(a.id, () => sendEmail(mailer, id)); // a retried job
    expect(sent).toHaveLength(1);
    expect(sent[0]?.subject).toContain('account');
    expect(sent[0]?.text).toContain('Hello Asha,');
    expect(sent[0]?.text).toContain(`https://${a.host}/welcome#`);
    const token = tokenIn(sent[0]?.text ?? '');
    expect(token).not.toBe('');

    const [invite, row] = await runWithTenant(a.id, () =>
      Promise.all([
        db
          .selectFrom('invites')
          .selectAll()
          .where('token_hash', '=', hashToken(token))
          .executeTakeFirstOrThrow(),
        db.selectFrom('email_messages').selectAll().where('id', '=', id).executeTakeFirstOrThrow(),
      ]),
    );
    expect(invite).toMatchObject({
      user_id: a.studentId,
      created_by: a.principalId,
      used_at: null,
    });
    const days = (invite.expires_at.getTime() - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(INVITE_DAYS - 0.01);
    expect(row).toMatchObject({ status: 'sent', error: null });
    expect(row.provider_message_id).not.toBe('');
    expect(row.sent_at).not.toBeNull();
  });

  it("in prod, tags each message with its college and email, which SES's reports quote back", async () => {
    const prod = capture({ 'X-SES-CONFIGURATION-SET': 'praxis-transactional' });
    const { id } = await queueInvite(a);
    await runWithTenant(a.id, () => sendEmail(prod.mailer, id));
    expect(prod.sent[0]?.headers).toEqual({
      'X-SES-CONFIGURATION-SET': 'praxis-transactional',
      'X-SES-MESSAGE-TAGS': `college=${a.id}, email=${id}`,
    });
    // Dev and the PC send to Mailpit: no configuration set, no tags.
    const local = capture({});
    const second = await queueInvite(a);
    await runWithTenant(a.id, () => sendEmail(local.mailer, second.id));
    expect(local.sent[0]?.headers).toEqual({});
  });

  it('keeps only the newest link working when a person is invited again', async () => {
    const { mailer, sent } = capture();
    for (let i = 0; i < 2; i++) {
      const { id } = await queueInvite(a);
      await runWithTenant(a.id, () => sendEmail(mailer, id));
    }
    const [first, second] = sent.map((m) => hashToken(tokenIn(m.text)));
    const live = await runWithTenant(a.id, () =>
      db
        .selectFrom('invites')
        .select('token_hash')
        .where('user_id', '=', a.studentId)
        .where('expires_at', '>', new Date())
        .execute(),
    );
    expect(live.map((r) => Buffer.from(r.token_hash).toString('hex'))).toEqual([
      second?.toString('hex'),
    ]);
    expect(first?.equals(second ?? Buffer.alloc(0))).toBe(false);
  });

  it('records a failure without the address and leaves the email queued for a retry', async () => {
    const { id } = await queueInvite(a);
    const refusing: Mailer = {
      ...capture().mailer,
      transport: {
        sendMail: async () => {
          throw Object.assign(new Error('Mailbox someone@example.com unavailable'), {
            responseCode: 550,
          });
        },
      },
    };
    const invitesBefore = await runWithTenant(a.id, () =>
      db.selectFrom('invites').select('id').where('user_id', '=', a.studentId).execute(),
    );
    // What is thrown is what the queue stores: the class and code, never the address.
    let thrown = '';
    await runWithTenant(a.id, () => sendEmail(refusing, id)).catch((error: unknown) => {
      thrown = String(error);
    });
    expect(thrown).toContain('550');
    expect(thrown).not.toContain('@');
    const row = await runWithTenant(a.id, () =>
      db.selectFrom('email_messages').selectAll().where('id', '=', id).executeTakeFirstOrThrow(),
    );
    expect(row.status).toBe('queued');
    expect(row.error).toBe('Error: 550');
    // The undelivered link is gone, and the newest earlier link still works.
    const invitesAfter = await runWithTenant(a.id, () =>
      db
        .selectFrom('invites')
        .select(['id', 'expires_at'])
        .where('user_id', '=', a.studentId)
        .orderBy('id', 'desc')
        .execute(),
    );
    expect(invitesAfter).toHaveLength(invitesBefore.length);
    expect(invitesAfter[0]?.expires_at.getTime()).toBeGreaterThan(Date.now());
  });

  it('sends nothing, and makes no link, for an email called off while the job waited', async () => {
    const { mailer, sent } = capture();
    const { id } = await queueInvite(a);
    const links = () =>
      runWithTenant(a.id, () =>
        db.selectFrom('invites').select('id').where('user_id', '=', a.studentId).execute(),
      );
    const before = await links();
    let job: Promise<void> = Promise.resolve();
    // As the one-time password does: hold the person's row, call the email off, then commit
    // while the job, already started, waits for that row.
    await runWithTenant(a.id, () =>
      db.transaction().execute(async (trx) => {
        await trx
          .updateTable('users')
          .set({ must_change_password: true })
          .where('id', '=', a.studentId)
          .execute();
        job = runWithTenant(a.id, () => sendEmail(mailer, id));
        await new Promise((done) => setTimeout(done, 300));
        await trx
          .updateTable('email_messages')
          .set({ status: 'failed' })
          .where('id', '=', id)
          .execute();
      }),
    );
    await job;
    expect(sent).toEqual([]);
    expect(await links()).toHaveLength(before.length);
  });

  it("never sends another college's email", async () => {
    const { mailer, sent } = capture();
    const { id } = await queueInvite(b);
    await runWithTenant(a.id, () => sendEmail(mailer, id));
    expect(sent).toEqual([]);
  });
});

/** A person of college a with the given status, and an email of theirs queued. */
async function queued(template: string, status = 'active') {
  return runWithTenant(a.id, async () => {
    const person = await db
      .insertInto('users')
      .values({ email: `${randomUUID()}@example.com`, name: 'Ravi Synthetic', status })
      .returning(['id', 'email'])
      .executeTakeFirstOrThrow();
    const email = await db
      .insertInto('email_messages')
      .values({ user_id: person.id, requested_by: person.id, template })
      .returning('id')
      .executeTakeFirstOrThrow();
    return { id: email.id, to: person.email };
  });
}
const sealedFor = (emailId: string, token: string) =>
  seal(resetKey, emailId, Buffer.from(token)).toString('base64url');
const statusOf = (id: string) =>
  runWithTenant(a.id, () =>
    db.selectFrom('email_messages').select('status').where('id', '=', id).executeTakeFirstOrThrow(),
  );

describe('auth emails (J1.10)', () => {
  it('sends the reset link with the token the API sealed for this email', async () => {
    const { mailer, sent } = capture();
    const { id, to } = await queued('password_reset');
    await runWithTenant(a.id, () => sendEmail(mailer, id, sealedFor(id, 'synthetic-reset-token')));
    expect(sent).toHaveLength(1);
    expect(sent[0]?.to).toBe(to);
    expect(sent[0]?.subject).toMatch(/Reset your .* password/);
    // In the fragment, like the invite link: never in a server log or a Referer.
    expect(sent[0]?.text).toContain(`https://${a.host}/reset#synthetic-reset-token`);
    expect(sent[0]?.text).toMatch(/works once, for 1 hour/);
    expect((await statusOf(id)).status).toBe('sent');
  });

  it('sends no reset link without the token sealed for this very email, or to an inactive person', async () => {
    const { mailer, sent } = capture();
    const one = await queued('password_reset');
    const other = await queued('password_reset');
    // Sealed for another email: it does not open here.
    await runWithTenant(a.id, () => sendEmail(mailer, one.id, sealedFor(other.id, 'stolen-token')));
    await runWithTenant(a.id, () => sendEmail(mailer, other.id));
    const blocked = await queued('password_reset', 'blocked');
    await runWithTenant(a.id, () =>
      sendEmail(mailer, blocked.id, sealedFor(blocked.id, 'x-token')),
    );
    expect(sent).toEqual([]);
  });

  it('tells the person when their password changed, a passkey was added or their second step was reset', async () => {
    const { mailer, sent } = capture();
    const changed = await queued('password_changed');
    const passkey = await queued('passkey_added');
    await runWithTenant(a.id, () => sendEmail(mailer, changed.id));
    await runWithTenant(a.id, () => sendEmail(mailer, passkey.id));
    const reset = await queued('second_step_reset');
    await runWithTenant(a.id, () => sendEmail(mailer, reset.id));
    expect(sent.map((m) => m.subject)).toEqual([
      expect.stringMatching(/password was changed/),
      expect.stringMatching(/passkey was added/),
      expect.stringMatching(/second step was reset/),
    ]);
    for (const message of sent) {
      // When, in India's time, and what to do if it was not them.
      expect(message.text).toMatch(/\d{4} at \d{1,2}:\d{2}/);
      expect(message.text).toContain(`https://${a.host}/forgot`);
      expect(message.text).toMatch(/tell your college/);
    }
  });
});

/** A student of college a in a batch whose course ended long ago, at the given warning stage. */
async function graduate(stage: 0 | 1) {
  return runWithTenant(a.id, async () => {
    const code = `G-${randomUUID().slice(0, 6)}`;
    const programme = await db
      .insertInto('programmes')
      .values({ name: 'Hotel management', code, duration_semesters: 6 })
      .returning('id')
      .executeTakeFirstOrThrow();
    const batch = await db
      .insertInto('batches')
      .values({
        programme_id: programme.id,
        name: `Batch ${code}`,
        start_year: 2020,
        course_ends_on: '2023-05-31',
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    const person = await db
      .insertInto('users')
      .values({
        email: `${randomUUID()}@example.com`,
        name: 'Ravi Synthetic',
        status: 'active',
        retention_stage: stage,
        retention_warned_at: stage === 0 ? null : new Date(),
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await db
      .insertInto('batch_members')
      .values({ batch_id: batch.id, user_id: person.id, member_kind: 'student' })
      .execute();
    const email = await db
      .insertInto('email_messages')
      .values({ user_id: person.id, template: 'retention_first' })
      .returning('id')
      .executeTakeFirstOrThrow();
    return email.id;
  });
}

describe('retention warnings (review, 6 Dec 2026)', () => {
  it('says when, read at send time, and where to ask for a copy', async () => {
    const { mailer, sent } = capture();
    const id = await graduate(1);
    await runWithTenant(a.id, () => sendEmail(mailer, id));
    expect(sent).toHaveLength(1);
    // 30 days after the first warning, the earliest it can come.
    const when = new Intl.DateTimeFormat('en-IN', {
      dateStyle: 'long',
      timeZone: 'Asia/Kolkata',
    }).format(Date.now() + 30 * 86_400_000);
    expect(sent[0]?.subject).toMatch(/ records will be erased on /);
    expect(sent[0]?.subject.endsWith(when)).toBe(true);
    expect(sent[0]?.text).toContain(when);
    expect(sent[0]?.text).toContain(`https://${a.host}/privacy`);
  });

  it('says that a locked copy stays for a time, only while the college holds one (PRIVACY.md section 7)', async () => {
    const { mailer, sent } = capture();
    const warning = await graduate(1);
    const deletion = await runWithTenant(a.id, async () => {
      const person = await db
        .insertInto('users')
        .values({
          email: `${randomUUID()}@example.com`,
          name: 'Meera Synthetic',
          status: 'deletion_pending',
          deletion_scheduled_for: new Date(Date.now() + 15 * 86_400_000),
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      return db
        .insertInto('email_messages')
        .values({ user_id: person.id, template: 'deletion_notice' })
        .returning('id')
        .executeTakeFirstOrThrow();
    });
    const hold = (days: number) =>
      runWithTenant(a.id, () =>
        db
          .insertInto('tenant_settings')
          .values({ key: 'erasure.statutory_hold_days', value: JSON.stringify(days) })
          .onConflict((oc) =>
            oc.columns(['tenant_id', 'key']).doUpdateSet({ value: JSON.stringify(days) }),
          )
          .execute(),
      );
    const textsWith = async (days: number) => {
      await hold(days);
      sent.length = 0;
      for (const id of [warning, deletion.id]) {
        await runWithTenant(a.id, async () => {
          await db
            .updateTable('email_messages')
            .set({ status: 'queued' })
            .where('id', '=', id)
            .execute();
          await sendEmail(mailer, id);
        });
      }
      return sent.map((m) => m.text);
    };
    const held =
      'A locked copy that no one at your college can open is kept for 365 days after that, then erased.';
    expect(await textsWith(365)).toEqual([
      expect.stringContaining(held),
      expect.stringContaining(held),
    ]);
    expect(await textsWith(0)).toEqual([
      expect.not.stringContaining('locked copy'),
      expect.not.stringContaining('locked copy'),
    ]);
  });

  it('is called off when no erasure is planned any more', async () => {
    const { mailer, sent } = capture();
    const id = await graduate(0);
    await runWithTenant(a.id, () => sendEmail(mailer, id));
    expect(sent).toEqual([]);
  });
});

// Review of 0B-t: prod never sends to a reserved address (a demo's fictional people).
describe('reserved addresses', () => {
  it('in prod, records the email as failed with why, sends nothing and throws nothing to retry', async () => {
    const { mailer, sent } = capture();
    const { id } = await queueInvite(a);
    await runWithTenant(a.id, () => sendEmail({ ...mailer, refuseReserved: true }, id));
    expect(sent).toEqual([]);
    const row = await runWithTenant(a.id, () =>
      db
        .selectFrom('email_messages')
        .select(['status', 'error'])
        .where('id', '=', id)
        .executeTakeFirstOrThrow(),
    );
    expect(row).toEqual({ status: 'failed', error: 'reserved address: not sent' });
    // Elsewhere (dev, the PC) the same address is sent to as before.
    const other = await queueInvite(a);
    await runWithTenant(a.id, () => sendEmail(mailer, other.id));
    expect(sent).toHaveLength(1);
  });
});
