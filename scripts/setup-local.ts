// Creates .env.local with random local-only secrets. Never overwrites it and never prints a value.
import { randomBytes } from 'node:crypto';
import { existsSync, writeFileSync } from 'node:fs';

const file = '.env.local';
if (existsSync(file)) {
  console.log(`${file} already exists. Left unchanged.`);
  process.exit(0);
}

const secret = () => randomBytes(24).toString('hex');
const passwords = { owner: secret(), app: secret(), platform: secret() };
const url = (role: keyof typeof passwords, database: string) =>
  `postgres://praxis_${role}:${passwords[role]}@127.0.0.1:15432/${database}`;

const lines = [
  '# Local-only values made by `pnpm setup:local`. Never commit, print or reuse them elsewhere.',
  'APP_ENV=local',
  'APP_BASE_DOMAIN=localhost',
  'LOG_LEVEL=debug',
  '',
  '# PostgreSQL container (infra/compose.local.yml)',
  `POSTGRES_PASSWORD=${secret()}`,
  `PRAXIS_OWNER_PASSWORD=${passwords.owner}`,
  `PRAXIS_APP_PASSWORD=${passwords.app}`,
  `PRAXIS_PLATFORM_PASSWORD=${passwords.platform}`,
  `DATABASE_URL_OWNER=${url('owner', 'praxis')}`,
  `DATABASE_URL_APP=${url('app', 'praxis')}`,
  `DATABASE_URL_PLATFORM=${url('platform', 'praxis')}`,
  `TEST_DATABASE_URL_OWNER=${url('owner', 'praxis_test')}`,
  `TEST_DATABASE_URL_APP=${url('app', 'praxis_test')}`,
  `TEST_DATABASE_URL_PLATFORM=${url('platform', 'praxis_test')}`,
  '',
  `AUTH_SECRET=${secret()}`,
  '# Encrypts attendance window secrets (ADR-0008).',
  `DATA_ENCRYPTION_KEY=${secret()}`,
  '# Cloudflare test keys that always pass. The app refuses them when APP_ENV=prod.',
  'TURNSTILE_SITE_KEY=1x00000000000000000000AA',
  'TURNSTILE_SECRET_KEY=1x0000000000000000000000000000000AA',
  '',
  '# Mailpit: open http://127.0.0.1:18025 to read mail',
  'SMTP_HOST=127.0.0.1',
  'SMTP_PORT=11025',
  'MAIL_FROM=no-reply@example.com',
  '',
  `TEST_API_SECRET=${secret()}`,
];

// 'wx' fails if the file appeared meanwhile, so an existing file is never replaced.
writeFileSync(file, `${lines.join('\n')}\n`, { flag: 'wx', mode: 0o600 });
console.log(`Created ${file}. Values are not shown; do not print or commit this file.`);
