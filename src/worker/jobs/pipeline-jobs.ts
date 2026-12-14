import type { Logger } from 'pino';
import type { Clock } from '@/platform/clock';
import type { Db } from '@/platform/db';
import type { JobPayload, JobQueue, QueueName } from '@/platform/jobs';
import { scoringScoreJob } from './scoring-score';

// Registry of the pipeline jobs (docs/plans/stage-1.md §E.1, §E.2). Each handler runs on the pipeline
// handle, the tema_worker role: it reads and writes only what that role's policies allow and writes
// its audit entries as the system. A handler that enqueues a follow-up job does so through `jobs`
// (the outbox) in its own transaction. Handlers are plain functions that tests call directly.
//
// Slice 1.1 laid the rails; the handlers arrive with the slices that need them. Slice 1.3: scoring.score
// marks every new topic "Not AI-assessed" (scoring-score.ts).

export interface PipelineJobContext {
  /** Pipeline handle: tema_worker, never tema_app. */
  db: Db;
  jobs: JobQueue;
  clock: Clock;
  log: Logger;
  jobId: string;
  signal: AbortSignal;
}

export interface PipelineJobDefinition<Q extends QueueName = QueueName> {
  name: Q;
  run(payload: JobPayload<Q>, ctx: PipelineJobContext): Promise<object>;
}

export const PIPELINE_JOBS: readonly PipelineJobDefinition[] = [scoringScoreJob as PipelineJobDefinition];
