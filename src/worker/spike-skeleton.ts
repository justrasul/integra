// THROWAWAY: the walking skeleton of slice 1.1a (docs/plans/stage-1.md), deleted when slice 1.9 lands.
//
//   pnpm spike:skeleton [--runs <n>] [--json]
//
// Runs the whole path once on a scratch database and prints what it measured: app → outbox →
// dispatcher → pg-boss → worker as tema_worker → process sandbox (its own root, no network, an
// unprivileged user, rlimits) and FixedSttEngine → result rows and audit entries by the worker → a
// second step through the outbox. On the way it kills the worker between the two steps (once pg-boss
// has completed step 1) and restarts it, and then measures the dispatch latency (outbox insert to
// handler start) over `--runs` records. Needs root (the process sandbox's namespaces, mounts and
// setpriv) and TEMA_DEPLOYMENT development or test: it uses the file-system object store, the process
// sandbox and the fixed speech engine, which adapters.ts refuses anywhere else. The scratch database is
// created from DATABASE_ADMIN_URL, migrated, and dropped at the end. Exit code 0 when every check
// passed, 1 when one failed, 2 when it could not run.
//
// `--worker` is internal: the worker child this script starts (and kills) twice.

import { type ChildProcess, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import pg from 'pg';
import { verifyAll } from '@/cli/audit-verifier';
import { FixedSttEngine } from '@/modules/stt';
import { selectAdapters } from '@/platform/adapters';
import { createDb, type Db, sql } from '@/platform/db';
import {
  createDatabase,
  dropDatabase,
  ensureRoles,
  migrate,
  type RoleUrls,
  withDatabase,
} from '@/platform/dbadmin';
import { resolveDeployment } from '@/platform/deployment';
import { loadDotEnv } from '@/platform/env';
import { logger } from '@/platform/logger';
import { FsObjectStore } from '@/platform/object-store/fs';
import { ProcessSandboxRunner } from '@/platform/sandbox/process';
import { spoolEntries } from '@/platform/sandbox/spool';
import {
  enqueueSpikeRecord,
  installSpikeFixture,
  type SpikeStep,
  spikeSkeletonJobs,
} from './jobs/spike-skeleton';
import { startWorker } from './worker';

const SELF = fileURLToPath(import.meta.url);
const ROOT = path.resolve(path.dirname(SELF), '..', '..');
/** The sandbox user of the spike's worker (each runner owns its user; see process.ts). */
export const SPIKE_SANDBOX_UID = 10021;
const READY_TIMEOUT_MS = 60_000;
const STEP_TIMEOUT_MS = 60_000;
const STOP_TIMEOUT_MS = 30_000;

// ---------------------------------------------------------------------------------------------
// Fictional inputs
// ---------------------------------------------------------------------------------------------

/** A fictional proposal text, generated here (no file in the repository, no real name). */
export function fictionalText(n: number): Buffer {
  return Buffer.from(
    `Fictional proposal ${n}: replace the paper shift log at a fictional plant with a shared checklist, ` +
      'so that the next shift sees open items at once.\n',
    'utf8',
  );
}

/**
 * A two-second 440 Hz tone, 16 kHz mono, 16-bit PCM WAV, generated here (review of slice 1.1a: the
 * hosted runner has no ffmpeg, and the skeleton must run in CI). A canonical 44-byte RIFF header, then
 * the samples, little-endian, at an eighth of full scale.
 */
export function toneClip(): Buffer {
  const rate = 16_000;
  const samples = rate * 2;
  const data = Buffer.alloc(samples * 2);
  for (let i = 0; i < samples; i++) {
    data.writeInt16LE(Math.round(Math.sin((2 * Math.PI * 440 * i) / rate) * 4096), i * 2);
  }
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + data.length, 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16); // size of the fmt chunk
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(1, 22); // mono
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * 2, 28); // bytes per second
  header.writeUInt16LE(2, 32); // bytes per frame
  header.writeUInt16LE(16, 34); // bits per sample
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

// ---------------------------------------------------------------------------------------------
// The database
// ---------------------------------------------------------------------------------------------

