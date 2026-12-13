import { access, constants, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { type ConstructorOptions, PgBoss } from 'pg-boss';
import type { Logger } from 'pino';
import { FilesystemWitness, type Witness } from '@/modules/audit';
import { type Clock, systemClock } from '@/platform/clock';
import { createDb, type Db, sql } from '@/platform/db';
import { JOB_PAYLOADS, OutboxJobQueue, QUEUE_NAMES } from '@/platform/jobs';
import { type Dispatcher, startDispatcher } from './dispatcher';
import {
  isJobData,
  JOBS,
  type JobData,
  type JobDefinition,
  type JobName,
  PIPELINE_JOBS,
  type PipelineJobContext,
  type PipelineJobDefinition,
} from './jobs';
import {
  DISPATCH_POLL_MS,
  deadLetterQueue,
  PIPELINE_POOL_MAX,
  PIPELINE_QUEUE_OPTIONS,
} from './jobs/pipeline-settings';
import { APP_POOL_MAX, BOSS_POOL_MAX, SHUTDOWN_TIMEOUT_MS } from './jobs/settings';
import {
  type ResolvedSchedules,
  resolveSchedules,
  WORKER_SCHEDULES,
  type WorkerScheduleConfig,
} from './schedules';

/** Schema that holds pg-boss's tables (migration 20261212140000_worker.sql). */
export const PGBOSS_SCHEMA = 'pgboss';

export interface WorkerOptions {
  /** DATABASE_APP_URL, the queue handle: pg-boss, the outbox dispatcher and the audit jobs, as tema_app. */
  appUrl: string;
  /** DATABASE_WORKER_URL, the pipeline handle: every pipeline handler, as tema_worker (§E.1). */
  workerUrl: string;
  /** DATABASE_AUDITOR_URL: the verifier's read-only connection. */
  auditorUrl: string;
  /** AUDIT_WITNESS_DIR: where checkpoints are written and what verification compares with. */
  witnessDir: string;
  log: Logger;
  clock?: Clock;
  schedules?: WorkerScheduleConfig;
  /** Overrides for pg-boss (tests: faster polling, no maintenance). */
  boss?: Partial<ConstructorOptions>;
  /** Seconds between polls of each queue; pg-boss default 2. */
  pollingIntervalSeconds?: number;
  /** Milliseconds between polls of the outbox when no notification arrives. */
  dispatchPollMs?: number;
}

export interface RunNowResult {
  name: JobName;
  /** Null when pg-boss did not queue it because one is already waiting (stately queue). */
  jobId: string | null;
  state: 'completed' | 'failed' | 'retry' | 'cancelled' | 'not_queued' | 'timeout' | 'aborted';
  output: unknown;
}

export interface RunningWorker {
  boss: PgBoss;
  /** Queue handle (tema_app). */
  db: Db;
  /** Pipeline handle (tema_worker). */
  pipelineDb: Db;
  dispatcher: Dispatcher;
  schedules: ResolvedSchedules;
  /** Queues every job now, one after the other, each waiting for the previous one to finish. */
  runNow(opts?: { signal?: AbortSignal; timeoutMs?: number }): Promise<RunNowResult[]>;
  /** Stops taking jobs, waits for running ones (bounded), closes every connection. */
  stop(): Promise<void>;
}

/** A configuration or environment problem that stops the worker from starting. */
export class WorkerStartError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'WorkerStartError';
  }
}

/**
 * Starts the background worker: checks its prerequisites, starts pg-boss in the `pgboss` schema as
 * tema_app, creates the queues, applies the schedules, starts a handler per queue and the outbox
 * dispatcher. Two database handles (§E.1): the queue handle as tema_app, the pipeline handle as
 * tema_worker.
 */
