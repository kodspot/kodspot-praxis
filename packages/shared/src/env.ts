import { z } from 'zod';

// Cloudflare's published Turnstile test keys start like this. Fine in local and dev, refused in prod.
const TURNSTILE_TEST_KEY = /^[123]x0{10}/;
export const isTurnstileTestKey = (key: string): boolean => TURNSTILE_TEST_KEY.test(key);

// The secrets CI starts the image with (.github/workflows/ci.yml). The repository is public, so in
// prod they would let anyone sign session cookies or open sealed data (audit A79).
const CI_SECRETS = new Set([
  'ci-only-secret-that-is-at-least-32-chars',
  'ci-only-encryption-key-at-least-32-chars',
]);

// Grows with the features: a variable is added here in the change that first reads it.
const shape = {
  APP_ENV: z.enum(['local', 'dev', 'prod']),
  APP_BASE_DOMAIN: z.string().min(1),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
  DATABASE_URL_APP: z.url(),
  AUTH_SECRET: z.string().min(32),
  TURNSTILE_SITE_KEY: z.string().min(1),
  TURNSTILE_SECRET_KEY: z.string().min(1),
  TEST_API_SECRET: z.string().min(32).optional(),
  /** File storage on S3 Mumbai (ADR-0017): all four or none. Required in prod; the PC uses a folder. */
  STORAGE_REGION: z
    .string()
    .regex(/^[a-z]{2}-[a-z]+-\d$/)
    .optional(),
  // No dots: a dotted name breaks TLS at the bucket's own address.
  STORAGE_BUCKET: z
    .string()
    .regex(/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/)
    .optional(),
  STORAGE_ACCESS_KEY_ID: z
    .string()
    .regex(/^[A-Z0-9]{16,128}$/)
    .optional(),
  STORAGE_SECRET_ACCESS_KEY: z.string().min(20).optional(),
  /** "Improve my method" (ADR-0007). Without it the feature says it is unavailable. */
  ANTHROPIC_API_KEY: z.string().min(1).optional(),
  /** The SNS topic SES reports bounces and complaints to (ADR-0011). Without it /email-events is off. */
  SES_EVENTS_TOPIC_ARN: z
    .string()
    .regex(/^arn:aws:sns:[a-z0-9-]+:\d{12}:[\w-]+$/)
    .optional(),
  /** Encrypts attendance window secrets at rest (ADR-0008). Required outside local. */
  DATA_ENCRYPTION_KEY: z.string().min(32).optional(),
  /** Web push (ADR-0019): all three or none. Without them push is off outside local. */
  VAPID_PUBLIC_KEY: z
    .string()
    .regex(/^[A-Za-z0-9_-]{87}$/)
    .optional(),
  VAPID_PRIVATE_KEY: z
    .string()
    .regex(/^[A-Za-z0-9_-]{43}$/)
    .optional(),
  VAPID_SUBJECT: z
    .string()
    .refine((value) => {
      // Push services and web-push read it as a URL: a mailto: address or an https: page.
      try {
        const url = new URL(value);
        return url.protocol === 'mailto:' || (url.protocol === 'https:' && url.hostname !== '');
      } catch {
        return false;
      }
    })
    .optional(),
};

function checkProd(
  env: {
    APP_ENV: string;
    TEST_API_SECRET?: string | undefined;
    DATA_ENCRYPTION_KEY?: string | undefined;
  } & Record<string, unknown>,
  ctx: z.RefinementCtx,
): void {
  const files = [
    env.STORAGE_REGION,
    env.STORAGE_BUCKET,
    env.STORAGE_ACCESS_KEY_ID,
    env.STORAGE_SECRET_ACCESS_KEY,
  ];
  if (files.some((v) => v !== undefined) && files.some((v) => v === undefined))
    ctx.addIssue({
      code: 'custom',
      path: ['STORAGE_BUCKET'],
      message: 'needs all four STORAGE_ variables',
    });
  if (env.APP_ENV === 'prod' && env.STORAGE_BUCKET === undefined)
    ctx.addIssue({ code: 'custom', path: ['STORAGE_BUCKET'], message: 'is required in prod' });
  const vapid = [env.VAPID_PUBLIC_KEY, env.VAPID_PRIVATE_KEY, env.VAPID_SUBJECT];
  if (vapid.some((v) => v !== undefined) && vapid.some((v) => v === undefined))
    ctx.addIssue({
      code: 'custom',
      path: ['VAPID_PUBLIC_KEY'],
      message: 'needs all three VAPID_ variables',
    });
  // It seals attendance window secrets at rest (ADR-0008) and reset tokens on their way from the
  // API to the worker, so both need the same one. The PC falls back to AUTH_SECRET.
  if (env.APP_ENV !== 'local' && env.DATA_ENCRYPTION_KEY === undefined)
    ctx.addIssue({
      code: 'custom',
      path: ['DATA_ENCRYPTION_KEY'],
      message: 'is required outside local',
    });
  if (env.APP_ENV !== 'prod') return;
  if (env.TEST_API_SECRET !== undefined) {
    ctx.addIssue({ code: 'custom', path: ['TEST_API_SECRET'], message: 'must not be set in prod' });
  }
  for (const key of ['AUTH_SECRET', 'DATA_ENCRYPTION_KEY'] as const) {
    const value = env[key];
    if (typeof value === 'string' && CI_SECRETS.has(value))
      ctx.addIssue({ code: 'custom', path: [key], message: 'is the public CI value' });
  }
  // Two keys, so one leaking does not give the other away.
  if (env.DATA_ENCRYPTION_KEY !== undefined && env.DATA_ENCRYPTION_KEY === env.AUTH_SECRET)
    ctx.addIssue({
      code: 'custom',
      path: ['DATA_ENCRYPTION_KEY'],
      message: 'must differ from AUTH_SECRET',
    });
  for (const key of ['TURNSTILE_SITE_KEY', 'TURNSTILE_SECRET_KEY'] as const) {
    const value = env[key];
    if (typeof value === 'string' && isTurnstileTestKey(value)) {
      ctx.addIssue({ code: 'custom', path: [key], message: 'is a Cloudflare test key' });
    }
  }
}

