import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseEnv, parseWorkerEnv } from './env.ts';

const local = {
  APP_ENV: 'local',
  APP_BASE_DOMAIN: 'localhost',
  DATABASE_URL_APP: 'postgres://praxis_app:pw@127.0.0.1:54320/praxis',
  AUTH_SECRET: 'a'.repeat(32),
  TURNSTILE_SITE_KEY: '1x00000000000000000000AA',
  TURNSTILE_SECRET_KEY: '1x0000000000000000000000000000000AA',
  LOG_LEVEL: '',
};
// Prod needs file storage (ADR-0017); synthetic values.
const s3 = {
  STORAGE_REGION: 'ap-south-1',
  STORAGE_BUCKET: 'praxis-dev-files-000000000000-ap-south-1-an',
  STORAGE_ACCESS_KEY_ID: 'SYNTHETICKEYID000000',
  STORAGE_SECRET_ACCESS_KEY: 'synthetic-secret-synthetic-secret',
};

describe('parseEnv', () => {
  it('accepts a complete local configuration and applies defaults', () => {
    const env = parseEnv(local);
    expect(env.LOG_LEVEL).toBe('info'); // empty means not set, so the default applies
    expect(env.TEST_API_SECRET).toBeUndefined();
  });

  it('names every missing or bad variable in one error', () => {
    const { DATABASE_URL_APP: _db, ...rest } = local;
    expect(() => parseEnv({ ...rest, APP_ENV: 'staging' })).toThrow(
      /APP_ENV[\s\S]*DATABASE_URL_APP/,
    );
  });

  it('never puts a value in the error', () => {
    const secret = 'short-but-secret';
    let message = '';
    try {
      parseEnv({ ...local, AUTH_SECRET: secret, APP_ENV: 'staging' });
    } catch (error) {
      message = String(error);
    }
    expect(message).toContain('AUTH_SECRET');
    expect(message).toContain('APP_ENV');
    expect(message).not.toContain(secret);
    expect(message).not.toContain('staging');
  });

  it('refuses Turnstile test keys in prod', () => {
    expect(() => parseEnv({ ...local, APP_ENV: 'prod' })).toThrow(
      /TURNSTILE_SITE_KEY[\s\S]*TURNSTILE_SECRET_KEY/,
    );
  });

  it('takes the web push keys as a set of three or not at all', () => {
    const vapid = {
      VAPID_PUBLIC_KEY: 'B'.repeat(87),
      VAPID_PRIVATE_KEY: 'k'.repeat(43),
      VAPID_SUBJECT: 'mailto:ops@example.com',
    };
    expect(parseEnv({ ...local, ...vapid }).VAPID_SUBJECT).toBe('mailto:ops@example.com');
    expect(() => parseEnv({ ...local, VAPID_PUBLIC_KEY: vapid.VAPID_PUBLIC_KEY })).toThrow(/VAPID/);
    expect(() => parseEnv({ ...local, ...vapid, VAPID_SUBJECT: 'http://x' })).toThrow(/VAPID/);
    // Starts like a URL but is not one: web-push would throw on every push.
    expect(() => parseEnv({ ...local, ...vapid, VAPID_SUBJECT: 'https://bad host' })).toThrow(
      /VAPID/,
    );
  });

  it('refuses the test API secret in prod', () => {
    const prod = {
      ...local,
      APP_ENV: 'prod',
      ...s3,
      TURNSTILE_SITE_KEY: '0x4AAAAAAAsynthetic',
      TURNSTILE_SECRET_KEY: '0x4AAAAAAAsynthetic-secret',
      DATA_ENCRYPTION_KEY: 'k'.repeat(32),
    };
    expect(parseEnv(prod).APP_ENV).toBe('prod');
    const { DATA_ENCRYPTION_KEY: _key, ...withoutKey } = prod;
    expect(() => parseEnv(withoutKey)).toThrow(/DATA_ENCRYPTION_KEY/);
    expect(parseEnv(local).DATA_ENCRYPTION_KEY).toBeUndefined();
    expect(() => parseEnv({ ...prod, TEST_API_SECRET: 't'.repeat(32) })).toThrow(/TEST_API_SECRET/);
  });

  it('refuses in prod the secrets CI uses, which are public, and one key used for both (audit A79)', () => {
    const prod = {
      ...local,
      APP_ENV: 'prod',
      ...s3,
      TURNSTILE_SITE_KEY: '0x4AAAAAAAsynthetic',
      TURNSTILE_SECRET_KEY: '0x4AAAAAAAsynthetic-secret',
      DATA_ENCRYPTION_KEY: 'k'.repeat(32),
    };
    const ci = readFileSync(new URL('../../../.github/workflows/ci.yml', import.meta.url), 'utf8');
    const literal = (name: string) =>
      [...ci.matchAll(/(\w+)=(\S+)/g)].find((m) => m[1] === name)?.[2] ?? '';
    const [authSecret, dataKey] = [literal('AUTH_SECRET'), literal('DATA_ENCRYPTION_KEY')];
    expect(authSecret.length).toBeGreaterThanOrEqual(32);
    expect(dataKey.length).toBeGreaterThanOrEqual(32);
    expect(() => parseEnv({ ...prod, AUTH_SECRET: authSecret })).toThrow(/AUTH_SECRET/);
    expect(() => parseEnv({ ...prod, DATA_ENCRYPTION_KEY: dataKey })).toThrow(
      /DATA_ENCRYPTION_KEY/,
    );
    expect(() => parseEnv({ ...prod, AUTH_SECRET: 'k'.repeat(32) })).toThrow(/DATA_ENCRYPTION_KEY/);
    // Elsewhere they are what CI runs with.
    expect(parseEnv({ ...local, AUTH_SECRET: authSecret }).APP_ENV).toBe('local');
  });
});

