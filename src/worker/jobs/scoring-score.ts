import { liveConsentsIn } from '@/modules/access';
import { getAiSwitches } from '@/modules/config';
import { prefill } from '@/modules/intake';
import { type AiConsentState, type AiRoute, consentsFrom, decideAiRoute, switchesFor } from '@/modules/llm';
import { assessManual } from '@/modules/pipeline';
import { proposeRouting } from '@/modules/routing';
import type { Tx } from '@/platform/db';
import { resolveDeployment } from '@/platform/deployment';
import type { JobPayload } from '@/platform/jobs';
import type { AssessmentReason } from '@/platform/schema';
import type { PipelineJobContext, PipelineJobDefinition } from './pipeline-jobs';

// scoring.score in slice 1.3 (docs/plans/stage-1.md slice 1.3, §G.4): no model is called yet, so every
// topic is marked "Not AI-assessed", in one transaction on the pipeline handle (tema_worker): the topic's
// next revision, its `assess` transition and the audit entry topic.assessed as the system. The reason is
// the live one, read in the job's own transaction (slice 1.3 review: it was always `settings_off`): the
// author's AI choice now (tema.live_consents), the author's choice at submission (manual-only), the level,
// and the AI switches now (tema.ai_switches()), put through the one AI-route function as the scoring task
// would be (assessmentReasonFor). Slice 1.6/1.7 replaces the body with the scoring path; its failure path
// ends the same way with reason `ai_unavailable`. A redelivered job finds the topic past the revision and
// does nothing.
//
// Slice 1.4: in the same transaction, the routing module proposes where the topic should go
// (routing.proposed as the system) when it waits in the routing queue with no proposal for its current
// revision: after registration, and after a resubmission that changed the company. The dictionary match
// of the intake module is passed in here, the composition root (routing may not import intake).

/** The scoring task's route inputs that do not come from the database (slice 1.3 has no model at all). */
const NO_MODEL = { replay: false, selfHosted: false, foreign: false, evalGate: false } as const;

/**
 * Why a topic is not AI-assessed, first match wins:
 * 1. the author's live AI choice: withdrawn → `consent_withdrawn`, refused → `author_choice`, none →
 *    `no_ai_consent`;
 * 2. the submission was manual-only by the author's choice at level 1 (AI refused or withdrawn then,
 *    granted since) → `author_choice`;
 * 3. the route of the scoring task with the live values: switched off → `settings_off`; C2 → `level`;
 * 4. anything else (the route would run a model, but none exists in this slice) → `ai_unavailable`.
 */
export function assessmentReasonFor(input: {
  aiProcessing: AiConsentState;
  level: 1 | 2;
  submissionManualOnly: boolean;
  route: AiRoute;
}): AssessmentReason {
  if (input.aiProcessing === 'withdrawn') return 'consent_withdrawn';
  if (input.aiProcessing === 'refused') return 'author_choice';
  if (input.aiProcessing === 'none') return 'no_ai_consent';
  if (input.submissionManualOnly && input.level === 1) return 'author_choice';
  if (input.route.kind === 'off') {
    if (input.route.reason === 'settings_off' || input.route.reason === 'task_off') return 'settings_off';
    if (input.route.reason === 'level') return 'level';
  }
  return 'ai_unavailable';
}

/** The live reason for the topic, read in `tx`; null when the topic does not exist. */
async function liveReason(tx: Tx, topicId: string): Promise<AssessmentReason | null> {
  const topic = await tx
    .selectFrom('tema.topics as t')
    .innerJoin('tema.submissions as s', 's.id', 't.submission_id')
    .select(['t.author_id', 't.confidentiality', 's.manual_only'])
    .where('t.id', '=', topicId)
    .executeTakeFirst();
  if (!topic) return null;
  const live = await liveConsentsIn(tx, topic.author_id);
  const switches = await getAiSwitches(tx);
  const consents = consentsFrom({
    ai_processing: live.aiProcessing,
    cross_border_transfer: live.crossBorderTransfer,
  });
  const level = topic.confidentiality === 2 ? 2 : 1;
  const route = decideAiRoute({
    task: 'criterion_scoring',
    level,
    manualOnly: false,
    consents,
    switches: switchesFor('criterion_scoring', {
      ai_enabled: switches.aiEnabled,
      foreign_enabled: switches.foreignPathEnabled,
      machine_translation_enabled: switches.machineTranslationEnabled,
      tasks: switches.tasks,
    }),
    deployment: resolveDeployment(process.env).deployment ?? 'production',
    available: NO_MODEL,
  });
  return assessmentReasonFor({
    aiProcessing: consents.aiProcessing,
    level,
    submissionManualOnly: topic.manual_only,
    route,
  });
}

export async function runScoringScore(
  payload: JobPayload<'scoring.score'>,
  ctx: PipelineJobContext,
): Promise<object> {
  const result = await ctx.db.transaction().execute(async (tx) => {
    const reason = await liveReason(tx, payload.topic_id);
    if (reason === null) {
      return {
        assessed: { status: 'skipped' as const, topicId: payload.topic_id, why: 'not_found' as const },
        reason,
      };
    }
    const assessed = await assessManual(tx, {
      topicId: payload.topic_id,
      expectedRevision: payload.revision,
      reason,
    });
    const proposal = await proposeRouting(tx, {
      topicId: payload.topic_id,
      matcher: prefill.matchDictionary,
    });
    return { assessed, reason, proposal };
  });
  ctx.log.info(
    {
      topicId: result.assessed.topicId,
      status: result.assessed.status,
      reason: result.reason,
      proposal: result.proposal?.status ?? null,
    },
    'scoring.score: not AI-assessed',
  );
  return result.assessed;
}

export const scoringScoreJob: PipelineJobDefinition<'scoring.score'> = {
  name: 'scoring.score',
  run: runScoringScore,
};
