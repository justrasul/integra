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
  /** Routing keywords per locale (tema.is_i18n_keywords); slice 1.4. */
  keywords_i18n: Defaulted<Json<Record<string, string[]>>>;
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
  /** The topic the request is about, a topic of the requester (20261214170000_topics.sql). */
  subject_topic_id: ColumnType<string | null, string | null | undefined, never>;
  /** For a refusal: a rejection reason (20261214180000_content_texts.sql). Set by the closing update. */
  refusal_reason_id: ColumnType<string | null, never, string | null>;
  /** The reply the person reads (tema.content_texts, owner_type dsr_response). Set by the closing update. */
  response_text_id: ColumnType<string | null, never, string | null>;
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
  /** Generated from the code: a stage the state machine names (20261214170000_topics.sql). */
  system: ColumnType<boolean, never, never>;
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

// ---------------------------------------------------------------------------------------------
// Intake and topics (slice 1.3; 20261214160000_intake.sql, 20261214170000_topics.sql,
// 20261214180000_content_texts.sql). Columns the database sets are typed `never` on insert.
// ---------------------------------------------------------------------------------------------

export type ConfidentialityLevel = 1 | 2;
export type SubmissionState =
  | 'draft'
  | 'processing'
  | 'awaiting_clarification'
  | 'awaiting_confirmation'
  | 'confirmed'
  | 'abandoned'
  | 'failed';
export type LanguageSource = 'detected' | 'author';

export interface SubmissionsTable {
  id: Generated<string>;
  author_id: string;
  company_id: string;
  proposed_company_id: string | null;
  confidentiality: ConfidentialityLevel;
  /** Derived by the insert trigger from the level and the live AI consent. */
  manual_only: ColumnType<boolean, never, never>;
  input_locale: string;
  state: ColumnType<SubmissionState, never, SubmissionState>;
  ai_route: Json<Record<string, unknown>>;
  consent_personal_data_id: string;
  created_at: ColumnType<Date, never, never>;
  confirmed_at: ColumnType<Date | null, never, never>;
}

export type SegmentSourceKind = 'typed' | 'transcript' | 'document' | 'clarification';

export interface ContentSegmentsTable {
  id: Generated<string>;
  submission_id: string;
  source_kind: SegmentSourceKind;
  source_id: string | null;
  ordinal: number;
  locator: Json<Record<string, unknown>>;
  text: string;
  /** Set by the insert trigger. */
  text_sha256: ColumnType<string, never, never>;
  language: string | null;
  /** Numeric: read as a string by node-postgres. */
  confidence: ColumnType<string | null, number | string | null | undefined, never>;
  hidden: ColumnType<boolean, boolean | undefined, never>;
  flags: ColumnType<string[], string[] | undefined, never>;
  created_at: ColumnType<Date, never, never>;
}

export type CardDraftOrigin = 'rules' | 'ai' | 'author';

export interface CardDraftsTable {
  id: Generated<string>;
  submission_id: string;
  revision: number;
  origin: CardDraftOrigin;
  fields: Json<Record<string, unknown>>;
  field_sources: ColumnType<Record<string, string[]>, Record<string, string[]> | string | undefined, never>;
  readback: ColumnType<Record<string, boolean>, Record<string, boolean> | string | undefined, never>;
  language: string | null;
  language_source: LanguageSource | null;
  llm_call_id: string | null;
  /** Set by the insert trigger for origin author. */
  created_by: ColumnType<string | null, never, never>;
  created_at: ColumnType<Date, never, never>;
}

export interface ClarifyingQuestionsTable {
  id: Generated<string>;
  submission_id: string;
  /** Set by the limit trigger. */
  ordinal: ColumnType<number, never, never>;
  field: string;
  question_key: string;
  chosen_by: 'rules' | 'ai';
  asked_at: ColumnType<Date, never, never>;
  answer_segment_id: ColumnType<string | null, never, string>;
  answered_at: ColumnType<Date | null, never, never>;
}

export type TopicState = 'active' | 'returned' | 'rejected';
export type AssessmentMode = 'pending' | 'ai' | 'not_ai_assessed';
export type AssessmentReason =
  | 'author_choice'
  | 'no_ai_consent'
  | 'consent_withdrawn'
  | 'level'
  | 'settings_off'
  | 'ai_unavailable';

