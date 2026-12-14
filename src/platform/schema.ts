import type { ColumnType, Generated, Insertable, Selectable, Updateable } from 'kysely';

// Hand-written row types for the tables in db/migrations. Keep in step with the SQL.
// Timestamps are read as Date and may be written as Date or ISO string.
type Timestamp = ColumnType<Date, Date | string, Date | string>;
type CreatedAt = ColumnType<Date, Date | string | undefined, never>;
type Json<T = unknown> = ColumnType<T, T | string, T | string>;
// int8 columns come back from node-postgres as strings to avoid precision loss.
type Int8 = ColumnType<string, string | number | bigint, string | number | bigint>;
// A column with a database default, for the ColumnType aliases above. Kysely's Generated<> would wrap
// the alias in a second ColumnType, so a selected value would be typed as the alias, not as Date or
// string (review finding data-ops-13).
type Defaulted<C> = C extends ColumnType<infer S, infer I, infer U> ? ColumnType<S, I | undefined, U> : never;
// An int8 GENERATED ALWAYS AS IDENTITY column: read only; the database refuses an explicit value.
type Identity = ColumnType<string, never, never>;

export type I18nName = { en: string; ru?: string; kk?: string } & Record<string, string>;
export type RoleCode =
  | 'author'
  | 'top_executive'
  | 'curator'
  | 'department_member'
  | 'protocol_office'
  | 'auditor'
  | 'finance_confirmer';

export interface CompaniesTable {
  id: Generated<string>;
  code: string;
  name_i18n: Json<I18nName>;
  parent_id: string | null;
  active: Generated<boolean>;
  revision: Generated<number>;
  created_at: CreatedAt;
  updated_at: Defaulted<Timestamp>;
}

export interface UsersTable {
  id: Generated<string>;
  display_name: string;
  email: string;
  email_verified: Generated<boolean>;
  image: string | null;
  two_factor_enabled: Generated<boolean>;
  kind: Generated<'external' | 'employee'>;
  locale: Generated<string>;
  time_zone: Generated<string>;
  status: Generated<'active' | 'blocked' | 'anonymised'>;
  level: Generated<'newcomer' | 'trusted' | 'partner'>;
  sso_subject: string | null;
  sponsor_id: string | null;
  created_at: CreatedAt;
  updated_at: Defaulted<Timestamp>;
}

export interface RolesTable {
  code: RoleCode;
  name_i18n: Json<I18nName>;
}

export interface BusinessLinesTable {
  id: Generated<string>;
  company_id: string;
  code: string;
  name_i18n: Json<I18nName>;
  default_curator_id: string | null;
  active: Generated<boolean>;
  revision: Generated<number>;
  created_at: CreatedAt;
  updated_at: Defaulted<Timestamp>;
}

export interface DepartmentsTable {
  id: Generated<string>;
  company_id: string;
  code: string;
  name_i18n: Json<I18nName>;
  head_user_id: string | null;
  active: Generated<boolean>;
  revision: Generated<number>;
  created_at: CreatedAt;
  updated_at: Defaulted<Timestamp>;
}

export interface MembershipsTable {
  id: Generated<string>;
  user_id: string;
  role_code: RoleCode;
  company_id: string;
  business_line_id: string | null;
  department_id: string | null;
  max_confidentiality: Generated<number>;
  valid_from: Defaulted<Timestamp>;
  valid_to: Timestamp | null;
  granted_by: string | null;
  created_at: CreatedAt;
}

export type ConsentPurpose = 'personal_data' | 'ai_processing' | 'cross_border_transfer';

export interface ConsentsTable {
  id: Generated<string>;
  user_id: string;
  purpose: ConsentPurpose;
  granted: boolean;
  /** Must be tema.current_consent_text_version() on insert (tema.consents_guard). */
  text_version: string;
  locale: string;
  channel: 'web' | 'whatsapp' | 'email' | 'telegram';
  /** The database's time: tema.consents_guard overwrites any value. */
  given_at: Defaulted<Timestamp>;
  /** Set once by the person (tema.consents_withdraw_only); the trigger writes now(). */
  withdrawn_at: Timestamp | null;
}

/** Insert-only register of consent wordings (20261214100000_consent_v3.sql). */
export interface ConsentTextVersionsTable {
  version: string;
  ordinal: number;
  sha256: string;
  registered_at: Defaulted<Timestamp>;
}

export type DsrKind = 'withdrawal' | 'access' | 'objection' | 'explanation';
export type DsrStatus = 'open' | 'answered' | 'refused';

/** Register of data-subject requests (20261214110000_data_subject_requests.sql). */
export interface DataSubjectRequestsTable {
  id: Generated<string>;
  user_id: string;
  /** Set by the insert trigger (tema.self_chain_company); never written by the application. */
  company_id: ColumnType<string, never, never>;
  kind: DsrKind;
  /** For kind withdrawal only. */
  consent_id: string | null;
  /** Insert: set by the trigger. Update: open -> answered | refused only. */
  status: ColumnType<DsrStatus, never, 'answered' | 'refused'>;
  received_at: ColumnType<Date, never, never>;
  due_at: ColumnType<Date | null, never, never>;
  answered_at: ColumnType<Date | null, never, never>;
  answered_by: ColumnType<string | null, never, never>;
}

export interface AccessCodesTable {
  id: Generated<string>;
  company_id: string;
  code_hash: string;
  code_hint: string;
  label: string;
  kind: Generated<'single' | 'multi'>;
  max_uses: Generated<number>;
  use_count: Generated<number>;
  user_kind: Generated<'external' | 'employee'>;
  max_confidentiality: Generated<number>;
  locale: string | null;
  issued_by: string;
  expires_at: Timestamp;
  revoked_at: Timestamp | null;
  revoked_by: string | null;
  failed_attempts: Generated<number>;
  locked_until: Timestamp | null;
  created_at: CreatedAt;
}

