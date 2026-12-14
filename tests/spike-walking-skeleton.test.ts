import { randomUUID } from 'node:crypto';
import { chmod, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import pino from 'pino';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FIXED_TRANSCRIPT_TEXT, FixedSttEngine } from '@/modules/stt';
import { sql } from '@/platform/db';
import { OutboxJobQueue } from '@/platform/jobs';
import { FsObjectStore } from '@/platform/object-store/fs';
import { FakeSandboxRunner } from '@/platform/sandbox/fake';
import { ProcessSandboxRunner } from '@/platform/sandbox/process';
import {
  createJobDir,
  RESULT_FILE,
  readSpoolFile,
  removeJobDir,
  writeSpoolFile,
} from '@/platform/sandbox/spool';
import { runSpikeExtract, runSpikeUnscore, SPIKE_SANDBOX_LIMITS } from '../src/worker/jobs/spike-skeleton';
import {
  fictionalText,
  prepareSkeletonDatabase,
  reportProblems,
  runWalkingSkeleton,
  type SkeletonReport,
} from '../src/worker/spike-skeleton';
import { createTestDatabase, type TestDatabase } from './helpers/test-db';
import { ROOT, requires } from './support/requires';

// THROWAWAY: the walking skeleton of slice 1.1a (docs/plans/stage-1.md), replaced by the real pipeline
// tests when slice 1.9 lands. One run of src/worker/spike-skeleton.ts on a test database: app → outbox →
// dispatcher → pg-boss → worker as tema_worker → process sandbox and FixedSttEngine → rows and audit
// entries by the worker → a second step through the outbox, with the worker killed between the steps.
// Needs root (`unshare -n`, setpriv) and ffmpeg (the tone clip). The CI check job runs it under sudo, but
// the hosted runner has no ffmpeg, so there it is skipped as declared in tests/support/here-only.json.

const LATENCY_RUNS = 5;
/** The probe's sandbox user (the spike worker's own is 10021, see SPIKE_SANDBOX_UID). */
const PROBE_UID = 10022;

