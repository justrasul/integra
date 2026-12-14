import type { Queue } from 'pg-boss';

// Technical defaults of the worker. These are engineering limits (timeouts, retries, pool sizes), not
// business rules; when the jobs run is configuration (../schedules.ts, draft — to be approved).

/** Longest wait of an audit job for the other one to finish (they never overlap; see lock.ts). */
export const AUDIT_LOCK_WAIT_MS = 10 * 60 * 1000;

/**
 * Queue options. `stately`: at most one job of each queue waiting and one running, so a forced run
 * and a scheduled run never pile up. A failed run is retried twice, after 5–10 and then 10–20 minutes
 * (pg-boss back-off: retryDelay × 2^n/2 × (1 + random)).
 * A job may run for `expireInSeconds`, lock wait included, before pg-boss gives up on it.
 */
export const AUDIT_QUEUE_OPTIONS = {
  'audit.checkpoint': {
    policy: 'stately',
    retryLimit: 2,
    retryDelay: 300,
    retryBackoff: true,
    expireInSeconds: 30 * 60,
  },
  'audit.verify': {
    policy: 'stately',
    retryLimit: 2,
    retryDelay: 300,
    retryBackoff: true,
    expireInSeconds: 60 * 60,
  },
} as const satisfies Record<string, Omit<Queue, 'name'>>;

/**
 * Connections of the worker's application pool (audit job handlers), of pg-boss's own pool and of the
 * queue pool the outbox dispatcher uses (one dispatch transaction at a time, plus headroom).
 */
export const APP_POOL_MAX = 4;
export const BOSS_POOL_MAX = 4;
export const QUEUE_POOL_MAX = 2;

/** How long a graceful stop waits for running jobs before pg-boss fails them (they are retried). */
export const SHUTDOWN_TIMEOUT_MS = 30_000;
