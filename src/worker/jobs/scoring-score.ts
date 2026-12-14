import { assessManual } from '@/modules/pipeline';
import type { JobPayload } from '@/platform/jobs';
import type { PipelineJobContext, PipelineJobDefinition } from './pipeline-jobs';

// scoring.score in slice 1.3 (docs/plans/stage-1.md slice 1.3, §G.4): no model is called yet, so every
// topic is marked "Not AI-assessed" with reason `settings_off`, in one transaction on the pipeline handle
// (tema_worker): the topic's next revision, its `assess` transition and the audit entry topic.assessed
// as the system. Slice 1.6/1.7 replaces the body with the scoring path; its failure path ends the same
// way with reason `ai_unavailable`. A redelivered job finds the topic past the revision and does nothing.

export async function runScoringScore(
  payload: JobPayload<'scoring.score'>,
  ctx: PipelineJobContext,
): Promise<object> {
  const result = await ctx.db.transaction().execute((tx) =>
    assessManual(tx, {
      topicId: payload.topic_id,
      expectedRevision: payload.revision,
      reason: 'settings_off',
    }),
  );
  ctx.log.info({ topicId: result.topicId, status: result.status }, 'scoring.score: not AI-assessed');
  return result;
}

export const scoringScoreJob: PipelineJobDefinition<'scoring.score'> = {
  name: 'scoring.score',
  run: runScoringScore,
};
