// SES reports a bounce or a complaint through SNS (ADR-0011): the person's list then shows the
// email as not delivered, and the dashboard counts it. One address serves every college, since a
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

/** An https address on SNS's own host, so a forged message cannot make us fetch anything else. */
function isSnsUrl(value: string | undefined): value is string {
  if (!value) return false;
  try {
    const url = new URL(value);
    return (
      url.protocol === 'https:' &&
      url.port === '' &&
      /^sns\.[a-z0-9-]+\.amazonaws\.com$/.test(url.hostname)
    );
  } catch {
    return false;
  }
}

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

const certs = new Map<string, Promise<string>>();

async function signedBySns(m: Envelope, snsFetch: SnsFetch): Promise<boolean> {
  if (!isSnsUrl(m.SigningCertURL) || !new URL(m.SigningCertURL).pathname.endsWith('.pem')) {
    return false;
  }
  let cert = certs.get(m.SigningCertURL);
  if (!cert) {
    cert = snsFetch(m.SigningCertURL);
    certs.set(m.SigningCertURL, cert);
    // A failed fetch is tried again next time, not remembered.
    cert.catch(() => certs.delete(m.SigningCertURL));
  }
  try {
    return createVerify(m.SignatureVersion === '2' ? 'RSA-SHA256' : 'RSA-SHA1')
      .update(signedText(m), 'utf8')
      .verify(await cert, m.Signature, 'base64');
  } catch {
    return false;
  }
}

export function registerEmailEvents(
  router: Router,
  db: Db,
  topicArn: string | undefined,
  snsFetch: SnsFetch = fetchFromSns,
): void {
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
      if (message.TopicArn !== topicArn || !(await signedBySns(message, snsFetch))) {
        throw new HttpError(403, 'refused', 'Refused.');
      }
      if (message.Type === 'SubscriptionConfirmation') {
        if (!isSnsUrl(message.SubscribeURL)) {
          throw new HttpError(400, 'bad_request', 'Not an SNS address.');
        }
        await snsFetch(message.SubscribeURL);
        req.log.info('SES report topic subscribed');
        return { ok: true };
      }
      if (message.Type !== 'Notification') return { ok: true };

      const report = SesReport.safeParse(JSON.parse(message.Message));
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
