// Defaults of the access module. Values marked as business choices are drafts — to be approved by
// the owner; keep the label until they are. Code validity is not here: it is the configuration
// setting accessCodes.validForDays (src/modules/config, draft 14 days), read when a code is issued.
// The values below have no setting yet; move them to the settings schema when the owner approves.

export const ACCESS_DEFAULTS = {
  approval: 'draft — to be approved',

  // Access codes (ADR 0010 §5: lock-out after failed attempts, rate limit per IP).
  /** Failed attempts (unknown codes with the same last characters) before a code is locked. */
  codeMaxFailedAttempts: 5,
  /** How long a locked code stays locked, in seconds. */
  codeLockSeconds: 15 * 60,
  /** Redemption attempts per client address and window (ADR 0010 §5: rate limit per IP). */
  redeemRateLimit: { windowSeconds: 10 * 60, max: 10 },
  /**
   * Password sign-in attempts per account and window over HTTP, whatever the client address, so
   * that rotating addresses gives no unlimited guessing (review finding security-04).
   */
  signInAccountRateLimit: { windowSeconds: 15 * 60, max: 10 },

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

  // Consent (KZ personal-data law; wording in locales/<tag>/messages/auth.json, consent.v3.* and ai.*).
  /**
   * Version of the consent and AI-notice wording a person accepts when joining or re-accepting. A new
   * wording needs a new version, `pnpm consent:archive` (src/modules/access/consent-text.ts) and a
   * migration that registers it in tema.consent_text_versions: the database refuses a consent row
   * naming any other version. Version draft-2026-12-12 had an opt-out box for AI; .2 asks for an
   * explicit choice (review finding invariants-2); .3 adds voice, retention, withdrawal and the
   * cross-border purpose (ADR 0010, amendment of slice 1.2), and a person on an older version re-accepts;
   * .4 (review of slice 1.2) adds the operator's BIN, financial details and related persons, the
   * third-party processors, no publication, the validity term, the AI tasks by name and the effect of a
   * withdrawal, and corrects the voice and cross-border promises. Placeholders remain for the lawyers.
   */
  consentTextVersion: 'draft-2026-12-14.4',
} as const;

/** Engineering limits, not business rules. */
export const ACCESS_LIMITS = {
  /** Longest label of an access code (the database allows 200). */
  codeLabelMaxLength: 200,
  /** Most accounts one multi-use code may create (the database allows 10 000). */
  codeMaxUses: 10_000,
  /** Longest validity an issuer may ask for, in days (bounds typing mistakes). */
  codeMaxValidForDays: 366,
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
