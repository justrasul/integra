// Public interface of the configuration module (ARCHITECTURE §4 `config/`): versioned dictionaries and
// settings. Other modules import from '@/modules/config' only.
//
// Dictionaries: `dictionaries.list(db, actor, 'department', { companyId })`, `.get`, `.create`,
// `.update(db, actor, kind, id, changes, expectedRevision)`, `.deactivate`, `.reactivate`,
// `.listRevisions`. Settings: `getEffectiveSettings(db, { companyId })` for any code that needs a
// threshold, weight or deadline (its `content` is the stored document read as schema version 2, with
// safe defaults for keys a version 1 document lacks); `getAiSwitches(db)` for the AI switches in
// force, which count only from an approved holding-wide version; propose and approve from the
// settings screen (proposals are schema version 2).
// Expected failures are DomainErrors whose code is a key in the `errors` catalog; invalid input is a
// ConfigValidationError with one issue per field; a stale revision is a ConflictError.
// Work calendar: `proposeCalendar`, `approveCalendar`, `listCalendarVersions`, and
// `getEffectiveCalendar(tx)` inside an actor's transaction, `readEffectiveCalendar(db, actor)` for a
// screen (src/platform/work-calendar.ts).
// Reference data for the routing rules (slice 1.4): `activeCompanyIds(tx, ids)` and
// `activeBusinessLines(tx, companyId)` (names and routing keywords per locale), for the worker and the app.

export {
  approveCalendar,
  type CalendarVersion,
  type EffectiveCalendar,
  getEffectiveCalendar,
  listCalendarVersions,
  proposeCalendar,
  readEffectiveCalendar,
} from './calendar';
export type { DictionaryRevision, ListOptions } from './dictionaries';
export * as dictionaries from './dictionaries';
export {
  type BusinessLineEntry,
  type CompanyEntry,
  type DepartmentEntry,
  DICTIONARY_KINDS,
  type DictionaryCreateInput,
  type DictionaryEntries,
  type DictionaryEntry,
  type DictionaryKind,
  type DictionaryUpdateInput,
  isDictionaryKind,
  type RejectionReasonEntry,
  type SlaEntry,
  type StageEntry,
} from './dictionary-kinds';
export { DURATION_UNITS, type DurationUnit, NAME_MAX_LENGTH } from './fields';
export { rejectionReasonNames } from './reason-names';
export { activeBusinessLines, activeCompanyIds, type RoutingLineEntry } from './reference';
export {
  type AiSwitches,
  approveSettings,
  type EffectiveSettings,
  foreignPathLocked,
  getAiSwitches,
  getEffectiveSettings,
  listSettingsVersions,
  NOTE_MAX_LENGTH,
  proposeSettings,
  registerSettingsDefaultLocale,
  type SettingsVersion,
} from './settings';
export {
  AI_TASK_CODES,
  type AiTaskCode,
  HOLDING_ONLY_SWITCHES,
  SETTING_KEYS,
  type SettingKey,
  type SettingKind,
} from './settings-keys';
export {
  DRAFT_SETTINGS_V1,
  DRAFT_SETTINGS_V2,
  proposalFrom,
  type ReadableSettings,
  type Settings,
  type SettingsV1,
  type SettingsV2,
  settingsSchema,
  settingsV1Schema,
  settingsV2Schema,
  upgradeSettings,
} from './settings-schema';
export { ConfigValidationError, type FieldIssue } from './validation';
