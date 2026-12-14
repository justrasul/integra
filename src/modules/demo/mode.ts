import { holdsFictionalDataOnly } from '@/platform/deployment';
import { env } from '@/platform/env';

// Demo mode (TEMA_DEMO=1): a showcase installation with fictional data only. The environment check
// refuses TEMA_DEMO at start-up wherever the deployment is not development, test or demo
// (src/platform/env.ts); every demo helper checks the same allow-list again before it answers, so a
// helper can never leak a demo shortcut into staging or production.

/** A demo helper was called outside demo mode, or for an account that is not a demo account. */
export class DemoModeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DemoModeError';
  }
}

/**
 * True when demo mode is on: TEMA_DEMO=1 in a development, test or demo deployment (the allow-list of
 * src/platform/deployment.ts). Based on TEMA_DEPLOYMENT, not NODE_ENV: a demo deployment runs a
 * production build (NODE_ENV=production, TEMA_DEPLOYMENT=demo); staging and production never answer
 * true.
 */
export function isDemo(): boolean {
  const e = env();
  return e.TEMA_DEMO && holdsFictionalDataOnly(e.TEMA_DEPLOYMENT);
}

/** Throws DemoModeError unless demo mode is on. */
export function assertDemo(what: string): void {
  if (!isDemo()) {
    throw new DemoModeError(
      `${what} is available in demo mode only (TEMA_DEMO=1 in a development, test or demo deployment)`,
    );
  }
}