describe.skipIf(!requires('root', 'unshare') || !requires('ffmpeg'))('walking skeleton (slice 1.1a)', () => {
  let t: TestDatabase;
  let workDir: string;
  let report: SkeletonReport;

  beforeAll(async () => {
    t = await createTestDatabase();
    await prepareSkeletonDatabase(t.owner);
    workDir = await mkdtemp(path.join(tmpdir(), 'tema-skeleton-'));
    await chmod(workDir, 0o711);
    report = await runWalkingSkeleton({ urls: t.urls, workDir, latencyRuns: LATENCY_RUNS });
    const l = report.latency;
    console.info(
      `walking skeleton dispatch latency (outbox insert to handler start, ${LATENCY_RUNS} runs): ` +
        `step 1 min ${l.extract.minMs} / median ${l.extract.medianMs} / max ${l.extract.maxMs} ms; ` +
        `step 2 min ${l.unscore.minMs} / median ${l.unscore.medianMs} / max ${l.unscore.maxMs} ms; ` +
        `dispatcher median ${report.breakdown.outboxToQueue.medianMs} ms, ` +
        `worker polling median ${report.breakdown.queueToHandler.medianMs} ms`,
    );
  }, 300_000);

  afterAll(async () => {
    await t?.close();
    if (workDir) await rm(workDir, { recursive: true, force: true });
  });

  const allRecords = () => [report.crashRecordId, ...report.latencyRecordIds];

  it('passes every check of the script', () => {
    expect(reportProblems(report, LATENCY_RUNS)).toEqual([]);
  });

  it('finishes the job once across a worker killed between the two steps', async () => {
    expect(report.crash).toEqual({
      signal: 'SIGKILL',
      stateAfterKill: 'extracted',
      stateAfterRestart: 'unscored',
    });
    const states = await sql<{ state: string; n: number }>`
      select state, count(*)::int as n from spike.records group by state`.execute(t.app);
    expect(states.rows).toEqual([{ state: 'unscored', n: 1 + LATENCY_RUNS }]);
    // One outbox row per step and record, each dispatched once.
    const outbox = await sql<{ queue: string; n: number; dispatched: number }>`
      select queue, count(*)::int as n, count(dispatched_at)::int as dispatched
        from tema.job_outbox group by queue order by queue`.execute(t.owner);
    expect(outbox.rows).toEqual([
      { queue: 'intake.parse', n: 1 + LATENCY_RUNS, dispatched: 1 + LATENCY_RUNS },
      { queue: 'scoring.score', n: 1 + LATENCY_RUNS, dispatched: 1 + LATENCY_RUNS },
    ]);
    // pg-boss ran each job once and completed it.
    const jobs = await sql<{ name: string; state: string; n: number }>`
      select name, state::text as state, count(*)::int as n from pgboss.job
       where name in ('intake.parse', 'scoring.score') group by name, state order by name`.execute(t.queue);
    expect(jobs.rows).toEqual([
      { name: 'intake.parse', state: 'completed', n: 1 + LATENCY_RUNS },
      { name: 'scoring.score', state: 'completed', n: 1 + LATENCY_RUNS },
    ]);
  });

  it('writes result rows the app reads: the echoed text and the fixed transcript', async () => {
    const rows = await sql<{
      record_id: string;
      source: string;
      ordinal: number;
      provisional: boolean;
      text: string;
    }>`
      select record_id::text as record_id, source, ordinal, provisional, text
        from spike.segments where record_id = ${report.crashRecordId} order by source`.execute(t.app);
    expect(rows.rows).toEqual([
      {
        record_id: report.crashRecordId,
        source: 'audio',
        ordinal: 1,
        provisional: true,
        text: FIXED_TRANSCRIPT_TEXT,
      },
      {
        record_id: report.crashRecordId,
        source: 'text',
        ordinal: 1,
        provisional: false,
        text: fictionalText(0).toString('utf8'),
      },
    ]);
    const counts = await sql<{ n: number }>`
      select count(*)::int as n from spike.segments group by record_id`.execute(t.app);
    expect(counts.rows.map((r) => r.n)).toEqual(new Array(1 + LATENCY_RUNS).fill(2));
  });

  it('writes one audit entry per step, by the worker as the system, and the chain verifies', async () => {
    const entries = await sql<{
      action: string;
      actor_id: string | null;
      actor_role: string | null;
      subject_id: string;
      request_id: string | null;
    }>`
      select action, actor_id::text as actor_id, actor_role, subject_id, request_id
        from audit.entries where subject_type = 'spike_record' order by id`.execute(t.auditor);
    for (const id of allRecords()) {
      const mine = entries.rows.filter((e) => e.subject_id === id);
      expect(mine.map((e) => e.action)).toEqual(['spike.created', 'spike.extracted', 'spike.unscored']);
      for (const e of mine) {
        expect(e.actor_id).toBeNull();
        expect(e.actor_role).toBe('system');
      }
      // The worker's entries name the pg-boss job that wrote them.
      expect(mine[1]?.request_id).toMatch(/^[0-9a-f-]{36}$/);
      expect(mine[2]?.request_id).toMatch(/^[0-9a-f-]{36}$/);
    }
    expect(report.verify).toEqual({ ok: true, chains: 1, entries: 3 * (1 + LATENCY_RUNS), problemCount: 0 });
  });

  it('does nothing when a step is delivered again', async () => {
    const before = await sql<{ n: number }>`select count(*)::int as n from audit.entries`.execute(t.auditor);
    const ctx = {
      db: t.worker,
      jobs: new OutboxJobQueue(),
      clock: { now: () => new Date() },
      log: pino({ level: 'silent' }),
      jobId: randomUUID(),
      signal: new AbortController().signal,
    };
    const store = await FsObjectStore.open(path.join(workDir, 'objects'));
    const sandbox = new FakeSandboxRunner();
    const id = report.crashRecordId;
    const record = await sql<{
      text_sha256: string;
    }>`select text_sha256 from spike.records where id = ${id}`.execute(t.app);
    const sha256 = record.rows[0]?.text_sha256 ?? '';
    expect(
      await runSpikeExtract({ attachment_id: id, sha256, trigger: 'upload' }, ctx, {
        store,
        sandbox,
        stt: new FixedSttEngine(),
      }),
    ).toEqual({ recordId: id, skipped: 'unscored' });
    expect(await runSpikeUnscore({ topic_id: id, revision: 1, trigger: 'segments_changed' }, ctx)).toEqual({
      recordId: id,
      skipped: 'unscored',
    });
    expect(sandbox.calls).toEqual([]);
    const after = await sql<{ n: number }>`select count(*)::int as n from audit.entries`.execute(t.auditor);
    expect(after.rows[0]?.n).toBe(before.rows[0]?.n);
    const segments = await sql<{ n: number }>`
      select count(*)::int as n from spike.segments where record_id = ${id}`.execute(t.app);
    expect(segments.rows[0]?.n).toBe(2);
  });

  it('leaves nothing in the spool', async () => {
    expect(report.spoolLeft).toEqual([]);
    expect(await readdir(path.join(workDir, 'sandbox', 'spool'))).toEqual([]);
  });

  it('gives the sandbox no network: a TCP connect and a DNS lookup fail', async () => {
    // The worker's runner, configured the same way, with the probe as its entry point.
    const runner = await ProcessSandboxRunner.create({
      baseDir: path.join(workDir, 'probe'),
      uid: PROBE_UID,
      gid: PROBE_UID,
      entryPoint: path.join(ROOT, 'tests', 'fixtures', 'sandbox', 'probe.py'),
    });
    const dir = await createJobDir(runner.spoolRoot, randomUUID(), runner.gid);
    try {
      await writeSpoolFile(dir, 'probe.txt', 'net', runner.gid);
      const outcome = await runner.spawnEntry(dir, SPIKE_SANDBOX_LIMITS, new AbortController().signal);
      expect(outcome.exitCode).toBe(0);
      const read = await readSpoolFile(dir, RESULT_FILE, 64 * 1024);
      expect(read.kind).toBe('ok');
      const net = read.kind === 'ok' ? JSON.parse(read.bytes.toString('utf8')) : {};
      console.info(`sandbox network probe: ${JSON.stringify(net)}`);
      expect(net.connect).not.toBe('connected');
      expect(net.dns).not.toBe('resolved');
      expect(net.interfaces).toEqual(['lo']);
    } finally {
      await removeJobDir(dir);
    }
  });

  it('measured the dispatch latency of every run', () => {
    expect(report.latencyMs.extract).toHaveLength(LATENCY_RUNS);
    expect(report.latencyMs.unscore).toHaveLength(LATENCY_RUNS);
    for (const ms of [...report.latencyMs.extract, ...report.latencyMs.unscore]) {
      expect(ms).toBeGreaterThan(0);
      // A loose bound: pg-boss polls every 2 s; anything near a minute means a lost wake-up.
      expect(ms).toBeLessThan(30_000);
    }
  });
});
