// Sends one queued email_messages row (DATA_MODEL.md section 4). Runs inside runWithTenant() for
// the row's college. The body is built here and never stored; only the delivery state is.
import { randomBytes } from 'node:crypto';
import { hashToken, type Db } from '@praxis/db';
import type { Transporter } from 'nodemailer';

/** An invite link works once, for this long. */
export const INVITE_DAYS = 7;

export interface Mailer {
  db: Db;
  transport: Pick<Transporter, 'sendMail'>;
  from: string;
  /** The web app's address for a college host, such as https://praxis.kodspot.online. */
  origin: (host: string) => string;
}

interface Composed {
  subject: string;
  text: string;
}

interface Row {
  id: string;
  template: string;
  status: string;
  userId: string | null;
  requestedBy: string | null;
  to: string | null;
  name: string | null;
}

/**
 * A new single-use invite. Only its hash is stored, and any earlier unused link for the person
 * stops working, so only the newest email counts.
 */
async function newInvite(db: Db, row: Row): Promise<string> {
  if (!row.userId || !row.requestedBy) throw new Error('an invite needs a person and an inviter');
  const token = randomBytes(32).toString('base64url');
  const now = new Date();
  await db
    .updateTable('invites')
    .set({ expires_at: now })
    .where('user_id', '=', row.userId)
    .where('used_at', 'is', null)
    .where('expires_at', '>', now)
    .execute();
  await db
    .insertInto('invites')
    .values({
      user_id: row.userId,
      token_hash: hashToken(token),
      expires_at: new Date(now.getTime() + INVITE_DAYS * 24 * 3_600_000),
      created_by: row.requestedBy,
    })
    .execute();
  return token;
}

async function compose(mailer: Mailer, row: Row): Promise<Composed> {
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
    const token = await newInvite(mailer.db, row);
    // The token travels in the fragment: browsers never send it to a server or in a Referer.
    const link = `${mailer.origin(college.host)}/welcome#${token}`;
    return {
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
  throw new Error(`unknown email template ${row.template}`);
}

/**
 * Sends the email if it is still queued, so a retried job never sends a sent email twice.
 * A failure is recorded on the row and thrown, so the queue retries it.
 */
export async function sendEmail(mailer: Mailer, emailId: string): Promise<void> {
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
    ])
    .where('email_messages.id', '=', emailId)
    .executeTakeFirst();
  if (!row || row.status !== 'queued') return;
  try {
    if (!row.to) throw new Error('the email has no recipient');
    const message = await compose(mailer, row);
    const info = await mailer.transport.sendMail({ from: mailer.from, to: row.to, ...message });
    await mailer.db
      .updateTable('email_messages')
      .set({
        status: 'sent',
        provider_message_id: typeof info.messageId === 'string' ? info.messageId : null,
        sent_at: new Date(),
        error: null,
      })
      .where('id', '=', row.id)
      .execute();
  } catch (error) {
    // The provider's message can quote the address; keep the class of error only, and its code.
    const reason = error instanceof Error ? `${error.name}: ${errorCode(error)}` : 'unknown error';
    await mailer.db
      .updateTable('email_messages')
      .set({ error: reason.slice(0, 500) })
      .where('id', '=', row.id)
      .execute();
    throw error;
  }
}

function errorCode(error: Error): string {
  const code = Reflect.get(error, 'responseCode') ?? Reflect.get(error, 'code');
  return code === undefined ? 'no code' : String(code);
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
