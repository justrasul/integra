import { env } from '@/platform/env';

// Demo mode (TEMA_DEMO=1): a showcase installation with fictional data only. The environment check
// refuses TEMA_DEMO in a production deployment at start-up (src/platform/env.ts); every demo helper
// checks again before it answers, so a helper can never leak a demo shortcut into production.

/** A demo helper was called outside demo mode, or for an account that is not a demo account. */
export class DemoModeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DemoModeError';
  }
}

/**
 * True when demo mode is on: TEMA_DEMO=1 in a deployment other than production. Based on
 * TEMA_DEPLOYMENT, not NODE_ENV: a demo deployment runs a production build (NODE_ENV=production,
 * TEMA_DEPLOYMENT=demo), and a production deployment never answers true.
 */
export function isDemo(): boolean {
  const e = env();
  return e.TEMA_DEMO && e.TEMA_DEPLOYMENT !== 'production';
}

/** Throws DemoModeError unless demo mode is on. */
export function assertDemo(what: string): void {
  if (!isDemo()) {
    throw new DemoModeError(
      `${what} is available in demo mode only (TEMA_DEMO=1, not a production deployment)`,
    );
  }
}
