import type { Logger } from 'pino';
import type { Witness } from '@/modules/audit';
import type { Clock } from '@/platform/clock';
import type { Db } from '@/platform/db';
import { runAuditCheckpoint } from './audit-checkpoint';
import { runAuditVerify } from './audit-verify';
import { AUDIT_QUEUE_OPTIONS } from './settings';

// Registry of the worker's jobs. Each job is a pg-boss queue of the same name; its handler is a plain
// function that tests call directly. Job payloads carry how the run was triggered, nothing else.

export const JOB_NAMES = ['audit.checkpoint', 'audit.verify'] as const;
export type JobName = (typeof JOB_NAMES)[number];

/** Payload of every job: why it runs. */
export interface JobData {
  trigger: 'schedule' | 'run-now';
}

/** What a job handler gets besides its payload. */
export interface JobContext {
  /** Application role (tema_app), no actor. */
  db: Db;
  auditorUrl: string;
  witnessDir: string;
  witnesses: readonly Witness[];
  clock: Clock;
  log: Logger;
  jobId: string;
  signal: AbortSignal;
}

export interface JobDefinition {
  name: JobName;
  queue: (typeof AUDIT_QUEUE_OPTIONS)[JobName];
  run(ctx: JobContext): Promise<object>;
}

export const JOBS: readonly JobDefinition[] = [
  {
    name: 'audit.checkpoint',
    queue: AUDIT_QUEUE_OPTIONS['audit.checkpoint'],
    run: (ctx) =>
      runAuditCheckpoint({
        db: ctx.db,
        witnesses: ctx.witnesses,
        clock: ctx.clock,
        log: ctx.log,
        signal: ctx.signal,
      }),
  },
  {
    name: 'audit.verify',
    queue: AUDIT_QUEUE_OPTIONS['audit.verify'],
    run: (ctx) =>
      runAuditVerify({
        db: ctx.db,
        auditorUrl: ctx.auditorUrl,
        witnessDir: ctx.witnessDir,
        log: ctx.log,
        jobId: ctx.jobId,
        signal: ctx.signal,
      }),
  },
];

export function isJobData(value: unknown): value is JobData {
  const trigger = (value as { trigger?: unknown } | null)?.trigger;
  return trigger === 'schedule' || trigger === 'run-now';
}