export interface TopicsTable {
  id: Generated<string>;
  public_id: ColumnType<string, never, never>;
  submission_id: string;
  author_id: ColumnType<string, never, never>;
  author_company_id: ColumnType<string, never, never>;
  company_id: ColumnType<string, never, never>;
  business_line_id: ColumnType<string | null, never, never>;
  department_id: ColumnType<string | null, never, never>;
  curator_id: ColumnType<string | null, never, never>;
  stage_id: ColumnType<string, never, string>;
  state: ColumnType<TopicState, never, never>;
  confidentiality: ColumnType<ConfidentialityLevel, never, never>;
  assessment_mode: ColumnType<AssessmentMode, never, AssessmentMode>;
  assessment_reason: ColumnType<AssessmentReason | null, never, AssessmentReason | null>;
  original_language: string;
  language_source: LanguageSource;
  card_version_id: string;
  revision: ColumnType<number, never, number>;
  routed_at: ColumnType<Date | null, never, never>;
  /** The open escalation (tema.escalations); kept in step by tema.decide_topic; slice 1.4. */
  open_escalation_id: ColumnType<string | null, never, never>;
  deadline_at: ColumnType<Date | null, never, never>;
  created_at: ColumnType<Date, never, never>;
  updated_at: ColumnType<Date, never, never>;
}

export interface TopicCardVersionsTable {
  id: Generated<string>;
  topic_id: string;
  version: ColumnType<number, never, never>;
  card_draft_id: string;
  fields: Json<Record<string, unknown>>;
  created_by: ColumnType<string, never, never>;
  created_at: ColumnType<Date, never, never>;
}

export type TransitionAction =
  | 'register'
  | 'assess'
  | 'reassess'
  | 'route'
  | 'reroute'
  | 'take'
  | 'rework'
  | 'reject'
  | 'escalate'
  | 'resubmit'
  | 'resubmit_reroute';

export interface StageTransitionsTable {
  id: Generated<string>;
  topic_id: string;
  revision: number;
  action: TransitionAction;
  from_stage_id: ColumnType<string | null, never, never>;
  to_stage_id: ColumnType<string, never, never>;
  from_state: ColumnType<TopicState | null, never, never>;
  to_state: ColumnType<TopicState, never, never>;
  escalation_open: ColumnType<boolean, never, never>;
  actor_id: string | null;
  actor_role: RoleCode | 'system';
  decision_id: ColumnType<string | null, never, never>;
  created_at: ColumnType<Date, never, never>;
}

// Slice 1.4 (20261214231000_routing.sql, 20261214231100_decisions.sql). Routing events, decisions,
// escalations and their resolutions are written only by tema.route_topic and tema.decide_topic, so
// their rows are read-only here.
type ReadOnly<T> = ColumnType<T, never, never>;

/** A routing explanation: matched rule IDs and other codes, never text (tema.is_routing_explanation). */
export type RoutingExplanation = { rule_ids: string[] } & Record<string, unknown>;

export interface RoutingProposalsTable {
  id: Generated<string>;
  topic_id: string;
  topic_revision: number;
  proposed_company_id: string;
  proposed_business_line_id: string | null;
  proposed_department_id: string | null;
  proposed_curator_id: string | null;
  settings_version_id: string | null;
  explanation: Json<RoutingExplanation>;
  created_at: ReadOnly<Date>;
}

export interface RoutingEventsTable {
  id: ReadOnly<string>;
  topic_id: ReadOnly<string>;
  topic_revision: ReadOnly<number>;
  proposal_id: ReadOnly<string | null>;
  company_id: ReadOnly<string>;
  business_line_id: ReadOnly<string | null>;
  department_id: ReadOnly<string | null>;
  curator_id: ReadOnly<string | null>;
  decided_by: ReadOnly<string>;
  followed_proposal: ReadOnly<boolean>;
  created_at: ReadOnly<Date>;
}

export type ConflictRelation = 'none' | 'financial' | 'family' | 'employment' | 'other';

