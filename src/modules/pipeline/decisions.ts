import { z } from 'zod';
import { type Action, type Actor, authorize, can } from '@/modules/access';
import { appendAudit, escalationResolvedBody, topicDecisionBody } from '@/modules/audit';
import { hasWords, replyLanguage, writeOriginal } from '@/modules/content';
import { type Db, sql, type Tx, withActor } from '@/platform/db';
import { ConflictError, DomainError } from '@/platform/errors';
import { uuidv7 } from '@/platform/ids';
import type { AssessmentMode, DeciderRole, DecisionKind, TopicState } from '@/platform/schema';
import { declareIn } from './conflicts';
import { transitionTarget } from './state-machine';
import { mapTopicError } from './topic-errors';
import { positionOf, requireTopicRow, staffResource, type TopicRow, UUID_RE } from './topic-row';

// Decisions on a topic (docs/plans/stage-1.md slice 1.4 "Rules"; §B.1, §B.2): a curator takes the topic
// to department review, returns it for rework or rejects it, or escalates it to the top executive; on an
// escalated topic the top executive takes, returns or rejects it, which resolves the escalation.
// - The policy first (topic.decide; topic.escalate for an escalation) in the decider role the state
//   machine leaves a decision to in the topic's position, then tema.decide_topic, which locks the topic,
//   checks the revision the decider saw (TT025) and the guard (TK001-TK010).
// - A decision needs the decider's own declaration for the same topic and revision (the conflict step,
//   conflicts.ts). The form sends the declaration it made; when it sends none, the decision form's own
//   "I have no conflict of interest" statement is written as a declaration in the same transaction
//   (`noConflict: true`), audited as conflict.declared. Without either the decision is refused.
// - A rejection always has a dictionary reason that is active and visible to the author, and a comment;
//   a return for rework has a comment. The comment is the decider's own words, stored as the decision's
//   original text (owner decision, field comment) before the decision that names it; the audit entry and
//   the logs carry its text ID only.
// - `assessmentSeen` is what the decision form showed: the score ID, band and flags, or mode
//   not_ai_assessed with no score. It must be the topic's assessment mode (TK010).
// - Audit on the topic's current company chain, in the decider role: topic.taken, topic.returned,
//   topic.rejected (with the reason ID) or topic.escalated (with the escalation ID and due time), and
//   topic.escalation_resolved when the decision closed an escalation; all in the decision's transaction.

/** What the decision form showed of the assessment: a score, or "Not AI-assessed". */
export interface AssessmentSeen {
  mode: AssessmentMode;
  /** The score shown; null when not AI-assessed. */
  scoreId: string | null;
  /** The band code shown; null when not AI-assessed. */
  band: string | null;
  /** The flag codes shown. */
  flags: readonly string[];
}

const assessmentSeenSchema = z
  .strictObject({
    mode: z.enum(['ai', 'not_ai_assessed']),
    scoreId: z.string().regex(UUID_RE).nullable(),
    band: z
      .string()
      .regex(/^[a-z][a-z0-9_]{0,40}$/)
      .nullable(),
    flags: z.array(z.string().regex(/^[a-z][a-z0-9_.]{0,62}$/)).max(50),
  })
  .refine((s) => (s.mode === 'ai' ? s.scoreId !== null : s.scoreId === null && s.band === null));

/** The decision's link to the conflict step: a declaration made there, or the form's own statement. */
export type DecisionDeclaration = { declarationId: string } | { noConflict: true };

const DECIDER_ROLES: readonly DeciderRole[] = ['curator', 'top_executive'];

/**
 * The decider role for `kind` on the topic: the relation allows it in that role (topic.decide, or
 * topic.escalate for an escalation) and the state machine leaves that role the move. ForbiddenError when
 * no role allows the action; errors.decision.not_open when one does but the position leaves none the move.
 */