export async function startWorker(opts: WorkerOptions): Promise<RunningWorker> {
  const log = opts.log;
  const clock = opts.clock ?? systemClock;
  const witnessDir = path.resolve(opts.witnessDir);
  const witnesses: Witness[] = [new FilesystemWitness(witnessDir)];
  const db = createDb(opts.appUrl, { max: APP_POOL_MAX });
  const pipelineDb = createDb(opts.workerUrl, { max: PIPELINE_POOL_MAX });
  let boss: PgBoss | null = null;
  let dispatcher: Dispatcher | null = null;

  try {
    await preflight(db, witnessDir);
    await preflightPipeline(db, pipelineDb);
    const schedules = await resolveSchedules(db, opts.schedules ?? WORKER_SCHEDULES);

    const started = new PgBoss({
      connectionString: opts.appUrl,
      schema: PGBOSS_SCHEMA,
      // The schema exists (migration); creating it would need CREATE on the database.
      createSchema: false,
      migrate: true,
      max: BOSS_POOL_MAX,
      instanceName: 'tema-worker',
      ...opts.boss,
    });
    boss = started;
    started.on('error', (err) => log.error({ err }, 'job queue error'));
    started.on('warning', (w) => log.warn({ warning: w.data }, `job queue warning: ${w.message}`));
    await started.start();

    for (const job of JOBS) await started.createQueue(job.name, job.queue);
    await createPipelineQueues(started);
    for (const s of schedules.schedules) {
      const data: JobData = { trigger: 'schedule' };
      await started.schedule(s.name, s.cron, data, { tz: s.timeZone, missed: s.missed });
    }
    log.info(
      {
        schedules: schedules.schedules,
        scheduleStatus: schedules.status,
        scheduleVersion: schedules.version,
        timeZoneFrom: { settingsVersionId: schedules.settingsVersionId, status: schedules.settingsStatus },
      },
      `job schedules applied (${schedules.status})`,
    );

    for (const job of JOBS) {
      await started.work<JobData>(
        job.name,
        { batchSize: 1, pollingIntervalSeconds: opts.pollingIntervalSeconds ?? 2 },
        async (jobs) => {
          const outputs: object[] = [];
          for (const j of jobs) {
            outputs.push(
              await runJob(job, j.id, j.data, j.retryCount, j.signal, {
                db,
                auditorUrl: opts.auditorUrl,
                witnessDir,
                witnesses,
                clock,
                log,
              }),
            );
          }
          return outputs.length === 1 ? outputs[0] : outputs;
        },
      );
    }
    const jobs = new OutboxJobQueue();
    for (const job of PIPELINE_JOBS) {
      await started.work(
        job.name,
        { batchSize: 1, pollingIntervalSeconds: opts.pollingIntervalSeconds ?? 2 },
        async ([j]) => {
          if (!j) return {};
          return runPipelineJob(job, j.id, j.data, j.retryCount, j.signal, {
            db: pipelineDb,
            jobs,
            clock,
            log,
          });
        },
      );
    }

    dispatcher = startDispatcher({
      db,
      boss: started,
      log,
      listenUrl: opts.appUrl,
      pollMs: opts.dispatchPollMs ?? DISPATCH_POLL_MS,
    });
    log.info(
      {
        queues: JOBS.map((j) => j.name),
        pipelineQueues: QUEUE_NAMES,
        pipelineHandlers: PIPELINE_JOBS.map((j) => j.name),
        schema: PGBOSS_SCHEMA,
        witnessDir,
      },
      'worker started',
    );

    let stopping: Promise<void> | null = null;
    const runningDispatcher = dispatcher;
    return {
      boss: started,
      db,
      pipelineDb,
      dispatcher: runningDispatcher,
      schedules,
      runNow: (o = {}) => runNow(started, log, o),
      stop() {
        stopping ??= (async () => {
          try {
            await runningDispatcher.stop();
            await started.stop({ graceful: true, timeout: SHUTDOWN_TIMEOUT_MS });
          } finally {
            await Promise.all([db.destroy(), pipelineDb.destroy()]);
          }
        })();
        return stopping;
      },
    };
  } catch (error) {
    await dispatcher?.stop().catch(() => undefined);
    await boss?.stop({ graceful: false, timeout: 1000 }).catch(() => undefined);
    await Promise.all([db.destroy().catch(() => undefined), pipelineDb.destroy().catch(() => undefined)]);
    throw error;
  }
}

/**
 * Creates every pipeline queue with its dead-letter queue (§E.2), so the dispatcher can hand any outbox
 * row over; a queue without a handler yet keeps its jobs until one is deployed. Idempotent.
 */
export async function createPipelineQueues(boss: Pick<PgBoss, 'createQueue'>): Promise<void> {
  for (const queue of QUEUE_NAMES) {
    await boss.createQueue(deadLetterQueue(queue), PIPELINE_QUEUE_OPTIONS[queue]);
    await boss.createQueue(queue, { ...PIPELINE_QUEUE_OPTIONS[queue], deadLetter: deadLetterQueue(queue) });
  }
}

async function runPipelineJob(
  job: PipelineJobDefinition,
  jobId: string,
  data: unknown,
  retryCount: number,
  signal: AbortSignal,
  deps: Omit<PipelineJobContext, 'jobId' | 'signal'>,
): Promise<object> {
  const log = deps.log.child({ job: job.name, jobId, retryCount });
  // The outbox CHECK admitted this payload; it is parsed again because the handler trusts its type.
  const parsed = JOB_PAYLOADS[job.name].safeParse(data);
  if (!parsed.success) {
    log.error('pipeline job payload refused');
    throw new Error(`job ${jobId} of ${job.name} has a payload of the wrong shape`);
  }
  const startedAt = performance.now();
  log.info({ trigger: parsed.data.trigger }, 'job started');
  try {
    const output = await job.run(parsed.data as never, { ...deps, log, jobId, signal });
    log.info({ durationMs: Math.round(performance.now() - startedAt) }, 'job completed');
    return output;
  } catch (err) {
    log.error({ err, durationMs: Math.round(performance.now() - startedAt) }, 'job failed');
    throw err;
  }
}

/**
 * The pipeline handle must be the worker role, a role other than the queue handle's: a pipeline
 * handler never runs as tema_app (§E.1).
 */
