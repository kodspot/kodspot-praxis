// SES reports a bounce or a complaint through SNS (ADR-0011): the person's list then shows the
// invite as not delivered or marked as spam, and the dashboard counts it. One address serves every college, since a
// report names none: the college and the email come from the tags the worker put on the message.
// Nothing counts until SNS's signature checks out on our own topic.
import { createVerify } from 'node:crypto';
import { runWithTenant, type Db } from '@praxis/db';
import { z } from 'zod';
import { HttpError, type Router } from '../routes.ts';

/** Fetches a text from SNS: its signing certificate, or the link that confirms our subscription. */
export type SnsFetch = (url: string) => Promise<string>;

export const fetchFromSns: SnsFetch = async (url) => {
  const response = await fetch(url, { signal: AbortSignal.timeout(5000), redirect: 'error' });
  if (!response.ok) throw new Error(`SNS answered ${response.status}`);
  return response.text();
};

const Envelope = z.object({
  Type: z.enum(['Notification', 'SubscriptionConfirmation', 'UnsubscribeConfirmation']),
  MessageId: z.string(),
  TopicArn: z.string(),
  Message: z.string(),
  Timestamp: z.string(),
  SignatureVersion: z.enum(['1', '2']),
  Signature: z.string(),
  SigningCertURL: z.string(),
  Subject: z.string().optional(),
  SubscribeURL: z.string().optional(),
  Token: z.string().optional(),
});
type Envelope = z.infer<typeof Envelope>;

const SesReport = z.object({
  // Configuration-set events say eventType; identity notifications say notificationType.
  eventType: z.string().optional(),
  notificationType: z.string().optional(),
  bounce: z.object({ bounceType: z.string() }).optional(),
  mail: z.object({
    tags: z.object({ college: z.tuple([z.uuid()]), email: z.tuple([z.uuid()]) }).optional(),
  }),
});

/**
 * An address on SNS's own host in the topic's region, plain https: never one a forged message
 * chooses (a bucket named "sns" on S3 would pass a looser check).
 */
function snsUrl(value: string | undefined, host: string): URL | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    const plain = url.protocol === 'https:' && url.port === '' && !url.username && !url.password;
    return plain && url.hostname === host ? url : null;
  } catch {
    return null;
  }
}

/** SNS's signing certificate: exactly this path, no query. */
const isCertificate = (url: URL) =>
  /^\/SimpleNotificationService-[0-9a-f]+\.pem$/.test(url.pathname) && url.search === '';

/** The link that confirms a subscription. */
const isConfirmation = (url: URL) =>
  url.pathname === '/' && url.searchParams.get('Action') === 'ConfirmSubscription';

/** The text SNS signs: these fields in this order, each as its name and its value on a line. */
function signedText(m: Envelope): string {
  const keys: (keyof Envelope)[] =
    m.Type === 'Notification'
      ? ['Message', 'MessageId', 'Subject', 'Timestamp', 'TopicArn', 'Type']
      : ['Message', 'MessageId', 'SubscribeURL', 'Timestamp', 'Token', 'TopicArn', 'Type'];
  return keys
    .filter((k) => m[k] !== undefined)
    .map((k) => `${k}\n${m[k]}\n`)
    .join('');
}

// Only certificates that have proved a signature, and a few at most: SNS uses one at a time.
const certs = new Map<string, string>();

async function signedBySns(m: Envelope, host: string, snsFetch: SnsFetch): Promise<boolean> {
  const url = snsUrl(m.SigningCertURL, host);
  if (!url || !isCertificate(url)) return false;
  const known = certs.get(url.href);
  const cert = known ?? (await snsFetch(url.href));
  let valid = false;
  try {
    valid = createVerify(m.SignatureVersion === '2' ? 'RSA-SHA256' : 'RSA-SHA1')
      .update(signedText(m), 'utf8')
      .verify(cert, m.Signature, 'base64');
  } catch {
    valid = false;
  }
  if (valid && !known) {
    if (certs.size >= 4) certs.clear();
    certs.set(url.href, cert);
  }
  return valid;
}

export function registerEmailEvents(
  router: Router,
  db: Db,
  topicArn: string | undefined,
  snsFetch: SnsFetch = fetchFromSns,
): void {
  // SNS's host in the topic's own region: arn:aws:sns:<region>:<account>:<name>.
  const host = topicArn ? `sns.${topicArn.split(':')[3]}.amazonaws.com` : '';
  router.open({
    method: 'POST',
    url: '/email-events',
    noTenant: true,
    // SNS posts JSON as text/plain.
    body: z.string().max(256_000),
    handler: async ({ body, req }) => {
      if (!topicArn) throw new HttpError(404, 'not_found', 'Not found.');
      let message: Envelope;
      try {
        message = Envelope.parse(JSON.parse(body));
      } catch {
        throw new HttpError(400, 'bad_request', 'Not an SNS message.');
      }
      if (message.TopicArn !== topicArn || !(await signedBySns(message, host, snsFetch))) {
        throw new HttpError(403, 'refused', 'Refused.');
      }
      if (message.Type === 'SubscriptionConfirmation') {
        const confirm = snsUrl(message.SubscribeURL, host);
        if (!confirm || !isConfirmation(confirm)) {
          throw new HttpError(400, 'bad_request', 'Not an SNS address.');
        }
        await snsFetch(confirm.href);
        req.log.info('SES report topic subscribed');
        return { ok: true };
      }
      if (message.Type !== 'Notification') return { ok: true };

      // A test message published by hand is not JSON: nothing to record, and not worth a retry.
      let parsed: unknown;
      try {
        parsed = JSON.parse(message.Message);
      } catch {
        return { ok: true };
      }
      const report = SesReport.safeParse(parsed);
      const tags = report.success ? report.data.mail.tags : undefined;
      if (!report.success || !tags) return { ok: true };
      const kind = report.data.eventType ?? report.data.notificationType;
      // A soft bounce is SES's to retry; only a permanent one means the address is dead.
      const status =
        kind === 'Bounce' && report.data.bounce?.bounceType === 'Permanent'
          ? 'bounced'
          : kind === 'Complaint'
            ? 'complained'
            : null;
      if (!status) return { ok: true };
      const [college] = tags.college;
      const [email] = tags.email;
      await runWithTenant(college, () =>
        db
          .updateTable('email_messages')
          .set({ status, bounced_at: new Date() })
          .where('id', '=', email)
          .where('status', '=', 'sent')
          .execute(),
      );
      req.log.info({ tenantId: college, emailId: email, status }, 'SES report recorded');
      return { ok: true };
    },
  });
}
