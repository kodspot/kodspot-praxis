// SES reports a bounce or a complaint through SNS (ADR-0011). The report names no college: the tags
// the worker put on the message do. Nothing counts without SNS's signature on our own topic.
import { createSign, generateKeyPairSync } from 'node:crypto';
import { runWithTenant } from '@praxis/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  closeDbs,
  db,
  newCollege,
  newPerson,
  startApp,
  type College,
  type TestApp,
} from './helpers.ts';

const TOPIC = 'arn:aws:sns:ap-south-1:123456789012:praxis-ses-events';
const CERT = 'https://sns.ap-south-1.amazonaws.com/SimpleNotificationService-0123abcd.pem';
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const fetched: string[] = [];

let app: TestApp;
let a: College;
let b: College;

beforeAll(async () => {
  app = await startApp({
    env: { SES_EVENTS_TOPIC_ARN: TOPIC },
    snsFetch: async (url) => {
      fetched.push(url);
      return url === CERT ? publicKey.export({ type: 'spki', format: 'pem' }) : '';
    },
  });
  [a, b] = await Promise.all([newCollege(), newCollege()]);
});
afterAll(async () => {
  await app.close();
  await closeDbs();
});

/** A message as SNS signs it: signature version 2 (SHA-256), or the older 1 (SHA-1). */
function sns(fields: Record<string, string>, key = privateKey, version: '1' | '2' = '2'): string {
  const keys =
    fields.Type === 'Notification'
      ? ['Message', 'MessageId', 'Subject', 'Timestamp', 'TopicArn', 'Type']
      : ['Message', 'MessageId', 'SubscribeURL', 'Timestamp', 'Token', 'TopicArn', 'Type'];
  const text = keys
    .filter((k) => fields[k] !== undefined)
    .map((k) => `${k}\n${fields[k]}\n`)
    .join('');
  const signature = createSign(version === '2' ? 'RSA-SHA256' : 'RSA-SHA1')
    .update(text)
    .sign(key, 'base64');
  return JSON.stringify({
    ...fields,
    SignatureVersion: version,
    Signature: signature,
    SigningCertURL: CERT,
  });
}

const report = (college: string, email: string, event: object, topic = TOPIC) =>
  sns({
    Type: 'Notification',
    MessageId: crypto.randomUUID(),
    TopicArn: topic,
    Timestamp: new Date().toISOString(),
    Message: JSON.stringify({ ...event, mail: { tags: { college: [college], email: [email] } } }),
  });

// As SNS posts: text/plain, and no Origin header at all.
const post = (body: string, host = a.host, to = app) =>
  to.inject(host, {
    method: 'POST',
    url: '/email-events',
    headers: { 'content-type': 'text/plain; charset=UTF-8', origin: '' },
    body,
  });

/** An invite email to a new student of the college, already sent. */
async function sentEmail(college: College): Promise<string> {
  const person = await newPerson(college, 'student');
  return runWithTenant(college.id, async () => {
    const row = await db
      .insertInto('email_messages')
      .values({ user_id: person.id, template: 'invite', status: 'sent', sent_at: new Date() })
      .returning('id')
      .executeTakeFirstOrThrow();
    return row.id;
  });
}

const state = (college: College, id: string) =>
  runWithTenant(college.id, () =>
    db
      .selectFrom('email_messages')
      .select(['status', 'bounced_at'])
      .where('id', '=', id)
      .executeTakeFirstOrThrow(),
  );

const confirmation = (url: string) =>
  sns({
    Type: 'SubscriptionConfirmation',
    MessageId: 'm-2',
    TopicArn: TOPIC,
    Timestamp: new Date().toISOString(),
    Message: 'You have chosen to subscribe.',
    SubscribeURL: url,
    Token: 't',
  });

const permanent = { eventType: 'Bounce', bounce: { bounceType: 'Permanent' } };