export function decisionRoleFor(actor: Actor, t: TopicRow, kind: DecisionKind): DeciderRole {
  const action: Action = kind === 'escalate' ? 'topic.escalate' : 'topic.decide';
  const resource = staffResource(t);
  const p = positionOf(t);
  for (const role of DECIDER_ROLES) {
    const inRole = { ...actor, roles: actor.roles.filter((r) => r.role === role) };
    if (
      can(inRole, action, resource) &&
      transitionTarget(kind, p.stage, p.state, p.escalated, role) !== null
    ) {
      return role;
    }
  }
  authorize(actor, action, resource);
  throw new DomainError('errors.decision.not_open');
}

export interface DecisionResult {
  decisionId: string;
  declarationId: string;
  kind: DecisionKind;
  role: DeciderRole;
  /** The topic's revision after the decision. */
  revision: number;
  toStage: string;
  toState: TopicState;
  /** The escalation the decision opened (escalate). */
  escalationId: string | null;
  /** The escalation the decision closed (a top executive's decision). */
  resolvedEscalationId: string | null;
}

export interface DecideInCore {
  kind: DecisionKind;
  /** The topic revision the decider saw. */
  expectedRevision: number;
  declaration: DecisionDeclaration;
  assessmentSeen: AssessmentSeen;
  reasonId?: string | null;
  comment?: string | null;
  /** Escalation only: when the top executive should have answered (escalations.ts), or null. */
  dueAt?: Date | null;
}

/**
 * A decision in the caller's transaction (bound to the actor), with its declaration when the form made
 * it, its comment and its audit entries. Used by decideTopic and escalateTopic.
 */
export async function decideIn(
  tx: Tx,
  actor: Actor,
  t: TopicRow,
  input: DecideInCore,
): Promise<DecisionResult> {
  if (t.authorId === actor.userId) throw new DomainError('errors.not_found');
  if (t.revision !== input.expectedRevision) throw new ConflictError();
  const parsed = assessmentSeenSchema.safeParse(input.assessmentSeen);
  if (!parsed.success) throw new DomainError('errors.validation');
  const seen = parsed.data;
  if (seen.mode !== t.assessmentMode) throw new ConflictError('errors.decision.assessment_changed');
  const role = decisionRoleFor(actor, t, input.kind);
  // A comment says something: a letter or a digit, not only white space or invisible characters such as
  // U+200B (hasWords; the database refuses the others too, CHECK content_texts_words).
  const comment = typeof input.comment === 'string' && hasWords(input.comment) ? input.comment : null;
  if ((input.kind === 'reject' || input.kind === 'rework') && comment === null) {
    throw new DomainError('errors.field.required', { field: 'comment' });
  }
  const reasonId = input.kind === 'reject' ? (input.reasonId ?? null) : null;
  if (input.kind === 'reject' && (reasonId === null || !UUID_RE.test(reasonId))) {
    throw new DomainError('errors.field.required', { field: 'reason' });
  }
  if (input.kind !== 'reject' && input.reasonId) throw new DomainError('errors.validation');

  let declarationId: string;
  if ('declarationId' in input.declaration) {
    if (!UUID_RE.test(input.declaration.declarationId))
      throw new DomainError('errors.decision.declaration_required');
    declarationId = input.declaration.declarationId;
  } else if (input.declaration.noConflict === true) {
    declarationId = (await declareIn(tx, actor, t, { hasConflict: false, relation: 'none' })).declarationId;
  } else {
    throw new DomainError('errors.decision.declaration_required');
  }

  const decisionId = uuidv7();
  const commentTextId = comment
    ? (
        await writeOriginal(tx, {
          ownerType: 'decision',
          ownerId: decisionId,
          field: 'comment',
          locale: replyLanguage(comment, actor.locale),
          text: comment,
        })
      ).id
    : null;
  const dbSeen = { score_id: seen.scoreId, band: seen.band, flags: seen.flags, mode: seen.mode };
  const dueAt = input.kind === 'escalate' ? (input.dueAt ?? null) : null;
  let row: {
    decision_id: string;
    escalation_id: string | null;
    resolved_escalation_id: string | null;
    revision: number;
    to_stage: string;
    to_state: TopicState;
  };
  try {
    const { rows } = await sql<typeof row>`
      select * from tema.decide_topic(${t.topicId}::uuid, ${t.revision}::int, ${decisionId}::uuid,
                                      ${declarationId}::uuid, ${input.kind}, ${role}, ${reasonId}::uuid,
                                      ${commentTextId}::uuid, ${JSON.stringify(dbSeen)}::jsonb,
                                      ${dueAt}::timestamptz)`.execute(tx);
    row = rows[0] as typeof row;
  } catch (error) {
    mapTopicError(error, input.kind === 'escalate' ? 'topic.escalate' : 'topic.decide');
  }

  const from = positionOf(t);
  const toEscalated = input.kind === 'escalate';
  await appendAudit(tx, {
    companyId: t.companyId,
    ...topicDecisionBody({
      kind: input.kind,
      topicId: t.topicId,
      submissionId: t.submissionId,
      decisionId,
      declarationId,
      commentTextId,
      seen,
      from,
      to: { stage: row.to_stage, state: row.to_state, escalated: toEscalated },
      revision: row.revision,
      rejectionReasonId: reasonId,
      escalationId: row.escalation_id,
      dueAt,
    }),
    actor: { id: actor.userId, role },
    requestId: actor.requestId ?? null,
  });
  if (row.resolved_escalation_id !== null && input.kind !== 'escalate') {
    await appendAudit(tx, {
      companyId: t.companyId,
      ...escalationResolvedBody({
        escalationId: row.resolved_escalation_id,
        topicId: t.topicId,
        submissionId: t.submissionId,
        decisionId,
        resolution: input.kind,
      }),
      actor: { id: actor.userId, role },
      requestId: actor.requestId ?? null,
    });
  }
  return {
    decisionId,
    declarationId,
    kind: input.kind,
    role,
    revision: row.revision,
    toStage: row.to_stage,
    toState: row.to_state,
    escalationId: row.escalation_id,
    resolvedEscalationId: row.resolved_escalation_id,
  };
}

