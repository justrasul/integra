// Public interface of the configuration module (ARCHITECTURE §4 `config/`): versioned dictionaries and
// settings. Other modules import from '@/modules/config' only.
//
// Dictionaries: `dictionaries.list(db, actor, 'department', { companyId })`, `.get`, `.create`,
// `.update(db, actor, kind, id, changes, expectedRevision)`, `.deactivate`, `.reactivate`,
// `.listRevisions`. Settings: `getEffectiveSettings(db, { companyId })` for any code that needs a
// threshold, weight or deadline; propose and approve from the settings screen.
// Expected failures are DomainErrors whose code is a key in the `errors` catalog; invalid input is a
// ConfigValidationError with one issue per field; a stale revision is a ConflictError.
// Work calendar: `proposeCalendar`, `approveCalendar`, `listCalendarVersions`, and
// `getEffectiveCalendar(tx)` inside an actor's transaction (src/platform/work-calendar.ts).

export {
  approveCalendar,
  type CalendarVersion,
  type EffectiveCalendar,
  getEffectiveCalendar,
  listCalendarVersions,
  proposeCalendar,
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
export {
  approveSettings,
  type EffectiveSettings,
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
export { DRAFT_SETTINGS_V1, type Settings, settingsSchema } from './settings-schema';
export { ConfigValidationError, type FieldIssue } from './validation';
