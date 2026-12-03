import { z } from 'zod';

// Cloudflare's published Turnstile test keys start like this. Fine in local and dev, refused in prod.
const TURNSTILE_TEST_KEY = /^[123]x0{10}/;

// Grows with the features: a variable is added here in the change that first reads it.
const schema = z
  .object({
    APP_ENV: z.enum(['local', 'dev', 'prod']),
    APP_BASE_DOMAIN: z.string().min(1),
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
    DATABASE_URL_APP: z.url(),
    AUTH_SECRET: z.string().min(32),
    TURNSTILE_SITE_KEY: z.string().min(1),
    TURNSTILE_SECRET_KEY: z.string().min(1),
    STORAGE_ENDPOINT: z.url().optional(),
    STORAGE_REGION: z.string().min(1),
    STORAGE_BUCKET: z.string().min(1),
    STORAGE_ACCESS_KEY_ID: z.string().min(1),
    STORAGE_SECRET_ACCESS_KEY: z.string().min(1),
    SMTP_HOST: z.string().min(1),
    SMTP_PORT: z.coerce.number().int().positive(),
    SMTP_USER: z.string().optional(),
    SMTP_PASSWORD: z.string().optional(),
    MAIL_FROM: z.email(),
    SENTRY_DSN: z.url().optional(),
    TEST_API_SECRET: z.string().min(32).optional(),
  })
  .superRefine((env, ctx) => {
    if (env.APP_ENV !== 'prod') return;
    if (env.TEST_API_SECRET !== undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['TEST_API_SECRET'],
        message: 'must not be set in prod',
      });
    }
    for (const key of ['TURNSTILE_SITE_KEY', 'TURNSTILE_SECRET_KEY'] as const) {
      if (TURNSTILE_TEST_KEY.test(env[key])) {
        ctx.addIssue({ code: 'custom', path: [key], message: 'is a Cloudflare test key' });
      }
    }
  });

export type Env = z.infer<typeof schema>;

/**
 * Validates configuration once at start-up. Throws one error that names every bad variable.
 * The error carries variable names and rules only, never a value.
 */
export function parseEnv(source: Record<string, string | undefined>): Env {
  // An empty value in an env file means "not set".
  const set = Object.fromEntries(Object.entries(source).filter(([, value]) => value !== ''));
  const result = schema.safeParse(set);
  if (result.success) return result.data;
  const problems = result.error.issues.map(
    (issue) => `  ${issue.path.join('.')}: ${issue.message}`,
  );
  throw new Error(`Invalid configuration:\n${problems.join('\n')}`);
}
