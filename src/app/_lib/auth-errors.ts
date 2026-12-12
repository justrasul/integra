// Turns an answer of the authentication endpoints (/api/auth/...) into a message key of the `auth`
// namespace. Messages never say whether an e-mail exists: a wrong e-mail and a wrong password read
// the same.

export type AuthErrorKey =
  | 'errors.invalidCredentials'
  | 'errors.invalidCode'
  | 'errors.invalidPassword'
  | 'errors.accountBlocked'
  | 'errors.tooManyAttempts'
  | 'errors.secondFactorRequired'
  | 'errors.signInNotRecorded'
  | 'errors.passkeyFailed'
  | 'errors.sessionNotFresh'
  | 'errors.codeExpired';

const BY_CODE: Record<string, AuthErrorKey> = {
  INVALID_EMAIL_OR_PASSWORD: 'errors.invalidCredentials',
  INVALID_EMAIL: 'errors.invalidCredentials',
  INVALID_PASSWORD: 'errors.invalidCredentials',
  CREDENTIAL_ACCOUNT_NOT_FOUND: 'errors.invalidCredentials',
  USER_NOT_FOUND: 'errors.invalidCredentials',
  INVALID_CODE: 'errors.invalidCode',
  INVALID_BACKUP_CODE: 'errors.invalidCode',
  OTP_HAS_EXPIRED: 'errors.invalidCode',
  INVALID_TWO_FACTOR_COOKIE: 'errors.codeExpired',
  TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE: 'errors.tooManyAttempts',
  ACCOUNT_TEMPORARILY_LOCKED: 'errors.tooManyAttempts',
  SECOND_FACTOR_REQUIRED: 'errors.secondFactorRequired',
  FAILED_TO_CREATE_SESSION: 'errors.accountBlocked',
  AUDIT_UNAVAILABLE: 'errors.signInNotRecorded',
  SESSION_NOT_FRESH: 'errors.sessionNotFresh',
  SESSION_EXPIRED: 'errors.sessionNotFresh',
};

/** The message for a failed call; `fallback` when the answer says nothing more specific. */
export function authErrorKey(
  status: number,
  code: string | null | undefined,
  fallback: AuthErrorKey = 'errors.signInNotRecorded',
): AuthErrorKey {
  if (status === 429) return 'errors.tooManyAttempts';
  if (code && BY_CODE[code]) return BY_CODE[code];
  if (status === 401) return fallback === 'errors.signInNotRecorded' ? 'errors.invalidCredentials' : fallback;
  return fallback;
}
