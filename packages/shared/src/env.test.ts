import { describe, expect, it } from 'vitest';
import { parseEnv } from './env.ts';

const local = {
  APP_ENV: 'local',
  APP_BASE_DOMAIN: 'localhost',
  DATABASE_URL_APP: 'postgres://praxis_app:pw@127.0.0.1:54320/praxis',
  AUTH_SECRET: 'a'.repeat(32),
  TURNSTILE_SITE_KEY: '1x00000000000000000000AA',
  TURNSTILE_SECRET_KEY: '1x0000000000000000000000000000000AA',
  STORAGE_REGION: 'ap-south-1',
  STORAGE_BUCKET: 'praxis-local-files',
  STORAGE_ACCESS_KEY_ID: 'local-key',
  STORAGE_SECRET_ACCESS_KEY: 'local-secret',
  SMTP_HOST: '127.0.0.1',
  SMTP_PORT: '1025',
  SMTP_USER: '',
  MAIL_FROM: 'no-reply@example.com',
};

describe('parseEnv', () => {
  it('accepts a complete local configuration and applies defaults', () => {
    const env = parseEnv(local);
    expect(env.LOG_LEVEL).toBe('info');
    expect(env.SMTP_PORT).toBe(1025);
    expect(env.SMTP_USER).toBeUndefined();
  });

  it('names every missing or bad variable in one error', () => {
    const { DATABASE_URL_APP: _db, ...rest } = local;
    expect(() => parseEnv({ ...rest, MAIL_FROM: 'not-an-email' })).toThrow(
      /DATABASE_URL_APP[\s\S]*MAIL_FROM/,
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

  it('refuses the test API secret in prod', () => {
    const prod = {
      ...local,
      APP_ENV: 'prod',
      TURNSTILE_SITE_KEY: '0x4AAAAAAAsynthetic',
      TURNSTILE_SECRET_KEY: '0x4AAAAAAAsynthetic-secret',
    };
    expect(parseEnv(prod).APP_ENV).toBe('prod');
    expect(() => parseEnv({ ...prod, TEST_API_SECRET: 't'.repeat(32) })).toThrow(/TEST_API_SECRET/);
  });
});
