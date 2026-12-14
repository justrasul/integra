import { ACCESS_DEFAULTS } from '@/modules/access';
import type { RoleCode } from '@/platform/schema';
import { DEMO_HOLDING_CODE } from './holding';

// The fictional people of the demo holding. Every name is a role label and every address is on the
// reserved example.com domain (RFC 2606): no real person appears here (CLAUDE.md rule 6). The list is
// documented for the owner, in Russian, in docs/ru/demo/accounts.md; keep both in step.

/** Reserved for documentation (RFC 2606); mail sent to it goes nowhere. */
export const DEMO_EMAIL_DOMAIN = 'example.com';

/**
 * Development-only password of every demo account, used when TEMA_DEMO_PASSWORD is unset or empty.
 * It is published in docs/ru/demo/accounts.md: never use it outside a demo or development database.
 */
export const DEFAULT_DEMO_PASSWORD = 'tema-demo-password';

export type DemoAccountKey =
  | 'protocol_office'
  | 'top_executive'
  | 'auditor'
  | 'curator_a'
  | 'curator_b'
  | 'department_member'
  | 'finance_confirmer'
  | 'author'
  | 'earlier_author';

export interface DemoAccountSpec {
  key: DemoAccountKey;
  email: string;
  /** Fictional display name: a role label, never a person's name. */
  displayName: string;
  role: RoleCode;
  /** Company of the membership (DEMO_COMPANIES code). */
  companyCode: string;
  businessLineCode: string | null;
  departmentCode: string | null;
  /** Confidentiality ceiling of the membership, 1–3. */
  level: 1 | 2 | 3;
  /** Staff sign in with a password and a one-time code (TOTP); the author with a password only. */
  staff: boolean;
}

const account = (
  key: DemoAccountKey,
  local: string,
  displayName: string,
  role: RoleCode,
  companyCode: string,
  level: 1 | 2 | 3,
  scope: { businessLineCode?: string; departmentCode?: string } = {},
): DemoAccountSpec => ({
  key,
  email: `${local}@${DEMO_EMAIL_DOMAIN}`,
  displayName,
  role,
  companyCode,
  businessLineCode: scope.businessLineCode ?? null,
  departmentCode: scope.departmentCode ?? null,
  level,
  staff: role !== 'author',
});

/**
 * Seeded in this order. The protocol office comes first: it is bootstrapped by the system and then
 * grants every other membership. The authors join last, by redeeming access codes from curator A; the
 * earlier author's consents name the earlier wording (DEMO_EARLIER_CONSENT_VERSION), so the
 * re-acceptance screen of slice 1.2 can be shown.
 */
export const DEMO_ACCOUNTS: readonly DemoAccountSpec[] = [
  account(
    'protocol_office',
    'protocol.office',
    'Demo Protocol Office',
    'protocol_office',
    DEMO_HOLDING_CODE,
    3,
  ),
  account('top_executive', 'top.executive', 'Demo Top Executive', 'top_executive', DEMO_HOLDING_CODE, 3),
  account('auditor', 'auditor', 'Demo Auditor', 'auditor', DEMO_HOLDING_CODE, 3),
  account('curator_a', 'curator.a', 'Demo Curator A', 'curator', 'demo-construction', 2, {
    businessLineCode: 'residential',
  }),
  account('curator_b', 'curator.b', 'Demo Curator B', 'curator', 'demo-mining-metals', 2, {
    businessLineCode: 'copper',
  }),
  account(
    'department_member',
    'department.member',
    'Demo Department Member',
    'department_member',
    'demo-construction',
    1,
    {
      departmentCode: 'investment',
    },
  ),
  account(
    'finance_confirmer',
    'finance.confirmer',
    'Demo Finance Confirmer',
    'finance_confirmer',
    DEMO_HOLDING_CODE,
    2,
  ),
  account('author', 'author', 'Demo Author', 'author', 'demo-construction', 1),
  account(
    'earlier_author',
    'earlier.author',
    'Demo Author (earlier consent wording)',
    'author',
    'demo-construction',
    1,
  ),
];

/**
 * The consent wording in force before v3 (src/modules/access/consent-versions/). The earlier author
 * accepted it; tema.live_consents does not count it, so they re-accept before the submission form.
 */
export const DEMO_EARLIER_CONSENT_VERSION = 'draft-2026-12-12.2';

/** Access codes curator A issues for the construction group. Labels name a role, never a person. */
export const DEMO_ACCESS_CODES = {
  /** Redeemed by the demo author during the seed. */
  redeemed: {
    companyCode: 'demo-construction',
    label: 'Demo partner: building materials supplier',
    locale: 'ru',
  },
  /** Left open; the seed prints it once so that the join flow can be shown. */
  open: { companyCode: 'demo-construction', label: 'Demo partner: logistics contractor', locale: null },
  /** Redeemed by the earlier author, at the earlier consent wording. */
  earlier: {
    companyCode: 'demo-construction',
    label: 'Demo partner: equipment lessor',
    locale: 'ru',
  },
} as const;

export function demoAccount(key: DemoAccountKey): DemoAccountSpec {
  const found = DEMO_ACCOUNTS.find((a) => a.key === key);
  if (!found) throw new Error(`unknown demo account ${key}`);
  return found;
}

/** True for the e-mail of a seeded staff account (the only accounts whose one-time code demo mode shows). */
export function isDemoStaffEmail(email: string): boolean {
  const normalised = email.trim().toLowerCase();
  return DEMO_ACCOUNTS.some((a) => a.staff && a.email === normalised);
}

/**
 * The password of the demo accounts: TEMA_DEMO_PASSWORD if set and not empty (compose passes an empty
 * value when unset), else DEFAULT_DEMO_PASSWORD. Throws if a set value breaks the access module's
 * password length limits, so that the seed fails before it creates anything.
 */
export function resolveDemoPassword(source: Record<string, string | undefined> = process.env): string {
  const configured = source.TEMA_DEMO_PASSWORD;
  if (configured === undefined || configured === '') return DEFAULT_DEMO_PASSWORD;
  const { passwordMinLength: min, passwordMaxLength: max } = ACCESS_DEFAULTS;
  if (configured.length < min || configured.length > max) {
    throw new Error(`TEMA_DEMO_PASSWORD must be ${min} to ${max} characters long`);
  }
  return configured;
}