describe('SES reports', () => {
  it('marks a hard bounce on the email the tags name, in the college they name, from any host', async () => {
    const email = await sentEmail(b);
    // Posted to college A's address: the tags, not the host, decide.
    expect((await post(report(b.id, email, permanent))).statusCode).toBe(200);
    const row = await state(b, email);
    expect(row.status).toBe('bounced');
    expect(row.bounced_at).not.toBeNull();
  });

  it('marks a complaint', async () => {
    const email = await sentEmail(a);
    await post(report(a.id, email, { eventType: 'Complaint', complaint: {} }));
    expect((await state(a, email)).status).toBe('complained');
  });

  it('leaves a soft bounce alone: SES tries again by itself', async () => {
    const email = await sentEmail(a);
    const transient = { eventType: 'Bounce', bounce: { bounceType: 'Transient' } };
    expect((await post(report(a.id, email, transient))).statusCode).toBe(200);
    expect((await state(a, email)).status).toBe('sent');
  });

  it('refuses a report signed by anyone else, or from another topic, and changes nothing', async () => {
    const email = await sentEmail(a);
    const stranger = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;
    const forged = sns(
      {
        Type: 'Notification',
        MessageId: 'm-1',
        TopicArn: TOPIC,
        Timestamp: new Date().toISOString(),
        Message: JSON.stringify({
          ...permanent,
          mail: { tags: { college: [a.id], email: [email] } },
        }),
      },
      stranger,
    );
    expect((await post(forged)).statusCode).toBe(403);
    const otherTopic = report(a.id, email, permanent, TOPIC.replace('praxis-ses-events', 'other'));
    expect((await post(otherTopic)).statusCode).toBe(403);
    // A certificate anywhere but SNS's own host in the topic's region, at its own path, is never
    // fetched: an S3 bucket named "sns" would pass a looser check.
    for (const cert of [
      'https://attacker.example/cert.pem',
      'https://sns.s3.amazonaws.com/SimpleNotificationService-0123abcd.pem',
      'https://sns.us-east-1.amazonaws.com/SimpleNotificationService-0123abcd.pem',
      `${CERT}?x=1`,
      'https://sns.ap-south-1.amazonaws.com/other/key.pem',
    ]) {
      const moved = JSON.stringify({
        ...JSON.parse(report(a.id, email, permanent)),
        SigningCertURL: cert,
      });
      expect((await post(moved)).statusCode).toBe(403);
      expect(fetched).not.toContain(cert);
    }
    expect((await post('not json')).statusCode).toBe(400);
    expect((await state(a, email)).status).toBe('sent');
  });

  it('takes the older SHA-1 signature too', async () => {
    const email = await sentEmail(a);
    const old = sns(
      {
        Type: 'Notification',
        MessageId: 'm-3',
        TopicArn: TOPIC,
        Timestamp: new Date().toISOString(),
        Message: JSON.stringify({
          ...permanent,
          mail: { tags: { college: [a.id], email: [email] } },
        }),
      },
      privateKey,
      '1',
    );
    expect((await post(old)).statusCode).toBe(200);
    expect((await state(a, email)).status).toBe('bounced');
  });

  it('answers a signed message that is not a report, such as a test publish, without a retry', async () => {
    const text = sns({
      Type: 'Notification',
      MessageId: 'm-4',
      TopicArn: TOPIC,
      Timestamp: new Date().toISOString(),
      Message: 'Hello from the console',
    });
    expect((await post(text)).statusCode).toBe(200);
  });

  it('is off without a topic: 404', async () => {
    const off = await startApp();
    try {
      const email = await sentEmail(a);
      expect((await post(report(a.id, email, permanent), a.host, off)).statusCode).toBe(404);
      expect((await state(a, email)).status).toBe('sent');
    } finally {
      await off.close();
    }
  });

  it('confirms the subscription once, only at an SNS address', async () => {
    const confirm = 'https://sns.ap-south-1.amazonaws.com/?Action=ConfirmSubscription&Token=t';
    expect((await post(confirmation(confirm))).statusCode).toBe(200);
    expect(fetched).toContain(confirm);
    for (const url of [
      'https://attacker.example/confirm',
      'https://sns.s3.amazonaws.com/?Action=ConfirmSubscription&Token=t',
      'https://sns.ap-south-1.amazonaws.com/?Action=Publish&Token=t',
    ]) {
      expect((await post(confirmation(url))).statusCode).toBe(400);
      expect(fetched).not.toContain(url);
    }
  });
});
