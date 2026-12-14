import { readFileSync } from 'node:fs';
import { STATE_FILE } from './env';

// What the preparation script (prepare.ts) hands to the specs, in the git-ignored .data/e2e/. All of
// it is fictional demo data in a throwaway database: the demo password is the published one, the
// one-time-code keys belong to fictional demo accounts.

export type AccountKey =
  | 'protocol_office'
  | 'top_executive'
  | 'auditor'
  | 'curator_a'
  | 'curator_b'
  | 'department_member'
  | 'finance_confirmer'
  | 'author'
  /** An author whose consents name the earlier wording (re-acceptance, slice 1.2). */
  | 'earlier_author'
  /** A staff member who has not turned on a second factor yet (created by prepare.ts). */
  | 'staff_without_2fa';

export interface TotpKey {
  /** The secret as the authenticator app holds it, as hex bytes. */
  keyHex: string;
  digits: number;
  /** Seconds per code. */
  period: number;
}

export interface E2eAccount {
  email: string;
  userId: string;
  /** Null when the account has no second factor. */
  totp: TotpKey | null;
}

export interface E2eState {
  preparedAt: string;
  database: string;
  /** Password of every demo account (TEMA_DEMO_PASSWORD or the published default). */
  password: string;
  /** The seed's unredeemed single-use access code (curator A, construction group). */
  openAccessCode: string;
  /** A second single-use code from curator A, for the consent v3 spec (join-by-code uses the first). */
  consentAccessCode: string;
  /** A third single-use code from curator A, for the withdrawal case of the submit-text spec. */
  withdrawalAccessCode: string;
  accounts: Record<AccountKey, E2eAccount>;
  /** Company id by company code. */
  companies: Record<string, string>;
  /** Department id by "<company code>/<department code>". */
  departments: Record<string, string>;
  /** Seeded topic ID (T-YYYY-NNNNNN) by the key of its spec in src/modules/demo/topics.ts. */
  topics: Record<string, string>;
}

let cached: E2eState | undefined;

export function readState(): E2eState {
  if (!cached) {
    try {
      cached = JSON.parse(readFileSync(STATE_FILE, 'utf8')) as E2eState;
    } catch (error) {
      throw new Error(
        `${STATE_FILE} is missing or unreadable: the e2e web server prepares it (pnpm e2e starts it; ` +
          `pnpm e2e:prepare does it alone). ${(error as Error).message}`,
      );
    }
  }
  return cached;
}

export function account(key: AccountKey): E2eAccount {
  return readState().accounts[key];
}

export function companyId(code: string): string {
  const id = readState().companies[code];
  if (!id) throw new Error(`company ${code} is not in the e2e state`);
  return id;
}

/** The public ID of a seeded topic, by the key of its spec in src/modules/demo/topics.ts. */
export function seededTopic(key: string): string {
  const id = readState().topics[key];
  if (!id) throw new Error(`seeded topic ${key} is not in the e2e state`);
  return id;
}

export function departmentId(companyCode: string, code: string): string {
  const id = readState().departments[`${companyCode}/${code}`];
  if (!id) throw new Error(`department ${companyCode}/${code} is not in the e2e state`);
  return id;
}
