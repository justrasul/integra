import { z } from 'zod';
import { getLocaleInfo, isSupportedLocale } from '@/modules/i18n';
import { durationUnit, positiveInt } from './fields';
import { AI_TASK_CODES, type AiTaskCode } from './settings-keys';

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

/** A count or size limit: 0 is its lowest value and means "none allowed". */
const limit = z.int32().min(0);
/** A period in days or hours; null means "not set": keep and warn (docs/plans/stage-1.md §B). */
const period = positiveInt.nullable();
const switchOf = z.strictObject({ enabled: z.boolean() });
const languageList = z
  .array(z.string().refine(isOfferableLocale))
  .min(1)
  .refine((tags) => new Set(tags).size === tags.length);

// Keys of schema version 1 (Stage 0). Version 2 keeps every one of them with the same meaning.
const v1Fields = {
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
};

/** Tema-meter arithmetic (TM-1, TM-2, TM-7). The model never sees these numbers. */
const temaMeterV1 = {
  /** Relative weight per criterion code; the total is the weighted mean of criterion scores. */
  weights: z.record(criterionCode, positiveInt).refine((w) => Object.keys(w).length > 0),
  /** Lowest total of each band; below `raw` is "not ours". */
  bands: z
    .strictObject({ flying: percent, workable: percent, raw: percent })
    .refine((b) => b.flying > b.workable && b.workable > b.raw),
  /** Below this confidence a topic is marked "needs manual review". */
  lowConfidenceThreshold: z.number().gt(0).max(1),
};

export const settingsV1Schema = z.strictObject({
  /** Shape of this document. Stored documents are never rewritten; a new shape is a new number. */
  schemaVersion: z.literal(1),
  ...v1Fields,
  temaMeter: z.strictObject(temaMeterV1),
  intake: z.strictObject({
    /** Most clarifying questions per submission (IN-8). */
    maxClarifyingQuestions: z.int().min(0),
  }),
  retention: z.strictObject({
    /** Days raw audio is kept; null until the lawyers set it. */
    audioDays: positiveInt.nullable(),
  }),
});

/**
 * Schema version 2 (docs/plans/stage-1.md slice 1.1, "Settings v2 keys"). Keys a later slice sets
 * ("set in 1.x": upload sizes and counts, upload token lifetime, per-author limits, confidence and
 * duplicate weights) are not in this shape yet: that slice adds them, optional, with their source and
 * their checks, so a version 2 document stored before it stays valid. Until then a proposal that
 * carries one is refused, and readers get the key's safe default (settings-keys.ts).
 */
export const settingsV2Schema = z.strictObject({
  schemaVersion: z.literal(2),
  ...v1Fields,
  temaMeter: z
    .strictObject({
      ...temaMeterV1,
      /** Scoring runs per assessment (ADR 0011 D4). */
      runs: positiveInt,
      /** Valid runs a score needs; 1 ≤ minValidRuns ≤ runs. */
      minValidRuns: positiveInt,
      /** Rubric in force; slice 1.7 checks it against tema.rubric_versions. */
      rubricVersion: z.string().regex(/^v[1-9][0-9]{0,3}$/),
      /** Track-record level used while there is no history (ADR 0011 D6); the rubric holds the scale. */
      trackRecordNeutralLevel: z.int32().min(0),
    })
    .superRefine((t, ctx) => {
      if (t.minValidRuns > t.runs) {
        ctx.addIssue({
          code: 'too_big',
          origin: 'number',
          maximum: t.runs,
          inclusive: true,
          input: t.minValidRuns,
          path: ['minValidRuns'],
        });
      }
    }),
  intake: z.strictObject({
    maxClarifyingQuestions: z.int().min(0),
    /** Accept confidentiality levels above C1, for manual review only: no model task runs on them. */
    acceptHigherLevelsManualOnly: z.boolean(),
    /** Longest voice note, in seconds (PRODUCT IN-3). */
    maxAudioSeconds: limit,
  }),
  retention: z.strictObject({
    audioDays: period,
    transcriptDays: period,
    derivedTextDays: period,
    abandonedSubmissionDays: period,
  }),
  /** Holding-only switches (ai.enabled, the foreign path, live evals) count only from an approved holding-wide version. */
  ai: z.strictObject({
    enabled: z.boolean(),
    foreignPath: switchOf,
    evals: z.strictObject({ liveEnabled: z.boolean() }),
    tasks: z.strictObject(
      Object.fromEntries(AI_TASK_CODES.map((code) => [code, switchOf])) as Record<
        AiTaskCode,
        typeof switchOf
      >,
    ),
  }),
  storage: z.strictObject({
    /** Hours before an upload that was never attached is deleted; null: the sweep deletes nothing and warns. */
    orphanGraceHours: period,
  }),
  attachments: z.strictObject({
    /** Re-scan clean files uploaded within this many days on a signature update; null: every clean file. */
    rescanWindowDays: period,
  }),
  documents: z.strictObject({
    /** A PDF page with fewer characters is rasterised and recognised. */
    ocrMinCharsPerPage: positiveInt,
  }),
  languages: z.strictObject({
    /** Languages a proposal may be written in. */
    contentLocales: languageList,
    machineTranslation: switchOf,
    /** Staff read the English title and summary only when a person wrote them. */
    requireHumanCanonicalSummary: z.boolean(),
  }),
  dataSubjectRequests: z.strictObject({
    /** Days to answer a data-subject request; null until the lawyers set it. */
    responseDays: period,
  }),
});

