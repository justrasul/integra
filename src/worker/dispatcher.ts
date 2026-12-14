import pg from 'pg';
import { fromKysely, type PgBoss } from 'pg-boss';
import type { Logger } from 'pino';
import { type Db, logClientErrors, sql } from '@/platform/db';
import { isQueueName, type QueueName } from '@/platform/jobs';
import { DISPATCH_BATCH_SIZE, DISPATCH_POLL_MS, DISPATCH_RELISTEN_MS } from './jobs/pipeline-settings';

// The outbox dispatcher (docs/plans/stage-1.md §E.1): hands tema.job_outbox rows to pg-boss.
//
// It runs in the worker on the queue handle (tema_queue; migration 20261213160000). The web
// application's role can enqueue, but can neither read the outbox nor mark a row. In one transaction
// the dispatcher locks a batch of undispatched rows (FOR UPDATE SKIP LOCKED), inserts each job through
// pg-boss `send` with `{ db }` set to that same transaction, and marks the rows dispatched. Either the
// job and the mark both commit or neither does, and two dispatchers never take the same row: a job is
// handed over exactly once. The mark's time is the database clock at the update (the trigger sets it),
// not this transaction's start: a row may have been enqueued after the transaction began. It wakes on
// `LISTEN tema_job_outbox` (an insert trigger notifies at commit) and polls as well, so a lost
// notification costs at most one poll interval.
//
// This module and the audit scheduling in worker.ts are the only callers of pg-boss `send`
// (tests/job-enqueue-boundary.test.ts).

/** Notification channel of the outbox's insert trigger (migration 20261213110000). */
export const OUTBOX_CHANNEL = 'tema_job_outbox';

export interface OutboxRow {
  id: string;
  queue: QueueName;
  singleton_key: string;
  payload: object;
  start_after: Date | null;
}

export interface DispatchOptions {
  /** Queue handle: tema_queue. */
  db: Db;
  boss: Pick<PgBoss, 'send'>;
  log: Logger;
  batchSize?: number;
  /**
   * Test hook: runs after pg-boss accepted a row and before the rows are marked. A throw here rolls
   * back the job insert and the mark together, as a crash would.
   */
  afterSend?: (row: OutboxRow, jobId: string | null) => void | Promise<void>;
}

export interface DispatchResult {
  /** Rows handed to pg-boss and marked in this transaction. */
  dispatched: number;
  /** pg-boss refused a duplicate (a job with the same singleton key is waiting there). */
  duplicates: number;
  /** The batch was full: more rows may be waiting. */
  more: boolean;
}

/** Hands one batch of undispatched rows to pg-boss, in one transaction. */
export async function dispatchBatch(opts: DispatchOptions): Promise<DispatchResult> {
  const batchSize = opts.batchSize ?? DISPATCH_BATCH_SIZE;
  return opts.db.transaction().execute(async (tx) => {
    const { rows } = await sql<OutboxRow>`
      select id::text as id, queue, singleton_key, payload, start_after
        from tema.job_outbox
       where dispatched_at is null
       order by id
       limit ${batchSize}
         for update skip locked`.execute(tx);
    if (rows.length === 0) return { dispatched: 0, duplicates: 0, more: false };

    // pg-boss's own Kysely adapter: its insert runs on this transaction.
    const db = fromKysely(tx);
    let duplicates = 0;
    for (const row of rows) {
      // The table's CHECK admits only known queues; this guards a hand-edited row.
      if (!isQueueName(row.queue)) throw new Error(`job_outbox row ${row.id} names an unknown queue`);
      const jobId = await opts.boss.send(row.queue, row.payload, {
        db,
        singletonKey: row.singleton_key,
        ...(row.start_after ? { startAfter: row.start_after } : {}),
      });
      if (jobId === null) duplicates += 1;
      await opts.afterSend?.(row, jobId);
    }

    const ids = rows.map((r) => r.id);
    const marked = await sql`
      update tema.job_outbox set dispatched_at = clock_timestamp()
       where id = any(${ids}::bigint[]) and dispatched_at is null`.execute(tx);
    if (Number(marked.numAffectedRows ?? 0n) !== ids.length) {
      throw new Error(`dispatcher marked ${String(marked.numAffectedRows)} of ${ids.length} locked rows`);
    }
    opts.log.info(
      { dispatched: ids.length, duplicates, queues: [...new Set(rows.map((r) => r.queue))] },
      'outbox jobs dispatched',
    );
    return { dispatched: ids.length, duplicates, more: rows.length === batchSize };
  });
}

