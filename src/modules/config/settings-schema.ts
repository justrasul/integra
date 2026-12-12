import { z } from 'zod';
import { getLocaleInfo, isSupportedLocale } from '@/modules/i18n';
import { durationUnit, positiveInt } from './fields';

/** A locale people can be given: in the registry and not a layout-testing pseudo-locale. */
function isOfferableLocale(tag: string): boolean {
  return isSupportedLocale(tag) && getLocaleInfo(tag).status !== 'pseudo';
}

// The settings document: one JSON object per config_versions row (kind 'settings'). Every value that
// docs/PRODUCT.md §9 lists and that has no dictionary of its own lives here. Stage deadlines are rows
// of the `sla` dictionary; the clocks below are the ones that run outside a stage (overlays).
// Ranges here only reject nonsense (a band above 100, an hour 25:00); they are not business limits.

const percent = z.int().min(1).max(100);
const clockTime = z.string().regex(/^([01][0-9]|2[0-3]):[0-5][0-9]$/);
const criterionCode = z.string().regex(/^[a-z][a-z0-9_]{1,40}$/);

function isTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

const duration = z.strictObject({ value: positiveInt, unit: durationUnit });

export const settingsSchema = z.strictObject({
  /** Shape of this document; a new shape is a new number and a migration of the stored versions. */
  schemaVersion: z.literal(1),
  /** Time zone of the working calendar (SLA arithmetic) and of quiet hours. */
  timeZone: z.string().refine(isTimeZone),
  /**
   * Locale of people who have not chosen one and whose browser asks for none we have: the last
   * fallback of the request locale (src/modules/i18n/request.ts, registered at start-up).
   */
  defaultLocale: z
    .string()
    .regex(/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/)
    .refine(isOfferableLocale),
  /** Decisions that need a second approver (PL-6). */
  twoKeyRule: z.strictObject({
    /** Expected amount at or above which two keys are needed, in minor units of `currency`. */
    thresholdMinor: z.string().regex(/^[1-9][0-9]{0,18}$/),
    /** ISO 4217 code; other currencies are compared at the stored rate. */
    currency: z.string().regex(/^[A-Z]{3}$/),
    /** Any request for an exploration budget needs two keys, whatever the amount. */
    explorationBudget: z.boolean(),
  }),
  /** Tema-meter arithmetic (TM-1, TM-2, TM-7). The model never sees these numbers. */
  temaMeter: z.strictObject({
    /** Relative weight per criterion code; the total is the weighted mean of criterion scores. */
    weights: z.record(criterionCode, positiveInt).refine((w) => Object.keys(w).length > 0),
    /** Lowest total of each band; below `raw` is "not ours". */
    bands: z
      .strictObject({ flying: percent, workable: percent, raw: percent })
      .refine((b) => b.flying > b.workable && b.workable > b.raw),
    /** Below this confidence a topic is marked "needs manual review". */
    lowConfidenceThreshold: z.number().gt(0).max(1),
  }),
  intake: z.strictObject({
    /** Most clarifying questions per submission (IN-8). */
    maxClarifyingQuestions: z.int().min(0),
  }),
  /** No messages from the agent in this window (local time); `from` after `to` spans midnight. */
  quietHours: z.strictObject({ from: clockTime, to: clockTime, weekendDigests: z.boolean() }),
  accessCodes: z.strictObject({
    singleUse: z.boolean(),
    /** Days a newly issued code stays valid. */
    validForDays: positiveInt,
  }),
  /** Clocks that are not tied to one stage. */
  deadlines: z.strictObject({
    /** Returned to the author for rework. */
    authorRework: duration,
    /** Escalated: the top executive's response. */
    escalationResponse: duration,
    /** In progress with no update for this long counts as stuck. */
    stuckWithoutUpdate: duration,
  }),
  retention: z.strictObject({
    /** Days raw audio is kept; null until the lawyers set it. */
    audioDays: positiveInt.nullable(),
  }),
});

export type Settings = z.infer<typeof settingsSchema>;

/**
 * draft — to be approved.
 *
 * Source: docs/PRODUCT.md §9 "Draft configuration" (owner decision 11 of 2026-12-12 delegated SLAs and
 * the two-key threshold to the team; docs/OWNER_DECISIONS.md). Every value is a proposal until the role
 * named in §9 approves a settings version. The seed stores this as holding-wide version 1, unapproved.
 *
 * - twoKeyRule: "expected amount at or above the equivalent of USD 1 million, or any exploration
 *   budget request" -> 100 000 000 cents (USD has two minor digits).
 * - temaMeter.weights: "equal weights across the 7 criteria"; criterion codes name the criteria of
 *   docs/BRIEF.md (strategic fit; economics; resources required; maturity of preparation; risk;
 *   speed to first money; track record), draft codes until the Tema-meter is built in Stage 1.
 *   Conflict, open for the owner: PRODUCT.md §8 item 4 wants the track-record weight "small and
 *   visible", which equal weights do not give. The value stays as §9 says until the owner answers
 *   (docs/OWNER_DECISIONS.md, open questions of 2026-12-12); the settings screen marks it pending.
 * - temaMeter.bands: "flying >= 75, workable 50-74, raw 25-49, not ours < 25".
 * - temaMeter.lowConfidenceThreshold: "below 0.6 -> needs manual review".
 * - intake.maxClarifyingQuestions: "max 3", fixed by the brief.
 * - quietHours: "21:00-08:00 Asia/Almaty, no weekend digests".
 * - defaultLocale: "English (owner decision)".
 * - accessCodes: "single-use, expire after 14 days".
 * - deadlines: §9 stage table rows that are not stages: "Returned to author - rework: 10 days",
 *   "Escalated - top executive response: 2 days" (working days, per the table heading), and "no update
 *   for 30 calendar days = stuck".
 * - retention.audioDays: "not set - requires legal input".
 */
export const DRAFT_SETTINGS_V1: Settings = {
  schemaVersion: 1,
  timeZone: 'Asia/Almaty',
  defaultLocale: 'en',
  twoKeyRule: { thresholdMinor: '100000000', currency: 'USD', explorationBudget: true },
  temaMeter: {
    weights: {
      strategic_fit: 1,
      economics: 1,
      resources_required: 1,
      preparation_maturity: 1,
      risk: 1,
      speed_to_money: 1,
      track_record: 1,
    },
    bands: { flying: 75, workable: 50, raw: 25 },
    lowConfidenceThreshold: 0.6,
  },
  intake: { maxClarifyingQuestions: 3 },
  quietHours: { from: '21:00', to: '08:00', weekendDigests: false },
  accessCodes: { singleUse: true, validForDays: 14 },
  deadlines: {
    authorRework: { value: 10, unit: 'working_days' },
    escalationResponse: { value: 2, unit: 'working_days' },
    stuckWithoutUpdate: { value: 30, unit: 'calendar_days' },
  },
  retention: { audioDays: null },
};
