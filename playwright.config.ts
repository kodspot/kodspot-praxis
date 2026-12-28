// End-to-end tests (TEST_PLAN.md). Run through the CLI: `pnpm e2e` (local stack) or
// `pnpm e2e:dev` (live dev, E2E_BASE_URL set). Each college is its own host.
import { existsSync } from 'node:fs';
import { defineConfig, devices } from '@playwright/test';

// The test API secret and other local values. Loaded, never printed.
if (!process.env.E2E_BASE_URL && existsSync('.env.local')) process.loadEnvFile('.env.local');

const baseURL = process.env.E2E_BASE_URL ?? 'http://demo.localhost:5173';
export const otherCollegeURL = process.env.E2E_OTHER_URL ?? 'http://demo-b.localhost:5173';
// The production build served by the API itself, for the service-worker tests (local runs only).
const builtURL = 'http://demo.localhost:3100';

export default defineConfig({
  testDir: 'e2e',
  // One worker: the dev PC runs other work, and the dev VM is small.
  workers: 1,
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : [['list']],
  use: { baseURL, trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  projects: [
    { name: 'phone', testIgnore: /offline|performance/, use: { ...devices['Pixel 7'] } },
    {
      name: 'laptop',
      testIgnore: /offline|performance/,
      use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } },
    },
    // iPhone Safari (WebKit; audit A36): the student journeys whose staff set-up needs no passkey,
    // as the iPhones of a class use them (TEST_PLAN.md says which). The rest stay Chromium's.
    {
      name: 'iphone',
      testMatch: /[\\/](attendance|records|my-records|two-phones)\.spec\.ts$/,
      use: { ...devices['iPhone 15'] },
    },
    // The interaction budget is measured on a production build: live dev's, or the local one.
    {
      name: 'performance',
      testMatch: /performance/,
      use: { ...devices['Pixel 7'], baseURL: process.env.E2E_BASE_URL ? baseURL : builtURL },
    },
    ...(process.env.E2E_BASE_URL
      ? []
      : [
          {
            name: 'offline',
            testMatch: /offline/,
            use: { ...devices['Pixel 7'], baseURL: builtURL },
          },
          // Offline work on iPhone Safari (WebKit; audit A36): saved on the phone, sent once.
          {
            name: 'iphone-offline',
            testMatch: /[\\/]offline-records\.spec\.ts$/,
            use: { ...devices['iPhone 15'], baseURL: builtURL },
          },
        ]),
  ],
  ...(process.env.E2E_BASE_URL
    ? {}
    : {
        webServer: [
          {
            command: 'pnpm dev',
            // Through the web server to the API: ready only when both answer.
            url: 'http://127.0.0.1:5173/healthz',
            reuseExistingServer: true,
            timeout: 90_000,
            env: { PRAXIS_NO_WATCH: '1' },
          },
          {
            command: 'pnpm build && pnpm exec node apps/api/src/server.ts',
            url: 'http://127.0.0.1:3100/healthz',
            reuseExistingServer: true,
            timeout: 120_000,
            env: { PORT: '3100', WEB_DIST: 'apps/web/dist' },
          },
        ],
      }),
});
