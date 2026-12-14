import type { Actor } from '@/modules/access';
import { getEffectiveCalendar, getEffectiveSettings } from '@/modules/config';
import type { Clock } from '@/platform/clock';
import { systemClock } from '@/platform/clock';
import { type Db, type Tx, withActor } from '@/platform/db';
import { type AssessmentSeen, type DecisionDeclaration, type DecisionResult, decideIn } from './decisions';
import { requireTopicRow } from './topic-row';

// Escalation to the top executive (docs/plans/stage-1.md slice 1.4; §B.2): a curator escalates a topic
// with a curator decision open to them; the topic keeps its stage and is marked escalated, and only the
// top executive decides on it until one of their decisions (decideTopic: take, rework or reject) closes
// the escalation (topic.escalation_resolved).
//
// The due time is the escalation response deadline of the settings in force for the topic's company
// (`deadlines.escalationResponse`, "draft — to be approved" until approved), counted on the work calendar
// in force (working days skip weekends and days off). With no calendar stored there is nothing to count
// working days against, so the escalation has no due time (null) until one is. The comment is optional.

/**
 * The time the top executive should have answered an escalation raised now on a topic of `companyId`, or
 * null when no work calendar is stored. Read in the actor's transaction.
 */
export async function escalationDueAt(
  tx: Tx,
  companyId: string,
  clock: Clock = systemClock,
): Promise<Date | null> {
  const settings = await getEffectiveSettings(tx, { companyId });
  const deadline = settings.content.deadlines?.escalationResponse;
  if (!deadline) return null;
  const calendar = await getEffectiveCalendar(tx);
  if (!calendar) return null;
  return calendar.calendar.add(clock.now(), deadline);
}

export interface EscalateTopicInput {
  topicId: string;
  /** The topic revision the decision form showed. */
  expectedRevision: number;
  declaration: DecisionDeclaration;
  assessmentSeen: AssessmentSeen;
  /** The curator's own words to the top executive; optional. */
  comment?: string | null;
}

/**
 * The curator escalates the topic to the top executive (see the file comment). Audit topic.escalated on
 * the topic's current company chain, with the escalation ID and due time. Errors as decideTopic.
 */
export async function escalateTopic(
  db: Db,
  actor: Actor,
  input: EscalateTopicInput,
  clock: Clock = systemClock,
): Promise<DecisionResult> {
  return withActor(db, { userId: actor.userId, requestId: actor.requestId }, async (tx) => {
    const t = await requireTopicRow(tx, input.topicId);
    return decideIn(tx, actor, t, {
      kind: 'escalate',
      expectedRevision: input.expectedRevision,
      declaration: input.declaration,
      assessmentSeen: input.assessmentSeen,
      comment: input.comment ?? null,
      dueAt: await escalationDueAt(tx, t.companyId, clock),
    });
  });
}
