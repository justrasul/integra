import type { JsonValue } from './canonical';

// Input checks for audit entries. Entries carry IDs, codes and amounts, never personal data or free
// text (ADR 0007 §6, skill `audit-log`): a person can then be anonymised without breaking a chain.
// These are programming errors, not user errors, so they throw AuditInputError, not DomainError.

export class AuditInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AuditInputError';
  }
}

/** Key segments that name personal data or secrets. Matched per snake_case/camelCase segment. */
const BLOCKED_KEY_SEGMENTS = new Set([
  'email',
  'emails',
  'mail',
  'phone',
  'phones',
  'msisdn',
  'name',
  'names',
  'fullname',
  'firstname',
  'lastname',
  'middlename',
  'surname',
  'patronymic',
  'fio',
  'username',
  'telephone',
  'mobile',
  'iin',
  'bin',
  'inn',
  'passport',
  'address',
  'password',
  'passwords',
  'secret',
  'secrets',
  'token',
  'tokens',
  'code',
  'codes',
  'otp',
]);

const EMAIL_LIKE = /[^\s@]+@[^\s@]+\.[^\s@]+/;

// Whole values shaped like a Kazakhstan personal or business identification number (IIN/BIN: 12
// digits) or a phone number (+7/8 and ten digits, or any number written with a leading +). Matched
// against the whole value, so hashes and public IDs that merely contain digits pass. Amounts are
// minor-unit strings under keys ending in `_minor` and are exempt: a 12-digit amount is a real sum.
const IDENTITY_NUMBER_LIKE = [
  /^\d{12}$/,
  /^\+?[78][\s-]?\(?\d{3}\)?(?:[\s-]?\d){7}$/,
  /^\+\d[\d\s().-]{6,}\d$/,
];

function looksLikeIdentityNumber(value: string): boolean {
  const v = value.trim();
  return IDENTITY_NUMBER_LIKE.some((re) => re.test(v));
}

function keySegments(key: string): string[] {
  return key
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((s) => s.length > 0);
}

/**
 * Throws if `value` has a key that names personal data or a secret (for example `email`,
 * `display_name`, `phoneNumber`, `fio`, `access_token`, `code`), or a value that looks like an
 * e-mail address, a phone number or an IIN/BIN. Record the ID of the person or record instead.
 */
export function assertNoPersonalData(value: JsonValue | undefined, path: string): void {
  check(value, path, false);
}

function check(value: JsonValue | undefined, path: string, amount: boolean): void {
  if (value === null || value === undefined) return;
  if (typeof value === 'string') {
    if (EMAIL_LIKE.test(value)) {
      throw new AuditInputError(`audit ${path} looks like an e-mail address; record an ID instead`);
    }
    if (!amount && looksLikeIdentityNumber(value)) {
      throw new AuditInputError(
        `audit ${path} looks like a phone number or an IIN/BIN; record an ID instead`,
      );
    }
    if (value.includes('\u0000')) throw new AuditInputError(`audit ${path} contains a NUL character`);
    return;
  }
  if (typeof value === 'number') {
    if (!amount && Number.isSafeInteger(value) && looksLikeIdentityNumber(String(value))) {
      throw new AuditInputError(
        `audit ${path} looks like a phone number or an IIN/BIN; record an ID instead`,
      );
    }
    return;
  }
  if (typeof value !== 'object') return;
  if (Array.isArray(value)) {
    value.forEach((item, i) => {
      check(item, `${path}[${i}]`, amount);
    });
    return;
  }
  for (const [key, item] of Object.entries(value)) {
    const segments = keySegments(key);
    if (segments.some((s) => BLOCKED_KEY_SEGMENTS.has(s))) {
      throw new AuditInputError(
        `audit ${path}.${key} names personal data or a secret; audit entries carry IDs only`,
      );
    }
    check(item, `${path}.${key}`, segments.at(-1) === 'minor');
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const CODE = /^[a-z][a-z0-9_]{0,62}$/;
const SCOPE = /^[a-z][a-z0-9_.:-]{0,62}$/;
const REF = /^[A-Za-z0-9._:-]{1,128}$/;

export function assertUuid(value: unknown, what: string): asserts value is string {
  if (typeof value !== 'string' || !UUID.test(value)) {
    throw new AuditInputError(`audit ${what} must be a lower-case UUID`);
  }
}

/** Lower-case code such as a subject type or role: `topic`, `access_code`, `protocol_office`. */
export function assertCode(value: unknown, what: string): asserts value is string {
  if (typeof value !== 'string' || !CODE.test(value)) {
    throw new AuditInputError(`audit ${what} must be a lower-case code`);
  }
}

export function assertScope(value: unknown, what: string): asserts value is string {
  if (typeof value !== 'string' || !SCOPE.test(value)) {
    throw new AuditInputError(`audit ${what} must be a lower-case scope code`);
  }
}

/**
 * Identifier of a record or request: a UUID, a public ID such as T-2026-000123, a number. Never a
 * phone number or an IIN/BIN, which identify a person rather than a record.
 */
export function assertRef(value: unknown, what: string): asserts value is string {
  if (typeof value !== 'string' || !REF.test(value)) {
    throw new AuditInputError(`audit ${what} must be an identifier (letters, digits, . _ : -)`);
  }
  if (looksLikeIdentityNumber(value)) {
    throw new AuditInputError(`audit ${what} looks like a phone number or an IIN/BIN; record an ID instead`);
  }
}
