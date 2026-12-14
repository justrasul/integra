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

/** The `after` keys of card.drafted and card.edited. */
const CARD_DRAFT_KEYS = [
  'submission_id',
  'card_draft_id',
  'revision',
  'origin',
  'fallback',
  'call_id',
  'language',
  'language_source',
] as const;

/** The structured card values an author's edit records before and after (never the free text). */
const CARD_EDIT_VALUE_KEYS = ['amount_minor', 'currency', 'proposed_company_id', 'timeline_date'] as const;

/** The `after` keys of clarification.asked and clarification.answered. */
const CLARIFICATION_KEYS = ['submission_id', 'question_id', 'field', 'chosen_by', 'ordinal'] as const;

/** Where a topic sits after routing: company, line, department and curator (IDs or null). */
const ROUTING_PLACE_KEYS = ['company_id', 'business_line_id', 'department_id', 'curator_id'] as const;

/** topic.routed and topic.rerouted (slice 1.4): the routing event and the place before and after. */
const ROUTING_SPEC = {
  subjectType: 'topic',
  before: [...ROUTING_PLACE_KEYS, 'stage'],
  after: [
    'topic_id',
    'submission_id',
    'routing_event_id',
    'proposal_id',
    'followed_proposal',
    ...ROUTING_PLACE_KEYS,
    'to_stage',
    'revision',
  ],
} as const;

/** The position of a topic before a decision. */
const DECISION_BEFORE_KEYS = ['stage', 'state', 'escalated'] as const;

/**
 * The `after` keys of every decision (slice 1.4): the decision, the declaration it rests on, the ID of
 * the comment text (never the text), what the decision form showed of the assessment, and the position.
 */