/** A fictional holding (the spike's records belong to it) and the throwaway schema, as the owner. */
export async function prepareSkeletonDatabase(owner: Db): Promise<void> {
  const existing = await sql<{ id: string | null }>`select tema.holding_id()::text as id`.execute(owner);
  if (!existing.rows[0]?.id) {
    await owner
      .insertInto('tema.companies')
      .values({ code: 'holding', name_i18n: { en: 'Fictional holding' }, parent_id: null })
      .execute();
  }
  await installSpikeFixture(owner);
}

// ---------------------------------------------------------------------------------------------
// The worker child
// ---------------------------------------------------------------------------------------------

interface ChildConfig {
  urls: RoleUrls;
  objectsDir: string;
  sandboxDir: string;
  witnessDir: string;
  sandboxUid: number;
  steps: readonly SpikeStep[];
  deployment: string;
}

class WorkerChild {
  readonly #child: ChildProcess;
  readonly #exited: Promise<{ code: number | null; signal: NodeJS.Signals | null }>;
  readonly #lines: string[] = [];
  #exit: { code: number | null; signal: NodeJS.Signals | null } | null = null;

  constructor(c: ChildConfig) {
    const env: NodeJS.ProcessEnv = {
      PATH: process.env.PATH ?? '/usr/local/bin:/usr/bin:/bin',
      HOME: process.env.HOME ?? '/nonexistent',
      ...(process.env.TMPDIR ? { TMPDIR: process.env.TMPDIR } : {}),
      NODE_ENV: 'production',
      TEMA_DEPLOYMENT: c.deployment,
      LOG_LEVEL: 'info',
      DATABASE_APP_URL: c.urls.app,
      DATABASE_QUEUE_URL: c.urls.queue,
      DATABASE_WORKER_URL: c.urls.worker,
      DATABASE_AUDITOR_URL: c.urls.auditor,
      AUDIT_WITNESS_DIR: c.witnessDir,
      OBJECT_STORE_ADAPTER: 'fs',
      SANDBOX_ADAPTER: 'process',
      STT_ADAPTER: 'fixed',
      SPIKE_OBJECTS_DIR: c.objectsDir,
      SPIKE_SANDBOX_DIR: c.sandboxDir,
      SPIKE_SANDBOX_UID: String(c.sandboxUid),
      SPIKE_STEPS: c.steps.join(','),
    };
    // One node process (tsx as a loader, not its CLI), leading its own group, so a kill reaches it all.
    this.#child = spawn(process.execPath, ['--import', 'tsx', SELF, '--worker'], {
      cwd: ROOT,
      env,
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const keep = (b: Buffer) => {
      for (const line of b.toString('utf8').split('\n')) {
        if (line.trim()) this.#lines.push(line);
      }
      if (this.#lines.length > 200) this.#lines.splice(0, this.#lines.length - 200);
    };
    this.#child.stdout?.on('data', keep);
    this.#child.stderr?.on('data', keep);
    this.#exited = new Promise((resolve) => {
      this.#child.on('exit', (code, signal) => {
        this.#exit = { code, signal };
        resolve(this.#exit);
      });
    });
  }

  get pid(): number | undefined {
    return this.#child.pid;
  }

  /** The child's last log lines (JSON from pino: messages and IDs, no content). */
  tail(n = 20): string {
    return this.#lines.slice(-n).join('\n');
  }

  async ready(): Promise<void> {
    const deadline = Date.now() + READY_TIMEOUT_MS;
    for (;;) {
      if (this.#lines.some((l) => l.includes('"msg":"worker started"'))) return;
      if (this.#child.exitCode !== null || this.#child.signalCode !== null) {
        throw new Error(`the spike worker exited before it was ready:\n${this.tail()}`);
      }
      if (Date.now() > deadline) throw new Error(`the spike worker did not start in time:\n${this.tail()}`);
      await new Promise((r) => setTimeout(r, 50));
    }
  }

  /**
   * SIGKILL to the whole group: a crash, nothing is flushed or stopped cleanly. A child that already
   * exited is not signalled (its process group ID may be reused); its recorded exit is returned.
   */
  async kill(): Promise<NodeJS.Signals | null> {
    if (this.#exit) return this.#exit.signal;
    if (this.#child.pid !== undefined) {
      try {
        process.kill(-this.#child.pid, 'SIGKILL');
      } catch {
        // Already gone.
      }
    }
    return (await this.#exited).signal;
  }

  /** SIGTERM and wait for the clean stop; SIGKILL after STOP_TIMEOUT_MS. */
  async stop(): Promise<number | null> {
    if (this.#exit) return this.#exit.code;
    if (this.#child.pid === undefined) return null;
    this.#child.kill('SIGTERM');
    const timer = setTimeout(() => void this.kill(), STOP_TIMEOUT_MS);
    const { code } = await this.#exited;
    clearTimeout(timer);
    return code;
  }
}

async function workerMain(): Promise<number> {
  const env = process.env;
  const need = (name: string): string => {
    const v = env[name];
    if (!v) throw new Error(`${name} is not set (the spike worker is started by pnpm spike:skeleton)`);
    return v;
  };
  const resolved = resolveDeployment(env);
  if (!resolved.deployment) throw new Error(resolved.problem);
  const adapters = selectAdapters(resolved.deployment, env);
  if (adapters.objectStore !== 'fs' || adapters.sandbox !== 'process' || adapters.stt !== 'fixed') {
    throw new Error(
      'the spike runs only with OBJECT_STORE_ADAPTER=fs, SANDBOX_ADAPTER=process, STT_ADAPTER=fixed',
    );
  }
  const log = logger.child({ component: 'spike-worker' });
  const uid = Number(need('SPIKE_SANDBOX_UID'));
  const steps = need('SPIKE_STEPS').split(',') as SpikeStep[];
  const deps = {
    store: await FsObjectStore.open(need('SPIKE_OBJECTS_DIR')),
    sandbox: await ProcessSandboxRunner.create({ baseDir: need('SPIKE_SANDBOX_DIR'), uid, gid: uid, log }),
    stt: new FixedSttEngine(),
  };
  const worker = await startWorker({
    appUrl: need('DATABASE_APP_URL'),
    queueUrl: need('DATABASE_QUEUE_URL'),
    workerUrl: need('DATABASE_WORKER_URL'),
    auditorUrl: need('DATABASE_AUDITOR_URL'),
    witnessDir: need('AUDIT_WITNESS_DIR'),
    log,
    pipelineJobs: spikeSkeletonJobs(deps, steps),
  });
  await new Promise<void>((resolve) => {
    const stop = () => {
      worker.stop().then(resolve, resolve);
    };
    process.once('SIGTERM', stop);
    process.once('SIGINT', stop);
  });
  await deps.sandbox.close();
  return 0;
}

// ---------------------------------------------------------------------------------------------
// The run
// ---------------------------------------------------------------------------------------------

export interface LatencySummary {
  runs: number;
  minMs: number;
  medianMs: number;
  maxMs: number;
}

export interface SkeletonReport {
  /** The record whose worker was killed between the two steps. */
  crashRecordId: string;
  /** How the phase-1 worker ended (SIGKILL) and the state its record was left in. */
  crash: { signal: NodeJS.Signals | null; stateAfterKill: string; stateAfterRestart: string };
  latencyRecordIds: string[];
  /** Outbox insert (created_at) to handler start (clock_timestamp() first thing in the handler), ms. */
  latencyMs: { extract: number[]; unscore: number[] };
  latency: { extract: LatencySummary; unscore: LatencySummary };
  /**
   * Where the time goes, both steps together: outbox insert to the pg-boss job (the dispatcher, woken
   * by NOTIFY) and pg-boss job to handler start (the worker's polling of its queue).
   */
  breakdown: { outboxToQueue: LatencySummary; queueToHandler: LatencySummary };
  verify: { ok: boolean; chains: number; entries: number; problemCount: number };
  /**
   * pg-boss's view: the state of the crash record's step-1 job when the worker was killed (it must be
   * completed, so the kill falls between the steps), and, after the run, how many of the spike's jobs
   * are not completed or were retried (both must be 0).
   */
  queue: { step1AtKill: string; notCompleted: number; retried: number };
  spoolLeft: string[];
  workerStopCode: number | null;
}

export interface SkeletonOptions {
  /** URLs of a migrated database prepared with prepareSkeletonDatabase. */
  urls: RoleUrls;
  /** A fresh directory, removed by the caller. */
  workDir: string;
  sandboxUid?: number;
  latencyRuns: number;
  deployment?: string;
  progress?: (line: string) => void;
}

function summarize(values: number[]): LatencySummary {
  const sorted = [...values].sort((a, b) => a - b);
  const n = sorted.length;
  const mid =
    n % 2 === 1 ? (sorted[(n - 1) / 2] ?? 0) : ((sorted[n / 2 - 1] ?? 0) + (sorted[n / 2] ?? 0)) / 2;
  const round = (x: number) => Math.round(x * 10) / 10;
  return { runs: n, minMs: round(sorted[0] ?? 0), medianMs: round(mid), maxMs: round(sorted[n - 1] ?? 0) };
}

async function waitFor<T>(
  what: string,
  probe: () => Promise<T | null>,
  timeoutMs = STEP_TIMEOUT_MS,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const v = await probe();
    if (v !== null) return v;
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 50));
  }
}

/** The state of a pg-boss job, by queue and singleton key (the outbox row's), or null if none yet. */
async function pgBossState(queue: Db, name: string, singletonKey: string): Promise<string | null> {
  const r = await sql<{ state: string }>`
    select state::text as state from pgboss.job
     where name = ${name} and singleton_key = ${singletonKey}`.execute(queue);
  return r.rows[0]?.state ?? null;
}

async function stateOf(owner: Db, id: string): Promise<string> {
  const r = await sql<{ state: string }>`select state from spike.records where id = ${id}`.execute(owner);
  return r.rows[0]?.state ?? 'missing';
}

/**
 * Runs the walking skeleton on a prepared database: phase 1 (step 1 only, then SIGKILL between the
 * steps), phase 2 (restart, step 2 finishes), then `latencyRuns` records end to end, the independent
 * verifier, and a look at the spool.
 */
export async function runWalkingSkeleton(o: SkeletonOptions): Promise<SkeletonReport> {
  const say = o.progress ?? (() => undefined);
  const objectsDir = path.join(o.workDir, 'objects');
  const sandboxDir = path.join(o.workDir, 'sandbox');
  const witnessDir = path.join(o.workDir, 'witness');
  await mkdir(witnessDir, { recursive: true });
  const base: Omit<ChildConfig, 'steps'> = {
    urls: o.urls,
    objectsDir,
    sandboxDir,
    witnessDir,
    sandboxUid: o.sandboxUid ?? SPIKE_SANDBOX_UID,
    deployment: o.deployment ?? 'test',
  };
  const app = createDb(o.urls.app, { max: 2 });
  const owner = createDb(o.urls.owner, { max: 2 });
  // pg-boss's tables belong to the queue role.
  const queue = createDb(o.urls.queue, { max: 1 });
  const store = await FsObjectStore.open(objectsDir);
  const clip = toneClip();
  const children: WorkerChild[] = [];
  try {
    // Phase 1: only step 1 has a handler; the worker dies once step 2's job is in pg-boss.
    const first = new WorkerChild({ ...base, steps: ['extract'] });
    children.push(first);
    await first.ready();
    say('phase 1: worker with step 1 only is up');
    const crashRecordId = await enqueueSpikeRecord(app, store, { text: fictionalText(0), clip });
    // Kill only once pg-boss has completed step 1 (review of slice 1.1a: the handler's commit and
    // pg-boss's completion are two transactions, and a kill between them would leave step 1 active and
    // retried). Step 2's job is then waiting in pg-boss for a worker that handles it.
    const step1Key = await waitFor('the outbox row of step 1', async () => {
      const r = await sql<{ key: string }>`
        select singleton_key as key from tema.job_outbox
         where queue = 'intake.parse' and payload ->> 'attachment_id' = ${crashRecordId}`.execute(owner);
      return r.rows[0]?.key ?? null;
    });
    await waitFor('step 1 completed in pg-boss and step 2 dispatched', async () => {
      const r = await sql<{ ok: boolean }>`
        select r.state = 'extracted' and o.dispatched_at is not null as ok
          from spike.records r
          join tema.job_outbox o on o.queue = 'scoring.score' and o.payload ->> 'topic_id' = r.id::text
         where r.id = ${crashRecordId}`.execute(owner);
      if (!r.rows[0]?.ok) return null;
      return (await pgBossState(queue, 'intake.parse', step1Key)) === 'completed' ? true : null;
    });
    const signal = await first.kill();
    const stateAfterKill = await stateOf(owner, crashRecordId);
    const step1AtKill = (await pgBossState(queue, 'intake.parse', step1Key)) ?? 'missing';
    say(`phase 1: worker killed (${signal}) with the record ${stateAfterKill}`);

    // Phase 2: a new worker with both steps finishes the job.
    const second = new WorkerChild({ ...base, steps: ['extract', 'unscore'] });
    children.push(second);
    await second.ready();
    await waitFor('step 2 after the restart', async () =>
      (await stateOf(owner, crashRecordId)) === 'unscored' ? true : null,
    );
    say('phase 2: the restarted worker finished the job');

    // Latency: records one after the other, each waited for, on the running worker.
    const latencyRecordIds: string[] = [];
    for (let i = 1; i <= o.latencyRuns; i++) {
      const id = await enqueueSpikeRecord(app, store, { text: fictionalText(i), clip });
      await waitFor(`record ${i}`, async () => ((await stateOf(owner, id)) === 'unscored' ? true : null));
      latencyRecordIds.push(id);
    }
    const workerStopCode = await second.stop();
    say(`latency: ${o.latencyRuns} records done; worker stopped (${workerStopCode})`);

    const timing = await sql<{ id: string; extract_ms: number; unscore_ms: number }>`
      select r.id::text as id,
             extract(epoch from (r.extract_started_at - o1.created_at)) * 1000 as extract_ms,
             extract(epoch from (r.unscore_started_at - o2.created_at)) * 1000 as unscore_ms
        from spike.records r
        join tema.job_outbox o1 on o1.queue = 'intake.parse' and o1.payload ->> 'attachment_id' = r.id::text
        join tema.job_outbox o2 on o2.queue = 'scoring.score' and o2.payload ->> 'topic_id' = r.id::text
       where r.id = any(${latencyRecordIds}::uuid[])`.execute(owner);
    const extract = timing.rows.map((r) => Number(r.extract_ms));
    const unscore = timing.rows.map((r) => Number(r.unscore_ms));
    // The singleton key ties a pg-boss job to its outbox row.
    const handlerStart = new Map<string, number>();
    const starts = await sql<{ key: string; at: Date }>`
      select o.queue || '/' || o.singleton_key as key,
             case o.queue when 'intake.parse' then r.extract_started_at else r.unscore_started_at end as at
        from spike.records r
        join tema.job_outbox o on (o.queue = 'intake.parse' and o.payload ->> 'attachment_id' = r.id::text)
                              or (o.queue = 'scoring.score' and o.payload ->> 'topic_id' = r.id::text)
       where r.id = any(${latencyRecordIds}::uuid[])`.execute(owner);
    for (const row of starts.rows) handlerStart.set(row.key, new Date(row.at).getTime());
    const outboxToQueue: number[] = [];
    const queueToHandler: number[] = [];
    const hops = await sql<{ key: string; outbox_at: Date; job_at: Date }>`
      select o.queue || '/' || o.singleton_key as key, o.created_at as outbox_at, j.created_on as job_at
        from tema.job_outbox o
        join pgboss.job j on j.name = o.queue and j.singleton_key = o.singleton_key`.execute(queue);
    for (const h of hops.rows) {
      const start = handlerStart.get(h.key);
      if (start === undefined) continue;
      outboxToQueue.push(new Date(h.job_at).getTime() - new Date(h.outbox_at).getTime());
      queueToHandler.push(start - new Date(h.job_at).getTime());
    }
    const jobStates = await sql<{ not_completed: number; retried: number }>`
      select count(*) filter (where state::text <> 'completed')::int as not_completed,
             count(*) filter (where retry_count > 0)::int as retried
        from pgboss.job where name in ('intake.parse', 'scoring.score')`.execute(queue);

    const client = new pg.Client({ connectionString: o.urls.auditor });
    client.on('error', () => undefined);
    await client.connect();
    let verify: SkeletonReport['verify'];
    try {
      const report = await verifyAll(client, { witnessDir });
      verify = {
        ok: report.ok,
        chains: report.chains.chains,
        entries: report.chains.entries,
        problemCount: report.problemCount,
      };
    } finally {
      await client.end().catch(() => undefined);
    }

    return {
      crashRecordId,
      crash: { signal, stateAfterKill, stateAfterRestart: await stateOf(owner, crashRecordId) },
      latencyRecordIds,
      latencyMs: { extract, unscore },
      latency: { extract: summarize(extract), unscore: summarize(unscore) },
      breakdown: { outboxToQueue: summarize(outboxToQueue), queueToHandler: summarize(queueToHandler) },
      verify,
      queue: {
        step1AtKill,
        notCompleted: jobStates.rows[0]?.not_completed ?? -1,
        retried: jobStates.rows[0]?.retried ?? -1,
      },
      spoolLeft: await spoolEntries(path.join(sandboxDir, 'spool')),
      workerStopCode,
    };
  } catch (error) {
    const tails = children.map((c, i) => `worker ${i + 1} log:\n${c.tail()}`).join('\n');
    throw new Error(`${(error as Error).message}\n${tails}`, { cause: error });
  } finally {
    for (const c of children) await c.kill();
    await Promise.all([app.destroy(), owner.destroy(), queue.destroy()]);
  }
}

// ---------------------------------------------------------------------------------------------
// Command line
// ---------------------------------------------------------------------------------------------

const USAGE = `usage: pnpm spike:skeleton [--runs <n>] [--json]

  --runs   records for the latency measurement (default 10)
  --json   print the report as JSON
`;

function roleUrlsFromEnv(): { admin: string; roles: RoleUrls } {
  const need = (name: string): string => {
    const v = process.env[name];
    if (!v)
      throw new Error(
        `${name} is not set; create .env.local with \`install -m 600 .env.example .env.local\``,
      );
    return v;
  };
  return {
    admin: need('DATABASE_ADMIN_URL'),
    roles: {
      owner: need('DATABASE_OWNER_URL'),
      app: need('DATABASE_APP_URL'),
      auth: need('DATABASE_AUTH_URL'),
      auditor: need('DATABASE_AUDITOR_URL'),
      worker: need('DATABASE_WORKER_URL'),
      queue: need('DATABASE_QUEUE_URL'),
    },
  };
}

/** The checks the test makes too, on the report alone. */
export function reportProblems(r: SkeletonReport, runs: number): string[] {
  const problems: string[] = [];
  if (r.crash.signal !== 'SIGKILL') problems.push('the phase-1 worker was not killed');
  if (r.crash.stateAfterKill !== 'extracted')
    problems.push(`after the kill the record was ${r.crash.stateAfterKill}`);
  if (r.crash.stateAfterRestart !== 'unscored') problems.push('the restarted worker did not finish the job');
  if (r.queue.step1AtKill !== 'completed') {
    problems.push(`step 1 was ${r.queue.step1AtKill} in pg-boss when the worker was killed`);
  }
  if (r.queue.notCompleted !== 0) problems.push(`${r.queue.notCompleted} pg-boss job(s) not completed`);
  if (r.queue.retried !== 0) problems.push(`${r.queue.retried} pg-boss job(s) retried`);
  if (r.latencyRecordIds.length !== runs || r.latencyMs.extract.length !== runs) {
    problems.push('not every latency run finished');
  }
  if (!r.verify.ok) problems.push(`the audit verifier found ${r.verify.problemCount} problem(s)`);
  if (r.spoolLeft.length > 0) problems.push(`${r.spoolLeft.length} entries left in the spool`);
  if (r.workerStopCode !== 0) problems.push(`the worker stopped with code ${r.workerStopCode}`);
  return problems;
}

async function main(): Promise<number> {
  let args: { runs?: string; json?: boolean; worker?: boolean; help?: boolean };
  try {
    args = parseArgs({
      options: {
        runs: { type: 'string' },
        json: { type: 'boolean' },
        worker: { type: 'boolean' },
        help: { type: 'boolean', short: 'h' },
      },
    }).values;
  } catch (error) {
    process.stderr.write(`${(error as Error).message}\n${USAGE}`);
    return 2;
  }
  if (args.help) {
    process.stdout.write(USAGE);
    return 0;
  }
  if (args.worker) return workerMain();

  loadDotEnv();
  const runs = args.runs === undefined ? 10 : Number(args.runs);
  if (!Number.isInteger(runs) || runs < 1 || runs > 100) {
    process.stderr.write(`--runs must be a whole number from 1 to 100\n${USAGE}`);
    return 2;
  }
  const deployment = process.env.TEMA_DEPLOYMENT?.trim() || 'development';
  if (deployment !== 'development' && deployment !== 'test') {
    process.stderr.write('the spike runs only where TEMA_DEPLOYMENT is development or test\n');
    return 2;
  }
  if (process.getuid?.() !== 0) {
    process.stderr.write('the spike needs root, for the process sandbox (namespaces, mounts, setpriv)\n');
    return 2;
  }
  const { admin, roles } = roleUrlsFromEnv();
  const name = `tema_spike_${randomBytes(6).toString('hex')}`;
  const workDir = await mkdtemp(path.join(tmpdir(), 'tema-spike-'));
  const say = (line: string) => process.stderr.write(`${line}\n`);
  let created = false;
  try {
    await ensureRoles(admin, roles);
    await createDatabase(admin, name);
    created = true;
    const urls: RoleUrls = {
      owner: withDatabase(roles.owner, name),
      app: withDatabase(roles.app, name),
      auth: withDatabase(roles.auth, name),
      auditor: withDatabase(roles.auditor, name),
      worker: withDatabase(roles.worker, name),
      queue: withDatabase(roles.queue, name),
    };
    migrate(urls.owner);
    const owner = createDb(urls.owner, { max: 1 });
    try {
      await prepareSkeletonDatabase(owner);
    } finally {
      await owner.destroy();
    }
    say(`scratch database ${name} migrated and prepared`);
    const report = await runWalkingSkeleton({ urls, workDir, latencyRuns: runs, deployment, progress: say });
    const problems = reportProblems(report, runs);
    if (args.json) {
      process.stdout.write(`${JSON.stringify({ ...report, problems }, null, 2)}\n`);
    } else {
      const l = report.latency;
      process.stdout.write(
        [
          `crash between steps: ${report.crash.signal}, record ${report.crash.stateAfterKill} -> ${report.crash.stateAfterRestart} after the restart; step 1 was ${report.queue.step1AtKill} in pg-boss at the kill`,
          `dispatch latency, step 1 (intake.parse), ${l.extract.runs} runs: min ${l.extract.minMs} ms, median ${l.extract.medianMs} ms, max ${l.extract.maxMs} ms`,
          `dispatch latency, step 2 (scoring.score), ${l.unscore.runs} runs: min ${l.unscore.minMs} ms, median ${l.unscore.medianMs} ms, max ${l.unscore.maxMs} ms`,
          `  of which outbox -> pg-boss job (dispatcher): median ${report.breakdown.outboxToQueue.medianMs} ms, max ${report.breakdown.outboxToQueue.maxMs} ms; pg-boss job -> handler (worker polling): median ${report.breakdown.queueToHandler.medianMs} ms, max ${report.breakdown.queueToHandler.maxMs} ms`,
          `pg-boss: ${report.queue.notCompleted} job(s) not completed, ${report.queue.retried} retried`,
          `audit verifier: ${report.verify.ok ? 'ok' : 'FAILED'}, ${report.verify.entries} entries on ${report.verify.chains} chain(s)`,
          `spool entries left: ${report.spoolLeft.length}`,
          problems.length === 0
            ? 'walking skeleton: OK'
            : `walking skeleton: FAILED\n  ${problems.join('\n  ')}`,
          '',
        ].join('\n'),
      );
    }
    return problems.length === 0 ? 0 : 1;
  } finally {
    if (created) await dropDatabase(admin, name).catch(() => undefined);
    await rm(workDir, { recursive: true, force: true });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === SELF) {
  main().then(
    (code) => {
      process.exitCode = code;
      // pg-boss timers or pools may hold the loop open after the report; the result is final.
      setTimeout(() => process.exit(code), 1000).unref();
    },
    (error: unknown) => {
      process.stderr.write(`spike:skeleton failed: ${(error as Error).message}\n`);
      process.exit(2);
    },
  );
}