export interface DecideTopicInput {
  topicId: string;
  /** The topic revision the decision form showed. */
  expectedRevision: number;
  kind: 'take' | 'rework' | 'reject';
  /** The declaration made at the conflict step, or the form's own "no conflict" statement. */
  declaration: DecisionDeclaration;
  /** What the form showed of the assessment. */
  assessmentSeen: AssessmentSeen;
  /** Rejection only: an active reason visible to the author, of the topic's company or above. */
  reasonId?: string | null;
  /** Required for rework and reject: the decider's own words to the author. */
  comment?: string | null;
}

/**
 * Take, return for rework or reject a topic (see the file comment). Errors: errors.not_found,
 * errors.conflict.stale_revision, ForbiddenError, errors.decision.not_open, errors.decision.declaration_required,
 * errors.decision.conflict_declared, errors.decision.reason_not_allowed, errors.decision.assessment_changed,
 * errors.field.required (field comment or reason), errors.field.too_long (field comment), errors.validation.
 */
export async function decideTopic(db: Db, actor: Actor, input: DecideTopicInput): Promise<DecisionResult> {
  if (!['take', 'rework', 'reject'].includes(input.kind)) throw new DomainError('errors.validation');
  return withActor(db, { userId: actor.userId, requestId: actor.requestId }, async (tx) => {
    const t = await requireTopicRow(tx, input.topicId);
    return decideIn(tx, actor, t, {
      kind: input.kind,
      expectedRevision: input.expectedRevision,
      declaration: input.declaration,
      assessmentSeen: input.assessmentSeen,
      reasonId: input.reasonId ?? null,
      comment: input.comment ?? null,
    });
  });
}