const DECISION_AFTER_KEYS = [
  'topic_id',
  'submission_id',
  'decision_id',
  'declaration_id',
  'comment_text_id',
  'seen_mode',
  'seen_score_id',
  'seen_band',
  'seen_flags',
  'to_stage',
  'state',
  'escalated',
  'revision',
] as const;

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
  // Version 2 (slice 1.3 review): the dictionary reason of the refusal, an ID. The reply stays out.
  'dsr.refused': {
    subjectType: 'data_subject_request',
    before: ['status'],
    after: ['kind', 'status', 'due_at', 'refusal_reason_id'],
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
  // Slice 1.4: the routing rules' proposal (tema.routing_proposals); rule IDs are codes.
  'routing.proposed': {
    subjectType: 'topic',
    before: [],
    after: ['topic_id', 'submission_id', 'proposal_id', 'rule_ids', 'settings_version_id'],
  },
  // Slice 1.4: the human funnel (docs/plans/stage-1.md slice 1.4 "Audit actions").
  'topic.routed': ROUTING_SPEC,
  'topic.rerouted': ROUTING_SPEC,
  // A person's canonical English title or summary: the text's ID, field and locale, never the text.
  // Version 2 (slice 1.4 review): source_sha256, the hash of the original the text renders, so the entry
  // binds the canonical text to its original.
  'content.canonical_written': {
    subjectType: 'content_text',
    before: [],
    after: ['topic_id', 'submission_id', 'card_version_id', 'field', 'locale', 'source_sha256', 'engine'],
  },
  // The note of a declared conflict is a content text: its ID only.
  'conflict.declared': {
    subjectType: 'conflict_declaration',
    before: [],
    after: ['topic_id', 'submission_id', 'topic_revision', 'has_conflict', 'relation', 'note_text_id'],
  },
  'topic.taken': { subjectType: 'topic', before: DECISION_BEFORE_KEYS, after: DECISION_AFTER_KEYS },
  'topic.returned': { subjectType: 'topic', before: DECISION_BEFORE_KEYS, after: DECISION_AFTER_KEYS },
  'topic.rejected': {
    subjectType: 'topic',
    before: DECISION_BEFORE_KEYS,
    after: [...DECISION_AFTER_KEYS, 'rejection_reason_id'],
  },
  'topic.escalated': {
    subjectType: 'topic',
    before: DECISION_BEFORE_KEYS,
    after: [...DECISION_AFTER_KEYS, 'escalation_id', 'due_at'],
  },
  'topic.escalation_resolved': {
    subjectType: 'escalation',
    before: ['status'],
    after: ['topic_id', 'submission_id', 'escalation_id', 'decision_id', 'resolution', 'status'],
  },
  // The author's resubmission, on the submission company's chain.
  'topic.resubmitted': {
    subjectType: 'topic',
    before: ['stage', 'state', 'company_id', 'card_version_id'],
    after: [
      'topic_id',
      'submission_id',
      'card_version_id',
      'card_version',
      'rerouting_required',
      'company_id',
      'to_stage',
      'state',
      'revision',
    ],
  },
  // Slice 1.5: a "meeting held" mark, bound to the topic revision the person saw; the date is the local
  // date of the meeting (YYYY-MM-DD). The mark's author is the entry's actor.
  'topic.meeting_marked': {
    subjectType: 'topic',
    before: [],
    after: ['topic_id', 'submission_id', 'mark_id', 'held_on', 'topic_revision'],
  },
  'submission.created': {
    subjectType: 'submission',
    before: [],
    after: ['submission_id', 'confidentiality', 'manual_only', 'input_locale', 'settings_version_id'],
  },
  'submission.text_added': {
    subjectType: 'submission',
    before: [],
    after: ['submission_id', 'segment_count'],
  },
  'card.drafted': {
    subjectType: 'submission',
    before: [],
    after: CARD_DRAFT_KEYS,
  },
  // Version 2 (slice 1.3 review): the revision edited and the structured values before and after.
  'card.edited': {
    subjectType: 'submission',
    before: ['card_draft_id', 'revision', 'language', 'language_source', ...CARD_EDIT_VALUE_KEYS],
    after: [...CARD_DRAFT_KEYS, ...CARD_EDIT_VALUE_KEYS],
  },
  'clarification.asked': { subjectType: 'submission', before: [], after: CLARIFICATION_KEYS },
  'clarification.answered': { subjectType: 'submission', before: [], after: CLARIFICATION_KEYS },
  'submission.processing_started': {
    subjectType: 'submission',
    before: ['state'],
    after: ['submission_id', 'state'],
  },
  'submission.clarification_requested': {
    subjectType: 'submission',
    before: ['state'],
    after: ['submission_id', 'state'],
  },
  'submission.ready_for_confirmation': {
    subjectType: 'submission',
    before: ['state'],
    after: ['submission_id', 'state'],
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
export function dsrClosedBody(
  input: {
    requestId: string;
    kind: DsrKind;
    before: 'open';
    dueAt: Date | string | null;
  } & ({ outcome: 'answered' } | { outcome: 'refused'; refusalReasonId: string }),
): AuditBody<'dsr.answered' | 'dsr.refused'> {
  const after = { kind: input.kind, status: input.outcome, due_at: iso(input.dueAt) };
  return input.outcome === 'answered'
    ? {
        action: 'dsr.answered',
        subject: { type: 'data_subject_request', id: input.requestId },
        before: { status: input.before },
        after,
      }
    : {
        action: 'dsr.refused',
        subject: { type: 'data_subject_request', id: input.requestId },
        before: { status: input.before },
        after: { ...after, refusal_reason_id: input.refusalReasonId },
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

/**
 * The routing rules proposed a target for a scored topic (slice 1.4; a tema.routing_proposals row). The
 * worker writes it: the proposal and settings version are IDs, the rules that fired are their code IDs
 * (`^[a-z0-9_.:-]{1,64}$`), never a keyword or a label.
 */
export function routingProposedBody(input: {
  topicId: string;
  submissionId: string;
  proposalId: string;
  ruleIds: readonly string[];
  settingsVersionId: string | null;
}): AuditBody<'routing.proposed'> {
  return {
    action: 'routing.proposed',
    subject: { type: 'topic', id: input.topicId },
    before: null,
    after: {
      topic_id: input.topicId,
      submission_id: input.submissionId,
      proposal_id: input.proposalId,
      rule_ids: [...input.ruleIds],
      settings_version_id: input.settingsVersionId,
    },
  };
}

/** Where a topic sits: company, line, department and curator. */
export interface RoutingPlace {
  companyId: string;
  businessLineId: string | null;
  departmentId: string | null;
  curatorId: string | null;
}

/**
 * The protocol office routed (`route`, from the queue) or rerouted (`reroute`, from the curator) the
 * topic: the routing event, the proposal it followed or not, and the place before and after.
 */
export function topicRoutedBody(input: {
  action: 'route' | 'reroute';
  topicId: string;
  submissionId: string;
  routingEventId: string;
  proposalId: string | null;
  followedProposal: boolean;
  before: RoutingPlace & { stage: string };
  after: RoutingPlace;
  toStage: string;
  revision: number;
}): AuditBody<'topic.routed' | 'topic.rerouted'> {
  return {
    action: input.action === 'route' ? 'topic.routed' : 'topic.rerouted',
    subject: { type: 'topic', id: input.topicId },
    before: {
      company_id: input.before.companyId,
      business_line_id: input.before.businessLineId,
      department_id: input.before.departmentId,
      curator_id: input.before.curatorId,
      stage: input.before.stage,
    },
    after: {
      topic_id: input.topicId,
      submission_id: input.submissionId,
      routing_event_id: input.routingEventId,
      proposal_id: input.proposalId,
      followed_proposal: input.followedProposal,
      company_id: input.after.companyId,
      business_line_id: input.after.businessLineId,
      department_id: input.after.departmentId,
      curator_id: input.after.curatorId,
      to_stage: input.toStage,
      revision: input.revision,
    },
  };
}

/**
 * A person wrote the canonical English title or summary of a card in another language (engine human):
 * the text's ID, field and locale, and the hash of the original it renders (the row's source_sha256).
 */
export function canonicalWrittenBody(input: {
  textId: string;
  topicId: string;
  submissionId: string;
  cardVersionId: string;
  field: 'title' | 'summary';
  locale: string;
  sourceSha256: string;
}): AuditBody<'content.canonical_written'> {
  return {
    action: 'content.canonical_written',
    subject: { type: 'content_text', id: input.textId },
    before: null,
    after: {
      topic_id: input.topicId,
      submission_id: input.submissionId,
      card_version_id: input.cardVersionId,
      field: input.field,
      locale: input.locale,
      source_sha256: input.sourceSha256,
      engine: 'human',
    },
  };
}

export type ConflictRelation = 'none' | 'financial' | 'family' | 'employment' | 'other';

/** A decider's conflict declaration for one topic revision; the note's text ID, never the note. */
export function conflictDeclaredBody(input: {
  declarationId: string;
  topicId: string;
  submissionId: string;
  topicRevision: number;
  hasConflict: boolean;
  relation: ConflictRelation;
  noteTextId: string | null;
}): AuditBody<'conflict.declared'> {
  return {
    action: 'conflict.declared',
    subject: { type: 'conflict_declaration', id: input.declarationId },
    before: null,
    after: {
      topic_id: input.topicId,
      submission_id: input.submissionId,
      topic_revision: input.topicRevision,
      has_conflict: input.hasConflict,
      relation: input.relation,
      note_text_id: input.noteTextId,
    },
  };
}

/** A curator or the top executive marked that a meeting on the topic was held on a local date. */
export function meetingMarkedBody(input: {
  markId: string;
  topicId: string;
  submissionId: string;
  topicRevision: number;
  /** YYYY-MM-DD, the local date of the meeting. */
  heldOn: string;
}): AuditBody<'topic.meeting_marked'> {
  return {
    action: 'topic.meeting_marked',
    subject: { type: 'topic', id: input.topicId },
    before: null,
    after: {
      topic_id: input.topicId,
      submission_id: input.submissionId,
      mark_id: input.markId,
      held_on: input.heldOn,
      topic_revision: input.topicRevision,
    },
  };
}

/** What the decision form showed of the assessment (tema.decisions.assessment_seen). */
export interface AssessmentSeenBody {
  mode: 'ai' | 'not_ai_assessed';
  scoreId: string | null;
  band: string | null;
  flags: readonly string[];
}

export type DecisionKind = 'take' | 'rework' | 'reject' | 'escalate';

/** A position of a topic: its stage code, state and whether an escalation is open. */
export interface TopicPositionBody {
  stage: string;
  state: 'active' | 'returned' | 'rejected';
  escalated: boolean;
}

const DECISION_ACTION = {
  take: 'topic.taken',
  rework: 'topic.returned',
  reject: 'topic.rejected',
  escalate: 'topic.escalated',
} as const;

/**
 * A decision on a topic (take → topic.taken, rework → topic.returned, reject → topic.rejected, escalate →
 * topic.escalated): IDs, codes and the position before and after. A rejection adds its dictionary reason,
 * an escalation its ID and due time. The comment is referred to by its content text ID only.
 */
export function topicDecisionBody(input: {
  kind: DecisionKind;
  topicId: string;
  submissionId: string;
  decisionId: string;
  declarationId: string;
  commentTextId: string | null;
  seen: AssessmentSeenBody;
  from: TopicPositionBody;
  to: TopicPositionBody;
  revision: number;
  rejectionReasonId?: string | null;
  escalationId?: string | null;
  dueAt?: Date | string | null;
}): AuditBody<'topic.taken' | 'topic.returned' | 'topic.rejected' | 'topic.escalated'> {
  const after: Record<string, JsonValue> = {
    topic_id: input.topicId,
    submission_id: input.submissionId,
    decision_id: input.decisionId,
    declaration_id: input.declarationId,
    comment_text_id: input.commentTextId,
    seen_mode: input.seen.mode,
    seen_score_id: input.seen.scoreId,
    seen_band: input.seen.band,
    seen_flags: [...input.seen.flags],
    to_stage: input.to.stage,
    state: input.to.state,
    escalated: input.to.escalated,
    revision: input.revision,
  };
  if (input.kind === 'reject') after.rejection_reason_id = input.rejectionReasonId ?? null;
  if (input.kind === 'escalate') {
    after.escalation_id = input.escalationId ?? null;
    after.due_at = iso(input.dueAt ?? null);
  }
  return {
    action: DECISION_ACTION[input.kind],
    subject: { type: 'topic', id: input.topicId },
    before: { stage: input.from.stage, state: input.from.state, escalated: input.from.escalated },
    after,
  };
}

/** A decision of the top executive closed the open escalation (`resolution`: the decision's kind). */
export function escalationResolvedBody(input: {
  escalationId: string;
  topicId: string;
  submissionId: string;
  decisionId: string;
  resolution: 'take' | 'rework' | 'reject';
}): AuditBody<'topic.escalation_resolved'> {
  return {
    action: 'topic.escalation_resolved',
    subject: { type: 'escalation', id: input.escalationId },
    before: { status: 'open' },
    after: {
      topic_id: input.topicId,
      submission_id: input.submissionId,
      escalation_id: input.escalationId,
      decision_id: input.decisionId,
      resolution: input.resolution,
      status: 'resolved',
    },
  };
}

/**
 * The author resubmitted a topic returned for rework: the new card version, whether the changed company
 * sends it back to routing (`rerouting_required`), and the position and company before and after.
 */
export function topicResubmittedBody(input: {
  topicId: string;
  submissionId: string;
  cardVersionId: string;
  cardVersion: number;
  reroutingRequired: boolean;
  before: { stage: string; state: 'returned'; companyId: string; cardVersionId: string };
  companyId: string;
  toStage: string;
  revision: number;
}): AuditBody<'topic.resubmitted'> {
  return {
    action: 'topic.resubmitted',
    subject: { type: 'topic', id: input.topicId },
    before: {
      stage: input.before.stage,
      state: input.before.state,
      company_id: input.before.companyId,
      card_version_id: input.before.cardVersionId,
    },
    after: {
      topic_id: input.topicId,
      submission_id: input.submissionId,
      card_version_id: input.cardVersionId,
      card_version: input.cardVersion,
      rerouting_required: input.reroutingRequired,
      company_id: input.companyId,
      to_stage: input.toStage,
      state: 'active',
      revision: input.revision,
    },
  };
}

/**
 * The author opened a submission (§B.1): its level, whether it is manual-only (C2, or no AI choice),
 * the interface locale it was written from and the settings version in force (null: none stored).
 */
export function submissionCreatedBody(input: {
  submissionId: string;
  confidentiality: 1 | 2;
  manualOnly: boolean;
  inputLocale: string;
  settingsVersionId: string | null;
}): AuditBody<'submission.created'> {
  return {
    action: 'submission.created',
    subject: { type: 'submission', id: input.submissionId },
    before: null,
    after: {
      submission_id: input.submissionId,
      confidentiality: input.confidentiality,
      manual_only: input.manualOnly,
      input_locale: input.inputLocale,
      settings_version_id: input.settingsVersionId,
    },
  };
}

/** The author's typed text was stored as segments: their number only, never the text. */
export function submissionTextAddedBody(input: {
  submissionId: string;
  segmentCount: number;
}): AuditBody<'submission.text_added'> {
  return {
    action: 'submission.text_added',
    subject: { type: 'submission', id: input.submissionId },
    before: null,
    after: { submission_id: input.submissionId, segment_count: input.segmentCount },
  };
}

interface CardDraftBodyInput {
  submissionId: string;
  cardDraftId: string;
  revision: number;
  /** `fallback`: a rule draft written because no model drafted it (always so until slice 1.6). */
  fallback: boolean;
  /** The model call that drafted it (slice 1.6); null for rules and the author. */
  callId: string | null;
  language: string | null;
  languageSource: 'detected' | 'author' | null;
}

function cardDraftAfter(
  input: CardDraftBodyInput,
  origin: 'rules' | 'ai' | 'author',
): Record<string, JsonValue> {
  return {
    submission_id: input.submissionId,
    card_draft_id: input.cardDraftId,
    revision: input.revision,
    origin,
    fallback: input.fallback,
    call_id: input.callId,
    language: input.language,
    language_source: input.languageSource,
  };
}

/** A draft of the card was written by the rules (or, from slice 1.6, a model): its revision and language. */
export function cardDraftedBody(
  input: CardDraftBodyInput & { origin: 'rules' | 'ai' },
): AuditBody<'card.drafted'> {
  return {
    action: 'card.drafted',
    subject: { type: 'submission', id: input.submissionId },
    before: null,
    after: cardDraftAfter(input, input.origin),
  };
}

/** The structured values of a card draft an edit records; the free-text fields never enter the log. */
export interface CardEditValues {
  /** Minor units as a decimal string. */
  amount_minor?: string | null;
  currency?: string | null;
  proposed_company_id?: string | null;
  timeline_date?: string | null;
}

function cardEditValues(fields: CardEditValues): Record<string, JsonValue> {
  return {
    amount_minor: fields.amount_minor ?? null,
    currency: fields.currency ?? null,
    proposed_company_id: fields.proposed_company_id ?? null,
    timeline_date: fields.timeline_date ?? null,
  };
}

/**
 * The author edited the card: a new revision of origin `author` (entry version 2). `before` is the
 * revision edited with its language and structured values, `after` the new one with its own: amount
 * (minor units as a string), currency, proposed company and date. Never the free-text fields.
 */
export function cardEditedBody(
  input: CardDraftBodyInput & {
    fields: CardEditValues;
    previous: {
      cardDraftId: string;
      revision: number;
      language: string | null;
      languageSource: 'detected' | 'author' | null;
      fields: CardEditValues;
    };
  },
): AuditBody<'card.edited'> {
  return {
    action: 'card.edited',
    subject: { type: 'submission', id: input.submissionId },
    before: {
      card_draft_id: input.previous.cardDraftId,
      revision: input.previous.revision,
      language: input.previous.language,
      language_source: input.previous.languageSource,
      ...cardEditValues(input.previous.fields),
    },
    after: { ...cardDraftAfter(input, 'author'), ...cardEditValues(input.fields) },
  };
}

interface ClarificationBodyInput {
  submissionId: string;
  questionId: string;
  /** The card field the question is about. */
  field: string;
  chosenBy: 'rules' | 'ai';
  ordinal: number;
}

function clarificationAfter(input: ClarificationBodyInput): Record<string, JsonValue> {
  return {
    submission_id: input.submissionId,
    question_id: input.questionId,
    field: input.field,
    chosen_by: input.chosenBy,
    ordinal: input.ordinal,
  };
}

/** A clarifying question was asked: its field, who chose it and its number. The question is a catalog key. */
export function clarificationAskedBody(input: ClarificationBodyInput): AuditBody<'clarification.asked'> {
  return {
    action: 'clarification.asked',
    subject: { type: 'submission', id: input.submissionId },
    before: null,
    after: clarificationAfter(input),
  };
}

/** The author answered a clarifying question; the answer is a segment, never in the log. */
export function clarificationAnsweredBody(
  input: ClarificationBodyInput,
): AuditBody<'clarification.answered'> {
  return {
    action: 'clarification.answered',
    subject: { type: 'submission', id: input.submissionId },
    before: null,
    after: clarificationAfter(input),
  };
}

/** The submission is ready for the author's confirmation: the state before and after. */
/** The typed text is in: the submission moved from draft to processing (the rules draft the card next). */
export function submissionProcessingStartedBody(input: {
  submissionId: string;
}): AuditBody<'submission.processing_started'> {
  return {
    action: 'submission.processing_started',
    subject: { type: 'submission', id: input.submissionId },
    before: { state: 'draft' },
    after: { submission_id: input.submissionId, state: 'processing' },
  };
}

/** Clarifying questions were asked: the submission moved from processing to awaiting_clarification. */
export function submissionClarificationRequestedBody(input: {
  submissionId: string;
}): AuditBody<'submission.clarification_requested'> {
  return {
    action: 'submission.clarification_requested',
    subject: { type: 'submission', id: input.submissionId },
    before: { state: 'processing' },
    after: { submission_id: input.submissionId, state: 'awaiting_clarification' },
  };
}

export function submissionReadyBody(input: {
  submissionId: string;
  before: string;
}): AuditBody<'submission.ready_for_confirmation'> {
  return {
    action: 'submission.ready_for_confirmation',
    subject: { type: 'submission', id: input.submissionId },
    before: { state: input.before },
    after: { submission_id: input.submissionId, state: 'awaiting_confirmation' },
  };
}
