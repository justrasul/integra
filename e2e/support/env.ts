import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Where the end-to-end run lives and what its servers see. Shared by playwright.config.ts, the specs
// and the database preparation script (e2e/support/prepare.ts, run by tsx).
//
// The run never touches the development database: every database URL is pointed at a dedicated
// database (tema_e2e) that the preparation script drops and recreates. The roles, passwords and the
// session secret come from the environment (CI) or from .env.local (a developer machine).

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

/** The only database the end-to-end run creates, drops and writes. */
export const E2E_DATABASE = 'tema_e2e';

/** Production build (`next start`): every spec except the pseudo-locale smoke test. */
export const APP_URL = process.env.E2E_BASE_URL ?? 'http://localhost:3100';

/**
 * Development server (`next dev`): pseudo-locales (en-XA, ar-XB) exist only outside production
 * builds (src/modules/i18n/locales.ts reads NODE_ENV, which a production build fixes to
 * "production"), so the right-to-left and long-string smoke test runs here.
 */
export const DEV_URL = process.env.E2E_DEV_BASE_URL ?? 'http://localhost:3101';

/** Git-ignored (.data/): the state the preparation script hands to the specs. */
export const STATE_DIR = path.join(ROOT, '.data', 'e2e');
export const STATE_FILE = path.join(STATE_DIR, 'state.json');
/** Witness directory of the e2e servers, emptied with the database so no stale checkpoint is compared. */
export const WITNESS_DIR = path.join(STATE_DIR, 'witness');

let loaded = false;

/** .env.local, then .env, without overriding variables that are already set (CI sets them all). */
export function loadLocalEnv(): void {
  if (loaded) return;
  loaded = true;
  for (const file of ['.env.local', '.env']) {
    try {
      process.loadEnvFile(path.join(ROOT, file));
    } catch {
      // Optional file.
    }
  }
}

function need(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set (CI job env, or .env.local; see .env.example)`);
  return value;
}

/** The same server and role, the e2e database. */
export function onE2eDatabase(url: string): string {
  const u = new URL(url);
  u.pathname = `/${E2E_DATABASE}`;
  return u.toString();
}

export function portOf(url: string): number {
  const u = new URL(url);
  return Number(u.port || (u.protocol === 'https:' ? 443 : 80));
}

/**
 * Environment of an e2e server (and of the preparation script) whose public address is `baseURL`.
 * A test deployment in demo mode: fictional data, demo accounts, never production.
 */
export interface E2eEnv extends Record<string, string> {
  DATABASE_ADMIN_URL: string;
  DATABASE_OWNER_URL: string;
  DATABASE_APP_URL: string;
  DATABASE_AUTH_URL: string;
  DATABASE_AUDITOR_URL: string;
  DATABASE_WORKER_URL: string;
  DATABASE_QUEUE_URL: string;
  AUTH_SECRET: string;
  APP_BASE_URL: string;
}

export function e2eEnv(baseURL: string): E2eEnv {
  loadLocalEnv();
  return {
    DATABASE_ADMIN_URL: need('DATABASE_ADMIN_URL'),
    DATABASE_OWNER_URL: onE2eDatabase(need('DATABASE_OWNER_URL')),
    DATABASE_APP_URL: onE2eDatabase(need('DATABASE_APP_URL')),
    DATABASE_AUTH_URL: onE2eDatabase(need('DATABASE_AUTH_URL')),
    DATABASE_AUDITOR_URL: onE2eDatabase(need('DATABASE_AUDITOR_URL')),
    DATABASE_WORKER_URL: onE2eDatabase(need('DATABASE_WORKER_URL')),
    DATABASE_QUEUE_URL: onE2eDatabase(need('DATABASE_QUEUE_URL')),
    AUTH_SECRET: need('AUTH_SECRET'),
    APP_BASE_URL: baseURL,
    TEMA_DEPLOYMENT: 'test',
    TEMA_DEMO: '1',
    AUDIT_WITNESS_DIR: WITNESS_DIR,
    NEXT_TELEMETRY_DISABLED: '1',
  };
}