describe('parseWorkerEnv', () => {
  it('sends to Mailpit on the PC without any mail settings', () => {
    expect(parseWorkerEnv(local).mail).toEqual({
      host: '127.0.0.1',
      port: 11_025,
      auth: undefined,
      from: 'Praxis <praxis@mail.localhost>',
    });
  });

  it('needs the SMTP settings outside local, and never the local port', () => {
    const dev = { ...local, APP_ENV: 'dev', APP_PUBLIC_PORT: '5173' };
    expect(() => parseWorkerEnv(dev)).toThrow(
      /SMTP_HOST[\s\S]*SMTP_USER[\s\S]*SMTP_PASSWORD[\s\S]*MAIL_FROM[\s\S]*APP_PUBLIC_PORT/,
    );
    const { APP_PUBLIC_PORT: _port, ...rest } = dev;
    const mail = parseWorkerEnv({
      ...rest,
      SMTP_HOST: 'email-smtp.ap-south-1.amazonaws.com',
      SMTP_USER: 'synthetic-user',
      SMTP_PASSWORD: 'synthetic-password',
      MAIL_FROM: 'Praxis <praxis@mail.example.com>',
      DATA_ENCRYPTION_KEY: 'k'.repeat(32),
    }).mail;
    expect(mail).toMatchObject({ port: 587, auth: { user: 'synthetic-user' } });
  });

  it('needs the data key outside local: it opens the reset links the API sealed with it', () => {
    const dev = {
      ...local,
      APP_ENV: 'dev',
      SMTP_HOST: 'email-smtp.ap-south-1.amazonaws.com',
      SMTP_USER: 'synthetic-user',
      SMTP_PASSWORD: 'synthetic-password',
      MAIL_FROM: 'Praxis <praxis@mail.example.com>',
    };
    expect(() => parseWorkerEnv(dev)).toThrow(/DATA_ENCRYPTION_KEY/);
    expect(parseWorkerEnv({ ...dev, DATA_ENCRYPTION_KEY: 'k'.repeat(32) }).APP_ENV).toBe('dev');
  });
  it('in prod, needs the SES configuration set, so bounces and complaints are tracked (ADR-0011)', () => {
    const prod = {
      ...local,
      APP_ENV: 'prod',
      ...s3,
      TURNSTILE_SITE_KEY: 'real-site-key',
      TURNSTILE_SECRET_KEY: 'real-secret-key',
      SMTP_HOST: 'email-smtp.ap-south-1.amazonaws.com',
      SMTP_USER: 'synthetic-user',
      SMTP_PASSWORD: 'synthetic-password',
      MAIL_FROM: 'Praxis <no-reply@kodspot.app>',
      DATA_ENCRYPTION_KEY: 'k'.repeat(32),
    };
    expect(() => parseWorkerEnv(prod)).toThrow(/SES_CONFIGURATION_SET/);
    expect(() => parseWorkerEnv({ ...prod, SES_CONFIGURATION_SET: 'bad name!' })).toThrow(
      /SES_CONFIGURATION_SET/,
    );
    expect(
      parseWorkerEnv({ ...prod, SES_CONFIGURATION_SET: 'praxis-transactional' }).mail,
    ).toMatchObject({ configurationSet: 'praxis-transactional' });
  });
});

describe('file storage settings', () => {
  it('takes all four or none, and refuses a half-set (which would silently drop files)', () => {
    expect(parseEnv({ ...local, ...s3 }).STORAGE_BUCKET).toBe(s3.STORAGE_BUCKET);
    const { STORAGE_SECRET_ACCESS_KEY: _s, ...half } = s3;
    expect(() => parseEnv({ ...local, ...half })).toThrow(/STORAGE_ variables/);
  });
  it('is required in prod, and rejects a malformed bucket name', () => {
    const prod = {
      ...local,
      APP_ENV: 'prod',
      TURNSTILE_SITE_KEY: 'real-site-key',
      TURNSTILE_SECRET_KEY: 'real-secret-key',
      DATA_ENCRYPTION_KEY: 'k'.repeat(32),
    };
    expect(() => parseEnv(prod)).toThrow(/STORAGE_BUCKET: is required in prod/);
    expect(parseEnv({ ...prod, ...s3 }).APP_ENV).toBe('prod');
    expect(() => parseEnv({ ...prod, ...s3, STORAGE_BUCKET: 'Bad_Bucket' })).toThrow(
      /STORAGE_BUCKET/,
    );
  });
});
