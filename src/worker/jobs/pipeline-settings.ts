import type { Queue } from 'pg-boss';
import type { QueueName } from '@/platform/jobs';

// Technical defaults of the pipeline queues and of the outbox dispatcher (docs/plans/stage-1.md §E.1,
// §E.2). These are engineering limits, not business rules, tuned from the benches of the slices that
// add the handlers. Where §E.2 derives a timeout from a bench that has not run yet (scan, parse,
// transcribe, re-scan), the queue keeps pg-boss's default of 15 minutes until that slice sets it.

/** Milliseconds between polls of the outbox when no notification arrives. */
export const DISPATCH_POLL_MS = 2000;
/** Rows handed to pg-boss per dispatcher transaction. */
export const DISPATCH_BATCH_SIZE = 50;
/** Connections of the worker's pipeline pool (tema_worker). */
export const PIPELINE_POOL_MAX = 4;
/** Pause before the dispatcher listens again after its notification connection drops. */
export const DISPATCH_RELISTEN_MS = 5000;

/** Suffix of each queue's dead-letter queue (pg-boss `deadLetter`; §E.2). */
export const DEAD_LETTER_SUFFIX = '.dead';

export function deadLetterQueue(queue: QueueName): string {
  return `${queue}${DEAD_LETTER_SUFFIX}`;
}

type PipelineQueueOptions = Omit<Queue, 'name' | 'deadLetter'>;

/** Retries and timeouts per queue (§E.2). Every queue gets its `<name>.dead` dead-letter queue. */
export const PIPELINE_QUEUE_OPTIONS = {
  'intake.scan': { retryLimit: 3, retryBackoff: true },
  'intake.parse': { retryLimit: 2 },
  'intake.transcribe': { retryLimit: 2 },
  'intake.draft_card': { retryLimit: 2, expireInSeconds: 120 },
  'scoring.score': { retryLimit: 2, expireInSeconds: 300 },
  'duplicates.search': { retryLimit: 2, expireInSeconds: 60 },
  'content.translate': { retryLimit: 2, expireInSeconds: 60 },
  'attachments.rescan': { retryLimit: 3 },
  'retention.sweep': { retryLimit: 3, expireInSeconds: 600 },
  'storage.orphan_sweep': { retryLimit: 3, expireInSeconds: 600 },
  'llm.ledger_reconcile': { retryLimit: 3, expireInSeconds: 60 },
} as const satisfies Record<QueueName, PipelineQueueOptions>;
