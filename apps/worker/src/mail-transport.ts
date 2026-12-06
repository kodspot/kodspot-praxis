// How the worker reaches its mail server. Amazon SES in prod, always over TLS (STARTTLS on 587).
// Mailpit on the PC and on dev (ADR-0011), which speaks plain SMTP: on dev it sits on the
// project's private network and its mail never leaves the VM.
import type { WorkerEnv } from '@praxis/shared';
import type SMTPTransport from 'nodemailer/lib/smtp-transport';

export function transportOptions(env: WorkerEnv): SMTPTransport.Options {
  return {
    host: env.mail.host,
    port: env.mail.port,
    secure: env.mail.port === 465,
    requireTLS: env.APP_ENV === 'prod',
    ...(env.mail.auth ? { auth: env.mail.auth } : {}),
  };
}

/** Headers on every message: in prod, the SES configuration set that reports bounces. */
export function mailHeaders(env: WorkerEnv): Record<string, string> {
  return env.mail.configurationSet ? { 'X-SES-CONFIGURATION-SET': env.mail.configurationSet } : {};
}