export interface ConflictDeclarationsTable {
  id: Generated<string>;
  topic_id: string;
  topic_revision: number;
  /** Must be the bound actor (tema.conflict_declarations_guard, TK001). */
  user_id: string;
  has_conflict: boolean;
  relation: ConflictRelation;
  note_text_id: string | null;
  created_at: ReadOnly<Date>;
}

export type DecisionKind = 'take' | 'rework' | 'reject' | 'escalate';
export type DeciderRole = 'curator' | 'top_executive';

/** What the decision form showed (tema.is_assessment_seen). */
export interface AssessmentSeen {
  score_id: string | null;
  band: string | null;
  flags: string[];
  mode: 'ai' | 'not_ai_assessed';
}

export interface DecisionsTable {
  id: ReadOnly<string>;
  topic_id: ReadOnly<string>;
  topic_revision: ReadOnly<number>;
  declaration_id: ReadOnly<string>;
  decided_by: ReadOnly<string>;
  actor_role: ReadOnly<DeciderRole>;
  kind: ReadOnly<DecisionKind>;
  rejection_reason_id: ReadOnly<string | null>;
  comment_text_id: ReadOnly<string | null>;
  assessment_seen: ReadOnly<AssessmentSeen>;
  created_at: ReadOnly<Date>;
}

export interface EscalationsTable {
  id: ReadOnly<string>;
  topic_id: ReadOnly<string>;
  raised_by_decision_id: ReadOnly<string>;
  to_role: ReadOnly<'top_executive'>;
  due_at: ReadOnly<Date | null>;
  created_at: ReadOnly<Date>;
}

export interface EscalationResolutionsTable {
  id: ReadOnly<string>;
  escalation_id: ReadOnly<string>;
  decision_id: ReadOnly<string>;
  created_at: ReadOnly<Date>;
}

// Slice 1.5 (20261214232000_meeting_marks.sql): "meeting held" marks, insert-only. marked_by is written
// (it must be the bound actor) but tema_app may not read it back: screens show actor_role.
export interface MeetingMarksTable {
  id: Generated<string>;
  topic_id: string;
  topic_revision: number;
  /**
   * A local date (settings time zone), written as YYYY-MM-DD. The driver reads a date as a Date at local
   * midnight: select `held_on::text` instead.
   */
  held_on: ColumnType<Date, string, never>;
  marked_by: ColumnType<never, string, never>;
  actor_role: DeciderRole;
  created_at: ReadOnly<Date>;
}

export type ContentOwnerType = 'card' | 'decision' | 'conflict_note' | 'dsr_response' | 'segment';
export type ContentEngine = 'original' | 'human' | 'machine' | 'sample';

export interface ContentTextsTable {
  id: Generated<string>;
  owner_type: ContentOwnerType;
  owner_id: string;
  field: string;
  locale: string;
  text: string;
  /** For an original: set by the insert trigger to the SHA-256 of its text. */
  source_sha256: ColumnType<string, string | undefined, never>;
  engine: ContentEngine;
  engine_detail: ColumnType<string | null, string | null | undefined, never>;
  is_original: boolean;
  is_canonical: ColumnType<boolean, boolean | undefined, never>;
  llm_call_id: ColumnType<string | null, string | null | undefined, never>;
  created_by: ColumnType<string | null, never, never>;
  created_at: ColumnType<Date, never, never>;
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
  'tema.submissions': SubmissionsTable;
  'tema.content_segments': ContentSegmentsTable;
  'tema.card_drafts': CardDraftsTable;
  'tema.clarifying_questions': ClarifyingQuestionsTable;
  'tema.topics': TopicsTable;
  'tema.topic_card_versions': TopicCardVersionsTable;
  'tema.stage_transitions': StageTransitionsTable;
  'tema.content_texts': ContentTextsTable;
  'tema.routing_proposals': RoutingProposalsTable;
  'tema.routing_events': RoutingEventsTable;
  'tema.conflict_declarations': ConflictDeclarationsTable;
  'tema.decisions': DecisionsTable;
  'tema.escalations': EscalationsTable;
  'tema.escalation_resolutions': EscalationResolutionsTable;
  'tema.meeting_marks': MeetingMarksTable;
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