export interface AccessCodeRedemptionsTable {
  id: Generated<string>;
  access_code_id: string;
  company_id: string;
  user_id: string;
  redeemed_at: Defaulted<Timestamp>;
}

export interface ConfigVersionsTable {
  id: Generated<string>;
  kind: 'settings' | 'calendar';
  company_id: string | null;
  version: number;
  content: Json<Record<string, unknown>>;
  note: string | null;
  created_by: string | null;
  created_at: CreatedAt;
}

export interface ConfigApprovalsTable {
  id: Generated<string>;
  config_version_id: string;
  approved_by: string;
  approved_at: Defaulted<Timestamp>;
}

export interface StagesTable {
  id: Generated<string>;
  code: string;
  name_i18n: Json<I18nName>;
  sort_order: number;
  is_terminal: Generated<boolean>;
  active: Generated<boolean>;
  revision: Generated<number>;
  created_at: CreatedAt;
  updated_at: Defaulted<Timestamp>;
}

export interface SlasTable {
  id: Generated<string>;
  stage_id: string;
  company_id: string | null;
  duration_value: number;
  duration_unit: 'minutes' | 'working_days' | 'calendar_days';
  escalate_to_role: RoleCode | null;
  active: Generated<boolean>;
  revision: Generated<number>;
  created_at: CreatedAt;
  updated_at: Defaulted<Timestamp>;
}

export interface RejectionReasonsTable {
  id: Generated<string>;
  company_id: string | null;
  code: string;
  name_i18n: Json<I18nName>;
  visible_to_author: Generated<boolean>;
  sort_order: Generated<number>;
  active: Generated<boolean>;
  revision: Generated<number>;
  created_at: CreatedAt;
  updated_at: Defaulted<Timestamp>;
}

export type DictionaryKind =
  | 'company'
  | 'business_line'
  | 'department'
  | 'stage'
  | 'sla'
  | 'rejection_reason';

export interface DictionaryRevisionsTable {
  id: Generated<string>;
  kind: DictionaryKind;
  entity_id: string;
  company_id: string | null;
  revision: number;
  data: Json<Record<string, unknown>>;
  changed_by: string | null;
  changed_at: Defaulted<Timestamp>;
}

export interface AuditEntriesTable {
  id: Identity;
  company_id: string;
  seq: Int8;
  at: Timestamp;
  at_text: string;
  actor_id: string | null;
  actor_role: string | null;
  action: string;
  entry_version: number;
  subject_type: string | null;
  subject_id: string | null;
  before: Json | null;
  after: Json | null;
  request_id: string | null;
  body: string;
  prev_hash: string;
  hash: string;
}

export interface AuditReadEventsTable {
  id: Identity;
  company_id: string;
  at: Defaulted<Timestamp>;
  actor_id: string;
  actor_role: string | null;
  subject_type: string;
  subject_id: string;
  scope: string | null;
  request_id: string | null;
}

export interface AuditReadBatchesTable {
  id: Identity;
  company_id: string;
  first_id: Int8;
  last_id: Int8;
  leaf_count: number;
  merkle_root: string;
  sealed_at: Defaulted<Timestamp>;
}

/** Pipeline jobs waiting for the dispatcher (src/platform/jobs.ts; migration 20261213110000). */
export interface JobOutboxTable {
  id: Identity;
  queue: string;
  singleton_key: string;
  payload: Json<Record<string, unknown>>;
  start_after: Timestamp | null;
  created_at: CreatedAt;
  /** Set once, by the dispatcher; the database writes the time. */
  dispatched_at: ColumnType<Date | null, never, Date | string>;
}

export interface AuditAnchorsTable {
  id: Identity;
  created_at: Defaulted<Timestamp>;
  body: string;
  root_hash: string;
  short_code: string;
  witness_results: Defaulted<Json<unknown[]>>;
}

export interface Database {
  'tema.companies': CompaniesTable;
  'tema.users': UsersTable;
  'tema.roles': RolesTable;
  'tema.business_lines': BusinessLinesTable;
  'tema.departments': DepartmentsTable;
  'tema.memberships': MembershipsTable;
  'tema.consents': ConsentsTable;
  'tema.consent_text_versions': ConsentTextVersionsTable;
  'tema.data_subject_requests': DataSubjectRequestsTable;
  'tema.access_codes': AccessCodesTable;
  'tema.access_code_redemptions': AccessCodeRedemptionsTable;
  'tema.config_versions': ConfigVersionsTable;
  'tema.config_approvals': ConfigApprovalsTable;
  'tema.stages': StagesTable;
  'tema.slas': SlasTable;
  'tema.rejection_reasons': RejectionReasonsTable;
  'tema.dictionary_revisions': DictionaryRevisionsTable;
  'tema.job_outbox': JobOutboxTable;
  'audit.entries': AuditEntriesTable;
  'audit.read_events': AuditReadEventsTable;
  'audit.read_batches': AuditReadBatchesTable;
  'audit.anchors': AuditAnchorsTable;
}

export type Company = Selectable<CompaniesTable>;
export type User = Selectable<UsersTable>;
export type Membership = Selectable<MembershipsTable>;
export type NewMembership = Insertable<MembershipsTable>;
export type Department = Selectable<DepartmentsTable>;
export type DepartmentUpdate = Updateable<DepartmentsTable>;
export type AuditEntry = Selectable<AuditEntriesTable>;
