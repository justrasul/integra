import { type AuthRuntime, getAuthRuntime } from '@/modules/access';
import { sql } from '@/platform/db';
import { isUuid } from '@/platform/ids';
import type { RoleCode } from '@/platform/schema';
import { DEMO_ACCOUNTS, type DemoAccountKey, isDemoStaffEmail, resolveDemoPassword } from './accounts';
import { assertDemo, DemoModeError } from './mode';
import { type DemoTotp, storedTotp, totpFromStored } from './totp';

// Public interface of the demo module: demo mode and the fictional demo accounts (ROADMAP Stage 0).
//
//   isDemo()                 demo banner, demo account list and one-time codes are shown only if true
//   demoAccounts()           the seeded demo accounts with their roles (sign-in page, demo mode only)
//   currentTotp(userId)      the one-time code of a demo staff account now (sign-in page, demo only)
//   demoPassword()           the password of the demo accounts (demo only)
//
// Every function except isDemo() throws DemoModeError outside demo mode. The seed itself
// (`pnpm db:seed`, src/cli/seed.ts) lives in ./seed and is imported from there, not from here, so
// that pages do not load it.

export {
  DEFAULT_DEMO_PASSWORD,
  DEMO_ACCESS_CODES,
  DEMO_ACCOUNTS,
  DEMO_EARLIER_CONSENT_VERSION,
  DEMO_EMAIL_DOMAIN,
  type DemoAccountKey,
  type DemoAccountSpec,
  isDemoStaffEmail,
} from './accounts';
export {
  DEMO_COMPANIES,
  DEMO_DRAFT_LABEL,
  DEMO_HOLDING_CODE,
  DEMO_REJECTION_REASONS,
  DEMO_SLAS,
  DEMO_STAGES,
  type DemoCompany,
  type DemoRejectionReason,
  type DemoSla,
  type DemoStage,
  type DemoUnit,
} from './holding';
export { DemoModeError, isDemo } from './mode';
export type { DemoTotp } from './totp';

export interface DemoAccount {
  key: DemoAccountKey;
  userId: string;
  email: string;
  displayName: string;
  /** Translate with common.roles.<role>. */
  role: RoleCode;
  companyCode: string;
  /** Staff sign in with a one-time code; currentTotp(userId) shows it in demo mode. */
  staff: boolean;
  twoFactorEnabled: boolean;
}

export interface DemoDeps {
  /** Default: the process-wide runtime (getAuthRuntime). */
  runtime?: AuthRuntime;
}

/** The seeded demo accounts, in DEMO_ACCOUNTS order; accounts missing from the database are left out. */
export async function demoAccounts(deps: DemoDeps = {}): Promise<DemoAccount[]> {
  assertDemo('demoAccounts');
  const runtime = deps.runtime ?? getAuthRuntime();
  const emails = DEMO_ACCOUNTS.map((a) => a.email);
  const r = await sql<{ id: string; email: string; two_factor_enabled: boolean }>`
    select id, email, two_factor_enabled from tema.users
     where email = any(${emails}::text[]) and status = 'active'`.execute(runtime.authDb);
  const byEmail = new Map(r.rows.map((row) => [row.email, row]));
  return DEMO_ACCOUNTS.flatMap((spec) => {
    const row = byEmail.get(spec.email);
    if (!row) return [];
    return [
      {
        key: spec.key,
        userId: row.id,
        email: spec.email,
        displayName: spec.displayName,
        role: spec.role,
        companyCode: spec.companyCode,
        staff: spec.staff,
        twoFactorEnabled: row.two_factor_enabled,
      },
    ];
  });
}

/**
 * The one-time code a demo staff account's authenticator app would show now, computed from the secret
 * the authentication library stored. Refused outside demo mode, and for any account that is not a
 * seeded demo staff account with a confirmed second factor.
 */
export async function currentTotp(userId: string, deps: DemoDeps & { now?: number } = {}): Promise<DemoTotp> {
  assertDemo('currentTotp');
  const refused = new DemoModeError('one-time codes are shown only for demo staff accounts');
  if (!isUuid(userId)) throw refused;
  const runtime = deps.runtime ?? getAuthRuntime();
  const stored = await storedTotp(runtime.authDb, userId);
  if (!stored || !isDemoStaffEmail(stored.email) || !stored.twoFactorEnabled || stored.verified === false) {
    throw refused;
  }
  return totpFromStored(runtime, stored.encryptedSecret, deps.now ?? Date.now());
}

/** The password of the demo accounts (TEMA_DEMO_PASSWORD or the documented default). Demo mode only. */
export function demoPassword(): string {
  assertDemo('demoPassword');
  return resolveDemoPassword();
}
