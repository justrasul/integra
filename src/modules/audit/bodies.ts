import type { AuditAction } from './actions';
import type { JsonValue } from './canonical';

// Body fields per audit action (docs/plans/stage-1.md §F.0.1). The single source for the actions Stage 1
// adds or now writes from the application: one typed builder per action, and nothing else builds a body
// for these actions. Values are IDs, enum codes, integers, booleans and timestamps; never user text or a
// label.
// tests/audit-bodies.test.ts runs every builder through assertNoPersonalData and the checks appendAudit
// applies, and asserts that each key set equals the spec below.
//
// consent.recorded keeps the field names tema.consume_access_code has written since Stage 0, so entries
// from the join flow and from the application read alike.

export interface AuditBodySpec {
  subjectType: string;
  /** Keys of `before`; empty when the entry has no `before`. */
  before: readonly string[];
  /** Keys of `after`. */
  after: readonly string[];
}

export const AUDIT_BODY_SPECS = {
  'consent.recorded': {
    subjectType: 'consent',
    before: [],
    after: ['user_id', 'purpose', 'granted', 'text_version', 'channel'],
  },
  'consent.withdrawn': {
    subjectType: 'consent',
    before: ['withdrawn_at'],
    after: ['user_id', 'purpose', 'text_version', 'withdrawn_at'],
  },
  'dsr.received': { subjectType: 'data_subject_request', before: [], after: ['kind', 'status', 'due_at'] },
  'dsr.answered': {
    subjectType: 'data_subject_request',
    before: ['status'],
    after: ['kind', 'status', 'due_at'],
  },
  'dsr.refused': {
    subjectType: 'data_subject_request',
    before: ['status'],
    after: ['kind', 'status', 'due_at'],
  },
  'topic.registered': {
    subjectType: 'topic',
    before: [],
    after: [
      'topic_id',
      'submission_id',
      'public_id',
      'card_version_id',
      'confidentiality',
      'to_stage',
      'revision',
    ],
  },
  'topic.assessed': {
    subjectType: 'topic',
    before: ['mode', 'reason'],
    after: ['topic_id', 'submission_id', 'mode', 'reason', 'score_id', 'to_stage', 'revision'],
  },
} as const satisfies Partial<Record<AuditAction, AuditBodySpec>>;

export type BodiedAction = keyof typeof AUDIT_BODY_SPECS;

/** What a builder returns: the parts of appendAudit's input that the action fixes. */
export interface AuditBody<A extends BodiedAction = BodiedAction> {
  action: A;
  subject: { type: (typeof AUDIT_BODY_SPECS)[A]['subjectType']; id: string };
  before: Record<string, JsonValue> | null;
  after: Record<string, JsonValue>;
}

function iso(value: Date | string | null): string | null {
  if (value === null) return null;
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

export function consentRecordedBody(input: {
  consentId: string;
  userId: string;
  purpose: 'personal_data' | 'ai_processing' | 'cross_border_transfer';
  granted: boolean;
  textVersion: string;
  channel: 'web' | 'whatsapp' | 'email' | 'telegram';
}): AuditBody<'consent.recorded'> {
  return {
    action: 'consent.recorded',
    subject: { type: 'consent', id: input.consentId },
    before: null,
    after: {
      user_id: input.userId,
      purpose: input.purpose,
      granted: input.granted,
      text_version: input.textVersion,
      channel: input.channel,
    },
  };
}

export function consentWithdrawnBody(input: {
  consentId: string;
  userId: string;
  purpose: 'personal_data' | 'ai_processing' | 'cross_border_transfer';
  textVersion: string;
  withdrawnAt: Date | string;
}): AuditBody<'consent.withdrawn'> {
  return {
    action: 'consent.withdrawn',
    subject: { type: 'consent', id: input.consentId },
    before: { withdrawn_at: null },
    after: {
      user_id: input.userId,
      purpose: input.purpose,
      text_version: input.textVersion,
      withdrawn_at: iso(input.withdrawnAt),
    },
  };
}

type DsrKind = 'withdrawal' | 'access' | 'objection' | 'explanation';

/**
 * A request entered the register, as received: status `open`. A withdrawal request is answered in the
 * same transaction, which its own dsr.answered entry records (actor: the system).
 */
export function dsrReceivedBody(input: {
  requestId: string;
  kind: DsrKind;
  dueAt: Date | string | null;
}): AuditBody<'dsr.received'> {
  return {
    action: 'dsr.received',
    subject: { type: 'data_subject_request', id: input.requestId },
    before: null,
    after: { kind: input.kind, status: 'open', due_at: iso(input.dueAt) },
  };
}

/** `dsr.answered` or `dsr.refused`: the request moved from `before` to the matching status. */
export function dsrClosedBody(input: {
  requestId: string;
  kind: DsrKind;
  outcome: 'answered' | 'refused';
  before: 'open';
  dueAt: Date | string | null;
}): AuditBody<'dsr.answered' | 'dsr.refused'> {
  return {
    action: input.outcome === 'answered' ? 'dsr.answered' : 'dsr.refused',
    subject: { type: 'data_subject_request', id: input.requestId },
    before: { status: input.before },
    after: { kind: input.kind, status: input.outcome, due_at: iso(input.dueAt) },
  };
}

/**
 * The author registered a topic from their confirmed submission (§B.2 `register`): its public ID, first
 * card version, level, stage `new` and revision 1. On the submission company's chain, role `author`.
 */
export function topicRegisteredBody(input: {
  topicId: string;
  submissionId: string;
  publicId: string;
  cardVersionId: string;
  confidentiality: 1 | 2;
  revision: number;
}): AuditBody<'topic.registered'> {
  return {
    action: 'topic.registered',
    subject: { type: 'topic', id: input.topicId },
    before: null,
    after: {
      topic_id: input.topicId,
      submission_id: input.submissionId,
      public_id: input.publicId,
      card_version_id: input.cardVersionId,
      confidentiality: input.confidentiality,
      to_stage: 'new',
      revision: input.revision,
    },
  };
}

/**
 * The system ended the pending assessment (§B.2 `assess`): a score (mode `ai`, slice 1.7) or "Not
 * AI-assessed" with its reason. Values are codes, IDs and integers only: the worker writes it.
 */
export function topicAssessedBody(input: {
  topicId: string;
  submissionId: string;
  mode: 'ai' | 'not_ai_assessed';
  reason:
    | 'author_choice'
    | 'no_ai_consent'
    | 'consent_withdrawn'
    | 'level'
    | 'settings_off'
    | 'ai_unavailable'
    | null;
  scoreId: string | null;
  toStage: string;
  revision: number;
}): AuditBody<'topic.assessed'> {
  return {
    action: 'topic.assessed',
    subject: { type: 'topic', id: input.topicId },
    before: { mode: 'pending', reason: null },
    after: {
      topic_id: input.topicId,
      submission_id: input.submissionId,
      mode: input.mode,
      reason: input.reason,
      score_id: input.scoreId,
      to_stage: input.toStage,
      revision: input.revision,
    },
  };
}
