// Sends one queued email_messages row (DATA_MODEL.md section 4). Runs inside runWithTenant() for
// the row's college. The body is built here and never stored; only the delivery state is.
import { randomBytes } from 'node:crypto';
import { currentTenantId, hashToken, unseal, type Db } from '@praxis/db';
import type { Transporter } from 'nodemailer';
import { heldNote, plannedErasure } from './retention.ts';

/** An invite link works once, for this long. */
export const INVITE_DAYS = 7;

export interface Mailer {
  db: Db;
  transport: Pick<Transporter, 'sendMail'>;
  from: string;
  /** Added to every message (the SES configuration set in prod). */
  headers?: Record<string, string>;
  /** The web app's address for a college host, such as https://praxis.kodspot.app. */
  origin: (host: string) => string;
  /** Opens the reset tokens the API sealed (resetTokenKey in packages/db). */
  resetKey: Buffer;
  /** Prod: never send to a reserved address (example.com, .example, .invalid, .test,
   * .localhost): a demo's fictional people would only bounce and harm the sender's name. */
  refuseReserved?: boolean;
}

/** Addresses no one can receive (RFC 2606, RFC 6761). */
export const isReservedAddress = (to: string) =>
  /@(example\.(com|net|org)|[^@]+\.example\.(com|net|org)|[^@]+\.(example|invalid|test|localhost))$/i.test(
    to.trim(),
  );

/** A moment in India's time, as the notices give it: "5 December 2026 at 6:30 pm". */
const atIst = (date: Date) =>
  new Intl.DateTimeFormat('en-IN', {
    dateStyle: 'long',
    timeStyle: 'short',
    timeZone: 'Asia/Kolkata',
  }).format(date);

interface Composed {
  subject: string;
  text: string;
  /** The invite this email carries, if any. */
  inviteId?: string;
  /** The address read together with the invite, when there is one. */
  to?: string;
}

interface Row {
  id: string;
  template: string;
  status: string;
  userId: string | null;
  requestedBy: string | null;
  to: string | null;
  name: string | null;
  createdAt: Date;
}