/** Every stored shape. A stored document is never rewritten: both shapes exist for good (§B.5). */
export const settingsSchema = z.discriminatedUnion('schemaVersion', [settingsV1Schema, settingsV2Schema]);

export type SettingsV1 = z.infer<typeof settingsV1Schema>;
export type SettingsV2 = z.infer<typeof settingsV2Schema>;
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
export const DRAFT_SETTINGS_V1: SettingsV1 = {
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

/**
 * draft — to be approved.
 *
 * Settings schema version 2 (docs/plans/stage-1.md slice 1.1, "Settings v2 keys"): every key of
 * DRAFT_SETTINGS_V1 with its value unchanged, plus the keys below. Keys a later slice sets are absent
 * (see settingsV2Schema). Sources:
 * - ai.*: every holding-only switch off. The task switches are on, but count only while ai.enabled is
 *   on, and only from an approved holding-wide version (tema.ai_switches()).
 * - intake.acceptHigherLevelsManualOnly: off (ADR 0004 amendment in the plan's header table).
 * - intake.maxAudioSeconds: 180, from PRODUCT IN-3 "voice note (target ≤ 3 min)".
 * - temaMeter.runs: 3, ADR 0011 decision 4 "median of several runs per criterion (draft: 3)";
 *   minValidRuns: 3, equal to runs, the strictest reading: a score needs every run.
 * - temaMeter.rubricVersion: "v1", the first rubric (slice 1.7 registers it).
 * - temaMeter.trackRecordNeutralLevel: 2, the midpoint of the draft 0–4 scale of ADR 0011 decision 1
 *   ("new authors get a neutral value", decision 6).
 * - storage.orphanGraceHours, attachments.rescanWindowDays: null (the sweep deletes nothing and warns;
 *   every clean file is re-scanned). Slices 1.8 and 1.10 propose values.
 * - documents.ocrMinCharsPerPage: 1, only pages with no text at all are recognised.
 * - languages.contentLocales: Kazakh, Russian, English. Machine translation off. A person writes the
 *   English title and summary.
 * - retention.* and dataSubjectRequests.responseDays: null until the lawyers set them.
 */
export const DRAFT_SETTINGS_V2: SettingsV2 = {
  ...structuredClone(DRAFT_SETTINGS_V1),
  schemaVersion: 2,
  temaMeter: {
    ...structuredClone(DRAFT_SETTINGS_V1.temaMeter),
    runs: 3,
    minValidRuns: 3,
    rubricVersion: 'v1',
    trackRecordNeutralLevel: 2,
  },
  intake: {
    maxClarifyingQuestions: DRAFT_SETTINGS_V1.intake.maxClarifyingQuestions,
    acceptHigherLevelsManualOnly: false,
    maxAudioSeconds: 180,
  },
  retention: { audioDays: null, transcriptDays: null, derivedTextDays: null, abandonedSubmissionDays: null },
  ai: {
    enabled: false,
    foreignPath: { enabled: false },
    evals: { liveEnabled: false },
    tasks: taskSwitches(true),
  },
  storage: { orphanGraceHours: null },
  attachments: { rescanWindowDays: null },
  documents: { ocrMinCharsPerPage: 1 },
  languages: {
    contentLocales: ['kk', 'ru', 'en'],
    machineTranslation: { enabled: false },
    requireHumanCanonicalSummary: true,
  },
  dataSubjectRequests: { responseDays: null },
};

function taskSwitches(enabled: boolean): SettingsV2['ai']['tasks'] {
  return Object.fromEntries(AI_TASK_CODES.map((code) => [code, { enabled }])) as SettingsV2['ai']['tasks'];
}

/** The keys of version 2 that have no safe default: a reader must refuse to act when one is missing. */
type NoSafeDefault = 'runs' | 'minValidRuns' | 'rubricVersion' | 'trackRecordNeutralLevel';

/**
 * A settings document as readers see it: the version 2 shape, in which a key with no safe default may
 * be missing (a stored version 1 document has none of them). Any version 2 document is one.
 */
export type ReadableSettings = Omit<SettingsV2, 'temaMeter' | 'languages'> & {
  temaMeter: Omit<SettingsV2['temaMeter'], NoSafeDefault> &
    Partial<Pick<SettingsV2['temaMeter'], NoSafeDefault>>;
  languages: Omit<SettingsV2['languages'], 'contentLocales'> &
    Partial<Pick<SettingsV2['languages'], 'contentLocales'>>;
};

/**
 * Reads a stored version 1 document as version 2, in memory (§B.5). It adds the safe defaults, never
 * the draft values: every AI switch off, every new limit at its lowest value, every new period null,
 * a person's English summary required. Keys with no safe default (the scoring parameters and the
 * content languages) stay missing, so a reader that needs one refuses. The same values as
 * tema.setting() in SQL (tests/settings-upgrade.test.ts compares them). A version 2 document comes back
 * as a copy; the input is never changed, and nothing is written back.
 */
export function upgradeSettings(doc: SettingsV1 | ReadableSettings): ReadableSettings {
  if (doc.schemaVersion === 2) return structuredClone(doc);
  const v1 = structuredClone(doc);
  return {
    schemaVersion: 2,
    timeZone: v1.timeZone,
    defaultLocale: v1.defaultLocale,
    twoKeyRule: v1.twoKeyRule,
    quietHours: v1.quietHours,
    accessCodes: v1.accessCodes,
    deadlines: v1.deadlines,
    temaMeter: v1.temaMeter,
    intake: {
      maxClarifyingQuestions: v1.intake.maxClarifyingQuestions,
      acceptHigherLevelsManualOnly: false,
      maxAudioSeconds: 0,
    },
    retention: {
      audioDays: v1.retention.audioDays,
      transcriptDays: null,
      derivedTextDays: null,
      abandonedSubmissionDays: null,
    },
    ai: {
      enabled: false,
      foreignPath: { enabled: false },
      evals: { liveEnabled: false },
      tasks: taskSwitches(false),
    },
    storage: { orphanGraceHours: null },
    attachments: { rescanWindowDays: null },
    documents: { ocrMinCharsPerPage: 1 },
    languages: { machineTranslation: { enabled: false }, requireHumanCanonicalSummary: true },
    dataSubjectRequests: { responseDays: null },
  };
}

/**
 * The starting point of a proposal on the settings screen. A version 2 document is proposed as it is.
 * A version 1 document becomes a version 2 proposal that keeps its own values and takes the draft
 * values of DRAFT_SETTINGS_V2 for every new key: the draft of this release, labelled as one, for a
 * person to change before proposing. Nothing is stored until they send it.
 */
export function proposalFrom(doc: Settings): SettingsV2 {
  if (doc.schemaVersion === 2) return structuredClone(doc);
  const v1 = structuredClone(doc);
  return {
    ...structuredClone(DRAFT_SETTINGS_V2),
    timeZone: v1.timeZone,
    defaultLocale: v1.defaultLocale,
    twoKeyRule: v1.twoKeyRule,
    quietHours: v1.quietHours,
    accessCodes: v1.accessCodes,
    deadlines: v1.deadlines,
    temaMeter: { ...DRAFT_SETTINGS_V2.temaMeter, ...v1.temaMeter },
    intake: { ...DRAFT_SETTINGS_V2.intake, maxClarifyingQuestions: v1.intake.maxClarifyingQuestions },
    retention: { ...DRAFT_SETTINGS_V2.retention, audioDays: v1.retention.audioDays },
  };
}