async function preflightPipeline(db: Db, pipelineDb: Db): Promise<void> {
  let role: string | undefined;
  try {
    const r = await sql<{ role: string }>`select session_user::text as role`.execute(pipelineDb);
    role = r.rows[0]?.role;
  } catch (error) {
    throw new WorkerStartError(
      `cannot connect as the worker role (DATABASE_WORKER_URL): ${(error as Error).message}`,
      { cause: error },
    );
  }
  if (role !== 'tema_worker') {
    throw new WorkerStartError(
      `DATABASE_WORKER_URL connects as ${role ?? 'nobody'}, not tema_worker: run pnpm db:bootstrap and set the worker's own URL`,
    );
  }
  const app = await sql<{ role: string }>`select session_user::text as role`.execute(db);
  if (app.rows[0]?.role === role) {
    throw new WorkerStartError('DATABASE_APP_URL and DATABASE_WORKER_URL must name different roles');
  }
}

async function runJob(
  job: JobDefinition,
  jobId: string,
  data: unknown,
  retryCount: number,
  signal: AbortSignal,
  deps: Omit<Parameters<JobDefinition['run']>[0], 'jobId' | 'signal'>,
): Promise<object> {
  const trigger = isJobData(data) ? data.trigger : 'unknown';
  const log = deps.log.child({ job: job.name, jobId, trigger, retryCount });
  const startedAt = performance.now();
  log.info('job started');
  try {
    const output = await job.run({ ...deps, log, jobId, signal });
    log.info({ durationMs: Math.round(performance.now() - startedAt) }, 'job completed');
    return output;
  } catch (err) {
    log.error({ err, durationMs: Math.round(performance.now() - startedAt) }, 'job failed');
    throw err;
  }
}

/**
 * Checks what the worker needs before pg-boss starts, so that a missing migration or an unwritable
 * witness directory is a clear start error rather than a failure at 02:00.
 */
async function preflight(db: Db, witnessDir: string): Promise<void> {
  let privileges: { exists: boolean; usable: boolean; holding: boolean } | undefined;
  try {
    const r = await sql<{ exists: boolean; usable: boolean; holding: boolean }>`
      select to_regnamespace(${PGBOSS_SCHEMA}) is not null as exists,
             coalesce(has_schema_privilege(to_regnamespace(${PGBOSS_SCHEMA}), 'USAGE, CREATE'), false) as usable,
             tema.holding_id() is not null as holding`.execute(db);
    privileges = r.rows[0];
  } catch (error) {
    throw new WorkerStartError(
      `cannot query the database as the application role: ${(error as Error).message}`,
      {
        cause: error,
      },
    );
  }
  if (!privileges?.exists) {
    throw new WorkerStartError(
      `schema ${PGBOSS_SCHEMA} does not exist: apply the migrations (pnpm db:migrate, 20261212140000_worker.sql)`,
    );
  }
  if (!privileges.usable) {
    throw new WorkerStartError(`the application role lacks USAGE and CREATE on schema ${PGBOSS_SCHEMA}`);
  }
  try {
    await mkdir(witnessDir, { recursive: true });
    await access(witnessDir, constants.W_OK | constants.R_OK);
  } catch (error) {
    throw new WorkerStartError(`witness directory ${witnessDir} is not readable and writable`, {
      cause: error,
    });
  }
}

const TERMINAL = new Set(['completed', 'failed', 'cancelled', 'retry']);

async function runNow(
  boss: PgBoss,
  log: Logger,
  opts: { signal?: AbortSignal; timeoutMs?: number },
): Promise<RunNowResult[]> {
  const results: RunNowResult[] = [];
  for (const job of JOBS) {
    if (opts.signal?.aborted) {
      results.push({ name: job.name, jobId: null, state: 'aborted', output: null });
      continue;
    }
    const data: JobData = { trigger: 'run-now' };
    const jobId = await boss.send(job.name, data);
    if (!jobId) {
      log.warn({ job: job.name }, 'run-now: not queued, a run of this job is already waiting');
      results.push({ name: job.name, jobId: null, state: 'not_queued', output: null });
      continue;
    }
    log.info({ job: job.name, jobId }, 'run-now: job queued');
    results.push(await waitForJob(boss, job.name, jobId, opts));
  }
  return results;
}

async function waitForJob(
  boss: PgBoss,
  name: JobName,
  jobId: string,
  opts: { signal?: AbortSignal; timeoutMs?: number },
): Promise<RunNowResult> {
  const deadline = Date.now() + (opts.timeoutMs ?? 15 * 60 * 1000);
  for (;;) {
    const [found] = await boss.findJobs<JobData>(name, { id: jobId });
    if (found && TERMINAL.has(found.state)) {
      return { name, jobId, state: found.state as RunNowResult['state'], output: found.output ?? null };
    }
    if (Date.now() >= deadline) return { name, jobId, state: 'timeout', output: null };
    try {
      await sleep(250, undefined, opts.signal ? { signal: opts.signal } : undefined);
    } catch {
      return { name, jobId, state: 'aborted', output: null };
    }
  }
}