const schema = z.object(shape).superRefine(checkProd);

// The worker also sends mail: Amazon SES over SMTP in dev and prod (ADR-0012); on the PC and in CI,
// Mailpit, which the defaults point at.
const workerSchema = z
  .object({
    ...shape,
    SMTP_HOST: z.string().min(1).optional(),
    SMTP_PORT: z.coerce.number().int().min(1).max(65_535).optional(),
    SMTP_USER: z.string().min(1).optional(),
    SMTP_PASSWORD: z.string().min(1).optional(),
    MAIL_FROM: z.string().min(3).optional(),
    /** Named on every message, so SES reports its bounces and complaints (ADR-0011). Prod only. */
    SES_CONFIGURATION_SET: z
      .string()
      .regex(/^[A-Za-z0-9_-]{1,64}$/)
      .optional(),
    /** The port the web app is reached on, for links in mail. On the PC only (Vite's 5173). */
    APP_PUBLIC_PORT: z.coerce.number().int().min(1).max(65_535).optional(),
  })
  .superRefine((env, ctx) => {
    checkProd(env, ctx);
    if (env.APP_ENV === 'local') return;
    for (const key of ['SMTP_HOST', 'SMTP_USER', 'SMTP_PASSWORD', 'MAIL_FROM'] as const) {
      if (!env[key])
        ctx.addIssue({ code: 'custom', path: [key], message: 'is required outside local' });
    }
    if (env.APP_ENV === 'prod' && !env.SES_CONFIGURATION_SET)
      ctx.addIssue({
        code: 'custom',
        path: ['SES_CONFIGURATION_SET'],
        message: 'is required in prod',
      });
    if (env.APP_PUBLIC_PORT !== undefined) {
      ctx.addIssue({ code: 'custom', path: ['APP_PUBLIC_PORT'], message: 'is for local only' });
    }
  })
  .transform(
    ({
      SMTP_HOST,
      SMTP_PORT,
      SMTP_USER,
      SMTP_PASSWORD,
      MAIL_FROM,
      SES_CONFIGURATION_SET,
      ...env
    }) => ({
      ...env,
      mail: {
        host: SMTP_HOST ?? '127.0.0.1',
        port: SMTP_PORT ?? (env.APP_ENV === 'local' ? 11_025 : 587),
        auth: SMTP_USER && SMTP_PASSWORD ? { user: SMTP_USER, pass: SMTP_PASSWORD } : undefined,
        from: MAIL_FROM ?? 'Praxis <praxis@mail.localhost>',
        configurationSet: SES_CONFIGURATION_SET,
      },
    }),
  );

export type Env = z.infer<typeof schema>;
export type WorkerEnv = z.output<typeof workerSchema>;

/**
 * Validates configuration once at start-up. Throws one error that names every bad variable.
 * The error carries variable names and rules only, never a value.
 */
function parseWith<S extends z.ZodType>(
  s: S,
  source: Record<string, string | undefined>,
): z.output<S> {
  // An empty value in an env file means "not set".
  const set = Object.fromEntries(Object.entries(source).filter(([, value]) => value !== ''));
  const result = s.safeParse(set);
  if (result.success) return result.data;
  const problems = result.error.issues.map(
    (issue) => `  ${issue.path.join('.')}: ${issue.message}`,
  );
  throw new Error(`Invalid configuration:\n${problems.join('\n')}`);
}

export const parseEnv = (source: Record<string, string | undefined>): Env =>
  parseWith(schema, source);

export const parseWorkerEnv = (source: Record<string, string | undefined>): WorkerEnv =>
  parseWith(workerSchema, source);