/** A new single-use invite. Only its hash is stored. Earlier links end once this one is sent. */
async function newInvite(db: Db, row: Row): Promise<{ token: string; inviteId: string }> {
  if (!row.userId || !row.requestedBy) throw new Error('an invite needs a person and an inviter');
  const token = randomBytes(32).toString('base64url');
  const invite = await db
    .insertInto('invites')
    .values({
      user_id: row.userId,
      token_hash: hashToken(token),
      expires_at: new Date(Date.now() + INVITE_DAYS * 24 * 3_600_000),
      created_by: row.requestedBy,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  return { token, inviteId: invite.id };
}

/**
 * Only the newest delivered link works: the person's older unused links end (expiring at their
 * creation time, like endInvites in the API). Older only, by id (UUIDv7 ids follow time), so two
 * sends at once never end each other's link.
 */
async function endOtherInvites(db: Db, userId: string, keepId: string): Promise<void> {
  await db
    .updateTable('invites')
    .set((eb) => ({ expires_at: eb.ref('created_at') }))
    .where('user_id', '=', userId)
    .where('id', '<', keepId)
    .where('used_at', 'is', null)
    .where('expires_at', '>', new Date())
    .execute();
}

/** The email to send, or null if it was called off while this job waited. */
async function compose(
  mailer: Mailer,
  row: Row,
  sealedToken: string | undefined,
): Promise<Composed | null> {
  const college = await mailer.db
    .selectFrom('tenants')
    .innerJoin('tenant_domains', 'tenant_domains.tenant_id', 'tenants.id')
    .leftJoin('tenant_branding', 'tenant_branding.tenant_id', 'tenants.id')
    .select(['tenants.name', 'tenant_domains.host', 'tenant_branding.app_name'])
    .where('tenant_domains.is_primary', '=', true)
    .executeTakeFirstOrThrow();
  const app = college.app_name ?? college.name;
  const greeting = row.name ? `Hello ${row.name.split(' ')[0] ?? row.name},` : 'Hello,';
  if (row.template === 'invite') {
    // The address is read with the link made, holding the person's row: an email fix either
    // waits and then ends this link, or lands first and this mail goes to the new address.
    const made = await mailer.db.transaction().execute(async (trx) => {
      const person = await trx
        .selectFrom('users')
        .select('email')
        .where('id', '=', row.userId ?? '')
        .forShare()
        .executeTakeFirstOrThrow();
      // Read again now that the person's row is held: a one-time password issued while this job
      // waited has called the email off, and no link must be made.
      const still = await trx
        .selectFrom('email_messages')
        .select('status')
        .where('id', '=', row.id)
        .executeTakeFirst();
      if (still?.status !== 'queued') return null;
      return { ...(await newInvite(trx, row)), to: person.email };
    });
    if (!made) return null;
    const { token, inviteId, to } = made;
    // The token travels in the fragment: browsers never send it to a server or in a Referer.
    const link = `${mailer.origin(college.host)}/welcome#${token}`;
    return {
      inviteId,
      to,
      subject: `Your ${app} account`,
      text: [
        greeting,
        '',
        `${college.name} has made you an account on ${app}, the lab journal for food production.`,
        '',
        `Choose your password here. The link works once, for ${INVITE_DAYS} days:`,
        link,
        '',
        'If you did not expect this email, you can ignore it.',
        '',
        'Powered by KodSpot',
      ].join('\n'),
    };
  }
  if (row.template === 'deletion_notice') {
    // J12.2: the person is told. Called off if the deletion was undone while this waited.
    const person = await mailer.db
      .selectFrom('users')
      .select(['email', 'status', 'deletion_scheduled_for'])
      .where('id', '=', row.userId ?? '')
      .executeTakeFirst();
    if (person?.status !== 'deletion_pending' || !person.deletion_scheduled_for) return null;
    const when = new Intl.DateTimeFormat('en-IN', {
      dateStyle: 'long',
      timeZone: 'Asia/Kolkata',
    }).format(person.deletion_scheduled_for);
    return {
      to: person.email,
      subject: `Your ${app} account is being deleted`,
      text: [
        greeting,
        '',
        `${college.name} has asked for your account on ${app} to be deleted. It will be deleted on ${when}, with your records and photos.${await heldNote(mailer.db)}`,
        '',
        'Until then the college can undo it. If you did not expect this, contact your college.',
        '',
        'Powered by KodSpot',
      ].join('\n'),
    };
  }
  const forgot = `${mailer.origin(college.host)}/forgot`;
  if (row.template === 'password_reset') {
    // Only to an active account, and only with the token sealed for this very email.
    const person = await mailer.db
      .selectFrom('users')
      .select('status')
      .where('id', '=', row.userId ?? '')
      .executeTakeFirst();
    if (person?.status !== 'active' || !sealedToken) return null;
    let token: string;
    try {
      token = unseal(mailer.resetKey, row.id, Buffer.from(sealedToken, 'base64url')).toString();
    } catch {
      // Sealed for another email, or under a key since rotated: the person asks again.
      return null;
    }
    // The token travels in the fragment, as in the invite link.
    const link = `${mailer.origin(college.host)}/reset#${token}`;
    return {
      subject: `Reset your ${app} password`,
      text: [
        greeting,
        '',
        `Someone asked to reset the password for your account on ${app}. If it was you, choose a new password here. The link works once, for 1 hour:`,
        link,
        '',
        'If it was not you, ignore this email: your password stays as it is.',
        '',
        'Powered by KodSpot',
      ].join('\n'),
    };
  }
  if (row.template === 'password_changed' || row.template === 'passkey_added') {
    const what =
      row.template === 'password_changed'
        ? `The password for your account on ${app} was changed on ${atIst(row.createdAt)}.`
        : `A passkey (a fingerprint, face or screen lock on a device) was added to your account on ${app} on ${atIst(row.createdAt)}.`;
    const ifNot =
      row.template === 'password_changed'
        ? `If you did not do this, choose a new password at ${forgot} and tell your college at once.`
        : `If you did not add it, sign in, remove it under Security, and tell your college at once. If you cannot sign in, choose a new password at ${forgot}.`;
    return {
      subject:
        row.template === 'password_changed'
          ? `Your ${app} password was changed`
          : `A passkey was added to your ${app} account`,
      text: [greeting, '', what, '', ifNot, '', 'Powered by KodSpot'].join('\n'),
    };
  }
  if (row.template === 'second_step_reset') {
    return {
      subject: `Your ${app} second step was reset`,
      text: [
        greeting,
        '',
        `Your principal reset the second step of your account on ${app} on ${atIst(row.createdAt)}: your passkeys, authenticator app and backup codes no longer work. Your password is the same. Staff set up a new second step at their next sign-in; anyone can add one under Security.`,
        '',
        `If you did not ask for this, choose a new password at ${forgot} and tell your college at once.`,
        '',
        'Powered by KodSpot',
      ].join('\n'),
    };
  }
  if (row.template === 'retention_first' || row.template === 'retention_last') {
    // Read again at send time: a course end moved later, or an erasure done, calls it off.
    const when = await plannedErasure(mailer.db, row.userId ?? '', Date.now());
    if (!when) return null;
    return {
      subject:
        row.template === 'retention_first'
          ? `Your ${app} records will be erased on ${when}`
          : `In two days: your ${app} records will be erased`,
      text: [
        greeting,
        '',
        `${college.name} keeps your lab records, photos, marks and attendance on ${app} until a year after your course ends. Yours will be erased on ${when}.${await heldNote(mailer.db)}`,
        '',
        `To keep a copy, sign in and ask for your data under Privacy before then: ${mailer.origin(college.host)}/privacy`,
        '',
        'Powered by KodSpot',
      ].join('\n'),
    };
  }
  throw new Error(`unknown email template ${row.template}`);
}

function errorCode(error: Error): string {
  const code = Reflect.get(error, 'responseCode') ?? Reflect.get(error, 'code');
  return code === undefined ? 'no code' : String(code);
}

/**
 * In prod (an SES configuration set), the college and the email as SES message tags: its bounce and
 * complaint reports quote them back, and name no college of their own (apps/api email-events).
 */
function withTags(headers: Record<string, string>, emailId: string): Record<string, string> {
  const college = currentTenantId();
  if (!headers['X-SES-CONFIGURATION-SET'] || !college) return headers;
  return { ...headers, 'X-SES-MESSAGE-TAGS': `college=${college}, email=${emailId}` };
}

/**
 * Sends the email if it is still queued, so a retried job never sends a sent email twice.
 * A failure is recorded on the row and thrown, so the queue retries it. What is thrown carries
 * the error's class and code only: the queue keeps it, and the provider's own message can quote
 * the address.
 */
export async function sendEmail(
  mailer: Mailer,
  emailId: string,
  sealedToken?: string,
): Promise<void> {
  const row = await mailer.db
    .selectFrom('email_messages')
    .leftJoin('users', 'users.id', 'email_messages.user_id')
    .select([
      'email_messages.id',
      'email_messages.template',
      'email_messages.status',
      'email_messages.user_id as userId',
      'email_messages.requested_by as requestedBy',
      'users.email as to',
      'users.name',
      'email_messages.created_at as createdAt',
    ])
    .where('email_messages.id', '=', emailId)
    .executeTakeFirst();
  if (!row || row.status !== 'queued') return;
  let message: Composed | null | undefined;
  let messageId: unknown;
  try {
    if (!row.to) throw new Error('the email has no recipient');
    if (mailer.refuseReserved && isReservedAddress(row.to)) {
      // Not sent, not retried: recorded as failed, with why.
      await mailer.db
        .updateTable('email_messages')
        .set({ status: 'failed', error: 'reserved address: not sent' })
        .where('id', '=', row.id)
        .execute();
      return;
    }
    message = await compose(mailer, row, sealedToken);
    if (!message) return;
    const info = await mailer.transport.sendMail({
      from: mailer.from,
      ...(mailer.headers ? { headers: withTags(mailer.headers, row.id) } : {}),
      to: message.to ?? row.to,
      subject: message.subject,
      text: message.text,
    });
    messageId = info.messageId;
  } catch (error) {
    // Its token never reached anyone: the link goes, and any earlier link keeps working.
    if (message?.inviteId) {
      await mailer.db.deleteFrom('invites').where('id', '=', message.inviteId).execute();
    }
    const reason = error instanceof Error ? `${error.name}: ${errorCode(error)}` : 'unknown error';
    await mailer.db
      .updateTable('email_messages')
      .set({ error: reason.slice(0, 500) })
      .where('id', '=', row.id)
      .execute();
    // oxlint-disable-next-line eslint/preserve-caught-error -- the cause quotes the address, and the queue stores what is thrown
    throw new Error(`Email not sent (${reason})`);
  }
  if (message.inviteId && row.userId) {
    await endOtherInvites(mailer.db, row.userId, message.inviteId);
  }
  await mailer.db
    .updateTable('email_messages')
    .set({
      status: 'sent',
      provider_message_id: typeof messageId === 'string' ? messageId : null,
      sent_at: new Date(),
      error: null,
    })
    .where('id', '=', row.id)
    // A call-off that landed during the send stays visible.
    .where('status', '=', 'queued')
    .execute();
}

/** After the last retry: the person's list shows the email as not delivered. */
export async function markFailed(db: Db, emailId: string): Promise<void> {
  await db
    .updateTable('email_messages')
    .set({ status: 'failed' })
    .where('id', '=', emailId)
    .where('status', '=', 'queued')
    .execute();
}
