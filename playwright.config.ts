import { existsSync } from 'node:fs';
import { chromium, defineConfig, devices } from '@playwright/test';
import { E2E_COBRAND_DIR } from './e2e/support/cobrand';
import { APP_URL, DEV_URL, e2eEnv, portOf } from './e2e/support/env';

// End-to-end tests (ROADMAP Stage 0 acceptance): `pnpm e2e`.
//
// Two servers, both on the dedicated database tema_e2e (never the development database):
//   app  the production build (`next start`) on E2E_BASE_URL (default http://localhost:3100). Its
//        command first recreates and seeds tema_e2e (e2e/support/prepare.ts), then builds unless
//        E2E_SKIP_BUILD is set (CI builds in its own step), then starts the server.
//   dev  `next dev` on E2E_DEV_BASE_URL (default http://localhost:3101), only for the pseudo-locale
//        smoke test: pseudo-locales are switched off in every production build.
// Both run with a co-brand pack, as a deployment with TEMA_COBRAND_DIR does: the fictional "Example
// Holding", written into .data/e2e/cobrand by each command before its server starts
// (e2e/support/cobrand.ts). A reused server must have been started with it too.
// Locally a server that already answers is reused, and then tema_e2e is not prepared again: the
// seeded access code is single-use, so restart the servers (or run `pnpm e2e:prepare`) between runs.
//
// One worker: the specs share one database and the authentication library's per-address limits.

const CI = Boolean(process.env.CI);

/**
 * The browser Playwright installs (CI: `playwright install --with-deps chromium`). Where that build is
 * missing but a preinstalled Chromium exists, use it instead of downloading anything.
 */
const PREINSTALLED_CHROMIUM = '/opt/pw-browsers/chromium';
const executablePath =
  !existsSync(chromium.executablePath()) && existsSync(PREINSTALLED_CHROMIUM)
    ? PREINSTALLED_CHROMIUM
    : undefined;
const launchOptions = executablePath ? { executablePath } : {};

const writeCoBrandPack = 'pnpm exec tsx e2e/support/cobrand.ts';

const appCommand = [
  writeCoBrandPack,
  'pnpm exec tsx e2e/support/prepare.ts',
  ...(process.env.E2E_SKIP_BUILD ? [] : ['pnpm build']),
  `pnpm exec next start --port ${portOf(APP_URL)}`,
].join(' && ');

export default defineConfig({
  testDir: 'e2e',
  outputDir: 'test-results/e2e',
  fullyParallel: false,
  workers: 1,
  // The specs change the shared database (a redeemed code stays redeemed): a retry is not a rerun.
  retries: 0,
  forbidOnly: CI,
  timeout: 90_000,
  expect: { timeout: 10_000 },
  // CI also writes a JSON report: the job's last step fails on any skipped test (scripts/ci/no-skips.mjs).
  reporter: CI
    ? [['list'], ['github'], ['json', { outputFile: 'test-results/e2e-report.json' }]]
    : [['list']],
  use: {
    trace: 'off',
    screenshot: 'only-on-failure',
    video: 'off',
    locale: 'en-US',
    actionTimeout: 15_000,
    navigationTimeout: 30_000,
  },
  projects: [
    {
      name: 'app',
      testIgnore: /rtl-smoke\.spec\.ts$/,
      use: { ...devices['Desktop Chrome'], baseURL: APP_URL, launchOptions },
    },
    {
      name: 'pseudo-locales',
      testMatch: /rtl-smoke\.spec\.ts$/,
      // The development server compiles each route on its first request.
      timeout: 240_000,
      use: { ...devices['Desktop Chrome'], baseURL: DEV_URL, navigationTimeout: 120_000, launchOptions },
    },
  ],
  webServer: [
    {
      name: 'app',
      command: appCommand,
      url: `${APP_URL}/sign-in`,
      env: { ...e2eEnv(APP_URL), TEMA_COBRAND_DIR: E2E_COBRAND_DIR, LOG_LEVEL: 'warn' },
      reuseExistingServer: !CI,
      timeout: 10 * 60_000,
      stdout: 'pipe',
      stderr: 'pipe',
    },
    {
      name: 'dev',
      command: `${writeCoBrandPack} && pnpm exec next dev --port ${portOf(DEV_URL)}`,
      url: `${DEV_URL}/sign-in`,
      env: { ...e2eEnv(DEV_URL), TEMA_COBRAND_DIR: E2E_COBRAND_DIR, LOG_LEVEL: 'warn' },
      reuseExistingServer: !CI,
      timeout: 5 * 60_000,
      stdout: 'ignore',
      stderr: 'pipe',
    },
  ],
});
