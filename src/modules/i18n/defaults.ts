// Defaults that are business choices, not facts. Draft — to be approved by the owner.
// Changing one is a configuration decision; keep the label until it has been approved.

export const I18N_DEFAULTS = {
  approval: 'draft — to be approved',
  /**
   * Time zone for people without their own setting and for system texts. The database column
   * users.time_zone defaults to the same value (db/migrations/20261212100000_foundation.sql).
   */
  timeZone: 'Asia/Almaty',
  /** Whether money shows tiyn by default: 'always' keeps every amount exact (research §3, open). */
  moneyMinorUnits: 'always',
  /** How long the pre-sign-in language choice (tema_locale cookie) is remembered, in seconds. */
  localeCookieMaxAgeSeconds: 365 * 24 * 60 * 60,
} as const;

export const DEFAULT_TIME_ZONE: string = I18N_DEFAULTS.timeZone;
