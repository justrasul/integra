import { setTimeout as sleep } from 'node:timers/promises';
import type { Logger } from 'pino';
import { type Db, sql } from '@/platform/db';

/**
 * Name of the PostgreSQL advisory lock that the audit jobs hold while they run. A checkpoint writes
 * its witness file before its transaction commits, so a verification running at the same moment would
 * see a witness file without an anchor and raise a false alert (docs/audit/VERIFY.md, "honest
 * limits"). Holding one lock across both jobs makes them take turns on every worker instance.
 * The `pnpm audit:checkpoint` command does not take it; run it while no verification is running.
 */
export const AUDIT_JOB_LOCK = 'tema.worker.audit';

export interface LockOptions {
  /** Longest wait for the lock before giving up (the job is then retried). */
  waitMs: number;
  /** Pause between attempts. */
  pollMs?: number;
  /** pg-boss aborts this when the job expires or the worker shuts down. */
  signal?: AbortSignal;
  log?: Logger;
}

export class LockTimeoutError extends Error {
  constructor(name: string, waitMs: number) {
    super(`gave up waiting ${waitMs} ms for the lock ${name}`);
    this.name = 'LockTimeoutError';
  }
}

/**
 * Runs `fn` while holding the session-level advisory lock `name` on one connection of `db`. The lock
 * is released when `fn` settles, or by the server when the connection drops. `fn` uses other
 * connections, so the pool needs at least two.
 */
export async function withAdvisoryLock<T>(
  db: Db,
  name: string,
  fn: () => Promise<T>,
  opts: LockOptions,
): Promise<T> {
  const pollMs = opts.pollMs ?? 1000;
  return db.connection().execute(async (conn) => {
    const started = Date.now();
    let announced = false;
    for (;;) {
      opts.signal?.throwIfAborted();
      const r = await sql<{ locked: boolean }>`
        select pg_try_advisory_lock(hashtextextended(${name}, 0)) as locked`.execute(conn);
      if (r.rows[0]?.locked === true) break;
      if (Date.now() - started >= opts.waitMs) throw new LockTimeoutError(name, opts.waitMs);
      if (!announced) {
        opts.log?.info({ lock: name }, 'waiting for another audit job to finish');
        announced = true;
      }
      await sleep(pollMs, undefined, opts.signal ? { signal: opts.signal } : undefined);
    }
    try {
      return await fn();
    } finally {
      await sql`select pg_advisory_unlock(hashtextextended(${name}, 0))`.execute(conn);
    }
  });
}
