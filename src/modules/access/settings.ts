// Defaults of the access module. Values marked as business choices are drafts — to be approved by
// the owner; keep the label until they are. Where the configuration module holds the same setting
// (settings.accessCodes.validForDays), the caller passes the effective value and this default is
// only the fallback.

export const ACCESS_DEFAULTS = {
  approval: 'draft — to be approved',

  // Access codes (ADR 0010, PRODUCT §9: "single-use, expire after 14 days").
  /** Days a newly issued code stays valid when the caller gives no expiry. */
  codeValidForDays: 14,
  /** Failed attempts (unknown codes with the same last characters) before a code is locked. */
  codeMaxFailedAttempts: 5,
  /** How long a locked code stays locked, in seconds. */
  codeLockSeconds: 15 * 60,
  /** Redemption attempts per client address and window (ADR 0010 §5: rate limit per IP). */
  redeemRateLimit: { windowSeconds: 10 * 60, max: 10 },

  // Accounts and sessions (ADR 0006).
  /** Shortest password a person may set. */
  passwordMinLength: 12,
  /** Longest password accepted (bounds the hashing work per request). */
  passwordMaxLength: 128,
  /** A session ends this long after its last refresh, in seconds. */
  sessionExpiresInSeconds: 7 * 24 * 60 * 60,
  /** A session is refreshed at most this often, in seconds. */
  sessionUpdateAgeSeconds: 24 * 60 * 60,
  /** Sensitive account changes need a sign-in at most this old, in seconds. */
  sessionFreshAgeSeconds: 10 * 60,

  // Consent (KZ personal-data law; wording in locales/<tag>/messages/auth.json, consent.*).
  /** Version of the consent and AI-notice wording a person accepts when joining. */
  consentTextVersion: 'draft-2026-12-12',
} as const;

/** Engineering limits, not business rules. */
export const ACCESS_LIMITS = {
  /** Longest label of an access code (the database allows 200). */
  codeLabelMaxLength: 200,
  /** Most accounts one multi-use code may create (the database allows 10 000). */
  codeMaxUses: 10_000,
  /**
   * Longest time between creating an account and redeeming the code for it. Redemption creates the
   * account and redeems in one request; this only bounds how stale a half-finished account may be.
   */
  newAccountMaxAgeSeconds: 10 * 60,
  /** Longest display name (the database allows 200). */
  displayNameMaxLength: 200,
  /** Largest page of the issued-codes list. */
  listMaxLimit: 200,
} as const;
