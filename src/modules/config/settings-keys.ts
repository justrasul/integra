// The settings keys the database may read, with the safe default of each (docs/plans/stage-1.md §B,
// "Settings are read in SQL only through two accessors"; §B.5). This list and the SQL registry
// tema.setting_keys() (migration 20261213120000_settings_accessors.sql) must agree;
// tests/settings-v1-guards.test.ts compares them.
//
// A stored settings document is never rewritten. A key absent from it (a v1 document, or a v2 document
// written before the slice that adds the key) reads as its safe default:
//   switch    off (false); languages.requireHumanCanonicalSummary on (true), because off would let a
//             machine text stand in for a person's summary
//   limit     its lowest value (0; documents.ocrMinCharsPerPage 1)
//   period    null: "not set", which means keep and warn
//   required  no safe default: the reader must refuse to act (weights, bands, scoring parameters)
// The values in the draft documents are drafts — to be approved; nothing here is a business number.

export type SettingKind = 'switch' | 'limit' | 'period' | 'required';
export type SettingValueType = 'boolean' | 'integer' | 'number' | 'string' | 'object' | 'array';

export interface SettingKey {
  key: string;
  kind: SettingKind;
  valueType: SettingValueType;
  /** JSON value used when the key is missing; undefined for required keys (SQL NULL). */
  safeDefault?: boolean | number | null;
  /** Honoured only from an approved holding-wide version (tema.ai_switches, the holding-only trigger). */
  holdingOnly?: boolean;
}

const sw = (key: string, safeDefault = false, holdingOnly = false): SettingKey => ({
  key,
  kind: 'switch',
  valueType: 'boolean',
  safeDefault,
  ...(holdingOnly ? { holdingOnly } : {}),
});
const limit = (key: string, safeDefault = 0): SettingKey => ({
  key,
  kind: 'limit',
  valueType: 'integer',
  safeDefault,
});
const period = (key: string): SettingKey => ({
  key,
  kind: 'period',
  valueType: 'integer',
  safeDefault: null,
});
const required = (key: string, valueType: SettingValueType): SettingKey => ({
  key,
  kind: 'required',
  valueType,
});

/** The model tasks with their own switch (ai.tasks.<code>.enabled). */
export const AI_TASK_CODES = [
  'cardExtraction',
  'clarifyingSelection',
  'injectionScreen',
  'criterionScoring',
  'translation',
  'stt',
  'ocr',
  'embedding',
] as const;
export type AiTaskCode = (typeof AI_TASK_CODES)[number];

/** Switches honoured only from an approved settings version with company_id null. */
export const HOLDING_ONLY_SWITCHES = [
  'ai.enabled',
  'ai.foreignPath.enabled',
  'ai.evals.liveEnabled',
  'languages.machineTranslation.enabled',
] as const;

export const SETTING_KEYS: readonly SettingKey[] = [
  // Present in v1 and v2.
  required('schemaVersion', 'integer'),
  required('timeZone', 'string'),
  required('temaMeter.weights', 'object'),
  required('temaMeter.bands', 'object'),
  required('temaMeter.bands.flying', 'integer'),
  required('temaMeter.bands.workable', 'integer'),
  required('temaMeter.bands.raw', 'integer'),
  required('temaMeter.lowConfidenceThreshold', 'number'),
  limit('intake.maxClarifyingQuestions'),
  period('retention.audioDays'),
  // New in v2.
  sw('ai.enabled', false, true),
  sw('ai.foreignPath.enabled', false, true),
  sw('ai.evals.liveEnabled', false, true),
  ...AI_TASK_CODES.map((code) => sw(`ai.tasks.${code}.enabled`)),
  sw('intake.acceptHigherLevelsManualOnly'),
  limit('intake.maxAudioSeconds'),
  limit('intake.maxFileBytes'),
  limit('intake.maxFilesPerSubmission'),
  limit('intake.uploadTokenMinutes'),
  limit('limits.openSubmissionsPerAuthor'),
  limit('limits.uploadsPerAuthorPerDay'),
  limit('limits.bytesPerAuthorPerDay'),
  period('storage.orphanGraceHours'),
  period('attachments.rescanWindowDays'),
  // 1 is the lowest value: 0 would not be a lower threshold but recognition switched off.
  limit('documents.ocrMinCharsPerPage', 1),
  required('temaMeter.runs', 'integer'),
  required('temaMeter.minValidRuns', 'integer'),
  required('temaMeter.rubricVersion', 'string'),
  required('temaMeter.trackRecordNeutralLevel', 'integer'),
  required('temaMeter.confidence.agreementWeight', 'number'),
  required('temaMeter.confidence.coverageWeight', 'number'),
  required('temaMeter.confidence.quoteWeight', 'number'),
  required('duplicates.trigramWeight', 'number'),
  required('duplicates.textWeight', 'number'),
  required('duplicates.vectorWeight', 'number'),
  required('duplicates.structuredWeight', 'number'),
  required('duplicates.showThreshold', 'number'),
  required('languages.contentLocales', 'array'),
  sw('languages.machineTranslation.enabled', false, true),
  sw('languages.requireHumanCanonicalSummary', true),
  period('retention.transcriptDays'),
  period('retention.derivedTextDays'),
  period('retention.abandonedSubmissionDays'),
  period('dataSubjectRequests.responseDays'),
];
