import { isDomainError } from '@/platform/errors';

// Maps a failure of a module service to message keys for a form: one message for the whole form and,
// where the service names a field, one per field. Pure: the caller translates the keys. Unexpected
// failures (anything that is not a DomainError) return null, so the caller logs them and shows the
// generic message, never the exception text.

export type MessageValues = Record<string, string | number>;

export interface KeyedMessage {
  key: string;
  values: MessageValues;
}

export interface ErrorDescription extends KeyedMessage {
  /** Field name (form control name) to its message. */
  fields: Record<string, KeyedMessage>;
}

interface DomainErrorLike {
  code: string;
  values?: Record<string, unknown>;
  issues?: unknown;
}

/** Codes that belong to one form field although the service does not say so in `values.field`. */
const FIELD_OF_CODE: Record<string, string> = {
  'errors.dictionary.code_taken': 'code',
  'errors.dictionary.sla_exists': 'stageId',
  'errors.access.level_too_high': 'maxConfidentiality',
};

export const GENERIC_ERROR_KEY = 'errors.generic';

function isDomainErrorLike(err: unknown): err is DomainErrorLike {
  return isDomainError(err);
}

function cleanValues(values: Record<string, unknown> | undefined): MessageValues {
  const out: MessageValues = {};
  for (const [name, value] of Object.entries(values ?? {})) {
    if (name === 'field') continue;
    if (typeof value === 'string' || typeof value === 'number') out[name] = value;
  }
  return out;
}

function issuesOf(err: DomainErrorLike): { path: string; code: string; values: MessageValues }[] {
  if (!Array.isArray(err.issues)) return [];
  return err.issues.flatMap((issue: unknown) => {
    if (typeof issue !== 'object' || issue === null) return [];
    const { path, code, values } = issue as { path?: unknown; code?: unknown; values?: unknown };
    if (typeof path !== 'string' || typeof code !== 'string') return [];
    return [{ path, code, values: cleanValues(values as Record<string, unknown> | undefined) }];
  });
}

/**
 * The keys to show for a failed action. `isKnownKey` says whether a key exists in the message
 * catalog; unknown keys fall back to the generic message.
 */
export function describeError(err: unknown, isKnownKey: (key: string) => boolean): ErrorDescription | null {
  if (!isDomainErrorLike(err)) return null;
  const known = (key: string) => (isKnownKey(key) ? key : GENERIC_ERROR_KEY);
  const key = known(err.code);
  const values = key === err.code ? cleanValues(err.values) : {};
  const fields: Record<string, KeyedMessage> = {};

  for (const issue of issuesOf(err)) {
    const name = issue.path === '' ? '_form' : issue.path;
    if (fields[name]) continue;
    const issueKey = known(issue.code);
    fields[name] = { key: issueKey, values: issueKey === issue.code ? issue.values : {} };
  }

  const named = err.values?.field;
  const field = typeof named === 'string' && named.length > 0 ? named : FIELD_OF_CODE[err.code];
  if (field && !fields[field]) fields[field] = { key, values };

  return { key, values, fields };
}

/** Join form steps: checking the code, then creating the account. */
export type JoinStep = 'code' | 'account';

const CODE_STATUS_KEYS = new Set([
  'errors.access.code_invalid',
  'errors.access.code_expired',
  'errors.access.code_revoked',
  'errors.access.code_used',
  'errors.access.code_locked',
]);

export const JOIN_CANNOT_CREATE_KEY = 'auth.join.cannotCreate';

/**
 * The join form must not tell a stranger whether a code or an e-mail exists (ADR 0010): every code
 * status reads as "this code does not work", and at the account step a code problem or a taken
 * e-mail reads as one neutral message. Field-level problems the person can fix (password length,
 * consent, format) stay as they are.
 */
export function anonymiseJoinError(description: ErrorDescription, step: JoinStep): ErrorDescription {
  const hidden =
    CODE_STATUS_KEYS.has(description.key) || description.key === 'errors.access.email_unavailable';
  if (!hidden) return description;
  if (step === 'code') {
    const message = { key: 'errors.access.code_invalid', values: {} };
    return { ...message, fields: { code: message } };
  }
  return { key: JOIN_CANNOT_CREATE_KEY, values: {}, fields: {} };
}
