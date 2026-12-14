import { appendAudit, topicAssessedBody } from '@/modules/audit';
import type { Tx } from '@/platform/db';
import type { AssessmentReason } from '@/platform/schema';
import { transitionTarget } from './state-machine';

// "Not AI-assessed" (docs/plans/stage-1.md §B.2 `assess`, §G.4). The system ends a topic's pending
// assessment without a score: the topic moves from `new` to `scored` with assessment mode
// `not_ai_assessed` and its reason, the next revision, its `assess` transition (role system) and the
// audit entry topic.assessed, all in the caller's transaction. The scoring job runs it as tema_worker
// (src/worker/jobs/scoring-score.ts); in slice 1.3 no model is called, so the reason is `settings_off`.
// A score is advice: this changes the assessment only and never routes, accepts or rejects anything.
//
// Idempotent: a redelivered job finds the topic past the expected revision, or no longer pending, and
// changes nothing.

export interface AssessManualInput {
  topicId: string;
  /** The revision the job was enqueued for; the topic must still be at it. */
  expectedRevision: number;
  reason: AssessmentReason;
}

export type AssessManualResult =
  | { status: 'assessed'; topicId: string; revision: number; toStage: 'scored' }
  | { status: 'skipped'; topicId: string; why: 'not_found' | 'revision_moved' | 'not_pending' | 'not_new' };

/** Marks the topic "Not AI-assessed" with `reason`, in the caller's transaction (no actor: the system). */
export async function assessManual(tx: Tx, input: AssessManualInput): Promise<AssessManualResult> {
  const topic = await tx
    .selectFrom('tema.topics as t')
    .innerJoin('tema.stages as s', 's.id', 't.stage_id')
    .select([
      't.id',
      't.submission_id',
      't.company_id',
      't.revision',
      't.state',
      't.assessment_mode',
      's.code as stage',
    ])
    .where('t.id', '=', input.topicId)
    .forUpdate('t')
    .executeTakeFirst();
  if (!topic) return { status: 'skipped', topicId: input.topicId, why: 'not_found' };
  if (topic.revision !== input.expectedRevision) {
    return { status: 'skipped', topicId: input.topicId, why: 'revision_moved' };
  }
  if (topic.assessment_mode !== 'pending') {
    return { status: 'skipped', topicId: input.topicId, why: 'not_pending' };
  }
  // A pending topic has had no transition since registration: no escalation is open.
  const toStage = transitionTarget('assess', topic.stage, topic.state, false, 'system');
  if (toStage !== 'scored') return { status: 'skipped', topicId: input.topicId, why: 'not_new' };

  const scored = await tx
    .selectFrom('tema.stages')
    .select('id')
    .where('code', '=', 'scored')
    .where('system', '=', true)
    .executeTakeFirstOrThrow();
  const revision = topic.revision + 1;
  await tx
    .updateTable('tema.topics')
    .set({
      stage_id: scored.id,
      assessment_mode: 'not_ai_assessed',
      assessment_reason: input.reason,
      revision,
    })
    .where('id', '=', topic.id)
    .where('revision', '=', topic.revision)
    .execute();
  await tx
    .insertInto('tema.stage_transitions')
    .values({ topic_id: topic.id, revision, action: 'assess', actor_role: 'system' })
    .execute();
  await appendAudit(tx, {
    companyId: topic.company_id,
    ...topicAssessedBody({
      topicId: topic.id,
      submissionId: topic.submission_id,
      mode: 'not_ai_assessed',
      reason: input.reason,
      scoreId: null,
      toStage,
      revision,
    }),
    actor: { id: null, role: 'system' },
  });
  return { status: 'assessed', topicId: topic.id, revision, toStage };
}
