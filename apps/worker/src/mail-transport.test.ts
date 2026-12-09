import { parseWorkerEnv } from '@praxis/shared';
import { describe, expect, it } from 'vitest';
import { mailHeaders, transportOptions } from './mail-transport.ts';

const base = {
  LOG_LEVEL: 'info',
  APP_BASE_DOMAIN: 'kodspot.app',
  DATABASE_URL_APP: 'postgres://praxis_app:synthetic@db:5432/praxis',
  AUTH_SECRET: 'a'.repeat(40),
  DATA_ENCRYPTION_KEY: 'b'.repeat(40),
  TURNSTILE_SITE_KEY: 'site-key',
  TURNSTILE_SECRET_KEY: 'secret-key',
};
const dev = parseWorkerEnv({
  ...base,
  APP_ENV: 'dev',
  SMTP_HOST: 'mailpit',
  SMTP_PORT: '1025',
  SMTP_USER: 'dev',
  SMTP_PASSWORD: 'dev',
  MAIL_FROM: 'Praxis dev <no-reply@kodspot.app>',
});
const prod = parseWorkerEnv({
  ...base,
  APP_ENV: 'prod',
  STORAGE_REGION: 'ap-south-1',
  STORAGE_BUCKET: 'praxis-prod-files-000000000000-ap-south-1-an',
  STORAGE_ACCESS_KEY_ID: 'SYNTHETICKEYID000000',
  STORAGE_SECRET_ACCESS_KEY: 'synthetic-secret-synthetic-secret',
  SMTP_HOST: 'email-smtp.ap-south-1.amazonaws.com',
  SMTP_USER: 'synthetic-user',
  SMTP_PASSWORD: 'synthetic-password',
  MAIL_FROM: 'Praxis <no-reply@kodspot.app>',
  SES_CONFIGURATION_SET: 'praxis-transactional',
});

describe('the mail transport', () => {
  it('speaks plain SMTP to Mailpit on dev, which has no TLS (it sits on the private network)', () => {
    expect(transportOptions(dev)).toMatchObject({ host: 'mailpit', port: 1025, requireTLS: false });
  });

  it('refuses to send to SES in prod without TLS', () => {
    expect(transportOptions(prod)).toMatchObject({ port: 587, secure: false, requireTLS: true });
  });

  it('names the SES configuration set on every prod message, so bounces are tracked', () => {
    expect(mailHeaders(prod)).toEqual({ 'X-SES-CONFIGURATION-SET': 'praxis-transactional' });
    expect(mailHeaders(dev)).toEqual({});
  });
});

describe('reserved addresses (demo colleges, prod)', () => {
  it('knows the addresses no one can receive, and leaves real ones alone', async () => {
    const { isReservedAddress } = await import('./email.ts');
    for (const to of [
      'a@example.com',
      'b@kle-demo.example.com',
      'c@school.example',
      'd@nowhere.invalid',
      'e@x.test',
      'f@demo.localhost',
    ])
      expect(isReservedAddress(to)).toBe(true);
    for (const to of ['g@gmail.com', 'h@college.edu.in', 'i@example.co.in', 'j@myexample.com'])
      expect(isReservedAddress(to)).toBe(false);
  });
});