export interface DispatcherOptions extends DispatchOptions {
  /** DATABASE_QUEUE_URL: a dedicated connection that listens for the outbox notification. */
  listenUrl: string;
  pollMs?: number;
  relistenMs?: number;
}

export interface Dispatcher {
  /** Runs a dispatch pass soon (tests; the notification does the same). */
  wake(): void;
  /** Resolves after the next pass that found nothing left to dispatch (tests). */
  drained(): Promise<void>;
  stop(): Promise<void>;
}

/** Starts the dispatch loop: drains the outbox, then waits for a notification or the poll interval. */
export function startDispatcher(opts: DispatcherOptions): Dispatcher {
  const pollMs = opts.pollMs ?? DISPATCH_POLL_MS;
  const relistenMs = opts.relistenMs ?? DISPATCH_RELISTEN_MS;
  const log = opts.log.child({ component: 'dispatcher' });
  let running = true;
  let wakeUp: (() => void) | null = null;
  let pending = false;
  let drainedWaiters: (() => void)[] = [];
  let listener: pg.Client | null = null;
  let relistenTimer: NodeJS.Timeout | null = null;

  const wake = () => {
    pending = true;
    wakeUp?.();
  };

  const listen = async () => {
    if (!running) return;
    const client = logClientErrors(new pg.Client({ connectionString: opts.listenUrl }), 'dispatcher');
    listener = client;
    client.on('notification', (msg) => {
      if (msg.channel === OUTBOX_CHANNEL) wake();
    });
    client.on('end', () => {
      if (listener !== client) return;
      listener = null;
      if (!running) return;
      log.warn('outbox notification connection closed; polling until it is back');
      scheduleRelisten();
    });
    try {
      await client.connect();
      await client.query(`LISTEN ${OUTBOX_CHANNEL}`);
      // Anything enqueued while we were not listening is picked up by the next pass.
      wake();
    } catch (err) {
      log.warn({ err }, 'cannot listen for outbox notifications; polling until it is back');
      if (listener === client) listener = null;
      await client.end().catch(() => undefined);
      scheduleRelisten();
    }
  };

  const scheduleRelisten = () => {
    if (!running || relistenTimer) return;
    relistenTimer = setTimeout(() => {
      relistenTimer = null;
      void listen();
    }, relistenMs);
    relistenTimer.unref();
  };

  const loop = (async () => {
    await listen();
    while (running) {
      pending = false;
      // Waiters registered before this pass started; later ones wait for the next pass.
      const waiters = drainedWaiters;
      drainedWaiters = [];
      try {
        let result: DispatchResult;
        do {
          result = await dispatchBatch(opts);
        } while (result.more && running);
        for (const w of waiters) w();
      } catch (err) {
        drainedWaiters.unshift(...waiters);
        log.error({ err }, 'outbox dispatch failed; retrying after the poll interval');
      }
      if (!running) break;
      if (pending) continue;
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, pollMs);
        wakeUp = () => {
          clearTimeout(timer);
          resolve();
        };
      });
      wakeUp = null;
    }
  })();

  let stopping: Promise<void> | null = null;
  return {
    wake,
    drained() {
      return new Promise<void>((resolve) => {
        drainedWaiters.push(resolve);
        wake();
      });
    },
    stop() {
      stopping ??= (async () => {
        running = false;
        wakeUp?.();
        if (relistenTimer) clearTimeout(relistenTimer);
        relistenTimer = null;
        await loop;
        const client = listener;
        listener = null;
        await client?.end().catch(() => undefined);
        for (const w of drainedWaiters) w();
        drainedWaiters = [];
      })();
      return stopping;
    },
  };
}
